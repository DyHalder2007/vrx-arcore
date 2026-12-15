// Showroom app: six futuristic products on holographic pedestals in a ring around you.
// Look at a product to bring it closer and open its spec card.
import * as THREE from 'three';
import { pillButton, placeInFront } from '../ui.js';

const RING_R = 2.4;  // product ring radius around you
let glowTex, beamTex;

const PRODUCTS = [
  {
    name: 'AERO-X DRONE', tag: 'Autonomous sky courier', price: '2,499 CR', color: 0x2ee6ff, build: buildDrone,
    specs: ['42 km range, silent ion rotors', '8K holo-cam with obstacle AI', 'Folds down to pocket size'],
  },
  {
    name: 'NOVA WATCH', tag: 'Health OS on your wrist', price: '899 CR', color: 0xff3dd6, build: buildWatch,
    specs: ['Live vitals + neural sleep score', 'Projects 3D holo-calls', '30-day solar battery'],
  },
  {
    name: 'QUANTUM CORE', tag: 'Home power for a decade', price: '7,800 CR', color: 0x6dff9e, build: buildCore,
    specs: ['12 kWh in a 20 cm cell', 'Wireless room-scale charging', 'Zero emissions, zero noise'],
  },
  {
    name: 'PULSE VISOR', tag: 'All-day AR glasses', price: '1,299 CR', color: 0xa66bff, build: buildVisor,
    specs: ['Retina-grade micro-OLED', 'Live translation, 80 languages', '38 g titanium frame'],
  },
  {
    name: 'GLIDE BOARD', tag: 'Magnetic hover ride', price: '3,450 CR', color: 0xffa63d, build: buildBoard,
    specs: ['Hovers 15 cm over any surface', 'Top speed 35 km/h', 'Gyro balance for beginners'],
  },
  {
    name: 'ECHO POD', tag: 'AI companion speaker', price: '649 CR', color: 0x4d8bff, build: buildPod,
    specs: ['360° spatial audio', 'Understands context and mood', 'Holo-ring sound visualizer'],
  },
];

const M = {
  shell: (color = 0xe9eef5, roughness = 0.35, metalness = 0.2) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness }),
  glow: (color) => new THREE.MeshBasicMaterial({ color }),
  holo: (color, opacity = 0.3) => new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide,
  }),
};

function buildShowroom(root) {
  const products = [];
  PRODUCTS.forEach((def, i) => {
    const p = makeShowcase(def, i, PRODUCTS.length);
    root.add(p.container);
    products.push(p);
  });

  // Welcome sign above the first product.
  const sign = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeSignTexture(), transparent: true, depthWrite: false,
  }));
  sign.scale.set(1.3, 1.3 * 220 / 900, 1);
  sign.position.set(0, 1.25, -3.3);
  root.add(sign);

  // Floating light particles.
  const N = 260;
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  const palette = PRODUCTS.map((d) => new THREE.Color(d.color));
  for (let i = 0; i < N; i++) {
    const r = 1.3 + Math.random() * 5;
    const a = Math.random() * Math.PI * 2;
    pos.set([Math.sin(a) * r, -1.4 + Math.random() * 3.8, Math.cos(a) * r], i * 3);
    const c = palette[i % palette.length];
    col.set([c.r, c.g, c.b], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const dust = new THREE.Points(geo, new THREE.PointsMaterial({
    size: 0.045, map: glowTex, vertexColors: true, transparent: true, opacity: 0.8,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  dust.name = 'dust';
  root.add(dust);

  // Faint holographic floor rings.
  for (const r of [1.2, 2.4, 3.6]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.006, r + 0.006, 160), M.holo(0x2ee6ff, 0.16));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -1.45;
    root.add(ring);
  }
  return { products, dust, sign };
}

function makeShowcase(def, index, count) {
  const container = new THREE.Group();
  const angle = index * (Math.PI * 2 / count);
  container.position.set(Math.sin(angle) * RING_R, -0.1, -Math.cos(angle) * RING_R);
  container.lookAt(0, -0.1, 0); // +Z faces you

  const holder = new THREE.Group();
  const model = def.build(def.color);
  holder.add(model.group);
  container.add(holder);

  // Holographic pedestal.
  const ped = new THREE.Group();
  ped.position.y = -0.38;
  const ringMat = new THREE.MeshBasicMaterial({ color: def.color, transparent: true, opacity: 0.6 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.006, 8, 96), ringMat);
  ring.rotation.x = Math.PI / 2;
  const arc = new THREE.Mesh(new THREE.RingGeometry(0.17, 0.235, 64, 1, 0, Math.PI * 1.4), M.holo(def.color, 0.2));
  arc.rotation.x = -Math.PI / 2;
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.26, 64), M.holo(def.color, 0.07));
  disc.rotation.x = -Math.PI / 2;
  const beamMat = new THREE.MeshBasicMaterial({
    color: def.color, map: beamTex, transparent: true, opacity: 0.16,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.6, 48, 1, true), beamMat);
  beam.position.y = 0.3;
  ped.add(ring, arc, disc, beam);
  container.add(ped);

  // Name label + details panel (details fade in when you look at it).
  const label = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeLabelTexture(def), transparent: true, depthWrite: false,
  }));
  const LW = 0.62;
  label.scale.set(LW, LW * 200 / 640, 1);
  label.position.set(0, 0.47, 0);
  container.add(label);

  const detail = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeDetailTexture(def), transparent: true, depthWrite: false, opacity: 0,
  }));
  detail.position.set(0.78, 0.02, 0.05);
  detail.renderOrder = 2;
  detail.visible = false;
  container.add(detail);

  const phase = index * 1.7;
  return {
    def, container, holder, model, label, detail, ringMat, beamMat, arc, focus: 0,
    update(t, dt, target) {
      this.focus += (target - this.focus) * Math.min(1, dt * 5);
      const f = this.focus;
      holder.scale.setScalar(1 + 0.22 * f);
      holder.rotation.y = Math.sin(t * 0.45 + phase) * 0.75 * (1 - 0.5 * f);
      arc.rotation.z = t * 0.6;
      ringMat.opacity = 0.55 + 0.45 * f;
      beamMat.opacity = 0.16 + 0.24 * f;
      detail.visible = f > 0.02;
      detail.material.opacity = f;
      const ds = 0.62 * (0.92 + 0.08 * f);
      detail.scale.set(ds, ds, 1);
      model.update(t, dt, f);
    },
  };
}


// Product models (built from simple shapes)
// ---------------------------------------------------------------------------
function buildDrone(c) {
  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);

  const hull = new THREE.Mesh(new THREE.SphereGeometry(0.12, 40, 20), M.shell());
  hull.scale.set(1.3, 0.42, 1.1);
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.07, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2),
    M.shell(0x0d1424, 0.1, 0.8),
  );
  canopy.position.y = 0.03;
  canopy.scale.set(1, 0.6, 1);
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.006, 8, 80), M.glow(c));
  band.rotation.x = Math.PI / 2;
  band.scale.set(1.01, 0.86, 1);
  const lens = new THREE.Mesh(new THREE.SphereGeometry(0.026, 20, 12), M.glow(c));
  lens.position.set(0, -0.01, 0.13);
  body.add(hull, canopy, band, lens);

  const rotors = [];
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2;
    const cx = Math.cos(a);
    const cz = Math.sin(a);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.018, 0.028), M.shell(0x262e3e, 0.4, 0.6));
    arm.position.set(cx * 0.17, 0.005, cz * 0.17);
    arm.rotation.y = -a;
    const duct = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.011, 10, 48), M.shell());
    duct.rotation.x = Math.PI / 2;
    duct.position.set(cx * 0.27, 0.02, cz * 0.27);
    const ductGlow = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.0045, 6, 48), M.glow(c));
    ductGlow.rotation.x = Math.PI / 2;
    ductGlow.position.set(cx * 0.27, 0.008, cz * 0.27);
    const rotor = new THREE.Group();
    rotor.position.set(cx * 0.27, 0.022, cz * 0.27);
    for (let k = 0; k < 2; k++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.003, 0.016), M.shell(0x111827, 0.5, 0.3));
      blade.rotation.y = k * Math.PI / 2;
      rotor.add(blade);
    }
    const blur = new THREE.Mesh(new THREE.CircleGeometry(0.078, 32), M.holo(c, 0.12));
    blur.rotation.x = -Math.PI / 2;
    rotor.add(blur);
    body.add(arm, duct, ductGlow, rotor);
    rotors.push(rotor);
  }
  const thrust = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 32, 1, true), M.holo(c, 0.1));
  thrust.position.y = -0.15;
  body.add(thrust);

  return {
    group: g,
    update(t, dt, f) {
      body.position.y = Math.sin(t * 1.8) * 0.025;
      body.rotation.z = Math.sin(t * 1.2) * 0.04;
      rotors.forEach((r, i) => { r.rotation.y += dt * (22 + 10 * f) * (i % 2 ? 1 : -1); });
    },
  };
}

function buildWatch(c) {
  const g = new THREE.Group();
  const w = new THREE.Group();
  w.rotation.x = -0.12;
  g.add(w);

  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.045, 64), M.shell(0x1a2030, 0.3, 0.7));
  body.rotation.x = Math.PI / 2;
  const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.012, 16, 80), M.shell(0xcfd6e3, 0.2, 0.9));
  bezel.position.z = 0.02;

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const screenMesh = new THREE.Mesh(new THREE.CircleGeometry(0.128, 64), new THREE.MeshBasicMaterial({ map: tex }));
  screenMesh.position.z = 0.0235;

  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 20), M.shell(0xcfd6e3, 0.2, 0.9));
  crown.rotation.z = Math.PI / 2;
  crown.position.x = 0.158;
  w.add(body, bezel, screenMesh, crown);

  for (const s of [1, -1]) {
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.2, 0.022), M.shell(0x2a3246, 0.6, 0.2));
    strap.position.set(0, s * 0.2, -0.008);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.19, 0.024), M.glow(c));
    stripe.position.set(0, s * 0.2, -0.008);
    w.add(strap, stripe);
  }

  const holos = [];
  for (let i = 0; i < 3; i++) {
    const r = 0.06 + i * 0.025;
    const ring = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.007, 48, 1, 0, Math.PI * 1.4), M.holo(c, 0.4));
    ring.position.z = 0.07 + i * 0.05;
    w.add(ring);
    holos.push(ring);
  }

  const hex = `#${c.toString(16).padStart(6, '0')}`;
  const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  function draw() {
    const d = new Date();
    const grd = ctx.createRadialGradient(128, 128, 10, 128, 128, 128);
    grd.addColorStop(0, '#111a30');
    grd.addColorStop(1, '#02040a');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, 256, 256);
    ctx.lineWidth = 9;
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath(); ctx.arc(128, 128, 112, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = hex;
    ctx.beginPath(); ctx.arc(128, 128, 112, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (d.getSeconds() + 1) / 60); ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 64px -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, 128, 118);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.font = '500 20px -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(`${DAYS[d.getDay()]} ${d.getDate()}`, 128, 168);
    ctx.fillStyle = hex;
    ctx.fillText(`♥ ${68 + (d.getSeconds() % 7)} BPM`, 128, 196);
    tex.needsUpdate = true;
  }
  let lastSec = -1;

  return {
    group: g,
    update(t, dt, f) {
      const sec = Math.floor(Date.now() / 1000);
      if (sec !== lastSec) { lastSec = sec; draw(); }
      w.position.y = Math.sin(t * 1.3) * 0.015;
      holos.forEach((r, i) => {
        r.rotation.z = t * (0.6 + i * 0.4) * (i % 2 ? -1 : 1);
        r.material.opacity = (0.2 + 0.4 * f) * (1 - i * 0.25);
      });
    },
  };
}

function buildCore(c) {
  const g = new THREE.Group();
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.075, 1), M.glow(c));
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color: c, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  halo.scale.setScalar(0.45);
  const shell = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.15, 1),
    new THREE.MeshBasicMaterial({ color: c, wireframe: true, transparent: true, opacity: 0.45 }),
  );
  const shellFill = new THREE.Mesh(new THREE.IcosahedronGeometry(0.149, 1), M.holo(c, 0.05));
  g.add(halo, core, shell, shellFill);

  const spinners = [];
  [[Math.PI / 2, 0, 0], [Math.PI / 3, Math.PI / 4, 0], [-Math.PI / 3, -Math.PI / 4, 0]].forEach((rot, i) => {
    const pivot = new THREE.Group();
    pivot.rotation.set(rot[0], rot[1], rot[2]);
    const spin = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.005, 8, 120), M.glow(i === 1 ? 0xffffff : c));
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.016, 16, 8), M.glow(0xffffff));
    orb.position.x = 0.22;
    spin.add(ring, orb);
    pivot.add(spin);
    g.add(pivot);
    spinners.push(spin);
  });

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 0.035, 48), M.shell(0x1a2030, 0.3, 0.8));
  cap.position.y = -0.28;
  const capGlow = new THREE.Mesh(new THREE.TorusGeometry(0.112, 0.004, 6, 64), M.glow(c));
  capGlow.rotation.x = Math.PI / 2;
  capGlow.position.y = -0.26;
  g.add(cap, capGlow);

  return {
    group: g,
    update(t, dt, f) {
      core.rotation.x += dt * 0.8;
      core.rotation.y += dt * 1.1;
      const pulse = 1 + 0.1 * Math.sin(t * 4);
      core.scale.setScalar(pulse);
      halo.scale.setScalar(0.42 * pulse * (1 + 0.35 * f));
      shell.rotation.y -= dt * 0.3;
      shellFill.rotation.y = shell.rotation.y;
      spinners.forEach((s, i) => { s.rotation.z += dt * (1 + i * 0.5) * (1 + f); });
    },
  };
}

function buildVisor(c) {
  const g = new THREE.Group();
  const v = new THREE.Group();
  g.add(v);
  const dark = M.shell(0x161c2a, 0.3, 0.6);
  const lensMat = new THREE.MeshStandardMaterial({
    color: c, emissive: c, emissiveIntensity: 0.35, metalness: 0.3, roughness: 0.08,
    transparent: true, opacity: 0.72,
  });

  for (const s of [-1, 1]) {
    const lens = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.07, 8, 24), lensMat);
    lens.rotation.z = Math.PI / 2;
    lens.scale.z = 0.22;
    lens.position.set(s * 0.1, 0, 0);
    const rim = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.07, 8, 24), dark);
    rim.rotation.z = Math.PI / 2;
    rim.scale.z = 0.16;
    rim.position.set(s * 0.1, 0, -0.008);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.022, 0.32), dark);
    arm.position.set(s * 0.2, 0.02, -0.16);
    const armGlow = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.005, 0.26), M.glow(c));
    armGlow.position.set(s * 0.2, 0.031, -0.14);
    v.add(lens, rim, arm, armGlow);
  }
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.014, 0.014), dark);
  bridge.position.set(0, 0.025, 0);
  const brow = new THREE.Mesh(new THREE.BoxGeometry(0.41, 0.022, 0.03), dark);
  brow.position.set(0, 0.066, -0.004);
  const browGlow = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.005, 0.004), M.glow(c));
  browGlow.position.set(0, 0.066, 0.012);
  v.add(bridge, brow, browGlow);

  // Little hologram the glasses "project".
  const hud = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.06), new THREE.MeshBasicMaterial({
    map: makeTextTexture('◈ NAV  120 m', c), transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }));
  hud.position.set(-0.1, 0.1, 0.09);
  v.add(hud);

  return {
    group: g,
    update(t, dt, f) {
      v.position.y = Math.sin(t * 1.4) * 0.015;
      hud.material.opacity = 0.35 + 0.65 * f;
      hud.position.y = 0.1 + 0.03 * f;
    },
  };
}

function buildBoard(c) {
  const g = new THREE.Group();
  const b = new THREE.Group();
  b.rotation.x = 0.35; // tip it toward you so you can see the deck
  g.add(b);

  const deck = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.46, 8, 32), M.shell());
  deck.rotation.z = Math.PI / 2;
  deck.scale.set(0.22, 1, 1);
  const grip = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.42, 6, 24), M.shell(0x1a2030, 0.8, 0.1));
  grip.rotation.z = Math.PI / 2;
  grip.scale.set(0.05, 1, 1);
  grip.position.y = 0.02;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.006, 0.02), M.glow(c));
  stripe.position.y = 0.026;
  const edge = new THREE.Mesh(new THREE.CapsuleGeometry(0.104, 0.46, 8, 32), M.glow(c));
  edge.rotation.z = Math.PI / 2;
  edge.scale.set(0.04, 1, 1);
  edge.position.y = -0.006;
  b.add(deck, grip, stripe, edge);

  const cones = [];
  for (const s of [-1, 1]) {
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.03, 32), M.shell(0x1a2030, 0.3, 0.7));
    pad.position.set(s * 0.2, -0.035, 0);
    const glowDisc = new THREE.Mesh(new THREE.CircleGeometry(0.055, 32), M.glow(c));
    glowDisc.rotation.x = Math.PI / 2;
    glowDisc.position.set(s * 0.2, -0.051, 0);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.2, 32, 1, true), M.holo(c, 0.16));
    cone.position.set(s * 0.2, -0.15, 0);
    b.add(pad, glowDisc, cone);
    cones.push(cone);
  }

  return {
    group: g,
    update(t, dt, f) {
      b.position.y = Math.sin(t * 1.6) * 0.03;
      b.rotation.z = Math.sin(t * 0.9) * 0.06;
      for (const cone of cones) cone.material.opacity = 0.12 + 0.06 * Math.sin(t * 22) + 0.1 * f;
    },
  };
}

function buildPod(c) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.125, 0.3, 64), M.shell(0x1b2232, 0.9, 0.1));
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.11, 0.012, 64), M.shell(0x0b0f18, 0.15, 0.8));
  top.position.y = 0.156;
  const topRing = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.006, 8, 64), M.glow(c));
  topRing.rotation.x = Math.PI / 2;
  topRing.position.y = 0.164;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.12, 0.02, 64), M.shell());
  base.position.y = -0.16;
  g.add(body, top, topRing, base);

  const bars = [];
  const N = 24;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.1, 0.006), M.glow(c));
    bar.position.set(Math.sin(a) * 0.12, 0, Math.cos(a) * 0.12);
    bar.rotation.y = a;
    g.add(bar);
    bars.push(bar);
  }

  const waves = [];
  for (let k = 0; k < 3; k++) {
    const wave = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 96), M.holo(c, 0.4));
    wave.rotation.x = -Math.PI / 2;
    wave.position.y = -0.165;
    g.add(wave);
    waves.push(wave);
  }

  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.004, 8, 64), M.holo(c, 0.7));
  halo.rotation.x = Math.PI / 2;
  g.add(halo);

  return {
    group: g,
    update(t, dt, f) {
      bars.forEach((bar, i) => {
        bar.scale.y = 0.3 + 0.7 * Math.abs(Math.sin(t * (3 + 3 * f) + i * 0.7) * Math.sin(t * 1.7 + i * 0.3));
      });
      waves.forEach((wave, k) => {
        const ph = (t * 0.5 + k / 3) % 1;
        wave.scale.setScalar(0.15 + ph * 0.35);
        wave.material.opacity = (1 - ph) * (0.25 + 0.35 * f);
      });
      halo.position.y = 0.25 + Math.sin(t * 2) * 0.015;
      halo.scale.setScalar(1 + 0.15 * Math.sin(t * 3));
    },
  };
}

// ---------------------------------------------------------------------------
// Canvas textures (labels, panels, glows)
// ---------------------------------------------------------------------------
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const hexOf = (c) => `#${c.toString(16).padStart(6, '0')}`;

function canvasTex(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function panel(ctx, w, h, color) {
  roundRect(ctx, 6, 6, w - 12, h - 12, 26);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, 'rgba(12, 20, 38, 0.9)');
  g.addColorStop(1, 'rgba(6, 10, 22, 0.8)');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.85;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = color;
  ctx.fillRect(44, 4, 96, 6);
}

function fitFont(ctx, text, weight, size, maxW) {
  let s = size;
  do {
    ctx.font = `${weight} ${s}px ${FONT}`;
    s -= 2;
  } while (ctx.measureText(text).width > maxW && s > 12);
}

function makeLabelTexture(def) {
  const color = hexOf(def.color);
  return canvasTex(640, 200, (ctx, w) => {
    panel(ctx, w, 200, color);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fitFont(ctx, def.name, 800, 62, w - 70);
    ctx.shadowColor = color;
    ctx.shadowBlur = 18;
    ctx.fillStyle = color;
    ctx.fillText(def.name, w / 2, 84);
    ctx.shadowBlur = 0;
    fitFont(ctx, def.tag, 500, 32, w - 70);
    ctx.fillStyle = 'rgba(232, 243, 255, 0.85)';
    ctx.fillText(def.tag, w / 2, 145);
  });
}

function makeDetailTexture(def) {
  const color = hexOf(def.color);
  return canvasTex(640, 640, (ctx, w, h) => {
    panel(ctx, w, h, color);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(232, 243, 255, 0.55)';
    ctx.font = `600 26px ${FONT}`;
    ctx.fillText('PRODUCT DETAILS', 48, 80);
    fitFont(ctx, def.name, 800, 50, w - 96);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(def.name, 48, 140);

    ctx.shadowColor = color;
    ctx.shadowBlur = 20;
    ctx.fillStyle = color;
    ctx.font = `800 72px ${FONT}`;
    ctx.fillText(def.price, 48, 236);
    ctx.shadowBlur = 0;

    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.fillRect(48, 272, w - 96, 2);

    def.specs.forEach((s, i) => {
      const y = 340 + i * 72;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(52, y - 22); ctx.lineTo(70, y - 12); ctx.lineTo(52, y - 2);
      ctx.closePath();
      ctx.fill();
      fitFont(ctx, s, 500, 32, w - 150);
      ctx.fillStyle = 'rgba(232, 243, 255, 0.92)';
      ctx.fillText(s, 90, y);
    });

    ctx.fillStyle = 'rgba(232, 243, 255, 0.45)';
    ctx.font = `600 22px ${FONT}`;
    ctx.fillText('LOOK AWAY TO CLOSE', 48, h - 46);
  });
}

function makeSignTexture() {
  return canvasTex(900, 220, (ctx, w, h) => {
    panel(ctx, w, h, '#2ee6ff');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const g = ctx.createLinearGradient(150, 0, w - 150, 0);
    g.addColorStop(0, '#2ee6ff');
    g.addColorStop(1, '#b06bff');
    ctx.fillStyle = g;
    ctx.shadowColor = '#2ee6ff';
    ctx.shadowBlur = 16;
    ctx.font = `800 76px ${FONT}`;
    ctx.fillText('NEOVIEW SHOWROOM', w / 2, 92);
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(232, 243, 255, 0.8)';
    ctx.font = `500 34px ${FONT}`;
    ctx.fillText(`Look around · ${PRODUCTS.length} products from the future`, w / 2, 160);
  });
}

function makeTextTexture(text, color) {
  return canvasTex(256, 96, (ctx, w, h) => {
    ctx.strokeStyle = hexOf(color);
    ctx.lineWidth = 3;
    roundRect(ctx, 4, 4, w - 8, h - 8, 14);
    ctx.stroke();
    ctx.fillStyle = hexOf(color);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 34px ${FONT}`;
    ctx.fillText(text, w / 2, h / 2 + 2);
  });
}

function makeGlowTexture() {
  return canvasTex(128, 128, (ctx) => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.6)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  });
}

function makeBeamTexture() {
  // Bright at the bottom (pedestal), fading out upward.
  return canvasTex(8, 256, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(255,255,255,0.9)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 8, 256);
  });
}


export function createShowroom(ctx) {
  glowTex = glowTex || makeGlowTexture();
  beamTex = beamTex || makeBeamTexture();
  const group = new THREE.Group();
  group.visible = false;
  ctx.world.add(group);
  const { products, dust } = buildShowroom(group);

  const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });
  for (const p of products) {
    p.hit = new THREE.Mesh(new THREE.SphereGeometry(0.34, 12, 8), hitMat);
    p.container.add(p.hit);
    ctx.gaze.add(p.hit, { hitOnly: true });
  }

  const exit = pillButton(ctx, { w: 0.5, h: 0.09, label: 'Exit Showroom', onSelect: () => api.close() });
  exit.position.set(0, 0.92, -3.3);
  group.add(exit);

  const api = {
    get isOpen() { return group.visible; },
    open() {
      placeInFront(ctx, group, 0, { y: 0 });
      group.visible = true;
      ctx.sound.whoosh();
      ctx.toast('Showroom: look around you');
    },
    close() { group.visible = false; },
    update(t, dt) {
      if (!group.visible) return;
      dust.rotation.y = t * 0.012;
      for (const p of products) p.update(t, dt, p.hit.userData.gaze.h > 0.5 ? 1 : 0);
    },
  };
  return api;
}
