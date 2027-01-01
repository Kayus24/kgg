package de.kgg.app;

import android.Manifest;
import android.app.Activity;
import android.app.Dialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.SharedPreferences;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Environment;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.provider.Settings;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.util.Base64;
import android.webkit.ValueCallback;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.JavascriptInterface;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.window.OnBackInvokedDispatcher;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQUEST = 4201;
    private static final int CAMERA_PERMISSION_REQUEST = 4202;
    private static final int WEB_CAMERA_PERMISSION_REQUEST = 4203;
    private static final int PREVIEW_NOTIFICATION_PERMISSION_REQUEST = 4204;
    private static final int WEB_VIDEO_CAPTURE_VERSION = 1;
    private static final int RELEASE_HTML_REQUEST = 4301;
    private static final int ANDROID_SHELL_VERSION = 406;
    private static final int BUNDLED_WEB_VERSION = BuildConfig.KGG_BUNDLED_WEB_ROLLOUT_CODE;
    private static final String BUILD_TIME = "2026-07-01T00:00:00+02:00";
    private static final String BUILD_CODE = "v406-responsive-drive";
    private static final int MAX_HTML_UPDATE_BYTES = 5_500_000;
    private static final int MAX_APK_UPDATE_BYTES = 80_000_000;
    private static final long APK_UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000L;
    private static final long PREVIEW_STATUS_FOREGROUND_INTERVAL_MS = 30_000L;
    private static final String PREVIEW_STATUS_WORK_NAME = "kgg-preview-status-monitor";
    private static final String BUNDLED_COLLEAGUE_APP_ASSET =
            "www/KGG_APP_KOLLEGEN_v389_flow_stability.html";
    private static final String BUNDLED_ADMIN_APP_ASSET =
            "admin.html";
    private static final String BUNDLED_COLLEAGUE_APP_ASSET_V2 =
            "colleague.html";
    private static final String BUNDLED_PREVIEW_APP_ASSET =
            "preview.html";
    private static final String UPDATE_MANIFEST_URL =
            "https://kayus24.github.io/kgg/therapist-app/android_update_manifest.json";
    private static final String PREVIEW_MANIFEST_URL =
            "https://raw.githubusercontent.com/Kayus24/kgg/gpt-preview/previews/index.json";
    private static final String TRUSTED_UPDATE_PREFIX =
            "https://kayus24.github.io/kgg/therapist-app/";
    private static final String TRUSTED_PREVIEW_PREFIX =
            "https://raw.githubusercontent.com/Kayus24/kgg/gpt-preview/previews/";
    private static final String COCKPIT_DEEP_LINK_PREFIX = "KGGTC1:";
    private static final String COCKPIT_DEEP_LINK_HOST = "kayus24.github.io";
    private static final String COCKPIT_DEEP_LINK_PATH = "/kgg/kgg-update/index.html";
    private static final int MAX_COCKPIT_DEEP_LINK_CHARS = 30_000;
    private static final int MAX_COCKPIT_DELIVERY_ATTEMPTS = 25;
    private static final String UPDATE_PREFS = "kgg_android_update_prefs";
    private static final String PREF_WEB_VERSION = "current_web_version";
    private static final String PREF_ROLLOUT_CODE = "current_rollout_code_v2";
    private static final String PREF_RELEASE_ID = "current_release_id_v2";
    private static final String PREF_PENDING_HEALTH = "pending_web_health_v2";
    private static final String PREF_PREVIOUS_ROLLOUT = "previous_rollout_code_v2";
    private static final String PREF_PREVIOUS_RELEASE = "previous_release_id_v2";
    private static final String PREF_LAST_APK_CHECK_AT = "last_apk_check_at";
    private static final String PREF_BUNDLED_BUILD_CODE = "bundled_build_code";
    private static final String PREF_BUNDLED_ASSET = "bundled_asset";
    private static final String PREF_PENDING_APK_PATH = "pending_apk_path";
    private static final String PREF_PENDING_APK_VERSION = "pending_apk_version";
    private static final String PREF_PENDING_APK_INSTALL_REQUESTED = "pending_apk_install_requested";
    private static final String LOCAL_WEB_FILE_NAME = "kgg_android_current.html";
    private static final String PREVIOUS_WEB_FILE_NAME = "kgg_android_previous.html";
    private static final String APK_MIME_TYPE = "application/vnd.android.package-archive";

    private WebView webView;
    private KggDriveSyncBridge driveSyncBridge;
    private KggAsyncSyncBridge asyncSyncBridge;
    private KggPracticeBridge practiceBridge;
    private KggPracticeLink pendingPracticeLink;
    private KggPracticeLink askedPracticeLink;
    private KggPracticeLink practiceLinkAfterReload;
    private ValueCallback<Uri[]> filePathCallback;
    private WebChromeClient.FileChooserParams pendingFileChooserParams;
    private PermissionRequest pendingWebCameraRequest;
    private Uri cameraCaptureUri;
    private String nextFileChooserMode = "";
    private boolean pendingForceCamera;
    private KggReleaseController releaseController;
    private String pendingCockpitCode = "";
    private int pendingCockpitDeliveryAttempts;
    private final Handler previewStatusHandler = new Handler(Looper.getMainLooper());
    private final AtomicBoolean previewStatusRequestRunning = new AtomicBoolean(false);
    private boolean previewStatusPolling;
    private String lastPreviewSuccessRunId = "";
    private final Runnable previewStatusPoll = new Runnable() {
        @Override
        public void run() {
            if (!previewStatusPolling || !isPreviewProfile()) {
                return;
            }
            if (previewStatusRequestRunning.compareAndSet(false, true)) {
                new Thread(() -> {
                    try {
                        KggPreviewStatus status = KggPreviewStatusClient.fetch();
                        KggPreviewStatusNotifier.notifyIfChanged(MainActivity.this, status);
                        if (status != null && status.isSuccess() && !status.runId.equals(lastPreviewSuccessRunId)) {
                            lastPreviewSuccessRunId = status.runId;
                            checkForPreviewWebAppUpdate();
                        }
                    } catch (Exception ignored) {
                    } finally {
                        previewStatusRequestRunning.set(false);
                        if (previewStatusPolling) {
                            previewStatusHandler.postDelayed(this, PREVIEW_STATUS_FOREGROUND_INTERVAL_MS);
                        }
                    }
                }, "kgg-preview-status").start();
            } else {
                previewStatusHandler.postDelayed(this, PREVIEW_STATUS_FOREGROUND_INTERVAL_MS);
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureSystemBars();
        webView = new WebView(this);
        setContentView(webView);
        configureWebView();
        configureBackHandling();
        rollbackUnhealthyPendingUpdate();
        prepareLocalWebApp();
        String initialCockpitCode = extractCockpitCode(getIntent());
        webView.loadUrl(initialCockpitCode == null
                ? localWebAppUrl()
                : localWebAppUrlWithCockpit(initialCockpitCode));
        if (initialCockpitCode == null && hasCockpitParameter(getIntent())) {
            webView.post(() -> showCockpitLinkError());
        }
        // Reopening from the recent apps list repeats the old intent; do not ask again then.
        if (savedInstanceState == null && (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) {
            openPracticeLink(getIntent());
        }
        checkForWebAppUpdate();
        if (isPreviewProfile()) {
            configurePreviewStatusMonitoring();
        } else {
            checkForAndroidAppUpdate(false);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (openPracticeLink(intent)) {
            return;
        }
        String cockpitCode = extractCockpitCode(intent);
        if (cockpitCode == null) {
            if (hasCockpitParameter(intent)) {
                showCockpitLinkError();
            }
            return;
        }
        queueCockpitCode(cockpitCode);
    }

    private boolean openPracticeLink(Intent intent) {
        String raw = intent == null ? null : intent.getDataString();
        if (!KggPracticeLink.isPracticeLink(raw)) {
            return false;
        }
        KggPracticeLink link = KggPracticeLink.parse(raw);
        if (link == null) {
            showPracticeLinkError();
        } else {
            pendingPracticeLink = link;
            Toast.makeText(this, "Praxis-Link wird geöffnet. Beim ersten Mal dauert das kurz.", Toast.LENGTH_LONG).show();
            deliverPracticeLink(link, 480);
        }
        return true;
    }

    /** The first start after the installation is slow, so the link is offered again for about two minutes. */
    private void deliverPracticeLink(KggPracticeLink link, int attemptsLeft) {
        if (webView == null || isDestroyed() || pendingPracticeLink != link) {
            return;
        }
        String script = "(function(){var api=window.KGGPractice;"
                + "return document.getElementById('kggPracticeOpen')&&api&&api.offerInvite?api.offerInvite("
                + JSONObject.quote(link.invite) + "," + JSONObject.quote(link.choice) + "):false;})()";
        webView.evaluateJavascript(script, result -> {
            if (pendingPracticeLink != link) {
                return;
            }
            if ("true".equals(result)) {
                pendingPracticeLink = null;
                askedPracticeLink = link;
            } else if (attemptsLeft > 1 && webView != null) {
                webView.postDelayed(() -> deliverPracticeLink(link, attemptsLeft - 1), 250L);
            } else {
                pendingPracticeLink = null;
                showPracticeLinkError();
            }
        });
    }

    /** A fresh installation often loads an update right away. A question that is still open must survive that. */
    private void reloadUpdatedWebApp() {
        String script = "(function(){var box=document.getElementById('kggPracticeModal');return !!box&&box.classList.contains('open');})()";
        webView.evaluateJavascript(script, open -> {
            if (webView == null || isDestroyed()) {
                return;
            }
            practiceLinkAfterReload = pendingPracticeLink != null ? pendingPracticeLink : "true".equals(open) ? askedPracticeLink : null;
            pendingPracticeLink = null;
            webView.loadUrl(localWebAppUrl());
        });
    }

    private void showPracticeLinkError() {
        Toast.makeText(this, "Praxis-Link konnte nicht geöffnet werden. Bitte den QR-Code in der App scannen.", Toast.LENGTH_LONG).show();
    }

    private void configureBackHandling() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    this::handleAndroidBack
            );
        }
    }

    private void configureSystemBars() {
        Window window = getWindow();
        if (window == null) {
            return;
        }
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS | WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
        window.setStatusBarColor(Color.rgb(238, 244, 251));
        window.setNavigationBarColor(Color.rgb(238, 244, 251));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            int flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            window.getDecorView().setSystemUiVisibility(flags);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        dispatchNativeSyncEvent("kgg:native-sync-resume");
        installPendingApkIfAllowed();
        checkForWebAppUpdate();
        if (isPreviewProfile()) {
            startPreviewStatusPolling();
        } else {
            checkForAndroidAppUpdate(false);
        }
    }

    @Override
    protected void onPause() {
        stopPreviewStatusPolling();
        super.onPause();
    }
    @Override protected void onDestroy(){
        if(asyncSyncBridge!=null)asyncSyncBridge.close();
        if(practiceBridge!=null)practiceBridge.close();
        super.onDestroy();
    }

    private void configurePreviewStatusMonitoring() {
        if (BuildConfig.KGG_PREVIEW_STATUS_URL.trim().isEmpty()) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    PREVIEW_NOTIFICATION_PERMISSION_REQUEST
            );
        }
        Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
                KggPreviewStatusWorker.class,
                15,
                TimeUnit.MINUTES
        ).setConstraints(constraints).build();
        WorkManager.getInstance(getApplicationContext()).enqueueUniquePeriodicWork(
                PREVIEW_STATUS_WORK_NAME,
                ExistingPeriodicWorkPolicy.UPDATE,
                request
        );
    }

    private void startPreviewStatusPolling() {
        if (BuildConfig.KGG_PREVIEW_STATUS_URL.trim().isEmpty()) {
            return;
        }
        previewStatusPolling = true;
        previewStatusHandler.removeCallbacks(previewStatusPoll);
        previewStatusHandler.post(previewStatusPoll);
    }

    private void stopPreviewStatusPolling() {
        previewStatusPolling = false;
        previewStatusHandler.removeCallbacks(previewStatusPoll);
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);

        KggSyncBridge localSync=null;
        if (!BuildConfig.KGG_ISOLATED_PREVIEW_TEST) {
            localSync=new KggSyncBridge(this);webView.addJavascriptInterface(localSync,"KGGAndroidSync");
        }
        driveSyncBridge = new KggDriveSyncBridge(this, () -> dispatchNativeSyncEvent("kgg:native-sync-ready"));
        webView.addJavascriptInterface(driveSyncBridge, "KGGAndroidDriveSync");
        // The isolated Preview intentionally supplies its own empty-mesh shim.
        if(localSync!=null){
            asyncSyncBridge=new KggAsyncSyncBridge(localSync,driveSyncBridge,this::dispatchNativeSyncResult,
                    ()->dispatchNativeSyncEvent("kgg:native-sync-ready"));
            webView.addJavascriptInterface(asyncSyncBridge,"KGGAndroidSyncAsync");
        }
        // The isolated Preview must stay without any real sync target.
        if (!BuildConfig.KGG_ISOLATED_PREVIEW_TEST) {
            practiceBridge=new KggPracticeBridge(this,this::dispatchPracticeResult);
            webView.addJavascriptInterface(practiceBridge,"KGGAndroidPractice");
        }
        webView.addJavascriptInterface(new KggAppBridge(), "KGGAndroidApp");
        webView.addJavascriptInterface(new KggPdfBridge(), "KGGAndroidPdf");
        releaseController = KggReleaseControllerFactory.attach(this, webView);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (practiceLinkAfterReload != null) {
                    pendingPracticeLink = practiceLinkAfterReload;
                    practiceLinkAfterReload = null;
                    deliverPracticeLink(pendingPracticeLink, 480);
                }
                if (BuildConfig.KGG_ISOLATED_PREVIEW_TEST) {
                    injectAssetScript("android/kgg_isolated_preview_sync_setup.js");
                }
                injectAssetScript("android/kgg_android_sync_bootstrap.js");
                KggReleaseControllerFactory.onPageFinished(MainActivity.this);
                deliverPendingCockpitCode();
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> handleWebPermissionRequest(request));
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                runOnUiThread(() -> {
                    if (pendingWebCameraRequest == request) {
                        pendingWebCameraRequest = null;
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(
                    WebView webView,
                    ValueCallback<Uri[]> filePathCallback,
                    FileChooserParams fileChooserParams
            ) {
                if (MainActivity.this.filePathCallback != null) {
                    MainActivity.this.filePathCallback.onReceiveValue(null);
                }
                MainActivity.this.filePathCallback = filePathCallback;
                cameraCaptureUri = null;
                boolean forceCamera = consumeNextFileChooserMode().equals("camera");
                boolean wantsCamera = forceCamera || isCameraCaptureRequest(fileChooserParams);
                if (wantsCamera && !hasCameraPermission()) {
                    pendingFileChooserParams = fileChooserParams;
                    pendingForceCamera = forceCamera;
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA_PERMISSION_REQUEST);
                    return true;
                }
                Intent intent = wantsCamera ? createCameraCaptureIntent() : null;
                pendingFileChooserParams = null;
                pendingForceCamera = false;
                if (intent == null && !forceCamera) {
                    intent = fileChooserParams.createIntent();
                } else if (intent == null) {
                    MainActivity.this.filePathCallback = null;
                    Toast.makeText(MainActivity.this, "Kamera konnte nicht geoeffnet werden", Toast.LENGTH_SHORT).show();
                    return false;
                }
                try {
                    startActivityForResult(intent, FILE_CHOOSER_REQUEST);
                    return true;
                } catch (Exception err) {
                    if (wantsCamera && !forceCamera) {
                        try {
                            cameraCaptureUri = null;
                            startActivityForResult(fileChooserParams.createIntent(), FILE_CHOOSER_REQUEST);
                            return true;
                        } catch (ActivityNotFoundException fallbackErr) {
                            MainActivity.this.filePathCallback = null;
                            return false;
                        }
                    }
                    MainActivity.this.filePathCallback = null;
                    return false;
                }
            }
        });
    }

    private boolean hasCameraPermission() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.M
                || checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean requestsVideoCapture(PermissionRequest request) {
        if (request == null || request.getResources() == null) {
            return false;
        }
        for (String resource : request.getResources()) {
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) {
                return true;
            }
        }
        return false;
    }

    private boolean isTrustedLocalWebRequest(PermissionRequest request) {
        if (request == null || request.getOrigin() == null || webView == null) {
            return false;
        }
        String scheme = request.getOrigin().getScheme();
        String currentUrl = webView.getUrl();
        String trustedUrl = localWebAppUrl();
        return "file".equalsIgnoreCase(scheme)
                && currentUrl != null
                && trustedUrl != null
                && (currentUrl.equals(trustedUrl)
                    || currentUrl.startsWith(trustedUrl + "#")
                    || currentUrl.startsWith(trustedUrl + "?"));
    }

    private void handleWebPermissionRequest(PermissionRequest request) {
        if (!isTrustedLocalWebRequest(request) || !requestsVideoCapture(request)) {
            request.deny();
            return;
        }
        if (pendingWebCameraRequest != null && pendingWebCameraRequest != request) {
            pendingWebCameraRequest.deny();
        }
        if (hasCameraPermission()) {
            request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            return;
        }
        pendingWebCameraRequest = request;
        requestPermissions(new String[]{Manifest.permission.CAMERA}, WEB_CAMERA_PERMISSION_REQUEST);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == WEB_CAMERA_PERMISSION_REQUEST) {
            PermissionRequest request = pendingWebCameraRequest;
            pendingWebCameraRequest = null;
            if (request == null) {
                return;
            }
            boolean granted = grantResults.length > 0
                    && grantResults[0] == PackageManager.PERMISSION_GRANTED
                    && isTrustedLocalWebRequest(request);
            if (granted) {
                request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            } else {
                request.deny();
                Toast.makeText(this, "Kamera-Berechtigung fehlt", Toast.LENGTH_SHORT).show();
            }
            return;
        }
        if (requestCode != CAMERA_PERMISSION_REQUEST) {
            return;
        }
        WebChromeClient.FileChooserParams params = pendingFileChooserParams;
        boolean forceCamera = pendingForceCamera;
        pendingFileChooserParams = null;
        pendingForceCamera = false;
        if (filePathCallback == null || params == null) {
            return;
        }
        if (grantResults.length == 0 || grantResults[0] != PackageManager.PERMISSION_GRANTED) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
            cameraCaptureUri = null;
            Toast.makeText(this, "Kamera-Berechtigung fehlt", Toast.LENGTH_SHORT).show();
            return;
        }
        Intent intent = createCameraCaptureIntent();
        if (intent == null && !forceCamera) {
            intent = params.createIntent();
        } else if (intent == null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
            cameraCaptureUri = null;
            Toast.makeText(this, "Kamera konnte nicht geoeffnet werden", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            startActivityForResult(intent, FILE_CHOOSER_REQUEST);
        } catch (Exception err) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
            cameraCaptureUri = null;
            Toast.makeText(this, "Kamera konnte nicht geoeffnet werden", Toast.LENGTH_SHORT).show();
        }
    }

    private boolean isCameraCaptureRequest(WebChromeClient.FileChooserParams params) {
        if (params == null || !params.isCaptureEnabled()) {
            return false;
        }
        String[] acceptTypes = params.getAcceptTypes();
        if (acceptTypes == null || acceptTypes.length == 0) {
            return true;
        }
        for (String type : acceptTypes) {
            if (type == null || type.trim().isEmpty()) {
                continue;
            }
            String lower = type.toLowerCase(Locale.ROOT);
            if (lower.startsWith("image/") || lower.contains(".jpg") || lower.contains(".jpeg") || lower.contains(".png")) {
                return true;
            }
        }
        return false;
    }

    private synchronized String consumeNextFileChooserMode() {
        String mode = nextFileChooserMode == null ? "" : nextFileChooserMode;
        nextFileChooserMode = "";
        return mode;
    }

    private synchronized void setNextFileChooserMode(String mode) {
        if ("camera".equals(mode) || "file".equals(mode)) {
            nextFileChooserMode = mode;
        } else {
            nextFileChooserMode = "";
        }
    }

    private class KggAppBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public void setNextFileChooserMode(String mode) {
            MainActivity.this.setNextFileChooserMode(mode);
        }

        @JavascriptInterface
        public String getCameraCapabilities() {
            return "{\"available\":true,\"platform\":\"android\","
                    + "\"webVideoCapture\":true,\"webVideoCaptureVersion\":"
                    + WEB_VIDEO_CAPTURE_VERSION
                    + ",\"cameraPermission\":" + hasCameraPermission() + "}";
        }

        @JavascriptInterface
        public String updateStatus() {
            return MainActivity.this.updateStatusJson();
        }

        @JavascriptInterface
        public boolean checkForAppUpdate() {
            MainActivity.this.checkForWebAppUpdate();
            MainActivity.this.checkForAndroidAppUpdate(true);
            return true;
        }

        @JavascriptInterface
        public void markWebAppReady() {
            MainActivity.this.markWebAppHealthy();
        }

        @JavascriptInterface
        public void hideKeyboard() {
            runOnUiThread(() -> {
                try {
                    InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
                    View view = getCurrentFocus();
                    if (view == null) {
                        view = webView;
                    }
                    if (imm != null && view != null) {
                        imm.hideSoftInputFromWindow(view.getWindowToken(), 0);
                    }
                    if (webView != null) {
                        webView.clearFocus();
                    }
                } catch (Exception ignored) {
                }
            });
        }
    }

    void openReleaseHtmlPicker() {
        if (releaseController == null) {
            return;
        }
        runOnUiThread(() -> {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("text/html");
            try {
                startActivityForResult(intent, RELEASE_HTML_REQUEST);
            } catch (Exception err) {
                Toast.makeText(this, "HTML-Dateiauswahl nicht verfuegbar", Toast.LENGTH_SHORT).show();
            }
        });
    }

    boolean downloadCurrentWebHtml(String filename) {
        try {
            String html = localWebAppFile().exists()
                    ? new String(Files.readAllBytes(localWebAppFile().toPath()), StandardCharsets.UTF_8)
                    : readAssetText(bundledAppAsset());
            saveTextToDownloads(safeHtmlFilename(filename), html, "text/html");
            runOnUiThread(() -> Toast.makeText(this, "Aktuelle HTML gespeichert", Toast.LENGTH_SHORT).show());
            return true;
        } catch (Exception err) {
            runOnUiThread(() -> Toast.makeText(this, "HTML konnte nicht gespeichert werden", Toast.LENGTH_SHORT).show());
            return false;
        }
    }

    private Intent createCameraCaptureIntent() {
        Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        intent.putExtra("android.intent.extra.USE_FRONT_CAMERA", false);
        intent.putExtra("android.intent.extra.USE_BACK_CAMERA", true);
        intent.putExtra("android.intent.extras.CAMERA_FACING", 0);
        intent.putExtra("android.intent.extras.LENS_FACING_BACK", 1);
        intent.putExtra("android.intent.extras.LENS_FACING_FRONT", 0);
        if (intent.resolveActivity(getPackageManager()) == null) {
            return null;
        }
        try {
            File picturesDirectory = getExternalFilesDir(Environment.DIRECTORY_PICTURES);
            if (picturesDirectory == null) {
                picturesDirectory = getFilesDir();
            }
            File directory = new File(picturesDirectory, "scan");
            if (!directory.exists() && !directory.mkdirs()) {
                return null;
            }
            File photo = File.createTempFile("kgg_scan_", ".jpg", directory);
            cameraCaptureUri = FileProvider.getUriForFile(
                    this,
                    getPackageName() + ".fileprovider",
                    photo
            );
            intent.putExtra(MediaStore.EXTRA_OUTPUT, cameraCaptureUri);
            intent.setClipData(ClipData.newUri(getContentResolver(), "KGG Scan", cameraCaptureUri));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            grantCameraUriPermissions(intent, cameraCaptureUri);
            return intent;
        } catch (Exception err) {
            cameraCaptureUri = null;
            return null;
        }
    }

    private void grantCameraUriPermissions(Intent intent, Uri uri) {
        if (intent == null || uri == null) {
            return;
        }
        try {
            List<ResolveInfo> cameraApps = getPackageManager().queryIntentActivities(intent, 0);
            for (ResolveInfo app : cameraApps) {
                if (app.activityInfo != null && app.activityInfo.packageName != null) {
                    grantUriPermission(
                            app.activityInfo.packageName,
                            uri,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    );
                }
            }
        } catch (Exception ignored) {
        }
    }

    void injectAssetScript(String assetPath) {
        try {
            String js = readAssetText(assetPath);
            webView.evaluateJavascript(js, null);
        } catch (Exception err) {
            webView.evaluateJavascript(
                    "console.warn('KGG Android Sync bootstrap konnte nicht geladen werden');",
                    null
            );
        }
    }

    private String readAssetText(String assetPath) throws Exception {
        StringBuilder builder = new StringBuilder();
        try (InputStream stream = getAssets().open(assetPath);
             BufferedReader reader = new BufferedReader(
                     new InputStreamReader(stream, StandardCharsets.UTF_8)
             )) {
            String line;
            while ((line = reader.readLine()) != null) {
                builder.append(line).append('\n');
            }
        }
        return builder.toString();
    }

    private void prepareLocalWebApp() {
        try {
            SharedPreferences prefs = getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE);
            File current = localWebAppFile();
            int currentVersion = prefs.getInt(PREF_WEB_VERSION, 0);
            String currentBuildCode = prefs.getString(PREF_BUNDLED_BUILD_CODE, "");
            String currentAsset = prefs.getString(PREF_BUNDLED_ASSET, "");
            String bundledAsset = bundledAppAsset();
            boolean bundledIdentityChanged = currentVersion <= BUNDLED_WEB_VERSION
                    && (!BUILD_CODE.equals(currentBuildCode) || !bundledAsset.equals(currentAsset));
            if (!current.exists() || currentVersion < BUNDLED_WEB_VERSION || bundledIdentityChanged) {
                writeTextAtomically(current, readAssetText(bundledAsset));
                prefs.edit()
                        .putInt(PREF_WEB_VERSION, BUNDLED_WEB_VERSION)
                        .putString(PREF_BUNDLED_BUILD_CODE, BUILD_CODE)
                        .putString(PREF_BUNDLED_ASSET, bundledAsset)
                        .apply();
            }
        } catch (Exception ignored) {
        }
    }

    private File localWebAppFile() {
        return new File(new File(getFilesDir(), "web"), LOCAL_WEB_FILE_NAME);
    }

    private File previousWebAppFile() {
        return new File(new File(getFilesDir(), "web"), PREVIOUS_WEB_FILE_NAME);
    }

    private String localWebAppUrl() {
        if (BuildConfig.KGG_ISOLATED_PREVIEW_TEST) {
            return "file:///android_asset/" + bundledAppAsset();
        }
        File current = localWebAppFile();
        if (current.exists()) {
            return Uri.fromFile(current).toString();
        }
        return "file:///android_asset/" + bundledAppAsset();
    }

    private String localWebAppUrlWithCockpit(String cockpitCode) {
        return Uri.parse(localWebAppUrl())
                .buildUpon()
                .clearQuery()
                .appendQueryParameter("cockpit", cockpitCode)
                .build()
                .toString();
    }

    /**
     * Accept only the public HTTPS entry point and a bounded KGGTC1 payload.
     * The full payload integrity and exercise checks remain in the web codec.
     */
    private String extractCockpitCode(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        if (!isTrustedCockpitUri(data)) {
            return null;
        }
        String code = null;
        boolean found = false;
        try {
            for (String parameter : new String[]{"cockpit", "kggtc"}) {
                List<String> values = data.getQueryParameters(parameter);
                if (values.size() > 1) {
                    return null;
                }
                if (!values.isEmpty()) {
                    if (found) {
                        return null;
                    }
                    found = true;
                    code = values.get(0);
                }
            }
        } catch (Exception ignored) {
            return null;
        }
        if (!found || code == null) {
            return null;
        }
        String clean = code.trim();
        if (clean.length() <= COCKPIT_DEEP_LINK_PREFIX.length()
                || clean.length() > MAX_COCKPIT_DEEP_LINK_CHARS
                || !clean.startsWith(COCKPIT_DEEP_LINK_PREFIX)) {
            return null;
        }
        for (int index = COCKPIT_DEEP_LINK_PREFIX.length(); index < clean.length(); index++) {
            char value = clean.charAt(index);
            if (!(value >= 'A' && value <= 'Z')
                    && !(value >= 'a' && value <= 'z')
                    && !(value >= '0' && value <= '9')
                    && value != '_'
                    && value != '-') {
                return null;
            }
        }
        return clean;
    }

    private boolean isTrustedCockpitUri(Uri data) {
        if (data == null
                || !"https".equalsIgnoreCase(data.getScheme())
                || !COCKPIT_DEEP_LINK_HOST.equalsIgnoreCase(data.getHost())
                || data.getPort() != -1
                || !COCKPIT_DEEP_LINK_PATH.equals(data.getPath())
                || data.getUserInfo() != null
                || data.getFragment() != null) {
            return false;
        }
        return data.isHierarchical();
    }

    private boolean hasCockpitParameter(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        if (!isTrustedCockpitUri(data)) {
            return false;
        }
        try {
            return data.getQueryParameterNames().contains("cockpit")
                    || data.getQueryParameterNames().contains("kggtc");
        } catch (Exception ignored) {
            return false;
        }
    }

    private void queueCockpitCode(String cockpitCode) {
        pendingCockpitCode = cockpitCode == null ? "" : cockpitCode;
        pendingCockpitDeliveryAttempts = 0;
        deliverPendingCockpitCode();
    }

    private void deliverPendingCockpitCode() {
        if (webView == null || pendingCockpitCode.isEmpty()) {
            return;
        }
        final String cockpitCode = pendingCockpitCode;
        final int attempt = ++pendingCockpitDeliveryAttempts;
        final String quotedCode = JSONObject.quote(cockpitCode);
        final String javascript = "(function(){"
                + "var api=window.KGGTherapyCockpit;"
                + "if(!api||typeof api.importCode!=='function')return 'pending';"
                + "try{api.importCode(" + quotedCode + ");return 'ok';}"
                + "catch(e){return 'error';}"
                + "})()";
        try {
            webView.evaluateJavascript(javascript, result -> {
                if (!cockpitCode.equals(pendingCockpitCode)) {
                    return;
                }
                if (result != null && result.contains("\"ok\"")) {
                    pendingCockpitCode = "";
                    pendingCockpitDeliveryAttempts = 0;
                    return;
                }
                if (result != null && result.contains("\"error\"")) {
                    pendingCockpitCode = "";
                    pendingCockpitDeliveryAttempts = 0;
                    showCockpitLinkError();
                    return;
                }
                if (attempt < MAX_COCKPIT_DELIVERY_ATTEMPTS && webView != null) {
                    webView.postDelayed(this::deliverPendingCockpitCode, 160L);
                } else {
                    pendingCockpitCode = "";
                    pendingCockpitDeliveryAttempts = 0;
                    showCockpitLinkError();
                }
            });
        } catch (Exception ignored) {
            if (attempt < MAX_COCKPIT_DELIVERY_ATTEMPTS && webView != null) {
                webView.postDelayed(this::deliverPendingCockpitCode, 160L);
            } else {
                pendingCockpitCode = "";
                pendingCockpitDeliveryAttempts = 0;
                showCockpitLinkError();
            }
        }
    }

    private void showCockpitLinkError() {
        runOnUiThread(() -> Toast.makeText(
                MainActivity.this,
                "Cockpit-Link konnte nicht geladen werden",
                Toast.LENGTH_SHORT
        ).show());
    }

    private boolean isAdminProfile() {
        return getPackageName().toLowerCase(Locale.ROOT).contains(".admin");
    }

    private boolean isPreviewProfile() {
        return getPackageName().toLowerCase(Locale.ROOT).contains(".preview");
    }

    boolean isAdminProfileForReleaseControl() {
        return isAdminProfile() && !isPreviewProfile();
    }

    private String bundledAppAsset() {
        if (isPreviewProfile()) {
            return BUNDLED_PREVIEW_APP_ASSET;
        }
        return isAdminProfile() ? BUNDLED_ADMIN_APP_ASSET : BUNDLED_COLLEAGUE_APP_ASSET_V2;
    }

    private void checkForWebAppUpdate() {
        if (isPreviewProfile()) {
            checkForPreviewWebAppUpdate();
            return;
        }
        new Thread(() -> {
            try {
                JSONObject manifest = new JSONObject(downloadText(UPDATE_MANIFEST_URL, 512_000));
                if (!"kgg_android_web_update_manifest".equals(manifest.optString("kind"))) {
                    return;
                }
                JSONObject channels = manifest.optJSONObject("channels");
                JSONObject channel = channels == null ? null : channels.optJSONObject(isAdminProfile() ? "admin" : "colleague");
                int latestVersion = channel != null
                        ? channel.optInt("rolloutCode", 0)
                        : parseVersionNumber(manifest.optString("latestWebVersion"));
                SharedPreferences prefs = getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE);
                int currentVersion = channel != null
                        ? prefs.getInt(PREF_ROLLOUT_CODE, BUNDLED_WEB_VERSION)
                        : prefs.getInt(PREF_WEB_VERSION, BUNDLED_WEB_VERSION);
                if (latestVersion <= currentVersion) {
                    return;
                }
                String htmlUrl = channel != null
                        ? channel.optString("url")
                        : manifest.optString(isAdminProfile() ? "adminHtmlUrl" : "colleagueHtmlUrl");
                if (!isTrustedHtmlUrl(htmlUrl)) {
                    return;
                }
                byte[] bytes = downloadBytes(htmlUrl, MAX_HTML_UPDATE_BYTES);
                String html = new String(bytes, StandardCharsets.UTF_8);
                if (!isSafeHtmlUpdate(html)) {
                    return;
                }
                String expectedSha256 = (channel != null
                        ? channel.optString("sha256")
                        : manifest.optString(isAdminProfile() ? "adminSha256" : "sha256"))
                        .toLowerCase(Locale.ROOT);
                if (!expectedSha256.isEmpty() && !expectedSha256.equals(sha256Hex(bytes))) {
                    return;
                }
                backupCurrentWebApp();
                writeTextAtomically(localWebAppFile(), html);
                prefs.edit()
                        .putInt(PREF_PREVIOUS_ROLLOUT, currentVersion)
                        .putString(PREF_PREVIOUS_RELEASE, prefs.getString(PREF_RELEASE_ID, "v389"))
                        .putInt(PREF_WEB_VERSION, latestVersion)
                        .putInt(PREF_ROLLOUT_CODE, latestVersion)
                        .putString(PREF_RELEASE_ID, channel != null ? channel.optString("releaseId") : manifest.optString("latestWebVersion"))
                        .putBoolean(PREF_PENDING_HEALTH, true)
                        .apply();
                runOnUiThread(() -> {
                    Toast.makeText(this, "KGG-Update geladen", Toast.LENGTH_SHORT).show();
                    reloadUpdatedWebApp();
                });
            } catch (Exception ignored) {
            }
        }, "kgg-web-update").start();
    }

    private void checkForPreviewWebAppUpdate() {
        if (BuildConfig.KGG_ISOLATED_PREVIEW_TEST) {
            return;
        }
        new Thread(() -> {
            try {
                JSONObject manifest = new JSONObject(downloadText(PREVIEW_MANIFEST_URL, 512_000));
                if (!"kgg_gpt_preview_manifest".equals(manifest.optString("kind"))) {
                    return;
                }
                JSONObject latest = manifest.optJSONObject("latest");
                if (latest == null) {
                    return;
                }
                int rolloutCode = latest.optInt("rolloutCode", 0);
                SharedPreferences prefs = getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE);
                int currentVersion = prefs.getInt(PREF_ROLLOUT_CODE, BUNDLED_WEB_VERSION);
                if (rolloutCode <= currentVersion) {
                    return;
                }
                String htmlUrl = latest.optString("url");
                if (!isTrustedHtmlUrl(htmlUrl)) {
                    return;
                }
                byte[] bytes = downloadBytes(htmlUrl, MAX_HTML_UPDATE_BYTES);
                String html = new String(bytes, StandardCharsets.UTF_8);
                if (!isSafeHtmlUpdate(html)) {
                    return;
                }
                String expectedSha256 = latest.optString("sha256", "").toLowerCase(Locale.ROOT);
                if (!expectedSha256.isEmpty() && !expectedSha256.equals(sha256Hex(bytes))) {
                    return;
                }
                backupCurrentWebApp();
                writeTextAtomically(localWebAppFile(), html);
                prefs.edit()
                        .putInt(PREF_PREVIOUS_ROLLOUT, currentVersion)
                        .putString(PREF_PREVIOUS_RELEASE, prefs.getString(PREF_RELEASE_ID, "preview-bundled"))
                        .putInt(PREF_WEB_VERSION, rolloutCode)
                        .putInt(PREF_ROLLOUT_CODE, rolloutCode)
                        .putString(PREF_RELEASE_ID, latest.optString("requestId", "preview"))
                        .putBoolean(PREF_PENDING_HEALTH, true)
                        .apply();
                runOnUiThread(() -> {
                    Toast.makeText(this, "KGG Preview geladen", Toast.LENGTH_SHORT).show();
                    webView.loadUrl(localWebAppUrl());
                });
            } catch (Exception ignored) {
            }
        }, "kgg-preview-update").start();
    }

    private void backupCurrentWebApp() throws Exception {
        File current = localWebAppFile();
        if (!current.exists()) {
            return;
        }
        File previous = previousWebAppFile();
        File parent = previous.getParentFile();
        if (parent != null && !parent.exists()) {
            parent.mkdirs();
        }
        Files.copy(current.toPath(), previous.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
    }

    private void rollbackUnhealthyPendingUpdate() {
        try {
            SharedPreferences prefs = getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE);
            if (!prefs.getBoolean(PREF_PENDING_HEALTH, false)) {
                return;
            }
            File previous = previousWebAppFile();
            if (previous.exists()) {
                Files.copy(previous.toPath(), localWebAppFile().toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            }
            int previousRollout = prefs.getInt(PREF_PREVIOUS_ROLLOUT, BUNDLED_WEB_VERSION);
            prefs.edit()
                    .putInt(PREF_WEB_VERSION, previousRollout)
                    .putInt(PREF_ROLLOUT_CODE, previousRollout)
                    .putString(PREF_RELEASE_ID, prefs.getString(PREF_PREVIOUS_RELEASE, "v389"))
                    .putBoolean(PREF_PENDING_HEALTH, false)
                    .apply();
        } catch (Exception ignored) {
        }
    }

    private void markWebAppHealthy() {
        getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE)
                .edit()
                .putBoolean(PREF_PENDING_HEALTH, false)
                .apply();
    }

    private void checkForAndroidAppUpdate(boolean force) {
        if (BuildConfig.KGG_ISOLATED_PREVIEW_TEST) {
            return;
        }
        SharedPreferences prefs = getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE);
        long now = System.currentTimeMillis();
        long lastCheckAt = prefs.getLong(PREF_LAST_APK_CHECK_AT, 0L);
        if (!force && now - lastCheckAt < APK_UPDATE_CHECK_INTERVAL_MS) {
            return;
        }
        prefs.edit().putLong(PREF_LAST_APK_CHECK_AT, now).apply();
        new Thread(() -> {
            try {
                JSONObject manifest = new JSONObject(downloadText(UPDATE_MANIFEST_URL, 512_000));
                if (!"kgg_android_web_update_manifest".equals(manifest.optString("kind"))) {
                    return;
                }
                int latestShellVersion = parseVersionNumber(manifest.optString("latestAndroidShellVersion"));
                if (latestShellVersion <= ANDROID_SHELL_VERSION) {
                    return;
                }
                String apkUrl = manifestValue(manifest,
                        isAdminProfile()
                                ? new String[]{"adminAndroidApkUrl", "latestAdminAndroidApkUrl", "androidApkUrl", "latestAndroidApkUrl"}
                                : new String[]{"colleagueAndroidApkUrl", "latestColleagueAndroidApkUrl", "androidApkUrl", "latestAndroidApkUrl"}
                );
                if (!isTrustedApkUrl(apkUrl)) {
                    return;
                }
                byte[] apkBytes = downloadBytes(apkUrl, MAX_APK_UPDATE_BYTES);
                String expectedSha256 = manifestValue(manifest,
                        isAdminProfile()
                                ? new String[]{"adminAndroidApkSha256", "latestAdminAndroidApkSha256", "androidApkSha256", "latestAndroidApkSha256"}
                                : new String[]{"colleagueAndroidApkSha256", "latestColleagueAndroidApkSha256", "androidApkSha256", "latestAndroidApkSha256"}
                ).toLowerCase(Locale.ROOT);
                if (!expectedSha256.isEmpty() && !expectedSha256.equals(sha256Hex(apkBytes))) {
                    return;
                }
                File apkFile = writeApkCacheFile(latestShellVersion, apkBytes);
                String versionLabel = "v" + latestShellVersion;
                if (force) {
                    runOnUiThread(() -> installApkFile(apkFile, versionLabel));
                } else {
                    rememberPendingApkFile(apkFile, versionLabel, false);
                }
            } catch (Exception ignored) {
            }
        }, "kgg-apk-update").start();
    }

    private String manifestValue(JSONObject manifest, String[] keys) {
        for (String key : keys) {
            String value = manifest.optString(key, "");
            if (value != null && !value.trim().isEmpty()) {
                return value.trim();
            }
        }
        return "";
    }

    private boolean isTrustedApkUrl(String url) {
        return url != null
                && url.startsWith(TRUSTED_UPDATE_PREFIX)
                && url.endsWith(".apk");
    }

    private byte[] downloadBytes(String url, int maxBytes) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(6000);
        connection.setReadTimeout(15000);
        connection.setRequestProperty("Cache-Control", "no-cache");
        try (InputStream stream = connection.getInputStream();
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[32_768];
            int read;
            while ((read = stream.read(buffer)) != -1) {
                if (output.size() + read > maxBytes) {
                    throw new IllegalStateException("apk_update_too_large");
                }
                output.write(buffer, 0, read);
            }
            return output.toByteArray();
        } finally {
            connection.disconnect();
        }
    }

    private File writeApkCacheFile(int shellVersion, byte[] bytes) throws Exception {
        File directory = new File(getCacheDir(), "apk");
        if (!directory.exists() && !directory.mkdirs()) {
            throw new IllegalStateException("apk_cache_unavailable");
        }
        File file = new File(directory, "kgg_update_v" + shellVersion + ".apk");
        writeBytesAtomically(file, bytes);
        return file;
    }

    private void writeBytesAtomically(File target, byte[] bytes) throws Exception {
        File parent = target.getParentFile();
        if (parent != null && !parent.exists()) {
            parent.mkdirs();
        }
        File temp = new File(parent, target.getName() + ".tmp");
        Files.write(temp.toPath(), bytes);
        try {
            Files.move(
                    temp.toPath(),
                    target.toPath(),
                    java.nio.file.StandardCopyOption.REPLACE_EXISTING,
                    java.nio.file.StandardCopyOption.ATOMIC_MOVE
            );
        } catch (java.nio.file.AtomicMoveNotSupportedException err) {
            Files.move(
                    temp.toPath(),
                    target.toPath(),
                    java.nio.file.StandardCopyOption.REPLACE_EXISTING
            );
        }
    }

    private boolean canRequestApkInstalls() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                || getPackageManager().canRequestPackageInstalls();
    }

    private void rememberPendingApkFile(File file, String versionLabel, boolean installRequested) {
        if (file == null) {
            return;
        }
        getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE)
                .edit()
                .putString(PREF_PENDING_APK_PATH, file.getAbsolutePath())
                .putString(PREF_PENDING_APK_VERSION, versionLabel == null ? "" : versionLabel)
                .putBoolean(PREF_PENDING_APK_INSTALL_REQUESTED, installRequested)
                .apply();
    }

    private boolean installApkFile(File file, String versionLabel) {
        try {
            if (file == null || !file.exists() || file.length() <= 0) {
                return false;
            }
            SharedPreferences prefs = getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE);
            rememberPendingApkFile(file, versionLabel, true);
            if (!canRequestApkInstalls()) {
                Toast.makeText(this, "Installation aus dieser App bitte erlauben", Toast.LENGTH_LONG).show();
                Intent settingsIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())
                );
                startActivity(settingsIntent);
                return false;
            }
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, APK_MIME_TYPE);
            intent.setClipData(ClipData.newUri(getContentResolver(), "KGG Update", uri));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            prefs.edit()
                    .remove(PREF_PENDING_APK_PATH)
                    .remove(PREF_PENDING_APK_VERSION)
                    .remove(PREF_PENDING_APK_INSTALL_REQUESTED)
                    .apply();
            Toast.makeText(this, "KGG-Update wird installiert", Toast.LENGTH_SHORT).show();
            startActivity(intent);
            return true;
        } catch (Exception err) {
            Toast.makeText(this, "APK-Update konnte nicht geoeffnet werden", Toast.LENGTH_SHORT).show();
            return false;
        }
    }

    private void installPendingApkIfAllowed() {
        if (BuildConfig.KGG_ISOLATED_PREVIEW_TEST) {
            return;
        }
        try {
            SharedPreferences prefs = getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE);
            String path = prefs.getString(PREF_PENDING_APK_PATH, "");
            boolean installRequested = prefs.getBoolean(PREF_PENDING_APK_INSTALL_REQUESTED, false);
            if (!installRequested || path == null || path.trim().isEmpty() || !canRequestApkInstalls()) {
                return;
            }
            installApkFile(new File(path), prefs.getString(PREF_PENDING_APK_VERSION, ""));
        } catch (Exception ignored) {
        }
    }

    private String updateStatusJson() {
        JSONObject status = new JSONObject();
        try {
            SharedPreferences prefs = getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE);
            status.put("available", true);
            status.put("platform", "android");
            status.put("currentShellVersion", ANDROID_SHELL_VERSION);
            status.put("buildTime", BUILD_TIME);
            status.put("buildCode", BUILD_CODE);
            status.put("packageName", getPackageName());
            status.put("profile", isPreviewProfile() ? "preview" : (isAdminProfile() ? "admin" : "kollegen"));
            status.put("previewChannel", isPreviewProfile());
            status.put("currentWebVersion", prefs.getInt(PREF_WEB_VERSION, BUNDLED_WEB_VERSION));
            status.put("rolloutCode", prefs.getInt(PREF_ROLLOUT_CODE, BUNDLED_WEB_VERSION));
            status.put("releaseId", prefs.getString(PREF_RELEASE_ID, "v389"));
            status.put("pendingHealthCheck", prefs.getBoolean(PREF_PENDING_HEALTH, false));
            status.put("hasRollbackFile", previousWebAppFile().exists());
            status.put("bundledAsset", bundledAppAsset());
            status.put("localWebFile", LOCAL_WEB_FILE_NAME);
            status.put("loadedHtmlSource", BuildConfig.KGG_ISOLATED_PREVIEW_TEST ? bundledAppAsset() : (localWebAppFile().exists() ? LOCAL_WEB_FILE_NAME : bundledAppAsset()));
            android.content.pm.PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : info.versionCode;
            status.put("versionCode", versionCode);
            status.put("versionName", info.versionName == null ? "" : info.versionName);
            status.put("canRequestPackageInstalls", canRequestApkInstalls());
            status.put("lastApkCheckAt", prefs.getLong(PREF_LAST_APK_CHECK_AT, 0L));
            status.put("pendingApkVersion", prefs.getString(PREF_PENDING_APK_VERSION, ""));
            status.put("pendingApkInstallRequested", prefs.getBoolean(PREF_PENDING_APK_INSTALL_REQUESTED, false));
        } catch (Exception ignored) {
        }
        return status.toString();
    }

    private boolean isTrustedHtmlUrl(String url) {
        if (url == null || !url.endsWith(".html")) {
            return false;
        }
        String trustedPrefix = isPreviewProfile() ? TRUSTED_PREVIEW_PREFIX : TRUSTED_UPDATE_PREFIX;
        return url.startsWith(trustedPrefix);
    }

    private int parseVersionNumber(String value) {
        if (value == null) {
            return 0;
        }
        java.util.regex.Matcher matcher = java.util.regex.Pattern
                .compile("v(\\d+)", java.util.regex.Pattern.CASE_INSENSITIVE)
                .matcher(value);
        if (!matcher.find()) {
            return 0;
        }
        try {
            return Integer.parseInt(matcher.group(1));
        } catch (Exception err) {
            return 0;
        }
    }

    private boolean isSafeHtmlUpdate(String html) {
        if (html == null || html.length() < 10_000) {
            return false;
        }
        String lower = html.toLowerCase(Locale.ROOT);
        return lower.startsWith("<!doctype html>")
                && lower.contains("<html")
                && html.contains("KGGDataStore")
                && html.contains("currentPlan")
                && !html.contains("document.write(")
                && !html.contains("raw.githubusercontent.com/Kayus24/kgg/main/kgg-update")
                && !html.contains("AIza")
                && !lower.contains("private key")
                && !lower.contains("apikey")
                && !lower.contains("api_key");
    }

    private String downloadText(String url, int maxBytes) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(5000);
        connection.setReadTimeout(8000);
        connection.setRequestProperty("Cache-Control", "no-cache");
        try (InputStream stream = connection.getInputStream();
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16_384];
            int read;
            while ((read = stream.read(buffer)) != -1) {
                if (output.size() + read > maxBytes) {
                    throw new IllegalStateException("update_too_large");
                }
                output.write(buffer, 0, read);
            }
            return output.toString(StandardCharsets.UTF_8.name());
        } finally {
            connection.disconnect();
        }
    }

    private void writeTextAtomically(File target, String text) throws Exception {
        File parent = target.getParentFile();
        if (parent != null && !parent.exists()) {
            parent.mkdirs();
        }
        File temp = new File(parent, target.getName() + ".tmp");
        Files.write(temp.toPath(), text.getBytes(StandardCharsets.UTF_8));
        try {
            Files.move(
                    temp.toPath(),
                    target.toPath(),
                    java.nio.file.StandardCopyOption.REPLACE_EXISTING,
                    java.nio.file.StandardCopyOption.ATOMIC_MOVE
            );
        } catch (java.nio.file.AtomicMoveNotSupportedException err) {
            Files.move(
                    temp.toPath(),
                    target.toPath(),
                    java.nio.file.StandardCopyOption.REPLACE_EXISTING
            );
        }
    }

    private String sha256Hex(String value) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] hash = digest.digest(value.getBytes(StandardCharsets.UTF_8));
        StringBuilder builder = new StringBuilder(hash.length * 2);
        for (byte b : hash) {
            builder.append(String.format(Locale.ROOT, "%02x", b));
        }
        return builder.toString();
    }

    private String sha256Hex(byte[] value) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] hash = digest.digest(value);
        StringBuilder builder = new StringBuilder(hash.length * 2);
        for (byte b : hash) {
            builder.append(String.format(Locale.ROOT, "%02x", b));
        }
        return builder.toString();
    }

    private String safePdfFilename(String filename) {
        String safe = filename == null ? "" : filename.trim();
        safe = safe.replaceAll("[\\\\/:*?\"<>|]+", "_").replaceAll("\\s+", "_");
        if (safe.isEmpty()) {
            safe = "kgg_trainingsplan.pdf";
        }
        if (!safe.toLowerCase(Locale.ROOT).endsWith(".pdf")) {
            safe = safe + ".pdf";
        }
        return safe;
    }

    private byte[] decodePdfBase64(String base64) {
        byte[] bytes = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT);
        if (bytes.length < 4 || bytes[0] != '%' || bytes[1] != 'P' || bytes[2] != 'D' || bytes[3] != 'F') {
            throw new IllegalArgumentException("not_pdf");
        }
        return bytes;
    }

    private File writePdfCacheFile(String filename, byte[] bytes) throws Exception {
        File directory = new File(getCacheDir(), "pdf");
        if (!directory.exists() && !directory.mkdirs()) {
            throw new IllegalStateException("pdf_cache_unavailable");
        }
        File file = new File(directory, safePdfFilename(filename));
        Files.write(file.toPath(), bytes);
        return file;
    }

    private boolean openPdfFile(File file) {
        try {
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/pdf");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (intent.resolveActivity(getPackageManager()) == null) {
                return openPdfFileInternally(file);
            }
            startActivity(intent);
            return true;
        } catch (ActivityNotFoundException err) {
            return openPdfFileInternally(file);
        } catch (Exception err) {
            boolean openedInternally = openPdfFileInternally(file);
            if (!openedInternally) {
                Toast.makeText(this, "PDF konnte nicht geoeffnet werden", Toast.LENGTH_SHORT).show();
            }
            return openedInternally;
        }
    }

    private boolean openPdfFileInternally(File file) {
        ArrayList<Bitmap> bitmaps = new ArrayList<>();
        try {
            if (file == null || !file.exists() || file.length() <= 0) {
                return false;
            }
            ParcelFileDescriptor descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
            PdfRenderer renderer = new PdfRenderer(descriptor);
            int pageCount = renderer.getPageCount();
            int maxPages = Math.min(pageCount, 10);
            LinearLayout content = new LinearLayout(this);
            content.setOrientation(LinearLayout.VERTICAL);
            content.setPadding(24, 24, 24, 24);
            content.setBackgroundColor(Color.rgb(245, 248, 252));

            TextView title = new TextView(this);
            title.setText("KGG PDF-Vorschau");
            title.setTextColor(Color.rgb(7, 16, 39));
            title.setTextSize(20);
            title.setGravity(Gravity.CENTER_VERTICAL);
            title.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
            content.addView(title, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
            ));

            if (pageCount > maxPages) {
                TextView note = new TextView(this);
                note.setText("Vorschau zeigt die ersten " + maxPages + " von " + pageCount + " Seiten. Download/Druck bleiben vollstaendig.");
                note.setTextColor(Color.rgb(102, 112, 133));
                note.setTextSize(13);
                note.setPadding(0, 8, 0, 12);
                content.addView(note);
            }

            for (int index = 0; index < maxPages; index++) {
                PdfRenderer.Page page = renderer.openPage(index);
                int targetWidth = Math.min(1200, Math.max(720, getResources().getDisplayMetrics().widthPixels - 48));
                int targetHeight = Math.max(1, Math.round(targetWidth * (page.getHeight() / (float) page.getWidth())));
                Bitmap bitmap = Bitmap.createBitmap(targetWidth, targetHeight, Bitmap.Config.ARGB_8888);
                bitmap.eraseColor(Color.WHITE);
                page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                page.close();
                bitmaps.add(bitmap);

                ImageView image = new ImageView(this);
                image.setAdjustViewBounds(true);
                image.setBackgroundColor(Color.WHITE);
                image.setImageBitmap(bitmap);
                LinearLayout.LayoutParams imageParams = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                );
                imageParams.setMargins(0, 16, 0, 16);
                content.addView(image, imageParams);
            }
            renderer.close();
            descriptor.close();

            ScrollView scroll = new ScrollView(this);
            scroll.addView(content);

            Dialog dialog = new Dialog(this);
            dialog.setTitle("KGG PDF");
            dialog.setContentView(scroll);
            dialog.setOnDismissListener(ignored -> {
                for (Bitmap bitmap : bitmaps) {
                    if (bitmap != null && !bitmap.isRecycled()) {
                        bitmap.recycle();
                    }
                }
            });
            dialog.setOnShowListener(ignored -> {
                Window shown = dialog.getWindow();
                if (shown != null) {
                    shown.setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT);
                }
            });
            dialog.show();
            Toast.makeText(this, "Interne PDF-Vorschau geoeffnet", Toast.LENGTH_SHORT).show();
            return true;
        } catch (Exception err) {
            for (Bitmap bitmap : bitmaps) {
                if (bitmap != null && !bitmap.isRecycled()) {
                    bitmap.recycle();
                }
            }
            return false;
        }
    }

    private Uri savePdfToDownloads(String filename, byte[] bytes) throws Exception {
        String safeName = safePdfFilename(filename);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, "application/pdf");
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                throw new IllegalStateException("downloads_insert_failed");
            }
            try (OutputStream output = getContentResolver().openOutputStream(uri)) {
                if (output == null) {
                    throw new IllegalStateException("downloads_stream_failed");
                }
                output.write(bytes);
            }
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            getContentResolver().update(uri, values, null, null);
            return uri;
        }
        File directory = getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS);
        if (directory == null) {
            directory = getFilesDir();
        }
        File pdfDirectory = new File(directory, "pdf");
        if (!pdfDirectory.exists() && !pdfDirectory.mkdirs()) {
            throw new IllegalStateException("documents_unavailable");
        }
        File file = new File(pdfDirectory, safeName);
        Files.write(file.toPath(), bytes);
        return Uri.fromFile(file);
    }

    private Uri saveTextToDownloads(String filename, String text, String mimeType) throws Exception {
        byte[] bytes = (text == null ? "" : text).getBytes(StandardCharsets.UTF_8);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType == null ? "text/plain" : mimeType);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                throw new IllegalStateException("downloads_insert_failed");
            }
            try (OutputStream output = getContentResolver().openOutputStream(uri)) {
                if (output == null) {
                    throw new IllegalStateException("downloads_stream_failed");
                }
                output.write(bytes);
            }
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            getContentResolver().update(uri, values, null, null);
            return uri;
        }
        File directory = getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS);
        if (directory == null) {
            directory = getFilesDir();
        }
        File file = new File(directory, filename);
        Files.write(file.toPath(), bytes);
        return Uri.fromFile(file);
    }

    private String safeHtmlFilename(String filename) {
        String name = filename == null ? "" : filename.trim();
        if (name.isEmpty()) {
            name = "KGG_CURRENT_ADMIN_HTML.html";
        }
        name = name.replaceAll("[\\\\/:*?\"<>|]+", "_");
        if (!name.toLowerCase(Locale.ROOT).endsWith(".html")) {
            name += ".html";
        }
        return name;
    }

    private class KggPdfBridge {
        @JavascriptInterface
        public boolean openPdfBase64(String filename, String base64) {
            try {
                byte[] bytes = decodePdfBase64(base64);
                File file = writePdfCacheFile(filename, bytes);
                runOnUiThread(() -> openPdfFile(file));
                return true;
            } catch (Exception err) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "PDF konnte nicht geoeffnet werden", Toast.LENGTH_SHORT).show());
                return false;
            }
        }

        @JavascriptInterface
        public boolean downloadPdfBase64(String filename, String base64) {
            try {
                byte[] bytes = decodePdfBase64(base64);
                savePdfToDownloads(filename, bytes);
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "PDF gespeichert", Toast.LENGTH_SHORT).show());
                return true;
            } catch (Exception err) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "PDF konnte nicht gespeichert werden", Toast.LENGTH_SHORT).show());
                return false;
            }
        }

        @JavascriptInterface
        public boolean printPdfBase64(String filename, String base64) {
            try {
                byte[] bytes = decodePdfBase64(base64);
                String safeName = safePdfFilename(filename);
                runOnUiThread(() -> {
                    PrintManager printManager = (PrintManager) getSystemService(PRINT_SERVICE);
                    if (printManager != null) {
                        printManager.print("KGG " + safeName, new KggPdfPrintAdapter(safeName, bytes), new PrintAttributes.Builder().build());
                    }
                });
                return true;
            } catch (Exception err) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "Drucken konnte nicht gestartet werden", Toast.LENGTH_SHORT).show());
                return false;
            }
        }
    }

    private static class KggPdfPrintAdapter extends PrintDocumentAdapter {
        private final String filename;
        private final byte[] bytes;

        KggPdfPrintAdapter(String filename, byte[] bytes) {
            this.filename = filename;
            this.bytes = bytes;
        }

        @Override
        public void onLayout(
                PrintAttributes oldAttributes,
                PrintAttributes newAttributes,
                CancellationSignal cancellationSignal,
                LayoutResultCallback callback,
                Bundle extras
        ) {
            if (cancellationSignal != null && cancellationSignal.isCanceled()) {
                callback.onLayoutCancelled();
                return;
            }
            PrintDocumentInfo info = new PrintDocumentInfo.Builder(filename)
                    .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                    .setPageCount(PrintDocumentInfo.PAGE_COUNT_UNKNOWN)
                    .build();
            callback.onLayoutFinished(info, true);
        }

        @Override
        public void onWrite(
                PageRange[] pages,
                ParcelFileDescriptor destination,
                CancellationSignal cancellationSignal,
                WriteResultCallback callback
        ) {
            if (cancellationSignal != null && cancellationSignal.isCanceled()) {
                callback.onWriteCancelled();
                return;
            }
            try (FileOutputStream output = new FileOutputStream(destination.getFileDescriptor())) {
                output.write(bytes);
                callback.onWriteFinished(new PageRange[]{PageRange.ALL_PAGES});
            } catch (Exception err) {
                callback.onWriteFailed(err.getMessage());
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (driveSyncBridge != null && driveSyncBridge.onActivityResult(requestCode, resultCode, data)) {
            return;
        }
        if (requestCode == RELEASE_HTML_REQUEST) {
            Uri selected = resultCode == RESULT_OK && data != null ? data.getData() : null;
            if (releaseController != null) {
                releaseController.onHtmlSelected(selected);
            }
            return;
        }
        if (requestCode != FILE_CHOOSER_REQUEST || filePathCallback == null) {
            return;
        }
        Uri[] result = null;
        if (resultCode == RESULT_OK) {
            result = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            if ((result == null || result.length == 0) && cameraCaptureUri != null) {
                result = new Uri[]{cameraCaptureUri};
            }
        }
        filePathCallback.onReceiveValue(result);
        filePathCallback = null;
        cameraCaptureUri = null;
    }

    @Override
    public void onBackPressed() {
        handleAndroidBack();
    }

    private void dispatchNativeSyncEvent(String event) {
        if (webView == null) return;
        webView.post(() -> webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent(" + JSONObject.quote(event) + "));", null));
    }
    private void dispatchNativeSyncResult(String response){dispatchNativeResult("kgg:native-sync-result",response);}
    private void dispatchPracticeResult(String response){dispatchNativeResult("kgg:practice-result",response);}
    private void dispatchNativeResult(String event,String response){
        if(webView==null)return;
        String script="window.dispatchEvent(new CustomEvent('"+event+"',{detail:"+JSONObject.quote(response)+"}));";
        webView.post(()->{if(!isDestroyed())webView.evaluateJavascript(script,null);});
    }

    private void handleAndroidBack() {
        if (webView == null) {
            MainActivity.super.onBackPressed();
            return;
        }
        webView.evaluateJavascript(
                "(function(){try{var m=document.getElementById('syncPairModal');"
                        + "if(m&&(m.classList.contains('open')||getComputedStyle(m).display!=='none')){m.classList.remove('open');return true;}"
                        + "return !!(window.KGGHandleAndroidBack&&window.KGGHandleAndroidBack());}catch(e){return false;}})();",
                value -> {
                    if ("true".equals(value)) {
                        return;
                    }
                    if (webView.canGoBack()) {
                        webView.goBack();
                        return;
                    }
                    MainActivity.super.onBackPressed();
                });
    }
}
