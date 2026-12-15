// 3D arenas: the Walk worlds (Courtyard, Mossy Forest, Hidden Beach, Lake Meadow) as environments
// you can walk around in inside NeoView itself. Used by Repulsor Strike: the drones come out of the
// middle of the map and you roam the whole place while you fight.
//  · Walk by stepping on the spot (the phone's motion sensor counts your steps), like Walk on iPhone.
//    Desktop: WASD / arrow keys (Shift = run).
//  · Your head stays at the scene origin (NeoView's head tracking is rotation only), so walking moves
//    the world the other way. `roam.take()` hands that shift to the game, which moves its drones,
//    blasts and bolts with the world so they stay put in the map.
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';
import { buildNature, NATURE } from './walk-nature.js';

const EYE = 1.65;
export const WORLD_ARENAS = [
  { id: 'w-courtyard', key: 'courtyard', name: 'Courtyard', short: 'Courtyard', hub: [0, 0] },
  { id: 'w-forest', key: 'forest', name: NATURE.forest.name, short: 'Forest', hub: [0, -14] },
  { id: 'w-beach', key: 'beach', name: NATURE.beach.name, short: 'Beach', hub: [0, -6] },
  { id: 'w-meadow', key: 'meadow', name: NATURE.meadow.name, short: 'Meadow', hub: [0, -14] },
];

// One copy of each place, kept after the first load (they're a few MB each).
const cache = {};
async function loadCourtyard(onProgress) {
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_u, n, total) => onProgress && onProgress(n / total);
  const [g, gltf] = await Promise.all([
    fetch('assets/walk/sponza-grid.json').then((r) => r.json()),
    new GLTFLoader(manager).loadAsync('assets/walk/sponza/Sponza.gltf'),
  ]);
  const raw = atob(g.bits);
  const bits = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bits[i] = raw.charCodeAt(i);
  const model = gltf.scene;
  model.position.y = -g.floorY;
  model.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) if (m[k]) m[k].anisotropy = 4;
    if (m.alphaTest > 0) m.side = THREE.DoubleSide;
  });
  const blocked = (x, z) => {
    const i = Math.floor((x - g.x0) / g.cell);
    const j = Math.floor((z - g.z0) / g.cell);
    if (i < 0 || j < 0 || i >= g.w || j >= g.h) return true;
    const k = j * g.w + i;
    return (bits[k >> 3] >> (k & 7)) & 1;
  };
  return {
    id: 'courtyard', name: 'Courtyard', group: model, heightAt: () => 0, blocked, start: [9, -0.35], yaw: Math.PI / 2,
    background: null, environment: null, fog: null, sun: { pos: [5, 24, 4], intensity: 3.4 }, courtyard: true, update() {},
  };
}
function load(key, renderer, onProgress) {
  if (!cache[key]) cache[key] = (key === 'courtyard' ? loadCourtyard(onProgress) : buildNature(key, renderer, onProgress, { density: 0.4 }))
    .catch((e) => { delete cache[key]; throw e; });
  return cache[key];
}

// Steps on the spot: each step bounces the phone; keep walking while the steps keep coming.
const motion = { base: 9.81, armed: true, lastStep: 0, until: 0 };
addEventListener('devicemotion', (e) => {
  const a = e.accelerationIncludingGravity;
  if (!a || a.x == null) return;
  const m = Math.hypot(a.x, a.y, a.z);
  motion.base += (m - motion.base) * 0.03;
  const dev = m - motion.base;
  const now = performance.now() / 1000;
  if (motion.armed && dev > 1.5 && now - motion.lastStep > 0.3) {
    motion.armed = false;
    motion.until = now + (now - motion.lastStep < 1.2 ? 0.75 : 0.55);
    motion.lastStep = now;
  } else if (!motion.armed && dev < 0.4) motion.armed = true;
});
const keys = new Set();
addEventListener('keydown', (e) => { if (!e.target || !/INPUT|TEXTAREA/.test(e.target.tagName)) keys.add(e.key.toLowerCase()); });
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());

// The environment entry for environments.js
export function worldArena(def) {
  return (ctx) => {
    const root = new THREE.Group();      // turned to the environment frame by Environments
    const map = new THREE.Group();       // the place, shifted so that you stand at the origin
    root.add(map);
    // the sky photo all around you (moves with you, like the real sky)
    const skyMat = new THREE.MeshBasicMaterial({ color: 0x0b0d12, side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(150, 64, 32), skyMat);
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    root.add(sky);
    const hemi = new THREE.HemisphereLight(0xd6e6ff, 0x7a6448, 1.25);
    const amb = new THREE.AmbientLight(0xffffff, 0.18);
    const sun = new THREE.DirectionalLight(0xfff0d6, 3);
    map.add(hemi, amb, sun, sun.target);

    let world = null;
    let loading = null;
    const pos = new THREE.Vector3();     // where you stand on the map (x, z)
    let ground = 0;
    let speed = 0;
    let bob = 0;
    const delta = new THREE.Vector3();   // scene-space shift of the world not yet handed to the game
    const _f = new THREE.Vector3();
    const _p = new THREE.Vector3();
    const _q = new THREE.Quaternion();

    function blocked(x, z) {
      if (!world) return false;
      if (Math.hypot(x, z) > 48 && !world.courtyard) return true;
      return !!world.blocked(x, z);
    }
    // a start spot with about a metre of open ground all round, so you can walk off in any direction
    function roomy(x, z) {
      for (let a = 0; a < 8; a++) if (blocked(x + Math.cos(a * Math.PI / 4) * 1.1, z + Math.sin(a * Math.PI / 4) * 1.1)) return false;
      return true;
    }
    function freeSpot(x, z) {
      for (let r = 0; r < 80; r++) for (let a = 0; a < 16; a++) {
        const px = x + Math.cos(a / 16 * Math.PI * 2) * r * 0.1;
        const pz = z + Math.sin(a / 16 * Math.PI * 2) * r * 0.1;
        if (!blocked(px, pz) && roomy(px, pz)) return [px, pz];
      }
      return [x, z];
    }
    function tryMove(dx, dz) {
      if (blocked(pos.x, pos.z) || !blocked(pos.x + dx, pos.z + dz)) { pos.x += dx; pos.z += dz; return; }
      if (!blocked(pos.x + dx, pos.z)) pos.x += dx;
      else if (!blocked(pos.x, pos.z + dz)) pos.z += dz;
    }
    function place() {
      map.position.set(-pos.x, -(ground + EYE + Math.sin(bob * Math.PI) * 0.012 * Math.min(1, speed / 1.2)), -pos.z);
    }
    function apply(w) {
      world = w;
      map.add(w.group);
      skyMat.map = w.background || null;
      skyMat.color.set(w.background ? 0xffffff : 0x9fb4cc);
      skyMat.needsUpdate = true;
      const nature = !w.courtyard;
      hemi.intensity = nature ? 0.35 : 1.25;
      amb.intensity = nature ? 0.05 : 0.18;
      sun.position.set(...w.sun.pos);
      sun.intensity = w.sun.intensity;
      [pos.x, pos.z] = freeSpot(w.start[0], w.start[1]);
      pos.y = 0;
      ground = w.heightAt(pos.x, pos.z);
      place();
      if (root.visible) showScene();
    }
    function showScene() {
      const s = ctx.env.scene;
      s.fog = world ? world.fog : null;
      s.environment = world ? world.environment : null;
      s.environmentIntensity = world && world.envIntensity ? world.envIntensity : 1;
    }

    const entry = {
      root,
      toneMapping: THREE.ACESFilmicToneMapping,
      roam: {
        get ready() { return !!world; },
        get pos() { return pos; },
        get speed() { return speed; },
        hub: def.hub,
        // the world's shift since the last call (scene space), for things that live in the map
        take(out) { out.copy(delta); delta.set(0, 0, 0); return out; },
        // a map point → scene space (where you see it now)
        toScene(x, y, z, out) { return out.set(x, y, z).applyMatrix4(map.matrixWorld); },
        groundAt(x, z) { return world ? world.heightAt(x, z) : 0; },
        get eyeY() { return ground + EYE; },
        walking: () => performance.now() / 1000 < motion.until,
      },
      onShow() {
        showScene();
        if (world || loading) return;
        ctx.toast(`Loading ${def.name}…`, 2500);
        loading = load(def.key, ctx.renderer, null).then((w) => { loading = null; apply(w); ctx.toast(`${def.name} · step on the spot to walk`, 2600); })
          .catch(() => { loading = null; ctx.toast(`Couldn't load ${def.name}`, 2500); });
      },
      onHide() {
        const s = ctx.env.scene;
        s.fog = null;
        s.environment = null;
      },
      update(t, dt) {
        if (!world) return;
        root.updateMatrixWorld();
        const before = _p.setFromMatrixPosition(map.matrixWorld).clone();
        // where to go: your steps (or keys), along where you look, flat on the ground
        _f.set(0, 0, -1).applyQuaternion(ctx.camera.quaternion);
        _f.applyQuaternion(_q.copy(root.quaternion).invert());
        _f.y = 0;
        if (_f.lengthSq() < 1e-4) _f.set(0, 0, -1);
        _f.normalize();
        const right = new THREE.Vector3(-_f.z, 0, _f.x);
        const mv = new THREE.Vector3();
        if (keys.has('w') || keys.has('arrowup')) mv.add(_f);
        if (keys.has('s') || keys.has('arrowdown')) mv.sub(_f);
        if (keys.has('d') || keys.has('arrowright')) mv.add(right);
        if (keys.has('a') || keys.has('arrowleft')) mv.sub(right);
        const stepping = performance.now() / 1000 < motion.until;
        if (stepping && mv.lengthSq() === 0) mv.add(_f);
        const want = ctx.immersion.target > 0.5 && mv.lengthSq() > 0 ? (keys.has('shift') ? 3 : 1.5) : 0;
        speed += (want - speed) * (1 - Math.exp(-(want > speed ? 5 : 7) * dt));
        if (mv.lengthSq() > 0) mv.normalize(); else mv.copy(_f);
        this._dir = this._dir || new THREE.Vector3(0, 0, -1);
        if (want > 0) this._dir.copy(mv);
        if (speed > 0.01) {
          const d = speed * dt;
          tryMove(this._dir.x * d, this._dir.z * d);
          bob += d * 4.2;
        }
        ground += (world.heightAt(pos.x, pos.z) - ground) * (1 - Math.exp(-12 * dt));
        place();
        map.updateMatrixWorld();
        delta.add(_p.setFromMatrixPosition(map.matrixWorld).sub(before));
        if (world.update) world.update(t, dt, new THREE.Vector3(pos.x, ground + EYE, pos.z));
      },
    };
    return entry;
  };
}
