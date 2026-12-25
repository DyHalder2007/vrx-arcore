// Widgets: a big clock, a world clock, a system panel, and a Pomodoro focus timer floating around you.
import { makeWindow, pillButton, placeInFront, Presence, font } from '../ui.js';

const CITIES = [
  ['Mumbai', 'Asia/Kolkata'], ['Dubai', 'Asia/Dubai'], ['London', 'Europe/London'],
  ['New York', 'America/New_York'], ['Tokyo', 'Asia/Tokyo'],
];

export function createWidgets(ctx) {
  const widgets = [];

  function widget(w, h, yaw, y, draw) {
    const win = makeWindow(ctx, { w, h, draw, onClose: () => { p.hide(); } });
    ctx.world.add(win.group);
    const p = new Presence(win.group);
    const item = { win, p, yaw, y };
    widgets.push(item);
    return item;
  }

  // 1. Clock
  widget(0.42, 0.25, 0.62, 0.05, (c, W, H, u) => {
    const d = new Date();
    c.textAlign = 'center';
    c.fillStyle = '#fff';
    c.textBaseline = 'middle';
    c.font = font(200, 9 * u);
    c.fillText(d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), W / 2, H * 0.43);
    c.font = font(600, 2.1 * u);
    c.fillStyle = '#ffb347';
    c.fillText(d.toLocaleDateString([], { weekday: 'long' }).toUpperCase(), W / 2, H * 0.14);
    c.fillStyle = 'rgba(255,255,255,0.7)';
    c.font = font(500, 2.1 * u);
    c.fillText(d.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }), W / 2, H * 0.78);
    // seconds bar
    const sec = d.getSeconds() / 60;
    c.fillStyle = 'rgba(255,255,255,0.12)';
    c.fillRect(W * 0.15, H * 0.9, W * 0.7, 0.4 * u);
    c.fillStyle = '#ffb347';
    c.fillRect(W * 0.15, H * 0.9, W * 0.7 * sec, 0.4 * u);
  });

  // 2. World clock
  widget(0.42, 0.34, -0.62, 0.05, (c, W, H, u) => {
    c.fillStyle = '#fff';
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    c.font = font(700, 2.6 * u);
    c.fillText('World Clock', 3.5 * u, 4.2 * u);
    const now = new Date();
    CITIES.forEach(([name, tz], i) => {
      const y = 10 * u + i * 5.2 * u;
      let time = '';
      let day = '';
      try {
        time = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: tz });
        day = now.toLocaleDateString([], { weekday: 'short', timeZone: tz });
      } catch (_) { time = '--:--'; }
      c.textAlign = 'left';
      c.fillStyle = '#fff';
      c.font = font(600, 2.3 * u);
      c.fillText(name, 3.5 * u, y);
      c.fillStyle = 'rgba(255,255,255,0.5)';
      c.font = font(500, 1.6 * u);
      c.fillText(day, 3.5 * u + c.measureText(name).width * 0 + 17 * u, y);
      c.textAlign = 'right';
      c.fillStyle = '#5fd8ff';
      c.font = font(600, 2.6 * u);
      c.fillText(time, W - 3.5 * u, y);
    });
  });

  // 3. System
  widget(0.4, 0.2, 0, 0.42, (c, W, H, u) => {
    const v = ctx.stats();
    c.fillStyle = '#fff';
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    c.font = font(700, 2.4 * u);
    c.fillText('System', 3.5 * u, 3.8 * u);
    const items = [['FPS', v.fps], ['Camera', v.camera], ['World', v.world]];
    items.forEach(([k, val], i) => {
      const y = 8.8 * u + i * 3.6 * u;
      c.textAlign = 'left';
      c.fillStyle = 'rgba(255,255,255,0.6)';
      c.font = font(500, 1.9 * u);
      c.fillText(k, 3.5 * u, y);
      c.textAlign = 'right';
      c.fillStyle = '#fff';
      c.font = font(600, 1.9 * u);
      c.fillText(String(val), W - 3.5 * u, y);
    });
  });

  // 4. Pomodoro Focus Timer
  let pomRunning = false;
  let pomBreak = false;
  let pomLeft = 25 * 60;
  const pomWin = widget(0.46, 0.30, 0, -0.34, (c, W, H, u) => {
    const mm = String(Math.floor(pomLeft / 60)).padStart(2, '0');
    const ss = String(pomLeft % 60).padStart(2, '0');
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillStyle = pomBreak ? '#30d158' : '#ff9f0a';
    c.font = font(700, 2.2 * u);
    c.fillText(pomBreak ? '☕ Break Timer' : '🍅 Focus Timer', 3.4 * u, 3.8 * u);
    c.textAlign = 'center';
    c.fillStyle = '#fff';
    c.font = font(200, 8.2 * u);
    c.fillText(`${mm}:${ss}`, W / 2, H * 0.44);
  });
  const pomStartBtn = pillButton(ctx, {
    w: 0.14, h: 0.046, label: () => (pomRunning ? '⏸ Pause' : '▶ Start'),
    active: () => pomRunning, accent: '#30d158',
    onSelect: () => { pomRunning = !pomRunning; pomStartBtn.userData.redraw(); pomWin.win.redraw(); },
  });
  pomStartBtn.position.set(-0.135, -0.095, 0);
  const pomModeBtn = pillButton(ctx, {
    w: 0.13, h: 0.046, label: () => (pomBreak ? '25m' : '5m'),
    onSelect: () => {
      pomBreak = !pomBreak;
      pomRunning = false;
      pomLeft = (pomBreak ? 5 : 25) * 60;
      pomStartBtn.userData.redraw();
      pomModeBtn.userData.redraw();
      pomWin.win.redraw();
    },
  });
  pomModeBtn.position.set(0.01, -0.095, 0);
  const pomResetBtn = pillButton(ctx, {
    w: 0.12, h: 0.046, label: '↺ Reset',
    onSelect: () => {
      pomRunning = false;
      pomLeft = (pomBreak ? 5 : 25) * 60;
      pomStartBtn.userData.redraw();
      pomWin.win.redraw();
    },
  });
  pomResetBtn.position.set(0.145, -0.095, 0);
  pomWin.win.content.add(pomStartBtn, pomModeBtn, pomResetBtn);

  let lastSec = -1;
  return {
    get groups() { return widgets.map((w) => w.win.group); },
    get isOpen() { return widgets.some((w) => w.p.open); },
    open() {
      for (const w of widgets) {
        placeInFront(ctx, w.win.group, 1.7, { yaw: w.yaw, y: w.y });
        w.win.redraw();
        w.p.show();
      }
    },
    close() { for (const w of widgets) w.p.hide(); },
    update(t, dt) {
      const sec = Math.floor(Date.now() / 1000);
      const tick = sec !== lastSec;
      lastSec = sec;
      if (tick && pomRunning) {
        if (pomLeft > 0) pomLeft--;
        if (pomLeft === 0) {
          pomRunning = false;
          pomStartBtn.userData.redraw();
          ctx.sound.blip(880, 0.18, 0.07, 'sine', 1.25);
          ctx.toast(pomBreak ? '☕ Break finished! Ready to focus.' : '🍅 Focus session complete! Take a 5-min break.', 3200);
        }
      }
      for (const w of widgets) {
        w.p.update(dt);
        if (tick && w.win.group.visible) w.win.redraw();
      }
    },
  };
}
