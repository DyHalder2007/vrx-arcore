package com.vrx.arcorebridge

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.opengl.GLSurfaceView
import android.opengl.Matrix
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.Surface
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10

/**
 * Standalone Offline 3D Cinema Player for VR-X.
 * Zero ARCore, zero camera, zero MediaPipe, zero WebView, zero laptop/Wi-Fi.
 * Decodes local 3D SBS / 3D OU / 2D movies directly on hardware MediaPlayer -> GPU OES texture,
 * rendering ONLY when a new video frame arrives (RENDERMODE_WHEN_DIRTY) for minimum heat and battery use.
 */
class OfflineCinemaActivity : AppCompatActivity() {

    companion object {
        const val MODE_2D = 0
        const val MODE_SBS = 1
        const val MODE_OU = 2
    }

    private val prefs by lazy { getSharedPreferences("vrx_offline_cinema", MODE_PRIVATE) }
    private lateinit var glView: GLSurfaceView
    private lateinit var renderer: StereoVideoRenderer
    private lateinit var controlsOverlay: FrameLayout
    private lateinit var emptyPrompt: LinearLayout
    private lateinit var titleText: TextView
    private lateinit var modeBtn: Button
    private lateinit var curveBtn: Button
    private lateinit var sizeText: TextView
    private lateinit var playPauseBtn: Button
    private lateinit var seekBar: SeekBar
    private lateinit var timeText: TextView

    private var mediaPlayer: MediaPlayer? = null
    private var videoSurface: Surface? = null
    private var currentUri: Uri? = null
    private var currentTitle: String = "No movie selected"
    private var isPrepared = false
    private var userSeeking = false
    private var pendingSeekMs = 0

    private var stereoMode = MODE_SBS
    private var curvePreset = 1 // 0 = Flat, 1 = VR Curve (42-45mm lenses), 2 = Deep IMAX
    private var screenScale = 0.94f
    private var ipdShift = 0.0f

    private val uiHandler = Handler(Looper.getMainLooper())
    private val hideControlsRunnable = Runnable { setControlsVisible(false) }
    private val progressRunnable = object : Runnable {
        override fun run() {
            updateProgressUi()
            uiHandler.postDelayed(this, 500L)
        }
    }

    private val pickMovieLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode != Activity.RESULT_OK) return@registerForActivityResult
        val uri = result.data?.data ?: return@registerForActivityResult
        try {
            contentResolver.takePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION
            )
        } catch (_: Throwable) {}
        openMovie(uri, startMs = 0)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        lockDisplayRefreshRate(60f)
        applyImmersiveFullscreen()

        stereoMode = prefs.getInt("mode", MODE_SBS)
        curvePreset = prefs.getInt("curve", 1).coerceIn(0, 2)
        screenScale = prefs.getFloat("scale", 0.94f).coerceIn(0.65f, 1.15f)
        ipdShift = prefs.getFloat("ipd", 0.0f).coerceIn(-0.08f, 0.08f)

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
        }

        // 1. Hardware-only OpenGL ES 2.0 Stereo Video Surface (RENDERMODE_WHEN_DIRTY = ultra low power)
        renderer = StereoVideoRenderer(
            onSurfaceReady = { surface ->
                runOnUiThread {
                    videoSurface = surface
                    if (mediaPlayer != null) {
                        try { mediaPlayer?.setSurface(surface) } catch (_: Throwable) {}
                    } else {
                        restoreLastMovieIfAvailable()
                    }
                }
            },
            onFrameArrived = {
                glView.requestRender()
            }
        ).apply {
            mode = stereoMode
            curve = curveValue(curvePreset)
            scale = screenScale
            ipd = ipdShift
        }

        glView = GLSurfaceView(this).apply {
            setEGLContextClientVersion(2)
            preserveEGLContextOnPause = true
            setRenderer(renderer)
            renderMode = GLSurfaceView.RENDERMODE_WHEN_DIRTY
            setOnTouchListener { _, event ->
                if (event.action == MotionEvent.ACTION_UP) {
                    toggleControls()
                }
                true
            }
        }
        root.addView(
            glView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        // 2. Empty state prompt (shown when no movie is loaded yet)
        emptyPrompt = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.argb(210, 8, 12, 22))
            setPadding(48, 36, 48, 36)
        }
        val emptyTitle = TextView(this).apply {
            text = "VR-X Offline 3D Cinema"
            setTextColor(Color.WHITE)
            textSize = 22f
            gravity = Gravity.CENTER
        }
        val emptySub = TextView(this).apply {
            text = "Zero laptop, zero ARCore, lowest battery load.\nPick any 3D SBS, 3D OU, or 2D movie saved on your phone."
            setTextColor(Color.LTGRAY)
            textSize = 14f
            gravity = Gravity.CENTER
            setPadding(0, 12, 0, 24)
        }
        val emptyPickBtn = makePillButton("Pick Movie from Phone", Color.rgb(37, 99, 235)) {
            launchMoviePicker()
        }
        emptyPrompt.addView(emptyTitle)
        emptyPrompt.addView(emptySub)
        emptyPrompt.addView(emptyPickBtn)
        root.addView(
            emptyPrompt,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        // 3. Auto-hiding Controls Overlay
        controlsOverlay = FrameLayout(this).apply {
            visibility = View.GONE
        }

        // Top Bar
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.argb(195, 10, 14, 24))
            setPadding(24, 16, 24, 16)
        }
        titleText = TextView(this).apply {
            text = currentTitle
            setTextColor(Color.WHITE)
            textSize = 15f
            maxLines = 1
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val pickBtn = makePillButton("Pick Movie", Color.rgb(37, 99, 235)) {
            launchMoviePicker()
        }
        modeBtn = makePillButton(modeLabel(stereoMode), Color.rgb(124, 58, 237)) {
            cycleStereoMode()
        }
        curveBtn = makePillButton(curveLabel(curvePreset), Color.rgb(13, 148, 136)) {
            cycleCurveMode()
        }
        val sizeMinus = makePillButton("Size -", Color.rgb(45, 55, 72)) {
            adjustScale(-0.05f)
        }
        sizeText = TextView(this).apply {
            text = "${(screenScale * 100).toInt()}%"
            setTextColor(Color.WHITE)
            textSize = 13f
            setPadding(8, 0, 8, 0)
        }
        val sizePlus = makePillButton("Size +", Color.rgb(45, 55, 72)) {
            adjustScale(+0.05f)
        }
        val ipdMinus = makePillButton("IPD -", Color.rgb(45, 55, 72)) {
            adjustIpd(-0.01f)
        }
        val ipdPlus = makePillButton("IPD +", Color.rgb(45, 55, 72)) {
            adjustIpd(+0.01f)
        }
        topBar.addView(titleText)
        topBar.addView(pickBtn)
        topBar.addView(modeBtn)
        topBar.addView(curveBtn)
        topBar.addView(sizeMinus)
        topBar.addView(sizeText)
        topBar.addView(sizePlus)
        topBar.addView(ipdMinus)
        topBar.addView(ipdPlus)

        controlsOverlay.addView(
            topBar,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP
            )
        )

        // Bottom Bar
        val bottomBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.argb(195, 10, 14, 24))
            setPadding(24, 14, 24, 18)
        }
        val rwBtn = makePillButton("-10s", Color.rgb(45, 55, 72)) { seekBy(-10_000) }
        playPauseBtn = makePillButton("Pause", Color.rgb(16, 185, 129)) { togglePlayPause() }
        val ffBtn = makePillButton("+10s", Color.rgb(45, 55, 72)) { seekBy(+10_000) }

        seekBar = SeekBar(this).apply {
            max = 1000
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                setMargins(16, 0, 16, 0)
            }
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                    if (fromUser && isPrepared) {
                        val dur = mediaPlayer?.duration ?: 0
                        if (dur > 0) {
                            val target = (dur.toLong() * progress / 1000L).toInt()
                            timeText.text = "${formatMs(target)} / ${formatMs(dur)}"
                        }
                    }
                }
                override fun onStartTrackingTouch(sb: SeekBar?) {
                    userSeeking = true
                    uiHandler.removeCallbacks(hideControlsRunnable)
                }
                override fun onStopTrackingTouch(sb: SeekBar?) {
                    userSeeking = false
                    val mp = mediaPlayer
                    if (mp != null && isPrepared && mp.duration > 0) {
                        val target = (mp.duration.toLong() * (sb?.progress ?: 0) / 1000L).toInt()
                        mp.seekTo(target)
                    }
                    scheduleAutoHide()
                }
            })
        }
        timeText = TextView(this).apply {
            text = "00:00 / 00:00"
            setTextColor(Color.WHITE)
            textSize = 13f
        }
        bottomBar.addView(rwBtn)
        bottomBar.addView(playPauseBtn)
        bottomBar.addView(ffBtn)
        bottomBar.addView(seekBar)
        bottomBar.addView(timeText)

        controlsOverlay.addView(
            bottomBar,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
            )
        )

        root.addView(
            controlsOverlay,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        setContentView(root)
    }

    private fun makePillButton(label: String, bgColor: Int, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            setTextColor(Color.WHITE)
            textSize = 12f
            isAllCaps = false
            setBackgroundColor(bgColor)
            setPadding(20, 8, 20, 8)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                setMargins(8, 0, 8, 0)
            }
            setOnClickListener {
                onClick()
                scheduleAutoHide()
            }
        }
    }

    private fun launchMoviePicker() {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "video/*"
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        pickMovieLauncher.launch(intent)
    }

    private fun restoreLastMovieIfAvailable() {
        val saved = prefs.getString("last_uri", null) ?: return
        val lastPos = prefs.getInt("last_pos", 0)
        try {
            val uri = Uri.parse(saved)
            contentResolver.openFileDescriptor(uri, "r")?.close()
            openMovie(uri, startMs = lastPos)
        } catch (_: Throwable) {
            emptyPrompt.visibility = View.VISIBLE
        }
    }

    private fun openMovie(uri: Uri, startMs: Int) {
        currentUri = uri
        currentTitle = queryDisplayName(uri)
        titleText.text = currentTitle
        emptyPrompt.visibility = View.GONE

        // Auto-detect 3D mode from filename
        val upper = currentTitle.uppercase(Locale.US)
        stereoMode = when {
            upper.contains("_OU") || upper.contains("3D_OU") || upper.contains("_TB") || upper.contains("OVER-UNDER") || upper.contains("TOP-BOTTOM") -> MODE_OU
            upper.contains("SBS") || upper.contains("3D") || upper.contains("_LR") -> MODE_SBS
            else -> MODE_2D
        }
        renderer.mode = stereoMode
        modeBtn.text = modeLabel(stereoMode)
        prefs.edit()
            .putString("last_uri", uri.toString())
            .putInt("mode", stereoMode)
            .apply()

        releasePlayer()
        isPrepared = false
        pendingSeekMs = startMs

        try {
            val mp = MediaPlayer().apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
                        .build()
                )
                setDataSource(this@OfflineCinemaActivity, uri)
                videoSurface?.let { setSurface(it) }
                setOnVideoSizeChangedListener { _, width, height ->
                    if (width > 0 && height > 0) {
                        renderer.videoAspect = width.toFloat() / height.toFloat()
                        glView.requestRender()
                    }
                }
                setOnPreparedListener { player ->
                    isPrepared = true
                    if (player.videoWidth > 0 && player.videoHeight > 0) {
                        renderer.videoAspect = player.videoWidth.toFloat() / player.videoHeight.toFloat()
                    }
                    if (pendingSeekMs > 1000 && pendingSeekMs < player.duration - 2000) {
                        player.seekTo(pendingSeekMs)
                    }
                    pendingSeekMs = 0
                    player.start()
                    playPauseBtn.text = "Pause"
                    glView.requestRender()
                    setControlsVisible(true)
                }
                setOnCompletionListener {
                    playPauseBtn.text = "Play"
                    setControlsVisible(true)
                }
                setOnErrorListener { _, what, extra ->
                    Toast.makeText(
                        this@OfflineCinemaActivity,
                        "Cannot play video (code $what/$extra). Use H.264 MP4.",
                        Toast.LENGTH_LONG
                    ).show()
                    emptyPrompt.visibility = View.VISIBLE
                    true
                }
                prepareAsync()
            }
            mediaPlayer = mp
        } catch (e: Exception) {
            Toast.makeText(this, "Failed to open video: ${e.message}", Toast.LENGTH_LONG).show()
            emptyPrompt.visibility = View.VISIBLE
        }
    }

    private fun queryDisplayName(uri: Uri): String {
        return try {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            } ?: uri.lastPathSegment ?: "Movie"
        } catch (_: Throwable) {
            "Movie"
        }
    }

    private fun cycleStereoMode() {
        stereoMode = (stereoMode + 1) % 3
        renderer.mode = stereoMode
        modeBtn.text = modeLabel(stereoMode)
        prefs.edit().putInt("mode", stereoMode).apply()
        glView.requestRender()
    }

    private fun modeLabel(mode: Int): String = when (mode) {
        MODE_SBS -> "3D SBS"
        MODE_OU -> "3D OU"
        else -> "2D"
    }

    private fun curveValue(preset: Int): Float = when (preset) {
        1 -> 0.22f
        2 -> 0.34f
        else -> 0.0f
    }

    private fun curveLabel(preset: Int): String = when (preset) {
        1 -> "VR Curve"
        2 -> "IMAX Deep"
        else -> "Flat"
    }

    private fun cycleCurveMode() {
        curvePreset = (curvePreset + 1) % 3
        renderer.curve = curveValue(curvePreset)
        curveBtn.text = curveLabel(curvePreset)
        prefs.edit().putInt("curve", curvePreset).apply()
        glView.requestRender()
    }

    private fun adjustScale(delta: Float) {
        screenScale = (screenScale + delta).coerceIn(0.65f, 1.15f)
        renderer.scale = screenScale
        sizeText.text = "${(screenScale * 100).toInt()}%"
        prefs.edit().putFloat("scale", screenScale).apply()
        glView.requestRender()
    }

    private fun adjustIpd(delta: Float) {
        ipdShift = (ipdShift + delta).coerceIn(-0.08f, 0.08f)
        renderer.ipd = ipdShift
        prefs.edit().putFloat("ipd", ipdShift).apply()
        glView.requestRender()
    }

    private fun togglePlayPause() {
        val mp = mediaPlayer ?: return
        if (!isPrepared) return
        if (mp.isPlaying) {
            mp.pause()
            playPauseBtn.text = "Play"
        } else {
            mp.start()
            playPauseBtn.text = "Pause"
        }
    }

    private fun seekBy(deltaMs: Int) {
        val mp = mediaPlayer ?: return
        if (!isPrepared) return
        val target = (mp.currentPosition + deltaMs).coerceIn(0, mp.duration.coerceAtLeast(0))
        mp.seekTo(target)
        updateProgressUi()
    }

    private fun toggleControls() {
        setControlsVisible(controlsOverlay.visibility != View.VISIBLE)
    }

    private fun setControlsVisible(visible: Boolean) {
        uiHandler.removeCallbacks(hideControlsRunnable)
        controlsOverlay.visibility = if (visible) View.VISIBLE else View.GONE
        if (visible) {
            updateProgressUi()
            scheduleAutoHide()
        } else {
            applyImmersiveFullscreen()
        }
    }

    private fun scheduleAutoHide() {
        uiHandler.removeCallbacks(hideControlsRunnable)
        if (mediaPlayer?.isPlaying == true) {
            uiHandler.postDelayed(hideControlsRunnable, 4000L)
        }
    }

    private fun updateProgressUi() {
        val mp = mediaPlayer ?: return
        if (!isPrepared || userSeeking) return
        val dur = mp.duration
        val pos = mp.currentPosition
        if (dur > 0) {
            seekBar.progress = ((pos.toLong() * 1000L) / dur.toLong()).toInt().coerceIn(0, 1000)
            timeText.text = "${formatMs(pos)} / ${formatMs(dur)}"
        }
    }

    private fun formatMs(ms: Int): String {
        val totalSec = (ms / 1000).coerceAtLeast(0)
        val h = totalSec / 3600
        val m = (totalSec % 3600) / 60
        val s = totalSec % 60
        return if (h > 0) String.format(Locale.US, "%d:%02d:%02d", h, m, s)
        else String.format(Locale.US, "%02d:%02d", m, s)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        when (keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
            KeyEvent.KEYCODE_HEADSETHOOK,
            KeyEvent.KEYCODE_SPACE -> {
                togglePlayPause()
                return true
            }
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD,
            KeyEvent.KEYCODE_DPAD_RIGHT -> {
                seekBy(+10_000)
                return true
            }
            KeyEvent.KEYCODE_MEDIA_REWIND,
            KeyEvent.KEYCODE_DPAD_LEFT -> {
                seekBy(-10_000)
                return true
            }
        }
        return super.onKeyDown(keyCode, event)
    }

    @Suppress("DEPRECATION")
    private fun lockDisplayRefreshRate(targetHz: Float = 60f) {
        try {
            val disp = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) display else windowManager.defaultDisplay
            if (disp != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val cur = disp.mode
                val sameRes = disp.supportedModes.filter {
                    it.physicalWidth == cur.physicalWidth && it.physicalHeight == cur.physicalHeight
                }.ifEmpty { disp.supportedModes.toList() }
                val chosen = sameRes.minByOrNull { kotlin.math.abs(it.refreshRate - targetHz) } ?: cur
                val lp = window.attributes
                lp.preferredDisplayModeId = chosen.modeId
                lp.preferredRefreshRate = chosen.refreshRate
                window.attributes = lp
            } else {
                val lp = window.attributes
                lp.preferredRefreshRate = targetHz
                window.attributes = lp
            }
        } catch (_: Throwable) {}
    }

    override fun onResume() {
        super.onResume()
        lockDisplayRefreshRate(60f)
        applyImmersiveFullscreen()
        glView.onResume()
        uiHandler.post(progressRunnable)
    }

    override fun onPause() {
        super.onPause()
        uiHandler.removeCallbacks(progressRunnable)
        uiHandler.removeCallbacks(hideControlsRunnable)
        try {
            val mp = mediaPlayer
            if (mp != null && isPrepared) {
                prefs.edit().putInt("last_pos", mp.currentPosition).apply()
                if (mp.isPlaying) {
                    mp.pause()
                    playPauseBtn.text = "Play"
                }
            }
        } catch (_: Throwable) {}
        glView.onPause()
    }

    override fun onDestroy() {
        super.onDestroy()
        releasePlayer()
        try { videoSurface?.release() } catch (_: Throwable) {}
        videoSurface = null
    }

    private fun releasePlayer() {
        try { mediaPlayer?.stop() } catch (_: Throwable) {}
        try { mediaPlayer?.release() } catch (_: Throwable) {}
        mediaPlayer = null
    }

    @Suppress("DEPRECATION")
    private fun applyImmersiveFullscreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        )
    }

    /**
     * Minimal zero-copy OpenGL ES 2.0 Stereo Video Renderer.
     * Draws Left and Right halves of the phone screen directly from MediaPlayer's hardware OES texture.
     */
    private class StereoVideoRenderer(
        private val onSurfaceReady: (Surface) -> Unit,
        private val onFrameArrived: () -> Unit
    ) : GLSurfaceView.Renderer {

        @Volatile var mode: Int = MODE_SBS
        @Volatile var curve: Float = 0.22f
        @Volatile var scale: Float = 0.94f
        @Volatile var ipd: Float = 0.0f
        @Volatile var videoAspect: Float = 16f / 9f

        private var eyeViewportAspect: Float = 1.11f
        private var program = 0
        private var textureId = 0
        private var surfaceTexture: SurfaceTexture? = null
        private val frameAvailable = AtomicBoolean(false)
        private val stMatrix = FloatArray(16).apply { Matrix.setIdentityM(this, 0) }

        private var aPosLoc = 0
        private var aUvLoc = 0
        private var uTexMatrixLoc = 0
        private var uModeLoc = 0
        private var uCurveLoc = 0
        private var uScaleLoc = 0
        private var uIpdLoc = 0
        private var uVideoAspectLoc = 0
        private var uEyeAspectLoc = 0

        private val quadBuffer: FloatBuffer = ByteBuffer.allocateDirect(4 * 4 * 4)
            .order(ByteOrder.nativeOrder())
            .asFloatBuffer().apply {
                // x, y, u, v (triangle strip)
                put(floatArrayOf(
                    -1f, -1f, 0f, 0f,
                     1f, -1f, 1f, 0f,
                    -1f,  1f, 0f, 1f,
                     1f,  1f, 1f, 1f
                ))
                position(0)
            }

        private val vertexShaderSrc = """
            attribute vec2 aPos;
            attribute vec2 aUv;
            varying vec2 vScreenUv;
            void main() {
                vScreenUv = aUv;
                gl_Position = vec4(aPos, 0.0, 1.0);
            }
        """.trimIndent()

        private val fragmentShaderSrc = """
            #extension GL_OES_EGL_image_external : require
            precision mediump float;
            uniform samplerExternalOES uTex;
            uniform mat4 uTexMatrix;
            uniform int uMode;
            uniform float uCurve;
            uniform float uScale;
            uniform float uIpd;
            uniform float uVideoAspect;
            uniform float uEyeAspect;
            varying vec2 vScreenUv;

            void main() {
                bool isRight = vScreenUv.x >= 0.5;
                vec2 eyeUv = vec2(
                    isRight ? (vScreenUv.x - 0.5) * 2.0 : vScreenUv.x * 2.0,
                    vScreenUv.y
                );

                // IPD centering shift for VR headset lenses
                eyeUv.x += isRight ? -uIpd : uIpd;

                // VR lens barrel distortion + curved cinema pre-warp (0 = Flat, 0.22 = 42-45mm VR Curve, 0.34 = Deep IMAX)
                if (uCurve > 0.001) {
                    vec2 p = (eyeUv - 0.5) * 2.0;
                    float r2 = dot(p, p);
                    float warp = 1.0 + uCurve * r2 + (uCurve * 0.28) * r2 * r2;
                    eyeUv = p * warp * 0.5 + 0.5;
                }

                // Screen zoom scale
                vec2 uv = (eyeUv - 0.5) / uScale + 0.5;

                // Per-eye aspect ratio (auto-handles Full-SBS 32:9, Half-SBS 16:9, Full-OU, Half-OU, and 2D)
                float perEyeAspect = uVideoAspect;
                if (uMode == 1 && uVideoAspect > 2.6) {
                    perEyeAspect = uVideoAspect * 0.5;
                } else if (uMode == 2 && uVideoAspect < 1.1) {
                    perEyeAspect = uVideoAspect * 2.0;
                }

                // Letterbox / pillarbox inside each eye
                if (perEyeAspect > uEyeAspect) {
                    float sy = perEyeAspect / uEyeAspect;
                    uv.y = (uv.y - 0.5) * sy + 0.5;
                } else {
                    float sx = uEyeAspect / perEyeAspect;
                    uv.x = (uv.x - 0.5) * sx + 0.5;
                }

                if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
                    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
                    return;
                }

                // Stereoscopic crop (uTexMatrix handles Android Y-flip)
                vec2 sampleUv = uv;
                if (uMode == 1) {
                    sampleUv.x = isRight ? (0.5 + uv.x * 0.5) : (uv.x * 0.5);
                } else if (uMode == 2) {
                    sampleUv.y = isRight ? (uv.y * 0.5) : (0.5 + uv.y * 0.5);
                }

                vec2 texUv = (uTexMatrix * vec4(sampleUv, 0.0, 1.0)).xy;
                gl_FragColor = texture2D(uTex, texUv);
            }
        """.trimIndent()

        override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
            GLES20.glClearColor(0f, 0f, 0f, 1f)
            program = buildProgram(vertexShaderSrc, fragmentShaderSrc)
            aPosLoc = GLES20.glGetAttribLocation(program, "aPos")
            aUvLoc = GLES20.glGetAttribLocation(program, "aUv")
            uTexMatrixLoc = GLES20.glGetUniformLocation(program, "uTexMatrix")
            uModeLoc = GLES20.glGetUniformLocation(program, "uMode")
            uCurveLoc = GLES20.glGetUniformLocation(program, "uCurve")
            uScaleLoc = GLES20.glGetUniformLocation(program, "uScale")
            uIpdLoc = GLES20.glGetUniformLocation(program, "uIpd")
            uVideoAspectLoc = GLES20.glGetUniformLocation(program, "uVideoAspect")
            uEyeAspectLoc = GLES20.glGetUniformLocation(program, "uEyeAspect")

            val textures = IntArray(1)
            GLES20.glGenTextures(1, textures, 0)
            textureId = textures[0]
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, textureId)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)

            val st = SurfaceTexture(textureId).apply {
                setOnFrameAvailableListener {
                    frameAvailable.set(true)
                    onFrameArrived()
                }
            }
            surfaceTexture = st
            onSurfaceReady(Surface(st))
        }

        override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
            GLES20.glViewport(0, 0, width, height)
            if (width > 0 && height > 0) {
                eyeViewportAspect = (width * 0.5f) / height.toFloat()
            }
        }

        override fun onDrawFrame(gl: GL10?) {
            if (frameAvailable.compareAndSet(true, false)) {
                try {
                    surfaceTexture?.updateTexImage()
                    surfaceTexture?.getTransformMatrix(stMatrix)
                } catch (_: Throwable) {}
            }

            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
            GLES20.glUseProgram(program)

            GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, textureId)

            GLES20.glUniformMatrix4fv(uTexMatrixLoc, 1, false, stMatrix, 0)
            GLES20.glUniform1i(uModeLoc, mode)
            GLES20.glUniform1f(uCurveLoc, curve)
            GLES20.glUniform1f(uScaleLoc, scale)
            GLES20.glUniform1f(uIpdLoc, ipd)
            GLES20.glUniform1f(uVideoAspectLoc, videoAspect)
            GLES20.glUniform1f(uEyeAspectLoc, eyeViewportAspect)

            quadBuffer.position(0)
            GLES20.glEnableVertexAttribArray(aPosLoc)
            GLES20.glVertexAttribPointer(aPosLoc, 2, GLES20.GL_FLOAT, false, 16, quadBuffer)

            quadBuffer.position(2)
            GLES20.glEnableVertexAttribArray(aUvLoc)
            GLES20.glVertexAttribPointer(aUvLoc, 2, GLES20.GL_FLOAT, false, 16, quadBuffer)

            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)

            GLES20.glDisableVertexAttribArray(aPosLoc)
            GLES20.glDisableVertexAttribArray(aUvLoc)
        }

        private fun buildProgram(vSrc: String, fSrc: String): Int {
            val vs = compileShader(GLES20.GL_VERTEX_SHADER, vSrc)
            val fs = compileShader(GLES20.GL_FRAGMENT_SHADER, fSrc)
            val prog = GLES20.glCreateProgram()
            GLES20.glAttachShader(prog, vs)
            GLES20.glAttachShader(prog, fs)
            GLES20.glLinkProgram(prog)
            return prog
        }

        private fun compileShader(type: Int, src: String): Int {
            val shader = GLES20.glCreateShader(type)
            GLES20.glShaderSource(shader, src)
            GLES20.glCompileShader(shader)
            return shader
        }
    }
}
