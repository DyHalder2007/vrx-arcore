package com.vrx.arcorebridge

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.opengl.GLSurfaceView
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.google.ar.core.ArCoreApk
import com.google.ar.core.CameraConfig
import com.google.ar.core.CameraConfigFilter
import com.google.ar.core.Config
import com.google.ar.core.Session
import java.util.EnumSet

/**
 * Native Android ARCore 6-DOF Pose Bridge + MediaPipe Hand Tracker for VR-X.
 * Bottom layer: GLSurfaceView running ARCore side-by-side stereo passthrough at 60 FPS.
 * Top layer: Transparent full-screen WebView running VR-X with `?arcore=1`.
 */
class MainActivity : AppCompatActivity() {

    private val prefs by lazy { getSharedPreferences("vrx_arcore", MODE_PRIVATE) }
    private lateinit var glView: GLSurfaceView
    private lateinit var renderer: StereoPassthroughRenderer
    private lateinit var handTracker: NativeHandTracker
    private lateinit var webView: WebView
    private var session: Session? = null
    private var installRequested = false
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    @Volatile private var userCameraEnabled = true
    @Volatile private var userHandsEnabled = true

    private val defaultUrl: String
        get() = "http" + "://127.0.0.1:8080/?arcore=1"

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = filePathCallback
        filePathCallback = null
        if (cb == null) return@registerForActivityResult
        if (result.resultCode == Activity.RESULT_OK) {
            val data = result.data
            val clip = data?.clipData
            val uris = when {
                clip != null && clip.itemCount > 0 -> Array(clip.itemCount) { i -> clip.getItemAt(i).uri }
                data?.data != null -> arrayOf(data.data!!)
                else -> null
            }
            cb.onReceiveValue(uris)
        } else {
            cb.onReceiveValue(null)
        }
    }

    inner class NativeBridge {
        @JavascriptInterface
        fun setPassthrough(enabled: Boolean) {
            renderer.passthroughEnabled = enabled
        }

        @JavascriptInterface
        fun setCameraActive(enabled: Boolean) {
            runOnUiThread {
                userCameraEnabled = enabled
                renderer.passthroughEnabled = enabled
                handTracker.enabled = enabled && userHandsEnabled
                if (!enabled) {
                    try { glView.onPause() } catch (_: Throwable) {}
                    try { session?.pause() } catch (_: Throwable) {}
                    glView.visibility = View.INVISIBLE
                } else {
                    glView.visibility = View.VISIBLE
                    if (session == null) {
                        ensureArCoreSession()
                    }
                    try { session?.resume() } catch (_: Throwable) {}
                    try { glView.onResume() } catch (_: Throwable) {}
                }
            }
        }

        @JavascriptInterface
        fun setHandsEnabled(enabled: Boolean) {
            userHandsEnabled = enabled
            handTracker.enabled = enabled && userCameraEnabled
        }

        @JavascriptInterface
        fun setCameraLayout(scale: Float, eyeWidthFraction: Float) {
            renderer.cameraScale = scale.coerceIn(0.3f, 1.5f)
            renderer.eyeWFrac = eyeWidthFraction.coerceIn(0.2f, 0.5f)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        hideSystemUi()

        val root = FrameLayout(this)

        handTracker = NativeHandTracker(
            context = this,
            onHandsJs = { js -> webView.post { webView.evaluateJavascript(js, null) } },
            onError = { msg -> runOnUiThread { Toast.makeText(this, msg, Toast.LENGTH_LONG).show() } }
        )

        // 1. Native ARCore stereo passthrough layer (bottom)
        renderer = StereoPassthroughRenderer(this, { session }, handTracker) { js ->
            webView.post { webView.evaluateJavascript(js, null) }
        }
        glView = GLSurfaceView(this).apply {
            preserveEGLContextOnPause = true
            setEGLContextClientVersion(2)
            setRenderer(renderer)
            renderMode = GLSurfaceView.RENDERMODE_CONTINUOUSLY
        }
        root.addView(glView, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ))

        // 2. Transparent VR-X WebView layer (top)
        webView = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            addJavascriptInterface(NativeBridge(), "VRXNative")
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = true
                allowContentAccess = true
                mediaPlaybackRequiresUserGesture = false
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                cacheMode = WebSettings.LOAD_DEFAULT
            }
            webViewClient = object : WebViewClient() {
                // Allow VR-X's self-signed HTTPS cert on local Wi-Fi / Hotspot
                @SuppressLint("WebViewClientOnReceivedSslError")
                override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler?, error: SslError?) {
                    handler?.proceed()
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest?) {
                    request?.grant(request.resources)
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    callback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    filePathCallback?.onReceiveValue(null)
                    filePathCallback = callback
                    return try {
                        val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            val accept = fileChooserParams?.acceptTypes?.firstOrNull { it.isNotBlank() }
                            type = accept ?: "video/*"
                        }
                        fileChooserLauncher.launch(Intent.createChooser(intent, "Select Video"))
                        true
                    } catch (_: Exception) {
                        filePathCallback?.onReceiveValue(null)
                        filePathCallback = null
                        false
                    }
                }
            }
        }
        root.addView(webView, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ))

        // Small corner gear button to switch between USB loopback and Wi-Fi HTTPS server address
        val urlBtn = ImageButton(this).apply {
            setImageResource(android.R.drawable.ic_menu_manage)
            setBackgroundColor(Color.argb(120, 12, 20, 36))
            setColorFilter(Color.WHITE)
            setOnClickListener { promptServerUrl() }
        }
        val btnParams = FrameLayout.LayoutParams(88, 88, Gravity.TOP or Gravity.START).apply {
            setMargins(18, 18, 0, 0)
        }
        root.addView(urlBtn, btnParams)

        setContentView(root)
        ensureCameraPermission()
        loadVrxUrl(savedUrl())
    }

    private fun savedUrl(): String {
        return prefs.getString("server_url", defaultUrl) ?: defaultUrl
    }

    private fun loadVrxUrl(raw: String) {
        val trimmed = raw.trim().ifEmpty { defaultUrl }
        val finalUrl = if (trimmed.contains("arcore=1")) trimmed
        else if (trimmed.contains("?")) "$trimmed&arcore=1"
        else "$trimmed?arcore=1"
        prefs.edit().putString("server_url", finalUrl).apply()
        webView.loadUrl(finalUrl)
    }

    private fun promptServerUrl() {
        val input = EditText(this).apply {
            setText(savedUrl())
            hint = "USB port 8080 or Wi-Fi HTTPS port 8443"
        }
        AlertDialog.Builder(this)
            .setTitle("VR-X Server URL")
            .setMessage("Enter the VR-X address printed by node server.js (USB port 8080 or Wi-Fi HTTPS port 8443).")
            .setView(input)
            .setPositiveButton("Connect") { _, _ -> loadVrxUrl(input.text.toString()) }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun ensureCameraPermission() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO), 101)
        }
    }

    private fun ensureArCoreSession(): Boolean {
        if (session != null) return true
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return false
        return try {
            when (ArCoreApk.getInstance().requestInstall(this, !installRequested)) {
                ArCoreApk.InstallStatus.INSTALL_REQUESTED -> {
                    installRequested = true
                    false
                }
                ArCoreApk.InstallStatus.INSTALLED -> {
                    session = Session(this).apply {
                        // Highest GPU camera resolution (crisp 1080p passthrough) + lowest CPU image size (fast tracking & hand input)
                        val filter60 = CameraConfigFilter(this).apply {
                            targetFps = EnumSet.of(CameraConfig.TargetFps.TARGET_FPS_60)
                        }
                        val configs = getSupportedCameraConfigs(filter60).ifEmpty {
                            getSupportedCameraConfigs(CameraConfigFilter(this))
                        }
                        val best = configs.sortedWith(
                            compareByDescending<CameraConfig> { it.textureSize.width * it.textureSize.height }
                                .thenBy { it.imageSize.width * it.imageSize.height }
                        ).firstOrNull()
                        if (best != null) cameraConfig = best

                        configure(Config(this).apply {
                            focusMode = Config.FocusMode.AUTO
                            updateMode = Config.UpdateMode.LATEST_CAMERA_IMAGE
                            planeFindingMode = Config.PlaneFindingMode.DISABLED
                        })
                    }
                    true
                }
            }
        } catch (e: Exception) {
            Toast.makeText(this, "ARCore unavailable: ${e.message}", Toast.LENGTH_LONG).show()
            false
        }
    }

    override fun onResume() {
        super.onResume()
        hideSystemUi()
        if (!userCameraEnabled) {
            glView.visibility = View.INVISIBLE
            return
        }
        if (!ensureArCoreSession()) return
        try {
            session?.resume()
            glView.onResume()
        } catch (_: Exception) {
        }
    }

    override fun onPause() {
        super.onPause()
        glView.onPause()
        session?.pause()
    }

    override fun onDestroy() {
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        handTracker.close()
        session?.close()
        session = null
        super.onDestroy()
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
}
