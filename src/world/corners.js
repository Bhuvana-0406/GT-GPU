// Junction corner geometry (pure: no three.js, no physics, so tools/check can validate it offline).
// Every sidewalk end at a degree>=3 junction is joined to the neighbouring street's sidewalk end, going round the
// node, by curves through the points where their kerb / lip / outer / ramp lines meet. buildStreets raises a
// kerbed corner slab on these curves and buildCurbLips puts the car-only lip on the same kerb line, so a car is
// only ever stopped by a kerb it can see.
import { WALK_W, CURB_LIP_HALF } from './roadnet.js';

// The along-street span [s0, s1] that gets a sidewalk slab and kerb lip (clipped at junction radii), or null.
export function slabSpan(net, e) {
  const r0 = net.nodeR.get(e.from) || 0, r1 = net.nodeR.get(e.to) || 0;
  const s0 = Math.min(e.len / 2, r0 + 1), s1 = Math.max(e.len / 2, e.len - r1 - 1);
  return s1 - s0 < 2 ? null : [s0, s1];
}

// Does a raised sidewalk quad (corners a, b, c, d as [x, y, z]) overlap any carriageway by more than 0.3 m?
// Samples a 5 x 5 grid over the quad, not just its corners: a quad is ~4 m long, and on merges and short
// connectors a lane can pass under its middle with all four corners off-road (cars then sink through the slab).
export function quadOnRoad(net, a, b, c, d) {
  for (let u = 0; u <= 1; u += 0.25) {
    const x0 = a[0] + (b[0] - a[0]) * u, z0 = a[2] + (b[2] - a[2]) * u; // along the a-b edge
    const x1 = d[0] + (c[0] - d[0]) * u, z1 = d[2] + (c[2] - d[2]) * u; // along the d-c edge
    for (let v = 0; v <= 1; v += 0.25) {
      if (net.rowClearance(x0 + (x1 - x0) * v, z0 + (z1 - z0) * v) < -0.3) return true;
    }
  }
  return false;
}

// Lateral offset of the car-only kerb lip from the street centreline (a few cm inside the visual kerb).
export const lipLat = (e) => e.half - CURB_LIP_HALF * 0.35;

// Identifies one sidewalk end: street, which end, which side.
export const endKey = (e, atFrom, side) => `${e.id}:${atFrom ? 'f' : 't'}:${side}`;

// Quadratic bezier p -> q through control point c, sampled at n+1 points (t = 0..1).
function bez(p, c, q, n) {
  const out = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, u = 1 - t;
    out.push({ x: u * u * p.x + 2 * u * t * c.x + t * t * q.x, z: u * u * p.z + 2 * u * t * c.z + t * t * q.z, t });
  }
  return out;
}

// Where line (p + s*dp) meets line (q + s*dq); the midpoint for near-parallel or far-off meets (straight run).
function meet(p, dp, q, dq) {
  const den = dp.x * dq.z - dp.z * dq.x;
  if (Math.abs(den) > 0.08) {
    const t = ((q.x - p.x) * dq.z - (q.z - p.z) * dq.x) / den;
    if (t >= 0 && t <= 25) return { x: p.x + dp.x * t, z: p.z + dp.z * t };
  }
  return { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 };
}

/**
 * Builds the corner kerbs for every junction.
 *
 * A corner is kept only where its lip stays out of every carriageway (it may graze its own two streets' edges by
 * a few cm) and no part of the raised slab behind it — sampled across its whole area, not just its edges — sits on
 * any carriageway. When part of a corner runs onto another street's lanes (skewed junctions, merges, short
 * connectors) only that part is dropped: the rest is kept as one or more pieces that run on from the sidewalk
 * ends, so a car cutting the corner is stopped by a kerb it can see wherever one fits. A corner with no usable
 * stretch at all is skipped — open paving, never an invisible wall.
 *
 * Args:
 *   net: RoadNet (edges, nodes, deg, nodeR, sample, rowClearance).
 *
 * Returns:
 *   { corners: [{ kerb, lip, outer, ramp, keys }], skipped } — each curve a list of {x, z, y, t} with the same
 *   sample count; keys are the endKey()s of the sidewalk ends this piece runs on from (one or both).
 */
export function cornerKerbs(net) {
  const ends = new Map(); // node id -> sidewalk ends at that node
  for (const e of net.edges) {
    const span = slabSpan(net, e);
    if (!span) continue;
    for (const [atFrom, s] of [[true, span[0]], [false, span[1]]]) {
      const a = net.sample(e, s, {});
      const nid = atFrom ? e.from : e.to;
      const d = atFrom ? { x: -a.dx, z: -a.dz } : { x: a.dx, z: a.dz }; // along the road, toward the node
      for (const side of [1, -1]) {
        const nx = -a.dz * side, nz = a.dx * side; // outward normal for this side
        const at = (L) => ({ x: a.x + nx * L, z: a.z + nz * L, y: a.y });
        if (!ends.has(nid)) ends.set(nid, []);
        ends.get(nid).push({
          e, d, key: endKey(e, atFrom, side),
          kerb: at(e.half), lip: at(lipLat(e)), outer: at(e.half + WALK_W), ramp: at(e.half + WALK_W + 1.2),
        });
      }
    }
  }
  const corners = [];
  let skipped = 0;
  for (const [nid, list] of ends) {
    if ((net.deg.get(nid) || 0) < 3 || list.length < 4) continue;
    const node = net.nodes.get(nid);
    if (!node) continue;
    // order sidewalk ends by angle round the node: the two ends of one street are adjacent (its carriageway lies
    // between them); the gaps between different streets are the corners
    const ang = (p) => Math.atan2(p.kerb.x - node[0], p.kerb.z - node[2]);
    const sorted = [...list].sort((p, q) => ang(p) - ang(q));
    for (let i = 0; i < sorted.length; i++) {
      const p = sorted[i], q = sorted[(i + 1) % sorted.length];
      if (p.e === q.e) continue;
      let span = ang(q) - ang(p); if (span <= 0) span += Math.PI * 2;
      if (span > Math.PI * 1.6) { skipped++; continue; }
      const kc = meet(p.kerb, p.d, q.kerb, q.d);
      const len = Math.hypot(kc.x - p.kerb.x, kc.z - p.kerb.z) + Math.hypot(q.kerb.x - kc.x, q.kerb.z - kc.z);
      const n = Math.max(2, Math.ceil(len / 1.5));
      const curve = (k) => bez(p[k], meet(p[k], p.d, q[k], q.d), q[k], n).map((c) => ({ ...c, y: (1 - c.t) * p[k].y + c.t * q[k].y }));
      const kerb = curve('kerb'), lip = curve('lip'), outer = curve('outer'), ramp = curve('ramp');
      // per-cell clearance: a cell either fits or not, so a corner half on another street keeps the half that fits
      const ok = [];
      for (let k = 0; k < n; k++) ok.push(cellClear(net, kerb, lip, outer, k));
      if (ok.every(Boolean)) { corners.push({ kerb, lip, outer, ramp, keys: [p.key, q.key] }); continue; }
      // keep only runs of clear cells that run on from a sidewalk end; a mid-corner island joins neither
      // sidewalk, so it is dropped rather than left standing in the junction mouth
      let kept = 0;
      for (let k = 0; k < n;) {
        let j = k; while (j + 1 < n && ok[j + 1] === ok[k]) j++;
        if (ok[k]) {
          const keys = [];
          if (k === 0) keys.push(p.key);
          if (j === n - 1) keys.push(q.key);
          if (keys.length) {
            const cut = (c) => c.slice(k, j + 2);
            corners.push({ kerb: cut(kerb), lip: cut(lip), outer: cut(outer), ramp: cut(ramp), keys });
            kept++;
          }
        }
        k = j + 1;
      }
      if (!kept) skipped++;
    }
  }
  return { corners, skipped };
}

// One cell (samples k..k+1) of a corner: the lip (incl. the chord between its samples) may graze a road edge by
// < 0.5 m; the slab between the kerb and outer curves may not overlap any carriageway by more than 0.3 m anywhere
// (sampled on a 5 x 4 grid, including the kerb line itself, whose straight chords between samples can cut toward
// the road).
function cellClear(net, kerb, lip, outer, k) {
  for (const i of [k, k + 1]) if (net.rowClearance(lip[i].x, lip[i].z) < -0.5) return false;
  if (net.rowClearance((lip[k].x + lip[k + 1].x) / 2, (lip[k].z + lip[k + 1].z) / 2) < -0.5) return false;
  for (const a of [0, 0.25, 0.5, 0.75, 1]) {
    // a point a of the way along this cell, at lateral fractions between kerb (0) and outer (1)
    const kx = kerb[k].x + (kerb[k + 1].x - kerb[k].x) * a, kz = kerb[k].z + (kerb[k + 1].z - kerb[k].z) * a;
    const ox = outer[k].x + (outer[k + 1].x - outer[k].x) * a, oz = outer[k].z + (outer[k + 1].z - outer[k].z) * a;
    for (const b of [0, 0.15, 0.5, 1]) {
      if (net.rowClearance(kx + (ox - kx) * b, kz + (oz - kz) * b) < -0.3) return false;
    }
  }
  return true;
}
