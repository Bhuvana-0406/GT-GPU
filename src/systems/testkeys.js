// Test-mode setup keys (?test=1 only). They place position/state only — never tuning.
import { input } from '../core/input.js';
import { groundY } from '../core/physics.js';

export function setupTestKeys(game) {
  const net = game.net;
  const place = (name, fn) => { try { fn(); console.log('TEST ' + name); } catch (e) { console.warn(e); } };
  input.onKey((code) => {
    if (code === 'Digit1') place('parked car on long straight', () => {
      // 2nd Street long straight (Howard -> Folsom block)
      const n = net.nearestEdge(140, 45, 40);
      const p = net.lanePose(n.e, 1, net.lanesFor(n.e, 1) - 1, n.s, {});
      const car = game.parkedCar;
      if (game.player.car) game.player.exitCar();
      car.teleport(p.x, p.z, Math.atan2(p.fx, p.fz));
      const dx = -p.fz * -3, dz = p.fx * -3;
      const fx = p.x + dx, fz = p.z + dz;
      game.founder.teleport(fx, groundY(fx, fz) ?? p.y, fz, Math.atan2(p.fx, p.fz));
      game.rig.yaw = Math.atan2(p.fx, p.fz);
    });
    if (code === 'Digit0' && game.selftest) game.selftest();
  });
}
