// Extrude buildings.json footprints into toon facades: metre-space UVs, per-building role colour,
// cornice band and roof slab. One draw call per (tile, height band).
import * as THREE from 'three';
import { ShapeUtils } from 'three';
import { VICTORIAN, DOWNTOWN, TOWER } from '../core/config.js';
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
      vertPars: 'attribute vec3 aInfo; varying vec3 vInfo; varying vec2 vUvM; varying vec3 vWP; varying vec3 vWN;',
      vertBegin: 'vInfo = aInfo; vUvM = uv; vWN = normal;',
      vertWorld: 'vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      fragPars: `uniform sampler2D uFacade; uniform sampler2D uWinMask; uniform float uHueKeep; uniform float uStore;
        varying vec3 vInfo; varying vec2 vUvM; varying vec3 vWP; varying vec3 vWN;
        float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
        // Interior mapping: a box room behind each pane, entered at the glass. p = entry point in room metres (x along
        // the wall, y up, z = 0 at the glass), d = view direction in that frame (d.z > 0 into the room). Returns the hit
        // point and the face: 0 back wall, 1 side wall, 2 floor, 3 ceiling. One ray-box test, no textures.
        vec4 roomHit(vec3 p, vec3 d, vec3 size) {
          vec3 inv = 1.0 / max(abs(d), vec3(1e-4));
          float tx = (d.x > 0.0 ? size.x - p.x : p.x) * inv.x;
          float ty = (d.y > 0.0 ? size.y - p.y : p.y) * inv.y;
          float tz = (size.z - p.z) * inv.z;
          float t = min(min(tx, ty), tz);
          return vec4(p + d * t, t == tz ? 0.0 : (t == tx ? 1.0 : (d.y < 0.0 ? 2.0 : 3.0)));
        }
        // the eye ray in the wall's frame: x along the wall's u, y up, z into the building
        vec3 wallRay() {
          vec3 N = normalize(vWN); vec3 T = vec3(-N.z, 0.0, N.x);
          vec3 V = normalize(vWP - cameraPosition);
          return vec3(dot(V, T), V.y, max(-dot(V, N), 0.06));
        }
        // flat toon shading per face, a darker band at the back half of the walls and floor (depth reads as steps)
        float faceShade(vec4 h, float depth) {
          float s = h.w < 0.5 ? 1.0 : h.w < 1.5 ? 0.7 : h.w < 2.5 ? 0.52 : 0.86;
          return s * (h.w > 0.5 && h.w < 2.5 ? 1.0 - 0.22 * step(0.55, h.z / depth) : 1.0);
        }
        struct ShopF { float glass; float refl; float handle; float kick; float door; vec3 goods; float lamp; float open; vec3 room; float shade; };
        // one shop = 3 bays (9.6 m); bay 0..2, the door bay is chosen per shop. Behind the glass: a 4.5 m deep room
        // with shelves of goods on the back wall, a two-tone tiled floor, a counter and pendant lamps on the ceiling.
        ShopF shopfront(vec2 uv, float seed, vec3 rd) {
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
          // the room
          vec3 size = vec3(9.6, 3.3, 4.5);
          vec4 h = roomHit(vec3(uv.x - shop * 9.6, clamp(uv.y, 0.0, 3.29), 0.0), rd, size);
          f.shade = faceShade(h, size.z);
          vec3 wallC = mix(vec3(0.86, 0.8, 0.7), mix(vec3(0.62, 0.78, 0.86), vec3(0.9, 0.7, 0.66), step(0.5, fract(hs * 3.3))), step(0.4, fract(hs * 7.1)));
          vec3 floorC = mix(vec3(0.46, 0.4, 0.4), vec3(0.64, 0.6, 0.56), step(0.5, fract(floor(h.x / 0.6) * 0.5 + floor(h.z / 0.6) * 0.5)));
          f.room = h.w < 1.5 ? wallC : h.w < 2.5 ? floorC : vec3(0.92, 0.9, 0.86);
          // display goods on the back wall: coloured stacks on two shelves, each shop stocks differently
          float gw = 0.22 + 0.4 * fract(hs * 5.7);
          vec2 g = vec2(shop * 9.6 + h.x, h.y);
          float gx = floor(g.x / gw), gy = floor((g.y - 0.6) / 0.55);
          float gh = h21(vec2(gx, gy + shop * 7.0 + seed));
          float itemH = 0.25 + 0.6 * fract(gh * 3.1);
          float back = step(h.w, 0.5);
          float shelfEdge = back * step(0.6, g.y) * step(g.y, 1.75) * step(fract((g.y - 0.6) / 0.55), 0.06);
          float onShelf = back * step(0.6, g.y) * step(g.y, 1.75) * step(1.0 - itemH, 1.0 - fract((g.y - 0.6) / 0.55)) * step(0.08, fract((g.y - 0.6) / 0.55)) * step(fract(g.x / gw), 0.55 + 0.35 * gh) * step(0.3, gh);
          vec3 pal = gh < 0.5 ? mix(vec3(1.0, 0.45, 0.45), vec3(0.45, 0.75, 1.0), gh * 2.0) : mix(vec3(1.0, 0.85, 0.4), vec3(0.6, 1.0, 0.65), gh * 2.0 - 1.0);
          f.room = mix(f.room, vec3(0.5, 0.42, 0.34), shelfEdge);
          f.room = mix(f.room, pal, onShelf);
          // a counter standing on the floor 1.6 m in
          float counter = step(1.5, h.w) * step(h.w, 2.5) * step(abs(h.z - 1.6), 0.3) * step(abs(h.x - 2.0 - 5.0 * hs), 1.4);
          f.room = mix(f.room, vec3(0.3, 0.24, 0.28), counter);
          f.goods = (pal * onShelf + vec3(0.5, 0.42, 0.34) * shelfEdge) * (1.0 - f.door) * f.glass;
          // pendant lamps: pads on the ceiling every 1.6 m, in rows 1.5 m apart
          f.lamp = f.glass * step(2.5, h.w) * step(abs(fract(h.x / 1.6) - 0.5), 0.12) * step(abs(fract(h.z / 1.5) - 0.5), 0.14);
          // a coral OPEN sign in the door glass (on the glass, not in the room)
          f.open = f.door * step(0.3, bay) * step(bay, 0.7) * step(1.55, uv.y) * step(uv.y, 1.85) * step(0.3, hs);
          return f;
        }
        // upper-floor rooms: one per window cell (13/6 m), 2.8 m deep; back wall colour, a desk and a monitor
        vec3 officeRoom(vec2 uvM, float seed, vec3 rd, out float shade, out float lampM, out float screen) {
          vec2 cs = vec2(13.0 / 6.0);
          vec2 cid = floor(uvM / cs);
          float r = h21(cid + seed * 17.0);
          vec4 h = roomHit(vec3(fract(uvM / cs) * cs, 0.0), rd, vec3(cs, 2.8));
          shade = faceShade(h, 2.8);
          vec3 wallC = fract(r * 5.1) < 0.4 ? vec3(0.88, 0.8, 0.66) : fract(r * 5.1) < 0.7 ? vec3(0.7, 0.8, 0.86) : vec3(0.84, 0.72, 0.78);
          vec3 c = h.w < 1.5 ? wallC : h.w < 2.5 ? vec3(0.46, 0.4, 0.42) : vec3(0.95, 0.93, 0.9);
          float dx = cs.x * (0.3 + 0.4 * fract(r * 9.7));
          float desk = step(h.w, 0.5) * step(h.y, 0.75) * step(0.55, h.y) * step(abs(h.x - dx), 0.6);
          screen = step(h.w, 0.5) * step(0.8, h.y) * step(h.y, 1.15) * step(abs(h.x - dx), 0.28) * step(0.35, fract(r * 13.1));
          c = mix(c, vec3(0.3, 0.24, 0.28), desk);
          c = mix(c, vec3(0.2, 0.5, 0.62), screen);
          lampM = step(2.5, h.w) * step(abs(h.x - cs.x * 0.5), 0.35) * step(abs(h.z - 1.2), 0.5);
          return c;
        }`,
      afterColor: `
        float kind = vInfo.x; float seed = vInfo.y;
        vec2 tuv = vUvM / 13.0;
        vec3 tex = texture2D(uFacade, tuv).rgb;
        float lum = sqrt(dot(tex, vec3(0.299, 0.587, 0.114)));
        vec3 detail = mix(vec3(lum), sqrt(tex), uHueKeep) / 0.5;
        float isWall = 1.0 - step(0.5, kind);
        float store = isWall * uStore * (1.0 - step(4.2, vUvM.y));
        vec3 rayW = wallRay();
        // rooms light themselves: the interior goes out as emission (gIntE), so a sunlit and a shaded wall show the
        // same room behind the glass instead of the sun lighting the inside of the pane
        float gRoomShade = 1.0, gRoomLamp = 0.0, gScreen = 0.0; vec3 gIntE = vec3(0.0); ShopF gSF;
        diffuseColor.rgb *= mix(vec3(1.0), clamp(detail, 0.62, 1.2), isWall * (1.0 - store) * 0.5);
        // window panes by day: the night emission map doubles as the window mask; behind each pane a parallax room
        // (interior mapping) seen through a violet-blue glass tone whose sky reflection brightens toward the top
        {
          float wm = smoothstep(0.06, 0.22, dot(texture2D(uWinMask, tuv).rgb, vec3(0.333)));
          float upperW = isWall * (1.0 - store) * step(4.2 * uStore, vUvM.y);
          vec2 cellUv = fract(vUvM * (6.0 / 13.0));
          vec3 room = officeRoom(vUvM, seed, rayW, gRoomShade, gRoomLamp, gScreen);
          vec3 refl = mix(vec3(0.20, 0.22, 0.34), vec3(0.52, 0.58, 0.74), smoothstep(0.25, 0.9, cellUv.y) * 0.7);
          float fres = 0.3 + 0.45 * (1.0 - rayW.z);
          float blind = step(0.86, fract(h21(floor(vUvM * (6.0 / 13.0)) + seed) * 5.3));
          vec3 glassDay = mix(refl * mix(0.35, 1.0, fres), vec3(0.78, 0.66, 0.6), blind * 0.5);
          float pane = wm * upperW * 0.85 * (1.0 - uNight * 0.6);
          diffuseColor.rgb = mix(diffuseColor.rgb, glassDay, pane);
          gIntE += room * gRoomShade * gRoomShade * (1.0 - fres) * (1.0 - blind) * pane * 0.1;
        }
        // storefront: plate glass over a parallax shop interior, a door per shop, kick plate and a fascia band
        if (store > 0.5) {
          gSF = shopfront(vUvM, seed, rayW);
          ShopF sf = gSF;
          gRoomShade = sf.shade;
          vec3 frame = mix(diffuseColor.rgb * 0.5, vec3(0.16, 0.14, 0.2), 0.55);
          vec3 glass = mix(vec3(0.025, 0.028, 0.05), vec3(0.11, 0.13, 0.2), sf.refl);
          gIntE = sf.room * sf.shade * sf.shade * sf.glass * (1.0 - sf.refl * 0.7) * 0.07;
          vec3 c = mix(frame, glass, sf.glass);
          c = mix(c, vec3(0.86, 0.8, 0.68), sf.handle);
          c = mix(c, diffuseColor.rgb * 0.62, sf.kick);
          if (vUvM.y > 3.4) c = mix(diffuseColor.rgb, vec3(0.93, 0.9, 0.84), 0.45);
          diffuseColor.rgb = c;
        }`,
      emissive: `
        {
          float isWall = 1.0 - step(0.5, kind);
          vec2 cell = floor(vUvM * (6.0 / 13.0));
          float r = h21(cell + seed * 17.0);
          float win = smoothstep(0.08, 0.3, dot(texture2D(uWinMask, vUvM / 13.0).rgb, vec3(0.333)));
          float lit = step(r, 0.86);
          vec3 tint = mix(vec3(1.0, 0.85, 0.63), vec3(1.0, 0.69, 0.29), fract(r * 7.13));
          tint = mix(tint, vec3(1.0, 0.62, 0.6), step(0.82, fract(r * 3.7)) * 0.6);
          float bright = 0.55 + 0.45 * fract(r * 11.7);
          float upper = step(4.2 * uStore, vUvM.y);
          // lit rooms keep their depth at night: faces shade the glow, a ceiling lamp and a monitor read through it
          float roomLight = (0.35 + 0.75 * gRoomShade) * (1.0 - gScreen * 0.6) + gRoomLamp * 0.9;
          vec3 winE = tint * win * lit * bright * 0.8 * upper * roomLight + vec3(0.35, 0.8, 1.0) * gScreen * win * upper * step(0.5, r) * 0.9;
          // shopfronts: goods, pendant lamps and an OPEN sign glow through the glass; warm fill at night
          float storeZone = uStore * isWall * (1.0 - step(4.2, vUvM.y));
          if (storeZone > 0.5) {
            ShopF sf = gSF;
            vec3 warm = mix(vec3(1.0, 0.78, 0.52), vec3(1.0, 0.62, 0.45), fract(seed * 9.1));
            vec3 e = sf.goods * (0.22 + 0.6 * uNight) + warm * sf.lamp * (0.55 + 1.2 * uNight);
            e += vec3(1.0, 0.36, 0.37) * sf.open * (0.6 + 1.6 * uNight);
            // per-shop night fill: some closed (dark), others dim to bright, shaded by the room's faces
            float hsN = h21(vec2(floor(vUvM.x / 9.6), seed * 13.0 + 5.0));
            float open = step(0.3, hsN) * (0.35 + 0.65 * fract(hsN * 7.3));
            e *= mix(0.35, 1.0, step(0.3, hsN));
            e += warm * sf.room * sf.glass * (1.0 - sf.door * 0.4) * uNight * open * sf.shade * 0.32;
            totalEmissiveRadiance += e;
          }
          totalEmissiveRadiance += winE * isWall * uNight + gIntE * (1.0 - uNight);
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

// `footprints`: footprintsFrom() records after RoadNet's setback (setback.js) trimmed them behind the sidewalk band.
export function buildFacades(footprints, scene) {
  const mats = BANDS.map(facadeMaterial);
  const tiles = new Map();
  for (const f of footprints) {
    const { fp, h, base, seed, cx, cz } = f;
    const bi = BANDS.findIndex((B) => h < B.max);
    const role = bi === 0 ? VICTORIAN : bi === 1 ? DOWNTOWN : TOWER;
    const col = new THREE.Color(role[Math.floor(seed * role.length) % role.length]);
    col.offsetHSL((hash01(seed * 91) - 0.5) * 0.02, (hash01(seed * 37) - 0.5) * 0.08, (hash01(seed * 53) - 0.5) * 0.06);
    const key = Math.floor(cx / TILE) + ':' + Math.floor(cz / TILE) + ':' + bi;
    if (!tiles.has(key)) tiles.set(key, { gb: new GeoBuilder(), bi });
    const gb = tiles.get(key).gb;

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
  return { group, mats };
}
