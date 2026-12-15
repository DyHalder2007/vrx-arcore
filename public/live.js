// NeoView Live (viewer side): receives the headset's stream and shows it as a normal
// single view (one eye), ready for screen recording, or records it directly.
const $ = (id) => document.getElementById(id);
const video = $('vid');
const canvas = $('view');
const g = canvas.getContext('2d');
const body = document.body;

const myId = `viewer-${Math.random().toString(36).slice(2, 10)}`;
let pc = null;
let phoneId = null;
let pending = [];
let remoteSet = false;
let layout = null;              // which part of the frame is one eye
let mode = localStorage.getItem('neoview.live.mode') || 'fit';

// ---------------------------------------------------------------------------
// Signalling + WebRTC
// ---------------------------------------------------------------------------
function send(to, data) {
  return fetch('/signal/send', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ to, from: myId, data }),
  }).catch(() => {});
}

function setLive(on, text) {
  body.classList.toggle('live', on);
  $('state').textContent = text;
}

function reset() {
  if (pc) { try { pc.close(); } catch (_) { /* closed */ } }
  pc = null;
  phoneId = null;
  pending = [];
  remoteSet = false;
  video.srcObject = null;
  setLive(false, 'OFFLINE');
}

const es = new EventSource(`/signal/events?role=viewer&id=${myId}`);
es.onopen = () => { if (!pc) $('state').textContent = 'WAITING'; };
es.onerror = () => { if (!pc) $('state').textContent = 'SERVER OFFLINE'; };
es.onmessage = async (e) => {
  const m = JSON.parse(e.data);
  try {
    if (m.type === 'offer') await onOffer(m);
    else if (m.type === 'ice' && m.from === phoneId) {
      if (remoteSet) await pc.addIceCandidate(m.candidate).catch(() => {});
      else pending.push(m.candidate);
    } else if (m.type === 'layout') {
      layout = m.layout;
    } else if (m.type === 'peer-leave' && m.from === phoneId) {
      reset();
    }
  } catch (err) {
    console.warn('[live]', err);
  }
};

async function onOffer(m) {
  reset();
  phoneId = m.from;
  setLive(false, 'CONNECTING');
  pc = new RTCPeerConnection({ iceServers: [] });
  pc.ontrack = (ev) => {
    // Lowest latency: show each frame as soon as it arrives instead of buffering for smoothness.
    try { ev.receiver.jitterBufferTarget = 0; } catch (_) { /* not supported */ }
    try { ev.receiver.playoutDelayHint = 0; } catch (_) { /* not supported */ }
    if (video.srcObject !== ev.streams[0]) video.srcObject = ev.streams[0];
    video.play().catch(() => {});
  };
  pc.onicecandidate = (ev) => { if (ev.candidate) send(phoneId, { type: 'ice', candidate: ev.candidate.toJSON() }); };
  pc.onconnectionstatechange = () => {
    const s = pc && pc.connectionState;
    if (s === 'connected') setLive(true, 'LIVE');
    else if (s === 'failed' || s === 'disconnected') setLive(false, s === 'failed' ? 'CONNECTION FAILED' : 'RECONNECTING');
  };
  await pc.setRemoteDescription(m.sdp);
  remoteSet = true;
  for (const c of pending) await pc.addIceCandidate(c).catch(() => {});
  pending = [];
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  await send(phoneId, { type: 'answer', sdp: pc.localDescription.toJSON() });
}

// ---------------------------------------------------------------------------
// Drawing: crop one eye out of the split-screen frame and present it nicely.
// ---------------------------------------------------------------------------
// The soft fill at the sides: a small copy of the picture that changes slowly (each frame only
// nudges it a little, so it drifts instead of flickering), then properly blurred and darkened.
const BW = 160;
const BH = 90;
const back = document.createElement('canvas');
back.width = BW;
back.height = BH;
const bg = back.getContext('2d');
const soft = document.createElement('canvas');
soft.width = BW;
soft.height = BH;
const sg = soft.getContext('2d');
const canFilter = 'filter' in sg;
let backReady = false;
let softN = 0;

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(window.innerWidth * dpr);
  const h = Math.round(window.innerHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
}

function contain(sw, sh, dw, dh) {
  const s = Math.min(dw / sw, dh / sh);
  return [(dw - sw * s) / 2, (dh - sh * s) / 2, sw * s, sh * s];
}
function cover(sw, sh, dw, dh) {
  const s = Math.max(dw / sw, dh / sh);
  return [(dw - sw * s) / 2, (dh - sh * s) / 2, sw * s, sh * s];
}

let frames = 0;
let lastStat = performance.now();
function draw() {
  requestAnimationFrame(draw);
  resize();
  const W = canvas.width;
  const H = canvas.height;
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return;
  frames++;

  let sx = 0;
  let sw = vw;
  if (mode !== 'stereo' && layout) {
    sx = Math.round(layout.x * vw);
    sw = Math.round(layout.w * vw);
  }
  if (mode === 'fit') {
    // steady, soft fill behind the picture
    if (softN++ % 2 === 0) {
      bg.globalAlpha = backReady ? 0.06 : 1;
      bg.drawImage(video, sx, 0, sw, vh, 0, 0, BW, BH);
      bg.globalAlpha = 1;
      backReady = true;
      sg.clearRect(0, 0, BW, BH);
      if (canFilter) sg.filter = 'blur(7px)';
      sg.drawImage(back, -14, -14, BW + 28, BH + 28);   // a bit larger: no dark rim from the blur
      if (canFilter) sg.filter = 'none';
    }
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(soft, ...cover(BW, BH, W, H));
    g.fillStyle = 'rgba(0,0,0,0.38)';
    g.fillRect(0, 0, W, H);
    const r = contain(sw, vh, W, H);
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.6)';
    g.shadowBlur = 40;
    g.drawImage(video, sx, 0, sw, vh, ...r);
    g.restore();
  } else if (mode === 'fill') {
    g.drawImage(video, sx, 0, sw, vh, ...cover(sw, vh, W, H));
  } else {
    g.drawImage(video, 0, 0, vw, vh, ...contain(vw, vh, W, H));
  }

  const now = performance.now();
  if (now - lastStat > 1000) {
    $('stats').textContent = `${Math.round((frames * 1000) / (now - lastStat))} fps · ${vw}×${vh}`;
    frames = 0;
    lastStat = now;
  }
}
requestAnimationFrame(draw);

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------
function setMode(m) {
  mode = m;
  localStorage.setItem('neoview.live.mode', m);
  for (const b of document.querySelectorAll('[data-mode]')) b.classList.toggle('on', b.dataset.mode === m);
}
for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => setMode(b.dataset.mode));
setMode(mode);

function unmute() {
  video.muted = false;
  video.play().catch(() => {});
  body.classList.remove('muted');
}
$('sound').addEventListener('click', unmute);
document.addEventListener('pointerdown', () => { if (video.muted && video.srcObject) unmute(); });

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}
$('fs').addEventListener('click', toggleFullscreen);

function toggleClean() {
  body.classList.toggle('clean');
  $('clean').textContent = body.classList.contains('clean') ? 'Show controls' : 'Hide controls';
}
$('clean').addEventListener('click', toggleClean);

// Hide the cursor and controls after a moment of no mouse movement.
let idleTimer = 0;
function wake() {
  body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if (body.classList.contains('live') && !recorder) body.classList.add('idle'); }, 2500);
}
document.addEventListener('mousemove', wake);
wake();

// Recording straight from this page (video + headset sound). When it stops, the PC turns it into
// a proper MP4 (steady 30 fps, seekable); if that isn't possible the browser's own file is saved.
let recorder = null;
let chunks = [];
let recStart = 0;
let recTimer = 0;
function toggleRecord() {
  if ($('rec').disabled) return;
  if (recorder) { recorder.stop(); return; }
  if (!body.classList.contains('live')) { alert('Nothing to record yet: start VR on the phone first.'); return; }
  const stream = canvas.captureStream(30);
  if (video.srcObject) for (const t of video.srcObject.getAudioTracks()) stream.addTrack(t);
  const types = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const mimeType = types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
  recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 10_000_000 });
  chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = async () => {
    const type = recorder.mimeType;
    const blob = new Blob(chunks, { type });
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
    stream.getVideoTracks().forEach((t) => t.stop());
    recorder = null;
    clearInterval(recTimer);
    $('rec').classList.remove('recording');
    $('rec').innerHTML = 'Saving MP4…';
    $('rec').disabled = true;
    let file = blob;
    let ext = type.includes('mp4') ? 'mp4' : 'webm';
    try {
      const r = await fetch('/rec/mp4', { method: 'POST', body: blob, headers: { 'Content-Type': type } });
      if (!r.ok) throw new Error(await r.text());
      file = await r.blob();
      ext = 'mp4';
    } catch (e) {
      console.warn('MP4 conversion failed, saving the original:', e);
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = `neoview-${stamp}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    $('rec').disabled = false;
    $('rec').innerHTML = '● Record<kbd>R</kbd>';
  };
  recorder.start(1000);
  recStart = Date.now();
  $('rec').classList.add('recording');
  const tick = () => {
    const s = Math.floor((Date.now() - recStart) / 1000);
    $('rec').innerHTML = `■ Stop ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}<kbd>R</kbd>`;
  };
  tick();
  recTimer = setInterval(tick, 500);
}
$('rec').addEventListener('click', toggleRecord);

window.addEventListener('keydown', (e) => {
  if (e.key === '1') setMode('fit');
  else if (e.key === '2') setMode('fill');
  else if (e.key === '3') setMode('stereo');
  else if (e.key === 'f' || e.key === 'F') toggleFullscreen();
  else if (e.key === 'h' || e.key === 'H') toggleClean();
  else if (e.key === 'r' || e.key === 'R') toggleRecord();
  else if (e.key === 'm' || e.key === 'M') unmute();
  wake();
});
