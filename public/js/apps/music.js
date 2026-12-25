// Music: generative ambient music (Web Audio, no files) with a light ring that pulses around you.
import * as THREE from 'three';
import { makeWindow, pillButton, iconButton, placeInFront, Presence, font } from '../ui.js';

const MOODS = {
  calm: {
    name: 'Calm', bpm: 72, color: 0xff7eb6, wave: 'sawtooth', cutoff: 900, arpEvery: 2, arpProb: 0.5, arpOct: 12, kick: false,
    chords: [[57, 60, 64, 69], [53, 57, 60, 65], [48, 55, 60, 64], [55, 59, 62, 67]],
  },
  cosmic: {
    name: 'Cosmic', bpm: 58, color: 0x7aa2ff, wave: 'triangle', cutoff: 1500, arpEvery: 4, arpProb: 0.75, arpOct: 24, kick: false,
    chords: [[50, 57, 60, 64, 65], [46, 53, 57, 62], [43, 50, 57, 58], [45, 52, 57, 59]],
  },
  pulse: {
    name: 'Pulse', bpm: 112, color: 0x37f2c4, wave: 'sawtooth', cutoff: 1200, arpEvery: 1, arpProb: 0.7, arpOct: 12, kick: true,
    chords: [[52, 55, 59, 64], [48, 55, 60, 64], [55, 59, 62, 67], [50, 57, 62, 66]],
  },
};
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);

class Ambient {
  constructor(ac, out) {
    this.ac = ac;
    this.master = ac.createGain();
    this.master.gain.value = 0;
    const comp = ac.createDynamicsCompressor();
    this.analyser = ac.createAnalyser();
    this.analyser.fftSize = 128;
    this.analyser.smoothingTimeConstant = 0.8;
    this.master.connect(comp).connect(this.analyser).connect(out || ac.destination);

    this.reverb = ac.createConvolver();
    this.reverb.buffer = this.impulse(3.5);
    this.revSend = ac.createGain();
    this.revSend.gain.value = 0.6;
    this.revSend.connect(this.reverb).connect(this.master);

    this.delay = ac.createDelay(2);
    const fb = ac.createGain();
    fb.gain.value = 0.38;
    this.delay.connect(fb).connect(this.delay);
    this.delaySend = ac.createGain();
    this.delaySend.gain.value = 0.35;
    this.delaySend.connect(this.delay);
    this.delay.connect(this.master);

    this.noise = ac.createBuffer(1, ac.sampleRate * 0.2, ac.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    this.playing = false;
    this.mood = MOODS.calm;
    this.timer = null;
  }

  impulse(sec) {
    const ac = this.ac;
    const len = ac.sampleRate * sec;
    const buf = ac.createBuffer(2, len, ac.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    return buf;
  }

  start(moodId) {
    this.mood = MOODS[moodId];
    this.delay.delayTime.value = (60 / this.mood.bpm) * 0.75;
    if (this.ac.state !== 'running') this.ac.resume();
    const t = this.ac.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setValueAtTime(this.master.gain.value, t);
    this.master.gain.linearRampToValueAtTime(0.55, t + 1.5);
    if (!this.playing) {
      this.playing = true;
      this.step = 0;
      this.next = t + 0.1;
      this.timer = setInterval(() => this.schedule(), 50);
    }
  }

  stop() {
    const t = this.ac.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setValueAtTime(this.master.gain.value, t);
    this.master.gain.linearRampToValueAtTime(0, t + 1.2);
    this.playing = false;
    clearInterval(this.timer);
  }

  schedule() {
    const ac = this.ac;
    const m = this.mood;
    const sixteenth = 60 / m.bpm / 4;
    while (this.next < ac.currentTime + 0.25) {
      const s = this.step;
      const chord = m.chords[Math.floor(s / 32) % m.chords.length];
      if (s % 32 === 0) for (const n of chord) this.pad(mtof(n), this.next, sixteenth * 32);
      if (s % m.arpEvery === 0 && Math.random() < m.arpProb) {
        const n = chord[Math.floor(Math.random() * chord.length)] + m.arpOct + (Math.random() < 0.3 ? 12 : 0);
        this.pluck(mtof(n), this.next);
      }
      if (m.kick && s % 4 === 0) this.kick(this.next);
      if (m.kick && s % 4 === 2) this.hat(this.next);
      this.next += sixteenth;
      this.step++;
    }
  }

  pad(freq, t, dur) {
    const ac = this.ac;
    const g = ac.createGain();
    const f = ac.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(this.mood.cutoff * 0.5, t);
    f.frequency.linearRampToValueAtTime(this.mood.cutoff, t + dur * 0.5);
    f.frequency.linearRampToValueAtTime(this.mood.cutoff * 0.6, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.05, t + 1.6);
    g.gain.setValueAtTime(0.05, t + dur - 0.2);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 2.5);
    f.connect(g);
    g.connect(this.master);
    g.connect(this.revSend);
    for (const det of [-7, 7]) {
      const o = ac.createOscillator();
      o.type = this.mood.wave;
      o.frequency.value = freq;
      o.detune.value = det;
      o.connect(f);
      o.start(t);
      o.stop(t + dur + 2.6);
    }
  }

  pluck(freq, t) {
    const ac = this.ac;
    const o = ac.createOscillator();
    const o2 = ac.createOscillator();
    const g = ac.createGain();
    o.type = 'triangle';
    o.frequency.value = freq;
    o2.type = 'sine';
    o2.frequency.value = freq * 2;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.09, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    o.connect(g);
    o2.connect(g);
    g.connect(this.master);
    g.connect(this.delaySend);
    g.connect(this.revSend);
    for (const x of [o, o2]) { x.start(t); x.stop(t + 0.75); }
  }

  kick(t) {
    const ac = this.ac;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.4);
  }

  hat(t) {
    const ac = this.ac;
    const s = ac.createBufferSource();
    s.buffer = this.noise;
    const f = ac.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 7500;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    s.connect(f).connect(g).connect(this.master);
    s.start(t);
    s.stop(t + 0.08);
  }
}

export function createMusic(ctx) {
  let engine = null;
  let moodId = 'calm';
  const bins = new Uint8Array(64);

  const win = makeWindow(ctx, {
    w: 0.62, h: 0.34,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      c.fillStyle = '#fff';
      c.textBaseline = 'alphabetic';
      c.font = font(700, 3.2 * u);
      c.fillText('Ambient', 4 * u, 6.2 * u);
      c.fillStyle = 'rgba(255,255,255,0.6)';
      c.font = font(500, 1.9 * u);
      const playing = engine && engine.playing;
      c.fillText(playing ? `Now playing · ${MOODS[moodId].name} · generated live` : 'Paused · choose a mood', 4 * u, 9.8 * u);
    },
  });
  ctx.world.add(win.group);
  const presence = new Presence(win.group);

  const moodBtns = Object.keys(MOODS).map((id, i) => {
    const b = pillButton(ctx, {
      w: 0.16, h: 0.065, label: MOODS[id].name,
      active: () => moodId === id && engine && engine.playing,
      onSelect: () => { moodId = id; play(); },
    });
    b.position.set(-0.19 + i * 0.175, -0.02, 0);
    win.content.add(b);
    return b;
  });
  const playBtn = iconButton(ctx, { size: 0.08, icon: 'playpause', onSelect: () => (engine && engine.playing ? pause() : play()) });
  playBtn.position.set(0, -0.11, 0);
  win.content.add(playBtn);

  // Visualizer ring around you.
  const ring = new THREE.Group();
  ring.position.y = -0.95;
  ctx.world.add(ring);
  const bars = [];
  const N = 72;
  const barGeo = new THREE.BoxGeometry(0.06, 1, 0.012);
  barGeo.translate(0, 0.5, 0);
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const m = new THREE.Mesh(barGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.position.set(Math.sin(a) * 2.6, 0, Math.cos(a) * 2.6);
    m.rotation.y = a;
    m.scale.y = 0.02;
    ring.add(m);
    bars.push(m);
  }
  ring.visible = false;

  function refresh() {
    win.redraw();
    moodBtns.forEach((b) => b.userData.redraw());
  }
  function play() {
    const ac = ctx.sound.unlock();
    if (!ac) { ctx.toast('Audio is not available'); return; }
    if (!engine) {
      const spatialOut = ctx.sound.createSpatialBus ? ctx.sound.createSpatialBus(win.group) : ctx.sound.bus;
      engine = new Ambient(ac, spatialOut);
    }
    engine.start(moodId);
    ring.visible = true;
    const col = new THREE.Color(MOODS[moodId].color);
    bars.forEach((b, i) => b.material.color.copy(col).offsetHSL((i / N) * 0.25, 0, 0));
    refresh();
  }
  function pause() {
    if (engine) engine.stop();
    refresh();
  }

  const api = {
    group: win.group,
    get isOpen() { return presence.open; },
    open() { refresh(); placeInFront(ctx, win.group, 1.45, { yaw: -0.35, y: -0.1 }); presence.show(); if (!engine || !engine.playing) play(); },
    close() { presence.hide(); },
    stop() { if (engine && engine.playing) pause(); },
    playMood(id) { if (MOODS[id]) moodId = id; play(); },
    update(t, dt) {
      presence.update(dt);
      if (!ring.visible) return;
      const on = engine && engine.playing;
      if (on) engine.analyser.getByteFrequencyData(bins);
      let alive = false;
      for (let i = 0; i < N; i++) {
        const k = i < N / 2 ? i : N - 1 - i;           // mirror so the ring is symmetric
        const v = on ? bins[Math.min(63, 2 + Math.floor(k * 0.9))] / 255 : 0;
        const target = 0.02 + v * v * 1.1;
        bars[i].scale.y += (target - bars[i].scale.y) * Math.min(1, dt * 12);
        if (bars[i].scale.y > 0.025) alive = true;
      }
      ring.rotation.y += dt * 0.05;
      if (!on && !alive) ring.visible = false;
    },
  };
  return api;
}
