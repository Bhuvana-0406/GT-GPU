// The founder: Rapier kinematic character controller + Rocketbox avatar.
import * as THREE from 'three';
import { phys, G, groups, ALL } from '../core/physics.js';
import { TUNE, PAL } from '../core/config.js';
import { input, moveVector } from '../core/input.js';
import { Avatar } from './avatar.js';
import { angDiff } from '../utils/math.js';
import { makeContactShadow } from './shadowblob.js';

const RADIUS = 0.3, HALF = 0.6, OFFSET = 0.02;
const _mv = { x: 0, y: 0 };

export class Founder {
  static async create(scene, x, y, z, yaw) {
    const f = new Founder();
    f.avatar = await Avatar.create('male-adult-06', { tint: { from: 0.0, width: 0.06, to: PAL.founder, sat: 0.78, gain: 1.15 } });
    await f.avatar.setIdle('m-idle-neutral-01');
    f.group = new THREE.Group();
    f.group.add(f.avatar.root);
    f.group.add(makeContactShadow(0.9, 0.9));
    scene.add(f.group);
    const R = phys.R;
    f.body = phys.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y + HALF + RADIUS + OFFSET + 0.05, z));
    f.collider = phys.world.createCollider(R.ColliderDesc.capsule(HALF, RADIUS).setCollisionGroups(groups(G.PLAYER, ALL)), f.body);
    f.kcc = phys.world.createCharacterController(OFFSET);
    f.kcc.enableSnapToGround(0.45);
    f.kcc.enableAutostep(0.4, 0.2, true);
    f.kcc.setMaxSlopeClimbAngle((55 * Math.PI) / 180);
    f.kcc.setMinSlopeSlideAngle((60 * Math.PI) / 180);
    f.kcc.setApplyImpulsesToDynamicBodies(false);
    f.kcc.setCharacterMass(70);
    f.yaw = yaw; f.vel = new THREE.Vector2(); f.vy = 0; f.speed = 0;
    f.prev = new THREE.Vector3(x, y, z); f.cur = new THREE.Vector3(x, y, z);
    f.walkMode = false; f.enabled = true; f.visible = true;
    // WALK = raised sidewalk tops; CURB lips are car-only and must not block on-foot crossing.
    f.filter = groups(ALL, G.STATIC | G.WALK | G.BOUNDARY | G.CAR | G.PROP | G.PED);
    f.grounded = true;
    return f;
  }

  // camera-relative world direction for a stick vector (x = right, y = forward)
  static moveDir(mv, camYaw) {
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    const rx = -fz, rz = fx; // screen-right
    return { dx: fx * mv.y + rx * mv.x, dz: fz * mv.y + rz * mv.x };
  }

  feetPos(out = new THREE.Vector3()) {
    const t = this.body.translation();
    return out.set(t.x, t.y - HALF - RADIUS - OFFSET, t.z);
  }

  // camYaw: camera heading; dt fixed step
  fixedUpdate(dt, camYaw, moveOverride) {
    if (!this.enabled) return;
    const mv = moveOverride || moveVector(_mv);
    const sprint = input.down('ShiftLeft') || input.down('ShiftRight');
    const max = this.walkMode ? TUNE.walkSpeed : sprint ? TUNE.sprintSpeed : TUNE.runSpeed;
    // camera-relative direction: forward = (sin yaw, cos yaw); right = (-cos yaw, sin yaw)... in three: camera looks along -Z local
    const { dx, dz } = Founder.moveDir(mv, camYaw);
    const l = Math.hypot(dx, dz);
    const tx = l > 0 ? (dx / l) * max * Math.min(1, l) : 0, tz = l > 0 ? (dz / l) * max * Math.min(1, l) : 0;
    const accel = l > 0 ? max / TUNE.accelTime : max / TUNE.stopTime;
    const ddx = tx - this.vel.x, ddz = tz - this.vel.y;
    const dl = Math.hypot(ddx, ddz), step = accel * dt;
    if (dl <= step) this.vel.set(tx, tz); else { this.vel.x += (ddx / dl) * step; this.vel.y += (ddz / dl) * step; }
    if (l > 0.01) {
      const want = Math.atan2(dx, dz);
      const d = angDiff(this.yaw, want);
      const mx = TUNE.turnRate * dt;
      this.yaw += Math.max(-mx, Math.min(mx, d));
    }
    this.vy = this.grounded ? -1 : this.vy - 9.81 * dt;
    const desired = { x: this.vel.x * dt, y: this.vy * dt, z: this.vel.y * dt };
    this.kcc.computeColliderMovement(this.collider, desired, undefined, this.filter);
    const m = this.kcc.computedMovement();
    this.grounded = this.kcc.computedGrounded();
    // Contacts. The character controller alone slides along anything it touches at the projected speed, so bumping a
    // person or a car read as ice-skating past them (measured: 2.47 of 3.6 m/s gliding along a car's side). People
    // get shoved out of the way and slow the founder to a stumble; a car stops the glide. Walls/props keep the slide.
    // hitGroups (collision-group member bits touched this step) is also read by telemetry.
    this.hitGroups = 0;
    let bumpPed = false, bumpCar = false;
    for (let i = 0; i < this.kcc.numComputedCollisions(); i++) {
      const c = this.kcc.computedCollision(i);
      if (!c || !c.collider) continue;
      const member = c.collider.collisionGroups() >>> 16;
      this.hitGroups |= member;
      if (member & G.PED) {
        const ped = phys.owner.get(c.collider.handle);
        if (ped && !bumpPed) {
          const t = c.collider.translation(), dx = t.x - this.cur.x, dz = t.z - this.cur.z, l = Math.hypot(dx, dz) || 1;
          const k = Math.min(2.2, 0.6 * Math.hypot(this.vel.x, this.vel.y));
          ped.shove((dx / l) * k, (dz / l) * k);
        }
        bumpPed = true;
      }
      if (member & G.CAR) bumpCar = true;
    }
    // per contact step; with the 0.15 s acceleration these settle at ~0.6 m/s along a car (a shuffle along the
    // panel, not pinned) and ~0.35 m/s into a person (stumble while they are shoved clear)
    if (bumpCar) this.vel.multiplyScalar(0.6);
    else if (bumpPed) this.vel.multiplyScalar(0.45);
    this.wantSpd = Math.hypot(this.vel.x, this.vel.y);
    // angle between where the player is pushing and where the capsule actually went (slide), in radians
    const ml = Math.hypot(m.x, m.z);
    this.slideAng = ml > 1e-4 && this.wantSpd > 0.1 ? Math.acos(Math.max(-1, Math.min(1, (m.x * this.vel.x + m.z * this.vel.y) / (ml * this.wantSpd)))) : 0;
    const t = this.body.translation();
    this.prev.copy(this.cur);
    const nt = { x: t.x + m.x, y: t.y + m.y, z: t.z + m.z };
    this.body.setNextKinematicTranslation(nt);
    this.cur.set(nt.x, nt.y - HALF - RADIUS - OFFSET, nt.z);
    this.speed = Math.hypot(m.x, m.z) / dt;
  }

  teleport(x, y, z, yaw) {
    this.body.setTranslation({ x, y: y + HALF + RADIUS + OFFSET + 0.02, z }, true);
    this.cur.set(x, y, z); this.prev.copy(this.cur);
    if (yaw !== undefined) this.yaw = yaw;
    this.vel.set(0, 0); this.vy = 0;
  }

  setEnabled(on) {
    this.enabled = on;
    this.collider.setEnabled(on);
    this.group.visible = on;
  }

  render(alpha, dt) {
    this.group.position.lerpVectors(this.prev, this.cur, alpha);
    this.group.rotation.y = this.yaw;
    this.avatar.tickGesture(dt);
    this.avatar.updateLoco(this.speed, dt);
  }
}
