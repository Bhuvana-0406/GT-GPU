// Runtime configuration and backwards-compatible content exports.
//
// Content lives in src/content/; it is re-exported here so existing imports keep working while
// those call sites migrate. This module has no browser side effects, so it can be imported by
// Node tests.
export { PAL, VICTORIAN, DOWNTOWN, TOWER } from '../content/palette.js';
export { TUNE } from '../content/tuning.js';

/**
 * Parse runtime flags from a URL query string.
 * @param {string} [search] Query string, with or without the leading `?`.
 * @returns {{ testMode: boolean }} Runtime flags.
 */
export function createConfig(search = '') {
  return { testMode: new URLSearchParams(search).get('test') === '1' };
}

// Test mode remains a module-level constant for the existing call sites. New code should take
// the flags it needs as a dependency instead of reading the URL again.
const defaultSearch = typeof location !== 'undefined' ? location.search : '';
export const TEST_MODE = createConfig(defaultSearch).testMode;

// Asset origin. `VITE_ASSET_BASE` lets a deployment serve the 732 MB asset set from a CDN or a
// sibling path instead of next to index.html. Node imports fall back to the default.
export const ASSET = import.meta.env?.VITE_ASSET_BASE ?? '/assets/gt-gpu/';
