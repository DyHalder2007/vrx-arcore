// HUD frame: a helmet-visor frame around your whole view (art made with Codex, assets/hud/frame-*.jpg,
// black = transparent). Only a frame: the centre stays clear. Live text is drawn on top of it:
//  · JARVIS mode: compass (where your head points), time, battery, weather; JARVIS's words as a subtitle.
//  · Game mode (Repulsor Strike): compass + suit status from the game (shield, wave, score…), nothing
//    real-time from outside (no clock, weather, notifications).
// "Open the HUD" / "close the HUD" (JARVIS) fade it in and out. Two styles: 'red' (red + cyan) and 'blue'.
import * as THREE from 'three';
import { canvasPlane, damp } from './ui.js';
import { loadFonts } from './jarvis-hud.js';

const ORB = (w, px) => `${w} ${Math.round(px)}px Orbitron, "SF Mono", ui-monospace, monospace`;
const RAJ = (w, px) => `${w} ${Math.round(px)}px Rajdhani, -apple-system, "Segoe UI", sans-serif`;
const STYLES = {
  red: { art: 'frame-redblue', title: '#ff6a5a', text: '#e8fbff', accent: '#7ff3ff', dim: 'rgba(255,120,100,0.75)', glow: 'rgba(255,80,60,0.8)' },
  blue: { art: 'frame-blue', title: '#7ff3ff', text: '#e8fbff', accent: '#7ff3ff', dim: 'rgba(127,243,255,0.7)', glow: 'rgba(127,243,255,0.8)' },
};
const COMPASS = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
const WEATHER = (c) => (c == null ? '' : c === 0 ? 'Clear' : c <= 3 ? 'Cloudy' : c <= 48 ? 'Fog' : c <= 67 ? 'Rain' : c <= 77 ? 'Snow' : c <= 82 ? 'Showers' : 'Storm');

// Layout, in fractions of the frame (x from the left, y from the top), measured on the Codex art:
// the status rows sit on the divider lines of the panel beside the suit, the readout on the panel
// beside the globe, the gauge text inside the round segmented gauge.
export const LAYOUT = {
  compass: { x: 0.5, y: 0.112, w: 0.36, h: 0.045 },
  subtitle: { x: 0.5, y: 0.775, w: 0.56, h: 0.09 },
  red: { title: [0.03, 0.14], rows: [0.262, 0.311, 0.361, 0.41, 0.457], rowX: [0.185, 0.256], read: [0.5, 0.541, 0.583], readX: [0.665, 0.775], gauge: [0.115, 0.66], time: 0.85 },
  blue: { title: [0.03, 0.14], rows: [0.28, 0.328, 0.376, 0.425, 0.472], rowX: [0.178, 0.243], read: [0.512, 0.552, 0.592], readX: [0.668, 0.78], gauge: [0.12, 0.665], time: 0.85 },
};

const loader = new THREE.TextureLoader();
const artCache = {};
function frameArt(name) {
  if (!artCache[name]) {
    const t = loader.load(new URL(`../assets/hud/${name}.jpg`, import.meta.url).href, undefined, undefined, () => {});
    t.colorSpace = THREE.SRGBColorSpace;
    artCache[name] = t;
  }
  return artCache[name];
}
function overlay(plane, order) {
  plane.material.depthTest = false;
  plane.material.depthWrite = false;
  plane.renderOrder = order;
  plane.frustumCulled = false;
  return plane;
}

export class HudFrame {
  // mode: 'jarvis' | 'game'. For JARVIS pass `jarvis`; for the game call setStatus().
  constructor(ctx, { mode = 'jarvis', jarvis = null, style = null, dist = 1.0 } = {}) {
    this.ctx = ctx;
    this.mode = mode;
    this.j = jarvis;
    this.style = style || ctx.settings.hudStyle || 'red';
    this.dist = dist;
    this.open = false;
    this.v = 0;
    this.status = {};       // game mode: { shield, wave, score, combo, hostiles, best }
    this.data = null;       // JARVIS mode: /jarvis/dash (weather)
    this.lastYaw = -999;
    this.dirtyInfo = true;
    this.dirtySub = true;

    this.group = new THREE.Group();     // scaled to fill the eye's view; children use -0.5…0.5
    this.group.visible = false;
    this.group.position.z = -dist;
    ctx.camera.add(this.group);
    this.art = overlay(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      map: frameArt(STYLES[this.style].art), transparent: true, blending: THREE.AdditiveBlending, toneMapped: false, opacity: 0,
    })), 9980);
    this.group.add(this.art);
    this.info = overlay(canvasPlane(1, 1, null, { ppm: 1300 }), 9982);
    this.compass = overlay(canvasPlane(LAYOUT.compass.w, LAYOUT.compass.h, null, { ppm: 2600 }), 9983);
    this.compass.position.set(LAYOUT.compass.x - 0.5, 0.5 - LAYOUT.compass.y, 0.001);
    this.sub = overlay(canvasPlane(LAYOUT.subtitle.w, LAYOUT.subtitle.h, null, { ppm: 2200 }), 9984);
    this.sub.position.set(LAYOUT.subtitle.x - 0.5, 0.5 - LAYOUT.subtitle.y, 0.001);
    this.group.add(this.info, this.compass, this.sub);
    this.mats = [this.art.material, this.info.material, this.compass.material, this.sub.material];
    for (const m of this.mats) m.opacity = 0;
    loadFonts().then(() => { this.dirtyInfo = this.dirtySub = true; this.lastYaw = -999; });
  }

  get isOpen() { return this.open; }
  show() {
    if (this.open) return;
    const want = this.ctx.settings.hudStyle;
    if (want && want !== this.style) this.setStyle(want); // the colour you picked for the JARVIS HUD
    this.open = true;
    this.group.visible = true;
    this.dirtyInfo = this.dirtySub = true;
    this.lastYaw = -999;
    if (this.mode === 'jarvis') this.poll();
    this.ctx.sound.whoosh();
  }
  hide() { this.open = false; }
  setStyle(style) {
    if (!STYLES[style]) return;
    this.style = style;
    this.art.material.map = frameArt(STYLES[style].art);
    this.art.material.needsUpdate = true;
    this.dirtyInfo = this.dirtySub = true;
    this.lastYaw = -999;
  }
  setStatus(s) {
    const key = JSON.stringify(s);
    if (key !== this.statusKey) { this.statusKey = key; this.status = s; this.dirtyInfo = true; }
  }
  // JARVIS calls these when something changes (words, state, notices)
  draw() { this.dirtySub = true; }
  drawAll() { this.dirtyInfo = this.dirtySub = true; }

  poll() {
    this.lastPoll = performance.now();
    fetch('/jarvis/dash').then((r) => r.json()).then((d) => { this.data = d; this.dirtyInfo = true; }).catch(() => {});
    if (navigator.getBattery && !this.battery) navigator.getBattery().then((b) => { this.battery = b; this.dirtyInfo = true; }).catch(() => {});
  }

  // ---- drawing ----
  drawCompass(yaw) {
    const S = STYLES[this.style];
    this.compass.userData.redraw((c, W, H) => {
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.shadowColor = S.glow;
      c.shadowBlur = H * 0.15;
      const span = 100;
      for (let d = Math.ceil((yaw - span / 2) / 15) * 15; d <= yaw + span / 2; d += 15) {
        const x = W / 2 + ((d - yaw) / span) * W;
        const fade = 1 - Math.abs(x - W / 2) / (W / 2);
        const n = ((d % 360) + 360) % 360;
        c.globalAlpha = 0.2 + 0.8 * fade;
        c.fillStyle = n === 0 ? S.title : S.text;
        if (COMPASS[n]) { c.font = ORB(600, H * 0.42); c.fillText(COMPASS[n], x, H * 0.45); } else { c.font = RAJ(600, H * 0.3); c.fillText(String(n), x, H * 0.48); }
      }
      c.globalAlpha = 1;
    });
  }


  drawInfo() {
    const S = STYLES[this.style];
    const P = LAYOUT[this.style];
    const game = this.mode === 'game';
    this.info.userData.redraw((c, W, H) => {
      c.shadowColor = S.glow;
      c.shadowBlur = H * 0.005;
      c.textBaseline = 'alphabetic';
      // title, top-left above the suit
      c.textAlign = 'left';
      c.fillStyle = S.title;
      c.font = ORB(700, H * 0.026);
      c.fillText('MARK L', P.title[0] * W, P.title[1] * H);
      c.fillStyle = S.dim;
      c.font = RAJ(600, H * 0.016);
      c.fillText(game ? 'COMBAT MODE' : 'SYSTEM ONLINE', P.title[0] * W, (P.title[1] + 0.024) * H);
      // suit status: one row on each divider line
      let rows;
      let gauge;
      if (game) {
        const s = this.status;
        const sh = Math.max(0, Math.round(s.shield ?? 100));
        rows = [['SHIELD', `${sh}%`, sh < 30 ? '#ff5a4a' : null], ['WAVE', String(s.wave || 0)], ['SCORE', String(s.score || 0)], ['COMBO', `x${s.combo || 1}`], ['HOSTILE', String(s.hostiles ?? 0)]];
        gauge = [`${sh}`, 'SHIELD'];
      } else {
        const b = this.battery;
        const pw = b ? Math.round(b.level * 100) : 100;
        const stats = this.ctx.stats();
        rows = [['POWER', `${pw}%`], ['REACTOR', '100%'], ['SYSTEMS', `${stats.fps || 60}FPS`], ['TRACK', this.ctx.hands && this.ctx.hands.active ? 'HANDS' : 'HEAD'], ['VIEW', this.ctx.immersion.target > 0 ? 'WORLD' : 'ROOM']];
        gauge = [`${pw}`, 'POWER'];
      }
      const [x0, x1] = P.rowX;
      // the panel is narrow in each eye: small label on top, value under it, both above the line
      rows.forEach(([k, v, col], i) => {
        const y = P.rows[i] * H;
        const x = (x0 + 0.006) * W;
        c.textAlign = 'left';
        c.fillStyle = S.dim;
        c.font = RAJ(600, H * 0.0125);
        c.fillText(k, x, y - H * 0.025);
        c.fillStyle = col || S.text;
        let fs = H * 0.016;
        c.font = ORB(600, fs);
        while (c.measureText(v).width > (x1 - x0 - 0.008) * W && fs > 6) { fs -= 1; c.font = ORB(600, fs); }
        c.fillText(v, x, y - H * 0.007);
      });
      // the round gauge
      c.textAlign = 'center';
      c.fillStyle = S.text;
      c.font = ORB(700, H * 0.03);
      c.fillText(gauge[0], P.gauge[0] * W, (P.gauge[1] + 0.008) * H);
      c.fillStyle = S.dim;
      c.font = RAJ(600, H * 0.013);
      c.fillText(gauge[1], P.gauge[0] * W, (P.gauge[1] + 0.03) * H);
      // the readout beside the globe
      let lines;
      if (game) {
        lines = [['BEST', String(this.status.best || 0)], ['ARENA', String(this.status.arena || 'Room').toUpperCase()], ['STATUS', this.status.state === 'play' ? 'ENGAGED' : 'STANDBY']];
      } else {
        const w = this.data && this.data.weather;
        lines = [['LOCATION', w ? `${w.city.toUpperCase()}, IN` : '—'], ['TEMP', w ? `${w.temp}°C ${WEATHER(w.code).toUpperCase()}` : '—'], ['HUM', w && w.humidity != null ? `${w.humidity}%` : '—']];
      }
      const [r0, r1] = P.readX;
      lines.forEach(([k, v], i) => {
        const y = P.read[i] * H;
        const x = (r0 + 0.012) * W;
        c.textAlign = 'left';
        c.fillStyle = S.dim;
        c.font = RAJ(600, H * 0.012);
        c.fillText(k, x, y - H * 0.022);
        c.fillStyle = S.text;
        let fs = H * 0.015;
        c.font = ORB(600, fs);
        while (c.measureText(v).width > (r1 - r0 - 0.016) * W && fs > 6) { fs -= 1; c.font = ORB(600, fs); }
        c.fillText(v, x, y - H * 0.006);
      });
      // time (JARVIS mode only: the game shows nothing real-time)
      if (!game) {
        c.textAlign = 'center';
        c.fillStyle = S.text;
        c.font = ORB(600, H * 0.02);
        c.fillText(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), 0.5 * W, P.time * H);
      }
    });
  }

  drawSub() {
    const S = STYLES[this.style];
    const j = this.j;
    this.sub.userData.redraw((c, W, H) => {
      if (this.mode !== 'jarvis' || !j) return;
      const label = { idle: '', listening: 'LISTENING', thinking: 'PROCESSING', speaking: 'JARVIS', scanning: 'SCANNING' }[j.state] || '';
      const notice = j.activeNotice && j.activeNotice();
      const text = j.state === 'listening' ? (j.heard || '…') : j.replyShown() || (notice ? notice.text : '');
      if (!text && !label) return;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.shadowColor = S.glow;
      c.shadowBlur = H * 0.08;
      c.fillStyle = j.state === 'listening' || j.state === 'scanning' ? '#ffb340' : S.title;
      c.font = ORB(700, H * 0.17);
      if (label) c.fillText(label, W / 2, H * 0.16);
      c.fillStyle = S.text;
      c.font = RAJ(600, H * 0.24);
      // last two lines of the words, so long replies scroll
      const words = String(text).split(/\s+/);
      const lines = [];
      let cur = '';
      for (const w of words) { const t = cur ? `${cur} ${w}` : w; if (c.measureText(t).width > W * 0.96 && cur) { lines.push(cur); cur = w; } else cur = t; }
      if (cur) lines.push(cur);
      lines.slice(-2).forEach((l, i, a) => c.fillText(l, W / 2, H * (a.length === 1 ? 0.62 : 0.5 + i * 0.3)));
    });
  }

  update(t, dt) {
    this.v = damp(this.v, this.open ? 1 : 0, 6, dt);
    if (!this.open && this.v < 0.01) { this.group.visible = false; return; }
    this.group.visible = true;
    // fill the eye's view (camera fov/aspect can change with the phone and the VR box)
    const halfH = this.dist * Math.tan(THREE.MathUtils.degToRad(this.ctx.camera.fov) / 2);
    const halfW = halfH * (this.ctx.camera.aspect || 1);
    this.group.scale.set(halfW * 2.02, halfH * 2.02, 1);
    const pulse = 0.94 + 0.06 * Math.sin(t * 1.6);
    this.art.material.opacity = this.v * pulse;
    this.info.material.opacity = this.v;
    this.compass.material.opacity = this.v;
    this.sub.material.opacity = this.v;
    if (!this.open) return;
    const f = this.ctx.headingDir();
    const yaw = ((Math.atan2(-f.x, -f.z) * 180) / Math.PI + 360) % 360;
    if (Math.abs(yaw - this.lastYaw) > 0.5) { this.lastYaw = yaw; this.drawCompass(yaw); }
    const sec = Math.floor(Date.now() / 1000);
    if (sec !== this.lastSec) { this.lastSec = sec; if (this.mode === 'jarvis') this.dirtyInfo = true; }
    if (this.dirtyInfo) { this.dirtyInfo = false; this.drawInfo(); }
    if (this.dirtySub) { this.dirtySub = false; this.drawSub(); }
    if (this.mode === 'jarvis' && performance.now() - (this.lastPoll || 0) > 60000) this.poll();
  }
}
