package de.kgg.app;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Reads and writes the shared exercises directly in Google Drive. The key comes
 * from the practice computer, can only read, ends after about an hour and stays in memory.
 */
final class KggPracticeDrive {
    static final String GOOGLE = "https://www.googleapis.com";
    private static final Pattern NAME = Pattern.compile("kgg_(([a-f0-9]{24})\\.([A-Za-z0-9._-]{1,96}))\\.json");
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{1,200}");

    interface KeySource {
        /** {"driveKey","folderId","validSeconds"} from the practice computer. */
        JSONObject fetch(String refusedKey) throws Exception;
        String uploadSlot(String device) throws Exception;
    }

    private static final class KeyRefused extends IOException { KeyRefused() { super("drive_failed"); } }
    private interface Work<T> { T run() throws Exception; }

    private final String base;
    private final KeySource source;
    private final Map<String, String> files = new LinkedHashMap<>();
    private Set<String> deleters = new HashSet<>();
    private String key = "", folder = "";
    private long ends;

    KggPracticeDrive(String base, KeySource source) { this.base = base; this.source = source; }

    /** Accounts whose deleted exercises count for everyone. The practice computer names the files, so the owner is certain. */
    void allowDeleting(JSONArray accounts) {
        Set<String> next = new HashSet<>();
        for (int i = 0; accounts != null && i < accounts.length(); i++) next.add(accounts.optString(i));
        deleters = next;
    }

    void forgetKey() { key = ""; folder = ""; files.clear(); }

    private <T> T withKey(Work<T> work) throws Exception {
        if (key.isEmpty() || System.nanoTime() - ends >= 0) refreshKey("");
        try { return work.run(); }
        catch (KeyRefused ended) { refreshKey(key); return work.run(); }
    }

    private void refreshKey(String refused) throws Exception {
        String previous = folder;
        forgetKey();
        JSONObject answer = source.fetch(refused);
        String next = answer.getString("folderId");
        if (!ID.matcher(next).matches()) throw new IOException("invalid_answer");
        key = answer.getString("driveKey");
        folder = next;
        // One minute of reserve for slow uploads.
        ends = System.nanoTime() + Math.max(0, answer.getLong("validSeconds") - 60) * 1_000_000_000L;
        if (next.equals(previous)) loadFiles();
    }

    /** {"documents":[{"id":"account.device","sha256":…,"mayDelete":…}]}; the newest file wins if a name exists twice. */
    JSONObject list() throws Exception {
        return withKey(() -> new JSONObject().put("documents", loadFiles()));
    }

    private JSONArray loadFiles() throws Exception {
        String query = "'" + folder + "' in parents and trashed = false";
        String address = base + "/drive/v3/files?pageSize=1000&orderBy=" + encode("modifiedTime desc")
                + "&fields=" + encode("nextPageToken,files(id,name,sha256Checksum)") + "&q=" + encode(query);
        JSONArray found = new JSONArray();
        for (String page = "";;) {
            JSONObject answer = json(send("GET", page.isEmpty() ? address : address + "&pageToken=" + encode(page), null));
            JSONArray files = answer.getJSONArray("files");
            for (int i = 0; i < files.length(); i++) found.put(files.getJSONObject(i));
            page = answer.optString("nextPageToken");
            if (page.isEmpty()) break;
        }
        JSONArray documents = new JSONArray();
        files.clear();
        for (int i = 0; i < found.length(); i++) {
            JSONObject file = found.getJSONObject(i);
            Matcher name = NAME.matcher(file.optString("name"));
            if (!name.matches() || files.containsKey(name.group(1)) || !ID.matcher(file.getString("id")).matches()) continue;
            files.put(name.group(1), file.getString("id"));
            documents.put(new JSONObject().put("id", name.group(1)).put("sha256", file.optString("sha256Checksum")).put("mayDelete", deleters.contains(name.group(2))));
        }
        return documents;
    }

    /** Every document passes the same check as before an upload. */
    JSONObject read(String entry) throws Exception {
        return withKey(() -> {
            if (!files.containsKey(entry)) loadFiles();
            String file = files.get(entry);
            if (file == null) throw new IOException("not_found");
            byte[] raw = send("GET", base + "/drive/v3/files/" + file + "?alt=media", null);
            int split = entry.indexOf('.');
            JSONObject document = checked(new String(raw, StandardCharsets.UTF_8), entry.substring(split + 1));
            if (!deleters.contains(entry.substring(0, split))) document.put("tombstones", new JSONObject().put("exerciseBank", new JSONArray()));
            return new JSONObject().put("document", document);
        });
    }

    /** The upload address takes only the file of this account and device, so no key is needed or sent. */
    JSONObject write(String device, String payload) throws Exception {
        checked(payload, device);
        String slot = source.uploadSlot(device);
        if (!slot.startsWith(base + "/upload/")) throw new IOException("invalid_answer");
        send("PUT", slot, payload.getBytes(StandardCharsets.UTF_8), "");
        return new JSONObject().put("ok", true);
    }

    private static JSONObject checked(String payload, String device) throws IOException {
        JSONObject document = KggDriveSyncTransport.checkedDocument(payload, device);
        if (document == null) throw new IOException("invalid_payload");
        return document;
    }

    private byte[] send(String method, String url, byte[] body) throws IOException { return send(method, url, body, key); }

    private byte[] send(String method, String url, byte[] body, String key) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(30_000);
            connection.setRequestMethod(method);
            if (!key.isEmpty()) connection.setRequestProperty("Authorization", "Bearer " + key);
            if (body != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                connection.setFixedLengthStreamingMode(body.length);
                try (OutputStream output = connection.getOutputStream()) { output.write(body); }
            }
            int status = connection.getResponseCode();
            if (status == 401) throw new KeyRefused();
            if (status == 404) throw new IOException("not_found");
            if (status != 200 && status != 201) throw new IOException("drive_failed");
            try (InputStream input = connection.getInputStream()) {
                return bounded(input);
            }
        } catch (IOException failure) {
            String code = failure.getMessage();
            if (failure instanceof KeyRefused || "not_found".equals(code) || "drive_failed".equals(code) || "too_large".equals(code)) throw failure;
            throw new IOException("drive_unreachable", failure);
        } finally {
            connection.disconnect();
        }
    }

    private static byte[] bounded(InputStream input) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[16_384];
        for (int count; (count = input.read(buffer)) != -1; ) {
            if (output.size() + count > KggPracticeClient.MAX_BODY) throw new IOException("too_large");
            output.write(buffer, 0, count);
        }
        return output.toByteArray();
    }

    private static JSONObject json(byte[] answer) throws IOException {
        try { return new JSONObject(new String(answer, StandardCharsets.UTF_8)); }
        catch (JSONException damaged) { throw new IOException("invalid_answer", damaged); }
    }

    private static String encode(String value) throws IOException { return URLEncoder.encode(value, "UTF-8"); }
}
