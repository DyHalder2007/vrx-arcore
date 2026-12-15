// NeoView: a spatial "OS" for a phone in a VR box.
// Camera passthrough + stereo split screen + head tracking + immersive environments + gaze-driven apps.
import * as THREE from 'three';
import { Gaze, Toast, Sound, D2R, clamp, damp, TEX } from './js/ui.js';
import { Hands } from './js/hands.js';
import { Environments, ENVIRONMENTS } from './js/environments.js';
import { createHome, createDock } from './js/home.js';
import { createShowroom } from './js/apps/showroom.js';
import { createEnvironmentsApp } from './js/apps/environments-app.js';
import { createDisplayApp } from './js/apps/display.js';
import { createWidgets } from './js/apps/widgets.js';
import { createMusic } from './js/apps/music.js';
import { createPlanets } from './js/apps/planets.js';
import { createCinema } from './js/apps/cinema.js';
import { createDesktop } from './js/apps/desktop.js';
import { createArc } from './js/apps/arc.js';
import { createRepulsor } from './js/apps/repulsor.js';
import { createBoxing } from './js/apps/boxing.js';
import { Cast } from './js/cast.js';
import { Jarvis, primeVoice } from './js/jarvis.js';

// ---------------------------------------------------------------------------
// DOM + settings
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const els = {
  start: $('start'), startBtn: $('startBtn'), status: $('status'),
  vr: $('vr'), canvas: $('gl'), rotate: $('rotate'), video: $('cam'),
};

let stream = null;
let wakeLock = null;
let running = false;
let threeReady = false;

// lens: distance between the VR box lenses (mm). Each eye's picture is centred on a lens.
// size: camera picture size inside each eye (%), kept per camera.
// fovAdj: fine-tunes how well virtual things stay locked to the room (%).
// follow: windows come with you when you turn your head (off = they stay where you put them).
// hands: point and pinch with your hand instead of your head.
const DEFAULTS = { cam: 'ultra', lens: 62, sizeUltra: 100, sizeMain: 62, fovAdj: 100, env: 'forest', follow: false, hands: true, jarvisWake: true };
const SETTINGS_KEY = 'neoview.settings.v2';
const settings = loadSettings();
const CAM_FOV = { ultra: 104, main: 66 }; // horizontal FOV of each iPhone camera (4:3)
const PX_PER_MM = 6.0;                     // iPhone screens: about 6 CSS px per mm
let activeCam = 'main';

function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch (_) {
    return { ...DEFAULTS };
  }
}
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
// v3: "Hey Jarvis" is on by default (older saves had it off).
if (settings.wakeV !== 3) { settings.jarvisWake = true; settings.wakeV = 3; saveSettings(); }
// v2 worlds: real 360° places arrived; start in the forest once (your later picks are kept).
if (settings.envV !== 2) { settings.env = 'forest'; settings.envV = 2; saveSettings(); }
const sizeKey = () => ((running ? activeCam : settings.cam) === 'ultra' ? 'sizeUltra' : 'sizeMain');

const sliders = {
  lens: { key: () => 'lens', fmt: (v) => `${v} mm` },
  size: { key: sizeKey, fmt: (v) => `${v}%` },
  fovAdj: { key: () => 'fovAdj', fmt: (v) => `${v}%` },
};

function syncSettingsUI() {
  for (const [id, s] of Object.entries(sliders)) {
    $(id).value = settings[s.key()];
    $(`${id}Val`).textContent = s.fmt(settings[s.key()]);
  }
  for (const b of document.querySelectorAll('#camSeg button')) b.classList.toggle('on', b.dataset.cam === settings.cam);
}
for (const [id, s] of Object.entries(sliders)) {
  $(id).addEventListener('input', () => {
    settings[s.key()] = Number($(id).value);
    $(`${id}Val`).textContent = s.fmt($(id).value);
    saveSettings();
  });
}
for (const b of document.querySelectorAll('#camSeg button')) {
  b.addEventListener('click', async () => {
    if (settings.cam === b.dataset.cam) return;
    settings.cam = b.dataset.cam;
    saveSettings();
    syncSettingsUI();
    if (running) await switchCamera();
  });
}
syncSettingsUI();

// In-VR settings sheet (the ⚙ button): the same panel moves into an overlay and back.
const settingsHome = $('settingsHome');
const settingsPanel = $('settingsPanel');
const vrSettings = $('vrSettings');
for (const el of [$('gear'), vrSettings]) el.addEventListener('pointerdown', (e) => e.stopPropagation());
$('gear').addEventListener('click', () => {
  $('vrSlot').appendChild(settingsPanel);
  syncSettingsUI();
  vrSettings.classList.add('on');
});
function closeVrSettings() {
  vrSettings.classList.remove('on');
  settingsHome.appendChild(settingsPanel);
}
$('done').addEventListener('click', closeVrSettings);

// Cinema video picked from the phone.
let cinemaVideo = null;
let cinemaVideoName = '';
$('videoFile').addEventListener('change', () => {
  const f = $('videoFile').files[0];
  if (!f) return;
  if (cinemaVideo) { URL.revokeObjectURL(cinemaVideo.src); cinemaVideo.remove(); }
  const v = document.createElement('video');
  v.setAttribute('playsinline', '');
  v.playsInline = true;
  v.loop = true;
  v.preload = 'auto';
  v.src = URL.createObjectURL(f);
  v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.appendChild(v);
  cinemaVideo = v;
  cinemaVideoName = f.name.replace(/\.[^.]+$/, '');
  $('videoName').textContent = cinemaVideoName;
  if (ctx) { ctx.video = v; ctx.videoName = cinemaVideoName; }
});

function setStatus(msg, isError = false) {
  els.status.textContent = msg;
  els.status.classList.toggle('err', isError);
}

// ---------------------------------------------------------------------------
// Start / exit
// ---------------------------------------------------------------------------
const sound = new Sound();
els.startBtn.addEventListener('click', start);

async function start() {
  if (!window.isSecureContext) {
    setStatus('Camera needs a secure page. Open the https:// address shown by the server, not http://.', true);
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setStatus('This browser has no camera access. Use Safari on iPhone or Chrome on Android.', true);
    return;
  }
  // Things iOS only allows directly inside a tap:
  sound.unlock();
  // JARVIS: ask for the microphone and unlock speech now, while we have the tap
  // (in the headset you can't reach Safari's permission prompt).
  if (settings.jarvisWake) primeVoice();
  if (cinemaVideo) cinemaVideo.play().then(() => cinemaVideo.pause()).catch(() => {});

  els.startBtn.disabled = true;
  setStatus('Asking for permissions…');
  tryFullscreen();

  let motion = 'granted';
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    try { motion = await DeviceOrientationEvent.requestPermission(); } catch (_) { motion = 'denied'; }
  }

  try {
    await openCamera();
  } catch (err) {
    els.startBtn.disabled = false;
    setStatus(cameraError(err), true);
    return;
  }

  els.startBtn.disabled = false;
  setStatus(motion === 'granted' ? 'Ready.' : 'Motion access was denied, so head tracking is off. Reload to try again.');
  enterVR();
}

const VIDEO_QUALITY = { width: { ideal: 1920 }, height: { ideal: 1440 }, frameRate: { ideal: 30 } };

function stopStream() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
}

// Opens the back camera; with the ultra-wide setting, switches to the 0.5× lens when the phone has one.
async function openCamera() {
  stopStream();
  stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, ...VIDEO_QUALITY } });
  activeCam = 'main';
  if (settings.cam === 'ultra') {
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    const ultra = devices.find((d) => d.kind === 'videoinput' && /ultra/i.test(d.label) && !/front|user|face/i.test(d.label));
    const current = stream.getVideoTracks()[0];
    if (ultra && current && current.getSettings().deviceId !== ultra.deviceId) {
      stopStream(); // phones run one camera at a time
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { deviceId: { exact: ultra.deviceId }, ...VIDEO_QUALITY } });
        activeCam = 'ultra';
      } catch (_) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, ...VIDEO_QUALITY } });
      }
    } else if (ultra) {
      activeCam = 'ultra';
    }
  }
  els.video.srcObject = stream;
  try { await els.video.play(); } catch (_) { /* retried every frame */ }
  announcedCamera = false;
}

async function switchCamera() {
  try { await openCamera(); } catch (_) { if (ctx) ctx.toast('Camera error'); }
  syncSettingsUI();
}

let announcedCamera = false;
function announceCamera() {
  const v = els.video;
  if (announcedCamera || !v.videoWidth || !ctx) return;
  announcedCamera = true;
  const note = settings.cam === 'ultra' && activeCam !== 'ultra' ? ' (no 0.5× lens found)' : '';
  ctx.toast(`${activeCam === 'ultra' ? 'Ultra-wide' : 'Main'} camera ${v.videoWidth}×${v.videoHeight}${note}`, 3000);
}

function cameraError(err) {
  switch (err && err.name) {
    case 'NotAllowedError': return 'Camera access was blocked. On iPhone: Settings › Safari › Camera › Allow, then reload this page.';
    case 'NotFoundError':
    case 'OverconstrainedError': return 'No usable camera was found on this device.';
    case 'NotReadableError': return 'The camera is busy in another app. Close it and try again.';
    default: return `Could not start the camera (${(err && err.message) || err}).`;
  }
}

// Full screen + landscape lock (Android Chrome and other browsers that allow it; iPhone Safari
// doesn't, so there the page uses its home-screen / landscape layout instead).
// Chrome drops out of full screen when it shows a permission prompt, so this runs again on
// the next tap in VR (it needs a tap every time).
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
function canFullscreen() {
  const el = document.documentElement;
  return !!(el.requestFullscreen || el.webkitRequestFullscreen);
}
function tryFullscreen() {
  const el = document.documentElement;
  if (fsElement() || !canFullscreen()) return;
  if (window.matchMedia && matchMedia('(display-mode: fullscreen)').matches) return; // launched from the home screen
  const lock = () => { try { const p = screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape'); if (p && p.catch) p.catch(() => {}); } catch (_) { /* not allowed */ } };
  try {
    const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen();
    if (p && p.then) p.then(lock).catch(() => {}); else lock();
  } catch (_) { /* refused */ }
}
let fsHinted = 0;
document.addEventListener('fullscreenchange', () => {
  if (!fsElement() && running && canFullscreen() && ctx && performance.now() - fsHinted > 20000) {
    fsHinted = performance.now();
    ctx.toast('Tap the screen to go back to full screen', 3000);
  }
});

async function requestWakeLock() {
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (_) { /* screen may dim */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && running) {
    requestWakeLock();
    els.video.play().catch(() => {});
  }
});

let firstEnter = true;
function enterVR() {
  if (!threeReady) initThree();
  els.start.style.display = 'none';
  els.vr.classList.add('on');
  needRecenter = true;
  requestWakeLock();
  lastTime = performance.now();
  enteredAt = lastTime;
  running = true;
  renderer.setAnimationLoop(loop);
  cast.start();
  hands.setEnabled(settings.hands);
  ctx.jarvis.wakeUp();
  bootAt = performance.now() + 900;
  if (firstEnter) {
    firstEnter = false;
    setTimeout(() => ctx.toast('Look at a button until the ring fills · Look down for the dock', 5000), 3200);
  }
}

function exitVR() {
  running = false;
  closeVrSettings();
  renderer.setAnimationLoop(null);
  if (apps.music) apps.music.stop();
  // close every app (PC Screen also hangs up its video link), Home, and any drag
  for (const [id, app] of Object.entries(apps)) if (id !== 'jarvis' && app && app.isOpen) { try { app.close(); } catch (_) { /* keep going */ } }
  if (ctx.home.isOpen) ctx.home.close();
  if (gaze.drag) gaze.endDrag();
  cast.stop();
  hands.setEnabled(false);
  ctx.jarvis.shutdown();
  stopStream();
  els.video.srcObject = null;
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  els.vr.classList.remove('on');
  els.start.style.display = '';
  setStatus('Tap Start VR to go again.');
}

// ---------------------------------------------------------------------------
// Head tracking (device orientation -> camera rotation)
// ---------------------------------------------------------------------------
const orient = { alpha: 0, beta: 0, gamma: 0, has: false };
window.addEventListener('deviceorientation', (e) => {
  if (e.alpha == null) return;
  orient.alpha = e.alpha;
  orient.beta = e.beta;
  orient.gamma = e.gamma;
  orient.has = true;
});

function screenAngle() {
  if (screen.orientation && typeof screen.orientation.angle === 'number') return screen.orientation.angle;
  return Number(window.orientation) || 0;
}

const _zee = new THREE.Vector3(0, 0, 1);
const _euler = new THREE.Euler();
const _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // camera looks out the back of the phone

let dragYaw = 0;   // mouse / keyboard look for testing on a computer
let dragPitch = 0;

function updateHead() {
  if (orient.has) {
    _euler.set(orient.beta * D2R, orient.alpha * D2R, -orient.gamma * D2R, 'YXZ');
    camera.quaternion.setFromEuler(_euler);
    camera.quaternion.multiply(_q1);
    camera.quaternion.multiply(_q0.setFromAxisAngle(_zee, -screenAngle() * D2R));
  } else {
    _euler.set(dragPitch, dragYaw, 0, 'YXZ');
    camera.quaternion.setFromEuler(_euler);
  }
}

const _fw = new THREE.Vector3();
const _iq = new THREE.Quaternion();
function headForward() { return _fw.set(0, 0, -1).applyQuaternion(camera.quaternion); }
// Horizontal look direction in the world group's own coordinates.
function headingDir() {
  const d = headForward().clone().applyQuaternion(_iq.copy(world.quaternion).invert());
  d.y = 0;
  if (d.lengthSq() < 1e-4) d.set(0, 0, -1);
  return d.normalize();
}
function headPitch() { return Math.asin(clamp(headForward().y, -1, 1)); }

// Two frames of reference: `world` holds the windows (it turns with you in follow mode),
// `anchorYaw` holds the environment and the immersion portal (they never follow you).
let needRecenter = true;
let anchorYaw = 0;
function recenter() {
  const dir = headForward();
  if (Math.hypot(dir.x, dir.z) < 0.15) return; // looking straight up/down: no clear heading
  world.rotation.y = Math.atan2(-dir.x, -dir.z);
  anchorYaw = world.rotation.y;
}

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// Follow mode: windows stay within ~24° of where you look; when you settle (and aren't
// pointing at anything), they glide back to straight ahead.
let settleT = 0;
const _prevHead = new THREE.Vector3(0, 0, -1);
function updateFollow(dt) {
  const f = headForward();
  const speed = f.angleTo(_prevHead) / Math.max(dt, 1e-3);
  _prevHead.copy(f);
  if (!settings.follow || gaze.drag) return;
  if (Math.hypot(f.x, f.z) < 0.2) return;
  const diff = wrapAngle(Math.atan2(-f.x, -f.z) - world.rotation.y);
  const L = 0.42;
  settleT = speed < 0.25 ? settleT + dt : 0;
  if (Math.abs(diff) > L) {
    world.rotation.y += (diff - Math.sign(diff) * L) * Math.min(1, dt * 12);
  } else if (settleT > 0.7 && !gaze.hovered && Math.abs(diff) > 0.03) {
    world.rotation.y += diff * Math.min(1, dt * 2.5);
  }
}

function setFollow(on) {
  settings.follow = on;
  saveSettings();
  ctx.toast(on ? '🧲 Follow mode: windows come with you' : '📌 Windows stay where you put them', 2000);
}

function setHands(on) {
  settings.hands = on;
  saveSettings();
  hands.setEnabled(on);
  if (on && hands.status === 'loading') ctx.toast('✋ Loading hand tracking…', 2500);
  if (!on) ctx.toast('Hand tracking off · look and tap to select', 2000);
}

// Tap = select what you look at · double-tap = recenter · hold = exit · drag = look (computer only)
let press = null;
let lastTap = 0;
els.vr.addEventListener('pointerdown', (e) => {
  sound.unlock();
  tryFullscreen(); // Android: back to full screen if a prompt or swipe took us out
  if (ctx.jarvis) ctx.jarvis.arm(); // a tap lets iOS (re)start the mic and speech
  if (apps.cinema) apps.cinema.unlockSound();
  if (apps.desktop) apps.desktop.unlockSound();
  press = {
    x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false,
    timer: setTimeout(() => { press = null; exitVR(); }, 900),
  };
});
els.vr.addEventListener('pointermove', (e) => {
  if (!press) return;
  if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) {
    press.moved = true;
    clearTimeout(press.timer);
  }
  if (press.moved && !orient.has) {
    dragYaw += (e.clientX - press.lastX) * 0.005;
    dragPitch = clamp(dragPitch + (e.clientY - press.lastY) * 0.005, -1.4, 1.4);
  }
  press.lastX = e.clientX;
  press.lastY = e.clientY;
});
const endPress = () => {
  if (!press) return;
  clearTimeout(press.timer);
  if (!press.moved) {
    const now = performance.now();
    if (!gaze.select()) {
      if (now - lastTap < 400) { doRecenter(); lastTap = 0; } else lastTap = now;
    }
  }
  press = null;
};
els.vr.addEventListener('pointerup', endPress);
els.vr.addEventListener('pointercancel', endPress);

function doRecenter() {
  if (!orient.has) { dragYaw = 0; dragPitch = 0; world.rotation.y = 0; anchorYaw = 0; } else recenter();
  ctx.toast('Recentered', 1200);
}

// Keyboard / Bluetooth remote: Enter or Space selects; H = home; R = recenter; arrows look around.
window.addEventListener('keydown', (e) => {
  if (!running) return;
  const k = e.key;
  if (k === 'Enter' || k === ' ') { sound.unlock(); gaze.select(); e.preventDefault(); }
  else if (k === 'h' || k === 'H') ctx.home.toggle();
  else if (k === 'r' || k === 'R') doRecenter();
  else if (k === 'f' || k === 'F') setFollow(!settings.follow);
  else if (k === 'g' || k === 'G') setHands(!settings.hands);
  else if (k === 'j' || k === 'J') ctx.jarvis.summon();
  else if (k === 'ArrowLeft') dragYaw += 0.12;
  else if (k === 'ArrowRight') dragYaw -= 0.12;
  else if (k === 'ArrowUp') dragPitch = clamp(dragPitch + 0.12, -1.4, 1.4);
  else if (k === 'ArrowDown') dragPitch = clamp(dragPitch - 0.12, -1.4, 1.4);
});

// ---------------------------------------------------------------------------
// Three.js: renderer, passthrough + portal, environments, stereo
// ---------------------------------------------------------------------------
let renderer, scene, camera, stereo, world, gaze, toast, env, ctx, cast, hands;

// Automatic render resolution: as sharp as the screen allows (iPhones are 3×), lowered a step
// whenever the frame rate drops, raised again when there's headroom. If a lower resolution
// doesn't make it faster (e.g. Low Power Mode caps Safari at 30 fps), it goes back up.
const quality = {
  max: Math.min(window.devicePixelRatio || 1, 3),
  min: 1.25,
  pr: 2,
  good: 0,
  lockUntil: 0,
  last: null, // { fpsBefore, at }
  step(fps, now) {
    let next = this.pr;
    if (this.last) {
      if (now - this.last.at > 2500) {
        if (fps < this.last.fpsBefore + 3) { next = Math.min(this.max, this.pr + 0.25); this.lockUntil = now + 30000; }
        else this.noRaiseUntil = now + 20000; // it helped: stay here a while
        this.last = null;
      }
    } else if (fps < 50 && now > this.lockUntil && this.pr > this.min) {
      this.last = { fpsBefore: fps, at: now };
      next = Math.max(this.min, this.pr - 0.25);
      this.good = 0;
    } else if (fps >= 57) {
      this.good++;
      if (this.good >= 5 && this.pr < this.max && now > (this.noRaiseUntil || 0)) { next = Math.min(this.max, this.pr + 0.25); this.good = 0; }
    } else {
      this.good = 0;
    }
    if (next !== this.pr) { this.pr = next; renderer.setPixelRatio(next); }
  },
};
let liveViewers = 0;
let bgScene, bgCam, bgMesh, videoTex, overlayScene, overlayMat;
const apps = {};

const APP_FACTORIES = {
  environments: createEnvironmentsApp,
  display: createDisplayApp,
  widgets: createWidgets,
  music: createMusic,
  planets: createPlanets,
  cinema: createCinema,
  showroom: createShowroom,
  arc: createArc,
  repulsor: createRepulsor,
  boxing: createBoxing,
  // WALK is its own page (a walkable 3D place; real walking on Android Chrome)
  walk: () => ({ isOpen: false, open() { location.href = 'walk.html'; }, close() {}, update() {} }),
  desktop: createDesktop,
  // JARVIS always exists (it listens for its name); the Home icon just summons it.
  jarvis: (c) => ({ open: () => c.jarvis.summon(), close: () => c.jarvis.close(), update() {}, get isOpen() { return c.jarvis.isOpen; } }),
};

// Immersion: 0 = your room (passthrough) … 1 = fully inside the environment.
// In between, the environment opens like a portal in front of you.
const portalLocal = new THREE.Vector3(0, 0, -1);
const immersion = {
  value: 0,
  target: 0,
  set(v) {
    v = clamp(v, 0, 1);
    if (v > 0 && this.value < 0.02) {
      // portal opens where you look, fixed in the environment's frame
      const f = headForward();
      portalLocal.set(f.x, 0, f.z);
      if (portalLocal.lengthSq() < 1e-4) portalLocal.set(0, 0, -1);
      portalLocal.normalize().applyAxisAngle(THREE.Object3D.DEFAULT_UP, -anchorYaw);
    }
    if (v > 0 && !env.currentId) env.show(settings.env);
    this.target = v;
  },
  step(dir) {
    const levels = [0, 0.25, 0.5, 0.75, 1];
    let i = levels.reduce((best, l, k) => (Math.abs(l - this.target) < Math.abs(levels[best] - this.target) ? k : best), 0);
    i = clamp(i + dir, 0, levels.length - 1);
    this.set(levels[i]);
    ctx.toast(levels[i] === 0 ? 'Passthrough' : `${env.current.name} · Immersion ${levels[i] * 100}%`, 1500);
  },
};

let blackout = 0;
let transition = null;
let dim = 0;
const dims = {};
let bootAt = 0;

function setEnvironment(id) {
  settings.env = id;
  saveSettings();
  const name = ENVIRONMENTS.find((e) => e.id === id).name;
  if (immersion.value < 0.02) {
    env.show(id);
    immersion.set(1);
  } else if (env.currentId !== id) {
    transition = { id, phase: 0 };
  } else if (immersion.target < 1) {
    immersion.set(1);
  }
  ctx.toast(name, 1500);
}

function initThree() {
  // preserveDrawingBuffer keeps finished frames readable, so the live view can capture them.
  renderer = new THREE.WebGLRenderer({ canvas: els.canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  quality.pr = quality.max;
  renderer.setPixelRatio(quality.pr);
  renderer.autoClear = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  TEX.aniso = renderer.capabilities.getMaxAnisotropy();
  // See-through layers (glass windows, icons, labels) are drawn far → near by their real distance
  // from your eyes. three.js's default uses depth along the view direction, which changes as you
  // turn your head: overlapping panels then swap order and icons at the side flicker or vanish
  // under a window. Distance doesn't change when you turn (your head only rotates), so it's stable.
  // Whole windows are sorted by the distance of the window, not of each piece: a flat panel's edges
  // are farther from you than its middle, so per-piece distance drew the glass over the icons and
  // thumbnails near its edges. Inside one window, pieces go back → front (the glass, then what's on it).
  const _sortP = new THREE.Vector3();
  const _sortM = new THREE.Matrix4();
  const sortInfo = (item) => {
    const o = item.object;
    const u = o.userData;
    if (u._sortF === frameNo) return u;
    u._sortF = frameNo;
    let top = o;
    while (top.parent && top.parent !== world && top.parent !== scene && top.parent !== camera && !top.parent.isScene) top = top.parent;
    u._sortTop = top.id;
    u._sortD = _sortP.setFromMatrixPosition(top.matrixWorld).lengthSq();
    if (top === o) u._sortZ = 0;
    else {
      _sortM.copy(top.matrixWorld).invert();
      u._sortZ = _sortP.setFromMatrixPosition(o.matrixWorld).applyMatrix4(_sortM).z;
    }
    return u;
  };
  renderer.setTransparentSort((a, b) => {
    if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
    if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
    const A = sortInfo(a);
    const B = sortInfo(b);
    if (A._sortTop !== B._sortTop) return B._sortD - A._sortD || A._sortTop - B._sortTop;
    const z = A._sortZ - B._sortZ;
    return z !== 0 ? z : a.id - b.id;
  });

  // Passthrough: the camera feed as a full-viewport quad. Its shader also cuts the immersion
  // portal: pixels whose view direction is inside the portal show the environment instead.
  videoTex = new THREE.VideoTexture(els.video);
  videoTex.colorSpace = THREE.NoColorSpace;
  videoTex.minFilter = THREE.LinearFilter;
  videoTex.generateMipmaps = false;
  bgScene = new THREE.Scene();
  bgMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: {
      uMap: { value: videoTex }, uRepeat: { value: new THREE.Vector2(1, 1) }, uOffset: { value: new THREE.Vector2() },
      uInvProj: { value: new THREE.Matrix4() }, uCamRot: { value: new THREE.Matrix3() },
      uPortal: { value: new THREE.Vector3(0, 0, -1) }, uRadius: { value: -1 },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv; varying vec2 vNdc;
      void main(){ vUv = uv; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); vNdc = p.xy / p.w; gl_Position = p; }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; uniform vec2 uRepeat, uOffset; uniform mat4 uInvProj; uniform mat3 uCamRot;
      uniform vec3 uPortal; uniform float uRadius;
      varying vec2 vUv; varying vec2 vNdc;
      void main(){
        vec3 col = texture2D(uMap, vUv * uRepeat + uOffset).rgb;
        float e = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
        float edge = smoothstep(0.0, 0.05, e);
        vec4 v = uInvProj * vec4(vNdc, 1.0, 1.0);
        vec3 dir = normalize(uCamRot * (v.xyz / v.w));
        float ang = acos(clamp(dot(dir, uPortal), -1.0, 1.0));
        float f = 0.22;
        float room = smoothstep(uRadius - f, uRadius + f, ang);
        float rim = 1.0 - abs(room * 2.0 - 1.0);
        col = mix(col, vec3(0.75, 0.9, 1.0), rim * 0.45);
        gl_FragColor = vec4(col, edge * max(room, rim * 0.6));
      }`,
  }));
  bgScene.add(bgMesh);
  bgCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  overlayScene = new THREE.Scene();
  overlayMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, depthTest: false, depthWrite: false });
  overlayScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), overlayMat));

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(50, 1, 0.05, 320);
  camera.focus = 2.2;
  scene.add(camera);
  stereo = new THREE.StereoCamera();
  stereo.eyeSep = 0.064;

  scene.add(new THREE.HemisphereLight(0xe4f6ff, 0x1a1f33, 1.7));
  const headLight = new THREE.DirectionalLight(0xffffff, 2.2);
  headLight.position.set(0.6, 1.2, 0.5);
  headLight.target.position.set(0, -0.3, -3);
  camera.add(headLight, headLight.target);

  world = new THREE.Group();
  scene.add(world);

  gaze = new Gaze(camera, sound);
  toast = new Toast(camera);
  hands = new Hands({ camera, gaze, toast: (m, ms) => toast.show(m, ms) }, els.video);
  gaze.hand = hands;

  ctx = {
    renderer, scene, camera, world, gaze, sound, settings, saveSettings, sizeKey, apps,
    // While JARVIS's HUD is up, messages appear in it (a floating toast would cover his reply).
    toast: (msg, ms) => (ctx.jarvis && ctx.jarvis.isOpen ? ctx.jarvis.notice(msg, ms) : toast.show(msg, ms)),
    headingDir, headPitch, immersion, setEnvironment,
    activeCam: () => activeCam,
    switchCamera,
    recenter: () => doRecenter(),
    exit: () => exitVR(),
    // Clear the space: close every app window, Home and the JARVIS HUD.
    closeAll: () => {
      let n = 0;
      for (const [id, app] of Object.entries(apps)) if (id !== 'jarvis' && app && app.isOpen) { app.close(); n++; }
      if (ctx.home.isOpen) { ctx.home.close(); n++; }
      if (ctx.jarvis.isOpen) { ctx.jarvis.close(); n++; }
      if (gaze.drag) gaze.endDrag();
      ctx.toast(n ? 'All closed' : 'Nothing open', 1400);
    },
    // Each app dims the room under its own key; the darkest request wins.
    setDim: (v, key = 'default') => {
      if (v > 0) dims[key] = v; else delete dims[key];
      dim = 0;
      for (const k in dims) dim = Math.max(dim, dims[k]);
    },
    launch: (id) => {
      if (!apps[id]) apps[id] = APP_FACTORIES[id](ctx);
      apps[id].open();
    },
    video: cinemaVideo, videoName: cinemaVideoName,
    hands,
    setHands, setFollow,
    follow: () => settings.follow,
    handsOn: () => settings.hands,
    quality: () => quality,
    stats: () => ({
      fps: fpsShown,
      render: `${Math.round(quality.pr * 100) / 100}× · ${renderer.domElement.width}×${renderer.domElement.height}`,
      hands: !settings.hands ? 'Off' : hands.status === 'ready' ? (hands.active ? 'Tracking' : `Ready (${hands.delegate})`) : hands.status,
      camera: `${activeCam === 'ultra' ? 'Ultra-wide' : 'Main'} ${els.video.videoWidth}×${els.video.videoHeight}`,
      world: immersion.target === 0 ? 'Passthrough' : `${env.current ? env.current.name : ''} ${Math.round(immersion.target * 100)}%`,
    }),
  };
  ctx.appIds = Object.keys(APP_FACTORIES);
  env = new Environments(ctx);
  ctx.env = env;
  ctx.home = createHome(ctx);
  ctx.dock = createDock(ctx);
  ctx.liveViewers = () => liveViewers;
  ctx.jarvis = new Jarvis(ctx, els.video);
  cast = new Cast({
    canvas: els.canvas,
    audioStream: () => sound.stream,
    onViewers: (n, ev) => {
      const was = liveViewers;
      liveViewers = n;
      if (ev === 'join' && n > 0) ctx.toast(`🔴 LIVE · ${n} watching on the PC`, 2500);
      else if (ev === 'leave' && was > 0 && n === 0) ctx.toast('Live view ended', 1800);
    },
  });
  ctx.cast = cast;
  if (new URLSearchParams(location.search).has('debug')) window.__neo = ctx; // for automated tests

  threeReady = true;
}

let lastTime = 0;
let enteredAt = 0;
let lastPortrait = null;
let fpsFrames = 0;
let fpsT = 0;
let fpsShown = 0;
const _camRot = new THREE.Matrix3();
const _invProj = new THREE.Matrix4();
const _wq = new THREE.Quaternion();
const _size = new THREE.Vector2();

let frameNo = 0;      // counts frames (the transparent sort caches distances per frame)
function loop(now) {
  frameNo++;
  const dt = Math.min(0.25, (now - lastTime) / 1000);
  lastTime = now;
  const t = now / 1000;

  fpsFrames++;
  fpsT += dt;
  if (fpsT >= 1) {
    fpsShown = Math.round(fpsFrames / fpsT);
    fpsFrames = 0;
    fpsT = 0;
    if (now - enteredAt > 4000 && document.visibilityState === 'visible') quality.step(fpsShown, now);
  }

  const W = window.innerWidth;
  const H = window.innerHeight;
  renderer.getSize(_size);
  if (_size.x !== W || _size.y !== H) renderer.setSize(W, H, false);

  const portrait = H > W;
  els.rotate.classList.toggle('on', portrait);
  if (lastPortrait === true && !portrait) needRecenter = true;
  lastPortrait = portrait;

  if (els.video.paused && els.video.srcObject) els.video.play().catch(() => {});

  updateHead();
  if (needRecenter && (orient.has || performance.now() > 1500)) {
    recenter();
    needRecenter = false;
  }
  updateFollow(dt);
  announceCamera();
  if (bootAt && now > bootAt) { bootAt = 0; if (!ctx.home.isOpen) ctx.home.open(); }

  // Eye viewports: each picture is centred on a lens, the two centres one lens distance apart.
  const eyeW = Math.round(Math.min(W / 2, settings.lens * PX_PER_MM));
  const eyeAspect = eyeW / H;
  cast.setLayout({ x: (W / 2 - eyeW) / W, w: eyeW / W });

  // Camera picture fills `scale` of each eye, cropped to the eye's shape. The virtual
  // camera's FOV matches it so virtual things stay locked to the room.
  const vw = els.video.videoWidth || 4;
  const vh = els.video.videoHeight || 3;
  const vAspect = vw / vh;
  let rx = 1;
  let ry = 1;
  if (vAspect > eyeAspect) rx = eyeAspect / vAspect; else ry = vAspect / eyeAspect;
  const scale = settings[activeCam === 'ultra' ? 'sizeUltra' : 'sizeMain'] / 100;
  bgMesh.scale.set(scale, scale, 1);
  const bu = bgMesh.material.uniforms;
  bu.uRepeat.value.set(rx, ry);
  bu.uOffset.value.set((1 - rx) / 2, (1 - ry) / 2);

  const camFov = CAM_FOV[activeCam] * settings.fovAdj / 100;
  const tanLong = Math.tan((camFov / 2) * D2R);
  const tanHalfV = vw >= vh ? tanLong * (vh / vw) : tanLong;
  camera.fov = 2 * Math.atan((tanHalfV * ry) / scale) / D2R;
  camera.aspect = eyeAspect;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  stereo.update(camera);

  // Environment transition (fade through black), immersion, dimming.
  if (transition) {
    if (transition.phase === 0) {
      blackout = Math.min(1, blackout + dt * 4);
      if (blackout >= 1) { env.show(transition.id); transition.phase = 1; }
    } else {
      blackout = Math.max(0, blackout - dt * 3);
      if (blackout <= 0) transition = null;
    }
  }
  immersion.value = Math.abs(immersion.target - immersion.value) < 0.002 ? immersion.target : damp(immersion.value, immersion.target, 2.2, dt);
  overlayMat.opacity = Math.max(blackout, dim);

  // Hands, then apps and UI.
  hands.update(dt, { tanHalfV, aspect: vAspect }, immersion.value);
  gaze.update(dt);
  ctx.home.update(t, dt);
  ctx.dock.update(t, dt);
  for (const a of Object.values(apps)) a.update(t, dt);
  ctx.jarvis.update(t, dt);
  toast.update(dt);
  _wq.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, anchorYaw); // environment frame: never follows you
  if (immersion.value > 0.001) env.update(t, dt, _wq);

  bu.uPortal.value.copy(portalLocal).applyQuaternion(_wq);
  bu.uRadius.value = portalRadius(immersion.value);
  _camRot.setFromMatrix4(camera.matrixWorld);
  bu.uCamRot.value.copy(_camRot);

  // Draw: clear, then left eye, then right eye.
  renderer.setScissorTest(true);
  renderer.setViewport(0, 0, W, H);
  renderer.setScissor(0, 0, W, H);
  renderer.setClearColor(0x000000, 1);
  renderer.clear();
  drawEye(W / 2 - eyeW, eyeW, H, stereo.cameraL);
  drawEye(W / 2, eyeW, H, stereo.cameraR);
  renderer.setScissorTest(false);
  cast.frame(); // live view: copy one eye into the stream (only while someone watches)
}

// Immersion -> portal size (radians from the centre of the portal to its edge).
// 25% ≈ a window in front of you, 50% ≈ most of your view, 100% = all around you.
const PORTAL_KEYS = [[0, -0.3], [0.25, 0.3], [0.5, 0.62], [0.75, 1.05], [1, Math.PI + 0.3]];
function portalRadius(v) {
  for (let i = 1; i < PORTAL_KEYS.length; i++) {
    const [x1, y1] = PORTAL_KEYS[i];
    if (v <= x1) {
      const [x0, y0] = PORTAL_KEYS[i - 1];
      return y0 + (y1 - y0) * ((v - x0) / (x1 - x0));
    }
  }
  return Math.PI + 0.3;
}

function drawEye(x, w, h, cam) {
  renderer.setViewport(x, 0, w, h);
  renderer.setScissor(x, 0, w, h);
  if (immersion.value > 0.001) {
    // the 3D worlds are lit like real places: filmic tone mapping for them only
    const live = env.built[env.currentId];
    renderer.toneMapping = live && live.toneMapping ? live.toneMapping : THREE.NoToneMapping;
    renderer.render(env.scene, cam);
    renderer.toneMapping = THREE.NoToneMapping;
  }
  if (immersion.value < 0.999) {
    bgMesh.material.uniforms.uInvProj.value.copy(_invProj.copy(cam.projectionMatrix).invert());
    renderer.render(bgScene, bgCam);
  }
  if (overlayMat.opacity > 0.001) renderer.render(overlayScene, bgCam);
  renderer.clearDepth();
  renderer.render(scene, cam);
}
