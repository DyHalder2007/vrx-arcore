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
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.URL
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager
import kotlin.math.roundToInt

/**
 * Hand tracker with three zero-GPU-stall modes:
 * 1) Raw UDP Laptop Offload ("udp://host:5006"): 0% phone AI, 50 Hz single-packet JPEG over 5 GHz Wi-Fi.
 * 2) Keep-Alive HTTP Laptop Offload ("http(s)://.../hands/frame"): 0% phone AI, 50 Hz over USB adb reverse.
 * 3) Standalone On-Phone CPU mode (fallback): 22 Hz / 192px CPU MediaPipe with 1-Hand or 2-Hand toggle.
 */
class NativeHandTracker(
    private val context: Context,
    private val onHandsJs: (String) -> Unit,
    private val onError: (String) -> Unit = {}
) {
    @Volatile
    var enabled: Boolean = true

    /**
     * null -> standalone on-phone CPU MediaPipe
     * "webcam" -> laptop webcam handles tracking (0% phone camera readback & 0% AI)
     * "udp://192.168.x.x:5006" -> Raw UDP 50 Hz JPEG offload (0% phone AI, ~1 ms transport)
     * "http(s)://.../hands/frame" -> Persistent Keep-Alive HTTP 50 Hz offload (for USB adb reverse)
     */
    @Volatile
    var offloadUrl: String? = null

    @Volatile
    private var maxHands: Int = 2

    private val executor = Executors.newSingleThreadExecutor()
    private val busy = AtomicBoolean(false)
    private var landmarker: HandLandmarker? = null
    private var lastSubmitMs = 0L
    private var lastTsMs = 0L
    private var hadHands = false

    // Cached UDP socket + resolved target for zero-allocation 50 Hz raw UDP frame streaming
    private var udpSocket: DatagramSocket? = null
    private var udpTargetSpec: String = ""
    private var udpAddr: InetAddress? = null
    private var udpPort: Int = 5006

    // Reused buffers (zero per-frame heap allocations)
    private var yBytes = ByteArray(0)
    private var uBytes = ByteArray(0)
    private var vBytes = ByteArray(0)
    private var rgbPixels = IntArray(0)
    private val bitmapLock = Any()
    private var workBitmap: Bitmap? = null
    private val jsBuilder = StringBuilder(1536)
    private val jpegOut = ByteArrayOutputStream(12288)

    private val trustAllSsl by lazy {
        val tm = arrayOf<TrustManager>(object : X509TrustManager {
            override fun checkClientTrusted(c: Array<X509Certificate>, t: String) {}
            override fun checkServerTrusted(c: Array<X509Certificate>, t: String) {}
            override fun getAcceptedIssuers(): Array<X509Certificate> = arrayOf()
        })
        SSLContext.getInstance("TLS").apply { init(null, tm, SecureRandom()) }.socketFactory
    }

    private fun buildCpuLandmarker(handsCount: Int): HandLandmarker {
        val base = BaseOptions.builder()
            .setModelAssetPath("hand_landmarker.task")
            .setDelegate(Delegate.CPU)
            .build()
        val options = HandLandmarker.HandLandmarkerOptions.builder()
            .setBaseOptions(base)
            .setRunningMode(RunningMode.VIDEO)
            .setNumHands(handsCount.coerceIn(1, 2))
            .setMinHandDetectionConfidence(0.40f)
            .setMinHandPresenceConfidence(0.40f)
            .setMinTrackingConfidence(0.35f)
            .build()
        return HandLandmarker.createFromOptions(context, options)
    }

    init {
        executor.execute {
            try {
                landmarker = buildCpuLandmarker(maxHands)
                Log.i("VRXHands", "MediaPipe HandLandmarker initialized (CPU ${maxHands}-hand)")
            } catch (t: Throwable) {
                landmarker = null
                Log.e("VRXHands", "Failed to init HandLandmarker", t)
                onError("Hand tracker init failed: ${t.message}")
            }
        }
    }

    fun setMaxHands(count: Int) {
        val clamped = count.coerceIn(1, 2)
        if (clamped == maxHands) return
        maxHands = clamped
        executor.execute {
            try {
                val old = landmarker
                landmarker = buildCpuLandmarker(clamped)
                lastTsMs = 0L
                try { old?.close() } catch (_: Throwable) {}
                Log.i("VRXHands", "Switched on-phone CPU landmarker to ${clamped}-hand")
            } catch (t: Throwable) {
                Log.w("VRXHands", "setMaxHands error: ${t.message}")
            }
        }
    }

    fun canAcceptFrame(nowMs: Long): Boolean {
        if (!enabled || busy.get()) return false
        val offload = offloadUrl
        if (offload == "webcam") return false
        if (!offload.isNullOrBlank()) {
            return nowMs - lastSubmitMs >= 20L // ~50 Hz zero-AI laptop offload!
        }
        if (landmarker == null) return false
        val interval = if (hadHands) 45L else 100L // ~22 Hz active, ~10 Hz idle on phone CPU
        return nowMs - lastSubmitMs >= interval
    }

    /**
     * Performs ONLY fast native ByteBuffer->ByteArray copies on the GL thread (< 0.3 ms)
     * so ARCore's Image can be closed immediately, then decodes YUV->RGB and either streams
     * a tiny JPEG to the laptop (UDP/HTTP) or runs MediaPipe CPU on the background thread.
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
            val currentOffload = offloadUrl

            executor.execute {
                try {
                    val targetW = if (!currentOffload.isNullOrBlank()) 320 else 192
                    val step = (w / targetW).coerceAtLeast(1)
                    val dw = (w / step).coerceAtLeast(1)
                    val dh = (h / step).coerceAtLeast(1)
                    val needed = dw * dh
                    synchronized(bitmapLock) {
                        if (rgbPixels.size != needed) {
                            rgbPixels = IntArray(needed)
                            workBitmap?.recycle()
                            workBitmap = Bitmap.createBitmap(dw, dh, Bitmap.Config.ARGB_8888)
                        }
                    }
                    val bmp = workBitmap ?: return@execute

                    val yMax = yLen - 1
                    val uMax = uLen - 1
                    val vMax = vLen - 1
                    var idx = 0
                    for (dy in 0 until dh) {
                        val sy = (if (flip180) (h - 1 - dy * step) else (dy * step)).coerceIn(0, h - 1)
                        val yRow = sy * yRowStride
                        val uvRowU = (sy shr 1) * uRowStride
                        val uvRowV = (sy shr 1) * vRowStride
                        for (dx in 0 until dw) {
                            val sx = (if (flip180) (w - 1 - dx * step) else (dx * step)).coerceIn(0, w - 1)
                            val yIdx = (yRow + sx * yPixStride).coerceIn(0, yMax)
                            val uvCol = sx shr 1
                            val uIdx = (uvRowU + uvCol * uPixStride).coerceIn(0, uMax)
                            val vIdx = (uvRowV + uvCol * vPixStride).coerceIn(0, vMax)

                            val yVal = (yBytes[yIdx].toInt() and 0xFF) - 16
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

                    // Path A: Raw UDP 50 Hz Offload (0% phone AI, ~1 ms transport over 5 GHz Wi-Fi)
                    if (!currentOffload.isNullOrBlank() && currentOffload.startsWith("udp://")) {
                        jpegOut.reset()
                        bmp.compress(Bitmap.CompressFormat.JPEG, 58, jpegOut)
                        val payload = jpegOut.toByteArray()
                        if (payload.size <= 60000) sendUdpOffloadFrame(currentOffload, payload)
                        return@execute
                    }

                    // Path B: Persistent Keep-Alive HTTP 50 Hz Offload (0% phone AI, for USB adb reverse)
                    if (!currentOffload.isNullOrBlank() && currentOffload != "webcam") {
                        jpegOut.reset()
                        bmp.compress(Bitmap.CompressFormat.JPEG, 65, jpegOut)
                        val payload = jpegOut.toByteArray()
                        postOffloadFrame(currentOffload, payload)
                        return@execute
                    }

                    // Path C: Standalone On-Phone CPU MediaPipe
                    val lm = landmarker ?: return@execute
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
                    Log.w("VRXHands", "hand frame error: ${t.message}")
                } finally {
                    busy.set(false)
                }
            }
        } catch (t: Throwable) {
            Log.w("VRXHands", "submitImage error: ${t.message}")
            busy.set(false)
        }
    }

    private fun sendUdpOffloadFrame(spec: String, jpeg: ByteArray) {
        try {
            if (spec != udpTargetSpec || udpAddr == null) {
                val hostPort = spec.removePrefix("udp://")
                val colon = hostPort.lastIndexOf(':')
                val host = if (colon > 0) hostPort.substring(0, colon) else hostPort
                udpPort = if (colon > 0) hostPort.substring(colon + 1).toIntOrNull() ?: 5006 else 5006
                udpAddr = InetAddress.getByName(host)
                udpTargetSpec = spec
            }
            val sock = udpSocket ?: DatagramSocket().also { udpSocket = it }
            val addr = udpAddr ?: return
            sock.send(DatagramPacket(jpeg, jpeg.size, addr, udpPort))
        } catch (_: Throwable) {
            // Silently drop single UDP frame if network briefly hiccups
        }
    }

    private fun postOffloadFrame(urlStr: String, jpeg: ByteArray) {
        try {
            val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                if (this is HttpsURLConnection) {
                    sslSocketFactory = trustAllSsl
                    setHostnameVerifier { _, _ -> true }
                }
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 400
                readTimeout = 400
                setRequestProperty("Connection", "keep-alive")
                setRequestProperty("Content-Type", "image/jpeg")
                setFixedLengthStreamingMode(jpeg.size)
            }
            conn.outputStream.use { it.write(jpeg) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            stream?.use { it.readBytes() }
        } catch (_: Throwable) {
            // Silently skip dropped frame if laptop hand server is momentarily busy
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
            try { udpSocket?.close() } catch (_: Throwable) {}
            udpSocket = null
            synchronized(bitmapLock) {
                workBitmap?.recycle()
                workBitmap = null
            }
        }
        executor.shutdown()
    }
}
