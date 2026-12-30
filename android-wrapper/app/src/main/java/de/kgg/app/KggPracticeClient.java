package de.kgg.app;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * Talks to the practice computer (see practice-server/README.md). It accepts only
 * the certificate whose fingerprint came from the practice QR code, and it keeps
 * the login token and the Drive key on the native side, away from web content.
 */
final class KggPracticeClient {
    static final int MAX_BODY = 8_000_000;
    private static final int MAX_RESPONSE = 1_000_000;
    private static final Pattern ADDRESS = Pattern.compile("(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3}):(\\d{1,5})");
    private static final Pattern PATH = Pattern.compile("/v1/[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+){0,3}");

    /** Private storage of one small JSON text. Empty means not configured. */
    interface Vault {
        String read() throws IOException;
        void write(String value) throws IOException;
    }

    private final Vault vault;
    private final KggPracticeDrive drive;

    KggPracticeClient(Vault vault) { this(vault, KggPracticeDrive.GOOGLE); }

    KggPracticeClient(Vault vault, String driveBase) {
        this.vault = vault;
        this.drive = new KggPracticeDrive(driveBase, new KggPracticeDrive.KeySource() {
            @Override public JSONObject fetch(String refused) throws Exception {
                return driveAnswer("GET", "/v1/drive" + (refused.isEmpty() ? "" : "/" + hex(refused.getBytes(StandardCharsets.UTF_8))), "");
            }
            @Override public String uploadSlot(String device) throws Exception {
                return driveAnswer("POST", "/v1/drive/upload", new JSONObject().put("device", device).toString()).getString("uploadUrl");
            }
        });
    }

    /** Answers one request of the web app; never throws and never returns a secret. */
    synchronized String handle(String id, JSONObject request, String body) {
        try {
            JSONObject answer;
            switch (request.optString("operation")) {
                case "status": answer = status(); break;
                case "configure": configure(request.getString("address"), request.getString("fingerprint")); answer = status(); break;
                case "disconnect": disconnect(); answer = status(); break;
                case "request": answer = request(request.optString("method"), request.optString("path"), body); break;
                case "driveList": answer = drive.list(); break;
                case "driveRead": answer = drive.read(request.getString("device")); break;
                case "driveWrite": answer = drive.write(request.getString("device"), body); break;
                default: throw new IOException("invalid_request");
            }
            return answer.put("id", id).toString();
        } catch (Exception failure) {
            String code = failure instanceof IOException && failure.getMessage() != null && failure.getMessage().matches("[a-z_]{1,40}")
                    ? failure.getMessage() : "failed";
            return "{\"id\":\"" + id + "\",\"error\":\"" + code + "\"}";
        }
    }

    private JSONObject driveAnswer(String method, String path, String body) throws Exception {
        JSONObject answer = send(method, path, body);
        if (answer.getInt("status") != 200) throw new IOException(answer.getJSONObject("body").optString("error", "failed"));
        return answer.getJSONObject("body");
    }

    synchronized JSONObject status() throws Exception {
        JSONObject saved = saved();
        return new JSONObject().put("configured", saved.has("address"))
                .put("address", saved.optString("address")).put("signedIn", saved.has("token"));
    }

    /** A different practice computer ends the old login; the same one keeps it. */
    synchronized void configure(String address, String fingerprint) throws Exception {
        if (address == null || !privateAddress(address)) throw new IOException("invalid_address");
        if (fingerprint == null || !fingerprint.matches("[a-f0-9]{64}")) throw new IOException("invalid_fingerprint");
        JSONObject saved = saved();
        // The same computer can get a new address from the router.
        if (!fingerprint.equals(saved.optString("fingerprint"))) { saved.remove("token"); drive.forgetKey(); }
        vault.write(saved.put("address", address).put("fingerprint", fingerprint).toString());
    }

    synchronized void disconnect() throws Exception { drive.forgetKey(); vault.write(""); }

    /** Returns {"status":n,"body":{...}}. Failures without an answer throw an IOException with a code. */
    synchronized JSONObject request(String method, String path, String body) throws Exception {
        if (path != null && path.startsWith("/v1/drive")) throw new IOException("invalid_request"); // The key stays on the native side.
        JSONObject answer = send(method, path, body);
        JSONObject account = answer.getJSONObject("body").optJSONObject("account");
        if ("/v1/me".equals(path) && account != null) drive.allowDeleting(answer.getJSONObject("body").optJSONArray("deleters"));
        if (!status().getBoolean("signedIn") || "/v1/me".equals(path) && account != null && !"approved".equals(account.optString("status"))) drive.forgetKey();
        return answer;
    }

    private JSONObject send(String method, String path, String body) throws Exception {
        if (!"GET".equals(method) && !"POST".equals(method) && !"PUT".equals(method) && !"DELETE".equals(method)) throw new IOException("invalid_request");
        if (path == null || !PATH.matcher(path).matches() || path.contains("..")) throw new IOException("invalid_request");
        byte[] payload = body == null || body.isEmpty() ? new byte[0] : body.getBytes(StandardCharsets.UTF_8);
        if (payload.length > 16_384) throw new IOException("too_large");
        JSONObject saved = saved();
        if (!saved.has("address")) throw new IOException("not_configured");

        HttpsURLConnection connection = (HttpsURLConnection) new URL("https://" + saved.getString("address") + path).openConnection(Proxy.NO_PROXY);
        int status;
        JSONObject answer;
        try {
            connection.setSSLSocketFactory(pinned(saved.getString("fingerprint")).getSocketFactory());
            // The fingerprint identifies the computer; its address may change.
            connection.setHostnameVerifier((host, session) -> true);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(5_000);
            connection.setReadTimeout(30_000);
            connection.setRequestMethod(method);
            if (saved.has("token")) connection.setRequestProperty("Authorization", "Bearer " + saved.getString("token"));
            if (payload.length > 0) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                try (OutputStream output = connection.getOutputStream()) { output.write(payload); }
            }
            status = connection.getResponseCode();
            answer = new JSONObject(read(status >= 400 ? connection.getErrorStream() : connection.getInputStream()));
        } catch (javax.net.ssl.SSLException failure) {
            throw new IOException("wrong_computer", failure);
        } catch (IOException failure) {
            if ("too_large".equals(failure.getMessage())) throw failure;
            throw new IOException("unreachable", failure);
        } catch (org.json.JSONException failure) {
            throw new IOException("invalid_answer", failure);
        } finally {
            connection.disconnect();
        }
        if (answer.has("token")) {
            saved.put("token", answer.getString("token"));
            answer.remove("token");
            vault.write(saved.toString());
        } else if (saved.has("token") && ("/v1/logout".equals(path) && status == 200
                || status == 401 && "not_logged_in".equals(answer.optString("error")))) {
            saved.remove("token");
            vault.write(saved.toString());
        }
        return new JSONObject().put("status", status).put("body", answer);
    }

    private JSONObject saved() throws Exception {
        String value = vault.read();
        return value == null || value.isEmpty() ? new JSONObject() : new JSONObject(value);
    }

    /** Only literal addresses of a private network. */
    static boolean privateAddress(String address) {
        Matcher match = ADDRESS.matcher(address);
        if (!match.matches()) return false;
        int[] part = new int[5];
        for (int i = 0; i < 5; i++) {
            part[i] = Integer.parseInt(match.group(i + 1));
            if (!String.valueOf(part[i]).equals(match.group(i + 1)) || part[i] > (i == 4 ? 65535 : 255)) return false;
        }
        return part[4] > 0 && (part[0] == 10 || part[0] == 192 && part[1] == 168 || part[0] == 172 && part[1] >= 16 && part[1] <= 31);
    }

    private static String read(InputStream input) throws IOException {
        if (input == null) return "";
        try (InputStream source = input; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16_384];
            for (int count; (count = source.read(buffer)) != -1; ) {
                if (output.size() + count > MAX_RESPONSE) throw new IOException("too_large");
                output.write(buffer, 0, count);
            }
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    /** SHA-256 in lower-case hex. */
    private static String hex(byte[] value) throws java.security.NoSuchAlgorithmException {
        StringBuilder text = new StringBuilder();
        for (byte part : MessageDigest.getInstance("SHA-256").digest(value)) text.append(String.format(Locale.ROOT, "%02x", part & 255));
        return text.toString();
    }

    private static SSLContext pinned(String fingerprint) throws Exception {
        X509TrustManager trust = new X509TrustManager() {
            @Override public void checkClientTrusted(X509Certificate[] chain, String type) throws CertificateException { throw new CertificateException("client"); }
            @Override public void checkServerTrusted(X509Certificate[] chain, String type) throws CertificateException {
                try {
                    if (!fingerprint.equals(hex(chain[0].getEncoded()))) throw new CertificateException("fingerprint");
                } catch (java.security.NoSuchAlgorithmException impossible) { throw new CertificateException(impossible); }
            }
            @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
        };
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(null, new TrustManager[]{trust}, new SecureRandom());
        return context;
    }
}
