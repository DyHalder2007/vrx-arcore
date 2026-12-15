// Nature worlds for WALK: terrain + real scanned plants and rocks (Poly Haven, CC0), the matching
// 360° photo as the far horizon, wind, and things that react to you (grass parts as you walk
// through it, butterflies fly off, waves wash the shore).
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';

const N = 'assets/walk/nature/';
const G = 'assets/walk/ground/';

// ---------------------------------------------------------------------------
// The worlds
//   props: f = model file, n = how many, s = scale range, r = ring (min/max distance from the centre),
//   solid = blocks you (collision radius as a share of its footprint), sway = moves in the wind,
//   bend = parts when you walk through it, cluster = grows in patches, shadow = casts a shadow
// ---------------------------------------------------------------------------
export const NATURE = {
  forest: {
    name: 'Mossy Forest', sky: 'assets/env/mossy_forest.jpg', ground: 'forest_leaves_04', tile: 3.2, surface: 'leaves',
    hill: 1.6, fog: [18, 58], sun: [8, 20, 5], sunI: 1.9, envI: 0.9, tint: [0.9, 0.95, 0.85], start: [0, 0], yaw: 0,
    life: { butterflies: 6, motes: 260 },
    props: [
      { f: 'fir_sapling', n: 16, s: [2.6, 4.2], r: [5, 42], solid: 0.25, sway: 0.5, shadow: true },
      { f: 'pine_sapling_small', n: 46, s: [2.2, 3.8], r: [3.5, 45], solid: 0.2, sway: 0.6, shadow: true },
      { f: 'rock_moss_set_01', n: 5, s: [0.8, 1.3], r: [8, 40], solid: 0.55, shadow: true },
      { f: 'rock_moss_set_02', n: 5, s: [0.8, 1.3], r: [8, 40], solid: 0.55, shadow: true },
      { f: 'tree_stump_01', n: 6, s: [1, 1.6], r: [4, 35], solid: 0.6, shadow: true },
      { f: 'tree_stump_02', n: 6, s: [1, 1.6], r: [4, 35], solid: 0.6, shadow: true },
      { f: 'dead_tree_trunk', n: 6, s: [1.2, 2], r: [5, 38], solid: 0.4, shadow: true },
      { f: 'pine_roots', n: 6, s: [1, 1.5], r: [4, 38] },
      { f: 'dry_branches_medium_01', n: 16, s: [0.8, 1.4], r: [2, 40] },
      { f: 'fern_02', n: 90, s: [0.8, 1.5], r: [2.5, 44], sway: 0.6, bend: 1, cluster: 6 },
      { f: 'grass_medium_02', n: 90, s: [0.8, 1.3], r: [2, 44], sway: 1, bend: 1, cluster: 10 },
      { f: 'moss_01', n: 60, s: [2, 4], r: [1, 40], cluster: 6 },
    ],
  },
  beach: {
    name: 'Hidden Beach', sky: 'assets/env/secluded_beach.jpg', ground: 'coast_sand_01', tile: 4, surface: 'sand',
    hill: 0.9, fog: [30, 85], sun: [-14, 22, -10], sunI: 2.6, envI: 1, tint: [1, 0.97, 0.9], start: [0, 4], yaw: 0,
    sea: { level: -0.45, shore: -6 }, life: { butterflies: 2, motes: 0 },
    props: [
      { f: 'coast_rocks_05', n: 9, s: [0.9, 1.8], r: [9, 40], solid: 0.6, shadow: true, zone: 'shore' },
      { f: 'sand_rocks_small_01', n: 10, s: [0.8, 1.5], r: [5, 40], solid: 0.45, shadow: true },
      { f: 'pachira_aquatica_01', n: 10, s: [1.2, 2], r: [8, 40], solid: 0.25, sway: 0.5, shadow: true, zone: 'land' },
      { f: 'calathea_orbifolia_01', n: 24, s: [1, 1.6], r: [6, 40], sway: 0.6, bend: 1, zone: 'land', cluster: 4 },
      { f: 'fern_02', n: 30, s: [0.9, 1.4], r: [9, 42], sway: 0.6, bend: 1, zone: 'land', cluster: 5 },
      { f: 'grass_bermuda_01', n: 110, s: [1, 1.6], r: [7, 44], sway: 1, bend: 1, zone: 'land', cluster: 10 },
      { f: 'wooden_barrels_01', n: 2, s: [1, 1], r: [4, 9], solid: 0.5, shadow: true, zone: 'land' },
      { f: 'wooden_crate_01', n: 4, s: [1, 1.2], r: [3, 10], solid: 0.7, shadow: true, zone: 'land' },
      { f: 'dead_tree_trunk_02', n: 3, s: [1.2, 1.8], r: [5, 30], solid: 0.4, shadow: true },
    ],
  },
  meadow: {
    name: 'Lake Meadow', sky: 'assets/env/lakeside.jpg', ground: 'leafy_grass', tile: 3, surface: 'grass',
    hill: 2.2, fog: [26, 75], sun: [12, 24, 8], sunI: 2.5, envI: 1, tint: [0.78, 1.0, 0.62], start: [0, 0], yaw: 0,
    life: { butterflies: 14, motes: 0 },
    props: [
      { f: 'island_tree_02', n: 12, s: [1.5, 2.4], r: [7, 45], solid: 0.12, sway: 0.4, shadow: true },
      { f: 'rock_moss_set_01', n: 10, s: [0.9, 1.6], r: [6, 40], solid: 0.55, shadow: true },
      { f: 'rock_face_01', n: 3, s: [1.2, 1.8], r: [22, 42], solid: 0.5, shadow: true },
      { f: 'rock_face_02', n: 3, s: [1.2, 1.8], r: [18, 42], solid: 0.5, shadow: true },
      { f: 'dead_tree_trunk_02', n: 4, s: [1.2, 1.8], r: [6, 35], solid: 0.4, shadow: true },
      { f: 'shrub_02', n: 18, s: [0.8, 1.4], r: [4, 42], solid: 0.3, sway: 0.7, bend: 0.6, shadow: true },
      { f: 'shrub_04', n: 30, s: [1, 1.8], r: [3, 42], sway: 0.8, bend: 1, cluster: 5 },
      { f: 'stone_01', n: 50, s: [2, 6], r: [2, 40], cluster: 5 },
      { f: 'fern_02', n: 30, s: [0.9, 1.4], r: [8, 44], sway: 0.6, bend: 1, cluster: 5 },
      { f: 'dandelion_01', n: 160, s: [1, 1.5], r: [2, 44], sway: 1, bend: 1, cluster: 12 },
      { f: 'periwinkle_plant', n: 60, s: [1, 1.6], r: [2, 44], sway: 0.8, bend: 1, cluster: 6 },
      { f: 'grass_medium_02', n: 150, s: [0.9, 1.4], r: [1.5, 46], sway: 1, bend: 1, cluster: 14 },
    ],
  },
};

// ---------------------------------------------------------------------------
// Noise + terrain height
// ---------------------------------------------------------------------------
function hash2(x, z) { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi), c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z) { let s = 0, a = 0.5, f = 1; for (let i = 0; i < 4; i++) { s += a * (vnoise(x * f, z * f) * 2 - 1); f *= 2.03; a *= 0.5; } return s; }
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function makeHeight(W) {
  return (x, z) => {
    const r = Math.hypot(x, z);
    let h = W.hill * fbm(x * 0.035 + 7, z * 0.035 - 3) * smooth(4, 20, r) + 0.15 * fbm(x * 0.25, z * 0.25);
    if (W.sea) {
      // the beach falls away to the sea (−z): dry sand, wet sand, then the water deepens
      const k = smooth(W.sea.shore + 6, W.sea.shore - 14, z);
      h = h * (1 - k) + (W.sea.level - 0.2 + (z - W.sea.shore) * 0.09) * k;
      h += 0.35 * smooth(W.sea.shore + 4, W.sea.shore + 30, z);
    }
    return h;
  };
}

// random numbers you get back the same every time (the world is laid out identically on every visit)
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// ---------------------------------------------------------------------------
// Models → pieces (each variant in a file, base at the ground, centred)
// ---------------------------------------------------------------------------
const gltfLoader = new GLTFLoader();
const pieceCache = {};
async function pieces(file, manager) {
  if (pieceCache[file]) return pieceCache[file];
  const gl = await new GLTFLoader(manager).loadAsync(`${N}${file}.glb`);
  const sc = gl.scene;
  sc.updateMatrixWorld(true);
  let list = sc.children;
  while (list.length === 1 && !list[0].isMesh && list[0].children.length > 0) list = list[0].children;
  // parts that stand in the same spot (a tree's trunk and its leaves) belong together;
  // variants laid out side by side are separate pieces
  const nodes = list.map((n) => ({ n, box: new THREE.Box3().setFromObject(n) })).filter((o) => !o.box.isEmpty());
  const groups = [];
  for (const o of nodes) {
    const g = groups.find((gr) => {
      const b = gr.box;
      const ox = Math.min(b.max.x, o.box.max.x) - Math.max(b.min.x, o.box.min.x);
      const oz = Math.min(b.max.z, o.box.max.z) - Math.max(b.min.z, o.box.min.z);
      if (ox <= 0 || oz <= 0) return false;
      const small = Math.min((b.max.x - b.min.x) * (b.max.z - b.min.z), (o.box.max.x - o.box.min.x) * (o.box.max.z - o.box.min.z));
      return ox * oz > 0.3 * small;
    });
    if (g) { g.nodes.push(o.n); g.box.union(o.box); } else groups.push({ nodes: [o.n], box: o.box.clone() });
  }
  const out = [];
  for (const gr of groups) {
    const box = gr.box;
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const shift = new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z);
    const meshes = [];
    for (const node of gr.nodes) node.traverse((o) => { if (o.isMesh) meshes.push({ geometry: o.geometry, material: o.material, matrix: shift.clone().multiply(o.matrixWorld) }); });
    if (meshes.length) out.push({ meshes, radius: Math.max(size.x, size.z) / 2, height: size.y });
  }
  pieceCache[file] = out;
  return out;
}
gltfLoader.manager = THREE.DefaultLoadingManager;

// wind + "parts when you walk through it", added to a plant's own material
const windU = { uTime: { value: 0 }, uPlayer: { value: new THREE.Vector3(999, 0, 999) } };
function windy(mat, sway, bend) {
  const key = `w${sway}_${bend}`;
  if (mat.userData.wind === key) return mat;
  const m = mat.clone();
  m.userData.wind = key;
  if (m.alphaTest > 0 || m.transparent) m.side = THREE.DoubleSide;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = windU.uTime;
    sh.uniforms.uPlayer = windU.uPlayer;
    sh.vertexShader = `uniform float uTime; uniform vec3 uPlayer;\n${sh.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
      {
        mat4 im = mat4(1.0);
        #ifdef USE_INSTANCING
          im = instanceMatrix;
        #endif
        vec4 wp = modelMatrix * im * vec4(position, 1.0);
        vec4 base = modelMatrix * im * vec4(0.0, 0.0, 0.0, 1.0);
        float h = max(wp.y - base.y, 0.0);
        float ph = base.x * 0.37 + base.z * 0.29;
        vec3 off = vec3(sin(uTime * 1.7 + ph) + 0.4 * sin(uTime * 3.1 + ph * 2.0), 0.0, 0.6 * cos(uTime * 1.3 + ph * 1.4)) * ${(0.045 * sway).toFixed(4)} * h;
        vec2 d = wp.xz - uPlayer.xz;
        float dl = length(d);
        float push = ${(0.38 * bend).toFixed(3)} * (1.0 - smoothstep(0.15, 0.85, dl)) * min(h * 2.5, 1.0);
        off.xz += (dl > 0.001 ? d / dl : vec2(0.0)) * push;
        off.y -= push * 0.35;
        // world offset → this mesh's own space
        // (rotation + uniform scale: the inverse is the transpose over the squared scale)
        mat3 m3 = mat3(modelMatrix * im);
        transformed += (transpose(m3) * off) / max(dot(m3[0], m3[0]), 1e-6);
      }`);
  };
  m.customProgramCacheKey = () => key;
  return m;
}

// ---------------------------------------------------------------------------
// Build a world
// ---------------------------------------------------------------------------
// density < 1 places fewer of the small, soft things (grass, ferns, moss, branches): used by the
// game arenas, which also run hand tracking on the phone's GPU. Trees, rocks and walls stay.
export async function buildNature(id, renderer, onProgress, { density = 1 } = {}) {
  const W = NATURE[id];
  const heightAt = makeHeight(W);
  const group = new THREE.Group();
  const manager = new THREE.LoadingManager();
  let done = 0;
  const total = W.props.length + 4;
  const tick = () => { done++; if (onProgress) onProgress(done / total); };

  // sky photo: the background, the light, and the colour of the haze at the horizon
  const skyTex = await new THREE.TextureLoader().loadAsync(W.sky);
  skyTex.mapping = THREE.EquirectangularReflectionMapping;
  skyTex.colorSpace = THREE.SRGBColorSpace;
  const pm = new THREE.PMREMGenerator(renderer);
  const envTex = pm.fromEquirectangular(skyTex).texture;
  pm.dispose();
  const fogColor = (() => {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 64;
    const g = c.getContext('2d');
    g.drawImage(skyTex.image, 0, 0, 128, 64);
    const d = g.getImageData(0, 30, 128, 3).data;
    let r = 0, gg = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4;
    return new THREE.Color(r / n / 255, gg / n / 255, b / n / 255).convertSRGBToLinear();
  })();
  tick();

  // ground
  const tl = new THREE.TextureLoader();
  const gtex = (k, srgb) => { const t = tl.load(`${G}${W.ground}_${k}.jpg`); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); return t; };
  const SIZE = 140, SEG = 140;
  const tg = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  tg.rotateX(-Math.PI / 2);
  const P = tg.attributes.position;
  const UV = tg.attributes.uv;
  const col = new Float32Array(P.count * 3);
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), z = P.getZ(i);
    P.setY(i, heightAt(x, z));
    UV.setXY(i, x / W.tile, z / W.tile);
    // big soft patches so the texture never looks tiled
    const v = 0.78 + 0.22 * (fbm(x * 0.06 + 11, z * 0.06 + 5) * 0.5 + 0.5) + 0.08 * fbm(x * 0.4, z * 0.4);
    let r = v * W.tint[0], g = v * W.tint[1], b = v * W.tint[2];
    if (W.sea) { const wet = smooth(W.sea.shore + 5, W.sea.shore - 1, z); r *= 1 - 0.35 * wet; g *= 1 - 0.32 * wet; b *= 1 - 0.25 * wet; }
    col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b;
  }
  tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  tg.computeVertexNormals();
  const ground = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ map: gtex('diff', true), normalMap: gtex('nor'), roughnessMap: gtex('rough'), vertexColors: true, roughness: 1, envMapIntensity: 0.6 }));
  ground.receiveShadow = true;
  group.add(ground);
  tick();

  // sea
  let sea = null;
  if (W.sea) {
    const sg = new THREE.PlaneGeometry(200, 120, 160, 80);
    sg.rotateX(-Math.PI / 2);
    sg.translate(0, W.sea.level, W.sea.shore - 54);
    const dep = new Float32Array(sg.attributes.position.count);
    for (let i = 0; i < dep.length; i++) dep[i] = W.sea.level - heightAt(sg.attributes.position.getX(i), sg.attributes.position.getZ(i));
    sg.setAttribute('depth', new THREE.BufferAttribute(dep, 1));
    sea = new THREE.Mesh(sg, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: windU.uTime, uEnv: { value: skyTex }, uFog: { value: fogColor }, uNear: { value: W.fog[0] }, uFar: { value: W.fog[1] + 40 } },
      vertexShader: `attribute float depth; varying float vD; varying vec3 vW; uniform float uTime;
        void main(){ vD = depth; vec3 p = position;
          p.y += 0.05 * sin(p.z * 0.6 + uTime * 1.3) * smoothstep(0.0, 1.5, depth);
          vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform float uTime; uniform sampler2D uEnv; uniform vec3 uFog; uniform float uNear, uFar; varying float vD; varying vec3 vW;
        vec2 eqUV(vec3 d){ return vec2(atan(d.z, d.x) * 0.15915 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31831 + 0.5); }
        void main(){
          if (vD < -0.02) discard;
          vec2 p = vW.xz;
          vec3 n = normalize(vec3(
            0.07 * sin(p.x * 1.7 + uTime * 1.1) + 0.05 * sin(p.x * 3.9 - p.y * 2.3 + uTime * 1.9) + 0.03 * sin(p.y * 7.1 + uTime * 2.7),
            1.0,
            0.07 * cos(p.y * 1.3 + uTime * 0.9) + 0.05 * cos(p.y * 4.3 + p.x * 1.9 - uTime * 1.6) + 0.03 * cos(p.x * 6.7 - uTime * 2.3)));
          vec3 v = normalize(vW - cameraPosition);
          vec3 r = reflect(v, n);
          r.y = abs(r.y);
          vec3 sky = texture2D(uEnv, eqUV(r)).rgb;
          float fres = 0.04 + 0.96 * pow(1.0 - max(dot(-v, n), 0.0), 5.0);
          vec3 deep = mix(vec3(0.03, 0.22, 0.26), vec3(0.01, 0.07, 0.12), smoothstep(0.3, 4.0, vD));
          vec3 c = mix(deep, sky, fres);
          // surf: lines of foam running up the beach
          float wave = sin(vD * 9.0 - uTime * 1.6) * 0.5 + 0.5;
          float foam = smoothstep(0.35, 0.0, vD) * (0.55 + 0.45 * wave) + smoothstep(0.9, 0.2, vD) * smoothstep(0.92, 1.0, wave) * 0.6;
          c = mix(c, vec3(0.92), clamp(foam, 0.0, 1.0));
          float a = clamp(0.55 + vD * 0.5 + foam * 0.3, 0.0, 0.95) * smoothstep(-0.02, 0.06, vD);
          float f = smoothstep(uNear, uFar, length(vW - cameraPosition));
          gl_FragColor = vec4(mix(c, uFog, f), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    sea.renderOrder = 2;
    group.add(sea);
  }
  tick();

  // plants, rocks, logs
  const rand = rng(id.length * 7919 + 17);
  const solids = [];       // [x, z, r]
  const placeOK = (x, z, zone, rad) => {
    if (W.sea) {
      const h = heightAt(x, z);
      if (zone === 'land' && h < W.sea.level + 0.25) return false;
      if (zone === 'shore' && (h > W.sea.level + 1.2 || h < W.sea.level - 1.2)) return false;
      if (!zone && h < W.sea.level + 0.05) return false;
    }
    const [sx, sz] = W.start;
    if (Math.hypot(x - sx, z - sz) < 2.2 + rad) return false;
    for (const s of solids) if (Math.hypot(x - s[0], z - s[1]) < s[2] + rad + 0.6) return false;
    return true;
  };
  let tris = 0;
  const byFile = {};
  for (const p of W.props) {
    const ps = await pieces(p.f, manager);
    if (!ps.length) { tick(); continue; }
    const per = ps.map(() => []);
    const pn = p.solid ? p.n : Math.max(1, Math.round(p.n * density));
    const centers = p.cluster ? Array.from({ length: Math.ceil(pn / p.cluster) }, () => { const a = rand() * Math.PI * 2, r = p.r[0] + rand() * (p.r[1] - p.r[0]); return [Math.cos(a) * r, Math.sin(a) * r]; }) : null;
    for (let i = 0, tries = 0; i < pn && tries < pn * 25; tries++) {
      let x, z;
      if (centers) { const c = centers[Math.floor(rand() * centers.length)]; const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * 2.6; x = c[0] + Math.cos(a) * r; z = c[1] + Math.sin(a) * r; }
      else { const a = rand() * Math.PI * 2, r = p.r[0] + Math.sqrt(rand()) * (p.r[1] - p.r[0]); x = Math.cos(a) * r; z = Math.sin(a) * r; }
      const k = Math.floor(rand() * ps.length);
      const s = p.s[0] + rand() * (p.s[1] - p.s[0]);
      const rad = p.solid ? ps[k].radius * s * p.solid : 0;
      if (!placeOK(x, z, p.zone, rad)) continue;
      if (p.solid) solids.push([x, z, Math.max(0.25, rad)]);
      const y = heightAt(x, z) - 0.04 * s;
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(p.solid ? (rand() - 0.5) * 0.08 : 0, rand() * Math.PI * 2, p.solid ? (rand() - 0.5) * 0.08 : 0)),
        new THREE.Vector3(s, s, s));
      per[k].push(m);
      i++;
    }
    // instanced, split into 8 slices around you so what's behind you isn't drawn
    ps.forEach((pc, k) => {
      const all = per[k];
      if (!all.length) return;
      const slices = Array.from({ length: 8 }, () => []);
      for (const m of all) { const e = m.elements; const a = Math.atan2(e[14], e[12]); slices[Math.min(7, Math.floor(((a + Math.PI) / (Math.PI * 2)) * 8))].push(m); }
      for (const sl of slices) {
        if (!sl.length) continue;
        for (const mm of pc.meshes) {
          const mat = p.sway || p.bend ? windy(mm.material, p.sway || 0, p.bend || 0) : mm.material;
          const im = new THREE.InstancedMesh(mm.geometry, mat, sl.length);
          const tmp = new THREE.Matrix4();
          sl.forEach((m, j) => im.setMatrixAt(j, tmp.multiplyMatrices(m, mm.matrix)));
          im.castShadow = !!p.shadow;
          im.receiveShadow = true;
          im.computeBoundingSphere();
          group.add(im);
          const tc = (mm.geometry.index ? mm.geometry.index.count : mm.geometry.attributes.position.count) / 3 * sl.length;
          tris += tc;
          byFile[p.f] = Math.round((byFile[p.f] || 0) + tc);
        }
      }
    });
    tick();
  }

  // life: butterflies that flit about and fly off when you come close; drifting motes of light
  const life = [];
  const wingTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(20, 26, 2, 24, 30, 30);
    gr.addColorStop(0, '#fff5c0');
    gr.addColorStop(0.5, id === 'forest' ? '#6fb7ff' : '#ffb13b');
    gr.addColorStop(1, '#2a1a08');
    g.fillStyle = gr;
    g.beginPath();
    g.ellipse(30, 22, 28, 18, -0.3, 0, Math.PI * 2);
    g.ellipse(26, 46, 18, 13, 0.4, 0, Math.PI * 2);
    g.fill();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const wingGeo = new THREE.PlaneGeometry(0.06, 0.06).translate(0.03, 0, 0);
  const wingMat = new THREE.MeshBasicMaterial({ map: wingTex, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide });
  for (let i = 0; i < (W.life.butterflies || 0); i++) {
    const b = new THREE.Group();
    const L = new THREE.Mesh(wingGeo, wingMat);
    const R = new THREE.Mesh(wingGeo, wingMat);
    R.scale.x = -1;
    b.add(L, R);
    const a = rand() * Math.PI * 2, r = 3 + rand() * 18;
    const home = new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
    b.position.set(home.x, heightAt(home.x, home.z) + 0.6, home.z);
    group.add(b);
    life.push({ b, L, R, home, vel: new THREE.Vector3(), t: rand() * 10, flee: 0 });
  }
  let motes = null;
  if (W.life.motes) {
    const n = W.life.motes;
    const g = new THREE.BufferGeometry();
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * 24; arr[i * 3] = Math.cos(a) * r; arr[i * 3 + 2] = Math.sin(a) * r; arr[i * 3 + 1] = heightAt(arr[i * 3], arr[i * 3 + 2]) + 0.3 + rand() * 3.5; }
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    motes = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xfff2c4, size: 0.035, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending }));
    group.add(motes);
  }

  // collision: a coarse grid of the solid things
  const CELL = 2;
  const cells = new Map();
  for (const s of solids) {
    for (let cx = Math.floor((s[0] - s[2]) / CELL); cx <= Math.floor((s[0] + s[2]) / CELL); cx++) {
      for (let cz = Math.floor((s[1] - s[2]) / CELL); cz <= Math.floor((s[1] + s[2]) / CELL); cz++) {
        const key = `${cx},${cz}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(s);
      }
    }
  }
  const BODY = 0.22;
  function blocked(x, z) {
    if (Math.hypot(x, z) > 50) return true;
    if (W.sea && heightAt(x, z) < W.sea.level - 0.5) return true;   // too deep to wade
    const list = cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
    if (list) for (const s of list) if (Math.hypot(x - s[0], z - s[1]) < s[2] + BODY) return true;
    return false;
  }
  const surfaceAt = (x, z) => (W.sea && heightAt(x, z) < W.sea.level + 0.02 ? 'water' : W.surface);

  return {
    id, name: W.name, group, heightAt, blocked, surfaceAt, tris: Math.round(tris), byFile, pieceCount: Object.fromEntries(W.props.map((p) => [p.f, (pieceCache[p.f] || []).length])),
    start: W.start, yaw: W.yaw,
    background: skyTex, environment: envTex, envIntensity: W.envI, fog: new THREE.Fog(fogColor, W.fog[0], W.fog[1]),
    sun: { pos: W.sun, intensity: W.sunI, extent: 40 },
    sea: !!W.sea,
    update(t, dt, player) {
      windU.uTime.value = t;
      windU.uPlayer.value.copy(player);
      for (const f of life) {
        f.t += dt;
        const d = f.b.position.distanceTo(player);
        if (d < 1.6) f.flee = 2.5;
        f.flee = Math.max(0, f.flee - dt);
        // wander around home in loops; flee up and away from you
        const want = new THREE.Vector3(Math.sin(f.t * 0.7) * 1.5, 0, Math.cos(f.t * 0.53) * 1.5).add(f.home);
        want.y = heightAt(want.x, want.z) + 0.5 + 0.4 * Math.sin(f.t * 1.3);
        if (f.flee > 0) want.copy(f.b.position).add(f.b.position.clone().sub(player).setY(0).normalize().multiplyScalar(3)).setY(f.b.position.y + 0.8);
        f.vel.lerp(want.sub(f.b.position).multiplyScalar(f.flee > 0 ? 2.2 : 0.9), 1 - Math.exp(-3 * dt));
        f.b.position.addScaledVector(f.vel, dt);
        if (f.flee <= 0 && f.b.position.y > heightAt(f.b.position.x, f.b.position.z) + 3) f.home.set(f.b.position.x, 0, f.b.position.z);
        f.b.rotation.y = Math.atan2(f.vel.x, f.vel.z);
        const flap = Math.sin(f.t * (f.flee > 0 ? 38 : 22)) * 1.1;
        f.L.rotation.z = 0.2 + flap;
        f.R.rotation.z = -0.2 - flap;
      }
      if (motes) { motes.rotation.y = t * 0.01; motes.material.opacity = 0.45 + 0.25 * Math.sin(t * 0.7); }
    },
  };
}
