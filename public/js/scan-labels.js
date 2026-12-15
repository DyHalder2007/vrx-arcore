// ARC-style labels on scanned things: a dot on the object, a thin leader line out to the side and a
// label card (name + short note), pinned in the room where the object was when JARVIS scanned it.
// The scan's vision model returns each item's position in the camera image (x, y as 0…1); the
// camera's orientation at the moment of the picture turns that into a direction in the room.
import * as THREE from 'three';
import { canvasPlane, roundRect, damp } from './ui.js';

const ORB = (w, px) => `${w} ${Math.round(px)}px Orbitron, "SF Mono", ui-monospace, monospace`;
const RAJ = (w, px) => `${w} ${Math.round(px)}px Rajdhani, -apple-system, "Segoe UI", sans-serif`;
const DIST = 1.8;        // how far out the labels float (metres)
const LIFE = 30;         // seconds before they fade away by themselves

function dotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.strokeStyle = '#ffb340';
  g.lineWidth = 5;
  g.beginPath();
  g.arc(32, 32, 20, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#ffd690';
  g.beginPath();
  g.arc(32, 32, 8, 0, Math.PI * 2);
  g.fill();
  return new THREE.CanvasTexture(c);
}

export class ScanLabels {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    ctx.scene.add(this.group);
    this.items = [];
    this.dotTex = dotTexture();
  }

  clear() {
    for (const it of this.items) {
      this.group.remove(it.root);
      it.card.geometry.dispose();
      it.card.material.map.dispose();
      it.card.material.dispose();
      it.line.geometry.dispose();
      it.line.material.dispose();
      it.dot.material.dispose();
    }
    this.items = [];
  }

  // items: [{ label, note, x, y }], quat: the camera's world orientation when the picture was taken
  show(items, quat) {
    this.clear();
    const hands = this.ctx.hands;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
    const up = new THREE.Vector3(0, 1, 0);
    const placed = [];
    (items || []).slice(0, 6).forEach((item, i) => {
      const hasPos = Number.isFinite(item.x) && Number.isFinite(item.y);
      const x = hasPos ? Math.min(1, Math.max(0, item.x)) : 0.75;
      const y = hasPos ? Math.min(1, Math.max(0, item.y)) : 0.25 + i * 0.12;
      const dir = new THREE.Vector3();
      if (hands && hands.toLocal) hands.toLocal(x, y, dir); else dir.set((x - 0.5) * 1.2, (0.5 - y) * 0.9, -1);
      dir.normalize().applyQuaternion(quat);
      const at = dir.clone().multiplyScalar(DIST);
      // the card goes outward (away from the middle of the view) and a little up
      const side = x < 0.5 ? -1 : 1;
      const card = at.clone().addScaledVector(right, side * 0.3).addScaledVector(up, 0.12);
      // keep cards from piling on top of each other
      for (const p of placed) if (p.distanceTo(card) < 0.12) card.addScaledVector(up, -0.13);
      placed.push(card);
      this.items.push(this.build(item, at, card, side, i));
    });
    if (this.items.length) this.ctx.sound.blip(990, 0.1, 0.04, 'sine', 1.4);
  }

  build(item, at, cardPos, side, i) {
    const root = new THREE.Group();
    this.group.add(root);
    const dot = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dotTex, transparent: true, depthTest: false, depthWrite: false }));
    dot.position.copy(at);
    dot.scale.setScalar(0.05);
    dot.renderOrder = 9970;
    // leader line: from the dot out to the near edge of the card
    const edge = cardPos.clone().add(new THREE.Vector3().subVectors(at, cardPos).setY(0).normalize().multiplyScalar(0.15));
    const geo = new THREE.BufferGeometry().setFromPoints([at, at.clone()]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffc46b, transparent: true, depthTest: false, depthWrite: false }));
    line.renderOrder = 9971;
    line.frustumCulled = false;
    const card = canvasPlane(0.3, 0.075, (c, W, H) => {
      roundRect(c, 2, 2, W - 4, H - 4, H * 0.14);
      c.fillStyle = 'rgba(6,16,24,0.78)';
      c.fill();
      c.lineWidth = Math.max(2, H * 0.035);
      c.strokeStyle = 'rgba(127,243,255,0.85)';
      c.stroke();
      c.fillStyle = '#ffb340';
      c.fillRect(side < 0 ? W - H * 0.09 : H * 0.05, H * 0.2, H * 0.04, H * 0.6);
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillStyle = '#eafdff';
      c.font = ORB(700, H * 0.3);
      const x0 = H * 0.18;
      c.fillText(String(item.label || 'Object').toUpperCase().slice(0, 22), x0, H * 0.36);
      c.fillStyle = 'rgba(180,235,255,0.85)';
      c.font = RAJ(600, H * 0.26);
      c.fillText(String(item.note || '').slice(0, 40), x0, H * 0.7);
    }, { ppm: 1400 });
    card.material.depthTest = false;
    card.renderOrder = 9972;
    card.position.copy(cardPos);
    card.lookAt(0, cardPos.y, 0);
    root.add(dot, line, card);
    return { root, dot, line, card, at, edge, t: -i * 0.18, v: 0 };
  }

  update(t, dt) {
    for (let k = this.items.length - 1; k >= 0; k--) {
      const it = this.items[k];
      it.t += dt;
      if (it.t > LIFE) { it.v = damp(it.v, 0, 4, dt); if (it.v < 0.01 && k === this.items.length - 1) { this.clear(); return; } } else if (it.t > 0) it.v = damp(it.v, 1, 6, dt);
      // the line draws out from the dot, then the card fades in
      const grow = Math.min(1, Math.max(0, it.t * 3));
      const p = it.line.geometry.attributes.position;
      const end = it.at.clone().lerp(it.edge, grow);
      p.setXYZ(1, end.x, end.y, end.z);
      p.needsUpdate = true;
      it.line.material.opacity = it.v;
      it.dot.material.opacity = it.v;
      it.dot.scale.setScalar(0.05 * (1 + 0.15 * Math.sin(t * 4 + k)));
      it.card.material.opacity = it.v * Math.min(1, Math.max(0, it.t * 3 - 0.6));
    }
  }
}
