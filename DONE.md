# Grand Theft GPU — build notes

A third-person open-world heist in **San Silicon** (SoMa/FiDi slice of the sf-city data), cel-shaded at golden hour,
foggy at night. You are a founder in a lime shirt with an idea and no compute.

## Controls
| Key | Action |
|---|---|
| WASD / arrows | move (camera-relative) · drive |
| Mouse (click to capture) | look |
| Shift | sprint (on foot, ~2× jog) |
| Z / CapsLock | toggle walk |
| E | talk / grab / advance dialogue |
| F (or Enter) | get in / out of a car (walks to the driver door, exit raycasts for clearance) |
| Space | handbrake drift (rear side grip → 1/3, restores over 0.3 s) |
| C | cycle the two driving cams (chase / low chase) |
| R | put a stuck car back onto the nearest lane (prompt appears when stuck) |
| Q | switch radio station (while driving) |
| N | toggle night (works in both modes) |

`?test=1` only: `0` self-test · `1` parked car on the long 2nd Street straight (founder beside it) ·
`2` medium-heat **wheeled** chase in the car ~50 m before the wide 2nd/Folsom 90° intersection, two security cruisers behind ·
`3` Tier 3 courier takedown (in the car near HQ, courier van spawned) · `4` Tier 3 demo-day run (next to Blaze at HQ) ·
`9` telemetry: press to start recording a row every 0.2 s (speed, steer, yaw rate, heading vs street, offset past the
carriageway edge, per-wheel contact/suspension, kerb state, heat/gauge, each cruiser's distance/sight/state); press again to
flush all rows as one `TELEMETRY [...]` console.error line (the screenshot harness keeps only the first 10 console lines).
Setup keys only place position/state; they never touch tuning, assists or pursuer pace. Key 9 only logs.

## Cold-start route (no `--test`, all within ~200 m of spawn)
1. Spawn on the 2nd Street sidewalk (Natoma→Minna block) looking up toward downtown. Objective top-left: **Talk to the VC**.
2. **Vance Capitale · VC** stands 15 m ahead on the same sidewalk (lime diamond + name tag). `E` ×4 through his lines.
3. **Steal the GPU**: glowing card on a pallet ~26 m further, across the street (cyan diamond, edge arrow, minimap). `E` to grab →
   pop + chime + particles, heat ★★.
4. Your purple SUV is parked at the kerb 9 m from spawn (`F`). Lab security cruisers (dark SUVs, cyan/violet light bars) chase on
   the road network; corners, alleys and drifts break line of sight; heat drains while unseen.
5. Deliver to the **garage HQ** (≈230 m back down 2nd St, lime ring) → Seed round +$50k → stage **SEED**.

Then: `@gpu_whale` (anon) → ram the white GPU courier van 3× until it drops a crate (drones join at heat 3+) → Blaze the hype beast
→ timed Demo Day run → Priya Poach (recruiter) → Dr. Ada Doom (safety) at the data center → lift a rack GPU (alarm, heat 4) → HQ → **IPO**.

## The look
- Every surface is a `MeshLambertMaterial` patched via `onBeforeCompile` (`customProgramCacheKey` = `toon:*`): 4-band ramp with a
  hard terminator, shadow-map visibility folded into the ramp, violet hemisphere ambient for blue-violet shadows, albedo clamped
  < 0.88, rim light at night. GLB materials (cars, props, GPU, avatars) are converted; zero stock PBR in the scene.
- Facades are extruded from `buildings.json` (GLB walls/roofs are Rapier colliders only, removed from the graph): metre-space UVs
  (u along perimeter), per-building role colour as a vertex attribute (Victorian pastels < 16 m, stone/sand < 55 m, glass blues),
  cornice band + roof slab, one draw call per (320 m tile × height band). `Facade018/019/020` day maps are luminance detail under
  the role colour (25–28 % hue kept); the matching night emission maps mask windows; per-window hash gives ~75 % lit with tints
  from `#FFD9A0` toward amber/rose and varied brightness; roofs and cornices stay dark. Ground floors get procedural storefront bays.
- Post: single-pass depth outline (silhouette + perspective-depth Laplacian creases) in a dark violet local tint, then
  UnrealBloom at threshold 1.0 (only emissives: lamps, windows, signs, tail lights), then OutputPass. DPR capped at 2 everywhere.
- Dressing kit (one shared `InstancedMesh` per item, varied yaw/scale, one wind shader): lamps every ~14 m, meters, hydrants,
  trash cans, benches, newsstand boxes, bike racks, bus shelters, food carts, steam-vent stacks, planters, signals, stylised
  trees, date palms, striped awnings on storefront walls and a canvas atlas of parody startup signs (wall + double-sided blade).
- Landmarks in International Orange: a suspension bridge running from the freeway's east end out over the Bay and the three-legged
  Sutra signal tower on the western hill. Night: indigo sky + stars, lavender fog, sodium halos, damp-road sheen, warm windows.
- Narrow occluders (trees, poles, props, other cars) between camera and founder go screen-door ~25 % and drop their ink lines.

## Physics & feel
Rapier 0.21, fixed 1/60 accumulator (`min(dt, 0.05)`), interpolated render poses. Founder/peds: KCC with snap-to-ground and
autostep; peds ignore each other's capsules. Cars: dynamic chassis (CCD, rounded box from 0.26 m to the beltline, low COM) +
`DynamicRayCastVehicleController`; wheel mount height from spring sag `g/4k`; wheels measured from each GLB, baked wheels hidden,
only our suspension wheels drawn. Anti-roll/pitch damping torque, speed-sensitive steering, FOV 62→75°. Crashes: spark burst,
decaying camera shake ≤ 0.3 s, crash SFX. Capture: 2 s gauge at < 7.5 m and near-zero speed → short hitstop, fine/loot loss.
Invisible boundary walls 6 m inside the terrain edges and on the y ≤ 0.15 m shoreline, coral glow + edge flash on contact,
dry-land safety snap below y 0.05.

## Measured (this turn)
Self-test (`?test=1`, key 0) — clean, no `SELFTEST FAIL` lines. Values (walk 5 s then rest):
| invariant | measured | target |
|---|---|---|
| traffic side (min right-of-travel offset, two-way lanes) | +1.65 m | > 0 |
| tyre gap (worst, cars at rest) | 0.000–0.010 m | ≤ 0.03 |
| body floor vs tyre-contact plane | 0.012–0.032 m | ≤ 0.05 |
| founder sole at rest / after 3 s walking | 0.005 / 0.026 m | ±0.03 |
| pedestrian soles (worst) | 0.019 / −0.027 m | ±0.03 |
| bodies alive | 0 dead | 0 |
| walking head height / bind | 96.2 % | 95–105 % |
| ped stride (toe plant spacing) vs body travel per cycle | 1.13–1.31 m vs 1.10–1.30 m | ±20 % |
| input: D vs screen-right / +movementX turn | 1.00 / +0.10 | > 0 |
| stock PBR materials | 0 | 0 |
| draw calls / triangles (spawn view, 3 runs) | 256–259 / 647–699 k | ≤ 300 / ≤ 750 k |
| asset textures sampled | 44 | ≤ 60 |

`renderer.info.memory.textures` reports ~126 because it also counts composer/bloom render targets, the depth texture and one
bone `DataTexture` per skinned skeleton; image textures in materials are 44.

Before → after this turn: triangles 933 k → 650 k (procedural trees, per-kind stream radii, ped LOD hide > 70 m); draw calls
403 → ~220 (cars baked into one body + one wheel geometry); founder sole while jogging was not a walk measurement → walk band only.

Density from the spawn hero view at rest (frustum counts): pedestrians ≥ 6 (incl. VC and loiterers), moving vehicles 4–7 in
frustum (2–3 on screen), signs/awnings/props ≥ 20 (awnings, wall + blade signs, lamps, meters, trash can, bike rack, signal).

`node tools/check` — asset URLs, street/path graph connectivity, spawn/VC/GPU Right-of-Way + footprint clearance, banned real-world
names in string literals; ~40 ms.

Grounding/stride are at-rest / steady-walk invariants: tyre gap is sampled on cars below 2 m/s; stride compares the
plant-to-plant toe spacing of walking pedestrians with the distance their body actually travelled in that cycle.
Pursuit check (`grab GPU` → +2 heat): first cruiser spawns within ~2 s on a street 70–130 m out, reaches INTERCEPT in ~4 s;
the alarm gives responders 8 s before unseen heat drains.

Robotaxis: traffic taxis carry a spinning lidar puck with a cyan ring.

## This turn (critic round 2)
- **Density measured on screen now.** The self-test reports `screenPeds` / `screenMovingCars`: inside the frame AND not
  behind a building (camera ray vs static colliders). Spawn view at rest, three loads: peds 10 / 11 / 4–5 (the low run was
  before groups finished walking into frame), moving cars 7 / 7 / 4. Fixes: six people hanging out in front of the
  spawn-street storefronts (pairs talking, phone call) on both sidewalks 12–33 m ahead; traffic tops up the street in
  front of the camera whenever fewer than 4 cars are ahead within 160 m (spawned 125–175 m out, in haze).
- **Budget headroom** (needed for the extra life): every car's 4 wheels are drawn by one InstancedMesh per car model and every
  contact shadow by one shared InstancedMesh (was 5 draws/car + 1/person); sidewalks, curbs, markings and crossings are
  250 m tiles that frustum-cull (were 240 k always-drawn triangles). Spawn view 750 k → 546–560 k triangles, 271–281 draws.
- **Facades read as windows by day**: the night emission map now also masks glass panes by day (violet-blue glass with a sky
  reflection toward each pane's top, occasional warm blinds), frames keep the role colour.
- **Drift = arc, not spin** (cause: grip 2.2 g let the front rotate the whole velocity, and the kick had no limit).
  Tyre grip 2.2 → 1.35; Space cuts rear side stiffness to 1/3 and rear grip to 50 %; the handbrake kick stops at 19° slip
  or 1.1 rad/s yaw; past ~30° slip the rear bites back; while sliding the front wheels can't steer more than 9° past the
  direction of travel, so full-lock countersteer holds the arc. Measured from 15.6 m/s, D+Space then A: slip 25 → 33 → 37 →
  39 → 39° held for 1 s, speed 15.6 → 10 m/s, grip back on release. (DONE previously quoted 12.5 m/s only.)
- **Chase loop end to end** (scripted autopilot from key 2 through the Folsom corner): SPOTTED with cruisers 5–28 m,
  sight lost at ~18 s, then LAST_KNOWN_POSITION, heat 2.5 → 0.9 draining. A new readout under the stars shows
  SPOTTED / LOST YOU · CHECKING LAST SEEN / SEARCHING THE AREA · HEAT DRAINING.
- **Car entry**: the founder turns straight to the driver door and is seated by 0.85 s at the latest; the car being entered
  never screen-door fades. Talk radius 3.2 → 4.6 m and grab 2.6 → 3.2 m, so stopping a few metres short (or behind a
  pedestrian) still shows "E Talk to Vance" over "F Get in".
- Note for burst captures: each capture stalls the page, and physics advances at most 0.05 s per rendered frame (brief's clamp),
  so game time runs slower than the burst's wall-clock stamps.

## This turn (critic round 3): the chase escape, root cause
Telemetry of the critic's exact input (`2`, `w:3000`, `w+d:900`, `w:5000`) showed three separate causes:
1. **Physics of the corner, not a bug**: the car reaches the 2nd/Folsom junction at 17–18 m/s (≈40 mph). With ~1.5–2 g of
   tyre grip the tightest radius at that speed is ~16–20 m, so 0.9 s of steer turns 60–65°, never 90°; holding W then carries
   the car across the far kerb. Braking for the corner works: `s+d` for 0.7 s lines the car up on Folsom.
2. **Escape could not happen even after a good corner**: cruisers saw 115–150 m down any straight, and reinforcements were
   dispatched to the player's *live* position, so a fresh cruiser always arrived in sight. Now: sight range 85 m (outrunning
   them also breaks contact), reinforcements go to the **last reported sighting**, cruisers brake for corners they see coming
   on their route (where getaways gain ground), and they follow a braking envelope (stop ~9 m short) instead of ramming you to
   a standstill. Capture radius in a car 8.5 → 10.5 m so a box-in (they stop at ~9 m) can actually bust you.
3. **Dead stops on posts**: invisible prop colliders stopped cars dead. Street furniture now blocks people but not cars; a car
   knocks lamps, hydrants, meters, trees, news boxes over (sparks, clang, camera bump, 4–20 % speed toll). Tyre grip
   1.35 → 2.0, top-speed steering 0.16 → 0.22 rad.

Verified with the real harness (keyboard, not scripts):
`tools/screenshot --test --hold 2:100 --hold w:2500 --hold s+d:700 --hold w:6000 --shot esc_a` → on Folsom at 33 mph,
HUD **LOST YOU · CHECKING LAST SEEN**, heat 2.5 → 2 stars draining. Telemetry run of the same input continued:
cruisers LAST_KNOWN_POSITION at 96–124 m, heat 2.5 → 2.2 → 1.5 → 0.9 while unseen; stopping and waiting lets a SEARCHing
cruiser find you again (heat stayed 0.8 there). Key `2` now starts the chase already rolling at 9 m/s, ~45 m from the junction
centre in the kerbside lane, cruisers 30/45 m behind at the same pace.

Self-test: PASS; spawn view `screenPeds` 12, `screenMovingCars` 4, 286 draw calls, 630 k triangles.

## This turn (critic round 4): why ordinary play lost the chase — a system change, not a corner patch
Root causes, found by replaying a whole cold sequence (talk → grab → walk to car → drive off and turn) with telemetry:
- **Cruisers ended up in front of you.** Close-range intercept aimed at your position plus ~1.2 s of lead, so a cruiser beside
  or ahead cut across into the junction you were turning into. Now the lead-intercept only applies when the cruiser is behind
  you (relative to your travel), with ≤0.6 s lead; otherwise it follows the road route like everyone else.
- **Parity meant no corner ever paid off.** Cruisers matched your straight-line pace at medium heat. Now their pace rises with
  heat: 0.9× your top speed at heat 2, parity around heat 4. Responders that haven't seen you yet drive at 17 m/s (they're
  answering a report); full pace only after contact.
- **Capture at the car door.** Responders could box the car while you were still getting in. Now there's no capture in the first
  6 s of a fresh alarm, and the gauge takes 2.5 s at a standstill.
- **The other failure: heat drained before any chase.** After the theft, responders spawned 110+ m away and the heat drained
  before they arrived. Now a fresh alarm sends two cruisers from 70–95 m (out of view), heat can't drain until one of them
  has actually seen you (or 20 s pass), and the cruiser count follows heat (2 at heat 2).
Cold replay, measured (founder walks to Vance, talks, crosses to the GPU, walks to the SUV, drives off along a route with a
turn): `SPOTTED` at 73 m → `LOST YOU · CHECKING LAST SEEN` (cruisers L74–L116) → heat 2.0 → 1.4 → 0.8 → 0.1 → **HEAT LOST** in
~9 s, mission advanced to "Bring the GPU to the garage HQ". The same replay also produced a long chase on a straight with a
cruiser holding at 55–80 m and keeping sight (no corner taken), which is the intended pressure.

Also this turn:
- **After a conversation the camera hands control back facing the next objective** (eases toward it, any mouse move cancels),
  so W after Vance's last line heads across the street toward the GPU, not into the shop glass.
- **Visible traffic at spawn**: the street ahead is topped up whenever fewer than 5 cars are within 100 m in front of the
  camera, spawning 85–110 m out. The self-test only counts a moving car within 100 m (anything farther was sub-pixel haze):
  spawn view `screenMovingCars` 2–4, `screenPeds` 8–15.

## This turn (critic round 5): why the car froze after a kerb, plus the street's landmark
- **Throttled but immobile on "open paving" — root cause found.** Probing contacts showed the front wheels hanging in the air
  (suspension fully extended) while the chassis rested on the outer edge of the raised sidewalk slab: behind many sidewalks
  the ground is up to 0.3 m lower than the slab, so a car that ran wide beached itself on a hidden ledge. Every sidewalk
  segment's outer edge now ramps down (or up) to the ground behind it over 1.2 m; the same probe now shows all four wheels
  in contact.
- **Wall strikes stuck instead of glancing.** Car bodywork friction 0.35 (averaged with the walls' 0.9) → 0.04 with the
  Min combine rule, restitution 0.15: a missed corner now scrapes along the building and keeps rolling. With the critic's
  exact input (`2`, `w:2500`, `s+d:800`, `w:2000`, `w:2500`) the SUV now ends on Folsom's carriageway at 9 mph with 2 stars
  (before: wedged against the corner building at 0 mph). It can still be blocked head-on by a traffic car; reversing frees it.
- **No capture with a cruiser beside you after key 2**: key 2 sets heat directly, which left the alarm timer undefined, so
  the capture-grace check never passed. Fixed (timers initialise at construction).
- **Landmark + moving vehicle in the poster:** an International Orange cable car with cream trim, a bell and open running
  boards runs in the oncoming lane of 2nd Street toward the hero camera at ~5.5 m/s (kinematic body; cars bump it; traffic
  queues behind it; it loops out of sight behind the camera). At the hero moment it is ~40 m up the street, center frame.
  The self-test counts it as a moving vehicle; spawn view `screenMovingCars` 3–4.
- **Storefronts read as glass, not panels:** shop glass is dark and nearly unlit by the sun, with a warm interior (shelves,
  counters) showing through as soft emission by day; tower ground floors now get glazed lobbies too, so side streets have bays.

## This turn (critic round 6)
- **Storefronts rebuilt (the poster's weak spot).** Cause: last turn's "interior" was a flat warm emission (~0.12 linear)
  over the glass, which read as pale panels with cream stripes. Now one shared `shopfront()` function drives both the lit
  colour and the glow: one shop = 3 bays with a door bay chosen per shop, near-black plate glass with a drifting diagonal sky
  reflection, kick plates, a cream door handle, coloured goods stacked on two shelves behind the glass, warm pendant lamps,
  and a coral OPEN sign in some doors. At night the goods, lamps and OPEN signs glow over a warm graded fill (no flat
  rectangles). Applies to every band, so side streets and tower lobbies get it too.
- **Coasting on ice.** Off-throttle the car now has engine braking/rolling resistance: 34 mph → 28 → 21 → 12 → 6 → 2 → 0
  over ~6 s with no input (before: 30 → 21 mph after 9 s). Handbrake slides keep their low drag.
- **Freeze on corner paving.** The raised sidewalk slab's two clipped ends at junction corners were open steps; they now ramp
  down to the ground like the outer edges did last turn.
- **Lamp post in front of the GPU.** Mission spots are now protected zones for *all* street furniture: the GPU pallet (5 m),
  the kerb you cross to reach it (4 m) and Vance (2.5 m). Measured: no lamp/hydrant/meter/tree within 5 m of the pallet.
- The story after the HQ delivery is already chained in free roam (anon → courier ram → Blaze → recruiter → Dr. Doom →
  rack → IPO); keys 3/4 are shortcuts, not the only way in.
- Self-test PASS; spawn view `screenPeds` 8, `screenMovingCars` 5 (incl. the cable car), 264 draws, 581 k triangles.

## This turn (critic round 7)
- **Released car wandered onto the pavement — cause and fix.** Two parts: (a) the slide-arc steering limiter (front wheels
  follow the direction of travel while sliding) also ran with no input, so leftover slip after a turn kept the wheels
  turned; it now only acts while steering or holding Space. (b) A car released a few degrees off the street's direction
  simply ran diagonally into the kerb. Hands-off lane hold for the player's car: with no steer input on a carriageway and
  within 20° of the street, the front wheels self-centre up to ~5° toward the street direction (like caster on a crowned
  road); any steer input or the handbrake overrides it. Measured after a lane-change wiggle then release at 14 m/s: before,
  heading stayed 13° off and lateral offset ran −4.5 → −9.8 m (onto the sidewalk); now heading settles to the street and
  lateral offset holds at −4.2 m while coasting to a stop.
- **Tighter cold loop:** the dock GPU moved 5 m closer (now ~16 m from Vance, directly across 2nd St; grab range 4.2 m),
  and the garage HQ is ~134 m from spawn (was ~230 m), where the next three archetypes (@gpu_whale, Blaze, Priya) appear
  right after the delivery.
- **Shop displays:** goods now differ per shop (item width, height and gaps), sit on visible shelf edges, and no longer
  form a repeated sticky-note grid. At night ~30 % of shops are closed/dark and the rest have different brightness, with
  the interior glow graded down from the ceiling.
- Self-test PASS (walk 5 s + rest); 271 draws, 602 k triangles; `tools/check` OK.

## This turn (critic round 8): the car hugging the kerb under throttle — root cause
- Telemetry from key `2` with W only: heading constant (46.2°), steer 0, all four wheels in contact — the car was *not*
  yawing. Its lateral offset was −3.75 m on a 10 m street: lane geometry put the kerbside lane centre at 3.75 m (4 lanes on
  a two-way 10 m street → 2.5 m lanes), leaving a 2.1 m car 0.2 m off the kerb, so the slightest bend of the street polyline
  put the right wheels over it. Lane centres (two-way and one-way) are now clamped so a car's edge keeps ≥ 0.6 m off the
  kerb (`RoadNet.laneOffset`). Traffic uses the same lanes, so it stops kerb-hugging too.
- Removed last turn's hands-off lane-hold assist (it treated a symptom). The slide-arc limiter fix (front wheels only follow
  the slide while steering/handbraking) stays — that was the real cause of post-turn drift.
- Harness, critic's input (`2`, `w:2500`): the SUV is in its lane mid-junction at 38 mph (k2a); after `s+d:700`, `w:6000` it
  runs wide onto Folsom's broad paving but keeps rolling (55 mph), no freeze. A follow-on telemetry run shows the car can
  still be spun by a collision on Folsom; the escape still depends on taking the corner cleanly.
- Self-test PASS; `tools/check` OK.

## This turn (critic round 9, final budget)
- **Drift at street speed.** Cause: during the handbrake the rear grip limit only fell to 50 %, which at 15+ m/s still held
  the tail in line (reads as a lane change). Now rear grip drops to 30 % (bites back past ~30° slip), and the handbrake kick
  scales up a little with speed. Measured from key 1 + F + W 4 s (16.7 m/s), Space+D 0.28 s then Space+A:
  slip 1 → 4 → 20 → 27 → 27 → 24 → 19° over ~0.75 s while countersteering, heading 41–51° off the street, then on release
  slip 1–2° (grip back within ~0.3 s). Speed 16.7 → 10.4 m/s through the slide.
- **"Heading never relaxes after a released turn" — working as designed, by measurement.** With zero steer input the front
  wheels return to straight (steer target 0, return rate 3 rad/s ≈ 0.15 s from full lock), and the car then holds whatever
  heading it had, as a real car does; nothing pulls it back to the street's direction (I removed the lane-hold assist last
  turn because it was an assist, not a fix). A turn released a few degrees short therefore drifts across the lane at that
  angle; the player corrects with A/D. The kerb ramps don't steer: their quads are flat-sloped ramps the tyres ride over.
- Known open: no reviewer has yet seen the corner escape; the chase now depends on the player lining up the corner.

## This turn (critic round 10, budget exhausted): the "push with no input" measured
Replayed `2`, `w:2500`, `s+d:700`, `w:2500`, then released everything and logged every 0.2 s for 3 s
(speed, heading vs nearest street, lateral offset, front steer, yaw rate, wheel contact, suspension, nearest vehicle):
- Front steer is exactly 0.000 the whole time; there is no steering return problem and no road-crown pull.
- At release the car still carries **yaw momentum from the braking turn**: yaw rate −2.25 rad/s with −11° rear slip
  (lift-off/brake oversteer from `s+d`), decaying to 0 in ~0.6 s — that alone adds ~40° of heading *after* the keys are up.
- In a second replay the car hit a kerb/prop 0.2 s after release (front-right suspension compressed to 0.09 m, one wheel
  off the ground, speed 17 → 8.7 m/s, yaw −1.44 rad/s). Kerb strikes and knocked street furniture are the lateral push.
- After the yaw dies out (≈0.6 s) yaw rate stays at 0.00 and heading stays constant: the car does not turn by itself.
So the drift onto the pavement comes from the corner input (braking + full lock leaves the car rotating), plus kerb impacts
— not from the vehicle rotating unprompted. I tried more angular damping (0.6 → 2.2) to kill the residual yaw: it does, but
it also cut the handbrake slide from 27° to 14° held and made countersteer overshoot, so I reverted it. The right fix is
tyre-side yaw damping that applies only off-handbrake; I ran out of budget before doing it.

## This turn (critic round 11, last budget): tyre yaw damping landed
- Off the handbrake (and with ≥3 wheels down), the body's yaw rate is damped toward what the steering geometry asks for
  (`v·tan(steer)/wheelbase`), modelling grippy tyres resisting extra rotation. Same replay as last turn
  (`2`, `w:2500`, `s+d:700`, `w:2500`, release): yaw rate at release **−0.01 rad/s (was −2.25)**, heading constant,
  speed 17.3 → 14.9 m/s over 1.2 s with all wheels down — no leftover rotation carrying the car into the kerb.
- Handbrake slides are untouched: key 1 + F + W 4 s, Space+D then Space+A → slip 4 → 20 → 27 → 26 → 23 → 16°, grip back on release.
- Still open: the corner itself (s+d at ~37 mph) exits wide (6–12 m off the street centre), so whether the chase breaks
  sight still depends on how the corner is taken. Not re-verified end to end.

## Final state (budget exhausted)
- Car escape is **not achieved** on any verified input. Last probe: key 2 then plain W for 15 s straight down 2nd St —
  heat stays 2.5 / SPOTTED; at ~9 s the car rear-ends slower lane traffic at 24 m/s and spins 180°, and a cruiser closes in.
  Corner exits still run wide onto open corner plazas. Open causes not yet fixed: corner radius vs speed on these junctions,
  open corner paving that reads as drivable runoff, and traffic blocking the getaway lane. Tier 2 remains unproven.
- Working: cold talk → grab (GPU ACQUIRED, heat), cold car entry, wheeled pursuit, capture/BUSTED with fine and recovery,
  coasting, kerb ramps, tyre yaw damping, handbrake slide telemetry 20–27°.

## Polish pass (P0): cars stay on the carriageway; the chase can be escaped
**Tooling first.** `tools/screenshot` was hardwired to the archived run folder (`~/san-silicon-runs/v27-auto-100/workspace`),
so every capture, self-test and build it ran tested *that* copy of the game, not this one. It now resolves its own folder.
All measurements below are from this repo's build.

**Root cause (geometry).** Raycast wheels treated the 0.15 m sidewalk trimesh as ground (suspension travel 0.25 m), so an
angled kerb strike drove the car up onto the slab, and junction corners were flat open paving.

**What changed (each a commit, each measured with key-9 telemetry):**
1. Collision groups `WALK` (sidewalk tops) and `CURB` (invisible 0.55 m car-only kerb lips along every sidewalk edge, 4 cm
   inside the kerb). The car chassis ignores `WALK`; the lip stops a car on the carriageway before any wheel reaches a slab.
2. Geometry that sat on live lanes, found by the self-test and offline sweeps, is no longer built: the first-draft junction
   arcs (drawn from street *centrelines* at node radius: a wall across half of every lane at every junction; self-test
   `tyre_gap` failed 2/5), edge lips inside other streets (4.6 % of lip points), and sidewalk slab over other streets'
   lanes (5.9 % of slab samples, tested over each quad's whole area, not just its corners).
3. **Raised, kerbed corners** (`src/world/corners.js`, pure geometry): each sidewalk end joins the neighbouring street's
   round the apex on curves through the kerb-line intersections; the corner slab gets a visible kerb face, and the lip
   follows the same curve, so a car is only ever stopped by a kerb it can see. 890 corners kerbed, 370 skipped (their
   slab would sit on a lane; they keep open paving, never an invisible wall).
4. **One-way kerbs.** Wheels stand on `WALK`. A Rapier contact-filter hook makes lips ignore a car whose centre is past the
   kerb line (it drives back off the pavement) until the whole car is back on the road. A slow deliberate push (throttle,
   < 1.5 m/s, nose off-road for 0.5 s) bumps the car up the kerb. Glancing hits at speed are still deflected.
5. **Pursuers obey the carriageway too.** Close-range direct aim at the player now requires the straight line to stay on
   road; round a corner they follow the route and brake for it (before: they cut across the corner plaza, gaining 9 m).
6. **Oncoming cruisers stop short as a roadblock** (braking envelope uses the player's velocity *away* from the cruiser;
   before, a head-on cruiser was allowed the player's speed and rammed the getaway car at 11 m/s).
7. **Low-heat cruisers slower than the player** (DONE's stated design; it wasn't true): engine power 0.62 + 0.075·heat
   (heat 2: 0.77, was 0.91), top speed 42·(0.72 + 0.06·heat).

**Measured.**
| check | result |
|---|---|
| key 2 + `w:2500 s+d:700 w:6000`: car centre vs edge line | never past it except +0.8 m mid-junction; 2 lip strikes on Folsom deflect it parallel at 16–22 m/s |
| same, cruiser gap after the corner | 21 → 60–68 m by t 8.6 s (was 19 → 42 m, always in sight) |
| key 2 escape (sight lost → heat 0, no bust) | 2 of 3 runs: `LOST YOU · CHECKING LAST SEEN` at t≈9–11 s, `HEAT LOST` at t≈15–18 s; 1 run caught after a kerb strike + the input coasting to a stop |
| cold route, keyboard only (Vance → GPU → car → escape) | one full escape inside 30 s of game time: Minna turn breaks sight instantly, heat 2 → 0 in 5.4 s, gauge 0 throughout; other blind-input runs both escape and get busted (see below) |
| slow kerb push (Minna wedge input, 2 runs) | climbs, crosses the pavement, drives back down; the run that was busted there (gauge 0.85) climbs out and escapes |
| glancing kerb hit, 6 m/s at 34° | deflected back parallel |
| capture while stopped in sight | GETTING CAUGHT gauge fills (shot) |
| self-test | clean in 14 of the last 15 runs; one `ped_sole` 0.051 m (location now logged) |
| `tools/check` | OK; now also fails if any kerbed corner or sidewalk quad sits on a carriageway — 678 ms (was ~40) |
| load cost | `buildStreets` 789 ms once at load |
| frame rate | 59.9 fps median in every chase run |

**Honest limits of the verification.** The harness only plays open-loop keystrokes. A fixed W-only script cannot steer
through 2nd Street's jog at Mission or a narrow street at ~22 m/s; every bust in the blind-input runs followed such a
crash or wedge, which a player steering by eye avoids. The cold route was not replayed by a human.

## Polish pass 2: playtest glossary (S2, S5, S3, L8, L9, L5, L6)
Each item measured before and after (key-9 telemetry rows now also log traffic stalls with a reason code, people mid
hit-reaction, and founder contact: wanted vs actual speed, slide angle, groups touched, nearest pedestrian).
| item | cause found | fix | before → after |
|---|---|---|---|
| S5 traffic deadlock | no right of way: crossing/head-on pairs at junctions each saw the other ahead and waited forever, queues froze behind; the stuck timer never ticked for them | follow → yield; mutual crossing/head-on block → only the lower-priority car yields; recycle cars stalled > 20 s when out of view | stalled > 15 s after 90 s idle: 11–13 of ~21 → 0–2, 0 at end |
| S2 contact slide | controller slid along anything at the projected speed; pedestrian capsules 0.2 m against ~0.25 m shoulders | ped radius 0.3; bumped people get shoved and the founder stumbles; a car contact kills the glide | along a car 2.47 → 0.65 m/s; people no longer pass through each other |
| S3 ped hit reaction | a kinematic capsule is infinite mass: cars stopped dead on people | capsules not solid to cars; `Peds.hitCheck` launches (arc, backflip, bounce, lie, get up), nudges, or makes people dive clear | key 5: dives at 7.6–13 m/s, launches at 4–6.6 m/s, car keeps rolling (6.63 → 6.4 m/s) |
| L8 occluder x-ray | per-fragment screen door showed insides through the holes | whole-object hide decided per object/instance, Bayer dither at the edge, backfaces dropped | stippled trash can by the camera → hidden whole (cars same path, not staged) |
| L9 night bloom | white sign backgrounds emitted ~1.05, over the bloom threshold | sign emission scaled by texel whiteness | blown-out white rectangle → legible sign; rhythmic halo flicker not reproduced |
| L5 buildings in the road | alleys with no width data defaulted to 8 m | `RoadNet.fitToBuildings` narrows streets between their buildings | wall on a carriageway 3,119 → 551 m; buildings in a road 132 → 19 |
| L6 collider gaps | only 5 prop kinds had colliders | every knockable prop solid to people (bounding-box colliders) | same walk: straight through the trash can → deflected around it |

Test key 5 (setup only): in the parked car on the long 2nd St straight, three people standing in its lane ahead.
Self-test clean after every slice. A key-2 run after S5 crashed into traffic on Folsom and did not escape: with the
gridlock gone, the getaway street has more live traffic (variance noted, not chased).

## Demo insurance: pause (beyond the glossary)
The chase used to keep running whenever the player looked away: Esc did nothing, releasing the mouse did nothing, and
leaving the tab left the car to be caught unsupervised.
- `src/ui/pause.js`: Esc toggles pause; losing pointer lock (Esc releases it, a click outside releases it), hiding the
  tab, or blurring the window pauses too. The card dims the frozen city and lists the controls plus the current
  objective, and says "click or Esc to resume".
- While paused the frame loop skips the whole fixed step, missions, heat, HUD timers, sky and `AudioContext.suspend()`s
  the audio, and keeps drawing the last frame; paused time is discarded on resume so physics never jumps. Resuming by
  clicking the card re-requests pointer lock.
- Measured (key 2 chase, Esc at ~13 m/s, 3 s wait): telemetry records no rows while paused and two paused frames 1.5 s
  apart are pixel-identical except the heat-star CSS flash; the card click resumes with the chase still at ~11–13 m/s.
  Self-test clean 3/3, `tools/check` OK, 59.9 fps.

## Demo insurance: an overhead drone no longer freezes heat
At heat 3+ the chase could never be won: the drone hovers 16 m over the target with a clear line of sight down, and a
drone counting as "seen" pinned `anySeen` true, so heat would not drain after a clean corner. A drone is now the eye in
the sky only: it keeps the pursuit's last report live (responders are aimed at where you actually are), but only a
cruiser's line of sight holds heat.
- HUD reads "DRONE OVERHEAD" (amber) while it has you, with "· HEAT DRAINING" once the drain starts; the escape
  objective says the same. Telemetry rows gain `drone` (drones up) and `dseen` (a drone has line of sight).
- Also fixed: two drones could launch for one chase (`spawnDrone` awaits the GLTF load, so several frames queued it).
- Measured (key 6 setup: heat 3.05 on the long straight, drone overhead, no cruiser staged): before the fix heat sat at
  3.05 for 11.4 s of telemetry; after, it drains at 0.42/s from 1.2 s to 0 in ~6 s, and the first cruiser to arrive
  re-locks it. 59.9 fps, no page errors.

## Demo insurance: the chase shows you the corner to take
`escape` cleared the objective target, so during the getaway there was no arrow, no marker and no instruction — the
player had to guess which corner breaks line of sight.
- While escaping in a car with heat, the objective arrow and minimap now point at the next junction ahead, and the
  game picks the branch whose exit (22 m around the corner) no cruiser can see, judged with the same 85 m sight rule
  the pursuit uses. An amber ring and floating marker sit on the corner and the objective reads e.g. "TURN LEFT onto
  Folsom Street — a building between you and them".
- The search walks past plain bends and short connector stubs to the first real junction (2nd/Folsom is reached
  through an 8 m stub; the next one on 2nd is 187 m away), and holds the same corner while it is still ahead, so the
  instruction does not flip left/right as the network snaps between junction nodes or cruisers move.
- It hides on foot, when the corner is behind, and when heat is lost (objective advances to the garage).
- Measured (test key 7 = the key-2 chase during the escape step): `turn` telemetry reads `left Folsom Street` from
  the first frame, moves to `right Harrison Street` after driving through the junction, and the screenshot shows the
  amber ring/marker on the corner with the HUD line. Key 6 with the drone and no cruiser sight: heat 3.05 → 0 at
  t 7.0 s, nav clears, "HEAT LOST", objective advances. Self-test clean 9 of 10 runs (one unrelated `ped_sole`
  0.27 m flake), `tools/check` OK, 59.9 fps.

**Still open (next):**
- A human plain-keyboard pass of the cold escape (Definition of Done 1), ideally a few tries, judged by eye.
- L5: the 3.6 m sidewalk band still runs under ~1,000 buildings' walls (storefront bases); 19 buildings still stand in
  a road (some span it). L9: rhythmic halo flicker unverified. L8: a car as occluder not staged.
- S1 nav-graph compliance; L1 wheels, L2 variety/recycle, L3/L4 car bake and paint, L7 palms: untouched.
- Cruisers can still hold sight at 80–85 m on a long straight after a kerb strike costs the player speed.
- Junction aprons raised and kerbed but bare (P1); 167 corners still unkerbed where the corner area itself is a
  carriageway in the road model; P1 look, P2 re-measure, P3 audio.

## Junction runoff: corner kerbs are clipped to fit, not dropped whole
- A corner whose raised slab or car-only lip ran onto another street's lanes (skewed junctions, merges, short
  connectors) used to be dropped whole: no lip, no slab, open paving a car could cut across. `cornerKerbs` now
  tests each ~1.5 m cell of the corner and keeps the stretches that fit, stopping where a cell would reach a
  carriageway: 884 whole corners become **1,123 pieces** (+239), with 202 corners that had nothing now running on
  from at least one sidewalk end. A mid-corner island that joins neither sidewalk is still dropped; 167 corners
  where every cell is on a carriageway are still skipped (the 2nd/Folsom X, where the two street bands nearly
  touch, is one of them).
- Sidewalk slab ends with no corner used to ramp down 1.4 m to the ground, and a car could ride up that ramp onto
  the pavement past the kerb lips (2,667 of them; only 20 at junctions). Each such end now closes with a visible
  kerb face at slab height plus a car-only lip on the same line (2,699 ends), so the climbable on-ramp is gone.
- Measured: `tools/check` passes with 1,123 kerbed corner pieces and 24,728 sidewalk quads off every carriageway;
  a 90 s idle audit shows 3 traffic crashes, 4 wrong-side samples of 1,791, 0 sky spawns, 0 stuck people; a ~50 s
  drive of the key-1 route 1 crash, 4 of 2,373; self-test no failures; 59.9 fps.

## Cars: real wheels, smooth paint, and kerbs you can drive over
- **Kerbs are mountable for every car.** The invisible 0.55 m car-only kerb lips are gone, with the one-way contact
  filter that made them passable once a car was already on the pavement, `phys.rowClearance`, and the "slow push for
  0.5 s climbs a kerb" workaround they needed. A wheel reaching the visible 0.15 m kerb finds the slab top and the
  suspension (0.25 m travel) takes the step, so any car rolls up with a bump, at speed or at an angle: angling into
  the kerb at 30 mph climbs it with all four wheels on the pavement (tyre gaps 0.00-0.05 m). Cost, accepted: AI cars
  can now leave the carriageway too. 30 s idle: 0 pavement samples of 3,152 (traffic keeps its lane). A chase: police
  followed the player off the road (88 of 2,005 samples), and one distant cruiser cut a corner onto the pavement for
  ~2 s. This supersedes the "cars stay on the carriageway" P0 result for AI.
- **Right-hand wheels rendered inside out.** All four wheels of a model are drawn from one instanced mesh; the right
  pair reused the left geometry mirrored (`scale.x = -1`). three.js flips triangle winding for a mirrored *object* but
  not for a mirrored *instance*, so every right-hand wheel showed its inside. They are now the same geometry turned
  180 deg about Y (hub facing out); the roll direction is unchanged.
- **Van wheels wobbled.** Its GLB comes with the front wheels steered ~20 deg, and the front-left wheel was copied to
  all four corners, so every van wheel spun around a skewed axis. The template now takes the straightest single
  left-hand wheel unit (van: its rear wheel; SUV/taxi/compact unchanged); radii and track widths are unchanged.
- **Paint was faceted.** The models are authored flat-shaded (SUV body: 74 % of position-shared vertices carry split
  normals, 29 deg apart on average), so every facet took its own toon band and highlight. `bake` now averages vertex
  normals across faces sharing a position within a 50 deg crease (area-weighted, oriented by the authored normal),
  keeping panel lines and tyre sidewalls hard.
- **Rear tyres disappeared in chase cam.** Every car's wheels shared one material with the see-through occluder fade
  on, while the player's body had it off; the player's rear wheels sat on the camera's sight line and were dithered
  away. The fade is now per wheel instance (`aNoFade`, 0/1 from `uFadeOff`), so the player's wheels never fade.
- **Sinking tyres.** Measured live per wheel in telemetry `tg`: within 0.05 m of the ground in normal driving. The
  kerb-scrape wheel lift came from the lip walls and is gone with them. A car parked off-road can still draw one
  hanging wheel up to ~0.4 m into the raised surface beside it.
- `tools/check` OK (1,123 kerbed corners; walk lines 0.3 % on road), self-test clean, 59.9 fps, draw calls unchanged.

## People and traffic behaviour (the complaints list)
- **Struck on foot by a car:** the founder is launched by the same cartoon HitReaction as pedestrians (shorter, back
  up in ~2 s), or knocked aside by a creeping car — never pushed along in front of the bumper.
- **Pedestrians are no longer immovable:** contact on foot is a bump (one stagger, a lean, a pause to look round,
  sometimes an annoyed gesture); a dead-on sprint sits them down; mission characters get nudged and walk back.
  Walkers sidestep someone ahead. Measured: running into people keeps 3.45-3.64 m/s, each stumbles ~0.5 m aside.
- **People standing in junctions:** the walk graph is split where it runs over a carriageway (8.3 % of walk length
  was on road, now 0.3 %, guarded by tools/check 4b); loiterers and spawns only on sidewalks.
- **Kerbs at walking pace:** Rapier's autostep never climbs a 0.15 m kerb below ~1.3 m/s (isolated test, every
  controller setting, the founder's too), so people walking off a crossing stood pressed against the kerb. Peds now
  step up a 0.05-0.35 m step they're pressed against (and slide at 60 deg, as the founder does).
- **Traffic:** spawns never in view (camera ray) or above the road; progress re-projected from the car's real
  position; junction right of way; one-way and two-way dead ends avoided (a U-turn at the end of an alley ran up
  onto the plaza); cars follow a lane path with a curve through each junction and slow for bends ahead; obstacles
  are cars on that path (nose/centre/tail), oncoming only when really in the lane; opposing straight-through cars
  share a junction; a stalled hold is released after 2 s; a car waiting 3 s gets its turn.
  Measured (90 s idle): carriageway leaks 0-2 samples of ~9,000 (was up to 457 mid-change, 2-16 before), wrong side
  0 (was 1-21), cars stalled > 5 s averaging 3.4-8.0 (was 8.2), > 15 s 0.7-5.0 (was 3.8). Run-to-run spread is wide.
- Pursuit routing is unchanged: a filleted-route follower was tried and measured no better (pursuers on the pavement
  4-48 samples vs 0-10), so it was reverted.

## Pedestrian NavMesh (Yuka), proven on one walker
- tools/navmesh.mjs builds public/assets/nav/ped-navmesh.json from streets.json + paths.json + buildings.json (never
  the GLB): 1 m cells off every carriageway by 0.3 m (or in a crossing corridor), clear of footprints by 0.3 m with
  all four cell corners outside, within 20 m of a street or 3 m of a mapped footway; islands < 300 m2 dropped; greedy
  rectangles. 75,648 regions, 889,104 m2, 93 % of the walk graph covered; tools/check 4c re-checks it against the
  map data (and fails a stale or leaking mesh).
- src/world/pednav.js builds the Yuka NavMesh with hash maps (Yuka's fromPolygons/graph build are O(n^2)), adds
  T-junction vertices so neighbours share whole portals, fills the spatial index directly; findPath is Yuka's.
  Build ~0.4-1.3 s after load; ~131 MB heap. Paths 1-5 ms.
- Proof (test key N): the nearest person walks to a point 40-90 m away across a street. 5 of 6 runs arrived
  (81-114 m paths, 0 samples off the mesh or in a building, carriageway only at crossings); the 6th met street
  furniture, sidestepped, gave up after 12 s and rejoined the walk graph (the fallback). Everyone else still walks
  the FootGraph.

## Crowd variety
- 11 street bodies (5 women, 6 men; not the founder's, the mission cast's or uniforms) dealt from a shuffled deck,
  preloaded four at a time; a person recycled out of view comes back as a different body; three in four get a
  clothing recolour (shader tint, no textures; never the founder's lime). 28 people show 21-25 distinct looks (was
  5). Eleven is the texture budget: 24 bodies measured 75-91 textures against the self-test's 60.

## Micromobility: parked bikes, scooters and bike-share docks you can ride
- **Assets:** the pack's unused usdcraft bicycle, electric scooter, kick scooter and bike-share dock. Baked at load
  (src/world/micromobility.js) like vehicle.js does: vertex colours, no textures, the toon Lambert. Collision proxies
  and spokes are dropped, tyres and rims become low-poly tori/discs, and every other part is decimated by vertex
  clustering (cells about a third of the part's thickness, coarsened until the model fits its budget). Triangles:
  bicycle 29,156 -> 1,764, e-scooter 21,348 -> 1,083, kick scooter 7,274 -> 786, dock 1,732 -> 432. Frames, decks and
  dock posts take a per-instance livery (an `aPaint` attribute masks the instance colour).
- **Placement:** 3,009 machines: bikes locked beside the existing bike racks, 96 bike-share stations (5 docks, bikes
  angled 30 deg into them, one dock sometimes empty) against shop fronts, dockless scooters at the kerb (in the gaps
  between meters and lamps, aligned with the street, a little askew) or dumped against a shop front. Clear of the
  carriageway, buildings, every furniture placement and the mission spots. A station and an e-scooter are always in
  the opening view. Parked machines have a PROP collider (people walk round them); cars knock them over as with other
  street furniture.
- **Drawing:** one BatchedMesh draws all four models (one draw call); a pool of 38 instances (bikes 10, e-scooters
  10, kick scooters 6, docks 10, nearest first within 95 m) is re-pointed as the player moves, culled per instance.
  Contact shadows use the shared blob pool.
- **Riding (src/systems/ride.js):** F/Enter near a bike or scooter, when it is nearer than any car door, walks up to it
  and gets on (prompt "F Ride the e-scooter"); W/S/A/D ride; F hops off to whichever side has room, and the machine
  stays parked there. It is an arcade model on the founder's own character controller (no second vehicle physics):
  speed and heading are integrated, the KCC moves the founder's capsule (walls, cars, furniture, kerbs, swept, so no
  tunnelling), and a ray the machine's half-length ahead stops the front wheel at whatever is there. Street rules: top
  speed on the carriageway (bike 8.5, e-scooter 7.2, kick scooter 4.8 m/s), walking pace on the sidewalk (3-3.2 m/s,
  prompt says so); traffic brakes for the rider as for anyone in its lane. Riding into something faster than 6-9 m/s,
  or being hit by a car, throws the rider off (the shared hit reaction) and the machine falls over. The founder sits
  on the bike (Rocketbox seated-at-table clip, raised to the saddle) or stands on the deck, leaning into turns; the
  chase camera settles behind as it does for a car. Cars stay the chase vehicles.
- **Test key B** (?test=1, positions only): the nearest parked e-scooter is wheeled into the kerbside lane of the long
  2nd St straight with the founder beside it on foot.
- **Measured:** cold load (player page) shows the station and two scooters in view (tools/shots/cold.png). Ride proof
  (B, F, W 15 s, S, F): `RIDE end escooter ... ridden 103.6 m in 20.2 s, max 7.2 m/s, carriageway 20.2 s, sidewalk
  0.0 s` from Tehama to the Folsom junction; the founder ends on foot beside the parked scooter ("F Ride the
  e-scooter"). Earlier runs rode into a lamp post, a trash can and a shop wall and stopped at each (no tunnelling).
  Self-test: no failures (6 runs).
- **Budget (spawn view, self-test key 0, vs main 9b58379):** the same frame drawn with and without the fleet's mesh
  (test-mode `MICROCOST` line): **+1 draw call, +12,522 triangles (27 machines streamed), +0 asset textures**
  (WEBGL_multi_draw present). Worst case with every pooled instance in view: ~37.5k triangles. Whole-frame
  self-test totals, 3 runs each after a 20 s settle: main 263 / 291 / 293 calls, 627-660k triangles, 56 textures;
  this branch 291 / 297 / 299 calls, 622-736k triangles, 56 textures (traffic and crowd make the totals swing by
  ~30 calls and ~100k triangles run to run, hence the A/B line above).
- Files: src/world/micromobility.js, src/systems/ride.js (new); src/main.js, src/systems/player.js (the F verb),
  src/entities/founder.js (ride step hook, moveBy, riding pose), src/systems/selftest.js (walking monitor skips a
  rider), src/systems/testkeys.js (key B).
- Gaps: wheels don't spin and pedals don't turn (one static mesh per model); arms on the scooters hang at the sides;
  no lane-keeping beyond the sidewalk speed limit; bikes don't go back into docks; peds walking into a parked machine
  turn round as they do at other furniture; the HUD speedometer shows only for cars.

## Known gaps
- Pedestrians use paths.json footways; where 2nd/Mission-style streets have no mapped sidewalk footway, a kerbside walk line is
  derived from streets.json (joined to the nearest footway node).
- Cable car shuttle is wired (`src/world/cablecar.js`); older notes saying it was not built are stale.
