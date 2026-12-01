// Third-person spring-arm camera: sphere-cast so it never enters walls (pitch rises instead of collapsing),
// on-foot orbit, two damped driving cams (chase / low chase), dialogue two-shot, brief decaying shake.
import * as THREE from 'three';
import { phys, G, groups, ALL } from '../core/physics.js';
import { TUNE } from '../core/config.js';
import { input } from '../core/input.js';
import { clamp, damp, angDiff } from '../utils/math.js';

const _pivot = new THREE.Vector3(), _dir = new THREE.Vector3(), _want = new THREE.Vector3(), _look = new THREE.Vector3();
const CAST_FILTER = groups(ALL, G.STATIC);

export class CameraRig {
  constructor(camera) {
    this.cam = camera;
    this.yaw = 0; this.pitch = 0.12;
    this.dist = TUNE.camDist; this.curDist = TUNE.camDist;
    this.mode = 'foot'; this.driveCam = 0;
    this.shakeT = 0; this.shakeAmp = 0;
    this.pos = new THREE.Vector3(); this.lookAt = new THREE.Vector3();
    this.ball = null; this.fov = 62; this.twoShot = null; this.inited = false;
  }
  // positive movementX turns the view right (yaw decreases with our forward = (sin, cos) convention)
  static yawDelta(dx) { return -dx * TUNE.mouseSens; }
  shake(amp, dur = 0.3) { this.shakeAmp = Math.max(this.shakeAmp, amp); this.shakeT = Math.min(0.3, Math.max(this.shakeT, dur)); }

  castArm(px, py, pz, dx, dy, dz, maxLen) {
    const R = phys.R;
    if (!this.ball) this.ball = new R.Ball(TUNE.camProbe);
    const hit = phys.world.castShape({ x: px, y: py, z: pz }, { x: 0, y: 0, z: 0, w: 1 }, { x: dx, y: dy, z: dz }, this.ball, 0, maxLen, true, undefined, CAST_FILTER);
    return hit ? hit.time_of_impact ?? hit.toi ?? hit.timeOfImpact ?? maxLen : maxLen;
  }

  update(dt, target, ctx) {
    // ctx: { mode:'foot'|'drive'|'talk', heading, speed, other }
    const sens = TUNE.mouseSens;
    this.yaw += CameraRig.yawDelta(input.mouseDX);
    this.pitch = clamp(this.pitch + input.mouseDY * sens, -0.35, 1.1);
    if (ctx.mode === 'drive') {
      // auto-align behind the car heading when not looking around
      if (Math.abs(input.mouseDX) < 0.5) this.yaw += angDiff(this.yaw, ctx.heading) * (1 - Math.exp(-3.2 * dt));
      const low = this.driveCam === 1;
      const want = low ? 0.06 : 0.16;
      if (Math.abs(input.mouseDY) < 0.5) this.pitch = damp(this.pitch, want, 2.5, dt);
      this.dist = low ? 5.0 : 7.6;
      const fovT = 62 + clamp(ctx.speed / 40, 0, 1) * 13;
      this.fov = damp(this.fov, fovT, 3, dt);
      _pivot.set(target.x, target.y + (low ? 1.15 : 1.6), target.z);
    } else if (ctx.mode === 'talk' && ctx.other) {
      // over-the-shoulder two-shot
      const o = ctx.other;
      const ang = Math.atan2(o.x - target.x, o.z - target.z);
      this.yaw += angDiff(this.yaw, ang - 0.38) * (1 - Math.exp(-5 * dt));
      this.pitch = damp(this.pitch, 0.08, 4, dt);
      this.dist = 2.6;
      this.fov = damp(this.fov, 50, 4, dt);
      _pivot.set(target.x, target.y + 1.62, target.z);
    } else {
      this.dist = TUNE.camDist;
      this.fov = damp(this.fov, 62, 3, dt);
      _pivot.set(target.x, target.y + TUNE.camHeight, target.z);
    }
    // spring arm
    const cp = Math.cos(this.pitch);
    _dir.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
    let len = this.castArm(_pivot.x, _pivot.y, _pivot.z, _dir.x, _dir.y, _dir.z, this.dist);
    let extraPitch = 0;
    if (len < TUNE.camMinDist) {
      // elevate instead of collapsing
      for (let k = 1; k <= 4 && len < TUNE.camMinDist; k++) {
        extraPitch = k * 0.22;
        const p = this.pitch + extraPitch, c2 = Math.cos(p);
        _dir.set(-Math.sin(this.yaw) * c2, Math.sin(p), -Math.cos(this.yaw) * c2);
        len = this.castArm(_pivot.x, _pivot.y, _pivot.z, _dir.x, _dir.y, _dir.z, this.dist);
      }
    }
    // arm shortens instantly, lengthens smoothly
    this.curDist = len < this.curDist ? len : damp(this.curDist, len, 4, dt);
    if (!this.inited) { this.curDist = len; this.inited = true; }
    _want.copy(_pivot).addScaledVector(_dir, Math.max(0.3, this.curDist - 0.05));
    if (ctx.mode === 'drive') this.pos.lerp(_want, 1 - Math.exp(-14 * dt)); else this.pos.copy(_want);
    if (this.pos.distanceTo(_want) > 6) this.pos.copy(_want);
    _look.copy(_pivot);
    if (ctx.mode === 'drive') _look.addScaledVector(new THREE.Vector3(Math.sin(ctx.heading), 0, Math.cos(ctx.heading)), 3);
    this.cam.position.copy(this.pos);
    if (this.shakeT > 0) {
      this.shakeT -= dt;
      const a = this.shakeAmp * Math.max(0, this.shakeT / 0.3);
      this.cam.position.x += (Math.random() - 0.5) * a; this.cam.position.y += (Math.random() - 0.5) * a;
      if (this.shakeT <= 0) this.shakeAmp = 0;
    }
    this.cam.lookAt(_look);
    if (Math.abs(this.cam.fov - this.fov) > 0.05) { this.cam.fov = this.fov; this.cam.updateProjectionMatrix(); }
  }
}
