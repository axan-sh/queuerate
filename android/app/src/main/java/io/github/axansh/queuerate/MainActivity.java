package io.github.axansh.queuerate;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.function.Consumer;

public class MainActivity extends Activity {
    private static final int CHOOSE_FILE = 2;
    private static final int SAVE_FILE = 3;

    private WebView webView;
    private Bridge bridge;
    private ValueCallback<Uri[]> onFileChosen;
    private String contentToSave;
    private Consumer<Boolean> onFileSaved;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        webView = new WebView(this);
        bridge = new Bridge(this, webView, this, null);
        AppPages.setUp(webView, bridge, this::openOutside, this::recreate);
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                return chooseFile(callback);
            }
        });

        FrameLayout root = new FrameLayout(this);
        root.addView(webView);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return insets;
            // Newer Android versions draw apps behind the system bars and the keyboard
            Insets bars = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsets.CONSUMED;
        });
        setContentView(root);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }
        webView.loadUrl(AppPages.START);
        SyncWorker.schedule(this);
    }

    WebView getWebView() {
        return webView;
    }

    @Override
    @SuppressWarnings("deprecation")
    @SuppressLint("GestureBackNavigation") // Only for Android 12 and older; see onCreate()
    public void onBackPressed() {
        goBack();
    }

    private void goBack() {
        if (webView.canGoBack()) webView.goBack();
        else moveTaskToBack(true); // Keeps a running sync alive
    }

    private void openOutside(Uri url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException ignored) {
            // No browser and no YouTube app
        }
    }

    private boolean chooseFile(ValueCallback<Uri[]> callback) {
        if (onFileChosen != null) onFileChosen.onReceiveValue(null);
        onFileChosen = callback;
        try {
            startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), CHOOSE_FILE);
            return true;
        } catch (ActivityNotFoundException e) {
            onFileChosen = null;
            return false;
        }
    }

    /** Ask where to save a file. Calls back with true, false if the user canceled, or null if it failed. */
    void saveFile(String name, String content, Consumer<Boolean> callback) {
        contentToSave = content;
        onFileSaved = callback;
        try {
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("application/json")
                    .putExtra(Intent.EXTRA_TITLE, name), SAVE_FILE);
        } catch (ActivityNotFoundException e) {
            finishSaving(null);
        }
    }

    private void finishSaving(Boolean result) {
        Consumer<Boolean> callback = onFileSaved;
        onFileSaved = null;
        contentToSave = null;
        if (callback != null) callback.accept(result);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        Uri file = resultCode == RESULT_OK && data != null ? data.getData() : null;
        if (requestCode == GoogleLogin.REQUEST_CODE) {
            bridge.login().onActivityResult(data);
        } else if (requestCode == CHOOSE_FILE && onFileChosen != null) {
            onFileChosen.onReceiveValue(file == null ? null : new Uri[]{file});
            onFileChosen = null;
        } else if (requestCode == SAVE_FILE) {
            if (file == null || contentToSave == null) {
                finishSaving(false);
                return;
            }
            try (OutputStream output = getContentResolver().openOutputStream(file)) {
                output.write(contentToSave.getBytes(StandardCharsets.UTF_8));
                finishSaving(true);
            } catch (IOException | NullPointerException | SecurityException e) {
                finishSaving(null);
            }
        }
    }

    @Override
    protected void onDestroy() {
        ((FrameLayout) webView.getParent()).removeView(webView);
        bridge.close();
        super.onDestroy();
    }
}
