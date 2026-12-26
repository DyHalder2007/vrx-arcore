// Spatial Photos & 180° Curved Panorama Viewer: pick photos from phone/laptop or browse
// built-in scenic panoramas, toggle 180° curved wrap vs flat frame, and dim room lights.
import * as THREE from 'three';
import { makeWindow, registerCurvedPanel, pillButton, placeInFront, Presence, font } from '../ui.js';

const SIZES = [
  { name: 'Medium', w: 1.75, d: 1.85 },
  { name: 'Large', w: 2.55, d: 2.25 },
  { name: 'Panorama', w: 3.60, d: 2.35 },
];

function makeScenicCanvas(kind) {
  const cv = document.createElement('canvas');
  cv.width = 1600;
  cv.height = 720;
  const c = cv.getContext('2d');
  const W = cv.width;
  const H = cv.height;

  if (kind === 'aurora') {
    const sky = c.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#040b1a');
    sky.addColorStop(0.55, '#0b2438');
    sky.addColorStop(1, '#06131f');
    c.fillStyle = sky;
    c.fillRect(0, 0, W, H);
    for (let i = 0; i < 4; i++) {
      const g = c.createLinearGradient(0, H * 0.1, W, H * 0.5);
      g.addColorStop(0, 'rgba(30,255,170,0)');
      g.addColorStop(0.35 + i * 0.12, i % 2 ? 'rgba(65,245,190,0.34)' : 'rgba(130,90,255,0.28)');
      g.addColorStop(1, 'rgba(30,255,170,0)');
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(0, H * (0.28 + i * 0.05));
      for (let x = 0; x <= W; x += 40) {
        c.lineTo(x, H * (0.22 + i * 0.04) + Math.sin(x * 0.006 + i * 1.4) * 55);
      }
      c.lineTo(W, H * 0.62);
      c.lineTo(0, H * 0.62);
      c.closePath();
      c.fill();
    }
    c.fillStyle = '#07101c';
    c.beginPath();
    c.moveTo(0, H);
    for (let x = 0; x <= W; x += 25) {
      const y = H * 0.64 - Math.abs(Math.sin(x * 0.0045)) * 125 - Math.cos(x * 0.011) * 32;
      c.lineTo(x, y);
    }
    c.lineTo(W, H);
    c.closePath();
    c.fill();
  } else if (kind === 'sunset') {
    const sky = c.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#1c1b4b');
    sky.addColorStop(0.45, '#b6465f');
    sky.addColorStop(0.72, '#f59e42');
    sky.addColorStop(1, '#201326');
    c.fillStyle = sky;
    c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(255,235,170,0.9)';
    c.beginPath();
    c.arc(W * 0.5, H * 0.56, 74, 0, Math.PI * 2);
    c.fill();
    for (let layer = 0; layer < 3; layer++) {
      c.fillStyle = ['#472145', '#2a1533', '#130b1c'][layer];
      c.beginPath();
      c.moveTo(0, H);
      for (let x = 0; x <= W; x += 24) {
        const y = H * (0.60 + layer * 0.08) - Math.abs(Math.sin(x * (0.003 + layer * 0.0015) + layer)) * (110 - layer * 25);
        c.lineTo(x, y);
      }
      c.lineTo(W, H);
      c.closePath();
      c.fill();
    }
  } else {
    const bg = c.createRadialGradient(W * 0.52, H * 0.45, 30, W * 0.5, H * 0.5, W * 0.6);
    bg.addColorStop(0, '#3a1f6e');
    bg.addColorStop(0.4, '#13224a');
    bg.addColorStop(1, '#04060d');
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);
    for (let i = 0; i < 360; i++) {
      const sx = ((i * 7919) % W);
      const sy = ((i * 6271) % H);
      const r = (i % 5 === 0) ? 2.1 : 1.1;
      c.fillStyle = `rgba(255,255,255,${0.35 + (i % 6) * 0.1})`;
      c.beginPath();
      c.arc(sx, sy, r, 0, Math.PI * 2);
      c.fill();
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

const PRESETS = [
  { name: 'Aurora Ridge (Panorama)', kind: 'aurora', aspect: 1600 / 720 },
  { name: 'Alpine Sunset (Panorama)', kind: 'sunset', aspect: 1600 / 720 },
  { name: 'Deep Space Nebula', kind: 'nebula', aspect: 1600 / 720 },
];

export function createPhotosApp(ctx) {
  const group = new THREE.Group();
  ctx.world.add(group);
  const presence = new Presence(group);

  let sizeIdx = 1;
  let curvedOn = true;
  let lightsDim = false;
  let presetIdx = 0;
  let currentTitle = PRESETS[0].name;
  let currentAspect = PRESETS[0].aspect;
  let userTex = null;

  const presetTex = new Map();
  function getPresetTex(i) {
    const p = PRESETS[i];
    if (!presetTex.has(p.kind)) presetTex.set(p.kind, makeScenicCanvas(p.kind));
    return presetTex.get(p.kind);
  }

  const mat = new THREE.MeshBasicMaterial({ map: getPresetTex(0), transparent: true, opacity: 0.98 });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 36, 1), mat);
  group.add(screen);

  function loadImageUrl(url, title, revoke = false) {
    const img = new Image();
    img.onload = () => {
      if (userTex) userTex.dispose();
      userTex = new THREE.Texture(img);
      userTex.colorSpace = THREE.SRGBColorSpace;
      userTex.minFilter = THREE.LinearFilter;
      userTex.generateMipmaps = false;
      userTex.needsUpdate = true;
      mat.map = userTex;
      mat.needsUpdate = true;
      currentTitle = String(title || 'Photo').replace(/\.[^.]+$/, '').slice(0, 34);
      currentAspect = Math.max(0.5, Math.min(3.4, img.naturalWidth / Math.max(1, img.naturalHeight)));
      layout();
      bar.redraw();
      if (revoke) URL.revokeObjectURL(url);
      ctx.toast(`🖼️ Loaded ${currentTitle}`, 1600);
    };
    img.src = url;
  }

  // Hidden file picker fallback for non-APK browsers
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.style.display = 'none';
  document.body.appendChild(fileInput);
  fileInput.addEventListener('change', () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    loadImageUrl(URL.createObjectURL(f), f.name, true);
  });

  // Native Android photo picker callback (bypasses WebView user-gesture block on VR pinch)
  ctx._onPhotoPicked = (name, dataUrl) => {
    if (dataUrl) loadImageUrl(dataUrl, name, false);
  };

  const bar = makeWindow(ctx, {
    w: 1.06, h: 0.14,
    dragTarget: group,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      c.fillStyle = 'rgba(255,255,255,0.85)';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = font(600, 1.85 * u);
      c.fillText(`🖼️ ${currentTitle}`, W / 2, 2.7 * u);
    },
  });
  group.add(bar.group);

  const curveEntry = registerCurvedPanel(group, { meshes: [screen], childGroups: [], radiusScale: 0.85 });

  const yRow = -0.022;
  const pickBtn = pillButton(ctx, {
    w: 0.175, h: 0.052, label: '📁 Pick Photo', accent: '#30d158',
    onSelect: () => {
      if (window.VRXNative && typeof window.VRXNative.pickPhoto === 'function') {
        try { window.VRXNative.pickPhoto(); return; } catch (_) {}
      }
      fileInput.value = '';
      fileInput.click();
    },
  });
  pickBtn.position.set(-0.405, yRow, 0);

  function stepScene(dir) {
    presetIdx = (presetIdx + dir + PRESETS.length) % PRESETS.length;
    const p = PRESETS[presetIdx];
    mat.map = getPresetTex(presetIdx);
    mat.needsUpdate = true;
    currentTitle = p.name;
    currentAspect = p.aspect;
    layout();
    bar.redraw();
  }

  const nextBtn = pillButton(ctx, {
    w: 0.165, h: 0.052, label: '🌄 Next Scene',
    onSelect: () => stepScene(1),
  });
  nextBtn.position.set(-0.222, yRow, 0);

  const curveBtn = pillButton(ctx, {
    w: 0.185, h: 0.052, label: () => (curvedOn ? '🌀 180° Curve' : '▭ Flat Frame'),
    active: () => curvedOn, accent: '#5fd8ff',
    onSelect: () => {
      curvedOn = !curvedOn;
      curveEntry.radiusScale = curvedOn ? 0.85 : 0;
      if (group.userData.refreshCurve) group.userData.refreshCurve();
      curveBtn.userData.redraw();
    },
  });
  curveBtn.position.set(-0.032, yRow, 0);

  const sizeBtn = pillButton(ctx, {
    w: 0.145, h: 0.052, label: () => SIZES[sizeIdx].name,
    onSelect: () => {
      sizeIdx = (sizeIdx + 1) % SIZES.length;
      layout();
      placeInFront(ctx, group, SIZES[sizeIdx].d, { y: 0.08 });
      sizeBtn.userData.redraw();
    },
  });
  sizeBtn.position.set(0.148, yRow, 0);

  const dimBtn = pillButton(ctx, {
    w: 0.155, h: 0.052, label: '🌑 Lights',
    active: () => lightsDim, accent: '#ffd60a',
    onSelect: () => {
      lightsDim = !lightsDim;
      if (ctx.setDim) ctx.setDim(lightsDim ? 0.65 : 0, 'photos');
      dimBtn.userData.redraw();
    },
  });
  dimBtn.position.set(0.315, yRow, 0);

  bar.content.add(pickBtn, nextBtn, curveBtn, sizeBtn, dimBtn);

  function layout() {
    const s = SIZES[sizeIdx];
    const h = Math.min(1.55, s.w / currentAspect);
    const w = h * currentAspect;
    screen.scale.set(w, h, 1);
    bar.group.position.set(0, -h / 2 - 0.11, 0.04);
    if (group.userData.refreshCurve) group.userData.refreshCurve();
  }
  layout();

  // Vision Pro Photos Gestures: 1-Hand Pinch-Flick (left/right swipe) + Direct 2-Hand Pinch-to-Zoom
  let flickStart = null; // { slot, x, t }
  let flickCooldown = 0;
  let zoomBase = null;   // { sep, scale }

  function updatePhotoGestures(dt) {
    const hands = ctx.hands;
    if (!presence.open || !hands || !hands.enabled || (ctx.gaze && ctx.gaze.drag)) {
      flickStart = null;
      zoomBase = null;
      return;
    }
    const h0 = hands.list[0];
    const h1 = hands.list[1];
    const p0 = !!(h0 && h0.active && h0.pinching);
    const p1 = !!(h1 && h1.active && h1.pinching);

    // 1. Direct Two-Hand Pinch-to-Zoom (spread hands apart to zoom in, bring together to zoom out)
    if (p0 && p1) {
      flickStart = null;
      const sep = Math.max(0.06, Math.hypot(h0.cursor.x - h1.cursor.x, h0.cursor.y - h1.cursor.y));
      if (!zoomBase) {
        zoomBase = { sep, scale: group.scale.x };
        ctx.sound.tick();
      } else {
        const targetS = Math.max(0.55, Math.min(2.5, zoomBase.scale * (sep / zoomBase.sep)));
        const nextS = group.scale.x + (targetS - group.scale.x) * Math.min(1, dt * 16);
        group.scale.setScalar(nextS);
      }
      return;
    }
    zoomBase = null;

    // 2. Single-Hand Pinch-Flick Left/Right to swipe between photos/scenes
    // Ignore flick while pinching a UI button so clicking controls never triggers an accidental swipe.
    if (ctx.gaze && ctx.gaze.pointers) {
      for (const p of ctx.gaze.pointers) {
        if (p.active && p.hovered && p.hovered.userData.gaze && p.hovered.userData.gaze.onSelect) {
          flickStart = null;
          return;
        }
      }
    }
    const now = performance.now();
    if (now < flickCooldown) { flickStart = null; return; }
    const activeH = p0 ? h0 : (p1 ? h1 : null);
    if (activeH) {
      if (!flickStart || flickStart.slot !== activeH.slot) {
        flickStart = { slot: activeH.slot, x: activeH.cursor.x, t: now };
      } else {
        const dx = activeH.cursor.x - flickStart.x;
        const elapsed = now - flickStart.t;
        if (elapsed < 450 && Math.abs(dx) > 0.11) {
          stepScene(dx < 0 ? 1 : -1);
          ctx.sound.whoosh();
          ctx.toast(dx < 0 ? '👉 Next Photo' : '👈 Previous Photo', 1200);
          flickCooldown = now + 520;
          flickStart = null;
        }
      }
    } else {
      flickStart = null;
    }
  }

  const api = {
    group,
    get isOpen() { return presence.open; },
    open() {
      layout();
      placeInFront(ctx, group, SIZES[sizeIdx].d, { y: 0.08 });
      bar.redraw();
      presence.show();
      if (lightsDim && ctx.setDim) ctx.setDim(0.65, 'photos');
      ctx.sound.whoosh();
    },
    close() {
      if (ctx.setDim) ctx.setDim(0, 'photos');
      presence.hide();
    },
    update(t, dt) {
      presence.update(dt);
      updatePhotoGestures(dt);
    },
  };
  return api;
}
