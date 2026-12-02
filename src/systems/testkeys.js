// Test-mode setup keys (?test=1 only). They place position/state only — never tuning, assists or pursuer softening.
import * as THREE from 'three';
import { input } from '../core/input.js';
import { groundY } from '../core/physics.js';
import { pedRegionAt } from '../world/pednav.js';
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
    if (code === 'Digit8') {
      // founder struck by a car: on foot, standing in the kerbside lane of the long 2nd St straight; a driverless
      // car 30 m back rolls at them from ~10 m/s on full throttle (no AI, so it doesn't brake for them)
      if (game.player.car) game.player.exitCar();
      const p = lanePoseToward(130, 38, 300, 210, 0, false);
      const yaw = Math.atan2(p.fx, p.fz);
      const fx = p.x + p.fx * 30, fz = p.z + p.fz * 30;
      game.founder.teleport(fx, groundY(fx, fz) ?? p.y, fz, yaw + Math.PI);
      game.rig.yaw = yaw + Math.PI;
      const v = await Vehicle.create(game.scene, 'suv', p.x, p.z, yaw, { paint: 0xE84A5F, role: 'test' });
      game.vehicles.push(v);
      v.body.setLinvel({ x: p.fx * 10, y: 0, z: p.fz * 10 }, true);
      v.ctrl.throttle = 1;
      log('8 car rolling at the founder');
    }
    if (code === 'KeyP') {
      // bumping into people on foot: the founder on the 2nd St pedestrian walk line, three people standing in a row
      // 5, 7.5 and 10 m ahead on it, and Vance at 13 m (positions only; hold W/Shift to walk or sprint into them)
      if (game.player.car) game.player.exitCar();
      const n = net.nearestEdge(130, 38, 40), q = net.sample(n.e, n.s, {});
      const fx = q.dx, fz = q.dz, off = n.e.half + 1.9, bx = q.x - fz * off, bz = q.z + fx * off;
      const at = (a) => ({ x: bx + fx * a, z: bz + fz * a });
      const yaw = Math.atan2(fx, fz);
      game.founder.teleport(bx, groundY(bx, bz) ?? q.y, bz, yaw);
      game.rig.yaw = yaw;
      const ped = game.peds.list.filter((x) => !x.reacting).slice(0, 3);
      [5, 7.5, 10].forEach((a, i) => { if (ped[i]) { ped[i].loiter = true; ped[i].place(at(a)); ped[i].yaw = yaw + Math.PI; } });
      const vc = game.missions.npcs.vc;
      if (vc) {
        const p = at(13), gy = groundY(p.x, p.z) ?? vc.group.position.y;
        vc.group.position.set(p.x, gy, p.z); vc.body.setTranslation({ x: p.x, y: gy + 0.9, z: p.z }, true); vc.home = { x: p.x, z: p.z };
      }
      log('P people in a row on the sidewalk ahead');
    }
    if (code === 'KeyK') {
      // kerb-lane pass: in the parked car at rest in the kerbside lane of the long 2nd St straight, its right side
      // 0.5 m off the kerb, and six people standing on the pavement beside the lane 25-60 m ahead, 0.3-2.4 m back
      // from the kerb (positions only; hold W to drive past them)
      const p = lanePoseToward(130, 38, 300, 210, 0, false);
      const yaw = Math.atan2(p.fx, p.fz);
      const n = net.nearestEdge(p.x, p.z, 40), half = n.e.half, c = net.sample(n.e, n.s, {});
      const rx = -p.fz, rz = p.fx, latC = (p.x - c.x) * rx + (p.z - c.z) * rz; // lane centre, right of the street centre
      const carOff = half - (game.parkedCar.tpl.size.x / 2 + 0.5);
      putInCar(game.parkedCar, p.x + rx * (carOff - latC), p.z + rz * (carOff - latC), yaw);
      game.rig.yaw = yaw;
      const ped = game.peds.list.filter((q) => !q.reacting).slice(0, 6);
      [[25, 0.3], [32, 0.6], [39, 1.0], [46, 1.5], [53, 1.9], [60, 2.4]].forEach(([a, back], i) => {
        if (!ped[i]) return;
        const x = c.x + p.fx * a + rx * (half + back), z = c.z + p.fz * a + rz * (half + back);
        ped[i].loiter = true; ped[i].place({ x, z }); ped[i].yaw = yaw - Math.PI / 2;
      });
      const home = ped.map((q) => ({ x: q.cur.x, z: q.cur.z }));
      for (const ms of [500, 20000]) setTimeout(() => {
        const cp = game.parkedCar.curP, h = game.parkedCar.heading(), hx = Math.sin(h), hz = Math.cos(h);
        console.error('KERBPASS ' + JSON.stringify({ car: [+cp.x.toFixed(1), +cp.z.toFixed(1)], carRc: +net.rowClearance(cp.x, cp.z).toFixed(2), half, people: ped.map((q, i) => ({ lon: +((q.cur.x - cp.x) * hx + (q.cur.z - cp.z) * hz).toFixed(1), lat: +((q.cur.x - cp.x) * -hz + (q.cur.z - cp.z) * hx).toFixed(2), rc: +net.rowClearance(q.cur.x, q.cur.z).toFixed(2), vis: q.group.visible && q.avatar.root.visible, moved: +Math.hypot(q.cur.x - home[i].x, q.cur.z - home[i].z).toFixed(2), reactions: q.reactions || 0, dodges: q.dodges || 0 })) }));
      }, ms);
    }
    if (code === 'KeyN') {
      // Ped NavMesh proof: the person nearest the founder walks to a mesh point 40-90 m away on the far side of a
      // street (so the path has to use a crossing), along a Yuka path; the path is drawn and checked point by point
      const nav = game.pedNav;
      if (!nav) { log('N ped navmesh not loaded yet'); return; }
      const f = game.founder.cur;
      const p = game.peds.list.filter((x) => x.group.visible && !x.reacting).sort((a, b) => Math.hypot(a.cur.x - f.x, a.cur.z - f.z) - Math.hypot(b.cur.x - f.x, b.cur.z - f.z))[0];
      if (!p) { log('N no pedestrian'); return; }
      const crossesRoad = (ax, az, bx, bz) => { for (let u = 0; u <= 1; u += 0.02) if (net.rowClearance(ax + (bx - ax) * u, az + (bz - az) * u) < -1) return true; return false; };
      const cands = nav.regions.filter((r) => { const d = Math.hypot(r.centroid.x - p.cur.x, r.centroid.z - p.cur.z); return d > 40 && d < 90 && game.isVisible(r.centroid.x, r.centroid.z) && net.rowClearance(r.centroid.x, r.centroid.z) > 0.5; });
      let path = null, dest = null;
      for (let k = 0; k < 60 && !path && cands.length; k++) {
        const r = cands[Math.floor(Math.random() * cands.length)];
        if (!crossesRoad(p.cur.x, p.cur.z, r.centroid.x, r.centroid.z)) continue;
        dest = r.centroid; path = game.peds.navTo(p, dest.x, dest.z);
      }
      if (!path) { log('N no destination found across a street'); return; }
      // every 0.5 m of the path: on the mesh? on a carriageway (only at crossings)? inside a building?
      let n = 0, off = 0, road = 0, bld = 0;
      for (let i = 1; i < path.pts.length; i++) {
        const a = path.pts[i - 1], b = path.pts[i], L = Math.hypot(b.x - a.x, b.z - a.z);
        for (let u = 0; u <= L; u += 0.5) {
          const x = a.x + (b.x - a.x) * (u / L || 0), z = a.z + (b.z - a.z) * (u / L || 0);
          n++; if (!pedRegionAt(nav, x, z)) off++; if (net.rowClearance(x, z) < -0.3) road++; if (net.insideBuilding(x, z, 0)) bld++;
        }
      }
      // draw it (test mode only): a lime line just above the ground
      if (game.navLine) { game.scene.remove(game.navLine); game.navLine.geometry.dispose(); }
      const v = path.pts.map((q) => new THREE.Vector3(q.x, (groundY(q.x, q.z) ?? 0) + 0.25, q.z));
      game.navLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(v), new THREE.LineBasicMaterial({ color: 0xB6F03C, depthTest: false }));
      game.navLine.renderOrder = 999; game.scene.add(game.navLine);
      const straight = Math.hypot(dest.x - p.cur.x, dest.z - p.cur.z);
      log(`N ped navmesh A->B: from ${p.cur.x.toFixed(1)},${p.cur.z.toFixed(1)} to ${dest.x.toFixed(1)},${dest.z.toFixed(1)} straight ${straight.toFixed(1)} m, path ${path.len.toFixed(1)} m, ${path.pts.length} corners, ${path.ms.toFixed(1)} ms; samples ${n}: off mesh ${off}, on carriageway ${road} (crossing), inside building ${bld}`);
      console.error(`NAVPROOF ${JSON.stringify({ from: [+p.cur.x.toFixed(1), +p.cur.z.toFixed(1)], to: [+dest.x.toFixed(1), +dest.z.toFixed(1)], straight: +straight.toFixed(1), len: +path.len.toFixed(1), corners: path.pts.length, ms: +path.ms.toFixed(1), samples: n, offMesh: off, onRoad: road, inBuilding: bld, regions: nav.regions.length, buildMs: game.pedNavMs })}`);
    }
    if (code === 'Digit0' && game.selftest) game.selftest();
    if (code === 'Digit9' && game.telemetry) game.telemetry.toggle(); // logging only: motion/pursuit lines
  });
}
