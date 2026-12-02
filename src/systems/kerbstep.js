// Pedestrian kerb telemetry (test mode, kerbWatch). Pure (no three.js / Rapier imports; the ground ray is passed
// in) so the isolated Rapier harness runs the same code.
//
// Every kerb a walker meets, up or down, as one event, measured on the controller's own fixed steps.
// An event starts when the ground 0.45 m ahead along the walk is 0.08-0.35 m above (up) or below (down) the ground
// under the body centre, and ends:
//   ok    — standing grounded on the other level (ground under the centre >= 5 cm above / below the start, feet
//           within 3 cm of it), 0.5 s later; the time is first-ahead -> standing.
//   stuck — not there after 4 s (pressed on the face, or sitting on the edge).
//   away  — passed by: grounded on the ground under the centre with no step ahead for 0.5 s, without reaching the
//           other level (a path along the kerb, or a slab that slopes up).
// Per event: the largest feet move in one fixed step, turning points of the feet height (2 cm hysteresis) before
// standing + 0.5 s (flicker: up-down-up), steps not grounded, steps pressed on a near-vertical face, and a drop —
// feet more than 4 cm off the ground under the centre after standing on the other level, while still over it.

export const KERB_STATS_EMPTY = () => ({
  up: { n: 0, ok: 0, stuck: 0, away: 0, flicker: 0, drop: 0, pop5: 0, t: [], air: 0, pressT: 0, log: [] },
  down: { n: 0, ok: 0, stuck: 0, away: 0, flicker: 0, drop: 0, pop5: 0, t: [], air: 0, pressT: 0, log: [] },
  vis: { frames: 0, pop5: 0, log: [] }, sole: { n: 0, bad: 0, worst: 0 }, ride: { steps: 0, on: 0 },
});

/**
 * One fixed step of kerb telemetry for walker p (p.cur = feet after this step, p.grounded, p.kerbPress, p.yaw).
 * groundY(x, z, fromY, maxToi) as core/physics.js. S: KERB_STATS_EMPTY().
 */
export function kerbWatch(p, dt, groundY, S) {
  const x = p.cur.x, z = p.cur.z, feet = p.cur.y, fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
  const gc = groundY(x, z, feet + 0.5, 1);
  // riding a kerb edge: grounded with the body held up by the kerb corner, the centre over the road
  S.ride.steps++;
  if (p.grounded && gc !== null && feet - gc > 0.05) S.ride.on++;
  const ga = groundY(x + fx * 0.45, z + fz * 0.45, feet + 0.5, 1);
  let e = p._ke;
  if (!e) {
    if (!p.grounded || gc === null || ga === null) return;
    const h = ga - gc;
    if (Math.abs(h) < 0.08 || Math.abs(h) > 0.35) return;
    e = p._ke = { kind: h > 0 ? 'up' : 'down', base: gc, top: ga, t: 0, last: feet, maxDy: 0, hi: feet, lo: feet, dir: 0, turns: 0, air: 0, press: 0, reachT: null, awayT: 0, drop: false, x, z };
    return;
  }
  e.t += dt;
  const dy = feet - e.last; e.last = feet;
  e.maxDy = Math.max(e.maxDy, Math.abs(dy));
  if (!p.grounded) e.air++;
  if (p.kerbPress) e.press++;
  // turning points of the feet height, 2 cm hysteresis, until 0.5 s after standing on the top
  if (e.reachT === null || e.t - e.reachT <= 0.5) {
    if (feet > e.hi) e.hi = feet; if (feet < e.lo) e.lo = feet;
    if (e.dir >= 0 && e.hi - feet > 0.02) { if (e.dir === 1) e.turns++; e.dir = -1; e.lo = feet; }
    else if (e.dir <= 0 && feet - e.lo > 0.02) { if (e.dir === -1) e.turns++; e.dir = 1; e.hi = feet; }
  }
  // the other level: ground under the centre at least 5 cm above (up) / below (down) where they started (the road
  // or slab beyond may slope away from the height seen 0.45 m ahead)
  const sgn = e.kind === 'up' ? 1 : -1, onTop = gc !== null && sgn * (gc - e.base) > 0.05;
  if (e.reachT === null && p.grounded && onTop && Math.abs(feet - gc) < 0.03) e.reachT = e.t;
  if (e.reachT !== null && onTop && Math.abs(feet - gc) > 0.04) e.drop = true;
  let end = null;
  if (e.reachT !== null) { if (e.t - e.reachT >= 0.5) end = 'ok'; }
  else if (e.t > 4) end = 'stuck';
  else {
    // walking on, grounded on whatever is under them (a slab or road that slopes away from where they started),
    // with no step ahead any more: the kerb was passed by, not met
    const clear = p.grounded && gc !== null && Math.abs(feet - gc) < 0.03 && (ga === null || Math.abs(ga - gc) < 0.08);
    e.awayT = clear ? e.awayT + dt : 0;
    if (e.awayT >= 0.5) end = 'away';
  }
  if (!end) return;
  p._ke = null;
  const K = S[e.kind];
  K.n++; K[end]++;
  K.air += e.air; K.pressT += e.press * dt;
  if (end === 'ok') K.t.push(+e.reachT.toFixed(2));
  if (e.turns >= 2) K.flicker++;
  if (e.drop) K.drop++;
  if (e.maxDy > 0.05) K.pop5++;
  if (end !== 'ok' || e.turns >= 2 || e.drop) {
    if (K.log.length < 8) K.log.push({ end, at: [Math.round(e.x * 10) / 10, Math.round(e.z * 10) / 10], h: Math.round((e.top - e.base) * 100) / 100, t: +e.t.toFixed(2), turns: e.turns, drop: e.drop, maxDy: +e.maxDy.toFixed(3), air: e.air, press: e.press, nav: !!p.nav });
  }
}

/** Test mode, per rendered frame: the visual feet height (group y) moving more than 5 cm in one frame of <= 50 ms. */
export function kerbVisWatch(p, y, dt, S) {
  const prev = p._kvy; p._kvy = y;
  if (prev === undefined || dt > 0.05 || p.reacting || p.hop) return;
  S.vis.frames++;
  if (Math.abs(y - prev) > 0.05) { S.vis.pop5++; if (S.vis.log.length < 8) S.vis.log.push({ at: [Math.round(p.cur.x * 10) / 10, Math.round(p.cur.z * 10) / 10], dy: +(y - prev).toFixed(3), g: !!p.grounded }); }
}

/** Summary for the KERB line: counts plus contact -> standing time quantiles per direction. */
export function kerbSummary(S) {
  const q = (a, f) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * f))] : null);
  const out = {};
  for (const k of ['up', 'down']) {
    const K = S[k], t = [...K.t].sort((a, b) => a - b);
    out[k] = { n: K.n, ok: K.ok, stuck: K.stuck, away: K.away, flicker: K.flicker, drop: K.drop, pop5: K.pop5, air: K.air, pressS: +K.pressT.toFixed(1),
      t: { p50: q(t, 0.5), p90: q(t, 0.9), max: t.length ? t[t.length - 1] : null }, log: K.log };
  }
  out.vis = S.vis; out.sole = { ...S.sole, worst: +S.sole.worst.toFixed(3) }; out.ride = S.ride;
  return out;
}
