// HEAVYWEIGHT: a boxing match against an AI opponent, fought with your own fists.
//  · Two modes: RING (a full arena: you stand in a boxing ring, your hands become gloves)
//    and REAL WORLD (the opponent squares up to you in your own room; you punch with your bare hands).
//  · RING: your arms are boxer's arms from the shoulders. Open a hand to aim (it locks his head or
//    body), close it into a fist and that arm throws. Close both together to cover up.
//  · REAL WORLD: snap your fist forward (jab / cross) or swing it across (hook). Aim at his
//    head or body. Head shots hurt more; he blocks head shots while his guard is up.
//  · He fights back: watch for the wind-up, then BLOCK (both hands up in front of your face) or
//    SLIP (turn or duck your head). Clean hits drain your health.
//  · 3 rounds. Three knockdowns end the fight. Get knocked down and raise both fists to get up.
//  · The opponent is a photographed boxer (assets/boxing/*.webp, made with Codex) animated between
//    poses; the arena textures are Codex photographs too. Everything else is built here.
import * as THREE from 'three';
import { canvasPlane, makeButton, closeButton, placeInFront, Presence, roundRect, damp, clamp } from '../ui.js';
import { loadArc } from './arc.js';

const EYE = 1.6;            // your eye height above the canvas (m): the floor is at y = -EYE
const PALM_M = 0.085;       // wrist → middle knuckle on a real hand (m): gives the hand's depth
const ROUNDS = 3;
const ROUND_LEN = 90;       // s
const REST_LEN = 9;         // s between rounds
const FOE_NAME = 'KANE';

// The opponent's pictures: 1024x1536, full body: head at 1.3 %, soles at 98.6 % of the height.
const FRAMES = ['guard', 'windup', 'jab', 'cross', 'hook', 'block', 'hithead', 'hitbody', 'down'];
const FIG_H = 1.86;                   // his height (m)
const IMG_H = FIG_H / 0.973;          // picture height in metres
const IMG_W = IMG_H * (1024 / 1536);
const SOLE = 0.986;
// where to hit him, in picture coordinates (u across, v down) on the guard pose
const ZONE = { head: { u: 0.495, v: 0.085, r: 0.058 }, body: { u0: 0.33, u1: 0.67, v0: 0.17, v1: 0.41 } };

const LEVELS = {
  easy: { name: 'Easy', dmg: 0.65, gap: [2.0, 3.2], wind: 0.62, block: 0.15, hp: 90, chain: 0, feint: 0.12 },
  normal: { name: 'Pro', dmg: 1, gap: [1.4, 2.4], wind: 0.5, block: 0.28, hp: 110, chain: 0.3, feint: 0.16 },
  hard: { name: 'Champion', dmg: 1.35, gap: [0.9, 1.7], wind: 0.4, block: 0.4, hp: 135, chain: 0.5, feint: 0.2 },
};
const PUNCHES = {
  jab: { dmg: 7, wind: 0.6, frame: 'jab' },
  cross: { dmg: 13, wind: 1, frame: 'cross' },
  hook: { dmg: 11, wind: 1, frame: 'hook' },
};
const BEST_KEY = 'neoview.boxing.record';
const COND = (w, px) => `${w} ${Math.round(px)}px "Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", "Helvetica Neue", sans-serif`;
const rand = (a, b) => a + Math.random() * (b - a);
const ease = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));
const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _e = new THREE.Euler();

// ---------------------------------------------------------------------------
// Textures
// ---------------------------------------------------------------------------
const loader = new THREE.TextureLoader();
const texCache = {};
function tex(file, { srgb = true, repeat = null, mip = true } = {}) {
  if (texCache[file]) return texCache[file];
  const t = loader.load(`assets/boxing/${file}`);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  if (!mip) { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; }
  t.anisotropy = 8;
  texCache[file] = t;
  return t;
}
// soft round blob (shadows, glows)
function blobTex(inner = 'rgba(0,0,0,0.6)', outer = 'rgba(0,0,0,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, inner);
  gr.addColorStop(1, outer);
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// The ring floor: the canvas photo tiled, with the light pool of the overhead rig baked in.
function ringFloorTex(onReady) {
  const c = document.createElement('canvas');
  c.width = c.height = 2048;
  const g = c.getContext('2d');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  const paint = (img) => {
    g.fillStyle = '#c9cfd6';
    g.fillRect(0, 0, 2048, 2048);
    if (img) for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) g.drawImage(img, x * 683, y * 683, 683, 683);
    // light pool: bright in the middle, falling off to the ropes and the apron
    const gr = g.createRadialGradient(1024, 1024, 200, 1024, 1024, 1250);
    gr.addColorStop(0, 'rgba(255,248,235,0)');
    gr.addColorStop(0.55, 'rgba(20,24,32,0.18)');
    gr.addColorStop(1, 'rgba(8,10,14,0.72)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 2048, 2048);
    t.needsUpdate = true;
    if (onReady) onReady();
  };
  paint(null);
  const img = new Image();
  img.onload = () => paint(img);
  img.src = 'assets/boxing/canvas.jpg';
  return t;
}

// ---------------------------------------------------------------------------
// Sound: punches, the bell and the crowd, all synthesised.
// ---------------------------------------------------------------------------
function makeSfx(ctx) {
  const S = ctx.sound;
  let noise = null;
  let crowd = null;
  const ready = () => { const a = S.unlock(); return a && a.state === 'running' && S.out ? a : null; };
  const noiseBuf = (a) => {
    if (noise) return noise;
    noise = a.createBuffer(1, a.sampleRate * 2, a.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return noise;
  };
  const out = (a, pan = 0, dest = S.out) => {
    const g = a.createGain();
    if (a.createStereoPanner) {
      const p = a.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      g.connect(p).connect(dest);
    } else g.connect(dest);
    return g;
  };
  const env = (g, t, peak, attack, len) => {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  };
  const tone = (a, dest, type, f0, f1, t, len) => {
    const o = a.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + len);
    o.connect(dest);
    o.start(t);
    o.stop(t + len + 0.05);
  };
  const hiss = (a, type, f0, f1, q, t, len, dest) => {
    const n = a.createBufferSource();
    n.buffer = noiseBuf(a);
    const f = a.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + len);
    f.Q.value = q;
    n.connect(f).connect(dest);
    n.start(t, Math.random());
    n.stop(t + len + 0.05);
  };
  return {
    // glove on body: a deep thump plus the slap of leather
    punch(power = 1, pan = 0, muffled = false) {
      const a = ready();
      if (!a) return;
      const t = a.currentTime + 0.004;
      const pv = rand(0.86, 1.16);
      const g = out(a, pan);
      env(g, t, (muffled ? 0.5 : 0.9) * (0.6 + 0.4 * power), 0.004, 0.32);
      tone(a, g, 'sine', (muffled ? 130 : 105) * pv, 42 * pv, t, 0.3);
      const g2 = out(a, pan);
      env(g2, t, (muffled ? 0.25 : 0.6) * (0.5 + 0.5 * power), 0.002, muffled ? 0.09 : 0.14);
      hiss(a, 'lowpass', (muffled ? 1400 : 3200) * rand(0.85, 1.2), 300, 0.8, t, 0.14, g2);
      if (!muffled) {
        const g3 = out(a, pan);
        env(g3, t, 0.22 * power, 0.001, 0.05);
        hiss(a, 'highpass', 2600, 1800, 0.7, t, 0.05, g3);
      }
    },
    // a punch cutting the air
    whiff(pan = 0) {
      const a = ready();
      if (!a) return;
      const t = a.currentTime + 0.004;
      const g = out(a, pan);
      env(g, t, 0.16, 0.04, 0.22);
      hiss(a, 'bandpass', 700, 2600, 2.2, t, 0.22, g);
    },
    // you get hit: heavier, closer, with a ring in the ears on big shots
    hurt(big) {
      const a = ready();
      if (!a) return;
      const t = a.currentTime + 0.004;
      const g = out(a, 0);
      env(g, t, 1, 0.003, 0.45);
      tone(a, g, 'sine', 90, 34, t, 0.42);
      const g2 = out(a, 0);
      env(g2, t, 0.7, 0.002, 0.2);
      hiss(a, 'lowpass', 2200, 200, 0.7, t, 0.2, g2);
      if (big) {
        const g3 = out(a, 0);
        env(g3, t + 0.05, 0.05, 0.05, 1.6);
        tone(a, g3, 'sine', 3600, 3500, t + 0.05, 1.6);
      }
    },
    // the bell: a few inharmonic partials ringing out
    bell(times = 1) {
      const a = ready();
      if (!a) return;
      for (let k = 0; k < times; k++) {
        const t = a.currentTime + 0.01 + k * 0.32;
        for (const [m, v, len] of [[1, 0.32, 2.4], [2.76, 0.16, 1.4], [5.4, 0.09, 0.8], [8.93, 0.05, 0.5]]) {
          const g = out(a, 0);
          env(g, t, v, 0.002, len);
          tone(a, g, 'sine', 820 * m, 820 * m * 0.998, t, len);
        }
      }
    },
    // the crowd: a constant murmur, with swells on big moments
    crowdOn() {
      const a = ready();
      if (!a || crowd) return;
      const master = a.createGain();
      master.gain.value = 0.0001;
      master.connect(S.out);
      const n = a.createBufferSource();
      n.buffer = noiseBuf(a);
      n.loop = true;
      const bp = a.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 520;
      bp.Q.value = 0.6;
      const lp = a.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1500;
      const wob = a.createGain();
      wob.gain.value = 0.7;
      const lfo = a.createOscillator();
      lfo.frequency.value = 0.23;
      const lfoG = a.createGain();
      lfoG.gain.value = 0.25;
      lfo.connect(lfoG).connect(wob.gain);
      n.connect(bp).connect(lp).connect(wob).connect(master);
      n.start();
      lfo.start();
      master.gain.setTargetAtTime(0.09, a.currentTime, 1.2);
      crowd = { master, n, lfo, a };
    },
    crowdOff() {
      if (!crowd) return;
      const c = crowd;
      crowd = null;
      c.master.gain.setTargetAtTime(0.0001, c.a.currentTime, 0.4);
      setTimeout(() => { try { c.n.stop(); c.lfo.stop(); c.master.disconnect(); } catch (_) { /* gone */ } }, 1800);
    },
    roar(k = 1) {
      if (!crowd) return;
      const g = crowd.master.gain;
      const t = crowd.a.currentTime;
      g.cancelScheduledValues(t);
      g.setValueAtTime(Math.max(0.0001, g.value), t);
      g.linearRampToValueAtTime(0.09 + 0.25 * k, t + 0.25);
      g.setTargetAtTime(0.09, t + 0.6 + k, 1.2);
    },
    beat() { // heartbeat when you're hurt
      const a = ready();
      if (!a) return;
      for (const d of [0, 0.22]) {
        const t = a.currentTime + 0.01 + d;
        const g = out(a, 0);
        env(g, t, d ? 0.35 : 0.5, 0.01, 0.2);
        tone(a, g, 'sine', 62, 40, t, 0.2);
      }
    },
  };
}

// The referee (and the ring announcer) through the phone's speech voice.
function callout(text, { rate = 1, pitch = 0.75 } = {}) {
  try {
    if (!window.speechSynthesis) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = rate;
    u.pitch = pitch;
    u.volume = 1;
    const v = speechSynthesis.getVoices().find((x) => /en[-_](US|GB)/i.test(x.lang) && /male|daniel|alex|fred|aaron|arthur/i.test(x.name));
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  } catch (_) { /* no voice */ }
}

// ---------------------------------------------------------------------------
// The arena (RING mode): ring, ropes, posts, lights and the crowd around you.
// Local frame: you stand at the origin facing -z; the canvas is at y = -EYE.
// ---------------------------------------------------------------------------
function buildArena(renderer) {
  const g = new THREE.Group();
  const F = -EYE;
  const RC = new THREE.Vector3(0, F, -0.55);   // ring centre
  const HALF = 2.9;                              // ropes: 5.8 m square
  const DROP = 1.15;                             // ring height above the arena floor
  const aniso = renderer.capabilities.getMaxAnisotropy();

  // canvas + apron
  const floorT = ringFloorTex();
  floorT.anisotropy = aniso;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry((HALF + 0.55) * 2, (HALF + 0.55) * 2), new THREE.MeshBasicMaterial({ map: floorT }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.copy(RC);
  g.add(floor);
  // skirt around the platform
  const skirtMat = new THREE.MeshStandardMaterial({ color: 0x14213d, roughness: 0.85 });
  for (let i = 0; i < 4; i++) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry((HALF + 0.55) * 2, DROP), skirtMat);
    const a = (i * Math.PI) / 2;
    s.position.set(RC.x + Math.sin(a) * (HALF + 0.55), F - DROP / 2, RC.z + Math.cos(a) * (HALF + 0.55));
    s.rotation.y = a;
    g.add(s);
  }
  // arena floor, lit by spill from the ring
  const af = new THREE.Mesh(new THREE.CircleGeometry(18, 48), new THREE.MeshBasicMaterial({ map: blobTex('rgba(40,36,34,1)', 'rgba(6,6,8,1)'), color: 0x9a9a9a }));
  af.rotation.x = -Math.PI / 2;
  af.position.set(RC.x, F - DROP, RC.z);
  g.add(af);

  // posts and turnbuckle pads: red corner, blue corner, two white neutral corners
  const postMat = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.9, roughness: 0.3 });
  const padCols = [0xb3161d, 0xe8e8e8, 0x173d9c, 0xe8e8e8];
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  corners.forEach(([sx, sz], i) => {
    const x = RC.x + sx * (HALF + 0.12);
    const z = RC.z + sz * (HALF + 0.12);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, DROP + 1.62, 16), postMat);
    post.position.set(x, F - DROP + (DROP + 1.62) / 2, z);
    g.add(post);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.3, 0.2, 1, 6, 1), new THREE.MeshStandardMaterial({ color: padCols[i], roughness: 0.45, metalness: 0 }));
    pad.position.set(x - sx * 0.04, F + 0.88, z - sz * 0.04);
    pad.rotation.y = Math.PI / 4;
    g.add(pad);
  });
  // ropes: four levels, taped white, the top one red
  const tapeT = tex('tape.jpg', { repeat: [12, 1] });
  tapeT.anisotropy = aniso;
  const ropeMat = new THREE.MeshStandardMaterial({ map: tapeT, color: 0xffffff, roughness: 0.38, metalness: 0 });
  const topMat = new THREE.MeshStandardMaterial({ map: tapeT, color: 0xc0262d, roughness: 0.4, metalness: 0 });
  [0.42, 0.78, 1.14, 1.5].forEach((h, k) => {
    for (let i = 0; i < 4; i++) {
      const [ax, az] = corners[i];
      const [bx, bz] = corners[(i + 1) % 4];
      const A = new THREE.Vector3(RC.x + ax * HALF, F + h, RC.z + az * HALF);
      const B = new THREE.Vector3(RC.x + bx * HALF, F + h, RC.z + bz * HALF);
      // a rope sags a little in the middle
      const mid = A.clone().add(B).multiplyScalar(0.5);
      mid.y -= 0.035;
      const curve = new THREE.QuadraticBezierCurve3(A, mid, B);
      const rope = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.024, 10, false), k === 3 ? topMat : ropeMat);
      g.add(rope);
    }
  });
  // spacer straps holding the ropes together, mid-side
  const strapMat = new THREE.MeshStandardMaterial({ color: 0x1b2a52, roughness: 0.7 });
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    for (const off of [-0.35, 0.35]) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.12, 0.012), strapMat);
      const along = off * HALF;
      const px = Math.sin(a) * HALF + Math.cos(a) * along;
      const pz = Math.cos(a) * HALF - Math.sin(a) * along;
      s.position.set(RC.x + px, F + 0.96, RC.z + pz);
      s.rotation.y = a;
      g.add(s);
    }
  }

  // the crowd: tiers of people all the way round, in the dark
  const crowdT = tex('crowd.jpg', { repeat: [5, 1] });
  crowdT.wrapT = THREE.ClampToEdgeWrapping;
  crowdT.anisotropy = aniso;
  const crowd = new THREE.Mesh(new THREE.CylinderGeometry(15, 11, 13, 72, 1, true), new THREE.MeshBasicMaterial({ map: crowdT, side: THREE.BackSide, color: 0xb8b0a8, fog: false }));
  crowd.position.set(RC.x, F - DROP + 6.5 - 0.3, RC.z);
  g.add(crowd);
  // camera flashes going off in the stands
  const flashT = blobTex('rgba(255,255,255,1)', 'rgba(255,255,255,0)');
  const flashes = Array.from({ length: 14 }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashT, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }));
    s.scale.setScalar(0.5);
    g.add(s);
    return { s, t: rand(0, 4) };
  });
  // ceiling: black, with the lighting rig over the ring
  const ceil = new THREE.Mesh(new THREE.CircleGeometry(16, 40), new THREE.MeshBasicMaterial({ color: 0x050507 }));
  ceil.rotation.x = Math.PI / 2;
  ceil.position.set(RC.x, F + 11.5, RC.z);
  g.add(ceil);
  const truss = new THREE.MeshStandardMaterial({ color: 0x222428, metalness: 0.7, roughness: 0.5 });
  const RIG = F + 5.6;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.22, 0.22), truss);
    bar.position.set(RC.x + Math.sin(a) * 2.6, RIG, RC.z + Math.cos(a) * 2.6);
    bar.rotation.y = a + Math.PI / 2;
    g.add(bar);
  }
  const glowT = blobTex('rgba(255,244,220,1)', 'rgba(255,230,190,0)');
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff6e8 });
  const coneMat = new THREE.MeshBasicMaterial({
    map: (() => {
      const c = document.createElement('canvas');
      c.width = 8; c.height = 256;
      const x = c.getContext('2d');
      const gr = x.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, 'rgba(255,240,215,0.22)');
      gr.addColorStop(1, 'rgba(255,240,215,0)');
      x.fillStyle = gr;
      x.fillRect(0, 0, 8, 256);
      return new THREE.CanvasTexture(c);
    })(),
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, opacity: 0.5,
  });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const x = RC.x + Math.sin(a) * 2.6;
    const z = RC.z + Math.cos(a) * 2.6;
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.25, 16), truss);
    lamp.position.set(x, RIG - 0.22, z);
    g.add(lamp);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.15, 20), lampMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(x, RIG - 0.35, z);
    g.add(lens);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowT, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.9 }));
    glow.position.set(x, RIG - 0.4, z);
    glow.scale.setScalar(1.3);
    g.add(glow);
    // haze: a faint beam down to the canvas
    const beamLen = RIG - F;
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 1.4, beamLen, 24, 1, true), coneMat);
    cone.position.set(x, F + beamLen / 2, z);
    cone.renderOrder = 5;
    g.add(cone);
  }
  // light for the 3D pieces (ropes, posts, gloves): from the rig above
  const key = new THREE.DirectionalLight(0xfff1de, 2.2);
  key.position.set(RC.x, F + 6, RC.z + 1.5);
  key.target.position.copy(RC);
  g.add(key, key.target);

  let ft = 0;
  return {
    group: g,
    update(dt) {
      ft += dt;
      for (const f of flashes) {
        f.t -= dt;
        if (f.t <= 0) {
          const a = rand(0, Math.PI * 2);
          const r = rand(12.5, 14);
          f.s.position.set(RC.x + Math.sin(a) * r, F - DROP + rand(1.5, 8), RC.z + Math.cos(a) * r);
          f.s.material.opacity = 1;
          f.s.scale.setScalar(rand(0.25, 0.6));
          f.t = rand(0.4, 3.5);
        }
        f.s.material.opacity = Math.max(0, f.s.material.opacity - dt * 9);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Your arm in RING mode: a leather glove on a taped wrist, the forearm and upper arm in a black
// compression sleeve, reaching back to your shoulder at the side of your view (like the gauntlets
// in Repulsor Strike). Lives in camera space. A punch drives the glove out to its target.
// ---------------------------------------------------------------------------
let leatherMats = null;
const G = { palm: new THREE.Vector3(), x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3(), t: new THREE.Vector3(), q: new THREE.Quaternion(), q2: new THREE.Quaternion(), m: new THREE.Matrix4() };
function gloveMaterials() {
  if (leatherMats) return leatherMats;
  const grain = tex('leather.jpg', { srgb: false, repeat: [2, 2] });
  const tint = tex('leather.jpg', { repeat: [3, 3] });
  const mk = (color, rep = 1) => new THREE.MeshPhysicalMaterial({
    // leather: a soft, broad sheen (not a mirror-like coat), grain you can see
    color, map: tint, roughness: 0.62, roughnessMap: grain, bumpMap: grain, bumpScale: 1.6 * rep,
    clearcoat: 0.12, clearcoatRoughness: 0.6, envMapIntensity: 0.35, sheen: 0.4, sheenRoughness: 0.6, sheenColor: new THREE.Color(0x6a2a2a),
  });
  const weave = tex('leather.jpg', { srgb: false, repeat: [6, 10] });
  leatherMats = {
    shell: mk(0xd0222c),
    cuff: mk(0xb81d26),
    white: new THREE.MeshStandardMaterial({ color: 0xdedbd2, roughness: 0.7, bumpMap: grain, bumpScale: 0.8, envMapIntensity: 0.35 }),
    strap: new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.85, bumpMap: grain, bumpScale: 1, envMapIntensity: 0.3 }),
    sleeve: new THREE.MeshStandardMaterial({ color: 0x2b2e36, roughness: 0.6, bumpMap: weave, bumpScale: 0.5, envMapIntensity: 0.4 }),
    wrap: new THREE.MeshStandardMaterial({ color: 0xe9e6de, roughness: 0.92, bumpMap: weave, bumpScale: 0.9, envMapIntensity: 0.3 }),
  };
  return leatherMats;
}
const UNIT_CYL = new THREE.CylinderGeometry(1, 1, 1, 18, 1, true);
const UNIT_TAPER = new THREE.CylinderGeometry(0.86, 1, 1, 18, 1, true);  // narrower at the top end (b)
const UNIT_BALL = new THREE.SphereGeometry(1, 18, 12);
const ARM = { upper: 0.3, fore: 0.29 };
const ease3 = (k) => 1 - (1 - k) ** 3;
class Glove {
  constructor(camera) {
    this.group = new THREE.Group();     // the arm (camera space)
    this.group.visible = false;
    camera.add(this.group);
    const M = gloveMaterials();
    const body = new THREE.Group();     // the glove itself
    this.body = body;
    this.group.add(body);
    const ell = (rx, ry, rz, mat, x, y, z, seg = 28) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, seg, Math.round(seg * 0.7)), mat);
      m.scale.set(rx, ry, rz);
      m.position.set(x, y, z);
      body.add(m);
      return m;
    };
    // Local frame: +y = toward the knuckles (the punching face), +z = back of the hand, x across.
    // A real glove's silhouette, turned on a lathe: narrow cuff, swelling over the hand into the
    // big padded fist, rounding off over the knuckles. Then flattened front-to-back.
    const lathe = (pts, mat, sz) => {
      // profiles are written top-down; the lathe wants them bottom-up (outward-facing surface)
      const geo = new THREE.LatheGeometry(pts.slice().reverse().map(([r, y]) => new THREE.Vector2(r, y)), 40);
      geo.scale(1, 1, sz);
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mat);
      body.add(m);
      return m;
    };
    lathe([[0.0001, 0.142], [0.022, 0.139], [0.043, 0.13], [0.058, 0.115], [0.068, 0.094], [0.072, 0.07], [0.071, 0.045],
      [0.067, 0.02], [0.061, -0.004], [0.055, -0.025], [0.051, -0.04]], M.shell, 0.82);
    lathe([[0.0515, -0.038], [0.05, -0.06], [0.049, -0.09], [0.05, -0.118], [0.052, -0.13], [0.0001, -0.131]], M.cuff, 0.86);
    const strap = lathe([[0.0532, -0.052], [0.0535, -0.06], [0.0535, -0.085], [0.0532, -0.093]], M.strap, 0.88);
    strap.material.side = THREE.DoubleSide;
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.051, 0.0045, 8, 40), M.white);
    band.scale.set(1, 0.86, 1);
    band.rotation.x = Math.PI / 2;
    band.position.y = -0.127;
    body.add(band);
    this.thumb = ell(0.022, 0.052, 0.026, M.shell, 0.06, 0.03, -0.018, 20);
    this.thumb.rotation.z = -0.18;
    const patch = ell(0.042, 0.04, 0.012, M.white, 0, 0.055, -0.052, 20);
    patch.rotation.x = 0.15;
    const pipe = new THREE.Mesh(new THREE.TorusGeometry(0.071, 0.0028, 6, 48, Math.PI), M.white);
    pipe.rotation.set(0, Math.PI / 2, 0);
    pipe.scale.set(0.82, 1, 1);   // follows the flattened shell (local x of the ring = the glove's z)
    pipe.position.y = 0.07;
    body.add(pipe);
    // the arm: taped wrist, sleeved forearm, elbow, upper arm
    const part = (geo, mat) => { const m = new THREE.Mesh(geo, mat); this.group.add(m); return m; };
    this.wrap = part(UNIT_CYL, M.wrap);
    this.fore = part(UNIT_TAPER, M.sleeve);
    this.elbowJ = part(UNIT_BALL, M.sleeve);
    this.upper = part(UNIT_TAPER, M.sleeve);
    this.pos = new THREE.Vector3();      // glove (camera space)
    this.quat = new THREE.Quaternion();
    this.track = new THREE.Vector3();    // where your real hand is
    this.trackQ = new THREE.Quaternion();
    this.S = new THREE.Vector3();
    this.E = new THREE.Vector3();
    this.W = new THREE.Vector3();
    this.vis = 0;
    this.backSign = 1;
    this.fresh = true;
    this.side = 0;
    this.punch = null;
    this.kick = 0;
  }
  // Orient a unit cylinder from a to b with radius r (top end slightly narrower when tapered).
  static frame(mesh, a, b, r) {
    G.t.subVectors(b, a);
    const len = Math.max(1e-4, G.t.length());
    G.q2.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, G.t.multiplyScalar(1 / len));
    mesh.quaternion.copy(G.q2);
    mesh.position.addVectors(a, b).multiplyScalar(0.5);
    mesh.scale.set(r, len, r);
  }
  // A punch: out to `target()` (camera space) in `out` s, a beat at full reach, then back.
  throw(target, onImpact, out = 0.1) { this.punch = { t: 0, out, hold: 0.07, back: 0.17, target, onImpact, landed: false, from: this.pos.clone() }; this.kick = 1; }
  get punching() { return !!this.punch; }
  update(dt, P, ok) {
    const active = ok || !!this.punch;
    this.vis = active ? Math.min(1, this.vis + dt * 8) : Math.max(0, this.vis - dt * 5);
    this.group.visible = this.vis > 0.02;
    if (!this.group.visible) { this.fresh = true; return; }
    if (ok) {
      const palm = G.palm.set(0, 0, 0).add(P[0]).add(P[5]).add(P[9]).add(P[17]).multiplyScalar(0.25);
      const hx = G.x.subVectors(P[17], P[5]).normalize();
      const hy = G.y.subVectors(P[9], P[0]).normalize();
      const hz = G.z.crossVectors(hx, hy).normalize();
      const facing = hz.dot(G.t.copy(palm).negate().normalize());
      if (facing * this.backSign < -0.3) this.backSign = -this.backSign;
      hz.multiplyScalar(this.backSign);
      hx.crossVectors(hy, hz).normalize();
      G.m.makeBasis(hx, hy, hz);
      G.q.setFromRotationMatrix(G.m);
      const thumbSide = Math.sign(G.t.subVectors(P[2], P[9]).dot(hx)) || 1;
      this.thumb.position.x = 0.06 * thumbSide;
      this.thumb.rotation.z = -0.18 * thumbSide;
      const target = palm.addScaledVector(hy, 0.025);
      if (this.fresh) { this.track.copy(target); this.trackQ.copy(G.q); this.pos.copy(target); this.quat.copy(G.q); this.fresh = false; }
      this.track.lerp(target, 1 - Math.exp(-26 * dt));
      this.trackQ.slerp(G.q, 1 - Math.exp(-18 * dt));
      // which shoulder: the side of your view the hand is on (sticky)
      if (!this.side || this.track.x * this.side < -0.08) this.side = this.track.x < 0 ? -1 : 1;
    }
    // punching: the glove flies out to the target, knuckles first, and comes back
    if (this.punch) {
      const p = this.punch;
      p.t += dt;
      const tgt = p.target();
      let k;
      if (p.t < p.out) k = ease3(p.t / p.out);
      else if (p.t < p.out + p.hold) k = 1;
      else k = 1 - ease3((p.t - p.out - p.hold) / p.back);
      if (!p.landed && p.t >= p.out) { p.landed = true; if (p.onImpact) p.onImpact(); }
      this.pos.copy(p.t < p.out ? p.from : this.track).lerp(tgt, Math.max(0, k));
      // knuckles toward the target, back of the glove up
      const dir = G.y.subVectors(tgt, this.track).normalize();
      const up = G.z.set(0, 1, 0).addScaledVector(dir, -dir.y).normalize();
      G.x.crossVectors(dir, up).normalize();
      G.m.makeBasis(G.x, dir, up);
      G.q.setFromRotationMatrix(G.m);
      this.quat.copy(this.trackQ).slerp(G.q, Math.max(0, k));
      if (p.t >= p.out + p.hold + p.back) this.punch = null;
    } else {
      this.pos.copy(this.track);
      this.quat.copy(this.trackQ);
    }
    this.body.position.copy(this.pos);
    this.body.quaternion.copy(this.quat);
    this.body.scale.setScalar(0.8 * (0.85 + 0.15 * this.vis));
    // the arm: wrist at the glove's cuff, elbow by two-bone IK, shoulder at the side of your view
    const side = this.side || 1;
    const S = this.S.set(side * 0.2, -0.4, 0.05);
    const W = this.W.set(0, -0.12, 0).applyQuaternion(this.quat).add(this.pos);
    const d = Math.min(ARM.upper + ARM.fore - 0.002, Math.max(0.05, W.distanceTo(S)));
    const dir = G.t.subVectors(W, S).normalize();
    const a = (ARM.upper * ARM.upper - ARM.fore * ARM.fore + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, ARM.upper * ARM.upper - a * a));
    // the elbow points down and out
    const pole = G.palm.set(side * 0.55, -1, 0.25).addScaledVector(dir, -G.x.set(side * 0.55, -1, 0.25).dot(dir)).normalize();
    const E = this.E.copy(S).addScaledVector(dir, a).addScaledVector(pole, h);
    // a fully stretched punch: the forearm reaches the glove even past arm's length
    Glove.frame(this.fore, E, W, 0.037);   // narrower at the wrist
    Glove.frame(this.upper, S, E, 0.045);  // narrower at the elbow
    this.elbowJ.position.copy(E);
    this.elbowJ.scale.setScalar(0.04);
    // tape wrap between the cuff and the sleeve
    const W2 = G.x.copy(W).addScaledVector(G.y.subVectors(E, W).normalize(), 0.05);
    Glove.frame(this.wrap, W, W2, 0.04);
    this.kick = Math.max(0, this.kick - dt * 5);
  }
}

// ---------------------------------------------------------------------------
export function createBoxing(ctx) {
  const sfx = makeSfx(ctx);
  const root = new THREE.Group();          // the fight, scene space: you are at the origin
  root.visible = false;
  ctx.scene.add(root);
  let arena = null;                         // built on first RING fight

  let open = false;
  let state = 'menu';   // menu | intro | fight | rest | pdown | fdown | over | paused
  let mode = localStorage.getItem('neoview.boxing.mode') || 'ring';
  let level = localStorage.getItem('neoview.boxing.level') || 'normal';
  let record = (() => { try { return JSON.parse(localStorage.getItem(BEST_KEY)) || { w: 0, l: 0 }; } catch (_) { return { w: 0, l: 0 }; } })();
  let round = 1;
  let clock = ROUND_LEN;
  let stateT = 0;
  let pausedFrom = null;
  let you = 100;
  let youShown = 100;
  let youLag = 100;
  let youDowns = 0;
  let result = '';
  let stats = null;
  let hurtK = 0;
  let shake = 0;
  let lastBeat = 0;
  let getUpT = 0;
  let twoFist = 0;
  let twoPalm = 0;
  let prevEnv = null;
  let prevImm = 0;
  let envTex = null;
  let prevSceneEnv = null;
  let stam = 100;          // your stamina: punches cost it, it comes back when you breathe
  let stamShown = 100;
  let stamUsedT = 0;
  let slowT = 0;           // knockdown slow motion
  let jolt = 0;            // the view kicks when a punch lands
  let combo = 0;
  let comboT = 0;
  const stamK = () => 0.55 + 0.45 * stam / 100;
  const spend = (n) => { stam = Math.max(0, stam - n); stamUsedT = performance.now() / 1000; };
  const camPos = new THREE.Vector3();
  const camFwd = new THREE.Vector3();
  const L = () => LEVELS[level];

  // ---- the opponent ----
  const frameTex = {};
  let framesReady = 0;
  function loadFrames() {
    for (const f of FRAMES) {
      if (frameTex[f]) continue;
      frameTex[f] = loader.load(`assets/boxing/boxer-${f}.webp`, () => { framesReady++; });
      frameTex[f].colorSpace = THREE.SRGBColorSpace;
      frameTex[f].generateMipmaps = false;           // shown at about 1:1
      frameTex[f].minFilter = THREE.LinearFilter;
    }
  }
  const foeGeo = new THREE.PlaneGeometry(IMG_W, IMG_H);
  foeGeo.translate(0, IMG_H * (0.5 - (1 - SOLE)), 0);   // pivot at his soles
  const mkFoeMat = () => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, alphaTest: 0.01 });
  const foeA = new THREE.Mesh(foeGeo, mkFoeMat());   // current pose
  const foeB = new THREE.Mesh(foeGeo, mkFoeMat());   // previous pose, fading out
  // sorted by distance with other see-through things (the menu panel in front of him draws over him)
  foeA.renderOrder = 0;
  foeB.renderOrder = -1;
  const foeG = new THREE.Group();
  foeG.add(foeB, foeA);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.6), new THREE.MeshBasicMaterial({ map: blobTex('rgba(0,0,0,0.55)'), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = 19;
  root.add(foeG, shadow);
  const spray = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex('spray.jpg'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }));
  spray.renderOrder = 25;
  root.add(spray);
  let sprayK = 0;

  const foe = {
    hp: 100, maxHp: 100, shown: 100, lag: 100, downs: 0,
    ang: 0, dist: 1.25, act: 'idle', t: 0, len: 0, next: 2, punch: null,
    frame: 'guard', fade: 1, hitDir: 0, flash: 0, lunge: 0, recoil: 0, fall: 0, hits: [], countN: 0,
    look: null, freeze: 0, hitHook: false,
  };
  function setFrame(f, force = false) {
    if (foe.frame === f && !force && foeA.material.map === frameTex[f]) return;
    foeB.material.map = frameTex[foe.frame] || null;
    foeB.material.needsUpdate = true;
    foe.frame = f;
    foeA.material.map = frameTex[f] || null;
    foeA.material.needsUpdate = true;
    foe.fade = 0;
  }
  function act(name, len) { foe.act = name; foe.t = 0; foe.len = len; }

  // ---- your gloves (RING) and your fists (both modes) ----
  const gloves = ctx.hands.list.map(() => new Glove(ctx.camera));
  const fists = ctx.hands.list.map((h) => ({
    h, hist: [], lastPts: null, P: Array.from({ length: 21 }, () => new THREE.Vector3()), depth: 0.35,
    cool: 0, armed: true, punchD: 0, punchT: 0, vel: new THREE.Vector3(), guard: false, ok: false,
    // RING: open hand aims (locks a zone), closing it throws
    lock: null, lockT: 0, aiming: false, wasFist: false, openN: 0, pending: null, pulse: 0,
  }));
  // the spot your open hand has locked: a soft ring on him
  const markTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.shadowColor = 'rgba(0,0,0,0.6)';
    g.shadowBlur = 6;
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = 4;
    g.beginPath();
    g.arc(64, 64, 50, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = 'rgba(243,215,122,1)';
    g.lineWidth = 8;
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4; g.beginPath(); g.arc(64, 64, 50, a - 0.22, a + 0.22); g.stroke(); }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const markers = fists.map(() => {
    const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: markTex, transparent: true, depthTest: false, depthWrite: false, opacity: 0 }));
    m.renderOrder = 30;
    m.visible = false;
    root.add(m);
    return m;
  });

  // ---- head-locked broadcast graphics ----
  const hud = new THREE.Group();
  hud.visible = false;
  ctx.camera.add(hud);
  const HUD_D = 1.2;
  const hurtV = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    map: (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      const g = c.getContext('2d');
      const gr = g.createRadialGradient(128, 128, 70, 128, 128, 181);
      gr.addColorStop(0, 'rgba(120,0,0,0)');
      gr.addColorStop(1, 'rgba(150,0,0,0.95)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 256, 256);
      return new THREE.CanvasTexture(c);
    })(),
    transparent: true, depthTest: false, depthWrite: false, opacity: 0,
  }));
  const dark = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, depthTest: false, depthWrite: false, opacity: 0 }));
  // scoreboard strip across the top: names, bars, round and clock
  const BW = 0.86;
  const BH = 0.085;
  const board = canvasPlane(BW, BH, null, { ppm: 1400 });
  board.material.depthTest = false;
  const BAR = { w: 0.31, h: 0.018, y: -0.012, x: 0.07 };      // each bar, from the board's centre outwards
  const bar = (color, order) => {
    const geo = new THREE.PlaneGeometry(1, 1);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, toneMapped: false }));
    m.renderOrder = order;
    return m;
  };
  const bars = [-1, 1].map((side) => {
    const g = new THREE.Group();
    // anchored at the outer end: a bar drains toward the outside, like a TV fight graphic
    g.position.set(side * (BAR.x + BAR.w), BAR.y, 0.001);
    const back = bar(0x1a1d24, 996);
    const lag = bar(0xfff1c4, 997);
    const fill = bar(0xf4c21c, 998);
    for (const m of [back, lag, fill]) { m.geometry.translate(-side * 0.5, 0, 0); m.scale.set(BAR.w, BAR.h, 1); g.add(m); }
    back.scale.set(BAR.w + 0.004, BAR.h + 0.004, 1);
    back.position.x = side * 0.002;
    board.add(g);
    return { g, lag, fill, side };
  });
  const stamG = new THREE.Group();
  stamG.position.set(-(BAR.x + BAR.w), BAR.y - BAR.h / 2 - 0.0065, 0.001);
  const stamBack = bar(0x1a1d24, 996);
  const stamFill = bar(0x4aa3ff, 998);
  for (const m of [stamBack, stamFill]) { m.geometry.translate(0.5, 0, 0); m.scale.set(BAR.w, 0.0045, 1); stamG.add(m); }
  board.add(stamG);
  const msg = canvasPlane(1.2, 0.5, null, { ppm: 900 });
  msg.material.depthTest = false;
  for (const [o, r] of [[hurtV, 990], [dark, 991], [msg, 994], [board, 995]]) { o.renderOrder = r; o.position.z = -HUD_D; hud.add(o); }
  let msgSig = '';
  let message = '';
  let sub = '';
  let messageT = 0;
  let msgScale = 1;
  function say(text, secs = 1.6, small = '', size = 1) { message = text; sub = small; messageT = secs; msgScale = size; }

  let boardSig = '';
  function drawBoard() {
    const sig = `${Math.ceil(clock)}|${round}|${state}|${youDowns}|${foe.downs}`;
    if (sig === boardSig) return;
    boardSig = sig;
    board.userData.redraw((c, W, H) => {
      const u = H / 100;
      // the graphic: dark navy slab with a thin gold rule, like a broadcast lower-third
      const slab = (x, w) => {
        const gr = c.createLinearGradient(0, 0, 0, H);
        gr.addColorStop(0, 'rgba(22,28,44,0.94)');
        gr.addColorStop(1, 'rgba(10,13,22,0.94)');
        c.fillStyle = gr;
        roundRect(c, x, u * 6, w, H - u * 12, u * 6);
        c.fill();
      };
      slab(0, W * 0.44);
      slab(W * 0.56, W * 0.44);
      // centre: round + clock
      c.fillStyle = '#f3f0e8';
      roundRect(c, W * 0.447, 0, W * 0.106, H, u * 8);
      c.fill();
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#9b1b1f';
      c.font = COND(700, u * 20);
      c.fillText(state === 'rest' ? 'BREAK' : `ROUND ${round}`, W / 2, H * 0.25);
      c.fillStyle = '#10131c';
      c.font = COND(800, u * 40);
      const s = Math.max(0, Math.ceil(clock));
      c.fillText(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, W / 2, H * 0.67);
      // names
      c.font = COND(700, u * 26);
      c.fillStyle = '#ffffff';
      c.textAlign = 'left';
      c.fillText('YOU', W * 0.018, H * 0.3);
      c.textAlign = 'right';
      c.fillText(FOE_NAME, W * 0.982, H * 0.3);
      // knockdowns: little red pips under each name
      const pips = (n, x0, dir) => {
        for (let i = 0; i < 3; i++) {
          c.beginPath();
          c.arc(x0 + dir * i * u * 13, H * 0.3, u * 4.2, 0, Math.PI * 2);
          c.fillStyle = i < n ? '#e23b2e' : 'rgba(255,255,255,0.16)';
          c.fill();
        }
      };
      pips(youDowns, W * 0.09, 1);
      pips(foe.downs, W * 0.91, -1);
      // thin gold rules
      c.fillStyle = '#c9a44c';
      c.fillRect(W * 0.012, H - u * 8, W * 0.416, u * 1.6);
      c.fillRect(W * 0.572, H - u * 8, W * 0.416, u * 1.6);
    });
  }
  function updateBars(dt) {
    youShown = damp(youShown, you, 18, dt);
    youLag = youLag > youShown ? Math.max(youShown, youLag - dt * 22) : youShown;
    foe.shown = damp(foe.shown, (foe.hp / foe.maxHp) * 100, 18, dt);
    foe.lag = foe.lag > foe.shown ? Math.max(foe.shown, foe.lag - dt * 22) : foe.shown;
    for (const b of bars) {
      const v = b.side < 0 ? youShown : foe.shown;
      const lg = b.side < 0 ? youLag : foe.lag;
      b.fill.scale.x = Math.max(0.0001, (BAR.w * v) / 100);
      b.lag.scale.x = Math.max(0.0001, (BAR.w * lg) / 100);
      // yellow when healthy → orange → red when nearly gone
      const k = clamp(v / 100, 0, 1);
      b.fill.material.color.setRGB(0.92 + 0.04 * k, 0.18 + 0.58 * k, 0.1 * k).convertSRGBToLinear();
    }
    stamShown = damp(stamShown, stam, 14, dt);
    stamFill.scale.x = Math.max(0.0001, (BAR.w * stamShown) / 100);
    stamFill.material.color.setHex(stam < 25 ? 0x2a5a8c : 0x4aa3ff);
    stamG.visible = state !== 'menu';
  }
  function drawMsg() {
    const sig = `${message}|${sub}|${msgScale}`;
    if (sig === msgSig) return;
    msgSig = sig;
    msg.userData.redraw((c, W, H) => {
      if (!message) return;
      const u = H / 100;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.shadowColor = 'rgba(0,0,0,0.85)';
      c.shadowBlur = u * 3;
      c.shadowOffsetY = u * 0.8;
      c.fillStyle = '#ffffff';
      let fs = u * 30 * msgScale;
      c.font = COND(800, fs);
      while (c.measureText(message).width > W * 0.92 && fs > 12) { fs -= 2; c.font = COND(800, fs); }
      c.fillText(message, W / 2, H * 0.42);
      if (sub) {
        c.font = COND(600, u * 10);
        c.fillStyle = '#f3d77a';
        c.fillText(sub, W / 2, H * 0.68);
      }
    });
  }
  function sizeHud() {
    const halfH = HUD_D * Math.tan(THREE.MathUtils.degToRad(ctx.camera.fov) / 2);
    const halfW = halfH * (ctx.camera.aspect || 1);
    hurtV.scale.set(halfW * 2.1, halfH * 2.1, 1);
    dark.scale.set(halfW * 2.1, halfH * 2.1, 1);
    const k = Math.min(1, (halfW * 1.9) / BW);
    board.scale.setScalar(k);
    board.position.set(0, halfH - BH * k * 0.5 - halfH * 0.1, -HUD_D);
    msg.position.set(0, halfH * 0.18, -HUD_D);
    msg.scale.setScalar(Math.min(1, (halfW * 1.8) / 1.2));
  }

  // ---- menu panel ----
  const panel = new THREE.Group();
  panel.visible = false;
  ctx.world.add(panel);
  const presence = new Presence(panel);
  const PW = 0.92;
  const PH = 0.6;
  const bg = canvasPlane(PW, PH, null, { ppm: 1000 });
  ctx.gaze.add(bg);
  panel.add(bg);
  const pill = (w, h, label, onSelect, on = () => false) => makeButton(ctx, {
    w, h, onSelect, grow: 0.05, lift: 0.006, ppm: 1100,
    draw: (c, W, H) => {
      const active = on();
      const text = typeof label === 'function' ? label() : label;
      roundRect(c, 2, 2, W - 4, H - 4, H * 0.16);
      c.fillStyle = active ? '#b3161d' : 'rgba(255,255,255,0.07)';
      c.fill();
      c.lineWidth = Math.max(1.5, H * 0.035);
      c.strokeStyle = active ? '#e9c46a' : 'rgba(233,196,106,0.35)';
      c.stroke();
      c.fillStyle = '#fff';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = COND(700, H * 0.46);
      c.fillText(text, W / 2, H / 2 + H * 0.03);
    },
  });
  const redrawAll = () => { drawPanel(); for (const b of [...modeBtns, ...lvlBtns, startBtn]) b.userData.redraw(); };
  const modeBtns = [['ring', 'BOXING RING'], ['real', 'REAL WORLD']].map(([id, name], i) => {
    const b = pill(0.32, 0.075, name, () => { mode = id; localStorage.setItem('neoview.boxing.mode', id); stage(); redrawAll(); }, () => mode === id);
    b.position.set((i - 0.5) * 0.34, 0.02, 0.004);
    panel.add(b);
    return b;
  });
  const lvlBtns = Object.entries(LEVELS).map(([id, L0], i) => {
    const b = pill(0.17, 0.055, L0.name.toUpperCase(), () => { level = id; localStorage.setItem('neoview.boxing.level', id); redrawAll(); }, () => level === id);
    b.position.set((i - 1) * 0.185, -0.1, 0.004);
    panel.add(b);
    return b;
  });
  const startBtn = pill(0.3, 0.075, () => (state === 'paused' ? 'RESUME' : state === 'over' ? 'REMATCH' : 'FIGHT'), () => (state === 'paused' ? resume() : begin()), () => true);
  startBtn.position.set(0, -0.205, 0.004);
  const closeB = closeButton(ctx, { size: 0.05, onSelect: () => api.close() });
  closeB.position.set(PW / 2 - 0.045, PH / 2 - 0.045, 0.006);
  panel.add(startBtn, closeB);

  function drawPanel() {
    bg.userData.redraw((c, W, H, u) => {
      // charcoal card with a red top band: a fight poster, not a hologram
      roundRect(c, 0, 0, W, H, u * 2.5);
      const gr = c.createLinearGradient(0, 0, 0, H);
      gr.addColorStop(0, 'rgba(28,24,24,0.96)');
      gr.addColorStop(1, 'rgba(12,11,12,0.96)');
      c.fillStyle = gr;
      c.fill();
      c.save();
      c.clip();
      c.fillStyle = '#8f1218';
      c.fillRect(0, 0, W, H * 0.2);
      c.fillStyle = '#c9a44c';
      c.fillRect(0, H * 0.2, W, u * 0.5);
      c.restore();
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#fff';
      c.font = COND(800, H * 0.1);
      const title = state === 'over' ? result : state === 'paused' ? 'PAUSED' : 'HEAVYWEIGHT';
      c.fillText(title, W / 2, H * 0.1);
      c.font = COND(600, H * 0.042);
      c.fillStyle = 'rgba(255,240,225,0.85)';
      const fit = (text, y) => {
        let fs = H * 0.042;
        c.font = COND(600, fs);
        while (c.measureText(text).width > W * 0.9 && fs > 8) { fs -= 1; c.font = COND(600, fs); }
        c.fillText(text, W / 2, y);
      };
      if (state === 'over' && stats) {
        const acc = stats.thrown ? Math.round((stats.landed / stats.thrown) * 100) : 0;
        fit(`Punches landed ${stats.landed} of ${stats.thrown} (${acc}%) · Knockdowns ${foe.downs} · Blocked ${stats.blocked} · Slipped ${stats.slipped}`, H * 0.28);
        c.fillStyle = '#e9c46a';
        c.fillText(`Record ${record.w}–${record.l}`, W / 2, H * 0.36);
      } else {
        if (mode === 'ring') {
          fit('Open your hand to aim at his head or body, then close it into a fist to punch.', H * 0.27);
          fit('Close both at once to cover up. He winds up first: fists by your face to block, or turn or duck to slip.', H * 0.34);
        } else {
          fit('Snap a fist forward to punch, swing it across to hook. Aim at the head or body.', H * 0.27);
          fit('He winds up first: raise both fists to block, or turn or duck your head to slip.', H * 0.34);
        }
      }
      c.fillStyle = 'rgba(233,196,106,0.85)';
      c.font = COND(700, H * 0.036);
      c.fillText('MODE', W / 2, H * 0.42);
      c.fillText('OPPONENT', W / 2, H * 0.62);
      c.fillStyle = 'rgba(255,240,225,0.6)';
      c.font = COND(500, H * 0.036);
      const loading = framesReady < FRAMES.length ? ' · loading the fighter…' : '';
      c.fillText(twoFist > 0 ? `Touching gloves… ${Math.round((twoFist / 0.8) * 100)}%` : `or hold both fists up to start${loading}`, W / 2, H * 0.94);
    });
  }
  function showPanel() {
    placeInFront(ctx, panel, 1.3, { y: 0.02 });
    presence.show();
    redrawAll();
    ctx.gaze.handsOff = false;
    ctx.gaze.hideReticles = false;
  }
  function hidePanel() {
    presence.hide();
    ctx.gaze.handsOff = true;
    ctx.gaze.hideReticles = true;
  }

  // ---- setting the stage ----
  let baseYaw = 0;
  function stage() {
    ctx.camera.updateMatrixWorld();
    ctx.camera.getWorldDirection(camFwd);
    baseYaw = Math.atan2(-camFwd.x, -camFwd.z);
    root.rotation.set(0, baseYaw, 0);
    if (mode === 'ring') {
      if (!arena) { arena = buildArena(ctx.renderer); root.add(arena.group); }
      arena.group.visible = true;
      if (!ctx.env.currentId || ctx.env.currentId !== 'ring' || ctx.immersion.target < 1) ctx.setEnvironment('ring');
      for (const gl of gloves) gl.fresh = true;
    } else {
      if (arena) arena.group.visible = false;
      ctx.immersion.set(0);
    }
  }
  function begin() {
    loadFrames();
    hidePanel();
    stage();
    const lv = L();
    foe.maxHp = lv.hp;
    foe.hp = lv.hp;
    foe.shown = foe.lag = 100;
    foe.downs = 0;
    foe.ang = 0;
    foe.fall = 0;
    foe.hits = [];
    act('idle', 0);
    foe.next = 2.2;
    setFrame('guard');
    foe.fade = 1;
    you = youShown = youLag = 100;
    youDowns = 0;
    round = 1;
    clock = ROUND_LEN;
    stats = { thrown: 0, landed: 0, blocked: 0, slipped: 0, taken: 0, bestCombo: 0 };
    stam = stamShown = 100;
    combo = 0;
    slowT = 0;
    for (const f of fists) { f.lock = null; f.pending = null; }
    result = '';
    state = 'intro';
    stateT = 0;
    sfx.crowdOn();
    sfx.roar(0.6);
    say('ROUND 1', 2.2, mode === 'ring' ? `${FOE_NAME} · ${L().name}` : 'Real world');
    callout('Round one.');
  }
  function resume() { hidePanel(); state = pausedFrom || 'fight'; pausedFrom = null; }
  function pause() { pausedFrom = state; state = 'paused'; showPanel(); }
  function finish(won, how) {
    state = 'over';
    stateT = 0;
    result = won ? (how === 'KO' ? 'YOU WIN BY KNOCKOUT' : 'YOU WIN ON POINTS') : (how === 'KO' ? 'KNOCKED OUT' : 'YOU LOSE ON POINTS');
    if (won) record.w++; else record.l++;
    try { localStorage.setItem(BEST_KEY, JSON.stringify(record)); } catch (_) { /* private mode */ }
    say(won ? 'WINNER' : (how === 'KO' ? 'K.O.' : 'DECISION'), 3, won ? 'by ' + (how === 'KO' ? 'knockout' : 'decision') : `${FOE_NAME} wins`);
    sfx.bell(3);
    sfx.roar(won ? 1.4 : 0.6);
    callout(won ? 'And the winner, by ' + (how === 'KO' ? 'knockout!' : 'decision!') : 'The winner, ' + FOE_NAME + '!');
    setTimeout(() => { if (open && state === 'over') showPanel(); }, 3400);
  }

  // ---- your punches ----
  // Each detection gives the hand's position in 3D (depth from palm size). A punch is a fast move
  // away from you (jab, cross) or across (hook), after the hand was pulled back.
  function trackFists(now, dt) {
    const { tanHalfV, aspect } = ctx.hands.cam;
    for (let i = 0; i < fists.length; i++) {
      const f = fists[i];
      const h = f.h;
      f.cool = Math.max(0, f.cool - dt);
      if (!h.active || !h.pts) {
        // lost mid-punch (motion blur at full extension): still a punch
        if (mode === 'real' && f.ok && f.armed && f.cool <= 0 && -f.vel.z > 1.0) throwPunch(f, 0.55, false);
        f.ok = false;
        f.hist.length = 0;
        f.guard = false;
        f.aiming = false;
        f.pending = null;
        f.openN = 0;
        continue;
      }
      f.ok = true;
      if (h.pts === f.lastPts) continue;       // no new detection yet
      f.lastPts = h.pts;
      const d = clamp(PALM_M / Math.max(0.02, h.palm * 2 * tanHalfV), 0.15, 0.95);
      f.depth = d;
      const zk = 2 * tanHalfV * aspect;
      for (let k = 0; k < 21; k++) {
        const q = h.pts[k];
        ctx.hands.toLocal(q[0], q[1], f.P[k]);
        f.P[k].multiplyScalar(d * Math.max(0.5, 1 + (q[2] || 0) * zk));
      }
      const p = ctx.hands.toLocal(h.palmPt.x, h.palmPt.y, new THREE.Vector3()).multiplyScalar(d);
      f.hist.push({ t: now, p });
      while (f.hist.length > 8 || (f.hist.length > 2 && now - f.hist[0].t > 0.16)) f.hist.shift();
      // guard: hand up in front of your face, close to you
      const high = h.palmPt.y < 0.74 && Math.abs(h.palmPt.x - 0.5) < 0.34;
      // RING: an open hand held out is aiming, not guarding: guard = close to your face, or a fist held high
      f.guard = mode === 'ring' ? high && (d < 0.34 || (!!h.fist && h.palmPt.y < 0.62)) : high && d < 0.48;
      if (f.hist.length < 2) continue;
      const a = f.hist[0];
      const span = Math.max(0.03, now - a.t);
      f.vel.subVectors(p, a.p).multiplyScalar(1 / span);
      const fwd = -f.vel.z;
      // ready for the next punch once the fist comes back (or after a moment): one punch per extension
      if (!f.armed && (d < f.punchD - 0.1 || fwd < -0.4 || now - f.punchT > 0.5)) f.armed = true;
      const across = Math.abs(f.vel.x);
      const speed = f.vel.length();
      if (mode === 'ring') { ringHand(f, h, now); continue; }
      if (state !== 'fight' || f.cool > 0 || !f.armed) continue;
      if (fwd > 1.1 && speed > 1.4) throwPunch(f, clamp((speed - 1.3) / 2.2, 0.3, 1), false);
      else if (across > 2.0 && fwd > 0.3 && speed > 2.1) throwPunch(f, clamp((speed - 1.8) / 2.4, 0.3, 1), true);
    }
    if (mode !== 'ring') return;
    // both hands closing together = covering up, not two punches
    const ps = fists.map((f) => f.pending);
    if (ps[0] && ps[1] && Math.abs(ps[0].t - ps[1].t) < 0.09) { fists[0].pending = fists[1].pending = null; }
    fists.forEach((f, i) => { if (f.pending && now - f.pending.t >= 0.07) { const p = f.pending; f.pending = null; startPunch(i, p); } });
  }
  // RING: the open hand aims; the moment it closes into a fist, that arm throws at the locked spot
  function ringHand(f, h, now) {
    const fist = !!h.fist;
    const aim = aimAt(f.P[9], true);
    if (aim.zone) {
      if (aim.zone !== f.lock) f.pulse = 1;
      f.lock = aim.zone;
      f.lockT = now;
    } else if (now - f.lockT > 0.35) f.lock = null;
    f.aiming = !fist;
    if (!fist) { f.openN++; f.wasFist = false; return; }
    // a clean open → fist change (the hand was seen open twice: not a flicker of the tracker)
    if (!f.wasFist && f.openN >= 2 && state === 'fight' && f.cool <= 0) {
      f.pending = { t: now, lock: f.lock, hook: Math.abs(f.vel.x) > 1.3, power: clamp(0.74 + Math.max(0, -f.vel.z) * 0.15, 0.74, 1) };
    }
    f.wasFist = true;
    f.openN = 0;
  }
  const aimOut = new THREE.Vector3();
  function zonePoint(zone, side, out) {
    const u = zone === 'head' ? ZONE.head.u : 0.5 + side * 0.07;
    const v = zone === 'head' ? ZONE.head.v + 0.012 : 0.3;
    out.set((u - 0.5) * IMG_W, (1 - v) * IMG_H - IMG_H * (1 - SOLE), 0.05);
    foeA.updateMatrixWorld();
    return foeA.localToWorld(out);
  }
  function startPunch(i, p) {
    const f = fists[i];
    const g = gloves[i];
    if (state !== 'fight' || g.punching) return;
    f.cool = 0.22;
    stats.thrown++;
    const side = g.side || (f.P[9].x < 0 ? -1 : 1);
    const kind = p.hook ? 'hook' : side < 0 ? 'jab' : 'cross';
    const power = p.power * stamK() * (kind === 'jab' ? 0.9 : kind === 'cross' ? 1.08 : 1);
    spend(14);
    const zone = p.lock;
    const pan = side * 0.35;
    const tgt = new THREE.Vector3();
    const target = () => {
      if (zone && foe.act !== 'down') ctx.camera.worldToLocal(zonePoint(zone, side, tgt));
      else tgt.copy(f.P[9]).normalize();
      // the picture is flat: stop at arm's reach, the glove lands over him
      const len = tgt.length();
      return tgt.multiplyScalar(Math.min(len - 0.08, 0.64) / len);
    };
    sfx.whiff(pan);
    g.throw(target, () => resolvePunch(zone, power, kind === 'hook', pan, side), (kind === 'jab' ? 0.085 : 0.11) * (stam < 20 ? 1.3 : 1));
  }
  const foePlane = new THREE.Plane();
  let lastAim = null;
  const ray = new THREE.Ray();
  // where a point in front of you (camera space) points on him: a ray from your eye through it
  function aimAt(pCam, loose = false) {
    _a.copy(pCam).applyMatrix4(ctx.camera.matrixWorld);
    ray.set(camPos, _a.sub(camPos).normalize());
    const right = _c.set(1, 0, 0).applyQuaternion(ctx.camera.quaternion);
    const pan = clamp(ray.direction.dot(right) * 2, -0.8, 0.8);
    foeA.updateMatrixWorld();
    _b.set(0, 0, 1).applyQuaternion(foeA.getWorldQuaternion(_q));
    foePlane.setFromNormalAndCoplanarPoint(_b, foeA.getWorldPosition(_c));
    const hit = ray.intersectPlane(foePlane, _v);
    if (!hit) return { zone: null, pan, side: 0 };
    const side = Math.sign(right.dot(_c.subVectors(_v, camPos))) || 1;
    // picture coordinates of that point
    const loc = foeA.worldToLocal(_v.clone());
    const u = 0.5 + loc.x / IMG_W;
    const v = 1 - (loc.y + IMG_H * (1 - SOLE)) / IMG_H;
    const lean = foe.frame === 'block' ? 0.01 : 0;
    const dh = Math.hypot((u - ZONE.head.u) * (IMG_W / IMG_H), v - (ZONE.head.v + lean));
    let zone = null;
    if (dh < ZONE.head.r * (loose ? 2.2 : 1.7)) zone = 'head';
    else if (u > ZONE.body.u0 - 0.04 && u < ZONE.body.u1 + 0.04 && v > ZONE.body.v0 && v < ZONE.body.v1 + 0.03) zone = 'body';
    // aiming with an open hand is forgiving: anywhere near him locks the nearer zone
    else if (loose && u > 0.2 && u < 0.8 && v > -0.04 && v < 0.5) zone = v < 0.16 ? 'head' : 'body';
    if (!loose) lastAim = { u: +u.toFixed(3), v: +v.toFixed(3), zone };
    return { zone, pan, side };
  }
  // REAL mode: a punch detected from your hand's motion
  function throwPunch(f, power, hook) {
    f.cool = 0.24;
    f.armed = false;
    f.punchD = f.depth;
    f.punchT = performance.now() / 1000;
    if (state !== 'fight') return;
    stats.thrown++;
    const last = f.hist.length ? f.hist[f.hist.length - 1].p : f.P[9];
    const aim = aimAt(last);
    const p = power * stamK();
    spend(10);
    resolvePunch(aim.zone, p, hook, aim.pan, aim.side);
  }
  // a punch arrives: miss, blocked, or a clean shot
  function resolvePunch(zone, power, hook, pan, side) {
    if (state !== 'fight') return;
    if (!zone || foe.act === 'down' || foe.act === 'up') { sfx.whiff(pan); combo = 0; return; }
    const blocking = foe.act === 'block' && zone === 'head';
    if (blocking) {
      stats.blocked++;
      sfx.punch(power * 0.6, pan, true);
      foe.recoil = 0.04;
      foe.freeze = 0.04;
      foe.hits.push(performance.now() / 1000);
      combo = 0;
      return;
    }
    stats.landed++;
    // combos: punches landing in quick succession
    const nowS = performance.now() / 1000;
    combo = nowS - comboT < 1.1 ? combo + 1 : 1;
    comboT = nowS;
    stats.bestCombo = Math.max(stats.bestCombo || 0, combo);
    if (combo >= 3) { say(`${combo}-PUNCH COMBO`, 0.9, '', 0.55); sfx.roar(0.3 + 0.12 * Math.min(combo, 6)); }
    // hit-stop: everything holds for a beat, the view kicks
    foe.freeze = power > 0.85 ? 0.1 : 0.07;
    jolt = Math.max(jolt, 0.5 + 0.5 * power);
    const counter = foe.act === 'windup' ? 1.5 : 1;
    const dmg = (zone === 'head' ? 9 : 6.5) * (0.55 + 0.75 * power) * (hook ? 1.15 : 1) * counter;
    foe.hp = Math.max(0, foe.hp - dmg);
    stats.damage = (stats.damage || 0) + dmg;
    foe.hits.push(performance.now() / 1000);
    sfx.punch(power, pan, false);
    if (power > 0.7 || counter > 1) sfx.roar(0.5 * power + (counter > 1 ? 0.3 : 0));
    // impact: spray off his head, a flash, he snaps back
    if (zone === 'head') {
      spray.position.copy(foeA.localToWorld(_a.set((ZONE.head.u - 0.5) * IMG_W, (1 - ZONE.head.v) * IMG_H - IMG_H * (1 - SOLE), 0.05)));
      root.worldToLocal(spray.position);
      spray.material.rotation = rand(0, Math.PI * 2);
      sprayK = 1;
    }
    foe.flash = 1;
    foe.hitDir = side || 1;
    foe.hitHook = !!hook;
    foe.punch = null;
    if (foe.hp <= 0) { knockdownFoe(); return; }
    setFrame(zone === 'head' ? 'hithead' : 'hitbody');
    act('hit', 0.3 + 0.18 * power);
    // a straight shot rocks him back, a hook twists him, a body shot folds him
    foe.recoil = (0.08 + 0.1 * power) * (hook ? 0.6 : zone === 'body' ? 0.7 : 1) * rand(0.85, 1.15);
    foe.next = Math.max(foe.next, 0.5);
  }

  // ---- his punches ----
  function startAttack(kindIn = null, quick = false) {
    const r = Math.random();
    const kind = kindIn || (r < 0.45 ? 'jab' : r < 0.75 ? 'cross' : 'hook');
    const P = PUNCHES[kind];
    const lv0 = L();
    // a jab can lead into a cross; a big shot can be a feint (he loads up, then doesn't throw)
    foe.punch = { kind, ...P, chain: !quick && kind === 'jab' && Math.random() < lv0.chain, feint: !quick && kind !== 'jab' && Math.random() < lv0.feint };
    // remember where your head was: turn or duck by the time it lands and you slip it
    ctx.camera.updateMatrixWorld();
    _e.setFromQuaternion(ctx.camera.quaternion, 'YXZ');
    foe.look = { yaw: _e.y, pitch: _e.x, roll: _e.z };
    const wind = L().wind * P.wind * (round === 3 ? 0.85 : 1) * (quick ? 0.4 : 1);
    if (kind === 'jab') setFrame('guard'); else setFrame('windup');
    act('windup', wind);
  }
  function land() {
    const P = foe.punch;
    if (!P) return;
    _e.setFromQuaternion(ctx.camera.quaternion, 'YXZ');
    let dy = _e.y - foe.look.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    const slipped = Math.abs(dy) > 0.17 || _e.x - foe.look.pitch < -0.17 || Math.abs(_e.z - foe.look.roll) > 0.22;
    if (slipped) {
      stats.slipped++;
      sfx.whiff(clamp(-dy * 3, -0.8, 0.8));
      sfx.roar(0.25);
      return;
    }
    const guards = fists.filter((f) => f.ok && f.guard).length;
    const k = guards >= 2 ? 0.12 : guards === 1 ? 0.55 : 1;
    const dmg = P.dmg * L().dmg * k * (round === 3 ? 1.1 : 1);
    if (k < 0.2) { stats.blocked++; sfx.punch(0.7, 0, true); hurtK = Math.max(hurtK, 0.12); shake = Math.max(shake, 0.25); return; }
    you = Math.max(0, you - dmg);
    stats.taken += dmg;
    hurtK = Math.min(1, 0.4 + dmg / 14);
    shake = 1;
    sfx.hurt(dmg > 10);
    if (dmg > 9) sfx.roar(0.5);
    if (you <= 0) knockdownYou();
  }

  function knockdownFoe() {
    foe.downs++;
    setFrame('down');
    act('down', 99);
    foe.fall = 0;
    foe.countN = 0;
    foe.punch = null;
    // he beats the count on the first two knockdowns (later each time); the third one is the end
    foe.getsUp = foe.downs < 3 ? 5 + foe.downs + (Math.random() < 0.5 ? 1 : 0) : 99;
    state = 'fdown';
    stateT = 0;
    slowT = 0.9;
    sfx.roar(1.5);
    say('KNOCKDOWN!', 1.6);
    boardSig = '';
  }
  function knockdownYou() {
    youDowns++;
    state = 'pdown';
    stateT = 0;
    getUpT = 0;
    foe.punch = null;
    act('idle', 0);
    setFrame('guard');
    sfx.roar(1.2);
    say('YOU\'RE DOWN', 1.4);
    boardSig = '';
  }

  // ---- the opponent's brain and body ----
  function updateFoe(dt, t) {
    const lv = L();
    foe.t += dt;
    foe.fade = Math.min(1, foe.fade + dt / 0.07);
    foe.flash = Math.max(0, foe.flash - dt * 5);
    foe.recoil = damp(foe.recoil, 0, 7, dt);
    const fighting = state === 'fight';
    // he keeps squaring up to you: steps round to where you face (slowly), inside the ropes
    _e.setFromQuaternion(ctx.camera.quaternion, 'YXZ');
    let rel = _e.y - baseYaw;
    rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    if (mode === 'ring') rel = clamp(rel, -0.75, 0.75);
    if (foe.act !== 'punch' && foe.act !== 'windup' && foe.act !== 'down' && foe.act !== 'up') {
      const diff = Math.atan2(Math.sin(rel - foe.ang), Math.cos(rel - foe.ang));
      foe.ang += clamp(diff, -0.9 * dt, 0.9 * dt);
    }
    // footwork: in and out a little
    // between fights he waits back in his corner (behind the menu), then walks in
    const waiting = state === 'menu' || state === 'over' || state === 'paused';
    // RING: close enough that your gloves reach him
    const bounceDist = waiting ? 2.5 : (mode === 'ring' ? 1.05 : 1.22) + Math.sin(t * 0.9) * 0.06 + Math.sin(t * 0.37) * 0.04;
    foe.dist = damp(foe.dist, bounceDist, waiting ? 1.2 : 2, dt);

    if (foe.act === 'idle') {
      if (foe.frame !== 'guard' && foe.fade >= 1) setFrame('guard');
      if (fighting) {
        foe.next -= dt;
        // after taking a few shots in a row he covers up
        const nowS = performance.now() / 1000;
        foe.hits = foe.hits.filter((x) => nowS - x < 2.2);
        if (foe.hits.length >= 3 && Math.random() < 0.6) { foe.hits = []; setFrame('block'); act('block', rand(0.8, 1.4)); }
        else if (foe.next <= 0) {
          if (Math.random() < lv.block) { setFrame('block'); act('block', rand(0.6, 1.2)); }
          else startAttack();
          foe.next = rand(lv.gap[0], lv.gap[1]) * (round === 3 ? 0.85 : 1);
        }
      }
    } else if (foe.act === 'block') {
      if (foe.t >= foe.len) { act('idle', 0); setFrame('guard'); if (fighting && Math.random() < 0.5) { foe.next = 0; } }
    } else if (foe.act === 'windup') {
      if (!fighting) { act('idle', 0); foe.punch = null; } else if (foe.t >= foe.len) {
        if (foe.punch.feint) { act('idle', 0); setFrame('guard'); foe.punch = null; foe.next = rand(0.25, 0.55); } else { setFrame(foe.punch.frame); act('punch', 0.48); foe.landed = false; }
      }
    } else if (foe.act === 'punch') {
      if (!foe.landed && foe.t >= 0.09) { foe.landed = true; if (fighting) land(); }
      if (foe.t >= foe.len) {
        const chain = foe.punch && foe.punch.chain && fighting;
        act('idle', 0); setFrame('guard'); foe.punch = null;
        if (chain) startAttack('cross', true);
      }
    } else if (foe.act === 'hit') {
      if (foe.t >= foe.len) { act('idle', 0); setFrame('guard'); }
    } else if (foe.act === 'down') {
      foe.fall = Math.min(1, foe.fall + dt / 0.75);
    } else if (foe.act === 'up') {
      foe.fall = Math.max(0, foe.fall - dt / 0.9);
      if (foe.fall <= 0) { act('idle', 0); setFrame('guard'); foe.next = 1.2; }
    }

    // pose → body: lunge into a punch, sway back from a hit, bob in the stance
    let lunge = 0;
    if (foe.act === 'punch') {
      const k = foe.t / foe.len;
      lunge = k < 0.2 ? ease(k / 0.2) : 1 - ease((k - 0.45) / 0.55);
      lunge *= foe.punch && foe.punch.kind === 'jab' ? 0.22 : 0.32;
    } else if (foe.act === 'windup') {
      lunge = -0.06 * ease(foe.t / Math.max(0.01, foe.len));
    }
    foe.lunge = damp(foe.lunge, lunge, 30, dt);
    const dist = foe.dist - foe.lunge + foe.recoil;
    foeG.position.set(-Math.sin(foe.ang) * dist, -EYE, -Math.cos(foe.ang) * dist);
    foeG.rotation.set(0, foe.ang, 0);
    // falling over backwards around his feet
    const fallA = foe.fall > 0 ? -ease(foe.fall) * 1.35 : 0;
    const idle = foe.act === 'idle' || foe.act === 'block';
    const bob = idle ? Math.sin(t * 5.2) * 0.012 : 0;
    const sway = idle ? Math.sin(t * 1.7) * 0.025 : 0;
    const hitTwist = foe.act === 'hit' ? Math.sin(Math.min(1, foe.t / foe.len) * Math.PI) * (foe.hitHook ? 0.15 : 0.06) * foe.hitDir : 0;
    for (const m of [foeA, foeB]) {
      m.position.set(sway, bob, 0);
      m.rotation.set(fallA, 0, hitTwist);
    }
    const has = (fr) => { const x = frameTex[fr]; return !!(x && x.image && x.image.width); };
    foeG.visible = has(foe.frame);
    shadow.visible = foeG.visible;
    foeA.material.opacity = foe.fade;
    foeB.material.opacity = 1;
    foeB.visible = foe.fade < 1 && !!foeB.material.map && !!foeB.material.map.image;
    const fl = 1 + foe.flash * 0.35;
    foeA.material.color.setRGB(fl, fl * (1 - foe.flash * 0.1), fl * (1 - foe.flash * 0.15));
    // in your room the picture should sit in your room's light (a touch dimmer than the arena)
    const base = mode === 'real' ? 0.92 : 1;
    foeA.material.color.multiplyScalar(base);
    foeB.material.color.setScalar(base);
    shadow.position.set(foeG.position.x, -EYE + 0.003, foeG.position.z);
    shadow.rotation.z = foe.ang;
    shadow.scale.set(1, 1 + foe.fall * 1.6, 1);
    shadow.material.opacity = mode === 'real' ? 0.7 : 1;
    sprayK = Math.max(0, sprayK - dt * 3.2);
    spray.material.opacity = sprayK;
    spray.scale.setScalar(0.25 + (1 - sprayK) * 0.5);
  }

  // ---- the fight clock, rounds, knockdowns, counts ----
  function updateBout(dt) {
    stateT += dt;
    if (state === 'intro') {
      if (stateT > 2.4) { state = 'fight'; stateT = 0; sfx.bell(1); say('FIGHT!', 0.9); callout('Fight!', { rate: 1.1 }); }
    } else if (state === 'fight') {
      clock -= dt;
      if (clock <= 0) {
        clock = 0;
        sfx.bell(2);
        if (round >= ROUNDS) {
          // decision: damage dealt vs damage taken, knockdowns count double
          const youScore = (stats.damage || 0) / foe.maxHp * 100 + foe.downs * 30;
          const himScore = stats.taken + youDowns * 30;
          finish(youScore >= himScore, 'points');
        } else {
          state = 'rest';
          stateT = 0;
          clock = REST_LEN;
          foe.punch = null;
          act('idle', 0);
          say(`END OF ROUND ${round}`, 2.4, 'Catch your breath');
        }
      }
    } else if (state === 'rest') {
      clock -= dt;
      you = Math.min(100, you + dt * 2.5);
      foe.hp = Math.min(foe.maxHp, foe.hp + dt * 2.5 * foe.maxHp / 100);
      if (clock <= 0) {
        round++;
        clock = ROUND_LEN;
        state = 'intro';
        stateT = 0;
        say(`ROUND ${round}`, 2.2, round === ROUNDS ? 'Final round' : '');
        callout(round === ROUNDS ? 'Final round!' : `Round ${round}.`);
      }
    } else if (state === 'fdown') {
      // the referee counts: 1 … 10. He beats it unless it's the third knockdown (or he's out cold).
      const n = Math.floor((stateT - 0.9) / 0.95) + 1;
      if (stateT > 0.9 && n !== foe.countN && n <= 10) {
        foe.countN = n;
        say(String(n), 0.9);
        callout(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][n - 1], { rate: 1.05, pitch: 0.7 });
        if (n === 10) { setTimeout(() => finish(true, 'KO'), 600); state = 'koWait'; }
      }
      if (state === 'fdown' && foe.countN >= foe.getsUp && foe.act === 'down') {
        act('up', 0);
        setFrame('guard');
        foe.hp = foe.maxHp * (foe.downs === 1 ? 0.55 : 0.35);
        say('HE\'S UP', 1.2);
        sfx.roar(0.4);
        setTimeout(() => { if (open && state === 'fdown') { state = 'fight'; boardSig = ''; say('FIGHT!', 0.8); callout('Fight!', { rate: 1.1 }); } }, 1200);
      }
    } else if (state === 'pdown') {
      // you're down: the count runs; raise both fists and hold them up to beat it
      const n = Math.floor((stateT - 0.8) / 1.0) + 1;
      const guards = fists.filter((f) => f.ok && f.guard).length;
      if (stateT > 0.8 && n !== foe.countN && n <= 10) {
        foe.countN = n;
        callout(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][n - 1], { rate: 1.05, pitch: 0.7 });
        if (n === 10 || youDowns >= 3) { state = 'koWait'; setTimeout(() => finish(false, 'KO'), 700); }
      }
      say(String(Math.max(1, foe.countN)), 1, youDowns >= 3 ? '' : 'Raise both fists to get up!');
      if (youDowns < 3 && stateT > 1.2) {
        getUpT = guards >= 2 ? getUpT + dt : Math.max(0, getUpT - dt * 0.5);
        if (getUpT > 1.0) {
          you = youDowns === 1 ? 55 : 35;
          state = 'fight';
          stateT = 0;
          foe.countN = 0;
          foe.next = 1.6;
          say('BACK ON YOUR FEET', 1.2);
          sfx.roar(0.6);
          boardSig = '';
        }
      }
    }
    if (state !== 'pdown' && state !== 'fdown') foe.countN = state === 'koWait' ? foe.countN : 0;
  }

  // two fists held up = start ("touch gloves"); two open palms = pause
  function gestures(dt) {
    const hs = ctx.hands.list;
    const bothFist = hs.every((h) => h.active && h.fist);
    const bothPalm = hs.every((h) => h.active && h.pose === 'OPEN_PALM');
    if ((state === 'menu' || state === 'over' || state === 'paused') && presence.open && bothFist) {
      twoFist += dt;
      if (twoFist >= 0.8) { twoFist = 0; if (state === 'paused') resume(); else begin(); }
      drawPanel();
    } else if (twoFist) { twoFist = 0; drawPanel(); }
    const aimingAtHim = mode === 'ring' && fists.some((f) => f.lock);
    if ((state === 'fight' || state === 'rest') && bothPalm && !aimingAtHim) {
      twoPalm += dt;
      if (twoPalm > (mode === 'ring' ? 2 : 1.2)) { twoPalm = 0; pause(); }
    } else twoPalm = 0;
  }

  async function studio() {
    try {
      const lib = await loadArc();
      if (!envTex) envTex = lib.studioEnvironment(ctx.renderer);
      if (open) { prevSceneEnv = ctx.scene.environment; ctx.scene.environment = envTex; }
    } catch (_) { /* plain lighting is fine */ }
  }

  // ---- voice (JARVIS passes your words here while the fight is open) ----
  function setMode(m) {
    if (mode === m) return;
    mode = m;
    localStorage.setItem('neoview.boxing.mode', m);
    stage();
    redrawAll();
  }
  function setLevel(id) { level = id; localStorage.setItem('neoview.boxing.level', id); redrawAll(); }
  const ORDER = ['easy', 'normal', 'hard'];
  function voiceCmd(t, run) {
    const go = (said, fn) => { if (run) fn(); return said; };
    if (/\b(rematch|restart|start over|new fight|fight again|run it back)\b/.test(t)) return go('Rematch. Gloves up.', () => begin());
    if (/\b(resume|continue|unpause|carry on|keep going)\b/.test(t)) return go('Back to it.', () => { if (state === 'paused') resume(); });
    if (/\b(pause|time ?out|hold on|stop the (fight|game|match))\b/.test(t)) return go('Paused.', () => { if (state !== 'paused' && state !== 'menu' && state !== 'over') pause(); });
    if (/\b(start|begin)\b|^(let'?s )?fight$|let'?s go|ding ding|ring the bell/.test(t)) {
      return go(state === 'paused' ? 'Back to it.' : (state === 'menu' || state === 'over') ? 'Round one. Fight!' : 'Already fighting. Hands up.', () => { if (state === 'paused') resume(); else if (state === 'menu' || state === 'over') begin(); });
    }
    if (/\b(real( world| life)?|my room|passthrough)\b( mode)?/.test(t)) return go('Real world mode.', () => setMode('real'));
    if (/\b(ring|arena)( mode)?\b/.test(t)) return go('Ring mode.', () => setMode('ring'));
    if (/\b(harder|tougher|level up)\b/.test(t)) { const id = ORDER[Math.min(2, ORDER.indexOf(level) + 1)]; return go(`${LEVELS[id].name} it is.`, () => setLevel(id)); }
    if (/\b(easier|level down)\b/.test(t)) { const id = ORDER[Math.max(0, ORDER.indexOf(level) - 1)]; return go(`${LEVELS[id].name} it is.`, () => setLevel(id)); }
    if (/\b(champion|champ|hardest)\b/.test(t)) return go('Champion. Good luck.', () => setLevel('hard'));
    if (/\b(easy|easiest|beginner)\b/.test(t)) return go('Easy it is.', () => setLevel('easy'));
    if (/\b(pro|normal|medium)\b/.test(t)) return go('Pro it is.', () => setLevel('normal'));
    if (/how am i doing|who'?s winning|score|my health|status/.test(t)) {
      if (state === 'menu') return 'No fight yet. Say start when you are ready.';
      const foeP = Math.round((foe.hp / foe.maxHp) * 100);
      return `Round ${round}. You are at ${Math.round(you)} percent, ${FOE_NAME} at ${foeP}. Landed ${stats ? stats.landed : 0} of ${stats ? stats.thrown : 0}.`;
    }
    return null;
  }

  const api = {
    get isOpen() { return open; },
    voiceMatch: (t) => voiceCmd(t, false),
    voice: (t) => voiceCmd(t, true),
    voiceState: () => ({ game: 'boxing', state, mode, level: LEVELS[level].name, round, you: Math.round(you), foe: Math.round((foe.hp / foe.maxHp) * 100), downs: [youDowns, foe.downs], landed: stats ? stats.landed : 0, thrown: stats ? stats.thrown : 0 }),
    get state() { return state; },
    get stats() {
      return {
        state, mode, round, clock: +clock.toFixed(1), you: +you.toFixed(1), foe: +foe.hp.toFixed(1), foeAct: foe.act, frame: foe.frame,
        downs: [youDowns, foe.downs], frames: framesReady, gloves: gloves.map((g) => +g.vis.toFixed(2)), stam: Math.round(stam), combo,
        locks: fists.map((f) => f.lock), punching: gloves.map((g) => g.punching), ...(stats || {}),
      };
    },
    // test hooks
    debug: { foe, fists, gloves, throwPunch, startPunch, aimAt, get aim() { return lastAim; }, setMode: (m) => { mode = m; }, hitYou: (n) => { you = Math.max(0, you - n); if (you <= 0) knockdownYou(); } },
    open() {
      if (open) return;
      open = true;
      root.visible = true;
      hud.visible = true;
      if (ctx.home.isOpen) ctx.home.close();
      prevEnv = ctx.env.currentId && ctx.env.currentId !== 'ring' ? ctx.env.currentId : (ctx.settings.env !== 'ring' ? ctx.settings.env : 'forest');
      prevImm = ctx.immersion.target;
      ctx.hands.sendHz = 30;
      ctx.hands.hideSkeleton = true;
      state = 'menu';
      loadFrames();
      // the opponent stands there while you choose
      stage();
      act('idle', 0);
      setFrame('guard');
      foe.fade = 1;
      foe.fall = 0;
      foe.ang = 0;
      foe.dist = 2.5;
      showPanel();
      studio();
      ctx.sound.whoosh();
    },
    close() {
      if (!open) return;
      open = false;
      presence.hide();
      root.visible = false;
      hud.visible = false;
      for (const g of gloves) g.group.visible = false;
      sfx.crowdOff();
      try { speechSynthesis.cancel(); } catch (_) { /* none */ }
      ctx.gaze.handsOff = false;
      ctx.gaze.hideReticles = false;
      ctx.hands.sendHz = 24;
      ctx.hands.hideSkeleton = false;
      if (envTex && ctx.scene.environment === envTex) ctx.scene.environment = prevSceneEnv;
      // put your world back the way it was
      if (prevImm > 0) ctx.setEnvironment(prevEnv);
      else { ctx.immersion.set(0); ctx.settings.env = prevEnv; ctx.saveSettings(); }
      state = 'menu';
    },
    start(m) { if (m) mode = m; if (!open) api.open(); begin(); },
    update(t, dt) {
      presence.update(dt);
      if (!open) return;
      dt = Math.min(dt, 0.05);
      ctx.camera.updateMatrixWorld();
      ctx.camera.getWorldPosition(camPos);
      const now = performance.now() / 1000;
      const paused = state === 'paused';
      trackFists(now, paused ? 0 : dt);
      // gloves (ring mode only: in your room your own hands are the fists)
      const live = state !== 'menu' && state !== 'paused' && state !== 'over';
      gloves.forEach((g, i) => g.update(dt, fists[i].P, mode === 'ring' && fists[i].ok && live));
      // the lock markers: on him where each open hand is aiming
      markers.forEach((m, i) => {
        const f = fists[i];
        const on = mode === 'ring' && state === 'fight' && f.ok && f.aiming && f.lock && !gloves[i].punching && foe.act !== 'down';
        m.material.opacity = damp(m.material.opacity, on ? 0.75 : 0, 14, dt);
        m.visible = m.material.opacity > 0.02;
        if (!m.visible || !f.lock) return;
        f.pulse = Math.max(0, f.pulse - dt * 5);
        root.worldToLocal(zonePoint(f.lock, gloves[i].side || 1, m.position));
        m.scale.setScalar((f.lock === 'head' ? 0.15 : 0.24) * (1 + 0.35 * f.pulse));
      });
      if (now - stamUsedT > 0.35) stam = Math.min(100, stam + 16 * dt);
      gestures(dt);
      // knockdown slow motion; hit-stop freezes him for a beat
      let gdt = dt;
      if (slowT > 0) { slowT -= dt; gdt = dt * 0.35; }
      let fdt = gdt;
      if (foe.freeze > 0) { foe.freeze -= dt; fdt = gdt * 0.05; }
      if (!paused) {
        updateBout(gdt);
        updateFoe(fdt, t);
        if (arena && mode === 'ring') arena.update(gdt);
      }
      // you: red at the edges when hit, the view jolts, darkens when you're down or hurting
      hurtK = Math.max(0, hurtK - dt * 1.6);
      shake = Math.max(0, shake - dt * 3.5);
      const low = you < 30 && state === 'fight' ? 0.25 + 0.15 * Math.sin(t * 6) : 0;
      if (you < 30 && state === 'fight' && now - lastBeat > 0.9) { lastBeat = now; sfx.beat(); }
      hurtV.material.opacity = Math.max(hurtK * 0.9, low);
      const down = state === 'pdown' ? 0.55 : state === 'koWait' && you <= 0 ? 0.75 : 0;
      dark.material.opacity = damp(dark.material.opacity, down, 4, dt);
      jolt = Math.max(0, jolt - dt * 9);
      root.position.set(Math.sin(t * 61) * 0.03 * shake + Math.sin(t * 83) * 0.004 * jolt, Math.cos(t * 47) * 0.025 * shake - 0.01 * jolt, 0);
      // knocked down: the world tilts as you go to the canvas
      root.rotation.z = damp(root.rotation.z, state === 'pdown' ? 0.35 : 0, 3, dt);
      if (messageT > 0) { messageT -= dt; if (messageT <= 0) { message = ''; sub = ''; } }
      sizeHud();
      board.visible = state !== 'menu';
      drawBoard();
      updateBars(dt);
      drawMsg();
    },
  };
  return api;
}
