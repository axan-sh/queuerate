package io.github.axansh.queuerate;

import android.accounts.Account;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.IntentSender;
import android.os.SystemClock;

import com.google.android.gms.auth.api.identity.AuthorizationClient;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;

import java.util.List;

/**
 * Gets access tokens from Google Play services. The app has no client secret and stores no token:
 * Google recognizes it by its package name and signing key, and remembers what the user allowed.
 */
final class GoogleLogin {
    interface Callback {
        void onToken(String token);

        void onError(String message, boolean needsLogin);
    }

    static final int REQUEST_CODE = 1;

    private static final List<Scope> SCOPES = List.of(
            new Scope("https://www.googleapis.com/auth/userinfo.email"),
            new Scope("https://www.googleapis.com/auth/userinfo.profile"),
            new Scope("https://www.googleapis.com/auth/youtube.readonly"),
            new Scope("https://www.googleapis.com/auth/youtube.force-ssl"));
    private static final long REUSE_MILLIS = 30 * 60 * 1000; // Tokens are valid for an hour

    // Shared by the app and the automatic sync. Only kept in memory.
    private static String cachedToken;
    private static long cachedAt;

    private final Context context;
    private final Activity activity; // null in an automatic sync
    private Callback waiting; // For the answer of Google's screen

    GoogleLogin(Context context, Activity activity) {
        this.context = context;
        this.activity = activity;
    }

    private AuthorizationClient client() {
        return activity != null ? Identity.getAuthorizationClient(activity) : Identity.getAuthorizationClient(context);
    }

    /**
     * @param email The account to use, or null to let the user choose
     * @param interactive Whether Google may show a screen to choose an account and allow access
     */
    void getToken(String email, boolean interactive, Callback callback) {
        String token = interactive ? null : getCachedToken();
        if (token != null) {
            callback.onToken(token);
            return;
        }
        AuthorizationRequest.Builder request = AuthorizationRequest.builder().setRequestedScopes(SCOPES);
        if (email != null) request.setAccount(new Account(email, "com.google"));
        client().authorize(request.build())
                .addOnSuccessListener(result -> {
                    if (!result.hasResolution()) {
                        finish(result, callback);
                    } else if (interactive && activity != null) {
                        showGoogleScreen(result.getPendingIntent(), callback);
                    } else {
                        callback.onError("Google asks to log in again", true);
                    }
                })
                .addOnFailureListener(error -> callback.onError(describe(error), needsLogin(error)));
    }

    private void showGoogleScreen(PendingIntent intent, Callback callback) {
        try {
            waiting = callback;
            activity.startIntentSenderForResult(intent.getIntentSender(), REQUEST_CODE, null, 0, 0, 0);
        } catch (IntentSender.SendIntentException e) {
            waiting = null;
            callback.onError("Could not open the Google login", true);
        }
    }

    void onActivityResult(Intent data) {
        Callback callback = waiting;
        waiting = null;
        if (callback == null) return;
        try {
            finish(client().getAuthorizationResultFromIntent(data), callback);
        } catch (ApiException e) {
            callback.onError(describe(e), true);
        }
    }

    private static void finish(AuthorizationResult result, Callback callback) {
        String token = result.getAccessToken();
        if (token == null) {
            callback.onError("Google did not allow access", true);
            return;
        }
        setCachedToken(token);
        callback.onToken(token);
    }

    /** Forget a token that no longer works */
    void invalidate(String token, Runnable onDone) {
        setCachedToken(null);
        if (token.isEmpty()) {
            onDone.run();
            return;
        }
        client().clearToken(ClearTokenRequest.builder().setToken(token).build())
                .addOnCompleteListener(task -> onDone.run());
    }

    private static synchronized String getCachedToken() {
        return SystemClock.elapsedRealtime() - cachedAt < REUSE_MILLIS ? cachedToken : null;
    }

    private static synchronized void setCachedToken(String token) {
        cachedToken = token;
        cachedAt = SystemClock.elapsedRealtime();
    }

    private static boolean needsLogin(Exception error) {
        // Without a connection, logging in again would not help
        return !(error instanceof ApiException e) || e.getStatusCode() != CommonStatusCodes.NETWORK_ERROR;
    }

    private static String describe(Exception error) {
        if (!(error instanceof ApiException e)) return "The Google login is not available";
        return switch (e.getStatusCode()) {
            case CommonStatusCodes.CANCELED -> "The login was canceled";
            case CommonStatusCodes.NETWORK_ERROR -> "No connection to Google";
            case CommonStatusCodes.DEVELOPER_ERROR ->
                    "Google does not know this copy of the app. Whoever built it must register its signing key (see android/README.md).";
            default -> "The Google login failed (code " + e.getStatusCode() + ")";
        };
    }
}
