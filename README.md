# Grand Theft GPU: San Silicon

A third-person open-world heist game set in a cel-shaded slice of San Francisco, built with
Three.js and Rapier. You are a founder with an idea and no compute. Steal a GPU, keep the
security cruisers off you, and make it to demo day.

![Grand Theft GPU key art](public/assets/gt-gpu/gtgpu-poster.jpg)

The game is a playable vertical slice. The repository is being prepared for community
contributions; see [docs/REFACTOR_PLAN.md](docs/REFACTOR_PLAN.md) for the roadmap and
[CONTRIBUTING.md](CONTRIBUTING.md) to get involved.

## Play locally

Requirements: **Node.js 22.12+** (or 20.19+) and ~1 GB of free disk for assets.

```bash
git clone <your-fork-url> game_nexus_auto
cd game_nexus_auto
npm ci
npm run assets:fetch   # downloads the pinned 732 MB asset set once
npm run dev            # http://localhost:5173
```

The assets are not stored in git. `assets:fetch` downloads the exact revision recorded in
`tools/catalog.json` from Hugging Face; `npm run assets:check` reports whether they are present.

## Controls

| Key                      | Action                                        |
| ------------------------ | --------------------------------------------- |
| WASD / arrows            | move (camera-relative) · drive                |
| Mouse (click to capture) | look                                          |
| Shift                    | sprint on foot · ride faster · boost in a car |
| Z / CapsLock             | toggle walk                                   |
| E                        | talk / grab / advance dialogue                |
| F or Enter               | get in / out of a car                         |
| Space                    | jump on foot · handbrake drift in a car       |
| C                        | cycle driving cameras                         |
| R                        | put a stuck car back onto the nearest lane    |
| Q                        | switch radio station while driving            |
| N                        | toggle night                                  |
| Esc                      | pause                                         |

`?test=1` enables the developer harness: key `0` runs the in-browser self-test, `1`–`4` set up
scenarios, `9` records telemetry and `\`, `-`, `Home` run geometry and animation probes. See
[DONE.md history](docs/history/BUILD_LOG.md) for the full key map and what each probe measures.

## Development

| Command               | What it does                                                                    |
| --------------------- | ------------------------------------------------------------------------------- |
| `npm run dev`         | Vite dev server with hot reload                                                 |
| `npm run build`       | production build into `dist/`                                                   |
| `npm test`            | unit tests (`node:test`, pure modules)                                          |
| `npm run check`       | game invariants: asset refs, street graph, sidewalks, lane paint, navmesh       |
| `npm run smoke`       | builds, serves `dist`, boots in headless Chrome, requires the self-test to pass |
| `npm run verify`      | `test` + `lint` + `typecheck` + `format:check` + `check` + `build`              |
| `npm run attribution` | regenerate `ATTRIBUTION.md` from `tools/catalog.json`                           |

A change is ready to review when `npm run verify` and `npm run smoke` pass. The browser smoke
test uses your installed Google Chrome; no browser download is required.

## Project layout

```
src/
  main.js        entry point: builds the world and starts the loop
  core/          frame loop, renderer, physics, input, assets, config
  content/       palette and gameplay tuning constants
  world/         city, roads, sidewalks, props, signs, landmarks
  entities/      founder and vehicle simulation
  sim/           pedestrian unit: body, controller, movement
  render/        vehicle model pipeline: geometry, liveries, wheels
  systems/       gameplay: traffic, crowd, missions, heat, riding, audio
  harness/       developer-only self-test, test keys, telemetry
  ui/            HUD, minimap, pause menu
tools/           asset catalog/fetch, static invariants, smoke test, navmesh builder
test/            unit tests and smoke artifacts
docs/            architecture, asset guide, refactor plan, project history
```

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before changing world or gameplay code.
Deployment and asset hosting are covered in [docs/DEPLOY.md](docs/DEPLOY.md).

## Assets and licensing

- Source code: MIT (see [LICENSE](LICENSE)).
- Third-party assets: each keeps its license. `ATTRIBUTION.md` is generated from
  `tools/catalog.json` and lists every attribution-required asset.
- The map is derived from OpenStreetMap (ODbL 1.0) and USGS elevation; see the ODbL section
  in `ATTRIBUTION.md`.
- See [docs/ASSET_GUIDE.md](docs/ASSET_GUIDE.md) to add an asset.

## Contributing

Bug reports, gameplay ideas, art and performance work are welcome. Start with
[CONTRIBUTING.md](CONTRIBUTING.md) and the [roadmap](docs/ROADMAP.md). By participating you
agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Disclaimer

Grand Theft GPU is a parody. It is not affiliated with, endorsed by, or sponsored by Rockstar
Games or Take-Two Interactive. All third-party trademarks belong to their owners.
