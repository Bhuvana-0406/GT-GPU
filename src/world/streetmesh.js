// Lane markings (clipped outside intersection radii), curbed sidewalks with colliders, zebra crossings.
// Sidewalk tops are WALK (people stand on them, and car wheels once a car is on the pavement); invisible car-only
// CURB lips in front of every sidewalk edge stop a car on the carriageway before its wheels can reach a slab.
import * as THREE from 'three';
import { groundY, addTrimesh, G, phys } from '../core/physics.js';
import { toonMat } from '../core/toon.js';
import { loadTex } from '../core/assets.js';
import { PAL } from '../core/config.js';
import { CURB, CURB_LIP, WALK_W } from './roadnet.js';
import { cornerKerbs, slabSpan, lipLat, endKey, quadOnRoad } from './corners.js';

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

// Ground height at (x, z) from the physics ground ray, or `fallback` where the ray misses.
const groundAt = (x, z, fallback) => groundY(x, z, 200) ?? fallback;

// Resample an edge between s0..s1 every `step` m, returning points with tangent, the street polyline's y and `s`.
function resample(net, e, s0, s1, step) {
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
  let walkCut = 0;
  const { corners, skipped: cornersSkipped } = cornerKerbs(net);
  const cornered = new Set(corners.flatMap((c) => c.keys));
  const endLips = []; // slab ends with no corner: a car-only kerb across each (buildCurbLips)

  for (const e of net.edges) {
    const span = slabSpan(net, e);
    if (!span) continue;
    const pts = resample(net, e, span[0], span[1], 4);
    const ys = pts.map((p) => groundAt(p.x, p.z, p.y));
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
    // carriageways, skewed crossings, short connectors) is not built: ~6 % of the slab used to sit on live lanes,
    // where cars either climbed it mid-road or (with WALK being foot-only) sank through it.
    for (const side of [1, -1]) {
      const inner = e.half, outer = e.half + WALK_W;
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k], b = pts[k + 1];
        const ra = [-a.dz * side, a.dx * side], rb = [-b.dz * side, b.dx * side];
        const ya = ys[k], yb = ys[k + 1];
        const ai = [a.x + ra[0] * inner, ya + CURB, a.z + ra[1] * inner], bi = [b.x + rb[0] * inner, yb + CURB, b.z + rb[1] * inner];
        const ao = [a.x + ra[0] * outer, ya + CURB, a.z + ra[1] * outer], bo = [b.x + rb[0] * outer, yb + CURB, b.z + rb[1] * outer];
        if (quadOnRoad(net, ai, bi, bo, ao)) { walkCut++; continue; }
        walk.quad(ai, bi, bo, ao, walkCol);
        // curb face (vertical), facing the road
        const aiL = [ai[0], ya - 0.1, ai[2]], biL = [bi[0], yb - 0.1, bi[2]];
        walk.quad(aiL, biL, bi, ai, curbCol, false);
        // outer edge: blend the raised slab back down (or up) to the ground behind it with a short ramp, so a car that
        // runs wide never beaches its chassis on a hidden ledge
        const ex = outer + 1.2;
        const ae = [a.x + ra[0] * ex, 0, a.z + ra[1] * ex], be = [b.x + rb[0] * ex, 0, b.z + rb[1] * ex];
        ae[1] = groundAt(ae[0], ae[2], ya) + 0.01; be[1] = groundAt(be[0], be[2], yb) + 0.01;
        if ((Math.abs(ae[1] - ao[1]) > 0.03 || Math.abs(be[1] - bo[1]) > 0.03) && !quadOnRoad(net, ao, bo, be, ae)) walk.quad(ao, bo, be, ae, walkCol);
      }
      // Where no raised corner continues the sidewalk, the slab's open end closes with a kerb face: a visible
      // step a car cannot ride up, instead of the old 1.4 m ramp its wheels could climb from the junction mouth.
      for (const k of [0, pts.length - 1]) {
        if (cornered.has(endKey(e, k === 0, side))) continue;
        const a = pts[k], ra = [-a.dz * side, a.dx * side], ya = ys[k];
        const i0 = [a.x + ra[0] * inner, ya + CURB, a.z + ra[1] * inner], o0 = [a.x + ra[0] * outer, ya + CURB, a.z + ra[1] * outer];
        const iB = [i0[0], groundAt(i0[0], i0[2], ya) - 0.05, i0[2]], oB = [o0[0], groundAt(o0[0], o0[2], ya) - 0.05, o0[2]];
        if (quadOnRoad(net, i0, o0, oB, iB)) continue;
        walk.quad(i0, o0, oB, iB, curbCol, false);
        // car-only wall on the same line (buildCurbLips), so what stops a car is the kerb it can see
        endLips.push({ ax: i0[0], az: i0[2], ay: i0[1], bx: o0[0], bz: o0[2], by: o0[1] });
      }
    }
  }
  // Raised corner slabs: the sidewalk continues round each kerbed junction corner at kerb height, with a visible
  // kerb face along the same curve as the car-only lip. The corner used to be flat paving at road level, so the
  // lip read as an invisible wall; now what stops a car is a kerb you can see.
  for (const c of corners) {
    const at = (p, lift) => [p.x, groundAt(p.x, p.z, p.y) + lift, p.z];
    for (let k = 0; k < c.kerb.length - 1; k++) {
      const ki = at(c.kerb[k], CURB), kj = at(c.kerb[k + 1], CURB), oi = at(c.outer[k], CURB), oj = at(c.outer[k + 1], CURB);
      walk.quad(ki, kj, oj, oi, walkCol);
      walk.quad([ki[0], ki[1] - CURB - 0.1, ki[2]], [kj[0], kj[1] - CURB - 0.1, kj[2]], kj, ki, curbCol, false);
      const ri = at(c.ramp[k], 0.01), rj = at(c.ramp[k + 1], 0.01);
      if ((Math.abs(ri[1] - oi[1]) > 0.03 || Math.abs(rj[1] - oj[1]) > 0.03) && !quadOnRoad(net, oi, oj, rj, ri)) walk.quad(oi, oj, rj, ri, walkCol);
    }
  }
  // Kerb faces keep their geometric winding (Strip.quad with up=false), so they may face either way: the sidewalk
  // material is double-sided rather than fixing each face (cheap: single material, DoubleSide).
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
  // Sidewalk tops / ramps: WALK membership. The car chassis ignores them; car wheels stand on them (see CURB lips).
  for (const m of walkMeshes) {
    addTrimesh(
      new Float32Array(m.geometry.attributes.position.array),
      new Uint32Array(m.geometry.index.array),
      G.WALK,
      0.9,
      (G.PED | G.PLAYER | G.STATIC | G.WALK | G.PROP | G.BOUNDARY),
    );
  }
  // Hard kerb lips along every edge, every raised corner and every uncornered slab end (car-only).
  const lips = buildCurbLips(net, corners, endLips);
  console.info(`[streets] curb lips: ${lips.edge} edge segs (${lips.edgeCut} cut inside other streets), ${corners.length} raised corners (${cornersSkipped} skipped) → ${lips.colliders} tiles (car-only); sidewalks on WALK, ${walkCut} slab quads cut off other carriageways`);
  return { markings: mkMeshes, sidewalks: walkMeshes, curbLips: lips, corners: corners.length };
}

/**
 * Builds invisible car-only kerb walls as tiled trimeshes along carriageway edges and along the corner kerbs, so
 * angled hits deflect instead of mounting the sidewalk or corner slab.
 *
 * Args:
 *   net: RoadNet with edges, nodeR, and node positions
 *   corners: the cornerKerbs() list the raised corner slabs were built from
 *   endLips: slab ends with no corner to continue onto (see buildStreets), as {ax, az, ay, bx, bz, by}
 *
 * Returns:
 *   { edge, edgeCut, junction, colliders } segment and collider counts
 */
function buildCurbLips(net, corners, endLips) {
  const lips = new TiledStrip();
  const col = new THREE.Color(PAL.curb);
  let edgeSegs = 0, edgeCut = 0, junctionSegs = 0;

  // Vertical wall quad facing the carriageway: bottom slightly below ground, top at CURB_LIP.
  const wallQuad = (ax, az, ay, bx, bz, by) => {
    const y0a = ay - 0.08, y1a = ay + CURB_LIP;
    const y0b = by - 0.08, y1b = by + CURB_LIP;
    lips.quad([ax, y0a, az], [bx, y0b, bz], [bx, y1b, bz], [ax, y1a, az], col, false);
  };

  // Edge lips: same clipped span as the sidewalk ribbon, inset slightly into the carriageway.
  for (const e of net.edges) {
    const span = slabSpan(net, e);
    if (!span) continue;
    const pts = resample(net, e, span[0], span[1], 4);
    const L = lipLat(e);
    for (const side of [1, -1]) {
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k], b = pts[k + 1];
        const ax = a.x - a.dz * side * L, az = a.z + a.dx * side * L;
        const bx = b.x - b.dz * side * L, bz = b.z + b.dx * side * L;
        // where this kerb line runs into another street's carriageway (merges, dual carriageways, crossings at
        // unsignalled nodes) there is no kerb: a lip there would be an invisible wall across that street's lanes
        if (net.rowClearance(ax, az) < -0.5 || net.rowClearance(bx, bz) < -0.5) { edgeCut++; continue; }
        wallQuad(ax, az, groundAt(ax, az, a.y), bx, bz, groundAt(bx, bz, b.y));
        edgeSegs++;
      }
    }
  }

  // Corner kerbs: the same curves the raised corner slabs are built on (see cornerKerbs), so a car is only ever
  // stopped by a kerb it can see.
  for (const c of corners) {
    let prev = null;
    for (const k of c.lip) {
      const cur = { x: k.x, z: k.z, y: groundAt(k.x, k.z, k.y) };
      if (prev) { wallQuad(prev.x, prev.z, prev.y, cur.x, cur.z, cur.y); junctionSegs++; }
      prev = cur;
    }
  }
  // Uncornered slab ends: the end kerb face (see buildStreets) carries a car-only wall too, so a car cannot drive
  // up the end of the pavement where a corner was clipped away or skipped.
  for (const l of endLips) { wallQuad(l.ax, l.az, l.ay, l.bx, l.bz, l.by); junctionSegs++; }

  // Invisible collision only — the visual kerb is the 0.15 m sidewalk face. Each lip carries the contact-filter
  // hook that makes it one-way (see phys.hooks): it ignores cars already on the pavement.
  const meshes = lips.meshes(new THREE.MeshBasicMaterial({ visible: false }));
  let colliders = 0;
  for (const m of meshes) {
    const c = addTrimesh(
      new Float32Array(m.geometry.attributes.position.array),
      new Uint32Array(m.geometry.index.array),
      G.CURB,
      0.12,
      G.CAR,
    );
    c.setActiveHooks(phys.R.ActiveHooks.FILTER_CONTACT_PAIRS);
    phys.curbHandles.add(c.handle);
    m.geometry.dispose();
    colliders++;
  }
  // how far a point is from the nearest carriageway edge (> 0: on the pavement); vehicles use it for curbIgnore
  phys.rowClearance = (x, z) => net.rowClearance(x, z);
  return { edge: edgeSegs, edgeCut, junction: junctionSegs, colliders };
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
