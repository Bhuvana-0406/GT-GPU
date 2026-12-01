# Polish `game_nexus_auto` until it's showable

**Read this first.** This is the polish pass on the game a solo build/critic loop
produced in one $100 run (`v27-auto-100`, 23 builder turns, 17 critic reviews). The
priorities below are that run's own critic ledger, deduplicated: every item was seen
in the running game with screenshots, and the run's final `DONE.md` agrees on what's
open.

It's already better than the earlier Kimi build: playable from turn 1, the in-game
self-test green, tier 2 reached. Your job is the playable game in `game_nexus_auto/`,
not the harness.

## Ground rules

- Work only in `game_nexus_auto/`. Don't touch `harness/`, `prompts/`, `run/`,
  `game/` or the run folder `~/san-silicon-runs/v27-auto-100/` (it's evidence).
- Keep the build green: `npm run build` after changes; `node tools/check` before
  every commit (~40 ms).
- The in-game self-test is the regression net: `tools/screenshot --test --hold 0:100`
  prints `SELFTEST FAIL ...` console lines. It must stay clean (traffic side,
  grounding, rig, input direction, stock PBR count).
- See the game: `tools/screenshot --help`; `--test` keys `0`–`4` per `DONE.md`.
  Count subjects in shots by eye, never with pixel scripts.
- **No assists, no teleports, no test-key-only fixes.** A steering aid, auto-recover,
  or a shortcut that makes one scene pass is a regression, not a fix. (The
  build/critic loop caught the model adding a lane-hold steering assist; don't
  repeat it.)
- Commit small, verified slices with descriptive messages. Update `DONE.md` each
  pass: measured values, what changed, what's still open.

## Read order

1. `DONE.md` — controls, cold route, test keys, self-test table, measured history.
2. `src/entities/vehicle.js`, `src/world/roadnet.js`, `src/world/streetmesh.js` —
   the vehicle controller, lanes, curbs and sidewalk geometry.
3. `src/systems/heat.js`, `src/systems/traffic.js` — pursuit states and traffic.
4. `src/world/facades.js`, `src/world/kit.js`, `src/world/signs.js` — the look.
5. `src/systems/selftest.js` — what's already measured.

## P0 — the one systemic problem: cars leave the carriageway

This is the issue that held the game at tier 1 for ten rounds. Seventeen reviews
and sixteen local patches never fixed it. Symptoms, all reproducible:

- A car striking the 0.15 m curb at an angle **drives up onto the sidewalk**
  instead of being deflected. This is the builder's own final hypothesis and the
  root of most of the rest.
- Corner exits run wide, 6–12 m off street centre, onto bare corner plazas that
  read as drivable runoff.
- Even when the 2nd/Folsom corner is taken cleanly onto Folsom at 31 mph, the HUD
  stays **SPOTTED** — line of sight never breaks, so heat never drains.
- The handbrake drift stays on the road but scrubs 34 → 9 mph: a near-stop, not a
  held slide.
- Released with no input after a corner, the car still drifts 4 m sideways onto the
  pavement (yaw damping is in at `vehicle.js`, rotation at release now −0.01 rad/s;
  the remaining push is a curb/traffic strike).

**Method (the critic's exact ask — a root cause, not another patch):**
1. Instrument, don't guess: log every 0.2 s — heading vs street bearing, lateral
   offset, per-wheel contact and suspension length, velocity — for 3 s after a
   released turn, and through a curb strike.
2. Fix the *geometry first*: curbs should deflect a car at angle (vertical or
   chamfered faces, a hard collider lip), not ramp it up. Close the junction
   runoff so the carriageway is the only drivable surface (kerbs/barriers round
   the apex), or make the plaza clearly non-drivable (raised, kerbed, planted).
3. Only then retune: grip/steer envelope vs junction radius at street speed.
4. Then look at the sight contest at the exit: why does a pursuer still see the
   player on Folsom — sight range, cruisers routing into the same street, or
   reinforcement spawn into the getaway lane?
5. Verify end to end with **plain keyboard input, no test keys**: grab the GPU,
   steal the car, drive the corner, see `LOST YOU · CHECKING LAST SEEN` →
   `SEARCHING` → heat draining, and no bust.

## P1 — look (currently 7; the gap to key-art)

- Junction aprons are bare paving — dress them (planters, signals, benches, kerb
  islands), matching the prop kit's vocabulary.
- Storefront goods read as flat pastel squares in a regular grid on black glass.
  Give shelves edges and silhouettes, vary the layout per bay, make doors and
  kick plates readable at hero distance.
- At night, each bay becomes one uniformly lit cream fill — break it up (emissive
  goods, interior depth, varied warmth).
- Tan mid-rise upper facades repeat one tiled window texture across neighbours —
  vary the tile and window rhythm per building.
- Side-street ground-floor bands are bare walls — extend the storefront kit.

## P2 — density at the hero moment

The floors are 6 pedestrians / 3 moving vehicles / 10 signs-props visible at rest,
counted **on screen**. Pedestrians and props pass; moving vehicles are marginal
(the cable car counts, distant cars are sub-pixel). Bring 3 clearly readable
moving vehicles into the poster frame without crowding the mission block.

## P3 — verify, with your own eyes

- Capture while stopped in sight (gauge fills only when visibly close and slow).
- The cold route end to end: Vance → GPU → car → escape, within the first 90 s.
- Audio: the critic can't hear it — listen yourself (engine RPM, squeal, radio
  ducking under dialogue).

## Definition of done

1. A plain-keyboard Tier 2 escape: `LOST YOU` → heat draining → no bust, cold.
2. Self-test green; `node tools/check` green; ~60 fps in the chase, ≤300 draw calls.
3. Look 8 on the brief's rungs: the cold hero frame could be the game's poster.
4. `DONE.md` current: measurements for every fix, and the next open item named.
