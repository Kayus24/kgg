package de.kgg.app;

import android.content.Context;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

/** Web access to the practice computer. Answers arrive as "kgg:practice-result" events. */
final class KggPracticeBridge implements AutoCloseable {
    private final ThreadPoolExecutor worker = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(16));
    private final KggPracticeClient client;
    private final Consumer<String> result;

    KggPracticeBridge(Context context, Consumer<String> result) {
        this.result = result;
        // Not part of the Android cloud backup: the file holds the login.
        File file = new File(context.getNoBackupFilesDir(), "kgg-practice.json");
        client = new KggPracticeClient(new KggPracticeClient.Vault() {
            @Override public String read() throws IOException {
                return file.exists() ? new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8) : "";
            }
            @Override public void write(String value) throws IOException {
                File temporary = new File(file.getPath() + ".tmp");
                try (FileOutputStream output = new FileOutputStream(temporary)) {
                    output.write(value.getBytes(StandardCharsets.UTF_8));
                    output.getFD().sync();
                }
                if (!temporary.renameTo(file)) throw new IOException("private_state_failed");
            }
        });
    }

    @JavascriptInterface public int getVersion() { return 1; }

    /** {"id":"…","operation":"status|configure|disconnect|request", …}. False means the request was not accepted. */
    @JavascriptInterface public boolean send(String header, String body) {
        final JSONObject request;
        final String id;
        try {
            request = new JSONObject(header);
            id = request.getString("id");
            if (!id.matches("[A-Za-z0-9_-]{1,64}")) return false;
        } catch (Exception invalid) { return false; }
        try {
            worker.execute(() -> result.accept(answer(id, request, body)));
            return true;
        } catch (RejectedExecutionException full) { return false; }
    }

    private String answer(String id, JSONObject request, String body) {
        JSONObject answer;
        try {
            switch (request.optString("operation")) {
                case "status": answer = client.status(); break;
                case "configure":
                    client.configure(request.getString("address"), request.getString("fingerprint"));
                    answer = client.status();
                    break;
                case "disconnect": client.disconnect(); answer = client.status(); break;
                case "request": answer = client.request(request.optString("method"), request.optString("path"), body); break;
                default: throw new IOException("invalid_request");
            }
            return answer.put("id", id).toString();
        } catch (Exception failure) {
            String code = failure instanceof IOException && failure.getMessage() != null && failure.getMessage().matches("[a-z_]{1,40}")
                    ? failure.getMessage() : "failed";
            return "{\"id\":\"" + id + "\",\"error\":\"" + code + "\"}";
        }
    }

    @Override public void close() { worker.shutdownNow(); }
}
