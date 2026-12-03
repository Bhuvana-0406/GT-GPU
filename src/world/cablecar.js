// The 2nd Street cable car: an International Orange landmark that clangs up and down the hero street.
// Kinematic Rapier body on a lane path (cars bump off it), waits for traffic ahead, loops out of sight.
// Body: Rail Island Factory's San Francisco cable car (CC0, public/assets/gt-gpu/vehicles-external/sf-cable-car,
// NOTICE.md), baked once to vertex colours (no textures) in place of the old stacked-box car.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toonMat } from '../core/toon.js';
import { loadGLTF } from '../core/assets.js';
import { floatGeometry } from '../utils/math.js';
import { phys, G, groups, ALL, groundY } from '../core/physics.js';
import { PAL } from '../core/config.js';
import { makeContactShadow } from '../entities/shadowblob.js';

// Role colours by source material name; every other material keeps its authored colour (cream panels, gold and
// brass trim, wood ends, dark bogies). The Powell livery's maroon body becomes the game's International Orange.
const ROLE = { ccBody: PAL.intlOrange, glass: 0x2A3346, black: 0x24232C };

/**
 * Bake the cable car GLB into one vertex-coloured geometry: car forward on +z, wheels on y = 0, centred on its
 * footprint. Collision proxies (none in this file today) would be skipped by name.
 * @returns {Promise<{geo: THREE.BufferGeometry, size: THREE.Vector3, lamp: THREE.Vector3}>}
 */
async function bakeGeo() {
  const gltf = await loadGLTF('vehicles-external/sf-cable-car/sf-cable-car.glb');
  gltf.scene.updateMatrixWorld(true);
  const parts = [], lamp = new THREE.Vector3();
  gltf.scene.traverse((o) => {
    if (!o.isMesh || /collision|collider/i.test(o.name)) return;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    const g = floatGeometry(o.geometry).applyMatrix4(o.matrixWorld);
    const ng = g.index ? g.toNonIndexed() : g;
    if (!ng.attributes.normal) ng.computeVertexNormals();
    const c = ROLE[m.name] !== undefined ? new THREE.Color(ROLE[m.name]) : m.color.clone();
    const n = ng.attributes.position.count, C = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { C[i * 3] = c.r; C[i * 3 + 1] = c.g; C[i * 3 + 2] = c.b; }
    ng.setAttribute('color', new THREE.BufferAttribute(C, 3));
    for (const k of Object.keys(ng.attributes)) if (!['position', 'normal', 'color'].includes(k)) ng.deleteAttribute(k);
    if (m.name === 'lampHead') { ng.computeBoundingBox(); ng.boundingBox.getCenter(lamp); }
    parts.push(ng);
  });
  // the source runs along +x (headlamp at +x); the game's car runs along +z
  const geo = mergeGeometries(parts, false).rotateY(-Math.PI / 2);
  lamp.set(-lamp.z, lamp.y, lamp.x);
  geo.computeBoundingBox();
  const b = geo.boundingBox, cx = (b.min.x + b.max.x) / 2, cz = (b.min.z + b.max.z) / 2;
  geo.translate(-cx, -b.min.y, -cz); lamp.x -= cx; lamp.y -= b.min.y; lamp.z -= cz;
  geo.computeBoundingBox(); geo.computeBoundingSphere();
  return { geo, size: geo.boundingBox.getSize(new THREE.Vector3()), lamp };
}

export async function buildCableCar(game, edge, startS, spanBack, spanAhead) {
  const net = game.net;
  const group = new THREE.Group();
  const baked = await bakeGeo();
  // double-sided: the source's open ends, window frames and dash panels are single sheets seen from both sides
  const mesh = new THREE.Mesh(baked.geo, toonMat({ vertexColors: true, side: THREE.DoubleSide }, { key: 'cablecar', rim: true }));
  mesh.castShadow = true; mesh.receiveShadow = true;
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xFFE6B0).multiplyScalar(2.5) }));
  lamp.position.copy(baked.lamp).add(new THREE.Vector3(0, 0, 0.12)); // just proud of the source's headlamp lens
  group.add(mesh, lamp, makeContactShadow(baked.size.x, baked.size.z + 0.6));
  game.scene.add(group);
  const R = phys.R;
  const body = phys.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());
  phys.world.createCollider(R.ColliderDesc.cuboid(1.25, 1.4, 4.3).setTranslation(0, 1.6, 0).setCollisionGroups(groups(G.CAR, ALL)), body);
  // runs in the oncoming lane (toward the hero camera), from `spanAhead` m ahead to `spanBack` m behind the start
  const dir = edge.oneway ? 1 : -1;
  // tpl.size: its measured footprint with the running boards, so Peds.hitCheck strikes people with it like any car
  const tram = { group, body, s: 0, speed: 0, curP: new THREE.Vector3(), heading: () => tram.yaw, yaw: 0, isTram: true, bellT: 0, tpl: { size: baked.size } };
  const pose = {};
  // path parameter u: distance travelled along the street toward the camera, walking across edge joins by name
  function poseAt(u) {
    // u = 0 at spanAhead ahead of start, increasing toward the camera
    let s = startS + spanAhead - u;
    let e = edge;
    let guard = 0;
    while (s > e.len && guard++ < 10) { const nx = (net.adj.get(e.to) || []).find((x) => x !== e && x.name === e.name && x.from === e.to); if (!nx) { s = e.len; break; } s -= e.len; e = nx; }
    while (s < 0 && guard++ < 20) { const pv = (net.adj.get(e.from) || []).find((x) => x !== e && x.name === e.name && x.to === e.from); if (!pv) { s = 0; break; } e = pv; s += e.len; }
    return net.lanePose(e, dir, 0, dir > 0 ? s : e.len - s, pose); // lanePose takes distance along travel: flip along-edge s
  }
  const total = spanAhead + spanBack;
  tram.u = spanAhead - 70; // starts ~70 m up the street, clanging toward the hero camera
  tram.update = (dt, vehicles) => {
    // stop for anything ahead in its lane
    const ahead = poseAt(tram.u + 3);
    const fx = ahead.fx, fz = ahead.fz;
    let block = 1e9;
    for (const o of vehicles) {
      const dx = o.curP.x - tram.curP.x, dz = o.curP.z - tram.curP.z;
      const f = dx * fx + dz * fz, l = Math.abs(dx * -fz + dz * fx);
      if (f > 0 && f < 14 && l < 2.0 && Math.abs(o.speed) < 4) block = Math.min(block, f);
    }
    // and for people in its lane ahead, the founder on foot included (traffic cars do the same): it ran on through
    // anyone standing on the rails, and the founder in front of it was shoved down the street along its bumper
    const people = game.peds ? game.peds.list : [];
    const onFoot = !game.player?.car && game.founder?.enabled;
    for (let i = -1; i < people.length; i++) {
      const q = i < 0 ? (onFoot ? game.founder.cur : null) : !people[i].reacting && people[i].group.visible ? people[i].cur : null;
      if (!q) continue;
      const dx = q.x - tram.curP.x, dz = q.z - tram.curP.z;
      const f = dx * fx + dz * fz, l = Math.abs(dx * -fz + dz * fx);
      if (f > 0 && f < 14 && l < 1.9) block = Math.min(block, f);
    }
    const want = block < 10 ? 0 : 5.5;
    tram.speed += Math.max(-4 * dt, Math.min(1.2 * dt, want - tram.speed));
    tram.u += tram.speed * dt;
    if (tram.u > total) {
      // loop back to the far end once it has rolled out of view behind the camera
      const p = poseAt(0);
      if (!game.isVisible(p.x, p.z)) tram.u = 0; else tram.u = total;
    }
    const p = poseAt(tram.u);
    const y = groundY(p.x, p.z, p.y + 5, 12) ?? p.y;
    tram.yaw = Math.atan2(p.fx, p.fz);
    tram.curP.set(p.x, y, p.z);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), tram.yaw);
    body.setNextKinematicTranslation({ x: p.x, y, z: p.z });
    body.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    group.position.set(p.x, y, p.z); group.quaternion.copy(q);
    lamp.visible = game.sky.state.night > 0.2;
  };
  return tram;
}
