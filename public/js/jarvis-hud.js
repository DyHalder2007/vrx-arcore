// JARVIS's two faces:
//  · NotifyView: "Hey Jarvis" anywhere: a slim holographic bar slides in at the top of your view
//    with what he heard / is doing, and his answer underneath. Pinch or tap it to open the HUD frame.
//  · The HUD itself (JARVIS mode) is the visor frame in hud-frame.js.
// All artwork is from assets/hud (generated with Codex) on black, drawn with additive blending.
import * as THREE from 'three';
import { canvasPlane, Presence, damp, clamp, TEX, setGroupOpacity } from './ui.js';
import { drawIcon } from './icons.js';

export const CYAN = '#7ff3ff';
export const AMBER = '#ffb340';
const GREEN = '#3ee39a';
export const orb = (w, px) => `${w} ${Math.round(px)}px Orbitron, "SF Mono", ui-monospace, monospace`;
export const raj = (w, px) => `${w} ${Math.round(px)}px Rajdhani, -apple-system, "Segoe UI", sans-serif`;

// ---------------------------------------------------------------------------
// shared bits
// ---------------------------------------------------------------------------
const loader = new THREE.TextureLoader();
const texCache = {};
export function art(name, w, h, order = 9992) {
  if (!texCache[name]) {
    const tex = loader.load(new URL(`../assets/hud/${name}.jpg`, import.meta.url).href, undefined, undefined, () => {});
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = TEX.aniso;
    texCache[name] = tex;
  }
  const mat = new THREE.MeshBasicMaterial({
    map: texCache[name], transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.renderOrder = order;
  return m;
}

export function textPlane(w, h, ppm = 1000) {
  const m = canvasPlane(w, h, null, { ppm });
  m.material.depthTest = false;
  m.renderOrder = 9995;
  return m;
}

export function spaced(c, text, x, y, spacing, align = 'left') {
  const chars = [...text];
  const widths = chars.map((ch) => c.measureText(ch).width);
  const total = widths.reduce((s, v) => s + v, 0) + spacing * Math.max(0, chars.length - 1);
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  const prev = c.textAlign;
  c.textAlign = 'left';
  chars.forEach((ch, i) => { c.fillText(ch, cx, y); cx += widths[i] + spacing; });
  c.textAlign = prev;
  return total;
}

export function wrap(c, text, maxW) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (c.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

function fit(c, text, maxW, fromStart = false) {
  let t = String(text || '');
  if (c.measureText(t).width <= maxW) return t;
  while (t.length > 2 && c.measureText(`…${t}`).width > maxW) t = fromStart ? t.slice(1) : t.slice(0, -1);
  return fromStart ? `…${t}` : `${t}…`;
}

let fontsLoading = null;
export function loadFonts() {
  if (fontsLoading) return fontsLoading;
  if (typeof FontFace === 'undefined') return (fontsLoading = Promise.resolve());
  const base = new URL('../vendor/fonts/', import.meta.url).href;
  const faces = [
    new FontFace('Orbitron', `url(${base}Orbitron.ttf)`, { weight: '400 900' }),
    new FontFace('Rajdhani', `url(${base}Rajdhani-Medium.ttf)`, { weight: '500' }),
    new FontFace('Rajdhani', `url(${base}Rajdhani-SemiBold.ttf)`, { weight: '600' }),
  ];
  fontsLoading = Promise.all(faces.map((f) => f.load().then((ff) => document.fonts.add(ff)).catch(() => {})));
  return fontsLoading;
}

function glow(c, color, blur) { c.shadowColor = color; c.shadowBlur = blur; }

// A small animated "working" spinner (three arcs).
function spinner(c, x, y, r, t, color = CYAN) {
  c.save();
  c.strokeStyle = color;
  c.lineWidth = r * 0.22;
  c.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const a = t * 5 + i * (Math.PI * 2 / 3);
    c.globalAlpha = 0.45 + 0.55 * (i === 0 ? 1 : 0.5);
    c.beginPath();
    c.arc(x, y, r, a, a + 1.2);
    c.stroke();
  }
  c.restore();
}

// Voice waveform: a row of thin bars that dance with JARVIS's voice / yours.
function waveMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uLevel: { value: 0 }, uOpacity: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      uniform float uTime, uLevel, uOpacity; varying vec2 vUv;
      float hash(float n){ return fract(sin(n) * 43758.5453); }
      void main(){
        float n = 120.0;
        float id = floor(vUv.x * n);
        float f = fract(vUv.x * n);
        float env = pow(sin(3.14159 * vUv.x), 1.6);
        float wob = 0.5 + 0.5 * sin(uTime * 7.0 + id * 0.45) * sin(uTime * 3.1 - id * 0.21);
        float h = (0.03 + uLevel * (0.25 + 0.75 * hash(id + floor(uTime * 16.0) * 3.7)) * wob) * env * 0.5;
        float y = abs(vUv.y - 0.5);
        float bar = step(0.35, f) * step(f, 0.65) * step(y, h);
        float dotted = step(y, 0.006) * step(0.5, fract(vUv.x * 240.0)) * 0.5;
        vec3 cy = vec3(0.45, 0.92, 1.0);
        float a = max(bar * (0.55 + 0.45 * smoothstep(0.0, 0.25, h)), dotted);
        gl_FragColor = vec4(cy * a, a * uOpacity);
      }`,
  });
}

// Scan sweep over the dashboard.
function sweepMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    uniforms: { uScan: { value: 0 }, uOpacity: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      uniform float uScan, uOpacity; varying vec2 vUv;
      void main(){
        float y = 1.0 - uScan;
        float line = smoothstep(0.005, 0.0, abs(vUv.y - y));
        float trail = smoothstep(0.0, 0.2, vUv.y - y) * smoothstep(0.2, 0.0, vUv.y - y);
        vec2 g = abs(fract(vUv * vec2(64.0, 36.0)) - 0.5);
        float grid = (step(0.475, g.x) + step(0.475, g.y)) * step(y, vUv.y) * step(vUv.y, y + 0.2);
        float edge = smoothstep(0.0, 0.1, vUv.x) * smoothstep(1.0, 0.9, vUv.x);
        float c = (line * 0.9 + trail * 0.12 + grid * trail * 0.5) * edge;
        gl_FragColor = vec4(vec3(0.5, 0.95, 1.0) * c, c * uOpacity);
      }`,
  });
}

// What JARVIS is doing, as {icon, label, text} for the notification line.
function statusLine(j) {
  const n = j.activeNotice();
  switch (j.state) {
    case 'listening': return { icon: 'mic', label: 'Listening', text: j.heard || '…', tail: true };
    case 'thinking': return { icon: 'spin', label: 'Processing', text: j.heard, tail: true };
    case 'scanning': return { icon: 'camera', label: 'Scanning', text: 'Analysing your surroundings' };
    default:
      if (n) return { icon: n.icon || 'bell', label: n.label, text: n.text };
      if (j.running().length) return { icon: 'spin', label: 'Working on', text: j.running().map((t) => t.label).join(', ') };
      return { icon: 'jarvis', label: 'JARVIS', text: j.heard || (j.wake ? 'Say "Hey Jarvis"' : 'Standing by') };
  }
}

// ---------------------------------------------------------------------------
// The slide-in notification
// ---------------------------------------------------------------------------
export class NotifyView {
  constructor(j) {
    this.j = j;
    const ctx = j.ctx;
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.visible = false;
    ctx.scene.add(this.group);
    this.inner = new THREE.Group();
    this.group.add(this.inner);
    this.Y = 0.33;
    this.inner.position.set(0, this.Y, -1.2);

    // notify-bar.jpg: capsule spans x 0.20 … 0.80, divider at 0.295, height 0.355 … 0.62
    const W = 1.36;
    const H = W / 4;
    this.bar = art('notify-bar', W, H, 9993);
    this.inner.add(this.bar);
    this.icon = textPlane(0.075, 0.075);
    this.icon.position.set((0.246 - 0.5) * W, 0, 0.002);
    this.line = textPlane((0.78 - 0.31) * W, 0.08);
    this.line.position.set(((0.31 + 0.78) / 2 - 0.5) * W, 0, 0.002);
    this.info = textPlane(0.95, 0.2);
    this.info.position.set(0, -0.155, 0.002);
    this.inner.add(this.icon, this.line, this.info);
    // pinch / tap the bar to open the full dashboard
    for (const m of [this.line, this.icon]) {
      ctx.gaze.add(m, { onSelect: () => j.openDashboard(), dwell: false, noSnap: true });
    }

    this.open = false;
    this.v = 0;
    this.q = new THREE.Quaternion();
    this.lastIconT = 0;
    this.lastKey = '';
  }

  show() {
    if (!this.open) {
      this.open = true;
      this.group.visible = true;
      if (this.v < 0.05) this.q.copy(this.ctx.camera.quaternion);
      this.draw();
    }
  }

  hide() { this.open = false; }

  draw() {
    const j = this.j;
    const st = statusLine(j);
    this.st = st;
    this.drawIcon(st.icon, 0);
    this.line.userData.redraw((c, W, H) => {
      c.textBaseline = 'middle';
      glow(c, 'rgba(127,243,255,0.75)', H * 0.12);
      c.fillStyle = '#ffffff';
      c.font = raj(600, H * 0.56);
      const label = `${st.label}${st.text ? ':' : ''}`;
      const lw = c.measureText(label).width;
      c.fillText(label, 0, H * 0.54);
      c.fillStyle = 'rgba(220,250,255,0.92)';
      c.font = raj(500, H * 0.56);
      c.fillText(fit(c, st.text, W - lw - H * 0.3, st.tail), lw + H * 0.22, H * 0.54);
    });
    const reply = j.replyShown();
    const items = j.items || [];
    const detail = j.detail || '';
    this.info.userData.redraw((c, W, H) => {
      c.textAlign = 'center';
      c.textBaseline = 'top';
      glow(c, 'rgba(0,12,20,0.95)', H * 0.06);
      let y = H * 0.02;
      if (reply) {
        c.fillStyle = '#ffffff';
        c.font = raj(600, H * 0.19);
        for (const l of wrap(c, reply, W * 0.94).slice(0, 3)) { c.fillText(l, W / 2, y); y += H * 0.23; }
      } else if (detail) {
        c.fillStyle = 'rgba(230,250,255,0.9)';
        c.font = raj(500, H * 0.17);
        for (const l of wrap(c, detail, W * 0.94).slice(0, 3)) { c.fillText(l, W / 2, y); y += H * 0.21; }
      }
      if (items.length && y < H * 0.75) {
        c.textAlign = 'left';
        c.font = raj(600, H * 0.15);
        items.slice(0, Math.floor((H - y) / (H * 0.18))).forEach((it, i) => {
          c.fillStyle = AMBER;
          c.fillText(String(i + 1).padStart(2, '0'), W * 0.12, y);
          c.fillStyle = CYAN;
          c.fillText(String(it.label || '').toUpperCase().slice(0, 20), W * 0.18, y);
          c.fillStyle = 'rgba(230,250,255,0.85)';
          c.fillText(fit(c, it.note, W * 0.42), W * 0.46, y);
          y += H * 0.18;
        });
      }
    });
  }

  drawIcon(name, t) {
    this.icon.userData.redraw((c, W, H) => {
      glow(c, 'rgba(127,243,255,0.8)', W * 0.08);
      if (name === 'spin') spinner(c, W / 2, H / 2, W * 0.24, t);
      else drawIcon(c, name, W / 2, H / 2, W * 0.62, { color: name === 'mic' ? AMBER : CYAN, weight: 1.6 });
    });
  }

  update(t, dt) {
    const want = this.open ? 1 : 0;
    if (this.v === want && !this.open) return;
    const nv = Math.abs(want - this.v) < 0.004 ? want : damp(this.v, want, 7, dt);
    if (nv !== this.v) {
      this.v = nv;
      setGroupOpacity(this.group, nv);
      const e = 1 - (1 - nv) ** 3;
      this.inner.position.y = this.Y + (1 - e) * 0.14; // slides down into view
    }
    this.group.visible = this.v > 0.003;
    if (!this.group.visible) return;
    // sits at the top of your view and follows your head smoothly
    this.q.slerp(this.ctx.camera.quaternion, Math.min(1, dt * 6));
    this.group.quaternion.copy(this.q);
    this.group.position.copy(this.ctx.camera.position);
    if (this.st && (this.st.icon === 'spin' || this.st.icon === 'mic') && t - this.lastIconT > 0.08) {
      this.lastIconT = t;
      if (this.st.icon === 'spin') this.drawIcon('spin', t);
      else this.icon.scale.setScalar(1 + 0.12 * this.j.level);
    }
  }
}
