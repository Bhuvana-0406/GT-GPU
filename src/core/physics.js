// Rapier world, fixed-step accumulator and query helpers.
import RAPIER from '@dimforge/rapier3d-compat';

// WALK = raised sidewalk tops (people, and car wheels: a car that ends up on the pavement rides on it).
// CURB = hard car-only kerb lips in front of every sidewalk edge, so a car on the carriageway can never reach the
// 0.15 m slab face its suspension could climb.
export const G = { STATIC: 1, BOUNDARY: 2, CAR: 4, PED: 8, PLAYER: 16, PROP: 32, WALK: 64, CURB: 128 };
export const groups = (member, filter) => ((member & 0xffff) << 16) | (filter & 0xffff);
export const ALL = 0xffff;

export const phys = {
  R: null, world: null, acc: 0, step: 1 / 60, alpha: 0, ray: null, staticHandles: new Set(),
  onContactBoundary: null,
  // Kerbs are one-way, like real ones: a car-only CURB lip stops a car driving up from the carriageway, but a car
  // already on the pavement (knocked there in a crash) drives back off it. Lip colliders carry the contact-filter
  // hook; vehicles put their body handle in curbIgnore while their centre is beyond the kerb line.
  curbHandles: new Set(), curbIgnore: new Set(), hooks: null,
  // collider handle -> the game object that owns it (pedestrians), so a contact can be turned into a shove
  owner: new Map(),
};

export async function initPhysics() {
  await RAPIER.init();
  phys.R = RAPIER;
  phys.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  phys.world.timestep = phys.step;
  phys.ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  phys.events = new RAPIER.EventQueue(true);
  phys.hooks = {
    filterContactPair(c1, c2, b1, b2) {
      // only lip pairs get here (the lips are the only colliders with the hook flag)
      const car = phys.curbHandles.has(c1) ? b2 : phys.curbHandles.has(c2) ? b1 : null;
      return car !== null && phys.curbIgnore.has(car) ? null : RAPIER.SolverFlags.COMPUTE_IMPULSE;
    },
    filterIntersectionPair() { return true; },
  };
  return phys;
}

export function addTrimesh(positions, indices, group = G.STATIC, friction = 0.9, filter = ALL) {
  const R = phys.R;
  const desc = R.ColliderDesc.trimesh(positions, indices)
    .setFriction(friction)
    .setCollisionGroups(groups(group, filter));
  const c = phys.world.createCollider(desc);
  phys.staticHandles.add(c.handle);
  return c;
}

// Ray down onto terrain/roads (STATIC) and raised sidewalks (WALK). Returns y or null.
const GROUND_FILTER = groups(ALL, G.STATIC | G.WALK);
export function groundY(x, z, fromY = 400, maxToi = 800) {
  const r = phys.ray;
  r.origin.x = x; r.origin.y = fromY; r.origin.z = z;
  r.dir.x = 0; r.dir.y = -1; r.dir.z = 0;
  const hit = phys.world.castRay(r, maxToi, true, undefined, GROUND_FILTER);
  if (!hit) return null;
  return fromY - hit.timeOfImpact;
}

// Generic ray (against filter group mask). Returns toi or -1.
export function rayToi(ox, oy, oz, dx, dy, dz, max, filterMask = G.STATIC, exclude) {
  const r = phys.ray;
  r.origin.x = ox; r.origin.y = oy; r.origin.z = oz;
  r.dir.x = dx; r.dir.y = dy; r.dir.z = dz;
  const hit = phys.world.castRay(r, max, true, undefined, groups(ALL, filterMask), exclude);
  return hit ? hit.timeOfImpact : -1;
}

// Advance physics in fixed steps; calls preStep(dt) before every step.
export function stepPhysics(dt, preStep, postStep) {
  phys.acc += Math.min(dt, 0.05);
  let n = 0;
  while (phys.acc >= phys.step && n < 4) {
    preStep && preStep(phys.step);
    phys.world.step(phys.events, phys.hooks);
    postStep && postStep(phys.step);
    phys.acc -= phys.step;
    n++;
  }
  if (n === 4) phys.acc = 0;
  phys.alpha = phys.acc / phys.step;
  return n;
}
