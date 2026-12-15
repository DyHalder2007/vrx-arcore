// Home launcher (grid of app icons) and the Dock (look down to see it).
import * as THREE from 'three';
import {
  canvasPlane, drawGlass, font, fitText, placeInFront, Presence, iconButton, closeButton, setGroupOpacity,
  damp, clamp, D2R,
} from './ui.js';
import { drawIcon } from './icons.js';

// Each app: one flat tint + a white line glyph (icons.js). Nothing else.
export const APPS = [
  { id: 'environments', name: 'Environments', tint: '#2f7cf6' },
  { id: 'cinema', name: 'Cinema', tint: '#f2464f' },
  { id: 'planets', name: 'Planets', tint: '#7d5cf0' },
  { id: 'arc', name: 'ARC', tint: '#0e3550', line: '#7fe0ff' },
  { id: 'showroom', name: 'Showroom', tint: '#1fb88a' },
  { id: 'repulsor', name: 'Repulsor', tint: '#a3162a', line: '#ffd27a' },
  { id: 'boxing', name: 'Boxing', tint: '#5c0d12', line: '#e9c46a' },
  { id: 'walk', name: 'Walk', tint: '#5a3d16', line: '#f3d77a' },
  { id: 'music', name: 'Music', tint: '#f0386b' },
  { id: 'widgets', name: 'Widgets', tint: '#f29a1c' },
  { id: 'display', name: 'Display', tint: '#6e6e78' },
  { id: 'desktop', name: 'PC Screen', tint: '#1d8ff2' },
  { id: 'jarvis', name: 'JARVIS', tint: '#0b2a3a', line: '#7ff3ff' },
];

// Round app icon: soft vertical tint, hairline rim, white glyph.
export function drawAppIcon(c, W, H, app) {
  const R = W / 2 - 3;
  c.beginPath();
  c.arc(W / 2, H / 2, R, 0, Math.PI * 2);
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, shade(app.tint, 0.14));
  g.addColorStop(1, shade(app.tint, -0.12));
  c.fillStyle = g;
  c.fill();
  c.lineWidth = Math.max(1.5, W * 0.01);
  c.strokeStyle = 'rgba(255,255,255,0.28)';
  c.stroke();
  drawIcon(c, app.id, W / 2, H / 2, W * 0.46, { color: app.line || '#fff', weight: 1.7 });
}

// Lighten (k > 0) or darken (k < 0) a #rrggbb colour.
function shade(hexColor, k) {
  const n = parseInt(hexColor.slice(1), 16);
  const ch = (v) => Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k));
  return `rgb(${ch(n >> 16)}, ${ch((n >> 8) & 255)}, ${ch(n & 255)})`;
}

const easeOutBack = (x) => { const c1 = 1.5; const c3 = c1 + 1; return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2; };

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}
const timeStr = (d = new Date()) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function createHome(ctx) {
  const DIST = 1.6;
  const group = new THREE.Group();
  ctx.world.add(group);
  const presence = new Presence(group);

  const header = canvasPlane(0.7, 0.12, null, { ppm: 900 });
  header.position.y = 0.33;
  group.add(header);
  let lastMinute = -1;
  function drawHeader() {
    header.userData.redraw((c, W, H) => {
      c.textAlign = 'center';
      c.fillStyle = '#ffffff';
      c.shadowColor = 'rgba(0,0,0,0.6)';
      c.shadowBlur = H * 0.12;
      c.font = font(300, H * 0.5);
      c.fillText(timeStr(), W / 2, H * 0.5);
      c.font = font(500, H * 0.2);
      c.fillStyle = 'rgba(255,255,255,0.8)';
      c.fillText(`${greeting()} · ${new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}`, W / 2, H * 0.86);
    });
  }

  const icons = [];
  const rows = [APPS.slice(0, 6), APPS.slice(6)];
  rows.forEach((row, r) => {
    row.forEach((app, i) => {
      const x = (i - (row.length - 1) / 2) * 0.22;
      const y = r === 0 ? 0.1 : -0.17;
      const holder = new THREE.Group();
      const a = x / DIST;
      holder.position.set(x, y, DIST * (1 - Math.cos(a)));
      holder.rotation.y = -a;
      group.add(holder);

      const face = canvasPlane(0.15, 0.15, null, { ppm: 1400 });
      face.userData.redraw((c, W, H) => drawAppIcon(c, W, H, app));
      holder.add(face);

      const label = canvasPlane(0.22, 0.035, (c, W, H) => {
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillStyle = '#fff';
        c.shadowColor = 'rgba(0,0,0,0.7)';
        c.shadowBlur = H * 0.25;
        fitText(c, app.name, 600, H * 0.62, W);
        c.fillText(app.name, W / 2, H / 2);
      }, { ppm: 1400 });
      label.position.y = -0.105;
      label.material.color.setScalar(0.78);
      holder.add(label);

      ctx.gaze.add(face, {
        onSelect: () => { close(); ctx.launch(app.id); },
        onHover: (k) => {
          face.scale.setScalar(1 + 0.12 * k);
          face.position.z = 0.04 * k;
          face.material.color.setScalar(1 + 0.25 * k);
          label.material.color.setScalar(0.78 + 0.22 * k);
          label.position.y = -0.105 - 0.01 * k;
        },
      });
      icons.push({ holder, delay: icons.length * 0.045 });
    });
  });

  const closeHome = closeButton(ctx, { size: 0.056, onSelect: () => close() });
  closeHome.position.set(0, -0.34, 0.01);
  group.add(closeHome);

  let t0 = 0;
  function open() {
    placeInFront(ctx, group, DIST, { y: -0.03 });
    drawHeader();
    presence.show();
    t0 = 0;
    for (const ic of icons) ic.holder.scale.setScalar(0.001);
    ctx.sound.whoosh();
  }
  function close() { presence.hide(); }

  return {
    group,
    get isOpen() { return presence.open; },
    open, close,
    toggle() { if (presence.open) close(); else open(); },
    update(t, dt) {
      presence.update(dt);
      if (!presence.open && presence.v === 0) return;
      t0 += dt;
      for (const ic of icons) {
        const k = clamp((t0 - ic.delay) / 0.4, 0, 1);
        ic.holder.scale.setScalar(Math.max(0.001, easeOutBack(k)));
      }
      const m = new Date().getMinutes();
      if (m !== lastMinute) { lastMinute = m; drawHeader(); }
    },
  };
}

// ---------------------------------------------------------------------------
// Dock: appears when you look down. Home, environments, immersion, recenter, exit.
// ---------------------------------------------------------------------------
export function createDock(ctx) {
  const group = new THREE.Group();
  ctx.world.add(group);
  const DIST = 0.85;
  const PITCH = -42 * D2R;

  // Exit needs a second select within 3 s, so a stray glance can't throw you out of VR.
  let exitArmed = 0;
  const exitBtn = { icon: 'exit', accent: '#ff453a', color: () => performance.now() < exitArmed };
  exitBtn.act = () => {
    if (performance.now() < exitArmed) { exitArmed = 0; ctx.exit(); return; }
    exitArmed = performance.now() + 3000;
    ctx.toast('Select again to leave VR', 2600);
    setTimeout(() => { exitArmed = 0; redrawAll(); }, 3050);
  };
  const buttons = [
    { icon: 'home', act: () => ctx.home.toggle() },
    { icon: 'environments', act: () => ctx.launch('environments') },
    { icon: 'minus', act: () => ctx.immersion.step(-1) },
    { icon: 'plus', act: () => ctx.immersion.step(1) },
    { icon: 'hand', act: () => ctx.setHands(!ctx.handsOn()), active: () => ctx.handsOn() },
    { icon: 'follow', act: () => ctx.setFollow(!ctx.follow()), active: () => ctx.follow() },
    { icon: 'desktop', act: () => ctx.launch('desktop') },
    { icon: 'jarvis', act: () => ctx.jarvis && ctx.jarvis.summon(), active: () => !!(ctx.jarvis && ctx.jarvis.micState === 'wake'), accent: '#0b6b80' },
    { icon: 'clear', act: () => ctx.closeAll() },
    { icon: 'recenter', act: () => { ctx.recenter(); } },
    exitBtn,
  ];
  const SP = 0.064;
  const W_DOCK = buttons.length * SP + 0.03;

  const bg = canvasPlane(W_DOCK, 0.088, (c, W, H) => drawGlass(c, W, H, H / 2, { alpha: 0.85 }), { ppm: 900 });
  ctx.gaze.add(bg);
  group.add(bg);

  const status = canvasPlane(W_DOCK, 0.05, null, { ppm: 900 });
  status.position.y = 0.072;
  group.add(status);
  let lastStatus = '';
  function drawStatus() {
    const env = ctx.env.current;
    const imm = Math.round(ctx.immersion.target * 100);
    const live = ctx.liveViewers && ctx.liveViewers() > 0 ? '🔴 LIVE   ·   ' : '';
    const mic = ctx.jarvis ? ctx.jarvis.micState : 'off';
    const micText = { wake: '   ·   “Hey Jarvis” on', live: '   ·   Listening…', blocked: '   ·   Tap to enable mic' }[mic] || '';
    const text = `${live}${timeStr()}   ·   ${imm === 0 ? 'Passthrough' : `${env ? env.name : ''}  ${imm}%`}${micText}`;
    if (text === lastStatus) return;
    lastStatus = text;
    redrawAll();
    status.userData.redraw((c, W, H) => {
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#fff';
      c.shadowColor = 'rgba(0,0,0,0.8)';
      c.shadowBlur = H * 0.2;
      c.font = font(600, H * 0.5);
      c.fillText(text, W / 2, H / 2);
    });
  }

  // Plain glass circles with white line icons; toggles turn blue when on.
  const toggles = [];
  const redrawAll = () => { for (const tb of toggles) tb.userData.redraw(); };
  buttons.forEach((b, i) => {
    const onSelect = () => { b.act(); redrawAll(); };
    const btn = iconButton(ctx, {
      size: 0.056, icon: b.icon, onSelect, accent: b.accent || '#0a84ff',
      active: b.active || (b.color ? () => !!b.color() : null),
    });
    if (b.active || b.color) toggles.push(btn);
    btn.position.set((i - (buttons.length - 1) / 2) * SP, 0, 0.004);
    group.add(btn);
  });

  let vis = 0;
  let shown = false;
  setGroupOpacity(group, 0);
  const _pos = new THREE.Vector3();

  function place() {
    const f = ctx.headingDir();
    const a = Math.atan2(f.x, f.z);
    group.position.set(Math.sin(a) * DIST * Math.cos(PITCH), Math.sin(PITCH) * DIST, Math.cos(a) * DIST * Math.cos(PITCH));
    ctx.world.localToWorld(_pos.copy(group.position));
    group.lookAt(ctx.camera.getWorldPosition(new THREE.Vector3()));
  }

  return {
    update(t, dt) {
      const pitch = ctx.headPitch();
      if (!shown && pitch < -26 * D2R && !ctx.gaze.drag) {
        shown = true;
        place();
        for (const tb of toggles) tb.userData.redraw(); // may have changed by voice / keys
      }
      if (shown && pitch > -14 * D2R) shown = false;
      const nv = damp(vis, shown ? 1 : 0, 10, dt);
      if (Math.abs(nv - vis) > 0.001 || (nv !== vis && nv < 0.002)) {
        vis = nv < 0.002 && !shown ? 0 : nv;
        setGroupOpacity(group, vis);
      }
      if (vis > 0) drawStatus();
    },
  };
}
