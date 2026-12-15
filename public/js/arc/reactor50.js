// Mark 50 Arc Reactor: a customisable chest reactor for ARC, built from 4 swappable layers.
//   1 Housing (stepped triangular shell)   2 Bezel   3 Frame (V lattice)   4 Core (triangular field)
// Shaped after the Mark 50 chest reactor: an inverted rounded triangle with a machined crown.
// "Open it" (or ARC's explode, or a pinch on it) fans the layers out. Pinch a layer and it pops
// forward with its 3 options beside it: pick one and that layer is rebuilt in place.
// Your build is remembered (localStorage). Textures: assets/game/reactor-*.jpg (made with Codex).
import * as THREE from 'three';
import { makeButton, roundRect, drawGlass, clamp, damp } from '../ui.js';

const STORE = 'neoview.reactor50.v2';
const RAJ = (w, px) => `${w} ${Math.round(px)}px Rajdhani, -apple-system, "Segoe UI", sans-serif`;
const ORB = (w, px) => `${w} ${Math.round(px)}px Orbitron, "SF Mono", ui-monospace, monospace`;

export const LAYERS = [
  { id: 'housing', name: 'Housing', words: ['housing', 'casing', 'case', 'shell'], options: [
    { id: 'silver', name: 'Mark 50 Silver', note: 'Stepped nano-silver shell, crown and side ribs' },
    { id: 'stealth', name: 'Stealth Black', note: 'Same shell in dark gunmetal nanotech' },
    { id: 'redgold', name: 'Red and Gold', note: 'Red armor shell with a gold crown' },
  ] },
  { id: 'coil', name: 'Bezel', words: ['bezel', 'rim', 'coil', 'coils', 'ring'], options: [
    { id: 'silver', name: 'Silver Bezel', note: 'Stepped titanium inner rim' },
    { id: 'gold', name: 'Gold Bezel', note: 'Stepped gold-alloy inner rim' },
    { id: 'copper', name: 'Copper Coil', note: 'Round ring of ten copper windings' },
  ] },
  { id: 'frame', name: 'Frame', words: ['frame', 'lattice', 'inner frame', 'stator'], options: [
    { id: 'v', name: 'V Lattice', note: 'Mark 50 V lattice with side braces' },
    { id: 'tri', name: 'Tri Spoke', note: 'Three-spoke titanium frame' },
    { id: 'turbine', name: 'Turbine', note: 'Twelve spinning blades' },
  ] },
  { id: 'core', name: 'Core', words: ['core', 'cell', 'power core', 'field'], options: [
    { id: 'blue', name: 'Blue Field', note: 'Triangular blue nano field', color: 0x2fb6ff },
    { id: 'plasma', name: 'Arc Plasma', note: 'Round white-blue plasma cell', color: 0x8fe6ff },
    { id: 'red', name: 'Red Overcharge', note: 'Overcharged red field, pulsing', color: 0xff4630 },
  ] },
];

// ---- textures + materials ----
const loader = new THREE.TextureLoader();
const texCache = {};
function tex(name, color = true, repeat = 1) {
  const key = `${name}|${repeat}`;
  if (texCache[key]) return texCache[key];
  const t = loader.load(`assets/game/${name}.jpg`, undefined, undefined, () => {});
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return (texCache[key] = t);
}
function materials() {
  const n = new THREE.Vector2(0.8, 0.8);
  return {
    nano: new THREE.MeshPhysicalMaterial({ map: tex('reactor-nano'), normalMap: tex('reactor-nano-normal', false), normalScale: n, metalness: 0.9, roughness: 0.38, clearcoat: 0.35, clearcoatRoughness: 0.2, envMapIntensity: 1.4 }),
    titanium: new THREE.MeshPhysicalMaterial({ map: tex('reactor-titanium'), normalMap: tex('reactor-titanium-normal', false), normalScale: n, metalness: 1, roughness: 0.26, envMapIntensity: 1.6 }),
    copper: new THREE.MeshStandardMaterial({ map: tex('reactor-copper', true, 1), metalness: 1, roughness: 0.32, envMapIntensity: 1.5 }),
    gold: new THREE.MeshPhysicalMaterial({ map: tex('armor-gold'), normalMap: tex('gold-normal', false), normalScale: n, metalness: 1, roughness: 0.27, clearcoat: 0.4, envMapIntensity: 1.6 }),
    carbon: new THREE.MeshPhysicalMaterial({ map: tex('reactor-carbon', true, 2), metalness: 0.35, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.3 }),
    red: new THREE.MeshPhysicalMaterial({ map: tex('armor-red'), normalMap: tex('armor-normal', false), normalScale: n, roughnessMap: tex('armor-rough', false), metalness: 0.55, roughness: 0.9, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.6 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x15171c, metalness: 0.8, roughness: 0.45 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0xcff4ff, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.28, clearcoat: 1, envMapIntensity: 2, depthWrite: false }),
    glow: new THREE.MeshBasicMaterial({ color: 0x58d8ff, toneMapped: false }),
  };
}
const additivePlane = (map, size) => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({
    map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }));
  m.userData.keepMaterial = true;   // ARC's looks (x-ray, wireframe) leave the light alone
  return m;
};

// planar UVs (x, y) for extruded shapes, so the photo textures sit flat on the face
function planarUV(g, scale = 0.5) {
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) * scale + 0.5, p.getY(i) * scale + 0.5);
  uv.needsUpdate = true;
  return g;
}
function extrude(shape, depth, bevel = 0.02) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 48 });
  g.translate(0, 0, -depth / 2);
  return planarUV(g);
}
function polygon(n, r, rot = 0, round = 0) {
  const s = new THREE.Shape();
  const pts = [];
  for (let i = 0; i < n; i++) { const a = rot + (i / n) * Math.PI * 2; pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r)); }
  if (!round) { s.setFromPoints(pts); return s; }
  // rounded corners
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const a = pts[(i + n - 1) % n];
    const b = pts[(i + 1) % n];
    const p1 = p.clone().lerp(a, round);
    const p2 = p.clone().lerp(b, round);
    if (i === 0) s.moveTo(p1.x, p1.y); else s.lineTo(p1.x, p1.y);
    s.quadraticCurveTo(p.x, p.y, p2.x, p2.y);
  }
  s.closePath();
  return s;
}
const circlePath = (r) => { const p = new THREE.Path(); p.absarc(0, 0, r, 0, Math.PI * 2, true); return p; };
const ringShape = (outer, inner) => { const s = new THREE.Shape(); s.absarc(0, 0, outer, 0, Math.PI * 2, false); if (inner > 0) s.holes.push(circlePath(inner)); return s; };

// ---- the layers: each returns a Group facing +Z (front), centred at its own z ----
// Mark 50 geometry: an inverted, rounded triangle (flat top, point down).
const TRI_ROT = -Math.PI / 2;
const tri = (r, round = 0.28) => polygon(3, r, TRI_ROT, round);
function bar(g, mat, x1, y1, x2, y2, w, d, z = 0) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const m = new THREE.Mesh(new THREE.BoxGeometry(len, w, d), mat);
  m.position.set((x1 + x2) / 2, (y1 + y2) / 2, z);
  m.rotation.z = Math.atan2(y2 - y1, x2 - x1);
  g.add(m);
  return m;
}

function buildHousing(id, M) {
  const g = new THREE.Group();
  const shellMat = id === 'stealth' ? M.nano : id === 'redgold' ? M.red : M.titanium;
  const trimMat = id === 'stealth' ? M.titanium : id === 'redgold' ? M.gold : M.nano;
  const crownMat = id === 'redgold' ? M.gold : shellMat;
  // back plate behind the core
  const back = new THREE.Mesh(extrude(tri(1.0), 0.04, 0.01), M.dark);
  back.position.z = -0.1;
  g.add(back);
  // main shell + a stepped bezel in front of it
  const s1 = tri(1.2);
  s1.holes.push(tri(0.98, 0.24));
  g.add(new THREE.Mesh(extrude(s1, 0.14, 0.035), shellMat));
  const s2 = tri(1.08);
  s2.holes.push(tri(0.99, 0.25));
  const step = new THREE.Mesh(extrude(s2, 0.05, 0.012), trimMat);
  step.position.z = 0.1;
  g.add(step);
  // the crown: machined blocks stepping up along the flat top edge
  const top = 0.6;
  // a full-width base strip the crown blocks stand on, chamfered at both ends
  const base = new THREE.Shape();
  base.moveTo(-0.98, 0);
  base.lineTo(0.98, 0);
  base.lineTo(0.9, 0.07);
  base.lineTo(-0.9, 0.07);
  base.closePath();
  const strip = new THREE.Mesh(extrude(base, 0.16, 0.012), trimMat);
  strip.position.set(0, top - 0.04, 0);
  g.add(strip);
  const blocks = [[0, 0.5, 0.13, 0.2], [-0.43, 0.32, 0.09, 0.16], [0.43, 0.32, 0.09, 0.16], [-0.74, 0.2, 0.06, 0.13], [0.74, 0.2, 0.06, 0.13]];
  for (const [x, w, h, d] of blocks) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), crownMat);
    b.position.set(x, top + h / 2 - 0.01, 0.01);
    g.add(b);
  }
  const notch = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.22), M.dark);
  notch.position.set(0, top + 0.1, 0.02);
  g.add(notch);
  for (const sx of [-1, 1]) {
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.04, 0.22), trimMat);
    cap.position.set(sx * 0.18, top + 0.14, 0.02);
    g.add(cap);
  }
  // ribs down both slanted sides
  const corners = [[-1.04, 0.6], [1.04, 0.6]];
  const bottom = [0, -1.2];
  for (const [cx, cy] of corners) {
    const dx = bottom[0] - cx;
    const dy = bottom[1] - cy;
    const L = Math.hypot(dx, dy);
    // outward normal of this side
    const ox = (cx < 0 ? dy : -dy) / L;
    const oy = (cx < 0 ? -dx : dx) / L;
    // layered armor plates along the outside of the side (they widen the shield outline)
    const at = (t, o) => new THREE.Vector2(cx + dx * t + ox * o, cy + dy * t + oy * o);
    for (const [t0, t1, o, z, mat] of [[0.1, 0.82, 0.1, -0.03, trimMat], [0.2, 0.7, 0.16, -0.06, shellMat]]) {
      const pts = [at(t0, -0.02), at(t1, -0.02), at(t1 - 0.06, o), at(t0 + 0.05, o)];
      const plate = new THREE.Mesh(extrude(new THREE.Shape(pts), 0.1, 0.012), mat);
      plate.position.z = z;
      g.add(plate);
    }
    for (let i = 0; i < 5; i++) {
      const t = 0.22 + i * 0.12;
      const px = cx + dx * t + ox * 0.07;
      const py = cy + dy * t + oy * 0.07;
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.035, 0.18), trimMat);
      rib.position.set(px, py, 0);
      rib.rotation.z = Math.atan2(dy, dx) + Math.PI / 2;
      g.add(rib);
    }
  }
  // tab under the bottom point
  const tab = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, 0.12), trimMat);
  tab.position.set(0, -1.0, 0.03);
  g.add(tab);
  return g;
}

function buildCoil(id, M) {
  const g = new THREE.Group();
  if (id === 'copper') {
    const base = new THREE.Mesh(extrude(ringShape(0.74, 0.5), 0.08, 0.01), M.dark);
    base.position.z = -0.05;
    g.add(base);
    const n = 10;
    const rMid = 0.62;
    const arc = (Math.PI * 2 * rMid) / n;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const block = new THREE.Mesh(new THREE.BoxGeometry(arc * 0.72, 0.2, 0.13), M.copper);
      block.position.set(Math.cos(a) * rMid, Math.sin(a) * rMid, 0.02);
      block.rotation.z = a - Math.PI / 2;
      g.add(block);
      const sp = new THREE.Mesh(new THREE.BoxGeometry(arc * 0.12, 0.23, 0.15), M.titanium);
      const b = a + Math.PI / n;
      sp.position.set(Math.cos(b) * rMid, Math.sin(b) * rMid, 0.02);
      sp.rotation.z = b - Math.PI / 2;
      g.add(sp);
    }
    const light = additivePlane(tex('reactor-ring'), 1.62);
    light.position.z = 0.1;
    light.userData.glow = true;
    g.add(light);
    return g;
  }
  // stepped triangular inner rim (two tiers)
  const mat = id === 'gold' ? M.gold : M.titanium;
  const r1 = tri(0.98, 0.25);
  r1.holes.push(tri(0.9, 0.24));
  g.add(new THREE.Mesh(extrude(r1, 0.06, 0.012), mat));
  const r2 = tri(0.9, 0.24);
  r2.holes.push(tri(0.86, 0.23));
  const inner = new THREE.Mesh(extrude(r2, 0.04, 0.006), M.nano);
  inner.position.z = -0.03;
  g.add(inner);
  return g;
}

function buildFrame(id, M) {
  const g = new THREE.Group();
  if (id === 'v') {
    const m = M.titanium;
    const D = 0.05;
    // top bar with the emblem in the middle
    bar(g, m, -0.66, 0.36, 0.66, 0.36, 0.055, D);
    bar(g, m, -0.6, 0.3, 0.6, 0.3, 0.025, D * 0.8);
    const emblem = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, D * 1.4, 16), m);
    emblem.rotation.x = Math.PI / 2;
    emblem.position.set(0, 0.42, 0.005);
    g.add(emblem);
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, D * 1.4, 12), m);
      ear.rotation.x = Math.PI / 2;
      ear.position.set(sx * 0.06, 0.46, 0.005);
      g.add(ear);
    }
    // the double V: from the top corners down to the bottom point
    for (const sx of [-1, 1]) {
      bar(g, m, sx * 0.5, 0.36, sx * 0.03, -0.68, 0.045, D);
      bar(g, m, sx * 0.62, 0.36, sx * 0.1, -0.74, 0.03, D * 0.8);
      // braces out to the sides, parallel to each other
      for (const t of [0.2, 0.45, 0.7]) {
        const x0 = sx * (0.5 + (0.03 - 0.5) * t);
        const y0 = 0.36 + (-0.68 - 0.36) * t;
        bar(g, m, x0, y0, x0 + sx * 0.26, y0 + 0.17, 0.035, D * 0.9);
      }
    }
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, D * 1.3, 16), m);
    foot.rotation.x = Math.PI / 2;
    foot.position.set(0, -0.7, 0);
    g.add(foot);
  } else if (id === 'tri') {
    g.add(new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.03, 12, 64), M.titanium));
    g.add(new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.025, 12, 48), M.titanium));
    for (let i = 0; i < 3; i++) {
      const a = -Math.PI / 2 + (i / 3) * Math.PI * 2;
      bar(g, M.titanium, Math.cos(a) * 0.22, Math.sin(a) * 0.22, Math.cos(a) * 0.62, Math.sin(a) * 0.62, 0.05, 0.05);
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.07, 10), M.gold);
      bolt.position.set(Math.cos(a) * 0.42, Math.sin(a) * 0.42, 0);
      bolt.rotation.x = Math.PI / 2;
      g.add(bolt);
    }
  } else {
    g.add(new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.03, 10, 48), M.titanium));
    g.add(new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.022, 10, 64), M.dark));
    const blades = new THREE.Group();
    blades.userData.spin = true;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 0.012), M.titanium);
      b.position.set(Math.cos(a) * 0.34, Math.sin(a) * 0.34, 0);
      b.rotation.set(0, 0, a - Math.PI / 2);
      b.rotateY(0.65);
      blades.add(b);
    }
    g.add(blades);
  }
  return g;
}

function buildCore(id, M) {
  const g = new THREE.Group();
  if (id === 'plasma') {
    const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.32, 0.08, 48), M.titanium);
    socket.rotation.x = Math.PI / 2;
    socket.position.z = -0.02;
    g.add(socket);
    const cell = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.05, 48), M.glow);
    cell.rotation.x = Math.PI / 2;
    cell.position.z = 0.03;
    cell.userData.glow = true;
    g.add(cell);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.28, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2), M.glass);
    dome.rotation.x = Math.PI / 2;
    dome.scale.set(1, 0.45, 1);
    dome.position.z = 0.02;
    g.add(dome);
    const face = additivePlane(tex('reactor-core'), 1.0);
    face.position.z = 0.1;
    face.userData.glow = true;
    face.userData.face = true;
    g.add(face);
    return g;
  }
  // the Mark 50's triangular nano field: a lit panel with a fine honeycomb in it
  const shape = tri(0.9, 0.24);
  const base = new THREE.Mesh(new THREE.ShapeGeometry(shape, 24), M.glow);
  base.userData.glow = true;
  base.position.z = -0.04;
  g.add(base);
  const geo = planarUV(new THREE.ShapeGeometry(shape, 24), 0.55);
  const field = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    map: tex('reactor-hexglow'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }));
  field.userData.keepMaterial = true;
  field.userData.glow = true;
  field.userData.face = true;
  field.position.z = -0.02;
  g.add(field);
  const bloom = additivePlane(tex('reactor-core'), 1.3);
  bloom.position.set(0, -0.05, -0.01);
  bloom.userData.glow = true;
  bloom.userData.face = true;
  g.add(bloom);
  return g;
}
const BUILD = { housing: buildHousing, coil: buildCoil, frame: buildFrame, core: buildCore };
// the core sits behind the lattice (as on the real reactor), the bezel in front of the shell
const BASE_Z = { housing: 0, coil: 0.04, frame: 0.1, core: 0.0 };
// opened, back to front: shell, core, then the see-through bezel and lattice (so nothing hides the core)
const _toV = new THREE.Vector3();
const OPEN_ORDER = { housing: 0, core: 1, coil: 2, frame: 3 };

// ---------------------------------------------------------------------------
export function buildReactor50(ctx) {
  const M = materials();
  let built = null;
  const content = new THREE.Group();
  const turn = new THREE.Group();      // turns to a 3/4 view while open
  content.add(turn);
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (_) { saved = {}; }
  const choice = {};
  for (const L of LAYERS) choice[L.id] = L.options.some((o) => o.id === saved[L.id]) ? saved[L.id] : L.options[0].id;

  const light = new THREE.PointLight(0x58d8ff, 0.4, 1.2, 2);
  light.position.z = 0.4;
  turn.add(light);

  const layers = LAYERS.map((L, i) => {
    const holder = new THREE.Group();
    holder.userData.layer = L.id;
    turn.add(holder);
    return { L, i, holder, model: null, pop: 0, flash: 0 };
  });
  const parts = layers.map((ly) => ({ name: '', anchor: ly.holder, level: 1, meshes: [], info: '' }));

  function optionOf(ly) { return ly.L.options.find((o) => o.id === choice[ly.L.id]); }
  function coreColor() { return LAYERS[3].options.find((o) => o.id === choice.core).color; }

  function rebuild(ly) {
    if (ly.model) {
      ly.holder.remove(ly.model);
      ly.model.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.userData.keepMaterial) o.material.dispose(); });
    }
    ly.model = BUILD[ly.L.id](choice[ly.L.id], M);
    ly.model.traverse((o) => { o.userData.layer = ly.L.id; });
    ly.holder.add(ly.model);
    ly.flash = 1;
    const opt = optionOf(ly);
    const p = parts[ly.i];
    p.name = `${ly.L.name}: ${opt.name}`;
    p.info = opt.note;
    p.meshes = [];
    ly.model.traverse((o) => { if (o.isMesh) p.meshes.push(o); });
    recolor();
    // let ARC restyle the new parts in the current look (AR hologram, x-ray, wireframe)
    if (built && built.onRebuild) built.onRebuild();
  }
  function recolor() {
    const c = new THREE.Color(coreColor());
    M.glow.color.copy(c).multiplyScalar(1.15);
    light.color.copy(c);
    for (const ly of layers) {
      if (!ly.model) continue;
      ly.model.traverse((o) => {
        if (o.userData.glow && o.material && o.userData.keepMaterial) o.material.color.copy(c).lerp(new THREE.Color(0xffffff), o.userData.face ? 0.35 : 0.1);
      });
    }
  }
  for (const ly of layers) rebuild(ly);

  // ---- options panel (beside the model): the selected layer's 3 choices ----
  let selected = null;               // the layer whose options are showing
  const overlay = new THREE.Group();
  overlay.visible = false;
  const title = makeButton(ctx, { w: 0.2, h: 0.05, ppm: 1100, onSelect: () => select(null), draw: (c, W, H) => drawTitle(c, W, H) });
  title.position.y = 0.1;
  overlay.add(title);
  const optBtns = [0, 1, 2].map((k) => {
    const b = makeButton(ctx, {
      w: 0.2, h: 0.052, ppm: 1100, grow: 0.06, lift: 0.006,
      onSelect: () => { const ly = layers.find((x) => x.L.id === selected); if (ly) setChoice(ly.L.id, ly.L.options[k].id, true); },
      draw: (c, W, H) => drawOpt(c, W, H, k),
    });
    b.position.y = 0.04 - k * 0.062;
    overlay.add(b);
    return b;
  });
  overlay.traverse((o) => { o.userData.keepMaterial = true; });

  function drawTitle(c, W, H) {
    const ly = layers.find((x) => x.L.id === selected);
    drawGlass(c, W, H, H * 0.3, { tint: [10, 24, 34], alpha: 0.85, border: 0.35 });
    c.fillStyle = '#6ff0ff';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = ORB(700, H * 0.36);
    c.fillText(ly ? `LAYER ${ly.i + 1} · ${ly.L.name.toUpperCase()}` : '', W / 2, H / 2);
  }
  function drawOpt(c, W, H, k) {
    const ly = layers.find((x) => x.L.id === selected);
    if (!ly) return;
    const o = ly.L.options[k];
    const on = choice[ly.L.id] === o.id;
    roundRect(c, 2, 2, W - 4, H - 4, H * 0.28);
    c.fillStyle = on ? 'rgba(111,240,255,0.85)' : 'rgba(12,22,30,0.82)';
    c.fill();
    c.lineWidth = Math.max(1.5, H * 0.04);
    c.strokeStyle = on ? '#e9fdff' : 'rgba(111,240,255,0.45)';
    c.stroke();
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillStyle = on ? '#04121a' : '#ffffff';
    c.font = RAJ(700, H * 0.42);
    c.fillText(o.name, H * 0.35, H * 0.36);
    c.font = RAJ(500, H * 0.27);
    c.fillStyle = on ? 'rgba(4,18,26,0.8)' : 'rgba(200,240,255,0.7)';
    c.fillText(o.note, H * 0.35, H * 0.72);
  }
  function redrawPanel() { title.userData.redraw(); optBtns.forEach((b) => b.userData.redraw()); }

  // ---- state ----
  let openT = 0;
  let arcExplode = 0;
  let openK = 0;
  let spinT = 0;
  const holdOpen = () => openT > 0.5 || arcExplode > 0.5;

  function setOpen(v) {
    openT = v ? 1 : 0;
    if (!v) select(null);
    openAction.value = !!v;
    ctx.sound.blip(v ? 520 : 740, 0.25, 0.05, 'sine', v ? 1.6 : 0.6);
  }
  function select(id) {
    selected = id;
    overlay.visible = !!id;
    if (id) { redrawPanel(); ctx.sound.blip(880, 0.1, 0.04, 'sine', 1.3); }
  }
  function setChoice(layerId, optId, fromPanel = false) {
    const ly = layers.find((x) => x.L.id === layerId);
    const o = ly && ly.L.options.find((x) => x.id === optId || x.name.toLowerCase() === String(optId).toLowerCase());
    if (!o) return false;
    if (choice[layerId] !== o.id) {
      choice[layerId] = o.id;
      try { localStorage.setItem(STORE, JSON.stringify(choice)); } catch (_) { /* private mode */ }
      rebuild(ly);
      ctx.sound.blip(1180, 0.18, 0.05, 'triangle', 0.7);
    }
    const a = actions.find((x) => x.id === layerId);
    if (a) a.value = o.name;
    if (fromPanel || selected) { selected = layerId; overlay.visible = true; redrawPanel(); }
    return true;
  }

  // ARC actions: open toggle + one choice per layer (voice: "change the core to red overcharge")
  const openAction = { id: 'open', label: 'Reactor', kind: 'toggle', value: false, words: ['open', 'split', 'split it', 'split open', 'close it'] };
  const actions = [openAction, ...LAYERS.map((L) => ({
    id: L.id, label: L.name, kind: 'choice', options: L.options.map((o) => o.name),
    value: L.options.find((o) => o.id === choice[L.id]).name, words: L.words,
  }))];

  built = {
    content,
    radius: 1.15,
    parts,
    actions,
    overlay,
    get holdStill() { return holdOpen(); },
    act(id, value) {
      if (id === 'open') { setOpen(!!value); return; }
      const L = LAYERS.find((x) => x.id === id);
      if (L) setChoice(id, L.options.find((o) => o.name === value)?.id || value);
    },
    explode(k) { arcExplode = k; if (k < 0.05 && openT < 0.5) select(null); },
    // a pinch on the model: closed → open it; open → select / deselect the layer you hit
    pick(object) {
      let layer = null;
      for (let o = object; o && !layer; o = o.parent) layer = o.userData.layer || null;
      if (!holdOpen()) { setOpen(true); return true; }
      if (!layer) return false;
      select(selected === layer ? null : layer);
      return true;
    },
    update(dt, t) {
      // Opening is a short sequence: turn 90° to a side view, then the layers slide apart one by
      // one (a click each), then the reactor settles at an angle so every layer's face shows.
      // Closing plays it backwards.
      const goal = Math.max(openT, arcExplode > 0.5 ? 1 : 0);
      openK = goal > openK ? Math.min(goal, openK + dt / 2.6) : Math.max(goal, openK - dt / 1.8);
      const ss = (a, b, x) => { const u = clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
      const angle = -Math.PI / 2 * ss(0, 0.3, openK) + (Math.PI / 2 - 1.1) * ss(0.86, 1, openK);
      turn.rotation.y = angle;
      turn.rotation.x = 0.06 * ss(0.86, 1, openK);
      const toViewer = _toV.set(Math.sin(-angle), 0, Math.cos(-angle));
      for (const ly of layers) {
        const sel = selected === ly.L.id;
        ly.pop = damp(ly.pop, sel ? 1 : 0, 8, dt);
        const j = OPEN_ORDER[ly.L.id];
        const sep = ss(0.3 + j * 0.13, 0.5 + j * 0.13, openK);
        if ((sep > 0.5) !== !!ly.out) { ly.out = sep > 0.5; ctx.sound.blip(ly.out ? 900 + j * 120 : 700 - j * 60, 0.07, 0.035, 'square', 0.6); }
        // separated along the reactor's depth axis, which the 90° turn lays across your view
        ly.holder.position.set(0, ly.pop * 0.42, BASE_Z[ly.L.id] + (j - 1.5) * 0.85 * sep);
        ly.holder.position.addScaledVector(toViewer, ly.pop * 0.6);
        // a selected layer lifts out and turns to face you
        ly.holder.rotation.y = -angle * ly.pop;
        ly.holder.scale.setScalar(1 + 0.1 * ly.pop + 0.12 * ly.flash);
        ly.flash = Math.max(0, ly.flash - dt * 2.5);
        const dim = selected && !sel ? 0.45 : 1;
        ly.model.traverse((o) => {
          if (o.userData.spin) o.rotation.z += dt * 2.4;
          if (o.userData.keepMaterial && o.material) o.material.opacity = dim * (o.userData.face ? 0.85 + 0.15 * Math.sin(t * (choice.core === 'red' ? 9 : 3)) : 1);
        });
      }
      const pulse = choice.core === 'red' ? 0.75 + 0.25 * Math.sin(t * 9) : 0.92 + 0.08 * Math.sin(t * 3);
      light.intensity = 0.45 * pulse;
      spinT += dt;
    },
    dispose() {
      for (const ly of layers) ly.model.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      for (const m of Object.values(M)) m.dispose();
      overlay.traverse((o) => { if (o.isMesh) ctx.gaze.remove(o); });
    },
  };
  return built;
}
