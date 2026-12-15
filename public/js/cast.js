// Live cast (headset side): when someone opens /live.html on the PC, stream this page's
// rendered view (and its sound) to them with WebRTC. Nothing is sent while no one watches.
const rid = () => Math.random().toString(36).slice(2, 10);
const MAX_EYE = 1440;          // longest side of the streamed picture (px)
const FULL = { x: 0, w: 1 };   // what viewers are told: the stream is already one eye

export class Cast {
  constructor({ canvas, audioStream, onViewers }) {
    this.canvas = canvas;
    this.audioStream = audioStream; // () => MediaStream | null
    this.onViewers = onViewers || (() => {});
    this.id = `phone-${rid()}`;
    this.pcs = new Map();      // viewerId -> { pc, pending: [] }
    this.es = null;
    this.stream = null;
    this.layout = null;
    this.layoutKey = '';
    this.listeners = new Set(); // other modules (PC screen) share this signalling connection
    this.desktopId = null;      // the PC page sharing its screen, if one is open
    // Only one eye is streamed: it's copied into its own canvas each frame, so every bit of
    // the stream goes to the picture you actually see (not to a second copy of it), and the
    // phone encodes half the pixels (smoother, less lag).
    this.eye = document.createElement('canvas');
    this.eye.width = 1280;
    this.eye.height = 720;
    this.eyeCtx = this.eye.getContext('2d', { alpha: false });
  }

  // Called after every rendered frame: copies the left eye into the stream (only while watched).
  frame() {
    if (!this.pcs.size || !this.layout) return;
    const c = this.canvas;
    const sx = Math.round(this.layout.x * c.width);
    const sw = Math.round(this.layout.w * c.width);
    const sh = c.height;
    if (sw < 8 || sh < 8) return;
    const k = Math.min(1, MAX_EYE / Math.max(sw, sh));
    const w = Math.round(sw * k / 2) * 2;   // even sizes for the encoder
    const h = Math.round(sh * k / 2) * 2;
    if (this.eye.width !== w || this.eye.height !== h) { this.eye.width = w; this.eye.height = h; }
    this.eyeCtx.imageSmoothingQuality = 'high';
    this.eyeCtx.drawImage(c, sx, 0, sw, sh, 0, 0, w, h);
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  get supported() {
    return typeof this.canvas.captureStream === 'function' && typeof RTCPeerConnection === 'function';
  }

  start() {
    if (this.es || !this.supported || typeof EventSource === 'undefined') return;
    this.es = new EventSource(`/signal/events?role=phone&id=${this.id}`);
    this.es.onmessage = (e) => this.handle(JSON.parse(e.data)).catch((err) => console.warn('[cast]', err));
  }

  stop() {
    if (this.es) this.es.close();
    this.es = null;
    for (const vid of [...this.pcs.keys()]) this.drop(vid);
    if (this.stream) this.stream.getVideoTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  send(to, data) {
    return fetch('/signal/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to, from: this.id, data }),
    }).catch(() => {});
  }

  // Which part of the canvas is one eye (fractions), so viewers can show a normal, non-split view.
  setLayout(layout) {
    const key = `${layout.x.toFixed(4)},${layout.w.toFixed(4)}`;
    if (key === this.layoutKey) return;
    this.layoutKey = key;
    this.layout = layout;
  }

  async handle(m) {
    if (m.type === 'desktop-join') this.desktopId = m.from;
    if (m.type === 'peer-leave' && m.from === this.desktopId) this.desktopId = null;
    for (const fn of this.listeners) { try { fn(m); } catch (err) { console.warn('[cast listener]', err); } }
    if (m.type === 'viewer-join') await this.connect(m.from);
    else if (m.type === 'answer' && this.pcs.has(m.from)) {
      const entry = this.pcs.get(m.from);
      await entry.pc.setRemoteDescription(m.sdp);
      entry.remote = true;
      for (const c of entry.pending) await entry.pc.addIceCandidate(c).catch(() => {});
      entry.pending = [];
    } else if (m.type === 'ice' && this.pcs.has(m.from)) {
      const entry = this.pcs.get(m.from);
      if (entry.remote) await entry.pc.addIceCandidate(m.candidate).catch(() => {});
      else entry.pending.push(m.candidate);
    } else if (m.type === 'peer-leave' && this.pcs.has(m.from)) {
      this.drop(m.from);
    }
  }

  getStream() {
    if (!this.stream || this.stream.getVideoTracks().every((t) => t.readyState === 'ended')) {
      this.frame(); // a first picture before the track starts
      this.stream = this.eye.captureStream(30);
      for (const t of this.stream.getVideoTracks()) { try { t.contentHint = 'motion'; } catch (_) { /* old browser */ } }
    }
    const audio = this.audioStream && this.audioStream();
    if (audio) for (const t of audio.getAudioTracks()) if (!this.stream.getAudioTracks().includes(t)) this.stream.addTrack(t);
    return this.stream;
  }

  async connect(vid) {
    this.drop(vid);
    const stream = this.getStream();
    const pc = new RTCPeerConnection({ iceServers: [] }); // same network: no servers needed
    const entry = { pc, pending: [], remote: false };
    this.pcs.set(vid, entry);
    for (const t of stream.getTracks()) pc.addTrack(t, stream);
    // H.264 first: the iPhone encodes it in hardware (sharper and far cheaper than VP8 in software).
    for (const tr of pc.getTransceivers()) {
      if (!tr.sender.track || tr.sender.track.kind !== 'video' || !tr.setCodecPreferences || !RTCRtpSender.getCapabilities) continue;
      const codecs = RTCRtpSender.getCapabilities('video').codecs;
      const h264 = codecs.filter((c) => /h264/i.test(c.mimeType));
      if (h264.length) { try { tr.setCodecPreferences([...h264, ...codecs.filter((c) => !/h264/i.test(c.mimeType))]); } catch (_) { /* keep default */ } }
    }
    pc.onicecandidate = (e) => { if (e.candidate) this.send(vid, { type: 'ice', candidate: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) this.drop(vid);
      this.onViewers(this.pcs.size, pc.connectionState === 'connected' ? 'join' : null);
    };
    for (const s of pc.getSenders()) {
      if (s.track && s.track.kind === 'video') {
        const p = s.getParameters();
        p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}];
        p.encodings[0].maxBitrate = 12_000_000;  // the hotspot is local: plenty of room
        p.encodings[0].maxFramerate = 30;
        p.encodings[0].scaleResolutionDownBy = 1;
        p.encodings[0].priority = 'high';
        p.encodings[0].networkPriority = 'high';
        p.degradationPreference = 'balanced';    // keep motion smooth instead of freezing frames
        s.setParameters(p).catch(() => {});
      }
    }
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this.send(vid, { type: 'offer', sdp: pc.localDescription.toJSON() });
    await this.send(vid, { type: 'layout', layout: FULL });
  }

  drop(vid) {
    const entry = this.pcs.get(vid);
    if (!entry) return;
    this.pcs.delete(vid);
    try { entry.pc.close(); } catch (_) { /* already closed */ }
    this.onViewers(this.pcs.size, 'leave');
  }
}
