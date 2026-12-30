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

    public static void main(String[] args) throws Exception {
        String address = args[0], fingerprint = args[1], adminPassword = args[2];
        for (String bad : new String[]{"8.8.8.8:8787", "127.0.0.1:8787", "192.168.1.5", "192.168.1.5:0", "192.168.01.5:80", "10.0.0.1:99999", "kgg.example:8787", "192.168.1.5:8787/x", "172.32.0.1:80"})
            check(!KggPracticeClient.privateAddress(bad), bad);
        check(KggPracticeClient.privateAddress("172.31.0.1:8787"), "private address refused");

        Memory adminMemory = new Memory(), annaMemory = new Memory();
        KggPracticeClient admin = new KggPracticeClient(adminMemory), anna = new KggPracticeClient(annaMemory);
        fails("not_configured", anna, "/v1/info");
        anna.configure(address, "0".repeat(64));
        fails("wrong_computer", anna, "/v1/info");
        anna.configure(address, fingerprint);
        admin.configure(address, fingerprint);
        fails("invalid_request", anna, "/v1/../state.json");
        fails("invalid_request", anna, "/other");

        call(admin, 200, "POST", "/v1/login", new JSONObject().put("name", "Kayus").put("password", adminPassword));
        String code = call(admin, 200, "GET", "/v1/admin/join", null).getString("joinCode");
        String id = call(anna, 200, "POST", "/v1/register", new JSONObject().put("joinCode", code).put("name", "Anna")
                .put("password", "passwort-1").put("avatar", 2)).getJSONObject("account").getString("id");
        check(anna.status().getBoolean("signedIn"), "not signed in after registration");
        call(anna, 403, "GET", "/v1/sync", null);
        call(admin, 200, "POST", "/v1/admin/accounts/" + id + "/status", new JSONObject().put("status", "approved"));
        String room = call(anna, 200, "GET", "/v1/me", null).getString("roomId");
        JSONObject privacy = new JSONObject().put("patients", false).put("secrets", false).put("debugPayloads", false).put("rawData", false);
        JSONObject document = new JSONObject().put("kind", "kgg_cross_data_safe_sync").put("version", 2).put("schema", "exercise-bank-packages-v2")
                .put("scopes", new JSONArray().put("exerciseBank")).put("exportedAt", "2026-12-30T12:00:00.000Z").put("roomId", room).put("privacy", privacy)
                .put("origin", new JSONObject().put("deviceId", "tablet-a").put("therapistId", "tablet-a").put("displayName", "x").put("roomId", room))
                .put("exerciseBank", new JSONArray().put(new JSONObject().put("id", "ex1").put("name", "Rückenübung")))
                .put("packages", new JSONArray()).put("tombstones", new JSONObject().put("exerciseBank", new JSONArray()));
        call(anna, 200, "PUT", "/v1/sync", document);
        JSONObject shared = call(admin, 200, "GET", "/v1/sync/tablet-a", null);
        check("Rückenübung".equals(shared.getJSONArray("exerciseBank").getJSONObject(0).getString("name")), "umlauts lost");

        anna.configure(address, fingerprint);
        check(anna.status().getBoolean("signedIn"), "same computer must keep the login");
        call(admin, 200, "POST", "/v1/admin/accounts/" + id + "/status", new JSONObject().put("status", "revoked"));
        call(anna, 403, "GET", "/v1/sync", null);
        call(admin, 200, "DELETE", "/v1/admin/accounts/" + id, null);
        call(anna, 401, "GET", "/v1/me", null);
        check(!anna.status().getBoolean("signedIn"), "ended login must be forgotten");
        admin.configure(address, "1".repeat(64));
        check(!admin.status().getBoolean("signedIn"), "another computer must not receive the login");
        fails("wrong_computer", admin, "/v1/info");
        System.out.println("Practice client: PASS");
    }
}
