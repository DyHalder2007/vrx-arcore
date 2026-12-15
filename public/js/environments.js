// Immersive environments, all procedural (no downloads): shaders for skies, water and
// ground, plus a few nearby objects so the stereo depth feels real.
import * as THREE from 'three';
import { WORLD_ARENAS, worldArena } from './arena3d.js';

const NOISE = /* glsl */`
float hash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * noise(p); p *= 2.03; a *= 0.5; } return s; }
`;

const WORLD_VERT = /* glsl */`
varying vec3 vW; varying vec3 vDir;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vDir = (modelMatrix * vec4(position, 0.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FLOOR_Y = -1.3; // seated eye height above the ground

function shaderMat(frag, uniforms, extra = {}) {
  return new THREE.ShaderMaterial({
    uniforms, vertexShader: WORLD_VERT,
    fragmentShader: `${NOISE}\nvarying vec3 vW; varying vec3 vDir;\n${frag}`,
    ...extra,
  });
}

// Skies are expensive (several layers of noise per pixel), so they are not drawn directly.
// The sky shader is rendered once into a cube map, and what you see is a sphere that just
// samples it. Animated skies refresh one face of the cube every `every` frames.
// The sky shader works in the environment's own (local) directions: sun uniforms passed here
// must be local too.
const SKY_DISPLAY = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false,
  uniforms: { uCube: { value: null } },
  vertexShader: /* glsl */`
    varying vec3 vL;
    void main(){ vL = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform samplerCube uCube; varying vec3 vL;
    void main(){ gl_FragColor = vec4(textureCube(uCube, normalize(vL)).rgb, 1.0); }`,
});

function sky(frag, uniforms, { every = 0 } = {}) {
  // dither before the 8-bit cube map quantizes the colours: no banding in dark gradients
  frag = frag.replace('gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);',
    'gl_FragColor = vec4(min(col, vec3(1.0)) + (hash(vDir * 91.7) - 0.5) / 255.0, 1.0);');
  const src = shaderMat(frag, uniforms, { side: THREE.BackSide, depthWrite: false });
  const m = new THREE.Mesh(new THREE.SphereGeometry(150, 48, 24), SKY_DISPLAY.clone());
  m.renderOrder = -10;
  m.frustumCulled = false;
  m.userData.skyBake = { mat: src, every };
  return m;
}

function ground(frag, uniforms, size = 400) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), shaderMat(frag, uniforms));
  m.rotation.x = -Math.PI / 2;
  m.position.y = FLOOR_Y;
  m.renderOrder = -5;
  return m;
}

// Glowing points. Positions wrap inside a box so they can drift forever.
function particles(ctx, { count, box, center = [0, 0, 0], colors, size = [0.05, 0.15], speed = [0, 0, 0],
  sway = 0, twinkle = 0, sphere = 0, screenSize = false }) {
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const sz = new Float32Array(count);
  const seed = new Float32Array(count);
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    if (sphere) {
      const v = new THREE.Vector3().randomDirection();
      if (v.y < -0.15) v.y = -v.y;
      pos.set(v.multiplyScalar(sphere).toArray(), i * 3);
    } else {
      pos.set([(Math.random() - 0.5) * box[0], (Math.random() - 0.5) * box[1], (Math.random() - 0.5) * box[2]], i * 3);
    }
    c.set(colors[i % colors.length]);
    col.set([c.r, c.g, c.b], i * 3);
    sz[i] = size[0] + Math.random() ** 2 * (size[1] - size[0]);
    seed[i] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const pr = ctx.renderer.getPixelRatio();
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 }, uSpeed: { value: new THREE.Vector3(...speed) },
      uBox: { value: new THREE.Vector3(...(box || [1, 1, 1])) }, uWrap: { value: sphere ? 0 : 1 },
      uSway: { value: sway }, uTwinkle: { value: twinkle },
      uScale: { value: screenSize ? pr : 320 * pr }, uScreen: { value: screenSize ? 1 : 0 },
    },
    vertexShader: /* glsl */`
      attribute float aSize; attribute float aSeed;
      uniform float uTime, uWrap, uSway, uTwinkle, uScale, uScreen; uniform vec3 uSpeed, uBox;
      varying vec3 vColor; varying float vA;
      void main(){
        vec3 p = position;
        if (uWrap > 0.5) {
          p += uSpeed * uTime * (0.7 + 0.6 * aSeed);
          p = mod(p + uBox * 0.5, uBox) - uBox * 0.5;
          p.x += sin(uTime * 0.8 + aSeed * 40.0) * uSway;
          p.z += cos(uTime * 0.6 + aSeed * 30.0) * uSway;
        }
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float d = -mv.z;
        gl_PointSize = uScreen > 0.5 ? aSize * uScale : aSize * uScale / max(d, 0.1);
        vColor = color;
        vA = 1.0 - uTwinkle * (0.5 + 0.5 * sin(uTime * (1.5 + aSeed * 4.0) + aSeed * 60.0));
        vA *= smoothstep(0.6, 1.6, length((modelMatrix * vec4(p, 1.0)).xyz - cameraPosition)); // never in your face
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vColor; varying float vA;
      void main(){
        float r = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, r);
        gl_FragColor = vec4(vColor * (0.6 + 0.8 * a), a * vA);
      }`,
    vertexColors: true,
  });
  const pts = new THREE.Points(geo, mat);
  pts.position.set(...center);
  pts.frustumCulled = false;
  return pts;
}

// A ring of mountain silhouettes around you, lower in front so the view stays open.
function ridge(radius, height, colBottom, colTop, seed, frontDip = 0.35) {
  const N = 220;
  const pos = [];
  const col = [];
  const cb = new THREE.Color().setRGB(...colBottom, THREE.SRGBColorSpace);
  const ct = new THREE.Color().setRGB(...colTop, THREE.SRGBColorSpace);
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    let h = 0.5 + 0.28 * Math.sin(a * 2 + seed) + 0.14 * Math.sin(a * 5.3 + seed * 2.1) +
      0.08 * Math.sin(a * 13.7 + seed * 3.3) + 0.04 * Math.sin(a * 31 + seed);
    const fromFront = Math.abs(Math.atan2(Math.sin(a - Math.PI), Math.cos(a - Math.PI))); // 0 = straight ahead (-z)
    h *= frontDip + (1 - frontDip) * THREE.MathUtils.smoothstep(fromFront, 0.15, 0.9);
    const x = Math.sin(a) * radius;
    const z = Math.cos(a) * radius;
    pos.push(x, FLOOR_Y - 0.5, z, x, FLOOR_Y + h * height, z);
    col.push(cb.r, cb.g, cb.b, ct.r, ct.g, ct.b);
  }
  const idx = [];
  for (let i = 0; i < N; i++) {
    const b = i * 2;
    idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }));
  m.renderOrder = -4;
  return m;
}

// ---------------------------------------------------------------------------
// ORBIT: deep space above a planet
// ---------------------------------------------------------------------------
function buildSpace(ctx) {
  const root = new THREE.Group();
  const sunLocal = new THREE.Vector3(-0.75, 0.28, -0.6).normalize();
  const uSun = { value: sunLocal.clone() };
  const uTime = { value: 0 };

  root.add(sky(/* glsl */`
    uniform vec3 uSun; uniform float uTime;
    void main(){
      vec3 d = normalize(vDir);
      float n = fbm(d * 2.2 + vec3(0.0, 0.0, uTime * 0.004));
      float n2 = fbm(d * 4.5 + vec3(7.0));
      vec3 col = vec3(0.004, 0.006, 0.016);
      col += vec3(0.32, 0.09, 0.42) * pow(n, 3.2) * 1.5;
      col += vec3(0.04, 0.22, 0.42) * pow(n2, 3.5) * 1.7;
      float band = exp(-pow(dot(d, normalize(vec3(0.35, 1.0, 0.25))) * 3.2, 2.0));
      col += vec3(0.16, 0.13, 0.2) * band * fbm(d * 9.0) * 1.3;
      float s = max(dot(d, uSun), 0.0);
      col += vec3(1.0, 0.8, 0.55) * pow(s, 60.0) * 0.4 + vec3(1.0, 0.7, 0.4) * pow(s, 8.0) * 0.08;
      col += vec3(1.0, 0.97, 0.9) * smoothstep(0.99955, 0.99975, s) * 2.0;
      gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
    }`, { uSun: { value: sunLocal.clone() }, uTime: { value: 0 } }));

  const stars = particles(ctx, {
    count: 2600, sphere: 140, screenSize: true, size: [1.0, 3.2], twinkle: 0.5,
    colors: [0xffffff, 0xcfe2ff, 0xfff1d6, 0xbcd4ff, 0xffffff],
  });
  root.add(stars);

  // Planet with oceans, continents, clouds, city lights and a blue atmosphere.
  // The surface (oceans, land, ice, clouds, where the cities are) is painted once into a
  // texture laid out like the sphere's own UVs; each frame only lights it.
  const R = 16;
  const surface = bakePlanetSurface(ctx.renderer);
  const planet = new THREE.Mesh(new THREE.SphereGeometry(R, 96, 48), new THREE.ShaderMaterial({
    uniforms: { uSun, uMap: { value: surface.texture } },
    vertexShader: /* glsl */`
      varying vec3 vN; varying vec3 vW; varying vec2 vUv;
      void main(){
        vUv = uv;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uSun; uniform sampler2D uMap;
      varying vec3 vN; varying vec3 vW; varying vec2 vUv;
      void main(){
        vec4 s = texture2D(uMap, vUv);
        vec3 N = normalize(vN); vec3 V = normalize(cameraPosition - vW);
        float diff = max(dot(N, uSun), 0.0);
        vec3 col = s.rgb * (0.02 + diff * 1.15);
        float night = 1.0 - smoothstep(0.0, 0.12, dot(N, uSun));
        col += vec3(1.0, 0.7, 0.32) * night * s.a * 0.9;
        float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
        col += vec3(0.25, 0.55, 1.0) * fres * (0.15 + diff) * 1.4;
        gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
      }`,
  }));
  planet.position.set(4, -21, -30);
  planet.rotation.z = 0.3;
  root.add(planet);

  const halo = new THREE.Mesh(new THREE.SphereGeometry(R * 1.07, 96, 48), new THREE.ShaderMaterial({
    uniforms: { uSun },
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      varying vec3 vNv; varying vec3 vNw;
      void main(){ vNv = normalize(normalMatrix * normal); vNw = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform vec3 uSun; varying vec3 vNv; varying vec3 vNw;
      void main(){
        float i = smoothstep(0.0, 0.36, -vNv.z);
        i = i * i;
        float lit = 0.25 + max(dot(-vNw, uSun), 0.0) * 1.2;
        gl_FragColor = vec4(vec3(0.3, 0.6, 1.0) * i * lit, 1.0);
      }`,
  }));
  halo.position.copy(planet.position);
  root.add(halo);

  const sunLight = new THREE.DirectionalLight(0xfff2dd, 3);
  sunLight.position.copy(sunLocal).multiplyScalar(100);
  root.add(sunLight, new THREE.AmbientLight(0x223355, 0.6));

  const moon = new THREE.Mesh(new THREE.IcosahedronGeometry(2.4, 5), new THREE.MeshStandardMaterial({ color: 0xa9a49c, roughness: 1, flatShading: true }));
  jitter(moon.geometry, 0.08);
  moon.position.set(-34, 12, -60);
  root.add(moon);

  // Drifting asteroids close by give strong stereo depth.
  const rockGeo = new THREE.IcosahedronGeometry(1, 1);
  jitter(rockGeo, 0.28);
  const rocks = new THREE.InstancedMesh(rockGeo, new THREE.MeshStandardMaterial({ color: 0x6f665c, roughness: 0.95, flatShading: true }), 36);
  const rockData = [];
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < 36; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 7 + Math.random() * 24;
    rockData.push({
      p: new THREE.Vector3(Math.sin(a) * r, -2 + Math.random() * 7, Math.cos(a) * r),
      s: 0.12 + Math.random() ** 2 * 1.1,
      q: new THREE.Quaternion().random(),
      spin: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 0.01, Math.random() * 0.01, 0)),
    });
  }
  root.add(rocks);

  const _sq = new THREE.Quaternion();
  return {
    root,
    update(t, dt, worldQ) {
      uTime.value = t;
      uSun.value.copy(sunLocal).applyQuaternion(worldQ);
      stars.material.uniforms.uTime.value = t;
      planet.rotation.y += dt * 0.006;
      for (let i = 0; i < rockData.length; i++) {
        const d = rockData[i];
        d.q.multiply(d.spin);
        _sq.copy(d.q);
        const p = d.p.clone().applyAxisAngle(THREE.Object3D.DEFAULT_UP, t * 0.004);
        m4.compose(p, _sq, new THREE.Vector3(d.s, d.s, d.s));
        rocks.setMatrixAt(i, m4);
      }
      rocks.instanceMatrix.needsUpdate = true;
    },
  };
}

// rgb = surface colour, a = city lights. Texel (u,v) holds the point SphereGeometry puts there.
function bakePlanetSurface(renderer) {
  const rt = new THREE.WebGLRenderTarget(2048, 1024, {
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    depthBuffer: false, wrapS: THREE.RepeatWrapping,
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */`${NOISE}
      varying vec2 vUv;
      void main(){
        float phi = vUv.x * 6.2831853;
        float theta = (1.0 - vUv.y) * 3.14159265;
        vec3 p = vec3(-cos(phi) * sin(theta), cos(theta), sin(phi) * sin(theta));
        float c = fbm(p * 2.6 + 3.0);
        float land = smoothstep(0.5, 0.535, c);
        vec3 ocean = mix(vec3(0.01, 0.05, 0.16), vec3(0.03, 0.17, 0.36), fbm(p * 7.0));
        vec3 landC = mix(vec3(0.1, 0.26, 0.08), vec3(0.5, 0.4, 0.24), smoothstep(0.45, 0.75, fbm(p * 6.0 + 9.0)));
        float ice = smoothstep(0.78, 0.86, abs(p.y));
        vec3 base = mix(ocean, landC, land);
        base = mix(base, vec3(0.92), ice);
        float cl = smoothstep(0.52, 0.78, fbm(p * 4.5));
        base = mix(base, vec3(1.0), cl * 0.85);
        // fine, soft city clusters (no hard steps: they'd look blocky once magnified)
        float lights = smoothstep(0.58, 0.85, noise(p * 140.0)) * 0.7 + smoothstep(0.62, 0.9, noise(p * 300.0 + 5.0)) * 0.5;
        float cities = land * (1.0 - ice) * (1.0 - cl) * lights * smoothstep(0.45, 0.62, fbm(p * 12.0));
        gl_FragColor = vec4(base, cities);
      }`,
  })));
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.render(scene, new THREE.Camera());
  renderer.setRenderTarget(prev);
  scene.children[0].geometry.dispose();
  scene.children[0].material.dispose();
  return rt;
}

function jitter(geo, amt) {
  const p = geo.attributes.position;
  const v = new THREE.Vector3();
  const map = new Map();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    if (!map.has(key)) map.set(key, 1 + (Math.random() - 0.5) * 2 * amt);
    v.multiplyScalar(map.get(key));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
}

// ---------------------------------------------------------------------------
// HORIZON: sunset over a calm lake with mountains and floating lanterns
// ---------------------------------------------------------------------------
const SUNSET_SKY = /* glsl */`
uniform vec3 uSun; uniform float uTime;
vec3 skyColor(vec3 d){
  float h = d.y;
  float hh = clamp(h, 0.0, 1.0);
  vec3 col = mix(vec3(1.0, 0.56, 0.3), vec3(0.6, 0.33, 0.45), smoothstep(0.0, 0.2, hh));
  col = mix(col, vec3(0.09, 0.13, 0.34), smoothstep(0.14, 0.7, hh));
  float s = max(dot(d, uSun), 0.0);
  col += vec3(1.0, 0.55, 0.25) * pow(s, 6.0) * 0.45;
  col += vec3(1.0, 0.75, 0.45) * pow(s, 60.0) * 0.6;
  col += vec3(1.0, 0.95, 0.85) * smoothstep(0.9988, 0.9994, s) * 1.5;
  if (h < 0.0) col = mix(vec3(0.85, 0.48, 0.28), vec3(0.3, 0.18, 0.24), clamp(-h * 4.0, 0.0, 1.0));
  return col;
}`;

function buildSunset(ctx) {
  const root = new THREE.Group();
  const sunLocal = new THREE.Vector3(0, 0.06, -1).normalize();
  const uSun = { value: sunLocal.clone() };
  const uTime = { value: 0 };

  root.add(sky(`${SUNSET_SKY}
    void main(){
      vec3 d = normalize(vDir);
      vec3 col = skyColor(d);
      if (d.y > 0.0) {
        vec2 cp = d.xz / (d.y + 0.08);
        float c = fbm(vec3(cp * 0.9 + vec2(uTime * 0.004, 0.0), 1.0));
        float m = smoothstep(0.52, 0.8, c) * smoothstep(0.0, 0.06, d.y) * (1.0 - smoothstep(0.25, 0.55, d.y));
        float s = max(dot(d, uSun), 0.0);
        vec3 cc = mix(vec3(0.42, 0.24, 0.34), vec3(1.0, 0.62, 0.42), pow(s, 3.0));
        col = mix(col, cc, m * 0.8);
      }
      gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
    }`, { uSun: { value: sunLocal.clone() }, uTime: { value: 0 } }));

  root.add(ground(`${SUNSET_SKY}
    float hgt(vec2 uv){ return noise(vec3(uv * 0.5, uTime * 0.35)) + 0.5 * noise(vec3(uv * 1.7, uTime * 0.6)); }
    void main(){
      vec3 V = normalize(vW - cameraPosition);
      vec2 uv = vW.xz;
      float e = 0.12;
      float h0 = hgt(uv);
      vec3 N = normalize(vec3((h0 - hgt(uv + vec2(e, 0.0))) * 0.5, 1.0, (h0 - hgt(uv + vec2(0.0, e))) * 0.5));
      vec3 R = reflect(V, N); R.y = abs(R.y);
      float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-V, N), 0.0), 5.0);
      vec3 col = mix(vec3(0.03, 0.05, 0.09), skyColor(R), fres);
      float dist = length(vW.xz - cameraPosition.xz);
      col = mix(col, skyColor(normalize(vec3(V.x, 0.0, V.z))), smoothstep(70.0, 190.0, dist));
      gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
    }`, { uSun, uTime }));

  root.add(ridge(150, 26, [0.75, 0.45, 0.42], [0.82, 0.5, 0.45], 1.3, 0.25));
  root.add(ridge(105, 18, [0.36, 0.2, 0.28], [0.48, 0.27, 0.34], 4.1, 0.2));
  root.add(ridge(70, 9, [0.13, 0.08, 0.13], [0.2, 0.12, 0.18], 7.7, 0.05));

  const lanterns = particles(ctx, {
    count: 150, box: [70, 16, 70], center: [0, 4, -8], speed: [0.05, 0.18, 0.02], sway: 0.3, twinkle: 0.25,
    size: [0.12, 0.3], colors: [0xffb45a, 0xff9a3d, 0xffd08a],
  });
  root.add(lanterns);

  return {
    root,
    update(t, dt, worldQ) {
      uTime.value = t;
      uSun.value.copy(sunLocal).applyQuaternion(worldQ);
      lanterns.material.uniforms.uTime.value = t;
    },
  };
}

// ---------------------------------------------------------------------------
// NEON DRIVE: synthwave sunset, glowing grid, wireframe mountains
// ---------------------------------------------------------------------------
function buildNeon(ctx) {
  const root = new THREE.Group();
  const sunLocal = new THREE.Vector3(0, 0.1, -1).normalize();
  const uSun = { value: sunLocal.clone() };
  const uTime = { value: 0 };

  root.add(sky(/* glsl */`
    uniform vec3 uSun; uniform float uTime;
    void main(){
      vec3 d = normalize(vDir);
      float h = d.y;
      vec3 col = mix(vec3(0.55, 0.08, 0.45), vec3(0.06, 0.01, 0.14), smoothstep(0.0, 0.4, h));
      col = mix(col, vec3(0.01, 0.0, 0.04), smoothstep(0.35, 1.0, h));
      float c = dot(d, uSun);
      float ang = acos(clamp(c, -1.0, 1.0));
      float R = 0.22;
      float y = (d.y - uSun.y) / R;
      vec3 sc = mix(vec3(1.0, 0.15, 0.55), vec3(1.0, 0.86, 0.3), clamp(y * 0.5 + 0.55, 0.0, 1.0));
      float cut = (y < 0.15) ? step(fract(y * 6.0 - uTime * 0.12), clamp(-y * 0.55 + 0.12, 0.0, 0.6)) : 0.0;
      float disc = 1.0 - smoothstep(R - 0.004, R, ang);
      col = mix(col, sc, disc * (1.0 - cut));
      col += vec3(1.0, 0.25, 0.6) * pow(max(c, 0.0), 30.0) * 0.45;
      col += vec3(1.0, 0.3, 0.8) * exp(-abs(h) * 45.0) * 0.35;
      gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
    }`, { uSun: { value: sunLocal.clone() }, uTime }, { every: 2 }));

  root.add(particles(ctx, {
    count: 900, sphere: 140, screenSize: true, size: [1.0, 2.6], twinkle: 0.6,
    colors: [0xffffff, 0xffc8f0, 0xc8e8ff],
  }));

  root.add(ground(/* glsl */`
    uniform float uTime;
    void main(){
      vec2 uv = vW.xz; uv.y -= uTime * 5.0;
      vec2 gv = uv / 2.5;
      vec2 fw = fwidth(gv);
      vec2 g = abs(fract(gv - 0.5) - 0.5) / max(fw, vec2(1e-4));
      float line = 1.0 - min(min(g.x, g.y), 1.0);
      float dist = length(vW.xz - cameraPosition.xz);
      vec3 lc = mix(vec3(1.0, 0.18, 0.75), vec3(0.15, 0.85, 1.0), 0.5 + 0.5 * sin(vW.x * 0.04));
      float fade = 1.0 - smoothstep(25.0, 130.0, dist);
      vec3 col = vec3(0.035, 0.0, 0.07) + lc * line * fade * 1.3;
      col += lc * 0.05 * exp(-abs(vW.x) * 0.06);
      col = mix(col, vec3(0.5, 0.07, 0.42), smoothstep(60.0, 150.0, dist));
      gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
    }`, { uTime }));

  // Wireframe mountain range with a valley straight ahead.
  const terr = new THREE.PlaneGeometry(260, 70, 64, 18);
  terr.rotateX(-Math.PI / 2);
  const p = terr.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const side = THREE.MathUtils.smoothstep(Math.abs(x), 14, 60);
    const n = 0.55 + 0.25 * Math.sin(x * 0.11 + z * 0.07) + 0.2 * Math.sin(x * 0.31 - z * 0.23) + 0.1 * Math.sin(x * 0.9 + z);
    p.setY(i, side * n * 30 * (1 - THREE.MathUtils.smoothstep(z, 10, 35)));
  }
  terr.computeVertexNormals();
  const fill = new THREE.Mesh(terr, new THREE.MeshBasicMaterial({ color: 0x0a0016, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  const wire = new THREE.Mesh(terr, new THREE.MeshBasicMaterial({ color: 0xff3fd0, wireframe: true, transparent: true, opacity: 0.55 }));
  for (const m of [fill, wire]) { m.position.set(0, FLOOR_Y, -125); root.add(m); }

  // Floating neon shapes at different depths.
  const shapes = [];
  const geos = [new THREE.OctahedronGeometry(0.6), new THREE.TorusGeometry(0.6, 0.12, 8, 32), new THREE.IcosahedronGeometry(0.55)];
  const cols = [0x2ef2ff, 0xff3fd0, 0xffe04d, 0x9b6bff];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + 0.3;
    const r = 6 + (i % 3) * 4;
    const m = new THREE.Mesh(geos[i % 3], new THREE.MeshBasicMaterial({ color: cols[i % 4], wireframe: true }));
    m.position.set(Math.sin(a) * r, 0.8 + (i % 4) * 0.9, Math.cos(a) * r);
    m.userData.ph = i * 1.3;
    shapes.push(m);
    root.add(m);
  }

  return {
    root,
    update(t, dt, worldQ) {
      uTime.value = t;
      uSun.value.copy(sunLocal).applyQuaternion(worldQ);
      root.traverse((o) => { if (o.isPoints) o.material.uniforms.uTime.value = t; });
      for (const s of shapes) {
        s.rotation.x += dt * 0.4;
        s.rotation.y += dt * 0.6;
        s.position.y += Math.sin(t + s.userData.ph) * dt * 0.15;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// POLAR NIGHT: aurora over a snowy forest
// ---------------------------------------------------------------------------
function buildAurora(ctx) {
  const root = new THREE.Group();
  const uTime = { value: 0 };
  const moonLocal = new THREE.Vector3(0.6, 0.45, -0.66).normalize();
  const uMoon = { value: moonLocal.clone() };

  root.add(sky(/* glsl */`
    uniform float uTime; uniform vec3 uMoon;
    void main(){
      vec3 d = normalize(vDir);
      float h = d.y;
      vec3 col = mix(vec3(0.03, 0.07, 0.14), vec3(0.004, 0.01, 0.03), smoothstep(0.0, 0.7, h));
      if (h > 0.0) {
        vec2 hz = normalize(d.xz + 1e-5);
        float az = atan(hz.x, -hz.y);
        float t = uTime * 0.05;
        float wave = 0.3 + 0.08 * sin(az * 2.0 + t * 2.0) + 0.05 * sin(az * 5.0 - t * 3.0);
        float band = exp(-pow((h - wave) / 0.08, 2.0)) + 0.55 * exp(-pow((h - wave - 0.17) / 0.12, 2.0));
        float rays = 0.4 + 0.6 * noise(vec3(hz * 26.0, t * 4.0));
        float flow = fbm(vec3(hz * 3.0, h * 4.0 - t));
        float a = band * rays * smoothstep(0.25, 0.7, flow) * 1.7;
        vec3 ac = mix(vec3(0.1, 1.0, 0.55), vec3(0.7, 0.25, 0.95), smoothstep(-0.02, 0.3, h - wave));
        col += ac * a;
      }
      col += vec3(0.05, 0.12, 0.2) * exp(-abs(h) * 12.0);
      float m = dot(d, uMoon);
      col += vec3(0.9, 0.95, 1.0) * smoothstep(0.99955, 0.9997, m) * 1.2 + vec3(0.25, 0.3, 0.4) * pow(max(m, 0.0), 80.0) * 0.4;
      gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
    }`, { uTime, uMoon: { value: moonLocal.clone() } }, { every: 3 }));

  root.add(particles(ctx, {
    count: 1800, sphere: 140, screenSize: true, size: [1.0, 2.8], twinkle: 0.5,
    colors: [0xffffff, 0xd8e8ff, 0xfff4e0],
  }));

  root.add(ground(/* glsl */`
    uniform float uTime;
    void main(){
      float dist = length(vW.xz - cameraPosition.xz);
      float n = 0.65 * noise(vec3(vW.xz * 0.15, 0.0)) + 0.35 * noise(vec3(vW.xz * 0.31, 3.0));
      vec3 col = mix(vec3(0.5, 0.6, 0.76), vec3(0.72, 0.82, 0.94), n) * 0.5;
      col += vec3(0.03, 0.2, 0.12) * (0.6 + 0.4 * sin(uTime * 0.2 + vW.x * 0.02));
      vec2 g = vW.xz * 28.0;
      vec2 cell = floor(g);
      float hs = hash(vec3(cell, 1.0));
      float dot_ = 1.0 - smoothstep(0.05, 0.16, length(fract(g) - 0.5));
      float tw = step(0.97, hs) * dot_ * (0.5 + 0.5 * sin(uTime * 3.0 + hs * 100.0));
      col += vec3(0.9, 0.95, 1.0) * tw * (1.0 - smoothstep(1.5, 9.0, dist));
      col = mix(col, vec3(0.03, 0.07, 0.14), smoothstep(40.0, 170.0, dist));
      gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
    }`, { uTime }));

  root.add(ridge(140, 16, [0.05, 0.09, 0.16], [0.09, 0.15, 0.24], 2.2, 0.4));

  // Pine forest: two stacked cones per tree.
  const N = 160;
  const tint = new THREE.Color().setRGB(0.03, 0.06, 0.08, THREE.SRGBColorSpace);
  const low = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 2.4, 7), new THREE.MeshBasicMaterial({ color: tint }), N);
  const top = new THREE.InstancedMesh(new THREE.ConeGeometry(0.7, 2.0, 7), new THREE.MeshBasicMaterial({ color: tint }), N);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  for (let i = 0; i < N; i++) {
    const a = Math.random() * Math.PI * 2;
    const front = Math.abs(Math.atan2(Math.sin(a - Math.PI), Math.cos(a - Math.PI)));
    const r = (front < 0.5 ? 25 : 8) + Math.random() * 60;
    const s = 0.8 + Math.random() * 1.8;
    const x = Math.sin(a) * r;
    const z = Math.cos(a) * r;
    m4.compose(new THREE.Vector3(x, FLOOR_Y + 1.2 * s, z), q, new THREE.Vector3(s, s, s));
    low.setMatrixAt(i, m4);
    m4.compose(new THREE.Vector3(x, FLOOR_Y + 2.7 * s, z), q, new THREE.Vector3(s, s, s));
    top.setMatrixAt(i, m4);
  }
  root.add(low, top);

  const snow = particles(ctx, {
    count: 700, box: [30, 14, 30], center: [0, 3, 0], speed: [0.06, -0.55, 0.02], sway: 0.25,
    size: [0.02, 0.05], colors: [0xffffff, 0xe6f0ff],
  });
  root.add(snow);

  return {
    root,
    update(t, dt, worldQ) {
      uTime.value = t;
      uMoon.value.copy(moonLocal).applyQuaternion(worldQ);
      root.traverse((o) => { if (o.isPoints) o.material.uniforms.uTime.value = t; });
    },
  };
}

// ---------------------------------------------------------------------------
// REAL PLACES: 360° photographs (Poly Haven, CC0) wrapped around you. The photo loads when
// you first enter the place and is released when you leave, so only one sits in memory.
// ---------------------------------------------------------------------------
const textureLoader = new THREE.TextureLoader();

function photoWorld(file, { yaw = 0, extra = null } = {}) {
  return (ctx) => {
    const root = new THREE.Group();
    const geo = new THREE.SphereGeometry(120, 96, 48);
    geo.scale(-1, 1, 1); // look at the inside of the sphere, not mirrored
    const mat = new THREE.MeshBasicMaterial({ color: 0x0b0d12, depthWrite: false, fog: false, toneMapped: false });
    const sphere = new THREE.Mesh(geo, mat);
    // the photo's centre column straight ahead; `yaw` (fraction of a turn) shifts it to the best view
    sphere.rotation.y = -Math.PI / 2 - yaw * Math.PI * 2;
    sphere.renderOrder = -10;
    sphere.frustumCulled = false;
    root.add(sphere);
    const more = extra ? extra(ctx, root) : null;
    let tex = null;
    let loading = false;
    const load = () => {
      if (tex || loading) return;
      loading = true;
      textureLoader.load(`assets/env/${file}.jpg`, (t) => {
        loading = false;
        if (!root.visible) { t.dispose(); return; }
        t.colorSpace = THREE.SRGBColorSpace;
        t.mapping = THREE.EquirectangularReflectionMapping;
        t.generateMipmaps = false;           // 4096 px around you is ~1:1 with the phone's pixels
        t.minFilter = THREE.LinearFilter;
        t.anisotropy = ctx.renderer.capabilities.getMaxAnisotropy();
        tex = t;
        mat.map = t;
        mat.color.set(0xffffff);
        mat.needsUpdate = true;
      }, undefined, () => { loading = false; ctx.toast("Couldn't load this place", 2000); });
    };
    return {
      root,
      onShow: load,
      onHide() {
        if (!tex) return;
        mat.map = null;
        mat.color.set(0x0b0d12);
        mat.needsUpdate = true;
        tex.dispose();
        tex = null;
      },
      update(t, dt) { if (more) more(t, dt); },
    };
  };
}

// Falling snow close to you: real depth in front of a photo that has none.
function snowfall(ctx, root) {
  const snow = particles(ctx, {
    count: 650, box: [24, 12, 24], center: [0, 2, 0], speed: [0.05, -0.5, 0.02], sway: 0.25,
    size: [0.02, 0.045], colors: [0xffffff, 0xeef4ff],
  });
  root.add(snow);
  return (t) => { snow.material.uniforms.uTime.value = t; };
}
// Drifting pollen / dust motes catching the light.
function motes(color) {
  return (ctx, root) => {
    const p = particles(ctx, {
      count: 220, box: [18, 6, 18], center: [0, 0.6, 0], speed: [0.04, 0.03, 0.02], sway: 0.35, twinkle: 0.6,
      size: [0.012, 0.03], colors: color,
    });
    root.add(p);
    return (t) => { p.material.uniforms.uTime.value = t; };
  };
}

// ---------------------------------------------------------------------------
export const ENVIRONMENTS = [
  { id: 'forest', name: 'Mossy Forest', real: true, thumb: 'assets/env/mossy_forest-thumb.jpg', build: photoWorld('mossy_forest', { extra: motes([0xfff4c8, 0xe8ffd0]) }) },
  { id: 'grotto', name: 'Waterfall Grotto', real: true, thumb: 'assets/env/blue_grotto-thumb.jpg', build: photoWorld('blue_grotto', { yaw: 0.12 }) },
  { id: 'beach', name: 'Hidden Beach', real: true, thumb: 'assets/env/secluded_beach-thumb.jpg', build: photoWorld('secluded_beach') },
  { id: 'alpine', name: 'Alpine Lake', real: true, thumb: 'assets/env/lago_disola-thumb.jpg', build: photoWorld('lago_disola') },
  { id: 'snow', name: 'Snowy Forest', real: true, thumb: 'assets/env/snowy_forest_path_01-thumb.jpg', build: photoWorld('snowy_forest_path_01', { extra: snowfall }) },
  { id: 'milkyway', name: 'Milky Way', real: true, thumb: 'assets/env/rogland_clear_night-thumb.jpg', build: photoWorld('rogland_clear_night') },
  { id: 'summit', name: 'Mountain Summit', real: true, thumb: 'assets/env/pizzo_pernice-thumb.jpg', build: photoWorld('pizzo_pernice') },
  { id: 'island', name: 'Island Lake', real: true, thumb: 'assets/env/lakeside-thumb.jpg', build: photoWorld('lakeside', { extra: motes([0xfff0d0]) }) },
  { id: 'space', name: 'Orbit', icon: '🪐', grad: ['#0b0630', '#2a1460', '#1c5d9c'], build: buildSpace },
  { id: 'sunset', name: 'Horizon', icon: '🌅', grad: ['#1c2a6b', '#a5577a', '#ff9a52'], build: buildSunset },
  { id: 'neon', name: 'Neon Drive', icon: '🌆', grad: ['#090018', '#6b0f6e', '#ff4fb4'], build: buildNeon },
  // the boxing arena: an empty world, the Boxing app builds the ring and the crowd itself
  { id: 'ring', name: 'Boxing Arena', hidden: true, build: () => ({ root: new THREE.Group(), update() {} }) },
  // the Walk worlds as arenas you can walk around in (Repulsor Strike plays in them)
  ...WORLD_ARENAS.map((w) => ({ id: w.id, name: w.name, hidden: true, build: worldArena(w) })),
  { id: 'aurora', name: 'Polar Night', icon: '🌌', grad: ['#020814', '#0a3a4a', '#2fe39a'], build: buildAurora },
];

export class Environments {
  constructor(ctx) {
    this.ctx = ctx;
    this.scene = new THREE.Scene();
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.built = {};
    this.currentId = null;
    // One sky cube map shared by every environment (only one is visible at a time).
    this.skyRT = new THREE.WebGLCubeRenderTarget(1024, { generateMipmaps: false, minFilter: THREE.LinearFilter, depthBuffer: false });
    this.skyCam = new THREE.CubeCamera(0.1, 1000, this.skyRT);
    this.skyScene = new THREE.Scene();
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(150, 48, 24));
    this.skyMesh.frustumCulled = false;
    this.skyScene.add(this.skyMesh);
    this.sky = null;   // { display, mat, every }
    this.frame = 0;
    this.face = 0;
  }

  get current() { return ENVIRONMENTS.find((e) => e.id === this.currentId); }

  show(id) {
    if (!this.built[id]) {
      const def = ENVIRONMENTS.find((e) => e.id === id);
      this.built[id] = def.build(this.ctx);
      this.root.add(this.built[id].root);
    }
    for (const [k, e] of Object.entries(this.built)) {
      const on = k === id;
      if (e.root.visible && !on && e.onHide && this.currentId === k) e.onHide();
      e.root.visible = on;
    }
    if (this.built[id].onShow) this.built[id].onShow();
    this.currentId = id;
    this.sky = null;
    this.built[id].root.traverse((o) => {
      if (o.userData.skyBake) this.sky = { display: o, ...o.userData.skyBake };
    });
    if (this.sky) {
      this.sky.display.material.uniforms.uCube.value = this.skyRT.texture;
      this.skyMesh.material = this.sky.mat;
      this.skyCam.update(this.ctx.renderer, this.skyScene); // all six faces
    }
  }

  // Re-render one face of the sky cube (animated skies only).
  refreshSkyFace() {
    const r = this.ctx.renderer;
    const cam = this.skyCam.children[this.face];
    const prev = r.getRenderTarget();
    r.setRenderTarget(this.skyRT, this.face);
    r.render(this.skyScene, cam);
    r.setRenderTarget(prev);
    this.face = (this.face + 1) % 6;
  }

  update(t, dt, worldQ) {
    this.root.quaternion.copy(worldQ);
    const e = this.built[this.currentId];
    if (e) e.update(t, dt, worldQ);
    this.frame++;
    if (this.sky && this.sky.every && this.frame % this.sky.every === 0) this.refreshSkyFace();
  }
}
