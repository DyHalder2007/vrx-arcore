// 3D Holographic J.A.R.V.I.S. Control Panel (Gemini-powered).
// Features true stereo-depth counter-rotating cyan/blue/amber 3D rings around a glowing
// "J.A.R.V.I.S." core, live transcript/reply readout, and one-tap voice/vision controls.
import * as THREE from 'three';
import {
  makeWindow, pillButton, canvasPlane, placeInFront, Presence, font, fitText, damp,
} from '../ui.js';

function makeArcRing(innerR, outerR, thetaStart, thetaLen, color, opacity, z) {
  const geo = new THREE.RingGeometry(innerR, outerR, Math.max(12, Math.round(thetaLen * 18)), 1, thetaStart, thetaLen);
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

  // Layer 1 (z = 0.014): subtle outer blueprint halo + segmented cyan frame
  const outerRing = new THREE.Group();
  outerRing.add(makeArcRing(0.188, 0.197, 0.15, Math.PI * 0.72, 0x62f2ff, 0.90, 0.014));
  outerRing.add(makeArcRing(0.188, 0.197, Math.PI * 0.96, Math.PI * 0.62, 0x62f2ff, 0.85, 0.014));
  outerRing.add(makeArcRing(0.188, 0.197, Math.PI * 1.68, Math.PI * 0.36, 0x38c9ff, 0.75, 0.014));
  outerRing.add(makeArcRing(0.181, 0.185, 0, Math.PI * 2, 0x2299cc, 0.35, 0.012));
  outerRing.add(makeTickRing(0.172, 48, 0.012, 0.0022, 0x7ef7ff, 0.55, 0.016));
  root.add(outerRing);

  // Layer 2 (z = 0.028): thick luminous sky-blue energy band (counter-rotates)
  const midBlueRing = new THREE.Group();
  midBlueRing.add(makeArcRing(0.132, 0.162, -0.35, Math.PI * 1.38, 0x2ea8ff, 0.42, 0.028));
  midBlueRing.add(makeArcRing(0.156, 0.164, -0.35, Math.PI * 1.38, 0x76e8ff, 0.78, 0.030));
  midBlueRing.add(makeArcRing(0.130, 0.135, 0.3, Math.PI * 1.6, 0x4fd4ff, 0.65, 0.030));
  root.add(midBlueRing);

  // Layer 3 (z = 0.042): amber/gold telemetry arc + 5 glowing gold status dots
  const amberRing = new THREE.Group();
  amberRing.add(makeArcRing(0.118, 0.125, Math.PI * 0.68, Math.PI * 0.52, 0xffbe3b, 0.92, 0.042));
  amberRing.add(makeArcRing(0.125, 0.128, Math.PI * 0.35, Math.PI * 0.30, 0xffe066, 0.75, 0.042));
  const dotGeo = new THREE.CircleGeometry(0.0045, 12);
  const dotMat = new THREE.MeshBasicMaterial({
    color: 0xffd94a, transparent: true, opacity: 0.95,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  });
  for (let i = 0; i < 5; i++) {
    const a = Math.PI * (0.38 + i * 0.065);
    const dot = new THREE.Mesh(dotGeo, dotMat);
    dot.position.set(Math.cos(a) * 0.128, Math.sin(a) * 0.128, 0.044);
    amberRing.add(dot);
  }
  root.add(amberRing);

  // Layer 4 (z = 0.054): crisp inner white-cyan glowing ring + fine ticks
  const innerRing = new THREE.Group();
  innerRing.add(makeArcRing(0.098, 0.106, 0, Math.PI * 2, 0xa8fbff, 0.92, 0.054));
  innerRing.add(makeArcRing(0.088, 0.092, 0.2, Math.PI * 1.5, 0x48d6ff, 0.55, 0.050));
  innerRing.add(makeTickRing(0.074, 24, 0.008, 0.0018, 0x5be6ff, 0.42, 0.048));
  root.add(innerRing);

  // Layer 5 (z = 0.064): floating "J.A.R.V.I.S." glowing typography plane
  const label = canvasPlane(0.22, 0.064, (c, W, H) => {
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.shadowColor = 'rgba(80, 235, 255, 0.95)';
    c.shadowBlur = H * 0.24;
    c.fillStyle = '#e8fdff';
    const sz = fitText(c, 'J.A.R.V.I.S.', 800, H * 0.48, W - 12);
    c.font = `800 ${Math.round(sz)}px Orbitron, "SF Mono", ui-monospace, -apple-system, sans-serif`;
    c.fillText('J.A.R.V.I.S.', W / 2, H / 2 + 1);
  }, { ppm: 1400 });
  label.position.z = 0.064;
  root.add(label);

  return { root, outerRing, midBlueRing, amberRing, innerRing, label };
}

export function createJarvisPanel(ctx) {
  let open = false;
  let lastStateKey = '';

  const win = makeWindow(ctx, {
    w: 0.78, h: 0.84,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      // Subtle technical grid backdrop inside the dark glass card
      c.save();
      c.strokeStyle = 'rgba(70, 210, 255, 0.07)';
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
      c.fillStyle = 'rgba(232, 252, 255, 0.90)';
      const lineSz = fitText(c, msg, 500, 2.0 * u, W - 8 * u);
      c.font = font(500, lineSz);
      c.fillText(msg, W / 2, H * 0.685);
    },
  });
  ctx.world.add(win.group);
  const presence = new Presence(win.group);

  // Mount the true 3D counter-rotating holographic core in front of the upper panel
  const core = buildJarvis3DCore();
  core.root.position.set(0, 0.10, 0.012);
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
      w: 0.22, h: 0.056, label: cfg.label, active: cfg.active,
      onSelect: () => { cfg.act(); redrawBtns.forEach((x) => x.userData.redraw()); win.redraw(); },
    });
    b.position.set(-0.24 + i * 0.24, -0.245, 0.018);
    win.content.add(b);
    redrawBtns.push(b);
  });

  const row2 = [
    {
      label: '📌 Pin to Wall',
      active: () => !!win.group.userData.arcoreAnchorId,
      act: () => { if (ctx.pinActiveWindow) ctx.pinActiveWindow(); },
    },
    {
      label: '⏹ Stop / Clear',
      active: () => false,
      act: () => { if (ctx.jarvis) ctx.jarvis.close(); },
    },
  ];
  row2.forEach((cfg, i) => {
    const b = pillButton(ctx, {
      w: 0.30, h: 0.054, label: cfg.label, active: cfg.active,
      onSelect: () => { cfg.act(); redrawBtns.forEach((x) => x.userData.redraw()); win.redraw(); },
    });
    b.position.set(-0.165 + i * 0.33, -0.32, 0.018);
    win.content.add(b);
    redrawBtns.push(b);
  });

  let pulse = 0;

  const api = {
    group: win.group,
    get isOpen() { return open; },
    open() {
      if (!open) {
        open = true;
        placeInFront(win.group, ctx, { dist: 1.38, y: 0.02 });
        presence.show();
        ctx.sound.whoosh();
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
      const speed = state === 'thinking' || state === 'scanning' ? 2.6 : state === 'listening' ? 1.5 : state === 'speaking' ? 1.15 : 0.45;
      core.outerRing.rotation.z += dt * 0.28 * speed;
      core.midBlueRing.rotation.z -= dt * 0.52 * speed;
      core.amberRing.rotation.z += dt * 0.85 * speed;
      core.innerRing.rotation.z -= dt * 0.36 * speed;

      const wantPulse = state === 'speaking' ? (0.04 + Math.sin(t * 14) * 0.03)
        : state === 'listening' ? (0.05 + (j ? j.level * 0.08 : 0))
          : state === 'thinking' || state === 'scanning' ? (0.03 + Math.sin(t * 8) * 0.025) : 0;
      pulse = damp(pulse, wantPulse, 12, dt);
      core.root.scale.setScalar(1 + pulse);

      const key = `${state}|${j ? j.heard : ''}|${j ? j.replyShown() : ''}|${ctx.settings.jarvisWake ? 1 : 0}`;
      if (key !== lastStateKey) {
        lastStateKey = key;
        win.redraw();
        redrawBtns.forEach((x) => x.userData.redraw());
      }
    },
  };
  return api;
}
