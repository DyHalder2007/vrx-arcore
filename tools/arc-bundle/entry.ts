// NeoView ⇄ ARC bridge: ARC's own model builders, hologram materials, studio lighting and catalog,
// bundled as one ES module (three.js stays external and comes from NeoView's import map).
import * as THREE from "three";
import { BUILDERS, build } from "@arc/playground/objects/factory";
import { holoMaterial, lineMaterial, holoTime, holoGain } from "@arc/playground/holo";
import { studioEnvironment, studioRig } from "@arc/playground/studio";
import { visibleBox } from "@arc/playground/objects/parts";
import { GLTFLoader } from "@three-jsm/loaders/GLTFLoader.js";
import { OBJECT_CATALOG, COLLECTIONS, collectionOf, resolveCatalogId, resolveCollection, catalogEntry } from "@shared/catalog";

export { BUILDERS, build, holoMaterial, lineMaterial, holoTime, holoGain, studioEnvironment, studioRig, visibleBox };
export { OBJECT_CATALOG, COLLECTIONS, collectionOf, resolveCatalogId, resolveCollection, catalogEntry };

export type Look = { style: "solid" | "wireframe" | "xray"; ar: boolean; color: string };

const DENSE_TRIANGLES = 400_000;
const MAX_EDGE_TRIANGLES = 60_000;

/**
 * ARC Deep Dive's looks (solid / AR hologram / wireframe / x-ray), applied to a built model.
 * Same materials and rules as ARC's DeepDive.restyle (dark theme). Returns an undo function.
 */
export function applyLook(built: { content: THREE.Object3D; setStyle?: (l: { holo: boolean; color: string }) => void }, s: Look, focusMeshes: Set<THREE.Object3D> = new Set()): () => void {
  const styled: { mesh: THREE.Mesh; original: THREE.Material | THREE.Material[]; extras: THREE.Object3D[] }[] = [];
  const mats: THREE.Material[] = [];
  built.setStyle?.({ holo: s.ar || s.style !== "solid", color: s.color });
  const undo = () => {
    for (const st of styled) {
      st.mesh.material = st.original;
      for (const e of st.extras) st.mesh.remove(e);
    }
    for (const m of mats) m.dispose();
  };
  if (s.style === "solid" && !s.ar && !focusMeshes.size) return undo;

  let tris = 0;
  built.content.traverse((o) => {
    const g = (o as THREE.Mesh).geometry;
    if ((o as THREE.Mesh).isMesh && g) tris += (g.index?.count ?? g.attributes.position?.count ?? 0) / 3;
  });
  const dense = tris > DENSE_TRIANGLES;
  const color = new THREE.Color(s.color);
  const highlight = new THREE.Color("#ffb347");
  const core = new THREE.MeshStandardMaterial({ color: color.clone().multiplyScalar(0.08), emissive: color.clone().multiplyScalar(0.05), metalness: 0.4, roughness: 0.4, transparent: true, opacity: 0.6, depthWrite: true });
  const shell = holoMaterial(color, { opacity: 0.95, fresnel: 2, scan: 1 });
  const shellHot = holoMaterial(highlight, { opacity: 1, fresnel: 1.6, scan: 1 });
  const lineColor = s.ar ? color.clone() : new THREE.Color("#9fd6ff");
  const wireCore = new THREE.MeshBasicMaterial({ color: lineColor.clone().multiplyScalar(0.045), polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const wireLines = lineMaterial(lineColor, dense ? 0.8 : 0.6);
  const hotLines = lineMaterial(highlight, 0.95);
  const xray = holoMaterial(s.ar ? color : new THREE.Color("#d6ecff"), { opacity: dense ? 0.26 : 0.55, fresnel: 1.4, scan: s.ar ? 0.8 : 0 });
  const lineMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false });
  mats.push(core, shell, shellHot, wireCore, wireLines, hotLines, xray, lineMat);

  const lineGeometry = (mesh: THREE.Mesh, kind: "ddWire" | "ddEdges12" | "ddEdges28") => {
    let g = mesh.userData[kind] as THREE.BufferGeometry | undefined;
    if (!g) {
      g = kind === "ddWire" ? new THREE.WireframeGeometry(mesh.geometry) : new THREE.EdgesGeometry(mesh.geometry, kind === "ddEdges12" ? 12 : 28);
      mesh.userData[kind] = g;
    }
    return g;
  };

  built.content.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.userData.arExtra || mesh.userData.placeholder || mesh.userData.keepMaterial || !(mesh.material as THREE.Material).visible) return;
    const hot = focusMeshes.has(mesh);
    const st = { mesh, original: mesh.material, extras: [] as THREE.Object3D[] };
    if (s.style === "wireframe") {
      mesh.material = wireCore;
      const lines = new THREE.LineSegments(lineGeometry(mesh, dense ? "ddEdges12" : "ddWire"), hot ? hotLines : wireLines);
      lines.userData.arExtra = true;
      st.extras.push(lines);
    } else if (s.style === "xray") mesh.material = hot ? shellHot : xray;
    else if (s.ar) {
      mesh.material = core;
      const overlay = new THREE.Mesh(mesh.geometry, hot ? shellHot : shell);
      overlay.userData.arExtra = true;
      overlay.renderOrder = mesh.renderOrder + 1;
      st.extras.push(overlay);
      const t = (mesh.geometry.index?.count ?? mesh.geometry.attributes.position?.count ?? 0) / 3;
      if (t > 0 && t < MAX_EDGE_TRIANGLES) {
        const edges = new THREE.LineSegments(lineGeometry(mesh, "ddEdges28"), lineMat);
        edges.userData.arExtra = true;
        st.extras.push(edges);
      }
    } else if (hot) {
      const overlay = new THREE.Mesh(mesh.geometry, shellHot);
      overlay.userData.arExtra = true;
      st.extras.push(overlay);
    } else return;
    for (const e of st.extras) mesh.add(e);
    styled.push(st);
  });
  return undo;
}

/** A user's own .glb from ARC's models folder, centred and wrapped like a built-in model. */
export async function loadGLB(url: string): Promise<{ content: THREE.Object3D; radius: number }> {
  const gltf = await new GLTFLoader().loadAsync(url);
  const root = gltf.scene;
  const box = visibleBox(root);
  const c = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const content = new THREE.Group();
  root.position.sub(c);
  content.add(root);
  return { content, radius: Math.max(1e-3, size.length() / 2) };
}