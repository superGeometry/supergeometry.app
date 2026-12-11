// Sketch regions → exact OpenCascade geometry (worker only).

import {
  addHolesInFace,
  assembleWire,
  Edge,
  getOC,
  makeBSplineApproximation,
  makeCircle,
  makeEllipse,
  makeFace,
  type Face,
  type Wire,
} from "replicad";
import type { PlaneDef, SketchEntity, Vec2, Vec3 } from "../doc/types";
import { toWorld } from "../geom";
import { entityPolylines, entityPrims, evalPrim, isClosedPrim, SPLINE_PER_SPAN, splineHeightSamples, splineSpanAt, splineSpans, type Prim } from "../sketch/curves";
import { arrangement, resolveRegion, resolveRegions, type Arrangement, type Loop, type LoopRef, type Piece, type Region, type RegionRef } from "../sketch/regions";

/**
 * Faces for the referenced regions of a sketch: regions that share a stretch of outline are one face - their
 * outline together, the stretches between them gone - and each such face has its holes.
 *
 * It was a face a region, each made a solid, the solids joined. Where two of the sketch's curves pass a hair from
 * each other (a circle that all but touches a line) that join lost parts without a word: a ring and what lay under
 * it were not in the body. Joined here, flat, by which
 * stretches of curve two picked regions share, there is nothing for the kernel to join.
 */
export function regionFaces(entities: SketchEntity[], plane: PlaneDef, refs: RegionRef[]): Face[] {
  const arr = arrangement(entities);
  // (A shape now in pieces - a new outline across it - is all its pieces: see resolveRegions.)
  const regions = refs.flatMap((ref) => {
    const r = resolveRegions(arr, ref);
    if (!r.length) throw new Error("A profile it used no longer exists in its sketch");
    return r;
  });
  return outlinesOf(arr, [...new Set(regions)]).map(({ outer, holes }) => {
    const face = makeFace(loopWire(arr, outer, plane));
    // addHolesInFace orients hole wires correctly (makeFace's holes arg does not).
    return holes.length ? addHolesInFace(face, holes.map((h) => loopWire(arr, h, plane))) : face;
  });
}

/**
 * The outlines of some regions taken together: every stretch of curve that only one of them has (one that two of
 * them have, each from its own side, is inside the whole), followed round into rings - those that go round the
 * regions' way are outlines, the others holes, each in the smallest outline that holds it.
 *
 * Where rings touch at a point (a circle touching a line), the way on is the sharpest turn to the right: each ring
 * stays simple, a hole that touches its outline is still a ring of its own. (A single region whose hole touched
 * its outline was one ring that met itself, and no wire could be made of it.)
 */
function outlinesOf(arr: Arrangement, regions: Region[]): { outer: Loop; holes: Loop[] }[] {
  const key = (r: LoopRef) => `${r.piece}:${r.reversed ? 1 : 0}`;
  const have = new Map<string, LoopRef>();
  for (const region of regions)
    for (const loop of [region.outer, ...region.holes])
      for (const ref of loop.pieces) {
        const other = `${ref.piece}:${ref.reversed ? 0 : 1}`;
        if (have.has(other)) have.delete(other);
        else have.set(key(ref), ref);
      }
  const from = (r: LoopRef) => (r.reversed ? arr.pieces[r.piece].n1 : arr.pieces[r.piece].n0);
  const to = (r: LoopRef) => (r.reversed ? arr.pieces[r.piece].n0 : arr.pieces[r.piece].n1);
  const polyOf = (r: LoopRef): Vec2[] => (r.reversed ? [...arr.pieces[r.piece].poly].reverse() : arr.pieces[r.piece].poly);
  const leaving = new Map<number, LoopRef[]>();
  for (const ref of have.values()) {
    const list = leaving.get(from(ref));
    if (list) list.push(ref);
    else leaving.set(from(ref), [ref]);
  }
  const used = new Set<string>();
  const rings: Loop[] = [];
  for (const first of have.values()) {
    if (used.has(key(first))) continue;
    const pieces: LoopRef[] = [];
    let cur = first;
    for (let guard = 0; guard <= have.size; guard++) {
      used.add(key(cur));
      pieces.push(cur);
      const here = polyOf(cur);
      const inDir: Vec2 = [here[here.length - 1][0] - here[here.length - 2][0], here[here.length - 1][1] - here[here.length - 2][1]];
      // The ways on from here (the ring's own first stretch among them: back to it, the ring is closed).
      const ways = (leaving.get(to(cur)) ?? []).filter((r) => r === first || !used.has(key(r)));
      if (!ways.length) throw new Error("A profile's outline does not close - redraw that part of the sketch");
      let next = ways[0];
      let best = Infinity;
      for (const w of ways) {
        const q = polyOf(w);
        const outDir: Vec2 = [q[1][0] - q[0][0], q[1][1] - q[0][1]];
        const turn = Math.atan2(inDir[0] * outDir[1] - inDir[1] * outDir[0], inDir[0] * outDir[0] + inDir[1] * outDir[1]);
        if (turn < best) (best = turn), (next = w);
      }
      if (next === first) break;
      cur = next;
    }
    // A ring that comes back to a point it passed (two shapes that touch at a corner, two circles that touch) is two
    // rings there, each its own outline: as one ring it crossed itself, and no face could be made of it.
    const runs: LoopRef[][] = [];
    const stack: LoopRef[] = [];
    for (const r of pieces) {
      stack.push(r);
      const k = stack.findIndex((q) => from(q) === to(r));
      if (k >= 0) runs.push(stack.splice(k));
    }
    if (stack.length) runs.push(stack);
    for (const run of runs) {
      const poly: Vec2[] = [];
      for (const r of run) poly.push(...polyOf(r).slice(0, -1));
      rings.push({ pieces: run, poly });
    }
  }
  const area = (poly: Vec2[]) => {
    let s = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
    return s / 2;
  };
  const inside = (poly: Vec2[], q: Vec2) => {
    let hit = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i];
      const [xj, yj] = poly[j];
      if (yi > q[1] !== yj > q[1] && q[0] < ((xj - xi) * (q[1] - yi)) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  };
  // Which way round an outline goes: the way the regions' own do.
  const sign = Math.sign(area(regions[0]?.outer.poly ?? [])) || 1;
  const sized = rings.map((ring) => ({ ring, area: area(ring.poly) * sign }));
  const outers = sized.filter((x) => x.area > 0).map((x) => ({ outer: x.ring, holes: [] as Loop[], area: x.area }));
  for (const h of sized.filter((x) => x.area < 0)) {
    // (A point of the hole a little along its first stretch: not the corner it may share with its outline.)
    const p0 = h.ring.poly[0];
    const p1 = h.ring.poly[1] ?? p0;
    const probe: Vec2 = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
    const home = outers.filter((o) => inside(o.outer.poly, probe)).sort((x, y) => x.area - y.area)[0];
    if (home) home.holes.push(h.ring);
  }
  return outers;
}

/** Outer wire of a region (for sweeps/lofts that need a wire). */
export function regionWire(entities: SketchEntity[], plane: PlaneDef, ref: RegionRef): Wire {
  const arr = arrangement(entities);
  const r = resolveRegion(arr, ref);
  if (!r) throw new Error("A profile it used no longer exists in its sketch");
  return loopWire(arr, r.outer, plane);
}

/** The outlines of a region's holes (for sweeps that make the outer wire's body and cut these out). */
export function regionHoleWires(entities: SketchEntity[], plane: PlaneDef, ref: RegionRef): Wire[] {
  const arr = arrangement(entities);
  const r = resolveRegion(arr, ref);
  if (!r) throw new Error("A profile it used no longer exists in its sketch");
  return r.holes.map((h) => loopWire(arr, h, plane));
}

/** A wire along sketch entities (open or closed), used as a sweep path. */
export function entitiesWire(entities: SketchEntity[], ids: string[], plane: PlaneDef): Wire {
  const edges: Edge[] = [];
  for (const id of ids) {
    const e = entities.find((x) => x.id === id);
    if (!e) throw new Error("A path curve was deleted");
    // A spline with points off the plane: through space, as it is drawn.
    const high = splineHeightSamples(e);
    if (high) {
      const flat = entityPolylines(e)[0] ?? [];
      const pts = flat.map((q, i): Vec3 => {
        const at = toWorld(plane, q);
        const h = high[Math.min(i, high.length - 1)];
        return [at[0] + plane.normal[0] * h, at[1] + plane.normal[1] * h, at[2] + plane.normal[2] * h];
      });
      let run = 0;
      for (let i = 1; i < pts.length; i++) run += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
      if (pts.length >= 3 && run > 1e-9) {
        edges.push(makeBSplineApproximation(pts, { tolerance: Math.max(1e-6, run * 1e-6), degMax: 5, degMin: 3 }));
        continue;
      }
      // (A spline of two points: a straight line through space - it fell through to the flat curve, heights lost.)
      if (pts.length === 2 && run > 1e-9) {
        edges.push(lineEdge(pts[0], pts[1]));
        continue;
      }
    }
    // A curve whose points are all in one place has no length: a spline like that sent the kernel round for ever.
    {
      let run = 0;
      for (const pl of entityPolylines(e)) for (let i = 1; i < pl.length; i++) run += Math.hypot(pl[i][0] - pl[i - 1][0], pl[i][1] - pl[i - 1][1]);
      if (!(run > 1e-7)) throw new Error("A path curve has no length (its points are all in one place) - move one of its points");
    }
    for (const p of entityPrims(e)) {
      if (p.t === "line") edges.push(lineEdge(toWorld(plane, p.a), toWorld(plane, p.b)));
      else if (p.t === "circle" && isClosedPrim(p)) edges.push(makeCircle(p.r, toWorld(plane, p.c), plane.normal));
      else if (p.t === "circle") edges.push(arcEdge(w(plane, evalPrim(p, 0)), w(plane, evalPrim(p, 0.5)), w(plane, evalPrim(p, 1))));
      else edges.push(exactSpline(p, 0, 1, plane) ?? bspline(Array.from({ length: 65 }, (_, i) => evalPrim(p, i / 64)), plane));
    }
  }
  return pathOf(endToEnd(edges));
}

/** A path's curves as one wire - a gap in it said "Failed to build the wire, disconnected wire". */
export function pathOf(edges: Edge[]): Wire {
  try {
    return assembleWire(edges);
  } catch (e) {
    if (/disconnected/i.test(String((e as Error)?.message ?? e))) throw new Error(PATH_GAP);
    throw e;
  }
}

export const PATH_GAP = "The path's curves don't join end to end - tap a curve again to leave it out, or pick ones that meet";

/**
 * Path curves in the order they run, whatever order they were picked or drawn
 * in: a fillet's arc is added after the two lines it joins, and the wire was
 * built in list order - it stopped at the first gap, so a string swept over a
 * rounded saddle ended there (10 mm of a 650 mm path), with no error.
 */
export function endToEnd(edges: Edge[]): Edge[] {
  if (edges.length < 3) return edges;
  const ends = edges.map((e) => [e.startPoint.toTuple(), e.endPoint.toTuple()] as Vec3[]);
  const size = Math.max(1, ...ends.flat().map((q) => Math.hypot(q[0], q[1], q[2])));
  const tol = size * 1e-7;
  const same = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < tol;
  const touching = (q: Vec3, skip: number) => ends.some((pair, j) => j !== skip && pair.some((x) => same(x, q)));
  // Start at a loose end (an open path), else anywhere (a closed one).
  let first = ends.findIndex((pair, i) => pair.some((q) => !touching(q, i)));
  if (first < 0) first = 0;
  const order = [first];
  const used = new Set(order);
  let tip = touching(ends[first][1], first) ? ends[first][1] : ends[first][0];
  while (order.length < edges.length) {
    const next = ends.findIndex((pair, j) => !used.has(j) && pair.some((q) => same(q, tip)));
    if (next < 0) return edges; // not one chain: as it was
    order.push(next);
    used.add(next);
    tip = same(ends[next][0], tip) ? ends[next][1] : ends[next][0];
  }
  return order.map((i) => edges[i]);
}

function loopWire(arr: Arrangement, loop: Loop, plane: PlaneDef): Wire {
  // A loop that is a whole circle/ellipse on its own: use the exact closed curve.
  const prims = new Set(loop.pieces.map((r) => arr.pieces[r.piece].prim));
  if (prims.size === 1) {
    const p = arr.prims[[...prims][0]];
    if (p.t === "circle" && isClosedPrim(p)) return assembleWire([makeCircle(p.r, toWorld(plane, p.c), plane.normal)]);
    if (p.t === "ellipse" && isClosedPrim(p)) {
      const major = p.rx >= p.ry;
      const rot = p.rot + (major ? 0 : Math.PI / 2);
      const xDir = toWorld({ ...plane, origin: [0, 0, 0] }, [Math.cos(rot), Math.sin(rot)]);
      return assembleWire([makeEllipse(Math.max(p.rx, p.ry), Math.min(p.rx, p.ry), toWorld(plane, p.c), plane.normal, xDir)]);
    }
  }
  return assembleWire(
    roundRuns(arr, loop).map((run) =>
      run.length === 1
        ? pieceEdge(arr, arr.pieces[run[0].piece], plane)
        : arr.prims[arr.pieces[run[0].piece].prim].t === "line"
          ? lineEdge(w(plane, ends(arr, run[0])[0]), w(plane, ends(arr, run[run.length - 1])[1]))
          : circleOf(arr, run[0])
            ? arcThrough(arr, run, plane)
            : splineThrough(arr, run, plane),
    ),
  );
}

/** The circle a piece lies on (an arc or a circle of the sketch), if any. */
function circleOf(arr: Arrangement, r: LoopRef): { c: Vec2; r: number } | null {
  const p = arr.prims[arr.pieces[r.piece].prim];
  return p.t === "circle" ? { c: p.c, r: p.r } : null;
}

/** Where a piece of a loop starts and ends, the way the loop goes along it. */
function ends(arr: Arrangement, r: LoopRef): [Vec2, Vec2] {
  const poly = arr.pieces[r.piece].poly;
  return r.reversed ? [poly[poly.length - 1], poly[0]] : [poly[0], poly[poly.length - 1]];
}

/**
 * The loop's pieces in runs: pieces next to each other on the same circle
 * (one circle split by a line ending on it, or an arc drawn as two arcs) are
 * one run - one edge, so the side extruded from it is one round face. Each
 * piece its own edge left a line down the round side: later unions and
 * threads failed on it.
 */
function roundRuns(arr: Arrangement, loop: Loop): LoopRef[][] {
  const refs = loop.pieces;
  const n = refs.length;
  const size = Math.max(1, ...arr.prims.map((p) => (p.t === "circle" ? p.r : 0)));
  const same = (i: number, j: number) => {
    const a = circleOf(arr, refs[i]);
    const b = circleOf(arr, refs[j]);
    if (a && b) return Math.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1]) < size * 1e-9 && Math.abs(a.r - b.r) < size * 1e-9;
    const pi = arr.pieces[refs[i].piece];
    const pj = arr.pieces[refs[j].piece];
    // Straight on along one line (two shapes' sides end to end, the outline of both taken together): one edge, so
    // one flat side - not a line down the wall where one shape's side stopped and the next one's began.
    if (arr.prims[pi.prim].t === "line" && arr.prims[pj.prim].t === "line") {
      const [a0, a1] = ends(arr, refs[i]);
      const [b0, b1] = ends(arr, refs[j]);
      const u: Vec2 = [a1[0] - a0[0], a1[1] - a0[1]];
      const v: Vec2 = [b1[0] - b0[0], b1[1] - b0[1]];
      const lu = Math.hypot(u[0], u[1]);
      const lv = Math.hypot(v[0], v[1]);
      return lu > 0 && lv > 0 && Math.abs(u[0] * v[1] - u[1] * v[0]) < lu * lv * 1e-9 && u[0] * v[0] + u[1] * v[1] > 0;
    }
    // One spline, on from where the last piece of it stopped.
    if (pi.prim !== pj.prim || arr.prims[pi.prim].t !== "spline" || refs[i].reversed !== refs[j].reversed) return false;
    const gap = refs[i].reversed ? pi.t0 - pj.t1 : pj.t0 - pi.t1;
    return Math.abs(gap - Math.round(gap)) < 1e-9;
  };
  if (n < 2) return refs.map((r) => [r]);
  // Start where a run starts (not halfway round one).
  let s = 0;
  while (s < n && same((s + n - 1) % n, s)) s++;
  if (s === n) return [refs]; // the whole loop is one circle
  const runs: LoopRef[][] = [];
  for (let k = 0; k < n; k++) {
    const i = (s + k) % n;
    if (k > 0 && same((i + n - 1) % n, i)) runs[runs.length - 1].push(refs[i]);
    else runs.push([refs[i]]);
  }
  return runs;
}

/** One edge along a run of pieces of the same spline (its exact cubic spans). */
function splineThrough(arr: Arrangement, run: LoopRef[], plane: PlaneDef): Edge {
  const fwd = run[0].reversed ? [...run].reverse() : run;
  const first = arr.pieces[fwd[0].piece];
  const last = arr.pieces[fwd[fwd.length - 1].piece];
  const p = arr.prims[first.prim];
  let t1 = last.t1;
  while (t1 <= first.t0 + 1e-12) t1 += 1;
  const a = first.poly[0];
  const b = last.poly[last.poly.length - 1];
  const poly = fwd.flatMap((r, k) => (k ? arr.pieces[r.piece].poly.slice(1) : arr.pieces[r.piece].poly));
  return exactSpline(p, first.t0, t1, plane, a, b) ?? bspline(poly, plane);
}

/** One arc along a run of pieces on the same circle (a whole circle if it closes). */
function arcThrough(arr: Arrangement, run: LoopRef[], plane: PlaneDef): Edge {
  const pts: Vec2[] = [];
  for (const r of run) {
    const poly = arr.pieces[r.piece].poly;
    const seq = r.reversed ? [...poly].reverse() : poly;
    pts.push(...(pts.length ? seq.slice(1) : seq));
  }
  const a = pts[0];
  const b = pts[pts.length - 1];
  const c = circleOf(arr, run[0])!;
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) < c.r * 1e-9) return makeCircle(c.r, toWorld(plane, c.c), plane.normal);
  // Through the ends (shared with the neighbours) and the point halfway along.
  const lens = [0];
  for (let i = 1; i < pts.length; i++) lens.push(lens[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const half = lens[lens.length - 1] / 2;
  const i = Math.max(1, lens.findIndex((l) => l >= half));
  const t = (half - lens[i - 1]) / Math.max(1e-300, lens[i] - lens[i - 1]);
  const q: Vec2 = [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
  // Onto the circle (the polyline's chord sags inside it).
  const d = Math.hypot(q[0] - c.c[0], q[1] - c.c[1]) || 1;
  const m: Vec2 = [c.c[0] + ((q[0] - c.c[0]) * c.r) / d, c.c[1] + ((q[1] - c.c[1]) * c.r) / d];
  return arcEdge(w(plane, a), w(plane, m), w(plane, b));
}

function pieceEdge(arr: Arrangement, pc: Piece, plane: PlaneDef): Edge {
  const p = arr.prims[pc.prim];
  const a = pc.poly[0];
  const b = pc.poly[pc.poly.length - 1];
  switch (p.t) {
    case "line":
      return lineEdge(w(plane, a), w(plane, b));
    case "circle":
      // Through the (shared) end nodes, so neighbouring pieces meet exactly.
      return arcEdge(w(plane, a), w(plane, evalPrim(p, (pc.t0 + pc.t1) / 2)), w(plane, b));
    default:
      return exactSpline(p, pc.t0, pc.t1, plane, a, b) ?? bspline(pc.poly, plane);
  }
}

/**
 * The spline exactly as drawn, from parameter t0 to t1: each span of the
 * sketch spline is a cubic, so it becomes one Bezier piece of a C1 B-spline -
 * no fitting, so no ripples (in revolves and lofts especially).
 * `a`/`b` pin the ends onto the arrangement's nodes so neighbours meet.
 */
function exactSpline(p: Prim, t0: number, t1: number, plane: PlaneDef, a?: Vec2, b?: Vec2): Edge | null {
  if (p.t !== "spline" || !p.ctrl || approxOnly) return null;
  const spans = splineSpans(p.ctrl);
  const n = p.pts.length - 1;
  if (n !== spans * SPLINE_PER_SPAN) return null;
  // Closed pieces can run past the seam (t1 > 1).
  const f0 = t0 * spans;
  const f1 = t1 * spans;
  if (f1 - f0 < 1e-9) return null;
  // Span s (wrapping round a closed spline) at local parameter u.
  const spanAt = (s: number, u: number): Vec2 => splineSpanAt(p.ctrl!, ((s % spans) + spans) % spans, u);
  // Break at the span joints inside [f0, f1].
  const cuts = [f0];
  for (let k = Math.floor(f0) + 1; k < f1 - 1e-9; k++) if (k > f0 + 1e-9) cuts.push(k);
  cuts.push(f1);
  const poles: Vec2[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const [u0, u1] = [cuts[i], cuts[i + 1]];
    // A cubic through four of its own points is that cubic: solve for its Bezier.
    // (Sampled inside the span, so a joint isn't read from the next span's formula.)
    const s = Math.min(Math.floor(u0 + 1e-9), Math.ceil(u1 - 1e-9) - 1);
    const q = [0, 1 / 3, 2 / 3, 1].map((x) => spanAt(s, u0 + (u1 - u0) * x - s));
    const P0 = q[0];
    const P3 = q[3];
    const A: Vec2 = [27 * q[1][0] - 8 * P0[0] - P3[0], 27 * q[1][1] - 8 * P0[1] - P3[1]];
    const B: Vec2 = [27 * q[2][0] - P0[0] - 8 * P3[0], 27 * q[2][1] - P0[1] - 8 * P3[1]];
    const P1: Vec2 = [(2 * A[0] - B[0]) / 18, (2 * A[1] - B[1]) / 18];
    const P2: Vec2 = [(2 * B[0] - A[0]) / 18, (2 * B[1] - A[1]) / 18];
    if (i === 0) poles.push(P0);
    poles.push(P1, P2, P3);
  }
  if (a) poles[0] = a;
  if (b) poles[poles.length - 1] = b;
  const oc = getOC();
  const m = cuts.length - 1;
  const arr = new oc.NCollection_Array1_gp_Pnt(1, poles.length);
  const knots = new oc.NCollection_Array1_double(1, m + 1);
  const mults = new oc.NCollection_Array1_int(1, m + 1);
  try {
    poles.forEach((q, i) => {
      const w3 = w(plane, q);
      const pt = new oc.gp_Pnt(w3[0], w3[1], w3[2]);
      arr.SetValue(i + 1, pt);
      pt.delete();
    });
    // Knots spaced like the spline's own parameter (centripetal for fit
    // points): then the pieces join smoothly in parameter too, and the
    // repeated joins can be thinned to C1 - revolves need a smooth profile.
    const ctrl = p.ctrl;
    const n = ctrl.points.length;
    const at = (i: number) => ctrl.points[ctrl.closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i))];
    const spanLen = (sIdx: number) => {
      if (ctrl.mode !== "fit") return 1;
      const s0 = ((sIdx % spans) + spans) % spans;
      const a0 = at(s0);
      const a1 = at(s0 + 1);
      return Math.max(1e-9, Math.sqrt(Math.hypot(a1[0] - a0[0], a1[1] - a0[1])));
    };
    let t = 0;
    for (let i = 0; i <= m; i++) {
      if (i > 0) {
        const [u0, u1] = [cuts[i - 1], cuts[i]];
        t += (u1 - u0) * spanLen(Math.floor(u0 + 1e-9));
      }
      knots.SetValue(i + 1, t);
      mults.SetValue(i + 1, i === 0 || i === m ? 4 : 3);
    }
    const curve = new oc.Geom_BSplineCurve(arr, knots, mults, 3, false);
    const tol = 1e-6 * Math.max(1, ...poles.map((q) => Math.hypot(q[0], q[1])));
    for (let i = 2; i <= m; i++) curve.RemoveKnot(i, 2, tol);
    // A whole closed spline: one periodic curve, smooth where it starts too.
    // Left as an open curve whose ends meet, its start was a seam - a fillet
    // round the bottom of a guitar body pulled up from it failed there.
    if (ctrl.closed && Math.abs(f1 - f0 - spans) < 1e-9 && Math.hypot(poles[0][0] - poles[poles.length - 1][0], poles[0][1] - poles[poles.length - 1][1]) < tol) {
      try {
        curve.SetPeriodic();
        curve.RemoveKnot(curve.FirstUKnotIndex(), 2, tol);
        const k0 = curve.FirstUKnotIndex();
        curve.SetOrigin((curve.Knot(k0) + curve.Knot(k0 + 1)) / 2, 1e-9);
      } catch {
        // (stays as it was)
      }
    }
    const mk = new oc.BRepBuilderAPI_MakeEdge(curve);
    try {
      return new Edge(mk.Edge());
    } finally {
      mk.delete();
      curve.delete();
    }
  } catch {
    return null;
  } finally {
    arr.delete();
    knots.delete();
    mults.delete();
  }
}

/** Splines as close fits instead of their exact curves (a fallback when an exact one won't build). */
let approxOnly = false;

export function withFittedSplines<T>(fn: () => T): T {
  approxOnly = true;
  try {
    return fn();
  } finally {
    approxOnly = false;
  }
}

function bspline(pts: Vec2[], plane: PlaneDef): Edge {
  // Thin out dense samples; the approximation is smooth anyway.
  const step = Math.max(1, Math.floor(pts.length / 48));
  const kept = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
  if (kept.length < 3) return lineEdge(w(plane, kept[0]), w(plane, kept[kept.length - 1]));
  return makeBSplineApproximation(kept.map((q) => w(plane, q)), { tolerance: 1e-4, degMax: 5, degMin: 2 });
}

const w = (plane: PlaneDef, q: Vec2) => toWorld(plane, q);

/**
 * A straight edge from a to b. (replicad's own kept the kernel's edge maker and both points for as long as the
 * engine ran: a sketch of a gear's teeth left hundreds of them behind at every rebuild. Here they go once the
 * edge is made; the edge is the same.)
 */
function lineEdge(a: Vec3, b: Vec3): Edge {
  const oc = getOC();
  const p = new oc.gp_Pnt(a[0], a[1], a[2]);
  const q = new oc.gp_Pnt(b[0], b[1], b[2]);
  const mk = new oc.BRepBuilderAPI_MakeEdge(p, q);
  try {
    return new Edge(mk.Edge());
  } finally {
    mk.delete();
    p.delete();
    q.delete();
  }
}

/** An arc from a through m to b, what it was made with deleted once it is made (as for lineEdge). */
function arcEdge(a: Vec3, m: Vec3, b: Vec3): Edge {
  const oc = getOC();
  const p = new oc.gp_Pnt(a[0], a[1], a[2]);
  const q = new oc.gp_Pnt(m[0], m[1], m[2]);
  const r = new oc.gp_Pnt(b[0], b[1], b[2]);
  const arc = new oc.GC_MakeArcOfCircle(p, q, r);
  let curve: { delete(): void } | null = null;
  let mk: { delete(): void } | null = null;
  try {
    const c = arc.Value();
    curve = c;
    const made = new oc.BRepBuilderAPI_MakeEdge(c);
    mk = made;
    return new Edge(made.Edge());
  } finally {
    mk?.delete();
    curve?.delete();
    arc.delete();
    p.delete();
    q.delete();
    r.delete();
  }
}
