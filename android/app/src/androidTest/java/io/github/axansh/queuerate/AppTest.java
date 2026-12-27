package io.github.axansh.queuerate;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.os.ParcelFileDescriptor;
import android.util.Log;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.work.ListenableWorker;
import androidx.work.testing.TestListenableWorkerBuilder;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.InputStream;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/** Uses the installed app on a (virtual) phone. The Google login itself needs an account, so it is not covered. */
@RunWith(AndroidJUnit4.class)
public class AppTest {
    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
    private final Context context = instrumentation.getTargetContext();
    private MainActivity activity;

    @Before
    public void start() throws Exception {
        for (String table : new String[]{"channel_tags", "keywords", "videos", "channels", "tags", "account"}) {
            Database.get(context).getWritableDatabase().execSQL("DROP TABLE IF EXISTS " + table);
        }
        open();
        js("localStorage.clear()");
    }

    private void open() {
        activity = (MainActivity) instrumentation.startActivitySync(
                new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    @After
    public void stop() {
        instrumentation.runOnMainSync(activity::finish);
        instrumentation.waitForIdleSync();
    }

    /** Run JavaScript in the app and return its result */
    private Object js(String code) throws Exception {
        CompletableFuture<String> result = new CompletableFuture<>();
        instrumentation.runOnMainSync(() -> activity.getWebView().evaluateJavascript(code, result::complete));
        Object value = new JSONTokener(result.get(20, TimeUnit.SECONDS)).nextValue();
        return value == JSONObject.NULL ? null : value;
    }

    private void waitFor(String condition) throws Exception {
        for (int i = 0; i < 80; i++) {
            if (Boolean.TRUE.equals(js("Boolean(" + condition + ")"))) return;
            Thread.sleep(250);
        }
        throw new AssertionError("Not reached: " + condition + "\nPage: " + js("location.href + ' ' + document.body?.innerText"));
    }

    private void waitForText(String text) throws Exception {
        waitFor("document.body?.innerText.includes(" + JSONObject.quote(text) + ")");
    }

    private void click(String text) throws Exception {
        assertEquals("No button " + text, true, js("(() => { const e = [...document.querySelectorAll('button, a')]"
                + ".find(e => e.textContent.trim() === " + JSONObject.quote(text) + "); e?.click(); return Boolean(e) })()"));
    }

    private void screenshot(String name) throws Exception {
        Thread.sleep(1500);
        try (InputStream output = new ParcelFileDescriptor.AutoCloseInputStream(instrumentation.getUiAutomation()
                .executeShellCommand("screencap -p /sdcard/Download/queuerate-" + name + ".png"))) {
            while (output.read() != -1) ;
        }
    }

    private Object value(String sql) throws Exception {
        JSONArray rows = Database.get(context).query(sql, new JSONArray()).getJSONArray("rows");
        return rows.getJSONArray(0).get(0);
    }

    private void loadDemo() throws Exception {
        waitForText("Login with Google");
        try (InputStream input = instrumentation.getContext().getAssets().open("demo.js")) {
            String result = (String) js(new String(input.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
            assertTrue(result, result.contains("changes"));
        }
        js("location.replace('/')");
        waitForText("Your Watch List");
        waitForText("One Pan, Three Dinners");
    }

    @Test
    public void firstStartShowsTheLogin() throws Exception {
        waitForText("Login with Google");
        waitForText("Your data is stored on this phone");
        screenshot("login");
    }

    @Test
    public void pagesWorkWithTheDatabaseOfThePhone() throws Exception {
        loadDemo();
        screenshot("dashboard");

        js("document.querySelector('button[title=\"Mark as watched\"]').click()");
        waitFor("document.querySelector('button[title^=\"Marked as watched\"]')");
        assertEquals(1L, ((Number) value("SELECT COUNT(*) FROM videos WHERE status = 1")).longValue());

        click("Channels");
        waitForText("6 of 6 active channels shown");
        screenshot("channels");

        js("history.pushState(null, '', '/settings'); location.reload()");
        waitForText("Your Data Statistics");
        waitForText("To bring over your data");
        assertEquals(false, js("document.body.innerText.includes('Open on Phone')"));
        screenshot("settings");
    }

    @Test
    public void dataSurvivesClosingTheApp() throws Exception {
        loadDemo();
        stop();
        open();
        waitForText("One Pan, Three Dinners");
    }

    @Test
    public void databaseKeepsTypesAndUndoesFailedBatches() throws Exception {
        Database database = Database.get(context);
        waitForText("Login with Google");
        database.batch(new JSONArray("[[\"INSERT INTO tags (name, created_at) VALUES (?, ?)\", [\"\u00e9'\ud83d\ude00\", \"now\"]]]"));
        JSONObject result = database.query("SELECT id, name, NULL, ? FROM tags LIMIT ?", new JSONArray("[1.5, 1]"));
        assertEquals("[[1,\"\u00e9'\ud83d\ude00\",null,1.5]]", result.getJSONArray("rows").toString());
        String failed = (String) js("QueuerateNative.batch(JSON.stringify([['DELETE FROM tags', []], ['nonsense', []]]))");
        assertTrue(failed, failed.contains("error"));
        assertEquals(1L, ((Number) value("SELECT COUNT(*) FROM tags")).longValue());
    }

    @Test
    public void onlyGoogleAndYouTubeCanBeReached() throws Exception {
        waitForText("Login with Google");
        String request = "window.answer = null; new Promise((done, fail) => { const old = window.__queuerateDone;"
                + "window.__queuerateDone = (id, ok, value) => id === 'test' ? (window.answer = JSON.stringify({ ok, value })) : old(id, ok, value) });"
                + "QueuerateNative.http('test', 'GET', '%s', '{}')";
        for (String url : new String[]{"https://example.com/", "http://www.youtube.com/", "file:///etc/hosts"}) {
            js(String.format(request, url));
            waitFor("window.answer");
            assertTrue(url, ((String) js("window.answer")).contains("\"ok\":false"));
        }
        js(String.format(request, "https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw"));
        waitFor("window.answer");
        // Not a failure of the app if YouTube blocks the test computer
        Log.i("QueuerateTest", "Feed: " + ((String) js("window.answer.slice(0, 200)")));
    }

    @Test
    public void automaticSyncEndsWithoutAnAccountOnThePhone() throws Exception {
        assertEquals(ListenableWorker.Result.success(), runWorker()); // Not logged in: nothing to do

        loadDemo();
        assertNull(js("QueuerateNative.getSyncState()"));
        assertEquals(ListenableWorker.Result.success(), runWorker()); // Synced an hour ago: not due
        assertNull(js("QueuerateNative.getSyncState()"));

        Database.get(context).getWritableDatabase().execSQL("UPDATE channels SET last_synced = '2026-01-01T00:00:00'");
        assertEquals(ListenableWorker.Result.success(), runWorker());
        JSONObject state = new JSONObject((String) js("QueuerateNative.getSyncState()"));
        assertEquals("failed", state.getString("status")); // There is no Google account on the test phone
        assertFalse(state.isNull("error"));
        Log.i("QueuerateTest", "Automatic sync: " + state);
    }

    private ListenableWorker.Result runWorker() throws Exception {
        return TestListenableWorkerBuilder.from(context, SyncWorker.class).build().startWork().get(90, TimeUnit.SECONDS);
    }
}
