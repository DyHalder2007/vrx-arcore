// Hand tracking: the phone's back camera sees your hands. A worker finds 21 landmarks per hand
// (up to two hands); here each hand becomes its own pointer ray (from your eyes through the
// point between thumb and index finger), pinch gestures (pinch = select / grab), and a glowing
// hand skeleton when you're inside an environment and can't see your real hands.
import * as THREE from 'three';
import { damp } from './ui.js';

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];
const SEND_HZ = 60;          // run at full camera cadence (gated by video.currentTime so zero duplicates)
const IDLE_HZ = 12;          // ~1-2% laptop CPU when hands are lowered; instant ramp to 45-60Hz when raised
const LOST_MS = 320;
const GRAB_W = 192;          // 192x144 crisp dual-hand capture while staying fast on Android
const PINCH_FREEZE_MS = 145; // lock cursor on pinch onset so fast taps never slip off buttons
const DEADZONE = 0.00085;    // suppress tiny stationary landmark tremor
const POSE_HIST_LEN = 12;    // rolling headset orientation ring-buffer for head-lag compensation
const TIP_JOINTS = new Set([4, 8, 12, 16, 20]);

// One-Euro filter: rock-steady when hovering, instant when sweeping fast.
class OneEuro {
  constructor(minCutoff = 1.35, beta = 2.6, dCutoff = 1.6) {
    Object.assign(this, { minCutoff, beta, dCutoff, x: null, dx: 0 });
  }
  static alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
  filter(v, dt) {
    if (this.x === null) { this.x = v; return v; }
    const dv = (v - this.x) / dt;
    this.dx += OneEuro.alpha(this.dCutoff, dt) * (dv - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += OneEuro.alpha(cutoff, dt) * (v - this.x);
    return this.x;
  }
  reset() { this.x = null; this.dx = 0; }
}

// One tracked hand.
class Hand {
  constructor(slot) {
    this.slot = slot;
    this.active = false;
    this.pinching = false;
    this.pinch = 0;            // 0 open … 1 pinched (for the cursor)
    this.pinchTarget = 0;
    this.dir = new THREE.Vector3(0, 0, -1);   // pointer ray direction, world space
    this.local = new THREE.Vector3(0, 0, -1); // same, camera space
    this.cursor = { x: 0.5, y: 0.5 };          // smoothed image coords of the pinch point
    this.target = null;
    this.vx = 0;
    this.vy = 0;
    this.halfX = 0;
    this.halfY = 0;
    this.halfTargetX = 0;
    this.halfTargetY = 0;
    this.prevPinchRatio = 1;
    this.smoothPinchRatio = 1;
    this.pinchHoldFrames = 0;
    this.pinchFreezeUntil = 0;
    this.captureQuat = new THREE.Quaternion();
    this.renderQuat = new THREE.Quaternion();
    this.hasRenderQuat = false;
    this.fx = new OneEuro();
    this.fy = new OneEuro();
    this.fhx = new OneEuro(1.8, 2.0, 1.8);
    this.fhy = new OneEuro(1.8, 2.0, 1.8);
    this.pts = null;
    this.wrist = null;
    this.lastSeen = 0;
    this.side = '';
    // ARC's hand poses (same rules as ARC's GestureManager): PINCH, FIST, OPEN_PALM, POINT, OTHER
    this.pose = 'NONE';
    this.candidate = 'NONE';
    this.candidateFrames = 0;
    this.roll = 0;           // wrist → middle knuckle angle in the image (turning your hand)
    this.palm = 0;           // palm size in the image (closer hand = bigger)
    this.palmPt = { x: 0.5, y: 0.5 }; // palm centre, image coords
    this.fist = false;       // raw: all four fingers curled in the latest detection (no debounce)
  }
}

// Fingers as [mcp, pip, tip] landmark indices (index, middle, ring, pinky).
const FINGERS = [[5, 6, 8], [9, 10, 12], [13, 14, 16], [17, 18, 20]];
const POSE_STABLE_FRAMES = 3;

export class Hands {
  constructor(ctx, video) {
    this.ctx = ctx;
    this.video = video;
    this.status = 'off';      // off | loading | ready | error
    this.enabled = false;
    this.nativeMode = false;
    this.webOffload = false;  // true in browser when POSTing frames to laptop /hands/frame
    this.mainLandmarker = null;
    this.mainLastT = 0;
    this.workerTimer = 0;
    this.maxHands = 2;
    this.list = [new Hand(0), new Hand(1)];
    this.lastResultT = 0;
    this.inflight = false;
    this.lastSend = 0;
    this.lastVideoTime = -1;
    this.frameId = 0;
    this.latencyMs = 24;
    this.poseHist = Array.from({ length: POSE_HIST_LEN }, () => ({ t: 0, q: new THREE.Quaternion() }));
    this.poseHistIdx = 0;
    this.sendHz = SEND_HZ;    // detections per second when hand is active (games raise it)
    this.hideSkeleton = false; // a game draws its own hands
    this.cam = { tanHalfV: 0.6, aspect: 4 / 3 };
    this.grab = document.createElement('canvas');
    this.grab.width = GRAB_W;
    this.grab.height = Math.round(GRAB_W * 0.75);
    this.g2d = this.grab.getContext('2d', { alpha: false });
    this.skeletons = this.list.map((h) => this.buildSkeleton(h.slot));
    this.bridges = this.list.map((h) => this.buildPinchBridge(h.slot));
    this.laptopMode = 'off';
    this.laptopEs = null;
    this.laptopPoll = 0;
  }

  get active() { return this.list.some((h) => h.active); }
  get count() { return this.list.filter((h) => h.active).length; }

  startLaptopBridge() {
    if (this.laptopEs) return;
    try {
      const es = new EventSource('/hands/events');
      es.onmessage = (ev) => {
        if (!this.enabled) return;
        // In website offload mode, landmarks arrive directly in the /hands/frame response (zero extra SSE hop)
        if (this.webOffload && this.laptopMode !== 'webcam') return;
        try {
          const dets = JSON.parse(ev.data);
          this.feedNative(dets, this.laptopMode === 'webcam' ? 'Laptop-Webcam' : 'Laptop-AI');
        } catch (_) {}
      };
      this.laptopEs = es;
    } catch (_) {}
    const poll = async () => {
      try {
        const r = await fetch('/hands/state', { cache: 'no-store' });
        if (!r.ok) return;
        const st = await r.json();
        const mode = st.mode || 'off';
        if (mode !== this.laptopMode) {
          this.laptopMode = mode;
          const native = window.VRXNative;
          if (mode === 'webcam') {
            this.nativeMode = true;
            this.webOffload = false;
            this.status = 'ready';
            this.delegate = 'Laptop-Webcam';
            if (native && typeof native.setHandOffload === 'function') native.setHandOffload('webcam');
            this.ctx.toast('💻 Laptop 60Hz Webcam Hands ON (0% phone load)', 2400);
          } else if (mode === 'offload') {
            if (native && typeof native.setHandOffload === 'function') {
              this.nativeMode = true;
              this.webOffload = false;
              this.status = 'ready';
              const isLocalUsb = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
              const target = isLocalUsb
                ? `${location.origin}/hands/frame`
                : `udp://${location.hostname}:${st.udpPort || 5006}`;
              this.delegate = isLocalUsb ? 'Laptop-USB-50Hz' : 'Laptop-UDP-50Hz';
              native.setHandOffload(target);
              this.ctx.toast(isLocalUsb ? '💻 Laptop 50Hz USB Hand Offload ON' : '💻 Laptop 50Hz Raw UDP Hand Offload ON', 2400);
            } else {
              // Website mode: stream tiny JPEGs from browser camera directly to /hands/frame
              this.nativeMode = false;
              this.webOffload = true;
              this.status = 'ready';
              this.delegate = 'Laptop-Web-Offload';
              this.ctx.toast('💻 Laptop Hand Offload ON (website mode)', 2400);
            }
          } else {
            this.webOffload = false;
            if (native && typeof native.setHandOffload === 'function') native.setHandOffload('');
            this.nativeMode = !!native;
            this.delegate = this.nativeMode ? 'ARCore-CPU' : (this.delegate || 'CPU');
            if (this.enabled && !this.nativeMode && !this.mainLandmarker && !this.worker) this.start();
          }
        }
      } catch (_) {}
    };
    poll();
    this.laptopPoll = setInterval(poll, 4000);
  }

  setMaxHands(n) {
    const count = n === 1 ? 1 : 2;
    this.maxHands = count;
    if (this.worker) { try { this.worker.postMessage({ type: 'config', maxHands: count }); } catch (_) {} }
    if (this.mainLandmarker && typeof this.mainLandmarker.setOptions === 'function') {
      try { this.mainLandmarker.setOptions({ numHands: count }); } catch (_) {}
    }
    const native = window.VRXNative;
    if (native && typeof native.setMaxHands === 'function') {
      try { native.setMaxHands(count); } catch (_) {}
    }
    fetch('/hands/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ maxHands: count }),
    }).catch(() => {});
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (this.enabled) this.startLaptopBridge();
    if (this.enabled && !this.nativeMode && (this.status === 'off' || this.status === 'error')) this.start();
    if (this.enabled && this.nativeMode) { this.status = 'ready'; this.delegate = this.laptopMode === 'webcam' ? 'Laptop-Webcam' : this.laptopMode === 'offload' ? 'Laptop-AI' : 'ARCore-CPU'; }
    if (!this.enabled) {
      this.inflight = false;
      for (const h of this.list) this.lose(h);
      if (this.ctx.gaze && this.ctx.gaze.handPointers) {
        for (const p of this.ctx.gaze.handPointers) {
          p.active = false;
          p.hovered = null;
          p.locked = null;
          p.hit = null;
        }
      }
    }
    for (const s of this.skeletons) s.group.visible = false;
    for (const b of this.bridges) b.group.visible = false;
  }

  feedNative(dets, delegateLabel) {
    if (!this.webOffload) this.nativeMode = true;
    this.status = 'ready';
    this.delegate = delegateLabel || (this.laptopMode === 'webcam' ? 'Laptop-Webcam' : this.webOffload ? 'Laptop-Web-Offload' : this.laptopMode === 'offload' ? 'Laptop-AI' : 'ARCore-CPU');
    if (!this.enabled) return;
    const now = performance.now();
    const dt = Math.max(0.01, Math.min(0.15, (now - (this.lastResultT || now - 45)) / 1000));
    this.lastResultT = now;
    this.assign(dets || [], dt, now);
  }

  start() {
    if (this.nativeMode) { this.status = 'ready'; this.delegate = 'ARCore-Native'; return; }
    if (this.webOffload) { this.status = 'ready'; return; }
    if (this.mainLandmarker) { this.status = 'ready'; return; }
    this.status = 'loading';
    try {
      if (this.worker) { try { this.worker.terminate(); } catch (_) {} this.worker = null; }
      this.worker = new Worker(new URL('./hand-worker.js', import.meta.url), { type: 'module' });
    } catch (_) {
      this.startMainThreadFallback();
      return;
    }
    this.worker.onmessage = (e) => this.onMessage(e.data);
    this.worker.onerror = () => { this.startMainThreadFallback(); };
    clearTimeout(this.workerTimer);
    this.workerTimer = setTimeout(() => {
      if (this.status === 'loading' && !this.mainLandmarker && !this.nativeMode && !this.webOffload) {
        this.startMainThreadFallback();
      }
    }, 6000);
    this.worker.postMessage({ type: 'config', maxHands: this.maxHands });
    this.worker.postMessage({ type: 'init' });
  }

  async startMainThreadFallback() {
    if (this.mainLandmarker || this.nativeMode || this.webOffload) return;
    clearTimeout(this.workerTimer);
    if (this.worker) { try { this.worker.terminate(); } catch (_) {} this.worker = null; }
    this.status = 'loading';
    try {
      const { HandLandmarker } = await import('../vendor/mediapipe/vision_bundle.mjs');
      const BASE = new URL('../vendor/mediapipe/', import.meta.url).href;
      const fileset = {
        wasmLoaderPath: `${BASE}vision_wasm_module_internal.js`,
        wasmBinaryPath: `${BASE}vision_wasm_module_internal.wasm`,
      };
      let lastErr = null;
      for (const delegate of ['GPU', 'CPU']) {
        try {
          this.mainLandmarker = await HandLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: `${BASE}hand_landmarker.task`, delegate },
            runningMode: 'VIDEO',
            numHands: this.maxHands,
            minHandDetectionConfidence: 0.40,
            minHandPresenceConfidence: 0.40,
            minTrackingConfidence: 0.35,
          });
          this.status = 'ready';
          this.delegate = `Web-${delegate}`;
          this.ctx.toast(`🙌 Hand tracking ready (${this.delegate}) · pinch to select`, 2600);
          return;
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr || new Error('MediaPipe init failed');
    } catch (err) {
      this.status = 'error';
      this.error = String((err && err.message) || err);
      this.ctx.toast('Hand tracking could not start in this browser', 2600);
    }
  }

  onMessage(m) {
    if (m.type === 'ready') {
      clearTimeout(this.workerTimer);
      this.status = 'ready';
      this.delegate = m.delegate;
      this.ctx.toast('🙌 Both hands ON · pinch either hand to click or grab', 3000);
    } else if (m.type === 'error') {
      this.startMainThreadFallback();
    } else if (m.type === 'result') {
      this.inflight = false;
      if (!this.enabled) return;
      const now = performance.now();
      if (this.lastSend > 0) {
        const rtt = Math.min(80, Math.max(8, now - this.lastSend));
        this.latencyMs = this.latencyMs * 0.75 + rtt * 0.25;
      }
      const dt = Math.max(0.01, (now - (this.lastResultT || now - 40)) / 1000);
      this.lastResultT = now;
      this.assign(m.hands || [], dt, now);
      // Zero-gap pipeline chaining: dispatch the next new camera frame immediately without waiting for rAF.
      if (this.active) this.pumpFrame(now);
    }
  }

  // Match detections to hand slots by wrist position (zero per-frame allocations).
  assign(dets, dt, now) {
    const used0 = false;
    let u0 = used0, u1 = false;
    const h0 = this.list[0], h1 = this.list[1];
    const n = dets ? dets.length : 0;
    for (let i = 0; i < n; i++) {
      const d = dets[i];
      const w = d && d.pts ? d.pts[0] : null;
      if (!w) continue;
      let best = null;
      let bestD = 0.35;
      if (!u0 && h0.active && h0.wrist) {
        const dd = Math.hypot(h0.wrist[0] - w[0], h0.wrist[1] - w[1]) - (h0.side && d.side && h0.side === d.side ? 0.08 : 0);
        if (dd < bestD) { bestD = dd; best = h0; }
      }
      if (!u1 && h1.active && h1.wrist) {
        const dd = Math.hypot(h1.wrist[0] - w[0], h1.wrist[1] - w[1]) - (h1.side && d.side && h1.side === d.side ? 0.08 : 0);
        if (dd < bestD) { bestD = dd; best = h1; }
      }
      if (!best) {
        if (!u0 && !h0.active) best = h0;
        else if (!u1 && !h1.active) best = h1;
        else if (!u0) best = h0;
        else if (!u1) best = h1;
      }
      if (!best) break;
      if (best === h0) u0 = true; else u1 = true;
      this.onHand(best, d, dt, now);
    }
  }

  samplePoseAt(targetT, outQ) {
    let best = null;
    let bestErr = Infinity;
    for (let i = 0; i < POSE_HIST_LEN; i++) {
      const e = this.poseHist[i];
      if (!e.t) continue;
      const err = Math.abs(e.t - targetT);
      if (err < bestErr) { bestErr = err; best = e; }
    }
    if (best) outQ.copy(best.q); else outQ.copy(this.ctx.camera.quaternion);
  }

  onHand(h, d, dt, now) {
    const p = d.pts;
    const a = this.cam.aspect;
    const dist = (i, j) => Math.hypot((p[i][0] - p[j][0]) * a, p[i][1] - p[j][1]);
    // Balanced 3D pinch distance: rejects sideways false pinches without missing real taps
    const dist3 = (i, j) => Math.hypot((p[i][0] - p[j][0]) * a, p[i][1] - p[j][1], ((p[i][2] || 0) - (p[j][2] || 0)) * 0.35);
    // Tilt-proof palm scale: uses both wrist->middle and knuckle-width so tilting your hand never causes false pinches
    const palm = Math.max(1e-3, dist(0, 9), dist(5, 17) * 1.15);
    const rawPinchRatio = dist3(4, 8) / palm;
    const wasActive = h.active;
    h.smoothPinchRatio = wasActive ? (h.smoothPinchRatio * 0.38 + rawPinchRatio * 0.62) : rawPinchRatio;
    const pinchRatio = h.smoothPinchRatio;
    h.active = true;
    h.lastSeen = now;
    h.pts = p;
    h.wrist = p[0];
    h.side = d.side || h.side;
    // Record headset pose at frame-capture time (~latencyMs ago) to cancel head-turn cursor swim
    this.samplePoseAt(now - (this.nativeMode ? 22 : this.latencyMs), h.captureQuat);
    // Crisp pinch onset with 2-frame debounce + wide release hysteresis so drags never drop
    const pinchClosing = (h.prevPinchRatio - pinchRatio) / Math.max(dt, 0.01) > 1.8;
    h.prevPinchRatio = pinchRatio;
    h.pinchTarget = Math.min(1, Math.max(0, (0.46 - pinchRatio) / 0.21));
    if (!h.pinching) {
      const below = pinchRatio < 0.25 || (pinchRatio < 0.28 && pinchClosing);
      h.pinchHoldFrames = below ? (h.pinchHoldFrames + 1) : 0;
      if (h.pinchHoldFrames >= 2 || pinchRatio < 0.19) {
        h.pinchHoldFrames = 0;
        h.pinchFreezeUntil = now + PINCH_FREEZE_MS;
        this.setPinch(h, true);
      }
    } else if (pinchRatio > 0.38) {
      h.pinchHoldFrames = 0;
      this.setPinch(h, false);
    }
    // Pose (ARC's rules): all fingers curled = fist; all extended with the thumb out = open palm (zero alloc).
    let allExt = true, allCurl = true, ext0 = false, extRest = false;
    for (let i = 0; i < 4; i++) {
      const f = FINGERS[i];
      const dTip = dist(f[2], 0);
      const isExt = dTip > dist(f[1], 0) * 1.12;
      const isCurl = dTip < dist(f[0], 0) * 1.12;
      if (!isExt) allExt = false;
      if (!isCurl) allCurl = false;
      if (i === 0) ext0 = isExt; else if (isExt) extRest = true;
    }
    const thumbOut = dist(4, 5) / palm > 0.6;
    h.fist = allCurl;
    let cand;
    if (h.pinching) cand = 'PINCH';
    else if (allCurl) cand = 'FIST';
    else if (allExt && thumbOut) cand = 'OPEN_PALM';
    else if (ext0 && !extRest) cand = 'POINT';
    else cand = 'OTHER';
    if (cand === 'PINCH') { h.pose = 'PINCH'; h.candidateFrames = 0; }
    else if (cand === h.candidate) { if (++h.candidateFrames >= POSE_STABLE_FRAMES) h.pose = cand; }
    else { h.candidate = cand; h.candidateFrames = 1; if (h.pose === 'PINCH') h.pose = 'OTHER'; }
    const rawRoll = Math.atan2(p[9][1] - p[0][1], (p[9][0] - p[0][0]) * a);
    const rollDiff = Math.atan2(Math.sin(rawRoll - h.roll), Math.cos(rawRoll - h.roll));
    h.roll = wasActive ? h.roll + rollDiff * Math.min(1, dt * 14) : rawRoll;
    h.palm = wasActive ? damp(h.palm, palm, 14, dt) : palm;
    const pmx = (p[0][0] + p[9][0]) * 0.5;
    const pmy = (p[0][1] + p[9][1]) * 0.5;
    if (wasActive) {
      h.palmPt.x = damp(h.palmPt.x, pmx, 16, dt);
      h.palmPt.y = damp(h.palmPt.y, pmy, 16, dt);
    } else {
      h.palmPt.x = pmx;
      h.palmPt.y = pmy;
    }
    // Exact midpoint of the line joining thumb tip (4) and index fingertip (8)
    const mx = (p[4][0] + p[8][0]) * 0.5;
    const my = (p[4][1] + p[8][1]) * 0.5;
    const rawHalfX = (p[8][0] - p[4][0]) * 0.5;
    const rawHalfY = (p[8][1] - p[4][1]) * 0.5;
    if (!wasActive) {
      h.fx.reset(); h.fy.reset(); h.fhx.reset(); h.fhy.reset();
      h.vx = 0; h.vy = 0; h.pinchFreezeUntil = 0;
      h.halfTargetX = rawHalfX; h.halfTargetY = rawHalfY;
      h.halfX = rawHalfX; h.halfY = rawHalfY;
    } else {
      h.halfTargetX = h.fhx.filter(rawHalfX, dt);
      h.halfTargetY = h.fhy.filter(rawHalfY, dt);
    }
    // Vision-Pro pre-pinch stabilization: clamp tremor hard as fingers close so taps never slip off buttons.
    const prePinch = pinchRatio < 0.44;
    const calm = h.pinching || prePinch;
    h.fx.minCutoff = h.fy.minCutoff = h.pinching ? 0.35 : (prePinch ? 0.55 : 1.75);
    if (now >= h.pinchFreezeUntil || !h.target) {
      const fx = h.fx.filter(mx, dt);
      const fy = h.fy.filter(my, dt);
      // Dynamic latency-matched motion prediction cancels measured camera+tracker pipeline delay
      const lead = calm ? 0 : Math.min(0.034, Math.max(0.012, (this.nativeMode ? 18 : this.latencyMs) * 0.00065));
      h.vx = calm ? 0 : Math.max(-1.6, Math.min(1.6, h.fx.dx));
      h.vy = calm ? 0 : Math.max(-1.6, Math.min(1.6, h.fy.dx));
      const tx = Math.min(1, Math.max(0, fx + Math.max(-0.035, Math.min(0.035, h.vx * lead))));
      const ty = Math.min(1, Math.max(0, fy + Math.max(-0.035, Math.min(0.035, h.vy * lead))));
      if (!h.target) {
        h.target = { x: tx, y: ty };
      } else if (Math.hypot(tx - h.target.x, ty - h.target.y) > DEADZONE) {
        h.target.x = tx;
        h.target.y = ty;
      }
    } else {
      h.vx = 0;
      h.vy = 0;
    }
    if (!wasActive && h.target) { h.cursor.x = h.target.x; h.cursor.y = h.target.y; }
  }

  setPinch(h, on) {
    if (on === h.pinching) return;
    h.pinching = on;
    if (on) this.ctx.gaze.pinchDown(h); else this.ctx.gaze.pinchUp(h);
  }

  lose(h) {
    if (h.pinching) this.setPinch(h, false);
    h.active = false;
    h.pose = 'NONE';
    h.candidate = 'NONE';
    h.pinchHoldFrames = 0;
    h.hasRenderQuat = false;
    h.pts = null;
    h.wrist = null;
    h.vx = 0;
    h.vy = 0;
    h.fist = false;
  }

  // Image coords (0..1, y down) -> direction in camera space, matching the passthrough exactly.
  toLocal(x, y, out) {
    const { tanHalfV, aspect } = this.cam;
    return out.set((x - 0.5) * 2 * tanHalfV * aspect, (0.5 - y) * 2 * tanHalfV, -1);
  }

  pumpFrame(now) {
    if (this.nativeMode || !this.enabled || this.status !== 'ready' || this.inflight) return;
    const curFps = this.ctx.fps ? this.ctx.fps() : 60;
    const maxHz = this.mainLandmarker ? 26 : (this.webOffload ? 40 : this.sendHz);
    const baseHz = this.active ? maxHz : Math.min(maxHz, IDLE_HZ);
    const targetHz = curFps > 0 && curFps < 46 ? Math.min(baseHz, 22) : baseHz;
    const v = this.video;
    if (!v || now - this.lastSend < 1000 / targetHz || v.readyState < 2 || !v.videoWidth) return;
    if (v.currentTime > 0 && v.currentTime === this.lastVideoTime) return;
    this.lastSend = now;
    this.lastVideoTime = v.currentTime;
    const w = GRAB_W;
    const h = Math.round(GRAB_W * v.videoHeight / v.videoWidth);
    if (this.grab.width !== w) this.grab.width = w;
    if (this.grab.height !== h) this.grab.height = h;
    this.g2d.drawImage(v, 0, 0, w, h);
    this._dispatchGrab(now);
  }

  // Feed upright RGBA pixel buffer directly (used by WebXR ARCore camera-access mode)
  feedRGBA(pixels, w, h, now) {
    if (this.nativeMode || !this.enabled || this.status !== 'ready' || this.inflight) return;
    if (now - this.lastSend < 45) return;
    this.lastSend = now;
    if (this.grab.width !== w) this.grab.width = w;
    if (this.grab.height !== h) this.grab.height = h;
    if (!this._rgbaImg || this._rgbaImg.width !== w || this._rgbaImg.height !== h) {
      this._rgbaImg = this.g2d.createImageData(w, h);
    }
    this._rgbaImg.data.set(pixels);
    this.g2d.putImageData(this._rgbaImg, 0, 0);
    this._dispatchGrab(now);
  }

  _dispatchGrab(now) {
    // Path A: Website Laptop Offload (direct TCP_NODELAY JPEG -> inline JSON response, zero extra SSE hop)
    if (this.webOffload) {
      this.inflight = true;
      const id = ++this.frameId;
      const sentAt = performance.now();
      this.grab.toBlob((blob) => {
        if (!blob || !this.enabled || !this.webOffload) { this.inflight = false; return; }
        fetch('/hands/frame', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob })
          .then((r) => {
            if (!r.ok) { this.inflight = false; this.webOffload = false; this.start(); return null; }
            return r.json();
          })
          .then((dets) => {
            this.inflight = false;
            if (!dets || !this.enabled || !this.webOffload) return;
            const doneAt = performance.now();
            const rtt = Math.min(90, Math.max(6, doneAt - sentAt));
            this.latencyMs = this.latencyMs * 0.7 + rtt * 0.3;
            const dt = Math.max(0.01, Math.min(0.15, (doneAt - (this.lastResultT || doneAt - 25)) / 1000));
            this.lastResultT = doneAt;
            this.delegate = 'Laptop-AI-LowLat';
            this.assign(dets, dt, doneAt);
          })
          .catch(() => { this.inflight = false; });
      }, 'image/jpeg', 0.55);
      setTimeout(() => { if (this.inflight && this.frameId === id) this.inflight = false; }, 320);
      return;
    }

    // Path B: Main-Thread MediaPipe fallback (100% compatible with Android Chrome)
    if (this.mainLandmarker) {
      const t = Math.max(now, this.mainLastT + 1);
      this.mainLastT = t;
      let dets = [];
      try {
        const r = this.mainLandmarker.detectForVideo(this.grab, t);
        dets = (r.landmarks || []).map((l, i) => ({
          pts: l.map((p) => [p.x, p.y, p.z]),
          side: r.handedness && r.handedness[i] && r.handedness[i][0] ? r.handedness[i][0].categoryName : '',
        }));
      } catch (_) {}
      const dt = Math.max(0.01, (now - (this.lastResultT || now - 40)) / 1000);
      this.lastResultT = now;
      this.assign(dets, dt, now);
      return;
    }

    // Path C: Off-thread Web Worker MediaPipe
    if (!this.worker) return;
    this.inflight = true;
    const id = ++this.frameId;
    createImageBitmap(this.grab).then((bitmap) => {
      if (!this.enabled || !this.worker) { bitmap.close(); this.inflight = false; return; }
      this.worker.postMessage({ type: 'frame', bitmap, t: now, id }, [bitmap]);
    }).catch(() => { this.inflight = false; });
    setTimeout(() => { if (this.inflight && this.frameId === id) this.inflight = false; }, 320); // never get stuck
  }

  // camInfo: { tanHalfV, aspect } of the camera picture, as used for the passthrough.
  update(dt, camInfo, immersion) {
    if (!this.enabled) return;
    this.cam = camInfo;
    const now = performance.now();
    // Record current headset quaternion into ring buffer for head-rotation lag compensation
    const slot = this.poseHist[this.poseHistIdx];
    slot.t = now;
    slot.q.copy(this.ctx.camera.quaternion);
    this.poseHistIdx = (this.poseHistIdx + 1) % POSE_HIST_LEN;
    this.pumpFrame(now);

    for (const h of this.list) {
      if (h.active && now - h.lastSeen > LOST_MS) this.lose(h);
      if (h.active && h.target) {
        // Inter-frame velocity extrapolation keeps the cursor gliding smoothly at 60 FPS between detections.
        const age = Math.min(0.040, Math.max(0, (now - h.lastSeen) / 1000));
        const ex = Math.min(1, Math.max(0, h.target.x + h.vx * age * 0.55));
        const ey = Math.min(1, Math.max(0, h.target.y + h.vy * age * 0.55));
        const dist = Math.hypot(ex - h.cursor.x, ey - h.cursor.y);
        const rate = (h.pinching ? 16 : 26) + Math.min(1, dist / 0.045) * 38;
        h.cursor.x = damp(h.cursor.x, ex, rate, dt);
        h.cursor.y = damp(h.cursor.y, ey, rate, dt);
        h.halfX = damp(h.halfX, h.halfTargetX, 28, dt);
        h.halfY = damp(h.halfY, h.halfTargetY, 28, dt);
        h.pinch = damp(h.pinch, h.pinching ? 1 : h.pinchTarget * 0.6, 24, dt);
        this.toLocal(h.cursor.x, h.cursor.y, h.local).normalize();
        // Smooth 60 FPS slerp toward capture-time headset quaternion (zero swim + zero 22 Hz stepping)
        if (!h.hasRenderQuat) { h.renderQuat.copy(h.captureQuat); h.hasRenderQuat = true; }
        else h.renderQuat.slerp(h.captureQuat, Math.min(1, dt * 28));
        h.dir.copy(h.local).applyQuaternion(h.renderQuat);
      }
      // Update exoskeleton first so the thumb-index pinch bridge welds directly to skeleton joints 4 & 8
      const sk = this.skeletons[h.slot];
      this.updateSkeleton(sk, h, dt, immersion);
      this.updatePinchBridge(this.bridges[h.slot], sk, h);
    }
  }

  // Thin line connecting thumb tip (4) and index fingertip (8), placed at the exact reticle depth so
  // the line's midpoint coincides 100% with the UI point marker in both stereo eyes.
  buildPinchBridge(slot = 0) {
    const mkMat = (color, opacity) => new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    });
    const lineMat = mkMat(0xd4d8de, 0.78);
    const tipMat = mkMat(0xe6e9ee, 0.72);
    const line = new THREE.Mesh(new THREE.CylinderGeometry(0.0010, 0.0010, 1, 6, 1, true), lineMat);
    const tipA = new THREE.Mesh(new THREE.SphereGeometry(0.0020, 8, 6), tipMat);
    const tipB = new THREE.Mesh(new THREE.SphereGeometry(0.0020, 8, 6), tipMat);
    for (const o of [line, tipA, tipB]) { o.frustumCulled = false; o.renderOrder = 9992; }
    const group = new THREE.Group();
    group.add(line, tipA, tipB);
    group.visible = false;
    this.ctx.camera.add(group);
    return { group, line, tipA, tipB, lineMat };
  }

  updatePinchBridge(br, sk, h) {
    const show = h.active && h.target && !this.hideSkeleton && !(this.ctx.gaze && this.ctx.gaze.gazePinchMode);
    br.group.visible = !!show;
    if (!show) return;
    let k = 1;
    if (sk && sk.group.visible && sk.smooth) {
      // Weld thumb-index pinch line directly to exoskeleton thumb tip (4) and index tip (8)
      _pa.copy(sk.jp[4]);
      _pb.copy(sk.jp[8]);
      _mid.addVectors(_pa, _pb).multiplyScalar(0.5);
      _d.subVectors(_pb, _pa);
      k = 1.15;
    } else {
      // Passthrough mode (no skeleton): place at UI reticle depth so midpoint aligns with pointer dot
      const hp = this.ctx.gaze && this.ctx.gaze.handPointers && this.ctx.gaze.handPointers[h.slot];
      const DEPTH = hp && hp.active ? Math.min(30, Math.max(0.35, hp.dist - 0.01)) : 0.45;
      k = DEPTH / 0.45;
      _mid.copy(h.local).multiplyScalar(DEPTH);
      this.toLocal(h.cursor.x - h.halfX, h.cursor.y - h.halfY, _pa).normalize().multiplyScalar(DEPTH);
      this.toLocal(h.cursor.x + h.halfX, h.cursor.y + h.halfY, _pb).normalize().multiplyScalar(DEPTH);
      _d.subVectors(_pb, _pa).multiplyScalar(0.5);
      _pa.copy(_mid).sub(_d);
      _pb.copy(_mid).add(_d);
      _d.multiplyScalar(2);
    }
    const len = _d.length();
    br.tipA.position.copy(_pa);
    br.tipB.position.copy(_pb);
    br.tipA.scale.setScalar(k);
    br.tipB.scale.setScalar(k);
    if (len > 0.0015 * k) {
      br.line.visible = true;
      br.line.position.copy(_mid);
      br.line.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, _d.normalize());
      br.line.scale.set(k, len, k);
    } else {
      br.line.visible = false;
    }
    // Glow crisp cyan as you pinch so you feel the exact click threshold visually
    if (h.pinching) br.lineMat.color.setRGB(0.39, 0.85, 1.0);
    else br.lineMat.color.setRGB(0.80 - h.pinch * 0.35, 0.82 + h.pinch * 0.06, 0.86 + h.pinch * 0.14);
  }

  // Light-grey "hologram" hand: thin capsules for bones, small spheres for joints.
  // (WebGL lines are always 1 px wide: invisible on a 3× phone screen.)
  buildSkeleton(slot = 0) {
    const glass = (color, opacity) => new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const bones = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true), glass(0xc8ccd2, 0.55), CONNECTIONS.length);
    const joints = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), glass(0xe2e5ea, 0.85), 21);
    for (const o of [bones, joints]) { o.frustumCulled = false; o.renderOrder = 9990; }
    const group = new THREE.Group();
    group.add(bones, joints);
    group.visible = false;
    this.ctx.camera.add(group);
    return { group, bones, joints, jp: Array.from({ length: 21 }, () => new THREE.Vector3()), smooth: null };
  }

  // The skeleton floats ~45 cm in front of you, exactly over where your real hand is.
  updateSkeleton(sk, h, dt, immersion) {
    const show = h.active && h.pts && immersion > 0.35 && !this.hideSkeleton;
    sk.group.visible = !!show;
    if (!show) { sk.smooth = null; return; }
    if (!sk.smooth) sk.smooth = h.pts.map((q) => [q[0], q[1], q[2]]);
    for (let i = 0; i < 21; i++) {
      const s = sk.smooth[i];
      const q = h.pts[i];
      // Adaptive per-joint 60 FPS smoothing: calm when still, snappy when moving fast
      const jump = Math.hypot(q[0] - s[0], q[1] - s[1]);
      const rate = 14 + Math.min(1, jump / 0.035) * 24;
      for (let c = 0; c < 3; c++) s[c] = damp(s[c], q[c], rate, dt);
      this.toLocal(s[0], s[1], sk.jp[i]).normalize().multiplyScalar(0.45 * (1 + s[2] * 1.2));
    }
    const m = _m;
    const q = _q;
    for (let k = 0; k < CONNECTIONS.length; k++) {
      const a = CONNECTIONS[k][0], b = CONNECTIONS[k][1];
      _d.subVectors(sk.jp[b], sk.jp[a]);
      const len = _d.length();
      _mid.addVectors(sk.jp[a], sk.jp[b]).multiplyScalar(0.5);
      q.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, _d.normalize());
      m.compose(_mid, q, _sc.set(0.0028, len, 0.0028));
      sk.bones.setMatrixAt(k, m);
    }
    q.identity();
    for (let i = 0; i < 21; i++) {
      const r = TIP_JOINTS.has(i) ? 0.0062 : 0.0042;
      const pinchGlow = (i === 4 || i === 8) ? 1 + h.pinch * 0.6 : 1;
      m.compose(sk.jp[i], q, _sc.setScalar(r * pinchGlow));
      sk.joints.setMatrixAt(i, m);
    }
    sk.bones.instanceMatrix.needsUpdate = true;
    sk.joints.instanceMatrix.needsUpdate = true;
    const g = 0.82 + 0.16 * h.pinch;
    sk.joints.material.color.setRGB(g, g + 0.01, g + 0.02);
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _d = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _sc = new THREE.Vector3();
const _pa = new THREE.Vector3();
const _pb = new THREE.Vector3();
