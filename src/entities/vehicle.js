// Vehicles: GLB templates with measured wheels (baked wheels hidden, our suspension wheels are the only set),
// Rapier dynamic chassis + DynamicRayCastVehicleController, candy toon paint, night lights.
import * as THREE from 'three';
import { loadGLTF } from '../core/assets.js';
import { toonify } from '../core/toon.js';
import { phys, G, groups, ALL, groundY } from '../core/physics.js';
import { TUNE } from '../core/config.js';
import { makeContactShadow } from './shadowblob.js';
import { clamp } from '../utils/math.js';

export const CAR_MODELS = {
  suv: { url: 'vehicles-quaternius/objects/cars__SUV/cars__SUV.glb', paint: /^white$/i, wheel: /wheel/i },
  taxi: { url: 'vehicles-quaternius/objects/cars__Taxi/cars__Taxi.glb', paint: /^yellow$/i, wheel: /wheel/i },
  van: { url: 'vehicles-objaverse/objects/french-delivery-van-a350a422/french-delivery-van-a350a422.glb', paint: /^body$/i, wheel: /wheel_/i },
  compact: { url: 'vehicles-objaverse/objects/british-compact-car-low-poly-model-e9dd83b4/british-compact-car-low-poly-model-e9dd83b4.glb', paint: /^miner_body$/i, wheel: /^wheel_/i },
};

export const SUN_VIEW = { value: new THREE.Vector3(0, 1, 0) };
const templates = new Map();

function paintMaterial(color) {
  const m = new THREE.MeshLambertMaterial({ color });
  return toonify(m, {
    key: 'paint', rim: true,
    hooks: {
      uniforms: { uSunView: SUN_VIEW },
      fragPars: 'uniform vec3 uSunView;',
      beforeOutput: `{
        vec3 V = normalize(vViewPosition);
        vec3 R = reflect(-V, normalize(normal));
        float s = dot(R, normalize(uSunView));
        float band = step(0.93, s) * 0.55 + step(0.985, s) * 0.45;
        float sky = step(0.55, normalize(normal).y * 0.5 + 0.5) * 0.08;
        outgoingLight += (band * (1.0 - uNight) + sky) * vec3(1.0, 0.93, 0.85) * 0.6;
      }`,
    },
  });
}

function stdToToon(m, kind) {
  const n = new THREE.MeshLambertMaterial({ color: m.color ? m.color.clone() : 0xffffff, map: m.map || null });
  const name = (m.name || '').toLowerCase();
  let key = 'car';
  if (/window|glass/.test(name)) { n.color.set(0x3A3F5C); key = 'carglass'; }
  if (/headlight|light/.test(name) && !/tail/.test(name)) { n.color.set(0xFFF1D6); n.emissive = new THREE.Color(0xFFE6B0); n.emissiveIntensity = 0.2; n.userData.head = true; key = 'carhead'; }
  if (/tail/.test(name)) { n.color.set(0xC8323A); n.emissive = new THREE.Color(0xFF2A3A); n.emissiveIntensity = 0.3; n.userData.tail = true; key = 'cartail'; }
  return toonify(n, { key, rim: true });
}

async function loadTemplate(kind) {
  if (templates.has(kind)) return templates.get(kind);
  const p = (async () => {
    const def = CAR_MODELS[kind];
    const g = await loadGLTF(def.url);
    const root = g.scene.clone(true);
    root.updateMatrixWorld(true);
    const wheels = [], bodyBox = new THREE.Box3();
    root.traverse((o) => {
      if (!o.isMesh) return;
      const box = new THREE.Box3().setFromObject(o);
      if (def.wheel.test(o.name) || def.wheel.test(o.parent?.name || '')) wheels.push({ o, box });
      else bodyBox.union(box);
    });
    const size = bodyBox.getSize(new THREE.Vector3());
    // wheel centres per quadrant; split axle-pair meshes
    const fronts = wheels.filter((w) => w.box.getCenter(new THREE.Vector3()).z > 0);
    let r = 0.33, wwid = 0.25;
    if (fronts.length) {
      const fb = fronts.reduce((b, w) => b.union(w.box), new THREE.Box3());
      const one = fronts.filter((w) => w.box.getCenter(new THREE.Vector3()).x > 0).reduce((b, w) => b.union(w.box), new THREE.Box3());
      r = (one.max.y - one.min.y) / 2 || (fb.max.y - fb.min.y) / 2;
      wwid = Math.max(0.15, one.max.x - one.min.x);
    }
    const all = wheels.reduce((b, w) => b.union(w.box), new THREE.Box3());
    const frontZ = fronts.length ? fronts.reduce((b, w) => b.union(w.box), new THREE.Box3()).getCenter(new THREE.Vector3()).z : size.z * 0.32;
    const rears = wheels.filter((w) => w.box.getCenter(new THREE.Vector3()).z <= 0);
    const rearZ = rears.length ? rears.reduce((b, w) => b.union(w.box), new THREE.Box3()).getCenter(new THREE.Vector3()).z : -size.z * 0.32;
    const halfTrack = wheels.length ? (all.max.x - all.min.x) / 2 - wwid / 2 : size.x * 0.42;
    const groundLine = wheels.length ? all.min.y : bodyBox.min.y;
    // wheel prototype: the front-left wheel meshes, recentred on their own centre
    const proto = new THREE.Group();
    const flList = fronts.filter((w) => w.box.getCenter(new THREE.Vector3()).x > 0);
    const flBox = flList.reduce((b, w) => b.union(w.box), new THREE.Box3());
    const flC = flBox.getCenter(new THREE.Vector3());
    for (const w of flList) {
      const m = w.o.clone();
      m.matrix.copy(w.o.matrixWorld); m.matrix.decompose(m.position, m.quaternion, m.scale);
      m.position.sub(flC);
      m.material = Array.isArray(m.material) ? m.material.map((x) => stdToToon(x)) : stdToToon(m.material);
      m.castShadow = true;
      proto.add(m);
    }
    for (const w of wheels) w.o.visible = false;
    // shift the body so the wheels' ground line is y = 0
    const wrap = new THREE.Group();
    root.position.y = -groundLine;
    wrap.add(root);
    let paintMats = [];
    root.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      o.castShadow = true; o.receiveShadow = true;
      const conv = (m) => (def.paint.test(m.name || '') ? (paintMats.push(m), m) : stdToToon(m));
      o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
    });
    const info = { kind, wrap, proto, r, halfTrack, frontZ, rearZ, size, groundLine, beltY: bodyBox.min.y - groundLine + size.y * 0.55, bodyMinY: bodyBox.min.y - groundLine };
    return info;
  })();
  templates.set(kind, p);
  return p;
}

let wheelFilter = null;
export class Vehicle {
  static async create(scene, kind, x, z, yaw, { paint = 0xE84A5F, role = 'traffic' } = {}) {
    const tpl = await loadTemplate(kind);
    const v = new Vehicle();
    v.kind = kind; v.role = role; v.tpl = tpl;
    v.group = new THREE.Group();
    const body = tpl.wrap.clone(true);
    const pm = paintMaterial(paint);
    v.paintMat = pm;
    body.traverse((o) => {
      if (!o.isMesh) return;
      if (Array.isArray(o.material)) o.material = o.material.map((m) => (m.userData.toon ? m : pm));
      else if (!o.material.userData.toon) o.material = pm;
    });
    v.lightMats = [];
    body.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) if (m.userData.head || m.userData.tail) v.lightMats.push(m); });
    v.group.add(body);
    v.group.add(makeContactShadow(tpl.size.x * 1.25, tpl.size.z * 1.12));
    v.wheels = [];
    const pos = [[tpl.halfTrack, tpl.frontZ], [-tpl.halfTrack, tpl.frontZ], [tpl.halfTrack, tpl.rearZ], [-tpl.halfTrack, tpl.rearZ]];
    for (let i = 0; i < 4; i++) {
      const piv = new THREE.Group();
      const w = tpl.proto.clone(true);
      if (pos[i][0] < 0) w.scale.x = -1;
      const spin = new THREE.Group(); spin.add(w);
      piv.add(spin);
      v.group.add(piv);
      v.wheels.push({ piv, spin });
    }
    scene.add(v.group);
    v.makePhysics(x, z, yaw, pos);
    v.ctrl = { throttle: 0, brake: 0, steer: 0, drift: false };
    v.steer = 0; v.sideK = TUNE.sideStiff; v.speed = 0; v.slip = 0;
    v.prevP = new THREE.Vector3(); v.curP = new THREE.Vector3(); v.prevQ = new THREE.Quaternion(); v.curQ = new THREE.Quaternion();
    v.snapshot(); v.prevP.copy(v.curP); v.prevQ.copy(v.curQ);
    v.lastImpact = 0;
    return v;
  }

  makePhysics(x, z, yaw, pos) {
    const R = phys.R, tpl = this.tpl;
    const gy = groundY(x, z, 300) ?? 5;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.body = phys.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, gy, z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setCcdEnabled(true).setLinearDamping(0.05).setAngularDamping(0.6).setCanSleep(false));
    const hx = tpl.size.x / 2 - 0.05, hz = tpl.size.z / 2 - 0.05;
    const y0 = 0.26, y1 = Math.max(y0 + 0.5, tpl.beltY);
    const hy = (y1 - y0) / 2, rr = 0.12;
    const mass = TUNE.carMass * (this.kind === 'van' ? 1.3 : 1);
    const cd = R.ColliderDesc.roundCuboid(hx - rr, hy - rr, hz - rr, rr).setTranslation(0, y0 + hy, 0)
      .setFriction(0.35).setRestitution(0.1)
      .setCollisionGroups(groups(G.CAR, ALL))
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
    if (!wheelFilter) wheelFilter = groups(ALL, G.STATIC | G.CAR | G.PROP);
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
    const maxSteer = TUNE.maxSteer + (TUNE.maxSteerHighSpeed - TUNE.maxSteer) * clamp(as / 32, 0, 1);
    const target = c.steer * maxSteer;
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
    if (c.throttle === 0 && c.brake === 0) brk = 1.2;
    for (let i = 0; i < 4; i++) vc.setWheelBrake(i, (c.drift && i >= 2 ? TUNE.brakeForce * 0.08 : 0) + brk * (i < 2 ? 0.6 : 0.4));
    vc.setWheelEngineForce(2, eng / 2); vc.setWheelEngineForce(3, eng / 2);
    // handbrake drift: rear side friction to ~1/3, restore over ~0.3 s
    const wantK = c.drift ? TUNE.sideStiff * TUNE.driftRearSide : TUNE.sideStiff;
    if (c.drift) this.sideK = wantK; else this.sideK = Math.min(wantK, this.sideK + (TUNE.sideStiff * (1 - TUNE.driftRearSide) * dt) / TUNE.gripRestore);
    vc.setWheelSideFrictionStiffness(2, this.sideK); vc.setWheelSideFrictionStiffness(3, this.sideK);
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
    const braking = this.ctrl.brake > 0 && this.speed > 0.5;
    for (const m of this.lightMats) {
      if (m.userData.head) m.emissiveIntensity = 0.3 + night * 3.5;
      else m.emissiveIntensity = (braking ? 3.0 : 0.3) + night * 1.2;
    }
  }

  // world-space tyre bottom gap for wheel i (for the self-test)
  tyreGap(i) {
    const cp = this.vc.wheelChassisConnectionPointCs(i);
    const len = this.vc.wheelSuspensionLength(i);
    const p = new THREE.Vector3(cp.x, cp.y - len - this.tpl.r, cp.z).applyQuaternion(this.curQ).add(this.curP);
    const gy = groundY(p.x, p.z, p.y + 1.5, 4);
    return gy === null ? null : p.y - gy;
  }

  floorGap() {
    const p = this.curP;
    const gy = groundY(p.x, p.z, p.y + 1.5, 4);
    return gy === null ? null : p.y - gy;
  }

  dispose(scene) {
    scene.remove(this.group);
    phys.world.removeVehicleController(this.vc);
    phys.world.removeRigidBody(this.body);
  }
}
const _q = new THREE.Quaternion(), _up = new THREE.Vector3(), _fw = new THREE.Vector3(), _rt = new THREE.Vector3(), _X = new THREE.Vector3();
