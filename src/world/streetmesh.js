// Lane markings (clipped outside intersection radii), curbed sidewalks with colliders, zebra crossings.
// Sidewalk tops are WALK (peds/player); hard CURB lips are car-only so raycast wheels cannot climb the slab.
import * as THREE from 'three';
import { groundY, addTrimesh, G } from '../core/physics.js';
import { toonMat } from '../core/toon.js';
import { loadTex } from '../core/assets.js';
import { PAL } from '../core/config.js';
import { CURB, CURB_LIP, CURB_LIP_HALF, WALK_W } from './roadnet.js';

class Strip {
  constructor() { this.p = []; this.c = []; this.i = []; this.n = []; this.vc = 0; }
  quad(a, b, c, d, col, up = true) {
    const base = this.vc;
    for (const v of [a, b, c, d]) { this.p.push(v[0], v[1], v[2]); this.c.push(col.r, col.g, col.b); }
    // normal from geometry
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    let flip = false;
    if (up && ny < 0) flip = true;
    if (flip) { nx = -nx; ny = -ny; nz = -nz; }
    for (let k = 0; k < 4; k++) this.n.push(nx, ny, nz);
    if (flip) this.i.push(base, base + 2, base + 1, base, base + 3, base + 2);
    else this.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.vc += 4;
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}

// Strips bucketed into 250 m tiles so each tile's mesh frustum-culls on its own.
class TiledStrip {
  constructor() { this.tiles = new Map(); }
  quad(a, ...rest) {
    const k = Math.floor(a[0] / 250) + ':' + Math.floor(a[2] / 250);
    let t = this.tiles.get(k); if (!t) { t = new Strip(); this.tiles.set(k, t); }
    t.quad(a, ...rest);
  }
  meshes(mat) { return [...this.tiles.values()].filter((t) => t.vc).map((t) => { const m = new THREE.Mesh(t.geo(), mat); m.receiveShadow = true; return m; }); }
}

// Resample an edge between s0..s1 every `step` m, returning points with tangent and ground y.
function resample(net, e, s0, s1, step, yfn) {
  const out = [];
  const n = Math.max(1, Math.ceil((s1 - s0) / step));
  for (let k = 0; k <= n; k++) {
    const s = s0 + ((s1 - s0) * k) / n;
    const p = net.sample(e, s, {});
    p.s = s;
    out.push(p);
  }
  return out;
}

export function buildStreets(net, scene) {
  const white = new THREE.Color(PAL.lane), yellow = new THREE.Color(PAL.laneYellow);
  const mk = new TiledStrip();
  const walk = new TiledStrip();
  const curbCol = new THREE.Color(PAL.curb), walkCol = new THREE.Color(PAL.sidewalk);
  const gyCache = (x, z, fallback) => { const y = groundY(x, z, 200); return y === null ? fallback : y; };
  let walkCut = 0;

  for (const e of net.edges) {
    const r0 = net.nodeR.get(e.from) || 0, r1 = net.nodeR.get(e.to) || 0;
    const s0 = Math.min(e.len / 2, r0 + 1), s1 = Math.max(e.len / 2, e.len - r1 - 1);
    if (s1 - s0 < 2) continue;
    const pts = resample(net, e, s0, s1, 4);
    const ys = pts.map((p) => gyCache(p.x, p.z, p.y));
    // centre line: double yellow for two-way, lane dashes otherwise
    const lines = [];
    if (!e.oneway) {
      lines.push({ off: -0.12, w: 0.11, col: yellow, dash: false }, { off: 0.12, w: 0.11, col: yellow, dash: false });
      const per = Math.max(1, Math.floor(e.lanes / 2));
      const lw = Math.min(3.3, e.half / per);
      for (let k = 1; k < per; k++) { lines.push({ off: k * lw, w: 0.12, col: white, dash: true }, { off: -k * lw, w: 0.12, col: white, dash: true }); }
    } else {
      const lw = Math.min(3.3, e.width / e.lanes);
      for (let k = 1; k < e.lanes; k++) lines.push({ off: (k - e.lanes / 2) * lw, w: 0.12, col: white, dash: true });
    }
    // edge lines
    lines.push({ off: e.half - 0.35, w: 0.12, col: white, dash: false }, { off: -(e.half - 0.35), w: 0.12, col: white, dash: false });
    for (const L of lines) {
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k], b = pts[k + 1];
        if (L.dash && (Math.floor(a.s / 3) % 3 !== 0)) continue;
        const ya = ys[k] + 0.03, yb = ys[k + 1] + 0.03;
        const ra = [-a.dz, a.dx], rb = [-b.dz, b.dx];
        const h = L.w / 2;
        mk.quad(
          [a.x + ra[0] * (L.off - h), ya, a.z + ra[1] * (L.off - h)], [b.x + rb[0] * (L.off - h), yb, b.z + rb[1] * (L.off - h)],
          [b.x + rb[0] * (L.off + h), yb, b.z + rb[1] * (L.off + h)], [a.x + ra[0] * (L.off + h), ya, a.z + ra[1] * (L.off + h)], L.col);
      }
    }
    // sidewalks + curbs on both sides. A quad that would lie on another street's carriageway (merges, dual
    // carriageways, skewed crossings) is not built: ~6 % of the slab used to sit on live lanes, where cars either
    // climbed it mid-road or (with WALK being foot-only) sank through it.
    const onRoad = (...ps) => ps.some((q) => net.rowClearance(q[0], q[2]) < -0.3);
    for (const side of [1, -1]) {
      const inner = e.half, outer = e.half + WALK_W;
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k], b = pts[k + 1];
        const ra = [-a.dz * side, a.dx * side], rb = [-b.dz * side, b.dx * side];
        const ya = ys[k], yb = ys[k + 1];
        const ai = [a.x + ra[0] * inner, ya + CURB, a.z + ra[1] * inner], bi = [b.x + rb[0] * inner, yb + CURB, b.z + rb[1] * inner];
        const ao = [a.x + ra[0] * outer, ya + CURB, a.z + ra[1] * outer], bo = [b.x + rb[0] * outer, yb + CURB, b.z + rb[1] * outer];
        if (onRoad(ai, bi, bo, ao)) { walkCut++; continue; }
        walk.quad(ai, bi, bo, ao, walkCol);
        // curb face (vertical), facing the road
        const aiL = [ai[0], ya - 0.1, ai[2]], biL = [bi[0], yb - 0.1, bi[2]];
        walk.quad(aiL, biL, bi, ai, curbCol, false);
        // outer edge: blend the raised slab back down (or up) to the ground behind it with a short ramp, so a car that
        // runs wide never beaches its chassis on a hidden ledge
        const ex = outer + 1.2;
        const ae = [a.x + ra[0] * ex, 0, a.z + ra[1] * ex], be = [b.x + rb[0] * ex, 0, b.z + rb[1] * ex];
        ae[1] = gyCache(ae[0], ae[2], ya) + 0.01; be[1] = gyCache(be[0], be[2], yb) + 0.01;
        if ((Math.abs(ae[1] - ao[1]) > 0.03 || Math.abs(be[1] - bo[1]) > 0.03) && !onRoad(ae, be)) walk.quad(ao, bo, be, ae, walkCol);
      }
      // the slab's two open ends (clipped at junction corners) ramp down to the ground too: no step to beach on
      for (const [k, sgn] of [[0, -1], [pts.length - 1, 1]]) {
        const a = pts[k], ra = [-a.dz * side, a.dx * side], ya = ys[k];
        const i0 = [a.x + ra[0] * inner, ya + CURB, a.z + ra[1] * inner], o0 = [a.x + ra[0] * outer, ya + CURB, a.z + ra[1] * outer];
        const tx = a.dx * sgn * 1.4, tz = a.dz * sgn * 1.4;
        const i1 = [i0[0] + tx, 0, i0[2] + tz], o1 = [o0[0] + tx, 0, o0[2] + tz];
        i1[1] = gyCache(i1[0], i1[2], ya) + 0.01; o1[1] = gyCache(o1[0], o1[2], ya) + 0.01;
        if (!onRoad(i0, o0, o1, i1)) walk.quad(i0, o0, o1, i1, walkCol);
      }
    }
  }
  // Fix curb face orientation: they should face the road; Strip.quad with up=false keeps geometric winding,
  // so render sidewalks double-sided for the vertical faces only (cheap: single material, DoubleSide).
  const mkMeshes = mk.meshes(toonMat({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }, { key: 'marks' }));
  const walkTex = loadTex('polyhaven-textures/hexagonal_concrete_paving/hexagonal_concrete_paving_color_1k.jpg');
  const walkMat = toonMat({ vertexColors: true, side: THREE.DoubleSide }, {
    key: 'walk',
    hooks: {
      uniforms: { uWalkTex: { value: walkTex } },
      vertPars: 'varying vec3 vWP;', vertWorld: 'vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      fragPars: 'uniform sampler2D uWalkTex; varying vec3 vWP;',
      afterColor: `{ vec3 t = texture2D(uWalkTex, vWP.xz / 1.6).rgb; float l = sqrt(dot(t, vec3(0.299,0.587,0.114)));
        diffuseColor.rgb *= clamp(mix(1.0, l / 0.62, 0.55), 0.7, 1.2); }`,
    },
  });
  const walkMeshes = walk.meshes(walkMat);
  scene.add(...mkMeshes, ...walkMeshes);
  // Sidewalk tops / ramps: WALK membership, never cars. Raycast wheels + chassis cannot treat the 0.15 m slab as ground.
  for (const m of walkMeshes) {
    addTrimesh(
      new Float32Array(m.geometry.attributes.position.array),
      new Uint32Array(m.geometry.index.array),
      G.WALK,
      0.9,
      (G.PED | G.PLAYER | G.STATIC | G.WALK | G.PROP | G.BOUNDARY),
    );
  }
  // Hard kerb lips along every edge + arcs that close open junction plazas (car-only).
  const lips = buildCurbLips(net);
  console.info(`[streets] curb lips: ${lips.edge} edge segs (${lips.edgeCut} cut inside other streets), ${lips.corners} corner kerbs (${lips.skippedCorners} skipped) → ${lips.colliders} tiles (car-only); sidewalks on WALK, ${walkCut} slab quads cut off other carriageways`);
  return { markings: mkMeshes, sidewalks: walkMeshes, curbLips: lips };
}

/**
 * Builds invisible car-only kerb walls as tiled trimeshes (not per-metre cuboids) along
 * carriageway edges and around junction apexes so angled hits deflect instead of mounting
 * the sidewalk or corner plaza.
 *
 * Args:
 *   net: RoadNet with edges, nodeR, and node positions
 *
 * Returns:
 *   { edge: number, junction: number, colliders: number } segment and collider counts
 */
function buildCurbLips(net) {
  const lips = new TiledStrip();
  const col = new THREE.Color(PAL.curb);
  let edgeSegs = 0, edgeCut = 0, junctionSegs = 0, corners = 0, skippedCorners = 0;
  const gy = (x, z, fb) => groundY(x, z, 200) ?? fb;

  // Vertical wall quad facing the carriageway: bottom slightly below ground, top at CURB_LIP.
  const wallQuad = (ax, az, ay, bx, bz, by) => {
    const y0a = ay - 0.08, y1a = ay + CURB_LIP;
    const y0b = by - 0.08, y1b = by + CURB_LIP;
    lips.quad([ax, y0a, az], [bx, y0b, bz], [bx, y1b, bz], [ax, y1a, az], col, false);
  };

  // Edge lips: same clipped span as the sidewalk ribbon, inset slightly into the carriageway.
  // Each lip's two junction-end points are kept so the corner kerbs below can join them.
  const lat = (e) => e.half - CURB_LIP_HALF * 0.35;
  const ends = new Map(); // node id -> [{ e, x, z, y, ox, oz }] lip end points at that node (o = outward road dir)
  const addEnd = (nid, rec) => { if (!ends.has(nid)) ends.set(nid, []); ends.get(nid).push(rec); };
  for (const e of net.edges) {
    const r0 = net.nodeR.get(e.from) || 0, r1 = net.nodeR.get(e.to) || 0;
    const s0 = Math.min(e.len / 2, r0 + 1), s1 = Math.max(e.len / 2, e.len - r1 - 1);
    if (s1 - s0 < 2) continue;
    const pts = resample(net, e, s0, s1, 4);
    const L = lat(e);
    for (const side of [1, -1]) {
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k], b = pts[k + 1];
        const ax = a.x - a.dz * side * L, az = a.z + a.dx * side * L;
        const bx = b.x - b.dz * side * L, bz = b.z + b.dx * side * L;
        // where this kerb line runs into another street's carriageway (merges, dual carriageways, crossings at
        // unsignalled nodes) there is no kerb: a lip there would be an invisible wall across that street's lanes
        if (net.rowClearance(ax, az) < -0.5 || net.rowClearance(bx, bz) < -0.5) { edgeCut++; continue; }
        wallQuad(ax, az, gy(ax, az, a.y), bx, bz, gy(bx, bz, b.y));
        edgeSegs++;
      }
      // lip end points at each junction, with the direction pointing away from that node along the road
      const a = pts[0], b = pts[pts.length - 1];
      const ax = a.x - a.dz * side * L, az = a.z + a.dx * side * L;
      const bx = b.x - b.dz * side * L, bz = b.z + b.dx * side * L;
      addEnd(e.from, { e, x: ax, z: az, y: gy(ax, az, a.y), ox: a.dx, oz: a.dz });
      addEnd(e.to, { e, x: bx, z: bz, y: gy(bx, bz, b.y), ox: -b.dx, oz: -b.dz });
    }
  }

  // Corner kerbs: at each degree>=3 junction, join every kerb-lip end to the lip end of the neighbouring street
  // (going round the node) with a curve through the point where their two kerb lines meet. This closes the corner
  // plaza without crossing any carriageway (the earlier node-radius arcs started on street centrelines and walled
  // off half of every lane at every junction).
  for (const [nid, list] of ends) {
    if ((net.deg.get(nid) || 0) < 3 || list.length < 4) continue;
    const node = net.nodes.get(nid);
    if (!node) continue;
    const nx = node[0], nz = node[2];
    // order lip ends by angle around the node; ends of the same street are adjacent, the gaps between
    // different streets are the corners
    const ang = (p) => Math.atan2(p.x - nx, p.z - nz);
    const sorted = [...list].sort((p, q) => ang(p) - ang(q));
    for (let i = 0; i < sorted.length; i++) {
      const p = sorted[i], q = sorted[(i + 1) % sorted.length];
      if (p.e === q.e) continue; // the two kerbs of one street: that gap is its carriageway
      let span = ang(q) - ang(p); if (span <= 0) span += Math.PI * 2;
      if (span > Math.PI * 1.6) { skippedCorners++; continue; }
      // control point: where kerb line p (through p, along -o_p toward the node) meets kerb line q
      const dpx = -p.ox, dpz = -p.oz, dqx = -q.ox, dqz = -q.oz;
      const den = dpx * dqz - dpz * dqx;
      let cx, cz;
      if (Math.abs(den) < 0.08) { cx = (p.x + q.x) / 2; cz = (p.z + q.z) / 2; } // parallel kerbs: straight run
      else {
        const t = ((q.x - p.x) * dqz - (q.z - p.z) * dqx) / den;
        cx = p.x + dpx * t; cz = p.z + dpz * t;
        // a control point far beyond the lip ends means near-parallel streets: fall back to a straight run
        if (t < 0 || t > 25) { cx = (p.x + q.x) / 2; cz = (p.z + q.z) / 2; }
      }
      const len = Math.hypot(cx - p.x, cz - p.z) + Math.hypot(q.x - cx, q.z - cz);
      const steps = Math.max(2, Math.ceil(len / 1.5));
      const curve = [];
      for (let k = 0; k <= steps; k++) {
        const t = k / steps, u = 1 - t;
        curve.push({ x: u * u * p.x + 2 * u * t * cx + t * t * q.x, z: u * u * p.z + 2 * u * t * cz + t * t * q.z, t });
      }
      // never let a corner kerb cut into any carriageway (a third street, a skewed junction): skip that corner
      // rather than wall off a lane. The lip ends themselves sit ~4 cm inside the road edge.
      if (curve.some((c) => net.rowClearance(c.x, c.z) < -0.5)) { skippedCorners++; continue; }
      let prev = null;
      for (const c of curve) {
        const cur = { x: c.x, z: c.z, y: gy(c.x, c.z, (1 - c.t) * p.y + c.t * q.y) };
        if (prev) { wallQuad(prev.x, prev.z, prev.y, cur.x, cur.z, cur.y); junctionSegs++; }
        prev = cur;
      }
      corners++;
    }
  }

  // Invisible collision only — visual kerb stays the 0.15 m sidewalk face.
  const meshes = lips.meshes(new THREE.MeshBasicMaterial({ visible: false }));
  let colliders = 0;
  for (const m of meshes) {
    addTrimesh(
      new Float32Array(m.geometry.attributes.position.array),
      new Uint32Array(m.geometry.index.array),
      G.CURB,
      0.12,
      G.CAR,
    );
    m.geometry.dispose();
    colliders++;
  }
  return { edge: edgeSegs, edgeCut, junction: junctionSegs, corners, skippedCorners, colliders };
}

// Zebra crossings from paths.json footway=crossing edges.
export function buildCrossings(paths, net, scene) {
  const s = new TiledStrip();
  const col = new THREE.Color(PAL.lane);
  let count = 0;
  for (const e of paths.edges) {
    if (e.footway !== 'crossing' || !e.polyline || e.polyline.length < 2) continue;
    if (e['crossing:markings'] === false || e.crossing === 'unmarked') continue;
    const a = e.polyline[0], b = e.polyline[e.polyline.length - 1];
    const dx = b[0] - a[0], dz = b[2] - a[2]; const L = Math.hypot(dx, dz);
    if (L < 4 || L > 40) continue;
    const fx = dx / L, fz = dz / L; const rx = -fz, rz = fx;
    for (let t = 0.6; t < L - 0.4; t += 1.0) {
      const cx = a[0] + fx * t, cz = a[2] + fz * t;
      if (net.rowClearance(cx, cz) > 0.2) continue; // stripes only on the carriageway
      const y = groundY(cx, cz, 200); if (y === null) continue;
      const hw = 1.6, hl = 0.25, yy = y + 0.03;
      s.quad([cx - rx * hw - fx * hl, yy, cz - rz * hw - fz * hl], [cx + rx * hw - fx * hl, yy, cz + rz * hw - fz * hl],
        [cx + rx * hw + fx * hl, yy, cz + rz * hw + fz * hl], [cx - rx * hw + fx * hl, yy, cz - rz * hw + fz * hl], col);
      count++;
    }
  }
  const ms = s.meshes(toonMat({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }, { key: 'marks' }));
  if (ms.length) scene.add(...ms);
  return { meshes: ms, count };
}
