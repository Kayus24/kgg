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
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Reads and writes the shared exercises directly in Google Drive. The key comes
 * from the practice computer, ends after about an hour and stays in memory.
 */
final class KggPracticeDrive {
    static final String GOOGLE = "https://www.googleapis.com";
    private static final Pattern NAME = Pattern.compile("kgg_([A-Za-z0-9._-]{1,96})\\.json");
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{1,200}");

    /** Asks the practice computer for {"driveKey","folderId","validSeconds"}. */
    interface KeySource { JSONObject fetch(String refusedKey) throws Exception; }

    private static final class KeyRefused extends IOException { KeyRefused() { super("drive_failed"); } }
    private interface Work<T> { T run() throws Exception; }

    private final String base;
    private final KeySource source;
    private final Map<String, String> files = new LinkedHashMap<>();
    private String key = "", folder = "";
    private long ends;

    KggPracticeDrive(String base, KeySource source) { this.base = base; this.source = source; }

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

    /** {"documents":[{"id":device,"sha256":…}]}; the newest file wins if a name exists twice. */
    JSONObject list() throws Exception {
        return withKey(() -> new JSONObject().put("documents", loadFiles()));
    }

    private JSONArray loadFiles() throws Exception {
        String query = "'" + folder + "' in parents and trashed = false";
        JSONArray found = json(send("GET", base + "/drive/v3/files?pageSize=1000&orderBy=" + encode("modifiedTime desc")
                + "&fields=" + encode("files(id,name,size,sha256Checksum)") + "&q=" + encode(query), null)).getJSONArray("files");
        JSONArray documents = new JSONArray();
        files.clear();
        for (int i = 0; i < found.length(); i++) {
            JSONObject file = found.getJSONObject(i);
            Matcher name = NAME.matcher(file.optString("name"));
            if (!name.matches() || files.containsKey(name.group(1)) || !ID.matcher(file.getString("id")).matches()) continue;
            files.put(name.group(1), file.getString("id"));
            documents.put(new JSONObject().put("id", name.group(1)).put("sha256", file.optString("sha256Checksum")).put("size", file.optLong("size")));
        }
        return documents;
    }

    /** Others can write to the folder, so every document passes the same check as before an upload. */
    JSONObject read(String device) throws Exception {
        return withKey(() -> {
            if (!files.containsKey(device)) loadFiles();
            String file = files.get(device);
            if (file == null) throw new IOException("not_found");
            byte[] raw = send("GET", base + "/drive/v3/files/" + file + "?alt=media", null).body;
            return new JSONObject().put("document", checked(new String(raw, StandardCharsets.UTF_8), device));
        });
    }

    JSONObject write(String device, String payload) throws Exception {
        checked(payload, device);
        byte[] content = payload.getBytes(StandardCharsets.UTF_8);
        return withKey(() -> {
            loadFiles();
            String file = files.get(device);
            JSONObject about = new JSONObject();
            if (file == null) about.put("name", "kgg_" + device + ".json").put("parents", new JSONArray().put(folder));
            // Only the resumable upload takes more than 5 MB.
            Answer start = send(file == null ? "POST" : "PATCH", base + "/upload/drive/v3/files" + (file == null ? "" : "/" + file)
                    + "?uploadType=resumable", about.toString().getBytes(StandardCharsets.UTF_8));
            if (start.location == null || !start.location.startsWith(base + "/")) throw new IOException("invalid_answer");
            send("PUT", start.location, content);
            return new JSONObject().put("ok", true);
        });
    }

    private static JSONObject checked(String payload, String device) throws IOException {
        JSONObject document = KggDriveSyncTransport.checkedDocument(payload, device);
        if (document == null) throw new IOException("invalid_payload");
        return document;
    }

    private static final class Answer {
        final byte[] body; final String location;
        Answer(byte[] body, String location) { this.body = body; this.location = location; }
    }

    private Answer send(String method, String url, byte[] body) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(30_000);
            boolean patch = "PATCH".equals(method);
            connection.setRequestMethod(patch ? "POST" : method);
            if (patch) connection.setRequestProperty("X-HTTP-Method-Override", "PATCH");
            connection.setRequestProperty("Authorization", "Bearer " + key);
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
                return new Answer(bounded(input), connection.getHeaderField("Location"));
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

    private static JSONObject json(Answer answer) throws IOException {
        try { return new JSONObject(new String(answer.body, StandardCharsets.UTF_8)); }
        catch (JSONException damaged) { throw new IOException("invalid_answer", damaged); }
    }

    private static String encode(String value) throws IOException { return URLEncoder.encode(value, "UTF-8"); }
}
