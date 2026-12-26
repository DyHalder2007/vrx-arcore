// 3D Spatial Mindfulness Breathing Orb (inspired by visionOS Mindfulness):
// 120 iridescent 3D petals in a single THREE.InstancedMesh draw call (0 FPS drop),
// guided 4-2-6 breathing cycle, optional Web Audio harmonic bowl chimes, and room dimming.
import * as THREE from 'three';
import { makeWindow, pillButton, placeInFront, Presence, font, clamp } from '../ui.js';

const PETAL_COUNT = 120;
const DURATIONS = [60, 180, 300]; // 1 min, 3 min, 5 min

// Breathing phases (seconds): 4s inhale, 2s hold, 6s exhale = 12s cycle
const INHALE_S = 4.0;
const HOLD_S = 2.0;
const EXHALE_S = 6.0;
const CYCLE_S = INHALE_S + HOLD_S + EXHALE_S;

function createPetalGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(0.014, 0.012, 0.016, 0.036, 0, 0.056);
  shape.bezierCurveTo(-0.016, 0.036, -0.014, 0.012, 0, 0);
  const geo = new THREE.ShapeGeometry(shape, 5);
  geo.center();
  return geo;
}

export function createMindfulnessApp(ctx) {
  const group = new THREE.Group();
  ctx.world.add(group);
  const presence = new Presence(group);

  // Single-draw-call InstancedMesh of 120 glowing petals arranged on a Fibonacci sphere
  const petalGeo = createPetalGeometry();
  const petalMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const petals = new THREE.InstancedMesh(petalGeo, petalMat, PETAL_COUNT);
  petals.position.set(0, 0.14, 0);
  group.add(petals);

  // Precompute Fibonacci directions & per-petal base colors (cyan -> teal -> amber -> violet)
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const dirs = [];
  const baseColor = new THREE.Color();
  for (let i = 0; i < PETAL_COUNT; i++) {
    const y = 1 - (i / (PETAL_COUNT - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    dirs.push(new THREE.Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r));
    const hue = (0.48 + (i / PETAL_COUNT) * 0.34) % 1.0; // teal -> cyan -> blue -> violet -> warm gold
    baseColor.setHSL(hue, 0.85, 0.58);
    petals.setColorAt(i, baseColor);
  }
  if (petals.instanceColor) petals.instanceColor.needsUpdate = true;

  // Soft glowing core sphere
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.045, 16, 12),
    new THREE.MeshBasicMaterial({
      color: 0x38e8ff,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  core.position.copy(petals.position);
  group.add(core);

  let running = true;
  let durIdx = 0;
  let elapsed = 0;
  let chimeOn = true;
  let dimOn = true;
  let lastPhase = '';
  let lastHudSec = -1;

  // Gentle harmonic meditation bowl chime via shared Web Audio context (zero external assets)
  function playChime(freq) {
    if (!chimeOn) return;
    try {
      const audioCtx = ctx.sound && ctx.sound.unlock ? ctx.sound.unlock() : null;
      if (!audioCtx) return;
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const osc2 = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc2.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc2.frequency.setValueAtTime(freq * 1.5, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.07, now + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.8);
      osc.connect(gain);
      osc2.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc2.start(now);
      osc.stop(now + 1.85);
      osc2.stop(now + 1.85);
    } catch (_) {}
  }

  let phaseText = 'Inhale slowly…';
  function remainingText() {
    const rem = Math.max(0, Math.ceil(DURATIONS[durIdx] - elapsed));
    const m = Math.floor(rem / 60);
    const s = String(rem % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  const bar = makeWindow(ctx, {
    w: 1.04, h: 0.16,
    dragTarget: group,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#7ef3ff';
      c.font = font(600, 2.2 * u);
      c.fillText(`${phaseText}  ·  ${remainingText()}`, W / 2, 3.2 * u);
    },
  });
  bar.group.position.set(0, -0.26, 0.04);
  group.add(bar.group);

  const btnStart = pillButton(ctx, {
    w: 0.21, h: 0.052,
    label: () => (running ? '⏸ Pause' : '▶ Start'),
    active: () => running,
    accent: '#2dd4bf',
    onSelect: () => {
      running = !running;
      if (running && elapsed >= DURATIONS[durIdx]) elapsed = 0;
      btnStart.userData.redraw();
      bar.redraw();
    },
  });
  btnStart.position.set(-0.36, -0.026, 0);
  bar.content.add(btnStart);

  const btnDur = pillButton(ctx, {
    w: 0.18, h: 0.052,
    label: () => `${DURATIONS[durIdx] / 60} min`,
    onSelect: () => {
      durIdx = (durIdx + 1) % DURATIONS.length;
      elapsed = 0;
      btnDur.userData.redraw();
      bar.redraw();
    },
  });
  btnDur.position.set(-0.14, -0.026, 0);
  bar.content.add(btnDur);

  const btnDim = pillButton(ctx, {
    w: 0.22, h: 0.052,
    label: () => (dimOn ? '🌙 Dim: ON' : '☀️ Dim: OFF'),
    active: () => dimOn,
    accent: '#6366f1',
    onSelect: () => {
      dimOn = !dimOn;
      if (ctx.setDim) ctx.setDim(dimOn ? 0.65 : 0, 'mindfulness');
      btnDim.userData.redraw();
    },
  });
  btnDim.position.set(0.08, -0.026, 0);
  bar.content.add(btnDim);

  const btnChime = pillButton(ctx, {
    w: 0.22, h: 0.052,
    label: () => (chimeOn ? '🔔 Chime: ON' : '🔕 Mute'),
    active: () => chimeOn,
    accent: '#38bdf8',
    onSelect: () => {
      chimeOn = !chimeOn;
      btnChime.userData.redraw();
    },
  });
  btnChime.position.set(0.32, -0.026, 0);
  bar.content.add(btnChime);

  // Reusable scratch objects for zero-GC animation loop
  const dummy = new THREE.Object3D();
  const upVec = new THREE.Vector3(0, 1, 0);
  const qAlign = new THREE.Quaternion();
  const pos = new THREE.Vector3();

  function updateOrb(t, dt) {
    if (running) {
      elapsed += dt;
      if (elapsed >= DURATIONS[durIdx]) {
        elapsed = DURATIONS[durIdx];
        running = false;
        phaseText = 'Session complete';
        playChime(528);
        btnStart.userData.redraw();
        bar.redraw();
      }
    }

    const cycleT = elapsed % CYCLE_S;
    let expand = 0;
    let phase = '';
    if (!running && elapsed >= DURATIONS[durIdx]) {
      expand = 0.25;
      phase = 'done';
    } else if (cycleT < INHALE_S) {
      const k = cycleT / INHALE_S;
      expand = 0.5 - 0.5 * Math.cos(k * Math.PI); // smooth ease-in-out 0 -> 1
      phase = 'inhale';
      phaseText = 'Inhale slowly…';
    } else if (cycleT < INHALE_S + HOLD_S) {
      expand = 1.0;
      phase = 'hold';
      phaseText = 'Hold gently…';
    } else {
      const k = (cycleT - INHALE_S - HOLD_S) / EXHALE_S;
      expand = 0.5 + 0.5 * Math.cos(k * Math.PI); // smooth 1 -> 0
      phase = 'exhale';
      phaseText = 'Exhale & release…';
    }

    if (running && phase !== lastPhase) {
      lastPhase = phase;
      if (phase === 'inhale') playChime(396);
      else if (phase === 'exhale') playChime(297);
      bar.redraw();
    }

    const secNow = Math.floor(elapsed);
    if (secNow !== lastHudSec) {
      lastHudSec = secNow;
      bar.redraw();
    }

    const baseR = 0.085 + expand * 0.145;
    const petalScale = 0.72 + expand * 0.78;
    petals.rotation.y = t * 0.22;
    petals.rotation.x = Math.sin(t * 0.18) * 0.16;

    for (let i = 0; i < PETAL_COUNT; i++) {
      const d = dirs[i];
      const wave = Math.sin(t * 1.4 + i * 0.18) * 0.008 * (0.4 + expand);
      pos.copy(d).multiplyScalar(baseR + wave);
      dummy.position.copy(pos);
      qAlign.setFromUnitVectors(upVec, d);
      dummy.quaternion.copy(qAlign);
      dummy.rotateY(i * 0.35 + expand * 0.65);
      dummy.rotateX(0.35 + expand * 0.45);
      dummy.scale.setScalar(petalScale);
      dummy.updateMatrix();
      petals.setMatrixAt(i, dummy.matrix);
    }
    petals.instanceMatrix.needsUpdate = true;

    const coreScale = 0.8 + expand * 1.35;
    core.scale.setScalar(coreScale);
    core.material.opacity = clamp(0.18 + expand * 0.32, 0.15, 0.55);
  }

  const api = {
    group,
    get isOpen() { return presence.open; },
    open() {
      placeInFront(ctx, group, 1.35, { y: 0.0 });
      presence.show();
      running = true;
      elapsed = 0;
      lastPhase = '';
      if (dimOn && ctx.setDim) ctx.setDim(0.65, 'mindfulness');
      btnStart.userData.redraw();
      bar.redraw();
      ctx.sound.whoosh();
    },
    close() {
      presence.hide();
      if (ctx.setDim) ctx.setDim(0, 'mindfulness');
    },
    update(t, dt) {
      presence.update(dt);
      if (!presence.open && presence.v === 0) return;
      updateOrb(t, dt);
    },
  };
  return api;
}
