// Extrude buildings.json footprints into toon facades: metre-space UVs, per-building role colour,
// cornice band and roof slab. One draw call per (tile, height band).
import * as THREE from 'three';
import { ShapeUtils } from 'three';
import { PAL, VICTORIAN, DOWNTOWN, TOWER } from '../core/config.js';
import { toonMat } from '../core/toon.js';
import { loadTex } from '../core/assets.js';
import { hash01 } from '../utils/math.js';

const BANDS = [
  { name: 'low', max: 16, tex: 'Facade018A/Facade018A_1K-JPG_Color.jpg', em: 'Facade018B/Facade018B_1K-JPG_Emission.jpg', hue: 0.15 },
  { name: 'mid', max: 55, tex: 'Facade019A/Facade019A_1K-JPG_Color.jpg', em: 'Facade019B/Facade019B_1K-JPG_Emission.jpg', hue: 0.2 },
  { name: 'tower', max: 1e9, tex: 'Facade020A/Facade020A_1K-JPG_Color.jpg', em: 'Facade020B/Facade020B_1K-JPG_Emission.jpg', hue: 0.25 },
];
const TILE = 320;
const TRIM_LOW = new THREE.Color(0xF6EEDF);
const ROOF = new THREE.Color(0x5B5368);

function facadeMaterial(band) {
  const map = loadTex('ambientcg-textures/' + band.tex);
  const em = loadTex('ambientcg-textures/' + band.em, { srgb: true });
  const uniforms = { uFacade: { value: map }, uWinMask: { value: em }, uHueKeep: { value: band.hue }, uStore: { value: 1 } }; // every band gets a glazed ground floor (tower lobbies too)
  const mat = toonMat({ vertexColors: true }, {
    key: 'facade',
    hooks: {
      uniforms,
      vertPars: 'attribute vec3 aInfo; varying vec3 vInfo; varying vec2 vUvM;',
      vertBegin: 'vInfo = aInfo; vUvM = uv;',
      fragPars: `uniform sampler2D uFacade; uniform sampler2D uWinMask; uniform float uHueKeep; uniform float uStore;
        varying vec3 vInfo; varying vec2 vUvM;
        float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }`,
      afterColor: `
        float kind = vInfo.x; float seed = vInfo.y;
        vec2 tuv = vUvM / 13.0;
        vec3 tex = texture2D(uFacade, tuv).rgb;
        float lum = sqrt(dot(tex, vec3(0.299, 0.587, 0.114)));
        vec3 detail = mix(vec3(lum), sqrt(tex), uHueKeep) / 0.5;
        float isWall = 1.0 - step(0.5, kind);
        float store = isWall * uStore * (1.0 - step(4.2, vUvM.y));
        diffuseColor.rgb *= mix(vec3(1.0), clamp(detail, 0.62, 1.2), isWall * (1.0 - store) * 0.5);
        // crisp window panes by day: the night emission map doubles as the window mask; panes take a
        // violet-blue glass tone with a sky reflection that brightens toward each pane's top, frames stay role colour
        {
          float wm = smoothstep(0.06, 0.22, dot(texture2D(uWinMask, tuv).rgb, vec3(0.333)));
          float upperW = isWall * (1.0 - store) * step(4.2 * uStore, vUvM.y);
          vec2 cellUv = fract(vUvM * (6.0 / 13.0));
          vec3 glassDay = mix(vec3(0.20, 0.22, 0.34), vec3(0.52, 0.58, 0.74), smoothstep(0.25, 0.9, cellUv.y) * 0.7);
          glassDay = mix(glassDay, vec3(0.78, 0.66, 0.6), step(0.86, fract(h21(floor(vUvM * (6.0 / 13.0)) + seed) * 5.3)) * 0.5);
          diffuseColor.rgb = mix(diffuseColor.rgb, glassDay, wm * upperW * 0.8 * (1.0 - uNight * 0.6));
        }
        // storefront: glass bays with mullions + a trim band
        if (store > 0.5) {
          float bayI = floor(vUvM.x / 3.2);
          float bay = fract(vUvM.x / 3.2);
          float mull = step(0.07, bay) * step(bay, 0.93);
          float isDoor = step(0.66, fract(bayI * 0.37 + seed * 3.1));
          float top = isDoor > 0.5 ? 2.5 : 3.25;
          float glassY = step(isDoor > 0.5 ? 0.02 : 0.55, vUvM.y) * step(vUvM.y, top);
          float transom = step(2.55, vUvM.y) * step(vUvM.y, 2.65) * (1.0 - isDoor);
          float g = mull * glassY * (1.0 - transom);
          // warm interior read: shelves of goods + a soft reflection band
          float shelf = step(0.82, fract(vUvM.y * 1.6)) * step(vUvM.y, 2.4) * (1.0 - isDoor);
          vec3 interior = mix(vec3(0.17, 0.15, 0.25), vec3(0.36, 0.27, 0.30), smoothstep(0.4, 2.6, vUvM.y));
          interior = mix(interior, vec3(0.55, 0.42, 0.30), shelf * 0.5);
          float refl = smoothstep(0.0, 0.25, fract((vUvM.x + vUvM.y * 0.6) / 5.0)) * (1.0 - smoothstep(0.25, 0.4, fract((vUvM.x + vUvM.y * 0.6) / 5.0)));
          vec3 glassCol = interior + refl * vec3(0.18, 0.2, 0.26);
          vec3 frame = mix(diffuseColor.rgb * 0.55, vec3(0.16, 0.14, 0.2), 0.5);
          // glass is dark and mostly unlit by the sun; its interior reads through the emissive term below
          diffuseColor.rgb = mix(frame, glassCol * 0.22, g);
          if (vUvM.y < 0.55 && isDoor < 0.5) diffuseColor.rgb = diffuseColor.rgb * 0.7;
          if (vUvM.y > 3.4) diffuseColor.rgb = mix(diffuseColor.rgb / 0.55, vec3(0.93,0.9,0.84), 0.45);
        }`,
      emissive: `
        {
          float kind = vInfo.x; float seed = vInfo.y;
          float isWall = 1.0 - step(0.5, kind);
          vec2 cell = floor(vUvM * (6.0 / 13.0));
          float r = h21(cell + seed * 17.0);
          float win = smoothstep(0.08, 0.3, dot(texture2D(uWinMask, vUvM / 13.0).rgb, vec3(0.333)));
          float lit = step(r, 0.86);
          vec3 tint = mix(vec3(1.0, 0.85, 0.63), vec3(1.0, 0.69, 0.29), fract(r * 7.13));
          tint = mix(tint, vec3(1.0, 0.62, 0.6), step(0.82, fract(r * 3.7)) * 0.6);
          float bright = 0.55 + 0.45 * fract(r * 11.7);
          float upper = step(4.2 * uStore, vUvM.y);
          vec3 winE = tint * win * lit * bright * 0.95 * upper;
          // storefront glow at night
          float store = uStore * (1.0 - step(4.2, vUvM.y)) * step(0.5, vUvM.y) * step(vUvM.y, 3.3);
          float bay = fract(vUvM.x / 3.2); store *= step(0.06, bay) * step(bay, 0.94);
          vec3 storeE = mix(vec3(1.0, 0.8, 0.55), vec3(1.0, 0.6, 0.45), fract(seed * 9.1)) * store * 0.5;
          totalEmissiveRadiance += (winE + storeE) * isWall * uNight;
          // by day: a soft warm interior (shelves, lit counters) seen through the shop glass
          float shelfD = step(0.8, fract(vUvM.y * 1.6)) * step(vUvM.y, 2.4);
          vec3 dayIn = mix(vec3(0.12, 0.09, 0.12), vec3(0.34, 0.22, 0.14), shelfD) * (0.8 + 0.4 * fract(seed * 7.7 + floor(vUvM.x / 3.2) * 0.31));
          totalEmissiveRadiance += dayIn * store * isWall * (1.0 - uNight);
        }`,
    },
  });
  mat.emissive = new THREE.Color(0, 0, 0);
  return mat;
}

class GeoBuilder {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.info = []; this.idx = []; this.vc = 0; }
  quad(a, b, c, d, nrm, uvs, col, kind, seed) {
    const base = this.vc;
    for (let i = 0; i < 4; i++) {
      const v = [a, b, c, d][i];
      this.p.push(v[0], v[1], v[2]); this.n.push(nrm[0], nrm[1], nrm[2]);
      this.uv.push(uvs[i * 2], uvs[i * 2 + 1]); this.c.push(col.r, col.g, col.b); this.info.push(kind, seed, 0);
    }
    this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    this.vc += 4;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aInfo', new THREE.Float32BufferAttribute(this.info, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

function offsetRing(fp, d) {
  const n = fp.length, out = [];
  for (let i = 0; i < n; i++) {
    const p0 = fp[(i - 1 + n) % n], p1 = fp[i], p2 = fp[(i + 1) % n];
    let ax = p1[0] - p0[0], az = p1[1] - p0[1]; let la = Math.hypot(ax, az) || 1; ax /= la; az /= la;
    let bx = p2[0] - p1[0], bz = p2[1] - p1[1]; let lb = Math.hypot(bx, bz) || 1; bx /= lb; bz /= lb;
    // outward normals for CCW ring in (x,z) with y up: (dz, -dx)
    const n1x = az, n1z = -ax, n2x = bz, n2z = -bx;
    let mx = n1x + n2x, mz = n1z + n2z; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
    const cos = Math.max(0.35, mx * n1x + mz * n1z);
    out.push([p1[0] + (mx * d) / cos, p1[1] + (mz * d) / cos]);
  }
  return out;
}

export function buildFacades(buildings, scene) {
  const mats = BANDS.map(facadeMaterial);
  const tiles = new Map();
  const footprints = [];
  for (const b of buildings) {
    if (!b.footprint || b.footprint.length < 3) continue;
    if (b.type === 'roof') continue;
    let fp = b.footprint.map((p) => [p[0], p[1]]);
    const l = fp.length;
    if (fp[0][0] === fp[l - 1][0] && fp[0][1] === fp[l - 1][1]) fp.pop();
    // signed area in (x,z); we want the orientation where (dz,-dx) points outward
    let area = 0;
    for (let i = 0; i < fp.length; i++) { const a = fp[i], c = fp[(i + 1) % fp.length]; area += a[0] * c[1] - c[0] * a[1]; }
    if (area < 0) fp.reverse();
    const h = Math.max(3, b.height_m || 8);
    const base = b.base_m ?? 0;
    const bi = BANDS.findIndex((B) => h < B.max);
    const seed = hash01(b.osm_id || footprints.length);
    const role = bi === 0 ? VICTORIAN : bi === 1 ? DOWNTOWN : TOWER;
    const col = new THREE.Color(role[Math.floor(seed * role.length) % role.length]);
    col.offsetHSL((hash01(seed * 91) - 0.5) * 0.02, (hash01(seed * 37) - 0.5) * 0.08, (hash01(seed * 53) - 0.5) * 0.06);
    const cx = b.centroid ? b.centroid[0] : fp[0][0], cz = b.centroid ? b.centroid[1] : fp[0][1];
    const key = Math.floor(cx / TILE) + ':' + Math.floor(cz / TILE) + ':' + bi;
    if (!tiles.has(key)) tiles.set(key, { gb: new GeoBuilder(), bi });
    const gb = tiles.get(key).gb;
    footprints.push({ fp, base, top: base + h, h, type: b.type, cx, cz });

    const y0 = base - 4, top = base + h;
    // walls
    let u = 0;
    for (let i = 0; i < fp.length; i++) {
      const a = fp[i], c = fp[(i + 1) % fp.length];
      const dx = c[0] - a[0], dz = c[1] - a[1]; const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      const nx = dz / len, nz = -dx / len;
      gb.quad([a[0], y0, a[1]], [c[0], y0, c[1]], [c[0], top, c[1]], [a[0], top, a[1]], [nx, 0, nz],
        [u, y0 - base, u + len, y0 - base, u + len, h, u, h], col, 0, seed);
      u += len;
    }
    // cornice band (not on towers) and roof slab
    if (bi < 2 || h < 90) {
      const depth = bi === 0 ? 0.45 : 0.6;
      const off = offsetRing(fp, depth);
      const cb = top - (bi === 0 ? 0.9 : 1.3), ct = top - 0.25;
      const tc = bi === 0 ? TRIM_LOW : col.clone().multiplyScalar(0.86);
      for (let i = 0; i < fp.length; i++) {
        const j = (i + 1) % fp.length;
        const a = off[i], c = off[j], ia = fp[i], ic = fp[j];
        const dx = c[0] - a[0], dz = c[1] - a[1]; const len = Math.hypot(dx, dz) || 1;
        const nx = dz / len, nz = -dx / len;
        gb.quad([a[0], cb, a[1]], [c[0], cb, c[1]], [c[0], ct, c[1]], [a[0], ct, a[1]], [nx, 0, nz], [0, 0, len, 0, len, 1, 0, 1], tc, 1, seed);
        gb.quad([ia[0], cb, ia[1]], [ic[0], cb, ic[1]], [c[0], cb, c[1]], [a[0], cb, a[1]], [0, -1, 0], [0, 0, 1, 0, 1, 1, 0, 1], tc, 1, seed);
        gb.quad([a[0], ct, a[1]], [c[0], ct, c[1]], [ic[0], ct, ic[1]], [ia[0], ct, ia[1]], [0, 1, 0], [0, 0, 1, 0, 1, 1, 0, 1], tc, 1, seed);
      }
    }
    // roof slab
    try {
      const contour = fp.map((p) => new THREE.Vector2(p[0], p[1]));
      const tris = ShapeUtils.triangulateShape(contour, []);
      const ry = top - 0.05;
      const base0 = gb.vc;
      for (const p of fp) {
        gb.p.push(p[0], ry, p[1]); gb.n.push(0, 1, 0); gb.uv.push(p[0], p[1]);
        gb.c.push(ROOF.r, ROOF.g, ROOF.b); gb.info.push(2, seed, 0);
      }
      gb.vc += fp.length;
      for (const t of tris) {
        const A = fp[t[0]], B = fp[t[1]], C = fp[t[2]];
        // y component of (B-A)x(C-A) in (x,y,z) with y up: (Bz-Az)(Cx-Ax) - (Bx-Ax)(Cz-Az)
        const ny = (B[1] - A[1]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[1] - A[1]);
        if (ny >= 0) gb.idx.push(base0 + t[0], base0 + t[1], base0 + t[2]);
        else gb.idx.push(base0 + t[0], base0 + t[2], base0 + t[1]);
      }
    } catch (e) { /* skip degenerate roofs */ }
  }
  const group = new THREE.Group();
  group.name = 'facades';
  for (const { gb, bi } of tiles.values()) {
    const m = new THREE.Mesh(gb.build(), mats[bi]);
    m.castShadow = true; m.receiveShadow = true;
    m.userData.noFade = true;
    group.add(m);
  }
  scene.add(group);
  return { group, footprints, mats };
}
