# Deploying

This is a static Vite build plus a 732 MB asset set. A deployment has two parts: the small
`dist/` bundle and the assets from the pinned Hugging Face dataset. Keep them separate so a
redeploy does not re-upload the asset set.

## What CI already does

`.github/workflows/ci.yml` runs on every push and PR:

1. `static` — unit tests, lint, typecheck, format check, production build.
2. `invariants` — `tools/check` with the asset cache restored.
3. `smoke` — headless Chrome boots the build and the in-browser self-test passes.

The smoke step fails when the loading card is still up after `SMOKE_BOOT_BUDGET_MS` (default
90 s), measured from navigation. It also honours `SMOKE_NO_BUILD`, `SMOKE_URL`, `SMOKE_POSES`
and `SMOKE_UPDATE_BASELINE`; see the header of `tools/smoke.mjs`.

Enable branch protection on `main` and require these three checks before merge.

## Build once

```bash
npm ci
npm run assets:fetch          # local only; CI restores the cache instead
VITE_ASSET_BASE=https://cdn.example.com/gt-gpu/ npm run build
```

`VITE_ASSET_BASE` changes the runtime asset root (`core/config.js`). It must end with `/`.
Without it the build expects `/assets/gt-gpu/` next to `index.html`.

`base` in `vite.config.js` is separate: set `VITE_BASE=/repo-name/` when hosting the bundle
under a subpath (for example GitHub Pages). The two can be combined.

## Hosting options

All three give a preview URL per pull request and a production URL for `main`.

### Vercel

- Import the repository; framework preset **Vite**.
- Build command `npm run build`, output `dist`.
- Set `VITE_ASSET_BASE` in Project → Settings → Environment Variables.
- Preview deployments are automatic for PRs.

### Netlify

- `netlify.toml`:
  ```toml
  [build]
    command = "npm run build"
    publish = "dist"
  ```
- Set `VITE_ASSET_BASE` in Site settings → Environment variables.

### Cloudflare Pages

- Build command `npm run build`, output directory `dist`.
- Set `VITE_ASSET_BASE` in Settings → Environment variables.
- Pages serves 25 MB per file by default; the largest asset files are under that, but verify
  before choosing it.

### GitHub Pages

`.github/workflows/pages.yml` publishes a playable build on every push to `main`. Set
Settings → Pages → Source to "GitHub Actions" once.

- Base path: `VITE_BASE=/<repo>/`.
- Assets: served from the pinned dataset on the Hugging Face CDN via `VITE_ASSET_BASE`
  (`https://huggingface.co/datasets/<dataset>/resolve/<revision>/`). The 732 MB set never touches
  the 1 GB Pages limit.
- Only the `pages` asset tier is fetched onto the origin: the HUD font faces and the loading
  poster, which CSS/HTML reference by path
  (`npm run assets:fetch -- --tier pages`).
- **No play data is collected on Pages.** The Space's instrumentation is a server-side logger
  injected by `space/session.py`; this workflow builds the same game as a plain static site and
  fails the job if any `/api/events`, `/api/frame` or `/api/heartbeat` string reaches `dist`.

## Serving the assets

The asset files are GLB, textures, audio and JSON fetched at runtime, so the host must send
permissive CORS headers (`Access-Control-Allow-Origin: *`) and correct content types. A bucket
(Cloudflare R2, S3, Backblaze) behind a CDN is the cheapest option; copy the output of
`npm run assets:fetch` (`public/assets/gt-gpu/`) to the bucket root and point
`VITE_ASSET_BASE` at it.

Keep the dataset revision in `tools/catalog.json` as the source of truth. When it changes,
update the revision, re-fetch, regenerate `ATTRIBUTION.md`, and re-upload.

## Release checklist

1. `npm run verify` and `npm run smoke` green on `main`.
2. `npm run attribution` produces no unexpected diff, and the screenshot baseline passes (or
   was intentionally regenerated).
3. Tag the release (`v0.x.y`) and update `CHANGELOG.md`.
4. Deploy `main`; open the preview and play: spawn, drive, enter/exit, pause, night.
5. Check the browser console for page errors and `SELFTEST FAIL`.

## Secrets

Do not commit host tokens. Use the platform's environment/secret store. The CI workflow needs
no secrets today; deploy workflows should read a token from GitHub Actions secrets.
