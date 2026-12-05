// Boot prefetch: starts the downloads boot/game.js's startup chain will ask for, so they overlap with the CPU-bound phases
// (city parse, street mesh, prop bakes) instead of each phase waiting on its own fetch in turn. assets.js caches the
// promise per URL, so the real load call later gets this same download. Fire-and-forget: nothing here is awaited,
// and a failed prefetch is swallowed (the real load call surfaces the error where it is handled today).
// Only assets every startup loads: not the random traffic kinds (traffic.js KINDS), not the crowd bodies (they load
// after the loading screen, systems/peds.js, and would only take bandwidth from the critical path), not audio (the
// radio is opt-in, its tracks 5-9 MB). Textures (loadTex) start loading when first used and never block the chain.
import { loadGLTF, loadJSON } from './assets.js';
import { TREE_GLB } from '../world/props.js';
import { MODELS as PACK } from '../world/packprops.js';
import { MODELS as MICRO } from '../world/micromobility.js';
import { CAR_MODELS } from '../render/vehicleModel.js';
import { CAST } from '../systems/missions.js';

const quiet = (p) => { p.catch(() => {}); };
const body = (id) => `rocketbox-avatars/objects/${id}/${id}.glb`;
const motion = (name) => `rocketbox-motions/objects/${name}/${name}.glb`;

/**
 * Every file boot/game.js's startup chain requests, grouped by when the chain needs it.
 *
 * `city` is awaited before physics init; `rest` starts once the city GLB settles. This is the
 * single source of truth for the `boot` asset tier (tools/asset-tiers.json): tools/fetch-assets.mjs
 * downloads exactly these files, and test/unit/assetTiers.test.js fails if the two drift apart.
 *
 * @returns {{ city: string[], rest: string[] }} paths relative to the asset root
 */
export function bootAssetUrls() {
  const cast = ['vc', 'anon', 'hype', 'recruiter'].map((k) => CAST[k]); // missions.init (doomer comes later)
  return {
    city: ['sf-city/sf-city.glb', 'sf-city/buildings.json', 'sf-city/streets.json', 'sf-city/paths.json'],
    rest: [
      ...Object.values(TREE_GLB), // buildProps
      ...Object.values(PACK).map(([name]) => `usdcraft-props/${name}.glb`), // buildProps -> bakeStreetFurniture
      ...Object.values(MICRO).map((d) => d.url), // buildMicromobility
      body('male-adult-06'), motion('m-idle-neutral-01'), // Founder.create (entities/founder.js)
      'quaternius-animations/universal-animation-library-1.glb', // retargetFor, every avatar's locomotion (6.4 MB)
      CAR_MODELS.muscle.url, // the founder's parked car (boot/game.js)
      'vehicles-external/sf-cable-car/sf-cable-car.glb', // buildCableCar
      ...cast.flatMap((c) => [body(c.avatar), motion(c.idle)]), // missions.init NPCs
      'gpu/graphics-card-light.glb', 'usdcraft-props/pallet.glb', // missions.init dock GPU on its pallet (npc.js Loot)
    ],
  };
}

export function prefetchBoot() {
  const { city, rest } = bootAssetUrls();
  // first tier, before physics init: the city (8.6 MB) and its data, which buildCity awaits first
  const cityLoad = loadGLTF(city[0]);
  for (const p of city.slice(1)) quiet(loadJSON(p));
  // the rest once the city GLB is in (or failed), so on a slow link it doesn't share bandwidth with the one download
  // everything waits on; listed in the order the chain needs them
  const restLoad = () => {
    for (const u of rest) quiet(loadGLTF(u));
  };
  cityLoad.then(restLoad, restLoad);
}
