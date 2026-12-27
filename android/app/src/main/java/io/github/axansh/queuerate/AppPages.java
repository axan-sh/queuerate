package io.github.axansh.queuerate;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Bitmap;
import android.net.Uri;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Map;
import java.util.function.Consumer;

/** Shows the pages stored in the app. Every other address is refused or opened in another app. */
final class AppPages extends WebViewClient {
    private static final String HOST = "appassets.androidplatform.net"; // Reserved by Google for this purpose
    static final String START = "https://" + HOST + "/";
    static final String BACKGROUND_SYNC = START + "background-sync";

    private static final Map<String, String> TYPES = Map.of(
            "html", "text/html", "js", "text/javascript", "css", "text/css", "svg", "image/svg+xml");

    private final Context context;
    private final Bridge bridge;
    private final Consumer<Uri> openOutside;
    private final Runnable onCrash;

    private AppPages(Context context, Bridge bridge, Consumer<Uri> openOutside, Runnable onCrash) {
        this.context = context;
        this.bridge = bridge;
        this.openOutside = openOutside;
        this.onCrash = onCrash;
    }

    @SuppressLint("SetJavaScriptEnabled")
    static void setUp(WebView webView, Bridge bridge, Consumer<Uri> openOutside, Runnable onCrash) {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setTextZoom(100);
        webView.addJavascriptInterface(bridge, "QueuerateNative");
        webView.setWebViewClient(new AppPages(webView.getContext(), bridge, openOutside, onCrash));
    }

    @Override
    public void onPageStarted(WebView view, String url, Bitmap favicon) {
        bridge.endSync();
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        if (!HOST.equals(url.getHost())) return null;
        String path = url.getPath() == null ? "" : url.getPath().substring(1);
        String extension = path.substring(path.lastIndexOf('.') + 1);
        // Addresses like /channels belong to the single page of the app
        if (!TYPES.containsKey(extension)) {
            path = "index.html";
            extension = "html";
        }
        try {
            return new WebResourceResponse(TYPES.get(extension), "utf-8", context.getAssets().open("web/" + path));
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", Map.of(),
                    new ByteArrayInputStream(new byte[0]));
        }
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        if (HOST.equals(url.getHost()) && "https".equals(url.getScheme())) return false;
        if (request.isForMainFrame() && "https".equals(url.getScheme())) openOutside.accept(url);
        return true;
    }

    @Override
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        onCrash.run();
        return true;
    }
}
