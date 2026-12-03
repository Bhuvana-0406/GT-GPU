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
import { PAL, TEST_MODE } from '../core/config.js';
import { input } from '../core/input.js';
import { makeContactShadow } from '../entities/shadowblob.js';

// Role colours by source material name; every other material keeps its authored colour (cream panels, gold and
// brass trim, wood ends, dark bogies). The Powell livery's maroon body becomes the game's International Orange.
const ROLE = { ccBody: PAL.intlOrange, glass: 0x2A3346, black: 0x24232C };

/**
 * Bake the cable car GLB into one vertex-coloured geometry: car forward on +z, wheels on y = 0, centred on its
 * footprint. Collision proxies (none in this file today) would be skipped by name. Also measures its collision
 * boxes from the baked vertices (see collisionBoxes).
 * @returns {Promise<{geo: THREE.BufferGeometry, size: THREE.Vector3, lamp: THREE.Vector3, boxes: THREE.Box3[]}>}
 */
async function bakeGeo() {
  const gltf = await loadGLTF('vehicles-external/sf-cable-car/sf-cable-car.glb');
  gltf.scene.updateMatrixWorld(true);
  const parts = [], lamp = new THREE.Vector3(), shell = []; // shell: [first vertex, count] of the body-shell parts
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
    if (m.name === 'ccBody') shell.push([parts.reduce((t, q) => t + q.attributes.position.count, 0), n]);
    parts.push(ng);
  });
  // the source runs along +x (headlamp at +x); the game's car runs along +z
  const geo = mergeGeometries(parts, false).rotateY(-Math.PI / 2);
  lamp.set(-lamp.z, lamp.y, lamp.x);
  geo.computeBoundingBox();
  const b = geo.boundingBox, cx = (b.min.x + b.max.x) / 2, cz = (b.min.z + b.max.z) / 2;
  geo.translate(-cx, -b.min.y, -cz); lamp.x -= cx; lamp.y -= b.min.y; lamp.z -= cz;
  geo.computeBoundingBox(); geo.computeBoundingSphere();
  return { geo, size: geo.boundingBox.getSize(new THREE.Vector3()), lamp, boxes: collisionBoxes(geo, shell) };
}

/**
 * The car's collision volume, measured from its own vertices: the painted body shell (source material ccBody) sets
 * the body's half-width; everything outboard of it is the running boards (ccStep and their dark edge strip), and
 * the top of those sets where the wide part ends. Below that line: one box out to the boards; above it: one box out
 * to the widest thing still on the car (roof, poles, body). Each box is the vertices' own bounding box, nothing
 * hand-sized; with no outboard parts it is just the whole car's box.
 * @param {THREE.BufferGeometry} geo baked, centred geometry (car on +z, wheels on y = 0)
 * @param {number[][]} shell [first vertex, count] ranges of the body-shell parts in geo
 * @returns {THREE.Box3[]}
 */
function collisionBoxes(geo, shell) {
  const P = geo.attributes.position, n = P.count;
  let bodyX = 0;
  for (const [a, c] of shell) for (let i = a; i < a + c; i++) bodyX = Math.max(bodyX, Math.abs(P.getX(i)));
  let boardTop = -Infinity;
  if (bodyX > 0) for (let i = 0; i < n; i++) if (Math.abs(P.getX(i)) > bodyX + 1e-3) boardTop = Math.max(boardTop, P.getY(i));
  if (!isFinite(boardTop)) return [geo.boundingBox.clone()];
  const low = new THREE.Box3(), high = new THREE.Box3(), v = new THREE.Vector3();
  for (let i = 0; i < n; i++) { v.fromBufferAttribute(P, i); (v.y <= boardTop ? low : high).expandByPoint(v); }
  // stack them: the upper box starts where the lower one ends, so there is no seam to catch on
  high.min.y = low.max.y;
  return [low, high].filter((b) => !b.isEmpty());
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
  // Collider = the baked mesh's own measured boxes (collisionBoxes): from the rails to the top of the running boards
  // out to the boards (3.04 m wide), and above that out to the body and roof (2.6 m), the full measured length. Its
  // footprint from above is baked.size, the same footprint Peds.hitCheck strikes with (tpl.size below), so a car and
  // a person meet one volume. It used to be one hand-sized 2.5 x 2.8 x 8.6 m box from 0.2 m up: 0.27 m inside the
  // running boards each side and 0.11 m proud of each end.
  const colliders = baked.boxes.map((b) => {
    const h = b.getSize(new THREE.Vector3()).multiplyScalar(0.5), c = b.getCenter(new THREE.Vector3());
    const col = phys.world.createCollider(R.ColliderDesc.cuboid(h.x, h.y, h.z).setTranslation(c.x, c.y, c.z).setCollisionGroups(groups(G.CAR, ALL)), body);
    return { col, h, c };
  });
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
    tram.probe?.(dt);
  };
  if (TEST_MODE) { tram.probe = contactProbe(game, tram, mesh, colliders, baked.size); installSetupKeys(game, tram, poseAt); }
  return tram;
}

/**
 * Test-only (?test=1) logging, never touches game state. Three kinds of line, each measured against the drawn mesh
 * with rays cast onto the baked geometry:
 *   TRAMCONTACT  where its collider first meets each car (Rapier contact point, tram-local). meshGap: how far the mesh
 *                reaches past that point along the contact normal (> 0 collider short of the body, < 0 proud of
 *                it); meshGapBoards: the same at running-board height (0.335 m), horizontally.
 *   TRAMPED      where the founder is struck (tram-local position the step it happened): distance from their centre
 *                to the footprint rectangle hitCheck tests (strike at < 0.3 m, its body radius) and to the nearest
 *                drawn surface.
 *   TRAMSIDE     the founder pressed against its side (alongside it, within 2.5 m, for 1.5 s, or on leaving): the
 *                closest their centre got to its centre line, and the nearest drawn surface from there.
 * At most 3 TRAMCONTACT lines and one of each other (the screenshot harness keeps only the first 10 console lines).
 */
function contactProbe(game, tram, mesh, colliders, size) {
  const r3 = (v) => Math.round(v * 1000) / 1000, ray = new THREE.Raycaster(), seen = new Set();
  const foot = { x: size.x / 2, z: size.z / 2 };
  let cars = 0, pedDone = false, sideDone = false, lastLocal = null, wasReacting = false, side = null;
  const cast = (o, d, far) => {
    mesh.updateWorldMatrix(true, false);
    ray.set(o.clone().applyMatrix4(mesh.matrixWorld), d.clone().transformDirection(mesh.matrixWorld)); ray.far = far;
    const hit = ray.intersectObject(mesh, false)[0];
    return hit ? hit.distance : null;
  };
  // how far out the mesh reaches past a tram-local point along local direction n: rays from 3 m outside, inward,
  // five across the face (+-0.3 m along its horizontal tangent) so one slipping between posts doesn't read as empty
  const meshGap = (p, n) => {
    const t = new THREE.Vector3(-n.z, 0, n.x).normalize(), d = n.clone().negate();
    let best = null;
    for (const k of [-0.3, -0.15, 0, 0.15, 0.3]) {
      const h = cast(p.clone().addScaledVector(n, 3).addScaledVector(t, k), d, 6);
      if (h !== null && (best === null || 3 - h > best)) best = 3 - h;
    }
    return best === null ? null : r3(best);
  };
  // nearest drawn surface from a tram-local point at height y: 24 horizontal rays round it
  const near = (p, y) => {
    let m = Infinity;
    for (let a = 0; a < 24; a++) { const h = cast(p.clone().setY(y), new THREE.Vector3(Math.sin(a * Math.PI / 12), 0, Math.cos(a * Math.PI / 12)), 4); if (h !== null) m = Math.min(m, h); }
    return isFinite(m) ? r3(m) : null;
  };
  const toLocal = (x, y, z) => new THREE.Vector3(x, y, z).sub(tram.group.position).applyQuaternion(tram.group.quaternion.clone().invert());
  const boxes = colliders.map(({ h, c }) => [[r3(c.x - h.x), r3(c.y - h.y), r3(c.z - h.z)], [r3(c.x + h.x), r3(c.y + h.y), r3(c.z + h.z)]]);
  const v3 = (p) => [r3(p.x), r3(p.y), r3(p.z)];
  return (dt) => {
    for (const { col, c } of colliders) {
      if (cars >= 3) break;
      phys.world.contactPairsWith(col, (other) => {
        if (seen.has(other.handle) || cars >= 3) return;
        const v = game.vehicles.find((q) => q.collider && q.collider.handle === other.handle);
        phys.world.contactPair(col, other, (m, flipped) => {
          if (seen.has(other.handle) || m.numContacts() < 1) return;
          let k = 0; for (let i = 1; i < m.numContacts(); i++) if (m.contactDist(i) < m.contactDist(k)) k = i;
          if (m.contactDist(k) > 0.02) return; // speculative contact, not touching yet
          // the point on the tram's own box, in its collider frame (= tram frame shifted by the box centre)
          const lp = flipped ? m.localContactPoint2(k) : m.localContactPoint1(k), ln = flipped ? m.localNormal2() : m.localNormal1();
          seen.add(other.handle); cars++;
          const p = new THREE.Vector3(lp.x + c.x, lp.y + c.y, lp.z + c.z), n = new THREE.Vector3(ln.x, ln.y, ln.z).normalize();
          const nh = new THREE.Vector3(n.x, 0, n.z).normalize(), lv = v ? v.body.linvel() : { x: 0, z: 0 };
          console.error('TRAMCONTACT ' + JSON.stringify({ with: v ? v.kind + (v === game.player.car ? '(player)' : '') : 'collider' + other.handle,
            boxes, at: v3(p), normal: v3(n), depth: r3(m.contactDist(k)), meshGap: meshGap(p, n), meshGapBoards: meshGap(p.clone().setY(0.335), nh),
            tramSpeed: r3(tram.speed), carSpeed: r3(Math.hypot(lv.x, lv.z)) }));
        });
      });
    }
    const f = game.founder;
    if (!f) return;
    const reacting = !!f.reacting;
    if (!pedDone && reacting && !wasReacting && lastLocal && Math.abs(lastLocal.z) < 8 && Math.abs(lastLocal.x) < 4) {
      pedDone = true;
      const fx = Math.max(0, Math.abs(lastLocal.x) - foot.x), fz = Math.max(0, Math.abs(lastLocal.z) - foot.z);
      console.error('TRAMPED ' + JSON.stringify({ founderLocal: v3(lastLocal), footprintHalf: [r3(foot.x), r3(foot.z)], toFootprint: r3(Math.hypot(fx, fz)),
        toMeshAt0_33m: near(lastLocal, 0.33), toMeshAt1m: near(lastLocal, 1), boxes, tramSpeed: r3(tram.speed), kind: f.reacting.kind || 'knock' }));
    }
    wasReacting = reacting;
    if (reacting) return;
    lastLocal = toLocal(f.cur.x, f.cur.y, f.cur.z);
    // pressed against the side: alongside its body, within 2.5 m of its centre line, on foot
    if (sideDone || game.player.car) return;
    const along = Math.abs(lastLocal.z) < foot.z - 0.5 && Math.abs(lastLocal.x) < 2.5;
    if (along) {
      side ||= { t: 0, min: Infinity, at: null, speed: 0 };
      side.t += dt;
      if (Math.abs(lastLocal.x) < side.min) { side.min = Math.abs(lastLocal.x); side.at = lastLocal.clone(); side.speed = tram.speed; }
    }
    if (side && (side.t > 1.5 || !along)) {
      sideDone = true;
      console.error('TRAMSIDE ' + JSON.stringify({ closestLat: r3(side.min), at: v3(side.at), secs: r3(side.t), footprintHalfX: r3(foot.x),
        toMeshAt0_33m: near(side.at, 0.33), toMeshAt1m: near(side.at, 1), boxes, tramSpeed: r3(side.speed) }));
    }
  };
}

/**
 * Test-only (?test=1) setup keys for the collider proofs, positions only (no tuning, no assists). Each waits until
 * the cable car is rolling at its cruise speed, then places, relative to where it is:
 *   PageUp        the player in the founder's parked car, at rest in the cable car's lane 18 m ahead of it, facing it
 *               (hold W to drive into its nose)
 *   Shift+PageUp  the same car 4.2 m right of its centre line, 6 m ahead of its centre, nose toward its flank
 *               (hold W to drive into its side as it rolls past)
 *   PageDown        the founder on foot 2.1 m right of its centre line (just outside the 1.9 m it brakes for), 6.5 m
 *               ahead of its centre, facing across its path, camera behind them (hold W to walk into its path)
 *   Shift+PageDown  the founder 2.6 m right of its centre line, 2.5 m ahead of its centre (beside its front running
 *               board as it rolls up), facing it (hold W to walk into its side)
 * A TRAMSETUP line says what was placed. Contacts and strikes are then logged by contactProbe.
 */
function installSetupKeys(game, tram, poseAt) {
  const r2 = (v) => Math.round(v * 100) / 100;
  input.onKey((code) => {
    // PageUp/PageDown, not Home: the mantle proof keys already use Home (systems/testkeys.js)
    if (code !== 'PageUp' && code !== 'PageDown') return;
    // Shift read at the key press for both keys: placement can run up to 20 s later, once the tram is rolling
    const shift = input.keys.has('ShiftLeft') || input.keys.has('ShiftRight'), flank = code === 'PageUp' && shift;
    let tries = 0;
    const place = () => {
      if (tram.speed < 5 && tries++ < 400) { setTimeout(place, 50); return; } // wait (<= 20 s) for it to roll
      const p = { ...poseAt(tram.u) }, fx = p.fx, fz = p.fz, rx = -fz, rz = fx; // right of its travel
      const at = (lon, lat) => ({ x: p.x + fx * lon + rx * lat, z: p.z + fz * lon + rz * lat });
      if (code === 'PageUp') {
        const car = game.parkedCar;
        const q = flank ? at(6, 4.2) : at(18, 0), yaw = flank ? Math.atan2(-rx, -rz) : Math.atan2(-fx, -fz);
        if (game.player.car) game.player.exitCar();
        car.teleport(q.x, q.z, yaw); game.player.enterCar(car); game.rig.yaw = yaw;
        console.error('TRAMSETUP ' + JSON.stringify({ case: flank ? 'car into flank' : 'car into nose', car: car.kind, tramSpeed: r2(tram.speed), at: flank ? [6, 4.2] : [18, 0] }));
      } else {
        if (game.player.car) game.player.exitCar();
        const sideOn = shift, lonLat = sideOn ? [2.5, 2.6] : [6.5, 2.1];
        const q = at(...lonLat), yaw = Math.atan2(-rx, -rz), gy = groundY(q.x, q.z, p.y + 3, 8) ?? p.y;
        game.founder.teleport(q.x, gy, q.z, yaw); game.rig.yaw = yaw;
        console.error('TRAMSETUP ' + JSON.stringify({ case: sideOn ? 'founder into flank' : 'founder into path', tramSpeed: r2(tram.speed), at: lonLat }));
      }
    };
    place();
  });
}
