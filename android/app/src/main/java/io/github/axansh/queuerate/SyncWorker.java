package io.github.axansh.queuerate;

import android.content.Context;
import android.database.sqlite.SQLiteException;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;

import androidx.annotation.NonNull;
import androidx.concurrent.futures.CallbackToFutureAdapter;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ListenableWorker;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.WorkerParameters;

import com.google.common.util.concurrent.ListenableFuture;

import org.json.JSONArray;
import org.json.JSONException;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.concurrent.TimeUnit;

/**
 * Syncs while the app is closed, by opening the pages without showing them. Android decides when
 * exactly this runs. It checks every hour, and syncs if the last sync is four hours ago.
 */
public class SyncWorker extends ListenableWorker {
    private static final long SYNC_INTERVAL_SECONDS = 4 * 60 * 60;

    private final Handler main = new Handler(Looper.getMainLooper());
    private Bridge bridge; // Only used on the main thread

    public SyncWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    static void schedule(Context context) {
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(SyncWorker.class, 1, TimeUnit.HOURS)
                .setInitialDelay(1, TimeUnit.HOURS)
                .setConstraints(new Constraints.Builder()
                        .setRequiredNetworkType(NetworkType.CONNECTED).setRequiresBatteryNotLow(true).build())
                .build();
        WorkManager.getInstance(context)
                .enqueueUniquePeriodicWork("sync", ExistingPeriodicWorkPolicy.UPDATE, request);
    }

    @NonNull
    @Override
    public ListenableFuture<Result> startWork() {
        return CallbackToFutureAdapter.getFuture(completer -> {
            main.post(() -> {
                if (isStopped() || !isDue()) {
                    completer.set(Result.success());
                    return;
                }
                // A failed sync is not repeated right away; the next check is in an hour
                Runnable finish = () -> {
                    close();
                    completer.set(Result.success());
                };
                try {
                    WebView webView = new WebView(getApplicationContext());
                    bridge = new Bridge(getApplicationContext(), webView, null, finish);
                    AppPages.setUp(webView, bridge, url -> { }, finish);
                    webView.loadUrl(AppPages.BACKGROUND_SYNC);
                } catch (RuntimeException e) { // For example while the WebView is being updated
                    finish.run();
                }
            });
            return "sync";
        });
    }

    private boolean isDue() {
        try {
            JSONArray rows = Database.get(getApplicationContext()).query(
                    "SELECT (SELECT MAX(last_synced) FROM channels) FROM account WHERE logged_in = 1",
                    new JSONArray()).getJSONArray("rows");
            if (rows.length() == 0) return false;
            JSONArray row = rows.getJSONArray(0);
            return row.isNull(0) || LocalDateTime.parse(row.getString(0)).toEpochSecond(ZoneOffset.UTC)
                    <= Instant.now().getEpochSecond() - SYNC_INTERVAL_SECONDS;
        } catch (SQLiteException | JSONException | java.time.DateTimeException e) {
            return false; // Not logged in yet, so there are no tables
        }
    }

    private void close() {
        if (bridge != null) bridge.close();
        bridge = null;
    }

    @Override
    public void onStopped() {
        main.post(this::close);
    }
}
