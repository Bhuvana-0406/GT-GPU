// Quaternius Downtown MegaKit dressing for San Silicon's existing parcels.
//
// Visual only: every footprint, height and collider stays the game's own. The procedural facade
// meshes (facades.js) are hidden for the whole city, while their trimesh colliders and the
// shopFloor/wallBottom callbacks props.js reads stay live. Each parcel gets a shell fitted to its
// footprint's oriented bounding box and stacked to exactly base_m + height_m, tiled with kit
// modules. Modules are merged into four materials (wall / trim / glass / roof), so the whole added
// city costs four draw calls; triangles are budgeted by LOD ring around the spawn:
//   hero  (<100 m): full kit tiling, sparse windows, base course, cornice, corner columns, door
//   near  (<320 m): merged silhouette box + a glass strip per floor + cornice
//   far   (rest)  : merged silhouette box (+ a stepped crown for tall lots)
// Module material names pick the role colour (pastel / stone / glass), multiplied by any COLOR_0
// the kit authored. Everything runs through the game's toon Lambert path.
import * as THREE from 'three';
import { loadGLTF } from '../core/assets.js';
import { toonMat } from '../core/toon.js';
import { PAL, VICTORIAN, DOWNTOWN, TOWER } from '../core/config.js';
import { hash01, seeded } from '../utils/math.js';

// Spawn is the sidewalk of 2nd between Natoma and Minna (boot/game.js). The hero ring is the
// block the player sees on cold load; near covers the next few blocks down 2nd/Market.
export const SPAWN = { x: 6.6, z: -98.8 };
export const HERO_R = 90;
export const NEAR_R = 300;

// Curated kit modules. Building_* prefabs (17k-45k tris each) are deliberately not used: one
// would eat a fifth of the whole frame budget.
const MODULE_FILES = {
  plainBrick: 'Brick_Plain_3',
  winBrick: 'Brick_Window_Square_Single',
  plainMetal: 'Metal_Plain_3',
  winMetal: 'Metal_FullWindow',
  base: 'Brick_BottomTrim',
  column: 'Brick_Column_Small',
  door: 'Door_2',
  corniceBrick: 'Cornice_Brick_Center',
  corniceMetal: 'Cornice_Metal_Center',
  corniceTrim: 'Cornice_Trim_Center',
  roof: 'Roof_2x2',
};

const ROOF_C = new THREE.Color(0x5b5368);
const TRIM_LIGHT = new THREE.Color(0xf6eedf);
const TRIM_DARK = new THREE.Color(0x4a4550);
const TRIM_GREEN = new THREE.Color(0x6c7a62);
const GLASS_C = new THREE.Color(0x8fa8c4);

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _nm = new THREE.Matrix3();

// A merged vertex/index soup for one material role.
class Bucket {
  constructor() {
    this.p = [];
    this.n = [];
    this.c = [];
    this.g = [];
    this.i = [];
    this.v = 0;
  }

  // Copies a kit primitive under `m`, tinted `col`, with an emissive glow weight per vertex.
  addPrim(prim, m, col, glow) {
    const geo = prim.geo, pos = geo.attributes.position, nor = geo.attributes.normal;
    const src = geo.attributes.color;
    _nm.getNormalMatrix(m);
    const base = this.v;
    const tint = prim.tint;
    for (let k = 0; k < pos.count; k++) {
      _v.fromBufferAttribute(pos, k).applyMatrix4(m);
      this.p.push(_v.x, _v.y, _v.z);
      _n.fromBufferAttribute(nor, k).applyMatrix3(_nm).normalize();
      this.n.push(_n.x, _n.y, _n.z);
      let r = col.r, g = col.g, b = col.b;
      if (tint) { r *= tint.getX(k); g *= tint.getY(k); b *= tint.getZ(k); }
      if (src) { r *= src.getX(k); g *= src.getY(k); b *= src.getZ(k); }
      this.c.push(Math.min(1, r), Math.min(1, g), Math.min(1, b));
      this.g.push(glow);
    }
    if (geo.index) for (let k = 0; k < geo.index.count; k++) this.i.push(base + geo.index.getX(k));
    else for (let k = 0; k < pos.count; k++) this.i.push(base + k);
    this.v += pos.count;
  }

  // One quad (a,b,c,d CCW from outside) with a flat tint.
  quad(a, b, c, d, col, glow = 0) {
    const base = this.v;
    const cross = (p, q, r) => {
      const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2];
      const vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
      return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    };
    const nn = cross(a, b, c);
    const l = Math.hypot(nn[0], nn[1], nn[2]) || 1;
    for (const [x, y, z] of [a, b, c, d]) {
      this.p.push(x, y, z);
      this.n.push(nn[0] / l, nn[1] / l, nn[2] / l);
      this.c.push(col.r, col.g, col.b);
      this.g.push(glow);
    }
    this.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.v += 4;
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aGlow', new THREE.Float32BufferAttribute(this.g, 1));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }

  get tris() { return this.i.length / 3; }
}

function roleOf(name) {
  if (/Glass|FakeInterior/.test(name)) return 'glass';
  if (/Roof|Asphalt/.test(name)) return 'roof';
  if (/Trim|Concrete/.test(name)) return 'trim';
  return 'wall';
}

// Interior back walls/floors face into the building and are never seen; they are pure triangles.
// winBrick also drops its heavy trim frame (146 tris) and keeps the wall plane + glass + fake
// interior, which still reads as a recessed window at 28 tris.
function primsFor(key, all) {
  return all.filter((p) => {
    if (/InteriorWall|InteriorFloor/.test(p.mat)) return false;
    if (key === 'winBrick' && /Trim/.test(p.mat)) return false;
    return true;
  });
}

async function loadKit() {
  const names = [...new Set(Object.values(MODULE_FILES))];
  const raw = new Map();
  await Promise.all(names.map(async (name) => {
    const gltf = await loadGLTF(`quaternius-downtown/${name}.gltf`);
    gltf.scene.updateMatrixWorld(true);
    const prims = [];
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const mat = (o.material && o.material.name) || '';
      prims.push({ geo: o.geometry, mat, role: roleOf(mat), world: o.matrixWorld.clone(), tint: o.geometry.attributes.color || null });
    });
    raw.set(name, prims);
  }));
  const kit = new Map();
  for (const [key, name] of Object.entries(MODULE_FILES)) kit.set(key, primsFor(key, raw.get(name)).map((p) => ({ ...p, tint: p.tint })));
  return kit;
}

// Oriented bounding box of the (already set-back) footprint: longest wall direction, extents and
// centre in that frame. The shell is inset so it stays inside the parcel.
function shellOf(f) {
  const fp = f.fp;
  let best = 0, ang = 0;
  for (let i = 0; i < fp.length; i++) {
    const a = fp[i], b = fp[(i + 1) % fp.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
    if (l2 > best) { best = l2; ang = Math.atan2(dz, dx); }
  }
  const ux = Math.cos(ang), uz = Math.sin(ang);
  const vx = -uz, vz = ux;
  let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
  for (const p of fp) {
    const u = p[0] * ux + p[1] * uz, v = p[0] * vx + p[1] * vz;
    uMin = Math.min(uMin, u); uMax = Math.max(uMax, u);
    vMin = Math.min(vMin, v); vMax = Math.max(vMax, v);
  }
  const uc = (uMin + uMax) / 2, vc = (vMin + vMax) / 2;
  return {
    ux, uz, vx, vz,
    cx: ux * uc + vx * vc, cz: uz * uc + vz * vc,
    w: uMax - uMin, d: vMax - vMin,
    angle: ang,
  };
}

// Role palette: typology + height band pick a family, seed jitters it a little.
function paletteFor(f, h, rnd) {
  const type = f.type || 'other';
  let style = h >= 55 ? 'tower' : h >= 18 ? 'stone' : 'victorian';
  if (['office', 'civic', 'hotel', 'school', 'transit', 'data_center'].includes(type) && h >= 12) style = h >= 55 ? 'tower' : 'stone';
  if (['residential', 'retail', 'commercial'].includes(type) && h < 42) style = 'victorian';
  if (['industrial', 'construction', 'parking', 'outbuilding'].includes(type)) style = 'stone';
  const family = style === 'tower' ? TOWER : style === 'stone' ? DOWNTOWN : VICTORIAN;
  const wall = new THREE.Color(family[Math.floor(rnd() * family.length) % family.length]);
  wall.offsetHSL((rnd() - 0.5) * 0.02, (rnd() - 0.5) * 0.07, (rnd() - 0.5) * 0.09);
  if (style === 'tower') wall.lerp(new THREE.Color(PAL.glass), 0.35 + rnd() * 0.3);
  const trim = style === 'tower' ? TRIM_DARK.clone().lerp(TRIM_LIGHT, rnd() * 0.25)
    : style === 'stone' ? (rnd() < 0.25 ? TRIM_GREEN.clone() : TRIM_LIGHT.clone())
      : TRIM_LIGHT.clone();
  const glass = GLASS_C.clone().lerp(new THREE.Color(style === 'tower' ? 0xbcd4e8 : 0x6f8aa8), rnd());
  const roof = ROOF_C.clone().lerp(style === 'tower' ? new THREE.Color(0x6b7382) : new THREE.Color(0x6b5f52), rnd() * 0.6);
  return { style, wall, trim, glass, roof };
}

// Two-sided wall quad helper: `n` outward, from base to top, `half` metres either side of the
// wall centre along its tangent. Insets are applied by the caller shifting the centre line.
function wallQuad(bucket, cx, cz, nx, nz, half, y0, y1, col, glow = 0) {
  const tx = nz, tz = -nx; // tangent, so tangent x up = outward
  bucket.quad(
    [cx - tx * half, y0, cz - tz * half], [cx + tx * half, y0, cz + tz * half],
    [cx + tx * half, y1, cz + tz * half], [cx - tx * half, y1, cz - tz * half], col, glow);
}

// Flat roof / ledge quad.
function roofQuad(bucket, cx, cz, nx, nz, tx, tz, hw, hd, y, col) {
  bucket.quad(
    [cx - tx * hw - nx * hd, y, cz - tz * hw - nz * hd], [cx + tx * hw - nx * hd, y, cz + tz * hw - nz * hd],
    [cx + tx * hw + nx * hd, y, cz + tz * hw + nz * hd], [cx - tx * hw + nx * hd, y, cz - tz * hw + nz * hd], col);
}

// Four walls of a box, optionally with punched glass panes per floor (`winRows`), a base
// plinth and a cornice band. Used for all LOD levels (hero uses modular walls instead, then this
// for any plain shaft above the detailed floors).
function boxShell(buckets, sh, halfW, halfD, y0, y1, pal, opts = {}) {
  const { winRows = 0, baseBand = false, cornice = false, yTop = y1, seed = 0 } = opts;
  const sides = [
    { nx: sh.ux, nz: sh.uz, half: halfD, off: halfW },
    { nx: -sh.ux, nz: -sh.uz, half: halfD, off: halfW },
    { nx: sh.vx, nz: sh.vz, half: halfW, off: halfD },
    { nx: -sh.vx, nz: -sh.vz, half: halfW, off: halfD },
  ];
  for (const s of sides) {
    const cx = sh.cx + s.nx * s.off, cz = sh.cz + s.nz * s.off;
    wallQuad(buckets.wall, cx, cz, s.nx, s.nz, s.half, y0, y1, pal.wall);
    if (winRows > 0) {
      // punched window panes rather than continuous strips: a thin strip catches the outline
      // pass and reads as a floor slab, which made the whole city look striped.
      const H = (y1 - y0) / winRows;
      const nB = Math.max(1, Math.round((s.half * 2) / 2));
      const step = (s.half * 2) / nB;
      const tx = s.nz, tz = -s.nx;
      const win = pal.glass.clone().multiplyScalar(0.85);
      const hh = Math.min(1.3, H * 0.48);
      for (let i = 0; i < winRows; i++) {
        for (let b = 0; b < nB; b++) {
          if (hash01(seed + i * 17.3 + b * 5.7 + s.off) > 0.22) continue;
          const lat = -s.half + (b + 0.5) * step;
          const a = y0 + H * (i + 0.5) - hh / 2, bb = a + hh;
          wallQuad(buckets.glass, cx + s.nx * 0.035 + tx * lat, cz + s.nz * 0.035 + tz * lat, s.nx, s.nz, Math.min(0.75, step * 0.4), a, bb, win, 0.5 + hash01(i * 7.3 + b * 3.1) * 0.55);
        }
      }
    }
    if (baseBand) wallQuad(buckets.trim, cx + s.nx * 0.04, cz + s.nz * 0.04, s.nx, s.nz, s.half, y0, y0 + 0.5, pal.trim);
    if (cornice) {
      const c0 = yTop - 0.9, c1 = yTop - 0.15;
      wallQuad(buckets.trim, cx + s.nx * 0.22, cz + s.nz * 0.22, s.nx, s.nz, s.half + 0.18, c1 - 0.25, c1, pal.trim);
      wallQuad(buckets.trim, cx + s.nx * 0.22, cz + s.nz * 0.22, s.nx, s.nz, s.half + 0.18, c0, c1, pal.trim);
      // underside of the overhang
      const tx = s.nz, tz = -s.nx;
      buckets.trim.quad(
        [cx + s.nx * 0.22 - tx * (s.half + 0.18), c1 - 0.25, cz + s.nz * 0.22 - tz * (s.half + 0.18)],
        [cx + s.nx * 0.22 + tx * (s.half + 0.18), c1 - 0.25, cz + s.nz * 0.22 + tz * (s.half + 0.18)],
        [cx + tx * s.half, c1 - 0.25, cz + tz * s.half], [cx - tx * s.half, c1 - 0.25, cz - tz * s.half], pal.trim);
    }
  }
  roofQuad(buckets.roof, sh.cx, sh.cz, sh.ux, sh.uz, sh.vx, sh.vz, halfW, halfD, y1 - 0.02, pal.roof);
}

// One module instance: the module's local +z face sits on the wall plane, local +x along it.
function placeModule(bucketMap, kit, key, x, y, z, nx, nz, sx, sy, pal, tint, glow) {
  const prims = kit.get(key);
  if (!prims || !prims.length) return;
  const yaw = Math.atan2(nx, nz);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, 1));
  for (const p of prims) {
    const mm = m.clone().multiply(p.world);
    const role = p.role;
    const col = role === 'glass' ? tint.glass : role === 'trim' ? tint.trim : role === 'roof' ? tint.roof : tint.wall;
    bucketMap[role].addPrim(p, mm, col, role === 'glass' ? glow : 0);
  }
}

// Full kit dressing for a hero-ring parcel.
function dressHero(buckets, kit, f, pal, rnd) {
  const sh = shellOf(f);
  const inset = 0.35;
  const halfW = Math.max(1, sh.w / 2 - inset), halfD = Math.max(1, sh.d / 2 - inset);
  const base = f.base;
  const top = f.base + f.h;
  const nF = Math.max(1, Math.round(f.h / 3));
  const detailF = Math.min(nF, 5);
  const detailTop = Math.min(top, base + detailF * (f.h / nF));
  const prem = Math.hypot(f.cx - SPAWN.x, f.cz - SPAWN.z) < 55;

  // skirt into the ground so sloped streets do not open a gap under the shell
  boxShell(buckets, sh, halfW + 0.05, halfD + 0.05, base - 1.4, base + 0.02, pal);

  // modular walls, floor by floor
  for (let fi = 0; fi < detailF; fi++) {
    const y = base + fi * (f.h / nF);
    const fh = (detailTop - base) / detailF;
    const sy = Math.max(0.9, Math.min(1.25, fh / 3));
    const sides = [
      { nx: sh.ux, nz: sh.uz, half: halfD, off: halfW },
      { nx: -sh.ux, nz: -sh.uz, half: halfD, off: halfW },
      { nx: sh.vx, nz: sh.vz, half: halfW, off: halfD },
      { nx: -sh.vx, nz: -sh.vz, half: halfW, off: halfD },
    ];
    for (let si = 0; si < sides.length; si++) {
      const s = sides[si];
      const L = si < 2 ? halfD * 2 : halfW * 2;
      const nB = Math.max(1, Math.round(L / 2));
      const sx = Math.max(0.75, Math.min(1.5, L / (nB * 2)));
      const cx = sh.cx + s.nx * s.off, cz = sh.cz + s.nz * s.off;
      const tx = s.nz, tz = -s.nx;
      for (let b = 0; b < nB; b++) {
        const lat = -L / 2 + (b + 0.5) * (L / nB);
        const x = cx + tx * lat, z = cz + tz * lat;
        const r = rnd();
        let key;
        if (pal.style === 'tower') key = r < 0.05 ? 'winMetal' : 'plainMetal';
        // ground floor is covered by the storefront band below, so it stays cheap plain wall
        else if (fi === 0) key = 'plainBrick';
        else key = r < (pal.style === 'victorian' ? 0.32 : 0.28) ? 'winBrick' : 'plainBrick';
        placeModule(buckets, kit, key, x, y, z, s.nx, s.nz, sx, sy, pal, pal, 0.55 + hash01(b * 3.1 + fi) * 0.5);
      }
    }
    // corner columns on the two lowest floors
    if (fi < 2) {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const x = sh.cx + sh.ux * halfW * sx + sh.vx * halfD * sz;
        const z = sh.cz + sh.uz * halfW * sx + sh.vz * halfD * sz;
        placeModule(buckets, kit, 'column', x, base + fi * fh, z, sh.ux * sx, sh.uz * sx, 1, sy, pal, pal, 0);
      }
    }
  }

  // base course and cornice use kit modules (one stretched instance per wall)
  {
    const sides = [
      { nx: sh.ux, nz: sh.uz, half: halfD, off: halfW, L: halfD * 2 },
      { nx: -sh.ux, nz: -sh.uz, half: halfD, off: halfW, L: halfD * 2 },
      { nx: sh.vx, nz: sh.vz, half: halfW, off: halfD, L: halfW * 2 },
      { nx: -sh.vx, nz: -sh.vz, half: halfW, off: halfD, L: halfW * 2 },
    ];
    for (const s of sides) {
      const cx = sh.cx + s.nx * s.off, cz = sh.cz + s.nz * s.off;
      const sx = Math.max(0.75, s.L / 2);
      placeModule(buckets, kit, 'base', cx, base, cz, s.nx, s.nz, sx, 1, pal, pal, 0);
      const ckey = pal.style === 'tower' ? 'corniceMetal' : prem && pal.style === 'stone' ? 'corniceTrim' : 'corniceBrick';
      placeModule(buckets, kit, ckey, cx + s.nx * 0.1, detailTop - 1, cz + s.nz * 0.1, s.nx, s.nz, sx, 1, pal, pal, 0);
    }
  }

  // storefront: a continuous plate-glass band and fascia on the ground floor, so awnings/signs
  // still hang over shops (the procedural shopfront shader is hidden with the facade mesh)
  {
    const sides = [
      { nx: sh.ux, nz: sh.uz, half: halfD, off: halfW },
      { nx: -sh.ux, nz: -sh.uz, half: halfD, off: halfW },
      { nx: sh.vx, nz: sh.vz, half: halfW, off: halfD },
      { nx: -sh.vx, nz: -sh.vz, half: halfW, off: halfD },
    ];
    const store = pal.glass.clone().multiplyScalar(0.88);
    for (const s of sides) {
      const cx = sh.cx + s.nx * (s.off + 0.03), cz = sh.cz + s.nz * (s.off + 0.03);
      wallQuad(buckets.glass, cx, cz, s.nx, s.nz, s.half * 0.98, base + 0.45, base + 2.75, store, 0.35 + hash01(f.seed * 11) * 0.4);
      wallQuad(buckets.trim, cx + s.nx * 0.03, cz + s.nz * 0.03, s.nx, s.nz, s.half * 0.98, base + 2.75, base + 3.1, pal.trim);
      // shopfront mullions, so the plate glass reads as bays rather than one blue slab
      const tx = s.nz, tz = -s.nx, L = s.half * 2, n = Math.max(1, Math.round(L / 3.2));
      for (let k = 1; k < n; k++) {
        const lat = -s.half + (k * L) / n;
        const mx = cx + s.nx * 0.04 + tx * lat, mz = cz + s.nz * 0.04 + tz * lat;
        wallQuad(buckets.trim, mx, mz, s.nx, s.nz, 0.09, base + 0.45, base + 2.75, pal.trim);
      }
    }
  }

  // street-side door: the wall with the least carriageway clearance
  if (f.h > 5 && halfD > 2 && f.shopFloor) {
    const sides = [
      { nx: sh.ux, nz: sh.uz, half: halfD, off: halfW, L: halfD * 2 },
      { nx: -sh.ux, nz: -sh.uz, half: halfD, off: halfW, L: halfD * 2 },
      { nx: sh.vx, nz: sh.vz, half: halfW, off: halfD, L: halfW * 2 },
      { nx: -sh.vx, nz: -sh.vz, half: halfW, off: halfD, L: halfW * 2 },
    ];
    let pick = null, best = Infinity;
    for (const s of sides) {
      const score = hash01(f.seed * 31 + s.off + s.nx * 7.1 + s.nz * 3.3);
      if (score < best) { best = score; pick = s; }
    }
    if (pick) {
      const cx = sh.cx + pick.nx * pick.off, cz = sh.cz + pick.nz * pick.off;
      placeModule(buckets, kit, 'door', cx + pick.nx * 0.09, base, cz + pick.nz * 0.09, pick.nx, pick.nz, 1, 1, pal, pal, 0);
    }
  }

  // plain shaft above the detailed floors, then a stepped crown on towers
  const ySplit = f.h > 55 ? base + f.h * 0.78 : top;
  if (detailTop < ySplit - 0.1) {
    boxShell(buckets, sh, halfW, halfD, detailTop, ySplit, pal, { winRows: Math.min(8, Math.ceil((ySplit - detailTop) / 3)), cornice: true, seed: f.seed * 91 });
  }
  if (f.h > 55) {
    const iw = halfW * 0.87, id = halfD * 0.87;
    boxShell(buckets, sh, iw, id, ySplit, top, pal, { winRows: Math.min(5, Math.ceil((top - ySplit) / 3)), cornice: true, yTop: top, seed: f.seed * 57 });
  }
}

// Near/far: merged silhouette with glass strips (near) and a stepped crown for tall lots.
function dressSilhouette(buckets, f, pal, near) {
  const sh = shellOf(f);
  const base = f.base, top = f.base + f.h;
  const halfW = Math.max(0.7, sh.w / 2 - 0.35), halfD = Math.max(0.7, sh.d / 2 - 0.35);
  const nF = Math.max(1, Math.round(f.h / 3));
  const tall = f.h > 48;
  const split = tall ? base + f.h * 0.76 : top;
  const winRows = near ? Math.min(nF, 14) : 0;
  boxShell(buckets, sh, halfW, halfD, base - 0.8, split, pal, { winRows, baseBand: near, cornice: near, seed: f.seed * 41 });
  if (tall) boxShell(buckets, sh, halfW * 0.86, halfD * 0.86, split, top, pal, { winRows: near ? Math.min(4, nF) : 0, cornice: near, yTop: top, seed: f.seed * 73 });
}

function roleMaterials() {
  const glassHooks = {
    key: 'dress-glass',
    hooks: {
      vertPars: 'attribute float aGlow; varying float vGlow;',
      vertBegin: 'vGlow = aGlow;',
      fragPars: 'varying float vGlow;',
      emissive: 'totalEmissiveRadiance += vec3(1.0, 0.72, 0.42) * vGlow * uNight * 1.15;',
    },
  };
  return {
    wall: toonMat({ vertexColors: true }, { key: 'dress-wall' }),
    trim: toonMat({ vertexColors: true }, { key: 'dress-trim' }),
    glass: toonMat({ vertexColors: true }, glassHooks),
    roof: toonMat({ vertexColors: true }, { key: 'dress-roof' }),
  };
}

/**
 * Dress every set-back footprint with Quaternius modules and hide the procedural facade meshes.
 * Colliders are untouched: they were added by finishCity from the facade geometry.
 * @param {Array} footprints the set-back records finishCity just extruded
 * @param {THREE.Scene} scene
 * @param {THREE.Group} facadeGroup the procedural facades (hidden, not removed)
 * @returns {Promise<{group: THREE.Group, stats: Object}>}
 */
export async function dressBuildings(footprints, scene, facadeGroup) {
  const t0 = performance.now();
  const kit = await loadKit();
  const buckets = { wall: new Bucket(), trim: new Bucket(), glass: new Bucket(), roof: new Bucket() };
  let hero = 0, near = 0, far = 0;
  for (const f of footprints) {
    const d = Math.hypot((f.cx ?? f.fp[0][0]) - SPAWN.x, (f.cz ?? f.fp[0][1]) - SPAWN.z);
    const rnd = seeded(((f.seed ?? 0.5) * 1e9) | 0);
    const pal = paletteFor(f, f.h, rnd);
    if (d < HERO_R) { dressHero(buckets, kit, f, pal, rnd); hero++; }
    else if (d < NEAR_R) { dressSilhouette(buckets, f, pal, true); near++; }
    else { dressSilhouette(buckets, f, pal, false); far++; }
  }
  const mats = roleMaterials();
  const group = new THREE.Group();
  group.name = 'buildingDress';
  const tris = {};
  for (const role of Object.keys(buckets)) {
    const b = buckets[role];
    if (!b.v) continue;
    const mesh = new THREE.Mesh(b.geometry(), mats[role]);
    mesh.name = 'dress-' + role;
    mesh.castShadow = false; // merged LOD city: shadows would double the added triangle budget
    mesh.receiveShadow = true;
    mesh.userData.noFade = true;
    group.add(mesh);
    tris[role] = b.tris;
  }
  scene.add(group);
  if (facadeGroup) facadeGroup.visible = false; // visual only: colliders are separate trimeshes
  const stats = { hero, near, far, tris, totalTris: Object.values(tris).reduce((a, b) => a + b, 0), ms: Math.round(performance.now() - t0), modules: Object.keys(MODULE_FILES).length };
  console.info(`[dress] ${hero} hero / ${near} near / ${far} far parcels, ${stats.totalTris} kit tris merged into ${group.children.length} draws (${Object.entries(tris).map(([k, v]) => `${k} ${v}`).join(', ')}) in ${stats.ms} ms`);
  return { group, stats };
}
