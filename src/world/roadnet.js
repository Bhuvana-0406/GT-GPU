// Street graph from streets.json: drivable edges, right-hand lanes, intersection radii,
// spatial queries (nearest lane, Right-of-Way keep-out) and building footprint lookup.
import { hash01, pointInPoly } from '../utils/math.js';
import { setbackFootprints } from './setback.js';

const DRIVABLE = new Set(['primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'primary_link', 'secondary_link', 'tertiary_link']);
const LANE_W = 3.3;
/** Visual kerb height above road (metres). */
export const CURB = 0.15;
/** Sidewalk ribbon width beyond the carriageway edge (metres). */
export const WALK_W = 3.6;

class Grid {
  constructor(cell) { this.cell = cell; this.map = new Map(); }
  key(ix, iz) { return ix * 73856093 ^ iz * 19349663; }
  insertBox(x0, z0, x1, z1, item) {
    const c = this.cell;
    for (let ix = Math.floor(x0 / c); ix <= Math.floor(x1 / c); ix++)
      for (let iz = Math.floor(z0 / c); iz <= Math.floor(z1 / c); iz++) {
        const k = this.key(ix, iz);
        let a = this.map.get(k); if (!a) { a = []; this.map.set(k, a); } a.push(item);
      }
  }
  query(x, z, r, out) {
    const c = this.cell; out.length = 0;
    const seen = new Set();
    for (let ix = Math.floor((x - r) / c); ix <= Math.floor((x + r) / c); ix++)
      for (let iz = Math.floor((z - r) / c); iz <= Math.floor((z + r) / c); iz++) {
        const a = this.map.get(this.key(ix, iz));
        if (a) for (const it of a) if (!seen.has(it)) { seen.add(it); out.push(it); }
      }
    return out;
  }
}

function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az; const l2 = dx * dx + dz * dz || 1;
  let t = ((px - ax) * dx + (pz - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = ax + dx * t, qz = az + dz * t;
  return { d: Math.hypot(px - qx, pz - qz), t, qx, qz };
}

export class RoadNet {
  constructor(streets, footprints) {
    const nodes = Array.isArray(streets.nodes) ? new Map(streets.nodes) : new Map(Object.entries(streets.nodes));
    this.nodes = nodes;
    this.edges = [];
    this.adj = new Map();
    const deg = new Map();
    for (const e of streets.edges) {
      if (!DRIVABLE.has(e.class)) continue;
      if (e.tunnel || e.layer || e.bridge || e.access === false || e.access === 'private') continue;
      if (!e.polyline || e.polyline.length < 2) continue;
      const width = e.width_m || 8;
      const nl = Math.max(1, e.lanes || Math.round(width / LANE_W));
      const pts = e.polyline.map((p) => ({ x: p[0], y: p[1], z: p[2] }));
      const edge = { id: this.edges.length, from: e.from, to: e.to, oneway: !!e.oneway, width, half: width / 2, lanes: nl, pts, name: e.name || '', cls: e.class, len: 0 };
      // cumulative length
      let L = 0; edge.cum = [0];
      for (let i = 1; i < pts.length; i++) { L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z); edge.cum.push(L); }
      edge.len = L;
      this.edges.push(edge);
      for (const n of [e.from, e.to]) deg.set(n, (deg.get(n) || 0) + 1);
      if (!this.adj.has(e.from)) this.adj.set(e.from, []);
      if (!this.adj.has(e.to)) this.adj.set(e.to, []);
      this.adj.get(e.from).push(edge); this.adj.get(e.to).push(edge);
    }
    this.deg = deg;
    this.computeNodeR();
    // spatial grid of segments
    this.grid = new Grid(40);
    for (const e of this.edges) {
      for (let i = 0; i < e.pts.length - 1; i++) {
        const a = e.pts[i], b = e.pts[i + 1];
        const seg = { e, i, ax: a.x, az: a.z, bx: b.x, bz: b.z };
        this.grid.insertBox(Math.min(a.x, b.x) - e.half, Math.min(a.z, b.z) - e.half, Math.max(a.x, b.x) + e.half, Math.max(a.z, b.z) + e.half, seg);
      }
    }
    this.footprints = footprints || [];
    this.indexFootprints();
    this._tmp = [];
    this.narrowed = this.fitToBuildings();
    if (this.narrowed) this.computeNodeR();
    // then pull every wall back behind the carriageway + sidewalk band (WALK_W) the streets were just fitted to:
    // footprints are trimmed in place, and ones that span a street or would fold away are dropped (setback.js)
    if (this.footprints.length) { this.setback = setbackFootprints(this, WALK_W); this.indexFootprints(); }
  }

  indexFootprints() {
    this.fpGrid = new Grid(40);
    for (const f of this.footprints) {
      let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
      for (const p of f.fp) { x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]); x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]); }
      f.box = [x0, z0, x1, z1];
      this.fpGrid.insertBox(x0, z0, x1, z1, f);
    }
  }

  // intersection radius per node: max half width of incident edges (+ margin) where degree >= 3
  computeNodeR() {
    this.nodeR = new Map();
    for (const [n, list] of this.adj) {
      if ((this.deg.get(n) || 0) < 3) { this.nodeR.set(n, 0); continue; }
      let r = 0; for (const e of list) r = Math.max(r, e.half);
      this.nodeR.set(n, r + 1.5);
    }
  }

  /**
   * Fits each street's carriageway between the buildings that actually line it (L5). Streets without width data
   * default to 8 m, which is too wide for SoMa/FiDi alleys: their carriageway and sidewalks ran into the buildings
   * (measured: 3.1 km of building wall stood on a carriageway, up to 6 m in, mostly in such alleys).
   *
   * For the middle 80 % of each edge, a ray is cast from the centreline to each side to the first building wall;
   * the 15th percentile of the hits per side (sides with hits on < 30 % of samples are open, e.g. a plaza) is the
   * clearance. Where less than 1 m would be left beside the carriageway, the half-width shrinks to fit, but never
   * below one 3.5 m lane (half 1.75). Returns how many edges were narrowed.
   */
  fitToBuildings() {
    if (!this.footprints.length) return 0;
    const near = [];
    let narrowed = 0;
    for (const e of this.edges) {
      const n = Math.max(3, Math.ceil((e.len * 0.8) / 3));
      const hits = { 1: [], [-1]: [] };
      for (let k = 0; k <= n; k++) {
        const p = this.sample(e, e.len * (0.1 + (0.8 * k) / n), {});
        for (const side of [1, -1]) {
          const nx = -p.dz * side, nz = p.dx * side; // right of from->to for side +1 (matches nearestEdge's lat)
          const d = this.rayToWall(p.x, p.z, nx, nz, e.half + 6, near);
          if (d !== null) hits[side].push(d);
        }
      }
      let clear = Infinity;
      for (const side of [1, -1]) {
        const h = hits[side].sort((a, b) => a - b);
        if (h.length < 0.3 * (n + 1)) continue;
        clear = Math.min(clear, h[Math.floor(h.length * 0.15)]);
      }
      if (clear < e.half + 1.0) {
        e.half = Math.max(1.75, clear - 1.0);
        e.width = e.half * 2;
        e.lanes = Math.max(1, Math.min(e.lanes, Math.round(e.width / LANE_W)));
        narrowed++;
      }
    }
    return narrowed;
  }

  // Distance along the ray (x, z) + t*(dx, dz), t in [0, maxD], to the first building wall, or null.
  rayToWall(x, z, dx, dz, maxD, tmp) {
    const fs = this.fpGrid.query(x + dx * maxD * 0.5, z + dz * maxD * 0.5, maxD * 0.5 + 1, tmp);
    let best = null;
    for (const f of fs) {
      const fp = f.fp;
      for (let i = 0; i < fp.length; i++) {
        const a = fp[i], c = fp[(i + 1) % fp.length];
        const ex = c[0] - a[0], ez = c[1] - a[1];
        const den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((a[0] - x) * ez - (a[1] - z) * ex) / den; // along the ray
        const u = ((a[0] - x) * dz - (a[1] - z) * dx) / den; // along the wall segment
        if (t >= 0 && t <= maxD && u >= 0 && u <= 1 && (best === null || t < best)) best = t;
      }
    }
    return best;
  }

  // Distance along an edge (and lateral distance from it) for a point: nearest of the polyline segments, clamped to
  // the edge ends. LaneAI.sync uses it to re-project a car's progress from where the car actually is.
  project(e, x, z) {
    let best = { s: 0, d: Infinity };
    for (let i = 0; i < e.pts.length - 1; i++) {
      const a = e.pts[i], b = e.pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l2));
      const d = Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
      if (d < best.d) best = { s: e.cum[i] + t * (e.cum[i + 1] - e.cum[i]), d };
    }
    return best;
  }

  // Point + tangent along an edge at distance s (from 'from' node)
  sample(e, s, out = {}) {
    s = Math.max(0, Math.min(e.len, s));
    let i = 1; while (i < e.cum.length - 1 && e.cum[i] < s) i++;
    const a = e.pts[i - 1], b = e.pts[i];
    const seg = e.cum[i] - e.cum[i - 1] || 1;
    const t = (s - e.cum[i - 1]) / seg;
    out.x = a.x + (b.x - a.x) * t; out.y = a.y + (b.y - a.y) * t; out.z = a.z + (b.z - a.z) * t;
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
    out.dx = dx / l; out.dz = dz / l;
    return out;
  }

  // Lane lateral offset (to the right of travel direction) for lane k in direction dir (+1 from->to, -1 to->from)
  laneOffset(e, dir, k) {
    if (e.oneway) { const lw = Math.min(LANE_W, e.width / e.lanes); const o = (k + 0.5 - e.lanes / 2) * lw; return Math.max(-(e.half - 1.7), Math.min(e.half - 1.7, o)) * dir; }
    const per = Math.max(1, Math.floor(e.lanes / 2));
    const lw = Math.min(3.0, e.half / per);
    // keep the kerbside lane's car edge >= ~0.6 m off the kerb (a 2.1 m car in a 2.5 m lane left 0.2 m), but never
    // push it over the centreline: the floor is the lane centre, at most 1.15 m out (car half-width 1.05 + 0.1), so
    // on a narrowed street (half 2.3-3.4) the car keeps to its own side. A bare `max(0.2, half - 1.7)` put lane
    // centres 0.85 m out on half-2.55 streets (Mission, 2nd): the cars overlapped the centreline by 0.2 m and
    // oncoming traffic clipped head-on (idle audit: 0 -> 1-2 crashes a minute). Below half 2.3 two cars can't pass
    // anyway: the lane centre splits the margin, and RoadNet.turnClear withholds the turns that would cut a kerb.
    return Math.min((k + 0.5) * lw, Math.max(Math.min(lw * 0.5, 1.15), e.half - 1.7));
  }
  lanesFor(e, dir) { if (e.oneway) return dir > 0 ? e.lanes : 0; return Math.max(1, Math.floor(e.lanes / 2)); }

  // world pose for a car on (edge, dir, lane, s along travel)
  lanePose(e, dir, k, s, out = {}) {
    const sd = dir > 0 ? s : e.len - s;
    this.sample(e, sd, out);
    let fx = out.dx * dir, fz = out.dz * dir;
    if (e.oneway) { fx = out.dx; fz = out.dz; }
    const off = e.oneway ? this.laneOffset(e, 1, k) : this.laneOffset(e, dir, k);
    // right vector = (-fz, fx)
    out.x += -fz * off; out.z += fx * off;
    out.fx = fx; out.fz = fz;
    return out;
  }

  nearestEdge(x, z, maxD = 30) {
    const segs = this.grid.query(x, z, maxD, this._tmp);
    let best = null, bd = maxD;
    for (const s of segs) {
      const r = segDist(x, z, s.ax, s.az, s.bx, s.bz);
      if (r.d < bd) { bd = r.d; best = { e: s.e, seg: s.i, d: r.d, t: r.t, qx: r.qx, qz: r.qz }; }
    }
    if (best) {
      const e = best.e; best.s = e.cum[best.seg] + (e.cum[best.seg + 1] - e.cum[best.seg]) * best.t;
      const a = e.pts[best.seg], b = e.pts[best.seg + 1];
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      best.dx = (b.x - a.x) / l; best.dz = (b.z - a.z) / l;
      // signed lateral offset: + = right of from->to direction
      best.lat = (x - best.qx) * -best.dz + (z - best.qz) * best.dx;
    }
    return best;
  }

  // Right-of-Way: distance from point to the nearest carriageway edge (negative = inside the road)
  rowClearance(x, z) {
    const segs = this.grid.query(x, z, 20, this._tmp);
    let m = 1e9;
    for (const s of segs) { const r = segDist(x, z, s.ax, s.az, s.bx, s.bz); m = Math.min(m, r.d - s.e.half); }
    return m;
  }

  insideBuilding(x, z, pad = 0) {
    const fs = this.fpGrid.query(x, z, pad + 1, this._tmp);
    for (const f of fs) {
      const b = f.box; if (x < b[0] - pad || x > b[2] + pad || z < b[1] - pad || z > b[3] + pad) continue;
      if (pointInPoly(x, z, f.fp)) return true;
      if (pad > 0) {
        for (let i = 0; i < f.fp.length; i++) {
          const a = f.fp[i], c = f.fp[(i + 1) % f.fp.length];
          if (segDist(x, z, a[0], a[1], c[0], c[1]).d < pad) return true;
        }
      }
    }
    return false;
  }

  // Nearest building wall (distance) from a point, for storefront dressing
  nearestWall(x, z, maxD = 12) {
    const fs = this.fpGrid.query(x, z, maxD, []);
    let best = null, bd = maxD;
    for (const f of fs) {
      for (let i = 0; i < f.fp.length; i++) {
        const a = f.fp[i], c = f.fp[(i + 1) % f.fp.length];
        const r = segDist(x, z, a[0], a[1], c[0], c[1]);
        if (r.d < bd) { bd = r.d; best = { f, i, d: r.d, qx: r.qx, qz: r.qz, ax: a[0], az: a[1], bx: c[0], bz: c[1] }; }
      }
    }
    return best;
  }

  /**
   * Can a car drive from `ea` round the node into `eb` without a wheel leaving the carriageway? Every lane-to-lane
   * join is the curve traffic drives (lane entry point -> where the two lane lines meet -> exit lane, LaneAI
   * buildPath): sampled at the car's wheel track, the ground under it must stay off the raised sidewalk band
   * (RoadNet.rowClearance > 0). Cached per edge pair: 63 of 3,168 exit pairs city-wide had a lane join cut across a
   * corner kerb (forks of one street, narrow one-lane-per-way ramps); a phantom kerb in the junction throat.
   */
  turnClear(ea, eb, n) {
    this._turn = this._turn || new Map();
    const key = `${ea.id}:${eb.id}:${n}`;
    if (this._turn.has(key)) return this._turn.get(key);
    const r = Math.max(3, this.nodeR.get(n) || 0);
    let ok = true;
    for (const dirA of ea.oneway ? [ea.to === n ? 1 : -1] : [1, -1]) {
      if ((dirA > 0 ? ea.to : ea.from) !== n) continue;
      for (const dirB of eb.oneway ? [eb.from === n ? 1 : -1] : [1, -1]) {
        if ((dirB > 0 ? eb.from : eb.to) !== n) continue;
        for (let ka = 0; ka < this.lanesFor(ea, dirA) && ok; ka++) {
          const rIn = Math.min(r, ea.len * 0.45);
          const pa = this.lanePose(ea, dirA, ka, Math.max(0.5, ea.len - rIn), {});
          for (let kb = 0; kb < this.lanesFor(eb, dirB) && ok; kb++) {
            const rOut = Math.min(r, eb.len * 0.45);
            const pb = this.lanePose(eb, dirB, Math.min(kb, this.lanesFor(eb, dirB) - 1), rOut, {});
            const den = pa.fx * pb.fz - pa.fz * pb.fx;
            if (Math.abs(den) < 0.08) continue; // straight on: the lane itself is already clear of the band
            const t = ((pb.x - pa.x) * pb.fz - (pb.z - pa.z) * pb.fx) / den, u = ((pb.x - pa.x) * pa.fz - (pb.z - pa.z) * pa.fx) / den;
            if (!(t > 0 && u > 0 && t < 30 && u < 30)) continue;
            const cx = pa.x + pa.fx * t, cz = pa.z + pa.fz * t;
            for (let q = 1; q < 12 && ok; q++) {
              const s = q / 12, w = 1 - s;
              const x = w * w * pa.x + 2 * w * s * cx + s * s * pb.x, z = w * w * pa.z + 2 * w * s * cz + s * s * pb.z;
              let tx = 2 * w * (cx - pa.x) + 2 * s * (pb.x - cx), tz = 2 * w * (cz - pa.z) + 2 * s * (pb.z - cz);
              const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
              for (const off of [-0.95, 0, 0.95]) if (this.rowClearance(x - tz * off, z + tx * off) <= 0.05) { ok = false; break; }
            }
          }
        }
      }
    }
    this._turn.set(key, ok);
    return ok;
  }

  // Edges leaving node n other than `cur`, respecting oneway (an edge may also be a short stub: see nextEdge). A turn
  // whose lane join would leave the carriageway is not offered unless it is the only way on (then traffic keeps it:
  // a stranded car is worse than a wide one).
  exits(n, cur) {
    const all = (this.adj.get(n) || []).filter((e) => e !== cur && (!e.oneway || e.from === n));
    const ok = all.filter((e) => this.turnClear(cur, e, n));
    return ok.length ? ok : all;
  }

  // Dead ends for traffic ('edgeId:dir'): a street travelled in a direction whose far node has no way on (a cul-de-sac
  // or a one-way into a corner), and anything from which only such streets lead on. Traffic never turns into one when
  // there's another way and is never spawned heading into one: there it could only stop, or U-turn — and a U-turn at
  // the end of a narrow alley ran up onto the plaza behind it (measured: cars parked 5-14 m off Natoma's dead end).
  // Fixed point, because the trap of a trap is a trap.
  traps() {
    if (this._traps) return this._traps;
    const set = new Set();
    for (let changed = true; changed;) {
      changed = false;
      for (const e of this.edges) for (const dir of e.oneway ? [1] : [1, -1]) {
        const id = `${e.id}:${dir}`;
        if (set.has(id)) continue;
        const node = dir > 0 ? e.to : e.from;
        const out = this.exits(node, e);
        if (out.every((o) => set.has(`${o.id}:${o.from === node ? 1 : -1}`))) { set.add(id); changed = true; }
      }
    }
    return (this._traps = set);
  }

  // Pick a next edge at node n, not going back along `cur`; respects oneway. Short stubs are valid choices (the
  // junction search walks past them); a dead end (traps) is not, unless it is the only way on. At a dead end itself
  // there is no next edge: null (traffic stops there and is recycled out of view, see LaneAI.advance).
  nextEdge(n, cur, rnd = Math.random()) {
    const traps = this.traps();
    const list = this.exits(n, cur);
    const open = list.filter((e) => !traps.has(`${e.id}:${e.from === n ? 1 : -1}`));
    const pick = open.length ? open : list;
    if (!pick.length) return null;
    const e = pick[Math.floor(rnd * pick.length) % pick.length];
    return { e, dir: e.from === n ? 1 : -1 };
  }

  nodePos(n) { const p = this.nodes.get(n); return p ? { x: p[0], y: p[1], z: p[2] } : null; }

  /**
   * A* route as street legs [{e, dir, s0, s1}] (s along the direction of travel), for a car at (x0, z0) heading
   * (hx, hz) to the point (x1, z1). It starts from where the car is on its street, in the direction
   * it is going: the first leg runs from the car to the junction ahead (or, with a 25 m penalty, back the other way —
   * a turn-round), not from whichever end of the street is nearer, which could be behind the car. `start` ({e, dir})
   * pins the street the car is on (a car crossing a junction box is nearest to whichever street, which flips). The last
   * leg runs on `ext(e, dir)` metres past the target along its street (a number, or a function of the last street and
   * the direction it is driven: so it only runs on the way a moving target is going). One-way rules are
   * ignored (pursuers). Returns { legs, key } or null.
   */
  routeLegs(x0, z0, hx, hz, x1, z1, start = null, ext = 0, maxIter = 4000) {
    let a;
    if (start) {
      const pr = this.project(start.e, x0, z0);
      a = { e: start.e, dir: start.dir, s: start.dir > 0 ? pr.s : start.e.len - pr.s };
    } else {
      const n = this.nearestEdge(x0, z0, 80);
      if (!n) return null;
      const dir = hx * n.dx + hz * n.dz >= 0 ? 1 : -1;
      a = { e: n.e, dir, s: dir > 0 ? n.s : n.e.len - n.s };
    }
    const b = this.nearestEdge(x1, z1, 80);
    if (!b) return null;
    const UTURN = 25, ea = a.e, eb = b.e, extOf = typeof ext === 'function' ? ext : () => ext;
    const nodeAhead = a.dir > 0 ? ea.to : ea.from, nodeBehind = a.dir > 0 ? ea.from : ea.to;
    const goalOf = new Map([[eb.from, { extra: b.s, dir: 1 }], [eb.to, { extra: eb.len - b.s, dir: -1 }]]);
    if (eb.from === eb.to) goalOf.set(eb.from, { extra: b.s, dir: 1 });
    let best = null; // { cost, legs }
    const consider = (cost, legs) => { if (!best || cost < best.cost) best = { cost, legs }; };
    // target on the car's own street: straight ahead, or behind (turn round)
    if (ea === eb) {
      const tS = a.dir > 0 ? b.s : eb.len - b.s;
      if (tS >= a.s) consider(tS - a.s, [{ e: ea, dir: a.dir, s0: a.s, s1: tS + extOf(ea, a.dir) }]);
      else consider(a.s - tS + UTURN, [{ e: ea, dir: -a.dir, s0: ea.len - a.s, s1: ea.len - tS + extOf(ea, -a.dir) }]);
    }
    // through the graph from the junction ahead (or behind, turning round first)
    const g = new Map(), came = new Map(), open = new Map(), first = new Map();
    const h = (n) => { const p = this.nodePos(n); return p ? Math.hypot(p.x - x1, p.z - z1) : 0; };
    const seed = (n, cost, leg) => { if (cost < (g.get(n) ?? Infinity)) { g.set(n, cost); first.set(n, leg); open.set(n, cost + h(n)); } };
    seed(nodeAhead, ea.len - a.s, { e: ea, dir: a.dir, s0: a.s, s1: ea.len });
    seed(nodeBehind, a.s + UTURN, { e: ea, dir: -a.dir, s0: ea.len - a.s, s1: ea.len });
    let it = 0;
    while (open.size && it++ < maxIter) {
      let cur = null, f = Infinity;
      for (const [n, v] of open) if (v < f) { f = v; cur = n; }
      if (best && f >= best.cost) break;
      open.delete(cur);
      const gl = goalOf.get(cur);
      if (gl) {
        const legs = [];
        let n = cur;
        while (came.has(n)) { const c = came.get(n); legs.push({ e: c.e, dir: c.e.from === c.n ? 1 : -1, s0: 0, s1: c.e.len }); n = c.n; }
        legs.push(first.get(n));
        legs.reverse();
        legs.push({ e: eb, dir: gl.dir, s0: 0, s1: gl.extra + extOf(eb, gl.dir) });
        consider(g.get(cur) + gl.extra, legs);
      }
      for (const e of this.adj.get(cur) || []) {
        const nb = e.from === cur ? e.to : e.from;
        const ng = g.get(cur) + e.len;
        if (ng < (g.get(nb) ?? Infinity)) { g.set(nb, ng); came.set(nb, { n: cur, e }); first.delete(nb); open.set(nb, ng + h(nb)); }
      }
    }
    if (!best) return null;
    return { legs: best.legs, key: best.legs.map((l) => `${l.e.id}:${l.dir}`).join(',') };
  }

  randomLaneSpot(rnd = Math.random) {
    const traps = this.traps();
    for (let k = 0; k < 50; k++) {
      const e = this.edges[Math.floor(rnd() * this.edges.length)];
      if (e.len < 30) continue;
      const dir = e.oneway ? 1 : rnd() < 0.5 ? 1 : -1;
      if (traps.has(`${e.id}:${dir}`)) continue; // never spawn a car that can only run into a dead end
      return { e, dir, lane: Math.floor(rnd() * this.lanesFor(e, dir)), s: 10 + rnd() * (e.len - 20) };
    }
    return null;
  }
}

export { hash01 };
