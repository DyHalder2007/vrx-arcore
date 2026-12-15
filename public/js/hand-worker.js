// Hand tracking runs here, off the main thread, so detection never stalls the VR frame.
// Receives downscaled camera frames (ImageBitmap), returns 21 landmarks per hand.
import { HandLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';

const BASE = new URL('../vendor/mediapipe/', import.meta.url).href;
let landmarker = null;
let lastT = 0;

async function init() {
  // The ES-module build of the wasm loader works inside module workers.
  const fileset = {
    wasmLoaderPath: `${BASE}vision_wasm_module_internal.js`,
    wasmBinaryPath: `${BASE}vision_wasm_module_internal.wasm`,
  };
  let lastErr = null;
  for (const delegate of ['GPU', 'CPU']) {
    try {
      landmarker = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: `${BASE}hand_landmarker.task`, delegate },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      self.postMessage({ type: 'ready', delegate });
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  self.postMessage({ type: 'error', message: String((lastErr && lastErr.message) || lastErr) });
}

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'init') { init(); return; }
  if (m.type !== 'frame') return;
  if (!landmarker) { m.bitmap.close(); self.postMessage({ type: 'result', id: m.id, hands: [] }); return; }
  const t = Math.max(m.t, lastT + 1); // timestamps must increase
  lastT = t;
  let hands = [];
  try {
    const r = landmarker.detectForVideo(m.bitmap, t);
    hands = r.landmarks.map((l, i) => ({
      pts: l.map((p) => [p.x, p.y, p.z]),
      side: r.handedness[i] && r.handedness[i][0] ? r.handedness[i][0].categoryName : '',
    }));
  } catch (_) { /* skip this frame */ }
  m.bitmap.close();
  self.postMessage({ type: 'result', id: m.id, hands });
};
