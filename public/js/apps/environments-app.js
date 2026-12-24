// Environments app: pick a world and how immersed you are (like a Digital Crown).
import * as THREE from 'three';
import { makeWindow, makeButton, iconButton, placeInFront, Presence, roundRect, font, fitText, EMOJI_FONT } from '../ui.js';
import { ENVIRONMENTS } from '../environments.js';

export function createEnvironmentsApp(ctx) {
  const W = 1.16;
  const H = 0.52;
  const win = makeWindow(ctx, {
    w: W, h: H,
    onClose: () => api.close(),
    draw: (c, CW, CH, u) => {
      c.fillStyle = '#fff';
      c.textBaseline = 'alphabetic';
      c.font = font(700, 3.4 * u);
      c.fillText('Environments', 4 * u, 6.5 * u);
      c.fillStyle = 'rgba(255,255,255,0.6)';
      c.font = font(500, 1.9 * u);
      c.fillText('Look at a world to enter it. Blend it with your room using Immersion.', 4 * u, 9.6 * u);
      c.fillStyle = 'rgba(160,220,255,0.75)';
      c.font = font(700, 1.5 * u);
      c.fillText('REAL PLACES · 360° PHOTOS', 4 * u, 12.6 * u);
      c.fillText('DREAM WORLDS', 4 * u, 26.8 * u);
      // immersion bar
      const imm = ctx.immersion.target;
      const y = CH / 2 + 19 * u;
      const x0 = CW / 2 - 24 * u;
      const bw = 48 * u;
      c.font = font(600, 2.1 * u);
      c.fillStyle = '#fff';
      c.textBaseline = 'middle';
      c.fillText('Immersion', 4 * u, y);
      roundRect(c, x0, y - 0.9 * u, bw, 1.8 * u, 0.9 * u);
      c.fillStyle = 'rgba(255,255,255,0.15)';
      c.fill();
      if (imm > 0) {
        roundRect(c, x0, y - 0.9 * u, Math.max(1.8 * u, bw * imm), 1.8 * u, 0.9 * u);
        const g = c.createLinearGradient(x0, 0, x0 + bw, 0);
        g.addColorStop(0, '#5fd8ff');
        g.addColorStop(1, '#b38bff');
        c.fillStyle = g;
        c.fill();
      }
      c.textAlign = 'right';
      c.fillText(imm === 0 ? 'Passthrough' : `${Math.round(imm * 100)}%`, CW - 4 * u, y);
      c.textAlign = 'left';
    },
  });
  ctx.world.add(win.group);
  const presence = new Presence(win.group);

  // Two rows: real places (360° photos, with their own thumbnails) and the generated worlds.
  const real = ENVIRONMENTS.filter((e) => e.real);
  const dream = [{ id: 'pass', name: 'Passthrough', icon: '👁️', grad: ['#3a4050', '#7b8497', '#c5ccd8'] }, ...ENVIRONMENTS.filter((e) => !e.real && !e.hidden)];
  const TW = 0.125;
  const TH = 0.105;
  const GAP = 0.012;
  const tileBtns = [];
  const addRow = (row, y) => row.forEach((tdef, i) => {
    const active = () => (tdef.id === 'pass' ? ctx.immersion.target === 0 : ctx.immersion.target > 0 && ctx.env.currentId === tdef.id);
    let img = null;
    const btn = makeButton(ctx, {
      w: TW, h: TH, ppm: 1300,
      onSelect: () => {
        if (tdef.id === 'pass') ctx.immersion.set(0);
        else ctx.setEnvironment(tdef.id);
      },
      draw: (c, CW, CH) => {
        const on = active();
        c.save();
        roundRect(c, 3, 3, CW - 6, CH - 6, CW * 0.09);
        c.clip();
        if (img && img.complete && img.naturalWidth) {
          // cover: the middle of the panorama (what's in front of you when you arrive)
          const s = Math.max(CW / img.naturalWidth, CH / img.naturalHeight) * 1.6;
          const w = img.naturalWidth * s;
          const h = img.naturalHeight * s;
          c.drawImage(img, (CW - w) / 2, (CH - h) / 2, w, h);
        } else {
          const g = c.createLinearGradient(0, 0, 0, CH);
          (tdef.grad || ['#1a2330', '#2c3a4c']).forEach((col, k, a) => g.addColorStop(k / (a.length - 1), col));
          c.fillStyle = g;
          c.fillRect(0, 0, CW, CH);
          if (tdef.icon) {
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.font = `${Math.round(CH * 0.4)}px ${EMOJI_FONT}`;
            c.fillText(tdef.icon, CW / 2, CH * 0.4);
          }
        }
        const shade = c.createLinearGradient(0, CH * 0.5, 0, CH);
        shade.addColorStop(0, 'rgba(0,0,0,0)');
        shade.addColorStop(1, 'rgba(0,0,0,0.7)');
        c.fillStyle = shade;
        c.fillRect(0, 0, CW, CH);
        c.restore();
        roundRect(c, 3, 3, CW - 6, CH - 6, CW * 0.09);
        c.lineWidth = on ? CW * 0.03 : 3;
        c.strokeStyle = on ? '#ffffff' : 'rgba(255,255,255,0.3)';
        c.stroke();
        c.fillStyle = '#fff';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        fitText(c, tdef.name, 700, CH * 0.15, CW * 0.88);
        c.fillText(tdef.name, CW / 2, CH * 0.84);
      },
    });
    if (tdef.thumb) {
      img = new Image();
      img.onload = () => btn.userData.redraw();
      img.src = tdef.thumb;
    }
    btn.position.set((i - (row.length - 1) / 2) * (TW + GAP), y, 0);
    btn.userData.active = active;
    win.content.add(btn);
    tileBtns.push(btn);
  });
  addRow(real, 0.075);
  addRow(dream, -0.062);

  const minus = iconButton(ctx, { size: 0.055, icon: 'minus', onSelect: () => ctx.immersion.step(-1) });
  const plus = iconButton(ctx, { size: 0.055, icon: 'plus', onSelect: () => ctx.immersion.step(1) });
  minus.position.set(-0.3, -0.19, 0);
  plus.position.set(0.3, -0.19, 0);
  win.content.add(minus, plus);

  let sig = '';
  const api = {
    group: win.group,
    get isOpen() { return presence.open; },
    open() { placeInFront(ctx, win.group, 1.55); presence.show(); },
    close() { presence.hide(); },
    update(t, dt) {
      presence.update(dt);
      if (!win.group.visible) return;
      const s = `${ctx.env.currentId}|${ctx.immersion.target}`;
      if (s !== sig) {
        sig = s;
        win.redraw();
        for (const b of tileBtns) b.userData.redraw();
      }
    },
  };
  return api;
}
