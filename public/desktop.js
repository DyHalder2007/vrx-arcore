// PC side of "PC Screen": shares this screen with the headset over WebRTC (same network,
// no servers in between) and switches VR control of the mouse on/off.
const $ = (id) => document.getElementById(id);
const id = `desktop-${Math.random().toString(36).slice(2, 10)}`;
const log = (m) => { $('log').textContent = m; };

let stream = null;
const phones = new Set();   // headsets that asked for the screen
const pcs = new Map();      // phoneId -> { pc, pending, remote }

const send = (to, data) => fetch('/signal/send', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to, from: id, data }),
}).catch(() => {});

function setPhone(on) {
  $('phoneDot').classList.toggle('on', on);
  $('phoneText').textContent = on ? 'Connected: the headset is showing this screen.' : 'Waiting for the headset… open PC Screen from its Home or Dock.';
}

// --- signalling ---
const es = new EventSource(`/signal/events?role=desktop&id=${id}`);
es.onmessage = async (e) => {
  const m = JSON.parse(e.data);
  try {
    if (m.type === 'screen-request') {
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
    } else if (m.type === 'screen-close' || (m.type === 'peer-leave' && pcs.has(m.from))) {
      phones.delete(m.from);
      drop(m.from);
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
  setPhone(pcs.size > 0);
}

async function connect(pid) {
  drop(pid);
  const pc = new RTCPeerConnection({ iceServers: [] });
  const entry = { pc, pending: [], remote: false };
  pcs.set(pid, entry);
  for (const t of stream.getTracks()) pc.addTrack(t, stream);
  pc.onicecandidate = (e) => { if (e.candidate) send(pid, { type: 'screen-ice', candidate: e.candidate.toJSON() }); };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') setPhone(true);
    if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) { if (pc.connectionState !== 'disconnected') drop(pid); setPhone(pcs.size > 0 && pc.connectionState === 'connected'); }
  };
  for (const s of pc.getSenders()) {
    if (s.track && s.track.kind === 'video') {
      const p = s.getParameters();
      p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}];
      p.encodings[0].maxBitrate = 10_000_000;
      p.encodings[0].maxFramerate = 30;
      p.degradationPreference = 'maintain-resolution'; // keep text sharp
      s.setParameters(p).catch(() => {});
    }
  }
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  const vt = stream.getVideoTracks()[0];
  const st = vt.getSettings();
  await send(pid, { type: 'screen-offer', sdp: pc.localDescription.toJSON(), surface: st.displaySurface || 'monitor', width: st.width, height: st.height });
}

// --- sharing ---
async function share() {
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 30 }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: { suppressLocalAudioPlayback: false },
      systemAudio: 'include', monitorTypeSurfaces: 'include', selfBrowserSurface: 'exclude', surfaceSwitching: 'include',
    });
    stopShare();
    stream = s;
    const vt = s.getVideoTracks()[0];
    vt.contentHint = 'detail';
    vt.addEventListener('ended', stopShare);
    const st = vt.getSettings();
    $('preview').srcObject = s;
    $('preview').style.display = 'block';
    $('shareDot').classList.add('on');
    $('shareText').textContent = `Sharing ${st.displaySurface === 'monitor' ? 'the entire screen' : `a ${st.displaySurface || 'surface'} (pick "Entire screen" for accurate clicks)`} · ${st.width}×${st.height}${s.getAudioTracks().length ? ' · with sound' : ' · no sound'}`;
    $('share').textContent = 'Stop sharing';
    for (const pid of phones) await connect(pid);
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
  $('shareText').textContent = 'Not sharing. Choose "Entire screen" so clicks land in the right place.';
  $('share').textContent = 'Share screen';
}

$('share').addEventListener('click', () => (stream ? stopShare() : share()));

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
  log('Open this page as https://localhost:8443/desktop.html on the PC that runs the server to allow control.');
}
window.addEventListener('beforeunload', () => { for (const pid of pcs.keys()) send(pid, { type: 'screen-status', sharing: false }); });
