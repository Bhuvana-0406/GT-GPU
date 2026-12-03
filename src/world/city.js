// Load sf-city.glb: terrain/roads/water become toon surfaces + static colliders; GLB walls/roofs are discarded.
// Buildings come from buildings.json: RoadNet sets their footprints back behind the sidewalk band (setback.js), then
// finishCity extrudes the trimmed footprints into facades and uses that same geometry as the building colliders.
// Elevated freeways / overpasses stay in the GLB roads mesh but are stripped here (draw + collider): RoadNet already
// refuses to drive bridge/layer/tunnel and motorway edges, yet the ribbon still showed and blocked space under decks.
import * as THREE from 'three';
import { loadGLTF, loadJSON, loadTex } from '../core/assets.js';
import { addTrimesh, G } from '../core/physics.js';
import { toonMat } from '../core/toon.js';
import { PAL } from '../core/config.js';
import { buildFacades } from './facades.js';
import { footprintsFrom } from './setback.js';
import { hash01 } from '../utils/math.js';

function worldArrays(mesh) {
  mesh.updateWorldMatrix(true, false);
  const g = mesh.geometry;
  const pos = g.attributes.position;
  const out = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z;
  }
  let idx;
  if (g.index) idx = new Uint32Array(g.index.array);
  else { idx = new Uint32Array(pos.count); for (let i = 0; i < pos.count; i++) idx[i] = i; }
  return { pos: out, idx };
}

// Same tags RoadNet skips for driving, plus motorway classes (never in DRIVABLE). Layer ≤ 0 is tunnel / underpass —
// leave those; only decks above ground are removed from the roads ribbon.
function isElevatedStreetEdge(e) {
  if (e.class === 'motorway' || e.class === 'motorway_link') return true;
  if (e.bridge === true || e.bridge === 'movable') return true;
  const layer = e.layer;
  if (layer === true) return true;
  const n = typeof layer === 'number' ? layer : Number(layer);
  return Number.isFinite(n) && n > 0;
}

// Pad beyond OSM width so GLB road skirts / gore areas under ramps are caught (metres past half-width).
const ELEVATED_PAD_M = 8;
const ELEVATED_CELL_M = 40;

// Corridor segments for every elevated streets.json edge, in a coarse xz grid for triangle tests.
function elevatedRoadGrid(streets) {
  const cell = ELEVATED_CELL_M;
  const map = new Map();
  const put = (ix, iz, seg) => {
    const k = ix * 73856093 ^ iz * 19349663;
    let b = map.get(k);
    if (!b) map.set(k, (b = []));
    b.push(seg);
  };
  let nSeg = 0;
  for (const e of streets.edges) {
    if (!isElevatedStreetEdge(e) || !e.polyline || e.polyline.length < 2) continue;
    // Half-width of the keep-out: authored width plus pad so the mesh bleed around the centreline is removed.
    const half = (e.width_m || 12) * 0.5 + ELEVATED_PAD_M;
    for (let i = 1; i < e.polyline.length; i++) {
      const a = e.polyline[i - 1], b = e.polyline[i];
      const ax = a[0], az = a[2], bx = b[0], bz = b[2];
      const seg = { ax, az, bx, bz, half };
      nSeg++;
      const x0 = Math.min(ax, bx) - half, x1 = Math.max(ax, bx) + half;
      const z0 = Math.min(az, bz) - half, z1 = Math.max(az, bz) + half;
      for (let ix = Math.floor(x0 / cell); ix <= Math.floor(x1 / cell); ix++)
        for (let iz = Math.floor(z0 / cell); iz <= Math.floor(z1 / cell); iz++) put(ix, iz, seg);
    }
  }
  return { map, cell, nSeg };
}

function distToSeg2(px, pz, seg) {
  const abx = seg.bx - seg.ax, abz = seg.bz - seg.az;
  const apx = px - seg.ax, apz = pz - seg.az;
  const ab2 = abx * abx + abz * abz;
  const t = ab2 > 1e-8 ? Math.max(0, Math.min(1, (apx * abx + apz * abz) / ab2)) : 0;
  const dx = px - (seg.ax + abx * t), dz = pz - (seg.az + abz * t);
  return dx * dx + dz * dz;
}

// Drop roads-mesh triangles whose centroid lies in an elevated corridor so freeways are neither drawn nor solid.
// Mutates `roads` geometry in place; returns how many triangles were removed for the load log.
function stripElevatedRoadGeometry(roads, streets) {
  const { map, cell, nSeg } = elevatedRoadGrid(streets);
  if (!nSeg) return { kept: 0, dropped: 0, nSeg: 0 };
  roads.updateWorldMatrix(true, false);
  const g = roads.geometry;
  const pos = g.attributes.position;
  const mw = roads.matrixWorld;
  const v = new THREE.Vector3();
  const srcIdx = g.index ? g.index.array : null;
  const triCount = srcIdx ? srcIdx.length / 3 : pos.count / 3;
  const keptIdx = [];
  let dropped = 0;
  const nearElevated = (x, z) => {
    const ix = Math.floor(x / cell), iz = Math.floor(z / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const bucket = map.get((ix + dx) * 73856093 ^ (iz + dz) * 19349663);
      if (!bucket) continue;
      for (const seg of bucket) if (distToSeg2(x, z, seg) <= seg.half * seg.half) return true;
    }
    return false;
  };
  for (let t = 0; t < triCount; t++) {
    const i0 = srcIdx ? srcIdx[t * 3] : t * 3;
    const i1 = srcIdx ? srcIdx[t * 3 + 1] : t * 3 + 1;
    const i2 = srcIdx ? srcIdx[t * 3 + 2] : t * 3 + 2;
    v.fromBufferAttribute(pos, i0).applyMatrix4(mw);
    const x0 = v.x, z0 = v.z;
    v.fromBufferAttribute(pos, i1).applyMatrix4(mw);
    const x1 = v.x, z1 = v.z;
    v.fromBufferAttribute(pos, i2).applyMatrix4(mw);
    const cx = (x0 + x1 + v.x) / 3, cz = (z0 + z1 + v.z) / 3;
    if (nearElevated(cx, cz)) { dropped++; continue; }
    keptIdx.push(i0, i1, i2);
  }
  // New index only — positions stay; unused verts are harmless for a static ribbon.
  g.setIndex(keptIdx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return { kept: keptIdx.length / 3, dropped, nSeg };
}

function lumDetailHook(texName, size, keep = 0.25, gain = 0.5, extra = '') {
  const tex = loadTex(texName);
  return {
    uniforms: { uDetail: { value: tex }, uDetailSize: { value: size } },
    vertPars: 'varying vec3 vWPos;',
    vertWorld: 'vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    fragPars: 'uniform sampler2D uDetail; uniform float uDetailSize; varying vec3 vWPos;',
    afterColor: `{
      vec3 t = texture2D(uDetail, vWPos.xz / uDetailSize).rgb;
      float l = sqrt(dot(t, vec3(0.299,0.587,0.114)));
      vec3 d = mix(vec3(l), sqrt(t), ${keep.toFixed(2)}) / ${gain.toFixed(2)};
      diffuseColor.rgb *= clamp(mix(vec3(1.0), d, 0.6), 0.6, 1.3);
      ${extra}
    }`,
  };
}

export async function buildCity(scene) {
  // streets.json is loaded here only to mask elevated roads out of the GLB; RoadNet still builds from the later load in main.
  const [gltf, buildings, streets] = await Promise.all([
    loadGLTF('sf-city/sf-city.glb'), loadJSON('sf-city/buildings.json'), loadJSON('sf-city/streets.json'),
  ]);
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const meshes = {};
  root.traverse((o) => { if (o.isMesh) meshes[o.material.name] = o; });
  // Drop freeway / overpass tris before colliders are built so draw and physics match (Bay landmark bridge is separate).
  const elev = stripElevatedRoadGeometry(meshes.roads, streets);
  console.info(`[city] elevated roads stripped: ${elev.dropped} tris removed, ${elev.kept} kept (${elev.nSeg} corridor segs)`);
  // ground: the terrain / roads colliders (all), the road ribbon's alone (roads) and the terrain's alone (terrain),
  // which streetmesh.js rays one by one while it builds (the world's ground ray sees no collider until the first
  // physics step)
  const out = { meshes, bounds: null, ground: { all: [], roads: [], terrain: [] }, elevatedRoadStrip: elev };

  for (const [name, m] of Object.entries(meshes)) {
    if (name === 'water' || name.startsWith('walls_') || name.startsWith('roofs_')) continue;
    const { pos, idx } = worldArrays(m);
    const c = addTrimesh(pos, idx, G.STATIC, name === 'roads' ? 1.0 : 0.9);
    out.ground.all.push(c);
    if (name === 'roads') out.ground.roads.push(c);
    if (name === 'terrain') out.ground.terrain.push(c);
  }
  const terrain = meshes.terrain;
  terrain.geometry.computeBoundingBox();
  out.bounds = terrain.geometry.boundingBox.clone().applyMatrix4(terrain.matrixWorld);

  // Terrain: warm concrete ground with paver detail; dry-gold tint on steep/high ground.
  terrain.material = toonMat({ color: PAL.sidewalk }, {
    key: 'terrain',
    hooks: lumDetailHook('polyhaven-textures/hexagonal_concrete_paving/hexagonal_concrete_paving_color_1k.jpg', 1.6, 0.2, 0.62,
      `float hill = smoothstep(26.0, 40.0, vWPos.y);
       diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.79, 0.66, 0.36) * 0.95, hill * 0.8);
       float shore = smoothstep(1.6, 0.4, vWPos.y);
       diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.5, 0.45), shore);`),
  });
  terrain.receiveShadow = true;

  // Roads: violet-tinted asphalt with aggregate detail.
  const roads = meshes.roads;
  roads.material = toonMat({ color: PAL.asphalt, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }, {
    key: 'roads',
    hooks: Object.assign(lumDetailHook('polyhaven-textures/asphalt_02/asphalt_02_color_1k.jpg', 3.0, 0.15, 0.5), {
      // night: faked damp sheen — grazing-angle warm streaks, no mirror reflections
      beforeOutput: `{
        float fres = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 4.0);
        float streak = 0.55 + 0.45 * sin(vWPos.x * 0.21 + vWPos.z * 0.17) * sin(vWPos.z * 0.05 - vWPos.x * 0.03);
        outgoingLight += vec3(1.0, 0.62, 0.28) * fres * streak * uNight * 0.35;
      }`,
    }),
  });
  roads.receiveShadow = true;

  // Water: slate-teal bay with stepped toon ripples.
  const water = meshes.water;
  water.material = toonMat({ color: PAL.bay }, {
    key: 'water',
    hooks: {
      vertPars: 'varying vec3 vWPos;',
      vertWorld: 'vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      fragPars: 'varying vec3 vWPos;',
      afterColor: `{
        float w = sin(vWPos.x * 0.09 + uTime * 0.6) + sin(vWPos.z * 0.13 - uTime * 0.45) + sin((vWPos.x + vWPos.z) * 0.31 + uTime * 1.1) * 0.5;
        float band = step(1.55, w);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.35 + vec3(0.04,0.05,0.06), band * 0.6);
      }`,
    },
  });
  water.receiveShadow = true;

  // The imported Bay tile ends at +/-792 m, well before the landmark bridge towers. Continue the
  // same water beyond the playable map so distant foundations meet the sea, not the sky background.
  const farWater = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), water.material);
  farWater.name = 'bayFar';
  farWater.rotation.x = -Math.PI / 2;
  farWater.position.y = -0.04; // below the detailed tile: no coplanar overlap or z-fighting
  scene.add(farWater);

  for (const name of Object.keys(meshes)) {
    if (name.startsWith('walls_') || name.startsWith('roofs_')) {
      const m = meshes[name];
      m.parent.remove(m);
      m.geometry.dispose();
      delete meshes[name];
    }
  }
  scene.add(terrain, roads, water);
  out.footprints = footprintsFrom(buildings, hash01); // RoadNet trims these in place, then finishCity builds them
  out.buildings = buildings;
  return out;
}

// After `new RoadNet(streets, city.footprints)`: the kept, set-back footprints become facades and colliders (the
// collider is the facade mesh itself, so a wall you see is the wall you hit — the GLB walls stood in the street).
export function finishCity(city, net, scene) {
  city.footprints = net.footprints;
  const fac = buildFacades(city.footprints, scene);
  city.facadeMats = fac.mats;
  city.buildingColliders = new Set(); // handles, so a pavement ray can skip walls and cornices (frontage.js)
  for (const m of fac.group.children) {
    const g = m.geometry;
    const c = addTrimesh(new Float32Array(g.attributes.position.array), new Uint32Array(g.index.array), G.STATIC, 0.9);
    city.buildingColliders.add(c.handle);
  }
  net.buildingColliders = city.buildingColliders; // props.js: pavement rays under awnings and signs
}
