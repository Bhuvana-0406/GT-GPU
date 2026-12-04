# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project aims to use
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Unit tests for `utils/math`, `utils/heap` and `utils/events` (`npm test`).
- Headless boot smoke test (`npm run smoke`): production build, Chrome, in-browser self-test
  and performance budgets.
- CI workflow with static, invariant and smoke jobs, including pinned asset caching.
- Reproducible asset bootstrap (`npm run assets:fetch`, `assets:check`).
- Generated `ATTRIBUTION.md` from the asset catalog (`npm run attribution`).
- `vite.config.js` with an env-configurable `base`.
- Project documentation: README, CONTRIBUTING, ARCHITECTURE, ASSET_GUIDE, ROADMAP,
  CODE_OF_CONDUCT, SECURITY, LICENSE (MIT), issue and pull-request templates.
- `docs/REFACTOR_PLAN.md`: phased plan from working prototype to community project.

### Changed

- Agent build logs moved to `docs/history/`.
- `.gitignore` covers `.DS_Store`, local agent worktrees and test artifacts.

## [0.1.0] — baseline

The playable vertical slice as it stood before the community refactor
(tag `baseline-pre-refactor-2026-12-04`): San Silicon map, founder, driving, micromobility,
pedestrians, traffic, missions, heat, audio and the developer harness.
