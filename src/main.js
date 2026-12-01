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

const { renderer, camera, scene, composer } = createRenderer();
initInput(renderer.domElement);
await initPhysics();
const sky = createSky(scene);
const city = await buildCity(scene);
const gy = groundY(SPAWN.x, SPAWN.z) ?? 8;
const founder = await Founder.create(scene, SPAWN.x, gy, SPAWN.z, SPAWN.yaw);
const rig = new CameraRig(camera);
rig.yaw = SPAWN.yaw;
const focus = new THREE.Vector3();
const game = { scene, camera, renderer, city, founder, rig, mode: 'foot' };
window.__game = game;
if (TEST_MODE && location.search.includes('lineup')) {
  const { Avatar } = await import('./entities/avatar.js');
  const ids = new URLSearchParams(location.search).get('lineup').split(',');
  ids.forEach(async (id, i) => {
    const a = await Avatar.create(id);
    await a.setIdle('m-idle-neutral-01');
    const fx = Math.sin(SPAWN.yaw), fz = Math.cos(SPAWN.yaw);
    a.root.position.set(SPAWN.x + fx * 4 + -fz * (i - (ids.length - 1) / 2) * 0.9, gy, SPAWN.z + fz * 4 + fx * (i - (ids.length - 1) / 2) * 0.9);
    a.root.rotation.y = SPAWN.yaw + Math.PI;
    scene.add(a.root);
    game.lineup = (game.lineup || []).concat(a);
  });
}
input.onKey((code) => { if (code === 'KeyN') sky.toggleNight(); });

// frame-gap instrumentation is provided by the harness; we keep a tiny fps counter for self-test
let last = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  TOON.uTime.value += dt;
  stepPhysics(dt, (h) => {
    founder.fixedUpdate(h, rig.yaw);
  });
  founder.render(phys.alpha, dt);
  if (game.lineup) for (const a of game.lineup) a.updateLoco(0, dt);
  focus.copy(founder.group.position);
  rig.update(dt, focus, { mode: game.mode });
  sky.update(dt, focus);
  renderer.info.reset();
  composer.render();
  input.endFrame();
});
