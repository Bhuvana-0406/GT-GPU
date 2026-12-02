// Test-only telemetry (?test=1). Key 9 starts recording a row every 0.2 s; pressing 9 again flushes every row as
// ONE `TELEMETRY [...]` console.error line (the screenshot harness keeps only the first 10 console lines).
// Rows: heading vs street bearing, offset outside the carriageway edge, per-wheel contact/suspension, velocity and
// pursuit state. Logging only — it never touches tuning, assists or game state.
import { angDiff } from '../utils/math.js';
import { phys } from '../core/physics.js';

const r2 = (v) => Math.round(v * 100) / 100;

export class Telemetry {
  constructor(game) {
    this.g = game; this.on = false; this.t = 0; this.acc = 0; this.rows = [];
  }

  toggle() {
    if (this.on) {
      console.error('TELEMETRY ' + JSON.stringify(this.rows));
      this.rows = [];
    }
    this.on = !this.on; this.t = 0; this.acc = 0;
  }

  update(dt) {
    if (!this.on) return;
    this.acc += dt;
    if (this.acc < 0.2) return;
    this.acc = 0;
    this.t += 0.2;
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
      purs: heat.pursuers.map((v) => [Math.round(Math.hypot(v.curP.x - tp.x, v.curP.z - tp.z)), v.seen ? 1 : 0, v.chase ? v.chase.state.slice(0, 3) : '-', r2(Math.abs(v.speed))]),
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
        // kerb state: 'c' climbing a kerb, 'p' on the pavement (lips let it off), '' blocked by lips as normal
        kerb: car.kerbClimb ? 'c' : phys.curbIgnore.has(car.body.handle) ? 'p' : '',
        // collision-group member bits the chassis is in active contact with (CURB 128, PROP 32, PED 8, CAR 4, STATIC 1)
        touch: (() => { let m = 0; phys.world.contactPairsWith(car.collider, (o) => { if (o) m |= o.collisionGroups() >>> 16; }); return m; })(),
        susp: [0, 1, 2, 3].map((i) => r2(car.vc.wheelSuspensionLength(i) ?? -1)),
      };
    } else {
      const f = g.founder;
      // want: input speed; slide: angle (rad) between input direction and actual motion; hit: groups touched
      // nearest pedestrian, centre to centre (capsule radii 0.3 + 0.2: under 0.5 m means the capsules interpenetrate)
      let ped = 1e9;
      for (const p of g.peds.list) if (p.group.visible) ped = Math.min(ped, Math.hypot(p.cur.x - f.cur.x, p.cur.z - f.cur.z));
      row.walk = { x: r2(f.cur.x), z: r2(f.cur.z), spd: r2(f.speed), want: r2(f.wantSpd || 0), slide: r2(f.slideAng || 0), hit: f.hitGroups || 0, ped: r2(ped) };
    }
    this.rows.push(row);
  }
}
