// Vehicles: GLB templates with measured wheels (baked wheels hidden, our suspension wheels are the only set),
// Rapier dynamic chassis + DynamicRayCastVehicleController, candy toon paint, night lights.
import * as THREE from 'three';
import { loadGLTF } from '../core/assets.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toonify, OCCLUDER_FADE, TOON } from '../core/toon.js';
import { phys, G, groups, ALL, groundY } from '../core/physics.js';
import { TUNE } from '../core/config.js';
import { makeContactShadow, releaseContactShadow } from './shadowblob.js';
import { clamp, floatGeometry } from '../utils/math.js';

export const CAR_MODELS = {
  suv: { url: 'vehicles-quaternius/objects/cars__SUV/cars__SUV.glb', paint: /^white$/i, wheel: /wheel/i },
  taxi: { url: 'vehicles-quaternius/objects/cars__Taxi/cars__Taxi.glb', paint: /^yellow$/i, wheel: /wheel/i },
  van: { url: 'vehicles-objaverse/objects/french-delivery-van-a350a422/french-delivery-van-a350a422.glb', paint: /^body$/i, wheel: /wheel_/i },
  compact: { url: 'vehicles-objaverse/objects/british-compact-car-low-poly-model-e9dd83b4/british-compact-car-low-poly-model-e9dd83b4.glb', paint: /^miner_body$/i, wheel: /^wheel_/i },
};

export const SUN_VIEW = { value: new THREE.Vector3(0, 1, 0) };
const templates = new Map();

// Night headlight beams: two soft additive cones, one draw call per car, hidden by day.
let beamGeo = null, beamMat = null;
function beam() {
  if (!beamGeo) {
    const parts = [];
    for (const x of [-0.6, 0.6]) {
      const g = new THREE.ConeGeometry(2.4, 14, 16, 1, true);
      g.translate(0, -7, 0); g.rotateX(-Math.PI / 2); g.translate(x, 0, 0);
      parts.push(g);
    }
    beamGeo = mergeGeometries(parts, false);
    beamMat = new THREE.ShaderMaterial({
      uniforms: { uNight: TOON.uNight },
      vertexShader: 'varying float vZ; varying vec3 vN; varying vec3 vV; void main(){ vZ = position.z; vec4 mv = modelViewMatrix * vec4(position,1.0); vV = normalize(-mv.xyz); vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform float uNight; varying float vZ; varying vec3 vN; varying vec3 vV; void main(){ float a = (1.0 - smoothstep(0.0, 14.0, vZ)) * pow(abs(dot(vN, vV)), 1.5) * 0.16 * uNight; gl_FragColor = vec4(vec3(1.0, 0.9, 0.7) * a, a); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
  }
  const m = new THREE.Mesh(beamGeo, beamMat);
  m.frustumCulled = false;
  return m;
}

// One toon program for every car: aKind 0 trim (vertex colour), 1 paint, 2 glass, 3 headlight, 4 taillight.
function carMaterial(paint) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.userData.uPaint = { value: new THREE.Color(paint) };
  m.userData.uBrake = { value: 0 };
  m.userData.uFadeOff = { value: 0 };
  return toonify(m, {
    key: 'car', rim: true,
    hooks: {
      uniforms: { uSunView: SUN_VIEW, uPaint: m.userData.uPaint, uBrake: m.userData.uBrake, uFadeOff: m.userData.uFadeOff },
      // instanced wheels: aNoFade (per instance) is 1 for the car you're in, so its wheels never fade (syncWheels)
      vertPars: 'attribute float aKind; varying float vKind;\n#ifdef USE_INSTANCING\nattribute float aNoFade;\n#endif\n' + OCCLUDER_FADE.vertPars,
      vertBegin: 'vKind = aKind;',
      tail: OCCLUDER_FADE.tail,
      vertWorld: OCCLUDER_FADE.vertWorld + '\n#ifdef USE_INSTANCING\nvOccFade *= 1.0 - aNoFade;\n#endif\n',
      fragPars: 'uniform vec3 uSunView; uniform vec3 uPaint; uniform float uBrake; uniform float uFadeOff; varying float vKind;' + OCCLUDER_FADE.fragPars,
      afterColor: 'if (uFadeOff < 0.5) ' + OCCLUDER_FADE.afterColor + `
        if (vKind > 0.5 && vKind < 1.5) diffuseColor.rgb = uPaint;
        else if (vKind > 1.5 && vKind < 2.5) diffuseColor.rgb = vec3(0.16, 0.17, 0.27);
        else if (vKind > 2.5 && vKind < 3.5) diffuseColor.rgb = vec3(0.95, 0.92, 0.8);
        else if (vKind > 3.5) diffuseColor.rgb = vec3(0.6, 0.08, 0.1);`,
      emissive: `
        if (vKind > 2.5 && vKind < 3.5) totalEmissiveRadiance += vec3(1.0, 0.88, 0.62) * (0.15 + uNight * 3.2);
        if (vKind > 3.5) totalEmissiveRadiance += vec3(1.0, 0.12, 0.15) * (0.2 + uBrake * 2.6 + uNight * 1.3);`,
      beforeOutput: `{
        vec3 V = normalize(vViewPosition);
        vec3 R = reflect(-V, normalize(normal));
        float s = dot(R, normalize(uSunView));
        float isPaint = step(0.5, vKind) * (1.0 - step(2.5, vKind));
        float band = step(0.9, s) * 0.5 + step(0.975, s) * 0.5;
        float sky = step(0.62, R.y * 0.5 + 0.5) * 0.10;
        outgoingLight += isPaint * (band * (1.0 - uNight * 0.7) + sky) * vec3(1.0, 0.94, 0.86) * 0.55;
      }`,
    },
  });
}

function kindOf(m, def) {
  const name = (m.name || '').toLowerCase();
  if (def.paint.test(m.name || '')) return 1;
  if (/window|glass/.test(name)) return 2;
  if (/tail/.test(name)) return 4;
  if (/headlight|light/.test(name)) return 3;
  return 0;
}

/**
 * Smooth shading for the low-poly car models, which are authored flat-shaded (SUV body: 74 % of shared vertices
 * carry a split normal, 29 deg on average), so every facet caught its own toon band and highlight. Each vertex
 * normal becomes the area-weighted average of the faces that share its position (to 1 mm) and lie within `crease`
 * of its own face; sharper edges (panel lines, tyre sidewalls) stay hard.
 *
 * Args:
 *   g: non-indexed BufferGeometry with position and normal (modified in place).
 *   crease: angle (rad) above which two faces keep a hard edge.
 */
function creaseNormals(g, crease) {
  const P = g.attributes.position.array, N = g.attributes.normal.array, tris = P.length / 9;
  const fn = new Float32Array(tris * 3); // face normal scaled by twice the area, oriented like the authored normals
  const at = new Map(); // position key -> triangles touching it
  const key = (i) => `${Math.round(P[i] * 1000)},${Math.round(P[i + 1] * 1000)},${Math.round(P[i + 2] * 1000)}`;
  for (let t = 0; t < tris; t++) {
    const a = t * 9;
    const ux = P[a + 3] - P[a], uy = P[a + 4] - P[a + 1], uz = P[a + 5] - P[a + 2];
    const vx = P[a + 6] - P[a], vy = P[a + 7] - P[a + 1], vz = P[a + 8] - P[a + 2];
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    // some source meshes have mixed winding: trust the authored normals for which way the face points
    if (x * (N[a] + N[a + 3] + N[a + 6]) + y * (N[a + 1] + N[a + 4] + N[a + 7]) + z * (N[a + 2] + N[a + 5] + N[a + 8]) < 0) { x = -x; y = -y; z = -z; }
    fn[t * 3] = x; fn[t * 3 + 1] = y; fn[t * 3 + 2] = z;
    for (let c = 0; c < 3; c++) { const k = key(a + c * 3); let l = at.get(k); if (!l) at.set(k, (l = [])); l.push(t); }
  }
  const cosC = Math.cos(crease);
  for (let t = 0; t < tris; t++) {
    const fx = fn[t * 3], fy = fn[t * 3 + 1], fz = fn[t * 3 + 2], fl = Math.hypot(fx, fy, fz);
    if (fl < 1e-12) continue; // degenerate: keep the authored normal
    for (let c = 0; c < 3; c++) {
      const v = t * 9 + c * 3;
      let sx = 0, sy = 0, sz = 0;
      for (const u of at.get(key(v))) {
        const gx = fn[u * 3], gy = fn[u * 3 + 1], gz = fn[u * 3 + 2], gl = Math.hypot(gx, gy, gz);
        if (gl < 1e-12 || (fx * gx + fy * gy + fz * gz) / (fl * gl) < cosC) continue;
        sx += gx; sy += gy; sz += gz;
      }
      const l = Math.hypot(sx, sy, sz) || 1;
      N[v] = sx / l; N[v + 1] = sy / l; N[v + 2] = sz / l;
    }
  }
  g.attributes.normal.needsUpdate = true;
}

// Bake a list of meshes (world matrices relative to `rel`) into one geometry with colour + aKind.
function bake(list, def, rel) {
  const parts = [];
  const inv = new THREE.Matrix4().copy(rel).invert();
  for (const o of list) {
    const mats = [].concat(o.material);
    const geo = o.geometry;
    const groupsList = geo.groups.length ? geo.groups : [{ start: 0, count: geo.index ? geo.index.count : geo.attributes.position.count, materialIndex: 0 }];
    const ng = floatGeometry(geo).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    if (!ng.attributes.normal) ng.computeVertexNormals();
    creaseNormals(ng, (50 * Math.PI) / 180);
    const n = ng.attributes.position.count;
    const col = new Float32Array(n * 3), kind = new Float32Array(n);
    for (const gr of groupsList) {
      const m = mats[gr.materialIndex] || mats[0];
      const c = (m.color ? m.color.clone() : new THREE.Color(1, 1, 1));
      if (m.map) c.multiplyScalar(0.8);
      const k = kindOf(m, def);
      for (let i = gr.start; i < Math.min(n, gr.start + gr.count); i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; kind[i] = k; }
    }
    for (const key of Object.keys(ng.attributes)) if (!['position', 'normal'].includes(key)) ng.deleteAttribute(key);
    ng.setAttribute('color', new THREE.BufferAttribute(col, 3));
    ng.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
    parts.push(ng);
  }
  const g = mergeGeometries(parts, false);
  g.computeBoundingSphere();
  return g;
}

async function loadTemplate(kind) {
  if (templates.has(kind)) return templates.get(kind);
  const p = (async () => {
    const def = CAR_MODELS[kind];
    const g = await loadGLTF(def.url);
    const root = g.scene.clone(true);
    root.updateMatrixWorld(true);
    const wheels = [], bodyBox = new THREE.Box3(), bodies = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      const box = new THREE.Box3().setFromObject(o);
      if (def.wheel.test(o.name) || def.wheel.test(o.parent?.name || '')) wheels.push({ o, box });
      else { bodyBox.union(box); bodies.push(o); }
    });
    const size = bodyBox.getSize(new THREE.Vector3());
    const C = () => new THREE.Vector3();
    const fronts = wheels.filter((w) => w.box.getCenter(C()).z > 0);
    const flList = fronts.filter((w) => w.box.getCenter(C()).x > 0);
    const flBox = flList.reduce((b, w) => b.union(w.box), new THREE.Box3());
    const all = wheels.reduce((b, w) => b.union(w.box), new THREE.Box3());
    const frontZ = flList.length ? flBox.getCenter(C()).z : size.z * 0.32;
    const rears = wheels.filter((w) => w.box.getCenter(C()).z <= 0);
    const rearZ = rears.length ? rears.reduce((b, w) => b.union(w.box), new THREE.Box3()).getCenter(C()).z : -size.z * 0.32;
    // Wheel units (a tyre with its rim and hub share a parent node). The drawn wheel is copied from the straightest
    // single left-hand wheel: some models come with their front wheels turned (the van's are steered ~20 deg) and
    // some pair a whole axle in one mesh (SUV, taxi rears). Copying the van's steered front wheel to all four
    // corners made every van wheel wobble round a skewed axis as it spun.
    const units = new Map();
    for (const w of wheels) { const k = w.o.parent || w.o; if (!units.has(k)) units.set(k, { list: [], box: new THREE.Box3() }); const u = units.get(k); u.list.push(w.o); u.box.union(w.box); }
    const singles = [...units.values()].map((u) => ({ ...u, c: u.box.getCenter(C()), s: u.box.getSize(C()) })).filter((u) => u.s.x < 0.6 * u.s.y && Math.abs(u.c.x) > 0.2);
    const pick = singles.filter((u) => u.c.x > 0).sort((a, b) => a.s.x / a.s.y - b.s.x / b.s.y)[0];
    const wheelList = pick ? pick.list : flList.map((w) => w.o);
    const wBox = pick ? pick.box : flBox, wC = wBox.getCenter(C());
    const r = (wBox.max.y - wBox.min.y) / 2 || 0.33;
    const wwid = Math.max(0.15, wBox.max.x - wBox.min.x);
    const halfTrack = singles.length >= 2 ? singles.reduce((s, u) => s + Math.abs(u.c.x), 0) / singles.length
      : wheels.length ? (all.max.x - all.min.x) / 2 - wwid / 2 : size.x * 0.42;
    const groundLine = wheels.length ? all.min.y : bodyBox.min.y;
    // body: shift so the wheels' ground line is y = 0; wheel: centred on its own axle centre
    const bodyGeo = bake(bodies, def, new THREE.Matrix4().makeTranslation(0, groundLine, 0));
    const wheelGeo = bake(wheelList, def, new THREE.Matrix4().makeTranslation(wC.x, wC.y, wC.z));
    return { kind, bodyGeo, wheelGeo, r, halfTrack, frontZ, rearZ, size, groundLine, beltY: bodyBox.min.y - groundLine + size.y * 0.55 };
  })();
  templates.set(kind, p);
  return p;
}

let wheelFilter = null;
// One InstancedMesh per car model draws every wheel of that model (4 per car) in a single call. Per instance,
// aNoFade turns the see-through occluder fade off for the car you're in, as its body has: the wheels share one
// material with every other car, so in chase cam your rear wheels sat on the camera's sight line and were
// dithered out completely.
const wheelPools = new Map();
export function syncWheels(scene, vehicles) {
  for (const p of wheelPools.values()) p.n = 0;
  for (const v of vehicles) {
    let p = wheelPools.get(v.kind);
    if (!p) {
      const im = new THREE.InstancedMesh(v.tpl.wheelGeo, carMaterial(0x2A2638), 160);
      im.geometry.setAttribute('aNoFade', new THREE.InstancedBufferAttribute(new Float32Array(160), 1));
      im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true;
      scene.add(im);
      p = { im, n: 0, noFade: im.geometry.attributes.aNoFade }; wheelPools.set(v.kind, p);
    }
    if (!v.group.visible) continue;
    const nf = v.mat.userData.uFadeOff.value > 0.5 ? 1 : 0;
    for (const w of v.wheels) {
      if (p.n >= 160) break;
      w.mark.updateWorldMatrix(true, false);
      p.noFade.array[p.n] = nf;
      p.im.setMatrixAt(p.n++, w.mark.matrixWorld);
    }
  }
  for (const p of wheelPools.values()) { p.im.count = p.n; p.im.instanceMatrix.needsUpdate = true; p.noFade.needsUpdate = true; }
}
export class Vehicle {
  // y: the street height there when known (lane poses carry it). The ground ray then starts just above the street,
  // so a lane under an overhang, a roof edge or a bridge deck never puts the car on top of it.
  static async create(scene, kind, x, z, yaw, { paint = 0xE84A5F, role = 'traffic', y } = {}) {
    const tpl = await loadTemplate(kind);
    const v = new Vehicle();
    v.kind = kind; v.role = role; v.tpl = tpl;
    v.group = new THREE.Group();
    const mat = carMaterial(paint);
    v.mat = mat;
    const body = new THREE.Mesh(tpl.bodyGeo, mat);
    body.castShadow = true; body.receiveShadow = true;
    v.group.add(body);
    v.blob = makeContactShadow(tpl.size.x * 1.25, tpl.size.z * 1.12);
    v.group.add(v.blob);
    v.wheels = [];
    const pos = [[tpl.halfTrack, tpl.frontZ], [-tpl.halfTrack, tpl.frontZ], [tpl.halfTrack, tpl.rearZ], [-tpl.halfTrack, tpl.rearZ]];
    for (let i = 0; i < 4; i++) {
      const piv = new THREE.Group();
      const w = new THREE.Object3D(); // drawn by the per-model instanced wheel pool
      // Right-hand wheels are the left wheel turned round (hub facing out), not mirrored: three.js flips triangle
      // winding for a mirrored object but not for a mirrored instance, so with scale.x = -1 every right-hand wheel
      // rendered inside out. The spin is on the parent, so the roll direction is unchanged.
      if (pos[i][0] < 0) w.rotation.y = Math.PI;
      v.wheels.push({ piv: null, spin: null, mark: w });
      const spin = new THREE.Group(); spin.add(w);
      piv.add(spin);
      v.group.add(piv);
      Object.assign(v.wheels[v.wheels.length - 1], { piv, spin });
    }
    if (kind === 'taxi') {
      // robotaxi: spinning roof lidar puck with a cyan ring
      const puck = new THREE.Group();
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.22, 10), mat);
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.235, 0.235, 0.05, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3EE6FF).multiplyScalar(2.2) }));
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.3), new THREE.MeshBasicMaterial({ color: 0x2A2638 }));
      ring.position.y = 0.05; fin.position.set(0.2, 0.16, 0);
      puck.add(base, ring, fin);
      puck.position.set(0, tpl.size.y + 0.08, -0.2);
      v.group.add(puck); v.puck = puck;
    }
    v.beam = beam(); v.beam.position.set(0, 0.7, tpl.size.z * 0.5); v.beam.visible = false; v.group.add(v.beam);
    scene.add(v.group);
    v.makePhysics(x, z, yaw, pos, y);
    v.ctrl = { throttle: 0, brake: 0, steer: 0, drift: false };
    v.steer = 0; v.sideK = TUNE.sideStiff; v.speed = 0; v.slip = 0;
    v.prevP = new THREE.Vector3(); v.curP = new THREE.Vector3(); v.prevQ = new THREE.Quaternion(); v.curQ = new THREE.Quaternion();
    v.snapshot(); v.prevP.copy(v.curP); v.prevQ.copy(v.curQ);
    v.lastImpact = 0;
    return v;
  }

  makePhysics(x, z, yaw, pos, y) {
    const R = phys.R, tpl = this.tpl;
    const gy = (y !== undefined ? groundY(x, z, y + 3, 8) : null) ?? groundY(x, z, 300) ?? 5;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.body = phys.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, gy, z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setCcdEnabled(true).setLinearDamping(0.05).setAngularDamping(0.6).setCanSleep(false));
    const hx = tpl.size.x / 2 - 0.05, hz = tpl.size.z / 2 - 0.05;
    const y0 = 0.26, y1 = Math.max(y0 + 0.5, tpl.beltY);
    const hy = (y1 - y0) / 2, rr = 0.12;
    const mass = TUNE.carMass * (this.kind === 'van' ? 1.3 : 1);
    const cd = R.ColliderDesc.roundCuboid(hx - rr, hy - rr, hz - rr, rr).setTranslation(0, y0 + hy, 0)
      .setFriction(0.04).setFrictionCombineRule(R.CoefficientCombineRule.Min).setRestitution(0.15) // bodywork glances off walls instead of sticking
      // Chassis ignores WALK sidewalk tops (the wheels carry the car; its floor at 0.26 m clears the 0.15 m kerb).
      .setCollisionGroups(groups(G.CAR, ALL & ~G.WALK))
      .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS)
      .setMassProperties(mass, { x: 0, y: 0.42, z: 0.05 }, { x: mass * 1.1, y: mass * 1.6, z: mass * 0.55 }, { x: 0, y: 0, z: 0, w: 1 });
    this.collider = phys.world.createCollider(cd, this.body);
    this.body.recomputeMassPropertiesFromColliders();
    this.mass = mass;
    const vc = phys.world.createVehicleController(this.body);
    vc.indexUpAxis = 1;
    vc.setIndexForwardAxis = 2;
    const k = TUNE.suspStiffness, sag = 9.81 / (4 * k);
    const rest = TUNE.suspRest, r = tpl.r;
    this.connY = r + rest - sag;
    for (let i = 0; i < 4; i++) {
      vc.addWheel({ x: pos[i][0], y: this.connY, z: pos[i][1] }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, rest, r);
      vc.setWheelSuspensionStiffness(i, k);
      vc.setWheelSuspensionCompression(i, TUNE.suspCompression);
      vc.setWheelSuspensionRelaxation(i, TUNE.suspRelax);
      vc.setWheelMaxSuspensionTravel(i, TUNE.suspTravel);
      vc.setWheelMaxSuspensionForce(i, 60000);
      vc.setWheelFrictionSlip(i, TUNE.frictionSlip);
      vc.setWheelSideFrictionStiffness(i, TUNE.sideStiff);
    }
    this.vc = vc;
    // wheels stand on roads, other cars and sidewalk tops: a wheel reaching the 0.15 m kerb finds the slab top and
    // the suspension takes the step (travel 0.25 m), so any car rolls up onto the pavement with a bump.
    if (!wheelFilter) wheelFilter = groups(ALL, G.STATIC | G.CAR | G.WALK);
  }

  snapshot() {
    const t = this.body.translation(), r = this.body.rotation();
    this.curP.set(t.x, t.y, t.z); this.curQ.set(r.x, r.y, r.z, r.w);
  }

  heading() { const q = this.curQ; return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x)); }

  fixedUpdate(dt) {
    this.prevP.copy(this.curP); this.prevQ.copy(this.curQ);
    const vc = this.vc, c = this.ctrl;
    const fwdSpeed = vc.currentVehicleSpeed();
    this.speed = fwdSpeed;
    const as = Math.abs(fwdSpeed);
    let maxSteer = TUNE.maxSteer + (TUNE.maxSteerHighSpeed - TUNE.maxSteer) * clamp(as / 32, 0, 1);
    if (c.drift || this.slip > 0.2) maxSteer = Math.max(maxSteer, 0.42); // countersteer authority while sliding
    let target = c.steer * maxSteer;
    // while sliding, the front wheels can't steer past the direction of travel by more than ~9 deg:
    // full-lock countersteer then holds the arc (front tyre near zero slip) instead of flicking into a spin
    // (only while the player is actively steering or holding the handbrake: hands-off means wheels straight)
    if ((c.drift || Math.abs(c.steer) > 0.05) && Math.abs(this.slipSigned || 0) > 0.1 && Math.abs(fwdSpeed) > 5) {
      const beta = this.slipSigned;
      target = clamp(target, beta - 0.16, beta + 0.16);
    }
    const rate = (c.drift ? 4.5 : 3.0) * dt;
    this.steer += clamp(target - this.steer, -rate, rate);
    vc.setWheelSteering(0, this.steer); vc.setWheelSteering(1, this.steer);
    // engine/brake
    let eng = 0, brk = 0;
    const top = this.topSpeed || 42;
    if (c.throttle > 0) {
      if (fwdSpeed < -1) brk = TUNE.brakeForce * 0.6; else eng = TUNE.engineForce * c.throttle * clamp(1 - fwdSpeed / top, 0, 1) * (this.power || 1);
    }
    if (c.brake > 0) {
      if (fwdSpeed > 1) brk = TUNE.brakeForce * c.brake;
      else eng = -TUNE.engineForce * 0.45 * c.brake * clamp(1 + fwdSpeed / 12, 0, 1);
    }
    // off-throttle: engine braking + rolling resistance (~2-3 m/s^2) so a released car actually comes to rest; parked on hills
    if (c.throttle === 0 && c.brake === 0) brk = Math.abs(fwdSpeed) < 2 ? 12 : (c.drift ? 0.8 : 18);
    for (let i = 0; i < 4; i++) vc.setWheelBrake(i, brk * (i < 2 ? 0.6 : 0.4));
    vc.setWheelEngineForce(2, eng / 2); vc.setWheelEngineForce(3, eng / 2);
    // handbrake drift: rear side friction to ~1/3, restore over ~0.3 s
    const wantK = c.drift ? TUNE.sideStiff * TUNE.driftRearSide : TUNE.sideStiff;
    if (c.drift) this.sideK = wantK; else this.sideK = Math.min(wantK, this.sideK + (TUNE.sideStiff * (1 - TUNE.driftRearSide) * dt) / TUNE.gripRestore);
    vc.setWheelSideFrictionStiffness(2, this.sideK); vc.setWheelSideFrictionStiffness(3, this.sideK);
    // rear grip limit follows the same 1/3 cut so the tail actually steps out
    // tyre curve: past ~30 deg of slip the rear bites back, so a held slide settles into an arc instead of a spin
    const cut = (this.sideK / TUNE.sideStiff - TUNE.driftRearSide) / (1 - TUNE.driftRearSide);
    const bite = clamp((this.slip - 0.5) / 0.35, 0, 1);
    // handbrake: rear grip limit drops to 30 % (was 50 %, too much to break traction at 15+ m/s); bites back past ~30 deg
    const gripK = Math.max(0.3 + 0.7 * cut, 0.3 + 0.55 * bite);
    vc.setWheelFrictionSlip(2, TUNE.frictionSlip * gripK); vc.setWheelFrictionSlip(3, TUNE.frictionSlip * gripK);
    // handbrake pull: the locked rear unloads and the tail kicks toward the steer for ~0.35 s
    if (c.drift && !this.wasDrift) this.kickT = 0.35;
    this.wasDrift = c.drift;
    const yawRate = this.body.angvel().y;
    if (this.kickT > 0 && c.drift && Math.abs(c.steer) > 0.1 && fwdSpeed > 6 && this.slip < 0.33 && Math.abs(yawRate) < 1.1) {
      this.kickT -= dt;
      const up = _up.set(0, 1, 0).applyQuaternion(_q.copy(this.body.rotation()));
      const k = c.steer * this.mass * 1.6 * (5.0 + 0.25 * Math.max(0, fwdSpeed - 10)) * dt;
      this.body.applyTorqueImpulse({ x: up.x * k, y: up.y * k, z: up.z * k }, true);
    }
    // tyre yaw damping (off the handbrake only): grippy tyres resist rotating faster than the steering geometry asks
    // for (yaw = v * tan(steer) / wheelbase), so a braking turn stops rotating when the keys come up instead of
    // carrying ~40 deg of leftover yaw into the kerb. Handbrake slides are untouched.
    if (!c.drift && this.sideK > TUNE.sideStiff * 0.95 && this.wheelsInContact() >= 3) {
      const wb = Math.abs(this.tpl.frontZ - this.tpl.rearZ) || 2.6;
      const want = (fwdSpeed * Math.tan(this.steer)) / wb;
      const yr = this.body.angvel().y;
      const excess = yr - want;
      const k = -excess * this.mass * 1.6 * 6.0 * dt;
      this.body.applyTorqueImpulse({ x: 0, y: k, z: 0 }, true);
    }
    vc.updateVehicle(dt, undefined, wheelFilter);
    // anti-roll / anti-pitch torque + aero drag
    const b = this.body, rot = b.rotation(), av = b.angvel(), lv = b.linvel();
    const q = _q.set(rot.x, rot.y, rot.z, rot.w);
    const up = _up.set(0, 1, 0).applyQuaternion(q), fw = _fw.set(0, 0, 1).applyQuaternion(q), rt = _rt.set(1, 0, 0).applyQuaternion(q);
    const roll = Math.asin(clamp(rt.y, -1, 1));
    const pitch = Math.asin(clamp(fw.y, -1, 1));
    const rollRate = av.x * fw.x + av.y * fw.y + av.z * fw.z;
    const pitchRate = av.x * rt.x + av.y * rt.y + av.z * rt.z;
    const m = this.mass;
    const kr = m * 9, kp = m * 4, cr = m * 1.6;
    const inContact = this.wheelsInContact();
    if (inContact >= 2) {
      const tRoll = (-roll * kr - rollRate * cr) * dt; // torque about fw restores rt.y -> 0
      const tPitch = (-pitch * kp * 0.0 - pitchRate * cr * 0.6) * dt;
      b.applyTorqueImpulse({ x: fw.x * tRoll + rt.x * tPitch, y: fw.y * tRoll + rt.y * tPitch, z: fw.z * tRoll + rt.z * tPitch }, true);
      // drift yaw assist from countersteer is physical; only a little downforce for stability
      b.applyImpulse({ x: 0, y: -m * 0.0015 * (lv.x * lv.x + lv.z * lv.z) * dt * 10, z: 0 }, true);
    }
    const sp = Math.hypot(lv.x, lv.y, lv.z);
    const drag = 0.42 * sp * dt;
    b.applyImpulse({ x: -lv.x * drag, y: 0, z: -lv.z * drag }, true);
    // slip angle for drift feedback
    const lat = lv.x * rt.x + lv.z * rt.z, lon = lv.x * fw.x + lv.z * fw.z;
    this.slip = Math.abs(lon) > 2 ? Math.atan2(Math.abs(lat), Math.abs(lon)) : 0;
    this.slipSigned = Math.abs(lon) > 2 ? Math.atan2(lat, Math.abs(lon)) : 0;
    this.lat = lat; this.lon = lon;
  }

  wheelsInContact() { let n = 0; for (let i = 0; i < 4; i++) if (this.vc.wheelIsInContact(i)) n++; return n; }

  postStep() { this.snapshot(); }

  teleport(x, z, yaw) {
    const gy = groundY(x, z, 300) ?? this.curP.y;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.body.setTranslation({ x, y: gy, z }, true);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.snapshot(); this.prevP.copy(this.curP); this.prevQ.copy(this.curQ);
    this.steer = 0;
  }

  render(alpha, night) {
    this.group.position.lerpVectors(this.prevP, this.curP, alpha);
    this.group.quaternion.slerpQuaternions(this.prevQ, this.curQ, alpha);
    const vc = this.vc;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const cp = vc.wheelChassisConnectionPointCs(i);
      const len = vc.wheelSuspensionLength(i) ?? TUNE.suspRest;
      w.piv.position.set(cp.x, cp.y - len, cp.z);
      w.piv.rotation.y = vc.wheelSteering(i) || 0;
      w.spin.rotation.x = vc.wheelRotation(i) || 0;
    }
    if (this.puck) this.puck.rotation.y += 0.25;
    this.beam.visible = night > 0.15;
    this.mat.userData.uBrake.value = this.ctrl.brake > 0 && this.speed > 0.5 ? 1 : 0;
  }

  // world-space tyre bottom gap for wheel i (for the self-test)
  tyreGap(i) {
    const cp = this.vc.wheelChassisConnectionPointCs(i);
    const len = this.vc.wheelSuspensionLength(i);
    const p = new THREE.Vector3(cp.x, cp.y - len - this.tpl.r, cp.z).applyQuaternion(this.curQ).add(this.curP);
    const gy = groundY(p.x, p.z, p.y + 1.5, 4);
    return gy === null ? null : p.y - gy;
  }

  // body ground line vs the plane through the four tyre contact points (the road under the car)
  floorGapContact() {
    let sum = 0, n = 0;
    for (let i = 0; i < 4; i++) {
      if (!this.vc.wheelIsInContact(i)) return null;
      const cp = this.vc.wheelContactPoint(i);
      const local = new THREE.Vector3(cp.x, cp.y, cp.z).sub(this.curP).applyQuaternion(this.curQ.clone().invert());
      sum += local.y; n++;
    }
    return n ? -(sum / n) : null;
  }

  floorGap() {
    const p = this.curP;
    const gy = groundY(p.x, p.z, p.y + 1.5, 4);
    return gy === null ? null : p.y - gy;
  }

  dispose(scene) {
    scene.remove(this.group);
    releaseContactShadow(this.blob);
    phys.world.removeVehicleController(this.vc);
    phys.world.removeRigidBody(this.body);
  }
}
const _q = new THREE.Quaternion(), _up = new THREE.Vector3(), _fw = new THREE.Vector3(), _rt = new THREE.Vector3();
