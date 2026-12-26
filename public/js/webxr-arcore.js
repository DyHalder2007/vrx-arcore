// WebXR ARCore 6-DOF Room-Scale SLAM + Dual-Eye Stereo Passthrough for Android Chrome.
// Gives true hardware ARCore world-locked 6-DOF inside the browser so panels placed in one
// room stay physically anchored in that room when you walk into another room and come back.
import * as THREE from 'three';

export async function checkWebXRSupport() {
  if (typeof navigator === 'undefined' || !navigator.xr || typeof navigator.xr.isSessionSupported !== 'function') {
    return false;
  }
  try {
    return await navigator.xr.isSessionSupported('immersive-ar');
  } catch (_) {
    return false;
  }
}

const HAND_W = 192;
const HAND_H = 144;

export class WebXRARCore {
  constructor() {
    this.active = false;
    this.hasPose = false;
    this.hasCameraAccess = false;
    this.session = null;
    this.refSpace = null;
    this.binding = null;
    this.hitTestSource = null;
    this.lastHit = null;
    this.xrTarget = null;
    this.landRT = null;
    this.landSide = 0;

    this.origin = new THREE.Vector3();
    this.originSet = false;
    this.rawPos = new THREE.Vector3();
    this.rawQuat = new THREE.Quaternion();

    this._rollQ = new THREE.Quaternion();
    this._zAxis = new THREE.Vector3(0, 0, 1);
    this._rx = new THREE.Vector3();
    this._hitPos = new THREE.Vector3();
    this._hitQuat = new THREE.Quaternion();
    this._hitNorm = new THREE.Vector3();
    this._lastHitPos = new THREE.Vector3();
    this._lastHitNorm = new THREE.Vector3();
    this._lastHitTime = 0;
    this._toCam = new THREE.Vector3();
    this._pbos = null;
    this._pboIdx = 0;
    this._pboReady = false;

    this.camTex = new THREE.Texture();
    this.camTex.minFilter = THREE.LinearFilter;
    this.camTex.magFilter = THREE.LinearFilter;
    this.camTex.generateMipmaps = false;
    this.camW = 0;
    this.camH = 0;

    // Portrait-to-landscape stereo rotation blit (matches Android Chrome's portrait AR framebuffer)
    this.blitCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.blitMat = new THREE.ShaderMaterial({
      uniforms: { map: { value: null }, side: { value: 1 } },
      depthTest: false,
      depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */`
        uniform sampler2D map;
        uniform float side;
        varying vec2 vUv;
        void main() {
          vec2 uv = side > 0.0 ? vec2(1.0 - vUv.y, vUv.x) : vec2(vUv.y, 1.0 - vUv.x);
          gl_FragColor = texture2D(map, uv);
        }`,
    });
    this.blitScene = new THREE.Scene();
    const blitQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blitMat);
    blitQuad.frustumCulled = false;
    this.blitScene.add(blitQuad);

    // Lightweight 256x192 FBO to feed upright RGBA frames from WebXR camera-access to MediaPipe Hands
    this.handRT = new THREE.WebGLRenderTarget(HAND_W, HAND_H, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });
    this.handBuf = new Uint8Array(HAND_W * HAND_H * 4);
    this.handMat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: this.camTex }, uRot: { value: 0 } },
      depthTest: false,
      depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */`
        uniform sampler2D uMap;
        uniform float uRot;
        varying vec2 vUv;
        void main() {
          // Flip Y so readRenderTargetPixels matches 2D canvas top-left ImageData directly
          vec2 p = vec2(vUv.x, 1.0 - vUv.y);
          vec2 uv = uRot > 0.5 ? vec2(1.0 - p.y, p.x) : (uRot < -0.5 ? vec2(p.y, 1.0 - p.x) : p);
          gl_FragColor = vec4(texture2D(uMap, uv).rgb, 1.0);
        }`,
    });
    this.handScene = new THREE.Scene();
    const handQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.handMat);
    handQuad.frustumCulled = false;
    this.handScene.add(handQuad);
    this._lastHandGrab = 0;
  }

  sideways(q) {
    this._rx.set(1, 0, 0).applyQuaternion(q);
    if (!this.landSide || this._rx.y * this.landSide < -0.5) {
      this.landSide = this._rx.y >= 0 ? 1 : -1;
    }
    return this._rollQ.setFromAxisAngle(this._zAxis, this.landSide > 0 ? -Math.PI / 2 : Math.PI / 2);
  }

  async start(renderer, { onFrame, onSelect, onEnd, overlayRoot } = {}) {
    // CRITICAL: requestSession MUST be the very first await inside the user tap gesture.
    // Calling makeXRCompatible() or requestFullscreen() beforehand consumes user activation on Android Chrome.
    const optionalFeatures = ['local-floor', 'camera-access', 'hit-test'];
    const sessionInit = { optionalFeatures };
    if (overlayRoot) {
      optionalFeatures.push('dom-overlay');
      sessionInit.domOverlay = { root: overlayRoot };
    }
    const session = await navigator.xr.requestSession('immersive-ar', sessionInit);
    const gl = renderer.getContext();
    await gl.makeXRCompatible();
    this.session = session;
    try {
      this.refSpace = await session.requestReferenceSpace('local-floor');
    } catch (_) {
      this.refSpace = await session.requestReferenceSpace('local');
    }
    this.hitTestSource = null;
    this.lastHit = null;
    if (typeof session.requestHitTestSource === 'function') {
      try {
        const viewerSpace = await session.requestReferenceSpace('viewer');
        this.hitTestSource = await session.requestHitTestSource({ space: viewerSpace });
      } catch (_) {
        this.hitTestSource = null;
      }
    }
    // Full native screen resolution (100% sharpness on iQOO Z9x 2408x1080) without costly 4x MSAA.
    const nativeScale = typeof XRWebGLLayer.getNativeFramebufferScaleFactor === 'function'
      ? XRWebGLLayer.getNativeFramebufferScaleFactor(session)
      : 1.0;
    const scaleFactor = Math.max(1.0, nativeScale);
    const layer = new XRWebGLLayer(session, gl, { framebufferScaleFactor: scaleFactor, antialias: false });
    session.updateRenderState({ baseLayer: layer, depthNear: 0.05, depthFar: 320 });
    // Ask WebXR runtime for 60 Hz if the browser/device supports higher XR refresh rates.
    if (typeof session.updateTargetFrameRate === 'function' && session.supportedFrameRates && session.supportedFrameRates.length) {
      const rates = Array.from(session.supportedFrameRates);
      const target = rates.find((r) => r >= 59 && r <= 65) || Math.max(...rates);
      if (target) session.updateTargetFrameRate(target).catch(() => {});
    }

    this.binding = null;
    if (typeof XRWebGLBinding === 'function') {
      try { this.binding = new XRWebGLBinding(session, gl); } catch (_) { this.binding = null; }
    }
    renderer.initTexture(this.camTex);

    this.originSet = false;
    this.hasPose = false;
    this.hasCameraAccess = false;
    this.landSide = 0;
    this.active = true;

    session.addEventListener('select', () => { if (onSelect) onSelect(); });
    session.addEventListener('end', () => {
      this.active = false;
      this.session = null;
      this.refSpace = null;
      this.binding = null;
      this.hitTestSource = null;
      this.lastHit = null;
      this.hasPose = false;
      this.hasCameraAccess = false;
      if (onEnd) onEnd();
    });

    const tick = (time, frame) => {
      if (!this.active || !this.session) return;
      this.session.requestAnimationFrame(tick);
      if (onFrame) onFrame(time, frame);
    };
    session.requestAnimationFrame(tick);
    return true;
  }

  resetOrigin() {
    if (this.hasPose) {
      this.origin.copy(this.rawPos);
      this.originSet = true;
    }
  }

  updatePose(frame, renderer, camera, travelMode = false, needHitTest = false) {
    const layer = this.session && this.session.renderState ? this.session.renderState.baseLayer : null;
    if (!layer) return null;
    const W = layer.framebufferWidth;
    const H = layer.framebufferHeight;
    const portrait = H > W;
    const pose = frame.getViewerPose(this.refSpace);
    if (pose) {
      const p = pose.transform.position;
      const o = pose.transform.orientation;
      this.rawPos.set(p.x, p.y, p.z);
      this.rawQuat.set(o.x, o.y, o.z, o.w);
      this.hasPose = true;
      if (!this.originSet) {
        this.origin.copy(this.rawPos);
        this.originSet = true;
      }
      if (!travelMode && !pose.emulatedPosition) {
        camera.position.copy(this.rawPos).sub(this.origin);
      }
      camera.quaternion.copy(this.rawQuat);
      if (portrait) camera.quaternion.multiply(this.sideways(this.rawQuat));

      const primaryView = pose.views && pose.views.length ? pose.views[0] : null;
      if (this.binding && primaryView && primaryView.camera) {
        const viewCam = primaryView.camera;
        try {
          const rawTex = this.binding.getCameraImage(viewCam);
          if (rawTex) {
            const props = renderer.properties.get(this.camTex);
            props.__webglTexture = rawTex;
            this.camW = viewCam.width || W;
            this.camH = viewCam.height || H;
            this.hasCameraAccess = true;
          }
        } catch (_) {}
      }



      // Only run ARCore hit-test while dragging a panel to snap it to a wall (saves CPU/GPU every normal frame).
      if (needHitTest && this.hitTestSource && this.refSpace) {
        try {
          const hits = frame.getHitTestResults(this.hitTestSource);
          if (hits && hits.length) {
            const hitPose = hits[0].getPose(this.refSpace);
            if (hitPose) {
              const hp = hitPose.transform.position;
              const ho = hitPose.transform.orientation;
              this._lastHitPos.set(hp.x, hp.y, hp.z).sub(this.origin);
              this._hitQuat.set(ho.x, ho.y, ho.z, ho.w);
              // In WebXR hit-test, +Y of the hit pose is the detected plane's surface normal.
              this._lastHitNorm.set(0, 1, 0).applyQuaternion(this._hitQuat).normalize();
              this._lastHitTime = performance.now();
              this.lastHit = { pos: this._lastHitPos, normal: this._lastHitNorm, time: this._lastHitTime };
            }
          }
        } catch (_) {}
      }
    }
    return {
      W, H, portrait, layer,
      hasCamera: this.hasCameraAccess,
      camW: this.camW,
      camH: this.camH,
      landSide: this.landSide || 1,
    };
  }

  // Returns a world-local { pos, yaw } snapped 4cm off a detected vertical wall.
  getWallSnap(camera, world) {
    if (!this.active || !this.lastHit || !camera || !world) return null;
    if (performance.now() - this.lastHit.time > 450) return null;
    const n = this.lastHit.normal.clone();
    // Only stick to vertical walls (ignore horizontal floors/ceilings where |ny| >= 0.45)
    if (Math.abs(n.y) >= 0.45) return null;
    const dist = camera.position.distanceTo(this.lastHit.pos);
    if (dist < 0.55 || dist > 4.5) return null;
    this._toCam.copy(camera.position).sub(this.lastHit.pos);
    if (n.dot(this._toCam) < 0) n.negate();
    n.y = 0;
    if (n.lengthSq() < 1e-4) return null;
    n.normalize();
    // Stand 4cm in front of the wall surface so the panel sits flush without z-fighting
    const snapWorld = this.lastHit.pos.clone().addScaledVector(n, 0.04);
    const localPos = world.worldToLocal(snapWorld);
    const worldYaw = Math.atan2(n.x, n.z);
    const localYaw = worldYaw - world.rotation.y;
    return { pos: localPos, yaw: localYaw };
  }

  prepareTarget(renderer, W, H, layer, portrait, directBarrel = false) {
    if (!this.xrTarget || this.xrTarget.width !== W || this.xrTarget.height !== H) {
      if (this.xrTarget) this.xrTarget.dispose();
      this.xrTarget = new THREE.WebGLRenderTarget(W, H, {
        colorSpace: renderer.outputColorSpace,
        depthBuffer: true,
        stencilBuffer: false,
      });
      this.xrTarget.isXRRenderTarget = true;
    }
    renderer.setRenderTargetFramebuffer(this.xrTarget, layer.framebuffer);

    // When barrel distortion is active in portrait AR mode, rotate directly into xrTarget
    // inside the distortion pass — eliminates the entire landRT FBO and Pass-5 fullscreen blit!
    if (portrait && directBarrel) {
      return { target: this.xrTarget, drawW: H, drawH: W, directPortrait: true, xrW: W, xrH: H, landSide: this.landSide || 1 };
    }

    if (portrait) {
      if (!this.landRT || this.landRT.width !== H || this.landRT.height !== W) {
        if (this.landRT) this.landRT.dispose();
        this.landRT = new THREE.WebGLRenderTarget(H, W, {
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          depthBuffer: true,
          stencilBuffer: false,
        });
      }
      return { target: this.landRT, drawW: H, drawH: W, directPortrait: false, xrW: W, xrH: H, landSide: this.landSide || 1 };
    }
    return { target: this.xrTarget, drawW: W, drawH: H, directPortrait: false, xrW: W, xrH: H, landSide: this.landSide || 1 };
  }

  finishFrame(renderer, W, H, portrait, directPortrait = false) {
    if (portrait && !directPortrait && this.landRT && this.xrTarget) {
      this.blitMat.uniforms.map.value = this.landRT.texture;
      this.blitMat.uniforms.side.value = this.landSide || 1;
      this.xrTarget.scissorTest = false;
      this.xrTarget.viewport.set(0, 0, W, H);
      renderer.setRenderTarget(this.xrTarget);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      renderer.render(this.blitScene, this.blitCam);
    }
    renderer.setRenderTarget(null);
  }

  // Zero-stall WebGL2 double-buffered PBO readback so hand tracking never stalls the 60 FPS GPU pipeline.
  grabHandPixels(renderer, now, uRot = 0, intervalMs = 80) {
    if (!this.hasCameraAccess || now - this._lastHandGrab < intervalMs) return null;
    this._lastHandGrab = now;
    const gl = renderer.getContext();
    const isGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;

    if (isGL2) {
      const byteLen = HAND_W * HAND_H * 4;
      if (!this._pbos) {
        this._pbos = [gl.createBuffer(), gl.createBuffer()];
        for (let i = 0; i < 2; i++) {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this._pbos[i]);
          gl.bufferData(gl.PIXEL_PACK_BUFFER, byteLen, gl.STREAM_READ);
        }
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        this._pboIdx = 0;
        this._pboReady = false;
      }
      const writeIdx = this._pboIdx;
      const readIdx = 1 - writeIdx;
      let hasData = false;
      if (this._pboReady) {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this._pbos[readIdx]);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.handBuf);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        hasData = true;
      }
      this.handMat.uniforms.uRot.value = uRot;
      renderer.setRenderTarget(this.handRT);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, HAND_W, HAND_H);
      renderer.render(this.handScene, this.blitCam);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this._pbos[writeIdx]);
      gl.readPixels(0, 0, HAND_W, HAND_H, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      renderer.setRenderTarget(null);
      this._pboIdx = readIdx;
      this._pboReady = true;
      return hasData ? { buf: this.handBuf, w: HAND_W, h: HAND_H } : null;
    }

    this.handMat.uniforms.uRot.value = uRot;
    renderer.setRenderTarget(this.handRT);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, HAND_W, HAND_H);
    renderer.render(this.handScene, this.blitCam);
    renderer.readRenderTargetPixels(this.handRT, 0, 0, HAND_W, HAND_H, this.handBuf);
    renderer.setRenderTarget(null);
    return { buf: this.handBuf, w: HAND_W, h: HAND_H };
  }

  end() {
    if (this.hitTestSource) {
      try { this.hitTestSource.cancel(); } catch (_) {}
      this.hitTestSource = null;
    }
    this.lastHit = null;
    if (this.session) {
      const s = this.session;
      this.session = null;
      this.active = false;
      s.end().catch(() => {});
    }
  }
}
