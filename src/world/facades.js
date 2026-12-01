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
        float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
        struct ShopF { float glass; float refl; float handle; float kick; float door; vec3 goods; float lamp; float open; };
        // one shop = 3 bays (9.6 m); bay 0..2, the door bay is chosen per shop
        ShopF shopfront(vec2 uv, float seed) {
          ShopF f; f.glass = 0.0; f.refl = 0.0; f.handle = 0.0; f.kick = 0.0; f.door = 0.0; f.goods = vec3(0.0); f.lamp = 0.0; f.open = 0.0;
          float shop = floor(uv.x / 9.6);
          float hs = h21(vec2(shop, seed * 13.0));
          float bayI = floor(uv.x / 3.2), bay = fract(uv.x / 3.2);
          float doorBay = floor(hs * 3.0);
          f.door = step(abs(mod(bayI, 3.0) - doorBay), 0.1);
          float inBay = step(0.06, bay) * step(bay, 0.94);
          float top = 3.2;
          float bottom = mix(0.5, 0.03, f.door);
          float doorW = step(0.25, bay) * step(bay, 0.75);
          f.glass = inBay * step(bottom, uv.y) * step(uv.y, top) * (1.0 - step(2.55, uv.y) * step(uv.y, 2.63));
          if (f.door > 0.5) { f.glass *= mix(1.0, doorW, step(uv.y, 2.5)); }
          f.kick = inBay * step(uv.y, 0.5) * (1.0 - f.door);
          f.handle = f.door * step(0.68, bay) * step(bay, 0.7) * step(0.9, uv.y) * step(uv.y, 1.5);
          // sky reflection: a soft diagonal streak drifting across the glass
          float d = fract((uv.x * 0.8 + uv.y * 0.9) / 6.0 + hs);
          f.refl = smoothstep(0.0, 0.12, d) * (1.0 - smoothstep(0.12, 0.3, d)) * 0.9 + 0.12 * smoothstep(1.2, 3.2, uv.y);
          // display goods behind the glass (not in the door): little coloured stacks on two shelves
          // each shop stocks differently: item width, height and gaps vary by shop and by item
          float gw = 0.22 + 0.4 * fract(hs * 5.7);
          float gx = floor(uv.x / gw), gy = floor((uv.y - 0.6) / 0.55);
          float gh = h21(vec2(gx, gy + shop * 7.0 + seed));
          float itemH = 0.25 + 0.6 * fract(gh * 3.1);
          float shelfEdge = step(0.6, uv.y) * step(uv.y, 1.75) * step(fract((uv.y - 0.6) / 0.55), 0.06);
          float onShelf = step(0.6, uv.y) * step(uv.y, 1.75) * step(1.0 - itemH, 1.0 - fract((uv.y - 0.6) / 0.55)) * step(0.08, fract((uv.y - 0.6) / 0.55)) * step(fract(uv.x / gw), 0.55 + 0.35 * gh) * step(0.3, gh);
          vec3 pal = gh < 0.5 ? mix(vec3(1.0, 0.45, 0.45), vec3(0.45, 0.75, 1.0), gh * 2.0) : mix(vec3(1.0, 0.85, 0.4), vec3(0.6, 1.0, 0.65), gh * 2.0 - 1.0);
          f.goods = (pal * onShelf + vec3(0.5, 0.42, 0.34) * shelfEdge) * (1.0 - f.door) * f.glass;
          // pendant lamps hanging inside near the top
          f.lamp = f.glass * step(abs(fract(uv.x / 1.6) - 0.5), 0.07) * step(2.15, uv.y) * step(uv.y, 2.35);
          // a coral OPEN sign in the door glass
          f.open = f.door * step(0.3, bay) * step(bay, 0.7) * step(1.55, uv.y) * step(uv.y, 1.85) * step(0.3, hs);
          return f;
        }`,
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
        // storefront: dark plate glass, a sky-reflection streak, a door per shop, kick plate and a fascia band
        if (store > 0.5) {
          ShopF sf = shopfront(vUvM, seed);
          vec3 frame = mix(diffuseColor.rgb * 0.5, vec3(0.16, 0.14, 0.2), 0.55);
          vec3 glass = mix(vec3(0.025, 0.028, 0.05), vec3(0.11, 0.13, 0.2), sf.refl);
          vec3 c = mix(frame, glass, sf.glass);
          c = mix(c, vec3(0.86, 0.8, 0.68), sf.handle);
          c = mix(c, diffuseColor.rgb * 0.62, sf.kick);
          if (vUvM.y > 3.4) c = mix(diffuseColor.rgb, vec3(0.93, 0.9, 0.84), 0.45);
          diffuseColor.rgb = c;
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
          // shopfronts: goods, pendant lamps and an OPEN sign glow through the dark glass; warm fill at night
          float storeZone = uStore * isWall * (1.0 - step(4.2, vUvM.y));
          if (storeZone > 0.5) {
            ShopF sf = shopfront(vUvM, seed);
            vec3 warm = mix(vec3(1.0, 0.78, 0.52), vec3(1.0, 0.62, 0.45), fract(seed * 9.1));
            vec3 e = sf.goods * (0.22 + 0.6 * uNight) + warm * sf.lamp * (0.55 + 1.2 * uNight);
            e += vec3(1.0, 0.36, 0.37) * sf.open * (0.6 + 1.6 * uNight);
            // per-shop night fill: some closed (dark), others dim to bright, graded down from the ceiling — never one flat sheet
            float hsN = h21(vec2(floor(vUvM.x / 9.6), seed * 13.0 + 5.0));
            float open = step(0.3, hsN) * (0.35 + 0.65 * fract(hsN * 7.3));
            e *= mix(0.35, 1.0, step(0.3, hsN));
            e += warm * sf.glass * (1.0 - sf.door * 0.6) * uNight * open * (0.04 + 0.16 * smoothstep(1.0, 3.0, vUvM.y));
            totalEmissiveRadiance += e;
          }
          totalEmissiveRadiance += winE * isWall * uNight;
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
