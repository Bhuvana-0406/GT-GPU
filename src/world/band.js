// The street band (pure: no three.js, no physics, so tools/check and tools/band-audit.mjs can rebuild it in Node).
// One layout for everything that lines a street, derived from the RoadNet carriageway (half-width, lane poses,
// rowClearance) and the WALK_W sidewalk band beyond it. Lane paint, the kerb, street furniture, walk lines and
// spawn / mission spots all take their offsets from here instead of each keeping its own `half + N`.
import { WALK_W } from './roadnet.js';

/** Two sidewalk bands need this much room: a median narrower than this has no sidewalk in it. */
export const MEDIAN_MIN = 2 * WALK_W;

/**
 * Depths into the sidewalk band, metres out from the carriageway edge (the kerb line, rowClearance 0):
 *   edgeLine   the white edge line, on the carriageway just inside the kerb
 *   kerb       at the kerb line: signal poles at junction corners
 *   furniture  the kerbside furniture zone: lamps, meters, hydrants, signals, street trees, news boxes, racks, scooters
 *   wide       deep furniture whose back still sits in the furniture zone (bus shelters, food carts)
 *   walk       the clear walking line people use (kerbside walk lines, the player's spawn, people set down)
 *   frontage   the strip along the back of the slab: benches, planters, trash cans, things left against shop fronts
 */
export const ZONE = { edgeLine: -0.35, kerb: 0.6, furniture: 0.8, wide: 1.4, walk: 1.9, frontage: WALK_W - 0.55 };

/**
 * Lateral distance across one street (edge half-width) from a point `depth` beyond its kerb on one side to `depth2`
 * beyond the kerb on the other: carriageway + both band depths, for a spot on the far sidewalk seen from the near one.
 */
export const acrossStreet = (half, depth, depth2) => 2 * half + depth + depth2;

/**
 * Lane paint for one street, as offsets to the right of its from -> to direction: the centre double yellow on a
 * two-way street and a white dashed divider halfway between every pair of neighbouring lanes, at the lane centres
 * RoadNet.lanePose drives (laneOffset), so no divider is painted where traffic runs (the old paint used its own
 * 3.3 m lane width against laneOffset's 3.0 m one and its kerbside clamp: 243 dividers lay under the cars).
 */
export function laneLines(net, e) {
  const out = [];
  if (!e.oneway) {
    out.push({ off: -0.12, w: 0.11, yellow: true, dash: false, kind: 'centre' }, { off: 0.12, w: 0.11, yellow: true, dash: false, kind: 'centre' });
    const per = net.lanesFor(e, 1);
    for (let k = 0; k < per - 1; k++) {
      const m = (net.laneOffset(e, 1, k) + net.laneOffset(e, 1, k + 1)) / 2;
      out.push({ off: m, w: 0.12, dash: true, kind: 'lane' }, { off: -m, w: 0.12, dash: true, kind: 'lane' });
    }
  } else {
    for (let k = 0; k < e.lanes - 1; k++) {
      const a = net.laneOffset(e, 1, k), b = net.laneOffset(e, 1, k + 1);
      if (b - a > 0.5) out.push({ off: (a + b) / 2, w: 0.12, dash: true, kind: 'lane' });
    }
  }
  return out;
}

/**
 * Divided-road detection, from the RoadNet edges themselves (no OSM divider tag in the data): two one-way edges of the
 * same street that run abreast in opposite directions with less than MEDIAN_MIN between their carriageway edges are one
 * corridor - the halves of a dual carriageway (Drumm, 4th, 3rd, Market, Mission, Washington...), not two streets.
 * Returns a Map edge id -> { 1: intervals, -1: intervals } of `s` along the edge (the side facing the partner), where
 * the carriageway edge faces the other half with no room for a median between them. Callers keep sidewalks and the
 * white edge line on the OUTSIDE only there, and fill the median with asphalt (roadnet.medianStrips).
 */
export function dualInner(net) {
  if (net._dualInner) return net._dualInner;
  const byName = new Map();
  for (const e of net.edges) if (e.oneway && e.len >= 8) {
    if (!byName.has(e.name)) byName.set(e.name, []);
    byName.get(e.name).push(e);
  }
  const out = new Map();
  const last = new Map(); // edge id -> the previous accepted sample, for the median strip between them
  const quads = [];
  const add = (e, side, s0, s1) => {
    let m = out.get(e.id); if (!m) { m = { 1: [], [-1]: [] }; out.set(e.id, m); }
    const list = m[side], last = list[list.length - 1];
    if (last && Math.abs(last[1] - s0) < 1e-6) last[1] = s1; else list.push([s0, s1]);
  };
  const tmp = [];
  for (const [name, list] of byName) {
    if (list.length < 2) continue;
    for (const a of list) {
      for (let s = 2; s <= a.len - 2; s += 4) {
        const p = net.sample(a, s, {});
        // the nearest point abreast on another edge of the same name (same-segment normal, not round a bend)
        let best = null;
        for (const g of net.grid.query(p.x, p.z, 30, tmp)) {
          const b = g.e;
          if (b === a || b.name !== name || !b.oneway) continue;
          const dx = g.bx - g.ax, dz = g.bz - g.az, l2 = dx * dx + dz * dz || 1;
          const t = ((p.x - g.ax) * dx + (p.z - g.az) * dz) / l2;
          if (t < 0 || t > 1) continue;
          const qx = g.ax + dx * t, qz = g.az + dz * t, d = Math.hypot(qx - p.x, qz - p.z);
          const ux = dx / Math.sqrt(l2), uz = dz / Math.sqrt(l2);
          if (p.dx * ux + p.dz * uz > -0.7) continue; // same direction: not the other half
          if (Math.abs((p.dx * (qx - p.x) + p.dz * (qz - p.z)) / (d || 1)) > 0.3) continue; // not abreast
          const gap = d - a.half - b.half;
          if (gap < MEDIAN_MIN && (!best || d < best.d)) best = { d, qx, qz, gap, b, ux, uz };
        }
        if (!best) continue;
        const side = Math.sign((best.qx - p.x) * -p.dz + (best.qz - p.z) * p.dx) || 1; // partner on a's right (+1) or left
        add(a, side, s, Math.min(a.len, s + 4)); // the other half marks its facing side in its own pass
        // the strip between this kerb line and the other half's kerb line, for the asphalt that fills the median
        const pK = [p.x - p.dz * side * a.half, p.z + p.dx * side * a.half];
        const qK = [best.qx + ((p.x - best.qx) / best.d) * best.b.half, best.qz + ((p.z - best.qz) / best.d) * best.b.half];
        const prev = last.get(a.id);
        // only where there is room: two overlapping carriageways (gap < 0) have no median to fill
        if (prev && prev.side === side && s > prev.s && s - prev.s <= 6 && best.gap > 0.05
          && net.rowClearance((pK[0] + qK[0]) / 2, (pK[1] + qK[1]) / 2) > -0.005
          && net.rowClearance((prev.pK[0] + prev.qK[0]) / 2, (prev.pK[1] + prev.qK[1]) / 2) > -0.005) quads.push([prev.pK, pK, qK, prev.qK]);
        last.set(a.id, { side, s, pK, qK });
      }
    }
  }
  net._dualInner = out;
  net._medianQuads = quads;
  return out;
}

/** The median asphalt of every dual carriageway: quads [[x, z] x 4] between the two kerb lines (dualInner). */
export function medianStrips(net) {
  dualInner(net);
  return net._medianQuads;
}

/** Is `s` on side `side` of edge `e` inside a dual-carriageway median (dualInner)? */
export function isInner(net, e, side, s, inner = dualInner(net)) {
  const m = inner.get(e.id);
  if (!m) return false;
  const list = m[side];
  for (const [a, b] of list) if (s >= a - 0.01 && s <= b + 0.01) return true;
  return false;
}
