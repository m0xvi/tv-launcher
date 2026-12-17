package com.smarthoteltv.kiosk

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.util.Base64
import java.io.ByteArrayOutputStream
import org.json.JSONArray
import org.json.JSONObject
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceError
import android.webkit.WebResourceResponse
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private val mainHandler = Handler(Looper.getMainLooper())

    // The one server this kiosk talks to, fixed at build time (AUD-041; see build.gradle.kts).
    private val serverUrl = BuildConfig.KIOSK_SERVER_URL.trimEnd('/')

    /** URL of the page currently loaded; read by the JS bridge on its own thread. */
    @Volatile
    private var currentUrl: String = ""
    private val prefsName = "smart_hotel_tv"
    private val keyPairedUrl = "paired_room_url"

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Keep screen awake and immersive fullscreen
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        hideSystemUi()

        // Debug builds only: lets the emulator E2E test read the page over DevTools.
        // Release builds never expose the WebView to a debugger.
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)

        webView = WebView(this)
        setContentView(webView)

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.cacheMode = WebSettings.LOAD_DEFAULT
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true

        webView.addJavascriptInterface(AndroidBridge(), "AndroidBridge")

        val prefs = getSharedPreferences(prefsName, MODE_PRIVATE)

        webView.webViewClient = object : WebViewClient() {
            // Only the pilot serves its immutable bundled frontend at the same trusted origin.
            // API/media requests remain network requests; no private media is cached here.
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                val path = KioskPolicy.bundledAssetPath(request?.url?.toString(), serverUrl, request?.method ?: "", KioskPolicy.isPilotApplication(BuildConfig.APPLICATION_ID)) ?: return null
                val stream = try { assets.open(path) } catch (_: java.io.IOException) { return null }
                val mime = when (path.substringAfterLast('.', "").lowercase()) {
                    "html" -> "text/html"
                    "js" -> "application/javascript"
                    "css" -> "text/css"
                    "svg" -> "image/svg+xml"
                    "png" -> "image/png"
                    "jpg", "jpeg" -> "image/jpeg"
                    "webp" -> "image/webp"
                    "woff" -> "font/woff"
                    "woff2" -> "font/woff2"
                    else -> "application/octet-stream"
                }
                return WebResourceResponse(mime, if (mime.startsWith("text/") || mime == "application/javascript") "UTF-8" else null, stream)
            }

            // Stay on the configured server: other sites never load inside the kiosk.
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean = !isTrusted(request?.url?.toString())

            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                super.onPageStarted(view, url, favicon)
                currentUrl = url ?: ""
            }

            // DEF-007 Fix: Persist paired /tv/:roomId URL automatically across reboots
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                currentUrl = url ?: ""
                savePairedUrl(url)
            }

            // Pairing moves /pair -> /tv/<room> with history.replaceState, which fires no
            // onPageFinished; without this the kiosk reopened the pairing page after a restart
            // (found by the emulator E2E).
            override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                super.doUpdateVisitedHistory(view, url, isReload)
                currentUrl = url ?: currentUrl
                savePairedUrl(url)
            }

            private fun savePairedUrl(url: String?) {
                if (KioskPolicy.isPairedTvPage(url, serverUrl)) {
                    prefs.edit().putString(keyPairedUrl, url).apply()
                }
            }

            // Auto-retry if hotel Wi-Fi is still connecting right after room power-on
            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    mainHandler.postDelayed({ webView.reload() }, 5000)
                }
            }
        }

        // A saved URL from another server (e.g. an older build) is ignored.
        webView.loadUrl(KioskPolicy.startUrl(prefs.getString(keyPairedUrl, null), serverUrl))
    }

    private fun isTrusted(url: String?): Boolean = KioskPolicy.isTrusted(url, serverUrl)

    /**
     * Exposed to JavaScript. Every call is refused unless the page currently loaded comes
     * from the configured server, so a page reached by any other means cannot launch apps
     * or clear the pairing (AUD-041).
     */
    inner class AndroidBridge {
        @JavascriptInterface
        fun hasBundledFrontend(): Boolean = isTrusted(currentUrl) && KioskPolicy.isPilotApplication(BuildConfig.APPLICATION_ID)

        // Enables explicitly pilot-only features; production remains unaffected.
        @JavascriptInterface
        fun isPilotBuild(): Boolean = isTrusted(currentUrl) && KioskPolicy.isPilotApplication(BuildConfig.APPLICATION_ID)

        // Keep the legacy synchronous method for older web versions.
        @JavascriptInterface
        fun getLaunchableApps(): String = if (isTrusted(currentUrl)) listApps(false) else "[]"

        // Icon rasterization runs off the WebView and UI threads so the menu stays responsive.
        @JavascriptInterface
        fun requestLaunchableApps() {
            if (!isTrusted(currentUrl)) return
            Thread {
                val json = try { listApps(true) } catch (_: Exception) { "[]" }
                mainHandler.post {
                    if (isTrusted(currentUrl)) {
                        webView.evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('tv-apps-loaded',{detail:${JSONObject.quote(json)}}));",
                            null
                        )
                    }
                }
            }.start()
        }

        private fun listApps(withIcons: Boolean): String {
            val apps = linkedMapOf<String, Pair<String, android.content.pm.ResolveInfo>>()
            for (category in listOf(Intent.CATEGORY_LEANBACK_LAUNCHER, Intent.CATEGORY_LAUNCHER)) {
                val intent = Intent(Intent.ACTION_MAIN).addCategory(category)
                for (item in packageManager.queryIntentActivities(intent, 0)) {
                    val pkg = item.activityInfo?.packageName ?: continue
                    if (pkg == packageName || !KioskPolicy.isValidPackageName(pkg)) continue
                    val label = item.loadLabel(packageManager)?.toString()?.trim().orEmpty()
                    if (label.isNotEmpty()) apps.putIfAbsent(pkg, label.take(255) to item)
                }
            }
            val result = JSONArray()
            apps.entries.sortedBy { it.value.first.lowercase() }.forEach { (pkg, info) ->
                val obj = JSONObject().put("packageName", pkg).put("name", info.first)
                if (withIcons) {
                    try {
                        val drawable = info.second.loadIcon(packageManager)
                        val bitmap = Bitmap.createBitmap(96, 96, Bitmap.Config.ARGB_8888)
                        drawable.setBounds(0, 0, 96, 96)
                        drawable.draw(Canvas(bitmap))
                        val bytes = ByteArrayOutputStream()
                        bitmap.compress(Bitmap.CompressFormat.PNG, 100, bytes)
                        bitmap.recycle()
                        obj.put("icon", "data:image/png;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP))
                    } catch (_: Exception) { /* App may have no usable icon. */ }
                }
                result.put(obj)
            }
            return result.toString()
        }

        @JavascriptInterface
        fun launchApp(packageName: String) {
            if (!isTrusted(currentUrl)) return
            if (!KioskPolicy.isValidPackageName(packageName)) return
            mainHandler.post {
                val intent = packageManager.getLeanbackLaunchIntentForPackage(packageName)
                    ?: packageManager.getLaunchIntentForPackage(packageName)
                if (intent != null) {
                    startActivity(intent)
                }
            }
        }

        @JavascriptInterface
        fun clearPairedRoom() {
            if (!isTrusted(currentUrl)) return
            val prefs = getSharedPreferences(prefsName, MODE_PRIVATE)
            prefs.edit().remove(keyPairedUrl).apply()
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemUi()
    }

    @Suppress("DEPRECATION")
    private fun hideSystemUi() {
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        )
    }

    // Consume repeats and key-up events for handled keys: one physical press, one move.
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val jsKey = KioskPolicy.jsKeyFor(event.keyCode) ?: return super.dispatchKeyEvent(event)
        if (event.action == KeyEvent.ACTION_DOWN && KioskPolicy.shouldForwardKeyDown(event.repeatCount)) {
            webView.evaluateJavascript(
                "window.dispatchEvent(new KeyboardEvent('keydown', { key: '$jsKey', bubbles: true }));",
                null
            )
        }
        return true
    }
}
