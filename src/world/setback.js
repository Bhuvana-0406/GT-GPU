// Building setbacks: pull every footprint wall back behind the carriageway + sidewalk band, using the same
// Right-of-Way measure the rest of the game trusts (RoadNet.rowClearance: distance to the nearest carriageway edge).
// Pure data, no rendering: RoadNet runs it in its constructor, so the game, tools/check and tools/navmesh.mjs all see
// the same trimmed footprints.

function area(fp) {
  let a = 0;
  for (let i = 0; i < fp.length; i++) { const p = fp[i], q = fp[(i + 1) % fp.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}

// Proper crossing of segments ab and cd (shared end points do not count).
function segCross(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
}

function simple(fp) {
  const n = fp.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    if (segCross(fp[i], fp[(i + 1) % n], fp[j], fp[(j + 1) % n])) return false;
  }
  return true;
}

// Drop vertices that sit within `tol` of the line through their neighbours (repeat until none), and near-duplicates.
function simplify(fp, tol) {
  let pts = fp.slice();
  for (let changed = true; changed && pts.length > 3;) {
    changed = false;
    for (let i = 0; i < pts.length && pts.length > 3; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length], p = pts[i], b = pts[(i + 1) % pts.length];
      const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
      const off = l < 1e-6 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / l;
      const dot = (p[0] - a[0]) * dx + (p[1] - a[1]) * dz;
      if (off < tol && dot > -tol * l && dot < l * l + tol * l) { pts.splice(i, 1); changed = true; i--; }
    }
  }
  return pts;
}

// Nearest carriageway: clearance and the unit direction away from it.
function away(net, x, z) {
  const segs = net.grid.query(x, z, 20, net._tmp);
  let best = 1e9, ux = 0, uz = 0;
  for (const s of segs) {
    const dx = s.bx - s.ax, dz = s.bz - s.az, l2 = dx * dx + dz * dz || 1;
    let t = ((x - s.ax) * dx + (z - s.az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = s.ax + dx * t, qz = s.az + dz * t, d = Math.hypot(x - qx, z - qz), c = d - s.e.half;
    if (c < best) {
      best = c;
      if (d > 1e-6) { ux = (x - qx) / d; uz = (z - qz) / d; } else { const l = Math.sqrt(l2); ux = -dz / l; uz = dx / l; }
    }
  }
  return { c: best, ux, uz };
}

/**
 * Trims each footprint in `net.footprints` (in place, `f.fp`) so no wall stands within `need` m of a carriageway.
 * Walls near a street are densified to 2 m vertices, each vertex is pushed straight away from its nearest
 * carriageway until clear (iterated, so a corner between two streets settles behind both), then straight runs are
 * re-merged. A footprint that would fold over itself, keep less than a third of its area or still have carriageway
 * running through its interior (it spans the street) is dropped. Returns counts for DONE.md / tools/check.
 */
export function setbackFootprints(net, need) {
  const stats = { trimmed: 0, dropped: 0, spanning: 0, folded: 0, shrunk: 0, kept: 0 };
  const kept = [];
  for (const f of net.footprints) {
    let fp = f.fp.map((p) => [p[0], p[1]]);
    if (fp.length > 3 && fp[0][0] === fp[fp.length - 1][0] && fp[0][1] === fp[fp.length - 1][1]) fp.pop();
    const s0 = area(fp), a0 = Math.abs(s0);
    // densify the walls that come within reach of a street
    const dense = [];
    let near = false;
    for (let i = 0; i < fp.length; i++) {
      const a = fp[i], b = fp[(i + 1) % fp.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      dense.push(a);
      const n = Math.ceil(L / 2);
      let wallNear = away(net, a[0], a[1]).c < need + 2 || away(net, b[0], b[1]).c < need + 2;
      for (let k = 1; k < n && !wallNear; k++) wallNear = away(net, a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n).c < need + 2;
      if (!wallNear) continue;
      near = true;
      for (let k = 1; k < n; k++) dense.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    }
    if (!near) { kept.push(f); continue; }
    let moved = false;
    for (let it = 0; it < 10; it++) {
      let any = false;
      for (const p of dense) {
        const r = away(net, p[0], p[1]);
        if (r.c < need) { const m = need - r.c + 0.05; p[0] += r.ux * m; p[1] += r.uz * m; any = true; }
      }
      if (!any) break;
      moved = true;
    }
    if (!moved) { kept.push(f); continue; }
    fp = simplify(dense, 0.12);
    const a1 = area(fp) * Math.sign(s0);
    let bad = null;
    if (fp.length < 3 || a1 <= 0 || !simple(fp)) bad = 'folded';
    else if (a1 < a0 / 3 || a1 < 25) bad = 'shrunk';
    else {
      // a street through the middle (both walls clear, the interior not): sample the interior on a 1.5 m grid
      let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
      for (const p of fp) { x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]); x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]); }
      for (let x = x0 + 0.75; x < x1 && !bad; x += 1.5) for (let z = z0 + 0.75; z < z1 && !bad; z += 1.5) {
        if (net.rowClearance(x, z) < 0 && inPoly(x, z, fp)) bad = 'spanning';
      }
    }
    if (bad) { stats[bad]++; stats.dropped++; continue; }
    f.fp = fp;
    stats.trimmed++;
    kept.push(f);
  }
  stats.kept = kept.length;
  net.footprints = kept;
  return stats;
}

function inPoly(x, z, fp) {
  let inside = false;
  for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) {
    const xi = fp[i][0], zi = fp[i][1], xj = fp[j][0], zj = fp[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * The footprint records the game's RoadNet gets (and tools/check, tools/navmesh.mjs): buildings.json entries that are
 * not roof-only and have >= 3 points, closing point dropped, wound so (dz, -dx) points outward, with the per-building
 * seed, height band data and centroid that facades.js extrudes after the setback.
 */
export function footprintsFrom(buildings, hash) {
  const out = [];
  for (const b of buildings) {
    if (!b.footprint || b.footprint.length < 3) continue;
    if (b.type === 'roof') continue;
    const fp = b.footprint.map((p) => [p[0], p[1]]);
    const l = fp.length;
    if (fp[0][0] === fp[l - 1][0] && fp[0][1] === fp[l - 1][1]) fp.pop();
    if (area(fp) < 0) fp.reverse();
    const h = Math.max(3, b.height_m || 8), base = b.base_m ?? 0;
    out.push({ fp, base, top: base + h, h, type: b.type, cx: b.centroid ? b.centroid[0] : fp[0][0], cz: b.centroid ? b.centroid[1] : fp[0][1], seed: hash(b.osm_id || out.length) });
  }
  return out;
}
