package com.vrx.arcorebridge

import android.content.Context
import android.graphics.Bitmap
import android.media.Image
import android.util.Log
import android.view.Surface
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.handlandmarker.HandLandmarker
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Runs Google MediaPipe HandLandmarker natively on a background thread using ARCore's
 * CPU camera frames, pushing 21-point landmarks into VR-X's hands.js without stalling
 * the 60 FPS OpenGL / WebGL render loop.
 */
class NativeHandTracker(
    private val context: Context,
    private val onHandsJs: (String) -> Unit,
    private val onError: (String) -> Unit = {}
) {
    @Volatile
    var enabled: Boolean = true

    private val executor = Executors.newSingleThreadExecutor()
    private val busy = AtomicBoolean(false)
    private var landmarker: HandLandmarker? = null
    private var lastSubmitMs = 0L
    private var lastTsMs = 0L
    private var hadHands = false
    private var rgbPixels: IntArray = IntArray(0)
    private var workBitmap: Bitmap? = null

    init {
        executor.execute {
            try {
                val base = BaseOptions.builder()
                    .setModelAssetPath("hand_landmarker.task")
                    .setDelegate(Delegate.CPU)
                    .build()
                val options = HandLandmarker.HandLandmarkerOptions.builder()
                    .setBaseOptions(base)
                    .setRunningMode(RunningMode.VIDEO)
                    .setNumHands(2)
                    .setMinHandDetectionConfidence(0.30f)
                    .setMinHandPresenceConfidence(0.30f)
                    .setMinTrackingConfidence(0.25f)
                    .build()
                landmarker = HandLandmarker.createFromOptions(context, options)
                Log.i("VRXHands", "MediaPipe HandLandmarker initialized (CPU)")
            } catch (t: Throwable) {
                landmarker = null
                Log.e("VRXHands", "Failed to init HandLandmarker", t)
                onError("Hand tracker init failed: ${t.message}")
            }
        }
    }

    fun canAcceptFrame(nowMs: Long): Boolean {
        if (!enabled || landmarker == null || busy.get()) return false
        val interval = if (hadHands) 36L else 75L // ~27 Hz active, ~13 Hz idle
        return nowMs - lastSubmitMs >= interval
    }

    /**
     * Copies an upright, downscaled (~256-320px wide) RGB bitmap from ARCore's YUV_420_888 Image
     * so the Image can be closed on the GL thread right away, then runs MediaPipe asynchronously.
     */
    fun submitImage(image: Image, displayRotation: Int, nowMs: Long) {
        if (!busy.compareAndSet(false, true)) return
        lastSubmitMs = nowMs
        try {
            val w = image.width
            val h = image.height
            val step = (w / 256).coerceAtLeast(1)
            val dw = (w / step).coerceAtLeast(1)
            val dh = (h / step).coerceAtLeast(1)
            val needed = dw * dh
            if (rgbPixels.size != needed) {
                rgbPixels = IntArray(needed)
                workBitmap?.recycle()
                workBitmap = Bitmap.createBitmap(dw, dh, Bitmap.Config.ARGB_8888)
            }

            val yPlane = image.planes[0]
            val uPlane = image.planes[1]
            val vPlane = image.planes[2]
            val yBuf = yPlane.buffer
            val uBuf = uPlane.buffer
            val vBuf = vPlane.buffer
            val yLimit = yBuf.limit() - 1
            val uLimit = uBuf.limit() - 1
            val vLimit = vBuf.limit() - 1
            val yRowStride = yPlane.rowStride
            val yPixStride = yPlane.pixelStride
            val uRowStride = uPlane.rowStride
            val uPixStride = uPlane.pixelStride
            val vRowStride = vPlane.rowStride
            val vPixStride = vPlane.pixelStride

            // Flip pixels 180 deg during copy when phone is in reverse landscape so MediaPipe sees upright hands
            val flip180 = (displayRotation == Surface.ROTATION_270)

            var idx = 0
            for (dy in 0 until dh) {
                val sy = (if (flip180) (h - 1 - dy * step) else (dy * step)).coerceIn(0, h - 1)
                val yRow = sy * yRowStride
                val uvRowU = (sy shr 1) * uRowStride
                val uvRowV = (sy shr 1) * vRowStride
                for (dx in 0 until dw) {
                    val sx = (if (flip180) (w - 1 - dx * step) else (dx * step)).coerceIn(0, w - 1)
                    val yIdx = (yRow + sx * yPixStride).coerceIn(0, yLimit)
                    val uvCol = sx shr 1
                    val uIdx = (uvRowU + uvCol * uPixStride).coerceIn(0, uLimit)
                    val vIdx = (uvRowV + uvCol * vPixStride).coerceIn(0, vLimit)

                    val yVal = (yBuf.get(yIdx).toInt() and 0xFF) - 16
                    val uVal = (uBuf.get(uIdx).toInt() and 0xFF) - 128
                    val vVal = (vBuf.get(vIdx).toInt() and 0xFF) - 128

                    val y1192 = 1192 * (if (yVal < 0) 0 else yVal)
                    var r = (y1192 + 1634 * vVal) shr 10
                    var g = (y1192 - 833 * vVal - 400 * uVal) shr 10
                    var b = (y1192 + 2066 * uVal) shr 10
                    if (r < 0) r = 0 else if (r > 255) r = 255
                    if (g < 0) g = 0 else if (g > 255) g = 255
                    if (b < 0) b = 0 else if (b > 255) b = 255
                    rgbPixels[idx++] = (0xFF shl 24) or (r shl 16) or (g shl 8) or b
                }
            }

            val bmp = workBitmap ?: run { busy.set(false); return }
            bmp.setPixels(rgbPixels, 0, dw, 0, 0, dw, dh)

            executor.execute {
                try {
                    val lm = landmarker ?: return@execute
                    val ts = maxOf(System.currentTimeMillis(), lastTsMs + 1L)
                    lastTsMs = ts
                    val result = lm.detectForVideo(BitmapImageBuilder(bmp).build(), ts)
                    val handsList = result.landmarks()
                    val handedness = result.handednesses()
                    if (handsList.isEmpty()) {
                        if (hadHands) {
                            hadHands = false
                            onHandsJs("window.__arcoreHands && window.__arcoreHands([]);")
                        }
                        return@execute
                    }
                    hadHands = true
                    val sb = StringBuilder(1024)
                    sb.append("window.__arcoreHands && window.__arcoreHands([")
                    for (i in handsList.indices) {
                        if (i > 0) sb.append(',')
                        val side = if (i < handedness.size && handedness[i].isNotEmpty()) {
                            handedness[i][0].categoryName()
                        } else ""
                        sb.append("{\"side\":\"").append(side).append("\",\"pts\":[")
                        val pts = handsList[i]
                        for (j in pts.indices) {
                            if (j > 0) sb.append(',')
                            val p = pts[j]
                            sb.append(String.format(Locale.US, "[%.4f,%.4f,%.4f]", p.x(), p.y(), p.z()))
                        }
                        sb.append("]}")
                    }
                    sb.append("]);")
                    onHandsJs(sb.toString())
                } catch (t: Throwable) {
                    Log.w("VRXHands", "detectForVideo error: ${t.message}")
                } finally {
                    busy.set(false)
                }
            }
        } catch (t: Throwable) {
            Log.w("VRXHands", "submitImage error: ${t.message}")
            busy.set(false)
        }
    }

    fun close() {
        enabled = false
        executor.execute {
            try { landmarker?.close() } catch (_: Throwable) {}
            landmarker = null
            workBitmap?.recycle()
            workBitmap = null
        }
        executor.shutdown()
    }
}
