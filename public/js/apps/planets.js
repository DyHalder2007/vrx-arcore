// Planets: a tabletop solar system floating in front of you. Look at a planet to learn about it.
import * as THREE from 'three';
import { canvasPlane, drawGlass, font, makeOrnament, placeInFront, Presence } from '../ui.js';

const PLANETS = [
  { name: 'Mercury', r: 0.012, d: 0.15, speed: 1.6, colors: ['#8c8580', '#b5aca4', '#6d6762'], type: 'Rocky planet', day: '59 Earth days', year: '88 days', fact: 'Smallest planet, no moons, huge temperature swings.' },
  { name: 'Venus', r: 0.02, d: 0.21, speed: 1.2, colors: ['#e8c07a', '#f3d9a4', '#c99a52'], type: 'Rocky planet', day: '243 Earth days', year: '225 days', fact: 'Hottest planet: 465 °C under thick clouds.' },
  { name: 'Earth', r: 0.021, d: 0.28, speed: 1.0, colors: ['#1f5fbf', '#3d8f3d', '#e8f0ff'], earth: true, type: 'Our home', day: '24 hours', year: '365 days', fact: 'The only world known to have life.' },
  { name: 'Mars', r: 0.016, d: 0.35, speed: 0.8, colors: ['#b5502b', '#d4774a', '#7e3219'], type: 'Rocky planet', day: '24.6 hours', year: '687 days', fact: 'Home of Olympus Mons, the tallest volcano known.' },
  { name: 'Jupiter', r: 0.052, d: 0.48, speed: 0.45, colors: ['#c9a47a', '#e8d3b4', '#a0704a', '#f2e6d0'], bands: true, type: 'Gas giant', day: '10 hours', year: '12 years', fact: 'Its Great Red Spot is a storm bigger than Earth.' },
  { name: 'Saturn', r: 0.043, d: 0.62, speed: 0.33, colors: ['#e3c991', '#f0dfb5', '#c4a56d'], bands: true, ring: true, type: 'Gas giant', day: '10.7 hours', year: '29 years', fact: 'Its rings are mostly ice, yet only ~10 m thick.' },
  { name: 'Uranus', r: 0.03, d: 0.74, speed: 0.23, colors: ['#9fe3e8', '#bdf0f2', '#7ccfd6'], type: 'Ice giant', day: '17 hours', year: '84 years', fact: 'It spins on its side, tilted 98 degrees.' },
  { name: 'Neptune', r: 0.029, d: 0.85, speed: 0.18, colors: ['#3f6fe0', '#6a93f0', '#2c4fb0'], bands: true, type: 'Ice giant', day: '16 hours', year: '165 years', fact: 'Fastest winds in the solar system: 2,100 km/h.' },
];

function planetTexture(p) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = p.colors[0];
  g.fillRect(0, 0, 256, 128);
  if (p.earth) {
    for (let i = 0; i < 22; i++) {
      g.fillStyle = p.colors[1];
      g.beginPath();
      g.ellipse(Math.random() * 256, 20 + Math.random() * 88, 8 + Math.random() * 28, 5 + Math.random() * 16, Math.random() * 3, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = p.colors[2];
    g.fillRect(0, 0, 256, 9);
    g.fillRect(0, 119, 256, 9);
    g.globalAlpha = 0.45;
    for (let i = 0; i < 30; i++) {
      g.fillStyle = '#ffffff';
      g.fillRect(Math.random() * 256, Math.random() * 128, 20 + Math.random() * 40, 2 + Math.random() * 3);
    }
  } else {
    for (let y = 0; y < 128; y += 2) {
      const k = p.bands ? Math.sin(y * 0.25 + Math.sin(y * 0.07) * 3) : Math.random() - 0.5;
      g.fillStyle = p.colors[1 + (Math.abs(Math.floor(k * 10)) % (p.colors.length - 1))];
      g.globalAlpha = p.bands ? 0.6 : 0.25;
      g.fillRect(0, y, 256, 2);
    }
    g.globalAlpha = 0.3;
    for (let i = 0; i < 60; i++) {
      g.fillStyle = p.colors[i % p.colors.length];
      g.beginPath();
      g.arc(Math.random() * 256, Math.random() * 128, 1 + Math.random() * 6, 0, Math.PI * 2);
      g.fill();
    }
    if (p.name === 'Jupiter') {
      g.globalAlpha = 0.9;
      g.fillStyle = '#b5532f';
      g.beginPath();
      g.ellipse(170, 80, 14, 8, 0, 0, Math.PI * 2);
      g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,240,200,1)');
  r.addColorStop(0.2, 'rgba(255,200,90,0.8)');
  r.addColorStop(0.5, 'rgba(255,140,40,0.2)');
  r.addColorStop(1, 'rgba(255,120,0,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createPlanets(ctx) {
  const group = new THREE.Group();
  ctx.world.add(group);
  const presence = new Presence(group);

  const system = new THREE.Group();
  system.rotation.x = 0.32; // tilt toward you so the orbits are visible
  group.add(system);

  const sun = new THREE.Mesh(new THREE.SphereGeometry(0.075, 48, 24), new THREE.MeshBasicMaterial({ color: 0xffd27a }));
  const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  sunGlow.scale.setScalar(0.42);
  system.add(sun, sunGlow);
  const light = new THREE.PointLight(0xfff1d0, 1.6, 2.5, 0.6);
  system.add(light);

  const items = PLANETS.map((p, i) => {
    const pivot = new THREE.Group();
    pivot.rotation.y = i * 2.1;
    system.add(pivot);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(p.r, 40, 20), new THREE.MeshStandardMaterial({ map: planetTexture(p), roughness: 0.9, metalness: 0, emissive: 0xffffff, emissiveIntensity: 0.06, emissiveMap: null }));
    mesh.position.x = p.d;
    pivot.add(mesh);
    if (p.ring) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(p.r * 1.35, p.r * 2.3, 64), new THREE.MeshBasicMaterial({ color: 0xd9c49a, transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2 + 0.4;
      mesh.add(ring);
    }
    const orbit = new THREE.Mesh(new THREE.RingGeometry(p.d - 0.0012, p.d + 0.0012, 128), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.18, side: THREE.DoubleSide }));
    orbit.rotation.x = -Math.PI / 2;
    system.add(orbit);

    const hit = new THREE.Mesh(new THREE.SphereGeometry(Math.max(p.r * 1.7, 0.035), 12, 8),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }));
    mesh.add(hit);
    ctx.gaze.add(hit, { hitOnly: true, onHover: (k) => { mesh.scale.setScalar(1 + 0.6 * k); if (k > 0.5) focus(i); } });
    return { p, pivot, mesh, hit, orbit };
  });

  // Info card above the system.
  const card = canvasPlane(0.5, 0.17, null, { ppm: 900 });
  card.position.set(0, 0.36, 0);
  group.add(card);
  let focused = -1;
  function drawCard() {
    card.userData.redraw((c, W, H, u) => {
      drawGlass(c, W, H, 2.4 * u);
      c.textBaseline = 'alphabetic';
      if (focused < 0) {
        c.fillStyle = '#fff';
        c.font = font(700, 3 * u);
        c.textAlign = 'center';
        c.fillText('The Solar System', W / 2, H * 0.45);
        c.fillStyle = 'rgba(255,255,255,0.65)';
        c.font = font(500, 1.8 * u);
        c.fillText('Look at a planet to learn about it', W / 2, H * 0.72);
        return;
      }
      const p = PLANETS[focused];
      c.textAlign = 'left';
      c.fillStyle = '#ffd27a';
      c.font = font(600, 1.6 * u);
      c.fillText(p.type.toUpperCase(), 3 * u, 4 * u);
      c.fillStyle = '#fff';
      c.font = font(700, 3.4 * u);
      c.fillText(p.name, 3 * u, 8 * u);
      c.font = font(500, 1.7 * u);
      c.fillStyle = 'rgba(255,255,255,0.85)';
      c.fillText(`Day: ${p.day}   ·   Year: ${p.year}`, 3 * u, 11.4 * u);
      c.fillStyle = 'rgba(255,255,255,0.65)';
      c.fillText(p.fact, 3 * u, 14.4 * u);
    });
  }
  function focus(i) {
    if (focused === i) return;
    focused = i;
    drawCard();
  }
  drawCard();

  group.add(makeOrnament(ctx, group, { y: -0.36, onClose: () => api.close() }));

  const api = {
    group,
    get isOpen() { return presence.open; },
    open() { placeInFront(ctx, group, 1.45, { y: -0.12 }); presence.show(); ctx.sound.whoosh(); },
    close() { presence.hide(); },
    update(t, dt) {
      presence.update(dt);
      if (!group.visible) return;
      let anyHover = false;
      for (const it of items) {
        const h = it.hit.userData.gaze.h;
        if (h > 0.5) anyHover = true;
        it.pivot.rotation.y += dt * 0.25 * it.p.speed * (1 - 0.9 * h);
        it.mesh.rotation.y += dt * 0.8;
      }
      if (!anyHover && focused >= 0 && ctx.gaze.hovered == null) { /* keep last card */ }
      sun.rotation.y += dt * 0.1;
    },
  };
  return api;
}
