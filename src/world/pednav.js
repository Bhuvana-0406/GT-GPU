// City-wide pedestrian NavMesh (Yuka) from public/assets/nav/ped-navmesh.json, which tools/navmesh.mjs generates
// from streets.json + paths.json + buildings.json (sidewalks, plazas and crossings; off carriageways and building
// footprints). Pure data, no rendering: testable in Node.
//
// Yuka's own NavMesh.fromPolygons pairs edges with an O(n^2) scan and merges / indexes regions with indexOf and
// splice, which would hang the browser on 80,000 regions. So the half-edge structure, portal twins, navigation
// graph and spatial index are built here with hash maps, and Yuka's findPath (A* over regions + funnel) runs on
// the result unchanged. The mesh is flat (y = 0): paths are 2D; walkers keep their own ground height.
import { NavMesh, Polygon, Vector3, NavNode, NavEdge, CellSpacePartitioning } from 'yuka';

class PedNavMesh extends NavMesh {
  // Yuka looks regions up with regions.indexOf (O(n) per call); each region carries its index instead
  getNodeIndex(region) { return region.ni; }
}

/**
 * Builds the Yuka NavMesh from the generated rectangles.
 *
 * Each rectangle becomes one convex region. A rectangle's sides also carry the corners of its neighbours that lie
 * on them (T-junctions), so two neighbours always share exactly one whole edge: that edge is their portal, and the
 * funnel can use all of it.
 *
 * Args:
 *   data: parsed ped-navmesh.json ({ cell, x0, z0, rects: flat [i, j, w, h, ...] in cells }).
 *
 * Returns:
 *   PedNavMesh with regions, navigation graph and spatial index ready for findPath.
 */
export function buildPedNavMesh(data) {
  const { cell, x0, z0, rects } = data;
  const n = rects.length / 4;
  // corners of every rectangle, grouped by the grid line they sit on (vertical lines by i, horizontal by j)
  const vLines = new Map(), hLines = new Map();
  const add = (m, k, v) => { let a = m.get(k); if (!a) m.set(k, (a = [])); a.push(v); };
  for (let r = 0; r < n; r++) {
    const i = rects[r * 4], j = rects[r * 4 + 1], w = rects[r * 4 + 2], h = rects[r * 4 + 3];
    for (const [a, b] of [[i, j], [i, j + h], [i + w, j], [i + w, j + h]]) { add(vLines, a, b); add(hLines, b, a); }
  }
  for (const m of [vLines, hLines]) for (const [k, a] of m) m.set(k, [...new Set(a)].sort((p, q) => p - q));
  // values of sorted `a` strictly between lo and hi (binary search for the start)
  const between = (a, lo, hi) => {
    let L = 0, H = a.length;
    while (L < H) { const M = (L + H) >> 1; if (a[M] <= lo) L = M + 1; else H = M; }
    const out = [];
    for (let k = L; k < a.length && a[k] < hi; k++) out.push(a[k]);
    return out;
  };
  const verts = new Map(); // grid point key -> shared Vector3
  const vkey = (i, j) => i * 100003 + j;
  const vert = (i, j) => { const k = vkey(i, j); let v = verts.get(k); if (!v) { v = new Vector3(x0 + i * cell, 0, z0 + j * cell); v.k = k; verts.set(k, v); } return v; };

  const nav = new PedNavMesh();
  const regions = nav.regions;
  const open = new Map(); // 'tail>head' -> half-edge still waiting for its twin
  for (let r = 0; r < n; r++) {
    const i = rects[r * 4], j = rects[r * 4 + 1], w = rects[r * 4 + 2], h = rects[r * 4 + 3];
    // contour in Yuka's winding for x/z ("convex" = leftOn for every corner): (i,j) -> (i,j+h) -> (i+w,j+h) -> (i+w,j)
    const pts = [vert(i, j)];
    for (const b of between(vLines.get(i), j, j + h)) pts.push(vert(i, b));
    pts.push(vert(i, j + h));
    for (const a of between(hLines.get(j + h), i, i + w)) pts.push(vert(a, j + h));
    pts.push(vert(i + w, j + h));
    for (const b of between(vLines.get(i + w), j, j + h).reverse()) pts.push(vert(i + w, b));
    pts.push(vert(i + w, j));
    for (const a of between(hLines.get(j), i, i + w).reverse()) pts.push(vert(a, j));
    const poly = new Polygon().fromContour(pts);
    // the first three contour points can be collinear (T-junction vertices): set the plane directly, flat at y = 0
    poly.plane.normal.set(0, 1, 0); poly.plane.constant = 0;
    poly.ni = r;
    poly.computeCentroid();
    regions.push(poly);
    let e = poly.edge;
    do {
      const tail = e.prev.vertex.k, head = e.vertex.k;
      const twin = open.get(`${head}>${tail}`);
      if (twin) { e.linkOpponent(twin); open.delete(`${head}>${tail}`); } else open.set(`${tail}>${head}`, e);
      e = e.next;
    } while (e !== poly.edge);
  }
  // border edges (no twin) for Yuka's clampMovement
  for (const e of open.values()) nav._borderEdges.push(e);

  // navigation graph: one node per region at its centroid, an edge per shared portal, cost = centroid distance
  const graph = nav.graph;
  for (const poly of regions) graph.addNode(new NavNode(poly.ni, poly.centroid));
  for (const poly of regions) {
    let e = poly.edge;
    do {
      if (e.twin) graph.addEdge(new NavEdge(poly.ni, e.twin.polygon.ni, poly.centroid.distanceTo(e.twin.polygon.centroid)));
      e = e.next;
    } while (e !== poly.edge);
  }

  // spatial index (20 m cells, centred on the origin as Yuka's CellSpacePartitioning is), filled from each
  // region's bounds directly: Yuka's addPolygon tests every region against every cell
  const xMax = Math.max(Math.abs(x0), Math.abs(x0 + data.nx * cell)) + 1, zMax = Math.max(Math.abs(z0), Math.abs(z0 + data.nz * cell)) + 1;
  const W = 2 * xMax, D = 2 * zMax, cx = Math.ceil(W / 20), cz = Math.ceil(D / 20);
  const index = new CellSpacePartitioning(W, 10, D, cx, 1, cz);
  const ci = (x, size, count) => Math.min(count - 1, Math.max(0, Math.floor((count * (x + size / 2)) / size)));
  for (let r = 0; r < n; r++) {
    const i = rects[r * 4], j = rects[r * 4 + 1], w = rects[r * 4 + 2], h = rects[r * 4 + 3];
    const a0 = ci(x0 + i * cell, W, cx), a1 = ci(x0 + (i + w) * cell, W, cx), b0 = ci(z0 + j * cell, D, cz), b1 = ci(z0 + (j + h) * cell, D, cz);
    for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) index.cells[a * cz + b].add(regions[r]);
  }
  nav.spatialIndex = index;
  return nav;
}

/**
 * Shortest walking path on the mesh between two points (y ignored), as [{x, z}, ...], or null when either end is
 * off the mesh or the two are not connected.
 */
export function findPedPath(nav, ax, az, bx, bz) {
  const from = new Vector3(ax, 0, az), to = new Vector3(bx, 0, bz);
  if (!nav.getRegionForPoint(from, 0.01) || !nav.getRegionForPoint(to, 0.01)) return null;
  const p = nav.findPath(from, to);
  return p.length >= 2 ? p.map((v) => ({ x: v.x, z: v.z })) : null;
}

/** The mesh region containing (x, z), or null. */
export function pedRegionAt(nav, x, z) { return nav.getRegionForPoint(new Vector3(x, 0, z), 0.01); }
