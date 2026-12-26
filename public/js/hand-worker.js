// Hand tracking runs here, off the main thread, so detection never stalls the VR frame.
// Receives downscaled camera frames (ImageBitmap), returns 21 landmarks per hand.
// Auto-falls back from GPU to CPU if a mobile GPU worker throws during detectForVideo.
import { HandLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';

const BASE = new URL('../vendor/mediapipe/', import.meta.url).href;
let landmarker = null;
let activeDelegate = '';
let gpuErrors = 0;
let switching = false;
let lastT = 0;
let desiredHands = 2;

async function createLandmarker(delegate) {
  const fileset = {
    wasmLoaderPath: `${BASE}vision_wasm_module_internal.js`,
    wasmBinaryPath: `${BASE}vision_wasm_module_internal.wasm`,
  };
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${BASE}hand_landmarker.task`, delegate },
    runningMode: 'VIDEO',
    numHands: desiredHands,
    minHandDetectionConfidence: 0.40,
    minHandPresenceConfidence: 0.40,
    minTrackingConfidence: 0.35,
  });
}

async function init() {
  let lastErr = null;
  for (const delegate of ['GPU', 'CPU']) {
    try {
      landmarker = await createLandmarker(delegate);
      activeDelegate = delegate;
      gpuErrors = 0;
      self.postMessage({ type: 'ready', delegate });
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  self.postMessage({ type: 'error', message: String((lastErr && lastErr.message) || lastErr) });
}

async function fallbackToCPU() {
  if (switching || activeDelegate === 'CPU') return;
  switching = true;
  try {
    if (landmarker && landmarker.close) landmarker.close();
  } catch (_) { /* ignore */ }
  landmarker = null;
  try {
    landmarker = await createLandmarker('CPU');
    activeDelegate = 'CPU';
    gpuErrors = 0;
    self.postMessage({ type: 'ready', delegate: 'CPU' });
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  } finally {
    switching = false;
  }
}

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'init') { init(); return; }
  if (m.type === 'config') {
    desiredHands = m.maxHands === 1 ? 1 : 2;
    if (landmarker && typeof landmarker.setOptions === 'function') {
      try { landmarker.setOptions({ numHands: desiredHands }); } catch (_) {}
    }
    return;
  }
  if (m.type !== 'frame') return;
  if (!landmarker || switching) {
    m.bitmap.close();
    self.postMessage({ type: 'result', id: m.id, hands: [] });
    return;
  }
  const t = Math.max(m.t, lastT + 1); // timestamps must increase
  lastT = t;
  let hands = [];
  try {
    const r = landmarker.detectForVideo(m.bitmap, t);
    gpuErrors = 0;
    hands = r.landmarks.map((l, i) => ({
      pts: l.map((p) => [p.x, p.y, p.z]),
      side: r.handedness[i] && r.handedness[i][0] ? r.handedness[i][0].categoryName : '',
    }));
  } catch (_) {
    gpuErrors++;
    if (activeDelegate === 'GPU' && gpuErrors >= 3) {
      fallbackToCPU();
    }
  }
  m.bitmap.close();
  self.postMessage({ type: 'result', id: m.id, hands });
};
