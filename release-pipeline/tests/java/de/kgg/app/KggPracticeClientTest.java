package de.kgg.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;

/** Drives the real app client against a real, running practice server. */
public final class KggPracticeClientTest {
    private static final class Memory implements KggPracticeClient.Vault {
        String value = "";
        public String read() { return value; }
        public void write(String next) { value = next; }
    }
    private static void check(boolean ok, String what) { if (!ok) throw new AssertionError(what); }
    private static void fails(String code, KggPracticeClient client, String path) throws Exception {
        try { client.request("GET", path, ""); } catch (IOException expected) { check(code.equals(expected.getMessage()), path + " -> " + expected.getMessage()); return; }
        throw new AssertionError(path + " accepted, expected " + code);
    }
    private static JSONObject call(KggPracticeClient client, int status, String method, String path, JSONObject body) throws Exception {
        JSONObject result = client.request(method, path, body == null ? "" : body.toString());
        check(result.getInt("status") == status, method + " " + path + " " + result);
        check(!result.toString().contains("\"token\""), "token reaches web content");
        return result.getJSONObject("body");
    }

    private static JSONObject operation(KggPracticeClient client, String operation, String device, String body) throws Exception {
        String answer = client.handle("t1", new JSONObject().put("operation", operation).put("device", device), body);
        check(!answer.contains("test-key-"), "Drive key reaches web content");
        return new JSONObject(answer);
    }
    private static JSONObject drive(KggPracticeClient client, String operation, String device, String body) throws Exception {
        JSONObject answer = operation(client, operation, device, body);
        check(!answer.has("error"), operation + " " + answer);
        return answer;
    }
    private static void refuses(String code, KggPracticeClient client, String operation, String device, String body) throws Exception {
        check(code.equals(operation(client, operation, device, body).optString("error")), operation + " expected " + code);
    }
    private static void post(String url) throws Exception {
        java.net.HttpURLConnection connection = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
        connection.setRequestMethod("POST");
        check(connection.getResponseCode() == 200, url);
    }

    /** For ui_test.cjs: one device per process, one line ["header","body"] in, one answer line out. */
    private static void serve(String google) throws Exception {
        KggPracticeClient client = new KggPracticeClient(new Memory(), google);
        java.io.BufferedReader input = new java.io.BufferedReader(new java.io.InputStreamReader(System.in, java.nio.charset.StandardCharsets.UTF_8));
        java.io.PrintStream output = new java.io.PrintStream(System.out, true, "UTF-8");
        for (String line; (line = input.readLine()) != null; ) {
            JSONArray message = new JSONArray(line);
            JSONObject header = new JSONObject(message.getString(0));
            output.println(client.handle(header.getString("id"), header, message.getString(1)));
        }
    }

    public static void main(String[] args) throws Exception {
        if ("serve".equals(args[0])) { serve(args[1]); return; }
        String address = args[0], fingerprint = args[1], adminPassword = args[2], google = args[3];
        for (String bad : new String[]{"8.8.8.8:8787", "127.0.0.1:8787", "192.168.1.5", "192.168.1.5:0", "192.168.01.5:80", "10.0.0.1:99999", "kgg.example:8787", "192.168.1.5:8787/x", "172.32.0.1:80"})
            check(!KggPracticeClient.privateAddress(bad), bad);
        check(KggPracticeClient.privateAddress("172.31.0.1:8787"), "private address refused");

        String keys = "a=192.168.1.5:8787&f=" + "0a".repeat(32) + "&c=" + "0b".repeat(16);
        KggPracticeLink page = KggPracticeLink.parse("kggpraxis://beitritt?" + keys + "&k=neu");
        check(page != null && page.choice.equals("neu") && page.invite.equals("https://kayus24.github.io/kgg/beitritt/#" + keys), "join link refused");
        for (String bad : new String[]{null, "", "kggpraxis://beitritt?" + keys, "kggpraxis://beitritt?" + keys + "&k=admin", "kggpraxis://beitritt?" + keys + "&k=neu&x=1", "kggpraxis://other?" + keys + "&k=neu", "https://beitritt?" + keys + "&k=neu"})
            check(KggPracticeLink.parse(bad) == null, "join link accepted: " + bad);

        Memory adminMemory = new Memory(), annaMemory = new Memory();
        KggPracticeClient admin = new KggPracticeClient(adminMemory, google), anna = new KggPracticeClient(annaMemory, google);
        fails("not_configured", anna, "/v1/info");
        anna.configure(address, "0".repeat(64));
        fails("wrong_computer", anna, "/v1/info");
        anna.configure(address, fingerprint);
        admin.configure(address, fingerprint);
        fails("invalid_request", anna, "/v1/../state.json");
        fails("invalid_request", anna, "/other");

        check("login_failed".equals(call(admin, 401, "POST", "/v1/login", new JSONObject().put("name", "Kayus").put("password", "falsch")).optString("error")), "wrong password not explained");
        call(admin, 200, "POST", "/v1/login", new JSONObject().put("name", "Kayus").put("password", adminPassword));
        String link = call(admin, 200, "GET", "/v1/admin/join", null).getJSONArray("links").getString(0);
        String code = link.substring(link.indexOf("&c=") + 3);
        check(link.contains("&f=" + fingerprint + "&"), "QR code names another certificate");
        String id = call(anna, 200, "POST", "/v1/register", new JSONObject().put("joinCode", code).put("name", "Anna")
                .put("password", "passwort-1").put("avatar", 2)).getJSONObject("account").getString("id");
        check(anna.status().getBoolean("signedIn"), "not signed in after registration");
        refuses("not_approved", anna, "driveList", "", "");
        fails("invalid_request", anna, "/v1/drive");
        call(admin, 200, "POST", "/v1/admin/accounts/" + id + "/status", new JSONObject().put("status", "approved"));
        String room = call(anna, 200, "GET", "/v1/me", null).getString("roomId");
        JSONObject privacy = new JSONObject().put("patients", false).put("secrets", false).put("debugPayloads", false).put("rawData", false);
        JSONObject document = new JSONObject().put("kind", "kgg_cross_data_safe_sync").put("version", 2).put("schema", "exercise-bank-packages-v2")
                .put("scopes", new JSONArray().put("exerciseBank")).put("exportedAt", "2026-12-30T12:00:00.000Z").put("roomId", room).put("privacy", privacy)
                .put("origin", new JSONObject().put("deviceId", "tablet-a").put("therapistId", "tablet-a").put("displayName", "x").put("roomId", room))
                .put("exerciseBank", new JSONArray().put(new JSONObject().put("id", "ex1").put("name", "Rückenübung")))
                .put("packages", new JSONArray()).put("tombstones", new JSONObject().put("exerciseBank", new JSONArray().put(
                        new JSONObject().put("id", "ex2").put("deleted", true).put("updatedAt", "1970-01-01T00:00:00.000Z"))));
        String entry = id + ".tablet-a";
        check(drive(anna, "driveList", "", "").getJSONArray("documents").length() == 0, "folder not empty");
        refuses("not_found", anna, "driveRead", entry, "");
        drive(anna, "driveWrite", "tablet-a", document.toString());
        refuses("invalid_payload", anna, "driveWrite", "tablet-b", document.toString());
        refuses("invalid_payload", anna, "driveWrite", "tablet-a", new JSONObject(document.toString()).put("patients", new JSONArray()).toString());
        JSONObject listed = drive(admin, "driveList", "", "").getJSONArray("documents").getJSONObject(0);
        check(entry.equals(listed.getString("id")) && !listed.getBoolean("mayDelete") && listed.getString("sha256").length() == 64, "unexpected list " + listed);
        JSONObject shared = drive(admin, "driveRead", entry, "").getJSONObject("document");
        check(shared.getJSONObject("tombstones").getJSONArray("exerciseBank").length() == 0, "deletion without permission reaches others");
        call(admin, 200, "POST", "/v1/admin/accounts/" + id + "/delete-right", new JSONObject().put("allowed", true));
        call(admin, 200, "GET", "/v1/me", null);
        check(drive(admin, "driveRead", entry, "").getJSONObject("document").getJSONObject("tombstones").getJSONArray("exerciseBank").length() == 1, "permitted deletion lost");
        check("Rückenübung".equals(shared.getJSONArray("exerciseBank").getJSONObject(0).getString("name")), "umlauts lost");
        document.getJSONArray("exerciseBank").getJSONObject(0).put("name", "Beinübung");
        post(google + "/test/end-keys"); // Google ended the key early: the app fetches a new one by itself.
        drive(anna, "driveWrite", "tablet-a", document.toString());
        check(drive(anna, "driveList", "", "").getJSONArray("documents").length() == 1, "update made a second file");
        check(drive(admin, "driveRead", entry, "").toString().contains("Beinübung"), "update lost");

        anna.configure(address, fingerprint);
        check(anna.status().getBoolean("signedIn"), "same computer must keep the login");
        call(admin, 200, "POST", "/v1/admin/accounts/" + id + "/status", new JSONObject().put("status", "revoked"));
        call(anna, 200, "GET", "/v1/me", null);
        refuses("not_approved", anna, "driveList", "", "");
        call(admin, 200, "DELETE", "/v1/admin/accounts/" + id, null);
        call(anna, 401, "GET", "/v1/me", null);
        check(!anna.status().getBoolean("signedIn"), "ended login must be forgotten");
        admin.configure(address, "1".repeat(64));
        check(!admin.status().getBoolean("signedIn"), "another computer must not receive the login");
        fails("wrong_computer", admin, "/v1/info");
        System.out.println("Practice client: PASS");
    }
}
