// Windows 11-Style Full OS Restart Window (stereo-centered in both VR eyes).
// Renders a fluent dark-blue backdrop, smooth spinning Windows 11 progress ring,
// phased status text, and performs a clean full OS reload with auto-boot back into VR.
import * as THREE from 'three';
import { font } from './ui.js';

export function createRestartScreen(ctx) {
  const cv = document.createElement('canvas');
  cv.width = 1024;
  cv.height = 640;
  const c = cv.getContext('2d');
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  // Large curved/flat stereo-locked plane filling your view comfortably
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.625), mat);
  mesh.position.set(0, 0, -1.05);
  mesh.renderOrder = 10050;
  mesh.frustumCulled = false;
  mesh.visible = false;
  ctx.camera.add(mesh);

  let active = false;
  let elapsed = 0;
  let triggeredReload = false;
  let onPerformReload = null;

  function drawFrame(t, fadeBlack) {
    const W = cv.width;
    const H = cv.height;

    // Windows 11 fluent deep blue-slate radial backdrop
    const bg = c.createRadialGradient(W * 0.5, H * 0.45, 40, W * 0.5, H * 0.5, W * 0.72);
    bg.addColorStop(0, '#0c4a8c');
    bg.addColorStop(0.55, '#072a54');
    bg.addColorStop(1, '#041226');
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);

    // Subtle Windows 11 fluent glass card center glow
    const cx = W * 0.5;
    const cy = H * 0.43;

    // Windows 11 smooth variable-arc spinner (matches Win11 Fluent ProgressRing)
    const r = 34;
    const rot = t * 4.4;
    const sweep = 0.55 + 0.42 * Math.sin(t * 2.8);
    c.save();
    c.lineCap = 'round';
    c.lineWidth = 6.5;
    // Faint track ring
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    c.stroke();
    // Bright animated arc
    c.beginPath();
    c.arc(cx, cy, r, rot, rot + sweep * Math.PI * 1.45);
    c.strokeStyle = '#ffffff';
    c.shadowColor = 'rgba(120, 210, 255, 0.75)';
    c.shadowBlur = 14;
    c.stroke();
    c.restore();

    // Status message (phased like Windows 11 Restart)
    let title = 'Restarting';
    let sub = 'Closing apps and saving settings…';
    if (t >= 1.0 && t < 2.2) {
      title = 'Restarting';
      sub = 'VR-X Spatial OS is restarting…';
    } else if (t >= 2.2) {
      title = 'Restarting';
      sub = 'Please wait…';
    }

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#ffffff';
    c.font = font(600, 34);
    c.fillText(title, cx, cy + 78);

    c.fillStyle = 'rgba(220, 238, 255, 0.85)';
    c.font = font(400, 22);
    c.fillText(sub, cx, cy + 122);

    // Subtle footer branding
    c.fillStyle = 'rgba(180, 215, 255, 0.45)';
    c.font = font(500, 16);
    c.fillText('VR-X OS  ·  6-DOF Mixed Reality', cx, H - 46);

    // Smooth fade to black right before reload
    if (fadeBlack > 0) {
      c.fillStyle = `rgba(0, 0, 0, ${Math.min(1, fadeBlack)})`;
      c.fillRect(0, 0, W, H);
    }

    tex.needsUpdate = true;
  }

  return {
    get isActive() { return active; },
    start(reloadCallback) {
      if (active) return;
      active = true;
      elapsed = 0;
      triggeredReload = false;
      onPerformReload = reloadCallback;
      mesh.visible = true;
      mat.opacity = 0;
      if (ctx.gaze) ctx.gaze.hideReticles = true;
      if (ctx.sound && ctx.sound.blip) {
        ctx.sound.blip(520, 0.12, 0.04, 'sine', 0.72);
      }
      drawFrame(0, 0);
    },
    update(t, dt) {
      if (!active) return;
      elapsed += Math.min(0.05, dt);
      const fadeIn = Math.min(1, elapsed / 0.35);
      const fadeBlack = elapsed > 2.35 ? (elapsed - 2.35) / 0.55 : 0;
      mat.opacity = fadeIn;
      drawFrame(elapsed, fadeBlack);
      if (elapsed >= 2.95 && !triggeredReload) {
        triggeredReload = true;
        if (typeof onPerformReload === 'function') onPerformReload();
      }
    },
  };
}
