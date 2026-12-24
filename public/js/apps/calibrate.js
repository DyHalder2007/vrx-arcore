// One-Tap In-VR IPD & Lens Calibration Wizard.
// Displays a head-locked optical alignment grid + center stereo crosshair so you can tune
// Lens IPD (zero double-vision), Barrel Distortion (straight outer lines), and Camera Size
// while wearing the headset.
import * as THREE from 'three';
import { canvasPlane, drawGlass, iconButton, pillButton, Presence, font } from '../ui.js';

export function createCalibrateWizard(ctx) {
  const s = ctx.settings;
  const group = new THREE.Group();
  group.position.set(0, 0, -1.55);
  ctx.camera.add(group);
  const presence = new Presence(group);

  // Full-field optical calibration grid + stereo fusion crosshair
  const chart = canvasPlane(1.38, 0.86, null, { ppm: 700 });
  ctx.gaze.add(chart, { noSnap: true });
  group.add(chart);

  function drawChart() {
    chart.userData.redraw((c, W, H, u) => {
      drawGlass(c, W, H, 2.5 * u, { tint: [8, 14, 24], alpha: 0.72, border: 0.55 });
      // Straight-line optical grid for checking 45 mm lens barrel distortion
      c.strokeStyle = 'rgba(95, 216, 255, 0.34)';
      c.lineWidth = Math.max(1.5, W / 700);
      const cols = 12;
      const rows = 8;
      for (let i = 1; i < cols; i++) {
        const x = (W / cols) * i;
        c.beginPath(); c.moveTo(x, 4); c.lineTo(x, H - 4); c.stroke();
      }
      for (let j = 1; j < rows; j++) {
        const y = (H / rows) * j;
        c.beginPath(); c.moveTo(4, y); c.lineTo(W - 4, y); c.stroke();
      }
      // Concentric rings around center
      const cx = W / 2;
      const cy = H * 0.43;
      c.strokeStyle = 'rgba(255, 255, 255, 0.42)';
      for (const r of [H * 0.10, H * 0.20, H * 0.30]) {
        c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.stroke();
      }
      // High-contrast center stereo fusion crosshair (adjust IPD until this is ONE sharp cross)
      c.strokeStyle = '#30d158';
      c.lineWidth = Math.max(3, W / 320);
      const L = H * 0.075;
      c.beginPath();
      c.moveTo(cx - L, cy); c.lineTo(cx + L, cy);
      c.moveTo(cx, cy - L); c.lineTo(cx, cy + L);
      c.stroke();
      c.fillStyle = '#ffffff';
      c.beginPath(); c.arc(cx, cy, H * 0.012, 0, Math.PI * 2); c.fill();

      // Title + brief guidance
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#ffffff';
      c.font = font(700, 3.0 * u);
      c.fillText('Lens & IPD Calibration', cx, 4.4 * u);
      c.fillStyle = 'rgba(215, 240, 255, 0.88)';
      c.font = font(500, 1.75 * u);
      c.fillText('Fuse the green center cross (IPD) · Straighten outer lines (Barrel)', cx, 8.2 * u);

      // Live readout strip above the controls
      const sizeVal = s[ctx.sizeKey()];
      const readout = `IPD: ${s.lens} mm   ·   Barrel: ${(s.barrel / 100).toFixed(2)}   ·   Size: ${sizeVal}%`;
      c.fillStyle = '#5fd8ff';
      c.font = font(700, 2.25 * u);
      c.fillText(readout, cx, H * 0.72);
    });
  }

  const controls = [
    { label: 'IPD',    x: -0.40, key: () => 'lens',        min: 50, max: 76,  step: 1 },
    { label: 'Barrel', x:  0.00, key: () => 'barrel',      min: 0,  max: 45,  step: 2 },
    { label: 'Size',   x:  0.40, key: () => ctx.sizeKey(), min: 35, max: 100, step: 3 },
  ];

  controls.forEach((ctrl) => {
    const stepVal = (dir) => {
      const k = ctrl.key();
      s[k] = Math.min(ctrl.max, Math.max(ctrl.min, s[k] + dir * ctrl.step));
      ctx.saveSettings();
      drawChart();
      ctx.sound.tick();
    };
    const minus = iconButton(ctx, { size: 0.068, icon: 'minus', onSelect: () => stepVal(-1) });
    const plus = iconButton(ctx, { size: 0.068, icon: 'plus', onSelect: () => stepVal(1) });
    const tag = pillButton(ctx, { w: 0.14, h: 0.056, label: ctrl.label, onSelect: () => {} });
    minus.position.set(ctrl.x - 0.115, -0.27, 0.015);
    tag.position.set(ctrl.x, -0.27, 0.015);
    plus.position.set(ctrl.x + 0.115, -0.27, 0.015);
    group.add(minus, tag, plus);
  });

  const resetBtn = pillButton(ctx, {
    w: 0.22, h: 0.062, label: 'Reset Defaults',
    onSelect: () => {
      s.lens = 62;
      s.barrel = 22;
      s[ctx.sizeKey()] = ctx.activeCam() === 'ultra' ? 100 : 62;
      ctx.saveSettings();
      drawChart();
      ctx.toast('Lens settings reset', 1500);
    },
  });
  resetBtn.position.set(-0.15, -0.36, 0.015);

  const doneBtn = pillButton(ctx, {
    w: 0.22, h: 0.062, label: 'Done ✓', active: () => true, accent: '#30d158',
    onSelect: () => api.close(),
  });
  doneBtn.position.set(0.15, -0.36, 0.015);
  group.add(resetBtn, doneBtn);

  const api = {
    group,
    get isOpen() { return presence.open; },
    open() {
      drawChart();
      presence.show();
      ctx.sound.whoosh();
    },
    close() {
      presence.hide();
    },
    update(t, dt) {
      presence.update(dt);
    },
  };
  return api;
}
