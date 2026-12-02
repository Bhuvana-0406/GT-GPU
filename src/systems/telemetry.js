// Test-only telemetry (?test=1). Key 9 starts recording a row every 0.2 s; pressing 9 again flushes every row as
// ONE `TELEMETRY [...]` console.error line (the screenshot harness keeps only the first 10 console lines).
// Rows: heading vs street bearing, offset outside the carriageway edge, per-wheel contact/suspension, velocity and
// pursuit state. Logging only — it never touches tuning, assists or game state.
import { angDiff } from '../utils/math.js';
import { phys, groundY, rayToi, G } from '../core/physics.js';
import { pedRegionAt } from '../world/pednav.js';

const r2 = (v) => Math.round(v * 100) / 100;

export class Telemetry {
  constructor(game) {
    this.g = game; this.on = false; this.t = 0; this.acc = 0; this.rows = [];
  }

  toggle() {
    if (this.on) {
      console.error('TELEMETRY ' + JSON.stringify(this.rows));
      console.error('AUDIT ' + JSON.stringify(this.auditReport()));
      this.rows = [];
    }
    this.on = !this.on; this.t = 0; this.acc = 0;
    this.aud = {
      seen: new WeakSet(), spawns: 0, skySpawn: 0, maxDrop: 0, inView: 0,
      pairs: new Map(), crashes: 0, crashLog: [],
      sideN: 0, wrongSide: 0, againstOneway: 0, wrongLog: [], offN: 0, offRoad: 0, offLog: [],
      pedN: 0, pedRoadStill: 0, stillT: new WeakMap(), pedStuck: new Set(), pedStuckLog: [],
      fHits: 0, fHitLog: [], fWatch: null,
      // pursuit cornering: every cruiser sample and the player car's, with carriageway clearance (rowClearance, > 0.5
      // = centre on the pavement; > -1.0 = the car's side over the kerb line, a ~2 m wide car), and the same restricted to the junction boxes they pass through (within 30 m of a
      // degree-3+ node); deepest clearance; time in sight, closest approach
      pur: { n: 0, pave: 0, kerb: 0, maxRc: -9, jn: 0, jPave: 0, jKerb: 0, jMaxRc: -9, log: [] }, ply: { n: 0, pave: 0, kerb: 0, maxRc: -9, jn: 0, jPave: 0, jKerb: 0, jMaxRc: -9 },
    };
  }

  // Ordinary-play audit of the behaviours a player reports (counted every 0.2 s while recording, never staged):
  // cars appearing above the road, traffic crashing into other vehicles, traffic on the wrong side / against a
  // one-way, people standing still on the carriageway, and the founder being struck by a car (and what happened next).
  audit() {
    const g = this.g, a = this.aud, net = g.net;
    const byHandle = new Map(g.vehicles.map((v) => [v.collider.handle, v]));
    for (const v of g.vehicles) {
      const p = v.curP;
      if (!a.seen.has(v)) {
        a.seen.add(v); a.spawns++; v._audT = this.t;
        // appeared where the player could see it: in frame AND not behind a building (camera ray to the car).
        // Skips the first 0.5 s (the initial fill exists before the first frame anyone sees).
        const c = g.camera.position, dx = p.x - c.x, dy = p.y + 1.2 - c.y, dz = p.z - c.z, dd = Math.hypot(dx, dy, dz);
        const visible = g.isVisible(p.x, p.z) && rayToi(c.x, c.y, c.z, dx / dd, dy / dd, dz / dd, dd - 1, G.STATIC) < 0;
        if (this.t > 0.5 && visible && a.inView++ < 12) (a.inViewLog ||= []).push({ t: r2(this.t), d: Math.round(dd), role: v.role });
      }
      // height above the road surface during the first 3 s of a car's life (spawned in the air / launched up)
      if (this.t - v._audT <= 3) {
        const n = net.nearestEdge(p.x, p.z, 30);
        if (n) {
          const q = net.sample(n.e, n.s, {});
          const road = groundY(p.x, p.z, q.y + 2.5, 6) ?? q.y;
          const drop = p.y - road;
          a.maxDrop = Math.max(a.maxDrop, drop);
          if (drop > 1.0 && !v._audSky) { v._audSky = true; a.skySpawn++; }
        }
      }
      // AI cars (traffic and pursuers) with their centre on the pavement: kerbs are mountable, so this is how
      // often they actually leave the carriageway
      if ((v.role === 'traffic' && v.ai) || v.role === 'pursuer') {
        a.offN++;
        const rc = net.rowClearance(p.x, p.z);
        if (rc > 0.5) {
          a.offRoad++;
          if (a.offLog.length < 12) a.offLog.push({ t: r2(this.t), role: v.role, at: [r2(p.x), r2(p.z)], rc: r2(rc), spd: r2(Math.abs(v.speed)) });
          // where it happens: 10 m cells, samples, deepest, moving samples (> 1 m/s: driving on it, not parked there)
          const k = `${Math.round(p.x / 10) * 10},${Math.round(p.z / 10) * 10}`, c = (a.offSpots ||= {})[k] ||= { n: 0, moving: 0, maxRc: 0, role: v.role };
          c.n++; if (Math.abs(v.speed) > 1) c.moving++; c.maxRc = Math.max(c.maxRc, r2(rc));
        }
      }
      if (v.role !== 'traffic' || !v.ai) continue;
      // crashes: a traffic car in contact with another vehicle at > 2 m/s closing speed (one count per contact episode)
      const lv = v.body.linvel();
      phys.world.contactPairsWith(v.collider, (o) => {
        const w = byHandle.get(o.handle);
        if (!w) return;
        // a contact PAIR only means the bounding boxes overlap; count it only with real contact points (touching)
        let touching = false;
        phys.world.contactPair(v.collider, o, (m) => { for (let i = 0; i < m.numContacts(); i++) if (m.contactDist(i) < 0.05) touching = true; });
        if (!touching) return;
        const key = Math.min(v.collider.handle, o.handle) + ':' + Math.max(v.collider.handle, o.handle);
        const wv = w.body.linvel(), rel = Math.hypot(lv.x - wv.x, lv.z - wv.z);
        if (!a.pairs.has(key) && rel > 2) {
          a.crashes++;
          // each car's side of its street (signed so > 0 is the correct, right-hand side), speed and AI state
          const who = (c) => {
            const m = net.nearestEdge(c.curP.x, c.curP.z, 20), cv = c.body.linvel();
            const along = m ? cv.x * m.dx + cv.z * m.dz : 0;
            return { role: c.role, spd: r2(Math.abs(c.speed)), side: m ? r2(m.lat * Math.sign(along || 1)) : null, street: m ? m.e.name : '',
              ai: c.ai ? `${c.ai.e.name}|${c.ai.dir}|${r2(c.ai.s)}/${r2(c.ai.e.len)}|${c.ai.blockBy}${c.ai.deadEnd ? '|dead' : ''}` : '' };
          };
          if (a.crashLog.length < 12) a.crashLog.push({ t: r2(this.t), at: [r2(p.x), r2(p.z)], rel: r2(rel), facing: r2(Math.cos(w.heading() - v.heading())), a: who(v), b: who(w) });
        }
        a.pairs.set(key, this.t);
      });
      // side of the road, mid-block only (junction boxes have no sides)
      const n = net.nearestEdge(p.x, p.z, 20);
      if (!n) continue;
      const r0 = net.nodeR.get(n.e.from) || 0, r1 = net.nodeR.get(n.e.to) || 0;
      if (n.s < r0 + 4 || n.s > n.e.len - r1 - 4 || Math.hypot(lv.x, lv.z) < 2) continue;
      a.sideN++;
      const along = lv.x * n.dx + lv.z * n.dz; // > 0: travelling from -> to
      if (n.e.oneway) {
        if (along < -1) { a.againstOneway++; if (a.wrongLog.length < 12) a.wrongLog.push({ t: r2(this.t), at: [r2(p.x), r2(p.z)], street: n.e.name, why: 'oneway' }); }
      } else if (n.lat * Math.sign(along) < -0.5) {
        // n.lat > 0 is right of from->to; travelling to->from, right is n.lat < 0
        a.wrongSide++;
        if (a.wrongLog.length < 12) a.wrongLog.push({ t: r2(this.t), at: [r2(p.x), r2(p.z)], street: n.e.name, lat: r2(n.lat * Math.sign(along)) });
      }
    }
    for (const [k, t] of a.pairs) if (this.t - t > 1) a.pairs.delete(k);
    // pursuit cornering samples (see aud.pur)
    const inJunction = (x, z) => { const n = net.nearestEdge(x, z, 40); if (!n) return false; for (const nd of [n.e.from, n.e.to]) { const q = net.nodePos(nd); if ((net.nodeR.get(nd) || 0) > 0 && q && Math.hypot(q.x - x, q.z - z) < 30) return true; } return false; };
    const sample = (o, p, isPur) => {
      const rc = net.rowClearance(p.x, p.z), j = inJunction(p.x, p.z);
      o.n++; if (rc > 0.5) o.pave++; if (rc > -1) o.kerb++; o.maxRc = Math.max(o.maxRc, rc);
      if (j) { o.jn++; if (rc > 0.5) o.jPave++; if (rc > -1) o.jKerb++; o.jMaxRc = Math.max(o.jMaxRc, rc); }
      if (isPur && rc > 0.5 && o.log.length < 10) o.log.push({ t: r2(this.t), at: [r2(p.x), r2(p.z)], rc: r2(rc) });
    };
    for (const v of g.heat.pursuers) if (v.chase && v.chase.state !== 'COOLDOWN') sample(a.pur, v.curP, true);
    if (g.player.car) sample(a.ply, g.player.car.curP, false);
    // people standing still on the carriageway (not on a crossing, not mid hit-reaction) for > 3 s
    for (const p of g.peds.list) {
      if (!p.group.visible || p.reacting) continue;
      a.pedN++;
      // a mesh walker's path is on the carriageway only in a crossing corridor
      const inRoad = net.rowClearance(p.cur.x, p.cur.z) < -0.5 && !(p.nav && g.pedNav ? pedRegionAt(g.pedNav, p.cur.x, p.cur.z) : p.edge && p.edge.crossing && !p.loiter);
      const still = (p.planar || 0) < 0.25;
      const t = inRoad && still ? (a.stillT.get(p) || 0) + 0.2 : 0;
      a.stillT.set(p, t);
      if (t > 0) a.pedRoadStill++;
      if (t > 3 && !a.pedStuck.has(p)) { a.pedStuck.add(p); if (a.pedStuckLog.length < 12) a.pedStuckLog.push({ t: r2(this.t), at: [r2(p.cur.x), r2(p.cur.z)], loiter: !!p.loiter, crossing: !!(p.edge && p.edge.crossing) }); }
    }
    // the founder on foot struck by a moving car: log the car's speed and the founder's motion for the next 2 s
    const f = g.founder;
    if (!g.player.car && f.enabled) {
      if (a.fWatch) {
        a.fWatch.spd.push(r2(f.speed)); a.fWatch.down.push(f.reacting ? f.reacting.phase[0] : '-');
        if (a.fWatch.spd.length >= 10) { if (a.fHitLog.length < 8) a.fHitLog.push(a.fWatch); a.fWatch = null; }
      } else {
        for (const v of g.vehicles) {
          if (v === g.player.car || Math.abs(v.speed) < 2) continue;
          const h = v.heading(), fx = Math.sin(h), fz = Math.cos(h), dx = f.cur.x - v.curP.x, dz = f.cur.z - v.curP.z;
          const lon = dx * fx + dz * fz, lat = dx * -fz + dz * fx;
          if (Math.abs(lon) < v.tpl.size.z / 2 + 0.5 && Math.abs(lat) < v.tpl.size.x / 2 + 0.5 && Math.abs(f.cur.y - v.curP.y) < 2) {
            a.fHits++;
            a.fWatch = { t: r2(this.t), car: v.role, carSpd: r2(Math.abs(v.speed)), spd: [], down: [] };
            break;
          }
        }
      }
    }
  }

  auditReport() {
    const a = this.aud;
    return {
      secs: r2(this.t), spawns: a.spawns, skySpawn: a.skySpawn, maxDrop: r2(a.maxDrop), spawnedInView: a.inView, inViewLog: a.inViewLog || [],
      crashes: a.crashes, crashLog: a.crashLog,
      sideSamples: a.sideN, wrongSide: a.wrongSide, againstOneway: a.againstOneway, wrongLog: a.wrongLog,
      pursuit: { ...a.pur, maxRc: r2(a.pur.maxRc), jMaxRc: r2(a.pur.jMaxRc) }, player: { ...a.ply, maxRc: r2(a.ply.maxRc), jMaxRc: r2(a.ply.jMaxRc) },
      aiSamples: a.offN, aiOnPavement: a.offRoad, aiOnPavementLog: a.offLog,
      aiOnPavementMoving: Object.values(a.offSpots || {}).reduce((s, c) => s + c.moving, 0),
      aiOnPavementSpots: Object.entries(a.offSpots || {}).sort((x, y) => y[1].n - x[1].n).slice(0, 8).map(([k, c]) => ({ at: k, ...c })),
      pedSamples: a.pedN, pedRoadStillSamples: a.pedRoadStill, pedStuckOver3s: a.pedStuck.size, pedStuckLog: a.pedStuckLog,
      founderHits: a.fHits, founderHitLog: a.fHitLog,
      // cars vs people since the game started (Peds.hitCheck): launches, near-miss reactions, and each event's gap
      // (m, car side to body; < 0 overlapping) and pavement clearance (m, > 0 on the sidewalk)
      peds: this.g.peds.stats || null,
      // street lines said so far (Chatter): total and by kind
      chatter: this.g.chatter ? this.g.chatter.stats : null,
      // car footprints (m): width and length per model, against the lane spacing they must fit
      sizes: Object.fromEntries(this.g.vehicles.map((v) => [v.kind, [r2(v.tpl.size.x), r2(v.tpl.size.z)]])),
    };
  }

  update(dt) {
    if (!this.on) return;
    this.acc += dt;
    if (this.acc < 0.2) return;
    this.acc = 0;
    this.t += 0.2;
    this.audit();
    const g = this.g, heat = g.heat, car = g.player.car, tp = heat.targetPos();
    const row = {
      t: r2(this.t), heat: r2(heat.heat), state: heat.state, gauge: r2(heat.gauge),
      // eyes on the target right now: a cruiser with line of sight, and a drone overhead with line of sight
      drone: heat.drones.length, dseen: heat.droneSees ? 1 : 0,
      // escape nav: the turn the objective arrow points at ('right Folsom Street'), empty outside the escape step
      turn: g.missions.escapePick ? `${g.missions.escapePick.dir} ${g.missions.escapePick.street}` : '',
      // traffic cars making no progress for > 5 s / > 15 s (deadlock indicator), and the traffic count
      stall5: g.vehicles.filter((v) => v.ai && (v.ai.stallT || 0) > 5).length,
      stall15: g.vehicles.filter((v) => v.ai && (v.ai.stallT || 0) > 15).length,
      traffic: g.vehicles.filter((v) => v.ai).length,
      // people mid hit-reaction right now (launch or dive) and cumulative car strikes on people
      reacting: g.peds.list.filter((p) => p.reacting).length, pedHits: g.pedHits || 0,
      // Vance's state: 'air'/'down'/'up' mid-reaction, else his distance (m) from his post
      vance: g.missions.npcs.vc ? (g.missions.npcs.vc.reacting ? g.missions.npcs.vc.reacting.phase : r2(Math.hypot(g.missions.npcs.vc.pos.x - g.missions.npcs.vc.home.x, g.missions.npcs.vc.pos.z - g.missions.npcs.vc.home.z))) : '',
      // farthest landing (m from launch) and highest rise (m) among people currently in a launch reaction
      flight: g.peds.list.concat(Object.values(g.missions.npcs)).reduce((m, p) => { const r = p.reacting; return r && !r.dive ? Math.max(m, r.dist || 0) : m; }, 0),
      rise: g.peds.list.reduce((m, p) => { const r = p.reacting; return r && !r.dive && r.peakY !== undefined ? Math.max(m, r.peakY - r.originY) : m; }, 0),
      // why each car stalled > 15 s is waiting: what is ahead of it, and (for a car ahead) whether that one is
      // itself stalled ('q' queue) or facing back at it ('m' mutual/head-on); 'n' nothing ahead (stuck on geometry)
      why: g.vehicles.filter((v) => v.ai && (v.ai.stallT || 0) > 15).map((v) => {
        const a = v.ai, b = a.blocker;
        if (a.blockBy === 'none') return 'n';
        if (!b) return a.blockBy[0];
        const facing = Math.cos(b.heading() - v.heading());
        return facing < -0.3 ? 'm' : facing < 0.5 ? 'x' : (b.ai && (b.ai.stallT || 0) > 5) ? 'q' : 'c';
      }).join(''),
      // cars stalled > 15 s with nothing ahead ('n'): where, how far onto the pavement, what speed they aim for
      stallN: g.vehicles.filter((v) => v.ai && (v.ai.stallT || 0) > 15 && v.ai.blockBy === 'none').map((v) => ({ at: [Math.round(v.curP.x), Math.round(v.curP.z)], rc: r2(g.net.rowClearance(v.curP.x, v.curP.z)), tgt: r2(v.ai.tgt || 0), thr: r2(v.ctrl.throttle), steer: r2(v.ctrl.steer), w: [0, 1, 2, 3].map((i) => (v.vc.wheelIsInContact(i) ? 1 : 0)).join(''), dead: v.ai.deadEnd ? 1 : 0, ps: r2(v.ai.ps), plen: v.ai.path ? r2(v.ai.path.len) : 0 })),
      // per cruiser: distance to target, in sight, state, speed, then position, carriageway clearance and drive mode
      purs: heat.pursuers.map((v) => [Math.round(Math.hypot(v.curP.x - tp.x, v.curP.z - tp.z)), v.seen ? 1 : 0, v.chase ? v.chase.state.slice(0, 3) : '-', r2(Math.abs(v.speed)),
        Math.round(v.curP.x * 10) / 10, Math.round(v.curP.z * 10) / 10, r2(g.net.rowClearance(v.curP.x, v.curP.z)), v.chase ? (v.chase.mode || (v.chase.direct ? 'd' : 'r')) : '-']),
    };
    if (car) {
      const p = car.curP, n = g.net.nearestEdge(p.x, p.z, 40), lv = car.body.linvel();
      row.car = {
        x: r2(p.x), z: r2(p.z), spd: r2(Math.hypot(lv.x, lv.z)), steer: r2(car.steer), yawRate: r2(car.body.angvel().y),
        street: n ? (n.e.name || '?') : null,
        // heading vs the street's bearing, folded to [-90°, 90°] so either travel direction reads as aligned
        dH: n ? r2(((angDiff(car.heading(), Math.atan2(n.dx, n.dz)) + Math.PI * 1.5) % Math.PI) - Math.PI / 2) : null,
        // > 0: the car centre is outside the carriageway edge line (on the pavement or a plaza)
        off: n ? r2(Math.abs(n.lat) - n.e.half) : null,
        w: [0, 1, 2, 3].map((i) => (car.vc.wheelIsInContact(i) ? 1 : 0)).join(''),
        // collision-group member bits the chassis is in active contact with (WALK 64, PROP 32, PED 8, CAR 4, STATIC 1)
        touch: (() => { let m = 0; phys.world.contactPairsWith(car.collider, (o) => { if (o) m |= o.collisionGroups() >>> 16; }); return m; })(),
        susp: [0, 1, 2, 3].map((i) => r2(car.vc.wheelSuspensionLength(i) ?? -1)),
        // drawn tyre bottom above (+) or below (-) the ground under it, per wheel: < 0 reads as sinking into the road
        tg: [0, 1, 2, 3].map((i) => { const g = car.tyreGap(i); return g === null ? null : r2(g); }),
      };
    } else {
      const f = g.founder;
      // want: input speed; slide: angle (rad) between input direction and actual motion; hit: groups touched
      // nearest pedestrian, centre to centre (capsule radii 0.3 + 0.2: under 0.5 m means the capsules interpenetrate)
      let ped = 1e9, np = null;
      for (const p of g.peds.list) if (p.group.visible) { const d = Math.hypot(p.cur.x - f.cur.x, p.cur.z - f.cur.z); if (d < ped) { ped = d; np = p; } }
      // the nearest person's bump state: push (m/s), whether paused, their position
      if (np) row.near = { push: np.push ? r2(Math.hypot(np.push.x, np.push.z)) : 0, pause: r2(np.pauseT || 0), x: r2(np.cur.x), z: r2(np.cur.z), loiter: !!np.loiter };
      // nearest mission character too (Vance & co.), centre to centre
      let npc = 1e9;
      for (const c of Object.values(g.missions.npcs)) if (c.group.visible) npc = Math.min(npc, Math.hypot(c.pos.x - f.cur.x, c.pos.z - f.cur.z));
      row.walk = { x: r2(f.cur.x), z: r2(f.cur.z), spd: r2(f.speed), want: r2(f.wantSpd || 0), slide: r2(f.slideAng || 0), hit: f.hitGroups || 0, ped: r2(ped), npc: r2(npc) };
    }
    // the ped NavMesh walker (test key N): corner i of n, distance left along the path, time and distance walked,
    // time stuck, what it touches (collision-group bits), sidesteps round obstacles, done / failed (gave up and
    // rejoined the walk graph); position, height, and clearance from the nearest carriageway edge (< 0 = in the road)
    const nw = g.peds.proof; // the key-N walker (the whole crowd walks mesh paths now)
    if (nw) {
      const nv = nw.nav || nw.lastNav;
      let rem = nv.done ? 0 : Math.hypot(nv.pts[nv.i].x - nw.cur.x, nv.pts[nv.i].z - nw.cur.z);
      if (!nv.done) for (let i = nv.i + 1; i < nv.pts.length; i++) rem += Math.hypot(nv.pts[i].x - nv.pts[i - 1].x, nv.pts[i].z - nv.pts[i - 1].z);
      // height of whatever is 0.6 m ahead of them above the ground under them (a kerb they face: > 0.35 m can't be stepped)
      const hx = nw.cur.x + Math.sin(nw.yaw) * 0.6, hz = nw.cur.z + Math.cos(nw.yaw) * 0.6;
      const g0 = groundY(nw.cur.x, nw.cur.z, nw.cur.y + 1.5, 4), g1 = groundY(hx, hz, nw.cur.y + 1.5, 4);
      row.nav = { step: g0 !== null && g1 !== null ? r2(g1 - g0) : null, i: nv.i, n: nv.pts.length, rem: r2(rem), t: r2(nv.t), walked: r2(nv.walked), stuck: r2(nv.stuckT), hit: nv.hit || 0, side: nv.sidesteps, done: nv.done ? 1 : 0, failed: nv.failed ? 1 : 0, y: r2(nw.cur.y), yaw: r2(nw.yaw), tx: r2(nv.pts[nv.i].x), tz: r2(nv.pts[nv.i].z), x: r2(nw.cur.x), z: r2(nw.cur.z), rc: r2(g.net.rowClearance(nw.cur.x, nw.cur.z)) };
    }
    this.rows.push(row);
  }
}
