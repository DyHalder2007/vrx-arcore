// Home launcher (grid of app icons) and the Dock (look down to see it).
import * as THREE from 'three';
import {
  canvasPlane, drawGlass, roundRect, font, fitText, placeInFront, Presence, makeButton, iconButton, closeButton, setGroupOpacity,
  damp, clamp, D2R,
} from './ui.js';
import { drawIcon } from './icons.js';

// Each app: one flat tint + a white line glyph (icons.js). Settings live in the taskbar.
export const APPS = [
  { id: 'vision', name: 'Look & Ask', tint: '#0a4a6e', line: '#7ef3ff' },
  { id: 'translate', name: 'Translate', tint: '#1b8a5a', line: '#b8ffdf' },
  { id: 'environments', name: 'Environments', tint: '#2f7cf6' },
  { id: 'mindfulness', name: 'Mindfulness', tint: '#0d9488', line: '#99f6e4' },
  { id: 'cinema', name: 'Cinema', tint: '#f2464f' },
  { id: 'photos', name: 'Photos', tint: '#ff9500' },
  { id: 'planets', name: 'Planets', tint: '#7d5cf0' },
  { id: 'arc', name: 'ARC', tint: '#0e3550', line: '#7fe0ff' },
  { id: 'showroom', name: 'Showroom', tint: '#1fb88a' },
  { id: 'repulsor', name: 'Repulsor', tint: '#a3162a', line: '#ffd27a' },
  { id: 'boxing', name: 'Boxing', tint: '#5c0d12', line: '#e9c46a' },
  { id: 'walk', name: 'Walk', tint: '#5a3d16', line: '#f3d77a' },
  { id: 'music', name: 'Music', tint: '#f0386b' },
  { id: 'notes', name: 'Notes', tint: '#d4a017', line: '#fff7cc' },
  { id: 'widgets', name: 'Widgets', tint: '#f29a1c' },
  { id: 'desktop', name: 'PC Screen', tint: '#1d8ff2' },
  { id: 'keyboard', name: 'Keyboard', tint: '#3a7bd5' },
  { id: 'youtube', name: 'YouTube', tint: '#e52d27' },
  { id: 'jarvis', name: 'JARVIS', tint: '#0b2a3a', line: '#7ff3ff' },
];

// Layer 1 of visionOS 3D Icon: glossy tinted circular disc with diagonal specular rim & inner sheen.
function drawAppIconBack(c, W, H, app) {
  const R = W / 2 - 6;
  c.beginPath();
  c.arc(W / 2, H / 2, R, 0, Math.PI * 2);
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, shade(app.tint, 0.22));
  g.addColorStop(0.55, app.tint);
  g.addColorStop(1, shade(app.tint, -0.18));
  c.fillStyle = g;
  c.fill();

  // Top-left glass specular highlight
  const spec = c.createRadialGradient(W * 0.34, H * 0.28, R * 0.05, W * 0.45, H * 0.45, R);
  spec.addColorStop(0, 'rgba(255,255,255,0.28)');
  spec.addColorStop(0.5, 'rgba(255,255,255,0.04)');
  spec.addColorStop(1, 'rgba(0,0,0,0.08)');
  c.fillStyle = spec;
  c.fill();

  // Diagonal luminous border
  const rim = c.createLinearGradient(0, 0, W, H);
  rim.addColorStop(0, 'rgba(255,255,255,0.62)');
  rim.addColorStop(0.5, 'rgba(255,255,255,0.16)');
  rim.addColorStop(1, 'rgba(255,255,255,0.42)');
  c.lineWidth = Math.max(2, W * 0.015);
  c.strokeStyle = rim;
  c.stroke();
}

// Layer 2 of visionOS 3D Icon: floating foreground glyph with colored drop shadow.
function drawAppIconFront(c, W, H, app) {
  c.save();
  c.shadowColor = shade(app.tint, -0.45);
  c.shadowBlur = W * 0.09;
  c.shadowOffsetY = W * 0.03;
  drawIcon(c, app.id, W / 2, H / 2, W * 0.47, { color: app.line || '#fff', weight: 1.85 });
  c.restore();
}

// Combined 2D icon helper (used by other modules like minimized bar if needed).
export function drawAppIcon(c, W, H, app) {
  drawAppIconBack(c, W, H, app);
  drawAppIconFront(c, W, H, app);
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
  header.position.y = 0.42;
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

  // 3 balanced visionOS rows (7 + 6 + 6 = 19 apps) with true 3D two-layer depth icons
  const icons = [];
  const rows = [APPS.slice(0, 7), APPS.slice(7, 13), APPS.slice(13)];
  const rowY = [0.22, -0.02, -0.26];
  rows.forEach((row, r) => {
    row.forEach((app, i) => {
      const x = (i - (row.length - 1) / 2) * 0.185;
      const y = rowY[r];
      const holder = new THREE.Group();
      const a = x / DIST;
      holder.position.set(x, y, DIST * (1 - Math.cos(a)));
      holder.rotation.y = -a;
      group.add(holder);

      // Layer 1: Background glass disc
      const face = canvasPlane(0.148, 0.148, null, { ppm: 1200 });
      face.userData.redraw((c, W, H) => drawAppIconBack(c, W, H, app));
      holder.add(face);

      // Layer 2: Floating foreground glyph (physically separates in Z-depth on gaze hover!)
      const glyphLayer = canvasPlane(0.148, 0.148, null, { ppm: 1200 });
      glyphLayer.userData.redraw((c, W, H) => drawAppIconFront(c, W, H, app));
      glyphLayer.position.z = 0.008;
      holder.add(glyphLayer);

      const label = canvasPlane(0.22, 0.035, (c, W, H) => {
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillStyle = '#fff';
        c.shadowColor = 'rgba(0,0,0,0.75)';
        c.shadowBlur = H * 0.28;
        fitText(c, app.name, 600, H * 0.62, W);
        c.fillText(app.name, W / 2, H / 2);
      }, { ppm: 1300 });
      label.position.y = -0.102;
      label.material.color.setScalar(0.8);
      holder.add(label);

      ctx.gaze.add(face, {
        onSelect: () => { close(); ctx.launch(app.id); },
        onHover: (k) => {
          face.scale.setScalar(1 + 0.11 * k);
          face.position.z = 0.024 * k;
          face.material.color.setScalar(1 + 0.22 * k);
          // Foreground symbol pops forward an extra +2.4 cm for true visionOS 3D parallax!
          glyphLayer.scale.setScalar(1 + 0.15 * k);
          glyphLayer.position.z = 0.008 + 0.048 * k;
          glyphLayer.material.color.setScalar(1 + 0.28 * k);
          label.material.color.setScalar(0.8 + 0.2 * k);
          label.position.y = -0.102 - 0.012 * k;
          label.position.z = 0.018 * k;
        },
      });
      icons.push({ holder, delay: icons.length * 0.035 });
    });
  });

  const closeHome = closeButton(ctx, { size: 0.056, onSelect: () => close() });
  closeHome.position.set(0, -0.42, 0.01);
  group.add(closeHome);

  let t0 = 0;
  let animDone = false;
  let lastClockCheck = 0;
  function open() {
    placeInFront(ctx, group, DIST, { y: -0.03 });
    drawHeader();
    presence.show();
    t0 = 0;
    animDone = false;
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
      if (!animDone) {
        t0 += dt;
        let allDone = true;
        for (let i = 0; i < icons.length; i++) {
          const ic = icons[i];
          const k = clamp((t0 - ic.delay) / 0.4, 0, 1);
          if (k < 1) allDone = false;
          ic.holder.scale.setScalar(k >= 1 ? 1 : Math.max(0.001, easeOutBack(k)));
        }
        if (allDone) animDone = true;
      }
      if (t - lastClockCheck >= 1.0) {
        lastClockCheck = t;
        const m = new Date().getMinutes();
        if (m !== lastMinute) { lastMinute = m; drawHeader(); }
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Dock: appears when you look down. Home, environments, immersion, recenter, exit.
// ---------------------------------------------------------------------------
export function createDock(ctx) {
  const group = new THREE.Group();
  ctx.world.add(group);
  const DIST = 0.95;
  const PITCH = -30 * D2R;

  // Exit needs a second select within 3 s, so a stray glance can't throw you out of VR.
  let exitArmed = 0;
  const exitBtn = {
    label: () => (performance.now() < exitArmed ? 'Tap Again to Exit' : 'Exit VR'),
    icon: 'exit', accent: '#ff453a', color: () => performance.now() < exitArmed,
  };
  exitBtn.act = () => {
    if (performance.now() < exitArmed) { exitArmed = 0; ctx.exit(); return; }
    exitArmed = performance.now() + 3000;
    ctx.toast('Select again to leave VR', 2600);
    setTimeout(() => { exitArmed = 0; redrawAll(); }, 3050);
  };
  const buttons = [
    { label: 'Home', icon: 'home', act: () => ctx.home.toggle() },
    { label: () => (ctx.cameraOn() ? 'Camera ON' : 'Camera OFF'), icon: () => (ctx.cameraOn() ? 'camera' : 'cameraOff'), act: () => ctx.setCamera(!ctx.cameraOn()), active: () => ctx.cameraOn(), accent: '#30d158', offColor: 'rgba(255,69,58,0.55)' },
    { label: 'Worlds', icon: 'environments', act: () => ctx.launch('environments') },
    { label: 'Settings', icon: 'settings', act: () => { if (ctx.apps.display && ctx.apps.display.isOpen) ctx.apps.display.close(); else ctx.launch('display'); }, active: () => !!(ctx.apps.display && ctx.apps.display.isOpen), accent: '#5fd8ff' },
    { label: 'Keyboard', icon: 'keyboard', act: () => ctx.launch('keyboard') },
    { label: () => (ctx.handsOn() ? 'Hands ON' : 'Hands OFF'), icon: 'hand', act: () => ctx.setHands(!ctx.handsOn()), active: () => ctx.handsOn(), accent: '#30d158', offColor: 'rgba(255,69,58,0.45)' },
    { label: () => (ctx.follow() ? 'Follow ON' : 'Follow OFF'), icon: 'follow', act: () => ctx.setFollow(!ctx.follow()), active: () => ctx.follow() },
    { label: 'PC Screen', icon: 'desktop', act: () => ctx.launch('desktop') },
    { label: 'Jarvis', icon: 'jarvis', act: () => { if (ctx.apps.jarvis && ctx.apps.jarvis.isOpen) ctx.apps.jarvis.close(); else ctx.launch('jarvis'); }, active: () => !!(ctx.apps.jarvis && ctx.apps.jarvis.isOpen), accent: '#00c7ff' },
    { label: 'Close All', icon: 'clear', act: () => ctx.closeAll() },
    { label: 'Recenter', icon: 'recenter', act: () => { ctx.recenter(); } },
    exitBtn,
  ];
  const SP = 0.072;
  const W_DOCK = buttons.length * SP + 0.04;

  const bg = canvasPlane(W_DOCK, 0.10, (c, W, H) => drawGlass(c, W, H, H / 2, { alpha: 0.86 }), { ppm: 900 });
  ctx.gaze.add(bg, { noSnap: true });
  group.add(bg);

  // Live phone battery status (Android Chrome supports navigator.getBattery)
  let batText = '';
  if (navigator.getBattery) {
    navigator.getBattery().then((b) => {
      const syncBat = () => {
        const pct = Math.round((b.level || 0) * 100);
        batText = `   ·   ${b.charging ? '⚡' : '🔋'} ${pct}%`;
      };
      syncBat();
      b.addEventListener('levelchange', syncBat);
      b.addEventListener('chargingchange', syncBat);
    }).catch(() => {});
  }

  const status = canvasPlane(W_DOCK + 0.12, 0.046, null, { ppm: 900 });
  status.position.y = 0.128;
  group.add(status);
  let lastStatus = '';
  let lastStatusCheck = 0;
  function drawStatus() {
    const env = ctx.env.current;
    const imm = Math.round(ctx.immersion.target * 100);
    const live = ctx.liveViewers && ctx.liveViewers() > 0 ? '🔴 LIVE   ·   ' : '';
    const mic = ctx.jarvis ? ctx.jarvis.micState : 'off';
    const micText = { wake: '   ·   “Hey Jarvis”', live: '   ·   Listening…', blocked: '   ·   Tap for mic' }[mic] || '';
    const trkText = ctx.tracker && ctx.tracker.active ? '   ·   🎯 6DoF' : '';
    const dimText = ctx.focusDimOn && ctx.focusDimOn() ? '   ·   💡 Dim' : '';
    const fpsVal = ctx.stats ? ctx.stats().fps : 0;
    const fpsText = fpsVal ? `   ·   ${fpsVal} FPS` : '';
    const dev = ctx.deviceInfo ? ctx.deviceInfo() : null;
    const nativeBat = dev && dev.bat >= 0 ? `   ·   ${dev.charging ? '⚡' : '🔋'} ${dev.bat}%${dev.tempC > 0 ? ` ${dev.tempC.toFixed(0)}°C` : ''}` : batText;
    const wifiText = dev && dev.wifiBars >= 0 ? `   ·   📶 ${dev.wifiMbps ? `${dev.wifiMbps}M` : `${dev.wifiBars}/4`}` : '';
    const bgText = !ctx.cameraOn() ? (imm === 0 ? 'Camera Off' : `${env ? env.name : ''} ${imm}%`) : (imm === 0 ? 'Passthrough' : `${env ? env.name : ''} ${imm}%`);
    const text = `${live}${timeStr()}   ·   ${bgText}${dimText}${nativeBat}${wifiText}${trkText}${fpsText}${micText}`;
    if (text === lastStatus) return;
    lastStatus = text;
    status.userData.redraw((c, W, H) => {
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#fff';
      c.shadowColor = 'rgba(0,0,0,0.85)';
      c.shadowBlur = H * 0.22;
      const sz = fitText(c, text, 600, H * 0.48, W - 16);
      c.font = font(600, sz);
      c.fillText(text, W / 2, H / 2);
    });
  }

  // Floating tooltip pill that glides above whichever taskbar button is hovered
  const tooltip = canvasPlane(0.26, 0.044, null, { ppm: 900 });
  tooltip.position.set(0, 0.078, 0.028);
  tooltip.renderOrder = 60;
  if (tooltip.material) { tooltip.material.depthTest = false; tooltip.material.opacity = 0; }
  tooltip.visible = false;
  group.add(tooltip);
  let lastTipText = '';
  let tipVis = 0;
  function drawTooltip(text) {
    if (text === lastTipText) return;
    lastTipText = text;
    tooltip.userData.redraw((c, W, H) => {
      c.font = font(700, H * 0.46);
      const pad = H * 0.85;
      const tw = Math.min(W - 6, Math.max(H * 1.8, c.measureText(text).width + pad));
      const x = (W - tw) / 2;
      c.save();
      c.translate(x, 2);
      drawGlass(c, tw, H - 4, (H - 4) / 2, { tint: [14, 24, 42], alpha: 0.94, border: 0.65 });
      c.restore();
      c.fillStyle = '#ffffff';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      const sz = fitText(c, text, 700, H * 0.46, tw - H * 0.55);
      c.font = font(700, sz);
      c.fillText(text, W / 2, H / 2 + 0.5);
    });
  }

  // Plain glass circles with white line icons; toggles light up when on.
  const toggles = [];
  const dockMeshes = new Set([bg]);
  const btnMeta = new Map(); // faceMesh -> { x, label }
  const redrawAll = () => { for (const tb of toggles) tb.userData.redraw(); };
  buttons.forEach((b, i) => {
    const bx = (i - (buttons.length - 1) / 2) * SP;
    const onSelect = () => {
      Promise.resolve(b.act()).finally(() => { redrawAll(); lastStatus = ''; });
      redrawAll();
    };
    const btn = iconButton(ctx, {
      size: 0.062, icon: b.icon, onSelect, accent: b.accent || '#0a84ff',
      color: b.offColor || null,
      active: b.active || (b.color ? () => !!b.color() : null),
    });
    if (b.active || b.color) toggles.push(btn);
    if (btn.userData.face) {
      dockMeshes.add(btn.userData.face);
      btnMeta.set(btn.userData.face, { x: bx, label: b.label });
    }
    btn.position.set(bx, 0, 0.016);
    group.add(btn);
  });

  // Second bar below the main dock: shows minimized panels as one-tap restore pills.
  const minBarGroup = new THREE.Group();
  minBarGroup.position.set(0, -0.102, 0.012);
  minBarGroup.visible = false;
  group.add(minBarGroup);
  const minMeshes = [];
  let lastMinRev = -1;

  let vis = 0;
  let shown = false;
  let hoverHoldUntil = 0;
  setGroupOpacity(group, 0);
  const _pos = new THREE.Vector3();

  function rebuildMinBar() {
    for (const m of minMeshes) {
      dockMeshes.delete(m);
      btnMeta.delete(m);
      ctx.gaze.remove(m);
    }
    minMeshes.length = 0;
    minBarGroup.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m.map) m.map.dispose();
          m.dispose();
        }
      }
    });
    minBarGroup.clear();

    const items = ctx.minimized || [];
    if (!items.length) {
      minBarGroup.visible = false;
      return;
    }

    const hasAll = items.length >= 2;
    const chipW = 0.145;
    const chipH = 0.054;
    const allW = 0.098;
    const gap = 0.012;
    const padX = 0.026;
    const innerW = items.length * chipW + (items.length - 1) * gap + (hasAll ? gap + allW : 0);
    const barW = innerW + padX * 2;
    const barH = 0.082;

    const minBg = canvasPlane(barW, barH, (c, W, H) => {
      drawGlass(c, W, H, H / 2, { tint: [22, 26, 38], alpha: 0.78, border: 0.55 });
    }, { ppm: 700 });
    minBarGroup.add(minBg);
    dockMeshes.add(minBg);
    minMeshes.push(minBg);

    let curX = -innerW / 2;
    for (const entry of items) {
      const cx = curX + chipW / 2;
      const chip = makeButton(ctx, {
        w: chipW, h: chipH, ppm: 850,
        onSelect: () => ctx.restorePanel(entry),
        draw: (c, W, H) => {
          roundRect(c, 2, 2, W - 4, H - 4, (H - 4) / 2);
          c.fillStyle = 'rgba(255, 185, 35, 0.20)';
          c.fill();
          c.lineWidth = Math.max(1.5, H * 0.04);
          c.strokeStyle = 'rgba(255, 200, 75, 0.62)';
          c.stroke();
          const iconX = H * 0.54;
          const hasIcon = entry.icon && drawIcon(c, entry.icon, iconX, H / 2, H * 0.50);
          const textX = hasIcon ? H * 0.96 : H * 0.36;
          const maxW = W - textX - H * 0.30;
          c.fillStyle = '#ffffff';
          c.textAlign = 'left';
          c.textBaseline = 'middle';
          const label = entry.name || 'Panel';
          const sz = fitText(c, label, 600, H * 0.38, maxW);
          c.font = font(600, sz);
          c.fillText(label, textX, H / 2 + 0.5);
        },
      });
      chip.position.set(cx, 0, 0.014);
      minBarGroup.add(chip);
      if (chip.userData.face) {
        dockMeshes.add(chip.userData.face);
        btnMeta.set(chip.userData.face, { x: cx, label: 'Restore ' + (entry.name || 'Panel') });
        minMeshes.push(chip.userData.face);
      }
      curX += chipW + gap;
    }

    if (hasAll) {
      const ax = curX + allW / 2;
      const allBtn = makeButton(ctx, {
        w: allW, h: chipH, ppm: 850,
        onSelect: () => ctx.restoreAllPanels(),
        draw: (c, W, H) => {
          roundRect(c, 2, 2, W - 4, H - 4, (H - 4) / 2);
          c.fillStyle = 'rgba(10, 132, 255, 0.42)';
          c.fill();
          c.lineWidth = Math.max(1.5, H * 0.04);
          c.strokeStyle = 'rgba(120, 200, 255, 0.72)';
          c.stroke();
          c.fillStyle = '#ffffff';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          const sz = fitText(c, 'Restore All', 700, H * 0.34, W - H * 0.4);
          c.font = font(700, sz);
          c.fillText('Restore All', W / 2, H / 2 + 0.5);
        },
      });
      allBtn.position.set(ax, 0, 0.014);
      minBarGroup.add(allBtn);
      if (allBtn.userData.face) {
        dockMeshes.add(allBtn.userData.face);
        btnMeta.set(allBtn.userData.face, { x: ax, label: 'Restore All Panels' });
        minMeshes.push(allBtn.userData.face);
      }
    }

    setGroupOpacity(minBarGroup, vis);
    minBarGroup.visible = vis > 0.005;
  }

  const _camW = new THREE.Vector3();
  const _camL = new THREE.Vector3();
  function place() {
    const f = ctx.headingDir();
    const a = Math.atan2(f.x, f.z);
    ctx.camera.getWorldPosition(_camW);
    _camL.copy(_camW);
    ctx.world.worldToLocal(_camL);
    group.position.set(
      _camL.x + Math.sin(a) * DIST * Math.cos(PITCH),
      _camL.y + Math.sin(PITCH) * DIST,
      _camL.z + Math.cos(a) * DIST * Math.cos(PITCH)
    );
    group.lookAt(_camW);
  }

  function hoveredDockButton() {
    for (const p of ctx.gaze.pointers) {
      if (p.active && p.hovered && btnMeta.has(p.hovered)) return btnMeta.get(p.hovered);
    }
    return null;
  }

  function isDockHovered() {
    for (const p of ctx.gaze.pointers) {
      if (p.active && p.hovered && dockMeshes.has(p.hovered)) return true;
    }
    return false;
  }

  return {
    summon() {
      shown = true;
      hoverHoldUntil = performance.now() + 2600;
      place();
      for (const tb of toggles) tb.userData.redraw();
      lastStatus = '';
      drawStatus();
    },
    update(t, dt) {
      const now = performance.now();
      const pitch = ctx.headPitch();
      if (ctx.minimizedRev !== lastMinRev) {
        lastMinRev = ctx.minimizedRev;
        rebuildMinBar();
      }
      if (shown && isDockHovered()) hoverHoldUntil = now + 600;
      if (!shown && pitch < -20 * D2R && !ctx.gaze.drag) {
        shown = true;
        hoverHoldUntil = now + 600;
        place();
        for (const tb of toggles) tb.userData.redraw(); // may have changed by voice / keys
        lastStatus = '';
      }
      if (shown && pitch > -9 * D2R && now > hoverHoldUntil) shown = false;
      const nv = damp(vis, shown ? 1 : 0, 10, dt);
      if (Math.abs(nv - vis) > 0.001 || (nv !== vis && nv < 0.002)) {
        vis = nv < 0.002 && !shown ? 0 : nv;
        setGroupOpacity(group, vis);
        minBarGroup.visible = !!(ctx.minimized && ctx.minimized.length) && vis > 0.005;
      }
      if (vis > 0) {
        if (!lastStatus || now - lastStatusCheck >= 500) { lastStatusCheck = now; drawStatus(); }
        const hb = hoveredDockButton();
        if (hb) {
          const text = typeof hb.label === 'function' ? hb.label() : hb.label;
          drawTooltip(text);
          tooltip.position.x = tipVis < 0.05 ? hb.x : damp(tooltip.position.x, hb.x, 18, dt);
        }
        tipVis = damp(tipVis, hb ? 1 : 0, 16, dt);
        tooltip.visible = tipVis > 0.02 && vis > 0.05;
        if (tooltip.material) tooltip.material.opacity = tipVis * vis;
      } else {
        tipVis = 0;
        tooltip.visible = false;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Quick Performance / Diagnostics Pill: ultra-lightweight 2 Hz top-center HUD
// showing FPS, ARCore tracking state, Battery/Temp, Wi-Fi, and Hand tracking.
// ---------------------------------------------------------------------------
export function createDiagnosticsPill(ctx) {
  const pill = canvasPlane(0.46, 0.042, null, { ppm: 900 });
  pill.position.set(0, 0.22, -0.82);
  pill.renderOrder = 95;
  if (pill.material) { pill.material.depthTest = false; pill.material.opacity = 0; }
  pill.visible = false;
  ctx.camera.add(pill);

  let enabled = !!ctx.settings.diagnostics;
  let vis = 0;
  let lastDrawMs = 0;
  let lastLine = '';

  function redraw(line) {
    if (line === lastLine) return;
    lastLine = line;
    pill.userData.redraw((c, W, H) => {
      drawGlass(c, W, H, H / 2, { tint: [10, 18, 30], alpha: 0.86, border: 0.55 });
      c.fillStyle = '#e8f6ff';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      const sz = fitText(c, line, 600, H * 0.44, W - 24);
      c.font = font(600, sz);
      c.fillText(line, W / 2, H / 2 + 0.5);
    });
  }

  return {
    get isOpen() { return enabled; },
    setEnabled(on) {
      enabled = !!on;
      ctx.settings.diagnostics = enabled;
      ctx.saveSettings();
      if (enabled) lastLine = '';
    },
    update(t, dt) {
      const nv = damp(vis, enabled ? 1 : 0, 12, dt);
      if (Math.abs(nv - vis) > 0.002) {
        vis = nv < 0.005 && !enabled ? 0 : nv;
        if (pill.material) pill.material.opacity = vis;
        pill.visible = vis > 0.005;
      }
      if (!enabled) return;
      const now = performance.now();
      if (now - lastDrawMs < 500) return;
      lastDrawMs = now;
      const st = ctx.stats ? ctx.stats() : { fps: 0 };
      const dev = ctx.deviceInfo ? ctx.deviceInfo() : null;
      const trk = dev && dev.arcore ? (dev.tracking ? 'ARCore OK' : 'ARCore LIM') : '3-DOF';
      const bat = dev && dev.bat >= 0 ? `${dev.charging ? '⚡' : '🔋'}${dev.bat}%${dev.tempC > 0 ? ` ${dev.tempC.toFixed(0)}°C` : ''}` : '';
      const wifi = dev && dev.wifiBars >= 0 ? `📶${dev.wifiMbps ? `${dev.wifiMbps}M` : `${dev.wifiBars}/4`}` : '';
      const hnd = ctx.hands && ctx.hands.active ? `✋${ctx.hands.count}H` : (ctx.handsOn && ctx.handsOn() ? '✋Idle' : '✋Off');
      const parts = [`${st.fps || 0} FPS`, trk, bat, wifi, hnd].filter(Boolean);
      redraw(parts.join('  ·  '));
    },
  };
}
