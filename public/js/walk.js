// WALK: a real place you can walk through in the VR box.
//  · Android Chrome (ARCore): a WebXR session tracks the phone in 6DoF with its camera, so your real
//    steps move you through the courtyard (optionally 2× / 3× so a small room goes further).
//    We don't show the camera picture: the world is drawn over all of it, split into two eyes
//    for the VR box, into the XR framebuffer.
//  · Anything else (iPhone Safari, desktop): look around with the phone; walk by stepping on the spot
//    (the phone's motion sensor counts your steps), or hold the screen / the box's button to glide.
//    Desktop: WASD / arrow keys, drag to look.
//  · Walls, columns and pots block you (a collision map baked from the model: assets/walk/sponza-grid.json).
// The place: Sponza by Frank Meinl, Crytek (CC BY 3.0), from the Khronos glTF sample assets.
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';
import { buildNature, NATURE } from './walk-nature.js';

const D2R = Math.PI / 180;
const EYE = 1.65;                 // standing eye height when the phone can't tell (m)
const PX_PER_MM = 6.0;            // CSS px per mm on a phone screen (same as NeoView)
const FOV_V = 84;                 // each eye's vertical field of view (deg)
const params = new URLSearchParams(location.search);
const neo = (() => { try { return JSON.parse(localStorage.getItem('neoview.settings.v2') || '{}'); } catch (_) { return {}; } })();
const LENS = neo.lens || 62;      // distance between the VR box lenses (mm), from NeoView's settings
let boost = +(localStorage.getItem('neoview.walk.boost') || 2);

const $ = (id) => document.getElementById(id);
const els = { start: $('start'), go: $('go'), simple: $('simple'), bar: $('bar').firstElementChild, status: $('status'), mode: $('modeInfo'), exit: $('exit') };
const status = (s) => { els.status.textContent = s; };

// ---------------------------------------------------------------------------
// Renderer, sky, light
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.35));
renderer.setSize(innerWidth, innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;    // the sun doesn't move: one shadow pass after loading
document.body.prepend(renderer.domElement);
addEventListener('resize', () => renderer.setSize(innerWidth, innerHeight, false));

const scene = new THREE.Scene();
const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false,
  vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `varying vec3 vP;
    void main(){
      float h = clamp(vP.y, -1.0, 1.0);
      vec3 zen = vec3(0.23, 0.45, 0.82), hor = vec3(0.78, 0.86, 0.95), gnd = vec3(0.42, 0.38, 0.33);
      vec3 c = h > 0.0 ? mix(hor, zen, pow(h, 0.55)) : mix(hor, gnd, pow(-h, 0.4));
      gl_FragColor = vec4(c, 1.0);
      #include <colorspace_fragment>
    }`,
}));
sky.renderOrder = -1;
scene.add(sky);
const hemi = new THREE.HemisphereLight(0xd6e6ff, 0x7a6448, 1.25);
const amb = new THREE.AmbientLight(0xffffff, 0.18);
scene.add(hemi, amb);
const sun = new THREE.DirectionalLight(0xfff0d6, 3.4);
sun.position.set(5, 24, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 11, bottom: -11, near: 1, far: 60 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

const camera = new THREE.PerspectiveCamera(FOV_V, 1, 0.05, 400);
scene.add(camera);
const stereo = new THREE.StereoCamera();
stereo.eyeSep = 0.064;

// a line of text that floats in front of you for a few seconds
const note = (() => {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 160;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.172), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
  m.position.set(0, -0.12, -1.4);
  m.renderOrder = 99;
  camera.add(m);
  let left = 0;
  return {
    show(text, secs = 5) {
      const g = c.getContext('2d');
      g.clearRect(0, 0, 1024, 160);
      g.fillStyle = 'rgba(10,12,18,0.62)';
      g.beginPath();
      g.roundRect(8, 30, 1008, 100, 50);
      g.fill();
      g.fillStyle = '#fff';
      g.font = '600 44px -apple-system, "Segoe UI", Roboto, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, 512, 82, 960);
      t.needsUpdate = true;
      left = secs;
    },
    update(dt) { left -= dt; m.material.opacity = Math.max(0, Math.min(1, left)); m.visible = left > 0; },
  };
})();

// ---------------------------------------------------------------------------
// The place + its collision map
// ---------------------------------------------------------------------------
let grid = null;
let model = null;
// the place you're in: the courtyard or one of the nature worlds
const WORLDS = [['courtyard', 'Courtyard'], ...Object.entries(NATURE).map(([id, w]) => [id, w.name])];
let worldId = localStorage.getItem('neoview.walk.world') || 'courtyard';
if (!WORLDS.some(([id]) => id === worldId)) worldId = 'courtyard';
let world = null;
const heightAt = (x, z) => (world && world.heightAt ? world.heightAt(x, z) : 0);
function blocked(x, z) {
  if (world && world.id !== 'courtyard') return world.blocked(x, z);
  if (!grid) return false;
  const i = Math.floor((x - grid.x0) / grid.cell);
  const j = Math.floor((z - grid.z0) / grid.cell);
  if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) return true;
  const k = j * grid.w + i;
  return (grid.bits[k >> 3] >> (k & 7)) & 1;
}
const pos = new THREE.Vector3(9, 0, -0.35);   // where you stand (floor coordinates)
let yaw0 = Math.PI / 2;                        // start facing down the long courtyard (−x)
// move with sliding along walls; if you're somehow inside something, let you walk out
function tryMove(dx, dz) {
  if (!grid || params.has('noclip')) { pos.x += dx; pos.z += dz; return; }
  const inside = blocked(pos.x, pos.z);
  if (inside || !blocked(pos.x + dx, pos.z + dz)) { pos.x += dx; pos.z += dz; return; }
  if (!blocked(pos.x + dx, pos.z)) pos.x += dx;
  else if (!blocked(pos.x, pos.z + dz)) pos.z += dz;
}
function freeSpot(x, z) {
  for (let r = 0; r < 60; r++) {
    for (let a = 0; a < 16; a++) {
      const px = x + Math.cos(a / 16 * Math.PI * 2) * r * 0.1;
      const pz = z + Math.sin(a / 16 * Math.PI * 2) * r * 0.1;
      if (!blocked(px, pz)) return [px, pz];
    }
  }
  return [x, z];
}

let courtyard = null;
async function loadCourtyard() {
  if (courtyard) return courtyard;
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_url, n, total) => { els.bar.style.width = `${Math.round((n / total) * 100)}%`; };
  const [g, gltf] = await Promise.all([
    fetch('assets/walk/sponza-grid.json').then((r) => r.json()),
    new GLTFLoader(manager).loadAsync('assets/walk/sponza/Sponza.gltf'),
  ]);
  const raw = atob(g.bits);
  const bits = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bits[i] = raw.charCodeAt(i);
  grid = { ...g, bits };
  model = gltf.scene;
  model.position.y = -g.floorY;   // its floor at y = 0
  const aniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    const m = o.material;
    for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) if (m[k]) m[k].anisotropy = aniso;
    if (m.alphaTest > 0) m.side = THREE.DoubleSide;   // leaves, chains: both sides
  });
  courtyard = {
    id: 'courtyard', name: 'Courtyard', group: model, start: [9, -0.35], yaw: Math.PI / 2,
    surfaceAt: () => 'stone', sun: { pos: [5, 24, 4], intensity: 3.4, extent: 17 }, update() {},
  };
  return courtyard;
}
// load a place and put you at its start
const natureCache = {};
async function load(id = worldId) {
  els.go.disabled = true;
  els.go.textContent = 'LOADING…';
  els.bar.style.width = '0%';
  status(id === 'courtyard' ? 'Loading the courtyard… (about 19 MB the first time)' : `Loading ${NATURE[id].name}… (a few MB the first time)`);
  let w;
  if (id === 'courtyard') w = await loadCourtyard();
  else w = natureCache[id] || (natureCache[id] = await buildNature(id, renderer, (k) => { els.bar.style.width = `${Math.round(k * 100)}%`; }));
  if (world && world.group) scene.remove(world.group);
  world = w;
  worldId = id;
  localStorage.setItem('neoview.walk.world', id);
  scene.add(w.group);
  const nature = id !== 'courtyard';
  sky.visible = !nature;
  scene.background = nature ? w.background : null;
  scene.environment = nature ? w.environment : null;
  scene.environmentIntensity = nature ? w.envIntensity : 1;
  scene.fog = nature ? w.fog : null;
  hemi.intensity = nature ? 0.35 : 1.25;
  amb.intensity = nature ? 0.05 : 0.18;
  sun.position.set(...w.sun.pos);
  sun.intensity = w.sun.intensity;
  const e = w.sun.extent;
  Object.assign(sun.shadow.camera, nature ? { left: -e, right: e, top: e, bottom: -e, near: 1, far: 90 } : { left: -17, right: 17, top: 11, bottom: -11, near: 1, far: 60 });
  sun.shadow.camera.updateProjectionMatrix();
  renderer.shadowMap.needsUpdate = true;
  pos.set(w.start[0], 0, w.start[1]);
  [pos.x, pos.z] = freeSpot(pos.x, pos.z);
  yaw0 = w.yaw;
  fbYaw = null;      // face the new place's view
  xrFresh = true;
  els.bar.style.width = '100%';
  ambience();
  if (params.has('debug')) console.log('world', id, 'tris', w.tris);
}

// ---------------------------------------------------------------------------
// Sound: footsteps on stone, wind, birds (synthesised)
// ---------------------------------------------------------------------------
let ac = null;
let noise = null;
function audio() {
  if (ac) return ac;
  try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (_) { return null; }
  noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  // wind: slow filtered noise
  const n = ac.createBufferSource();
  n.buffer = noise;
  n.loop = true;
  const f = ac.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = 420;
  const g = ac.createGain();
  g.gain.value = 0.035;
  const lfo = ac.createOscillator();
  lfo.frequency.value = 0.08;
  const lg = ac.createGain();
  lg.gain.value = 180;
  lfo.connect(lg).connect(f.frequency);
  n.connect(f).connect(g).connect(ac.destination);
  n.start();
  lfo.start();
  return ac;
}
let stepSide = 1;
// how each ground sounds underfoot: filter, pitch, length, loudness, heel thud
const STEP = {
  stone: { type: 'bandpass', f: [700, 1200], q: 0.9, len: 0.13, gain: 0.32, thud: 0.18 },
  leaves: { type: 'bandpass', f: [2000, 3400], q: 0.5, len: 0.22, gain: 0.3, thud: 0.1, crackle: true },
  grass: { type: 'highpass', f: [1700, 2400], q: 0.5, len: 0.19, gain: 0.2, thud: 0.08 },
  sand: { type: 'lowpass', f: [700, 1000], q: 0.7, len: 0.17, gain: 0.34, thud: 0.1 },
  water: { type: 'bandpass', f: [500, 900], q: 1.4, len: 0.32, gain: 0.45, thud: 0 },
};
function footstep(power = 1) {
  if (!ac || ac.state !== 'running') return;
  const t = ac.currentTime + 0.005;
  stepSide = -stepSide;
  const S = STEP[world && world.surfaceAt ? world.surfaceAt(pos.x, pos.z) : 'stone'] || STEP.stone;
  const src = ac.createBufferSource();
  src.buffer = noise;
  const f = ac.createBiquadFilter();
  f.type = S.type;
  f.frequency.value = S.f[0] + Math.random() * (S.f[1] - S.f[0]);
  f.Q.value = S.q;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(S.gain * power, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + S.len);
  if (S.crackle) for (let i = 0; i < 3; i++) {
    const c = ac.createBufferSource();
    c.buffer = noise;
    const cf = ac.createBiquadFilter();
    cf.type = 'highpass';
    cf.frequency.value = 3500;
    const cg = ac.createGain();
    const ct = t + 0.02 + Math.random() * 0.12;
    cg.gain.setValueAtTime(0.0001, ct);
    cg.gain.exponentialRampToValueAtTime(0.12 * power, ct + 0.002);
    cg.gain.exponentialRampToValueAtTime(0.0001, ct + 0.025);
    c.connect(cf).connect(cg).connect(ac.destination);
    c.start(ct, Math.random());
    c.stop(ct + 0.05);
  }
  const p = ac.createStereoPanner ? ac.createStereoPanner() : null;
  if (p) p.pan.value = stepSide * 0.25;
  src.connect(f).connect(g);
  (p ? g.connect(p) : g).connect(ac.destination);
  src.start(t, Math.random());
  src.stop(t + 0.2);
  // a soft heel thud under it
  const o = ac.createOscillator();
  o.frequency.setValueAtTime(110, t);
  o.frequency.exponentialRampToValueAtTime(55, t + 0.08);
  const og = ac.createGain();
  og.gain.setValueAtTime(0.0001, t);
  og.gain.exponentialRampToValueAtTime(Math.max(0.0002, S.thud * power), t + 0.005);
  og.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
  o.connect(og).connect(ac.destination);
  o.start(t);
  o.stop(t + 0.12);
}
// the sea: slow swells of surf
let surf = null;
function ambience() {
  if (!ac) return;
  const want = !!(world && world.sea);
  if (want && !surf) {
    const n = ac.createBufferSource();
    n.buffer = noise;
    n.loop = true;
    const f = ac.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 650;
    const g = ac.createGain();
    g.gain.value = 0.07;
    const lfo = ac.createOscillator();
    lfo.frequency.value = 0.13;
    const lg = ac.createGain();
    lg.gain.value = 0.06;
    lfo.connect(lg).connect(g.gain);
    n.connect(f).connect(g).connect(ac.destination);
    n.start();
    lfo.start();
    surf = { n, lfo, g };
  } else if (!want && surf) {
    surf.n.stop();
    surf.lfo.stop();
    surf = null;
  }
}
let birdT = 4;
function birds(dt) {
  if (!ac || ac.state !== 'running') return;
  birdT -= dt;
  if (birdT > 0) return;
  birdT = 3 + Math.random() * 7;
  const n = 2 + Math.floor(Math.random() * 4);
  const base = 2600 + Math.random() * 1600;
  const pan = Math.random() * 1.6 - 0.8;
  for (let i = 0; i < n; i++) {
    const t = ac.currentTime + i * (0.09 + Math.random() * 0.05);
    const o = ac.createOscillator();
    o.frequency.setValueAtTime(base, t);
    o.frequency.exponentialRampToValueAtTime(base * (1.3 + Math.random() * 0.4), t + 0.06);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.025, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    const p = ac.createStereoPanner ? ac.createStereoPanner() : null;
    if (p) p.pan.value = pan;
    o.connect(g);
    (p ? g.connect(p) : g).connect(ac.destination);
    o.start(t);
    o.stop(t + 0.1);
  }
}

// ---------------------------------------------------------------------------
// Drawing both eyes (each picture centred on a lens, like NeoView)
// ---------------------------------------------------------------------------
function drawStereo(W, H, cssW, target) {
  const eyeW = Math.round(Math.min(W / 2, LENS * PX_PER_MM * (W / cssW)));
  camera.aspect = eyeW / H;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  stereo.update(camera);
  const eyes = [[W / 2 - eyeW, stereo.cameraL], [W / 2, stereo.cameraR]];
  if (target) {
    target.scissorTest = true;
    target.viewport.set(0, 0, W, H);
    target.scissor.set(0, 0, W, H);
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    for (const [x, cam] of eyes) {
      target.viewport.set(x, 0, eyeW, H);
      target.scissor.set(x, 0, eyeW, H);
      renderer.setRenderTarget(target);
      renderer.render(scene, cam);
    }
    renderer.setRenderTarget(null);
  } else {
    // canvas: viewport numbers are CSS px
    const k = cssW / W;
    renderer.setScissorTest(true);
    renderer.setViewport(0, 0, cssW, H * k);
    renderer.setScissor(0, 0, cssW, H * k);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    for (const [x, cam] of eyes) {
      renderer.setViewport(x * k, 0, eyeW * k, H * k);
      renderer.setScissor(x * k, 0, eyeW * k, H * k);
      renderer.render(scene, cam);
    }
    renderer.setScissorTest(false);
  }
}

// ---------------------------------------------------------------------------
// Phone sideways, screen still portrait (iPhone with rotation lock or no landscape, Android's AR
// view): draw the landscape picture into a texture and turn it onto the screen, so it's always
// side by side along the long edge, the right way up for how the phone sits in the box.
// ---------------------------------------------------------------------------
let landRT = null;
let landSide = 0;           // +1: the phone's right edge points up, −1: its left edge does
const blitCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const blitMat = new THREE.ShaderMaterial({
  uniforms: { map: { value: null }, side: { value: 1 } }, depthTest: false, depthWrite: false,
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `uniform sampler2D map; uniform float side; varying vec2 vUv;
    void main(){
      vec2 uv = side > 0.0 ? vec2(1.0 - vUv.y, vUv.x) : vec2(vUv.y, 1.0 - vUv.x);
      gl_FragColor = texture2D(map, uv);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const blitScene = new THREE.Scene();
const blitQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blitMat);
blitQuad.frustumCulled = false;
blitScene.add(blitQuad);
const ROLL = new THREE.Quaternion();
const ZAX = new THREE.Vector3(0, 0, 1);
const _rx = new THREE.Vector3();
// the roll that turns a portrait-held view upright, from how the phone is turned
function sideways(q) {
  _rx.set(1, 0, 0).applyQuaternion(q);
  if (!landSide || _rx.y * landSide < -0.5) landSide = _rx.y >= 0 ? 1 : -1;
  return ROLL.setFromAxisAngle(ZAX, landSide > 0 ? -Math.PI / 2 : Math.PI / 2);
}
function present(W, H, cssW, cssH, target, portrait) {
  if (!portrait) { drawStereo(W, H, cssW, target); return; }
  if (!landRT || landRT.width !== H || landRT.height !== W) {
    if (landRT) landRT.dispose();
    landRT = new THREE.WebGLRenderTarget(H, W, { type: THREE.HalfFloatType, samples: 4 });
  }
  drawStereo(H, W, cssH, landRT);
  blitMat.uniforms.map.value = landRT.texture;
  blitMat.uniforms.side.value = landSide;
  if (target) {
    target.scissorTest = false;
    target.viewport.set(0, 0, W, H);
    renderer.setRenderTarget(target);
  } else {
    renderer.setRenderTarget(null);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, cssW, cssH);
  }
  renderer.render(blitScene, blitCam);
  renderer.setRenderTarget(null);
}

// ---------------------------------------------------------------------------
// Walking feel: footsteps by distance, a slight bob
// ---------------------------------------------------------------------------
let stride = 0;
let bob = 0;
let lastFrame = 0;
let gliding = false;      // screen / box button held
const GLIDE = 1.35;       // m/s
function walked(dist, dt) {
  stride += dist;
  const speed = dist / Math.max(dt, 1e-3);
  bob += dist * 4.2;      // one bob cycle per step pair
  if (stride > 0.72) { stride = 0; footstep(Math.min(1, 0.5 + speed * 0.4)); }
  return speed;
}
const yawQ = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const fwd = new THREE.Vector3();
function heading(q) {
  fwd.set(0, 0, -1).applyQuaternion(q);
  return Math.atan2(-fwd.x, -fwd.z);
}

// ---------------------------------------------------------------------------
// Mode 1: WebXR (Android Chrome + ARCore): real 6DoF walking
// ---------------------------------------------------------------------------
let session = null;
let xrRef = null;
let floorMode = false;
let xrTarget = null;
const real = new THREE.Vector3();
const lastReal = new THREE.Vector3();
const realQ = new THREE.Quaternion();
let rigYaw = 0;
let xrFresh = true;
async function startXR() {
  const gl = renderer.getContext();
  await gl.makeXRCompatible();
  session = await navigator.xr.requestSession('immersive-ar', { optionalFeatures: ['local-floor'] });
  try { xrRef = await session.requestReferenceSpace('local-floor'); floorMode = true; } catch (_) { xrRef = await session.requestReferenceSpace('local'); floorMode = false; }
  const layer = new XRWebGLLayer(session, gl, { framebufferScaleFactor: 0.85, antialias: true });
  session.updateRenderState({ baseLayer: layer, depthNear: 0.05, depthFar: 400 });
  // screen tap / the VR box's button: glide forward while held (for when the room runs out)
  session.addEventListener('selectstart', () => { gliding = true; });
  session.addEventListener('selectend', () => { gliding = false; });
  session.addEventListener('end', () => { session = null; showStart('Session ended.'); });
  xrFresh = true;
  lastFrame = 0;
  session.requestAnimationFrame(onXRFrame);
  note.show(boost > 1 ? `Walk around. Each step goes ${boost}× as far.` : 'Walk around. Hold the button to glide.', 6);
}
function onXRFrame(t, frame) {
  if (!session) return;
  session.requestAnimationFrame(onXRFrame);
  const dt = lastFrame ? Math.min(0.1, (t - lastFrame) / 1000) : 0.016;
  lastFrame = t;
  const layer = session.renderState.baseLayer;
  const pose = frame.getViewerPose(xrRef);
  if (pose) {
    const { position: p, orientation: o } = pose.transform;
    real.set(p.x, p.y, p.z);
    realQ.set(o.x, o.y, o.z, o.w);
    if (xrFresh) {
      // line the room up with the courtyard: where you face now = down the courtyard
      rigYaw = yaw0 - heading(realQ);
      lastReal.copy(real);
      xrFresh = false;
    }
    yawQ.setFromAxisAngle(UP, rigYaw);
    if (!pose.emulatedPosition) {
      const d = new THREE.Vector3(real.x - lastReal.x, 0, real.z - lastReal.z).applyQuaternion(yawQ).multiplyScalar(boost);
      if (d.lengthSq() < 1) { tryMove(d.x, d.z); walked(Math.hypot(d.x, d.z), dt); }
    }
    lastReal.copy(real);
  }
  glide(dt);
  const headY = heightAt(pos.x, pos.z) + (floorMode ? THREE.MathUtils.clamp(real.y, 0.4, 2.3) : EYE + real.y);
  camera.position.set(pos.x, headY, pos.z);
  const W = layer.framebufferWidth;
  const H = layer.framebufferHeight;
  const portrait = H > W;
  camera.quaternion.copy(yawQ).multiply(realQ);
  if (portrait) camera.quaternion.multiply(sideways(realQ));
  if (world && world.update) world.update(t / 1000, dt, camera.position);
  note.update(dt);
  birds(dt);
  if (!xrTarget || xrTarget.width !== W || xrTarget.height !== H) {
    if (xrTarget) xrTarget.dispose();
    xrTarget = new THREE.WebGLRenderTarget(W, H, { colorSpace: renderer.outputColorSpace, depthBuffer: true });
    xrTarget.isXRRenderTarget = true;   // three: draw straight into the XR framebuffer, with colour output
  }
  renderer.setRenderTargetFramebuffer(xrTarget, layer.framebuffer);
  const cw = innerWidth || W;
  present(W, H, cw, (H / W) * cw, xrTarget, portrait);
}
function glide(dt) {
  if (!gliding) return;
  fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
  fwd.y = 0;
  if (fwd.lengthSq() < 1e-4) return;
  fwd.normalize().multiplyScalar(GLIDE * dt);
  tryMove(fwd.x, fwd.z);
  walked(GLIDE * dt, dt);
}

// ---------------------------------------------------------------------------
// Mode 2: phone orientation + steps on the spot (iPhone, or Android without ARCore); desktop keys
// ---------------------------------------------------------------------------
const orient = { alpha: 0, beta: 0, gamma: 0, has: false };
addEventListener('deviceorientation', (e) => { if (e.alpha == null) return; Object.assign(orient, { alpha: e.alpha, beta: e.beta, gamma: e.gamma, has: true }); });
const screenAngle = () => (screen.orientation && typeof screen.orientation.angle === 'number' ? screen.orientation.angle : Number(window.orientation) || 0);
const _eu = new THREE.Euler();
const _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const _z = new THREE.Vector3(0, 0, 1);
const headQ = new THREE.Quaternion();
let dragYaw = 0;
let dragPitch = 0;
let fbYaw = null;          // yaw offset so you start facing down the courtyard
// steps: the phone bounces with each step; count the bounces
const motion = { base: 9.81, armed: true, lastStep: 0, until: 0 };
addEventListener('devicemotion', (e) => {
  const a = e.accelerationIncludingGravity;
  if (!a || a.x == null) return;
  const m = Math.hypot(a.x, a.y, a.z);
  motion.base += (m - motion.base) * 0.03;
  const dev = m - motion.base;
  const now = performance.now() / 1000;
  if (motion.armed && dev > 1.5 && now - motion.lastStep > 0.3) {
    motion.armed = false;
    // walking-in-place: keep moving while the steps keep coming
    motion.until = now + (now - motion.lastStep < 1.2 ? 0.75 : 0.55);
    motion.lastStep = now;
  } else if (!motion.armed && dev < 0.4) motion.armed = true;
});
const keys = new Set();
addEventListener('keydown', (e) => keys.add(e.key.toLowerCase()));
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
let drag = null;
let holdT = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY };
  holdT = performance.now();
  if (orient.has) gliding = true;   // phone in the box: the box's button touches the screen
  if (ac && ac.state === 'suspended') ac.resume();
});
addEventListener('pointermove', (e) => {
  if (!drag || orient.has) return;
  dragYaw -= (e.clientX - drag.x) * 0.005;
  dragPitch = THREE.MathUtils.clamp(dragPitch - (e.clientY - drag.y) * 0.005, -1.4, 1.4);
  drag = { x: e.clientX, y: e.clientY };
});
addEventListener('pointerup', () => { drag = null; gliding = false; });
let speedNow = 0;
let groundY = 0;
let running = false;
function loop(now) {
  if (!running) return;
  requestAnimationFrame(loop);
  const dt = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 0.016;
  lastFrame = now;
  if (orient.has) {
    _eu.set(orient.beta * D2R, orient.alpha * D2R, -orient.gamma * D2R, 'YXZ');
    headQ.setFromEuler(_eu).multiply(_q1).multiply(_q0.setFromAxisAngle(_z, -screenAngle() * D2R));
    if (fbYaw === null) fbYaw = yaw0 - heading(headQ);
  } else {
    headQ.setFromEuler(_eu.set(dragPitch, dragYaw, 0, 'YXZ'));
    if (fbYaw === null) fbYaw = yaw0;
  }
  yawQ.setFromAxisAngle(UP, fbYaw);
  const portrait = orient.has && innerHeight > innerWidth;
  camera.quaternion.copy(yawQ).multiply(headQ);
  if (portrait) camera.quaternion.multiply(sideways(headQ));
  // where to go: keys, steps on the spot, or a held button
  fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
  fwd.y = 0;
  fwd.normalize();
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  const mv = new THREE.Vector3();
  if (keys.has('w') || keys.has('arrowup')) mv.add(fwd);
  if (keys.has('s') || keys.has('arrowdown')) mv.sub(fwd);
  if (keys.has('d') || keys.has('arrowright')) mv.add(right);
  if (keys.has('a') || keys.has('arrowleft')) mv.sub(right);
  const stepping = performance.now() / 1000 < motion.until;
  if (stepping || gliding) mv.add(fwd);
  const target = mv.lengthSq() > 0 ? (keys.has('shift') ? 2.6 : 1.35) * (stepping && !gliding ? Math.min(1.6, 0.9 + 0.3 * boost) : 1) : 0;
  speedNow += (target - speedNow) * (1 - Math.exp(-(target > speedNow ? 5 : 7) * dt));
  if (mv.lengthSq() > 0) mv.normalize();
  else mv.copy(fwd);
  if (speedNow > 0.01) {
    const d = speedNow * dt;
    tryMove(mv.x * d, mv.z * d);
    walked(d, dt);
  }
  const bobY = Math.sin(bob * Math.PI) * 0.012 * Math.min(1, speedNow / 1.2);
  groundY += (heightAt(pos.x, pos.z) - groundY) * (1 - Math.exp(-12 * dt));
  camera.position.set(pos.x, groundY + EYE + bobY, pos.z);
  if (world && world.update) world.update(now / 1000, dt, camera.position);
  note.update(dt);
  birds(dt);
  const pr = renderer.getPixelRatio();
  present(Math.round(innerWidth * pr), Math.round(innerHeight * pr), innerWidth, innerHeight, null, portrait);
}
function startFallback() {
  running = true;
  lastFrame = 0;
  fbYaw = null;
  els.exit.style.display = 'block';
  requestAnimationFrame(loop);
  note.show(orient.has || 'DeviceMotionEvent' in window ? 'Step on the spot to walk. Hold the button to glide.' : 'WASD to walk, drag to look.', 6);
}

// ---------------------------------------------------------------------------
// Start screen
// ---------------------------------------------------------------------------
let xrOK = false;
function showStart(msg = '') {
  running = false;
  els.start.style.display = '';
  els.exit.style.display = 'none';
  status(msg);
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
for (const b of document.querySelectorAll('[data-boost]')) {
  b.classList.toggle('on', +b.dataset.boost === boost);
  b.addEventListener('click', () => {
    boost = +b.dataset.boost;
    localStorage.setItem('neoview.walk.boost', String(boost));
    for (const o of document.querySelectorAll('[data-boost]')) o.classList.toggle('on', o === b);
  });
}
els.exit.addEventListener('click', () => showStart());
// fullscreen first: Android only lets a page lock the screen to landscape while it's fullscreen
async function goLandscape() {
  try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch (_) { /* iOS: no fullscreen */ }
  try { await screen.orientation.lock('landscape'); } catch (_) { /* not everywhere */ }
  try { await navigator.wakeLock.request('screen'); } catch (_) { /* fine */ }
}
els.simple.addEventListener('click', () => start(false));
els.go.addEventListener('click', () => start(xrOK));
async function start(useXR) {
  audio();
  ambience();
  if (ac && ac.state === 'suspended') ac.resume();
  try {
    if (useXR) {
      await goLandscape();
      els.start.style.display = 'none';
      await startXR();
      return;
    }
    // iPhone: motion sensors need permission (from this tap)
    for (const E of [window.DeviceOrientationEvent, window.DeviceMotionEvent]) {
      if (E && typeof E.requestPermission === 'function') { try { await E.requestPermission(); } catch (_) { /* denied */ } }
    }
    await goLandscape();
    els.start.style.display = 'none';
    startFallback();
  } catch (e) {
    showStart(`Couldn't start: ${e.message || e}`);
  }
}

(async () => {
  try { xrOK = !!(navigator.xr && await navigator.xr.isSessionSupported('immersive-ar')); } catch (_) { xrOK = false; }
  els.mode.innerHTML = xrOK
    ? '<b>Real walking</b> — this phone tracks where it is (ARCore). Keep the camera uncovered and walk around a clear space. Hold the box button to glide further.'
    : '<b>Look + step</b> — this browser can\'t track position (iPhone and desktop can\'t). Step on the spot to walk forward, or hold the box button to glide.';
  const row = document.getElementById('worldRow');
  for (const [id, name] of WORLDS) {
    const b = document.createElement('button');
    b.className = 'chip';
    b.textContent = name;
    b.dataset.world = id;
    b.classList.toggle('on', id === worldId);
    b.addEventListener('click', async () => {
      if (els.go.disabled) return;
      for (const o of row.children) o.classList.toggle('on', o === b);
      try { await load(id); ready(); } catch (e) { status(`Couldn't load it: ${e.message || e}`); els.go.disabled = false; els.go.textContent = 'TRY AGAIN'; }
    });
    row.appendChild(b);
  }
  try {
    await load(worldId);
    ready();
  } catch (e) {
    status(`Couldn't load it: ${e.message || e}`);
  }
})();
function ready() {
  {
    els.go.disabled = false;
    els.go.textContent = xrOK ? 'START WALKING' : 'ENTER';
    if (xrOK) els.simple.style.display = 'block';
    status('');
    // something to look at behind the start card on a computer
    groundY = heightAt(pos.x, pos.z);
    camera.position.set(pos.x, groundY + EYE, pos.z);
    camera.quaternion.setFromAxisAngle(UP, yaw0);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
  }
}

if (params.has('debug')) {
  window.__walk = {
    THREE, scene, camera, renderer, pos, blocked, tryMove, get grid() { return grid; }, get model() { return model; }, get world() { return world; }, load, heightAt,
    setYaw: (y) => { dragYaw = y; }, setPitch: (p) => { dragPitch = p; }, keys, motion, startFallback,
  };
}
