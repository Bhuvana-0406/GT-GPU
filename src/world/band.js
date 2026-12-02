// The street band (pure: no three.js, no physics, so tools/check and tools/band-audit.mjs can rebuild it in Node).
// One layout for everything that lines a street, derived from the RoadNet carriageway (half-width, lane poses,
// rowClearance) and the WALK_W sidewalk band beyond it. Lane paint, the kerb, street furniture, walk lines and
// spawn / mission spots all take their offsets from here instead of each keeping its own `half + N`.
import { WALK_W } from './roadnet.js';

/**
 * Depths into the sidewalk band, metres out from the carriageway edge (the kerb line, rowClearance 0):
 *   edgeLine   the white edge line, on the carriageway just inside the kerb
 *   furniture  the kerbside furniture zone: lamps, meters, hydrants, signals, street trees, news boxes, racks, scooters
 *   wide       deep furniture whose back still sits in the furniture zone (bus shelters, food carts)
 *   walk       the clear walking line people use (kerbside walk lines, the player's spawn, people set down)
 *   frontage   the strip along the back of the slab: benches, planters, trash cans, things left against shop fronts
 */
export const ZONE = { edgeLine: -0.35, furniture: 0.8, wide: 1.4, walk: 1.9, frontage: WALK_W - 0.55 };

/**
 * Lane paint for one street, as offsets to the right of its from -> to direction: the centre double yellow on a
 * two-way street and a white dashed divider halfway between every pair of neighbouring lanes, at the lane centres
 * RoadNet.lanePose drives (laneOffset), so no divider is painted where traffic runs (the old paint used its own
 * 3.3 m lane width against laneOffset's 3.0 m one and its kerbside clamp: 243 dividers lay under the cars).
 */
export function laneLines(net, e) {
  const out = [];
  if (!e.oneway) {
    out.push({ off: -0.12, w: 0.11, yellow: true, dash: false, kind: 'centre' }, { off: 0.12, w: 0.11, yellow: true, dash: false, kind: 'centre' });
    const per = net.lanesFor(e, 1);
    for (let k = 0; k < per - 1; k++) {
      const m = (net.laneOffset(e, 1, k) + net.laneOffset(e, 1, k + 1)) / 2;
      out.push({ off: m, w: 0.12, dash: true, kind: 'lane' }, { off: -m, w: 0.12, dash: true, kind: 'lane' });
    }
  } else {
    for (let k = 0; k < e.lanes - 1; k++) {
      const a = net.laneOffset(e, 1, k), b = net.laneOffset(e, 1, k + 1);
      if (b - a > 0.5) out.push({ off: (a + b) / 2, w: 0.12, dash: true, kind: 'lane' });
    }
  }
  return out;
}
