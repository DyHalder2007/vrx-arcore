package com.vrx.arcorebridge

import android.app.Activity
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.opengl.GLSurfaceView
import android.view.Surface
import com.google.ar.core.Anchor
import com.google.ar.core.Coordinates2d
import com.google.ar.core.Frame
import com.google.ar.core.Plane
import com.google.ar.core.Point
import com.google.ar.core.Session
import com.google.ar.core.TrackingState
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.atan

/**
 * Renders ARCore's camera passthrough side-by-side (left eye + right eye) in OpenGL ES 2.0,
 * supports on-demand ARCore Wall/Desk Anchor hit-testing, and pushes 6-DOF pose at 60 Hz.
 */
class StereoPassthroughRenderer(
    private val activity: Activity,
    private val getSession: () -> Session?,
    private val handTracker: NativeHandTracker?,
    private val onPose: (String) -> Unit,
    private val onPinResult: (String) -> Unit = {}
) : GLSurfaceView.Renderer {

    @Volatile
    var passthroughEnabled: Boolean = true

    @Volatile
    var cameraScale: Float = 1.0f

    @Volatile
    var eyeWFrac: Float = 0.5f

    @Volatile
    var pinRequested: Boolean = false

    private val activeAnchors = ConcurrentHashMap<Int, Anchor>()
    private val anchorIdSeq = AtomicInteger(1)

    fun clearPin(id: Int) {
        activeAnchors.remove(id)?.let { try { it.detach() } catch (_: Throwable) {} }
    }

    fun clearAllPins() {
        for (id in activeAnchors.keys.toList()) { clearPin(id) }
    }

    private var texId = -1
    private var program = 0
    private var aPos = 0
    private var aUv = 0
    private var uScale = -1
    private var uTexel = -1
    private var viewportW = 1
    private var viewportH = 1
    private var lastPoseMs = 0L
    private var configuredSession: Session? = null
    private var lastRotation = -1
    private var viewportDirty = true
    private var uvReady = false

    private val quadCoords: FloatBuffer = floatBufferOf(
        -1f, -1f,  1f, -1f,  -1f,  1f,  1f,  1f
    )
    private val texUv: FloatBuffer = floatBufferOf(
        0f, 0f,  1f, 0f,  0f, 1f,  1f, 1f
    )
    private val projMatrix = FloatArray(16)

    override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
        GLES20.glClearColor(0f, 0f, 0f, 1f)
        val tex = IntArray(1)
        GLES20.glGenTextures(1, tex, 0)
        texId = tex[0]
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, texId)
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)

        val vs = compileShader(
            GLES20.GL_VERTEX_SHADER,
            """
            attribute vec4 aPos;
            attribute vec2 aUv;
            uniform float uScale;
            varying vec2 vUv;
            void main() {
                gl_Position = vec4(aPos.xy * uScale, 0.0, 1.0);
                vUv = aUv;
            }
            """.trimIndent()
        )
        val fs = compileShader(
            GLES20.GL_FRAGMENT_SHADER,
            """
            #extension GL_OES_EGL_image_external : require
            precision mediump float;
            uniform samplerExternalOES uTex;
            uniform vec2 uTexel;
            varying vec2 vUv;
            void main() {
                vec3 c = texture2D(uTex, vUv).rgb;
                vec3 n = texture2D(uTex, vUv + vec2(0.0, uTexel.y)).rgb;
                vec3 s = texture2D(uTex, vUv - vec2(0.0, uTexel.y)).rgb;
                vec3 e = texture2D(uTex, vUv + vec2(uTexel.x, 0.0)).rgb;
                vec3 w = texture2D(uTex, vUv - vec2(uTexel.x, 0.0)).rgb;
                vec3 avg = 0.25 * (n + s + e + w);
                vec3 mn = min(c, min(min(n, s), min(e, w)));
                vec3 mx = max(c, max(max(n, s), max(e, w)));
                gl_FragColor = vec4(clamp(c + (c - avg) * 0.40, mn, mx), 1.0);
            }
            """.trimIndent()
        )
        program = GLES20.glCreateProgram()
        GLES20.glAttachShader(program, vs)
        GLES20.glAttachShader(program, fs)
        GLES20.glLinkProgram(program)
        aPos = GLES20.glGetAttribLocation(program, "aPos")
        aUv = GLES20.glGetAttribLocation(program, "aUv")
        uScale = GLES20.glGetUniformLocation(program, "uScale")
        uTexel = GLES20.glGetUniformLocation(program, "uTexel")
        configuredSession = null
        viewportDirty = true
        uvReady = false
    }

    override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
        viewportW = width.coerceAtLeast(1)
        viewportH = height.coerceAtLeast(1)
        viewportDirty = true
        uvReady = false
        GLES20.glViewport(0, 0, viewportW, viewportH)
    }

    override fun onDrawFrame(gl: GL10?) {
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
        val session = getSession() ?: return
        try {
            if (configuredSession !== session) {
                session.setCameraTextureName(texId)
                configuredSession = session
                viewportDirty = true
                uvReady = false
            }
            @Suppress("DEPRECATION")
            val rotation = activity.windowManager.defaultDisplay?.rotation ?: Surface.ROTATION_90
            if (viewportDirty || rotation != lastRotation) {
                session.setDisplayGeometry(rotation, (viewportW / 2).coerceAtLeast(1), viewportH)
                lastRotation = rotation
                viewportDirty = false
                uvReady = false
            }

            val frame: Frame = session.update()

            if (passthroughEnabled) {
                if (!uvReady || frame.hasDisplayGeometryChanged()) {
                    quadCoords.position(0)
                    texUv.position(0)
                    frame.transformCoordinates2d(
                        Coordinates2d.OPENGL_NORMALIZED_DEVICE_COORDINATES,
                        quadCoords,
                        Coordinates2d.TEXTURE_NORMALIZED,
                        texUv
                    )
                    uvReady = true
                }

                // Draw the exact same ARCore camera feed into Left Eye & Right Eye viewports
                GLES20.glUseProgram(program)
                GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
                GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, texId)
                if (uScale >= 0) {
                    GLES20.glUniform1f(uScale, cameraScale)
                }
                if (uTexel >= 0) {
                    GLES20.glUniform2f(uTexel, 2.0f / viewportW.toFloat(), 1.0f / viewportH.toFloat())
                }

                quadCoords.position(0)
                texUv.position(0)
                GLES20.glEnableVertexAttribArray(aPos)
                GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 0, quadCoords)
                GLES20.glEnableVertexAttribArray(aUv)
                GLES20.glVertexAttribPointer(aUv, 2, GLES20.GL_FLOAT, false, 0, texUv)

                val halfW = viewportW / 2
                val eyeW = (viewportW * eyeWFrac).toInt().coerceIn(2, halfW)
                val leftX = halfW - eyeW

                GLES20.glEnable(GLES20.GL_SCISSOR_TEST)
                GLES20.glViewport(leftX, 0, eyeW, viewportH)
                GLES20.glScissor(leftX, 0, eyeW, viewportH)
                GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)

                GLES20.glViewport(halfW, 0, eyeW, viewportH)
                GLES20.glScissor(halfW, 0, eyeW, viewportH)
                GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
                GLES20.glDisable(GLES20.GL_SCISSOR_TEST)

                GLES20.glDisableVertexAttribArray(aPos)
                GLES20.glDisableVertexAttribArray(aUv)
            }

            // Feed ARCore CPU camera image to native MediaPipe hand tracker on background thread
            val now = System.currentTimeMillis()
            if (passthroughEnabled && handTracker != null && handTracker.canAcceptFrame(now)) {
                try {
                    val camImg = frame.acquireCameraImage()
                    try {
                        handTracker.submitImage(camImg, rotation, now)
                    } finally {
                        camImg.close()
                    }
                } catch (_: Throwable) {
                    // Camera image may not be ready on the very first frame
                }
            }

            // Push true 6-DOF ARCore pose to WebView at up to ~60 Hz (zero String.format GC allocations)
            if (now - lastPoseMs >= 16L) {
                lastPoseMs = now
                val cam = frame.camera
                val pose = cam.pose
                val t = pose.translation
                val q = pose.rotationQuaternion
                val tracking = cam.trackingState == TrackingState.TRACKING
                cam.getProjectionMatrix(projMatrix, 0, 0.05f, 320f)
                val fovY = Math.toDegrees(2.0 * atan(1.0 / projMatrix[5].coerceAtLeast(0.1f))).toFloat()
                poseSb.setLength(0)
                poseSb.append("window.__arcorePose&&window.__arcorePose(")
                appendFixed5(poseSb, t[0]); poseSb.append(',')
                appendFixed5(poseSb, t[1]); poseSb.append(',')
                appendFixed5(poseSb, t[2]); poseSb.append(',')
                appendFixed5(poseSb, q[0]); poseSb.append(',')
                appendFixed5(poseSb, q[1]); poseSb.append(',')
                appendFixed5(poseSb, q[2]); poseSb.append(',')
                appendFixed5(poseSb, q[3]); poseSb.append(',')
                poseSb.append(tracking); poseSb.append(',')
                appendFixed2(poseSb, fovY); poseSb.append(");")
                onPose(poseSb.toString())
            }

            // On-demand ARCore hit-test for Real-World Wall & Desk Pinning (zero cost when idle)
            if (pinRequested) {
                pinRequested = false
                try {
                    val hits = frame.hitTest(viewportW * 0.25f, viewportH * 0.5f)
                    val chosen = hits.firstOrNull { h ->
                        val tr = h.trackable
                        (tr is Plane && tr.trackingState == TrackingState.TRACKING && tr.isPoseInPolygon(h.hitPose)) ||
                            (tr is Point && tr.trackingState == TrackingState.TRACKING)
                    }
                    if (chosen != null) {
                        val anchor = chosen.createAnchor()
                        val id = anchorIdSeq.getAndIncrement()
                        activeAnchors[id] = anchor
                        val p = anchor.pose
                        val at = p.translation
                        val aq = p.rotationQuaternion
                        val tr = chosen.trackable
                        val kind = when {
                            tr is Plane && tr.type == Plane.Type.VERTICAL -> "wall"
                            tr is Plane -> "desk"
                            else -> "point"
                        }
                        val sb = StringBuilder(160)
                        sb.append("window.__arcorePinResult&&window.__arcorePinResult(").append(id).append(',')
                        appendFixed5(sb, at[0]); sb.append(',')
                        appendFixed5(sb, at[1]); sb.append(',')
                        appendFixed5(sb, at[2]); sb.append(',')
                        appendFixed5(sb, aq[0]); sb.append(',')
                        appendFixed5(sb, aq[1]); sb.append(',')
                        appendFixed5(sb, aq[2]); sb.append(',')
                        appendFixed5(sb, aq[3]); sb.append(",'").append(kind).append("');")
                        onPinResult(sb.toString())
                    } else {
                        onPinResult("window.__arcorePinResult&&window.__arcorePinResult(0,0,0,0,0,0,0,1,'none');")
                    }
                } catch (_: Throwable) {
                    onPinResult("window.__arcorePinResult&&window.__arcorePinResult(0,0,0,0,0,0,0,1,'none');")
                }
            }
        } catch (_: Throwable) {
            // Skip frame if session is pausing/resuming
        }
    }

    private val poseSb = StringBuilder(160)

    private fun appendFixed5(sb: StringBuilder, v: Float) {
        val scaled = Math.round(v * 100000f)
        val abs = if (scaled < 0) { sb.append('-'); -scaled } else scaled
        sb.append(abs / 100000).append('.')
        val frac = abs % 100000
        if (frac < 10000) sb.append('0')
        if (frac < 1000) sb.append('0')
        if (frac < 100) sb.append('0')
        if (frac < 10) sb.append('0')
        sb.append(frac)
    }

    private fun appendFixed2(sb: StringBuilder, v: Float) {
        val scaled = Math.round(v * 100f)
        val abs = if (scaled < 0) { sb.append('-'); -scaled } else scaled
        sb.append(abs / 100).append('.')
        val frac = abs % 100
        if (frac < 10) sb.append('0')
        sb.append(frac)
    }

    private fun compileShader(type: Int, src: String): Int {
        val sh = GLES20.glCreateShader(type)
        GLES20.glShaderSource(sh, src)
        GLES20.glCompileShader(sh)
        return sh
    }

    private fun floatBufferOf(vararg vals: Float): FloatBuffer {
        return ByteBuffer.allocateDirect(vals.size * 4)
            .order(ByteOrder.nativeOrder())
            .asFloatBuffer()
            .apply { put(vals); position(0) }
    }
}
