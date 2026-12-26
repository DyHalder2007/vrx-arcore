// PC side of "PC Screen": shares this laptop's screen into VR over high-bitrate H.264 WebRTC,
// auto-opens the VR panel when sharing starts, and toggles VR mouse/keyboard control.
import { qrSvg } from './js/qr.js';
const $ = (id) => document.getElementById(id);
const id = `desktop-${Math.random().toString(36).slice(2, 10)}`;
const log = (m) => { $('log').textContent = m; };

const QUALITY_PRESETS = {
  smooth90: { label: '1080p 90fps',        w: 1920, h: 1080, fps: 90, bitrate: 28_000_000, minKbps: 10000, startKbps: 22000, maxKbps: 28000 },
  native90: { label: 'Native Crisp 90fps', w: 2560, h: 1440, fps: 90, bitrate: 42_000_000, minKbps: 18000, startKbps: 34000, maxKbps: 42000 },
  native:   { label: 'Native Crisp 60fps', w: 3840, h: 2160, fps: 60, bitrate: 40_000_000, minKbps: 18000, startKbps: 32000, maxKbps: 40000 },
  ultra:    { label: 'Ultra 60fps',        w: 2560, h: 1440, fps: 60, bitrate: 25_000_000, minKbps: 8000,  startKbps: 18000, maxKbps: 25000 },
  sharp:    { label: 'Sharp 30fps',        w: 2560, h: 1440, fps: 30, bitrate: 18_000_000, minKbps: 6000,  startKbps: 14000, maxKbps: 18000 },
  smooth:   { label: '1080p 60fps',        w: 1920, h: 1080, fps: 60, bitrate: 16_000_000, minKbps: 5000,  startKbps: 12000, maxKbps: 16000 },
};

const qualitySel = $('quality');
const savedQ = localStorage.getItem('neoview.desktop.quality.v2');
if (savedQ && QUALITY_PRESETS[savedQ]) qualitySel.value = savedQ;
const getPreset = () => QUALITY_PRESETS[qualitySel.value] || QUALITY_PRESETS.smooth90;

let stream = null;
const knownPhones = new Set(); // all connected headsets (for auto-opening the VR panel)
const phones = new Set();      // headsets that requested the screen
const pcs = new Map();         // phoneId -> { pc, pending, remote }

const send = (to, data) => fetch('/signal/send', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to, from: id, data }),
}).catch(() => {});

function setPhone(on) {
  $('phoneDot').classList.toggle('on', on);
  $('phoneText').textContent = on
    ? 'Connected: your laptop screen is live in the VR headset.'
    : (knownPhones.size ? 'Headset online · click "Share screen" to pop open the VR panel.' : 'Waiting for headset… it auto-opens PC Screen when you share.');
}

// Inject SDP bitrate hints so WebRTC starts crisp on frame 1 instead of ramping up blurry.
function boostVideoSdp(sdp, preset) {
  const lines = sdp.split('\r\n');
  const out = [];
  let inVideo = false;
  for (const line of lines) {
    if (line.startsWith('m=')) inVideo = line.startsWith('m=video');
    if (inVideo && line.startsWith('c=')) {
      out.push(line, `b=AS:${preset.maxKbps}`);
      continue;
    }
    if (inVideo && line.startsWith('a=fmtp:') && !/x-google-max-bitrate/.test(line)) {
      out.push(`${line};x-google-min-bitrate=${preset.minKbps};x-google-start-bitrate=${preset.startKbps};x-google-max-bitrate=${preset.maxKbps}`);
      continue;
    }
    out.push(line);
  }
  return out.join('\r\n');
}

// --- signalling ---
const es = new EventSource(`/signal/events?role=desktop&id=${id}`);
es.onmessage = async (e) => {
  const m = JSON.parse(e.data);
  try {
    if (m.type === 'phone-join') {
      knownPhones.add(m.from);
      if (stream) send(m.from, { type: 'screen-ready' });
      setPhone(pcs.size > 0);
    } else if (m.type === 'screen-request') {
      knownPhones.add(m.from);
      phones.add(m.from);
      if (stream) await connect(m.from);
      else send(m.from, { type: 'screen-status', sharing: false });
    } else if (m.type === 'screen-answer' && pcs.has(m.from)) {
      const entry = pcs.get(m.from);
      await entry.pc.setRemoteDescription(m.sdp);
      entry.remote = true;
      for (const c of entry.pending) await entry.pc.addIceCandidate(c).catch(() => {});
      entry.pending = [];
    } else if (m.type === 'screen-ice' && pcs.has(m.from)) {
      const entry = pcs.get(m.from);
      if (entry.remote) await entry.pc.addIceCandidate(m.candidate).catch(() => {});
      else entry.pending.push(m.candidate);
    } else if (m.type === 'screen-switch') {
      log('VR requested a monitor switch — pick a display/window in the browser prompt (or click Share screen).');
      share().catch(() => {});
    } else if (m.type === 'screen-close') {
      phones.delete(m.from);
      drop(m.from);
    } else if (m.type === 'peer-leave') {
      knownPhones.delete(m.from);
      phones.delete(m.from);
      if (pcs.has(m.from)) drop(m.from);
      else setPhone(pcs.size > 0);
    }
  } catch (err) {
    log(`Connection error: ${err.message || err}`);
  }
};

function drop(pid) {
  const entry = pcs.get(pid);
  if (!entry) return;
  pcs.delete(pid);
  try { entry.pc.close(); } catch (_) { /* closed */ }
  if (pcs.size === 0 && $('streamStats')) $('streamStats').textContent = '';
  setPhone(pcs.size > 0);
}

async function applySenderQuality(pc, preset) {
  for (const s of pc.getSenders()) {
    if (s.track && s.track.kind === 'video') {
      const p = s.getParameters();
      p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}];
      p.encodings[0].maxBitrate = preset.bitrate;
      p.encodings[0].maxFramerate = preset.fps;
      p.encodings[0].scaleResolutionDownBy = 1;
      p.encodings[0].priority = 'high';
      p.encodings[0].networkPriority = 'high';
      p.degradationPreference = 'maintain-resolution';
      await s.setParameters(p).catch(() => {});
    }
  }
}

async function connect(pid) {
  drop(pid);
  const preset = getPreset();
  const pc = new RTCPeerConnection({ iceServers: [] });
  const entry = { pc, pending: [], remote: false };
  pcs.set(pid, entry);
  for (const t of stream.getTracks()) pc.addTrack(t, stream);

  // Prefer hardware H.264 for sharp text and low CPU overhead
  for (const tr of pc.getTransceivers()) {
    if (!tr.sender.track || tr.sender.track.kind !== 'video' || !tr.setCodecPreferences || !RTCRtpSender.getCapabilities) continue;
    const codecs = RTCRtpSender.getCapabilities('video').codecs;
    const h264 = codecs.filter((c) => /h264/i.test(c.mimeType));
    if (h264.length) {
      try { tr.setCodecPreferences([...h264, ...codecs.filter((c) => !/h264/i.test(c.mimeType))]); } catch (_) { /* keep default */ }
    }
  }

  pc.onicecandidate = (e) => { if (e.candidate) send(pid, { type: 'screen-ice', candidate: e.candidate.toJSON() }); };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') setPhone(true);
    if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) {
      if (pc.connectionState !== 'disconnected') drop(pid);
      setPhone(pcs.size > 0 && pc.connectionState === 'connected');
    }
  };
  await applySenderQuality(pc, preset);

  const offer = await pc.createOffer();
  const boosted = { type: offer.type, sdp: boostVideoSdp(offer.sdp, preset) };
  await pc.setLocalDescription(boosted);
  const vt = stream.getVideoTracks()[0];
  const st = vt.getSettings();
  await send(pid, { type: 'screen-offer', sdp: pc.localDescription.toJSON(), surface: st.displaySurface || 'monitor', width: st.width, height: st.height });
}

// --- sharing ---
async function share() {
  const preset = getPreset();
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: { resizeMode: 'none', frameRate: { ideal: preset.fps, max: preset.fps }, width: { ideal: preset.w }, height: { ideal: preset.h } },
      audio: { suppressLocalAudioPlayback: false },
      systemAudio: 'include', monitorTypeSurfaces: 'include', selfBrowserSurface: 'exclude', surfaceSwitching: 'include',
    });
    stopShare();
    stream = s;
    const vt = s.getVideoTracks()[0];
    try { vt.contentHint = 'detail'; } catch (_) { /* optional */ }
    vt.addEventListener('ended', stopShare);
    const st = vt.getSettings();
    $('preview').srcObject = s;
    $('preview').style.display = 'block';
    $('shareDot').classList.add('on');
    $('shareText').textContent = `Sharing ${st.displaySurface === 'monitor' ? 'Entire screen' : (st.displaySurface || 'surface')} · ${st.width}×${st.height} @ ${Math.round(st.frameRate || preset.fps)} fps (${preset.label})`;
    $('share').textContent = 'Stop sharing';
    // Connect headsets that already opened PC Screen, and auto-open PC Screen on any other connected headset
    for (const pid of phones) await connect(pid);
    for (const pid of knownPhones) if (!phones.has(pid)) send(pid, { type: 'screen-ready' });
  } catch (err) {
    if (err.name !== 'NotAllowedError') log(`Could not share: ${err.message || err}`);
  }
}

function stopShare() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  for (const pid of [...pcs.keys()]) { send(pid, { type: 'screen-status', sharing: false }); drop(pid); }
  $('preview').style.display = 'none';
  $('shareDot').classList.remove('on');
  $('shareText').textContent = 'Not sharing. Choose "Entire screen" so clicks land accurately.';
  if ($('streamStats')) $('streamStats').textContent = '';
  $('share').textContent = 'Share screen';
}

// Poll live WebRTC outbound stats every 2 s so the user can verify actual resolution & Mbps.
let prevBytes = 0;
let prevAt = 0;
setInterval(async () => {
  const statsEl = $('streamStats');
  if (!statsEl) return;
  const first = pcs.values().next().value;
  if (!first || first.pc.connectionState !== 'connected') { prevBytes = 0; prevAt = 0; return; }
  try {
    const report = await first.pc.getStats();
    for (const r of report.values()) {
      if (r.type === 'outbound-rtp' && r.kind === 'video') {
        const now = r.timestamp || performance.now();
        const mbps = prevAt && now > prevAt ? (((r.bytesSent - prevBytes) * 8) / ((now - prevAt) * 1000)).toFixed(1) : '…';
        prevBytes = r.bytesSent || 0;
        prevAt = now;
        const res = r.frameWidth && r.frameHeight ? `${r.frameWidth}×${r.frameHeight}` : '…';
        const fps = r.framesPerSecond ? `${Math.round(r.framesPerSecond)} fps` : '…';
        statsEl.textContent = `Live stream → Android: ${res} · ${fps} · ${mbps} Mbps`;
        break;
      }
    }
  } catch (_) { /* ignore */ }
}, 2000);

$('share').addEventListener('click', () => (stream ? stopShare() : share()));
qualitySel.addEventListener('change', async () => {
  localStorage.setItem('neoview.desktop.quality.v2', qualitySel.value);
  const preset = getPreset();
  if (stream) {
    const vt = stream.getVideoTracks()[0];
    if (vt && vt.applyConstraints) {
      await vt.applyConstraints({ resizeMode: 'none', frameRate: { ideal: preset.fps, max: preset.fps }, width: { ideal: preset.w }, height: { ideal: preset.h } }).catch(() => {});
    }
    for (const entry of pcs.values()) await applySenderQuality(entry.pc, preset);
    log(`Switched stream quality to ${preset.label} (${preset.maxKbps / 1000} Mbps).`);
  }
});

// --- Normal View ON/OFF switch (completely disconnects WebRTC & stops phone encoding when OFF) ---
const liveFrame = $('liveFrame');
const liveOffMsg = $('liveOffMsg');
const normalSwitch = $('normalSwitch');
const normalDot = $('normalDot');
const normalSub = $('normalSub');
const fsNormal = $('fsNormal');
const NORMAL_VIEW_KEY = 'neoview.normalView.on';

function setNormalView(on) {
  const active = !!on;
  normalSwitch.checked = active;
  localStorage.setItem(NORMAL_VIEW_KEY, active ? '1' : '0');
  normalDot.classList.toggle('on', active);
  liveOffMsg.classList.toggle('hidden', active);
  liveFrame.classList.toggle('off', !active);
  fsNormal.disabled = !active;
  normalSub.textContent = active
    ? 'ON — receiving single-eye live view from your headset (audio & MP4 recording ready).'
    : 'OFF — zero video processing on your phone for maximum VR FPS.';
  if (active) {
    if (!liveFrame.src || liveFrame.src === 'about:blank' || !liveFrame.src.endsWith('/live.html')) {
      liveFrame.src = '/live.html';
    }
  } else {
    liveFrame.src = 'about:blank';
  }
}

normalSwitch.addEventListener('change', () => setNormalView(normalSwitch.checked));
fsNormal.addEventListener('click', () => {
  if (!normalSwitch.checked) return;
  if (liveFrame.requestFullscreen) liveFrame.requestFullscreen().catch(() => {});
});
setNormalView(localStorage.getItem(NORMAL_VIEW_KEY) === '1');

// --- control switch (accepted by the server only from this PC) ---
async function setAllow(on) {
  const r = await fetch('/pc/allow', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { $('allow').checked = false; log(j.error || 'Could not change control.'); return; }
  $('allow').checked = j.allowed;
  log(j.allowed ? 'VR control is ON: the headset can move and click your mouse.' : 'VR control is off.');
}
$('allow').addEventListener('change', () => setAllow($('allow').checked));
fetch('/pc/state').then((r) => r.json()).then((j) => { $('allow').checked = !!j.allowed; }).catch(() => {});
if (!['localhost', '127.0.0.1'].includes(location.hostname)) {
  log('Open this page as http://localhost:8080/desktop.html on the PC that runs the server to allow control.');
}
window.addEventListener('beforeunload', () => { for (const pid of pcs.keys()) send(pid, { type: 'screen-status', sharing: false }); });

// --- Wireless QR Connect (live LAN / Windows Mobile Hotspot IPs) ---
const qrBox = $('qrBox');
const wifiIpSel = $('wifiIpSel');
const wifiUrlEl = $('wifiUrl');
const copyWifiBtn = $('copyWifiUrl');
const refreshWifiBtn = $('refreshWifi');

function renderWirelessQr(url) {
  if (!qrBox || !wifiUrlEl) return;
  wifiUrlEl.textContent = url || 'No Wi-Fi / Hotspot IP found';
  if (!url) {
    qrBox.innerHTML = '<span style="color:#334;font-size:12px;padding:10px;text-align:center;">Connect Wi-Fi or turn on Hotspot</span>';
    return;
  }
  try {
    qrBox.innerHTML = qrSvg(url, { size: 136, margin: 3 });
  } catch (err) {
    qrBox.textContent = 'QR error';
  }
}

async function loadWirelessInfo() {
  if (!wifiIpSel) return;
  try {
    const r = await fetch('/network-info', { cache: 'no-store' });
    const data = await r.json();
    const items = data.items || [];
    const prev = wifiIpSel.value;
    wifiIpSel.innerHTML = '';
    if (!items.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No Wi-Fi / Hotspot detected';
      wifiIpSel.appendChild(opt);
      renderWirelessQr('');
      return;
    }
    for (const it of items) {
      const opt = document.createElement('option');
      opt.value = it.url;
      opt.textContent = it.label;
      wifiIpSel.appendChild(opt);
    }
    if (prev && items.some((x) => x.url === prev)) wifiIpSel.value = prev;
    renderWirelessQr(wifiIpSel.value);
  } catch (_) {
    renderWirelessQr('');
  }
}

if (wifiIpSel) wifiIpSel.addEventListener('change', () => renderWirelessQr(wifiIpSel.value));
if (refreshWifiBtn) refreshWifiBtn.addEventListener('click', () => loadWirelessInfo());
if (copyWifiBtn) {
  copyWifiBtn.addEventListener('click', async () => {
    const u = wifiIpSel && wifiIpSel.value;
    if (!u) return;
    try {
      await navigator.clipboard.writeText(u);
      copyWifiBtn.textContent = 'Copied!';
      setTimeout(() => { copyWifiBtn.textContent = 'Copy URL'; }, 1500);
    } catch (_) {
      log(`URL: ${u}`);
    }
  });
}
loadWirelessInfo();
