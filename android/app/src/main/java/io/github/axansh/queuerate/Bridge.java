package io.github.axansh.queuerate;

import android.app.Activity;
import android.content.Context;
import android.database.sqlite.SQLiteException;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * What the pages can do on the phone (window.QueuerateNative, see frontend/src/android/native.js).
 * Only pages of the app ever run in its web views, so nothing else can call these methods.
 */
final class Bridge {
    private static final String API_HOST = "www.googleapis.com";
    private static final String FEED_HOST = "www.youtube.com";
    private static final int TIMEOUT_MILLIS = 20_000;
    private static final int MAX_RESPONSE_BYTES = 20_000_000;

    // Shared by the app and the automatic sync, so that only one sync runs at a time
    private static final Object SYNC_LOCK = new Object();
    private static String syncState;
    private static Bridge syncOwner;

    // Not webView.post(): that waits until the page is on screen, which never happens in an automatic sync
    private final Handler main = new Handler(Looper.getMainLooper());
    private final WebView webView;
    private final Database database;
    private final GoogleLogin login;
    private final MainActivity activity; // null in an automatic sync
    private final Runnable onBackgroundSyncDone; // null in the app
    private final ExecutorService requests = Executors.newFixedThreadPool(8);
    private volatile boolean closed;

    Bridge(Context context, WebView webView, MainActivity activity, Runnable onBackgroundSyncDone) {
        this.webView = webView;
        this.activity = activity;
        this.onBackgroundSyncDone = onBackgroundSyncDone;
        database = Database.get(context);
        login = new GoogleLogin(context, (Activity) activity);
    }

    GoogleLogin login() {
        return login;
    }

    // --- Database ---

    @JavascriptInterface
    public String query(String sql, String args) {
        try {
            return database.query(sql, new JSONArray(args)).toString();
        } catch (SQLiteException | IllegalStateException | IllegalArgumentException | JSONException e) {
            return error(e);
        }
    }

    @JavascriptInterface
    public String batch(String statements) {
        try {
            return database.batch(new JSONArray(statements)).toString();
        } catch (SQLiteException | IllegalStateException | IllegalArgumentException | JSONException e) {
            return error(e);
        }
    }

    private static String error(Exception e) {
        return "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
    }

    // --- Requests to Google and YouTube ---

    @JavascriptInterface
    public void http(String id, String method, String url, String headers) {
        if (closed) return;
        requests.execute(() -> {
            try {
                resolve(id, request(method, new URL(url), new JSONObject(headers)));
            } catch (IOException | JSONException | SecurityException e) {
                reject(id, "No connection: " + e.getMessage(), false);
            }
        });
    }

    private static String request(String method, URL url, JSONObject headers) throws IOException, JSONException {
        boolean isApi = url.getHost().equals(API_HOST);
        if (!url.getProtocol().equals("https") || !(isApi || url.getHost().equals(FEED_HOST))) {
            throw new IOException("This address is not allowed");
        }
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        try {
            connection.setRequestMethod(method);
            connection.setConnectTimeout(TIMEOUT_MILLIS);
            connection.setReadTimeout(TIMEOUT_MILLIS);
            connection.setInstanceFollowRedirects(false); // A redirect must not receive the token
            if (isApi) {
                for (Iterator<String> names = headers.keys(); names.hasNext(); ) {
                    String name = names.next();
                    connection.setRequestProperty(name, headers.getString(name));
                }
            }
            int status = connection.getResponseCode();
            try (InputStream body = status < 400 ? connection.getInputStream() : connection.getErrorStream()) {
                return new JSONObject().put("status", status).put("body", body == null ? "" : read(body)).toString();
            }
        } finally {
            connection.disconnect();
        }
    }

    private static String read(InputStream input) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[16_384];
        for (int count; (count = input.read(buffer)) != -1; ) {
            output.write(buffer, 0, count);
            if (output.size() > MAX_RESPONSE_BYTES) throw new IOException("The answer is too large");
        }
        return new String(output.toByteArray(), StandardCharsets.UTF_8);
    }

    // --- Google login ---

    @JavascriptInterface
    public void getToken(String id, boolean interactive) {
        String email = interactive ? null : getEmail();
        main.post(() -> login.getToken(email, interactive, new GoogleLogin.Callback() {
            @Override
            public void onToken(String token) {
                resolve(id, JSONObject.quote(token));
            }

            @Override
            public void onError(String message, boolean needsLogin) {
                reject(id, message, needsLogin);
            }
        }));
    }

    private String getEmail() {
        try {
            JSONArray rows = database.query("SELECT email FROM account WHERE logged_in = 1", new JSONArray()).getJSONArray("rows");
            return rows.length() == 0 ? null : rows.getJSONArray(0).getString(0);
        } catch (SQLiteException | JSONException e) {
            return null;
        }
    }

    @JavascriptInterface
    public void invalidateToken(String id, String token) {
        main.post(() -> login.invalidate(token, () -> resolve(id, "true")));
    }

    // --- Status of the sync ---

    @JavascriptInterface
    public String getSyncState() {
        synchronized (SYNC_LOCK) {
            return syncState;
        }
    }

    @JavascriptInterface
    public boolean tryStartSync(String state) {
        synchronized (SYNC_LOCK) {
            if (closed || isRunning()) return false;
            syncState = state;
            syncOwner = this;
            return true;
        }
    }

    @JavascriptInterface
    public void setSyncState(String state) {
        synchronized (SYNC_LOCK) {
            if (syncOwner == this) syncState = state;
        }
    }

    private static boolean isRunning() {
        try {
            return syncState != null && new JSONObject(syncState).getString("status").equals("running");
        } catch (JSONException e) {
            return false;
        }
    }

    @JavascriptInterface
    public void finishBackgroundSync(boolean completed) {
        if (onBackgroundSyncDone != null) main.post(onBackgroundSyncDone);
    }

    // --- Files ---

    @JavascriptInterface
    public void saveFile(String id, String name, String content) {
        if (activity == null) return;
        main.post(() -> activity.saveFile(name, content, saved -> {
            if (saved == null) reject(id, "Could not save the file", false);
            else resolve(id, saved.toString());
        }));
    }

    // --- Answers ---

    private void resolve(String id, String json) {
        answer(id, true, json);
    }

    private void reject(String id, String message, boolean needsLogin) {
        answer(id, false, "{\"message\":" + JSONObject.quote(message) + ",\"needsLogin\":" + needsLogin + "}");
    }

    private void answer(String id, boolean ok, String json) {
        main.post(() -> {
            if (closed) return;
            webView.evaluateJavascript("window.__queuerateDone(" + JSONObject.quote(id) + "," + ok + "," + json + ")", null);
        });
    }

    /** A sync runs inside a page, so it ends when the page is closed or loaded again */
    void endSync() {
        synchronized (SYNC_LOCK) {
            if (syncOwner == this && isRunning()) {
                try {
                    syncState = new JSONObject(syncState).put("status", "failed")
                            .put("finished_at", java.time.Instant.now().toString())
                            .put("error", "The sync was interrupted. Please try again.").toString();
                } catch (JSONException e) {
                    syncState = null;
                }
            }
            if (syncOwner == this) syncOwner = null;
        }
    }

    void close() {
        closed = true;
        endSync();
        requests.shutdownNow();
        webView.destroy();
    }
}
