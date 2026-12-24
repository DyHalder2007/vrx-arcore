// Display app: tune the headset fit, calibration wizard, snap grid, and workspace layouts from inside VR.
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
  const ROW_Y = [0.27, 0.18, 0.09, 0.0];

  const win = makeWindow(ctx, {
    w: 0.88, h: 0.94,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      const yOf = (m) => H / 2 - m * 100 * u;
      c.fillStyle = '#fff';
      c.textBaseline = 'alphabetic';
      c.font = font(700, 3.4 * u);
      c.fillText('Display & Workspace', 4 * u, 6.2 * u);
      c.textBaseline = 'middle';
      rows.forEach((r, i) => {
        const y = yOf(ROW_Y[i]);
        c.fillStyle = '#fff';
        c.textAlign = 'left';
        c.font = font(600, 2.05 * u);
        c.fillText(r.label, 4 * u, y - 1.15 * u);
        c.fillStyle = 'rgba(255,255,255,0.55)';
        c.font = font(500, 1.5 * u);
        c.fillText(r.hint, 4 * u, y + 1.55 * u);
        c.fillStyle = '#5fd8ff';
        c.textAlign = 'center';
        c.font = font(700, 2.4 * u);
        c.fillText(r.fmt(s[r.key()]), W / 2 + 21 * u, y);
      });
      c.textAlign = 'left';
      c.fillStyle = '#fff';
      c.font = font(600, 2.05 * u);
      c.fillText('Camera', 4 * u, yOf(-0.09));
      c.fillStyle = 'rgba(255,255,255,0.72)';
      c.font = font(700, 1.75 * u);
      c.fillText('Workspace Layouts (Tap to Load · Save Current)', 4 * u, yOf(-0.295));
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
    const minus = iconButton(ctx, { size: 0.056, icon: 'minus', onSelect: () => change(-1) });
    const plus = iconButton(ctx, { size: 0.056, icon: 'plus', onSelect: () => change(1) });
    minus.position.set(0.10, ROW_Y[i], 0);
    plus.position.set(0.32, ROW_Y[i], 0);
    win.content.add(minus, plus);
  });

  const camBtns = [['ultra', 'Ultra-wide 0.5×'], ['main', 'Main 1×']].map(([id, label], i) => {
    const b = pillButton(ctx, {
      w: 0.2, h: 0.054, label,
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
    b.position.set(0.0 + i * 0.22, -0.09, 0);
    win.content.add(b);
    return b;
  });

  // Interaction & hardware switches (2 rows of 3)
  const toggles = [
    { label: '🎯 Calibrate', active: () => false, act: () => { api.close(); ctx.launch('calibrate'); } },
    { label: '🧲 Snap Grid', active: () => ctx.snapGridOn(), act: () => ctx.setSnapGrid(!ctx.snapGridOn()) },
    { label: '✋ Hands', active: () => ctx.handsOn(), act: () => ctx.setHands(!ctx.handsOn()) },
    { label: '🎯 6DoF 5005', active: () => !!s.tracker, act: () => ctx.setTracker(!s.tracker) },
    { label: '🎧 PC Audio', active: () => !!s.pcAudio, act: () => ctx.setPcAudio(!s.pcAudio) },
    { label: '“Jarvis”', active: () => !!s.jarvisWake, act: () => { ctx.jarvis.setWake(!s.jarvisWake); ctx.toast(s.jarvisWake ? 'Say "Jarvis" any time' : 'Wake word off · tap JARVIS to talk', 2200); } },
  ].map((tg, i, all) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const b = pillButton(ctx, {
      w: 0.25, h: 0.050, label: tg.label, active: tg.active,
      onSelect: () => { tg.act(); all.forEach((x) => x.btn && x.btn.userData.redraw()); },
    });
    tg.btn = b;
    b.position.set(-0.27 + col * 0.27, -0.175 - row * 0.058, 0);
    win.content.add(b);
    return tg;
  });

  // Multi-Window Workspace Layouts: Study / Coding / Movie (Load + Save)
  const layoutBtns = [];
  LAYOUT_PRESETS.forEach((name, i) => {
    const x = -0.27 + i * 0.27;
    const loadBtn = pillButton(ctx, {
      w: 0.24, h: 0.050,
      label: () => `${hasSavedLayout(name) ? '★ ' : ''}${name}`,
      accent: '#30d158',
      onSelect: () => ctx.loadLayout(name),
    });
    loadBtn.position.set(x, -0.345, 0);

    const saveBtn = pillButton(ctx, {
      w: 0.20, h: 0.042,
      label: `Save ${name}`,
      onSelect: () => {
        ctx.saveLayout(name);
        layoutBtns.forEach((b) => b.userData.redraw());
      },
    });
    saveBtn.position.set(x, -0.405, 0);
    win.content.add(loadBtn, saveBtn);
    layoutBtns.push(loadBtn, saveBtn);
  });

  const api = {
    group: win.group,
    get isOpen() { return presence.open; },
    open() {
      win.redraw();
      camBtns.forEach((x) => x.userData.redraw());
      toggles.forEach((x) => x.btn.userData.redraw());
      layoutBtns.forEach((x) => x.userData.redraw());
      placeInFront(ctx, win.group, 1.5);
      presence.show();
    },
    close() { presence.hide(); },
    update(t, dt) { presence.update(dt); },
  };
  return api;
}
