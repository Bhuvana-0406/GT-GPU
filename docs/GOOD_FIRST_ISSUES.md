# Good First Issues

Self-contained work that does not require reading the whole engine. Each item names the
files, the acceptance check, and roughly how big it is. If you take one, say so in an issue so
nobody duplicates it.

Tracking issues: #1 music credits, #2 debug global, #3 boot-budget docs, #4 crowd
tests, #5 vehicle tests, #6 missions state machine, #7 pedestrian view, #8 asset tiers,
#9 controls and reduced motion, #10 production hosting.

Read [CONTRIBUTING.md](../CONTRIBUTING.md) first; every change must pass `npm run verify` and,
for `src/` work, `npm run smoke`.

## Small

### Generate the music credits from the catalog

`src/systems/audio.js` hard-codes track titles and artists. `tools/catalog.json` already holds
the `source` and `source_url` for every audio asset, and `ATTRIBUTION.md` is generated from it.
Generate the station credits from the catalog (or expose them through the existing attribution
generator) so a new track cannot ship without a credit.

**Done when:** adding a track to the catalog updates the in-game credits and `ATTRIBUTION.md`,
and no credit string is duplicated in `audio.js`.
**Files:** `src/systems/audio.js`, `tools/attribution.mjs`.

### Gate `window.__game` behind `?debug=1`

`src/boot/game.js` always assigns `window.__game`. Make it opt-in (`?debug=1` or test mode) and
keep the smoke test working by passing the flag it needs.

**Done when:** a normal load has no global game object, `?debug=1` exposes it, and
`npm run smoke` still passes.
**Files:** `src/boot/game.js`, `tools/smoke.mjs`.

### Add the boot budget to the docs

`tools/smoke.mjs` now fails if the loading card takes longer than
`SMOKE_BOOT_BUDGET_MS` (default 90 s). Document the budget and the env override in the
development table.

**Done when:** `README.md` and `docs/DEPLOY.md` mention it.
**Files:** `README.md`, `docs/DEPLOY.md`.

## Medium

### Split the cable-car runtime out of `world/`

`src/world/cablecar.js` builds the tram mesh but also drives it, reads the founder and player,
and installs test keys. Keep the builder in `world/` and move the runtime to
`systems/tram.js` behind a small interface.

**Done when:** `world/cablecar.js` only builds and places geometry; `systems/tram.js` owns
`update`, boarding and the contact probes; smoke and `tools/check` pass.
**Files:** `src/world/cablecar.js`, `src/systems/`, `src/main.js`, `src/core/loop.js`.

**Done:** the mesh builder is `world/cablecar.js`; the runtime is `systems/tram.js` (`v0.4.0`).

### A render interface for the pedestrian unit

`src/sim/ped.js` still constructs the avatar, plays emotes and owns the contact shadow. Extract
a `PedView` (create, idle, emote, sole height, render) so the simulation can be tested without
Three.js, and the crowd can choose a different view later.

**Done when:** `sim/ped.js` has no direct `Avatar`/`THREE.Mesh` construction, the view owns all
rendering, and smoke passes with unchanged sole/stride measurements.
**Files:** `src/sim/ped.js`, `src/render/` (new `pedView.js`), `src/entities/avatar.js`.

### Deterministic crowd scenario tests

The self-test samples a live scene and occasionally needs a retry. Build a headless scenario:
fixed pedestrians on a synthetic FootGraph, step a fixed number of ticks, assert stride and
crowd separation. Rapier already runs in Node (see `test/unit/physics.test.js`).

**Done when:** the test is deterministic across runs and replaces one of the live-scene
tolerances.
**Files:** `test/unit/`, `src/sim/ped.js`, `src/world/footgraph.js`.

### Missions state machine

`src/systems/missions.js` mixes the mission state machine, NPC spawning and dialogue. Extract
the transitions as pure functions with table-driven tests.

**Done when:** mission step transitions are testable without a scene; behavior is unchanged.
**Files:** `src/systems/missions.js`, `test/unit/`.

## Larger

### Perceptual screenshot baselines

`tools/smoke.mjs` writes `test/artifacts/smoke.png` but does not compare it. Add fixed camera
poses (reuse test-mode keys `1`–`4`), pause the simulation, capture, and compare a perceptual
hash against a committed baseline with a tolerance.

**Done when:** an intentional visual regression fails CI and an unrelated scene still passes.
**Files:** `tools/smoke.mjs`, `test/`, `src/harness/testkeys.js`.

**Done:** `test/baselines/spawn-city.png` is compared on every smoke run, and `SMOKE_POSES=1`
captures the four scenario poses (`v0.4.0`).

### Asset tier manifest

The full asset set is 732 MB, but a spawn-area boot needs a fraction of it. Record the
boot-critical subset (already listed in `src/core/prefetch.js`) as a tier in the catalog, and
let `tools/fetch-assets.mjs --tier boot` fetch only that. CI and new contributors get a faster
first run.

**Done when:** `npm run assets:fetch -- --tier boot` yields a playable spawn, and the full set
remains the default.
**Files:** `tools/fetch-assets.mjs`, `tools/catalog.json`, `src/core/prefetch.js`.

### Remappable controls and reduced motion

Input is read directly from `core/input.js` and animation/effects do not consult a settings
object. Add a persisted settings store, a key-remapping screen, and a reduced-motion flag that
disables camera shake and hitstop.

**Done when:** a player can remap movement/drive keys, settings survive reload, and reduced
motion removes shake without breaking the self-test.
**Files:** `src/core/input.js`, `src/ui/pause.js`, `src/systems/feedback.js`, `src/core/config.js`.
