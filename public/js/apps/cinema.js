// Cinema: a curved video panel with its playback controls merged into one movable window.
// Plays a playlist of real nature films (media/nature, Wikimedia Commons, CC licences), and the
// video picked on the start screen first if there is one. Each film plays into the next.
import * as THREE from 'three';
import { makeWindow, registerCurvedPanel, iconButton, pillButton, placeInFront, Presence, font, fitText } from '../ui.js';

const SIZES = [
  { name: 'Medium', w: 1.85, d: 1.9 },
  { name: 'Large',  w: 2.65, d: 2.3 },
  { name: 'IMAX',   w: 4.00, d: 3.1 },
];

const SCREEN_FRAG = /* glsl */`
uniform float uTime; uniform sampler2D uVideo; uniform float uHasVideo; uniform float uFade; uniform float uAspect; uniform float uEye; uniform float uStereo;
varying vec2 vUv;
void main(){
  vec2 uv = vUv;
  vec3 col;
  if (uHasVideo > 0.5) {
    // Handle both Half-SBS (16:9 total) and Full-SBS (32:9 total) / Full-OU (16:18 total) cleanly
    float eyeAspect = uAspect;
    if (uStereo > 0.5 && uStereo < 1.5 && uAspect > 2.6) eyeAspect = uAspect * 0.5;
    else if (uStereo >= 1.5 && uAspect < 1.1) eyeAspect = uAspect * 2.0;
    vec2 q = uv;
    float a = eyeAspect / (16.0 / 9.0);
    if (a > 1.0) q.y = (uv.y - 0.5) * a + 0.5; else q.x = (uv.x - 0.5) / a + 0.5;
    float inside = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
    vec2 sq = clamp(q, 0.0, 1.0);
    if (uStereo > 0.5 && uStereo < 1.5) sq.x = sq.x * 0.5 + uEye * 0.5;
    else if (uStereo >= 1.5) sq.y = sq.y * 0.5 + (1.0 - uEye) * 0.5;
    col = texture2D(uVideo, sq).rgb * inside;
  } else {
    // waiting for the film: a dark screen with a soft breathing glow
    vec2 p = (uv - 0.5) * vec2(16.0 / 9.0, 1.0);
    col = vec3(0.05, 0.07, 0.1) * (1.0 + 0.6 * sin(uTime * 2.0)) * smoothstep(0.9, 0.0, length(p));
  }
  float e = min(min(uv.x, 1.0 - uv.x) * 16.0 / 9.0, min(uv.y, 1.0 - uv.y));
  col *= smoothstep(0.0, 0.012, e);
  gl_FragColor = vec4(col * uFade, uFade);
}`;

const STEREO_MODES = ['2D', '3D SBS', '3D OU'];

export function createCinema(ctx) {
  const group = new THREE.Group();
  ctx.world.add(group);
  const presence = new Presence(group);
  let sizeIdx = 0;
  let stereoMode = 0;
  let lights = true; // lights dimmed?
  let open = false;
  let fade = 0;

  const uniforms = {
    uTime: { value: 0 }, uVideo: { value: null }, uHasVideo: { value: 0 }, uFade: { value: 0 }, uAspect: { value: 16 / 9 },
    uEye: ctx.stereoEye || { value: 0 }, uStereo: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, transparent: true,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: SCREEN_FRAG,
  });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 32, 1), mat);
  group.add(screen);
  ctx.gaze.add(screen, { noSnap: true, dwell: false, onSelect: () => togglePlay() });

  // ---- the playlist ----
  let local3d = [];      // laptop movies3d/ library (streamed over Wi-Fi/USB)
  let nature = [];       // [{ id, name, file, author, license, source }]
  let natureLoaded = false;
  const loadNature = () => Promise.all([
    fetch('/movies3d/list').then((r) => (r.ok ? r.json() : [])).catch(() => []),
    natureLoaded ? Promise.resolve(nature) : fetch('media/nature/playlist.json').then((r) => (r.ok ? r.json() : [])).catch(() => []),
  ]).then(([loc, nat]) => {
    local3d = Array.isArray(loc) ? loc : [];
    nature = Array.isArray(nat) ? nat : [];
    natureLoaded = true;
  });
  const playlist = () => (ctx.video ? [{ id: 'user', name: ctx.videoName || 'Your video', user: true }] : []).concat(local3d, nature);
  let index = 0;
  let current = null;    // the playlist entry on screen

  // One <video> for the films (the picked video has its own element, made on the start screen).
  const film = document.createElement('video');
  film.playsInline = true;
  film.setAttribute('playsinline', '');
  film.setAttribute('webkit-playsinline', '');
  film.preload = 'auto';
  film.addEventListener('ended', () => { if (open) step(1); });
  film.addEventListener('loadedmetadata', () => { if (film.videoWidth) uniforms.uAspect.value = film.videoWidth / film.videoHeight; });
  film.addEventListener('error', () => { if (open && current && !current.user) { ctx.toast(`Couldn't play ${current.name}`, 1800); setTimeout(() => open && step(1), 800); } });
  const userEnded = () => { if (open && current && current.user) step(1); };

  const textures = new Map(); // video element → VideoTexture
  const el = () => (current && current.user ? ctx.video : film);
  function texFor(v) {
    let t = textures.get(v);
    if (!t) {
      t = new THREE.VideoTexture(v);
      t.colorSpace = THREE.NoColorSpace;
      t.minFilter = THREE.LinearFilter;
      t.generateMipmaps = false;
      textures.set(v, t);
    }
    return t;
  }

  const spatialAttached = new WeakSet();
  let cinemaBus = null;
  function attachSpatialAudio(v) {
    if (!v || spatialAttached.has(v)) return;
    const ac = ctx.sound.unlock();
    if (!ac || !ac.createMediaElementSource) return;
    try {
      if (!cinemaBus) cinemaBus = ctx.sound.createSpatialBus ? ctx.sound.createSpatialBus(group) : ctx.sound.bus;
      const src = ac.createMediaElementSource(v);
      src.connect(cinemaBus);
      spatialAttached.add(v);
    } catch (_) {}
  }

  function play(v) {
    attachSpatialAudio(v);
    v.muted = false;
    v.play().catch(() => {
      // iOS: sound needs a tap first. Start muted; the next tap anywhere unmutes it.
      v.muted = true;
      v.play().catch(() => {});
      ctx.toast('Tap once for sound', 1800);
    });
  }

  function select(i) {
    const list = playlist();
    if (!list.length) { uniforms.uHasVideo.value = 0; current = null; bar.redraw(); return; }
    index = (i + list.length) % list.length;
    const prev = el();
    current = list[index];
    const v = el();
    if (prev && prev !== v) prev.pause();
    if (current.user) {
      v.loop = false;
      v.removeEventListener('ended', userEnded);
      v.addEventListener('ended', userEnded);
      v.currentTime = 0;
      const syncAspect = () => { if (current && current.user && v.videoWidth) uniforms.uAspect.value = v.videoWidth / v.videoHeight; };
      if (v.videoWidth) syncAspect();
      else v.addEventListener('loadedmetadata', syncAspect, { once: true });
    } else {
      film.src = current.file;
      film.load();
    }
    if (typeof current.stereo === 'number') {
      stereoMode = current.stereo;
      uniforms.uStereo.value = stereoMode;
    }
    uniforms.uVideo.value = texFor(v);
    uniforms.uHasVideo.value = 1;
    play(v);
    bar.redraw();
    playBtn.userData.redraw();
    stereoBtn.userData.redraw();
  }
  function step(d) {
    if (!playlist().length) return null;
    select(index + d);
    ctx.sound.tick();
    return current && current.name;
  }

  // ---- merged control bar (mounted directly below the video screen inside `group`) ----
  const bar = makeWindow(ctx, {
    w: 1.04, h: 0.16,
    dragTarget: group,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      const list = playlist();
      const title = current ? current.name : natureLoaded && !nature.length && !local3d.length && !ctx.video ? 'No films found' : 'Loading…';
      c.fillStyle = '#fff';
      c.textBaseline = 'middle';
      c.font = font(700, fitText(c, title, 700, 2.4 * u, W * 0.42));
      c.fillText(title, 3.5 * u, H * 0.34);
      const sub = !current ? '3D & Nature films' : current.user ? 'Your video'
        : `${current.author} · ${current.license}`;
      c.fillStyle = 'rgba(255,255,255,0.55)';
      c.font = font(500, fitText(c, sub, 500, 1.5 * u, W * 0.42));
      c.fillText(sub, 3.5 * u, H * 0.62);
      if (list.length > 1) {
        c.fillStyle = 'rgba(255,255,255,0.35)';
        c.font = font(600, 1.3 * u);
        c.fillText(`${index + 1} / ${list.length}`, 3.5 * u, H * 0.84);
      }
    },
  });
  group.add(bar.group);
  registerCurvedPanel(group, { meshes: [screen], childGroups: [], radiusScale: 1.35 });

  const importBtn = iconButton(ctx, { size: 0.056, icon: 'plus', color: '#30d158', onSelect: () => { if (ctx.importMobileVideo) ctx.importMobileVideo(); } });
  const prevBtn = iconButton(ctx, { size: 0.054, icon: 'back', onSelect: () => step(-1) });
  const playBtn = iconButton(ctx, { size: 0.062, icon: 'playpause', onSelect: () => togglePlay() });
  const nextBtn = iconButton(ctx, { size: 0.054, icon: 'back', onSelect: () => step(1) });
  nextBtn.rotation.z = Math.PI;
  const lightBtn = iconButton(ctx, { size: 0.054, icon: 'bulb', onSelect: () => { lights = !lights; ctx.toast(lights ? 'Lights dimmed' : 'Lights up'); } });
  const stereoBtn = pillButton(ctx, {
    w: 0.125, h: 0.055, label: () => `🕶️ ${STEREO_MODES[stereoMode]}`,
    active: () => stereoMode > 0, accent: '#5fd8ff',
    onSelect: () => {
      stereoMode = (stereoMode + 1) % STEREO_MODES.length;
      uniforms.uStereo.value = stereoMode;
      stereoBtn.userData.redraw();
      ctx.toast(`🕶️ Cinema Mode: ${STEREO_MODES[stereoMode]}`, 1500);
    },
  });
  const sizeBtn = pillButton(ctx, { w: 0.112, h: 0.055, label: () => SIZES[sizeIdx].name, onSelect: () => { sizeIdx = (sizeIdx + 1) % SIZES.length; buildScreen(); sizeBtn.userData.redraw(); } });
  importBtn.position.set(-0.045, 0, 0);
  prevBtn.position.set(0.020, 0, 0);
  playBtn.position.set(0.085, 0, 0);
  nextBtn.position.set(0.150, 0, 0);
  lightBtn.position.set(0.212, 0, 0);
  stereoBtn.position.set(0.312, 0, 0);
  sizeBtn.position.set(0.440, 0, 0);
  bar.content.add(importBtn, prevBtn, playBtn, nextBtn, lightBtn, stereoBtn, sizeBtn);

  function buildScreen() {
    const s = SIZES[sizeIdx];
    const h = s.w * 9 / 16;
    screen.geometry.dispose();
    screen.geometry = new THREE.PlaneGeometry(s.w, h, 32, 1);
    const barScale = Math.max(1, s.w / 1.85);
    bar.group.scale.setScalar(barScale);
    bar.group.position.set(0, -h / 2 - 0.11 * barScale - 0.04, 0.04);
    if (group.userData.refreshCurve) group.userData.refreshCurve();
  }
  buildScreen();

  function togglePlay() {
    const v = el();
    if (!current || !v) return;
    if (v.paused) play(v); else v.pause();
  }

  const api = {
    group,
    get isOpen() { return open; },
    get current() { return current; },
    get media() { return el(); },
    open() {
      if (!open) placeInFront(ctx, group, SIZES[sizeIdx].d, { y: 0.06 });
      buildScreen();
      open = true;
      lights = true;
      presence.show();
      ctx.sound.whoosh();
      bar.redraw();
      // resume where you were; the picked video comes first when there is one
      const resume = current && playlist().some((x) => x.id === current.id);
      loadNature().then(() => {
        if (!open) return;
        if (resume) { uniforms.uHasVideo.value = 1; play(el()); bar.redraw(); } else select(0);
      });
    },
    close() {
      open = false;
      presence.hide();
      const v = el();
      if (v) v.pause();
    },
    next: () => step(1),
    previous: () => step(-1),
    playImported() {
      if (!ctx.video) return;
      select(0);
      ctx.toast(`🎬 Playing: ${ctx.videoName || 'Your video'}`, 2200);
    },
    // called on any tap: lets iOS start sound after the first tap
    unlockSound() { const v = el(); if (open && v && v.muted) { v.muted = false; v.play().catch(() => {}); } },
    update(t, dt) {
      presence.update(dt);
      fade += ((open ? 1 : 0) - fade) * Math.min(1, dt * 3);
      if (!open && fade < 0.01) fade = 0;
      uniforms.uFade.value = fade;
      uniforms.uTime.value = t;
      ctx.setDim(open && lights ? 0.8 * fade : 0, 'cinema');
    },
  };
  return api;
}
