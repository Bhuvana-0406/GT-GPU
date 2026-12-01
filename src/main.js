// Grand Theft GPU — entry point and frame loop.
import * as THREE from 'three';
import { createRenderer } from './core/renderer.js';
import { initPhysics, groundY, stepPhysics, phys } from './core/physics.js';
import { buildCity } from './world/city.js';
import { createSky } from './world/sky.js';
import { TOON } from './core/toon.js';
import { SPAWN, TEST_MODE } from './core/config.js';
import { input, initInput } from './core/input.js';
import { Founder } from './entities/founder.js';
import { CameraRig } from './systems/camera.js';
import { RoadNet } from './world/roadnet.js';
import { buildStreets, buildCrossings } from './world/streetmesh.js';
import { loadJSON } from './core/assets.js';
import { Events } from './utils/events.js';
import { PlayerControl } from './systems/player.js';
import { Traffic } from './systems/traffic.js';
import { Vehicle, SUN_VIEW } from './entities/vehicle.js';
import { setupTestKeys } from './systems/testkeys.js';

const { renderer, camera, scene, composer } = createRenderer();
initInput(renderer.domElement);
await initPhysics();
const sky = createSky(scene);
const city = await buildCity(scene);
const [streetsData, pathsData] = await Promise.all([loadJSON('sf-city/streets.json'), loadJSON('sf-city/paths.json')]);
const net = new RoadNet(streetsData, city.footprints);
buildStreets(net, scene);
buildCrossings(pathsData, net, scene);
phys.world.step(); // refresh the query BVH so ground rays see every static collider

const gy = groundY(SPAWN.x, SPAWN.z) ?? 8;
const founder = await Founder.create(scene, SPAWN.x, gy, SPAWN.z, SPAWN.yaw);
const rig = new CameraRig(camera);
rig.yaw = SPAWN.yaw;
const focus = new THREE.Vector3();
const frustum = new THREE.Frustum(), projM = new THREE.Matrix4(), _vp = new THREE.Vector3();
const game = {
  net, scene, camera, renderer, city, founder, rig, sky, mode: 'foot', vehicles: [], events: new Events(), pathsData, streetsData,
  isVisible(x, z) { _vp.set(x, (groundY(x, z) ?? 5) + 1, z); return frustum.containsPoint(_vp); },
};
window.__game = game;
game.phys = phys; game.groundY = groundY;
game.player = new PlayerControl(game);
game.traffic = new Traffic(game, 14);

// The founder's parked car: kerbside lane of the spawn street, a few metres ahead.
{
  const n = net.nearestEdge(SPAWN.x, SPAWN.z, 60);
  const fx = Math.sin(SPAWN.yaw), fz = Math.cos(SPAWN.yaw);
  let dir = n.e.oneway ? 1 : (fx * n.dx + fz * n.dz >= 0 ? 1 : -1);
  const s = (dir > 0 ? n.s : n.e.len - n.s) + 14;
  const p = net.lanePose(n.e, dir, net.lanesFor(n.e, dir) - 1, s, {});
  const off = n.e.half - 1.25 - Math.abs(net.laneOffset(n.e, dir, net.lanesFor(n.e, dir) - 1)); p.x += -p.fz * off; p.z += p.fx * off;
  game.parkedCar = await Vehicle.create(scene, 'suv', p.x, p.z, Math.atan2(p.fx, p.fz), { paint: 0x7B4BFF, role: 'parked' });
  game.parkedCar.power = 1.0;
  game.vehicles.push(game.parkedCar);
}
await game.traffic.fill(founder.cur, 14);
input.onKey((code) => { if (code === 'KeyN') sky.toggleNight(); });
if (TEST_MODE) setupTestKeys(game);

const sunV = new THREE.Vector3();
let last = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const gdt = game.hitstop > 0 ? (game.hitstop -= dt, 0) : dt;
  TOON.uTime.value += dt;
  game.player.frame();
  stepPhysics(gdt, (h) => {
    const ov = game.player.fixedUpdate(h);
    founder.fixedUpdate(h, rig.yaw, ov);
    const fp = game.mode === 'foot' ? founder.cur : null;
    for (const v of game.vehicles) { if (v.ai) game.traffic.drive(v, h, game.vehicles, fp); v.fixedUpdate(h); }
  }, () => { for (const v of game.vehicles) v.postStep(); });
  founder.render(phys.alpha, dt);
  const night = sky.state.night;
  for (const v of game.vehicles) v.render(phys.alpha, night);
  if (game.player.car) focus.copy(game.player.car.group.position); else focus.copy(founder.group.position);
  rig.update(dt, focus, { mode: game.mode, heading: game.player.car ? game.player.car.heading() : 0, speed: game.player.car ? Math.abs(game.player.car.speed) : 0 });
  camera.updateMatrixWorld();
  projM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(projM);
  game.traffic.manage(dt, focus);
  sky.update(dt, focus);
  sunV.copy(sky.sunDir).transformDirection(camera.matrixWorldInverse);
  SUN_VIEW.value.copy(sunV);
  renderer.info.reset();
  composer.render();
  input.endFrame();
});
