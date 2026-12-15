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
const SEND_HZ = 24;
const LOST_MS = 350;

// One-Euro filter: smooth when still, responsive when moving fast.
class OneEuro {
  constructor(minCutoff = 1.0, beta = 0.7, dCutoff = 1.0) {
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
    this.fx = new OneEuro();
    this.fy = new OneEuro();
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
    this.list = [new Hand(0), new Hand(1)];
    this.lastResultT = 0;
    this.inflight = false;
    this.lastSend = 0;
    this.frameId = 0;
    this.sendHz = SEND_HZ;    // detections per second (games raise it)
    this.hideSkeleton = false; // a game draws its own hands
    this.cam = { tanHalfV: 0.6, aspect: 4 / 3 };
    this.grab = document.createElement('canvas');
    this.grab.width = 640;
    this.grab.height = 480;
    this.g2d = this.grab.getContext('2d', { alpha: false, desynchronized: true });
    this.skeletons = this.list.map(() => this.buildSkeleton());
  }

  get active() { return this.list.some((h) => h.active); }
  get count() { return this.list.filter((h) => h.active).length; }

  setEnabled(on) {
    this.enabled = on;
    if (on && this.status === 'off') this.start();
    if (!on) for (const h of this.list) this.lose(h);
    for (const s of this.skeletons) s.group.visible = false;
  }

  start() {
    this.status = 'loading';
    try {
      this.worker = new Worker(new URL('./hand-worker.js', import.meta.url), { type: 'module' });
    } catch (err) {
      this.status = 'error';
      this.error = String(err);
      return;
    }
    this.worker.onmessage = (e) => this.onMessage(e.data);
    this.worker.onerror = (e) => { this.status = 'error'; this.error = e.message || 'worker failed'; this.ctx.toast('Hand tracking failed to load', 2500); };
    this.worker.postMessage({ type: 'init' });
  }

  onMessage(m) {
    if (m.type === 'ready') {
      this.status = 'ready';
      this.delegate = m.delegate;
      this.ctx.toast('✋ Hand tracking on · use either hand · pinch to select', 2800);
    } else if (m.type === 'error') {
      this.status = 'error';
      this.error = m.message;
      this.ctx.toast('Hand tracking is not supported here', 2600);
    } else if (m.type === 'result') {
      this.inflight = false;
      if (!this.enabled) return;
      const now = performance.now();
      const dt = Math.max(0.01, (now - (this.lastResultT || now - 40)) / 1000);
      this.lastResultT = now;
      this.assign(m.hands || [], dt, now);
    }
  }

  // Match detections to hand slots by wrist position, so each hand keeps its own pointer.
  assign(dets, dt, now) {
    const free = new Set(this.list);
    const order = dets.map((d) => ({ d, w: d.pts[0] }));
    for (const { d, w } of order) {
      let best = null;
      let bestD = 0.3;
      for (const h of free) {
        if (!h.active || !h.wrist) continue;
        const dd = Math.hypot(h.wrist[0] - w[0], h.wrist[1] - w[1]);
        if (dd < bestD) { bestD = dd; best = h; }
      }
      if (!best) best = [...free].find((h) => !h.active) || [...free][0];
      if (!best) break;
      free.delete(best);
      this.onHand(best, d, dt, now);
    }
  }

  onHand(h, d, dt, now) {
    const p = d.pts;
    const a = this.cam.aspect;
    const dist = (i, j) => Math.hypot((p[i][0] - p[j][0]) * a, p[i][1] - p[j][1]);
    const palm = Math.max(1e-3, dist(0, 9));
    const pinchRatio = dist(4, 8) / palm;
    const wasActive = h.active;
    h.active = true;
    h.lastSeen = now;
    h.pts = p;
    h.wrist = p[0];
    h.side = d.side || h.side;
    // pinch with hysteresis
    h.pinchTarget = Math.min(1, Math.max(0, (0.55 - pinchRatio) / 0.33));
    if (!h.pinching && pinchRatio < 0.26) this.setPinch(h, true);
    else if (h.pinching && pinchRatio > 0.42) this.setPinch(h, false);
    // Pose (ARC's rules): all fingers curled = fist; all extended with the thumb out = open palm.
    const extended = FINGERS.map(([, pip, tip]) => dist(tip, 0) > dist(pip, 0) * 1.12);
    const curled = FINGERS.map(([mcp, , tip]) => dist(tip, 0) < dist(mcp, 0) * 1.12);
    const thumbOut = dist(4, 5) / palm > 0.6;
    h.fist = curled.every(Boolean);
    let cand;
    if (h.pinching) cand = 'PINCH';
    else if (curled.every(Boolean)) cand = 'FIST';
    else if (extended.every(Boolean) && thumbOut) cand = 'OPEN_PALM';
    else if (extended[0] && !extended[1] && !extended[2] && !extended[3]) cand = 'POINT';
    else cand = 'OTHER';
    if (cand === 'PINCH') { h.pose = 'PINCH'; h.candidateFrames = 0; }
    else if (cand === h.candidate) { if (++h.candidateFrames >= POSE_STABLE_FRAMES) h.pose = cand; }
    else { h.candidate = cand; h.candidateFrames = 1; if (h.pose === 'PINCH') h.pose = 'OTHER'; }
    h.roll = Math.atan2(p[9][1] - p[0][1], (p[9][0] - p[0][0]) * a);
    h.palm = palm;
    h.palmPt = { x: (p[0][0] + p[9][0]) / 2, y: (p[0][1] + p[9][1]) / 2 };
    // pointer: midpoint of thumb tip and index tip (stays put while you pinch)
    const mx = (p[4][0] + p[8][0]) / 2;
    const my = (p[4][1] + p[8][1]) / 2;
    if (!wasActive) { h.fx.reset(); h.fy.reset(); }
    // While pinching, follow the hand more calmly (closing the fingers shouldn't jolt the cursor).
    h.fx.minCutoff = h.fy.minCutoff = h.pinching ? 0.6 : 1.0;
    h.target = { x: h.fx.filter(mx, dt), y: h.fy.filter(my, dt) };
    if (!wasActive) Object.assign(h.cursor, h.target);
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
    h.pts = null;
    h.wrist = null;
    h.fist = false;
  }

  // Image coords (0..1, y down) -> direction in camera space, matching the passthrough exactly.
  toLocal(x, y, out) {
    const { tanHalfV, aspect } = this.cam;
    return out.set((x - 0.5) * 2 * tanHalfV * aspect, (0.5 - y) * 2 * tanHalfV, -1);
  }

  // camInfo: { tanHalfV, aspect } of the camera picture, as used for the passthrough.
  update(dt, camInfo, immersion) {
    if (!this.enabled) return;
    this.cam = camInfo;
    const now = performance.now();

    // Send a frame to the worker (one at a time, ~24 per second).
    const v = this.video;
    if (this.status === 'ready' && !this.inflight && now - this.lastSend > 1000 / this.sendHz && v.readyState >= 2 && v.videoWidth) {
      this.lastSend = now;
      const w = 640;
      const h = Math.round(640 * v.videoHeight / v.videoWidth);
      if (this.grab.height !== h) this.grab.height = h;
      this.g2d.drawImage(v, 0, 0, w, h);
      this.inflight = true;
      const id = ++this.frameId;
      createImageBitmap(this.grab).then((bitmap) => {
        this.worker.postMessage({ type: 'frame', bitmap, t: now, id }, [bitmap]);
      }).catch(() => { this.inflight = false; });
      setTimeout(() => { if (this.inflight && this.frameId === id) this.inflight = false; }, 800); // never get stuck
    }

    for (const h of this.list) {
      if (h.active && now - h.lastSeen > LOST_MS) this.lose(h);
      if (h.active && h.target) {
        h.cursor.x = damp(h.cursor.x, h.target.x, 22, dt);
        h.cursor.y = damp(h.cursor.y, h.target.y, 22, dt);
        h.pinch = damp(h.pinch, h.pinching ? 1 : h.pinchTarget * 0.6, 20, dt);
        this.toLocal(h.cursor.x, h.cursor.y, h.local).normalize();
        h.dir.copy(h.local).applyQuaternion(this.ctx.camera.quaternion);
      }
      this.updateSkeleton(this.skeletons[h.slot], h, dt, immersion);
    }
  }

  // Glowing "hologram" hand: thin capsules for bones, small spheres for joints.
  // (WebGL lines are always 1 px wide: invisible on a 3× phone screen.)
  buildSkeleton() {
    const glass = (color, opacity) => new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const bones = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true), glass(0x3fc8ff, 0.55), CONNECTIONS.length);
    const joints = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), glass(0xbff4ff, 0.9), 21);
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
      for (let c = 0; c < 3; c++) s[c] = damp(s[c], q[c], 18, dt);
      this.toLocal(s[0], s[1], sk.jp[i]).normalize().multiplyScalar(0.45 * (1 + s[2] * 1.2));
    }
    const m = _m;
    const q = _q;
    CONNECTIONS.forEach(([a, b], k) => {
      _d.subVectors(sk.jp[b], sk.jp[a]);
      const len = _d.length();
      _mid.addVectors(sk.jp[a], sk.jp[b]).multiplyScalar(0.5);
      q.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, _d.normalize());
      m.compose(_mid, q, _sc.set(0.0028, len, 0.0028));
      sk.bones.setMatrixAt(k, m);
    });
    q.identity();
    for (let i = 0; i < 21; i++) {
      const r = [4, 8, 12, 16, 20].includes(i) ? 0.0062 : 0.0042;
      const pinchGlow = (i === 4 || i === 8) ? 1 + h.pinch * 0.6 : 1;
      m.compose(sk.jp[i], q, _sc.setScalar(r * pinchGlow));
      sk.joints.setMatrixAt(i, m);
    }
    sk.bones.instanceMatrix.needsUpdate = true;
    sk.joints.instanceMatrix.needsUpdate = true;
    sk.joints.material.color.setRGB(0.75 + 0.25 * h.pinch, 0.95, 1);
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _d = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _sc = new THREE.Vector3();
