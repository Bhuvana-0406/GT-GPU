// Right-hand lane traffic in a ring around the player; physically live Rapier cars with a lane-following AI.
import * as THREE from 'three';
import { Vehicle } from '../entities/vehicle.js';
import { TUNE } from '../core/config.js';
import { angDiff, clamp } from '../utils/math.js';

const PAINTS = [0xE84A5F, 0x5B8DEF, 0xF2C14E, 0x2EC4B6, 0xF7F3E8, 0x9B6BFF, 0x3A3A55, 0xFF8FA3, 0x7FD1AE];
const KINDS = ['taxi', 'suv', 'van', 'taxi', 'suv', 'compact'];
const _p = {};
let nextPrio = 0; // per-car right-of-way rank for mutual blocks (lower goes first); fixed for the car's lifetime

// Distance of `o` ahead of `v` if it sits in v's obstacle cone (22 m ahead, 2 m either side of its heading), else -1.
function aheadIn(v, o) {
  const h = v.heading(), fx = Math.sin(h), fz = Math.cos(h);
  const dx = o.curP.x - v.curP.x, dz = o.curP.z - v.curP.z;
  const fwd = dx * fx + dz * fz, lat = Math.abs(dx * -fz + dz * fx);
  return fwd > 0 && fwd < 22 && lat < 2.0 ? fwd : -1;
}

export class LaneAI {
  constructor(net, e, dir, lane, s) { this.net = net; this.e = e; this.dir = dir; this.lane = lane; this.s = s; this.cruise = 9 + Math.random() * 3; this.blockT = 0; }
  // target point ahead along lane (switching edges at the end)
  target(ahead, out) {
    let { e, dir, lane, s } = this;
    let rem = s + ahead;
    let guard = 0;
    while (rem > e.len && guard++ < 3) {
      rem -= e.len;
      const node = dir > 0 ? e.to : e.from;
      if (!this.next || this.next.from !== e) {
        const nx = this.net.nextEdge(node, e);
        this.next = nx ? { from: e, ...nx } : null;
      }
      if (!this.next) { rem = e.len; break; }
      ({ e, dir } = this.next);
      lane = Math.min(lane, this.net.lanesFor(e, dir) - 1);
    }
    return this.net.lanePose(e, dir, Math.max(0, lane), Math.min(rem, e.len), out);
  }
  advance(dist) {
    this.s += dist;
    if (this.s > this.e.len) {
      const node = this.dir > 0 ? this.e.to : this.e.from;
      const nx = (this.next && this.next.from === this.e) ? this.next : this.net.nextEdge(node, this.e);
      this.next = null;
      if (!nx) { this.dir = -this.dir; this.s = 0; return; }
      this.s -= this.e.len;
      this.e = nx.e; this.dir = nx.dir;
      this.lane = Math.min(this.lane, this.net.lanesFor(this.e, this.dir) - 1);
    }
  }
}

export class Traffic {
  constructor(game, count = 14) {
    this.g = game; this.count = count; this.spawning = false; this.timer = 0;
  }

  async spawnOne(nearPos, minD = 40, maxD = TUNE.trafficRing, visibleOk = false) {
    const net = this.g.net;
    for (let tries = 0; tries < 40; tries++) {
      const sp = net.randomLaneSpot();
      if (!sp) continue;
      const pose = net.lanePose(sp.e, sp.dir, sp.lane, sp.s, {});
      const d = Math.hypot(pose.x - nearPos.x, pose.z - nearPos.z);
      if (d < minD || d > maxD) continue;
      if (!visibleOk && this.g.isVisible && this.g.isVisible(pose.x, pose.z) && d < 120) continue;
      if (this.g.vehicles.some((v) => Math.hypot(v.curP.x - pose.x, v.curP.z - pose.z) < 9)) continue;
      return this.spawnAt(sp, pose);
    }
    return null;
  }

  async spawnAt(sp, pose = this.g.net.lanePose(sp.e, sp.dir, sp.lane, sp.s, {}), kind) {
    kind = kind || KINDS[Math.floor(Math.random() * KINDS.length)];
    const v = await Vehicle.create(this.g.scene, kind, pose.x, pose.z, Math.atan2(pose.fx, pose.fz), { paint: PAINTS[Math.floor(Math.random() * PAINTS.length)], role: 'traffic' });
    v.ai = new LaneAI(this.g.net, sp.e, sp.dir, sp.lane, sp.s);
    v.prio = nextPrio++;
    this.g.vehicles.push(v);
    return v;
  }

  async fill(center, n = this.count) {
    const jobs = [];
    for (let i = 0; i < n; i++) jobs.push(this.spawnOne(center, 25, 160, true));
    await Promise.all(jobs);
  }

  // a few cars on the spawn street ahead of the hero view, both directions
  async fillHero(n, spawn) {
    const net = this.g.net;
    let e = n.e, s0 = n.s;
    const spots = [[1, 35], [-1, 90], [1, 70], [-1, 150], [-1, 210], [1, 120], [-1, 260]];
    for (const [d, ahead] of spots) {
      // walk forward along the street (following the straightest continuation)
      let ee = e, s = s0 + ahead;
      let guard = 0;
      while (s > ee.len && guard++ < 10) {
        s -= ee.len;
        const opts = (net.adj.get(ee.to) || []).filter((x) => x !== ee && x.name === ee.name && x.from === ee.to);
        if (!opts.length) break; ee = opts[0];
      }
      if (s > ee.len) continue;
      const dir = ee.oneway ? 1 : d;
      const sp = { e: ee, dir, lane: 0, s: dir > 0 ? s : ee.len - s };
      if (this.g.vehicles.some((v) => { const p = net.lanePose(sp.e, sp.dir, 0, sp.s, {}); return Math.hypot(v.curP.x - p.x, v.curP.z - p.z) < 10; })) continue;
      await this.spawnAt(sp);
    }
  }

  async spawnAhead(center) {
    const g = this.g, net = g.net, cam = g.camera;
    const fx = -cam.matrixWorld.elements[8], fz = -cam.matrixWorld.elements[10];
    const l = Math.hypot(fx, fz) || 1;
    for (const d of [92 + Math.random() * 18, 110, 85]) {
      const x = center.x + (fx / l) * d, z = center.z + (fz / l) * d;
      const n = net.nearestEdge(x, z, 25);
      if (!n || n.e.len < 20) continue;
      // oncoming direction (toward the camera) when the street allows it
      const toward = -((fx / l) * n.dx + (fz / l) * n.dz) >= 0 ? 1 : -1;
      const dir = n.e.oneway ? 1 : toward;
      const s = dir > 0 ? n.s : n.e.len - n.s;
      const sp = { e: n.e, dir, lane: Math.floor(Math.random() * net.lanesFor(n.e, dir)), s };
      const pose = net.lanePose(sp.e, sp.dir, sp.lane, sp.s, {});
      if (g.vehicles.some((v) => Math.hypot(v.curP.x - pose.x, v.curP.z - pose.z) < 12)) continue;
      return this.spawnAt(sp, pose);
    }
    return this.spawnOne(center, 60, TUNE.trafficRing - 20);
  }

  // per fixed step
  drive(v, dt, vehicles, founderPos) {
    const ai = v.ai;
    if (!ai) return;
    const p = v.curP;
    const speed = v.speed;
    // project progress by distance actually travelled along lane
    ai.advance(Math.max(0, speed) * dt);
    // re-sync if drifted far from our lane pose
    const here = ai.net.lanePose(ai.e, ai.dir, ai.lane, Math.min(ai.s, ai.e.len), _p);
    if (Math.hypot(here.x - p.x, here.z - p.z) > 12) {
      const n = ai.net.nearestEdge(p.x, p.z, 30);
      if (n) { ai.e = n.e; ai.dir = n.e.oneway ? 1 : (Math.sin(v.heading()) * n.dx + Math.cos(v.heading()) * n.dz >= 0 ? 1 : -1); ai.s = ai.dir > 0 ? n.s : n.e.len - n.s; ai.lane = 0; ai.next = null; }
    }
    const look = 5 + Math.abs(speed) * 0.55;
    const t = ai.target(look, _p);
    const want = Math.atan2(t.x - p.x, t.z - p.z);
    const err = angDiff(v.heading(), want);
    v.ctrl.steer = clamp(err * 1.8, -1, 1);
    // obstacle check ahead
    const h = v.heading(), fx = Math.sin(h), fz = Math.cos(h);
    let blockD = 1e9;
    ai.blocker = null; ai.blockBy = 'none';
    for (const o of vehicles) {
      if (o === v) continue;
      const fwd = aheadIn(v, o);
      if (fwd < 0 || fwd >= blockD) continue;
      // Right of way. Always yield to a car we follow (same direction). A crossing or oncoming car that ALSO has us
      // in its cone is a mutual block: without a rule both wait forever and the queues behind them freeze (measured:
      // 11-13 of ~21 traffic cars stalled > 15 s after 90 s, all rooted in crossing/head-on pairs at junctions), so
      // only the lower-priority car of the pair yields. A crossing car that doesn't see us is passing; we yield.
      const following = Math.cos(o.heading() - v.heading()) >= 0.5;
      if (!following && aheadIn(o, v) >= 0 && (v.prio ?? 0) < (o.prio ?? 0)) continue;
      blockD = fwd; ai.blocker = o; ai.blockBy = o.role;
    }
    const tram = this.g.tram;
    if (tram) {
      const dx = tram.curP.x - p.x, dz = tram.curP.z - p.z;
      const fwd = dx * fx + dz * fz, lat = Math.abs(dx * -fz + dz * fx);
      if (fwd > 0 && fwd < 26 && lat < 2.3 && fwd - 3 < blockD) { blockD = fwd - 3; ai.blocker = null; ai.blockBy = 'tram'; }
    }
    if (founderPos) {
      const dx = founderPos.x - p.x, dz = founderPos.z - p.z;
      const fwd = dx * fx + dz * fz, lat = Math.abs(dx * -fz + dz * fx);
      if (fwd > 0 && fwd < 14 && lat < 2.0 && fwd < blockD) { blockD = fwd; ai.blocker = null; ai.blockBy = 'founder'; }
    }
    const curve = Math.abs(err);
    let target = ai.cruise * (curve > 0.35 ? 0.55 : 1);
    if (blockD < 22) target = Math.min(target, Math.max(0, (blockD - 7) * 0.7));
    const dv = target - speed;
    v.ctrl.throttle = dv > 0.3 ? clamp(dv / 4, 0.15, 0.7) : 0;
    v.ctrl.brake = dv < -1 ? clamp(-dv / 5, 0.2, 1) : 0;
    v.ctrl.drift = false;
    ai.blockT = speed < 0.3 && blockD > 22 ? ai.blockT + dt : 0;
    // stall clock: time without progress for ANY reason (stuck leader, queued behind one, mutual block at a junction)
    ai.stallT = Math.abs(speed) < 0.3 ? (ai.stallT || 0) + dt : 0;
  }

  // recycle far cars (out of view) to the ring around the player
  async manage(dt, center) {
    this.timer -= dt;
    if (this.timer > 0 || this.spawning) return;
    this.timer = 0.5;
    const g = this.g;
    const traffic = g.vehicles.filter((v) => v.role === 'traffic');
    for (const v of traffic) {
      const d = Math.hypot(v.curP.x - center.x, v.curP.z - center.z);
      const flipped = new THREE.Vector3(0, 1, 0).applyQuaternion(v.curQ).y < 0.3;
      // recycle when far, stuck on geometry for 8 s, stalled for any reason for 20 s, or flipped — never in view
      const stuck = v.ai && (v.ai.blockT > 8 || (v.ai.stallT || 0) > 20);
      if ((d > TUNE.trafficRing || stuck || flipped) && !(g.isVisible && g.isVisible(v.curP.x, v.curP.z) && d < 150)) {
        v.dispose(g.scene);
        g.vehicles.splice(g.vehicles.indexOf(v), 1);
      }
    }
    const n = g.vehicles.filter((v) => v.role === 'traffic').length;
    // keep the street in front of the camera moving: top up when fewer than 4 cars are ahead within 160 m
    const cam = g.camera, fx = -cam.matrixWorld.elements[8], fz = -cam.matrixWorld.elements[10];
    const ahead = traffic.filter((v) => { const dx = v.curP.x - center.x, dz = v.curP.z - center.z, d = Math.hypot(dx, dz); return d < 100 && (dx * fx + dz * fz) / (d || 1) > 0.6; }).length;
    if (ahead < 5 && n < this.count + 6) {
      this.spawning = true;
      try { await this.spawnAhead(center); } finally { this.spawning = false; }
      return;
    }
    if (n < this.count) {
      this.spawning = true;
      this.flip = !this.flip;
      try {
        // every other respawn feeds the street in front of the camera (far, in haze) so the view stays lively
        if (this.flip) await this.spawnAhead(center); else await this.spawnOne(center, 60, TUNE.trafficRing - 20);
      } finally { this.spawning = false; }
    }
  }
}
