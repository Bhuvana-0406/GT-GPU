// Low-poly street-dressing kit: merged-primitive geometries with vertex colours (one InstancedMesh each).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { OCCLUDER_FADE } from '../core/toon.js';

function part(geo, color, tx = 0, ty = 0, tz = 0, rx = 0, ry = 0, rz = 0, sway = 0) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz);
  g.translate(tx, ty, tz);
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3), sw = new Float32Array(n);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; sw[i] = sway; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSway', new THREE.BufferAttribute(sw, 1));
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color', 'aSway'].includes(k)) g.deleteAttribute(k);
  return g;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, s = 8) => new THREE.CylinderGeometry(rt, rb, h, s);
const merge = (parts) => { const g = mergeGeometries(parts, false); g.computeBoundingSphere(); return g; };

const POLE = 0x3C3A4E, DARK = 0x2F3B3A;

export function buildKit() {
  const K = {};
  K.lamp = merge([
    part(cyl(0.07, 0.11, 6.2, 8), POLE, 0, 3.1, 0),
    part(cyl(0.16, 0.2, 0.5, 8), POLE, 0, 0.25, 0),
    part(box(0.08, 0.08, 1.6), POLE, 0, 6.1, -0.75),
    part(box(0.38, 0.14, 0.6), POLE, 0, 6.05, -1.45),
    part(box(0.3, 0.05, 0.5), 0xFFE2B0, 0, 5.96, -1.45),
  ]);
  K.hydrant = merge([
    part(cyl(0.13, 0.15, 0.55, 8), 0xE8C547, 0, 0.28, 0),
    part(new THREE.SphereGeometry(0.14, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), 0xE8C547, 0, 0.55, 0),
    part(cyl(0.06, 0.06, 0.42, 6), 0xD8B33A, 0, 0.38, 0, 0, 0, Math.PI / 2),
    part(cyl(0.18, 0.18, 0.06, 8), 0xB89A3A, 0, 0.03, 0),
  ]);
  K.meter = merge([
    part(cyl(0.035, 0.035, 1.15, 6), POLE, 0, 0.58, 0),
    part(box(0.2, 0.32, 0.14), 0x8A93A8, 0, 1.3, 0),
    part(box(0.14, 0.1, 0.02), 0x4FA3B8, 0, 1.36, 0.075),
  ]);
  K.trash = merge([
    part(cyl(0.26, 0.23, 0.9, 10), 0x3E6B5A, 0, 0.45, 0),
    part(cyl(0.28, 0.28, 0.07, 10), 0x2E4F43, 0, 0.92, 0),
  ]);
  K.bench = merge([
    part(box(1.7, 0.06, 0.45), 0xA0714F, 0, 0.45, 0),
    part(box(1.7, 0.4, 0.05), 0xA0714F, 0, 0.72, -0.22, -0.15),
    part(box(0.06, 0.45, 0.45), POLE, -0.75, 0.22, 0), part(box(0.06, 0.45, 0.45), POLE, 0.75, 0.22, 0),
  ]);
  const news = (c) => merge([part(box(0.5, 1.0, 0.45), c, 0, 0.5, 0), part(box(0.42, 0.3, 0.02), 0xF4ECDD, 0, 0.75, 0.23)]);
  K.newsA = news(0xE0524F); K.newsB = news(0x3F7FC4); K.newsC = news(0xF2C14E);
  K.bikerack = merge([
    part(new THREE.TorusGeometry(0.4, 0.03, 4, 10, Math.PI), 0x7A8091, -0.5, 0.25, 0),
    part(new THREE.TorusGeometry(0.4, 0.03, 4, 10, Math.PI), 0x7A8091, 0.0, 0.25, 0),
    part(new THREE.TorusGeometry(0.4, 0.03, 4, 10, Math.PI), 0x7A8091, 0.5, 0.25, 0),
  ]);
  K.shelter = merge([
    part(box(3.6, 0.12, 1.6), 0x3C3A4E, 0, 2.55, 0),
    part(box(0.08, 2.5, 0.08), POLE, -1.7, 1.25, -0.7), part(box(0.08, 2.5, 0.08), POLE, 1.7, 1.25, -0.7),
    part(box(0.08, 2.5, 0.08), POLE, -1.7, 1.25, 0.7), part(box(0.08, 2.5, 0.08), POLE, 1.7, 1.25, 0.7),
    part(box(3.4, 1.8, 0.04), 0x9FB8C8, 0, 1.3, -0.72),
    part(box(1.2, 1.7, 0.1), 0x9B6BFF, 1.85, 1.2, 0),
    part(box(2.6, 0.08, 0.4), 0xA0714F, 0, 0.48, -0.45),
  ]);
  K.cart = merge([
    part(box(1.4, 0.9, 0.8), 0xF7F3E8, 0, 0.75, 0),
    part(box(1.42, 0.2, 0.82), 0xE0524F, 0, 1.1, 0),
    part(cyl(0.03, 0.03, 1.4, 5), POLE, 0, 1.6, 0),
    part(new THREE.ConeGeometry(1.1, 0.45, 8, 1, true), 0xF2C14E, 0, 2.35, 0), // fixed umbrella: no wind wobble
    part(cyl(0.22, 0.22, 0.08, 8), DARK, -0.5, 0.22, 0.38, Math.PI / 2), part(cyl(0.22, 0.22, 0.08, 8), DARK, 0.5, 0.22, 0.38, Math.PI / 2),
  ]);
  K.vent = merge([
    part(cyl(0.22, 0.22, 1.4, 8), 0xF27A3A, 0, 0.7, 0),
    part(cyl(0.23, 0.23, 0.18, 8), 0xF7F3E8, 0, 0.45, 0), part(cyl(0.23, 0.23, 0.18, 8), 0xF7F3E8, 0, 1.0, 0),
  ]);
  K.planter = merge([
    part(box(0.9, 0.5, 0.9), 0xB9AEA2, 0, 0.25, 0),
    part(new THREE.IcosahedronGeometry(0.55, 0), 0x6E8F5E, 0, 0.85, 0, 0, 0, 0, 0.25),
  ]);
  K.signal = merge([
    part(cyl(0.08, 0.1, 4.2, 8), POLE, 0, 2.1, 0),
    part(box(0.1, 0.1, 3.0), POLE, 0, 4.1, -1.5),
    part(box(0.34, 0.95, 0.3), 0x2F2B3A, 0, 3.6, -2.9),
    part(new THREE.SphereGeometry(0.1, 6, 4), 0xFF5A5F, 0, 3.9, -2.74), part(new THREE.SphereGeometry(0.1, 6, 4), 0xF2C14E, 0, 3.6, -2.74), part(new THREE.SphereGeometry(0.1, 6, 4), 0x5BE38A, 0, 3.3, -2.74),
  ]);
  // stylised street tree: slim trunk + three flat-shaded canopy clumps (wind sway rises with height)
  K.tree = merge([
    part(cyl(0.09, 0.14, 2.6, 6), 0x6B5A4E, 0, 1.3, 0, 0, 0, 0, 0.05),
    part(new THREE.IcosahedronGeometry(1.25, 0), 0x7E9C6A, 0, 3.4, 0, 0, 0, 0, 0.5),
    part(new THREE.IcosahedronGeometry(0.95, 0), 0x93B57E, 0.55, 4.1, 0.3, 0.3, 0.5, 0, 0.8),
    part(new THREE.IcosahedronGeometry(0.85, 0), 0x6E8F5E, -0.5, 3.9, -0.35, 0.2, 1.1, 0, 0.7),
    part(cyl(0.5, 0.5, 0.12, 8), 0x5B4E44, 0, 0.06, 0),
  ]);
  K.bollard = merge([part(cyl(0.11, 0.13, 0.95, 8), 0x3C3A4E, 0, 0.47, 0), part(cyl(0.12, 0.12, 0.1, 8), 0xF2C14E, 0, 0.82, 0)]);
  K.cone = merge([part(new THREE.ConeGeometry(0.17, 0.6, 8), 0xF27A3A, 0, 0.32, 0), part(box(0.36, 0.04, 0.36), 0xF27A3A, 0, 0.02, 0)]);
  // awning: sloped striped canopy (stripes baked as alternating colours). A fixed canopy on a steel frame: no wind
  // sway at all (the valance used to flap at full strength and the whole canopy wobbled with it).
  {
    const parts = [];
    const N = 8;
    for (let i = 0; i < N; i++) {
      const w = 1 / N;
      const g = new THREE.PlaneGeometry(w, 1.2, 1, 1);
      parts.push(part(g, i % 2 ? 0xF7F3E8 : 0xFFFFFF, -0.5 + w * (i + 0.5), 0, 0.6, -Math.PI / 2 + 0.42));
      const v = new THREE.PlaneGeometry(w, 0.28, 1, 1);
      parts.push(part(v, i % 2 ? 0xF7F3E8 : 0xFFFFFF, -0.5 + w * (i + 0.5), -0.37, 1.1));
    }
    K.awning = merge(parts);
  }
  return K;
}

// Shared toon material for kit instances: vertex colours x instance colour; one wind field for everything.
export const WIND_VERT = {
  vertPars: 'attribute float aSway;' + OCCLUDER_FADE.vertPars,
  vertWorld: OCCLUDER_FADE.vertWorld,
  fragPars: OCCLUDER_FADE.fragPars,
  afterColor: OCCLUDER_FADE.afterColor,
  tail: OCCLUDER_FADE.tail,
  vertBegin: `{
    #ifdef USE_INSTANCING
      vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
    #else
      vec3 ip = vec3(0.0);
    #endif
    float ph = ip.x * 0.31 + ip.z * 0.17;
    float w = sin(uTime * 2.3 + ph) * 0.6 + sin(uTime * 5.1 + ph * 1.7) * 0.4;
    transformed.x += w * aSway * 0.06 * uWind;
    transformed.z += cos(uTime * 3.1 + ph) * aSway * 0.05 * uWind;
  }`,
};
