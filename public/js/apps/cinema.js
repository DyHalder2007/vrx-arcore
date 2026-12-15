// Cinema: a huge curved screen in the distance. Lights dim around you while it is open.
// Plays a playlist of real nature films (media/nature, Wikimedia Commons, CC licences), and the
// video picked on the start screen first if there is one. Each film plays into the next.
import * as THREE from 'three';
import { makeWindow, iconButton, pillButton, placeInFront, Presence, font, fitText } from '../ui.js';

const SIZES = [
  { name: 'Medium', r: 6, w: 4.2 },
  { name: 'Large', r: 7, w: 6.4 },
  { name: 'IMAX', r: 7.5, w: 9.6 },
];

const SCREEN_FRAG = /* glsl */`
uniform float uTime; uniform sampler2D uVideo; uniform float uHasVideo; uniform float uFade; uniform float uAspect;
varying vec2 vUv;
void main(){
  vec2 uv = vec2(1.0 - vUv.x, vUv.y);
  vec3 col;
  if (uHasVideo > 0.5) {
    // letterbox: keep the film's own shape on the 16:9 screen
    vec2 q = uv;
    float a = uAspect / (16.0 / 9.0);
    if (a > 1.0) q.y = (uv.y - 0.5) * a + 0.5; else q.x = (uv.x - 0.5) / a + 0.5;
    float inside = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
    col = texture2D(uVideo, clamp(q, 0.0, 1.0)).rgb * inside;
  } else {
    // waiting for the film: a dark screen with a soft breathing glow
    vec2 p = (uv - 0.5) * vec2(16.0 / 9.0, 1.0);
    col = vec3(0.05, 0.07, 0.1) * (1.0 + 0.6 * sin(uTime * 2.0)) * smoothstep(0.9, 0.0, length(p));
  }
  float e = min(min(uv.x, 1.0 - uv.x) * 16.0 / 9.0, min(uv.y, 1.0 - uv.y));
  col *= smoothstep(0.0, 0.012, e);
  gl_FragColor = vec4(col * uFade, 1.0);
}`;

export function createCinema(ctx) {
  const group = new THREE.Group();
  ctx.world.add(group);
  let sizeIdx = 1;
  let lights = true; // lights dimmed?
  let open = false;
  let fade = 0;

  const uniforms = {
    uTime: { value: 0 }, uVideo: { value: null }, uHasVideo: { value: 0 }, uFade: { value: 0 }, uAspect: { value: 16 / 9 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, side: THREE.BackSide,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: SCREEN_FRAG,
  });
  const screen = new THREE.Mesh(new THREE.BufferGeometry(), mat);
  group.add(screen);

  function buildScreen() {
    const s = SIZES[sizeIdx];
    const theta = s.w / s.r;
    const h = s.w * 9 / 16;
    screen.geometry.dispose();
    screen.geometry = new THREE.CylinderGeometry(s.r, s.r, h, 64, 1, true, Math.PI - theta / 2, theta);
    screen.position.y = h * 0.12;
  }
  buildScreen();
  group.visible = false;

  // ---- the playlist ----
  let nature = [];       // [{ id, name, file, author, license, source }]
  let natureLoad = null;
  const loadNature = () => natureLoad || (natureLoad = fetch('media/nature/playlist.json')
    .then((r) => (r.ok ? r.json() : []))
    .then((list) => { nature = Array.isArray(list) ? list : []; })
    .catch(() => { nature = []; }));
  const playlist = () => (ctx.video ? [{ id: 'user', name: ctx.videoName || 'Your video', user: true }] : []).concat(nature);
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

  function play(v) {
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
      if (v.videoWidth) uniforms.uAspect.value = v.videoWidth / v.videoHeight;
    } else {
      film.src = current.file;
      film.load();
    }
    uniforms.uVideo.value = texFor(v);
    uniforms.uHasVideo.value = 1;
    play(v);
    bar.redraw();
    playBtn.userData.redraw();
  }
  function step(d) {
    if (!playlist().length) return null;
    select(index + d);
    ctx.sound.tick();
    return current && current.name;
  }

  // ---- control bar ----
  const bar = makeWindow(ctx, {
    w: 0.74, h: 0.16,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      const list = playlist();
      const title = current ? current.name : natureLoad && !nature.length && !ctx.video ? 'No films found' : 'Loading…';
      c.fillStyle = '#fff';
      c.textBaseline = 'middle';
      c.font = font(700, fitText(c, title, 700, 2.4 * u, W * 0.5));
      c.fillText(title, 3.5 * u, H * 0.34);
      const sub = !current ? 'Nature films' : current.user ? 'Your video'
        : `${current.author} · ${current.license}`;
      c.fillStyle = 'rgba(255,255,255,0.55)';
      c.font = font(500, fitText(c, sub, 500, 1.5 * u, W * 0.5));
      c.fillText(sub, 3.5 * u, H * 0.62);
      if (list.length > 1) {
        c.fillStyle = 'rgba(255,255,255,0.35)';
        c.font = font(600, 1.3 * u);
        c.fillText(`${index + 1} / ${list.length}`, 3.5 * u, H * 0.84);
      }
    },
  });
  ctx.world.add(bar.group);
  const barPresence = new Presence(bar.group);

  const prevBtn = iconButton(ctx, { size: 0.055, icon: 'back', onSelect: () => step(-1) });
  const playBtn = iconButton(ctx, { size: 0.065, icon: 'playpause', onSelect: () => togglePlay() });
  const nextBtn = iconButton(ctx, { size: 0.055, icon: 'back', onSelect: () => step(1) });
  nextBtn.rotation.z = Math.PI;
  const lightBtn = iconButton(ctx, { size: 0.055, icon: 'bulb', onSelect: () => { lights = !lights; ctx.toast(lights ? 'Lights dimmed' : 'Lights up'); } });
  const sizeBtn = pillButton(ctx, { w: 0.12, h: 0.055, label: () => SIZES[sizeIdx].name, onSelect: () => { sizeIdx = (sizeIdx + 1) % SIZES.length; buildScreen(); sizeBtn.userData.redraw(); } });
  prevBtn.position.set(0.035, 0, 0);
  playBtn.position.set(0.1, 0, 0);
  nextBtn.position.set(0.165, 0, 0);
  lightBtn.position.set(0.225, 0, 0);
  sizeBtn.position.set(0.32, 0, 0);
  bar.content.add(prevBtn, playBtn, nextBtn, lightBtn, sizeBtn);

  function togglePlay() {
    const v = el();
    if (!current || !v) return;
    if (v.paused) play(v); else v.pause();
  }

  const api = {
    get isOpen() { return open; },
    get current() { return current; },
    get media() { return el(); },
    open() {
      placeInFront(ctx, group, 0, { y: 0 });
      placeInFront(ctx, bar.group, 1.3, { y: -0.5 });
      bar.group.rotation.x = 0;
      group.visible = true;
      open = true;
      lights = true;
      barPresence.show();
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
      barPresence.hide();
      const v = el();
      if (v) v.pause();
    },
    next: () => step(1),
    previous: () => step(-1),
    // called on any tap: lets iOS start sound after the first tap
    unlockSound() { const v = el(); if (open && v && v.muted) { v.muted = false; v.play().catch(() => {}); } },
    update(t, dt) {
      barPresence.update(dt);
      fade += ((open ? 1 : 0) - fade) * Math.min(1, dt * 3);
      if (!open && fade < 0.01) { fade = 0; group.visible = false; }
      uniforms.uFade.value = fade;
      uniforms.uTime.value = t;
      ctx.setDim(open && lights ? 0.8 * fade : 0, 'cinema');
    },
  };
  return api;
}
