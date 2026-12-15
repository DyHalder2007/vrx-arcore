// ARC in NeoView: the 3D models of ARC (the user's Augmented Reality Command Center), on a
// holographic stage in front of you, with ARC's own controls.
//  · Models, hologram looks, studio lighting and catalog are ARC's own code (js/arc/arc-models.js,
//    bundled from ARC's source), so they look and behave exactly as in ARC.
//  · Hands (ARC's gesture logic): pinch the model to grab and move it (turn your hand to roll it),
//    fist to free-rotate, pinch with both hands to scale, hold an open palm to stop, swipe an open
//    palm for the next / previous model. A quick pinch on a part (faceplate, repulsors…) triggers it.
//  · Voice: JARVIS passes ARC phrases here ("AR mode", "explode it", "open the faceplate"…).
import * as THREE from 'three';
import { canvasPlane, makeButton, iconButton, closeButton, placeInFront, Presence, drawGlass, roundRect, fitText, damp, clamp } from '../ui.js';
import { drawIcon } from '../icons.js';
import { buildReactor50 } from '../arc/reactor50.js';

// NeoView's own customisable models, shown alongside ARC's catalog.
const CUSTOM = {
  mark50_reactor: { name: 'Mark 50 Arc Reactor', collection: 'ironman', build: buildReactor50 },
};
export function customModelId(text) {
  const t = ` ${String(text).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ')} `;
  if ((/ mark ?(50|fifty|l) /.test(t) && / reactors? /.test(t)) || / mark50 reactor /.test(t) || / custom(i[sz]ed?|i[sz]able)? (arc )?reactor /.test(t)) return 'mark50_reactor';
  return null;
}

const CYAN = '#6fd8ff';
const AMBER = '#ffb347';
const ORB = (w, px) => `${w} ${Math.round(px)}px Orbitron, "SF Mono", ui-monospace, monospace`;
const RAJ = (w, px) => `${w} ${Math.round(px)}px Rajdhani, -apple-system, "Segoe UI", sans-serif`;
const R = 0.3;               // model size on the stage (bounding radius, metres)
const LIST_ROWS = 9;
const ACTION_SLOTS = 6;
const LOOKS = [
  { id: 'solid', label: 'Solid', look: { style: 'solid', ar: false } },
  { id: 'ar', label: 'AR', look: { style: 'solid', ar: true } },
  { id: 'wire', label: 'Wire', look: { style: 'wireframe', ar: false } },
  { id: 'xray', label: 'X-ray', look: { style: 'xray', ar: false } },
];

let libPromise = null;
export const loadArc = () => libPromise || (libPromise = import('../arc/arc-models.js'));

const wrapAngle = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

export function createArc(ctx) {
  const stage = new THREE.Group();
  stage.visible = false;
  ctx.world.add(stage);
  const ui = new THREE.Group();
  stage.add(ui);
  const presence = new Presence(ui);

  let lib = null;
  let open = false;
  let collection = 'all';
  let page = 0;
  let items = [];            // [{ id, name }] in the current collection
  let cur = null;            // { id, name, built, entry, undoLook, parts, actions }
  let loading = null;        // id being built
  let lookId = 'solid';
  let spin = true;
  let labelsOn = true;
  let explodeT = 0;
  let explode = 0;
  let focus = null;          // focused part
  let envTex = null;
  let userModels = [];
  let lastHands = null;
  let lastId = null;         // reopening ARC brings back the last model
  let ready = null;          // settles once ARC has opened (and shown its first model)

  // ---- the model on its turntable ----
  const holder = new THREE.Group();     // moved / turned / scaled by your hands
  holder.position.set(0, 0.02, 0);
  stage.add(holder);
  const fit = new THREE.Group();        // normalises the model to the stage size
  holder.add(fit);
  const target = { pos: holder.position.clone(), quat: new THREE.Quaternion(), scale: 1 };

  // pick proxy: pinch anywhere on the model
  const proxy = new THREE.Mesh(new THREE.SphereGeometry(R * 1.05, 16, 12),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }));
  holder.add(proxy);

  // turntable: glowing rings under the model
  const table = new THREE.Group();
  table.position.y = -R - 0.06;
  stage.add(table);
  const ringMat = (o) => new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const rings = [[0.27, 0.285, 0.9], [0.31, 0.314, 0.5], [0.2, 0.205, 0.35]].map(([a, b, o], i) => {
    const m = new THREE.Mesh(new THREE.RingGeometry(a, b, 96, 1, 0, i === 1 ? Math.PI * 1.6 : Math.PI * 2), ringMat(o));
    m.rotation.x = -Math.PI / 2;
    table.add(m);
    return m;
  });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.27, 64), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float uTime; varying vec2 vUv;
      void main(){ vec2 p = vUv * 2.0 - 1.0; float r = length(p);
        float grid = step(0.94, fract(r * 9.0 - uTime * 0.3)) * 0.35 + step(0.97, fract(atan(p.y, p.x) * 3.8197)) * 0.2;
        float a = (0.07 + grid) * smoothstep(1.0, 0.6, r);
        gl_FragColor = vec4(vec3(0.43, 0.85, 1.0) * a, a); }`,
  }));
  disc.rotation.x = -Math.PI / 2;
  table.add(disc);
  // soft light beam rising from the table
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.5, 48, 1, true), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 vUv; void main(){ float a = pow(1.0 - vUv.y, 3.0) * 0.12; gl_FragColor = vec4(vec3(0.43, 0.85, 1.0) * a, a); }',
  }));
  beam.position.y = 0.25;
  table.add(beam);

  // "materialising" scan while a model is built
  const scan = new THREE.Mesh(new THREE.RingGeometry(R * 0.98, R * 1.02, 96), ringMat(0.9));
  scan.rotation.x = -Math.PI / 2;
  scan.visible = false;
  stage.add(scan);

  // studio light (ARC's rig) aimed at the model
  let rig = null;

  // ---- labels (AR mode): ARC's labelled parts, in two columns beside the model ----
  const labelGroup = new THREE.Group();
  stage.add(labelGroup);
  const labelPool = [];
  function labelSlot(i) {
    if (labelPool[i]) return labelPool[i];
    const plane = canvasPlane(0.17, 0.034, null, { ppm: 1400 });
    plane.material.depthTest = false;
    plane.renderOrder = 50;
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.7, depthTest: false }));
    line.renderOrder = 49;
    const dotM = new THREE.Mesh(new THREE.CircleGeometry(0.004, 12), new THREE.MeshBasicMaterial({ color: AMBER, depthTest: false }));
    dotM.renderOrder = 51;
    labelGroup.add(plane, line, dotM);
    labelPool[i] = { plane, line, dot: dotM, text: '' };
    return labelPool[i];
  }

  // ---- panels ----
  const panel = (w, h, x, ry) => {
    const g = new THREE.Group();
    g.position.set(x, 0.02, 0.08);
    g.rotation.y = ry;
    const bg = canvasPlane(w, h, null, { ppm: 900 });
    ctx.gaze.add(bg);
    g.add(bg);
    ui.add(g);
    return { g, bg, w, h };
  };
  const left = panel(0.4, 0.62, -0.62, 0.42);
  const right = panel(0.4, 0.62, 0.62, -0.42);

  const pill = (w, h, label, onSelect, on = () => false) => makeButton(ctx, {
    w, h, onSelect, grow: 0.05, lift: 0.006,
    draw: (c, W, H) => {
      const active = on();
      const text = typeof label === 'function' ? label() : label;
      roundRect(c, 2, 2, W - 4, H - 4, H * 0.28);
      c.fillStyle = active ? 'rgba(111,216,255,0.9)' : 'rgba(111,216,255,0.08)';
      c.fill();
      c.lineWidth = Math.max(1.5, H * 0.04);
      c.strokeStyle = active ? 'rgba(255,255,255,0.7)' : 'rgba(111,216,255,0.45)';
      c.stroke();
      c.fillStyle = active ? '#04121c' : '#eafaff';
      c.textBaseline = 'middle';
      c.textAlign = 'center';
      c.font = RAJ(600, fitText(c, text, 600, H * 0.46, W - H * 0.5));
      c.fillText(text, W / 2, H / 2 + H * 0.04);
    },
  });

  // library: collection switcher + list
  const collPrev = iconButton(ctx, { size: 0.042, icon: 'back', onSelect: () => stepCollection(-1) });
  const collNext = iconButton(ctx, { size: 0.042, icon: 'back', onSelect: () => stepCollection(1) });
  collNext.rotation.z = Math.PI;
  collPrev.position.set(-0.165, 0.2, 0.004);
  collNext.position.set(0.165, 0.2, 0.004);
  left.g.add(collPrev, collNext);
  const rows = [];
  for (let i = 0; i < LIST_ROWS; i++) {
    const b = pill(0.34, 0.042, () => (items[page * LIST_ROWS + i] || {}).name || '', () => {
      const it = items[page * LIST_ROWS + i];
      if (it) show(it.id);
    }, () => { const it = items[page * LIST_ROWS + i]; return !!(it && cur && it.id === cur.id); });
    b.position.set(0, 0.145 - i * 0.048, 0.004);
    left.g.add(b);
    rows.push(b);
  }
  const pageUp = iconButton(ctx, { size: 0.036, icon: 'up', onSelect: () => { page = Math.max(0, page - 1); refreshList(); } });
  const pageDown = iconButton(ctx, { size: 0.036, icon: 'down', onSelect: () => { page = Math.min(pages() - 1, page + 1); refreshList(); } });
  pageUp.position.set(-0.03, -0.285, 0.004);
  pageDown.position.set(0.03, -0.285, 0.004);
  left.g.add(pageUp, pageDown);
  const pages = () => Math.max(1, Math.ceil(items.length / LIST_ROWS));

  // control panel: looks, toggles, the model's own actions
  const lookBtns = LOOKS.map((L, i) => {
    const b = pill(0.085, 0.042, L.label, () => setLook(L.id), () => lookId === L.id);
    b.position.set(-0.135 + i * 0.09, -0.02, 0.004);
    right.g.add(b);
    return b;
  });
  const toggle = (icon, x, onSelect, active) => {
    const b = iconButton(ctx, { size: 0.05, icon, onSelect, active, accent: '#1d8fc0' });
    b.position.set(x, -0.085, 0.004);
    right.g.add(b);
    return b;
  };
  const explodeBtn = toggle('explode', -0.12, () => setExplode(explodeT < 0.5 ? 1 : 0), () => explodeT > 0.5);
  const spinBtn = toggle('spin', -0.06, () => setSpin(!spin), () => spin);
  const labelBtn = toggle('label', 0, () => setLabels(!labelsOn), () => labelsOn);
  const resetBtn = toggle('recenter', 0.06, () => resetView(), null);
  const toggles = [explodeBtn, spinBtn, labelBtn];
  const actionBtns = [];
  for (let i = 0; i < ACTION_SLOTS; i++) {
    const b = pill(0.17, 0.042, () => actionLabel(cur && cur.actions[i]), () => cur && cur.actions[i] && doAction(cur.actions[i]),
      () => { const a = cur && cur.actions[i]; return !!(a && a.kind === 'toggle' && a.value === true); });
    b.position.set(i % 2 ? 0.09 : -0.09, -0.15 - Math.floor(i / 2) * 0.05, 0.004);
    right.g.add(b);
    actionBtns.push(b);
  }

  // bottom bar: previous / next / close
  // The side panels are turned toward you, so their far half is "behind" the glass's centre:
  // draw each glass first and everything on it after, whatever the depth sort says.
  for (const p of [left, right]) {
    p.bg.renderOrder = 1;
    p.g.traverse((o) => { if (o.isMesh && o !== p.bg) o.renderOrder = 2; });
  }

  const bar = new THREE.Group();
  bar.position.set(0, -R - 0.2, 0.12);
  ui.add(bar);
  const prevBtn = iconButton(ctx, { size: 0.06, icon: 'back', onSelect: () => step(-1) });
  const nextBtn = iconButton(ctx, { size: 0.06, icon: 'back', onSelect: () => step(1) });
  nextBtn.rotation.z = Math.PI;
  prevBtn.position.x = -0.2;
  nextBtn.position.x = 0.2;
  const close = closeButton(ctx, { size: 0.052, onSelect: () => api.close() });
  close.position.set(0, -0.07, 0);
  const caption = canvasPlane(0.32, 0.06, null, { ppm: 1100 });
  bar.add(prevBtn, nextBtn, close, caption);

  // ---- drawing ----
  function drawLeft() {
    const coll = collection === 'all' ? 'ALL MODELS' : ((lib && lib.collectionOf(collection)) || { name: collection }).name.toUpperCase();
    left.bg.userData.redraw((c, W, H, u) => {
      drawGlass(c, W, H, 3 * u, { tint: [6, 18, 30], alpha: 0.78, border: 0.35 });
      c.textBaseline = 'middle';
      c.fillStyle = CYAN;
      c.font = ORB(700, H * 0.032);
      c.fillText('ARC · LIBRARY', W * 0.07, H * 0.06);
      drawIcon(c, 'arc', W * 0.9, H * 0.06, H * 0.045, { color: CYAN });
      c.textAlign = 'center';
      c.fillStyle = '#ffffff';
      c.font = ORB(600, H * 0.03);
      c.fillText(coll, W / 2, H * 0.178);
      c.fillStyle = 'rgba(200,240,255,0.55)';
      c.font = RAJ(500, H * 0.026);
      c.fillText(`${items.length} model${items.length === 1 ? '' : 's'}${pages() > 1 ? ` · page ${page + 1}/${pages()}` : ''}`, W / 2, H * 0.215);
    });
  }

  function drawRight() {
    const e = cur && cur.entry;
    right.bg.userData.redraw((c, W, H, u) => {
      drawGlass(c, W, H, 3 * u, { tint: [6, 18, 30], alpha: 0.78, border: 0.35 });
      c.textBaseline = 'middle';
      c.fillStyle = CYAN;
      c.font = ORB(700, H * 0.032);
      c.fillText(loading ? 'MATERIALISING…' : 'DEEP DIVE', W * 0.07, H * 0.06);
      c.fillStyle = '#ffffff';
      c.font = ORB(700, fitText(c, cur ? cur.name.toUpperCase() : '—', 800, H * 0.045, W * 0.8));
      c.fillText(cur ? cur.name.toUpperCase() : '—', W * 0.07, H * 0.125);
      c.fillStyle = AMBER;
      c.font = RAJ(600, H * 0.03);
      c.fillText(e ? e.category.toUpperCase() : cur ? 'YOUR MODEL' : '', W * 0.07, H * 0.172);
      let y = H * 0.225;
      if (focus) {
        c.fillStyle = AMBER;
        c.font = RAJ(600, H * 0.034);
        c.fillText(`▸ ${focus.name}`, W * 0.07, y);
        y += H * 0.045;
        c.fillStyle = 'rgba(230,248,255,0.9)';
        c.font = RAJ(500, H * 0.029);
        for (const l of wrapText(c, focus.info || '', W * 0.86).slice(0, 3)) { c.fillText(l, W * 0.07, y); y += H * 0.038; }
      } else if (e) {
        for (const f of e.facts.slice(0, 4)) {
          c.fillStyle = 'rgba(111,216,255,0.75)';
          c.font = RAJ(600, H * 0.03);
          c.fillText(f.label.toUpperCase(), W * 0.07, y);
          c.fillStyle = '#f2feff';
          c.textAlign = 'right';
          c.fillText(f.value, W * 0.93, y);
          c.textAlign = 'left';
          y += H * 0.042;
        }
      }
      c.fillStyle = 'rgba(111,216,255,0.6)';
      c.font = ORB(600, H * 0.022);
      c.fillText('LOOK', W * 0.07, H * 0.45);
      if (cur && cur.actions.length) c.fillText('CONTROLS', W * 0.07, H * 0.69);
    });
  }

  function drawCaption() {
    caption.userData.redraw((c, W, H) => {
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#eafaff';
      c.font = RAJ(600, H * 0.34);
      c.fillText(loading ? 'Materialising…' : cur ? cur.name : 'ARC', W / 2, H * 0.32);
      c.fillStyle = 'rgba(160,220,255,0.6)';
      const hint = ctx.gaze.usingHand ? 'Pinch: move · Fist: rotate · Both hands: scale · Swipe palm: next' : 'Look at the panels to choose · say "Jarvis, AR mode"';
      c.font = RAJ(500, fitText(c, hint, 500, H * 0.24, W * 0.98));
      c.fillText(hint, W / 2, H * 0.76);
    });
  }

  function wrapText(c, text, maxW) {
    const out = [];
    let line = '';
    for (const w of String(text).split(/\s+/)) {
      const t = line ? `${line} ${w}` : w;
      if (c.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t;
    }
    if (line) out.push(line);
    return out;
  }

  function refreshList() {
    page = clamp(page, 0, pages() - 1);
    for (let i = 0; i < LIST_ROWS; i++) {
      const it = items[page * LIST_ROWS + i];
      rows[i].visible = !!it;
      if (it) rows[i].userData.redraw();
    }
    pageUp.visible = pageDown.visible = pages() > 1;
    drawLeft();
  }

  function refreshControls() {
    for (const b of lookBtns) b.userData.redraw();
    for (const b of toggles) b.userData.redraw();
    for (let i = 0; i < ACTION_SLOTS; i++) {
      const a = cur && cur.actions[i];
      actionBtns[i].visible = !!a;
      if (a) actionBtns[i].userData.redraw();
    }
    drawRight();
    drawCaption();
  }

  // ---- library ----
  const COLLS = () => ['all', ...lib.COLLECTIONS.map((c) => c.id).filter((id) => id !== 'yours' || userModels.length)];
  function itemsOf(id) {
    if (id === 'yours') return userModels.map((m) => ({ id: m.id, name: m.name }));
    const all = lib.OBJECT_CATALOG.filter((e) => lib.BUILDERS[e.id]);
    const list = id === 'all' ? all : all.filter((e) => (lib.collectionOf(id) || { categories: [] }).categories.includes(e.category));
    const out = list.map((e) => ({ id: e.id, name: e.name }));
    for (const [cid, c] of Object.entries(CUSTOM)) if (id === 'all' || id === c.collection) out.unshift({ id: cid, name: c.name });
    return id === 'all' ? out.concat(userModels.map((m) => ({ id: m.id, name: m.name }))) : out;
  }
  function setCollection(id) {
    collection = id;
    items = itemsOf(id);
    page = 0;
    if (cur) { const k = items.findIndex((x) => x.id === cur.id); if (k >= 0) page = Math.floor(k / LIST_ROWS); }
    refreshList();
  }
  function stepCollection(d) {
    const list = COLLS();
    setCollection(list[(list.indexOf(collection) + d + list.length) % list.length]);
  }

  // ---- models ----
  async function show(id) {
    if (!lib) lib = await loadArc();
    if (cur && cur.id === id) return cur.name;
    const user = userModels.find((m) => m.id === id);
    const custom = CUSTOM[id];
    const entry = custom ? null : lib.catalogEntry(id);
    if (!user && !custom && !lib.BUILDERS[id]) return null;
    loading = id;
    scan.visible = true;
    drawRight();
    drawCaption();
    ctx.sound.blip(660, 0.2, 0.04, 'sine', 1.8);
    await new Promise((r) => setTimeout(r, 60)); // let the scan ring show before the heavy build
    let built;
    try {
      built = custom ? custom.build(ctx) : user ? await lib.loadGLB(user.url) : lib.build(id);
    } catch (err) {
      console.warn('[arc] build failed', id, err);
      loading = null;
      scan.visible = false;
      ctx.toast(`Couldn't build ${entry ? entry.name : custom ? custom.name : id}`, 2500);
      return null;
    }
    if (loading !== id) return null; // another model was asked for meanwhile
    unload();
    // centre on what you can see (measured in the model's own space), scale to the stage
    built.content.updateMatrixWorld(true);
    const box = lib.visibleBox(built.content);
    const c = box.getCenter(new THREE.Vector3());
    built.content.position.sub(c);
    fit.add(built.content);
    fit.scale.setScalar(R / Math.max(0.05, built.radius));
    if (built.overlay) stage.add(built.overlay);
    built.onRebuild = () => { if (cur && cur.built === built) applyLook(); };
    cur = {
      id, name: entry ? entry.name : custom ? custom.name : user.name, entry, built,
      parts: built.parts || [], actions: (built.actions || []).slice(),
      undoLook: null, appear: 0,
    };
    focus = null;
    explode = explodeT = 0;
    loading = null;
    scan.visible = true;
    applyLook();
    resetView(true);
    if (collection !== 'all' && !items.some((x) => x.id === id)) setCollection('all');
    else refreshList();
    refreshControls();
    ctx.sound.blip(990, 0.25, 0.04, 'sine', 1.4);
    return cur.name;
  }

  function unload() {
    if (!cur) return;
    if (cur.undoLook) cur.undoLook();
    fit.remove(cur.built.content);
    if (cur.built.overlay) stage.remove(cur.built.overlay);
    if (cur.built.dispose) cur.built.dispose();
    cur.built.content.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
    });
    cur = null;
    for (const l of labelPool) { l.plane.visible = l.line.visible = l.dot.visible = false; }
  }

  function step(d) {
    if (!items.length) return null;
    const k = cur ? items.findIndex((x) => x.id === cur.id) : -1;
    const next = items[(k + d + items.length) % items.length];
    show(next.id);
    return next.name;
  }

  function applyLook() {
    if (!cur) return;
    if (cur.undoLook) cur.undoLook();
    const L = LOOKS.find((x) => x.id === lookId).look;
    const meshes = new Set(focus && focus.meshes ? focus.meshes : []);
    cur.undoLook = lib.applyLook(cur.built, { ...L, color: CYAN }, meshes);
  }
  function setLook(id) { lookId = id; applyLook(); refreshControls(); }
  function setExplode(v) { explodeT = v; refreshControls(); }
  function setSpin(v) { spin = v; refreshControls(); }
  function setLabels(v) { labelsOn = v; refreshControls(); }
  function resetView(instant = false) {
    target.pos.set(0, 0.02, 0);
    target.quat.identity();
    target.scale = 1;
    if (instant) { holder.position.copy(target.pos); holder.quaternion.identity(); holder.scale.setScalar(0.01); }
  }

  function actionLabel(a) {
    if (!a) return '';
    if (a.kind === 'choice') return `${a.label}: ${a.value}`;
    return a.label;
  }
  // ARC's rule: toggles flip, choices step to the next option, triggers fire.
  function doAction(a, value) {
    if (!cur || !cur.built.act) return;
    if (value === undefined) {
      if (a.kind === 'toggle') value = !a.value;
      else if (a.kind === 'choice') { const o = a.options || []; value = o[(o.indexOf(a.value) + 1) % o.length]; } else value = true;
    }
    a.value = value;
    cur.built.act(a.id, value);
    ctx.sound.blip(a.kind === 'toggle' && !value ? 520 : 880, 0.12, 0.04, 'sine', 1.3);
    refreshControls();
  }

  function focusPart(p) {
    focus = p;
    applyLook();
    refreshControls();
  }

  // ---- hands: ARC's gestures ----
  let grab = null;    // { hand, dist, offset, lastRoll, t0, dir0, pointer }
  let twoHand = null; // { d0, s0 }
  const palms = new Map(); // hand → { since, fired, trail[] }
  let swipeCooldown = 0;
  const _v = new THREE.Vector3();
  const _w = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _axis = new THREE.Vector3();
  const _cam = new THREE.Vector3();
  const ray = new THREE.Raycaster();

  ctx.gaze.add(proxy, {
    hitOnly: true, dwell: false, noSnap: true,
    onPress: () => {
      const p = ctx.gaze.pointers.find((q) => q.pressed === proxy);
      if (!p || !p.isHand || !p.src || !cur) return;
      ctx.camera.getWorldPosition(_cam);
      holder.getWorldPosition(_w);
      const dist = _w.distanceTo(_cam);
      grab = { hand: p.src, pointer: p, dist, offset: _w.clone().sub(_v.copy(p.dir).multiplyScalar(dist).add(_cam)), lastRoll: p.src.roll, t0: performance.now(), dir0: p.dir.clone() };
      ctx.sound.tick();
    },
    onRelease: () => endGrab(),
    // head pointer / tap: trigger whatever part you're looking at
    onSelect: () => { const p = ctx.gaze.primary; if (p) clickPart(p.dir); },
  });

  function endGrab() {
    if (!grab) return;
    const g = grab;
    grab = null;
    // a quick pinch that didn't move = a click on the part under your hand (ARC: "pinch the faceplate")
    if (performance.now() - g.t0 < 450 && g.pointer.dir.angleTo(g.dir0) < 0.05) clickPart(g.dir0);
  }

  function clickPart(dir) {
    if (!cur) return false;
    ctx.camera.getWorldPosition(_cam);
    ray.set(_cam, dir);
    const hits = ray.intersectObject(cur.built.content, true);
    if (cur.built.pick) return hits.length ? cur.built.pick(hits[0].object) : cur.built.pick(null);
    for (const h of hits) {
      for (const a of cur.actions) {
        if (!a.parts) continue;
        for (let o = h.object; o; o = o.parent) {
          if (a.parts.includes(o)) { doAction(a); return true; }
        }
      }
      // otherwise focus the nearest labelled part
      let best = null;
      let bd = Infinity;
      for (const p of cur.parts) {
        p.anchor.getWorldPosition(_w);
        const d = _w.distanceTo(h.point);
        if (d < bd) { bd = d; best = p; }
      }
      if (best && bd < R * 0.35) { focusPart(focus === best ? null : best); return true; }
      break;
    }
    return false;
  }

  function handGestures(t, dt) {
    const hands = (ctx.hands && ctx.hands.list) || [];
    const active = hands.filter((h) => h.active);
    // pinch-move: the model follows your hand's ray; turning your hand rolls it
    if (grab) {
      const h = grab.hand;
      if (!h.active || !h.pinching) endGrab();
      else {
        ctx.camera.getWorldPosition(_cam);
        _w.copy(grab.pointer.dir).multiplyScalar(grab.dist).add(_cam).add(grab.offset);
        stage.worldToLocal(_w);
        target.pos.set(_w.x, clamp(_w.y, -0.6, 0.8), _w.z);
        const dRoll = wrapAngle(h.roll - grab.lastRoll);
        grab.lastRoll = h.roll;
        if (Math.abs(dRoll) > 0.004) rotateTarget(viewAxis(), dRoll);
      }
    }
    // two-hand pinch: scale
    const pinchers = active.filter((h) => h.pinching);
    if (pinchers.length === 2) {
      const [a, b] = pinchers;
      const d = Math.hypot(a.cursor.x - b.cursor.x, a.cursor.y - b.cursor.y);
      if (!twoHand) { twoHand = { d0: Math.max(0.02, d), s0: target.scale }; grab = null; } else target.scale = clamp(twoHand.s0 * d / twoHand.d0, 0.3, 4);
    } else twoHand = null;
    // fist: free rotate (ARC: yaw and pitch follow the hand, roll follows the wrist)
    for (const h of active) {
      if (h.pose === 'FIST' && !twoHand) {
        if (h._fist) {
          const dx = h.palmPt.x - h._fist.x;
          const dy = h.palmPt.y - h._fist.y;
          rotateTarget(_axis.set(0, 1, 0), dx * 7);
          rotateTarget(_axis.set(1, 0, 0), dy * 7);
          const dRoll = wrapAngle(h.roll - h._fist.roll);
          if (Math.abs(dRoll) > 0.004) rotateTarget(viewAxis(), dRoll);
          if (spin && (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002)) setSpin(false);
        }
        h._fist = { x: h.palmPt.x, y: h.palmPt.y, roll: h.roll };
      } else h._fist = null;
    }
    // open palm: hold = stop; fast sideways swipe = next / previous model
    const now = performance.now();
    for (const h of hands) {
      let s = palms.get(h);
      if (!h.active || h.pose !== 'OPEN_PALM') { palms.delete(h); continue; }
      if (!s) { s = { since: now, fired: false, trail: [] }; palms.set(h, s); }
      s.trail.push({ t: now, x: h.palmPt.x });
      while (s.trail.length && now - s.trail[0].t > 280) s.trail.shift();
      const first = s.trail[0];
      const dx = h.palmPt.x - first.x;
      const dts = (now - first.t) / 1000;
      if (now > swipeCooldown && dts > 0.08 && Math.abs(dx) > 0.2 && Math.abs(dx) / dts > 0.9) {
        swipeCooldown = now + 800;
        s.trail = [];
        s.fired = true;
        const name = step(dx < 0 ? 1 : -1);
        if (name) ctx.toast(name, 1200);
      } else if (!s.fired && now - s.since > 550 && Math.abs(dx) < 0.06) {
        s.fired = true;
        grab = null;
        twoHand = null;
        if (spin) setSpin(false);
        ctx.toast('Holding still', 1000);
      }
    }
  }

  // axis pointing from you to the model (in stage space): rolling your hand turns the model about it
  function viewAxis() {
    ctx.camera.getWorldPosition(_cam);
    holder.getWorldPosition(_w);
    _axis.copy(_w).sub(_cam).normalize();
    // world → stage directions
    stage.getWorldQuaternion(_q).invert();
    return _axis.applyQuaternion(_q);
  }
  function rotateTarget(axis, angle) {
    _q.setFromAxisAngle(axis, angle);
    target.quat.premultiply(_q);
  }

  // ---- labels ----
  const _c = new THREE.Vector3();
  function updateLabels() {
    const show = open && cur && labelsOn && (lookId === 'ar' || lookId === 'wire' || lookId === 'xray' || focus) && !loading;
    const parts = show ? cur.parts.filter((p) => p.level === 1 || p === focus).slice(0, 12) : [];
    holder.getWorldPosition(_c);
    stage.worldToLocal(_c);
    const radius = R * holder.scale.x;
    // two columns, sorted by height, spread so they never overlap
    const placed = parts.map((p) => {
      p.anchor.getWorldPosition(_w);
      stage.worldToLocal(_w);
      return { p, at: _w.clone(), side: _w.x >= _c.x ? 1 : -1 };
    });
    for (const side of [-1, 1]) {
      const col = placed.filter((x) => x.side === side).sort((a, b) => b.at.y - a.at.y);
      let lastY = Infinity;
      for (const x of col) { x.y = Math.min(x.at.y, lastY - 0.045); lastY = x.y; }
    }
    placed.forEach((x, i) => {
      const L = labelSlot(i);
      // beside the model, but never under the side panels (their inner edges are at about ±0.42)
      const lx = clamp(_c.x + x.side * (radius * 0.8 + 0.1), -0.28, 0.28);
      const lz = _c.z + 0.05 + radius * 0.6; // in front of the model, readable over it
      L.plane.position.set(lx, x.y, lz);
      L.dot.position.copy(x.at);
      const pos = L.line.geometry.attributes.position;
      pos.setXYZ(0, x.at.x, x.at.y, x.at.z);
      pos.setXYZ(1, lx - x.side * 0.085, x.y, lz);
      pos.needsUpdate = true;
      L.line.geometry.computeBoundingSphere();
      const hot = x.p === focus;
      const text = `${hot ? '1' : '0'}${x.p.name}`;
      if (L.text !== text) {
        L.text = text;
        L.plane.userData.redraw((c, W, H) => {
          roundRect(c, 1, 1, W - 2, H - 2, H * 0.3);
          c.fillStyle = hot ? 'rgba(60,30,0,0.8)' : 'rgba(2,14,24,0.78)';
          c.fill();
          c.strokeStyle = hot ? AMBER : 'rgba(111,216,255,0.8)';
          c.lineWidth = 2;
          c.stroke();
          c.fillStyle = hot ? AMBER : '#eafaff';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.font = RAJ(600, fitText(c, x.p.name, 600, H * 0.56, W * 0.92));
          c.fillText(x.p.name, W / 2, H * 0.54);
        });
      }
      L.plane.visible = L.line.visible = L.dot.visible = true;
    });
    for (let i = placed.length; i < labelPool.length; i++) {
      const L = labelPool[i];
      L.plane.visible = L.line.visible = L.dot.visible = false;
    }
  }

  // ---- voice (JARVIS passes ARC phrases here). Returns what JARVIS should say, or null. ----
  async function command(raw) {
    if (!lib) lib = await loadArc();
    if (ready) await ready.catch(() => {});
    const t = ` ${String(raw).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
    const has = (re) => re.test(t);
    // a model or collection by name
    const coll = has(/ (everything|all|collection|suits|models) /) ? lib.resolveCollection(t) : null;
    if (coll) { setCollection(coll); const first = items[0]; if (first && !(cur && items.some((x) => x.id === cur.id))) show(first.id); return `Here's everything on ${lib.collectionOf(coll).name}.`; }
    const cid = customModelId(t);
    if (cid && !(cur && cur.id === cid)) { const name = await show(cid); return name ? `${name}. Pinch it to open it, then pick a layer to customise.` : null; }
    if (has(/ (show|spawn|open|load|deep dive|bring up|pull up|display|give me|switch to) /) || has(/ this one /)) {
      const id = lib.resolveCatalogId(t);
      if (id && cur && cur.id === id) return `This is the ${cur.name}.`;
      if (id && !actionFor(t)) { const name = await show(id); return name ? `${name}.` : null; }
    }
    if (!cur) return null;
    // the model's own actions (ARC words), before the looks: "switch to x ray" on the photon is its band
    const a = actionFor(t);
    if (a) {
      let v;
      if (a.kind === 'toggle') {
        if (has(/ (off|close|shut|disable|retract|stop|deactivate|lower|down) /)) v = false;
        else if (has(/ (on|open|enable|activate|deploy|raise|up|start|fire|power) /)) v = true;
      } else if (a.kind === 'choice') {
        v = (a.options || []).find((o) => t.includes(` ${o.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim()} `));
      }
      doAction(a, v);
      if (a.kind === 'choice') return `${a.label}: ${a.value}.`;
      if (a.kind !== 'toggle') return `${a.label}.`;
      const word = has(/ (open|close|shut) /) ? (a.value ? 'open' : 'closed') : has(/ (deploy|retract) /) ? (a.value ? 'deployed' : 'retracted') : (a.value ? 'on' : 'off');
      return `${a.label} ${word}.`;
    }
    if (has(/ (ar|a r|hologram|holographic) (mode|view|on) | turn on ar /)) { setLook('ar'); return 'AR mode.'; }
    if (has(/ x ?ray /)) { setLook('xray'); return 'X-ray view.'; }
    if (has(/ wire ?frame /)) { setLook('wire'); return 'Wireframe.'; }
    if (has(/ (solid|normal|real) (view|look|mode)? | (ar|hologram) (mode )?off | turn off ar /)) { setLook('solid'); return 'Solid view.'; }
    if (has(/ (explode|exploded|take it apart|break it apart) /)) { setExplode(1); return 'Exploding the assembly.'; }
    if (has(/ (assemble|put it back|collapse|reassemble|unexplode) /)) { setExplode(0); return 'Reassembled.'; }
    if (has(/ (stop|freeze|hold still|stop spinning|stop rotating|pause) /) && !has(/ music /)) { setSpin(false); return 'Holding still.'; }
    if (has(/ (spin|rotate|turn) /)) { setSpin(true); return 'Spinning.'; }
    if (has(/ (bigger|larger|enlarge|zoom in|scale up|grow) /)) { target.scale = clamp(target.scale * 1.35, 0.3, 4); return 'Enlarged.'; }
    if (has(/ (smaller|shrink|zoom out|scale down) /)) { target.scale = clamp(target.scale / 1.35, 0.3, 4); return 'Reduced.'; }
    if (has(/ (next|switch model|another one) /)) { const n = step(1); return n ? `${n}.` : null; }
    if (has(/ (previous|go back|last one|prior) /)) { const n = step(-1); return n ? `${n}.` : null; }
    if (has(/ (show|all|turn on) labels? /)) { setLabels(true); if (lookId === 'solid') setLook('ar'); return 'Labels on.'; }
    if (has(/ (hide|no|turn off) labels? /)) { setLabels(false); return 'Labels off.'; }
    if (has(/ (reset|recenter|re center) (the )?(view|it|model) /)) { resetView(); setExplode(0); focusPart(null); return 'View reset.'; }
    if (has(/ (show everything|clear focus|unfocus|zoom out of the part) /)) { focusPart(null); return 'Showing the whole model.'; }
    // a part by name: "show me the left ventricle"
    const part = cur.parts.find((p) => t.includes(` ${p.name.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim()} `));
    if (part) { focusPart(part); if (lookId === 'solid') setLook('ar'); return part.info ? `${part.name}. ${part.info}` : `${part.name}.`; }
    return null;
  }
  function actionFor(t) {
    if (!cur) return null;
    return cur.actions.find((a) => (a.words || [a.label.toLowerCase(), a.id]).some((w) => t.includes(` ${w.toLowerCase()} `))) || null;
  }

  // ---- open / close ----
  async function ensureReady() {
    if (!lib) lib = await loadArc();
    if (!rig) {
      rig = lib.studioRig();
      for (const l of rig.group.children) { l.castShadow = false; if (l.target) l.target = holder; }
      stage.add(rig.group);
    }
    if (!envTex) envTex = lib.studioEnvironment(ctx.renderer);
    try { userModels = await (await fetch('/jarvis/arc-models')).json(); } catch (_) { userModels = []; }
  }

  const api = {
    get isOpen() { return open; },
    get current() { return cur ? cur.id : null; },
    // for automated tests: where the hands are steering the model
    get state() { return { pos: target.pos.toArray().map((v) => +v.toFixed(3)), quat: target.quat.toArray().map((v) => +v.toFixed(3)), scale: +target.scale.toFixed(3), spin, grabbed: !!grab, look: lookId, explode: explodeT }; },
    // ctx.arcRequest = { model } or { collection } (set by JARVIS before launching) opens straight onto it.
    open() {
      const req = ctx.arcRequest || null;
      ctx.arcRequest = null;
      if (!open) {
        placeInFront(ctx, stage, 1.45, { y: -0.05 });
        stage.visible = true;
        open = true;
        presence.show();
        ctx.sound.whoosh();
      }
      ready = ensureReady().then(async () => {
        if (!items.length) setCollection(collection);
        drawLeft();
        refreshControls();
        if (req && req.collection) return api.showCollection(req.collection);
        if (req && req.model) { const n = await api.showModel(req.model); if (n) return n; }
        if (!cur && !loading) return show(lastId || (items[0] ? items[0].id : 'mark42'));
        return cur && cur.name;
      });
      return ready;
    },
    close() {
      if (!open) return;
      open = false;
      grab = null;
      twoHand = null;
      presence.hide();
    },
    // JARVIS: open ARC on a model / collection, or run an ARC phrase
    // ids, names or aliases ("mark 42", "the heart") all work
    async showModel(id) {
      if (!lib) lib = await loadArc();
      id = String(id || '');
      if (!CUSTOM[id] && customModelId(id.replace(/_/g, ' '))) id = customModelId(id.replace(/_/g, ' '));
      if (!CUSTOM[id] && !lib.BUILDERS[id] && !userModels.some((m) => m.id === id)) id = lib.resolveCatalogId(id.replace(/_/g, ' ')) || '';
      return id ? show(id) : null;
    },
    async showCollection(id) {
      if (!lib) lib = await loadArc();
      if (!lib.collectionOf(id)) id = lib.resolveCollection(String(id)) || '';
      if (!id) return null;
      setCollection(id);
      if (items[0] && !(cur && items.some((x) => x.id === cur.id))) await show(items[0].id);
      return lib.collectionOf(id).name;
    },
    command,
    get built() { return cur && cur.built; }, // the model on the stage (tests, JARVIS)
    update(t, dt) {
      presence.update(dt);
      if (presence.target === 0 && presence.v === 0) ui.visible = false; // folded panels can't be pinched
      const vis = open || presence.v > 0.01;
      if (!vis) {
        if (stage.visible) { stage.visible = false; unload(); if (ctx.scene.environment === envTex) ctx.scene.environment = null; ctx.setDim(0, 'arc'); }
        return;
      }
      stage.visible = true;
      // ARC's studio: its lighting environment on the model, the room dimmed a little behind it
      if (envTex && ctx.scene.environment !== envTex) ctx.scene.environment = envTex;
      ctx.setDim(0.5 * presence.v * (1 - ctx.immersion.value), 'arc'); // only your room, not a world
      if (lib) lib.holoTime.value = t;
      disc.material.uniforms.uTime.value = t;
      rings[0].rotation.z = t * 0.2;
      rings[1].rotation.z = -t * 0.35;
      rings[2].rotation.z = t * 0.5;
      if (open) handGestures(t, dt);
      if (ctx.gaze.usingHand !== lastHands) { lastHands = ctx.gaze.usingHand; drawCaption(); }
      // a model that's being taken apart / customised gets the stage to itself: the side panels fold away
      const focusMode = !!(open && cur && cur.built.holdStill);
      if (focusMode !== (presence.target === 0) && open) { if (focusMode) presence.hide(); else presence.show(); }
      if (spin && !grab && !twoHand && !(cur && cur.built.holdStill)) rotateTarget(_axis.set(0, 1, 0), dt * 0.35);
      // follow the targets smoothly (ARC eases every transform)
      const k = 1 - Math.exp(-dt * 12);
      holder.position.lerp(target.pos, k);
      holder.quaternion.slerp(target.quat, k);
      const s = damp(holder.scale.x, target.scale * (open ? 1 : 0.01), 8, dt);
      holder.scale.setScalar(s);
      table.scale.setScalar(clamp(target.scale, 0.6, 2));
      if (cur) {
        if (Math.abs(explode - explodeT) > 1e-3) { explode += (explodeT - explode) * (1 - Math.exp(-dt * 5)); cur.built.explode && cur.built.explode(explode); }
        if (cur.built.update) cur.built.update(dt, t);
        if (cur.built.overlay) {
          // its options panel floats to the right of the model, facing you like the rest of the stage
          const ov = cur.built.overlay;
          ov.position.copy(holder.position);
          ov.position.x += R * 1.75 * Math.max(0.7, holder.scale.x);
          ov.position.y += 0.02;
          ov.position.z += 0.08;
        }
      }
      // materialise: a scan ring sweeps up the model as it appears
      if (scan.visible) {
        cur && (cur.appear = Math.min(1, (cur.appear || 0) + dt * 1.2));
        const a = loading ? (t * 0.8) % 1 : cur ? cur.appear : 1;
        scan.position.y = -R + 2 * R * a;
        scan.scale.setScalar(0.6 + 0.6 * Math.sin(Math.PI * a));
        scan.material.opacity = 0.9 * (1 - (loading ? 0 : a * a));
        if (!loading && cur && cur.appear >= 1) scan.visible = false;
      }
      updateLabels();
    },
  };
  return api;
}
