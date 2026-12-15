// REPULSOR STRIKE: an armored-gauntlet shooter, played with both hands.
//  · Your hands become armored gauntlets (they sit right over your real hands in the room view).
//  · Close a fist to fire a repulsor blast where that fist points; keep it closed to keep firing.
//  · Lower your hands out of view and the armor dissolves away; raise them and it suits up again.
//  · Hovering drones come in waves and fire slow energy bolts at you: shoot them, or the bolts.
//  · Play in your room or in any world (the arena row on the start panel).
import * as THREE from 'three';
import { canvasPlane, makeButton, closeButton, placeInFront, Presence, drawGlass, roundRect, fitText, damp, clamp } from '../ui.js';
import { loadArc } from './arc.js';
import { loadFonts } from '../jarvis-hud.js';
import { HudFrame } from '../hud-frame.js';
import { WORLD_ARENAS } from '../arena3d.js';

const ORB = (w, px) => `${w} ${Math.round(px)}px Orbitron, "SF Mono", ui-monospace, monospace`;
const RAJ = (w, px) => `${w} ${Math.round(px)}px Rajdhani, -apple-system, "Segoe UI", sans-serif`;
const CYAN = '#6ff0ff';
const GOLD = '#ffd27a';
const RED = '#ff4b3a';
const BEST_KEY = 'neoview.repulsor.best';
// arena picker on the start panel: your real room, or one of the Walk worlds in 3D (you walk around
// in them by stepping on the spot; the drones come out of the middle of the map)
const ARENAS = [['room', 'Room'], ...WORLD_ARENAS.map((w) => [w.id, w.short])];
const ARENA_KEY = 'neoview.repulsor.arena';
const isWorld = (id) => !!id && id.startsWith('w-');

const PALM_M = 0.085;      // wrist → middle knuckle on a real hand (metres): gives the hand's depth
const SHOT_SPEED = 42;     // m/s
const REFIRE = 0.3;        // s between shots while a fist stays closed
const ASSIST = 0.14;       // rad: blasts curve onto a drone this close to where you aim
const LOCK_ON = 0.2;       // rad: a hand that points this close to a drone locks onto it
const HOMING = 9;          // how hard a locked blast turns onto its target (1/s)

const rand = (a, b) => a + Math.random() * (b - a);

// ---------------------------------------------------------------------------
// Effect textures: drawn placeholders right away, replaced by the generated art
// (assets/game/*.jpg, black = transparent with additive blending) once it loads.
// ---------------------------------------------------------------------------
const texCache = {};
const loader = new THREE.TextureLoader();
function fxTex(name, draw, size = 256, file = true) {
  if (texCache[name]) return texCache[name];
  const c = document.createElement('canvas');
  c.width = c.height = size;
  if (draw) draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  texCache[name] = t;
  if (file) loader.load(`assets/game/${name}.jpg`, (img) => { t.image = img.image; t.needsUpdate = true; }, undefined, () => {});
  return t;
}
const glow = (rgb) => (g, s) => {
  const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.18, `rgba(${rgb},0.9)`);
  gr.addColorStop(0.5, `rgba(${rgb},0.25)`);
  gr.addColorStop(1, 'rgba(0,0,0,1)');
  g.fillStyle = '#000';
  g.fillRect(0, 0, s, s);
  g.fillStyle = gr;
  g.fillRect(0, 0, s, s);
};
const ring = (rgb, w) => (g, s) => {
  g.fillStyle = '#000';
  g.fillRect(0, 0, s, s);
  g.strokeStyle = `rgb(${rgb})`;
  g.lineWidth = w * s;
  g.shadowColor = `rgb(${rgb})`;
  g.shadowBlur = s * 0.04;
  g.beginPath();
  g.arc(s / 2, s / 2, s * 0.4, 0, Math.PI * 2);
  g.stroke();
};
const TEX = {
  blast: () => fxTex('blast', glow('111,240,255')),
  enemy: () => fxTex('enemy', glow('255,70,40'), 256, false),
  fire: () => fxTex('fire', glow('255,170,70'), 256, false),
  emitter: () => fxTex('palm-emitter', glow('140,245,255')),
  explosion: () => fxTex('explosion', glow('255,140,40')),
  shock: () => fxTex('shockwave', ring('180,250,255', 0.02)),
  reticle: () => fxTex('reticle', (g, s) => { ring('111,240,255', 0.012)(g, s); g.fillStyle = '#bff'; g.fillRect(s / 2 - 3, s / 2 - 3, 6, 6); }),
  lock: () => fxTex('lock-on', (g, s) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, s, s);
    g.strokeStyle = '#ffb347';
    g.lineWidth = s * 0.025;
    const a = s * 0.18;
    const b = s * 0.32;
    for (const [x, y, dx, dy] of [[a, a, 1, 1], [s - a, a, -1, 1], [a, s - a, 1, -1], [s - a, s - a, -1, -1]]) {
      g.beginPath();
      g.moveTo(x, y + dy * (b - a));
      g.lineTo(x, y);
      g.lineTo(x + dx * (b - a), y);
      g.stroke();
    }
  }),
  beam: () => fxTex('beam', (g, s) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, s, s);
    const gr = g.createLinearGradient(0, 0, 0, s);
    gr.addColorStop(0.3, 'rgba(0,0,0,1)');
    gr.addColorStop(0.47, 'rgba(111,240,255,1)');
    gr.addColorStop(0.5, 'rgba(255,255,255,1)');
    gr.addColorStop(0.53, 'rgba(111,240,255,1)');
    gr.addColorStop(0.7, 'rgba(0,0,0,1)');
    g.fillStyle = gr;
    g.fillRect(0, 0, s, s);
    const fade = g.createLinearGradient(0, 0, s, 0);
    fade.addColorStop(0, 'rgba(0,0,0,1)');
    fade.addColorStop(0.25, 'rgba(0,0,0,0)');
    fade.addColorStop(0.9, 'rgba(0,0,0,0)');
    fade.addColorStop(1, 'rgba(0,0,0,1)');
    g.fillStyle = fade;
    g.fillRect(0, 0, s, s);
  }),
  visor: () => fxTex('visor-hud', null, 4),
};
const additive = (map, color = 0xffffff, opacity = 1) => new THREE.SpriteMaterial({
  map, color, opacity, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
});

// ---------------------------------------------------------------------------
// Sound: synthesised on the fly (no files): repulsor whine, explosions, enemy zaps.
// ---------------------------------------------------------------------------
function makeSfx(ctx) {
  const S = ctx.sound;
  let noise = null;
  const ready = () => { const a = S.unlock(); return a && a.state === 'running' && S.out ? a : null; };
  const noiseBuf = (a) => {
    if (noise) return noise;
    noise = a.createBuffer(1, a.sampleRate, a.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return noise;
  };
  const out = (a, pan = 0) => {
    const g = a.createGain();
    if (a.createStereoPanner) {
      const p = a.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      g.connect(p).connect(S.out);
    } else g.connect(S.out);
    return g;
  };
  const env = (g, t, peak, attack, len) => {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  };
  const tone = (a, g, type, f0, f1, t, len) => {
    const o = a.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + len);
    o.connect(g);
    o.start(t);
    o.stop(t + len + 0.05);
    return o;
  };
  const hiss = (a, filterType, f0, f1, q, t, len, dest) => {
    const n = a.createBufferSource();
    n.buffer = noiseBuf(a);
    const f = a.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + len);
    f.Q.value = q;
    n.connect(f).connect(dest);
    n.start(t, Math.random() * 0.5);
    n.stop(t + len + 0.05);
  };
  return {
    fire(pan) {
      const a = ready();
      if (!a) return;
      const t = a.currentTime + 0.005;
      const g = out(a, pan);
      env(g, t, 0.28, 0.012, 0.42);
      const lp = a.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3800, t);
      lp.frequency.exponentialRampToValueAtTime(500, t + 0.4);
      lp.connect(g);
      tone(a, lp, 'sawtooth', 420, 1900, t, 0.08);
      tone(a, lp, 'sawtooth', 1900, 240, t + 0.08, 0.32);
      const g2 = out(a, pan);
      env(g2, t, 0.35, 0.005, 0.3);
      hiss(a, 'bandpass', 4200, 700, 0.9, t, 0.3, g2);
    },
    boom(pan, big = false) {
      const a = ready();
      if (!a) return;
      const t = a.currentTime + 0.005;
      const len = big ? 1.6 : 1.1;
      const g = out(a, pan);
      env(g, t, big ? 0.9 : 0.6, 0.008, len);
      hiss(a, 'lowpass', 2400, 90, 0.7, t, len, g);
      const g2 = out(a, pan);
      env(g2, t, big ? 0.8 : 0.55, 0.005, len * 0.7);
      tone(a, g2, 'sine', 120, 32, t, len * 0.7);
    },
    zap(pan) {
      const a = ready();
      if (!a) return;
      const t = a.currentTime + 0.005;
      const g = out(a, pan);
      env(g, t, 0.12, 0.01, 0.35);
      tone(a, g, 'square', 640, 150, t, 0.33);
    },
    warn(pan) {
      const a = ready();
      if (!a) return;
      const t = a.currentTime + 0.005;
      for (const k of [0, 0.14]) { const g = out(a, pan); env(g, t + k, 0.06, 0.005, 0.09); tone(a, g, 'triangle', 1320, 1320, t + k, 0.09); }
    },
    hurt() {
      const a = ready();
      if (!a) return;
      const t = a.currentTime + 0.005;
      const g = out(a, 0);
      env(g, t, 0.8, 0.005, 0.6);
      hiss(a, 'lowpass', 900, 80, 1, t, 0.6, g);
      const g2 = out(a, 0);
      env(g2, t, 0.5, 0.005, 0.45);
      tone(a, g2, 'sine', 70, 38, t, 0.45);
    },
    power(up = true) {
      const a = ready();
      if (!a) return;
      const t = a.currentTime + 0.005;
      const g = out(a, 0);
      env(g, t, 0.08, 0.05, 0.55);
      tone(a, g, 'sine', up ? 180 : 900, up ? 980 : 160, t, 0.5);
    },
    beep(f = 880, len = 0.12) {
      const a = ready();
      if (!a) return;
      const t = a.currentTime + 0.005;
      const g = out(a, 0);
      env(g, t, 0.12, 0.005, len);
      tone(a, g, 'sine', f, f, t, len);
    },
  };
}

// ---------------------------------------------------------------------------
// Armor materials: clear-coated candy-red paint and brushed gold alloy over an armored
// undersuit, using photo textures (assets/game/armor-*.jpg: colour, normal and roughness).
// ---------------------------------------------------------------------------
const mapCache = {};
function armorMap(name, color = true, repeat = 1) {
  const key = `${name}|${repeat}`;
  if (mapCache[key]) return mapCache[key];
  const t = loader.load(`assets/game/${name}.jpg`, undefined, undefined, () => {});
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  mapCache[key] = t;
  return t;
}
function armorMaterials() {
  const nScale = new THREE.Vector2(0.9, 0.9);
  return {
    red: new THREE.MeshPhysicalMaterial({
      color: 0xffffff, map: armorMap('armor-red'), normalMap: armorMap('armor-normal', false), normalScale: nScale,
      roughnessMap: armorMap('armor-rough', false), roughness: 0.9, metalness: 0.55,
      clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.6,
    }),
    gold: new THREE.MeshPhysicalMaterial({
      color: 0xffffff, map: armorMap('armor-gold'), normalMap: armorMap('gold-normal', false), normalScale: nScale,
      roughness: 0.3, metalness: 1, clearcoat: 0.4, clearcoatRoughness: 0.15, envMapIntensity: 1.7,
    }),
    under: new THREE.MeshStandardMaterial({
      color: 0x8a8f99, map: armorMap('drone-hull', true, 2), normalMap: armorMap('drone-normal', false, 2),
      metalness: 0.85, roughness: 0.42, envMapIntensity: 1.2,
    }),
    glow: new THREE.MeshBasicMaterial({ color: 0xb8f8ff, toneMapped: false }),
  };
}

// Unit pieces, scaled into place every frame.
function lathe(profile, seg = 28) { return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg); }
function shieldShape() {
  // back-of-hand plate outline (unit size, centred): tapered toward the wrist, notched at the knuckles
  const s = new THREE.Shape();
  s.moveTo(-0.32, -0.5);
  s.lineTo(0.32, -0.5);
  s.lineTo(0.5, -0.12);
  s.lineTo(0.5, 0.34);
  s.lineTo(0.36, 0.5);
  s.lineTo(0.12, 0.44);
  s.lineTo(0, 0.5);
  s.lineTo(-0.12, 0.44);
  s.lineTo(-0.36, 0.5);
  s.lineTo(-0.5, 0.34);
  s.lineTo(-0.5, -0.12);
  s.closePath();
  return s;
}
function plateGeo(shape, depth, bevel) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 4 });
  g.translate(0, 0, -depth / 2);
  // planar UVs for the photo textures
  g.computeBoundingBox();
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) + 0.5, p.getY(i) + 0.5);
  return g;
}
const GEO = {
  // a finger segment: flexible undersuit tube + a curved armor shell over the back of it
  core: new THREE.CapsuleGeometry(0.5, 1, 4, 12),
  shell: new THREE.CylinderGeometry(0.5, 0.56, 1, 18, 1, true, -Math.PI * 0.62, Math.PI * 1.24),
  shellCap: new THREE.SphereGeometry(0.5, 18, 10, -Math.PI * 0.12, Math.PI * 1.24, 0, Math.PI / 2),
  ridge: new THREE.BoxGeometry(0.16, 1, 0.16),
  knuckle: new THREE.SphereGeometry(0.5, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2),
  guard: new THREE.CapsuleGeometry(0.5, 1, 4, 14),
  plate: plateGeo(shieldShape(), 0.12, 0.05),
  inset: plateGeo(shieldShape(), 0.08, 0.03),
  palm: new THREE.BoxGeometry(1, 1, 1, 2, 2, 1),
  ring: new THREE.TorusGeometry(0.5, 0.09, 10, 32),
  cuff: lathe([[0.47, -0.5], [0.53, -0.42], [0.55, -0.1], [0.5, -0.02], [0.5, 0.06], [0.55, 0.12], [0.55, 0.42], [0.49, 0.5]]),
  fore: lathe([[0.42, -0.5], [0.5, -0.42], [0.6, -0.2], [0.63, 0.05], [0.6, 0.3], [0.54, 0.46], [0.5, 0.5]]),
  foreShell: new THREE.CylinderGeometry(0.66, 0.6, 1, 24, 1, true, -Math.PI * 0.4, Math.PI * 0.8),
  band: new THREE.TorusGeometry(0.62, 0.05, 8, 40),
  vent: new THREE.BoxGeometry(0.08, 1, 0.04),
  elbow: new THREE.SphereGeometry(0.5, 20, 14),
};
// Finger bones [from, to, radius as a share of the palm length]
const BONES = [
  [1, 2, 0.16], [2, 3, 0.145], [3, 4, 0.13],
  [5, 6, 0.13], [6, 7, 0.12], [7, 8, 0.11],
  [9, 10, 0.135], [10, 11, 0.125], [11, 12, 0.115],
  [13, 14, 0.127], [14, 15, 0.117], [15, 16, 0.107],
  [17, 18, 0.115], [18, 19, 0.105], [19, 20, 0.097],
];
const TIPS = new Set([2, 5, 8, 11, 14]); // bone indices that end at a fingertip
const KNUCKLES = [5, 9, 13, 17];

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _f0 = new THREE.Vector3();
const _f1 = new THREE.Vector3();

// ---------------------------------------------------------------------------
// A gauntlet that follows one tracked hand (lives in camera space).
// ---------------------------------------------------------------------------
class Gauntlet {
  constructor(game, hand) {
    this.game = game;
    this.hand = hand;
    this.group = new THREE.Group();
    this.group.visible = false;
    game.ctx.camera.add(this.group);
    this.mats = armorMaterials();
    this.list = Object.values(this.mats);
    const mesh = (geo, mat) => { const o = new THREE.Mesh(geo, mat); o.frustumCulled = false; this.group.add(o); return o; };
    const M = this.mats;
    this.segs = BONES.map((b, i) => ({
      core: mesh(GEO.core, M.under),
      shell: mesh(GEO.shell, i % 3 === 0 ? M.red : M.red),
      cap: TIPS.has(i) ? mesh(GEO.shellCap, M.red) : null,
      ridge: mesh(GEO.ridge, M.gold),
    }));
    this.knuckles = KNUCKLES.map(() => mesh(GEO.knuckle, M.red));
    this.guard = mesh(GEO.guard, M.gold);
    this.plate = mesh(GEO.plate, M.red);
    this.inset = mesh(GEO.inset, M.gold);
    this.palm = mesh(GEO.palm, M.under);
    this.ring = mesh(GEO.ring, M.gold);
    this.cuff = mesh(GEO.cuff, M.gold);
    this.fore = mesh(GEO.fore, M.red);
    this.foreShell = mesh(GEO.foreShell, M.red);
    this.bands = [mesh(GEO.band, M.gold), mesh(GEO.band, M.gold)];
    this.vents = [mesh(GEO.vent, M.glow), mesh(GEO.vent, M.glow)];
    this.elbowJ = mesh(GEO.elbow, M.gold);
    this.upper = mesh(GEO.fore, M.red);
    this.side = 0;
    this.shoulder = new THREE.Vector3();
    this.upRef = new THREE.Vector3();
    this.elbow = new THREE.Vector3();
    this.tmpA = new THREE.Vector3();
    this.tmpB = new THREE.Vector3();
    this.tmpC = new THREE.Vector3();
    this.qBand = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    for (const m of [M.red, M.gold]) m.side = THREE.DoubleSide;
    // palm emitter + muzzle flash (sprites face you)
    this.emit = new THREE.Sprite(additive(TEX.emitter(), 0xffffff, 0.9));
    this.flash = new THREE.Sprite(additive(TEX.blast(), 0xbff8ff, 0));
    for (const s of [this.emit, this.flash]) { s.renderOrder = 20; this.group.add(s); }
    this.P = Array.from({ length: 21 }, () => new THREE.Vector3());
    this.smooth = null;
    this.depth = 0.42;
    this.backSign = 1;     // which side of the hand is its back (armor plate side)
    this.vis = 0;          // 0 gone … 1 fully suited
    this.suit = 0;         // materialise glow (cyan) after appearing
    this.kick = 0;         // recoil
    this.wasFist = false;
    this.lastShot = 0;
    this.knuckle = new THREE.Vector3();  // fist centre (camera space)
    this.palmC = new THREE.Vector3();
  }

  // Landmarks → camera-space points. Depth comes from how big your palm looks.
  track(dt) {
    const h = this.hand;
    const hands = this.game.ctx.hands;
    if (!h.active || !h.pts) return false;
    const { tanHalfV, aspect } = hands.cam;
    if (!this.smooth) { this.smooth = h.pts.map((q) => [q[0], q[1], q[2] || 0]); }
    const k = Math.min(1, dt * 30);
    for (let i = 0; i < 21; i++) {
      const s = this.smooth[i];
      const q = h.pts[i];
      s[0] += (q[0] - s[0]) * k;
      s[1] += (q[1] - s[1]) * k;
      s[2] += ((q[2] || 0) - s[2]) * k;
    }
    const D = clamp(PALM_M / Math.max(0.02, h.palm * 2 * tanHalfV), 0.22, 0.8);
    this.depth = damp(this.depth, D, 10, dt);
    const zk = 2 * tanHalfV * aspect;
    for (let i = 0; i < 21; i++) {
      const s = this.smooth[i];
      hands.toLocal(s[0], s[1], this.P[i]);
      this.P[i].multiplyScalar(this.depth * Math.max(0.5, 1 + s[2] * zk));
    }
    return true;
  }

  // Orient a unit piece: its Y axis along a → b, its Z axis toward `back`.
  frame(mesh, a, b, back, r, lenK = 1, at = 0.5) {
    _y.subVectors(b, a);
    const len = _y.length();
    _y.multiplyScalar(1 / Math.max(1e-6, len));
    _x.crossVectors(_y, back).normalize();
    _z.crossVectors(_x, _y).normalize();
    _m.makeBasis(_x, _y, _z);
    mesh.quaternion.setFromRotationMatrix(_m);
    mesh.position.copy(a).addScaledVector(_y, len * at);
    mesh.scale.set(r * 2, len * lenK, r * 2);
    return len;
  }

  update(dt, t) {
    const h = this.hand;
    const tracked = this.track(dt);
    // gone when tracking is lost or the hand drops to the bottom edge ("hands down")
    const want = tracked && h.palmPt.y < 0.9 ? 1 : 0;
    const before = this.vis;
    this.vis = want ? Math.min(1, this.vis + dt * 3.2) : Math.max(0, this.vis - dt * 2.4);
    if (before < 0.05 && this.vis >= 0.05 && want) { this.suit = 1; this.game.sfx.power(true); }
    if (before > 0.3 && this.vis <= 0.3 && !want) this.game.sfx.power(false);
    this.suit = Math.max(0, this.suit - dt * 1.4);
    this.group.visible = this.vis > 0.01 && !!this.smooth;
    if (!this.group.visible) { if (!tracked) this.smooth = null; this.wasFist = false; return; }

    const P = this.P;
    const L = P[0].distanceTo(P[9]);
    // hand frame: across the knuckles (x), wrist → middle knuckle (y), back of the hand (z)
    const hx = _a.subVectors(P[17], P[5]).normalize();
    const hy = _b.subVectors(P[9], P[0]).normalize();
    const hz = _c.crossVectors(hx, hy).normalize();
    // The armor goes on the back of the hand. Mostly that faces you (you aim away from yourself),
    // so pick the side that looks toward the eye, with some hysteresis so it doesn't flicker.
    this.palmC.set(0, 0, 0).add(P[0]).add(P[5]).add(P[9]).add(P[17]).multiplyScalar(0.25);
    const facing = hz.dot(_v.copy(this.palmC).negate().normalize());
    if (facing * this.backSign < -0.35) this.backSign = -this.backSign;
    hz.multiplyScalar(this.backSign);
    hx.multiplyScalar(this.backSign); // keep the frame right-handed
    hy.crossVectors(hz, hx).normalize();
    const back = _w.copy(hz);

    // fingers: undersuit + armored shell on the back of every segment, gold ridge, tip caps
    BONES.forEach(([a, b, r], i) => {
      const s = this.segs[i];
      const R = r * L;
      // the back of a bent segment still points "outward": cross of the knuckle axis and the bone
      _f0.subVectors(P[b], P[a]).normalize();
      _f1.crossVectors(hx, _f0);
      if (_f1.lengthSq() < 1e-4) _f1.copy(back);
      const segBack = _f1.normalize();
      const len = this.frame(s.core, P[a], P[b], segBack, R * 0.78, 1);
      s.core.scale.y = Math.max(0.001, len - R * 1.4);
      this.frame(s.shell, P[a], P[b], segBack, R * 1.05, 0.9, 0.5);
      s.shell.position.addScaledVector(segBack, R * 0.12);
      this.frame(s.ridge, P[a], P[b], segBack, R * 0.4, 0.7, 0.5);
      s.ridge.position.addScaledVector(segBack, R * 1.12);
      s.ridge.scale.z = R * 0.25;
      if (s.cap) {
        this.frame(s.cap, P[a], P[b], segBack, R * 1.05, 1, 1);
        s.cap.scale.y = R * 1.15;
        s.cap.position.copy(P[b]).addScaledVector(_y.subVectors(P[b], P[a]).normalize(), -R * 0.05).addScaledVector(segBack, R * 0.12);
      }
    });
    _m.makeBasis(hx, hy, hz);
    _q.setFromRotationMatrix(_m);
    KNUCKLES.forEach((i, k) => {
      const m = this.knuckles[k];
      m.position.copy(P[i]).addScaledVector(back, L * 0.07);
      m.quaternion.copy(_q).multiply(new THREE.Quaternion().setFromAxisAngle(_x.set(1, 0, 0), Math.PI / 2));
      m.scale.set(L * 0.27, L * 0.2, L * 0.27);
    });
    // knuckle guard across the knuckles
    this.frame(this.guard, P[5], P[17], back, L * 0.085, 0.85, 0.5);
    this.guard.position.addScaledVector(back, L * 0.16).addScaledVector(hy, -L * 0.1);

    // back-of-hand plate (red) with a gold inset, palm undersuit, repulsor ring in the palm
    const width = P[5].distanceTo(P[17]) * 1.3;
    this.plate.quaternion.copy(_q);
    this.plate.position.copy(this.palmC).addScaledVector(back, L * 0.15).addScaledVector(hy, -L * 0.04);
    this.plate.scale.set(width, L * 0.98, L * 1.1);
    this.inset.quaternion.copy(_q);
    this.inset.position.copy(this.plate.position).addScaledVector(back, L * 0.09);
    this.inset.scale.set(width * 0.55, L * 0.58, L * 0.9);
    this.palm.quaternion.copy(_q);
    this.palm.position.copy(this.palmC);
    this.palm.scale.set(width * 0.92, L * 0.95, L * 0.3);
    this.ring.quaternion.copy(_q);
    this.ring.position.copy(this.palmC).addScaledVector(back, -L * 0.17);
    this.ring.scale.setScalar(L * 0.42);
    this.knuckle.set(0, 0, 0).add(P[5]).add(P[9]).add(P[13]).add(P[17]).multiplyScalar(0.25);

    // Arm: from the wrist back to your shoulder at the side of your view, so the arms come in from
    // the sides and reach forward (left hand → left shoulder, right hand → right shoulder).
    if (!this.side || P[0].x * this.side < -0.05) this.side = P[0].x < 0 ? -1 : 1;
    const S = this.shoulder.set(this.side * 0.21, -0.3, 0.06);
    const w0 = P[0];
    const f = _v.subVectors(S, w0).normalize();
    f.addScaledVector(_f0.subVectors(P[0], P[9]).normalize(), 0.2).normalize(); // a little wrist bend
    const up = this.upRef.set(0, 1, 0);       // plates and vents sit on top of the arm
    if (Math.abs(f.dot(up)) > 0.9) up.copy(back);
    const along = (k, out) => out.copy(w0).addScaledVector(f, L * k);
    const A = this.tmpA;
    const B = this.tmpB;
    this.frame(this.cuff, along(-0.05, A), along(0.55, B), up, L * 0.47);
    this.frame(this.fore, along(0.5, A), along(3.4, B), up, L * 0.5);
    this.frame(this.foreShell, along(0.9, A), along(2.9, B), up, L * 0.5);
    this.bands.forEach((bnd, k) => {
      this.frame(bnd, along(k ? 2.95 : 0.62, A), along(k ? 3.05 : 0.72, B), up, L * 0.5);
      bnd.scale.set(L * (k ? 1 : 0.98), L * 0.98, L * 1.6);
      bnd.quaternion.multiply(this.qBand);
    });
    _x.crossVectors(f, up).normalize();
    const sideV = this.tmpC.copy(_x);
    this.vents.forEach((vt, k) => {
      this.frame(vt, along(1.25, A), along(2.4, B), up, L * 0.5, 1, 0.5);
      vt.position.addScaledVector(sideV, (k ? 1 : -1) * L * 0.6).addScaledVector(up, L * 0.08);
      vt.scale.set(L * 0.7, vt.scale.y, L * 0.7);
    });
    // elbow + upper arm up to the shoulder (mostly off the side of your view)
    const E = along(3.45, this.elbow);
    this.elbowJ.position.copy(E);
    this.elbowJ.scale.setScalar(L * 1.15);
    const toS = E.distanceTo(S);
    this.upper.visible = toS > L * 0.8;
    if (this.upper.visible) this.frame(this.upper, E, S, up, L * 0.58, 1, 0.5);

    // recoil + emitter glow
    this.kick = Math.max(0, this.kick - dt * 6);
    this.group.position.copy(this.knuckle).normalize().multiplyScalar(-0.03 * this.kick);
    const charge = h.fist ? 1 : 0;
    this.emit.position.copy(this.palmC).addScaledVector(back, -L * 0.2);
    this.emit.scale.setScalar(L * (0.6 + 0.35 * charge + 0.8 * this.kick + 0.05 * Math.sin(t * 9)));
    this.emit.material.opacity = this.vis * (0.7 + 0.3 * charge);
    this.flash.position.copy(this.knuckle);
    this.flash.scale.setScalar(L * 2.6 * this.kick);
    this.flash.material.opacity = this.kick * this.vis;

    // fade + materialise shimmer (transparent only while fading, so the layered plates sort correctly)
    const glowAmt = Math.max(this.suit, 1 - this.vis) * 1.6;
    const fading = this.vis < 0.999;
    for (const m of [this.mats.red, this.mats.gold, this.mats.under]) {
      if (m.transparent !== fading) { m.transparent = fading; m.needsUpdate = true; }
      m.opacity = this.vis;
      m.emissive.setRGB(0.2 * glowAmt, 0.85 * glowAmt, glowAmt);
    }
    this.mats.glow.transparent = fading;
    this.mats.glow.opacity = this.vis;
    this.mats.glow.color.setRGB(0.55 + 0.45 * charge + 0.3 * Math.sin(t * 4) * 0.2, 0.95, 1);
  }

  // Fist edge → fire; held fist → keep firing.
  trigger(t) {
    const h = this.hand;
    const fist = h.active && h.fist && this.vis > 0.6;
    let fire = false;
    if (fist && !this.wasFist) fire = true;
    else if (fist && t - this.lastShot > REFIRE) fire = true;
    this.wasFist = fist;
    if (fire) { this.lastShot = t; this.kick = 1; }
    return fire;
  }
}

// ---------------------------------------------------------------------------
// Drones
// ---------------------------------------------------------------------------
const DRONE_GEO = {
  body: new THREE.SphereGeometry(0.32, 24, 16),
  cap: new THREE.SphereGeometry(0.335, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2.6),
  ring: new THREE.TorusGeometry(0.5, 0.035, 8, 48),
  ringGlow: new THREE.TorusGeometry(0.5, 0.014, 6, 48),
  eye: new THREE.SphereGeometry(0.075, 16, 12),
  gun: new THREE.CylinderGeometry(0.06, 0.085, 0.34, 12),
};
const DRONE_MAT = {
  ring: new THREE.MeshStandardMaterial({ color: 0x3c424d, metalness: 0.9, roughness: 0.3 }),
  gun: new THREE.MeshStandardMaterial({ color: 0x15171c, metalness: 0.8, roughness: 0.4 }),
  ringGlow: new THREE.MeshBasicMaterial({ color: 0xff7a2a }),
};

function buildDrone(heavy) {
  const g = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ color: heavy ? 0xd06068 : 0xaab0ba, map: armorMap('drone-hull'), normalMap: armorMap('drone-normal', false), metalness: 0.85, roughness: 0.38, emissive: 0x000000 });
  const cap = new THREE.MeshStandardMaterial({ color: heavy ? 0xe07078 : 0xc8ced8, map: armorMap('drone-hull', true, 2), normalMap: armorMap('drone-normal', false, 2), metalness: 0.9, roughness: 0.3, emissive: 0x000000 });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a });
  const b = new THREE.Mesh(DRONE_GEO.body, body);
  b.scale.set(1, 0.62, 1);
  const c = new THREE.Mesh(DRONE_GEO.cap, cap);
  c.position.y = 0.02;
  c.scale.set(1, 0.7, 1);
  const spin = new THREE.Group();
  const r = new THREE.Mesh(DRONE_GEO.ring, DRONE_MAT.ring);
  const rg = new THREE.Mesh(DRONE_GEO.ringGlow, DRONE_MAT.ringGlow);
  r.rotation.x = rg.rotation.x = Math.PI / 2;
  spin.add(r, rg);
  const eye = new THREE.Mesh(DRONE_GEO.eye, eyeMat);
  eye.position.set(0, 0, 0.29);
  const eyeGlow = new THREE.Sprite(additive(TEX.enemy(), 0xffffff, 0.9));
  eyeGlow.position.copy(eye.position);
  eyeGlow.scale.setScalar(0.35);
  const thrust = new THREE.Sprite(additive(TEX.fire(), 0xffffff, 0.7));
  thrust.position.set(0, -0.28, 0);
  thrust.scale.setScalar(0.45);
  g.add(b, c, spin, eye, eyeGlow, thrust);
  for (const s of [-1, 1]) {
    const gun = new THREE.Mesh(DRONE_GEO.gun, DRONE_MAT.gun);
    gun.rotation.x = Math.PI / 2;
    gun.position.set(s * 0.36, -0.08, 0.08);
    g.add(gun);
  }
  if (heavy) g.scale.setScalar(1.55);
  return { group: g, spin, eyeGlow, thrust, mats: [body, cap, eyeMat] };
}

// ---------------------------------------------------------------------------
export function createRepulsor(ctx) {
  const sfx = makeSfx(ctx);
  const arena = new THREE.Group();     // drones, shots and effects (scene space: you are at the origin)
  arena.visible = false;
  ctx.scene.add(arena);
  const game = { ctx, sfx };
  const gauntlets = ctx.hands.list.map((h) => new Gauntlet(game, h));

  let open = false;
  let state = 'menu';                  // menu | countdown | play | paused | over
  let score = 0;
  let best = Number(localStorage.getItem(BEST_KEY) || 0);
  let wave = 0;
  let shield = 100;
  let combo = 1;
  let comboT = 0;
  let lastHit = -10;
  let toSpawn = 0;
  let spawnT = 0;
  let spawned = 0;
  let waveBreak = 0;
  let countT = 0;
  let baseYaw = 0;
  let hurtFlash = 0;
  let message = '';
  let messageT = 0;
  let kills = 0;
  let twoFist = 0;
  let twoPalm = 0;
  let envTex = null;
  let prevEnv = null;
  let prevWorld = 'forest';            // the environment you had before the game (put back on close)
  let prevImm = 0;
  let handsWere = true;
  const shift = new THREE.Vector3();
  const hubPos = new THREE.Vector3();
  // the 3D world you're playing in (null in your room or while it loads)
  const roam = () => {
    const e = ctx.env.built[ctx.env.currentId];
    return ctx.immersion.target > 0 && e && e.roam && e.roam.ready ? e.roam : null;
  };
  function hubScene(r, out) {
    const [hx, hz] = r.hub;
    return r.toScene(hx, r.groundAt(hx, hz) + 3, hz, out);
  }
  function pickArena(id) {
    if (id === 'room') ctx.immersion.set(0); else ctx.setEnvironment(id);
    try { localStorage.setItem(ARENA_KEY, id); } catch (_) { /* private mode */ }
    for (const ms of [80, 1400]) setTimeout(() => arenaBtns.forEach((x) => x.userData.redraw()), ms);
  }
  // walking moves the world: move everything of ours that lives in it the same way
  function shiftArena(v) {
    for (const d of drones) { d.pos.add(v); d.group.position.copy(d.pos); }
    for (const s of shots) { s.pos.add(v); s.prev.add(v); }
    for (const b of bolts) { b.pos.add(v); b.sprite.position.copy(b.pos); }
    for (const f of fx) f.s.position.add(v);
  }
  const drones = [];
  const shots = [];
  const bolts = [];
  const fx = [];

  // ---- HUD (head-locked, drawn last) ----
  const hud = new THREE.Group();
  hud.visible = false;
  ctx.camera.add(hud);
  const HUD_D = 1.2;
  const visor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    map: TEX.visor(), transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, opacity: 0.85,
  }));
  const hurt = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    map: (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      const g = c.getContext('2d');
      const gr = g.createRadialGradient(128, 128, 60, 128, 128, 182);
      gr.addColorStop(0, 'rgba(255,0,0,0)');
      gr.addColorStop(1, 'rgba(255,30,20,0.9)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 256, 256);
      return new THREE.CanvasTexture(c);
    })(),
    transparent: true, depthTest: false, depthWrite: false, opacity: 0,
  }));
  const hudText = canvasPlane(1.6, 0.9, null, { ppm: 700 });
  hudText.material.depthTest = false;
  for (const [o, r] of [[hurt, 990], [visor, 991], [hudText, 992]]) { o.renderOrder = r; o.position.z = -HUD_D; hud.add(o); }
  const arrows = Array.from({ length: 8 }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: (() => {
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        const g = c.getContext('2d');
        g.fillStyle = '#ffb347';
        g.shadowColor = '#ff7a2a';
        g.shadowBlur = 8;
        g.beginPath();
        g.moveTo(52, 32);
        g.lineTo(16, 12);
        g.lineTo(24, 32);
        g.lineTo(16, 52);
        g.closePath();
        g.fill();
        return new THREE.CanvasTexture(c);
      })(),
      transparent: true, depthTest: false, depthWrite: false,
    }));
    s.renderOrder = 993;
    s.scale.setScalar(0.06);
    s.visible = false;
    hud.add(s);
    return s;
  });
  let hudSig = '';
  // the same visor frame as the JARVIS HUD, with the suit status from this game (nothing real-time)
  const frame = new HudFrame(ctx, { mode: 'game', dist: 1.15 });

  function drawHud() {
    const sig = `${state}|${Math.ceil(shield)}|${score}|${combo}|${wave}|${drones.length + toSpawn}|${message}|${best}`;
    if (sig === hudSig) return;
    hudSig = sig;
    hudText.userData.redraw((c, W, H) => {
      const u = H / 100;
      c.textBaseline = 'middle';
      c.shadowColor = 'rgba(0,200,255,0.7)';
      c.shadowBlur = u * 0.8;
      if (state === 'play' || state === 'countdown') {
        // shield (left)
        const x0 = W * 0.16;
        const y0 = H * 0.8;
        c.fillStyle = CYAN;
        c.font = ORB(700, u * 2.4);
        c.fillText('SHIELD', x0, y0 - u * 3.4);
        roundRect(c, x0, y0 - u, W * 0.16, u * 2, u);
        c.fillStyle = 'rgba(111,240,255,0.15)';
        c.fill();
        const k = clamp(shield / 100, 0, 1);
        roundRect(c, x0, y0 - u, Math.max(u * 2, W * 0.16 * k), u * 2, u);
        c.fillStyle = k < 0.3 ? RED : k < 0.6 ? GOLD : CYAN;
        c.fill();
        c.font = ORB(600, u * 2.2);
        c.fillText(`${Math.ceil(shield)}%`, x0 + W * 0.165, y0);
        // score (right)
        c.textAlign = 'right';
        c.fillStyle = GOLD;
        c.font = ORB(800, u * 4);
        c.fillText(String(score).padStart(6, '0'), W * 0.84, y0 - u * 1.5);
        c.font = ORB(600, u * 2.2);
        c.fillStyle = combo > 1 ? '#ffffff' : 'rgba(255,210,122,0.7)';
        c.fillText(combo > 1 ? `COMBO ×${combo}` : 'SCORE', W * 0.84, y0 + u * 2.6);
        // wave (top)
        c.textAlign = 'center';
        c.fillStyle = CYAN;
        c.font = ORB(700, u * 2.3);
        if (wave) c.fillText(`WAVE ${wave} · ${drones.length + toSpawn} HOSTILE${drones.length + toSpawn === 1 ? '' : 'S'}`, W / 2, H * 0.16);
      }
      if (message) {
        c.textAlign = 'center';
        c.fillStyle = '#ffffff';
        c.shadowColor = 'rgba(255,120,40,0.9)';
        c.shadowBlur = u * 2;
        c.font = ORB(900, u * 8);
        const lines = message.split('\n');
        lines.forEach((l, i) => {
          if (i) c.font = ORB(600, u * 3);
          c.fillText(l, W / 2, H * 0.36 + i * u * 8);
        });
      }
    });
  }

  function sizeHud() {
    const halfH = HUD_D * Math.tan(THREE.MathUtils.degToRad(ctx.camera.fov) / 2);
    const halfW = halfH * (ctx.camera.aspect || 1);
    visor.scale.set(halfW * 2.04, halfH * 2.04, 1);
    hurt.scale.set(halfW * 2.1, halfH * 2.1, 1);
    hudText.scale.set((halfW * 2) / 1.6, (halfH * 2) / 0.9, 1);
    return { halfW, halfH };
  }

  // ---- reticles + lock-on (world) ----
  const reticles = gauntlets.map(() => { const s = new THREE.Sprite(additive(TEX.reticle(), 0xaaf6ff, 0.9)); s.renderOrder = 30; s.visible = false; arena.add(s); return s; });
  const locks = gauntlets.map(() => { const s = new THREE.Sprite(additive(TEX.lock(), 0xffb347, 1)); s.renderOrder = 31; s.visible = false; arena.add(s); return s; });

  // ---- start / pause / game-over panel ----
  const panel = new THREE.Group();
  panel.visible = false;
  ctx.world.add(panel);
  const presence = new Presence(panel);
  const PW = 0.92;
  const PH = 0.58;
  const bg = canvasPlane(PW, PH, null, { ppm: 1000 });
  ctx.gaze.add(bg);
  panel.add(bg);
  const pill = (w, h, label, onSelect, on = () => false, accent = '#ff5a3c') => makeButton(ctx, {
    w, h, onSelect, grow: 0.05, lift: 0.006, ppm: 1100,
    draw: (c, W, H) => {
      const active = on();
      const text = typeof label === 'function' ? label() : label;
      roundRect(c, 2, 2, W - 4, H - 4, H * 0.3);
      c.fillStyle = active ? accent : 'rgba(255,255,255,0.08)';
      c.fill();
      c.lineWidth = Math.max(1.5, H * 0.04);
      c.strokeStyle = active ? 'rgba(255,230,180,0.85)' : 'rgba(255,210,122,0.4)';
      c.stroke();
      c.fillStyle = '#fff';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = RAJ(700, fitText(c, text, 700, H * 0.46, W - H * 0.4));
      c.fillText(text, W / 2, H / 2 + H * 0.04);
    },
  });
  const arenaActive = (id) => (id === 'room' ? ctx.immersion.target === 0 : ctx.immersion.target > 0 && ctx.env.currentId === id);
  const arenaBtns = ARENAS.map(([id, name], i) => {
    const b = pill(0.112, 0.046, name, () => pickArena(id), () => arenaActive(id), '#c2412b');
    b.position.set((i - (ARENAS.length - 1) / 2) * 0.122, -0.075, 0.004);
    panel.add(b);
    return b;
  });
  const startBtn = pill(0.3, 0.075, () => (state === 'paused' ? 'RESUME' : state === 'over' ? 'PLAY AGAIN' : 'SUIT UP'), () => (state === 'paused' ? resume() : begin()), () => true);
  startBtn.position.set(0, -0.19, 0.004);
  const close = closeButton(ctx, { size: 0.05, onSelect: () => api.close() });
  close.position.set(PW / 2 - 0.045, PH / 2 - 0.045, 0.006);
  panel.add(startBtn, close);

  function drawPanel() {
    bg.userData.redraw((c, W, H, u) => {
      drawGlass(c, W, H, 3 * u, { tint: [26, 8, 10], alpha: 0.86, border: 0.3 });
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      const title = state === 'over' ? 'SUIT CRITICAL' : state === 'paused' ? 'PAUSED' : 'REPULSOR STRIKE';
      const gr = c.createLinearGradient(0, H * 0.06, 0, H * 0.2);
      gr.addColorStop(0, '#ffe6a8');
      gr.addColorStop(1, '#ff6a3c');
      c.fillStyle = gr;
      c.shadowColor = 'rgba(255,90,40,0.8)';
      c.shadowBlur = u * 1.2;
      let ts = H * 0.1;
      c.font = ORB(900, ts);
      while (c.measureText(title).width > W * 0.82 && ts > 10) { ts -= 2; c.font = ORB(900, ts); }
      c.fillText(title, W / 2, H * 0.13);
      c.shadowBlur = 0;
      c.fillStyle = 'rgba(255,235,210,0.85)';
      c.font = RAJ(600, H * 0.045);
      if (state === 'over') {
        c.fillText(`Score ${score.toLocaleString()} · Wave ${wave} · ${kills} drone${kills === 1 ? '' : 's'} down`, W / 2, H * 0.27);
        c.fillStyle = GOLD;
        c.fillText(score >= best && score > 0 ? 'NEW BEST' : `Best ${best.toLocaleString()}`, W / 2, H * 0.36);
      } else {
        const lines = [
          '✊  Close your fist to fire · hold it to keep firing',
          '✋  Hold both open palms to pause · lower your hands to power down',
        ];
        lines.forEach((l, i) => c.fillText(l, W / 2, H * (0.25 + i * 0.075)));
        c.fillStyle = GOLD;
        c.font = ORB(600, H * 0.034);
        c.fillText(state === 'paused' ? `Score ${score.toLocaleString()} · Wave ${wave}` : `BEST ${best.toLocaleString()}`, W / 2, H * 0.42);
      }
      c.fillStyle = 'rgba(255,210,122,0.75)';
      c.font = ORB(600, H * 0.028);
      c.fillText(isWorld(ctx.env.currentId) && ctx.immersion.target > 0 ? 'ARENA · STEP ON THE SPOT TO WALK' : 'ARENA', W / 2, H * 0.535);
      c.fillStyle = 'rgba(255,235,210,0.6)';
      c.font = RAJ(500, H * 0.036);
      c.fillText(twoFist > 0 ? `Hold… ${Math.round(twoFist / 0.8 * 100)}%` : 'or hold both fists closed to start', W / 2, H * 0.93);
    });
  }

  function showPanel() {
    placeInFront(ctx, panel, 1.3, { y: 0.02 });
    presence.show();
    drawPanel();
    startBtn.userData.redraw();
    arenaBtns.forEach((b) => b.userData.redraw());
    ctx.gaze.handsOff = false;
    ctx.gaze.hideReticles = false;
  }
  function hidePanel() {
    presence.hide();
    ctx.gaze.handsOff = true;    // fists fire, they don't click
    ctx.gaze.hideReticles = true;
  }

  // ---- game flow ----
  function clearArena() {
    for (const d of drones) { arena.remove(d.group); d.mats.forEach((m) => m.dispose()); }
    drones.length = 0;
    for (const gl of gauntlets) gl.lock = null;
    for (const b of bolts) arena.remove(b.sprite);
    bolts.length = 0;
  }
  function begin() {
    clearArena();
    score = 0;
    wave = 0;
    shield = 100;
    combo = 1;
    kills = 0;
    toSpawn = 0;
    hidePanel();
    state = 'countdown';
    countT = 3.2;
    ctx.sound.unlock();
    sfx.power(true);
  }
  function resume() { hidePanel(); state = 'play'; say('RESUME', 0.8); }
  function pause() { state = 'paused'; showPanel(); }
  function nextWave() {
    wave++;
    toSpawn = Math.min(16, 3 + wave * 2);
    spawned = 0;
    spawnT = 0.6;
    ctx.camera.getWorldDirection(_v);
    baseYaw = Math.atan2(_v.x, -_v.z);
    const r = roam();
    if (r) { hubScene(r, hubPos); if (Math.hypot(hubPos.x, hubPos.z) > 6) baseYaw = Math.atan2(hubPos.x, -hubPos.z); }
    say(`WAVE ${wave}`, 1.6);
    sfx.beep(660, 0.25);
  }
  function gameOver() {
    state = 'over';
    if (score > best) { best = score; try { localStorage.setItem(BEST_KEY, String(best)); } catch (_) { /* private mode */ } }
    say('', 0);
    sfx.boom(0, true);
    showPanel();
  }
  function say(text, secs) { message = text; messageT = secs; }

  // ---- drones ----
  function spawnDrone() {
    const heavy = wave >= 3 && spawned % 4 === 3;
    const d = buildDrone(heavy);
    d.heavy = heavy;
    d.hp = heavy ? 4 : 1;
    d.radius = heavy ? 0.75 : 0.5;
    d.az = baseYaw + rand(-1.1, 1.1);
    d.azVel = rand(0.12, 0.3) * (Math.random() < 0.5 ? -1 : 1);
    d.dist = rand(17, 21);
    d.home = rand(6.5, 10);
    d.h = rand(-0.4, 2.6);
    d.ph = rand(0, 6.28);
    d.cool = rand(2.5, 4.5);
    d.warn = 0;
    d.flash = 0;
    d.dive = rand(6, 11);
    d.pos = new THREE.Vector3(Math.sin(d.az) * d.dist, d.h + 3, -Math.cos(d.az) * d.dist);
    d.intro = 0;
    const r = roam();
    if (r) {
      // in a 3D world they rise out of the middle of the map and fly out to hunt you
      hubScene(r, d.pos).add(_v.set(rand(-1.5, 1.5), rand(-0.5, 1), rand(-1.5, 1.5)));
      d.intro = 2.4;
      addFx(TEX.shock(), d.pos, 0xffb070, 0.3, 3.5, 0.6);
      addFx(TEX.fire(), d.pos, 0xffffff, 0.4, 2, 0.5);
    }
    d.group.position.copy(d.pos);
    arena.add(d.group);
    drones.push(d);
    spawned++;
    toSpawn--;
  }

  const camPos = new THREE.Vector3();
  const camFwd = new THREE.Vector3();
  const tgt = new THREE.Vector3();

  function updateDrones(dt, t) {
    const speedUp = 1 + Math.min(1, wave * 0.08);
    for (const d of drones) {
      d.dive -= dt;
      if (d.dive < 0) { d.diving = !d.diving; d.dive = d.diving ? rand(2, 3) : rand(6, 10); }
      d.dist = damp(d.dist, d.diving ? 4.2 : d.home, d.diving ? 0.6 : 0.35, dt);
      d.az += d.azVel * dt * speedUp;
      if (Math.abs(d.az - baseYaw) > 1.3) d.azVel = -Math.sign(d.az - baseYaw) * Math.abs(d.azVel);
      const y = d.h + Math.sin(t * 1.3 + d.ph) * 0.45;
      tgt.set(Math.sin(d.az + Math.sin(t * 0.7 + d.ph) * 0.12) * d.dist, y, -Math.cos(d.az) * d.dist);
      d.intro = Math.max(0, d.intro - dt);
      d.pos.lerp(tgt, Math.min(1, dt * (d.intro > 0 ? 0.6 : 1.6)));
      d.group.position.copy(d.pos);
      d.group.lookAt(camPos.x, camPos.y, camPos.z);
      d.group.rotateZ(Math.sin(t * 2 + d.ph) * 0.15);
      d.spin.rotation.z += dt * 3;
      d.flash = Math.max(0, d.flash - dt * 5);
      d.mats[0].emissive.setScalar(d.flash);
      d.mats[1].emissive.setScalar(d.flash);
      // fire at you, only from in front of you and after a visible warning
      _v.subVectors(d.pos, camPos).normalize();
      const inView = _v.dot(camFwd) > 0.55;
      if (state === 'play') d.cool -= dt * speedUp;
      if (d.cool < 0 && inView && !d.warn && !d.intro && state === 'play') { d.warn = 0.75; sfx.warn(pan(d.pos)); }
      if (d.warn) {
        d.warn -= dt;
        d.eyeGlow.scale.setScalar(0.35 + 0.5 * Math.abs(Math.sin(t * 20)));
        if (d.warn <= 0) {
          d.warn = 0;
          d.cool = rand(3, 5.5) / (d.heavy ? 1.3 : 1);
          fireBolt(d);
        }
      } else d.eyeGlow.scale.setScalar(0.35);
      d.thrust.material.opacity = 0.5 + 0.3 * Math.sin(t * 30 + d.ph);
    }
  }

  function fireBolt(d) {
    const s = new THREE.Sprite(additive(TEX.enemy(), 0xffffff, 1));
    s.scale.setScalar(d.heavy ? 0.55 : 0.4);
    s.renderOrder = 25;
    const from = d.pos.clone().addScaledVector(_v.subVectors(camPos, d.pos).normalize(), d.radius);
    s.position.copy(from);
    arena.add(s);
    const speed = Math.min(7.5, 4.2 + wave * 0.28);
    bolts.push({ sprite: s, pos: from, vel: _v.subVectors(camPos, from).normalize().multiplyScalar(speed), r: d.heavy ? 0.32 : 0.25, life: 8 });
    sfx.zap(pan(from));
  }

  function updateBolts(dt, t) {
    for (let i = bolts.length - 1; i >= 0; i--) {
      const b = bolts[i];
      b.pos.addScaledVector(b.vel, dt);
      b.sprite.position.copy(b.pos);
      b.sprite.material.rotation = t * 6;
      b.life -= dt;
      const dist = b.pos.distanceTo(camPos);
      if (dist < 0.45) { removeBolt(i); playerHit(); continue; }
      if (b.life < 0) removeBolt(i);
    }
  }
  function removeBolt(i) { arena.remove(bolts[i].sprite); bolts[i].sprite.material.dispose(); bolts.splice(i, 1); }

  function playerHit() {
    shield = Math.max(0, shield - 16);
    lastHit = performance.now() / 1000;
    hurtFlash = 1;
    combo = 1;
    sfx.hurt();
    if (navigator.vibrate) navigator.vibrate(60);
    if (shield <= 0 && state === 'play') gameOver();
  }

  // ---- your shots ----
  function pan(p) {
    _w.subVectors(p, camPos).normalize();
    const right = _a.set(1, 0, 0).applyQuaternion(ctx.camera.quaternion);
    return clamp(_w.dot(right), -0.9, 0.9);
  }

  function fire(gl) {
    // from the fist, along the line from your eye through your fist
    ctx.camera.updateMatrixWorld();
    const origin = gl.knuckle.clone().applyMatrix4(ctx.camera.matrixWorld);
    const dir = origin.clone().sub(camPos).normalize();
    // locked: straight at the target (and the blast keeps homing on it).
    // Otherwise aim assist: the nearest drone (or bolt) close to that line.
    const target = gl.lock && drones.includes(gl.lock) ? gl.lock : null;
    let best = target ? target.pos : null;
    let bestA = ASSIST;
    if (!target) {
      for (const d of drones) { const a = dir.angleTo(_v.subVectors(d.pos, origin)); if (a < bestA) { bestA = a; best = d.pos; } }
      for (const b of bolts) { const a = dir.angleTo(_v.subVectors(b.pos, origin)); if (a < bestA * 0.8) { bestA = a; best = b.pos; } }
    }
    if (best) dir.subVectors(best, origin).normalize();
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      map: TEX.beam(), color: 0xcffaff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    beam.renderOrder = 26;
    beam.frustumCulled = false;
    const head = new THREE.Sprite(additive(TEX.blast(), 0xd8fbff, 1));
    head.scale.setScalar(0.3);
    head.renderOrder = 27;
    arena.add(beam, head);
    shots.push({ pos: origin.clone(), prev: origin.clone(), vel: dir.multiplyScalar(SHOT_SPEED), beam, head, life: 1.6, len: 0, target });
    // muzzle ring
    addFx(TEX.shock(), origin, 0xffffff, 0.05, 0.5, 0.25);
    sfx.fire(pan(origin));
  }

  function hitSphere(p0, p1, c, r) {
    _a.subVectors(p1, p0);
    const len2 = _a.lengthSq() || 1e-9;
    const k = clamp(_b.subVectors(c, p0).dot(_a) / len2, 0, 1);
    return _c.copy(p0).addScaledVector(_a, k).distanceToSquared(c) <= r * r;
  }

  const _m4 = new THREE.Matrix4();
  function updateShots(dt) {
    for (let i = shots.length - 1; i >= 0; i--) {
      const s = shots[i];
      s.prev.copy(s.pos);
      // a locked blast bends onto its drone, wherever it moves
      if (s.target && drones.includes(s.target)) {
        _a.subVectors(s.target.pos, s.pos).normalize().multiplyScalar(SHOT_SPEED);
        s.vel.lerp(_a, 1 - Math.exp(-HOMING * dt)).setLength(SHOT_SPEED);
      }
      s.pos.addScaledVector(s.vel, dt);
      s.life -= dt;
      s.len = Math.min(1.6, s.len + SHOT_SPEED * dt);
      let hit = false;
      for (let j = drones.length - 1; j >= 0 && !hit; j--) {
        const d = drones[j];
        if (hitSphere(s.prev, s.pos, d.pos, d.radius)) { hit = true; damageDrone(j, s.pos); }
      }
      for (let j = bolts.length - 1; j >= 0 && !hit; j--) {
        if (hitSphere(s.prev, s.pos, bolts[j].pos, bolts[j].r + 0.1)) {
          hit = true;
          addFx(TEX.explosion(), bolts[j].pos, 0xffffff, 0.2, 1.1, 0.35);
          sfx.boom(pan(bolts[j].pos));
          removeBolt(j);
          addScore(25);
        }
      }
      if (hit || s.life < 0) { removeShot(i); continue; }
      // beam: a ribbon along the flight line, turned to face you
      const axis = _a.copy(s.vel).normalize();
      const toCam = _b.subVectors(camPos, s.pos);
      const side = _c.crossVectors(axis, toCam).normalize();
      const normal = _w.crossVectors(axis, side).normalize();
      _m4.makeBasis(axis, side, normal);
      s.beam.quaternion.setFromRotationMatrix(_m4);
      s.beam.position.copy(s.pos).addScaledVector(axis, -s.len / 2);
      s.beam.scale.set(s.len, 0.16, 1);
      s.head.position.copy(s.pos);
    }
  }
  function removeShot(i) {
    const s = shots[i];
    arena.remove(s.beam, s.head);
    s.beam.geometry.dispose();
    s.beam.material.dispose();
    s.head.material.dispose();
    shots.splice(i, 1);
  }

  function addScore(n) { score += n * combo; }
  function damageDrone(j, at) {
    const d = drones[j];
    d.hp--;
    d.flash = 1;
    addFx(TEX.fire(), at, 0xffffff, 0.1, 0.9, 0.2);
    if (d.hp > 0) { sfx.beep(240, 0.08); return; }
    // destroyed
    const big = d.heavy;
    addFx(TEX.explosion(), d.pos, 0xffffff, 0.4, big ? 4.2 : 3, 0.75);
    addFx(TEX.shock(), d.pos, 0xffffff, 0.3, big ? 6 : 4.2, 0.5);
    for (let k = 0; k < (big ? 14 : 9); k++) {
      const v = new THREE.Vector3(rand(-1, 1), rand(-0.3, 1.2), rand(-1, 1)).normalize().multiplyScalar(rand(3, 7));
      addFx(TEX.fire(), d.pos, 0xffffff, 0.14, 0.1, rand(0.6, 1.1), v);
    }
    sfx.boom(pan(d.pos), big);
    arena.remove(d.group);
    d.mats.forEach((m) => m.dispose());
    drones.splice(j, 1);
    const now = performance.now() / 1000;
    combo = now - comboT < 3 ? Math.min(5, combo + 1) : 1;
    comboT = now;
    kills++;
    addScore(big ? 300 : 100);
  }

  // short-lived sprites: explosions, rings, sparks
  function addFx(tex, at, color, s0, s1, life, vel = null) {
    const s = new THREE.Sprite(additive(tex, color, 1));
    s.position.copy(at);
    s.scale.setScalar(s0);
    s.renderOrder = 28;
    arena.add(s);
    fx.push({ s, s0, s1, life, t: 0, vel, rot: rand(-2, 2) });
  }
  function updateFx(dt) {
    for (let i = fx.length - 1; i >= 0; i--) {
      const f = fx[i];
      f.t += dt;
      const k = f.t / f.life;
      if (k >= 1) { arena.remove(f.s); f.s.material.dispose(); fx.splice(i, 1); continue; }
      const e = 1 - (1 - k) ** 3;
      f.s.scale.setScalar(f.s0 + (f.s1 - f.s0) * e);
      f.s.material.opacity = (1 - k) ** 1.5;
      f.s.material.rotation += f.rot * dt;
      if (f.vel) { f.vel.y -= 6 * dt; f.s.position.addScaledVector(f.vel, dt); }
    }
  }

  // ---- reticles: where each fist is aiming, with a lock-on when assist will catch a drone ----
  function updateAim(dt = 1 / 60) {
    gauntlets.forEach((gl, i) => {
      const r = reticles[i];
      const l = locks[i];
      const show = gl.vis > 0.6 && (state === 'play' || state === 'countdown');
      r.visible = show;
      l.visible = false;
      // the lock holds until this hand leaves view or its drone is destroyed
      if (gl.lock && (gl.vis < 0.35 || !drones.includes(gl.lock) || state === 'paused')) gl.lock = null;
      if (!show) return;
      const origin = _a.copy(gl.knuckle).applyMatrix4(ctx.camera.matrixWorld);
      const dir = _b.subVectors(origin, camPos).normalize();
      r.position.copy(camPos).addScaledVector(dir, 8);
      r.scale.setScalar(0.55);
      if (!gl.lock && state === 'play') {
        let best = null;
        let bestA = LOCK_ON;
        for (const d of drones) { const a = dir.angleTo(_v.subVectors(d.pos, origin)); if (a < bestA) { bestA = a; best = d; } }
        if (best) { gl.lock = best; gl.lockT = 0; sfx.beep(i ? 1320 : 1180, 0.07); }
      }
      if (gl.lock) {
        const d = gl.lock;
        gl.lockT = (gl.lockT || 0) + dt;
        // closes in from wide to tight as it locks, then keeps turning
        const k = Math.min(1, gl.lockT / 0.18);
        l.visible = true;
        l.position.copy(d.pos);
        l.scale.setScalar(d.radius * (3.2 + (1 - k) * 4));
        l.material.opacity = 0.35 + 0.65 * k;
        l.material.color.setHex(k < 1 ? 0xffd27a : 0xff6a3c);
        l.material.rotation += 0.05;
        // the reticle snaps onto the locked drone
        r.position.copy(d.pos);
        r.scale.setScalar(d.radius * 2.2);
      }
    });
  }

  // off-screen drones: arrows at the edge of your view
  function updateArrows(halfW, halfH) {
    const inv = _q.copy(ctx.camera.quaternion).invert();
    let n = 0;
    for (const d of drones) {
      if (n >= arrows.length) break;
      const v = _v.subVectors(d.pos, camPos).applyQuaternion(inv);
      const onScreen = v.z < 0 && Math.abs(v.x / -v.z) < (halfW / HUD_D) * 0.9 && Math.abs(v.y / -v.z) < (halfH / HUD_D) * 0.9;
      if (onScreen) continue;
      const ang = Math.atan2(v.y, v.x);
      const a = arrows[n++];
      a.visible = true;
      a.position.set(Math.cos(ang) * halfW * 0.82, Math.sin(ang) * halfH * 0.78, -HUD_D + 0.01);
      a.material.rotation = ang;
    }
    for (let i = n; i < arrows.length; i++) arrows[i].visible = false;
  }

  // ---- both-hand gestures: two fists = start, two open palms = pause ----
  function gestures(dt) {
    const hs = ctx.hands.list;
    const bothFist = hs.every((h) => h.active && h.fist);
    const bothPalm = hs.every((h) => h.active && h.pose === 'OPEN_PALM');
    if ((state === 'menu' || state === 'over' || state === 'paused') && bothFist) {
      twoFist += dt;
      if (twoFist >= 0.8) { twoFist = 0; if (state === 'paused') resume(); else begin(); }
      drawPanel();
    } else if (twoFist) { twoFist = 0; if (state !== 'play') drawPanel(); }
    if (state === 'play' && bothPalm) {
      twoPalm += dt;
      if (twoPalm > 1.1) { twoPalm = 0; pause(); }
    } else twoPalm = 0;
  }

  async function studio() {
    try {
      const lib = await loadArc();
      if (!envTex) envTex = lib.studioEnvironment(ctx.renderer);
      if (open) { prevEnv = ctx.scene.environment; ctx.scene.environment = envTex; }
    } catch (_) { /* plain lighting is fine */ }
  }

  // Voice control (JARVIS passes the phrase straight here while the game is open).
  const ARENA_WORDS = [['room', /room|passthrough|real world/], ['w-courtyard', /courtyard|palace|castle|sponza/], ['w-forest', /forest|woods/],
    ['w-beach', /beach|sea|ocean/], ['w-meadow', /meadow|lake|field|grass/]];
  function voiceCmd(t, run) {
    if (/^(start|begin|play|go|suit up|let'?s go|fight)( the)?( game| mission| wave| fight)?$/.test(t)) {
      if (run) { if (state === 'paused') resume(); else if (state !== 'play' && state !== 'countdown') begin(); }
      return state === 'paused' ? 'Resuming.' : 'Suiting up.';
    }
    if (/^(restart|start over|new game|play again|reset)( the game)?$/.test(t)) { if (run) begin(); return 'Starting over.'; }
    if (/^(pause|hold on|wait|time ?out|freeze)( the)?( game)?$/.test(t)) { if (run && (state === 'play' || state === 'countdown')) pause(); return 'Paused.'; }
    if (/^(resume|continue|unpause|carry on|keep going)( the)?( game)?$/.test(t)) { if (run && state === 'paused') resume(); return 'Resuming.'; }
    const am = /(?:arena|play in|switch to|go to|take me to|change (?:the )?(?:arena|background|world) to)\s+(?:the |my )?(.+)$/.exec(t) || /^(.+?) arena$/.exec(t);
    if (am) {
      for (const [id, re] of ARENA_WORDS) {
        if (!re.test(am[1])) continue;
        if (run) pickArena(id);
        return 'Arena changed.';
      }
    }
    if (/score|how am i doing|what wave|status/.test(t)) return `Score ${score.toLocaleString()}, wave ${wave}, shields at ${Math.round(shield)} percent.`;
    return null;
  }

  const api = {
    voiceMatch: (t) => voiceCmd(t, false),
    voice: (t) => voiceCmd(t, true),
    voiceState: () => ({ game: 'repulsor', state, score, wave, shield: Math.round(shield) }),
    get isOpen() { return open; },
    get state() { return state; },
    get stats() { return { state, score, wave, shield, drones: drones.length, shots: shots.length, bolts: bolts.length, hands: gauntlets.map((g) => +g.vis.toFixed(2)), locks: gauntlets.map((g) => (g.lock ? drones.indexOf(g.lock) : -1)), homing: shots.filter((s) => s.target).length }; },
    get dronePos() { return drones.map((d) => d.pos.toArray()); },
    open() {
      if (open) return;
      open = true;
      arena.visible = true;
      hud.visible = true;
      if (ctx.home.isOpen) ctx.home.close();
      // play in a 3D world (the last one you picked)
      prevWorld = ctx.env.currentId && !isWorld(ctx.env.currentId) && ctx.env.currentId !== 'ring' ? ctx.env.currentId
        : (!isWorld(ctx.settings.env) && ctx.settings.env !== 'ring' ? ctx.settings.env : 'forest');
      prevImm = ctx.immersion.target;
      let want = 'w-forest';
      try { want = localStorage.getItem(ARENA_KEY) || want; } catch (_) { /* private mode */ }
      if (!ARENAS.some(([id]) => id === want)) want = 'w-forest';
      pickArena(want);
      { const r0 = ctx.env.built[want]; if (r0 && r0.roam) r0.roam.take(shift); }
      ctx.hands.sendHz = 30;          // faster tracking while playing
      ctx.hands.hideSkeleton = true;  // the gauntlets are your hands now
      // the gauntlets need your hands: turn hand tracking on for the game (and back off after)
      handsWere = !!ctx.hands.enabled;
      if (!handsWere && ctx.setHands) ctx.setHands(true);
      state = 'menu';
      showPanel();
      loadFonts().then(() => { if (open) { hudSig = ''; drawPanel(); startBtn.userData.redraw(); arenaBtns.forEach((b) => b.userData.redraw()); } });
      studio();
      ctx.sound.whoosh();
    },
    close() {
      if (!open) return;
      open = false;
      presence.hide();
      clearArena();
      for (let i = shots.length - 1; i >= 0; i--) removeShot(i);
      for (const f of fx) { arena.remove(f.s); f.s.material.dispose(); }
      fx.length = 0;
      arena.visible = false;
      hud.visible = false;
      for (const g of gauntlets) g.group.visible = false;
      frame.hide();
      frame.update(0, 1);
      ctx.gaze.handsOff = false;
      ctx.gaze.hideReticles = false;
      ctx.hands.sendHz = 24;
      ctx.hands.hideSkeleton = false;
      if (!handsWere && ctx.setHands) ctx.setHands(false);
      if (envTex && ctx.scene.environment === envTex) ctx.scene.environment = prevEnv;
      // put your world back the way it was
      if (isWorld(ctx.env.currentId) || ctx.immersion.target !== prevImm) {
        if (prevImm > 0) ctx.setEnvironment(prevWorld);
        else { ctx.immersion.set(0); ctx.settings.env = prevWorld; ctx.saveSettings(); }
      }
      state = 'menu';
    },
    start() { if (!open) api.open(); begin(); },
    update(t, dt) {
      presence.update(dt);
      if (!open) return;
      ctx.camera.updateMatrixWorld();
      ctx.camera.getWorldPosition(camPos);
      ctx.camera.getWorldDirection(camFwd);
      const { halfW, halfH } = sizeHud();
      // walking in a 3D world: keep drones, blasts and bolts where they are in the map,
      // and keep the drones' patrol between you and the middle of the map
      const r = roam();
      if (r) {
        r.take(shift);
        if (shift.lengthSq() > 0) shiftArena(shift);
        hubScene(r, hubPos);
        if (Math.hypot(hubPos.x, hubPos.z) > 6) {
          const want = Math.atan2(hubPos.x, -hubPos.z);
          baseYaw += Math.atan2(Math.sin(want - baseYaw), Math.cos(want - baseYaw)) * Math.min(1, dt * 0.5);
        }
      }

      for (const g of gauntlets) {
        g.update(dt, t);
        if (state !== 'countdown' && g.trigger(t)) fire(g);
      }
      gestures(dt);

      if (state === 'countdown') {
        const before = Math.ceil(countT);
        countT -= dt;
        const now = Math.ceil(countT);
        if (now !== before && now > 0) sfx.beep(520, 0.12);
        message = countT > 0 ? String(now) : '';
        if (countT <= 0) { state = 'play'; sfx.beep(980, 0.3); nextWave(); }
      } else if (state === 'play') {
        if (toSpawn > 0 && drones.length < Math.min(8, 4 + Math.floor(wave / 2))) {
          spawnT -= dt;
          if (spawnT <= 0) { spawnDrone(); spawnT = rand(0.9, 1.6); }
        }
        if (!toSpawn && !drones.length) {
          if (!waveBreak) { waveBreak = 2.6; say(`WAVE ${wave} CLEARED\n+25 SHIELD`, 2.2); shield = Math.min(100, shield + 25); sfx.power(true); }
          waveBreak -= dt;
          if (waveBreak <= 0) { waveBreak = 0; nextWave(); }
        }
        // shields recharge slowly when you haven't been hit for a while
        if (performance.now() / 1000 - lastHit > 4) shield = Math.min(100, shield + dt * 2);
        if (performance.now() / 1000 - comboT > 3) combo = 1;
      }
      if (state === 'play' || state === 'countdown' || state === 'over' || state === 'menu') updateDrones(dt, t);
      if (state !== 'paused') { updateShots(dt); updateBolts(dt, t); }
      updateFx(dt);
      updateAim(dt);
      if (messageT > 0) { messageT -= dt; if (messageT <= 0 && state === 'play') message = ''; }
      hurtFlash = Math.max(0, hurtFlash - dt * 2.2);
      hurt.material.opacity = hurtFlash * 0.85;
      // a hit shakes your view of the arena
      arena.position.set(Math.sin(t * 70) * 0.04 * hurtFlash, Math.cos(t * 55) * 0.03 * hurtFlash, 0);
      const playing = state === 'play' || state === 'countdown';
      // the compact visor HUD (the big HUD frame is off for now)
      visor.visible = playing;
      frame.hide();
      frame.update(t, dt);
      if (playing) updateArrows(halfW, halfH); else arrows.forEach((a) => { a.visible = false; });
      drawHud();
    },
  };
  return api;
}
