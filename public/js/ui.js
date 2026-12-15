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

// The frosted-glass look used by every panel.
export function drawGlass(ctx, W, H, r, { tint = [30, 34, 48], alpha = 0.8, border = 0.22 } = {}) {
  roundRect(ctx, 1, 1, W - 2, H - 2, r);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, `rgba(${tint[0] + 22}, ${tint[1] + 24}, ${tint[2] + 30}, ${alpha})`);
  g.addColorStop(1, `rgba(${tint[0]}, ${tint[1]}, ${tint[2]}, ${alpha})`);
  ctx.fillStyle = g;
  ctx.fill();
  const sheen = ctx.createLinearGradient(0, 0, W, H);
  sheen.addColorStop(0, 'rgba(255,255,255,0.10)');
  sheen.addColorStop(0.45, 'rgba(255,255,255,0.02)');
  sheen.addColorStop(1, 'rgba(255,255,255,0.05)');
  ctx.fillStyle = sheen;
  ctx.fill();
  ctx.lineWidth = Math.max(2, W / 400);
  ctx.strokeStyle = `rgba(255,255,255,${border})`;
  ctx.stroke();
}

// Texture sharpness: max anisotropic filtering of this GPU (set once the renderer exists),
// and a global multiplier on panel resolution.
export const TEX = { aniso: 8, ppmScale: 1.5 };

// A flat plane whose texture is drawn with the 2D canvas API.
// draw(ctx, W, H, u): W/H in canvas pixels, u = canvas pixels per centimetre.
export function canvasPlane(w, h, draw, { ppm = 800, opacity = 1 } = {}) {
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
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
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
export function placeInFront(ctx, obj, dist, { y = null, yaw = 0, followPitch = 0.6 } = {}) {
  dist *= UI.dist;
  if (y !== null) y *= UI.dist;
  const f = ctx.headingDir();               // horizontal forward in world-group space
  const a = Math.atan2(f.x, f.z) + yaw;
  const pitch = ctx.headPitch();
  obj.position.set(Math.sin(a) * dist, y !== null ? y : clamp(Math.tan(pitch) * dist * followPitch, -0.6, 0.5), Math.cos(a) * dist);
  obj.rotation.set(0, a + Math.PI, 0);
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

// Snap tuning (radians). Only hands are magnetic: they shake; your head doesn't need it.
const SNAP = {
  hand: { grab: 0.06, hold: 0.1 },
  maxRadius: 0.2,          // only things smaller than this (m) are magnetic: buttons, icons, cards
  pull: 0.6,               // how far the ring is drawn to a locked button's centre (rest follows your hand)
  ease: 8,                 // how quickly the lock fades in / out (per second)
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
    this.usingHand = false;
    this.head = new Pointer('head', false);
    this.handPointers = [new Pointer('hand0', true), new Pointer('hand1', true)];
    this.pointers = [this.head, ...this.handPointers];
    for (const p of this.pointers) {
      p.reticle = makeReticle();
      p.reticle.visible = false;
      (camera.parent || camera).add(p.reticle);
    }
    this.handsOff = false;     // a game uses the hands: they stop being pointers
    this.hideReticles = false; // a game hides the pointer rings
    this.primary = this.head;  // the pointer that last acted (its hover/hit are exposed below)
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
    const p = hand ? this.pointerFor(hand) : this.primary;
    if (this.drag) {
      if (this.drag.pointer === p) this.endDrag();
      return; // the other hand pinching while carrying = resize (handled in update)
    }
    this.primary = p;
    const g = p.hovered && p.hovered.userData.gaze;
    if (g && g.onPress) { p.pressed = p.hovered; g.onPress(p.hit); return; }
    if (g && g.onSelect) {
      this.fire(p.hovered, p);
      if (this.drag) this.drag.byPinch = true;
    }
  }

  pinchUp(hand) {
    const p = hand ? this.pointerFor(hand) : this.primary;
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
    this.drag = { obj, pointer: p, dist: Math.max(0.8, _p.distanceTo(_o)), offsetY, still: 0, onDrop, scale0: null };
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
    if (selectable(p.hovered)) { this.fire(p.hovered, p); return true; }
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
  snapCandidates(list) {
    const out = [];
    for (const t of list) {
      const g = t.userData.gaze;
      if (!g.onSelect || g.noSnap || !t.geometry) continue;
      if (!t.geometry.boundingSphere) t.geometry.computeBoundingSphere();
      _s.copy(t.geometry.boundingSphere).applyMatrix4(t.matrixWorld);
      if (_s.radius > SNAP.maxRadius || _s.radius <= 0) continue;
      out.push({ t, c: _s.center.clone(), r: _s.radius });
    }
    return out;
  }

  // Choose what pointer p is on: locked target > direct button hit > nearest button in the
  // magnet zone > whatever the ray hits (for depth).
  pick(p, list, cands, dt) {
    this.ray.set(_o, p.dir);
    const hits = this.ray.intersectObjects(list, false);
    const direct = hits[0] || null;
    const magnetic = p.isHand;
    const tune = SNAP.hand;
    const angOf = (cd) => p.dir.angleTo(_v.copy(cd.c).sub(_o));
    const sizeOf = (cd) => Math.asin(Math.min(1, cd.r / Math.max(0.05, _v.copy(cd.c).sub(_o).length())));
    const inFront = (cd) => !direct || _v.copy(cd.c).sub(_o).length() <= direct.distance + 0.06;

    let target = null;
    let hit = null;
    let snapCd = null;
    // 1. keep the lock while we're still close
    if (magnetic && p.locked) {
      const cd = cands.find((x) => x.t === p.locked);
      const otherButton = direct && direct.object !== p.locked && selectable(direct.object);
      if (cd && !otherButton && inFront(cd) && angOf(cd) < sizeOf(cd) * 0.8 + tune.hold) { target = cd.t; snapCd = cd; }
    }
    // 2. pointing straight at a button
    if (!target && direct && selectable(direct.object)) { target = direct.object; hit = direct; }
    // 3. the magnet: nearest button whose edge is within reach
    if (magnetic && !target) {
      let best = Infinity;
      for (const cd of cands) {
        const gap = angOf(cd) - sizeOf(cd) * 0.7;
        if (gap < tune.grab && gap < best && inFront(cd)) { best = gap; snapCd = cd; }
      }
      if (snapCd) target = snapCd.t;
    }
    // 4. anything else (gives the reticle a depth)
    if (!target && direct) { target = direct.object; hit = direct; }

    if (target && !hit) {
      const directOnIt = hits.find((h) => h.object === target);
      hit = directOnIt || { object: target, distance: _v.copy(snapCd.c).sub(_o).length(), point: snapCd.c.clone(), uv: null };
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
    _p.copy(p.dir).lerp(p.pullC, SNAP.pull * p.pull * p.pull * (3 - 2 * p.pull)).normalize();
    p.aim.lerp(_p, Math.min(1, dt * (p.isHand ? 18 : 40))).normalize();
    return target;
  }

  update(dt) {
    const cam = this.camera;
    cam.getWorldPosition(_o);

    // Which pointers are live: tracked hands, otherwise your head.
    const hands = this.hand ? this.hand.list : [];
    this.usingHand = !this.handsOff && hands.some((h) => h.active);
    this.head.active = !this.usingHand;
    if (this.head.active) cam.getWorldDirection(this.head.dir);
    this.handPointers.forEach((p, i) => {
      const h = hands[i];
      const on = !this.handsOff && !!(h && h.active);
      if (!on && p.active) { p.hovered = null; p.locked = null; p.hit = null; }
      if (on && !p.active) p.aim.copy(h.dir);
      p.active = on;
      p.src = h || null;
      if (on) p.dir.copy(h.dir);
    });
    if (!this.primary.active) this.primary = this.pointers.find((p) => p.active) || this.head;
    for (const p of this.pointers) {
      if (!p.active) continue;
      p.turnSpeed = p.dir.angleTo(p.prevDir) / Math.max(dt, 1e-3);
      p.prevDir.copy(p.dir);
    }

    // Targets that can be pointed at this frame.
    const list = [];
    for (const t of this.targets) {
      const g = t.userData.gaze;
      if (!isShown(t)) continue;
      if (!g.hitOnly && t.material && t.material.opacity < 0.35) continue;
      if (g.enabled && !g.enabled()) continue;
      list.push(t);
    }
    const cands = this.snapCandidates(list);

    for (const p of this.pointers) {
      p.progress = 0;
      if (!p.active) continue;
      if (this.drag && this.drag.pointer === p) { this.updateDrag(p, dt); continue; }
      const target = this.pick(p, list, cands, dt);
      if (target !== p.hovered) {
        p.hovered = target;
        p.dwell = 0;
        p.fired = false;
        if (selectable(target)) this.sound.hover();
      }
      const g = target && target.userData.gaze;
      if (p.isHand) {
        p.progress = p.src ? p.src.pinch : 0;   // with a hand you pinch instead of waiting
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

  // Carrying a window: it follows the pointer, stays upright and faces you.
  updateDrag(p, dt) {
    const dr = this.drag;
    const obj = dr.obj;
    _p.copy(p.dir).multiplyScalar(dr.dist).add(_o);
    _p.y += dr.offsetY;
    obj.parent.worldToLocal(_p);
    obj.position.lerp(_p, Math.min(1, dt * 14));
    const camLocal = obj.parent.worldToLocal(_o.clone());
    obj.rotation.set(0, Math.atan2(camLocal.x - obj.position.x, camLocal.z - obj.position.z), 0);
    p.dist = damp(p.dist, dr.dist, 10, dt);
    p.hovered = null;
    if (dr.byPinch && p.isHand) {
      p.progress = 1;                 // held by the pinch: open your fingers to drop it
      // Two-hand resize: the other hand pinches too, then spread or close your hands.
      const other = this.handPointers.find((q) => q !== p && q.active && q.src && q.src.pinching);
      if (other) {
        const sep = p.dir.angleTo(other.dir);
        if (!dr.scale0) { dr.scale0 = { sep: Math.max(0.05, sep), s: obj.scale.x }; this.sound.tick(); }
        const s = clamp(dr.scale0.s * (sep / dr.scale0.sep), 0.45, 3);
        obj.scale.setScalar(damp(obj.scale.x, s, 16, dt));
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
      c.beginPath();
      c.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2);
      c.fillStyle = on ? accent : color || 'rgba(255,255,255,0.14)';
      c.fill();
      c.lineWidth = Math.max(1.5, W * 0.015);
      c.strokeStyle = on ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.22)';
      c.stroke();
      if (icon && drawIcon(c, icon, W / 2, H / 2, W * 0.5)) return;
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
export function makeOrnament(ctx, owner, { y, onClose, scale = 1 }) {
  const g = new THREE.Group();
  g.position.y = y;
  g.scale.setScalar(scale);
  const bar = makeButton(ctx, {
    w: 0.17, h: 0.03, grow: 0.15, lift: 0.005,
    draw: (c, W, H) => {
      roundRect(c, W * 0.1, H * 0.3, W * 0.8, H * 0.4, H * 0.2);
      c.fillStyle = 'rgba(255,255,255,0.75)';
      c.fill();
    },
    onSelect: () => ctx.gaze.startDrag(owner, { offsetY: -y * scale * (owner.scale.y || 1), onDrop: () => ctx.toast('Placed') }),
  });
  g.add(bar);
  if (onClose) {
    const close = closeButton(ctx, { onSelect: onClose });
    close.position.x = -0.14;
    g.add(close);
  }
  return g;
}

export function makeWindow(ctx, { w, h, draw, onClose, ppm = 800 }) {
  const group = new THREE.Group();
  const bg = canvasPlane(w, h, (c, W, H, u) => {
    drawGlass(c, W, H, 3.2 * u);
    if (draw) draw(c, W, H, u);
  }, { ppm });
  ctx.gaze.add(bg); // blocks the pointer and gives the reticle a depth
  group.add(bg);
  const content = new THREE.Group();
  content.position.z = 0.006;
  group.add(content);
  group.add(makeOrnament(ctx, group, { y: -h / 2 - 0.05, onClose }));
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
export class Sound {
  constructor() { this.ac = null; }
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
