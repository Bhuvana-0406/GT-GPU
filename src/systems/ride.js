// Riding a parked bicycle or scooter: F walks up to it and gets on (as with a car door), W/S/A/D ride, F hops off.
// An arcade model on the founder's own character controller — no second vehicle physics: speed and heading are
// integrated here, the Rapier KCC moves the founder's capsule (walls, cars, street furniture and kerbs as on foot,
// swept, so nothing tunnels), and a ray the machine's half-length ahead stops its front wheel at whatever is there.
// Street rules: full speed on the carriageway, walking pace on the sidewalk; traffic brakes for the rider as it does
// for anyone in its lane. A car striking the rider throws them off (the founder's hit reaction) and the machine falls.
import * as THREE from 'three';
import { input } from '../core/input.js';
import { rayToi, G, groundY } from '../core/physics.js';
import { HitReaction } from '../entities/hitreaction.js';

// max/walkMax m/s (carriageway / sidewalk), accel/brake m/s^2, turnR: turn radius at walking pace (m),
// seat: how far the rider's feet sit above the ground (saddle / deck), back: rider offset behind the centre,
// crash: impact speed (m/s) that throws the rider off.
export const RIDE_SPEC = {
  bike: { name: 'bike', max: 8.5, walkMax: 3.2, accel: 2.4, brake: 7, turnR: 2.2, seat: 0.47, back: -0.3, pose: 'm-sit-table-idle-neutral-01', crash: 6.5 },
  escooter: { name: 'e-scooter', max: 7.2, walkMax: 3.0, accel: 2.8, brake: 6, turnR: 1.8, seat: 0.17, back: -0.12, pose: null, crash: 6.0 },
  kick: { name: 'kick scooter', max: 4.8, walkMax: 3.0, accel: 1.6, brake: 5, turnR: 1.6, seat: 0.12, back: -0.12, pose: null, crash: 9 },
};
const PROBE = G.STATIC | G.CAR | G.BOUNDARY | G.PROP;
const _desired = { x: 0, y: 0, z: 0 };

export class Ride {
  constructor(game, micro) {
    this.g = game; this.m = micro;
    this.item = null; this.approach = null;
    this.speed = 0; this.yaw = 0; this.steer = 0; this.lean = 0; this.onWalk = false;
    this.trip = { dist: 0, t: 0, vmax: 0, road: 0, walk: 0 }; // this trip so far (test-mode proof lines)
  }
  get spec() { return this.item ? RIDE_SPEC[this.item.kind] : null; }

  // nearest parked rideable machine to the founder: { item, d } or null
  nearest() { const f = this.g.founder.cur; return this.m.nearest(f.x, f.z); }

  start(item) { this.approach = { item, t: 0 }; }

  // Fixed step while walking up to the machine: a camera-relative move override, as PlayerControl.entering does.
  approachStep(dt) {
    const a = this.approach, f = this.g.founder, it = a.item;
    a.t += dt;
    const dx = it.x - f.cur.x, dz = it.z - f.cur.z, d = Math.hypot(dx, dz);
    // its collider stops the founder ~0.5 m short, so arriving is "close enough or out of time"
    if (d < 0.8 || a.t > 0.8) { this.approach = null; if (!it.ridden && d < 2.8) this.mount(it); return null; }
    f.yaw = Math.atan2(dx, dz);
    const yaw = this.g.rig.yaw, fx = Math.sin(yaw), fz = Math.cos(yaw), rx = -fz, rz = fx;
    const wx = dx / d, wz = dz / d;
    return { x: wx * rx + wz * rz, y: wx * fx + wz * fz };
  }

  mount(it) {
    const g = this.g, f = g.founder;
    this.m.take(it);
    const gy = groundY(it.x, it.z, it.y + 2, 6) ?? it.y;
    f.teleport(it.x, gy, it.z, it.yaw); // the capsule takes the machine's spot (its collider is gone)
    this.item = it; this.yaw = it.yaw; this.speed = 0; this.steer = 0; this.lean = 0; this.trip = { dist: 0, t: 0, vmax: 0, road: 0, walk: 0 };
    f.ride = this;
    const sp = RIDE_SPEC[it.kind];
    if (sp.pose) f.avatar.playGesture(sp.pose);
    if (it.wasShare) g.events.emit('toast', 'UNLOCKED', '$3.49 + $0.39/min · billed to the burn rate');
    g.events.emit('rideStart', it);
  }

  // Off to whichever side has room (as exitCar); the machine stays parked where it stopped.
  dismount() {
    const g = this.g, f = g.founder, it = this.item;
    if (!it) return false;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), rx = -fz, rz = fx;
    for (const side of [-1, 1]) {
      const px = f.cur.x + rx * side * 0.85, pz = f.cur.z + rz * side * 0.85;
      if (rayToi(f.cur.x, f.cur.y + 0.9, f.cur.z, rx * side, 0, rz * side, 1.2, PROBE, f.collider) >= 0) continue;
      const gy = groundY(px, pz, f.cur.y + 2, 4);
      if (gy === null) continue;
      this.release();
      f.teleport(px, gy, pz, this.yaw);
      this.m.park(it);
      g.events.emit('rideEnd', it);
      return true;
    }
    g.events.emit('toast', 'No room to get off');
    return false;
  }

  // Thrown off (a car strike, or riding into something fast): the machine falls over where it is.
  bail() {
    const it = this.item;
    if (!it) return;
    this.release();
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    this.m.park(it, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(fx, 0, fz), Math.random() < 0.5 ? 1.45 : -1.45));
    this.g.events.emit('rideEnd', it);
  }

  release() {
    const f = this.g.founder;
    f.ride = null;
    if (this.spec.pose) f.avatar.playGesture(null, false);
    f.vel.set(0, 0);
    this.item = null; this.speed = 0; this.lean = 0;
  }

  // Fixed step, from Founder.fixedUpdate while riding.
  step(dt, f) {
    const g = this.g, sp = RIDE_SPEC[this.item.kind];
    const ctl = g.mode !== 'talk';
    const thr = ctl && (input.down('KeyW') || input.down('ArrowUp'));
    const brk = ctl && (input.down('KeyS') || input.down('ArrowDown'));
    const st = ctl ? (input.down('KeyA') || input.down('ArrowLeft') ? 1 : 0) - (input.down('KeyD') || input.down('ArrowRight') ? 1 : 0) : 0;
    // street rules: the carriageway is for riding; on the sidewalk it's walking pace
    this.onWalk = g.net.rowClearance(f.cur.x, f.cur.z) > 0.25;
    const vmax = this.onWalk ? sp.walkMax : sp.max;
    let v = this.speed;
    if (thr && v >= 0) v = Math.min(Math.max(v, vmax), v + sp.accel * dt);
    else if (brk) v = v > 0.05 ? Math.max(0, v - sp.brake * dt) : Math.max(-1.2, v - 2 * dt); // stopped: walk it back
    else { const drag = (0.3 + 0.012 * v * v) * dt; v = Math.abs(v) <= drag ? 0 : v - Math.sign(v) * drag; }
    if (v > vmax) v = Math.max(vmax, v - 3.5 * dt); // rolled up onto the sidewalk: ease down to walking pace
    // steering: tight at walking pace, wide at speed; at a standstill the rider shuffles it round
    const av = Math.abs(v);
    const rate = av < 0.4 ? 1.5 : Math.min(2.4, av / (sp.turnR + 0.06 * av * av));
    this.steer += (st - this.steer) * (1 - Math.exp(-10 * dt));
    this.yaw += this.steer * rate * dt * (v < -0.05 ? -1 : 1);
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), dir = v >= 0 ? 1 : -1;
    // the machine's front (or rear) wheel: stop at whatever is there, or come off if it was hit hard
    const half = this.m.tpl[this.item.kind].size.z / 2;
    const toi = av > 0.01 ? rayToi(f.cur.x, f.cur.y + 0.45, f.cur.z, fx * dir, 0, fz * dir, half + av * dt + 0.05, PROBE, f.collider) : -1;
    if (toi >= 0 && toi < half + av * dt) {
      if (av > sp.crash) return this.crash(f, fx * dir, fz * dir, av);
      v = 0;
    }
    this.speed = v;
    f.vy = f.grounded ? -1 : f.vy - 9.81 * dt;
    _desired.x = fx * v * dt; _desired.y = f.vy * dt; _desired.z = fz * v * dt;
    const m = f.moveBy(_desired, dt);
    // brushing a wall or car at an angle: the controller slides along it; keep only the speed actually made good
    const want = av * dt;
    if (want > 1e-4) {
      const made = (m.x * fx + m.z * fz) * dir;
      if (made < want * 0.5 && av > sp.crash) return this.crash(f, fx * dir, fz * dir, av);
      // head-on (most of the step lost): down to what was made; a glancing slide along a kerb or wall only scrubs
      if (made < want * 0.5) this.speed = dir * Math.max(0, made / dt);
      else if (made < want * 0.9) this.speed *= 0.985;
    }
    const tr = this.trip;
    tr.dist += Math.hypot(m.x, m.z); tr.t += dt; tr.vmax = Math.max(tr.vmax, Math.abs(this.speed));
    if (this.onWalk) tr.walk += dt; else tr.road += dt;
    f.yaw = this.yaw;
    f.vel.set(fx * this.speed, fz * this.speed); // people part for the rider as for someone walking (Peds.crowd)
  }

  crash(f, fx, fz, sp) {
    this.speed = 0;
    this.bail();
    // bounced back off whatever it was, a short tumble (the shared cartoon flight)
    f.react(new HitReaction({ vx: -fx * sp * 0.35, vy: 3.0, vz: -fz * sp * 0.35 }, 6, 0.6), Math.atan2(fx, fz));
    this.g.events.emit('rideCrash', sp);
  }

  // Per frame: prompts, the ridden machine following the (interpolated) rider, and the lean into turns.
  frame(dt) {
    const g = this.g, f = g.founder, hud = g.hud;
    if (this.item && (f.reacting || !f.enabled)) { this.bail(); return; } // struck off it, or put in a car by a test key
    if (this.item) {
      if (hud.promptT < 0.149) hud.prompt(`<b>F</b> Hop off${this.onWalk ? ' · sidewalk: walking pace' : ''}`);
      return;
    }
    if (g.player.car || g.player.entering || this.approach || g.mode !== 'foot' || f.reacting || hud.promptT >= 0.149) return;
    const n = this.nearest();
    if (!n) return;
    const c = g.player.nearestCar(3.0);
    if (!c || n.d < g.player.carDist(c)) hud.prompt(`<b>F</b> Ride the ${RIDE_SPEC[n.item.kind].name}`);
  }

  render(dt) {
    if (!this.item) return;
    const f = this.g.founder, av = Math.abs(this.speed);
    const want = -this.steer * Math.min(1, av / 6) * 0.32; // lean into the turn
    this.lean += (want - this.lean) * (1 - Math.exp(-6 * dt));
    const p = f.group.position;
    this.m.moveRidden(this.item, p.x, p.y, p.z, f.yaw, this.lean);
  }
}
