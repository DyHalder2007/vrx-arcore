// NeoView: a spatial "OS" for a phone in a VR box.
// Camera passthrough + stereo split screen + head tracking + immersive environments + gaze-driven apps.
import * as THREE from 'three';
import { Gaze, Toast, Sound, D2R, clamp, damp, TEX, updateAllPanelCurves, getManagedPanels, restorePanelLayout, clearSavedLayouts } from './js/ui.js';
import { Hands } from './js/hands.js';
import { Tracker } from './js/tracker.js';
import { Web6DOF } from './js/web6dof.js';
import { WebXRARCore, checkWebXRSupport } from './js/webxr-arcore.js';
import { createRestartScreen } from './js/restart-screen.js';
import { Environments, ENVIRONMENTS } from './js/environments.js';
import { createHome, createDock, createDiagnosticsPill } from './js/home.js';
import { createShowroom } from './js/apps/showroom.js';
import { createEnvironmentsApp } from './js/apps/environments-app.js';
import { createDisplayApp } from './js/apps/display.js';
import { createCalibrateWizard } from './js/apps/calibrate.js';
import { createWidgets } from './js/apps/widgets.js';
import { createMusic } from './js/apps/music.js';
import { createPlanets } from './js/apps/planets.js';
import { createCinema } from './js/apps/cinema.js';
import { createDesktop } from './js/apps/desktop.js';
import { createKeyboardApp } from './js/apps/keyboard.js';
import { createWebPanel } from './js/apps/webpanel.js';
import { createArc } from './js/apps/arc.js';
import { createRepulsor } from './js/apps/repulsor.js';
import { createBoxing } from './js/apps/boxing.js';
import { createJarvisPanel } from './js/apps/jarvis-panel.js';
import { createControlCenter } from './js/apps/control-center.js';
import { createNotesApp } from './js/apps/notes.js';
import { createPhotosApp } from './js/apps/photos.js';
import { createVisionHud } from './js/apps/vision-hud.js';
import { createTranslatorApp } from './js/apps/translator.js';
import { createMindfulnessApp } from './js/apps/mindfulness.js';
import { saveLayout, loadLayout, saveLastWorkspace, restoreLastWorkspace } from './js/layouts.js';
import { Cast } from './js/cast.js';
import { Jarvis, primeVoice } from './js/jarvis.js';

// ---------------------------------------------------------------------------
// DOM + settings
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const els = {
  start: $('start'), startBtn: $('startBtn'), status: $('status'),
  vr: $('vr'), canvas: $('gl'), rotate: $('rotate'), video: $('cam'), fpsMeter: $('fpsMeter'),
};

const ARCORE_MODE = new URLSearchParams(location.search).has('arcore');
const _yawV = new THREE.Vector3();
function quatYaw(q) {
  _yawV.set(0, 0, -1).applyQuaternion(q);
  return Math.atan2(-_yawV.x, -_yawV.z);
}
const _tmpRawPos = new THREE.Vector3();
const _tmpRawQuat = new THREE.Quaternion();
const arcoreState = {
  active: false,
  tracking: false,
  wasTracking: false,
  hasPose: false,
  hasGoodPose: false,
  lastPoseMs: 0,
  fovY: 0,
  rawPos: new THREE.Vector3(),
  rawQuat: new THREE.Quaternion(),
  lastGoodPos: new THREE.Vector3(),
  lastGoodQuat: new THREE.Quaternion(),
  originPos: new THREE.Vector3(),
  posOffset: new THREE.Vector3(),
  savedPos: new THREE.Vector3(),
  savedYaw: 0,
  arcoreYawQuat: new THREE.Quaternion(),
  gyroYawQuat: new THREE.Quaternion(),
  gyroYawPending: false,
  arcoreAlignPending: false,
  arcorePosAlignPending: false,
  waitingFreshPose: false,
  originSet: false,
  cameraOff: false,
  lastScale: -1,
  lastEyeFrac: -1,
  lastWallActive: false,
  wallPos: new THREE.Vector3(),
  wallNorm: new THREE.Vector3(),
  wallTime: 0,
};
window.__arcorePose = (tx, ty, tz, qx, qy, qz, qw, tracking, fovY = 0) => {
  const nowMs = performance.now();
  arcoreState.active = true;
  const isTracking = !!tracking;
  arcoreState.tracking = isTracking;
  if (fovY > 15 && fovY < 130) arcoreState.fovY = fovY;

  const qLenSq = qx * qx + qy * qy + qz * qz + qw * qw;
  if (qLenSq < 0.25) return; // ignore invalid/zeroed quaternion during pause/resume
  _tmpRawPos.set(tx, ty, tz);
  _tmpRawQuat.set(qx, qy, qz, qw).normalize();

  // When ARCore temporarily loses tracking, freeze position so panels never jump to (0,0,0).
  if (!isTracking && arcoreState.hasGoodPose && !arcoreState.arcoreAlignPending) {
    if (_tmpRawQuat.angleTo(arcoreState.lastGoodQuat) <= 0.35) {
      arcoreState.rawQuat.copy(_tmpRawQuat);
    }
    arcoreState.wasTracking = false;
    return;
  }

  // Detect tracking recovery or sudden ARCore VIO relocalization jump and re-anchor seamlessly
  // so all panels stay locked in the exact same place instead of shifting sideways.
  const dtMs = nowMs - arcoreState.lastPoseMs;
  if (isTracking && arcoreState.hasGoodPose && !arcoreState.arcoreAlignPending && !arcoreState.cameraOff) {
    const prevYaw = quatYaw(arcoreState.lastGoodQuat);
    const nextYaw = quatYaw(_tmpRawQuat);
    const yawJump = Math.abs(Math.atan2(Math.sin(nextYaw - prevYaw), Math.cos(nextYaw - prevYaw)));
    const posJump = _tmpRawPos.distanceTo(arcoreState.lastGoodPos);
    const relocalized = !arcoreState.wasTracking || (dtMs < 180 && (yawJump > 0.35 || posJump > 0.40));
    if (relocalized) {
      const liveYaw = camera ? quatYaw(camera.quaternion) : arcoreState.savedYaw;
      const dy = Math.atan2(Math.sin(liveYaw - nextYaw), Math.cos(liveYaw - nextYaw));
      arcoreState.arcoreYawQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, dy);
      arcoreState.originPos.copy(_tmpRawPos);
      if (camera) arcoreState.posOffset.copy(camera.position);
      arcoreState.originSet = true;
    }
  }

  arcoreState.rawPos.copy(_tmpRawPos);
  arcoreState.rawQuat.copy(_tmpRawQuat);
  if (arcoreState.waitingFreshPose && !arcoreState.cameraOff) {
    arcoreState.waitingFreshPose = false;
  }
  if (arcoreState.arcoreAlignPending && !arcoreState.cameraOff) {
    const liveYaw = camera ? quatYaw(camera.quaternion) : arcoreState.savedYaw;
    const dy = Math.atan2(Math.sin(liveYaw - quatYaw(arcoreState.rawQuat)), Math.cos(liveYaw - quatYaw(arcoreState.rawQuat)));
    arcoreState.arcoreYawQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, dy);
    arcoreState.originPos.copy(arcoreState.rawPos);
    arcoreState.posOffset.copy(arcoreState.savedPos);
    arcoreState.originSet = true;
    arcoreState.arcoreAlignPending = false;
    arcoreState.arcorePosAlignPending = !isTracking;
  } else if (arcoreState.arcorePosAlignPending && isTracking && !arcoreState.cameraOff) {
    arcoreState.originPos.copy(arcoreState.rawPos);
    arcoreState.posOffset.copy(arcoreState.savedPos);
    arcoreState.arcorePosAlignPending = false;
  } else if (!arcoreState.originSet && isTracking) {
    arcoreState.originPos.copy(arcoreState.rawPos);
    arcoreState.originSet = true;
  }
  if (isTracking) {
    arcoreState.lastGoodPos.copy(arcoreState.rawPos);
    arcoreState.lastGoodQuat.copy(arcoreState.rawQuat);
    arcoreState.hasGoodPose = true;
    arcoreState.wasTracking = true;
    arcoreState.lastPoseMs = nowMs;
  }
  arcoreState.hasPose = true;
};
window.__arcoreWallHit = (px, py, pz, nx, ny, nz) => {
  arcoreState.wallPos.set(px, py, pz);
  arcoreState.wallNorm.set(nx, ny, nz).normalize();
  arcoreState.wallTime = performance.now();
};
window.__arcoreHands = (dets) => {
  if (hands) hands.feedNative(dets);
};
const deviceInfo = { bat: -1, charging: false, tempC: 0, wifiBars: -1, wifiMbps: 0, notifEnabled: false };
window.__arcoreDeviceInfo = (bat, charging, tempC, wifiBars, wifiMbps, notifEnabled) => {
  deviceInfo.bat = Number(bat); deviceInfo.charging = !!charging; deviceInfo.tempC = Number(tempC) || 0;
  deviceInfo.wifiBars = Number(wifiBars); deviceInfo.wifiMbps = Number(wifiMbps) || 0; deviceInfo.notifEnabled = !!notifEnabled;
};
window.__arcoreNotification = (app, title, text) => {
  const body = [title, text].filter(Boolean).join(': ').slice(0, 110);
  const msg = `🔔 ${app}${body ? ` · ${body}` : ''}`;
  if (sound) sound.blip(988, 0.10, 0.035, 'sine', 1.25);
  if (ctx && ctx.jarvis && ctx.jarvis.isOpen) ctx.jarvis.notice(body || app, 4500, { label: app, icon: 'bell' });
  else if (toast) toast.show(msg, 4500);
};
window.__arcoreDictation = (text, isFinal, err) => {
  const d = ctx && ctx._dictation;
  if (!d) return;
  const clean = String(text || '').trim();
  const errStr = String(err || '').trim();
  if (!isFinal) {
    if (clean && d.onPartial) d.onPartial(clean);
    return;
  }
  d.finish();
  if (errStr) {
    if (d.onError) d.onError(errStr);
  } else if (d.onFinal) {
    d.onFinal(clean);
  }
};
window.__arcoreTtsDone = () => {
  const cb = ctx && ctx._ttsOnEnd;
  if (ctx) ctx._ttsOnEnd = null;
  if (typeof cb === 'function') cb();
};
window.__arcorePhotoPicked = (name, dataUrl) => {
  if (ctx && typeof ctx._onPhotoPicked === 'function') ctx._onPhotoPicked(name, dataUrl);
};

let stream = null;
let cameraEnabled = true;
let wakeLock = null;
let running = false;
let threeReady = false;

// lens: distance between the VR box lenses (mm). Each eye's picture is centred on a lens.
// size: camera picture size inside each eye (%), kept per camera.
// fovAdj: fine-tunes how well virtual things stay locked to the room (%).
// follow: windows come with you when you turn your head (off = they stay where you put them).
// hands: point and pinch with your hand instead of your head.
const DEFAULTS = { cam: 'ultra', lens: 62, sizeUltra: 100, sizeMain: 62, fovAdj: 100, barrel: 22, env: 'forest', follow: false, snapGrid: true, hands: true, gazePinch: true, maxHands: 2, tracker: true, web6dof: true, pcAudio: false, jarvisWake: true, lowLightBoost: false, autoRestore: false, travelMode: false };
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
// v1 steady panels: ensure Follow mode starts OFF so windows stay fully world-locked.
if (settings.steadyV !== 1) { settings.follow = false; settings.steadyV = 1; saveSettings(); }
const sizeKey = () => (((running && !ARCORE_MODE) ? activeCam : settings.cam) === 'ultra' ? 'sizeUltra' : 'sizeMain');

const sliders = {
  lens: { key: () => 'lens', fmt: (v) => `${v} mm` },
  size: { key: sizeKey, fmt: (v) => `${v}%` },
  fovAdj: { key: () => 'fovAdj', fmt: (v) => `${v}%` },
  barrel: { key: () => 'barrel', fmt: (v) => (Number(v) ? `${(Number(v) / 100).toFixed(2)}` : 'Off') },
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
for (const el of [$('gear'), vrSettings]) {
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  el.addEventListener('beforexrselect', (e) => e.preventDefault());
}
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
function loadCinemaVideoFile(f) {
  if (!f) return;
  if (cinemaVideo) { URL.revokeObjectURL(cinemaVideo.src); cinemaVideo.remove(); }
  const v = document.createElement('video');
  v.setAttribute('playsinline', '');
  v.setAttribute('webkit-playsinline', '');
  v.playsInline = true;
  v.loop = true;
  v.preload = 'auto';
  v.src = URL.createObjectURL(f);
  v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.appendChild(v);
  cinemaVideo = v;
  cinemaVideoName = f.name.replace(/\.[^.]+$/, '');
  $('videoName').textContent = cinemaVideoName;
  if (ctx) {
    ctx.video = v;
    ctx.videoName = cinemaVideoName;
    if (apps.cinema && apps.cinema.isOpen && apps.cinema.playImported) {
      apps.cinema.playImported();
    } else {
      ctx.toast(`🎬 Imported: ${cinemaVideoName}`, 2200);
    }
  }
}
$('videoFile').addEventListener('change', () => {
  const f = $('videoFile').files[0];
  if (f) loadCinemaVideoFile(f);
});

// Top-level mobile video picker + tap-to-pick overlay (Android Chrome blocks file input
// clicks fired from gaze dwell, hand pinch, or ESP32 controller without a screen tap).
const cinemaVideoInput = document.createElement('input');
cinemaVideoInput.type = 'file';
cinemaVideoInput.accept = 'video/*';
cinemaVideoInput.id = 'cinemaVideoInput';
cinemaVideoInput.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;';
document.body.appendChild(cinemaVideoInput);

const cinemaImportOverlay = document.createElement('div');
cinemaImportOverlay.id = 'cinemaImportOverlay';
cinemaImportOverlay.style.cssText = [
  'position:fixed', 'inset:0', 'z-index:99999', 'display:none',
  'flex-direction:column', 'align-items:center', 'justify-content:center', 'gap:18px',
  'background:rgba(8,12,20,0.84)', 'backdrop-filter:blur(10px)', '-webkit-backdrop-filter:blur(10px)',
  'font-family:system-ui,-apple-system,sans-serif', 'color:#fff', 'text-align:center', 'padding:24px',
].join(';');
cinemaImportOverlay.innerHTML = `
  <label for="cinemaVideoInput" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:28px 36px;border-radius:24px;background:linear-gradient(135deg,#30d158,#1f9d45);color:#fff;font-size:20px;font-weight:700;box-shadow:0 12px 36px rgba(48,209,88,0.4);cursor:pointer;max-width:90vw;">
    <span style="font-size:34px;line-height:1;">🎬</span>
    <span>Tap here to choose a video</span>
    <span style="font-size:13px;font-weight:500;opacity:0.9;">Opens your phone gallery / files</span>
  </label>
  <button type="button" id="cinemaImportCancel" style="padding:10px 24px;border-radius:999px;border:1px solid rgba(255,255,255,0.35);background:rgba(255,255,255,0.12);color:#fff;font-size:15px;font-weight:600;cursor:pointer;">Cancel</button>
`;
document.body.appendChild(cinemaImportOverlay);
const hideImportOverlay = () => { cinemaImportOverlay.style.display = 'none'; };
cinemaImportOverlay.querySelector('#cinemaImportCancel').addEventListener('click', (e) => {
  e.stopPropagation();
  hideImportOverlay();
});
cinemaImportOverlay.addEventListener('click', (e) => {
  if (e.target === cinemaImportOverlay) hideImportOverlay();
});
cinemaVideoInput.addEventListener('change', () => {
  hideImportOverlay();
  const f = cinemaVideoInput.files && cinemaVideoInput.files[0];
  if (f) loadCinemaVideoFile(f);
});
cinemaVideoInput.addEventListener('cancel', hideImportOverlay);

function setStatus(msg, isError = false) {
  els.status.textContent = msg;
  els.status.classList.toggle('err', isError);
}

// ---------------------------------------------------------------------------
// Start / exit
// ---------------------------------------------------------------------------
const sound = new Sound();
let webxrSupported = false;
checkWebXRSupport().then((ok) => { webxrSupported = ok; });
els.startBtn.addEventListener('click', start);

async function start() {
  if (!ARCORE_MODE && !window.isSecureContext) {
    setStatus('Camera needs a secure page. Open the https:// address shown by the server, not http://.', true);
    return;
  }
  if (!ARCORE_MODE && (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)) {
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
  setStatus('Starting ARCore 6-DOF…');

  let usedWebXR = false;
  let webxrErr = '';
  let motion = 'granted';

  if (!ARCORE_MODE) {
    // CRITICAL: Launch WebXR ARCore BEFORE tryFullscreen() or any other await so Android Chrome
    // preserves the user tap gesture for navigator.xr.requestSession('immersive-ar').
    if (webxrSupported && settings.web6dof !== false) {
      try {
        if (!threeReady) initThree();
        if (!webxr) webxr = new WebXRARCore();
        await webxr.start(renderer, {
          overlayRoot: $('vrOverlay'),
          onFrame: (time, frame) => { if (running) loop(time, frame); },
          onSelect: () => { if (running && gaze && !vrSettings.classList.contains('on')) gaze.select(); },
          onEnd: () => { if (running) exitVR(); },
        });
        usedWebXR = true;
        cameraEnabled = true;
      } catch (err) {
        usedWebXR = false;
        webxrErr = (err && (err.message || err.name)) || 'ARCore session declined';
      }
    }
    if (!usedWebXR) {
      setStatus('Asking for permissions…');
      tryFullscreen();
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        try { motion = await DeviceOrientationEvent.requestPermission(); } catch (_) { motion = 'denied'; }
      }
      if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
        try { await DeviceMotionEvent.requestPermission(); } catch (_) {}
      }
      try {
        await openCamera();
      } catch (err) {
        els.startBtn.disabled = false;
        setStatus(cameraError(err), true);
        return;
      }
    }
  } else {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    if (els.vr) els.vr.style.background = 'transparent';
    if (els.canvas) els.canvas.style.background = 'transparent';
    cameraEnabled = true;
    arcoreState.cameraOff = false;
  }

  els.startBtn.disabled = false;
  setStatus(ARCORE_MODE ? 'ARCore 6-DOF active.' : usedWebXR ? 'ARCore 6-DOF Room-Lock active.' : (motion === 'granted' ? 'Ready.' : 'Motion access was denied, so head tracking is off. Reload to try again.'));
  enterVR();
  if (ctx) {
    if (usedWebXR) {
      ctx.toast('ARCore Room-Lock 6-DOF ON — panels stick where released & snap to walls', 4200);
    } else if (webxrErr) {
      ctx.toast(`ARCore WebXR off (${webxrErr}) — camera fallback`, 4500);
    }
  }
}

const VIDEO_QUALITY = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 } };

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
  if (!(webxr && webxr.active)) renderer.setAnimationLoop(loop);
  cast.start();
  hands.setEnabled(settings.hands);
  if (ARCORE_MODE && window.VRXNative) {
    if (typeof window.VRXNative.setHandsEnabled === 'function') { try { window.VRXNative.setHandsEnabled(settings.hands); } catch (_) {} }
    if (typeof window.VRXNative.setLowLightBoost === 'function') { try { window.VRXNative.setLowLightBoost(!!settings.lowLightBoost); } catch (_) {} }
  }
  if (hands && typeof hands.setMaxHands === 'function') hands.setMaxHands(settings.maxHands === 1 ? 1 : 2);
  tracker.setEnabled(settings.tracker);
  ctx.jarvis.wakeUp();
  bootAt = performance.now() + 900;
  if (settings.autoRestore) {
    setTimeout(() => { if (running) restoreLastWorkspace(ctx); }, 1400);
  }
  if (firstEnter) {
    firstEnter = false;
    setTimeout(() => ctx.toast('Look at a button until the ring fills · Look down for the dock', 5000), 3200);
  }
}

function exitVR() {
  if (settings.autoRestore && ctx) { try { saveLastWorkspace(ctx); } catch (_) {} }
  running = false;
  closeVrSettings();
  renderer.setAnimationLoop(null);
  if (webxr && webxr.active) webxr.end();
  if (apps.music) apps.music.stop();
  // close every app (PC Screen also hangs up its video link), Home, and any drag
  for (const [id, app] of Object.entries(apps)) if (id !== 'jarvis' && app && app.isOpen) { try { app.close(); } catch (_) { /* keep going */ } }
  if (ctx.home.isOpen) ctx.home.close();
  if (gaze.drag) gaze.endDrag();
  if (ARCORE_MODE && arcoreState.lastWallActive) {
    arcoreState.lastWallActive = false;
    if (window.VRXNative && typeof window.VRXNative.setWallSnapActive === 'function') {
      try { window.VRXNative.setWallSnapActive(false); } catch (_) {}
    }
  }
  cast.stop();
  hands.setEnabled(false);
  tracker.setEnabled(false);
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

const _gyroQ = new THREE.Quaternion();
const _arTargetPos = new THREE.Vector3();
const _arTargetQuat = new THREE.Quaternion();
let _arPoseInit = false;
let _gyroInit = false;
function updateHead() {
  if (ARCORE_MODE && arcoreState.hasPose && !arcoreState.cameraOff && !arcoreState.waitingFreshPose) {
    _arTargetQuat.copy(arcoreState.arcoreYawQuat).multiply(arcoreState.rawQuat);
    if (!settings.travelMode) {
      _arTargetPos.copy(arcoreState.rawPos).sub(arcoreState.originPos).applyQuaternion(arcoreState.arcoreYawQuat).add(arcoreState.posOffset);
    }
    if (!_arPoseInit) {
      camera.quaternion.copy(_arTargetQuat);
      if (!settings.travelMode) camera.position.copy(_arTargetPos);
      _arPoseInit = true;
    } else {
      // Smooth out WebView vs ARCore VSync phase jitter while keeping head turns crisp and lag-free
      const ang = camera.quaternion.angleTo(_arTargetQuat);
      if (ang > 0.35) camera.quaternion.copy(_arTargetQuat);
      else camera.quaternion.slerp(_arTargetQuat, ang < 0.004 ? 0.45 : 0.78);
      if (!settings.travelMode) {
        if (camera.position.distanceTo(_arTargetPos) > 0.35) camera.position.copy(_arTargetPos);
        else camera.position.lerp(_arTargetPos, 0.65);
      }
    }
    return;
  }
  if (orient.has) {
    _euler.set(orient.beta * D2R, orient.alpha * D2R, -orient.gamma * D2R, 'YXZ');
    _gyroQ.setFromEuler(_euler);
    _gyroQ.multiply(_q1);
    _gyroQ.multiply(_q0.setFromAxisAngle(_zee, -screenAngle() * D2R));
    if (ARCORE_MODE && (arcoreState.cameraOff || arcoreState.waitingFreshPose)) {
      if (arcoreState.gyroYawPending) {
        const dy = wrapAngle(arcoreState.savedYaw - quatYaw(_gyroQ));
        arcoreState.gyroYawQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, dy);
        arcoreState.gyroYawPending = false;
      }
      camera.quaternion.copy(arcoreState.gyroYawQuat).multiply(_gyroQ);
      camera.position.copy(arcoreState.savedPos);
    } else if (!_gyroInit) {
      camera.quaternion.copy(_gyroQ);
      _gyroInit = true;
    } else {
      // Adaptive micro-jitter filter: silky steady when still, zero-lag instant when turning head
      const ang = camera.quaternion.angleTo(_gyroQ);
      if (ang > 0.012) camera.quaternion.copy(_gyroQ);
      else camera.quaternion.slerp(_gyroQ, ang < 0.0025 ? 0.35 : 0.72);
    }
  } else if (!(ARCORE_MODE && (arcoreState.cameraOff || arcoreState.waitingFreshPose))) {
    _euler.set(dragPitch, dragYaw, 0, 'YXZ');
    camera.quaternion.setFromEuler(_euler);
  }
}

const _fw = new THREE.Vector3();
const _hd = new THREE.Vector3();
const _iq = new THREE.Quaternion();
function headForward() { return _fw.set(0, 0, -1).applyQuaternion(camera.quaternion); }
// Horizontal look direction in the world group's own coordinates (zero allocation).
function headingDir() {
  _hd.copy(headForward()).applyQuaternion(_iq.copy(world.quaternion).invert());
  _hd.y = 0;
  if (_hd.lengthSq() < 1e-4) _hd.set(0, 0, -1);
  return _hd.normalize();
}
function headPitch() { return Math.asin(clamp(headForward().y, -1, 1)); }

// Two frames of reference: `world` holds the windows (it turns with you in follow mode),
// `anchorYaw` holds the environment and the immersion portal (they never follow you).
let needRecenter = true;
let anchorYaw = 0;
function recenter() {
  if (ARCORE_MODE && arcoreState.hasPose) {
    arcoreState.originPos.copy(arcoreState.rawPos);
    arcoreState.posOffset.set(0, 0, 0);
    arcoreState.savedPos.set(0, 0, 0);
    arcoreState.originSet = true;
  } else if (webxr && webxr.active) {
    webxr.resetOrigin();
    if (camera) camera.position.set(0, 0, 0);
  } else {
    if (web6dof) web6dof.reset();
    if (camera) camera.position.set(0, 0, 0);
  }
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
  if (!settings.follow || gaze.drag) return;
  const f = headForward();
  const speed = f.angleTo(_prevHead) / Math.max(dt, 1e-3);
  _prevHead.copy(f);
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

async function setHands(on) {
  settings.hands = !!on;
  saveSettings();
  if (settings.hands && !cameraEnabled) {
    await setCamera(true);
  }
  if (ARCORE_MODE) {
    hands.nativeMode = true;
    if (window.VRXNative && typeof window.VRXNative.setHandsEnabled === 'function') {
      try { window.VRXNative.setHandsEnabled(settings.hands); } catch (_) {}
    }
  }
  hands.setEnabled(settings.hands);
  if (settings.hands) {
    if (hands.status === 'loading') ctx.toast('✋ Loading hand tracking…', 2200);
    else if (hands.status === 'ready') ctx.toast('✋ Hand tracking ON · pinch to select', 1800);
  } else {
    ctx.toast('✋ Hand tracking OFF · gaze/tap active', 1800);
  }
}

function setTracker(on) {
  settings.tracker = on;
  saveSettings();
  tracker.setEnabled(on);
  ctx.toast(on ? '🎯 UDP 5005 6-DOF tracker armed' : '6-DOF tracker off', 2000);
}

function setPcAudio(on) {
  settings.pcAudio = on;
  saveSettings();
  ctx.toast(on ? '🎧 JARVIS audio routed to PC earbuds' : '📱 JARVIS audio on phone speaker', 2000);
}


let focusDimOn = false;
function setFocusDim(on) {
  focusDimOn = !!on;
  if (ctx) {
    ctx.setDim(focusDimOn ? 0.68 : 0, 'focus');
    ctx.toast(focusDimOn ? '💡 Focus Dim ON (room dimmed)' : '💡 Focus Dim OFF', 1600);
  }
}

function setSnapGrid(on) {
  settings.snapGrid = !!on;
  saveSettings();
  if (gaze) gaze.snapGrid = settings.snapGrid;
  if (ctx) ctx.toast(settings.snapGrid ? '🧲 Snap-to-Grid ON' : '🧲 Snap-to-Grid OFF', 1600);
}

async function setCamera(on) {
  cameraEnabled = !!on;
  if (ARCORE_MODE) {
    // Snapshot current world pose so panels stay locked in the exact same place across ON/OFF toggles.
    if (camera) {
      arcoreState.savedYaw = quatYaw(camera.quaternion);
      arcoreState.savedPos.copy(camera.position);
    }
    arcoreState.cameraOff = !cameraEnabled;
    const bg = cameraEnabled ? 'transparent' : '#000';
    document.documentElement.style.background = bg;
    document.body.style.background = bg;
    if (cameraEnabled) {
      arcoreState.arcoreAlignPending = true;
      arcoreState.arcorePosAlignPending = true;
      arcoreState.waitingFreshPose = true;
      // Camera ON: start slightly below native DPR for constant locked 60 FPS
      quality.last = null;
      quality.good = 0;
      if (quality.pr !== _camStartPr) {
        quality.pr = _camStartPr;
        if (renderer) renderer.setPixelRatio(_camStartPr);
      }
    } else {
      arcoreState.gyroYawPending = true;
      arcoreState.arcoreAlignPending = false;
      arcoreState.arcorePosAlignPending = false;
      arcoreState.waitingFreshPose = false;
      // Camera OFF: restore 100% full native resolution for locked 90 FPS
      quality.last = null;
      quality.good = 0;
      if (quality.pr !== quality.max) {
        quality.pr = quality.max;
        if (renderer) renderer.setPixelRatio(quality.max);
      }
    }
    if (window.VRXNative && typeof window.VRXNative.setCameraActive === 'function') {
      try { window.VRXNative.setCameraActive(cameraEnabled); } catch (_) {}
    } else if (window.VRXNative && typeof window.VRXNative.setPassthrough === 'function') {
      try { window.VRXNative.setPassthrough(cameraEnabled); } catch (_) {}
    }
    if (!cameraEnabled && hands) {
      for (const h of hands.list) hands.lose(h);
    }
    if (ctx) ctx.toast(cameraEnabled ? '📷 Camera ON (ARCore 6-DOF active)' : '📷 Camera OFF (hardware paused · gyro 3-DOF)', 2000);
    return;
  }
  if (!cameraEnabled) {
    stopStream();
    els.video.pause();
    els.video.srcObject = null;
    if (hands) {
      hands.inflight = false;
      for (const h of hands.list) hands.lose(h);
    }
    if (ctx) ctx.toast('📷 Camera OFF (extra FPS & battery)', 2000);
    return;
  }
  try {
    await openCamera();
    if (hands) hands.lastVideoTime = -1;
    if (videoTex && els.video.readyState >= 2) videoTex.needsUpdate = true;
    if (ctx) ctx.toast('📷 Camera ON', 1800);
  } catch (_) {
    cameraEnabled = false;
    if (ctx) ctx.toast('Could not turn camera back on', 2200);
  }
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
  if (!orient.has && !(ARCORE_MODE && arcoreState.hasPose)) { dragYaw = 0; dragPitch = 0; world.rotation.y = 0; anchorYaw = 0; } else recenter();
  if (tracker && tracker.active) tracker.recenter();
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
let renderer, scene, camera, stereo, world, gaze, toast, env, ctx, cast, hands, tracker, web6dof, webxr, restartScreen;
let eyeRT = null, distortScene, distortMat;

// Automatic render resolution: as sharp as the screen allows (iPhones are 3×), lowered a step
// whenever the frame rate drops, raised again when there's headroom. If a lower resolution
// doesn't make it faster (e.g. Low Power Mode caps Safari at 30 fps), it goes back up.
// ARCore App mode: 100% full native resolution when Camera OFF (locked 90 FPS); when Camera ON
// (capped at 60 Hz), starts slightly below native (~76% DPR, capped at ~82%) and trims down to
// >=65% native if needed to hold a rock-solid constant 60 FPS.
const _rawDpr = Math.max(window.devicePixelRatio || 2, 1);
const _maxPr = ARCORE_MODE ? Math.min(_rawDpr, 3.0) : Math.min(_rawDpr, 2.5);
const _camMaxPr = ARCORE_MODE ? Math.max(1.85, +(_maxPr * 0.82).toFixed(2)) : _maxPr;
const _camStartPr = ARCORE_MODE ? Math.max(1.75, +(_maxPr * 0.76).toFixed(2)) : Math.min(_maxPr, 2.0);
const _startPr = ARCORE_MODE ? _camStartPr : Math.min(_maxPr, 2.0);
const _stepPr = ARCORE_MODE ? 0.10 : 0.15;
const quality = {
  targetFps: ARCORE_MODE ? 50 : 60,
  max: _maxPr,
  min: ARCORE_MODE ? Math.max(1.50, +(_maxPr * 0.65).toFixed(2)) : Math.max(1.25, +(_maxPr * 0.6).toFixed(2)),
  pr: _startPr,
  good: 0,
  lockUntil: 0,
  last: null, // { fpsBefore, at }
  step(fps, now) {
    const capMax = (ARCORE_MODE && cameraEnabled) ? _camMaxPr : this.max;
    const lowThresh = (ARCORE_MODE && cameraEnabled) ? 48 : 55;
    const highThresh = (ARCORE_MODE && cameraEnabled) ? 50 : 58;
    let next = Math.min(this.pr, capMax);
    if (this.last) {
      if (now - this.last.at > 2000) {
        if (fps < this.last.fpsBefore + 2) { next = Math.min(capMax, +(this.pr + _stepPr).toFixed(2)); this.lockUntil = now + 25000; }
        else this.noRaiseUntil = now + 10000;
        this.last = null;
      }
    } else if (fps < lowThresh && now > this.lockUntil && this.pr > this.min) {
      this.last = { fpsBefore: fps, at: now };
      next = Math.max(this.min, +(this.pr - _stepPr).toFixed(2));
      this.good = 0;
    } else if (fps >= highThresh) {
      this.good++;
      if (this.good >= 3 && this.pr < capMax && now > (this.noRaiseUntil || 0)) { next = Math.min(capMax, +(this.pr + _stepPr).toFixed(2)); this.good = 0; }
    } else {
      this.good = 0;
    }
    if (next !== this.pr) { this.pr = next; renderer.setPixelRatio(next); }
  },
};
let liveViewers = 0;
let bgScene, bgCam, bgMesh, videoTex, overlayScene, overlayMat;
const apps = {};
const stereoEye = { value: 0 };

const APP_FACTORIES = {
  environments: createEnvironmentsApp,
  display: createDisplayApp,
  settings: createDisplayApp,
  calibrate: createCalibrateWizard,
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
  keyboard: createKeyboardApp,
  youtube: createWebPanel,
  // 3D Holographic J.A.R.V.I.S. Control Panel (Gemini AI).
  jarvis: createJarvisPanel,
  control: createControlCenter,
  notes: createNotesApp,
  photos: createPhotosApp,
  vision: createVisionHud,
  translate: createTranslatorApp,
  mindfulness: createMindfulnessApp,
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

let _arcoreFullImmersion = false;
let blackout = 0;
let transition = null;
let dim = 0;
const dims = {};
let bootAt = 0;
let screenshotPending = false;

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
  // Fast mobile tile-GPU context: cast.frame() copies synchronously inside loop(), so preserveDrawingBuffer is not needed.
  renderer = new THREE.WebGLRenderer({ canvas: els.canvas, alpha: ARCORE_MODE, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  renderer.setPixelRatio(quality.pr);
  renderer.autoClear = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  TEX.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  // See-through layers (glass windows, icons, labels) are drawn far → near by their real distance
  // from your eyes. three.js's default uses depth along the view direction, which changes as you
  // turn your head: overlapping panels then swap order and icons at the side flicker or vanish
  // under a window. Distance doesn't change when you turn (your head only rotates), so it's stable.
  // Whole windows are sorted by the distance of the window, not of each piece: a flat panel's edges
  // are farther from you than its middle, so per-piece distance drew the glass over the icons and
  // thumbnails near its edges. Inside one window, pieces go back → front (the glass, then what's on it).
  const _sortP = new THREE.Vector3();
  const sortInfo = (item) => {
    const o = item.object;
    const u = o.userData;
    if (u._sortF === frameNo) return u;
    u._sortF = frameNo;
    let top = o;
    while (top.parent && top.parent !== world && top.parent !== scene && top.parent !== camera && !top.parent.isScene) top = top.parent;
    const tu = top.userData;
    if (tu._sortTopF !== frameNo) {
      tu._sortTopF = frameNo;
      tu._sortD = _sortP.setFromMatrixPosition(top.matrixWorld).lengthSq();
      if (!tu._sortInvM) tu._sortInvM = new THREE.Matrix4();
      tu._sortInvM.copy(top.matrixWorld).invert();
    }
    u._sortTop = top.id;
    u._sortD = tu._sortD;
    u._sortZ = top === o ? 0 : _sortP.setFromMatrixPosition(o.matrixWorld).applyMatrix4(tu._sortInvM).z;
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

  // Passthrough: in ARCore mode the native GL layer renders the camera, so skip VideoTexture & bgScene.
  bgCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  if (!ARCORE_MODE) {
    videoTex = new THREE.VideoTexture(els.video);
    videoTex.colorSpace = THREE.NoColorSpace;
    videoTex.minFilter = THREE.LinearFilter;
    videoTex.magFilter = THREE.LinearFilter;
    videoTex.generateMipmaps = false;
    // Only upload camera frames to GPU when a genuinely new video frame arrives (saves 50-67% GPU bandwidth).
    if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
      videoTex.update = () => {};
      const onCamFrame = () => {
        if (cameraEnabled && els.video.readyState >= 2) videoTex.needsUpdate = true;
        els.video.requestVideoFrameCallback(onCamFrame);
      };
      els.video.requestVideoFrameCallback(onCamFrame);
    }
    bgScene = new THREE.Scene();
    bgMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false,
      uniforms: {
        uMap: { value: videoTex }, uRepeat: { value: new THREE.Vector2(1, 1) }, uOffset: { value: new THREE.Vector2() },
        uRot: { value: 0 }, uInvProj: { value: new THREE.Matrix4() }, uCamRot: { value: new THREE.Matrix3() },
        uPortal: { value: new THREE.Vector3(0, 0, -1) }, uRadius: { value: -1 },
      },
      vertexShader: /* glsl */`
        varying vec2 vUv; varying vec2 vNdc;
        void main(){ vUv = uv; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); vNdc = p.xy / p.w; gl_Position = p; }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uMap; uniform vec2 uRepeat, uOffset; uniform float uRot; uniform mat4 uInvProj; uniform mat3 uCamRot;
        uniform vec3 uPortal; uniform float uRadius;
        varying vec2 vUv; varying vec2 vNdc;
        void main(){
          vec2 ruv = uRot > 0.5 ? vec2(1.0 - vUv.y, vUv.x) : (uRot < -0.5 ? vec2(vUv.y, 1.0 - vUv.x) : vUv);
          vec3 col = texture2D(uMap, ruv * uRepeat + uOffset).rgb;
          float e = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
          float edge = smoothstep(0.0, 0.05, e);
          if (uRadius < 0.0) { gl_FragColor = vec4(col * edge, 1.0); return; }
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

    // ARCore Depth API Z-buffer occlusion prepass (WebGL2 gl_FragDepth): lets real hands & walls hide virtual panels.
  }

  overlayScene = new THREE.Scene();
  overlayMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, depthTest: false, depthWrite: false });
  overlayScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), overlayMat));

  // 45 mm biconvex lens Brown-Conrady radial barrel distortion (+ direct portrait rotation & optional CAS).
  distortScene = new THREE.Scene();
  distortMat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: {
      uMap: { value: null },
      uK1: { value: 0.22 },
      uK2: { value: 0.1 },
      uRot: { value: 0 },
      uSharpen: { value: 1 },
      uTexel: { value: new THREE.Vector2(1 / 1000, 1 / 1000) },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; uniform float uK1; uniform float uK2; uniform float uRot; uniform float uSharpen; uniform vec2 uTexel;
      varying vec2 vUv;
      void main() {
        vec2 ruv = uRot > 0.5 ? vec2(1.0 - vUv.y, vUv.x) : (uRot < -0.5 ? vec2(vUv.y, 1.0 - vUv.x) : vUv);
        vec2 p = ruv * 2.0 - 1.0;
        float r2 = dot(p, p);
        float factor = 1.0 + uK1 * r2 + uK2 * r2 * r2;
        vec2 uv = (p * factor) * 0.5 + 0.5;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
          gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
          return;
        }
        vec4 c = texture2D(uMap, uv);
        vec3 col = c.rgb;
        if (uSharpen > 0.5 && c.a > 0.15) {
          vec3 n = texture2D(uMap, uv + vec2(0.0, uTexel.y)).rgb;
          vec3 s = texture2D(uMap, uv - vec2(0.0, uTexel.y)).rgb;
          vec3 e = texture2D(uMap, uv + vec2(uTexel.x, 0.0)).rgb;
          vec3 w = texture2D(uMap, uv - vec2(uTexel.x, 0.0)).rgb;
          vec3 avg = 0.25 * (n + s + e + w);
          vec3 mn = min(col, min(min(n, s), min(e, w)));
          vec3 mx = max(col, max(max(n, s), max(e, w)));
          col = clamp(col + (col - avg) * 0.55, mn, mx);
        }
        float edge = smoothstep(0.0, 0.03, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)));
        gl_FragColor = vec4(col * edge, c.a * edge);
      }`,
  });
  distortScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), distortMat));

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
  gaze.snapGrid = settings.snapGrid !== false;
  gaze.gazePinchMode = !!settings.gazePinch;
  toast = new Toast(camera);
  hands = new Hands({
    camera, gaze,
    toast: (m, ms) => toast.show(m, ms),
    tracker: () => tracker,
    fps: () => fpsShown,
  }, els.video);
  if (ARCORE_MODE) {
    hands.nativeMode = true;
    hands.status = 'ready';
    hands.delegate = 'ARCore-Native';
  }
  gaze.hand = hands;
  tracker = new Tracker({ scene, camera, gaze, toast: (m, ms) => (ctx ? ctx.toast(m, ms) : toast.show(m, ms)) });
  gaze.tracker = tracker;
  gaze.getWallSnap = () => {
    if (webxr && webxr.active) return webxr.getWallSnap(camera, world);
    if (ARCORE_MODE && arcoreState.originSet && performance.now() - arcoreState.wallTime <= 450) {
      const wp = arcoreState.wallPos.clone().sub(arcoreState.originPos).applyQuaternion(arcoreState.arcoreYawQuat).add(arcoreState.posOffset);
      const n = arcoreState.wallNorm.clone().applyQuaternion(arcoreState.arcoreYawQuat);
      if (Math.abs(n.y) < 0.45) {
        const dist = camera.position.distanceTo(wp);
        if (dist >= 0.55 && dist <= 4.5) {
          const toCam = camera.position.clone().sub(wp);
          if (n.dot(toCam) < 0) n.negate();
          n.y = 0;
          if (n.lengthSq() >= 1e-4) {
            n.normalize();
            const snapWorld = wp.addScaledVector(n, 0.04);
            const localPos = world.worldToLocal(snapWorld);
            const localYaw = Math.atan2(n.x, n.z) - world.rotation.y;
            return { pos: localPos, yaw: localYaw };
          }
        }
      }
    }
    return null;
  };
  gaze.onWallStick = () => { if (ctx) ctx.toast('Panel stuck to wall', 1800); };
  web6dof = new Web6DOF(els.video);
  web6dof.setEnabled(settings.web6dof !== false);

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
      if (ctx.minimized.length) {
        for (const m of ctx.minimized) if (m.owner) m.owner.visible = false;
        ctx.minimized.length = 0;
        ctx.minimizedRev++;
      }
      if (ctx.home.isOpen) { ctx.home.close(); n++; }
      if (ctx.jarvis.isOpen) { ctx.jarvis.close(); n++; }
      if (gaze.drag) gaze.endDrag();
      ctx.toast(n ? 'All closed' : 'Nothing open', 1400);
    },
    minimized: [],
    minimizedRev: 0,
    minimizePanel: (owner) => {
      if (!owner) return;
      if (ctx.minimized.some((m) => m.owner === owner)) return;
      const LABELS = {
        desktop: ['PC Screen', 'desktop'], cinema: ['Cinema', 'cinema'], music: ['Music', 'music'],
        widgets: ['Widget', 'widgets'], display: ['Settings', 'settings'], settings: ['Settings', 'settings'],
        environments: ['Worlds', 'environments'], planets: ['Planets', 'planets'],
        keyboard: ['Keyboard', 'keyboard'], youtube: ['YouTube', 'youtube'],
      };
      let id = 'panel', name = 'Panel', icon = 'desktop';
      for (const [appId, app] of Object.entries(apps)) {
        if (!app) continue;
        if (app.group === owner || (Array.isArray(app.groups) && app.groups.includes(owner))) {
          id = appId;
          const info = LABELS[appId];
          if (info) { name = info[0]; icon = info[1]; }
          else { name = appId; icon = appId; }
          if (appId === 'widgets' && Array.isArray(app.groups)) {
            const idx = app.groups.indexOf(owner);
            name = ['Clock', 'World Clock', 'System'][idx] || 'Widget';
          }
          break;
        }
      }
      owner.visible = false;
      ctx.minimized.push({ id, name, icon, owner });
      ctx.minimizedRev++;
      sound.tick();
      ctx.toast(`➖ Minimized ${name} · Look down to restore`, 1800);
    },
    restorePanel: (entry) => {
      const idx = ctx.minimized.indexOf(entry);
      if (idx >= 0) ctx.minimized.splice(idx, 1);
      if (entry && entry.owner) entry.owner.visible = true;
      ctx.minimizedRev++;
      sound.whoosh();
    },
    restoreAllPanels: () => {
      while (ctx.minimized.length) {
        const entry = ctx.minimized.pop();
        if (entry && entry.owner) entry.owner.visible = true;
      }
      ctx.minimizedRev++;
      sound.whoosh();
      ctx.toast('Restored all panels', 1400);
    },
    // Each app dims the room under its own key; the darkest request wins.
    setDim: (v, key = 'default') => {
      if (v > 0) dims[key] = v; else delete dims[key];
      dim = 0;
      for (const k in dims) dim = Math.max(dim, dims[k]);
      try {
        if (window.VRXNative && typeof window.VRXNative.setPassthroughDim === 'function') {
          window.VRXNative.setPassthroughDim(dim);
        }
      } catch (_) {}
    },
    startDictation: ({ lang = '', onPartial, onFinal, onError } = {}) => {
      ctx.stopDictation();
      if (ctx.jarvis) {
        try { clearTimeout(ctx.jarvis.wakeTimer); ctx.jarvis.stopListening(); } catch (_) {}
      }
      const finish = () => {
        ctx._dictation = null;
        if (ctx.jarvis && typeof ctx.jarvis.resumeWake === 'function') ctx.jarvis.resumeWake(600);
      };
      if (window.VRXNative && (typeof window.VRXNative.startDictationLang === 'function' || typeof window.VRXNative.startDictation === 'function')) {
        ctx._dictation = { native: true, onPartial, onFinal, onError, finish };
        try {
          if (lang && typeof window.VRXNative.startDictationLang === 'function') window.VRXNative.startDictationLang(lang);
          else window.VRXNative.startDictation();
          return true;
        } catch (e) {
          finish();
          if (onError) onError((e && e.message) || 'Native dictation failed');
          return false;
        }
      }
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {
        finish();
        if (onError) onError('Voice dictation requires the VR-X ARCore APK or Chrome');
        return false;
      }
      try {
        const rec = new SR();
        rec.lang = lang || 'en-US';
        rec.interimResults = true;
        rec.maxAlternatives = 1;
        let settled = false;
        const done = () => { if (!settled) { settled = true; finish(); } };
        rec.onresult = (e) => {
          let interim = '';
          let finalTxt = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const t = e.results[i][0] ? e.results[i][0].transcript : '';
            if (e.results[i].isFinal) finalTxt += t;
            else interim += t;
          }
          if (interim && onPartial) onPartial(interim.trim());
          if (finalTxt.trim()) {
            done();
            if (onFinal) onFinal(finalTxt.trim());
          }
        };
        rec.onerror = (ev) => {
          const msg = ev && ev.error ? `Dictation: ${ev.error}` : 'Dictation stopped';
          done();
          if (onError) onError(msg);
        };
        rec.onend = () => {
          if (!settled) {
            done();
            if (onFinal) onFinal('');
          }
        };
        ctx._dictation = { native: false, rec, finish: done };
        rec.start();
        return true;
      } catch (e) {
        finish();
        if (onError) onError((e && e.message) || 'Mic failed to start');
        return false;
      }
    },
    stopDictation: () => {
      const d = ctx._dictation;
      if (!d) return;
      ctx._dictation = null;
      if (d.native) {
        try { if (window.VRXNative && window.VRXNative.stopDictation) window.VRXNative.stopDictation(); } catch (_) {}
      } else if (d.rec) {
        try { d.rec.stop(); } catch (_) {}
      }
      if (ctx.jarvis && typeof ctx.jarvis.resumeWake === 'function') ctx.jarvis.resumeWake(600);
    },
    speak: (text, { lang = 'en-US', rate = 1.04, onEnd = null } = {}) => {
      const clean = String(text || '').trim();
      if (!clean) { if (onEnd) onEnd(); return; }
      ctx.stopSpeaking();
      if (window.VRXNative && typeof window.VRXNative.speakText === 'function') {
        ctx._ttsOnEnd = onEnd;
        try {
          window.VRXNative.speakText(clean, lang, rate);
          return;
        } catch (_) {
          ctx._ttsOnEnd = null;
        }
      }
      if ('speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(clean);
          u.lang = lang;
          u.rate = rate;
          if (onEnd) { u.onend = onEnd; u.onerror = onEnd; }
          window.speechSynthesis.speak(u);
          return;
        } catch (_) {}
      }
      if (onEnd) onEnd();
    },
    stopSpeaking: () => {
      ctx._ttsOnEnd = null;
      if (window.VRXNative && typeof window.VRXNative.stopSpeaking === 'function') {
        try { window.VRXNative.stopSpeaking(); } catch (_) {}
      }
      if ('speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch (_) {}
      }
    },
    launch: (id) => {
      const firstCreate = !apps[id];
      if (firstCreate) apps[id] = APP_FACTORIES[id](ctx);
      const app = apps[id];
      if (app && app.group && !app.group.userData.appId) app.group.userData.appId = id;
      // If this app was minimized, restore it directly instead of leaving it hidden
      for (let i = ctx.minimized.length - 1; i >= 0; i--) {
        if (ctx.minimized[i].id === id) {
          ctx.restorePanel(ctx.minimized[i]);
          return;
        }
      }
      if (firstCreate && app && app.group) restorePanelLayout(ctx, id, app.group);
      app.open();
    },
    clearSavedLayouts: () => {
      clearSavedLayouts();
      ctx.toast('Spatial window positions reset', 1500);
    },
    video: cinemaVideo, videoName: cinemaVideoName,
    importMobileVideo: () => {
      sound.tick();
      cinemaVideoInput.value = '';
      if (ARCORE_MODE) {
        try {
          cinemaVideoInput.click();
          return;
        } catch (_) {}
      }
      const hasGesture = !!(navigator.userActivation && navigator.userActivation.isActive);
      if (hasGesture) {
        try {
          if (typeof cinemaVideoInput.showPicker === 'function') {
            cinemaVideoInput.showPicker();
            return;
          }
          cinemaVideoInput.click();
          return;
        } catch (_) {}
      }
      cinemaImportOverlay.style.display = 'flex';
      toast('📱 Tap the green button on your phone screen to pick a video', 2800);
    },
    hands, tracker,
    setHands, setTracker, setPcAudio, setFocusDim, setSnapGrid, setCamera, setFollow,
    saveLayout: (name) => saveLayout(ctx, name),
    loadLayout: (name) => loadLayout(ctx, name),
    cameraOn: () => cameraEnabled,
    follow: () => settings.follow,
    snapGridOn: () => settings.snapGrid !== false,
    handsOn: () => settings.hands,
    gazePinchOn: () => !!settings.gazePinch,
    setGazePinch: (on) => {
      settings.gazePinch = !!on;
      saveSettings();
      if (gaze) gaze.gazePinchMode = !!on;
      ctx.toast(on ? '👁 Vision-Pro Mode: Look to aim, pinch anywhere' : '✋ Direct Hand Ray Mode', 2200);
    },
    maxHands: () => (settings.maxHands === 1 ? 1 : 2),
    setMaxHands: (n) => {
      const count = n === 1 ? 1 : 2;
      settings.maxHands = count;
      saveSettings();
      if (hands && typeof hands.setMaxHands === 'function') hands.setMaxHands(count);
      ctx.toast(count === 1 ? '⚡ 1-Hand Fast Mode ON (2× faster tracking)' : '🙌 2-Hand Mode ON', 2000);
    },
    focusDimOn: () => focusDimOn,
    stereoEye,
    web6dofOn: () => (ARCORE_MODE ? !settings.travelMode : (settings.web6dof !== false && !settings.travelMode)),
    setWeb6dof: (on) => {
      settings.web6dof = !!on;
      saveSettings();
      if (web6dof) web6dof.setEnabled(!!on);
      if (!on && !ARCORE_MODE && camera) camera.position.set(0, 0, 0);
      ctx.toast(on ? '🧭 Website 6-DOF Tracking ON (Visual-Inertial)' : '🧭 6-DOF OFF (3-DOF rotation only)', 2200);
    },

    restartOS: () => {
      if (!restartScreen || restartScreen.isActive) return;
      saveSettings();
      if (settings.autoRestore) saveLastWorkspace(ctx);
      for (const id in apps) {
        try { if (apps[id] && apps[id].isOpen) apps[id].close(); } catch (_) {}
      }
      if (ctx.home && ctx.home.isOpen) ctx.home.close();
      if (ctx.jarvis && ctx.jarvis.isOpen) ctx.jarvis.close();
      restartScreen.start(() => {
        try { sessionStorage.setItem('vrx_auto_boot', '1'); } catch (_) {}
        if (webxr && webxr.active) webxr.end();
        if (stream) { try { stream.getTracks().forEach((tr) => tr.stop()); } catch (_) {} }
        location.reload();
      });
    },
    travelModeOn: () => !!settings.travelMode,
    setTravelMode: (on) => {
      settings.travelMode = !!on;
      saveSettings();
      if (!on && ARCORE_MODE && arcoreState.hasPose) {
        arcoreState.originPos.copy(arcoreState.rawPos);
        arcoreState.posOffset.copy(camera.position);
      }
      if (!ARCORE_MODE && web6dof) {
        web6dof.reset();
        if (on && camera) camera.position.set(0, 0, 0);
      }
      ctx.toast(on ? '✈️ Travel Mode ON (3-DOF vehicle stabilized)' : '✈️ Travel Mode OFF (6-DOF room tracking)', 2200);
    },
    recenterAll: () => {
      recenter();
      ctx.toast('🎯 Workspace recentered in front of you', 1600);
    },
    closeAllApps: () => {
      for (const id in apps) {
        try { if (apps[id] && apps[id].isOpen) apps[id].close(); } catch (_) {}
      }
      ctx.minimized.length = 0;
      ctx.minimizedRev++;
      ctx.sound.whoosh();
      ctx.toast('✕ Closed all open apps', 1500);
    },
    lowLightOn: () => !!settings.lowLightBoost,
    setLowLight: (on) => {
      settings.lowLightBoost = !!on;
      saveSettings();
      if (window.VRXNative && typeof window.VRXNative.setLowLightBoost === 'function') {
        try { window.VRXNative.setLowLightBoost(!!on); } catch (_) {}
      }
      ctx.toast(on ? '🌙 Low-Light Boost ON' : '🌙 Low-Light Boost OFF', 1600);
    },
    autoRestoreOn: () => !!settings.autoRestore,
    setAutoRestore: (on) => {
      settings.autoRestore = !!on;
      saveSettings();
      if (on) saveLastWorkspace(ctx);
      ctx.toast(on ? '💾 Auto-Restore Workspace ON' : '💾 Auto-Restore Workspace OFF', 1800);
    },
    adjustVolume: (delta) => {
      if (window.VRXNative && typeof window.VRXNative.adjustVolume === 'function') {
        try {
          const pct = window.VRXNative.adjustVolume(delta);
          if (pct >= 0) ctx.toast(`${delta > 0 ? '🔊' : '🔉'} Phone Volume ${pct}%`, 1200);
          return;
        } catch (_) {}
      }
      ctx.toast('Phone volume control requires the VR-X ARCore APK', 1800);
    },
    captureScreenshot: () => { screenshotPending = true; },
    diagnosticsOn: () => !!(ctx.diagnostics && ctx.diagnostics.isOpen),
    setDiagnostics: (on) => { if (ctx.diagnostics) ctx.diagnostics.setEnabled(on); },
    deviceInfo: () => ({ ...deviceInfo, arcore: ARCORE_MODE, tracking: arcoreState.tracking }),
    openNotificationSettings: () => {
      if (window.VRXNative && typeof window.VRXNative.openNotificationSettings === 'function') {
        try { window.VRXNative.openNotificationSettings(); } catch (_) {}
      } else ctx.toast('Phone notifications require the VR-X ARCore APK', 2200);
    },
    quality: () => quality,
    stats: () => ({
      fps: fpsShown,
      render: `${Math.round(quality.pr * 100) / 100}× · ${renderer.domElement.width}×${renderer.domElement.height}`,
      hands: tracker.active ? `6DoF (${tracker.mode})` : !settings.hands ? 'Off' : hands.status === 'ready' ? (hands.active ? `${hands.count} ${hands.count === 1 ? 'Hand' : 'Hands'} (${hands.delegate})` : `Ready · 2-Hand (${hands.delegate})`) : hands.status,
      camera: ARCORE_MODE ? (cameraEnabled ? 'ARCore 6-DOF' : 'Off (6-DOF active)') : (webxr && webxr.active ? (webxr.hasCameraAccess ? 'WebXR ARCore 6-DOF' : 'ARCore 6-DOF (SLAM)') : (!cameraEnabled ? (web6dof && web6dof.active ? 'Off · IMU 6-DOF' : 'Off') : `${activeCam === 'ultra' ? 'Ultra-wide' : 'Main'} ${els.video.videoWidth}×${els.video.videoHeight}${web6dof && web6dof.enabled && !settings.travelMode ? ' · 6-DOF' : ''}`)),
      world: immersion.target === 0 ? 'Passthrough' : `${env.current ? env.current.name : ''} ${Math.round(immersion.target * 100)}%`,
    }),
  };
  ctx.appIds = Object.keys(APP_FACTORIES);
  env = new Environments(ctx);
  ctx.env = env;
  ctx.home = createHome(ctx);
  ctx.dock = createDock(ctx);
  ctx.diagnostics = createDiagnosticsPill(ctx);
  restartScreen = createRestartScreen(ctx);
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
  // Auto-open the VR laptop screen panel as soon as the laptop starts sharing.
  cast.on((m) => {
    if (m.type === 'screen-ready' && (!apps.desktop || !apps.desktop.isOpen)) {
      ctx.launch('desktop');
    }
  });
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
const _handCam = { tanHalfV: 0.6, aspect: 1 };

// Zero-overhead Bluetooth Gamepad / Controller support (visionOS style):
// A/Cross = Gaze Click & Hold-to-Drag, B/Circle = Home View, Y/Triangle = Recenter, LB/RB = Immersion Dial.
const _gpPrev = [false, false, false, false, false, false];
let _gpConnected = false;
window.addEventListener('gamepadconnected', () => { _gpConnected = true; });
window.addEventListener('gamepaddisconnected', () => {
  const pads = navigator.getGamepads ? navigator.getGamepads() : null;
  _gpConnected = !!(pads && Array.from(pads).some((p) => p && p.connected));
});
function pollGamepad() {
  if (!_gpConnected || !navigator.getGamepads) return;
  const pads = navigator.getGamepads();
  if (!pads) return;
  let gp = null;
  for (let i = 0; i < pads.length; i++) {
    if (pads[i] && pads[i].connected) { gp = pads[i]; break; }
  }
  if (!gp || !gp.buttons) return;
  const b = gp.buttons;
  const aNow = !!(b[0] && b[0].pressed);
  const bNow = !!(b[1] && b[1].pressed);
  const yNow = !!(b[3] && b[3].pressed);
  const lbNow = !!(b[4] && b[4].pressed);
  const rbNow = !!(b[5] && b[5].pressed);
  if (aNow && !_gpPrev[0]) gaze.pinchDown(null);
  else if (!aNow && _gpPrev[0]) gaze.pinchUp(null);
  if (bNow && !_gpPrev[1] && ctx && ctx.home) ctx.home.toggle();
  if (yNow && !_gpPrev[3]) { recenter(); ctx && ctx.toast('Recentered', 1200); }
  if (lbNow && !_gpPrev[4]) immersion.step(-1);
  if (rbNow && !_gpPrev[5]) immersion.step(+1);
  _gpPrev[0] = aNow; _gpPrev[1] = bNow; _gpPrev[3] = yNow; _gpPrev[4] = lbNow; _gpPrev[5] = rbNow;
}

let frameNo = 0;      // counts frames (the transparent sort caches distances per frame)
let _paceNextAt = 0;  // fractional 50 FPS accumulator when Camera ON (5 of every 6 VSyncs on 60 Hz)
function loop(now, xrFrame = null) {
  const isWebXR = !!(xrFrame && webxr && webxr.active);
  // Constant 50 FPS frame pacing when Camera ON (Camera OFF stays untouched at 90 FPS)
  if (ARCORE_MODE && cameraEnabled && !isWebXR) {
    if (_paceNextAt === 0 || now - _paceNextAt > 120) _paceNextAt = now;
    if (now + 2.0 < _paceNextAt) return;
    _paceNextAt = Math.max(now - 20.0, _paceNextAt + 20.0);
  } else {
    _paceNextAt = 0;
  }
  frameNo++;
  const dt = Math.min(0.25, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;
  const t = now / 1000;

  fpsFrames++;
  fpsT += dt;
  if (fpsT >= 1) {
    fpsShown = Math.round(fpsFrames / fpsT);
    fpsFrames = 0;
    fpsT = 0;
    if (!isWebXR && !(ARCORE_MODE && !cameraEnabled) && now - enteredAt > 4000 && document.visibilityState === 'visible') quality.step(fpsShown, now);
    if (els.fpsMeter) {
      const xrRes = isWebXR && webxr.xrTarget ? `${Math.max(webxr.xrTarget.width, webxr.xrTarget.height)}×${Math.min(webxr.xrTarget.width, webxr.xrTarget.height)}` : '';
      els.fpsMeter.textContent = isWebXR ? `${fpsShown} FPS · ARCore ${xrRes}` : `${fpsShown} FPS · ${Math.round(quality.pr * 100) / 100}×`;
      const greenFps = (ARCORE_MODE && cameraEnabled) ? 48 : 56;
      els.fpsMeter.style.color = fpsShown >= greenFps ? '#3ee39a' : (fpsShown >= 28 && isWebXR ? '#5fd8ff' : (fpsShown >= 42 ? '#ffb45a' : '#ff5e6c'));
    }
  }

  let xrInfo = null;
  let xrOut = null;
  let W = window.innerWidth;
  let H = window.innerHeight;
  const directBarrel = ((settings.barrel || 0) / 100) > 0.001;
  if (isWebXR) {
    const needHit = !!(gaze && gaze.drag && gaze.drag.mode === 'move');
    xrInfo = webxr.updatePose(xrFrame, renderer, camera, !!settings.travelMode, needHit);
    if (!xrInfo) return;
    xrOut = webxr.prepareTarget(renderer, xrInfo.W, xrInfo.H, xrInfo.layer, xrInfo.portrait, directBarrel);
    W = xrOut.drawW;
    H = xrOut.drawH;
    els.rotate.classList.remove('on');
  } else {
    renderer.getSize(_size);
    if (_size.x !== W || _size.y !== H) renderer.setSize(W, H, false);
    const portrait = H > W;
    els.rotate.classList.toggle('on', portrait);
    if (lastPortrait === true && !portrait) needRecenter = true;
    lastPortrait = portrait;
    if (els.video.paused && els.video.srcObject) els.video.play().catch(() => {});
    updateHead();
  }

  if (needRecenter && (isWebXR ? webxr.hasPose : (ARCORE_MODE ? arcoreState.hasPose : (orient.has || performance.now() > 1500)))) {
    recenter();
    needRecenter = false;
  }
  updateFollow(dt);
  pollGamepad();
  announceCamera();
  if (bootAt && now > bootAt) { bootAt = 0; if (!ctx.home.isOpen) ctx.home.open(); }

  // Eye viewports: each picture is centred on a lens, the two centres one lens distance apart.
  const cssLong = Math.max(window.innerWidth, window.innerHeight) || W;
  const pxPerMm = isWebXR ? (PX_PER_MM * (W / cssLong)) : PX_PER_MM;
  const eyeW = Math.round(Math.min(W / 2, settings.lens * pxPerMm));
  const eyeAspect = eyeW / H;
  if (liveViewers > 0 && !isWebXR) cast.setLayout({ x: (W / 2 - eyeW) / W, w: eyeW / W });

  // Camera picture fills `scale` of each eye, cropped to the eye's shape. The virtual
  // camera's FOV matches it so virtual things stay locked to the room.
  const scale = settings[sizeKey()] / 100;
  let vAspect = eyeAspect;
  let tanHalfV = 0.6;
  let ry = 1;
  let xrCamRot = 0;
  const bu = bgMesh ? bgMesh.material.uniforms : null;
  if (ARCORE_MODE) {
    if (window.VRXNative && typeof window.VRXNative.setCameraLayout === 'function') {
      const eyeFrac = eyeW / Math.max(1, W);
      if (Math.abs(scale - arcoreState.lastScale) > 1e-3 || Math.abs(eyeFrac - arcoreState.lastEyeFrac) > 1e-3) {
        arcoreState.lastScale = scale;
        arcoreState.lastEyeFrac = eyeFrac;
        try { window.VRXNative.setCameraLayout(scale, eyeFrac); } catch (_) {}
      }
    }
    if (window.VRXNative && typeof window.VRXNative.setWallSnapActive === 'function') {
      const needWall = !!(gaze && gaze.drag && gaze.drag.mode === 'move');
      if (needWall !== arcoreState.lastWallActive) {
        arcoreState.lastWallActive = needWall;
        try { window.VRXNative.setWallSnapActive(needWall); } catch (_) {}
      }
    }
  } else if (isWebXR) {
    const rawW = xrInfo.camW || 4;
    const rawH = xrInfo.camH || 3;
    const camIsPortrait = rawH > rawW;
    xrCamRot = camIsPortrait ? xrInfo.landSide : 0;
    const vw = camIsPortrait ? rawH : rawW;
    const vh = camIsPortrait ? rawW : rawH;
    vAspect = vw / vh;
    let rx = 1;
    if (vAspect > eyeAspect) rx = eyeAspect / vAspect; else ry = vAspect / eyeAspect;
    if (bu) {
      bu.uMap.value = webxr.camTex;
      bu.uRot.value = xrCamRot;
      bgMesh.scale.set(scale, scale, 1);
      bu.uRepeat.value.set(rx, ry);
      bu.uOffset.value.set((1 - rx) / 2, (1 - ry) / 2);
    }

    const camFov = CAM_FOV.main * settings.fovAdj / 100;
    const tanLong = Math.tan((camFov / 2) * D2R);
    tanHalfV = vw >= vh ? tanLong * (vh / vw) : tanLong;
  } else {
    const vw = els.video.videoWidth || 4;
    const vh = els.video.videoHeight || 3;
    vAspect = vw / vh;
    let rx = 1;
    if (vAspect > eyeAspect) rx = eyeAspect / vAspect; else ry = vAspect / eyeAspect;
    if (bu) {
      bu.uMap.value = videoTex;
      bu.uRot.value = 0;
      bgMesh.scale.set(scale, scale, 1);
      bu.uRepeat.value.set(rx, ry);
      bu.uOffset.value.set((1 - rx) / 2, (1 - ry) / 2);
    }
    const camFov = CAM_FOV[activeCam] * settings.fovAdj / 100;
    const tanLong = Math.tan((camFov / 2) * D2R);
    tanHalfV = vw >= vh ? tanLong * (vh / vw) : tanLong;
  }

  const arcoreFov = arcoreState.fovY * (settings.fovAdj / 100);
  const nextFov = (ARCORE_MODE && arcoreState.fovY > 15)
    ? clamp(2 * Math.atan(Math.tan((arcoreFov / 2) * D2R) / Math.max(0.25, scale)) / D2R, 20, 130)
    : (2 * Math.atan((tanHalfV * ry) / scale) / D2R);
  if (Math.abs(camera.fov - nextFov) > 1e-4 || Math.abs(camera.aspect - eyeAspect) > 1e-4) {
    camera.fov = nextFov;
    camera.aspect = eyeAspect;
    camera.updateProjectionMatrix();
  }
  // Only run visual-inertial fallback when neither native ARCore nor WebXR ARCore is active
  if (!ARCORE_MODE && !isWebXR && web6dof) {
    web6dof.update(dt, camera.quaternion, {
      cameraOn: cameraEnabled,
      tanHalfV,
      aspect: vAspect,
      paused: !!settings.travelMode,
    });
    camera.position.copy(web6dof.position);
  }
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
  if (ARCORE_MODE) {
    const fullImm = immersion.value >= 0.999;
    if (fullImm !== _arcoreFullImmersion) {
      _arcoreFullImmersion = fullImm;
      // Snapshot current world pose before ARCore session reconfigures so panels never shift sideways
      if (camera && cameraEnabled) {
        arcoreState.savedYaw = quatYaw(camera.quaternion);
        arcoreState.savedPos.copy(camera.position);
        arcoreState.arcoreAlignPending = true;
        arcoreState.arcorePosAlignPending = true;
      }
      if (window.VRXNative && typeof window.VRXNative.setFullImmersion === 'function') {
        try { window.VRXNative.setFullImmersion(fullImm); } catch (_) {}
      }
    }
  }
  overlayMat.opacity = Math.max(blackout, dim);

  // Stage 3 UDP tracker + hands.
  tracker.update(dt);
  if (cameraEnabled) {
    if (isWebXR && xrInfo.hasCamera && hands && hands.enabled && hands.status === 'ready') {
      const grabInterval = hands.active ? 65 : 120;
      const framePx = webxr.grabHandPixels(renderer, now, xrCamRot, grabInterval);
      if (framePx) hands.feedRGBA(framePx.buf, framePx.w, framePx.h, now);
    }
    if (ARCORE_MODE) { _handCam.tanHalfV = Math.tan((camera.fov / 2) * D2R); _handCam.aspect = eyeAspect; }
    else { _handCam.tanHalfV = tanHalfV; _handCam.aspect = vAspect; }
    hands.update(dt, _handCam, immersion.value);
  }
  gaze.update(dt);
  ctx.home.update(t, dt);
  ctx.dock.update(t, dt);
  if (ctx.diagnostics) ctx.diagnostics.update(t, dt);
  for (const id in apps) apps[id].update(t, dt);
  updateAllPanelCurves(ctx);
  if (frameNo % 3 === 0) sound.updateSpatial(camera);
  ctx.jarvis.update(t, dt);
  toast.update(dt);
  if (restartScreen) restartScreen.update(t, dt);
  _wq.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, anchorYaw); // environment frame: never follows you
  if (immersion.value > 0.001) env.update(t, dt, _wq);

  if (bu) {
    bu.uPortal.value.copy(portalLocal).applyQuaternion(_wq);
    bu.uRadius.value = portalRadius(immersion.value);
    _camRot.setFromMatrix4(camera.matrixWorld);
    bu.uCamRot.value.copy(_camRot);
  }

  // Draw: clear, then left eye, then right eye.
  const outTarget = isWebXR ? xrOut.target : null;
  const directPortrait = !!(isWebXR && xrOut && xrOut.directPortrait);
  const clearW = directPortrait ? xrOut.xrW : W;
  const clearH = directPortrait ? xrOut.xrH : H;
  const clearAlpha = ((ARCORE_MODE && cameraEnabled && immersion.value < 0.999) || (isWebXR && cameraEnabled && !xrInfo.hasCamera && immersion.value < 0.999)) ? 0 : 1;
  renderer.setRenderTarget(outTarget);
  renderer.setScissorTest(true);
  renderer.setViewport(0, 0, clearW, clearH);
  renderer.setScissor(0, 0, clearW, clearH);
  renderer.setClearColor(0x000000, clearAlpha);
  renderer.clear();
  const portraitOut = directPortrait ? { W: xrOut.xrW, H: xrOut.xrH, side: xrOut.landSide } : null;
  stereoEye.value = 0;
  drawEye(W / 2 - eyeW, eyeW, H, stereo.cameraL, outTarget, clearAlpha, portraitOut, isWebXR);
  stereoEye.value = 1;
  drawEye(W / 2, eyeW, H, stereo.cameraR, outTarget, clearAlpha, portraitOut, isWebXR);
  renderer.setScissorTest(false);
  if (isWebXR) webxr.finishFrame(renderer, xrInfo.W, xrInfo.H, xrInfo.portrait, directPortrait);
  if (screenshotPending) {
    screenshotPending = false;
    try {
      const dataUrl = els.canvas.toDataURL('image/png');
      if (window.VRXNative && typeof window.VRXNative.saveScreenshot === 'function') {
        const ok = window.VRXNative.saveScreenshot(dataUrl);
        ctx.toast(ok ? '📸 Saved to Pictures/VR-X' : 'Screenshot save failed', 2000);
      } else {
        const a = document.createElement('a');
        a.href = dataUrl; a.download = `VRX_${Date.now()}.png`; a.click();
        ctx.toast('📸 VR Screenshot downloaded', 1800);
      }
      sound.blip(980, 0.08, 0.04, 'sine', 1.5);
    } catch (_) { ctx.toast('Screenshot failed', 1800); }
  }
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

function renderEyeLayers(cam) {
  if (immersion.value > 0.001) {
    // the 3D worlds are lit like real places: filmic tone mapping for them only
    const live = env.built[env.currentId];
    renderer.toneMapping = live && live.toneMapping ? live.toneMapping : THREE.NoToneMapping;
    renderer.render(env.scene, cam);
    renderer.toneMapping = THREE.NoToneMapping;
  }
  const hasLiveCam = !!(stream || (webxr && webxr.active && webxr.hasCameraAccess));
  if (bgMesh && cameraEnabled && hasLiveCam && immersion.value < 0.999) {
    if (immersion.value > 0.001) {
      bgMesh.material.uniforms.uInvProj.value.copy(_invProj.copy(cam.projectionMatrix).invert());
    }
    renderer.render(bgScene, bgCam);
  }
  if (overlayMat.opacity > 0.001) renderer.render(overlayScene, bgCam);
  if (immersion.value > 0.001) renderer.clearDepth();
  renderer.render(scene, cam);
}

function drawEye(x, w, h, cam, outTarget = null, clearAlpha = ((ARCORE_MODE && cameraEnabled) ? 0 : 1), portraitOut = null, isWebXR = false) {
  const k1 = (settings.barrel || 0) / 100;
  if (k1 > 0.001) {
    // Native 1.0x eyeRT (matches phone screen pixel density without expensive supersampling overdraw).
    const maxTex = Math.min(4096, renderer.capabilities.maxTextureSize || 4096);
    const rtScale = outTarget ? 1 : quality.pr;
    const rtW = Math.min(maxTex, Math.max(2, Math.round(w * rtScale)));
    const rtH = Math.min(maxTex, Math.max(2, Math.round(h * rtScale)));
    if (!eyeRT || eyeRT.width !== rtW || eyeRT.height !== rtH) {
      if (eyeRT) eyeRT.dispose();
      eyeRT = new THREE.WebGLRenderTarget(rtW, rtH, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true, stencilBuffer: false });
      eyeRT.texture.anisotropy = 1;
    }
    renderer.setRenderTarget(eyeRT);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, rtW, rtH);
    renderer.setClearColor(0x000000, clearAlpha);
    renderer.clear();
    renderEyeLayers(cam);
    renderer.setRenderTarget(outTarget);
    renderer.setScissorTest(true);
    if (portraitOut) {
      const vx = 0;
      const vw = portraitOut.W;
      const vy = portraitOut.side > 0 ? Math.round(portraitOut.H - (x + w)) : Math.round(x);
      const vh = Math.round(w);
      renderer.setViewport(vx, vy, vw, vh);
      renderer.setScissor(vx, vy, vw, vh);
      distortMat.uniforms.uRot.value = portraitOut.side;
    } else {
      renderer.setViewport(x, 0, w, h);
      renderer.setScissor(x, 0, w, h);
      distortMat.uniforms.uRot.value = 0;
    }
    distortMat.uniforms.uMap.value = eyeRT.texture;
    distortMat.uniforms.uK1.value = k1;
    distortMat.uniforms.uK2.value = k1 * 0.45;
    // At full native resolution (>=1.8x or WebXR), skip 5-tap CAS to cut distortion texture fetches by 80% for max FPS.
    distortMat.uniforms.uSharpen.value = (isWebXR || quality.pr >= 1.8) ? 0 : 1;
    distortMat.uniforms.uTexel.value.set(1 / rtW, 1 / rtH);
    renderer.render(distortScene, bgCam);
    return;
  }
  renderer.setRenderTarget(outTarget);
  renderer.setViewport(x, 0, w, h);
  renderer.setScissor(x, 0, w, h);
  renderEyeLayers(cam);
}

// Auto-boot right back into VR after a Windows 11-style Full OS Restart.
try {
  if (sessionStorage.getItem('vrx_auto_boot') === '1') {
    sessionStorage.removeItem('vrx_auto_boot');
    setTimeout(() => { if (!running) start(); }, 250);
  }
} catch (_) {}
