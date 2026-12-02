// The 2nd Street cable car: an International Orange landmark that clangs up and down the hero street.
// Kinematic Rapier body on a lane path (cars bump off it), waits for traffic ahead, loops out of sight.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toonMat } from '../core/toon.js';
import { phys, G, groups, ALL, groundY } from '../core/physics.js';
import { PAL } from '../core/config.js';
import { makeContactShadow } from '../entities/shadowblob.js';

function part(geo, color, x, y, z) {
  const g = geo.toNonIndexed(); g.translate(x, y, z);
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv');
  return g;
}

function buildGeo() {
  const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const OR = PAL.intlOrange, CREAM = 0xF4ECDD, DARK = 0x2A2638, WOOD = 0x8A5A3C, GLASS = 0x3A3F5C;
  const parts = [
    part(B(2.5, 0.35, 8.6), DARK, 0, 0.55, 0),               // chassis
    part(B(2.5, 1.0, 8.4), OR, 0, 1.2, 0),                    // lower body
    part(B(2.52, 0.12, 8.42), CREAM, 0, 1.75, 0),             // belt line
    part(B(2.46, 0.95, 5.0), GLASS, 0, 2.25, 0),              // enclosed cabin windows
    part(B(2.48, 0.95, 0.25), CREAM, 0, 2.25, 0),             // mullions
    part(B(2.48, 0.95, 0.25), CREAM, 0, 2.25, 1.6), part(B(2.48, 0.95, 0.25), CREAM, 0, 2.25, -1.6),
    part(B(2.56, 0.22, 8.8), OR, 0, 2.85, 0),                 // roof fascia
    part(B(2.2, 0.25, 8.2), CREAM, 0, 3.07, 0),               // roof
    part(B(0.5, 0.25, 0.5), 0xF2C14E, 0, 3.3, 3.6),           // bell housing
    part(B(2.9, 0.08, 1.4), WOOD, 0, 0.75, 3.5), part(B(2.9, 0.08, 1.4), WOOD, 0, 0.75, -3.5), // open-end running boards
    part(B(0.1, 2.1, 0.1), CREAM, 1.2, 1.8, 3.9), part(B(0.1, 2.1, 0.1), CREAM, -1.2, 1.8, 3.9),
    part(B(0.1, 2.1, 0.1), CREAM, 1.2, 1.8, -3.9), part(B(0.1, 2.1, 0.1), CREAM, -1.2, 1.8, -3.9),
  ];
  for (const z of [-2.8, 2.8]) for (const x of [-0.9, 0.9]) parts.push(part(new THREE.CylinderGeometry(0.32, 0.32, 0.2, 10).rotateZ(Math.PI / 2), DARK, x, 0.32, z));
  return mergeGeometries(parts, false);
}

export function buildCableCar(game, edge, startS, spanBack, spanAhead) {
  const net = game.net;
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(buildGeo(), toonMat({ vertexColors: true }, { key: 'cablecar', rim: true }));
  mesh.castShadow = true; mesh.receiveShadow = true;
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xFFE6B0).multiplyScalar(2.5) }));
  lamp.position.set(0, 2.0, 4.25);
  group.add(mesh, lamp, makeContactShadow(3.0, 9.4));
  game.scene.add(group);
  const R = phys.R;
  const body = phys.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());
  phys.world.createCollider(R.ColliderDesc.cuboid(1.25, 1.4, 4.3).setTranslation(0, 1.6, 0).setCollisionGroups(groups(G.CAR, ALL)), body);
  // runs in the oncoming lane (toward the hero camera), from `spanAhead` m ahead to `spanBack` m behind the start
  const dir = edge.oneway ? 1 : -1;
  // tpl.size: its footprint with the running boards, so Peds.hitCheck strikes people with it like any car (feedback.js)
  const tram = { group, body, s: 0, speed: 0, curP: new THREE.Vector3(), heading: () => tram.yaw, yaw: 0, isTram: true, bellT: 0, tpl: { size: new THREE.Vector3(2.9, 3.2, 8.8) } };
  const pose = {};
  // path parameter u: distance travelled along the street toward the camera, walking across edge joins by name
  function poseAt(u) {
    // u = 0 at spanAhead ahead of start, increasing toward the camera
    let s = startS + spanAhead - u;
    let e = edge;
    let guard = 0;
    while (s > e.len && guard++ < 10) { const nx = (net.adj.get(e.to) || []).find((x) => x !== e && x.name === e.name && x.from === e.to); if (!nx) { s = e.len; break; } s -= e.len; e = nx; }
    while (s < 0 && guard++ < 20) { const pv = (net.adj.get(e.from) || []).find((x) => x !== e && x.name === e.name && x.to === e.from); if (!pv) { s = 0; break; } e = pv; s += e.len; }
    const sd = dir > 0 ? s : s; // lanePose takes distance along travel; we pass along-edge distance and flip below
    return net.lanePose(e, dir, 0, dir > 0 ? sd : e.len - sd, pose);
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
