package com.vrx.arcorebridge

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.AudioManager
import android.net.Uri
import android.net.http.SslError
import android.net.wifi.WifiManager
import android.opengl.GLSurfaceView
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.util.Locale
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import org.json.JSONObject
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
    private var speechRecognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    @Volatile private var ttsReady = false
    private var installRequested = false
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    @Volatile private var activeRefreshRate = 90f
    @Volatile private var userCameraEnabled = true
    @Volatile private var userHandsEnabled = true
    @Volatile private var fullImmersion = false
    private val pendingPoseJs = java.util.concurrent.atomic.AtomicReference<String?>(null)
    private val pendingHandsJs = java.util.concurrent.atomic.AtomicReference<String?>(null)
    private val pendingWallHitJs = java.util.concurrent.atomic.AtomicReference<String?>(null)
    private val jsFlushScheduled = java.util.concurrent.atomic.AtomicBoolean(false)
    private val telemetryHandler = Handler(Looper.getMainLooper())
    private val telemetryRunnable = object : Runnable {
        override fun run() {
            pushDeviceTelemetry()
            telemetryHandler.postDelayed(this, 3000L)
        }
    }

    private fun scheduleJsFlush() {
        if (jsFlushScheduled.compareAndSet(false, true)) {
            webView.post {
                jsFlushScheduled.set(false)
                val pose = pendingPoseJs.getAndSet(null)
                val hands = pendingHandsJs.getAndSet(null)
                val wall = pendingWallHitJs.getAndSet(null)
                if (pose != null || hands != null || wall != null) {
                    val sb = StringBuilder(256)
                    if (pose != null) sb.append(pose)
                    if (hands != null) sb.append(hands)
                    if (wall != null) sb.append(wall)
                    webView.evaluateJavascript(sb.toString(), null)
                }
            }
        }
    }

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

    private val photoPickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode != Activity.RESULT_OK) return@registerForActivityResult
        val uri = result.data?.data ?: return@registerForActivityResult
        Thread {
            try {
                var displayName = "Photo"
                contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                    if (c.moveToFirst()) displayName = c.getString(0) ?: "Photo"
                }
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
                var sample = 1
                val maxSide = maxOf(bounds.outWidth, bounds.outHeight)
                while (maxSide / sample > 2048) sample *= 2
                val opts = BitmapFactory.Options().apply { inSampleSize = sample }
                val bmp = contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) } ?: return@Thread
                val baos = ByteArrayOutputStream()
                bmp.compress(Bitmap.CompressFormat.JPEG, 88, baos)
                bmp.recycle()
                val b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
                val dataUrl = "data:image/jpeg;base64,$b64"
                val js = "window.__arcorePhotoPicked&&window.__arcorePhotoPicked(${JSONObject.quote(displayName)},${JSONObject.quote(dataUrl)});"
                webView.post { webView.evaluateJavascript(js, null) }
            } catch (_: Throwable) {}
        }.start()
    }

    inner class NativeBridge {
        @JavascriptInterface
        fun setPassthrough(enabled: Boolean) {
            renderer.passthroughEnabled = enabled && !fullImmersion
        }

        @JavascriptInterface
        fun setFullImmersion(full: Boolean) {
            runOnUiThread {
                if (fullImmersion == full) return@runOnUiThread
                fullImmersion = full
                if (!userCameraEnabled) return@runOnUiThread
                renderer.cameraRunning = true
                renderer.passthroughEnabled = !full
                val s = session ?: return@runOnUiThread
                try {
                    glView.onPause()
                    s.pause()
                    applySessionProfile(s, full)
                    renderer.resetForResume()
                    s.resume()
                    glView.onResume()
                } catch (_: Throwable) {}
            }
        }

        @JavascriptInterface
        fun setCameraActive(enabled: Boolean) {
            runOnUiThread {
                if (userCameraEnabled == enabled) return@runOnUiThread
                userCameraEnabled = enabled
                handTracker.enabled = enabled && userHandsEnabled
                if (!enabled) {
                    renderer.cameraRunning = false
                    renderer.passthroughEnabled = false
                    renderer.resetForResume()
                    try { glView.onPause() } catch (_: Throwable) {}
                    try { session?.pause() } catch (_: Throwable) {}
                    // Camera OFF: unlock full 90 Hz for buttery 90 FPS VR
                    lockDisplayRefreshRate(90f)
                } else {
                    // Camera ON: cap display cleanly to 60 Hz so passthrough + 6-DOF stays locked at 60 FPS
                    lockDisplayRefreshRate(60f)
                    renderer.resetForResume()
                    renderer.cameraRunning = true
                    renderer.passthroughEnabled = !fullImmersion
                    if (session == null) {
                        ensureArCoreSession()
                    } else {
                        try { applySessionProfile(session!!, fullImmersion) } catch (_: Throwable) {}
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
        fun setHandOffload(url: String) {
            handTracker.offloadUrl = url.trim().ifEmpty { null }
        }

        @JavascriptInterface
        fun setMaxHands(count: Int) {
            handTracker.setMaxHands(count)
        }

        @JavascriptInterface
        fun setCameraLayout(scale: Float, eyeWidthFraction: Float) {
            renderer.cameraScale = scale.coerceIn(0.3f, 1.5f)
            renderer.eyeWFrac = eyeWidthFraction.coerceIn(0.2f, 0.5f)
        }

        @JavascriptInterface
        fun setWallSnapActive(active: Boolean) {
            renderer.wallSnapActive = active
        }

        @JavascriptInterface
        fun captureFrame(): String {
            return handTracker.captureJpegDataUrl()
        }

        @JavascriptInterface
        fun openNotificationSettings() {
            runOnUiThread {
                try {
                    startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
                } catch (_: Throwable) {}
            }
        }

        @JavascriptInterface
        fun adjustVolume(delta: Int): Int {
            return try {
                val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
                val dir = when {
                    delta > 0 -> AudioManager.ADJUST_RAISE
                    delta < 0 -> AudioManager.ADJUST_LOWER
                    else -> AudioManager.ADJUST_SAME
                }
                am.adjustStreamVolume(AudioManager.STREAM_MUSIC, dir, 0)
                val cur = am.getStreamVolume(AudioManager.STREAM_MUSIC)
                val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
                ((cur * 100f) / max).toInt()
            } catch (_: Throwable) {
                -1
            }
        }

        @JavascriptInterface
        fun setLowLightBoost(enabled: Boolean) {
            renderer.lowLightBoost = enabled
        }

        @JavascriptInterface
        fun setPassthroughDim(level: Float) {
            renderer.dimLevel = level.coerceIn(0f, 0.85f)
        }

        @JavascriptInterface
        fun getDisplayRefreshRate(): Float = activeRefreshRate

        @JavascriptInterface
        fun startDictation() {
            runOnUiThread { beginNativeDictation("") }
        }

        @JavascriptInterface
        fun startDictationLang(lang: String) {
            runOnUiThread { beginNativeDictation(lang.trim()) }
        }

        @JavascriptInterface
        fun stopDictation() {
            runOnUiThread { endNativeDictation() }
        }

        @JavascriptInterface
        fun speakText(text: String, lang: String, rate: Float) {
            runOnUiThread { speakNative(text, lang, rate) }
        }

        @JavascriptInterface
        fun stopSpeaking() {
            runOnUiThread { try { tts?.stop() } catch (_: Throwable) {} }
        }

        @JavascriptInterface
        fun pickPhoto() {
            runOnUiThread {
                try {
                    val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "image/*"
                    }
                    photoPickerLauncher.launch(Intent.createChooser(intent, "Select Photo"))
                } catch (_: Throwable) {}
            }
        }

        @JavascriptInterface
        fun saveScreenshot(dataUrl: String): Boolean {
            return try {
                val comma = dataUrl.indexOf(',')
                val b64 = if (comma >= 0) dataUrl.substring(comma + 1) else dataUrl
                val bytes = Base64.decode(b64, Base64.DEFAULT)
                val name = "VRX_${System.currentTimeMillis()}.png"
                val values = ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, name)
                    put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/VR-X")
                    }
                }
                val uri = contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return false
                contentResolver.openOutputStream(uri)?.use { it.write(bytes) } ?: return false
                true
            } catch (_: Throwable) {
                false
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        lockDisplayRefreshRate(if (userCameraEnabled) 60f else 90f)
        hideSystemUi()

        tts = TextToSpeech(this) { status ->
            ttsReady = (status == TextToSpeech.SUCCESS)
            if (ttsReady) {
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}
                    override fun onDone(utteranceId: String?) {
                        webView.post { webView.evaluateJavascript("window.__arcoreTtsDone&&window.__arcoreTtsDone();", null) }
                    }
                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) {
                        webView.post { webView.evaluateJavascript("window.__arcoreTtsDone&&window.__arcoreTtsDone();", null) }
                    }
                })
            }
        }

        val root = FrameLayout(this)

        handTracker = NativeHandTracker(
            context = this,
            onHandsJs = { js ->
                pendingHandsJs.set(js)
                scheduleJsFlush()
            },
            onError = { msg -> runOnUiThread { Toast.makeText(this, msg, Toast.LENGTH_LONG).show() } }
        )

        // 1. Native ARCore stereo passthrough layer (bottom)
        renderer = StereoPassthroughRenderer(
            activity = this,
            getSession = { session },
            handTracker = handTracker,
            onPose = { js ->
                pendingPoseJs.set(js)
                scheduleJsFlush()
            },
            onWallHit = { js ->
                pendingWallHitJs.set(js)
                scheduleJsFlush()
            }
        )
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
            .setNeutralButton("Offline 3D Cinema") { _, _ ->
                startActivity(Intent(this, OfflineCinemaActivity::class.java))
            }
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
                        applySessionProfile(this, fullImmersion)
                    }
                    true
                }
            }
        } catch (e: Exception) {
            Toast.makeText(this, "ARCore unavailable: ${e.message}", Toast.LENGTH_LONG).show()
            false
        }
    }

    /**
     * Configures ARCore camera resolution & plane finding for the active mode:
     * - handOnlyLowRes = true (100% Immersion): lowest GPU texture + lowest CPU image + planes OFF (hand tracking & 6-DOF only).
     * - handOnlyLowRes = false (Passthrough): balanced 720p-class 60 FPS GPU texture + lowest CPU image for locked 60 FPS.
     */
    private fun applySessionProfile(s: Session, handOnlyLowRes: Boolean) {
        val filter60 = CameraConfigFilter(s).apply {
            targetFps = EnumSet.of(CameraConfig.TargetFps.TARGET_FPS_60)
        }
        val configs = s.getSupportedCameraConfigs(filter60).ifEmpty {
            s.getSupportedCameraConfigs(CameraConfigFilter(s))
        }
        val chosen = if (handOnlyLowRes) {
            configs.sortedWith(
                compareBy<CameraConfig> { it.textureSize.width * it.textureSize.height }
                    .thenBy { it.imageSize.width * it.imageSize.height }
            ).firstOrNull()
        } else {
            val balanced = configs.filter { it.textureSize.width * it.textureSize.height <= 1280 * 720 }
            (if (balanced.isNotEmpty()) {
                balanced.sortedWith(
                    compareByDescending<CameraConfig> { it.textureSize.width * it.textureSize.height }
                        .thenBy { it.imageSize.width * it.imageSize.height }
                )
            } else {
                configs.sortedWith(
                    compareBy<CameraConfig> { it.textureSize.width * it.textureSize.height }
                        .thenBy { it.imageSize.width * it.imageSize.height }
                )
            }).firstOrNull()
        }
        if (chosen != null) s.cameraConfig = chosen

        s.configure(Config(s).apply {
            focusMode = Config.FocusMode.AUTO
            updateMode = Config.UpdateMode.LATEST_CAMERA_IMAGE
            planeFindingMode = if (handOnlyLowRes) Config.PlaneFindingMode.DISABLED else Config.PlaneFindingMode.VERTICAL
        })
    }

    @Suppress("DEPRECATION")
    private fun pushDeviceTelemetry() {
        try {
            val batIntent = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            val level = batIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
            val scale = batIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
            val batPct = if (level >= 0 && scale > 0) (level * 100) / scale else -1
            val status = batIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
            val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
            val tempTenths = batIntent?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0
            val tempC = tempTenths / 10.0f

            var wifiBars = -1
            var wifiMbps = 0
            try {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                val info = wm?.connectionInfo
                if (info != null && info.networkId != -1) {
                    wifiBars = WifiManager.calculateSignalLevel(info.rssi, 5)
                    wifiMbps = info.linkSpeed.coerceAtLeast(0)
                }
            } catch (_: Throwable) {}

            val js = "window.__arcoreDeviceInfo&&window.__arcoreDeviceInfo($batPct,$charging,$tempC,$wifiBars,$wifiMbps,${VRXNotificationService.isConnected});"
            webView.evaluateJavascript(js, null)
        } catch (_: Throwable) {}
    }

    @Suppress("DEPRECATION")
    private fun lockDisplayRefreshRate(preferredHz: Float = 90f) {
        try {
            val disp = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) display else windowManager.defaultDisplay
            if (disp != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val cur = disp.mode
                val sameRes = disp.supportedModes.filter {
                    it.physicalWidth == cur.physicalWidth && it.physicalHeight == cur.physicalHeight
                }.ifEmpty { disp.supportedModes.toList() }
                // Prefer 90Hz for cool sustained high-FPS; else pick highest supported mode (up to 120Hz) >= 60Hz.
                val highModes = sameRes.filter { it.refreshRate >= 59f && it.refreshRate <= 125f }
                val chosen = highModes.firstOrNull { kotlin.math.abs(it.refreshRate - preferredHz) <= 3f }
                    ?: highModes.maxByOrNull { it.refreshRate }
                    ?: sameRes.maxByOrNull { it.refreshRate }
                    ?: cur
                val lp = window.attributes
                lp.preferredDisplayModeId = chosen.modeId
                lp.preferredRefreshRate = chosen.refreshRate
                window.attributes = lp
                activeRefreshRate = chosen.refreshRate
            } else {
                val lp = window.attributes
                lp.preferredRefreshRate = preferredHz
                window.attributes = lp
                activeRefreshRate = preferredHz
            }
        } catch (_: Throwable) {}
    }

    override fun onResume() {
        super.onResume()
        lockDisplayRefreshRate(if (userCameraEnabled) 60f else 90f)
        hideSystemUi()
        VRXNotificationService.onNotification = { app, title, text ->
            val js = "window.__arcoreNotification&&window.__arcoreNotification(${JSONObject.quote(app)},${JSONObject.quote(title)},${JSONObject.quote(text)});"
            webView.post { webView.evaluateJavascript(js, null) }
        }
        telemetryHandler.removeCallbacks(telemetryRunnable)
        telemetryHandler.postDelayed(telemetryRunnable, 1500L)
        if (!userCameraEnabled) {
            renderer.cameraRunning = false
            renderer.passthroughEnabled = false
            return
        }
        if (!ensureArCoreSession()) return
        try {
            renderer.resetForResume()
            renderer.cameraRunning = true
            renderer.passthroughEnabled = !fullImmersion
            session?.resume()
            glView.onResume()
        } catch (_: Exception) {
        }
    }

    override fun onPause() {
        super.onPause()
        telemetryHandler.removeCallbacks(telemetryRunnable)
        VRXNotificationService.onNotification = null
        glView.onPause()
        session?.pause()
    }

    private fun emitDictation(text: String, isFinal: Boolean, err: String) {
        val js = "window.__arcoreDictation&&window.__arcoreDictation(${JSONObject.quote(text)},$isFinal,${JSONObject.quote(err)});"
        webView.post { webView.evaluateJavascript(js, null) }
    }

    private fun beginNativeDictation(lang: String = "") {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), 102)
            emitDictation("", true, "Mic permission needed — grant and tap Dictate again")
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            emitDictation("", true, "Android speech service unavailable on this device")
            return
        }
        endNativeDictation()
        try {
            val sr = SpeechRecognizer.createSpeechRecognizer(this)
            speechRecognizer = sr
            sr.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onEvent(eventType: Int, params: Bundle?) {}
                override fun onPartialResults(partialResults: Bundle?) {
                    val t = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                    if (t.isNotEmpty()) emitDictation(t, false, "")
                }
                override fun onResults(results: Bundle?) {
                    val t = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                    endNativeDictation()
                    emitDictation(t, true, "")
                }
                override fun onError(error: Int) {
                    val msg = when (error) {
                        SpeechRecognizer.ERROR_NO_MATCH -> "No speech heard"
                        SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "Listening timed out"
                        SpeechRecognizer.ERROR_AUDIO -> "Mic busy — try again"
                        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Network needed for speech"
                        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Mic permission denied"
                        else -> "Dictation stopped ($error)"
                    }
                    endNativeDictation()
                    emitDictation("", true, msg)
                }
            })
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                if (lang.isNotEmpty()) {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang)
                }
            }
            sr.startListening(intent)
        } catch (e: Exception) {
            endNativeDictation()
            emitDictation("", true, e.message ?: "Dictation failed to start")
        }
    }

    private fun endNativeDictation() {
        val sr = speechRecognizer ?: return
        speechRecognizer = null
        try { sr.cancel() } catch (_: Throwable) {}
        try { sr.destroy() } catch (_: Throwable) {}
    }

    private fun speakNative(text: String, lang: String, rate: Float) {
        val clean = text.trim()
        if (clean.isEmpty() || !ttsReady || tts == null) {
            webView.post { webView.evaluateJavascript("window.__arcoreTtsDone&&window.__arcoreTtsDone();", null) }
            return
        }
        try {
            val loc = if (lang.isNotBlank()) Locale.forLanguageTag(lang.trim()) else Locale.US
            tts?.language = loc
            tts?.setSpeechRate(rate.coerceIn(0.6f, 1.8f))
            tts?.speak(clean, TextToSpeech.QUEUE_FLUSH, null, "vrx_${System.currentTimeMillis()}")
        } catch (_: Throwable) {
            webView.post { webView.evaluateJavascript("window.__arcoreTtsDone&&window.__arcoreTtsDone();", null) }
        }
    }

    override fun onDestroy() {
        telemetryHandler.removeCallbacks(telemetryRunnable)
        VRXNotificationService.onNotification = null
        endNativeDictation()
        try { tts?.stop(); tts?.shutdown() } catch (_: Throwable) {}
        tts = null
        ttsReady = false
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
