// Load sf-city.glb: terrain/roads/water become toon surfaces + static colliders; GLB walls/roofs are discarded.
// Buildings come from buildings.json: RoadNet sets their footprints back behind the sidewalk band (setback.js), then
// finishCity extrudes the trimmed footprints into facades and uses that same geometry as the building colliders.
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
  const [gltf, buildings] = await Promise.all([loadGLTF('sf-city/sf-city.glb'), loadJSON('sf-city/buildings.json')]);
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const meshes = {};
  root.traverse((o) => { if (o.isMesh) meshes[o.material.name] = o; });
  // ground: the terrain / roads colliders (all) and the road ribbon's alone (roads), which streetmesh.js rays one by
  // one while it builds (the world's ground ray sees no collider until the first physics step)
  const out = { meshes, bounds: null, ground: { all: [], roads: [] } };

  for (const [name, m] of Object.entries(meshes)) {
    if (name === 'water' || name.startsWith('walls_') || name.startsWith('roofs_')) continue;
    const { pos, idx } = worldArrays(m);
    const c = addTrimesh(pos, idx, G.STATIC, name === 'roads' ? 1.0 : 0.9);
    out.ground.all.push(c);
    if (name === 'roads') out.ground.roads.push(c);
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
