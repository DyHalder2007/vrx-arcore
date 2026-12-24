// Unified UDP 5005 tracker bridge for:
//   1. Direct ESP32 + MPU6050 + Push Button Laser Controller (esp32_controller/vrx_laser_controller.ino):
//      { mode: "ESP32_LASER", qx, qy, qz, qw, tap: 0|1, hold: 0|1, recenter: 0|1 }
//   2. Stage 3 Pro tracker_server.py (ArUco 6-DOF + MediaPipe webcam hand):
//      { mode: "GRIP_6DOF"|"BARE_HAND", ctrl: { alive, px, py, pz, qx, qy, qz, qw, tap, hold }, hand: { seen, x, y, z, pinch, gesture } }
//
// Features:
//   - Auto-tares (recenters) controller heading on first connect and on double-click / recenter pulse
//   - 3D volumetric laser beam (emitter orb + inner core + additive outer halo + hit-point dot)
//   - 60-120 Hz render-rate interpolation for silky-smooth aiming
import * as THREE from 'three';
import { damp } from './ui.js';

const LOST_MS = 450;

const _q = new THREE.Quaternion();
const _qInv = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _target = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

export class Tracker {
  constructor(ctx) {
    this.ctx = ctx;
    this.enabled = false;
    this.status = 'off'; // off | waiting | active
    this.mode = 'none';  // ESP32_LASER | GRIP_6DOF | BARE_HAND | none
    this.gesture = 'none';
    this.active = false;
    this.pinching = false;
    this.pinch = 0;
    this.lastActiveAt = 0;
    this.tapReleaseTimer = null;
    this.es = null;

    this.dir = new THREE.Vector3(0, 0, -1);      // world-space aim ray
    this.localDir = new THREE.Vector3(0, 0, -1); // latest camera-space aim ray from UDP 5005
    this.smoothDir = new THREE.Vector3(0, 0, -1);
    this.localPos = new THREE.Vector3(0.2, -0.22, -0.4);
    this.smoothPos = new THREE.Vector3(0.2, -0.22, -0.4);
    this.hasPose = false;

    // World-space tare: anchors ESP32 laser in room space so head movement NEVER shifts laser direction
    this.tareQ = new THREE.Quaternion();
    this.worldRefQ = new THREE.Quaternion();
    this.hasTare = false;
    this.clickFreezeUntil = 0;
    this.wasHold = false;

    // 3D volumetric laser beam (emitter orb + inner core + additive outer halo + hit dot)
    this.beamGroup = new THREE.Group();
    this.beamGroup.visible = false;
    this.beamGroup.renderOrder = 40;

    const emitterGeo = new THREE.SphereGeometry(0.014, 12, 12);
    this.emitterMat = new THREE.MeshBasicMaterial({
      color: 0x3be8ff, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    this.emitterMesh = new THREE.Mesh(emitterGeo, this.emitterMat);

    const coreGeo = new THREE.CylinderGeometry(0.0022, 0.0022, 1, 8, 1, true);
    this.coreMat = new THREE.MeshBasicMaterial({
      color: 0xc8f9ff, transparent: true, opacity: 0.94,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    this.coreMesh = new THREE.Mesh(coreGeo, this.coreMat);

    const haloGeo = new THREE.CylinderGeometry(0.0085, 0.0085, 1, 10, 1, true);
    this.haloMat = new THREE.MeshBasicMaterial({
      color: 0x2ee6ff, transparent: true, opacity: 0.36,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    this.haloMesh = new THREE.Mesh(haloGeo, this.haloMat);

    const tipGeo = new THREE.SphereGeometry(0.012, 12, 12);
    this.tipMat = new THREE.MeshBasicMaterial({
      color: 0x5cf2ff, transparent: true, opacity: 0.96,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    this.tipMesh = new THREE.Mesh(tipGeo, this.tipMat);

    this.beamGroup.add(this.emitterMesh, this.coreMesh, this.haloMesh, this.tipMesh);
    ctx.scene.add(this.beamGroup);
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (this.enabled) this.connect();
    else this.disconnect();
  }

  connect() {
    if (this.es || typeof EventSource === 'undefined') return;
    this.status = 'waiting';
    this.es = new EventSource('/tracker/events');
    this.es.onmessage = (ev) => {
      try { this.onPacket(JSON.parse(ev.data)); } catch (_) { /* ignore malformed */ }
    };
    this.es.onerror = () => {
      if (!this.enabled) return;
      this.status = 'waiting';
    };
  }

  disconnect() {
    if (this.es) { this.es.close(); this.es = null; }
    this.lose();
    this.status = 'off';
  }

  lose() {
    clearTimeout(this.tapReleaseTimer);
    this.tapReleaseTimer = null;
    if (this.pinching) this.setPinch(false);
    this.active = false;
    this.mode = 'none';
    this.gesture = 'none';
    this.hasPose = false;
    this.hasTare = false;
    this.wasHold = false;
    this.beamGroup.visible = false;
  }

  recenter() {
    this.hasTare = false;
  }

  setPinch(on) {
    if (on === this.pinching) return;
    this.pinching = on;
    if (on) this.ctx.gaze.trackerDown();
    else this.ctx.gaze.trackerUp();
  }

  fireTap() {
    clearTimeout(this.tapReleaseTimer);
    this.setPinch(true);
    this.tapReleaseTimer = setTimeout(() => {
      this.tapReleaseTimer = null;
      this.setPinch(false);
    }, 65);
  }

  applyControllerQuat(qx, qy, qz, qw, forceRecenter) {
    _q.set(qx, qy, qz, qw);
    if (_q.lengthSq() <= 1e-6) {
      this.localDir.set(0, 0, -1);
      return;
    }
    _q.normalize();
    if (!this.hasTare || forceRecenter) {
      this.tareQ.copy(_q).invert();
      // Lock reference frame to current horizontal head yaw in world space (head-independent!)
      _v.set(0, 0, -1).applyQuaternion(this.ctx.camera.quaternion);
      const yaw = Math.atan2(-_v.x, -_v.z);
      this.worldRefQ.setFromAxisAngle(_up, yaw);
      this.hasTare = true;
      if (forceRecenter) this.ctx.toast('Laser pointer recentered', 1400);
    }
    // Pure world-space laser direction: moving your head will NEVER change where the laser points
    _qInv.copy(this.worldRefQ).multiply(this.tareQ).multiply(_q);
    this.localDir.set(0, 0, -1).applyQuaternion(_qInv).normalize();
  }

  onPacket(pkt) {
    if (!this.enabled || !pkt || typeof pkt !== 'object') return;
    const now = performance.now();

    // Case 1: Direct ESP32 + MPU6050 + Push Button Laser Controller
    const isDirectEsp = pkt.mode === 'ESP32_LASER' || (!pkt.ctrl && !pkt.hand && typeof pkt.qw === 'number');
    if (isDirectEsp) {
      this.lastActiveAt = now;
      if (!this.active || this.mode !== 'ESP32_LASER') {
        const wasActive = this.active;
        this.active = true;
        this.status = 'active';
        this.mode = 'ESP32_LASER';
        if (!wasActive) this.ctx.toast('ESP32 Laser Controller connected', 2000);
      }
      this.gesture = pkt.hold ? 'hold' : (pkt.tap > 0 ? 'tap' : 'none');
      this.localPos.set(0.22, -0.22, -0.38);
      this.applyControllerQuat(
        Number(pkt.qx) || 0, Number(pkt.qy) || 0, Number(pkt.qz) || 0,
        typeof pkt.qw === 'number' ? pkt.qw : 1,
        !!pkt.recenter,
      );
      if (pkt.hold) {
        if (!this.wasHold) this.clickFreezeUntil = now + 75;
        this.wasHold = true;
        clearTimeout(this.tapReleaseTimer);
        this.tapReleaseTimer = null;
        this.setPinch(true);
      } else if (pkt.tap > 0) {
        this.wasHold = false;
        this.clickFreezeUntil = now + 75;
        this.fireTap();
      } else if (!this.tapReleaseTimer) {
        this.wasHold = false;
        this.setPinch(false);
      }
      return;
    }

    // Case 2: Stage 3 Pro tracker_server.py unified packet (GRIP_6DOF / BARE_HAND)
    const ctrl = pkt.ctrl || {};
    const hand = pkt.hand || {};
    const isGrip = pkt.mode === 'GRIP_6DOF' && !!ctrl.alive;
    const isHand = !isGrip && !!hand.seen;
    if (!isGrip && !isHand) return;

    const nextMode = isGrip ? 'GRIP_6DOF' : 'BARE_HAND';
    this.lastActiveAt = now;
    if (!this.active || this.mode !== nextMode) {
      const wasActive = this.active;
      this.active = true;
      this.status = 'active';
      this.mode = nextMode;
      if (!wasActive) {
        this.ctx.toast(`6-DOF tracker active (${nextMode === 'GRIP_6DOF' ? 'ESP32 Controller' : 'Webcam Hand'})`, 2000);
      }
    }

    if (isGrip) {
      this.gesture = ctrl.hold ? 'hold' : (ctrl.tap > 0 ? 'tap' : 'none');
      const px = typeof ctrl.px === 'number' ? THREE.MathUtils.clamp(ctrl.px, -0.7, 0.7) : 0.2;
      const py = typeof ctrl.py === 'number' ? THREE.MathUtils.clamp(ctrl.py, -0.55, 0.55) : -0.18;
      const pz = typeof ctrl.pz === 'number' ? -THREE.MathUtils.clamp(Math.abs(ctrl.pz), 0.2, 0.95) : -0.45;
      this.localPos.set(px, py, pz);
      this.applyControllerQuat(
        Number(ctrl.qx) || 0, Number(ctrl.qy) || 0, Number(ctrl.qz) || 0,
        typeof ctrl.qw === 'number' ? ctrl.qw : 1,
        !!ctrl.recenter,
      );
      if (ctrl.hold) {
        clearTimeout(this.tapReleaseTimer);
        this.tapReleaseTimer = null;
        this.setPinch(true);
      } else if (ctrl.tap > 0) {
        this.fireTap();
      } else if (!this.tapReleaseTimer) {
        this.setPinch(false);
      }
    } else {
      this.gesture = hand.gesture || 'none';
      const hx = typeof hand.x === 'number' ? THREE.MathUtils.clamp(hand.x, -1.05, 1.05) : 0;
      const hy = typeof hand.y === 'number' ? THREE.MathUtils.clamp(hand.y, -1.05, 1.05) : 0;
      const hz = typeof hand.z === 'number' ? THREE.MathUtils.clamp(hand.z, 0.2, 1.2) : 0.5;
      this.localPos.set(0.18 + hx * 0.22, -0.22 + hy * 0.16, -THREE.MathUtils.clamp(hz * 0.7, 0.25, 0.75));
      this.localDir.set(hx * 0.92, hy * 0.72, -1).normalize();
      this.setPinch(!!hand.pinch && this.gesture !== 'closed_fist');
    }
  }

  update(dt) {
    if (!this.enabled) return;
    const now = performance.now();
    if (this.active && now - this.lastActiveAt > LOST_MS) {
      this.lose();
      this.status = 'waiting';
      return;
    }
    if (!this.active) {
      this.beamGroup.visible = false;
      return;
    }

    // Low-latency tracking with click-freeze & micro-tremor filter.
    const isWorldSpace = (this.mode === 'ESP32_LASER' || this.mode === 'GRIP_6DOF');
    if (!this.hasPose) {
      this.smoothDir.copy(this.localDir);
      this.smoothPos.copy(this.localPos);
      this.hasPose = true;
    } else if (isWorldSpace) {
      if (now >= this.clickFreezeUntil) {
        const delta = this.smoothDir.distanceTo(this.localDir);
        if (delta > 0.0008) {
          const speed = delta > 0.014 ? 110 : 26; // Instant on sweeps, razor-steady on small buttons
          const k = Math.min(1, dt * speed);
          this.smoothDir.lerp(this.localDir, k).normalize();
        }
      }
      this.smoothPos.lerp(this.localPos, Math.min(1, dt * 45));
    } else {
      const k = Math.min(1, dt * 26);
      this.smoothDir.lerp(this.localDir, k).normalize();
      this.smoothPos.lerp(this.localPos, k);
    }
    if (isWorldSpace) {
      // ESP32 laser stays locked in real world space regardless of head movement!
      this.dir.copy(this.smoothDir).normalize();
    } else {
      this.dir.copy(this.smoothDir).applyQuaternion(this.ctx.camera.quaternion).normalize();
    }
    this.pinch = damp(this.pinch, this.pinching ? 1 : 0, 20, dt);

    // Update 3D volumetric laser beam from hand/controller origin to Gaze hit distance
    const ptr = this.ctx.gaze.trackerPointer;
    const dist = ptr && ptr.active ? ptr.dist : 2.5;
    _origin.copy(this.smoothPos).applyQuaternion(isWorldSpace ? this.worldRefQ : this.ctx.camera.quaternion).add(this.ctx.camera.position);
    _target.copy(this.ctx.camera.position).addScaledVector(ptr && ptr.active ? ptr.aim : this.dir, dist);

    const len = Math.max(0.05, _origin.distanceTo(_target));
    _mid.copy(_origin).add(_target).multiplyScalar(0.5);
    _v.copy(_target).sub(_origin).normalize();

    this.emitterMesh.position.copy(_origin);
    this.emitterMesh.scale.setScalar(0.9 + this.pinch * 0.35);

    this.coreMesh.position.copy(_mid);
    this.coreMesh.quaternion.setFromUnitVectors(_up, _v);
    this.coreMesh.scale.set(1, len, 1);

    this.haloMesh.position.copy(_mid);
    this.haloMesh.quaternion.copy(this.coreMesh.quaternion);
    this.haloMesh.scale.set(1 + this.pinch * 0.5, len, 1 + this.pinch * 0.5);

    this.tipMesh.position.copy(_target);
    this.tipMesh.scale.setScalar(0.85 + this.pinch * 0.55);

    // Cyan = aiming, emerald = click/hold, indigo = closed fist
    const activeColor = this.pinching ? 0x62ffda : (this.gesture === 'closed_fist' ? 0x7b8cff : 0x2ee6ff);
    this.emitterMat.color.setHex(activeColor);
    this.haloMat.color.setHex(activeColor);
    this.tipMat.color.setHex(activeColor);
    this.beamGroup.visible = !this.ctx.gaze.hideReticles;
  }
}
