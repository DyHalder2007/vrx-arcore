package com.vrx.arcorebridge

import android.content.Context
import android.graphics.Bitmap
import android.media.Image
import android.util.Base64
import android.util.Log
import android.view.Surface
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.handlandmarker.HandLandmarker
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToInt

/**
 * Runs Google MediaPipe HandLandmarker natively on a background thread using ARCore's
 * CPU camera frames. Only fast native ByteBuffer copies run on the GL thread (< 0.3 ms);
 * YUV->RGB conversion and MediaPipe inference run entirely off-thread so 60 FPS rendering
 * never stalls.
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
    @Volatile private var usingGpu = false
    private var lastSubmitMs = 0L
    private var lastTsMs = 0L
    private var hadHands = false

    // Reused buffers (zero per-frame heap allocations)
    private var yBytes = ByteArray(0)
    private var uBytes = ByteArray(0)
    private var vBytes = ByteArray(0)
    private var rgbPixels = IntArray(0)
    private val bitmapLock = Any()
    private var workBitmap: Bitmap? = null
    private val jsBuilder = StringBuilder(1536)

    private fun buildLandmarker(delegate: Delegate): HandLandmarker {
        val base = BaseOptions.builder()
            .setModelAssetPath("hand_landmarker.task")
            .setDelegate(delegate)
            .build()
        val options = HandLandmarker.HandLandmarkerOptions.builder()
            .setBaseOptions(base)
            .setRunningMode(RunningMode.VIDEO)
            .setNumHands(2)
            .setMinHandDetectionConfidence(0.40f)
            .setMinHandPresenceConfidence(0.40f)
            .setMinTrackingConfidence(0.35f)
            .build()
        return HandLandmarker.createFromOptions(context, options)
    }

    init {
        executor.execute {
            try {
                landmarker = buildLandmarker(Delegate.GPU)
                usingGpu = true
                Log.i("VRXHands", "MediaPipe HandLandmarker initialized (GPU 60Hz)")
            } catch (gpuErr: Throwable) {
                Log.w("VRXHands", "GPU delegate unavailable, falling back to CPU: ${gpuErr.message}")
                try {
                    landmarker = buildLandmarker(Delegate.CPU)
                    usingGpu = false
                    Log.i("VRXHands", "MediaPipe HandLandmarker initialized (CPU)")
                } catch (t: Throwable) {
                    landmarker = null
                    Log.e("VRXHands", "Failed to init HandLandmarker", t)
                    onError("Hand tracker init failed: ${t.message}")
                }
            }
        }
    }

    fun canAcceptFrame(nowMs: Long): Boolean {
        if (!enabled || landmarker == null || busy.get()) return false
        // ~60 Hz on GPU, ~42 Hz on CPU fallback when active; ~18 Hz when idle for instant wake-up
        val interval = if (hadHands) (if (usingGpu) 16L else 24L) else 55L
        return nowMs - lastSubmitMs >= interval
    }

    /**
     * Performs ONLY fast native ByteBuffer->ByteArray copies on the GL thread (< 0.3 ms)
     * so ARCore's Image can be closed immediately, then decodes YUV->RGB and runs MediaPipe
     * completely on the background thread.
     */
    fun submitImage(image: Image, displayRotation: Int, nowMs: Long) {
        if (!busy.compareAndSet(false, true)) return
        lastSubmitMs = nowMs
        try {
            val w = image.width
            val h = image.height
            val yPlane = image.planes[0]
            val uPlane = image.planes[1]
            val vPlane = image.planes[2]

            val yBuf = yPlane.buffer
            val uBuf = uPlane.buffer
            val vBuf = vPlane.buffer
            val yLen = yBuf.remaining()
            val uLen = uBuf.remaining()
            val vLen = vBuf.remaining()

            if (yBytes.size < yLen) yBytes = ByteArray(yLen)
            if (uBytes.size < uLen) uBytes = ByteArray(uLen)
            if (vBytes.size < vLen) vBytes = ByteArray(vLen)

            yBuf.get(yBytes, 0, yLen)
            uBuf.get(uBytes, 0, uLen)
            vBuf.get(vBytes, 0, vLen)

            val yRowStride = yPlane.rowStride
            val yPixStride = yPlane.pixelStride
            val uRowStride = uPlane.rowStride
            val uPixStride = uPlane.pixelStride
            val vRowStride = vPlane.rowStride
            val vPixStride = vPlane.pixelStride
            val flip180 = (displayRotation == Surface.ROTATION_270)

            executor.execute {
                try {
                    val lm = landmarker ?: return@execute
                    val step = (w / 320).coerceAtLeast(1)
                    val dw = (w / step).coerceAtLeast(1)
                    val dh = (h / step).coerceAtLeast(1)
                    val needed = dw * dh
                    if (rgbPixels.size != needed) {
                        rgbPixels = IntArray(needed)
                        workBitmap?.recycle()
                        workBitmap = Bitmap.createBitmap(dw, dh, Bitmap.Config.ARGB_8888)
                    }
                    val bmp = workBitmap ?: return@execute

                    val yMax = yLen - 1
                    val uMax = uLen - 1
                    val vMax = vLen - 1
                    val boxAvg = step >= 2
                    var idx = 0
                    for (dy in 0 until dh) {
                        val sy = (if (flip180) (h - 1 - dy * step) else (dy * step)).coerceIn(0, h - 1)
                        val sy2 = (sy + 1).coerceAtMost(h - 1)
                        val yRow = sy * yRowStride
                        val yRow2 = sy2 * yRowStride
                        val uvRowU = (sy shr 1) * uRowStride
                        val uvRowV = (sy shr 1) * vRowStride
                        for (dx in 0 until dw) {
                            val sx = (if (flip180) (w - 1 - dx * step) else (dx * step)).coerceIn(0, w - 1)
                            val yIdx = (yRow + sx * yPixStride).coerceIn(0, yMax)
                            val yRaw = if (boxAvg) {
                                val sx2 = (sx + 1).coerceAtMost(w - 1)
                                val y1 = yBytes[yIdx].toInt() and 0xFF
                                val y2 = yBytes[(yRow + sx2 * yPixStride).coerceIn(0, yMax)].toInt() and 0xFF
                                val y3 = yBytes[(yRow2 + sx * yPixStride).coerceIn(0, yMax)].toInt() and 0xFF
                                val y4 = yBytes[(yRow2 + sx2 * yPixStride).coerceIn(0, yMax)].toInt() and 0xFF
                                (y1 + y2 + y3 + y4) shr 2
                            } else {
                                yBytes[yIdx].toInt() and 0xFF
                            }
                            val uvCol = sx shr 1
                            val uIdx = (uvRowU + uvCol * uPixStride).coerceIn(0, uMax)
                            val vIdx = (uvRowV + uvCol * vPixStride).coerceIn(0, vMax)

                            val yVal = yRaw - 16
                            val uVal = (uBytes[uIdx].toInt() and 0xFF) - 128
                            val vVal = (vBytes[vIdx].toInt() and 0xFF) - 128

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

                    bmp.setPixels(rgbPixels, 0, dw, 0, 0, dw, dh)

                    val ts = maxOf(System.currentTimeMillis(), lastTsMs + 1L)
                    lastTsMs = ts
                    val result = lm.detectForVideo(BitmapImageBuilder(bmp).build(), ts)
                    val handsList = result.landmarks()
                    val handedness = result.handednesses()
                    if (handsList.isEmpty()) {
                        if (hadHands) {
                            hadHands = false
                            onHandsJs("window.__arcoreHands&&window.__arcoreHands([]);")
                        }
                        return@execute
                    }
                    hadHands = true
                    jsBuilder.setLength(0)
                    jsBuilder.append("window.__arcoreHands&&window.__arcoreHands([")
                    for (i in handsList.indices) {
                        if (i > 0) jsBuilder.append(',')
                        val side = if (i < handedness.size && handedness[i].isNotEmpty()) {
                            handedness[i][0].categoryName()
                        } else ""
                        jsBuilder.append("{\"side\":\"").append(side).append("\",\"pts\":[")
                        val pts = handsList[i]
                        for (j in pts.indices) {
                            if (j > 0) jsBuilder.append(',')
                            val p = pts[j]
                            jsBuilder.append('[')
                            appendFixed4(jsBuilder, p.x())
                            jsBuilder.append(',')
                            appendFixed4(jsBuilder, p.y())
                            jsBuilder.append(',')
                            appendFixed4(jsBuilder, p.z())
                            jsBuilder.append(']')
                        }
                        jsBuilder.append("]}")
                    }
                    jsBuilder.append("]);")
                    onHandsJs(jsBuilder.toString())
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

    private fun appendFixed4(sb: StringBuilder, v: Float) {
        val scaled = (v * 10000f).roundToInt()
        val abs = if (scaled < 0) {
            sb.append('-')
            -scaled
        } else scaled
        sb.append(abs / 10000)
        sb.append('.')
        val frac = abs % 10000
        if (frac < 1000) sb.append('0')
        if (frac < 100) sb.append('0')
        if (frac < 10) sb.append('0')
        sb.append(frac)
    }

    /**
     * Encodes the most recent camera bitmap to a JPEG data URL on demand (for Gemini Vision scan).
     */
    fun captureJpegDataUrl(): String {
        synchronized(bitmapLock) {
            val bmp = workBitmap ?: return ""
            if (bmp.isRecycled) return ""
            return try {
                val out = ByteArrayOutputStream(32768)
                bmp.compress(Bitmap.CompressFormat.JPEG, 82, out)
                "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
            } catch (_: Throwable) {
                ""
            }
        }
    }

    fun close() {
        enabled = false
        executor.execute {
            try { landmarker?.close() } catch (_: Throwable) {}
            landmarker = null
            synchronized(bitmapLock) {
                workBitmap?.recycle()
                workBitmap = null
            }
        }
        executor.shutdown()
    }
}
