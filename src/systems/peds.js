// Sidewalk pedestrians on paths.json footways (skipping footways through buildings): Rocketbox avatars with
// real gravity via Rapier character controllers that ignore each other; progress advances by distance walked.
import * as THREE from 'three';
import { phys, G, groups, ALL, groundY } from '../core/physics.js';
import { Avatar, emoteClip } from '../entities/avatar.js';
import { makeContactShadow } from '../entities/shadowblob.js';
import { TUNE } from '../core/config.js';
import { angDiff } from '../utils/math.js';
import { HitReaction, launchVelocity } from '../entities/hitreaction.js';
import { FootGraph } from '../world/footgraph.js';
import { findPedPath } from '../world/pednav.js';

export { FootGraph };

// Street crowd bodies: 11 Rocketbox avatars (5 women, 6 men) from the asset pack, plus a clothing recolour per person
// (crowdTint), so repeats don't read as the same person. Not the founder's body (male-adult-06) or the mission cast's
// (missions.js CAST: business-male-01, male-adult-04, male-adult-07, business-female-01, female-adult-03), so story
// characters keep looks of their own, and no uniforms (police, security, military, fire, pilot, medical) that would
// read as characters too. The crowd used to cycle five bodies. Eleven is what the texture budget allows: each body
// brings 2-4 textures and the self-test caps the scene at 60 (measured: the rest of the scene uses 28, these 11
// bodies 28; 24 bodies took it to 90).
export const PED_TYPES = [
  'female-adult-04', 'female-adult-12', 'female-adult-13', 'business-female-03', 'sports-female-02',
  'male-adult-12', 'male-adult-13', 'male-adult-15', 'business-male-05', 'delivery-male-01', 'sports-male-03',
];
// A clothing colour for three in four people: any saturated non-skin clothing pixel is recoloured (Avatar tint, a
// shader uniform: no extra textures or draws). Lime/yellow-green is the founder's hoodie, so it's never used.
const CROWD_HUES = [0.0, 0.04, 0.09, 0.55, 0.6, 0.66, 0.72, 0.8, 0.88, 0.95];
function crowdTint() {
  if (Math.random() < 0.25) return null;
  const h = CROWD_HUES[Math.floor(Math.random() * CROWD_HUES.length)];
  return { from: 0.5, width: 0.5, to: new THREE.Color().setHSL(h, 0.6, 0.45).getHex(), sat: 0.45 + Math.random() * 0.3, gain: 1.0 };
}
const IDLES = { f: 'f-idle-neutral-02', m: 'm-idle-neutral-02' };
const sexOf = (type) => (type.includes('female') ? 'f' : 'm');
const LOITER_IDLES = ['m-cell-phone-talk-01', 'f-gestic-talk-neutral-01', 'f-idle-neutral-02', 'm-gestic-listen-neutral-01', 'f-gestic-talk-relaxed-01', 'm-idle-neutral-02'];

// Downloads (and retargets) bodies four at a time instead of one after another.
async function preloadBodies(types, n = 4) {
  const queue = [...new Set(types)];
  await Promise.all(Array.from({ length: n }, async () => {
    while (queue.length) { const t = queue.shift(); try { await Avatar.preload(t); } catch (e) { console.warn('ped body', t, e); } }
  }));
}

/**
 * Deals crowd bodies like a shuffled deck: every type once before any repeats, reshuffled each round, and never one
 * already in `avoid` (bodies standing nearby) when another is left, so neighbours don't share a face.
 */
class TypeDeck {
  constructor(types) { this.types = types; this.deck = []; }
  next(avoid = new Set(), sex = null) {
    if (!this.deck.length) {
      this.deck = [...this.types];
      for (let i = this.deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [this.deck[i], this.deck[j]] = [this.deck[j], this.deck[i]]; }
    }
    let k = this.deck.findIndex((t) => !avoid.has(t) && (!sex || sexOf(t) === sex));
    if (k < 0) k = this.deck.findIndex((t) => !sex || sexOf(t) === sex);
    if (k < 0) { this.deck = []; return this.next(avoid, sex); }
    return this.deck.splice(k, 1)[0];
  }
}
// Capsule 1.8 m tall. Radius 0.3 matches the avatars' shoulders (it was 0.2: people visibly walked through each
// other and the founder while their capsules never touched).
const RADIUS = 0.3, HALF = 0.6, OFF = 0.02;

const _t = {};
export class Ped {
  static async create(scene, type, edge, s, dir) {
    const p = new Ped();
    p.type = type;
    const tint = crowdTint();
    p.look = `${type}:${tint ? tint.to : 'own'}`; // body + clothing colour: what a player reads as "someone else"
    p.avatar = await Avatar.create(type, { castShadow: false, tint });
    p.sex = sexOf(type);
    await p.avatar.setIdle(IDLES[p.sex]);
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
      // as the founder's: with Rapier's default 30 deg slide angle, the capsule's rounded foot meeting a 0.16 m kerb
      // edge (a ~62 deg contact) slid back off it every step instead of stepping up, so people walking off a crossing
      // stood pressed against the kerb (measured: 37 s at 0.22 m/s against a 0.16 m kerb, never climbing it)
      this.kcc.setMinSlopeSlideAngle((60 * Math.PI) / 180);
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
    const l = Math.hypot(this.push.x, this.push.z);
    if (l > 4) { this.push.x *= 4 / l; this.push.z *= 4 / l; } // a hard shove, not a launch
  }

  /**
   * Bumped into by someone on foot: one stagger, not a slide. A single push of `strength` m/s along (dx, dz) that
   * dies away over ~0.2 s (one stumble step, strength x 0.2 m), the upper body leaning with the hit and springing back, then they stop for a
   * beat and look at whoever bumped them (from x, z) — sometimes with an annoyed gesture — and carry on.
   * quiet: a light brush between two pedestrians (no pause, no look). Ignored within 0.8 s of the last bump.
   * Returns whether the bump landed.
   */
  bump(dx, dz, strength, fromX, fromZ, quiet = false) {
    const now = performance.now() / 1000;
    if (this.reacting || now - (this.bumpAt || -9) < 0.8) return false;
    this.bumpAt = now;
    this.push = { x: dx * strength, z: dz * strength };
    // lean: the hit direction in body axes (forward = +pitch, the avatar's right = +roll)
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    this.lean = { t: 0, pitch: (dx * fx + dz * fz) * 0.22 * Math.min(1.6, strength), roll: (dx * -fz + dz * fx) * 0.22 * Math.min(1.6, strength) };
    if (quiet) return true;
    this.restYaw ??= this.yaw;
    this.lookAt = { x: fromX, z: fromZ };
    const annoyed = Math.random() < 0.45;
    this.pauseT = annoyed ? 1.7 : 0.7;
    if (annoyed) this.avatar.emote(emoteClip('annoyed', this.sex), 1.5);
    return true;
  }

  /**
   * A car about to pass through where they stand (Peds.hitCheck near-miss), so they get out of its way on their feet:
   * one quick sidestep of `dist` m along (dx, dz) with a small hop (0.12 m, visual), or, with dist 0, a flinch where
   * they stand. Either way they then stand for a beat facing the car (from x, z) with a nervous gesture. Nobody
   * leaves the ground: the airborne HitReaction is for people a car actually strikes.
   */
  dodge(dx, dz, dist, fromX, fromZ) {
    if (this.reacting) return false;
    this.dodges = (this.dodges || 0) + 1;
    // the push dies away with a 0.2 s time constant: total displacement = initial speed x 0.2
    if (dist > 0) { this.push = { x: (dx * dist) / 0.2, z: (dz * dist) / 0.2 }; this.hop = { t: 0 }; }
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), bx = this.cur.x - fromX, bz = this.cur.z - fromZ, bl = Math.hypot(bx, bz) || 1;
    // lean away from the car (startled), springing back as after a bump
    this.lean = { t: 0, pitch: ((bx * fx + bz * fz) / bl) * 0.3, roll: ((bx * -fz + bz * fx) / bl) * 0.3 };
    this.restYaw ??= this.yaw;
    this.lookAt = { x: fromX, z: fromZ };
    this.pauseT = dist > 0 ? 1.9 : 1.5;
    this.avatar.emote(emoteClip('nervous', this.sex), this.pauseT + 0.3);
    return true;
  }

  // Cartoon hit reaction (see HitReaction): launched by a car, or diving clear of one.
  react(hr, yaw) {
    if (this.reacting) return;
    this.reacting = hr; this.yaw = yaw; this.push = null;
    this.reactions = (this.reactions || 0) + 1;
  }

  // Advances a running hit reaction; true while it owns this person's motion. net: for the building splat test.
  // Back on their feet: a recovery gesture (dusting off, shaking it out, rolling the head) while they stand a beat.
  stepReaction(dt, net) {
    const r = this.reacting;
    if (!r) return false;
    const t = this.body.translation();
    const pos = { x: t.x, y: t.y - HALF - RADIUS - OFF, z: t.z };
    this.yaw += r.step(dt, pos, (x, z, y) => groundY(x, z, y + 3, 40), (x, z) => net.insideBuilding(x, z, 0.2));
    this.body.setNextKinematicTranslation({ x: pos.x, y: pos.y + HALF + RADIUS + OFF, z: pos.z });
    this.prev.copy(this.cur); this.cur.set(pos.x, pos.y, pos.z);
    if (r.done) {
      this.reacting = null; this.vy = 0; this.rejoin = true;
      this.gotUp = r.kind || 'shove';
      this.pauseT = 2.2; this.lookAt = null;
      this.avatar.emote(emoteClip(r.kind === 'car' ? 'recover' : 'annoyed', this.sex), 2.2);
    }
    // not walking, not grounded: the self-test's sole and stride monitors skip people mid-reaction
    this.grounded = false; this.planar = 0;
    return true;
  }

  fixedUpdate(dt, graph, filter, net) {
    if (this.stepReaction(dt, net)) return;
    // back on their feet after a hit: walk to the nearest sidewalk and carry on from there. They used to resume
    // their old path from wherever they landed (often 30-50 m away, in a junction), and a loiterer stood in the road
    // for good.
    if (this.rejoin) {
      this.rejoin = false;
      const n = graph.nearest(this.cur.x, this.cur.z);
      if (n) { this.edge = n.e; this.s = n.s; this.dir = Math.random() < 0.5 ? 1 : -1; this.loiter = false; }
    }
    const e = this.edge;
    // current shove displacement this step, then decay it
    let px = 0, pz = 0;
    if (this.push) {
      px = this.push.x * dt; pz = this.push.z * dt;
      const k = Math.exp(-dt / 0.2); // a stumble step: most of it in the first 0.2 s
      this.push.x *= k; this.push.z *= k;
      if (Math.hypot(this.push.x, this.push.z) < 0.05) this.push = null;
    }
    if (this.lean) { this.lean.t += dt; if (this.lean.t > 0.8) this.lean = null; }
    if (this.hop && (this.hop.t += dt) > 0.3) this.hop = null;
    // after a bump: stand for a beat, turned toward whoever did it (loiterers then turn back to what they were doing)
    let paused = false;
    if (this.pauseT > 0) {
      this.pauseT -= dt; paused = true;
      if (this.lookAt) this.yaw += Math.max(-5 * dt, Math.min(5 * dt, angDiff(this.yaw, Math.atan2(this.lookAt.x - this.cur.x, this.lookAt.z - this.cur.z))));
    } else if (this.loiter && this.restYaw !== undefined) {
      const d = angDiff(this.yaw, this.restYaw);
      this.yaw += Math.max(-2 * dt, Math.min(2 * dt, d));
      if (Math.abs(d) < 0.02) this.restYaw = undefined;
    }
    if (this.loiter || paused) {
      const t = this.body.translation();
      this.vy = this.grounded ? -1 : this.vy - 9.81 * dt;
      this.kcc.computeColliderMovement(this.collider, { x: px, y: this.vy * dt, z: pz }, undefined, filter);
      const m = this.kcc.computedMovement(); this.grounded = this.kcc.computedGrounded();
      this.body.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z });
      this.prev.copy(this.cur); this.cur.set(t.x + m.x, t.y + m.y - HALF - RADIUS - OFF, t.z + m.z); this.planar = 0;
      if (this.hop) this.grounded = false; // feet off the ground for the hop: the self-test's sole check skips them
      return;
    }
    const t = this.body.translation();
    // A Yuka NavMesh walker (Peds.navTo) heads for the next corner of its path instead of following the walk graph,
    // and stands still at the end. Everyone else stays on the FootGraph.
    const nav = this.nav;
    let target;
    if (nav) {
      let w = nav.pts[nav.i];
      while (nav.i < nav.pts.length - 1 && Math.hypot(w.x - t.x, w.z - t.z) < 0.6) w = nav.pts[++nav.i];
      nav.t += dt;
      if (nav.i === nav.pts.length - 1 && Math.hypot(w.x - t.x, w.z - t.z) < 0.5) {
        nav.done = true; this.nav = null; this.lastNav = nav; this.loiter = true; this.planar = 0; this.prev.copy(this.cur);
        return;
      }
      // The mesh knows streets, crossings and buildings, not street furniture or a terrain step over the 0.35 m a
      // person can step up. Progress is judged per 1 s window (distance left must drop 0.3 m), not against the best
      // ever: a walker knocked flying by a car (measured: thrown 16 m) is making progress again as soon as it walks
      // back. No progress for 2 s: sidestep round it (the same sidestep people use to pass each other), alternating
      // sides. None for 12 s: give up and rejoin the walk graph.
      const rem = Math.hypot(w.x - t.x, w.z - t.z) + nav.tail[nav.i];
      nav.win += dt;
      if (nav.win >= 1) {
        nav.noProg = rem > nav.winRem - 0.3 ? nav.noProg + nav.win : 0;
        nav.winRem = rem; nav.win = 0;
      }
      if (nav.noProg >= 2 && !(this.avoidT > 0)) { nav.side = -(nav.side || -1); this.avoidSide = nav.side; this.avoidT = 1.5; nav.sidesteps++; }
      if (nav.noProg >= 12) { nav.failed = true; this.nav = null; this.lastNav = nav; this.rejoin = true; return; }
      target = w;
    } else target = graph.sample(e, this.s + this.dir * 1.2, _t);
    let dx = target.x - t.x, dz = target.z - t.z, d = Math.hypot(dx, dz) || 1;
    // sidestep to pass someone ahead (see Peds.avoid): aim off the path to that side, eased in and out
    this.avoidOff = (this.avoidOff || 0) + Math.max(-1.6 * dt, Math.min(1.6 * dt, (this.avoidT > 0 ? this.avoidSide * 0.8 : 0) - (this.avoidOff || 0)));
    if (this.avoidT > 0) this.avoidT -= dt;
    if (Math.abs(this.avoidOff) > 0.01) { const rx = -dz / d, rz = dx / d; dx += rx * this.avoidOff; dz += rz * this.avoidOff; d = Math.hypot(dx, dz) || 1; }
    const want = Math.atan2(dx, dz);
    this.yaw += Math.max(-6 * dt, Math.min(6 * dt, angDiff(this.yaw, want)));
    const sp = this.speed * (this.avoidT > 0 ? 0.85 : 1);
    const mx = Math.sin(this.yaw) * sp * dt + px, mz = Math.cos(this.yaw) * sp * dt + pz;
    this.vy = this.grounded ? -1 : this.vy - 9.81 * dt;
    // Kerb step-up. Rapier's autostep doesn't climb at walking pace: in an isolated Rapier test with the game's kerb
    // geometry, a capsule at 0.9-1.1 m/s never got up a 0.15 m kerb with this controller's or the founder's
    // settings, while at 3.6 m/s it always did, so people walking off a crossing stood pressed against the kerb.
    // Pressed on a near-vertical face last step and the ground 0.5 m toward it is a step a person takes
    // (0.05-0.35 m up): lift over it in this move. Measured in the same test: climbs at every walking speed
    // from straight on to 60 deg off the kerb line.
    let lift = 0;
    if (this.kerbPress && this.grounded) {
      const ahead = groundY(t.x + this.kerbPress.x * 0.5, t.z + this.kerbPress.z * 0.5, this.cur.y + 1, 2);
      if (ahead !== null && ahead - this.cur.y > 0.05 && ahead - this.cur.y <= 0.35) lift = ahead - this.cur.y + 0.03;
    }
    this.kcc.computeColliderMovement(this.collider, { x: mx, y: lift || this.vy * dt, z: mz }, undefined, filter);
    const m = this.kcc.computedMovement();
    this.grounded = this.kcc.computedGrounded();
    if (lift) this.vy = 0;
    // a near-vertical face touched this step (not the ground under the feet): the direction toward it, oriented
    // with the walk, for next step's kerb test
    this.kerbPress = null;
    for (let i = 0; i < this.kcc.numComputedCollisions(); i++) {
      const c = this.kcc.computedCollision(i);
      if (!c || !c.collider || Math.abs(c.normal1.y) >= 0.9) continue;
      let nx = c.normal1.x, nz = c.normal1.z; const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
      if (nx * mx + nz * mz < 0) { nx = -nx; nz = -nz; }
      this.kerbPress = { x: nx, z: nz };
    }
    this.body.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z });
    this.prev.copy(this.cur);
    this.cur.set(t.x + m.x, t.y + m.y - HALF - RADIUS - OFF, t.z + m.z);
    const walked = Math.hypot(m.x, m.z);
    // legs follow their own walking, not a stagger (a push sideways is a stumble, not steps)
    this.planar = Math.max(0, m.x * Math.sin(this.yaw) + m.z * Math.cos(this.yaw) - px * Math.sin(this.yaw) - pz * Math.cos(this.yaw)) / dt;
    if (nav) {
      // no walk-graph progress for a NavMesh walker; time spent stuck and what it is touching (collision-group
      // bits: STATIC 1, CAR 4, PROP 32, WALK 64) are kept for telemetry
      nav.walked += walked;
      nav.stuckT = walked < sp * dt * 0.25 ? nav.stuckT + dt : 0;
      nav.hit = 0;
      for (let i = 0; i < this.kcc.numComputedCollisions(); i++) { const c = this.kcc.computedCollision(i); if (c && c.collider) nav.hit |= c.collider.collisionGroups() >>> 16; }
      return;
    }
    // progress by distance actually walked along the path direction
    const along = (m.x * dx + m.z * dz) / d;
    this.s += this.dir * Math.max(0, along);
    if (walked < sp * dt * 0.25) this.blockT += dt; else this.blockT = 0;
    // blocked: turn round — except on a crossing, where the blocker is a car in the road: wait for it (up to 5 s)
    // instead of dithering back and forth in the middle of the junction
    if (this.blockT > (e.crossing ? 5 : 0.6)) { this.dir = -this.dir; this.blockT = 0; }
    // how long they've been well away from their path (knocked off it and can't get back): recycled out of view
    const on = graph.sample(e, this.s, _t);
    this.lostT = Math.hypot(on.x - this.cur.x, on.z - this.cur.z) > 3 ? (this.lostT || 0) + dt : 0;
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
    // hit reaction pose (HitReaction.pitch): tumbling, lying flat, getting up
    const pitch = r ? r.pitch() : 0;
    // pitch only the body: the contact shadow (also in the group) must stay flat on the ground
    this.group.rotation.y = this.yaw;
    this.avatar.root.rotation.x = pitch;
    if (r) { this.avatar.root.rotation.z = 0; this.avatar.updateLoco(0, dt); return; }
    // feet follow the surface under the body centre when the capsule rests on a kerb edge (visual only)
    if (this.grounded) {
      const gy = groundY(this.group.position.x, this.group.position.z, this.group.position.y + 1, 2);
      if (gy !== null && Math.abs(gy - this.group.position.y) < 0.2) { this.visY = this.visY === undefined ? gy : this.visY + (gy - this.visY) * Math.min(1, dt * 30); this.group.position.y = this.visY; }
    }
    this.group.rotation.y = this.yaw;
    // stagger lean: in over 0.1 s, springs back over ~0.5 s
    if (this.lean) {
      const L = this.lean, e = L.t < 0.1 ? L.t / 0.1 : Math.exp(-(L.t - 0.1) / 0.18);
      this.avatar.root.rotation.x = L.pitch * e; this.avatar.root.rotation.z = L.roll * e;
    } else this.avatar.root.rotation.z = 0;
    if (this.hop) this.group.position.y += 0.12 * Math.sin(Math.PI * Math.min(1, this.hop.t / 0.3));
    this.avatar.tickGesture(dt);
    this.avatar.updateLoco(this.planar || 0, dt);
  }
  setActive(on) { this.group.visible = on; this.collider.setEnabled(on); }
}

export class Peds {
  constructor(game, graph, count = 16) {
    this.g = game; this.graph = graph; this.count = count; this.list = [];
    this.deck = new TypeDeck(PED_TYPES);
    // WALK sidewalks support soles. Not PLAYER or PED: contact between people is soft (see crowd), so nobody stops dead against anybody.
    this.filter = groups(ALL, G.STATIC | G.WALK | G.BOUNDARY | G.CAR | G.PROP);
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
      if (this.g.net.rowClearance(p.x, p.z) < 0.3) continue; // never place anyone on a carriageway
      if (avoidVisible && this.g.traffic.seen(p.x, p.z)) continue;
      if (avoidVisible && this.g.isVisible(p.x, p.z) && d < 70) continue;
      return { e, s };
    }
    return null;
  }
  async fill(center, fwd) {
    // deal every body first and download their templates four at a time (1-2.6 MB each), then place people; half
    // of them near the spawn sidewalk
    const types = Array.from({ length: this.count }, () => this.deck.next());
    await preloadBodies([...types, ...this.loiterTypes()]);
    for (let i = 0; i < this.count; i++) {
      const hero = i < 12 && fwd;
      const sp = this.pickSpot(center, hero ? 7 : 4, hero ? 55 : TUNE.pedRing, false, hero ? fwd : null);
      if (!sp) continue;
      try {
        // hero walkers mostly head away from the camera; a few loiter at storefronts
        let dir = Math.random() < 0.5 ? 1 : -1;
        if (hero) { const a = this.graph.sample(sp.e, sp.s, {}), b = this.graph.sample(sp.e, sp.s + 1, {}); const away = (b.x - a.x) * fwd.x + (b.z - a.z) * fwd.z > 0; dir = (away ? 1 : -1) * (Math.random() < 0.8 ? 1 : -1); }
        const p = await Ped.create(this.g.scene, types[i], sp.e, sp.s, dir);
        if (hero && i % 3 === 2) { p.loiter = true; const a = this.graph.sample(sp.e, sp.s, {}); p.yaw = Math.atan2(center.x - a.x, center.z - a.z) + (Math.random() - 0.5); }
        if (!p.loiter) { const a = this.graph.sample(sp.e, sp.s, {}), b = this.graph.sample(sp.e, sp.s + dir, {}); p.yaw = Math.atan2(b.x - a.x, b.z - a.z); }
        this.list.push(p); if (window.__pedlog) console.log('ped', i, (performance.now() | 0));
      } catch (err) { console.warn('ped load', err); }
    }
  }
  // Storefront loiterers' idles (pairs chatting, someone on the phone) and the sex each idle is animated for; their
  // bodies come from the same deck, dealt once (fill preloads them with the walkers').
  loiterTypes() {
    if (!this._loiterTypes) this._loiterTypes = LOITER_IDLES.map((idle) => this.deck.next(new Set(), idle[0]));
    return this._loiterTypes;
  }
  // People hanging out in front of the spawn-street storefronts (pairs chatting, someone on the phone):
  // they stay put, so the poster frame has life before the player moves.
  async addLoiterers(spots) {
    const types = this.loiterTypes();
    for (let i = 0; i < spots.length; i++) {
      const sp = spots[i];
      try {
        const k = i % LOITER_IDLES.length;
        const p = await Ped.create(this.g.scene, types[k], null, 0, 1);
        await p.avatar.setIdle(LOITER_IDLES[k]);
        p.edge = this.graph.sidewalks[0]; p.loiter = true; p.place({ x: sp.x, z: sp.z }); p.yaw = sp.yaw;
        this.list.push(p);
      } catch (e) { console.warn('loiterer', e); }
    }
  }

  /**
   * A person recycled out of view comes back as someone else: a body not used by anyone within 40 m of where they
   * reappear (templates are already loaded: fill deals every type). Skipped if they walk into view while it builds.
   */
  async reskin(p, center) {
    if (p.reskinning) return;
    p.reskinning = true;
    const near = new Set(this.list.filter((q) => Math.hypot(q.cur.x - p.cur.x, q.cur.z - p.cur.z) < 40).map((q) => q.type));
    const type = this.deck.next(near);
    try {
      const tint = crowdTint();
      const av = await Avatar.create(type, { castShadow: false, tint });
      await av.setIdle(IDLES[sexOf(type)]);
      if (Math.hypot(p.cur.x - center.x, p.cur.z - center.z) < 50 && this.g.isVisible(p.cur.x, p.cur.z)) { av.dispose(); return; }
      p.group.remove(p.avatar.root); p.avatar.dispose();
      p.group.add(av.root); p.avatar = av; p.type = type; p.sex = sexOf(type); p.look = `${type}:${tint ? tint.to : 'own'}`;
    } catch (e) { console.warn('ped reskin', e); } finally { p.reskinning = false; }
  }

  // How varied the crowd looks: people, distinct bodies, distinct looks (body + clothing colour), and the same for
  // people within 50 m in view.
  variety(center) {
    const inView = this.list.filter((p) => p.group.visible && Math.hypot(p.cur.x - center.x, p.cur.z - center.z) < 50 && this.g.isVisible(p.cur.x, p.cur.z));
    const n = (list, k) => new Set(list.map((p) => p[k])).size;
    return { people: this.list.length, bodies: n(this.list, 'type'), looks: n(this.list, 'look'), inView: inView.length, inViewBodies: n(inView, 'type'), inViewLooks: n(inView, 'look') };
  }
  fixedUpdate(dt) { for (const p of this.list) if (p.group.visible) p.fixedUpdate(dt, this.graph, this.filter, this.g.net); }

  /**
   * Sends one person to (bx, bz) along a path on the Yuka pedestrian NavMesh (game.pedNav, see world/pednav.js).
   * They walk it corner to corner with the usual controller (gravity, kerbs, sidestepping people) and stand still at
   * the end. Returns the path ({ pts, len, ms }), or null when either end is off the mesh or they aren't connected.
   */
  navTo(p, bx, bz) {
    const nav = this.g.pedNav;
    if (!nav) return null;
    const t0 = performance.now();
    const pts = findPedPath(nav, p.cur.x, p.cur.z, bx, bz);
    if (!pts) return null;
    // tail[i]: path length from corner i to the end (for the no-progress test)
    const tail = new Array(pts.length).fill(0);
    for (let i = pts.length - 2; i >= 0; i--) tail[i] = tail[i + 1] + Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
    const len = tail[0];
    p.nav = { pts, tail, i: 1, len, ms: performance.now() - t0, t: 0, walked: 0, stuckT: 0, win: 0, winRem: len, noProg: 0, sidesteps: 0, done: false, failed: false };
    p.loiter = false; p.pauseT = 0; p.restYaw = undefined;
    return p.nav;
  }

  /**
   * People on foot sharing the sidewalk (fixed step). Capsules are kinematic — infinite mass — so physics contact
   * made everyone an immovable post (the founder stopped dead against a pedestrian; pedestrians walked through each
   * other). Instead, like people do:
   *  1. Walkers look ~2.5 m ahead and sidestep someone in their way (pass on the right, or the left if that person
   *     is already to their right), easing back onto their path after.
   *  2. Contact is a bump: one stagger (Ped.bump), a pause to look round at whoever did it, sometimes an annoyed
   *     gesture. Walking pace barely moves them, running a clear stumble, sprinting a hard one; only a dead-on
   *     sprint (> 5.5 m/s, straight at them) sits them down — a short fall backwards, no flip.
   *  3. Mission characters (Vance & co.) get nudged and walk back to their spot.
   * The founder brushes past, losing a little speed per bump. founder: on foot or null; npcs: visible mission cast.
   */
  crowd(dt, founder, npcs) {
    const R2 = 0.62; // two 0.3 m shoulders, plus a hair
    const people = this.list.filter((p) => p.group.visible && !p.reacting);
    const obstacles = founder && !founder.reacting ? people.concat([founder]) : people;
    // 1. sidestep ahead of contact
    for (const p of people) {
      if (p.loiter || p.pauseT > 0) continue;
      const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
      for (const o of obstacles) {
        if (o === p) continue;
        const dx = o.cur.x - p.cur.x, dz = o.cur.z - p.cur.z;
        if (Math.abs(dx) > 2.6 || Math.abs(dz) > 2.6) continue;
        const fwd = dx * fx + dz * fz, lat = dx * -fz + dz * fx; // lat > 0: to their right
        if (fwd < 0.3 || fwd > 2.5 || Math.abs(lat) > 0.8) continue;
        if (!(p.avoidT > 0)) p.avoidSide = lat > 0.15 ? -1 : 1; // keep right unless they're already on our right
        p.avoidT = 0.7;
        break;
      }
    }
    // 2. founder contact
    if (founder && !founder.reacting) {
      const fv = founder.vel, fs = Math.hypot(fv.x, fv.y);
      const hx = fs > 0.1 ? fv.x / fs : Math.sin(founder.yaw), hz = fs > 0.1 ? fv.y / fs : Math.cos(founder.yaw);
      for (const o of people.concat(npcs)) {
        const q = o.cur || o.pos;
        const dx = q.x - founder.cur.x, dz = q.z - founder.cur.z, d = Math.hypot(dx, dz) || 1e-3;
        // fires a little before shoulders meet (0.75 m), so the person is already stepping aside as they touch
        if (d > 0.75 || Math.abs(q.y - founder.cur.y) > 1.2) continue;
        if (o.talking || o.reacting) continue;
        // people part sideways when they bump: mostly out of the founder's line (the side they're already on), a
        // little away from them. Pushed straight ahead, they were just shoved along in front of the founder.
        const side = (dx * -hz + dz * hx) >= 0 ? 1 : -1;
        let ox = -hz * side * 0.95 + (dx / d) * 0.3, oz = hx * side * 0.95 + (dz / d) * 0.3;
        const ol = Math.hypot(ox, oz); ox /= ol; oz /= ol;
        const headOn = (dx * hx + dz * hz) / d;
        if (fs > 5.5 && headOn > 0.85 && o.react && o.bump) {
          // sprinted straight into: knocked onto their backside, a small hop backwards, up again in ~1.3 s
          o.react(new HitReaction({ vx: hx * 1.8, vy: 1.3, vz: hz * 1.8 }, 4, 0.5), Math.atan2(-hx, -hz));
          founder.vel.multiplyScalar(0.6);
        } else if (o.bump) {
          // one quick stumble step aside, enough to clear the founder's shoulder (0.65 m): walking ~0.45 m, running
          // ~0.6 m, sprinting ~0.65 m; the founder gives a little the other way and loses some pace, a shoulder-brush
          if (o.bump(ox, oz, Math.min(3.2, 1.8 + fs * 0.35), founder.cur.x, founder.cur.z)) {
            this.g.chatter?.react(o, 'bump');
            founder.vel.multiplyScalar(0.85);
            founder.vel.x += hz * side * 1.4; founder.vel.y += -hx * side * 1.4;
          }
        } else if (o.shove && !(o.bumpT > 0)) {
          o.shove(ox * Math.min(2.2, 1.0 + fs * 0.25), oz * Math.min(2.2, 1.0 + fs * 0.25)); // a mission character
          o.bumpT = 0.8;
          o.emote?.('annoyed', 1.5);
          this.g.chatter?.react(o, 'bump');
          founder.vel.multiplyScalar(0.8);
        }
      }
      for (const n of npcs) if (n.bumpT > 0) n.bumpT -= dt;
    }
    // pedestrians who still touch (a sidestep came too late): a light brush apart, no fuss
    for (let i = 0; i < people.length; i++) {
      const a = people[i];
      for (let j = i + 1; j < people.length; j++) {
        const b = people[j];
        const dx = b.cur.x - a.cur.x, dz = b.cur.z - a.cur.z;
        if (Math.abs(dx) > R2 || Math.abs(dz) > R2) continue;
        const d = Math.hypot(dx, dz);
        if (d > R2 || Math.abs(b.cur.y - a.cur.y) > 1.2) continue;
        const nx = d > 1e-3 ? dx / d : 1, nz = d > 1e-3 ? dz / d : 0;
        a.bump(-nx, -nz, 0.6, b.cur.x, b.cur.z, true);
        b.bump(nx, nz, 0.6, a.cur.x, a.cur.z, true);
      }
    }
  }
  /**
   * Cars vs people (fixed step). A car striking a person at >= 4 m/s launches them far into the distance (see
   * launchVelocity: backflip, spin, splat on walls, bounce, lie down, get up); slower contact nudges them aside.
   * Near-misses stay on the ground. Only someone actually in the car's path reacts: their body inside the car's swept
   * width along its current arc (the turn rate bends the path), and the car < 1.2 s from reaching them at > 5 m/s.
   * They roll once per approach: 55 % sidestep out of the path with a small hop (Ped.dodge), the rest flinch where
   * they stand (and get launched if the car keeps coming). People on the pavement beside a passing car are outside
   * its path and stay planted; before, anyone within 0.8 m of the car's side dived 4.5 m sideways through the air.
   * extra: mission characters (NPC.react / NPC.dodge), treated the same way.
   * onHit(vehicle, person, speed) lets feedback add sound and a small speed toll.
   */
  hitCheck(vehicles, onHit, dt, extra = []) {
    this.clock = (this.clock || 0) + dt;
    const st = this.stats ||= { launch: 0, dodge: 0, flinch: 0, log: [] };
    const note = (k, v, ped, sp, lat, hw) => { st[k]++; if (st.log.length < 40) st.log.push({ k, sp: +sp.toFixed(1), gap: +(Math.abs(lat) - hw).toFixed(2), pave: +this.g.net.rowClearance((ped.cur || ped.pos).x, (ped.cur || ped.pos).z).toFixed(2), me: v === this.g.player.car ? 1 : 0 }); };
    const people = extra.length ? this.list.concat(extra) : this.list;
    // back on their feet after a car launch (or a sprint knockdown): maybe a line about it
    for (const ped of people) if (ped.gotUp) { this.g.chatter?.react(ped, ped.gotUp === 'car' ? 'hit' : 'bump'); ped.gotUp = null; }
    for (const v of vehicles) {
      const sp = Math.abs(v.speed);
      if (sp < 0.5) continue;
      const p = v.curP, h = v.heading(), fx = Math.sin(h), fz = Math.cos(h);
      const hl = v.tpl.size.z / 2 + RADIUS, hw = v.tpl.size.x / 2 + RADIUS;
      const lv = v.body.linvel();
      // path curvature from the turn rate: a positive yaw rate bends the path to the car's left (see the derivation:
      // d(forward)/dt . right = -w), so at distance s ahead the path sits -(w / sp) s^2 / 2 to the right
      const bendK = v.speed > 0 ? v.body.angvel().y / sp : 0;
      for (const ped of people) {
        const q = ped.cur || ped.pos;
        if (ped.reacting || !ped.group.visible || ped.cannotReact) continue;
        const rx = q.x - p.x, rz = q.z - p.z;
        if (Math.abs(rx) > 14 || Math.abs(rz) > 14 || Math.abs(q.y - p.y) > 2) continue;
        const lon = rx * fx + rz * fz, lat = rx * -fz + rz * fx;
        // the car's travel direction (reversing cars hit with their rear)
        const ahead = lon * (v.speed >= 0 ? 1 : -1);
        if (Math.abs(lon) < hl && Math.abs(lat) < hw) {
          // the cable car's long flank brushes people off sideways (knock / shove) instead of launching them along it,
          // through its own body; only its ends strike
          if (sp >= 4 && !(v.isTram && ahead < hl - 1.2)) {
            const lvec = launchVelocity(lv.x, lv.z, sp);
            // face back toward the car, so the fall reads as being knocked backwards
            const hr = new HitReaction(lvec, lvec.spin, 1.6); hr.kind = 'car';
            ped.react(hr, Math.atan2(-lv.x, -lv.z));
            note('launch', v, ped, sp, lat, hw);
            onHit && onHit(v, ped, sp);
          } else if (ped.knock) ped.knock(lv, lat, fx, fz, sp); // the founder: knocked aside, never carried along
          else if (sp >= 1.5 && ped.shove) ped.shove(lv.x * 0.8, lv.z * 0.8);
        } else if (!ped.isPlayer && sp > 5 && ahead > hl && (ahead - hl) / sp < 1.2 && !(ped.braveUntil > this.clock)) {
          const latP = lat + (bendK * ahead * ahead) / 2; // offset from the car's path where it will pass them
          if (Math.abs(latP) >= hw - 0.1) continue; // beside the path, not in it (a kerb-lane car passing the pavement)
          ped.braveUntil = this.clock + 2.5; // one reaction per approach
          if (!ped.dodge) continue;
          const step = Math.random() < 0.55;
          // sidestep away from the path centre, just far enough to clear the car's side (0.6-1.8 m)
          const side = Math.abs(latP) > 0.05 ? Math.sign(latP) : Math.random() < 0.5 ? -1 : 1;
          const dist = step ? Math.max(0.6, Math.min(1.8, hw - Math.abs(latP) + 0.35)) : 0;
          if (ped.dodge(-fz * side, fx * side, dist, p.x, p.z)) {
            note(step ? 'dodge' : 'flinch', v, ped, sp, latP, hw);
            this.g.chatter?.react(ped, 'dodge');
          }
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
      if (p.reacting || p.nav) continue; // a NavMesh walker finishes its walk first
      if (d > TUNE.pedRing + 25 && !this.g.isVisible(p.cur.x, p.cur.z)) {
        const sp = this.pickSpot(center, 30, TUNE.pedRing, true);
        if (sp) { p.edge = sp.e; p.s = sp.s; p.place(); this.reskin(p, center); }
      } else if (p.lostT > 4 && !this.g.traffic.seen(p.cur.x, p.cur.z)) {
        // stuck off their path for 4 s (a wall between them and it): put them back on it while nobody's looking
        p.lostT = 0; p.place();
      }
    }
  }
}
