// Test-mode setup keys (?test=1 only). They place position/state only — never tuning, assists or pursuer softening.
import { input } from '../core/input.js';
import { groundY } from '../core/physics.js';
import { Vehicle } from '../entities/vehicle.js';

export function setupTestKeys(game) {
  const net = game.net;
  const log = (s) => console.log('TEST ' + s);
  const putInCar = (car, x, z, yaw) => {
    if (game.player.car) game.player.exitCar();
    car.teleport(x, z, yaw);
    game.player.enterCar(car);
  };
  // pose on a street edge nearest (x,z), heading toward (hx,hz)
  const lanePoseToward = (x, z, hx, hz, back, inner) => {
    const n = net.nearestEdge(x, z, 40);
    const fwd = (hx - x) * n.dx + (hz - z) * n.dz >= 0;
    const dir = n.e.oneway ? 1 : fwd ? 1 : -1;
    const s = (dir > 0 ? n.s : n.e.len - n.s) - (back || 0);
    return net.lanePose(n.e, dir, inner ? 0 : net.lanesFor(n.e, dir) - 1, Math.max(1, s), {});
  };
  input.onKey(async (code) => {
    if (code === 'Digit1') {
      // founder beside the parked car on the long 2nd Street straight (Tehama -> Folsom), facing SE
      const p = lanePoseToward(130, 38, 300, 210, 0, true);
      const car = game.parkedCar;
      if (game.player.car) game.player.exitCar();
      car.teleport(p.x, p.z, Math.atan2(p.fx, p.fz));
      const fx = p.x + -p.fz * 2.8 - p.fx * 1.5, fz = p.z + p.fx * 2.8 - p.fz * 1.5;
      game.founder.teleport(fx, groundY(fx, fz) ?? p.y, fz, Math.atan2(p.fx, p.fz));
      game.rig.yaw = Math.atan2(p.fx, p.fz);
      log('1 parked car on long straight');
    }
    // wheeled chase already under way: in the car at ~9 m/s on 2nd St, ~50 m before the wide 2nd/Folsom
    // 90-degree intersection (kerbside lane: room for the right turn), two cruisers following 30 m and 45 m
    // behind at the same pace
    const startChase = async (heat) => {
      const inter = { x: 197.96, z: 103.34 };
      const p = lanePoseToward(166, 72, inter.x, inter.z, 0, false);
      const yaw = Math.atan2(p.fx, p.fz);
      putInCar(game.parkedCar, p.x, p.z, yaw);
      const roll = (v, sp) => v.body.setLinvel({ x: p.fx * sp, y: 0, z: p.fz * sp }, true); // initial state only
      roll(game.parkedCar, 9);
      game.rig.yaw = yaw;
      game.heat.heat = heat; game.heat.unseenT = 0;
      for (const back of [30, 45]) {
        const q = { x: p.x - p.fx * back, z: p.z - p.fz * back };
        const v = await Vehicle.create(game.scene, 'suv', q.x, q.z, yaw, { paint: 0x2E2A44, role: 'pursuer' });
        game.heat.adopt(v);
        roll(v, 9);
      }
    };
    if (code === 'Digit2') {
      await startChase(2.5);
      log('2 medium-heat chase 50 m before Folsom St');
    }
    if (code === 'Digit7') {
      // the same chase during the mission's escape step, so the escape-corner nav is live from the first frame
      await startChase(2.5);
      game.missions.setStep('escape');
      log('7 escape chase 50 m before Folsom St');
    }
    if (code === 'Digit6') {
      // heat-3 getaway on the long straight: rolling in the car, heat 3.05 so a drone joins overhead, no cruiser
      // staged — the dispatcher sends one from out of view, so for the first seconds the only eye is the drone
      const p = lanePoseToward(130, 38, 300, 210, 0, true);
      const yaw = Math.atan2(p.fx, p.fz);
      putInCar(game.parkedCar, p.x, p.z, yaw);
      game.rig.yaw = yaw;
      game.heat.heat = 3.05; game.heat.unseenT = 0;
      game.missions.setStep('escape');
      log('6 heat-3 drone over the long straight, no cruiser in sight');
    }
    if (code === 'Digit3') {
      // Tier 3: jump the story to the courier takedown, in the car near HQ
      const M = game.missions;
      if (M.step === 'talkVC' || M.step === 'grabGPU' || M.step === 'escape' || M.step === 'deliver1') { M.gpus = 1; M.cash += 50000; M.stage = 1; }
      const p = lanePoseToward(M.hq.x, M.hq.z, M.hq.x + 50, M.hq.z);
      putInCar(game.parkedCar, p.x, p.z, Math.atan2(p.fx, p.fz));
      game.heat.heat = 0;
      M.showCrew();
      await M.startCourier(); M.setStep('ram');
      log('3 courier takedown');
    }
    if (code === 'Digit4') {
      // Tier 3: demo-day run setup (talk to Blaze next to HQ)
      const M = game.missions;
      M.stage = Math.max(M.stage, 1); M.showCrew();
      if (game.player.car) game.player.exitCar();
      const h = M.npcs.hype.pos;
      game.founder.teleport(h.x + 2, groundY(h.x + 2, h.z) ?? h.y, h.z, 0);
      M.setStep('talkHype');
      log('4 demo day');
    }
    if (code === 'Digit5') {
      // pedestrian strike setup: in the parked car on the long 2nd Street straight, three people standing in its lane
      // 15, 22 and 30 m ahead (positions only; the hit reaction itself is untouched)
      const p = lanePoseToward(130, 38, 300, 210, 0, true);
      const yaw = Math.atan2(p.fx, p.fz);
      putInCar(game.parkedCar, p.x, p.z, yaw);
      game.rig.yaw = yaw;
      const ped = game.peds.list.filter((q) => !q.reacting).slice(0, 3);
      [15, 22, 30].forEach((ahead, i) => {
        if (!ped[i]) return;
        const x = p.x + p.fx * ahead + -p.fz * (i - 1) * 0.6, z = p.z + p.fz * ahead + p.fx * (i - 1) * 0.6;
        ped[i].loiter = true; ped[i].place({ x, z }); ped[i].yaw = yaw + Math.PI;
      });
      // and Vance (a mission character, fixed body) 38 m ahead in the lane: struck, he flies and returns to his post
      const vc = game.missions.npcs.vc;
      if (vc) {
        const x = p.x + p.fx * 38, z = p.z + p.fz * 38;
        vc.group.position.set(x, groundY(x, z) ?? vc.group.position.y, z);
        vc.body.setTranslation({ x, y: vc.group.position.y + 0.9, z }, true);
      }
      log('5 pedestrians in the lane ahead');
    }
    if (code === 'Digit0' && game.selftest) game.selftest();
    if (code === 'Digit9' && game.telemetry) game.telemetry.toggle(); // logging only: motion/pursuit lines
  });
}
