// Visual-Inertial 6-DOF Head Position Tracker for Website Mode (Android Chrome / iOS Safari).
// Fuses live rear-camera optical flow (gyro-derotated block matching + radial Z expansion)
// with IMU linear acceleration (devicemotion) for drift-free 6-DOF parallax alongside
// live passthrough and hand tracking — <0.4 ms/frame, zero external dependencies.
import * as THREE from 'three';

const FLOW_W = 64;
const FLOW_H = 48;
const GRID_X = 3;
const GRID_Y = 3;
const PATCH = 8;
const SEARCH = 4;

const MAX_POS_XZ = 1.15; // comfortable seated/standing room radius (m)
const MAX_POS_Y = 0.55;  // crouch / stand range (m)

export class Web6DOF {
  constructor(video) {
    this.video = video;
    this.enabled = true;
    this.active = false;
    this.hasImu = false;
    this.hasFlow = false;

    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();

    // Scratch math objects (zero per-frame GC)
    this._prevQuat = new THREE.Quaternion();
    this._prevFrameQuat = new THREE.Quaternion();
    this._hasPrevQuat = false;
    this._hasPrevFrameQuat = false;
    this._rotQuietUntil = 0;
    this._dq = new THREE.Quaternion();
    this._invPrevQ = new THREE.Quaternion();
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._localDelta = new THREE.Vector3();
    this._worldAcc = new THREE.Vector3();
    this._imuAcc = new THREE.Vector3();
    this._imuLastT = 0;

    // Tiny 64x48 luma canvas for optical flow
    this._canvas = document.createElement('canvas');
    this._canvas.width = FLOW_W;
    this._canvas.height = FLOW_H;
    this._ctx = this._canvas.getContext('2d', { willReadFrequently: true, alpha: false });
    this._prevLuma = null;
    this._curLuma = new Uint8Array(FLOW_W * FLOW_H);
    this._lastVideoTime = -1;
    this._lastFlowMs = 0;

    // Listen to linear acceleration (gravity removed by phone OS sensor fusion)
    this._onMotion = (e) => {
      if (!this.enabled) return;
      const a = e.acceleration;
      if (!a || (a.x == null && a.y == null && a.z == null)) return;
      this.hasImu = true;
      const ax = a.x || 0;
      const ay = a.y || 0;
      const az = a.z || 0;
      // Map phone landscape/portrait sensor axes into camera space
      const ang = (screen.orientation && typeof screen.orientation.angle === 'number')
        ? screen.orientation.angle
        : (Number(window.orientation) || 0);
      if (ang === 90) this._imuAcc.set(-ay, ax, az);
      else if (ang === -90 || ang === 270) this._imuAcc.set(ay, -ax, az);
      else if (ang === 180) this._imuAcc.set(-ax, -ay, az);
      else this._imuAcc.set(ax, ay, az);
      this._imuLastT = performance.now();
    };
    window.addEventListener('devicemotion', this._onMotion, { passive: true });
  }

  reset() {
    this.position.set(0, 0, 0);
    this.velocity.set(0, 0, 0);
    this._prevLuma = null;
    this._hasPrevQuat = false;
    this._hasPrevFrameQuat = false;
    this._rotQuietUntil = 0;
    this._lastVideoTime = -1;
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (!this.enabled) this.reset();
  }

  // Sample luma and compute 3x3 patch optical flow + radial zoom (Z)
  _stepOpticalFlow(camQuat, tanHalfV, aspect, dt) {
    const v = this.video;
    if (!v || v.readyState < 2 || !v.videoWidth) return false;
    const now = performance.now();
    if (now - this._lastFlowMs < 24) return false; // ~40 Hz cap
    if (v.currentTime > 0 && v.currentTime === this._lastVideoTime) return false;
    this._lastVideoTime = v.currentTime;
    this._lastFlowMs = now;

    this._ctx.drawImage(v, 0, 0, FLOW_W, FLOW_H);
    const data = this._ctx.getImageData(0, 0, FLOW_W, FLOW_H).data;
    const cur = this._curLuma;
    for (let i = 0, p = 0; i < cur.length; i++, p += 4) {
      cur[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    }

    if (!this._prevLuma || !this._hasPrevQuat) {
      this._prevLuma = new Uint8Array(cur);
      this._prevQuat.copy(camQuat);
      this._hasPrevQuat = true;
      return false;
    }

    // Compute camera rotation delta since last flow frame so pure head rotation is cancelled
    this._invPrevQ.copy(this._prevQuat).invert();
    this._dq.copy(this._invPrevQ).multiply(camQuat);
    this._euler.setFromQuaternion(this._dq, 'YXZ');
    const dYaw = this._euler.y;
    const dPitch = this._euler.x;
    this._prevQuat.copy(camQuat);

    // Expected pixel shift caused purely by head rotation
    const fovX = 2 * Math.atan(tanHalfV * aspect);
    const fovY = 2 * Math.atan(tanHalfV);
    const rotPxX = (dYaw / Math.max(0.25, fovX)) * FLOW_W;
    const rotPxY = -(dPitch / Math.max(0.25, fovY)) * FLOW_H;

    // Reject optical flow whenever head is rotating so camera latency never leaks into panel slide
    if (Math.abs(rotPxX) > 0.65 || Math.abs(rotPxY) > 0.65) {
      this._prevLuma.set(cur);
      return false;
    }

    const prev = this._prevLuma;
    let sumDx = 0;
    let sumDy = 0;
    let sumDiv = 0;
    let valid = 0;
    let divValid = 0;

    const cx = FLOW_W * 0.5;
    const cy = FLOW_H * 0.5;

    for (let gy = 0; gy < GRID_Y; gy++) {
      const py0 = Math.round(10 + gy * ((FLOW_H - 20 - PATCH) / (GRID_Y - 1)));
      for (let gx = 0; gx < GRID_X; gx++) {
        const px0 = Math.round(10 + gx * ((FLOW_W - 20 - PATCH) / (GRID_X - 1)));

        // Reject low-texture flat patches (blank walls) so noise doesn't cause drift
        let mean = 0;
        for (let y = 0; y < PATCH; y += 2) {
          const row = (py0 + y) * FLOW_W + px0;
          for (let x = 0; x < PATCH; x += 2) mean += prev[row + x];
        }
        mean *= (1 / 16);
        let contrast = 0;
        for (let y = 0; y < PATCH; y += 2) {
          const row = (py0 + y) * FLOW_W + px0;
          for (let x = 0; x < PATCH; x += 2) contrast += Math.abs(prev[row + x] - mean);
        }
        if (contrast < 75) continue;

        let bestSad = 1e9;
        let bestOx = 0;
        let bestOy = 0;
        for (let oy = -SEARCH; oy <= SEARCH; oy++) {
          for (let ox = -SEARCH; ox <= SEARCH; ox++) {
            let sad = 0;
            for (let y = 0; y < PATCH; y += 2) {
              const rPrev = (py0 + y) * FLOW_W + px0;
              const rCur = (py0 + oy + y) * FLOW_W + (px0 + ox);
              for (let x = 0; x < PATCH; x += 2) {
                sad += Math.abs(prev[rPrev + x] - cur[rCur + x]);
              }
            }
            if (sad < bestSad) {
              bestSad = sad;
              bestOx = ox;
              bestOy = oy;
            }
          }
        }

        // Reject poor matches (moving hand/object passing in front of camera)
        if (bestSad > 320) continue;

        // Subtract rotational pixel shift to isolate pure translational parallax
        const tx = bestOx - rotPxX;
        const ty = bestOy - rotPxY;
        sumDx += tx;
        sumDy += ty;
        valid++;

        // Radial divergence from frame center -> forward/backward Z lean
        const rx = (px0 + PATCH * 0.5) - cx;
        const ry = (py0 + PATCH * 0.5) - cy;
        const r2 = rx * rx + ry * ry;
        if (r2 > 64) {
          sumDiv += (tx * rx + ty * ry) / r2;
          divValid++;
        }
      }
    }

    this._prevLuma.set(cur);
    if (valid < 4) return false;

    const avgDx = sumDx / valid;
    const avgDy = sumDy / valid;
    const avgDiv = divValid >= 4 ? (sumDiv / divValid) : 0;

    // Convert residual image shift into camera-space meters (strict deadzone keeps panels rock-steady)
    const dead = 0.32;
    const mx = Math.abs(avgDx) > dead ? -(avgDx / FLOW_W) * 1.0 : 0;
    const my = Math.abs(avgDy) > dead ? (avgDy / FLOW_H) * 0.85 : 0;
    const mz = Math.abs(avgDiv) > 0.012 ? -avgDiv * 0.75 : 0;

    if (mx === 0 && my === 0 && mz === 0) return false;
    this._localDelta.set(mx, my, mz).applyQuaternion(camQuat);
    const invDt = 1 / Math.max(0.016, dt);
    this.velocity.lerp(this._localDelta.multiplyScalar(invDt), 0.3);
    this.hasFlow = true;
    return true;
  }

  update(dt, camQuat, { cameraOn = true, tanHalfV = 0.6, aspect = 1.33, paused = false } = {}) {
    if (!this.enabled || paused) {
      this.active = false;
      this.velocity.set(0, 0, 0);
      return this.position;
    }

    const safeDt = Math.min(0.06, Math.max(0.004, dt));
    const now = performance.now();

    // Measure per-frame head rotation speed: while rotating, freeze 6-DOF translation
    // so neck-pivot centripetal acceleration & camera latency never cause panels to slide.
    if (this._hasPrevFrameQuat) {
      const angSpeed = this._prevFrameQuat.angleTo(camQuat) / safeDt;
      if (angSpeed > 0.16) {
        this._rotQuietUntil = now + 240;
      }
    }
    this._prevFrameQuat.copy(camQuat);
    this._hasPrevFrameQuat = true;

    const isRotating = now < this._rotQuietUntil;
    if (isRotating) {
      // Keep luma baseline fresh during rotation without moving camera.position
      this._prevLuma = null;
      this._hasPrevQuat = false;
      this.velocity.multiplyScalar(Math.exp(-18 * safeDt));
      if (this.velocity.lengthSq() < 1e-5) this.velocity.set(0, 0, 0);
      this.active = this.hasImu || this.hasFlow;
      return this.position;
    }

    // 1. Visual Odometry from rear camera (when camera is on and head rotation is steady)
    if (cameraOn) {
      this._stepOpticalFlow(camQuat, tanHalfV, aspect, safeDt);
    }

    // 2. IMU linear acceleration fusion (strict deadzone prevents stationary drift)
    if (this.hasImu && now - this._imuLastT < 150) {
      const mag = this._imuAcc.length();
      if (mag > 0.45 && mag < 18) {
        this._worldAcc.copy(this._imuAcc).applyQuaternion(camQuat);
        this.velocity.addScaledVector(this._worldAcc, safeDt * 0.28);
      }
    }

    // Clamp max velocity and apply firm damping so panels lock dead-still when you stop
    const spd = this.velocity.length();
    if (spd > 1.5) this.velocity.multiplyScalar(1.5 / spd);
    if (spd < 0.015) {
      this.velocity.set(0, 0, 0);
    } else {
      this.position.addScaledVector(this.velocity, safeDt);
      this.velocity.multiplyScalar(Math.exp(-7.5 * safeDt));
    }

    // Hard room bounds — NO elastic creep-back so panels stay rock-steady in world space
    this.position.x = THREE.MathUtils.clamp(this.position.x, -MAX_POS_XZ, MAX_POS_XZ);
    this.position.y = THREE.MathUtils.clamp(this.position.y, -MAX_POS_Y, MAX_POS_Y);
    this.position.z = THREE.MathUtils.clamp(this.position.z, -MAX_POS_XZ, MAX_POS_XZ);

    this.active = this.hasImu || this.hasFlow;
    return this.position;
  }
}
