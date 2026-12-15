// Display app: tune the headset fit from inside VR (no need to take the phone out).
import { makeWindow, iconButton, pillButton, placeInFront, Presence, font } from '../ui.js';

export function createDisplayApp(ctx) {
  const s = ctx.settings;
  const rows = [
    { label: 'Lens distance', hint: 'Seeing double? Change this', key: () => 'lens', min: 50, max: 76, step: 1, fmt: (v) => `${v} mm` },
    { label: 'Camera picture size', hint: 'Smaller = less zoomed in', key: () => ctx.sizeKey(), min: 35, max: 100, step: 3, fmt: (v) => `${v}%` },
    { label: 'Field of view correction', hint: 'If things slide when you turn', key: () => 'fovAdj', min: 75, max: 125, step: 2, fmt: (v) => `${v}%` },
  ];
  const ROW_Y = [0.13, 0.035, -0.06];

  const win = makeWindow(ctx, {
    w: 0.82, h: 0.56,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      const yOf = (m) => H / 2 - m * 100 * u;
      c.fillStyle = '#fff';
      c.textBaseline = 'alphabetic';
      c.font = font(700, 3.4 * u);
      c.fillText('Display', 4 * u, 6.5 * u);
      c.textBaseline = 'middle';
      rows.forEach((r, i) => {
        const y = yOf(ROW_Y[i]);
        c.fillStyle = '#fff';
        c.textAlign = 'left';
        c.font = font(600, 2.2 * u);
        c.fillText(r.label, 4 * u, y - 1.2 * u);
        c.fillStyle = 'rgba(255,255,255,0.55)';
        c.font = font(500, 1.6 * u);
        c.fillText(r.hint, 4 * u, y + 1.7 * u);
        c.fillStyle = '#5fd8ff';
        c.textAlign = 'center';
        c.font = font(700, 2.6 * u);
        c.fillText(r.fmt(s[r.key()]), W / 2 + 21 * u, y);
      });
      c.textAlign = 'left';
      c.fillStyle = '#fff';
      c.font = font(600, 2.2 * u);
      c.fillText('Camera', 4 * u, yOf(-0.155));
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
    const minus = iconButton(ctx, { size: 0.062, icon: 'minus', onSelect: () => change(-1) });
    const plus = iconButton(ctx, { size: 0.062, icon: 'plus', onSelect: () => change(1) });
    minus.position.set(0.1, ROW_Y[i], 0);
    plus.position.set(0.32, ROW_Y[i], 0);
    win.content.add(minus, plus);
  });

  const camBtns = [['ultra', 'Ultra-wide 0.5×'], ['main', 'Main 1×']].map(([id, label], i) => {
    const b = pillButton(ctx, {
      w: 0.2, h: 0.06, label,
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
    b.position.set(0.0 + i * 0.22, -0.155, 0);
    win.content.add(b);
    return b;
  });

  // Interaction switches: hands, follow mode, "Jarvis" wake word, recenter.
  const toggles = [
    { label: '✋ Hands', active: () => ctx.handsOn(), act: () => ctx.setHands(!ctx.handsOn()) },
    { label: '🧲 Follow me', active: () => ctx.follow(), act: () => ctx.setFollow(!ctx.follow()) },
    { label: '“Jarvis”', active: () => !!s.jarvisWake, act: () => { ctx.jarvis.setWake(!s.jarvisWake); ctx.toast(s.jarvisWake ? 'Say "Jarvis" any time' : 'Wake word off · tap JARVIS to talk', 2200); } },
    { label: 'Recenter', active: () => false, act: () => ctx.recenter() },
  ].map((tg, i, all) => {
    const b = pillButton(ctx, { w: 0.18, h: 0.06, label: tg.label, active: tg.active, onSelect: () => { tg.act(); all.forEach((x) => x.btn && x.btn.userData.redraw()); } });
    tg.btn = b;
    b.position.set(-0.29 + i * 0.193, -0.235, 0);
    win.content.add(b);
    return tg;
  });

  const api = {
    get isOpen() { return presence.open; },
    open() { win.redraw(); camBtns.forEach((x) => x.userData.redraw()); toggles.forEach((x) => x.btn.userData.redraw()); placeInFront(ctx, win.group, 1.5); presence.show(); },
    close() { presence.hide(); },
    update(t, dt) { presence.update(dt); },
  };
  return api;
}
