// 3D Holographic J.A.R.V.I.S. Control Panel (Gemini-powered).
// Displays the J.A.R.V.I.S. hologram artwork (assets/jarvis-core.jpg) brought to life
// with true stereo-depth 3D counter-rotating rings, gyroscopic tilt, floating Z-parallax,
// reactive audio/thinking pulse, live Gemini transcript readout, and 5 control buttons.
import * as THREE from 'three';
import {
  makeWindow, pillButton, placeInFront, Presence, font, fitText, damp,
} from '../ui.js';

function makeArcRing(innerR, outerR, thetaStart, thetaLen, color, opacity, z) {
  const geo = new THREE.RingGeometry(innerR, outerR, Math.max(16, Math.round(thetaLen * 20)), 1, thetaStart, thetaLen);
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  });
  const m = new THREE.Mesh(geo, mat);
  m.position.z = z;
  return m;
}

function makeTickRing(radius, count, len, width, color, opacity, z) {
  const group = new THREE.Group();
  group.position.z = z;
  const geo = new THREE.PlaneGeometry(width, len);
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  });
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const tick = new THREE.Mesh(geo, mat);
    tick.position.set(Math.cos(a) * radius, Math.sin(a) * radius, 0);
    tick.rotation.z = a - Math.PI / 2;
    group.add(tick);
  }
  return group;
}

function buildJarvis3DCore() {
  const root = new THREE.Group();

  // Base 3D hologram disc using the exact J.A.R.V.I.S. core image (assets/jarvis-core.jpg)
  const texLoader = new THREE.TextureLoader();
  const coreTex = texLoader.load('assets/jarvis-core.jpg');
  coreTex.colorSpace = THREE.SRGBColorSpace;
  coreTex.anisotropy = 8;

  const imgDiscGeo = new THREE.CircleGeometry(0.215, 64);
  const imgDiscMat = new THREE.MeshBasicMaterial({
    map: coreTex, transparent: true, opacity: 0.96, side: THREE.DoubleSide,
    depthWrite: false, toneMapped: false,
  });
  const imgDisc = new THREE.Mesh(imgDiscGeo, imgDiscMat);
  imgDisc.position.z = 0.010;
  root.add(imgDisc);

  // Subtle holographic back-glow halo behind the image disc
  const backGlow = makeArcRing(0.185, 0.232, 0, Math.PI * 2, 0x2ee6ff, 0.22, 0.004);
  root.add(backGlow);

  // Layer 1 (z = 0.024): outer segmented cyan holographic frame + 48 ticks (rotates CW)
  const outerRing = new THREE.Group();
  outerRing.add(makeArcRing(0.204, 0.213, 0.12, Math.PI * 0.68, 0x67f5ff, 0.82, 0.024));
  outerRing.add(makeArcRing(0.204, 0.213, Math.PI * 0.92, Math.PI * 0.58, 0x2ee6ff, 0.78, 0.024));
  outerRing.add(makeArcRing(0.204, 0.213, Math.PI * 1.62, Math.PI * 0.34, 0x38bdf8, 0.68, 0.024));
  outerRing.add(makeTickRing(0.194, 48, 0.011, 0.0020, 0x80f8ff, 0.45, 0.026));
  root.add(outerRing);

  // Layer 2 (z = 0.038): floating 3D sky-blue energy arc (counter-rotates + subtle 3D gyro tilt)
  const midBlueRing = new THREE.Group();
  midBlueRing.add(makeArcRing(0.150, 0.172, -0.35, Math.PI * 1.25, 0x38bdf8, 0.34, 0.038));
  midBlueRing.add(makeArcRing(0.168, 0.174, -0.35, Math.PI * 1.25, 0x7ef7ff, 0.72, 0.040));
  midBlueRing.add(makeArcRing(0.146, 0.150, 0.35, Math.PI * 1.50, 0x4fd4ff, 0.55, 0.040));
  root.add(midBlueRing);

  // Layer 3 (z = 0.052): amber/gold telemetry arc + 5 glowing gold orbital nodes
  const amberRing = new THREE.Group();
  amberRing.add(makeArcRing(0.126, 0.133, Math.PI * 0.68, Math.PI * 0.52, 0xffbe3b, 0.90, 0.052));
  amberRing.add(makeArcRing(0.133, 0.136, Math.PI * 0.35, Math.PI * 0.28, 0xffe066, 0.72, 0.052));
  const dotGeo = new THREE.CircleGeometry(0.0046, 12);
  const dotMat = new THREE.MeshBasicMaterial({
    color: 0xffd94a, transparent: true, opacity: 0.95,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  });
  for (let i = 0; i < 5; i++) {
    const a = Math.PI * (0.38 + i * 0.065);
    const dot = new THREE.Mesh(dotGeo, dotMat);
    dot.position.set(Math.cos(a) * 0.136, Math.sin(a) * 0.136, 0.054);
    amberRing.add(dot);
  }
  root.add(amberRing);

  // Layer 4 (z = 0.064): crisp inner holographic energy ring + 3D radar scan sweep
  const innerRing = new THREE.Group();
  innerRing.add(makeArcRing(0.102, 0.107, 0.1, Math.PI * 0.72, 0xa8fbff, 0.78, 0.064));
  innerRing.add(makeArcRing(0.102, 0.107, Math.PI * 1.1, Math.PI * 0.72, 0x67f5ff, 0.72, 0.064));
  const sweep = makeArcRing(0.020, 0.188, 0, Math.PI * 0.18, 0x2ee6ff, 0.16, 0.058);
  innerRing.add(sweep);
  root.add(innerRing);

  return { root, imgDisc, backGlow, outerRing, midBlueRing, amberRing, innerRing, sweep };
}

export function createJarvisPanel(ctx) {
  let open = false;
  let lastStateKey = '';

  const win = makeWindow(ctx, {
    w: 0.80, h: 0.86,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      // Deep space blueprint grid backdrop inside the glass panel
      c.save();
      c.strokeStyle = 'rgba(70, 210, 255, 0.08)';
      c.lineWidth = Math.max(1, 0.12 * u);
      const step = 4.5 * u;
      for (let x = step; x < W; x += step) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
      for (let y = step; y < H; y += step) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
      c.restore();

      // Top header
      const j = ctx.jarvis;
      const state = j ? j.state : 'idle';
      const badgeMap = {
        idle: ['READY · GEMINI AI', '#5ce8ff'],
        listening: ['LISTENING…', '#4cff9a'],
        thinking: ['THINKING…', '#ffd64a'],
        scanning: ['SCANNING VISION…', '#ffd64a'],
        speaking: ['SPEAKING', '#7ef7ff'],
      };
      const [badge, col] = badgeMap[state] || badgeMap.idle;
      c.textAlign = 'left';
      c.textBaseline = 'alphabetic';
      c.fillStyle = '#e8fdff';
      c.font = font(700, 2.7 * u);
      c.fillText('J.A.R.V.I.S.', 3.8 * u, 5.4 * u);
      c.textAlign = 'right';
      c.fillStyle = col;
      c.font = font(700, 1.8 * u);
      c.fillText(badge, W - 3.8 * u, 5.2 * u);

      // Live transcript / Gemini reply area (between 3D core and control buttons)
      const msg = (j && j.state === 'listening' && j.heard)
        ? `“${j.heard}”`
        : (j && j.reply)
          ? j.replyShown()
          : (j && j.micState === 'wake' ? 'Say “Hey Jarvis” or tap Talk below' : 'Tap Talk or Scan Room to start');
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = 'rgba(232, 252, 255, 0.92)';
      const lineSz = fitText(c, msg, 500, 2.0 * u, W - 8 * u);
      c.font = font(500, lineSz);
      c.fillText(msg, W / 2, H * 0.695);
    },
  });
  ctx.world.add(win.group);

  // Mount the 3D animated J.A.R.V.I.S. hologram core in front of the upper panel
  const core = buildJarvis3DCore();
  core.root.position.set(0, 0.11, 0.012);
  win.content.add(core.root);

  // 5 Control buttons in 2 neat rows at the bottom of the panel
  const redrawBtns = [];
  const row1 = [
    {
      label: () => (ctx.jarvis && ctx.jarvis.state === 'listening' ? '🎤 Listening' : '🎤 Talk'),
      accent: '#00c7ff',
      active: () => !!(ctx.jarvis && (ctx.jarvis.state === 'listening' || ctx.jarvis.state === 'speaking')),
      act: () => {
        if (!ctx.jarvis) return;
        if (ctx.jarvis.state === 'listening' || ctx.jarvis.state === 'speaking') ctx.jarvis.close();
        else ctx.jarvis.summon();
      },
    },
    {
      label: '👁 Scan Room',
      accent: '#ffbe3b',
      active: () => !!(ctx.jarvis && ctx.jarvis.state === 'scanning'),
      act: () => { if (ctx.jarvis) ctx.jarvis.scan('What do you see in front of me?'); },
    },
    {
      label: () => (ctx.settings.jarvisWake ? '🎙 Wake ON' : '🎙 Wake OFF'),
      accent: '#30d158',
      active: () => !!ctx.settings.jarvisWake,
      act: () => {
        if (!ctx.jarvis) return;
        ctx.jarvis.setWake(!ctx.settings.jarvisWake);
        ctx.toast(ctx.settings.jarvisWake ? 'Say “Hey Jarvis” any time' : 'Wake word off · tap Talk', 1800);
      },
    },
  ];
  row1.forEach((cfg, i) => {
    const b = pillButton(ctx, {
      w: 0.225, h: 0.056, label: cfg.label, active: cfg.active, accent: cfg.accent,
      onSelect: () => { cfg.act(); redrawBtns.forEach((x) => x.userData.redraw()); win.redraw(); },
    });
    b.position.set(-0.245 + i * 0.245, -0.25, 0.018);
    win.content.add(b);
    redrawBtns.push(b);
  });

  const row2 = [
    {
      label: '📌 Pin to Wall',
      accent: '#64d2ff',
      active: () => !!win.group.userData.arcoreAnchorId,
      act: () => { if (ctx.pinActiveWindow) ctx.pinActiveWindow(); },
    },
    {
      label: '⏹ Stop / Clear',
      accent: '#ff5c5c',
      active: () => false,
      act: () => { if (ctx.jarvis) ctx.jarvis.close(); },
    },
  ];
  row2.forEach((cfg, i) => {
    const b = pillButton(ctx, {
      w: 0.30, h: 0.054, label: cfg.label, active: cfg.active, accent: cfg.accent,
      onSelect: () => { cfg.act(); redrawBtns.forEach((x) => x.userData.redraw()); win.redraw(); },
    });
    b.position.set(-0.165 + i * 0.33, -0.325, 0.018);
    win.content.add(b);
    redrawBtns.push(b);
  });

  // Create Presence AFTER adding the 3D core & buttons so every material initializes opacity cleanly
  const presence = new Presence(win.group);

  let pulse = 0;

  const api = {
    group: win.group,
    get isOpen() { return open; },
    open() {
      if (!open) {
        open = true;
        placeInFront(ctx, win.group, 1.38, { y: 0.02, force: true });
        presence.show();
        ctx.sound.whoosh();
      } else {
        // Re-summon in front if tapped again while already open
        placeInFront(ctx, win.group, 1.38, { y: 0.02, force: true });
      }
      lastStateKey = '';
      win.redraw();
      redrawBtns.forEach((x) => x.userData.redraw());
    },
    close() {
      if (!open) return;
      open = false;
      presence.hide();
    },
    update(t, dt) {
      presence.update(dt);
      if (!open) return;
      const j = ctx.jarvis;
      const state = j ? j.state : 'idle';
      const speed = state === 'thinking' || state === 'scanning' ? 2.8 : state === 'listening' ? 1.65 : state === 'speaking' ? 1.25 : 0.55;

      // Counter-rotating 3D hologram rings
      core.outerRing.rotation.z -= dt * 0.30 * speed;
      core.midBlueRing.rotation.z += dt * 0.54 * speed;
      core.amberRing.rotation.z -= dt * 0.88 * speed;
      core.innerRing.rotation.z += dt * 0.62 * speed;

      // Subtle 3D gyroscopic parallax tilt & floating depth
      core.root.rotation.x = Math.sin(t * 0.9) * 0.075;
      core.root.rotation.y = Math.cos(t * 0.7) * 0.095;
      core.root.position.z = 0.014 + Math.sin(t * 1.8) * 0.006;
      core.midBlueRing.rotation.x = Math.sin(t * 1.4) * 0.06;
      core.amberRing.rotation.y = Math.cos(t * 1.7) * 0.08;

      // Audio & state reactive holographic pulse
      const wantPulse = state === 'speaking' ? (0.035 + Math.sin(t * 15) * 0.028)
        : state === 'listening' ? (0.045 + (j ? j.level * 0.09 : 0))
          : state === 'thinking' || state === 'scanning' ? (0.03 + Math.sin(t * 9) * 0.022)
            : Math.sin(t * 2.2) * 0.010;
      pulse = damp(pulse, wantPulse, 12, dt);
      core.root.scale.setScalar(1 + pulse);

      const key = `${state}|${j ? j.heard : ''}|${j ? j.replyShown() : ''}|${ctx.settings.jarvisWake ? 1 : 0}|${win.group.userData.arcoreAnchorId || ''}`;
      if (key !== lastStateKey) {
        lastStateKey = key;
        win.redraw();
        redrawBtns.forEach((x) => x.userData.redraw());
      }
    },
  };
  return api;
}
