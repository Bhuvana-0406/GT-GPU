# Asset Guide

Everything third-party — models, textures, audio, fonts, map data — is tracked by
`tools/catalog.json` and downloaded from a pinned Hugging Face dataset. **No asset binaries are
committed to git.**

## Where assets live

| Thing             | Location                                              |
| ----------------- | ----------------------------------------------------- |
| Catalog metadata  | `tools/catalog.json` (committed)                      |
| Downloaded files  | `public/assets/gt-gpu/` (gitignored)                  |
| Map data          | `public/assets/gt-gpu/sf-city/` (part of the dataset) |
| Generated navmesh | `public/assets/nav/ped-navmesh.json` (committed)      |
| Attribution       | `ATTRIBUTION.md` (generated)                          |

The catalog records the dataset and revision:

```json
{
  "dataset": "harpreetsahota/grand-theft-gpu-assets",
  "revision": "2cb6388a…",
  "url_prefix": "/assets/gt-gpu",
  "version": 2,
  "assets": [ … ]
}
```

`npm run assets:fetch` downloads that exact revision. To move to a new dataset revision, update
`revision` (and `version`) in the catalog, fetch, and run `npm run check`.

## Catalog entry fields

| Field                                                 | Meaning                                                       |
| ----------------------------------------------------- | ------------------------------------------------------------- |
| `id`                                                  | Stable identifier; used by code and attribution               |
| `name`                                                | Human name shown in tooling                                   |
| `category`, `kind`, `tags`                            | Search/classification (`model`, `audio`, `texture`, `pbr`, …) |
| `license`                                             | SPDX-style license (required)                                 |
| `source`, `source_url`                                | Creator and upstream page (required, for credit)              |
| `url`, `maps`                                         | Runtime paths under `/assets/gt-gpu/`                         |
| `bytes`, `triangles`, `animations`, `joints`, `parts` | Metadata used by tooling and audits                           |
| `seeded`                                              | Present in the original seed bundle; informational            |

## Accepted licenses

CC0-1.0, MIT, Apache-2.0, CC-BY-3.0, CC-BY-4.0, OFL-1.1, ODbL-1.0.

Not accepted: non-commercial, no-derivatives, or unclear licensing. When a credit is required,
`source` and `source_url` must name the creator and the work.

The generated `ATTRIBUTION.md` groups assets by license and source. Regenerate it with:

```bash
npm run attribution
```

## Adding an asset

1. **Confirm the license.** It must be on the accepted list and permit redistribution and
   derivative work in a game.
2. **Prepare the file.** GLB for models (Y-up, metres), OGG/WAV/MP3 for audio, JPG/PNG for
   textures. Keep models game-ready: reasonable triangle count, one material where possible,
   no embedded high-resolution textures you do not need.
3. **Upload it** to the `grand-theft-gpu-assets` Hugging Face dataset (or ask a maintainer to).
   Record the revision you used.
4. **Add a catalog entry** with `id`, `name`, `license`, `source`, `source_url`, `url` (and
   `maps` for PBR sets) plus useful metadata.
5. **Fetch and verify:**
   ```bash
   npm run assets:fetch
   npm run check
   npm run attribution
   ```
6. **Reference it from code** using the catalog URL. `npm run check` fails if a literal asset
   path in `src/` does not exist.

## Textures and materials

The game converts loaded PBR materials to toon shading at runtime (`src/core/toon.js`). Ship
the standard PBR maps (color, normal, roughness, metalness, AO) and let the converter handle
the look. Texture memory is measured by the self-test: the spawn view must stay at or under
**60 asset textures**.

## Models

- Use GLB with meshopt compression where possible; `core/assets.js` installs the meshopt
  decoder.
- Quantized geometry is de-quantized with `floatGeometry` (`utils/math.js`).
- `core/decimate.js` is available for runtime decimation when a source model is too heavy.
- Vehicles, props and pedestrians are batched/instanced and streamed; keep draw-call cost in
  mind. The budget is **≤300 draw calls and ≤750 k triangles** in the spawn view.

## Audio and fonts

- Audio is decoded through the Web Audio API (`systems/audio.js`), and music stations are
  credited in the audio system; add new credits to the catalog so `ATTRIBUTION.md` stays
  complete.
- Google Fonts are OFL-1.1; keep the license file and do not rename reserved font names.

## Map data (ODbL)

The `sf-city` dataset is derived from OpenStreetMap (ODbL 1.0) and USGS 3DEP elevation. If you
redistribute the derived map or a game build, keep the attribution and share-alike terms in
`ATTRIBUTION.md` and the `sf-city/LICENSE-ODbL.txt` file. Changes to the map build pipeline
should be reproducible from the committed scripts and source data metadata.
