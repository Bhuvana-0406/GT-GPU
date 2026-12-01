// Sidewalk pedestrians on paths.json footways (skipping footways through buildings): Rocketbox avatars with
// real gravity via Rapier character controllers that ignore each other; progress advances by distance walked.
import * as THREE from 'three';
import { phys, G, groups, ALL, groundY } from '../core/physics.js';
import { Avatar } from '../entities/avatar.js';
import { makeContactShadow } from '../entities/shadowblob.js';
import { TUNE } from '../core/config.js';
import { angDiff } from '../utils/math.js';

export const PED_TYPES = ['female-adult-01', 'male-adult-02', 'business-female-02', 'male-adult-10', 'female-party-01'];
const IDLES = { f: 'f-idle-neutral-02', m: 'm-idle-neutral-02' };
// Capsule 1.8 m tall. Radius 0.3 matches the avatars' shoulders (it was 0.2: people visibly walked through each
// other and the founder while their capsules never touched).
const RADIUS = 0.3, HALF = 0.6, OFF = 0.02;

export class FootGraph {
  constructor(paths, net) {
    const nodes = Array.isArray(paths.nodes) ? new Map(paths.nodes) : new Map(Object.entries(paths.nodes));
    this.nodes = nodes; this.edges = []; this.adj = new Map();
    for (const e of paths.edges) {
      if (e.class !== 'footway' || !e.polyline || e.polyline.length < 2) continue;
      if (e.indoor || e.tunnel || e.layer || e.bridge) continue;
      if (e.footway !== 'sidewalk' && e.footway !== 'crossing') continue;
      const pts = e.polyline.map((p) => ({ x: p[0], z: p[2] }));
      // skip footways that pass through buildings
      let bad = false;
      for (let i = 0; i < pts.length - 1 && !bad; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2, mz = (pts[i].z + pts[i + 1].z) / 2;
        if (net.insideBuilding(mx, mz, 0.3) || net.insideBuilding(pts[i].x, pts[i].z, 0.3)) bad = true;
      }
      if (bad) continue;
      let L = 0; const cum = [0];
      for (let i = 1; i < pts.length; i++) { L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z); cum.push(L); }
      const edge = { from: e.from, to: e.to, pts, cum, len: L, crossing: e.footway === 'crossing' };
      if (L < 1) continue;
      this.edges.push(edge);
      for (const n of [e.from, e.to]) { if (!this.adj.has(n)) this.adj.set(n, []); this.adj.get(n).push(edge); }
    }
    // Streets tagged with sidewalks but without a mapped footway nearby get a kerbside walk line
    // (middle of the curbed sidewalk); its ends join the nearest footway node when one is close.
    const nodeList = [...this.adj.keys()].map((k) => ({ k, p: nodes.get(k) })).filter((n) => n.p);
    const nearNode = (x, z, r) => { let b = null, bd = r; for (const n of nodeList) { const d = Math.hypot(n.p[0] - x, n.p[2] - z); if (d < bd) { bd = d; b = n.k; } } return b; };
    for (const se of net.edges) {
      if (se.len < 20 || se.cls === 'service') continue;
      for (const side of [1, -1]) {
        const pts = [];
        const n = Math.max(2, Math.ceil(se.len / 6));
        let bad = 0;
        for (let k = 0; k <= n; k++) {
          const q = net.sample(se, (se.len * k) / n, {});
          const x = q.x - q.dz * side * (se.half + 1.9), z = q.z + q.dx * side * (se.half + 1.9);
          if (net.insideBuilding(x, z, 0.3)) bad++;
          pts.push({ x, z });
        }
        if (bad > 0) continue;
        const mid = pts[Math.floor(pts.length / 2)];
        if (this.edges.some((e) => !e.crossing && e.pts.some((p) => Math.hypot(p.x - mid.x, p.z - mid.z) < 3.5))) continue;
        let L = 0; const cum = [0];
        for (let i = 1; i < pts.length; i++) { L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z); cum.push(L); }
        const a = pts[0], b = pts[pts.length - 1];
        const from = nearNode(a.x, a.z, 8) || `kerb:${se.id}:${side}:a`, to = nearNode(b.x, b.z, 8) || `kerb:${se.id}:${side}:b`;
        const edge = { from, to, pts, cum, len: L, crossing: false, kerb: true };
        this.edges.push(edge);
        for (const nn of [from, to]) { if (!this.adj.has(nn)) this.adj.set(nn, []); this.adj.get(nn).push(edge); }
      }
    }
    this.sidewalks = this.edges.filter((e) => !e.crossing && e.len > 12);
  }
  sample(e, s, out) {
    s = Math.max(0, Math.min(e.len, s));
    let i = 1; while (i < e.cum.length - 1 && e.cum[i] < s) i++;
    const a = e.pts[i - 1], b = e.pts[i]; const seg = e.cum[i] - e.cum[i - 1] || 1; const t = (s - e.cum[i - 1]) / seg;
    out.x = a.x + (b.x - a.x) * t; out.z = a.z + (b.z - a.z) * t;
    return out;
  }
}

const _t = {};
export class Ped {
  static async create(scene, type, edge, s, dir) {
    const p = new Ped();
    p.avatar = await Avatar.create(type, { castShadow: false });
    await p.avatar.setIdle(type.startsWith('f') || type.includes('female') ? IDLES.f : IDLES.m);
    p.group = new THREE.Group();
    p.group.add(p.avatar.root, makeContactShadow(0.8, 0.8));
    scene.add(p.group);
    p.edge = edge; p.s = s; p.dir = dir; p.speed = 1.1 + Math.random() * 0.3; p.blockT = 0; p.yaw = 0; p.vy = 0;
    edge && p.place();
    return p;
  }
  place(at) {
    const pt = at || FootGraph.prototype.sample.call(null, this.edge, this.s, _t);
    const gy = groundY(pt.x, pt.z, 300) ?? 5;
    const R = phys.R;
    if (!this.body) {
      this.body = phys.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(pt.x, gy + HALF + RADIUS + OFF + 0.03, pt.z));
      // Not solid to car chassis: a kinematic capsule is infinite mass, so a car touching a person stopped dead.
      // Cars hitting people go through Peds.hitCheck (launch / dive) instead. People still avoid cars: their own
      // controller's query mask includes CAR.
      this.collider = phys.world.createCollider(R.ColliderDesc.capsule(HALF, RADIUS).setCollisionGroups(groups(G.PED, ALL & ~G.PED & ~G.CAR)), this.body);
      phys.owner.set(this.collider.handle, this);
      this.kcc = phys.world.createCharacterController(OFF);
      this.kcc.enableSnapToGround(0.4);
      this.kcc.enableAutostep(0.35, 0.2, false);
      this.kcc.setMaxSlopeClimbAngle(1.0);
    } else {
      this.body.setTranslation({ x: pt.x, y: gy + HALF + RADIUS + OFF + 0.03, z: pt.z }, true);
    }
    this.cur = new THREE.Vector3(pt.x, gy, pt.z); this.prev = this.cur.clone();
    this.vy = 0; this.blockT = 0;
  }
  // A bump from the founder: a push (m/s) that moves this person away and decays over ~0.4 s.
  shove(x, z) {
    this.push = this.push || { x: 0, z: 0 };
    this.push.x += x; this.push.z += z;
  }

  // Cartoon hit reaction: fly along (vx, vy, vz) m/s with a backflip spin, bounce once, lie down for `downT` s, get up.
  // Used for a car strike (launch) and for leaping clear of a car (dive). Kinematic, so no ragdoll physics to blow up.
  react(vx, vy, vz, spin, downT) {
    if (this.reacting) return;
    this.reacting = { vx, vy, vz, spin, downT, phase: 'air', t: 0, bounced: false, tumble: 0 };
    this.yaw = Math.atan2(-vx, -vz); // face back toward what hit you, so the fall reads as being knocked backwards
    this.push = null;
  }

  // Advances a running hit reaction; true while it owns this person's motion.
  stepReaction(dt) {
    const r = this.reacting;
    if (!r) return false;
    const t = this.body.translation(), feetY = t.y - HALF - RADIUS - OFF;
    r.t += dt;
    if (r.phase === 'air') {
      r.vy -= 9.81 * dt;
      let nx = t.x + r.vx * dt, nz = t.z + r.vz * dt, ny = feetY + r.vy * dt;
      r.tumble -= r.spin * dt;
      if (r.dive) r.tumble = Math.min(r.tumble, Math.PI / 2); // lean into the dive, no flip
      const gy = groundY(nx, nz, feetY + 2, 6);
      if (gy !== null && ny <= gy && r.vy < 0) {
        ny = gy;
        if (!r.bounced && r.vy < -3) { r.bounced = true; r.vy *= -0.35; r.vx *= 0.5; r.vz *= 0.5; } // one cartoon bounce
        else { r.phase = 'down'; r.t = 0; }
      }
      this.body.setNextKinematicTranslation({ x: nx, y: ny + HALF + RADIUS + OFF, z: nz });
      this.prev.copy(this.cur); this.cur.set(nx, ny, nz);
    } else {
      this.prev.copy(this.cur);
      if (r.phase === 'down' && r.t > r.downT) { r.phase = 'up'; r.t = 0; }
      if (r.phase === 'up' && r.t > 0.45) { this.reacting = null; this.vy = 0; }
    }
    // not walking, not grounded: the self-test's sole and stride monitors skip people mid-reaction
    this.grounded = false; this.planar = 0;
    return true;
  }

  fixedUpdate(dt, graph, filter) {
    if (this.stepReaction(dt)) return;
    const e = this.edge;
    // current shove displacement this step, then decay it
    let px = 0, pz = 0;
    if (this.push) {
      px = this.push.x * dt; pz = this.push.z * dt;
      const k = Math.exp(-dt / 0.15);
      this.push.x *= k; this.push.z *= k;
      if (Math.hypot(this.push.x, this.push.z) < 0.05) this.push = null;
    }
    if (this.loiter) {
      const t = this.body.translation();
      this.vy = this.grounded ? -1 : this.vy - 9.81 * dt;
      this.kcc.computeColliderMovement(this.collider, { x: px, y: this.vy * dt, z: pz }, undefined, filter);
      const m = this.kcc.computedMovement(); this.grounded = this.kcc.computedGrounded();
      this.body.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z });
      this.prev.copy(this.cur); this.cur.set(t.x + m.x, t.y + m.y - HALF - RADIUS - OFF, t.z + m.z); this.planar = 0;
      return;
    }
    const target = graph.sample(e, this.s + this.dir * 1.2, _t);
    const t = this.body.translation();
    const dx = target.x - t.x, dz = target.z - t.z, d = Math.hypot(dx, dz) || 1;
    const want = Math.atan2(dx, dz);
    this.yaw += Math.max(-6 * dt, Math.min(6 * dt, angDiff(this.yaw, want)));
    const sp = this.speed;
    const mx = Math.sin(this.yaw) * sp * dt + px, mz = Math.cos(this.yaw) * sp * dt + pz;
    this.vy = this.grounded ? -1 : this.vy - 9.81 * dt;
    this.kcc.computeColliderMovement(this.collider, { x: mx, y: this.vy * dt, z: mz }, undefined, filter);
    const m = this.kcc.computedMovement();
    this.grounded = this.kcc.computedGrounded();
    this.body.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z });
    this.prev.copy(this.cur);
    this.cur.set(t.x + m.x, t.y + m.y - HALF - RADIUS - OFF, t.z + m.z);
    const walked = Math.hypot(m.x, m.z);
    this.planar = walked / dt;
    // progress by distance actually walked along the path direction
    const along = (m.x * dx + m.z * dz) / d;
    this.s += this.dir * Math.max(0, along);
    if (walked < sp * dt * 0.25) this.blockT += dt; else this.blockT = 0;
    if (this.blockT > 0.6) { this.dir = -this.dir; this.blockT = 0; }
    if (this.s > e.len || this.s < 0) {
      const node = this.s > e.len ? e.to : e.from;
      const opts = (graph.adj.get(node) || []).filter((x) => x !== e);
      if (opts.length) {
        const n = opts[Math.floor(Math.random() * opts.length)];
        this.edge = n; this.dir = n.from === node ? 1 : -1; this.s = this.dir > 0 ? 0 : n.len;
      } else { this.dir = -this.dir; this.s = Math.max(0, Math.min(e.len, this.s)); }
    }
  }
  render(alpha, dt) {
    this.group.position.lerpVectors(this.prev, this.cur, alpha);
    const r = this.reacting;
    // hit reaction pose: tumble in the air, lie flat on the back while down, swing back upright when getting up
    const flat = r && r.dive ? Math.PI / 2 : -Math.PI / 2; // face-down after a dive, on the back after a launch
    const pitch = !r ? 0 : r.phase === 'air' ? r.tumble : r.phase === 'down' ? flat : flat * (1 - Math.min(1, r.t / 0.45));
    // pitch only the body: the contact shadow (also in the group) must stay flat on the ground
    this.group.rotation.y = this.yaw;
    this.avatar.root.rotation.x = pitch;
    if (r) { this.avatar.updateLoco(0, dt); return; }
    // feet follow the surface under the body centre when the capsule rests on a kerb edge (visual only)
    if (this.grounded) {
      const gy = groundY(this.group.position.x, this.group.position.z, this.group.position.y + 1, 2);
      if (gy !== null && Math.abs(gy - this.group.position.y) < 0.2) { this.visY = this.visY === undefined ? gy : this.visY + (gy - this.visY) * Math.min(1, dt * 30); this.group.position.y = this.visY; }
    }
    this.group.rotation.y = this.yaw;
    this.avatar.updateLoco(this.planar || 0, dt);
  }
  setActive(on) { this.group.visible = on; this.collider.setEnabled(on); }
}

export class Peds {
  constructor(game, graph, count = 16) {
    this.g = game; this.graph = graph; this.count = count; this.list = [];
    // WALK sidewalks support soles; CURB lips are car-only so peds can step kerb-to-road.
    this.filter = groups(ALL, G.STATIC | G.WALK | G.BOUNDARY | G.CAR | G.PLAYER | G.PROP);
    this.timer = 0;
  }
  pickSpot(center, minD, maxD, avoidVisible, fwd) {
    const sw = this.graph.sidewalks.filter((e) => {
      const a = e.pts[0];
      if (fwd) { const m = e.pts[Math.floor(e.pts.length / 2)]; const dx = m.x - center.x, dz = m.z - center.z, d = Math.hypot(dx, dz) || 1; if ((dx * fwd.x + dz * fwd.z) / d < 0.75) return false; }
      return Math.hypot(a.x - center.x, a.z - center.z) < maxD + e.len;
    });
    if (!sw.length) return null;
    for (let k = 0; k < 60; k++) {
      const e = sw[Math.floor(Math.random() * sw.length)];
      const s = Math.random() * e.len;
      const p = this.graph.sample(e, s, {});
      const d = Math.hypot(p.x - center.x, p.z - center.z);
      if (d < minD || d > maxD) continue;
      if (fwd && ((p.x - center.x) * fwd.x + (p.z - center.z) * fwd.z) / d < 0.8) continue;
      if (avoidVisible && this.g.isVisible(p.x, p.z) && d < 70) continue;
      return { e, s };
    }
    return null;
  }
  async fill(center, fwd) {
    // load avatar types one at a time (big files), then fill; half of them near the spawn sidewalk
    for (let i = 0; i < this.count; i++) {
      const hero = i < 12 && fwd;
      const sp = this.pickSpot(center, hero ? 7 : 4, hero ? 55 : TUNE.pedRing, false, hero ? fwd : null);
      if (!sp) continue;
      try {
        // hero walkers mostly head away from the camera; a few loiter at storefronts
        let dir = Math.random() < 0.5 ? 1 : -1;
        if (hero) { const a = this.graph.sample(sp.e, sp.s, {}), b = this.graph.sample(sp.e, sp.s + 1, {}); const away = (b.x - a.x) * fwd.x + (b.z - a.z) * fwd.z > 0; dir = (away ? 1 : -1) * (Math.random() < 0.8 ? 1 : -1); }
        const p = await Ped.create(this.g.scene, PED_TYPES[i % PED_TYPES.length], sp.e, sp.s, dir);
        if (hero && i % 3 === 2) { p.loiter = true; const a = this.graph.sample(sp.e, sp.s, {}); p.yaw = Math.atan2(center.x - a.x, center.z - a.z) + (Math.random() - 0.5); }
        if (!p.loiter) { const a = this.graph.sample(sp.e, sp.s, {}), b = this.graph.sample(sp.e, sp.s + dir, {}); p.yaw = Math.atan2(b.x - a.x, b.z - a.z); }
        this.list.push(p); if (window.__pedlog) console.log('ped', i, (performance.now() | 0));
      } catch (err) { console.warn('ped load', err); }
    }
  }
  // People hanging out in front of the spawn-street storefronts (pairs chatting, someone on the phone):
  // they stay put, so the poster frame has life before the player moves.
  async addLoiterers(spots) {
    const types = ['male-adult-02', 'female-adult-01', 'business-female-02', 'male-adult-10', 'female-party-01', 'male-adult-02'];
    const idles = ['m-cell-phone-talk-01', 'f-gestic-talk-neutral-01', 'f-idle-neutral-02', 'm-gestic-listen-neutral-01', 'f-gestic-talk-relaxed-01', 'm-idle-neutral-02'];
    for (let i = 0; i < spots.length; i++) {
      const sp = spots[i];
      try {
        const p = await Ped.create(this.g.scene, types[i % types.length], null, 0, 1);
        await p.avatar.setIdle(idles[i % idles.length]);
        p.edge = this.graph.sidewalks[0]; p.loiter = true; p.place({ x: sp.x, z: sp.z }); p.yaw = sp.yaw;
        this.list.push(p);
      } catch (e) { console.warn('loiterer', e); }
    }
  }
  fixedUpdate(dt) { for (const p of this.list) if (p.group.visible) p.fixedUpdate(dt, this.graph, this.filter); }

  /**
   * Cars vs people (fixed step). A car striking a person at >= 4 m/s launches them (cartoon arc along the car's
   * velocity, backflip, bounce, lie down, get up); slower contact nudges them aside. A person 2-10 m ahead in the path
   * of a car doing > 7 m/s dives sideways out of it. onHit(vehicle, ped, speed) lets feedback add sound and toll.
   */
  hitCheck(vehicles, onHit) {
    for (const v of vehicles) {
      const sp = Math.abs(v.speed);
      if (sp < 1.5) continue;
      const p = v.curP, h = v.heading(), fx = Math.sin(h), fz = Math.cos(h);
      const hl = v.tpl.size.z / 2 + RADIUS, hw = v.tpl.size.x / 2 + RADIUS;
      const lv = v.body.linvel();
      for (const ped of this.list) {
        if (ped.reacting || !ped.group.visible) continue;
        const rx = ped.cur.x - p.x, rz = ped.cur.z - p.z;
        if (Math.abs(rx) > 14 || Math.abs(rz) > 14 || Math.abs(ped.cur.y - p.y) > 2) continue;
        const lon = rx * fx + rz * fz, lat = rx * -fz + rz * fx;
        // the car's travel direction (reversing cars hit with their rear)
        const dirSign = v.speed >= 0 ? 1 : -1, ahead = lon * dirSign;
        if (Math.abs(lon) < hl && Math.abs(lat) < hw) {
          if (sp >= 4) {
            ped.react(lv.x * 0.85, 2.2 + sp * 0.22, lv.z * 0.85, 7 + sp * 0.3, 1.6);
            onHit && onHit(v, ped, sp);
          } else ped.shove(lv.x * 0.8, lv.z * 0.8);
        } else if (sp > 7 && ahead > hl && ahead < hl + 8 && Math.abs(lat) < hw + 0.8) {
          // leap clear, away from the car's centreline
          const side = lat >= 0 ? 1 : -1, dx = -fz * side * 4.5, dz = fx * side * 4.5;
          ped.react(dx, 3.0, dz, -3.2, 0.6);
          ped.reacting.dive = true;
          ped.yaw = Math.atan2(dx, dz); // a dive faces where it's going and lands face-down
        }
      }
    }
  }
  render(alpha, dt, center) {
    for (const p of this.list) {
      const d = Math.hypot(p.cur.x - center.x, p.cur.z - center.z);
      const show = d < 50;
      if (p.avatar.root.visible !== show) p.avatar.root.visible = show;
      if (show) p.render(alpha, dt); else { p.group.position.copy(p.cur); }
    }
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.4;
    // recycle far pedestrians into the ring around the player, out of view
    for (const p of this.list) {
      const d = Math.hypot(p.cur.x - center.x, p.cur.z - center.z);
      if (d > TUNE.pedRing + 25 && !this.g.isVisible(p.cur.x, p.cur.z)) {
        const sp = this.pickSpot(center, 30, TUNE.pedRing, true);
        if (sp) { p.edge = sp.e; p.s = sp.s; p.place(); }
      }
    }
  }
}
