#!/usr/bin/env node
// Download the pinned game asset set into public/assets/gt-gpu.
//
// Assets are not stored in git. They live in the Hugging Face dataset recorded in
// tools/catalog.json (dataset + revision), which makes every checkout reproducible.
//
// Usage:
//   node tools/fetch-assets.mjs           # download (no-op if already present)
//   node tools/fetch-assets.mjs --check   # report presence without downloading
//   node tools/fetch-assets.mjs --force   # download even if the directory looks populated

import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = path.join(ROOT, 'public/assets/gt-gpu');
const catalog = JSON.parse(readFileSync(path.join(ROOT, 'tools/catalog.json'), 'utf8'));
const { dataset, revision } = catalog;
const args = new Set(process.argv.slice(2));

function looksFetched() {
  // The city data is the asset every boot needs; its presence means a fetch completed.
  return existsSync(path.join(TARGET, 'sf-city/streets.json'));
}

console.log(`dataset:  ${dataset}`);
console.log(`revision: ${revision}`);
console.log(`target:   ${path.relative(ROOT, TARGET)}`);

if (args.has('--check')) {
  if (looksFetched()) {
    console.log('status:   present');
    process.exit(0);
  }
  console.log('status:   missing — run `npm run assets:fetch`');
  process.exit(1);
}

if (looksFetched() && !args.has('--force')) {
  console.log('status:   already present (use --force to re-download)');
  process.exit(0);
}

const download = (cmd) =>
  spawnSync(cmd, ['download', dataset, '--repo-type', 'dataset', '--revision', revision, '--local-dir', TARGET], {
    cwd: ROOT,
    stdio: 'inherit',
  });

const has = (cmd) => spawnSync(cmd, ['--version'], { stdio: 'ignore' }).status === 0;

if (has('hf')) {
  const r = download('hf');
  process.exit(r.status ?? 1);
} else if (has('huggingface-cli')) {
  const r = download('huggingface-cli');
  process.exit(r.status ?? 1);
}

console.error('\nThe Hugging Face CLI is required. Install it, then re-run:\n');
console.error('  python3 -m pip install -U "huggingface_hub[cli]"\n  npm run assets:fetch\n');
process.exit(1);
