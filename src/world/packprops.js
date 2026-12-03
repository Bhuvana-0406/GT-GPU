// USD Craft street furniture: collision proxies and textures dropped, CAD meshes clustered to toon-scale geometry.
// Each kind keeps the kit piece's measured height/footprint convention so existing placement, colliders and knock
// reactions remain valid. The kit geometry stays as the inexpensive far LOD in props.js.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadGLTF } from '../core/assets.js';
import { floatGeometry } from '../utils/math.js';

const MODELS = {
  lamp: ['street-lamp', 180], hydrant: ['fire-hydrant', 120], meter: ['parking-meter', 80],
  bench: ['park-bench', 120], trash: ['public-trash-can', 100], signal: ['traffic-light', 200],
  busstop: ['bus-stop-sign', 140], mailbox: ['street-mailbox', 120], cone: ['traffic-cone', 80],
  jersey: ['jersey-barrier', 80], barrier: ['traffic-barrier', 150],
};

function materialColor(m) {
  const n = (m.name || '').toLowerCase();
  if (/lens_red/.test(n)) return 0xFF5A5F;
  if (/lens_amber/.test(n)) return 0xF2C14E;
  if (/lens_green/.test(n)) return 0x5BE38A;
  if (/hydrant.*enamel/.test(n)) return 0xE8C547;
  if (/cone_orange|barricade_red/.test(n)) return 0xE86F3D;
  if (/reflective_white|powder_coated_white/.test(n)) return 0xF4ECDD;
  if (/powder_coated_blue|powder_blue/.test(n)) return 0x3976A8;
  if (/dark_green/.test(n)) return 0x3E6B5A;
  if (/teak/.test(n)) return 0xA0714F;
  if (/display|polycarbonate|photocell/.test(n)) return 0x31445B;
  if (/black|cast_base|cast_iron|hard_plastic/.test(n)) return 0x343642;
  if (/steel|aluminium|aluminum|galvani/.test(n)) return 0x8A93A0;
  return m.color?.getHex() || 0x8A93A0;
}

function cluster(geo, cell) {
  const source = geo.index ? geo.toNonIndexed() : geo;
  const P = source.attributes.position.array, ids = new Map(), sums = [], idx = new Int32Array(P.length / 3);
  for (let i = 0; i < idx.length; i++) {
    const k = `${Math.floor(P[i * 3] / cell)},${Math.floor(P[i * 3 + 1] / cell)},${Math.floor(P[i * 3 + 2] / cell)}`;
    let id = ids.get(k);
    if (id === undefined) { id = sums.length / 4; ids.set(k, id); sums.push(0, 0, 0, 0); }
    sums[id * 4] += P[i * 3]; sums[id * 4 + 1] += P[i * 3 + 1]; sums[id * 4 + 2] += P[i * 3 + 2]; sums[id * 4 + 3]++;
    idx[i] = id;
  }
  const V = new Float32Array(sums.length / 4 * 3);
  for (let i = 0; i < V.length / 3; i++) for (let k = 0; k < 3; k++) V[i * 3 + k] = sums[i * 4 + k] / sums[i * 4 + 3];
  const tris = [], seen = new Set();
  for (let t = 0; t < idx.length / 3; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    if (a === b || b === c || a === c) continue;
    const key = [a, b, c].sort((x, y) => x - y).join(',');
    if (!seen.has(key)) { seen.add(key); tris.push(a, b, c); }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(V, 3)); out.setIndex(tris); out.computeVertexNormals();
  return out.toNonIndexed();
}

async function bake(kind, kitGeo) {
  const [name, budget] = MODELS[kind], gltf = await loadGLTF(`usdcraft-props/${name}.glb`);
  gltf.scene.updateMatrixWorld(true);
  const parts = [];
  let srcTris = 0;
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    for (let p = o; p; p = p.parent) if (/^Collisions/.test(p.name)) return;
    const g = floatGeometry(o.geometry).applyMatrix4(o.matrixWorld);
    srcTris += g.attributes.position.count / 3;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    parts.push({ g, color: new THREE.Color(materialColor(m)) });
  });
  let merged = null;
  for (let mul = 1; mul < 12; mul *= 1.2) {
    const baked = parts.map(({ g, color }) => {
      const p = cluster(g, Math.max(0.008, 0.018 * mul));
      const n = p.attributes.position.count, C = new Float32Array(n * 3), S = new Float32Array(n);
      for (let i = 0; i < n; i++) { C[i * 3] = color.r; C[i * 3 + 1] = color.g; C[i * 3 + 2] = color.b; }
      p.setAttribute('color', new THREE.BufferAttribute(C, 3)); p.setAttribute('aSway', new THREE.BufferAttribute(S, 1));
      for (const k of Object.keys(p.attributes)) if (!['position', 'normal', 'color', 'aSway'].includes(k)) p.deleteAttribute(k);
      return p;
    });
    merged = mergeGeometries(baked, false);
    if (merged.attributes.position.count / 3 <= budget) break;
  }
  merged.computeBoundingBox();
  const b = merged.boundingBox, h = b.max.y - b.min.y;
  if (!kitGeo.boundingBox) kitGeo.computeBoundingBox();
  const targetH = kitGeo.boundingBox.max.y - kitGeo.boundingBox.min.y, scale = targetH / h;
  merged.scale(scale, scale, scale);
  merged.translate(-(b.min.x + b.max.x) * scale / 2, -b.min.y * scale + kitGeo.boundingBox.min.y, -(b.min.z + b.max.z) * scale / 2);
  merged.computeBoundingBox(); merged.computeBoundingSphere();
  return { geo: merged, srcTris, tris: merged.attributes.position.count / 3 };
}

export async function bakeStreetFurniture(kit) {
  const out = {}, stats = {};
  await Promise.all(Object.keys(MODELS).filter((k) => kit[k]).map(async (k) => {
    const baked = await bake(k, kit[k]); out[k] = baked.geo; stats[k] = { srcTris: baked.srcTris, tris: baked.tris };
  }));
  return { geos: out, stats };
}
