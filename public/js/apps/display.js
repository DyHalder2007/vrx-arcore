// Unified VR-X Settings Window (opened from the Taskbar):
// Display & Optics, 6-DOF & Tracking, Audio & System Controls, Workspace Layouts, and Full OS Restart.
import { makeWindow, iconButton, pillButton, placeInFront, Presence, font } from '../ui.js';
import { LAYOUT_PRESETS, hasSavedLayout } from '../layouts.js';

export function createDisplayApp(ctx) {
  const s = ctx.settings;
  const rows = [
    { label: 'Lens distance', hint: 'Seeing double? Change this', key: () => 'lens', min: 50, max: 76, step: 1, fmt: (v) => `${v} mm` },
    { label: 'Camera picture size', hint: 'Smaller = less zoomed in', key: () => ctx.sizeKey(), min: 35, max: 100, step: 3, fmt: (v) => `${v}%` },
    { label: 'Field of view correction', hint: 'If things slide when you turn', key: () => 'fovAdj', min: 75, max: 125, step: 2, fmt: (v) => `${v}%` },
    { label: 'Lens barrel distortion', hint: '45 mm biconvex warp (0 = off)', key: () => 'barrel', min: 0, max: 45, step: 2, fmt: (v) => (v ? `${(v / 100).toFixed(2)}` : 'Off') },
  ];
  const ROW_Y = [0.39, 0.30, 0.21, 0.12];

  const win = makeWindow(ctx, {
    w: 0.92, h: 1.22,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      const yOf = (m) => H / 2 - m * 100 * u;
      c.fillStyle = '#fff';
      c.textBaseline = 'alphabetic';
      c.font = font(700, 3.3 * u);
      c.fillText('⚙ Settings', 4 * u, 6.0 * u);

      const st = ctx.stats ? ctx.stats() : {};
      if (st.fps) {
        c.textAlign = 'right';
        c.fillStyle = 'rgba(140, 225, 255, 0.85)';
        c.font = font(600, 1.85 * u);
        c.fillText(`${st.fps} FPS  ·  ${ctx.web6dofOn && ctx.web6dofOn() ? '6-DOF ON' : '3-DOF'}`, W - 4 * u, 5.7 * u);
      }

      c.textBaseline = 'middle';
      rows.forEach((r, i) => {
        const y = yOf(ROW_Y[i]);
        c.fillStyle = '#fff';
        c.textAlign = 'left';
        c.font = font(600, 2.0 * u);
        c.fillText(r.label, 4 * u, y - 1.15 * u);
        c.fillStyle = 'rgba(255,255,255,0.55)';
        c.font = font(500, 1.45 * u);
        c.fillText(r.hint, 4 * u, y + 1.5 * u);
        c.fillStyle = '#5fd8ff';
        c.textAlign = 'center';
        c.font = font(700, 2.35 * u);
        c.fillText(r.fmt(s[r.key()]), W / 2 + 21 * u, y);
      });
      c.textAlign = 'left';
      c.fillStyle = '#fff';
      c.font = font(600, 2.0 * u);
      c.fillText('Camera', 4 * u, yOf(0.03));
      c.fillStyle = 'rgba(255,255,255,0.72)';
      c.font = font(700, 1.7 * u);
      c.fillText('Tracking, Input & System Controls', 4 * u, yOf(-0.045));
      c.fillText('Workspace Layouts (Load · Save Current)', 4 * u, yOf(-0.335));
    },
  });
  ctx.world.add(win.group);
  const presence = new Presence(win.group);

  rows.forEach((r, i) => {
    const change = (dir) => {
      const k = r.key();
      s[k] = Math.min(r.max, Math.max(r.min, s[k] + dir * r.step));
      ctx.saveSettings();
      win.redraw();
    };
    const minus = iconButton(ctx, { size: 0.054, icon: 'minus', onSelect: () => change(-1) });
    const plus = iconButton(ctx, { size: 0.054, icon: 'plus', onSelect: () => change(1) });
    minus.position.set(0.10, ROW_Y[i], 0);
    plus.position.set(0.32, ROW_Y[i], 0);
    win.content.add(minus, plus);
  });

  const camBtns = [['ultra', 'Ultra-wide 0.5×'], ['main', 'Main 1×']].map(([id, label], i) => {
    const b = pillButton(ctx, {
      w: 0.2, h: 0.050, label,
      active: () => s.cam === id,
      onSelect: async () => {
        if (s.cam === id) return;
        s.cam = id;
        ctx.saveSettings();
        camBtns.forEach((x) => x.userData.redraw());
        await ctx.switchCamera();
        win.redraw();
      },
    });
    b.position.set(0.02 + i * 0.22, 0.03, 0);
    win.content.add(b);
    return b;
  });

  // 3 symmetrical rows of 4 settings switches (12 items covering Display, Control Center, Tracking, Audio)
  const toggles = [
    // Row 1: 6-DOF, Travel, Calibrate, Snap Grid
    { label: '🧭 6-DOF', w: 0.20, x: -0.321, y: -0.095, accent: '#30d158', active: () => !!(ctx.web6dofOn && ctx.web6dofOn()), act: () => ctx.setWeb6dof && ctx.setWeb6dof(!ctx.web6dofOn()) },
    { label: '✈️ Travel', w: 0.20, x: -0.107, y: -0.095, accent: '#30d158', active: () => !!(ctx.travelModeOn && ctx.travelModeOn()), act: () => ctx.setTravelMode && ctx.setTravelMode(!ctx.travelModeOn()) },
    { label: '🎯 Calibrate', w: 0.20, x: 0.107, y: -0.095, active: () => false, act: () => { api.close(); ctx.launch('calibrate'); } },
    { label: '🧲 Snap Grid', w: 0.20, x: 0.321, y: -0.095, active: () => ctx.snapGridOn(), act: () => ctx.setSnapGrid(!ctx.snapGridOn()) },
    // Row 2: Hands, Gaze-Pinch, 1/2 Hand, UDP 5005
    { label: '✋ Hands', w: 0.20, x: -0.321, y: -0.155, active: () => ctx.handsOn(), act: () => ctx.setHands(!ctx.handsOn()) },
    { label: '👁 Gaze-Pinch', w: 0.20, x: -0.107, y: -0.155, active: () => !!(ctx.gazePinchOn && ctx.gazePinchOn()), act: () => ctx.setGazePinch && ctx.setGazePinch(!ctx.gazePinchOn()) },
    { label: () => (ctx.maxHands && ctx.maxHands() === 1 ? '⚡ 1-Hand' : '🙌 2-Hand'), w: 0.20, x: 0.107, y: -0.155, active: () => !!(ctx.maxHands && ctx.maxHands() === 1), act: () => ctx.setMaxHands && ctx.setMaxHands(ctx.maxHands() === 1 ? 2 : 1) },
    { label: '🎯 6DoF 5005', w: 0.20, x: 0.321, y: -0.155, active: () => !!s.tracker, act: () => ctx.setTracker(!s.tracker) },
    // Row 3: Control Center, Stats HUD, Room Dim, PC Audio
    { label: '🎛️ Control', w: 0.20, x: -0.321, y: -0.215, accent: '#5fd8ff', active: () => false, act: () => { api.close(); ctx.launch('control'); } },
    { label: '📊 Stats HUD', w: 0.20, x: -0.107, y: -0.215, accent: '#30d158', active: () => !!(ctx.diagnosticsOn && ctx.diagnosticsOn()), act: () => ctx.setDiagnostics && ctx.setDiagnostics(!ctx.diagnosticsOn()) },
    { label: '🌑 Room Dim', w: 0.20, x: 0.107, y: -0.215, accent: '#ffd60a', active: () => !!(ctx.focusDimOn && ctx.focusDimOn()), act: () => ctx.setFocusDim && ctx.setFocusDim(!ctx.focusDimOn()) },
    { label: '🎧 PC Audio', w: 0.20, x: 0.321, y: -0.215, active: () => !!s.pcAudio, act: () => ctx.setPcAudio(!s.pcAudio) },
    // Row 4: Jarvis Wake, Shot, Auto-Boot, Reset Positions
    { label: '“Jarvis”', w: 0.20, x: -0.321, y: -0.275, active: () => !!s.jarvisWake, act: () => { ctx.jarvis.setWake(!s.jarvisWake); ctx.toast(s.jarvisWake ? 'Say "Jarvis" any time' : 'Wake word off · tap JARVIS to talk', 2200); } },
    { label: '📸 Screenshot', w: 0.20, x: -0.107, y: -0.275, active: () => false, act: () => ctx.captureScreenshot && ctx.captureScreenshot() },
    { label: '💾 Auto-Boot', w: 0.20, x: 0.107, y: -0.275, accent: '#30d158', active: () => !!(ctx.autoRestoreOn && ctx.autoRestoreOn()), act: () => ctx.setAutoRestore && ctx.setAutoRestore(!ctx.autoRestoreOn()) },
    { label: '📌 Reset Pos', w: 0.20, x: 0.321, y: -0.275, active: () => false, act: () => ctx.clearSavedLayouts && ctx.clearSavedLayouts() },
  ].map((tg, i, all) => {
    const b = pillButton(ctx, {
      w: tg.w, h: 0.048, label: tg.label, active: tg.active, accent: tg.accent || '#5fd8ff',
      onSelect: () => {
        tg.act();
        all.forEach((x) => x.btn && x.btn.userData.redraw());
        win.redraw();
      },
    });
    tg.btn = b;
    b.position.set(tg.x, tg.y, 0);
    win.content.add(b);
    return tg;
  });

  // Multi-Window Workspace Layouts: Study / Coding / Movie (Load + Save)
  const layoutBtns = [];
  LAYOUT_PRESETS.forEach((name, i) => {
    const x = -0.275 + i * 0.275;
    const loadBtn = pillButton(ctx, {
      w: 0.25, h: 0.048,
      label: () => `${hasSavedLayout(name) ? '★ ' : ''}${name}`,
      accent: '#30d158',
      onSelect: () => ctx.loadLayout(name),
    });
    loadBtn.position.set(x, -0.388, 0);

    const saveBtn = pillButton(ctx, {
      w: 0.21, h: 0.040,
      label: `Save ${name}`,
      onSelect: () => {
        ctx.saveLayout(name);
        layoutBtns.forEach((b) => b.userData.redraw());
      },
    });
    saveBtn.position.set(x, -0.440, 0);
    win.content.add(loadBtn, saveBtn);
    layoutBtns.push(loadBtn, saveBtn);
  });

  // Bottom row: Full OS Restart button
  const restartBtn = pillButton(ctx, {
    w: 0.48, h: 0.058,
    label: '🔄 Restart VR-X OS',
    active: () => true,
    accent: '#2b95ff',
    onSelect: () => {
      api.close();
      if (ctx.restartOS) ctx.restartOS();
    },
  });
  restartBtn.position.set(0, -0.525, 0);
  win.content.add(restartBtn);

  const api = {
    group: win.group,
    get isOpen() { return presence.open; },
    open() {
      win.redraw();
      camBtns.forEach((x) => x.userData.redraw());
      toggles.forEach((x) => x.btn.userData.redraw());
      layoutBtns.forEach((x) => x.userData.redraw());
      placeInFront(ctx, win.group, 1.48);
      presence.show();
    },
    close() { presence.hide(); },
    update(t, dt) { presence.update(dt); },
  };
  return api;
}
