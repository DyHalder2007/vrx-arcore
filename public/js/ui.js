// Spatial UI kit: canvas-drawn glass panels, gaze buttons, gaze selection (dwell),
// window dragging, toasts and small helpers shared by every app.
import * as THREE from 'three';
import { drawIcon } from './icons.js';

export const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif';
export const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
export const D2R = Math.PI / 180;
export const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const damp = (cur, target, rate, dt) => cur + (target - cur) * Math.min(1, rate * dt);

export function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function font(weight, sizePx) {
  return `${weight} ${Math.round(sizePx)}px ${FONT}`;
}

export function fitText(ctx, text, weight, sizePx, maxW) {
  let s = sizePx;
  ctx.font = font(weight, s);
  while (ctx.measureText(text).width > maxW && s > 8) {
    s -= 1;
    ctx.font = font(weight, s);
  }
  return s;
}

// Cached 64x64 subtle frosted micro-grain texture (created once, zero runtime cost).
let _frostNoisePattern = null;
function getFrostNoise(ctx) {
  if (!_frostNoisePattern) {
    const nc = document.createElement('canvas');
    nc.width = 64;
    nc.height = 64;
    const nctx = nc.getContext('2d');
    const img = nctx.createImageData(64, 64);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const v = (Math.sin(i * 12.9898) * 43758.5453) % 1;
      const bright = v > 0 ? 255 : 0;
      d[i] = bright; d[i + 1] = bright; d[i + 2] = bright;
      d[i + 3] = 7;
    }
    nctx.putImageData(img, 0, 0);
    _frostNoisePattern = ctx.createPattern(nc, 'repeat');
  }
  return _frostNoisePattern;
}

// Authentic visionOS frosted glass: layered depth fill, subtle noise grain, top specular bevel,
// and diagonal luminous gradient rim border.
export function drawGlass(ctx, W, H, r, { tint = [28, 32, 46], alpha = 0.78, border = 0.34 } = {}) {
  ctx.save();
  roundRect(ctx, 2, 2, W - 4, H - 4, r);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, `rgba(${tint[0] + 28}, ${tint[1] + 30}, ${tint[2] + 38}, ${alpha})`);
  g.addColorStop(0.55, `rgba(${tint[0] + 10}, ${tint[1] + 12}, ${tint[2] + 18}, ${alpha})`);
  g.addColorStop(1, `rgba(${Math.max(0, tint[0] - 4)}, ${Math.max(0, tint[1] - 4)}, ${Math.max(0, tint[2] - 2)}, ${Math.min(0.95, alpha + 0.06)})`);
  ctx.fillStyle = g;
  ctx.fill();

  // Clip interior for sheen, frosted grain, and top specular highlight
  ctx.clip();
  const sheen = ctx.createLinearGradient(0, 0, W, H);
  sheen.addColorStop(0, 'rgba(255,255,255,0.14)');
  sheen.addColorStop(0.35, 'rgba(255,255,255,0.03)');
  sheen.addColorStop(0.75, 'rgba(180,215,255,0.02)');
  sheen.addColorStop(1, 'rgba(255,255,255,0.08)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, W, H);

  const noise = getFrostNoise(ctx);
  if (noise) {
    ctx.fillStyle = noise;
    ctx.fillRect(0, 0, W, H);
  }

  // Subtle inner top-edge glass bevel
  const topGlow = ctx.createLinearGradient(0, 0, 0, Math.min(H * 0.16, 48));
  topGlow.addColorStop(0, 'rgba(255,255,255,0.16)');
  topGlow.addColorStop(1, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, W, Math.min(H * 0.16, 48));
  ctx.restore();

  // Signature visionOS diagonal luminous gradient border
  roundRect(ctx, 2, 2, W - 4, H - 4, r);
  const rim = ctx.createLinearGradient(0, 0, W, H);
  rim.addColorStop(0, `rgba(255,255,255,${Math.min(0.75, border + 0.24)})`);
  rim.addColorStop(0.38, `rgba(210,235,255,${border * 0.45})`);
  rim.addColorStop(0.72, `rgba(170,210,255,${border * 0.35})`);
  rim.addColorStop(1, `rgba(255,255,255,${Math.min(0.6, border + 0.12)})`);
  ctx.lineWidth = Math.max(2.2, W / 360);
  ctx.strokeStyle = rim;
  ctx.stroke();
}

// Texture sharpness: max anisotropic filtering of this GPU (set once the renderer exists),
// and a global multiplier on panel resolution.
export const TEX = { aniso: 8, ppmScale: 2.0 };

// A flat plane whose texture is drawn with the 2D canvas API.
// draw(ctx, W, H, u): W/H in canvas pixels, u = canvas pixels per centimetre.
export function canvasPlane(w, h, draw, { ppm = 800, opacity = 1, segsX = 1 } = {}) {
  ppm *= TEX.ppmScale;
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(4096, Math.max(4, Math.round(w * ppm)));
  canvas.height = Math.min(4096, Math.max(4, Math.round(h * ppm)));
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = TEX.aniso;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  const mat = new THREE.MeshBasicMaterial({
    map: tex, transparent: true, opacity, depthWrite: false, toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h, segsX, 1), mat);
  const u = ppm / 100;
  mesh.userData.redraw = (fn = draw) => {
    draw = fn;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (fn) fn(ctx, canvas.width, canvas.height, u);
    tex.needsUpdate = true;
  };
  mesh.userData.redraw();
  return mesh;
}

// Fade a whole group (keeps each material's own opacity as its 100%).
export function setGroupOpacity(group, a) {
  group.traverse((o) => {
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of mats) {
      if (m.userData.baseOpacity === undefined) m.userData.baseOpacity = m.opacity;
      m.transparent = true;
      m.opacity = m.userData.baseOpacity * a;
    }
  });
  group.visible = a > 0.005;
}

// Place an object `dist` metres in front of where the user is looking (level, facing them).
// UI.dist brings every window a bit closer than its nominal distance: phone VR has few
// pixels per degree, so text needs to cover more of your view to be crisp and readable.
export const UI = { dist: 0.82 };
const _placeCam = new THREE.Vector3();
export function placeInFront(ctx, obj, dist, { y = null, yaw = 0, followPitch = 0.6, force = false } = {}) {
  // Once a user manually places or adjusts a panel's distance, keep it pinned there permanently.
  if (!force && obj && obj.userData && obj.userData.userPlaced) return;
  dist *= UI.dist;
  if (y !== null) y *= UI.dist;
  const f = ctx.headingDir();               // horizontal forward in world-group space
  const a = Math.atan2(f.x, f.z) + yaw;
  const pitch = ctx.headPitch();
  ctx.camera.getWorldPosition(_placeCam);
  if (obj.parent) obj.parent.worldToLocal(_placeCam);
  else ctx.world.worldToLocal(_placeCam);
  obj.position.set(
    _placeCam.x + Math.sin(a) * dist,
    _placeCam.y + (y !== null ? y : clamp(Math.tan(pitch) * dist * followPitch, -0.6, 0.5)),
    _placeCam.z + Math.cos(a) * dist
  );
  obj.rotation.set(0, a + Math.PI, 0);
}

const _pinCam = new THREE.Vector3();
const _pinObj = new THREE.Vector3();
const _pinDir = new THREE.Vector3();

// Spatial Window Persistence (remember pinned 3D positions/scales across sessions).
const LAYOUT_KEY = 'vrx_spatial_layout_v1';
function readLayouts() {
  try { return JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}'); } catch { return {}; }
}
export function savePanelLayout(id, owner) {
  if (!id || !owner) return;
  try {
    const all = readLayouts();
    all[id] = {
      p: [owner.position.x, owner.position.y, owner.position.z],
      r: [owner.rotation.x, owner.rotation.y, owner.rotation.z],
      s: owner.scale.x || 1,
    };
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(all));
  } catch (_) {}
}
export function restorePanelLayout(ctx, id, owner) {
  if (!id || !owner) return false;
  const rec = readLayouts()[id];
  if (!rec || !Array.isArray(rec.p) || !Array.isArray(rec.r)) return false;
  if (ctx && ctx.scene && owner.parent && owner.parent !== ctx.scene) {
    ctx.scene.attach(owner);
  }
  owner.position.set(rec.p[0], rec.p[1], rec.p[2]);
  owner.rotation.set(rec.r[0], rec.r[1], rec.r[2]);
  if (typeof rec.s === 'number' && rec.s > 0.35 && rec.s < 2.6) owner.scale.setScalar(rec.s);
  owner.userData.userPlaced = true;
  return true;
}
export function clearSavedLayouts() {
  try { localStorage.removeItem(LAYOUT_KEY); } catch (_) {}
}

// Lock a panel in fixed room space (ctx.scene) so turning your head or Follow mode never moves it.
export function pinPanelInWorld(ctx, owner) {
  if (!owner) return;
  owner.userData.userPlaced = true;
  if (ctx && ctx.scene && owner.parent && owner.parent !== ctx.scene) {
    ctx.scene.attach(owner);
  }
  if (owner.userData && owner.userData.appId) {
    savePanelLayout(owner.userData.appId, owner);
  }
}

// Move a panel closer (delta < 0) or farther (delta > 0) along the camera -> panel ray.
export function movePanelDepth(ctx, owner, delta) {
  if (!ctx || !ctx.camera || !owner) return;
  pinPanelInWorld(ctx, owner);
  ctx.camera.getWorldPosition(_pinCam);
  owner.getWorldPosition(_pinObj);
  _pinDir.subVectors(_pinObj, _pinCam);
  const curDist = _pinDir.length();
  if (curDist < 0.01) _pinDir.set(0, 0, -1); else _pinDir.divideScalar(curDist);
  const nextDist = clamp(curDist + delta, 0.55, 6.0);
  _pinObj.copy(_pinCam).addScaledVector(_pinDir, nextDist);
  if (owner.parent) owner.parent.worldToLocal(_pinObj);
  owner.position.copy(_pinObj);
  if (ctx.sound) ctx.sound.tick();
  if (ctx.toast) ctx.toast(`${delta < 0 ? 'Near' : 'Far'} · ${nextDist.toFixed(2)} m`, 1100);
}

// ---------------------------------------------------------------------------
// Gaze: pointers that select things.
//  · Head: the centre of your view. Look at something for DWELL seconds (the ring fills) or tap.
//  · Hands: each tracked hand has its own pointer; pinch to select, pinch a grab bar to carry a
//    window, and while carrying it pinch with the other hand and spread / close both to resize.
//  · Magnetic lock: near a button, the pointer snaps onto it and holds on until you clearly
//    move away, so small hand shakes (and the pinch itself) don't lose the target.
// ---------------------------------------------------------------------------
const _o = new THREE.Vector3();
const _d = new THREE.Vector3();
const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _s = new THREE.Sphere();

function isShown(o) {
  for (let x = o; x; x = x.parent) if (!x.visible) return false;
  return true;
}
const selectable = (o) => !!(o && o.userData.gaze && o.userData.gaze.onSelect);

// Snap tuning (radians). Hand pull is 0 so the pointer reticle stays 100% coincided with the thumb-index midpoint.
const SNAP = {
  hand: { grab: 0.048, hold: 0.078, pull: 0 },
  gaze: { grab: 0.034, hold: 0.054, pull: 0.52 },
  tracker: { grab: 0.014, hold: 0.022, pull: 0.14 },
  maxRadius: 0.2,          // only things smaller than this (m) are magnetic: buttons, icons, cards
  ease: 16,                // crisp snap-in and release
};

class Pointer {
  constructor(id, isHand) {
    this.id = id;
    this.isHand = isHand;
    this.src = null;         // the Hand object for hand pointers
    this.active = false;
    this.dir = new THREE.Vector3(0, 0, -1);
    this.aim = new THREE.Vector3(0, 0, -1);   // where the reticle points (pulled by the magnet)
    this.prevDir = new THREE.Vector3(0, 0, -1);
    this.hovered = null;
    this.hit = null;
    this.locked = null;
    this.pressed = null;
    this.dwell = 0;
    this.fired = false;
    this.dist = 2.5;
    this.turnSpeed = 0;
    this.reticle = null;
  }
}

export class Gaze {
  constructor(camera, sound) {
    this.camera = camera;
    this.sound = sound;
    this.targets = new Set();
    this.ray = new THREE.Raycaster();
    this.ray.far = 40;
    this.DWELL = 1.0;
    this.drag = null;
    this.hand = null;          // set to a Hands instance: tracked hands become pointers
    this.tracker = null;       // set to a Tracker instance (Stage 3 UDP 5005 6-DOF controller)
    this.usingHand = false;
    this.head = new Pointer('head', false);
    this.handPointers = [new Pointer('hand0', true), new Pointer('hand1', true)];
    this.trackerPointer = new Pointer('tracker', true);
    this.pointers = [this.head, ...this.handPointers, this.trackerPointer];
    for (const p of this.pointers) {
      p.reticle = makeReticle();
      p.reticle.visible = false;
      (camera.parent || camera).add(p.reticle);
    }
    this.handsOff = false;     // a game uses the hands: they stop being pointers
    this.hideReticles = false; // a game hides the pointer rings
    this.snapGrid = true;      // soft height & 15-deg angle snap when dragging windows
    this.gazePinchMode = false;// Vision-Pro mode: look to aim, pinch anywhere with either hand to click/drag
    this.primary = this.head;  // the pointer that last acted (its hover/hit are exposed below)
    this._visibleTargets = []; // reused per-frame arrays/pools to avoid GC churn
    this._snapCands = [];
    this._snapPool = [];
    this._rayHits = [];
    this._snapHit = { object: null, distance: 0, point: new THREE.Vector3(), uv: null };
  }

  // Compatibility: the "current" pointer's state, as apps read it.
  get hovered() { return this.primary.hovered; }
  set hovered(v) { this.primary.hovered = v; }
  get hit() { return this.primary.hit; }
  get pressed() { return this.primary.pressed; }
  get reticle() { return this.primary.reticle; }
  // Which pointer (if any) is on `mesh` right now.
  pointerOn(mesh) { return this.pointers.find((p) => p.active && (p.hovered === mesh || p.pressed === mesh)) || null; }

  pointerFor(hand) { return this.handPointers[hand.slot] || this.handPointers[0]; }

  // Pinch = tap. Pinching a grab bar picks the window up; opening your fingers drops it.
  pinchDown(hand) {
    this.sound.unlock && this.sound.unlock();
    const p = (this.gazePinchMode && this.head.active) ? this.head : (hand ? this.pointerFor(hand) : this.primary);
    if (this.drag) {
      if (this.drag.pointer === p) this.endDrag();
      return; // the other hand pinching while carrying = resize (handled in update)
    }
    this.primary = p;
    const m = this.resolveClickTarget(p);
    const g = m && m.userData.gaze;
    if (g && g.onPress) { p.pressed = m; g.onPress(p.hit); return; }
    if (g && g.onSelect) {
      this.fire(m, p);
      if (this.drag) this.drag.byPinch = true;
      return;
    }
  }

  resolveClickTarget(p) {
    if (p.hovered && p.hovered.userData.gaze && (p.hovered.userData.gaze.onPress || p.hovered.userData.gaze.onSelect)) return p.hovered;
    if (p.lastBtn && performance.now() - (p.lastBtnAt || 0) < 200 && this.targets.has(p.lastBtn) && selectable(p.lastBtn)) return p.lastBtn;
    return p.hovered;
  }

  pinchUp(hand) {
    const p = (this.gazePinchMode && this.head.active) ? this.head : (hand ? this.pointerFor(hand) : this.primary);
    if (p.pressed) { const m = p.pressed; p.pressed = null; m.userData.gaze.onRelease && m.userData.gaze.onRelease(p.hit); }
    if (this.drag && this.drag.byPinch && this.drag.pointer === p) this.endDrag();
  }

  trackerDown() {
    this.sound.unlock && this.sound.unlock();
    const p = this.trackerPointer;
    if (!p.active) return;
    if (this.drag) { if (this.drag.pointer === p) this.endDrag(); return; }
    this.primary = p;
    const m = this.resolveClickTarget(p);
    const g = m && m.userData.gaze;
    if (g && g.onPress) { p.pressed = m; g.onPress(p.hit); return; }
    if (g && g.onSelect) {
      this.fire(m, p);
      if (this.drag) this.drag.byPinch = true;
      return;
    }
    if (this.pinIntercept && this.pinIntercept(p.dir)) {
      p.fired = true;
      this.sound.click();
    }
  }

  trackerUp() {
    const p = this.trackerPointer;
    if (p.pressed) { const m = p.pressed; p.pressed = null; m.userData.gaze.onRelease && m.userData.gaze.onRelease(p.hit); }
    if (this.drag && this.drag.byPinch && this.drag.pointer === p) this.endDrag();
  }

  // opts: { onSelect, onHover(h), dwell = true, hitOnly = false, enabled(), noSnap = false }
  add(mesh, opts = {}) {
    mesh.userData.gaze = { h: 0, dwell: !!opts.onSelect, ...opts };
    this.targets.add(mesh);
    return mesh;
  }

  remove(mesh) {
    this.targets.delete(mesh);
    for (const p of this.pointers) {
      if (p.hovered === mesh) p.hovered = null;
      if (p.locked === mesh) p.locked = null;
      if (p.pressed === mesh) p.pressed = null;
    }
  }

  startDrag(obj, { offsetY = 0, onDrop } = {}) {
    const p = this.firing || this.primary;
    obj.getWorldPosition(_p);
    this.camera.getWorldPosition(_o);
    this.drag = { mode: 'move', obj, pointer: p, dist: Math.max(0.55, _p.distanceTo(_o)), offsetY, still: 0, onDrop, scale0: null };
    p.hovered = null;
    p.locked = null;
    this.sound.tick();
  }

  // Hold & slide right -> panel comes near; slide left -> panel goes far.
  startDepthSlide(obj, { onDrop } = {}) {
    const p = this.firing || this.primary;
    obj.getWorldPosition(_p);
    this.camera.getWorldPosition(_o);
    const ray = _p.clone().sub(_o);
    const dist0 = Math.max(0.55, ray.length());
    if (ray.lengthSq() < 1e-6) ray.set(0, 0, -1); else ray.normalize();
    const right = new THREE.Vector3(0, 1, 0).cross(ray.clone().negate());
    if (right.lengthSq() < 1e-4) right.set(1, 0, 0); else right.normalize();
    const startAngle = Math.atan2(p.dir.dot(right), Math.max(0.1, p.dir.dot(ray)));
    this.drag = {
      mode: 'depth', obj, pointer: p, ray, right, dist0, dist: dist0, startAngle, still: 0, onDrop, scale0: null,
    };
    p.hovered = null;
    p.locked = null;
    this.sound.tick();
  }

  // 1-Hand visionOS Corner Resize: hold & slide right -> larger, slide left -> smaller.
  startResizeSlide(obj, { onDrop } = {}) {
    const p = this.firing || this.primary;
    obj.getWorldPosition(_p);
    this.camera.getWorldPosition(_o);
    const ray = _p.clone().sub(_o);
    const dist0 = Math.max(0.55, ray.length());
    if (ray.lengthSq() < 1e-6) ray.set(0, 0, -1); else ray.normalize();
    const right = new THREE.Vector3(0, 1, 0).cross(ray.clone().negate());
    if (right.lengthSq() < 1e-4) right.set(1, 0, 0); else right.normalize();
    const startAngle = Math.atan2(p.dir.dot(right), Math.max(0.1, p.dir.dot(ray)));
    const scale0 = obj.scale.x || 1;
    this.drag = {
      mode: 'resize', obj, pointer: p, ray, right, dist0, dist: dist0, startAngle, still: 0, onDrop, scale0, curScale: scale0,
    };
    p.hovered = null;
    p.locked = null;
    this.sound.tick();
  }

  endDrag() {
    if (!this.drag) return;
    const d = this.drag;
    this.drag = null;
    d.pointer.fired = true; // don't instantly select what's under the pointer
    this.sound.click();
    if (d.onDrop) d.onDrop();
  }

  // Tap / headset button.
  select() {
    if (this.drag) { this.endDrag(); return true; }
    const p = this.primary.active ? this.primary : this.pointers.find((q) => q.active) || this.head;
    const m = this.resolveClickTarget(p);
    if (selectable(m)) { this.fire(m, p); return true; }
    if (this.pinIntercept && this.pinIntercept(p.dir)) {
      p.fired = true;
      this.sound.click();
      return true;
    }
    return false;
  }

  fire(mesh, p = this.primary) {
    p.fired = true;
    p.dwell = 0;
    this.primary = p;
    this.sound.click();
    this.firing = p;
    try { mesh.userData.gaze.onSelect(); } finally { this.firing = null; }
  }

  // Small selectable things, with their world-space bounding spheres (for the magnet).
  // Reuses pooled candidate objects to avoid per-frame Vector3/object GC allocations.
  snapCandidates(list) {
    const out = this._snapCands;
    const pool = this._snapPool;
    out.length = 0;
    let n = 0;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const g = t.userData.gaze;
      if (!g.onSelect || g.noSnap || !t.geometry) continue;
      if (!t.geometry.boundingSphere) t.geometry.computeBoundingSphere();
      _s.copy(t.geometry.boundingSphere).applyMatrix4(t.matrixWorld);
      if (_s.radius > SNAP.maxRadius || _s.radius <= 0) continue;
      let item = pool[n];
      if (!item) { item = { t: null, c: new THREE.Vector3(), r: 0 }; pool[n] = item; }
      item.t = t;
      item.c.copy(_s.center);
      item.r = _s.radius;
      out[n++] = item;
    }
    return out;
  }

  // Choose what pointer p is on: locked target > direct button hit > nearest button in the
  // magnet zone > whatever the ray hits (for depth).
  pick(p, list, cands, dt) {
    this.ray.set(_o, p.dir);
    const hits = this._rayHits;
    hits.length = 0;
    this.ray.intersectObjects(list, false, hits);
    const direct = hits[0] || null;
    const directLimit = direct ? direct.distance + 0.06 : Infinity;
    const magnetic = p.isHand || (this.gazePinchMode && p === this.head);
    const tune = p.id === 'tracker' ? SNAP.tracker : (p === this.head ? SNAP.gaze : SNAP.hand);

    let target = null;
    let hit = null;
    let snapCd = null;
    // 1. keep the lock while we're still close
    if (magnetic && p.locked) {
      let cd = null;
      for (let i = 0; i < cands.length; i++) { if (cands[i].t === p.locked) { cd = cands[i]; break; } }
      const otherButton = direct && direct.object !== p.locked && selectable(direct.object);
      if (cd && !otherButton) {
        const dist = _v.copy(cd.c).sub(_o).length();
        if (dist <= directLimit) {
          const ang = p.dir.angleTo(_v);
          const sz = Math.asin(Math.min(1, cd.r / Math.max(0.05, dist)));
          if (ang < sz * 0.8 + tune.hold) { target = cd.t; snapCd = cd; }
        }
      }
    }
    // 2. pointing straight at a button
    if (!target && direct && selectable(direct.object)) { target = direct.object; hit = direct; }
    // 3. the magnet: nearest button whose edge is within reach
    if (magnetic && !target) {
      let best = Infinity;
      for (let i = 0; i < cands.length; i++) {
        const cd = cands[i];
        const dist = _v.copy(cd.c).sub(_o).length();
        if (dist > directLimit) continue;
        const sz = Math.asin(Math.min(1, cd.r / Math.max(0.05, dist)));
        const gap = p.dir.angleTo(_v) - sz * 0.7;
        if (gap < tune.grab && gap < best) { best = gap; snapCd = cd; }
      }
      if (snapCd) target = snapCd.t;
    }
    // 4. anything else (gives the reticle a depth)
    if (!target && direct) { target = direct.object; hit = direct; }

    if (target && !hit) {
      let directOnIt = null;
      for (let i = 0; i < hits.length; i++) { if (hits[i].object === target) { directOnIt = hits[i]; break; } }
      if (directOnIt) {
        hit = directOnIt;
      } else {
        const sh = this._snapHit;
        sh.object = target;
        sh.distance = _v.copy(snapCd.c).sub(_o).length();
        sh.point.copy(snapCd.c);
        sh.uv = null;
        hit = sh;
      }
    }
    const lockedNow = selectable(target) ? target : null;
    if (lockedNow && lockedNow !== p.locked && p.isHand && navigator.vibrate) navigator.vibrate(6);
    p.locked = lockedNow;
    p.hit = hit;
    // The ring glides towards a locked button's centre (never all the way: part of it keeps
    // following your hand), and glides back off when the lock lets go.
    if (!p.pullC) { p.pullC = new THREE.Vector3(); p.pull = 0; }
    if (snapCd) p.pullC.copy(snapCd.c).sub(_o).normalize();
    p.pull = damp(p.pull, snapCd ? 1 : 0, SNAP.ease, dt);
    if (p.pull < 0.002) p.pull = 0;
    _p.copy(p.dir).lerp(p.pullC, tune.pull * p.pull * p.pull * (3 - 2 * p.pull)).normalize();
    if (p.isHand) p.aim.copy(_p);
    else p.aim.lerp(_p, Math.min(1, dt * 40)).normalize();
    return target;
  }

  update(dt) {
    const cam = this.camera;
    cam.getWorldPosition(_o);

    // Which pointers are live: Stage 3 UDP 5005 tracker, tracked hands, otherwise your head.
    const hands = this.hand ? this.hand.list : [];
    const trackerOn = !this.handsOff && !!(this.tracker && this.tracker.active);
    let anyHandActive = false;
    let maxHandPinch = 0;
    for (let i = 0; i < hands.length; i++) {
      if (hands[i] && hands[i].active) {
        anyHandActive = true;
        if (hands[i].pinch > maxHandPinch) maxHandPinch = hands[i].pinch;
      }
    }
    const gazePinchActive = !this.handsOff && this.gazePinchMode && anyHandActive && !trackerOn;
    this.usingHand = !this.handsOff && (trackerOn || (anyHandActive && !gazePinchActive));
    this.head.active = !this.usingHand;
    if (this.head.active) cam.getWorldDirection(this.head.dir);
    for (let i = 0; i < this.handPointers.length; i++) {
      const p = this.handPointers[i];
      const h = hands[i];
      const on = !this.handsOff && !gazePinchActive && !!(h && h.active);
      if (!on && p.active) { p.hovered = null; p.locked = null; p.hit = null; }
      if (on && !p.active) p.aim.copy(h.dir);
      p.active = on;
      p.src = h || null;
      if (on) p.dir.copy(h.dir);
    }
    const tp = this.trackerPointer;
    if (!trackerOn && tp.active) { tp.hovered = null; tp.locked = null; tp.hit = null; }
    if (trackerOn && !tp.active) tp.aim.copy(this.tracker.dir);
    tp.active = trackerOn;
    tp.src = trackerOn ? this.tracker : null;
    if (trackerOn) tp.dir.copy(this.tracker.dir);
    if (!this.primary.active) this.primary = this.pointers.find((p) => p.active) || this.head;
    for (const p of this.pointers) {
      if (!p.active) continue;
      p.turnSpeed = p.dir.angleTo(p.prevDir) / Math.max(dt, 1e-3);
      p.prevDir.copy(p.dir);
    }

    // Targets that can be pointed at this frame.
    const list = this._visibleTargets;
    list.length = 0;
    for (const t of this.targets) {
      const g = t.userData.gaze;
      if (!isShown(t)) continue;
      if (!g.hitOnly && t.material && t.material.opacity < 0.35) continue;
      if (g.enabled && !g.enabled()) continue;
      list.push(t);
    }
    // Compute magnetic snap spheres when hand/laser pointer or Vision-Pro Gaze-Pinch mode is active.
    const wantSnap = this.usingHand || gazePinchActive;
    const cands = wantSnap ? this.snapCandidates(list) : this._snapCands;
    if (!wantSnap) cands.length = 0;

    for (const p of this.pointers) {
      p.progress = 0;
      if (!p.active) continue;
      if (this.drag && this.drag.pointer === p) { this.updateDrag(p, dt); continue; }
      const target = this.pick(p, list, cands, dt);
      if (selectable(target)) { p.lastBtn = target; p.lastBtnAt = performance.now(); }
      if (target !== p.hovered) {
        p.hovered = target;
        p.dwell = 0;
        p.fired = false;
        if (selectable(target)) this.sound.hover();
      }
      const g = target && target.userData.gaze;
      if (p.isHand) {
        p.progress = p.src ? p.src.pinch : 0;   // with a hand you pinch instead of waiting
      } else if (gazePinchActive) {
        p.progress = maxHandPinch;              // Vision-Pro Gaze-Aim + Hand-Pinch: pinch anywhere to select
      } else if (g && g.dwell && !p.fired && !this.drag) {
        p.dwell += dt;
        p.progress = p.dwell / this.DWELL;
        if (p.dwell >= this.DWELL) this.fire(target, p);
      }
      p.dist = damp(p.dist, p.hit ? p.hit.distance : 2.5, 12, dt);
    }

    // Hover animation: anything under any pointer.
    for (const t of this.targets) {
      const g = t.userData.gaze;
      let want = 0;
      for (const p of this.pointers) if (p.active && p.hovered === t) want = 1;
      if (g.h !== want) {
        g.h = Math.abs(want - g.h) < 0.002 ? want : damp(g.h, want, 14, dt);
        if (g.onHover) g.onHover(g.h);
      }
    }

    // Reticles sit on each pointer's ray at the depth of what it points at (comfortable in stereo).
    for (const p of this.pointers) {
      const r = p.reticle;
      r.visible = p.active && !this.hideReticles;
      if (!p.active) continue;
      if (this.drag && this.drag.pointer === p) p.aim.copy(p.dir);
      const d = clamp(p.dist - 0.01, 0.3, 30);
      r.position.copy(p.aim).multiplyScalar(d).add(_o);
      if (r.parent && r.parent !== cam.parent) r.parent.worldToLocal(r.position);
      cam.getWorldQuaternion(r.quaternion);
      const locked = !!(p.locked && p.isHand);
      const u = r.material.uniforms;
      r.scale.setScalar(d * (p.isHand ? 0.04 + 0.005 * u.uLock.value : 0.032));
      u.uProgress.value = clamp(p.progress, 0, 1);
      u.uHand.value = damp(u.uHand.value, p.isHand ? 1 : 0, 10, dt);
      u.uHover.value = damp(u.uHover.value, selectable(p.hovered) || (this.drag && this.drag.pointer === p) ? 1 : 0, 12, dt);
      u.uLock.value = damp(u.uLock.value, locked ? 1 : 0, SNAP.ease, dt);
    }
  }

  // Carrying a window or sliding its depth (slide right -> near, slide left -> far).
  updateDrag(p, dt) {
    const dr = this.drag;
    const obj = dr.obj;
    if (dr.mode === 'resize') {
      const curAngle = Math.atan2(p.dir.dot(dr.right), Math.max(0.1, p.dir.dot(dr.ray)));
      const deltaAngle = curAngle - dr.startAngle;
      const targetScale = clamp(dr.scale0 * (1 + deltaAngle * 2.2), 0.5, 2.1);
      dr.curScale = damp(dr.curScale, targetScale, 14, dt);
      obj.scale.setScalar(dr.curScale);
      if (obj.userData && obj.userData.refreshCurve) obj.userData.refreshCurve();
      p.dist = damp(p.dist, dr.dist, 12, dt);
      p.hovered = null;
      if (dr.byPinch && p.isHand) {
        p.progress = 1;
      } else {
        dr.still = p.turnSpeed < 0.22 ? dr.still + dt : Math.max(0, dr.still - dt * 3);
        p.progress = Math.min(1, dr.still / 1.3);
        if (dr.still > 1.3) this.endDrag();
      }
      return;
    }
    if (dr.mode === 'depth') {
      const curAngle = Math.atan2(p.dir.dot(dr.right), Math.max(0.1, p.dir.dot(dr.ray)));
      const deltaAngle = curAngle - dr.startAngle;
      const targetDist = clamp(dr.dist0 - deltaAngle * 4.5, 0.55, 6.0);
      dr.dist = damp(dr.dist, targetDist, 14, dt);
      _p.copy(_o).addScaledVector(dr.ray, dr.dist);
      if (obj.parent) obj.parent.worldToLocal(_p);
      obj.position.copy(_p);
      p.dist = damp(p.dist, dr.dist, 12, dt);
      p.hovered = null;
      if (dr.byPinch && p.isHand) {
        p.progress = 1;
      } else {
        dr.still = p.turnSpeed < 0.22 ? dr.still + dt : Math.max(0, dr.still - dt * 3);
        p.progress = Math.min(1, dr.still / 1.3);
        if (dr.still > 1.3) this.endDrag();
      }
      return;
    }
    // Two-hand resize: when the second hand pinches while carrying a window, lock position
    // and smoothly scale the window as you spread or bring your two hands together.
    const other = (dr.byPinch && p.isHand)
      ? this.handPointers.find((q) => q !== p && q.active && q.src && q.src.pinching)
      : null;
    if (!other) {
      _p.copy(p.dir).multiplyScalar(dr.dist).add(_o);
      _p.y += dr.offsetY;
      if (this.snapGrid) {
        // Soft height snap to eye-level horizon or any other visible window
        let snappedY = false;
        for (const otherPanel of _managedPanels) {
          if (otherPanel === obj || !otherPanel.visible || !otherPanel.parent) continue;
          otherPanel.getWorldPosition(_v);
          if (Math.abs(_p.y - _v.y) < 0.085) { _p.y = _v.y; snappedY = true; break; }
        }
        if (!snappedY && Math.abs(_p.y - _o.y) < 0.055) _p.y = _o.y;
        // Soft 15-degree horizontal angular snap for tidy side-by-side arrangement
        const dx = _p.x - _o.x;
        const dz = _p.z - _o.z;
        const rad = Math.hypot(dx, dz);
        if (rad > 0.25) {
          const ang = Math.atan2(dx, dz);
          const step = Math.PI / 12;
          const nearest = Math.round(ang / step) * step;
          if (Math.abs(ang - nearest) < 0.045) {
            _p.x = _o.x + Math.sin(nearest) * rad;
            _p.z = _o.z + Math.cos(nearest) * rad;
          }
        }
      }
      obj.parent.worldToLocal(_p);
      obj.position.lerp(_p, Math.min(1, dt * 14));
      const camLocal = obj.parent.worldToLocal(_o.clone());
      obj.rotation.set(0, Math.atan2(camLocal.x - obj.position.x, camLocal.z - obj.position.z), 0);
    }
    p.dist = damp(p.dist, dr.dist, 10, dt);
    p.hovered = null;
    if (dr.byPinch && p.isHand) {
      p.progress = 1;                 // held by the pinch: open your fingers to drop it
      if (other) {
        const sep = p.dir.angleTo(other.dir);
        if (!dr.scale0) {
          dr.scale0 = { sep: Math.max(0.05, sep), s: obj.scale.x };
          this.sound.tick();
          if (this.onResizeStart) this.onResizeStart(obj);
        }
        const s = clamp(dr.scale0.s * (sep / dr.scale0.sep), 0.45, 3);
        obj.scale.setScalar(damp(obj.scale.x, s, 18, dt));
        other.progress = 1;
      } else dr.scale0 = null;
    } else {
      dr.still = p.turnSpeed < 0.22 ? dr.still + dt : Math.max(0, dr.still - dt * 3);
      p.progress = Math.min(1, dr.still / 1.3);
      if (dr.still > 1.3) this.endDrag();
    }
  }
}

function makeReticle() {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { uProgress: { value: 0 }, uHover: { value: 0 }, uHand: { value: 0 }, uLock: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec2 vUv; uniform float uProgress; uniform float uHover; uniform float uHand; uniform float uLock;
      void main(){
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float aa = 0.06;
        if (uHand > 0.5) {
          // hand pointer: a soft ring that closes into a solid dot as you pinch;
          // locked onto a button it tightens and turns blue
          float rr = mix(mix(0.78, 0.62, uLock), 0.28, uProgress);
          float w = mix(0.0, 0.05, uLock);
          float ring = smoothstep(rr - 0.2 - w, rr - 0.08 - w, r) * (1.0 - smoothstep(rr + 0.02 + w, rr + 0.14 + w, r));
          float core = 1.0 - smoothstep(0.12, 0.2, r);
          vec3 c = mix(vec3(1.0), vec3(0.45, 0.85, 1.0), max(max(uHover, uProgress), uLock));
          float a = max(ring * (0.75 + 0.25 * max(uHover, uLock)), core * 0.9);
          float glow = exp(-r * r * 4.0) * 0.18 * (uHover + uProgress);
          gl_FragColor = vec4(c, max(a, glow));
          return;
        }
        float dotR = mix(0.22, 0.16, uHover);
        float dotA = 1.0 - smoothstep(dotR - aa, dotR + aa, r);
        float ringBand = smoothstep(0.62 - aa, 0.62, r) * (1.0 - smoothstep(0.9, 0.9 + aa, r));
        float ang = fract(atan(p.x, p.y) / 6.2831853);          // 0..1 clockwise from top
        float filled = step(ang, uProgress) * step(0.001, uProgress);
        vec3 col = vec3(1.0);
        float a = dotA * 0.95;
        a = max(a, ringBand * uHover * 0.28);
        if (filled > 0.5) { a = max(a, ringBand); col = mix(col, vec3(0.55, 0.92, 1.0), ringBand); }
        // dark outline for contrast on bright backgrounds
        float outline = smoothstep(dotR + aa, dotR + 2.0 * aa, r) * (1.0 - smoothstep(dotR + 2.0 * aa, dotR + 3.5 * aa, r));
        col = mix(col, vec3(0.0), outline * (1.0 - dotA));
        a = max(a, outline * 0.35);
        gl_FragColor = vec4(col, a);
      }`,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  m.renderOrder = 9999;
  m.frustumCulled = false;
  return m;
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------
// A gaze button: draw(ctx, W, H, u, hover) paints it. Brightens, grows and lifts on hover.
export function makeButton(ctx, { w, h, draw, onSelect, lift = 0.015, grow = 0.07, ppm = 800 }) {
  const group = new THREE.Group();
  const face = canvasPlane(w, h, (c, W, H, u) => draw(c, W, H, u), { ppm });
  group.add(face);
  ctx.gaze.add(face, {
    onSelect,
    onHover: (k) => {
      face.position.z = lift * k;
      face.scale.setScalar(1 + grow * k);
      face.material.color.setScalar(1 + 0.35 * k);
    },
  });
  group.userData.face = face;
  group.userData.redraw = (fn) => face.userData.redraw(fn ? (c, W, H, u) => fn(c, W, H, u) : undefined);
  return group;
}

// Round glass button with a line icon (see icons.js) or a text glyph.
// `active` (optional getter) shows an on/off state: call btn.userData.redraw() after it changes.
export function iconButton(ctx, { size = 0.07, icon = null, glyph = '', onSelect, color = null, emoji = false, active = null, accent = '#0a84ff' }) {
  return makeButton(ctx, {
    w: size, h: size, onSelect, ppm: 1000,
    draw: (c, W, H) => {
      const on = active ? active() : false;
      const fillOff = typeof color === 'function' ? color() : color;
      const iconName = typeof icon === 'function' ? icon() : icon;
      c.beginPath();
      c.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2);
      c.fillStyle = on ? accent : fillOff || 'rgba(255,255,255,0.14)';
      c.fill();
      c.lineWidth = Math.max(1.5, W * 0.015);
      c.strokeStyle = on ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.22)';
      c.stroke();
      if (iconName && drawIcon(c, iconName, W / 2, H / 2, W * 0.5)) return;
      c.fillStyle = '#fff';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = emoji ? `${Math.round(W * 0.5)}px ${EMOJI_FONT}` : font(600, W * 0.46);
      c.fillText(glyph, W / 2, H / 2 + H * 0.03);
    },
  });
}

// Close button: grey glass circle with an ✕ that turns red when you point at it.
export function closeButton(ctx, { size = 0.052, onSelect }) {
  let hot = false;
  const draw = (c, W, H) => {
    c.beginPath();
    c.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2);
    c.fillStyle = hot ? '#ff453a' : 'rgba(40,40,46,0.85)';
    c.fill();
    c.lineWidth = Math.max(1.5, W * 0.015);
    c.strokeStyle = 'rgba(255,255,255,0.3)';
    c.stroke();
    drawIcon(c, 'close', W / 2, H / 2, W * 0.46, { weight: 2.4 });
  };
  const btn = makeButton(ctx, { w: size, h: size, onSelect, draw, ppm: 1000, grow: 0.15 });
  const face = btn.userData.face;
  const g = face.userData.gaze;
  const base = g.onHover;
  g.onHover = (k) => {
    base(k);
    const now = k > 0.5;
    if (now !== hot) { hot = now; face.userData.redraw(draw); }
  };
  return btn;
}

// Pill-shaped text button. Pass `active` getter to show a selected state.
export function pillButton(ctx, { w, h = 0.065, label, onSelect, active = () => false, accent = '#5fd8ff' }) {
  const btn = makeButton(ctx, {
    w, h, onSelect,
    draw: (c, W, H) => {
      const on = active();
      roundRect(c, 2, 2, W - 4, H - 4, H / 2);
      c.fillStyle = on ? accent : 'rgba(255,255,255,0.12)';
      c.fill();
      c.lineWidth = 2;
      c.strokeStyle = on ? 'rgba(255,255,255,0.6)' : 'rgba(255,255,255,0.22)';
      c.stroke();
      c.fillStyle = on ? '#061019' : '#fff';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      fitText(c, typeof label === 'function' ? label() : label, 600, H * 0.42, W - H * 0.6);
      c.fillText(typeof label === 'function' ? label() : label, W / 2, H / 2 + H * 0.03);
    },
  });
  return btn;
}

// ---------------------------------------------------------------------------
// Windows: glass panel + "ornament" below it (grab bar to move, × to close).
// ---------------------------------------------------------------------------
const _managedPanels = new Set();
export function getManagedPanels() { return _managedPanels; }

export function makeOrnament(ctx, owner, { y, onClose, scale = 1 }) {
  if (owner) _managedPanels.add(owner);
  const g = new THREE.Group();
  g.position.y = y;
  g.scale.setScalar(scale);
  const bar = makeButton(ctx, {
    w: 0.13, h: 0.034, grow: 0.14, lift: 0.005,
    draw: (c, W, H) => {
      roundRect(c, W * 0.08, H * 0.28, W * 0.84, H * 0.44, H * 0.22);
      c.fillStyle = 'rgba(255,255,255,0.82)';
      c.fill();
    },
    onSelect: () => {
      owner.getWorldPosition(_pinObj);
      bar.getWorldPosition(_pinCam);
      const offsetY = _pinObj.y - _pinCam.y;
      ctx.gaze.startDrag(owner, {
        offsetY,
        onDrop: () => {
          pinPanelInWorld(ctx, owner);
          ctx.toast('📌 Pinned in place', 1400);
        },
      });
    },
  });
  bar.position.x = -0.025;
  g.add(bar);

  // Depth slide bar: hold & slide right -> panel comes nearer, slide left -> panel goes farther.
  const depthBar = makeButton(ctx, {
    w: 0.13, h: 0.036, grow: 0.14, lift: 0.005,
    draw: (c, W, H) => {
      roundRect(c, W * 0.06, H * 0.18, W * 0.88, H * 0.64, H * 0.32);
      c.fillStyle = 'rgba(70, 200, 255, 0.85)';
      c.fill();
      c.lineWidth = 1.5;
      c.strokeStyle = 'rgba(255,255,255,0.75)';
      c.stroke();
      c.fillStyle = '#061522';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = font(700, H * 0.38);
      c.fillText('◀  ▶', W / 2, H / 2 + 0.5);
    },
    onSelect: () => {
      ctx.gaze.startDepthSlide(owner, {
        onDrop: () => {
          pinPanelInWorld(ctx, owner);
          owner.getWorldPosition(_pinObj);
          ctx.camera.getWorldPosition(_pinCam);
          ctx.toast(`📌 Distance: ${_pinObj.distanceTo(_pinCam).toFixed(2)} m`, 1400);
        },
      });
    },
  });
  depthBar.position.x = 0.115;
  g.add(depthBar);

  // 1-Hand visionOS Curved Corner Resize Arc: pinch & slide right -> larger, left -> smaller.
  const resizeBtn = makeButton(ctx, {
    w: 0.056, h: 0.044, grow: 0.18, lift: 0.008,
    draw: (c, W, H) => {
      c.save();
      c.lineCap = 'round';
      c.lineWidth = Math.max(4, H * 0.16);
      c.strokeStyle = 'rgba(255,255,255,0.88)';
      c.shadowColor = 'rgba(130,220,255,0.75)';
      c.shadowBlur = H * 0.22;
      // Signature visionOS curved bottom-right corner arc
      c.beginPath();
      c.arc(W * 0.34, H * 0.34, Math.min(W, H) * 0.44, 0.05 * Math.PI, 0.48 * Math.PI);
      c.stroke();
      c.restore();
    },
    onSelect: () => {
      ctx.gaze.startResizeSlide(owner, {
        onDrop: () => {
          pinPanelInWorld(ctx, owner);
          ctx.toast(`⤢ Scale: ${Math.round((owner.scale.x || 1) * 100)}%`, 1300);
        },
      });
    },
  });
  resizeBtn.position.set(0.22, 0.004, 0);
  g.add(resizeBtn);

  // Minimize button (yellow glass circle with '-') -> sends panel to the Minimized Panels bar
  const minBtn = iconButton(ctx, {
    size: 0.048,
    icon: 'minus',
    color: 'rgba(255, 175, 20, 0.88)',
    onSelect: () => { if (ctx.minimizePanel) ctx.minimizePanel(owner); },
  });
  minBtn.position.x = -0.135;
  g.add(minBtn);

  if (onClose) {
    const close = closeButton(ctx, { size: 0.048, onSelect: onClose });
    close.position.x = -0.195;
    g.add(close);
  }
  return g;
}

// Distance-adaptive cylindrical curvature: panels gently curve toward your eyes based on distance.
const _curvedPanels = new Set();
const _cpObj = new THREE.Vector3();
const _cpCam = new THREE.Vector3();

export function applyPlaneCurve(mesh, R) {
  if (!mesh || !mesh.geometry) return;
  const geo = mesh.geometry;
  const pos = geo.attributes && geo.attributes.position;
  if (!pos || pos.count < 6) return;
  if (!geo.userData.baseX) {
    const bx = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) bx[i] = pos.getX(i);
    geo.userData.baseX = bx;
  }
  const bx = geo.userData.baseX;
  if (!R || R <= 0) {
    for (let i = 0; i < pos.count; i++) {
      pos.setX(i, bx[i]);
      pos.setZ(i, 0);
    }
  } else {
    for (let i = 0; i < pos.count; i++) {
      const theta = bx[i] / R;
      pos.setX(i, R * Math.sin(theta));
      pos.setZ(i, R * (1 - Math.cos(theta)));
    }
  }
  pos.needsUpdate = true;
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
}

export function registerCurvedPanel(group, { meshes = [], childGroups = [], radiusScale = 1.35 } = {}) {
  const entry = { group, meshes, childGroups, radiusScale, lastR: -1 };
  _curvedPanels.add(entry);
  group.userData.refreshCurve = () => {
    entry.lastR = -1;
    for (const cg of entry.childGroups) {
      if (!cg) continue;
      for (const ch of cg.children) delete ch.userData._curveBase;
    }
  };
  return entry;
}

let _curveFrame = 0;
export function updateAllPanelCurves(ctx) {
  if (!_curvedPanels.size || !ctx || !ctx.camera) return;
  if (++_curveFrame % 6 !== 0) return;
  ctx.camera.getWorldPosition(_cpCam);
  for (const e of _curvedPanels) {
    const g = e.group;
    if (!g.visible || !g.parent) continue;
    let R = 0;
    if (e.radiusScale > 0) {
      g.getWorldPosition(_cpObj);
      const d = Math.max(0.55, _cpObj.distanceTo(_cpCam));
      const sc = Math.max(0.25, g.scale.x || 1);
      R = clamp((d * e.radiusScale) / sc, 0.72, 8.0);
    }
    if (e.lastR >= 0 && Math.abs(R - e.lastR) < 0.08) continue;
    e.lastR = R;
    for (const m of e.meshes) applyPlaneCurve(m, R);
    for (const cg of e.childGroups) {
      if (!cg) continue;
      const cgScale = Math.max(0.2, cg.scale.x || 1);
      for (const ch of cg.children) {
        if (!ch.userData._curveBase) {
          ch.userData._curveBase = { x: ch.position.x, y: ch.position.y, z: ch.position.z };
        }
        const b = ch.userData._curveBase;
        if (R <= 0) {
          ch.position.set(b.x, b.y, b.z);
          ch.rotation.y = 0;
        } else {
          const wx = b.x * cgScale;
          const theta = wx / R;
          ch.position.set((R * Math.sin(theta)) / cgScale, b.y, b.z + (R * (1 - Math.cos(theta))) / cgScale);
          ch.rotation.y = -theta;
        }
      }
    }
  }
}

export function makeWindow(ctx, { w, h, draw, onClose, ppm = 800, curved = true, dragTarget = null }) {
  const group = new THREE.Group();
  const bg = canvasPlane(w, h, (c, W, H, u) => {
    drawGlass(c, W, H, 3.2 * u);
    if (draw) draw(c, W, H, u);
  }, { ppm, segsX: curved ? 24 : 1 });
  ctx.gaze.add(bg); // blocks the pointer and gives the reticle a depth
  group.add(bg);
  const content = new THREE.Group();
  content.position.z = 0.006;
  group.add(content);
  const orn = makeOrnament(ctx, dragTarget || group, { y: -h / 2 - 0.05, onClose });
  group.add(orn);
  if (curved) {
    registerCurvedPanel(group, { meshes: [bg], childGroups: [content, orn] });
  }
  return {
    group, content, bg,
    redraw: () => bg.userData.redraw(),
  };
}

// Open/close animation for any group (scale + fade).
export class Presence {
  constructor(group) {
    this.group = group;
    this.v = 0;
    this.target = 0;
    setGroupOpacity(group, 0);
  }
  show() { this.target = 1; this.group.visible = true; }
  // shown and hidden in the same frame: never faded in, so just put it away
  hide() { this.target = 0; if (this.v === 0) this.group.visible = false; }
  get open() { return this.target === 1; }
  update(dt) {
    if (this.v === this.target) return;
    this.v = Math.abs(this.target - this.v) < 0.01 ? this.target : damp(this.v, this.target, 9, dt);
    const e = this.v;
    this.group.scale.setScalar(0.88 + 0.12 * e);
    setGroupOpacity(this.group, e);
  }
}

// ---------------------------------------------------------------------------
// Toast: short message that floats in the lower part of your view.
// ---------------------------------------------------------------------------
export class Toast {
  constructor(camera) {
    this.text = '';
    this.mesh = canvasPlane(0.9, 0.11, null, { ppm: 700 });
    this.mesh.position.set(0, -0.5, -2);
    this.mesh.renderOrder = 9998;
    this.mesh.material.depthTest = false;
    this.mesh.material.opacity = 0;
    camera.add(this.mesh);
    this.until = 0;
  }
  show(text, ms = 2200) {
    if (text !== this.text) {
      this.text = text;
      this.mesh.userData.redraw((c, W, H) => {
        c.font = font(600, H * 0.36);
        const tw = Math.min(W - 8, c.measureText(text).width + H * 0.9);
        const x = (W - tw) / 2;
        c.save();
        c.translate(x, 0);
        drawGlass(c, tw, H, H / 2, { alpha: 0.82 });
        c.restore();
        c.fillStyle = '#fff';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        fitText(c, text, 600, H * 0.36, tw - H * 0.6);
        c.fillText(text, W / 2, H / 2 + 1);
      });
    }
    this.until = performance.now() + ms;
  }
  update(dt) {
    const want = performance.now() < this.until ? 1 : 0;
    this.mesh.material.opacity = damp(this.mesh.material.opacity, want, 8, dt);
    this.mesh.visible = this.mesh.material.opacity > 0.01;
  }
}

// ---------------------------------------------------------------------------
// UI sounds (tiny synthesized clicks).
// ---------------------------------------------------------------------------
const _audCam = new THREE.Vector3();
const _audFwd = new THREE.Vector3();
const _audUp = new THREE.Vector3();
const _audObj = new THREE.Vector3();
const _audQ = new THREE.Quaternion();

export class Sound {
  constructor() { this.ac = null; this.spatials = []; }
  unlock() {
    try {
      if (!this.ac) {
        this.ac = new (window.AudioContext || window.webkitAudioContext)();
        // bus: everything audible (UI sounds + music) goes through here, to the speakers
        // and to `stream` so the live view can carry the sound too.
        this.bus = this.ac.createGain();
        this.bus.connect(this.ac.destination);
        if (this.ac.createMediaStreamDestination) {
          this.streamDest = this.ac.createMediaStreamDestination();
          this.bus.connect(this.streamDest);
        }
        this.out = this.ac.createGain();
        this.out.gain.value = 0.5;
        this.out.connect(this.bus);
        // iOS "interrupts" audio whenever the microphone starts or stops (JARVIS listening):
        // bring it back by itself instead of going silent / crackling.
        this.ac.onstatechange = () => {
          if (this.ac.state !== 'running' && this.ac.state !== 'closed') setTimeout(() => this.ac.resume().catch(() => {}), 250);
        };
      }
      if (this.ac.state !== 'running') this.ac.resume().catch(() => {});
    } catch (_) { /* no audio */ }
    return this.ac;
  }
  // Create a 3D HRTF spatial audio bus anchored to a Three.js panel/group in world space.
  createSpatialBus(targetGroup) {
    const ac = this.unlock();
    if (!ac || !ac.createPanner || !this.bus) return this.bus;
    try {
      const panner = ac.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 1.25;
      panner.maxDistance = 14;
      panner.rolloffFactor = 0.75;
      panner.connect(this.bus);
      this.spatials.push({ panner, target: targetGroup });
      return panner;
    } catch (_) {
      return this.bus;
    }
  }
  // Sync Web Audio AudioListener & all 3D spatial panners with the head camera every few frames.
  updateSpatial(camera) {
    if (!this.ac || !this.spatials.length || !camera || this.ac.state !== 'running') return;
    const L = this.ac.listener;
    if (!L) return;
    camera.getWorldPosition(_audCam);
    camera.getWorldQuaternion(_audQ);
    _audFwd.set(0, 0, -1).applyQuaternion(_audQ);
    _audUp.set(0, 1, 0).applyQuaternion(_audQ);
    const t = this.ac.currentTime;
    try {
      if (L.positionX) {
        L.positionX.setValueAtTime(_audCam.x, t);
        L.positionY.setValueAtTime(_audCam.y, t);
        L.positionZ.setValueAtTime(_audCam.z, t);
        L.forwardX.setValueAtTime(_audFwd.x, t);
        L.forwardY.setValueAtTime(_audFwd.y, t);
        L.forwardZ.setValueAtTime(_audFwd.z, t);
        L.upX.setValueAtTime(_audUp.x, t);
        L.upY.setValueAtTime(_audUp.y, t);
        L.upZ.setValueAtTime(_audUp.z, t);
      } else if (L.setPosition) {
        L.setPosition(_audCam.x, _audCam.y, _audCam.z);
        L.setOrientation(_audFwd.x, _audFwd.y, _audFwd.z, _audUp.x, _audUp.y, _audUp.z);
      }
      for (const s of this.spatials) {
        if (!s.target || !s.target.visible) continue;
        s.target.getWorldPosition(_audObj);
        if (s.panner.positionX) {
          s.panner.positionX.setValueAtTime(_audObj.x, t);
          s.panner.positionY.setValueAtTime(_audObj.y, t);
          s.panner.positionZ.setValueAtTime(_audObj.z, t);
        } else if (s.panner.setPosition) {
          s.panner.setPosition(_audObj.x, _audObj.y, _audObj.z);
        }
      }
    } catch (_) {}
  }
  get stream() { return this.streamDest ? this.streamDest.stream : null; }
  // Lower everything (music, UI sounds) while JARVIS talks, then bring it back smoothly.
  duck(on) {
    if (!this.bus) return;
    const t = this.ac.currentTime;
    this.bus.gain.cancelScheduledValues(t);
    this.bus.gain.setValueAtTime(this.bus.gain.value, t);
    this.bus.gain.linearRampToValueAtTime(on ? 0.25 : 1, t + (on ? 0.25 : 0.8));
  }
  blip(freq, dur, vol, type = 'sine', slide = 1) {
    const ac = this.ac;
    if (!ac) return;
    if (ac.state !== 'running') { ac.resume().catch(() => {}); return; }
    // Too many sounds at once (two hands sweeping over buttons) turn into a buzz: cap it.
    const now = performance.now();
    this.recent = (this.recent || []).filter((x) => now - x < 120);
    if (this.recent.length >= 3) return;
    this.recent.push(now);
    const t = ac.currentTime + 0.012; // a little ahead: starting "now" can click on mobile
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.setTargetAtTime(0.0001, t + 0.01, dur / 4);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + dur + 0.05);
    o.onended = () => { o.disconnect(); g.disconnect(); };
  }
  hover() {
    const now = performance.now();
    if (now - (this.lastHover || 0) < 90) return; // one tick per ~90 ms, however many pointers
    this.lastHover = now;
    this.blip(1800, 0.04, 0.025);
  }
  tick() { this.blip(900, 0.06, 0.06, 'triangle', 1.4); }
  click() { this.blip(1200, 0.09, 0.09, 'sine', 0.6); this.blip(2400, 0.05, 0.03); }
  whoosh() { this.blip(220, 0.5, 0.05, 'sine', 3); }
}
