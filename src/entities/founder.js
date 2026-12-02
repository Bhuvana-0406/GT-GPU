// The founder: Rapier kinematic character controller + Rocketbox avatar.
import * as THREE from 'three';
import { phys, G, groups, ALL, groundY } from '../core/physics.js';
import { HitReaction } from './hitreaction.js';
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
    // Not solid to car chassis: a kinematic capsule is infinite mass, so a car touching the founder stopped dead
    // against them and kept pressing them along. A car striking the founder goes through Peds.hitCheck -> knock /
    // react instead. The founder still can't walk through cars: the controller's query filter includes CAR.
    f.collider = phys.world.createCollider(R.ColliderDesc.capsule(HALF, RADIUS).setCollisionGroups(groups(G.PLAYER, ALL & ~G.CAR)), f.body);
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
    // WALK = raised sidewalk tops. People (PED) are not in it: a person's capsule is kinematic (immovable), so as a solid the founder ground to a halt against them
    // (measured: ~0.4 s at under 1 m/s per person). Contact is Peds.crowd instead — it fires just before shoulders
    // meet, the person stumbles a step aside and the founder shoulder-brushes past, losing a little pace.
    f.filter = groups(ALL, G.STATIC | G.WALK | G.BOUNDARY | G.CAR | G.PROP);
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

  get isPlayer() { return true; }

  // Struck by a car fast (Peds.hitCheck, >= 4 m/s): the same cartoon flight as everyone else, a bit shorter so the
  // player is back on their feet in ~2 s. Controls are off until they're up.
  react(hr, yaw) {
    if (this.reacting) return;
    hr.vx *= 0.6; hr.vz *= 0.6; hr.vy *= 0.7; hr.downT = 0.7;
    this.reacting = hr; this.yaw = yaw; this.vel.set(0, 0);
  }

  // Touched by a slow car (< 4 m/s): knocked out of its path — a stumble sideways, or a fall over at walking
  // pace and up — never pushed along in front of the bumper. lv: car velocity; (fx, fz): its heading; lat: our
  // offset from its centreline along (-fz, fx), so the push goes out the side we're already on.
  knock(lv, lat, fx, fz, sp) {
    if (this.reacting) return;
    const side = lat >= 0 ? 1 : -1, sx = -fz * side, sz = fx * side;
    if (sp < 1.5) { this.vel.set(sx * 3, sz * 3); return; } // creeping car: step aside
    this.reacting = new HitReaction({ vx: sx * 3.2 + lv.x * 0.5, vy: 2.6, vz: sz * 3.2 + lv.z * 0.5 }, 6, 0.6);
    this.yaw = Math.atan2(-lv.x, -lv.z); this.vel.set(0, 0);
  }

  // camYaw: camera heading; dt fixed step
  fixedUpdate(dt, camYaw, moveOverride) {
    if (!this.enabled) return;
    if (this.reacting) {
      const r = this.reacting, t = this.body.translation();
      const pos = { x: t.x, y: t.y - HALF - RADIUS - OFFSET, z: t.z };
      const net = Founder.net;
      this.yaw += r.step(dt, pos, (x, z, y) => groundY(x, z, y + 3, 40), (x, z) => !!net && net.insideBuilding(x, z, 0.2));
      this.body.setNextKinematicTranslation({ x: pos.x, y: pos.y + HALF + RADIUS + OFFSET, z: pos.z });
      this.prev.copy(this.cur); this.cur.set(pos.x, pos.y, pos.z);
      this.speed = 0; this.vy = 0; this.grounded = r.done;
      if (r.done) this.reacting = null;
      return;
    }
    if (this.ride) { this.ride.step(dt, this); return; } // on a bike/scooter: systems/ride.js steers the capsule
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
    // Contacts. The character controller alone slides along anything it touches at the projected speed, so brushing
    // a car read as ice-skating along it (measured: 2.47 of 3.6 m/s gliding along a car's side); a car contact kills
    // the glide. Walls/props keep the slide. People are handled by Peds.crowd, not here.
    // hitGroups (collision-group member bits touched this step) is also read by telemetry.
    this.hitGroups = 0;
    let bumpCar = false;
    for (let i = 0; i < this.kcc.numComputedCollisions(); i++) {
      const c = this.kcc.computedCollision(i);
      if (!c || !c.collider) continue;
      const member = c.collider.collisionGroups() >>> 16;
      this.hitGroups |= member;
      if (member & G.CAR) bumpCar = true;
    }
    // per contact step; with the 0.15 s acceleration this settles at ~0.6 m/s along a car (a shuffle along the panel)
    if (bumpCar) this.vel.multiplyScalar(0.6);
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

  // One character-controller step by `desired` (world metres) for an outside mover (riding): the same capsule,
  // filter, kerb autostep and snap as walking. Updates prev/cur/speed/grounded; returns the movement made.
  moveBy(desired, dt) {
    this.kcc.computeColliderMovement(this.collider, desired, undefined, this.filter);
    const m = this.kcc.computedMovement();
    this.grounded = this.kcc.computedGrounded();
    const t = this.body.translation();
    this.prev.copy(this.cur);
    const nt = { x: t.x + m.x, y: t.y + m.y, z: t.z + m.z };
    this.body.setNextKinematicTranslation(nt);
    this.cur.set(nt.x, nt.y - HALF - RADIUS - OFFSET, nt.z);
    this.speed = Math.hypot(m.x, m.z) / dt;
    this.slideAng = 0;
    this.hitGroups = 0; // collision-group member bits touched this step (as fixedUpdate; ride proof lines read it)
    // faceGroups: the groups of near-vertical faces touched (not the ground under the wheels); kerbPress: the
    // direction toward such a face, oriented with the move (as Ped.fixedUpdate, for the kerb step's "felt" test)
    this.faceGroups = 0; this.kerbPress = null;
    for (let i = 0; i < this.kcc.numComputedCollisions(); i++) {
      const c = this.kcc.computedCollision(i);
      if (!c || !c.collider) continue;
      const member = c.collider.collisionGroups() >>> 16;
      this.hitGroups |= member;
      if (Math.abs(c.normal1.y) >= 0.9) continue;
      this.faceGroups |= member;
      let nx = c.normal1.x, nz = c.normal1.z; const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
      if (nx * desired.x + nz * desired.z < 0) { nx = -nx; nz = -nz; }
      if (member & G.WALK) this.kerbPress = { x: nx, z: nz };
    }
    return m;
  }

  teleport(x, y, z, yaw) {
    this.reacting = null;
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
    // riding: the kerb step lifts the capsule onto the kerb top in one move and snap-to-ground drops it off one;
    // the drawn rider and machine follow at <= 3 m/s (0.05 s for a 0.15 m kerb), so the lip reads as a bump, not a pop
    if (this.ride) {
      const y = this.group.position.y;
      if (this.visY === undefined || Math.abs(y - this.visY) > 0.5) this.visY = y;
      else this.visY += Math.max(-3 * dt, Math.min(3 * dt, y - this.visY));
      this.group.position.y = this.visY;
    } else this.visY = undefined;
    this.group.rotation.y = this.yaw;
    // knocked down: pitch the body only (the contact shadow in the group stays flat on the ground)
    this.avatar.root.rotation.x = this.reacting ? this.reacting.pitch() : 0;
    // riding: raised onto the saddle/deck, leaning into turns about the wheels' contact line, legs still
    const r = this.ride, sp = r && r.spec;
    const lean = r ? r.lean : 0, seat = sp ? sp.seat : 0;
    this.avatar.root.rotation.z = lean;
    this.avatar.root.position.set(-seat * Math.sin(lean), seat * Math.cos(lean), sp ? sp.back : 0);
    this.avatar.tickGesture(dt);
    this.avatar.updateLoco(r ? 0 : this.speed, dt);
  }
}
