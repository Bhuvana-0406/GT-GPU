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
`3` Tier 3 courier takedown (in the car near HQ, courier van spawned) · `4` Tier 3 demo-day run (next to Blaze at HQ).
Setup keys only place position/state; they never touch tuning, assists or pursuer pace.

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

## This turn (playtest fixes)
- **Car veered into the kerb after entering**: the founder's character controller pushed the dynamic car while walking to
  the door (impulses to dynamic bodies), yawing it ~17°. Disabled; heading after entry 44.9° → 44.9° (was 27.9°).
  Idle cars now hold on hills (parking brake below 2 m/s with no input) — the chase test car no longer rolls back.
- **Drift was a stop**: removed the rear handbrake drag; Space cuts rear side stiffness to 1/3 and rear grip limit to 0.42,
  plus a 0.35 s handbrake yaw kick toward the steer. Measured at 12.5 m/s: slip 21–28° held with countersteer, grip back
  within ~0.3 s of release (before: slip 3–6°, speed 14 → 4 m/s).
- **Pursuers shoved the stopped player car**: cruisers now match pace and box in, stopping ~6–8 m short; capture gauge
  fills there (before: player car pushed 0 → 7 m/s by cruisers 4 m behind). Camera spring arm now also collides with cars
  (excluding your own). Light bars dimmed so bloom no longer whites them out.
- **Camera flipped overhead against storefronts**: arm pivot is pushed out of nearby walls, and a blocked arm swings
  sideways (±0.3/0.6 rad) before at most +0.4 rad pitch — no more top-down shots.
- Mission prompts (Talk/Grab) take priority over “F Get in”; capture gauge only shows with a visible fill; NPC name tags are
  fixed screen size; night rim light halved so the founder no longer reads day-lit; headlight beams at night;
  traffic ring 220 → 175 m so far cars recycle into the street ahead; 22 pedestrians.

## Known gaps
- Pedestrians use paths.json footways; where 2nd/Mission-style streets have no mapped sidewalk footway, a kerbside walk line is
  derived from streets.json (joined to the nearest footway node).
- Cable cars not built.
