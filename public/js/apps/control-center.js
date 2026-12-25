// visionOS-style Control Center: Digital Crown Immersion Dial, Room Dim, Travel Mode,
// Volume, Recenter All, Close All, and live phone telemetry. Redraws only on interaction or 1 Hz while open.
import { makeWindow, pillButton, placeInFront, Presence, roundRect, font } from '../ui.js';

const IMMERSION_STOPS = [0, 0.25, 0.5, 0.75, 1.0];
const DIM_STOPS = [
  { label: 'Off', v: 0 },
  { label: '35%', v: 0.35 },
  { label: '65%', v: 0.65 },
  { label: '85%', v: 0.85 },
];

export function createControlCenter(ctx) {
  let dimVal = ctx.focusDimOn && ctx.focusDimOn() ? 0.65 : 0;

  const win = makeWindow(ctx, {
    w: 0.92, h: 0.78,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      const info = ctx.deviceInfo ? ctx.deviceInfo() : {};
      const st = ctx.stats ? ctx.stats() : {};
      const immPct = Math.round((ctx.immersion ? ctx.immersion.target : 0) * 100);
      const dimPct = Math.round(dimVal * 100);

      // Header
      c.fillStyle = '#fff';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.font = font(700, 3.1 * u);
      c.fillText('Control Center', 3.8 * u, 5.0 * u);

      // Telemetry pill on top-right
      const parts = [];
      if (st.fps) parts.push(`${st.fps} FPS`);
      if (info.bat >= 0) parts.push(`${info.charging ? '⚡' : '🔋'}${info.bat}%`);
      if (info.tempC > 0) parts.push(`${info.tempC.toFixed(0)}°C`);
      if (info.wifiBars >= 0) parts.push(`Wi-Fi ${info.wifiBars}/4`);
      if (parts.length) {
        c.textAlign = 'right';
        c.fillStyle = 'rgba(180,230,255,0.88)';
        c.font = font(600, 1.85 * u);
        c.fillText(parts.join('  ·  '), W - 3.8 * u, 5.0 * u);
      }

      // Section 1: Digital Crown Immersion Dial
      c.textAlign = 'left';
      c.fillStyle = '#fff';
      c.font = font(600, 2.0 * u);
      c.fillText('Digital Crown · Environment Immersion', 3.8 * u, 11.8 * u);
      c.textAlign = 'right';
      c.fillStyle = '#5fd8ff';
      c.font = font(700, 2.1 * u);
      c.fillText(immPct === 0 ? 'Passthrough (0%)' : `${immPct}%`, W - 3.8 * u, 11.8 * u);

      // Progress track for Immersion
      roundRect(c, 3.8 * u, 14.5 * u, W - 7.6 * u, 1.2 * u, 0.6 * u);
      c.fillStyle = 'rgba(255,255,255,0.12)';
      c.fill();
      if (immPct > 0) {
        roundRect(c, 3.8 * u, 14.5 * u, Math.max(1.2 * u, (W - 7.6 * u) * (immPct / 100)), 1.2 * u, 0.6 * u);
        c.fillStyle = '#5fd8ff';
        c.fill();
      }

      // Section 2: Native GPU Room Dim
      c.textAlign = 'left';
      c.fillStyle = '#fff';
      c.font = font(600, 2.0 * u);
      c.fillText('Passthrough Room Dim (GPU)', 3.8 * u, 25.0 * u);
      c.textAlign = 'right';
      c.fillStyle = '#ffd60a';
      c.font = font(700, 2.1 * u);
      c.fillText(dimPct === 0 ? 'Bright (0%)' : `${dimPct}% Dim`, W - 3.8 * u, 25.0 * u);

      // Section 3: Quick Switches & Window Controls
      c.textAlign = 'left';
      c.fillStyle = 'rgba(255,255,255,0.7)';
      c.font = font(700, 1.8 * u);
      c.fillText('Quick Modes & Hardware', 3.8 * u, 37.5 * u);
      c.fillText('Workspace Actions', 3.8 * u, 57.5 * u);
    },
  });
  ctx.world.add(win.group);
  const presence = new Presence(win.group);

  const allBtns = [];
  function redrawAll() {
    win.redraw();
    allBtns.forEach((b) => b.userData && b.userData.redraw && b.userData.redraw());
  }

  // Row 1: Immersion Dial pills (0%, 25%, 50%, 75%, 100%)
  const yImm = 0.195;
  IMMERSION_STOPS.forEach((v, i) => {
    const b = pillButton(ctx, {
      w: 0.155, h: 0.050,
      label: v === 0 ? 'Room 0%' : `${Math.round(v * 100)}%`,
      active: () => Math.abs((ctx.immersion ? ctx.immersion.target : 0) - v) < 0.06,
      accent: '#5fd8ff',
      onSelect: () => {
        if (ctx.immersion) ctx.immersion.set(v);
        ctx.toast(v === 0 ? '🏠 Full Passthrough' : `🏔️ Immersion ${Math.round(v * 100)}%`, 1400);
        redrawAll();
      },
    });
    b.position.set(-0.332 + i * 0.166, yImm, 0);
    win.content.add(b);
    allBtns.push(b);
  });

  // Row 2: Room Dim pills (Off, 35%, 65%, 85%)
  const yDim = 0.078;
  DIM_STOPS.forEach((d, i) => {
    const b = pillButton(ctx, {
      w: 0.195, h: 0.050,
      label: d.label === 'Off' ? '☀️ Bright' : `🌑 ${d.label}`,
      active: () => Math.abs(dimVal - d.v) < 0.06,
      accent: '#ffd60a',
      onSelect: () => {
        dimVal = d.v;
        if (ctx.setDim) ctx.setDim(dimVal, 'focus');
        ctx.toast(dimVal === 0 ? '☀️ Room Dim OFF' : `🌑 Room Dim ${Math.round(dimVal * 100)}%`, 1400);
        redrawAll();
      },
    });
    b.position.set(-0.312 + i * 0.208, yDim, 0);
    win.content.add(b);
    allBtns.push(b);
  });

  // Row 3 & 4: Quick Modes & Hardware (2 rows of 4)
  const quickSpecs = [
    { x: -0.312, y: -0.048, w: 0.195, label: '✈️ Travel Mode', accent: '#30d158', active: () => !!(ctx.travelModeOn && ctx.travelModeOn()), act: () => ctx.setTravelMode && ctx.setTravelMode(!ctx.travelModeOn()) },
    { x: -0.104, y: -0.048, w: 0.195, label: '👁 Gaze-Pinch', accent: '#5fd8ff', active: () => !!(ctx.gazePinchOn && ctx.gazePinchOn()), act: () => ctx.setGazePinch && ctx.setGazePinch(!ctx.gazePinchOn()) },
    { x: 0.104, y: -0.048, w: 0.195, label: () => (ctx.maxHands && ctx.maxHands() === 1 ? '⚡ 1-Hand' : '🙌 2-Hand'), accent: '#30d158', active: () => !!(ctx.maxHands && ctx.maxHands() === 1), act: () => ctx.setMaxHands && ctx.setMaxHands(ctx.maxHands() === 1 ? 2 : 1) },
    { x: 0.312, y: -0.048, w: 0.195, label: '🌙 Night Boost', accent: '#ffd60a', active: () => !!(ctx.lowLightOn && ctx.lowLightOn()), act: () => ctx.setLowLight && ctx.setLowLight(!ctx.lowLightOn()) },
    { x: -0.312, y: -0.112, w: 0.195, label: '🔉 Vol −', active: () => false, act: () => ctx.adjustVolume && ctx.adjustVolume(-1) },
    { x: -0.104, y: -0.112, w: 0.195, label: '🔊 Vol +', active: () => false, act: () => ctx.adjustVolume && ctx.adjustVolume(1) },
    { x: 0.104, y: -0.112, w: 0.195, label: '📸 Screenshot', active: () => false, act: () => ctx.captureScreenshot && ctx.captureScreenshot() },
    { x: 0.312, y: -0.112, w: 0.195, label: '✋ Hands', accent: '#5fd8ff', active: () => !!(ctx.handsOn && ctx.handsOn()), act: () => ctx.setHands && ctx.setHands(!ctx.handsOn()) },
  ];
  quickSpecs.forEach((s) => {
    const b = pillButton(ctx, {
      w: s.w, h: 0.052, label: s.label, active: s.active, accent: s.accent || '#5fd8ff',
      onSelect: () => { s.act(); redrawAll(); },
    });
    b.position.set(s.x, s.y, 0);
    win.content.add(b);
    allBtns.push(b);
  });

  // Row 5: Workspace Actions
  const actionSpecs = [
    { x: -0.275, w: 0.26, label: '🎯 Recenter All', accent: '#5fd8ff', act: () => { if (ctx.recenterAll) ctx.recenterAll(); } },
    { x: 0.0, w: 0.25, label: '📝 Quick Note', accent: '#30d158', act: () => { api.close(); ctx.launch('notes'); } },
    { x: 0.275, w: 0.26, label: '✕ Close All Apps', accent: '#ff453a', act: () => { if (ctx.closeAllApps) ctx.closeAllApps(); } },
  ];
  actionSpecs.forEach((a) => {
    const b = pillButton(ctx, {
      w: a.w, h: 0.056, label: a.label, active: () => false, accent: a.accent,
      onSelect: () => { a.act(); redrawAll(); },
    });
    b.position.set(a.x, -0.245, 0);
    win.content.add(b);
    allBtns.push(b);
  });

  let lastSec = -1;
  const api = {
    group: win.group,
    get isOpen() { return presence.open; },
    open() {
      placeInFront(ctx, win.group, 1.38, { y: 0.02 });
      redrawAll();
      presence.show();
      ctx.sound.whoosh();
    },
    close() { presence.hide(); },
    update(t, dt) {
      presence.update(dt);
      if (!win.group.visible) return;
      const sec = Math.floor(t);
      if (sec !== lastSec) {
        lastSec = sec;
        win.redraw();
      }
    },
  };
  return api;
}
