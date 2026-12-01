// Lane markings (clipped outside intersection radii), curbed sidewalks with colliders, zebra crossings.
import * as THREE from 'three';
import { groundY, addTrimesh, G } from '../core/physics.js';
import { toonMat } from '../core/toon.js';
import { loadTex } from '../core/assets.js';
import { PAL } from '../core/config.js';
import { CURB, WALK_W } from './roadnet.js';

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
    // sidewalks + curbs on both sides (skip highways-ish wide primaries? keep all)
    for (const side of [1, -1]) {
      const inner = e.half, outer = e.half + WALK_W;
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k], b = pts[k + 1];
        const ra = [-a.dz * side, a.dx * side], rb = [-b.dz * side, b.dx * side];
        const ya = ys[k], yb = ys[k + 1];
        const ai = [a.x + ra[0] * inner, ya + CURB, a.z + ra[1] * inner], bi = [b.x + rb[0] * inner, yb + CURB, b.z + rb[1] * inner];
        const ao = [a.x + ra[0] * outer, ya + CURB, a.z + ra[1] * outer], bo = [b.x + rb[0] * outer, yb + CURB, b.z + rb[1] * outer];
        walk.quad(ai, bi, bo, ao, walkCol);
        // curb face (vertical), facing the road
        const aiL = [ai[0], ya - 0.1, ai[2]], biL = [bi[0], yb - 0.1, bi[2]];
        walk.quad(aiL, biL, bi, ai, curbCol, false);
        // outer edge: blend the raised slab back down (or up) to the ground behind it with a short ramp, so a car that
        // runs wide never beaches its chassis on a hidden ledge
        const ex = outer + 1.2;
        const ae = [a.x + ra[0] * ex, 0, a.z + ra[1] * ex], be = [b.x + rb[0] * ex, 0, b.z + rb[1] * ex];
        ae[1] = gyCache(ae[0], ae[2], ya) + 0.01; be[1] = gyCache(be[0], be[2], yb) + 0.01;
        if (Math.abs(ae[1] - ao[1]) > 0.03 || Math.abs(be[1] - bo[1]) > 0.03) walk.quad(ao, bo, be, ae, walkCol);
      }
      // the slab's two open ends (clipped at junction corners) ramp down to the ground too: no step to beach on
      for (const [k, sgn] of [[0, -1], [pts.length - 1, 1]]) {
        const a = pts[k], ra = [-a.dz * side, a.dx * side], ya = ys[k];
        const i0 = [a.x + ra[0] * inner, ya + CURB, a.z + ra[1] * inner], o0 = [a.x + ra[0] * outer, ya + CURB, a.z + ra[1] * outer];
        const tx = a.dx * sgn * 1.4, tz = a.dz * sgn * 1.4;
        const i1 = [i0[0] + tx, 0, i0[2] + tz], o1 = [o0[0] + tx, 0, o0[2] + tz];
        i1[1] = gyCache(i1[0], i1[2], ya) + 0.01; o1[1] = gyCache(o1[0], o1[2], ya) + 0.01;
        walk.quad(i0, o0, o1, i1, walkCol);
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
  // colliders for curbs and sidewalks
  for (const m of walkMeshes) addTrimesh(new Float32Array(m.geometry.attributes.position.array), new Uint32Array(m.geometry.index.array), G.STATIC, 0.9);
  return { markings: mkMeshes, sidewalks: walkMeshes };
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
