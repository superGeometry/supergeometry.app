// The geometry kernel. This (with sketchGeom.ts) is the ONLY code that knows
// about OpenCascade / replicad; worker.ts exposes it to the UI via protocol.ts.
//
// replicad gotchas, learned the hard way:
//  - makeCompound(), translate(), rotate(), mirror(), scale() DELETE their input.
//    Shapes here live on in the feature cache, so always clone first.

import {
  basicFaceExtrusion,
  getOC,
  genericSweep,
  HASH_CODE_MAX,
  importSTEP,
  deserializeShape,
  loft,
  makeCompound,
  makeBox,
  makeBSplineApproximation,
  makeBezierCurve,
  makeThreePointArc,
  makeVertex,
  makeSphere,
  makeCircle,
  makeLine,
  makeCylinder,
  makeHelix,
  isShape3D,
  makeFace,
  cast,
  makePolygon,
  makeSolid,
  measureArea,
  measureDistanceBetween,
  ProjectionCamera,
  revolution,
  Solid,
  Vector,
  assembleWire,
  type AnyShape,
  type Edge,
  type Face,
  type Shape3D,
  type Wire,
} from "replicad";
import type {
  AxisRef,
  EdgeRef,
  ExtrudeSource,
  FaceRef,
  Feature,
  PathRef,
  PlaneDef,
  SketchEntity,
  SketchFeature,
  Vec3,
} from "../doc/types";
import { fillEdgeKey } from "../doc/types";
import { applyFreeformEdits } from "../doc/freeformEdits";
import { facesNormal } from "../freeform/faceGrid";
import { add, cross, dist, dot, len, norm, scale, sub, toWorld, xDirFor } from "../geom";
import { outlineOffsetCurves, projectPolyline } from "../sketch/edit";
import { solveFine } from "../sketch/constraints";
import { carried } from "../sketch/follow";

import { cageToShape, thickenSheet } from "./freeform";
import { arcSpine, carriedFrames, evenly, gentle, guideCurve, oriented, plainSpine, slideAxis, slidingSpine, smoothed } from "../freeform/connect";
import { castOwn, deepCopy, distinctCount, hairThin, meshVolume, openEdges, pinchedEdges, shapeValid, solidCount, subShapes } from "./health";
import { healthOf, isHealthy, repairShape } from "./repair";
export { shapeValid } from "./health";
import { applyPlan, boundaryEdges, cachedPlan, cageParts, deleteFaces, facePieces, isClosed, selfCrossings, subdivide, type Cage } from "../freeform/cage";
import { useSafeBooleans, withoutInternals } from "./safeBooleans";
import { useReleases } from "./release";
import { keepVersions } from "./pastVersions";
import { areaProperties, boxByFaces, measureArea as trueArea, measureVolume, normalOnEdge, quickVolume, roughVolume, surfaceAt, volumeProperties } from "./ocFree";
import { binarySTL, faceTriangles, meshEdgeLines, meshFaces, meshOff, type FaceMesh } from "./meshing";
import { loftInLine } from "./loftAlign";
import { hasCurveOn, hasPointEdgeIn, mendFlatFaces, plainCopies, shapesMended } from "./health";
import { edgesAlong, seamsAway, smoothRun } from "./seam";
import { railLoft } from "./loftRails";
import { edgeOrigins, edgeSteps, faceAliases, faceMoves, faceOrigins, faceSteps, inheritTags, movedTags, oldEdgeSteps, sameSteps, seamEdges, setOrigins, tagBody, type OriginOf } from "./provenance";
import { arrangement, closestOnEntity, onPlane, regionRef, type Region } from "../sketch/regions";
import { isLoop, LOOP, loopKeyLines, loopParent, loopPlanes } from "../sketch/loopPlanes";
import { isKernelError, kernelRefusal, kernelWords, letGo, seen } from "./kernelErrors";

import { coneOf, cylinderOf, deleteFace,
 deleteFaces as deleteBodyFaces, editNotes, freeformFace, sameSizesAgain, sheetFace, sheetFaces, hasBlends, inFlatFace, looseBox, offsetFace, onFace as pointOnFace, planeOf, replaceFacePlane, CLOSES, SIDES_MEET, sizeOf, unify } from "./faceEdit";
import { threadDepth } from "./threads";
import { faceMiddle, holeCutter, holeFault, roundCentre } from "./hole";
import { bossFault, bossOn, lipFault, lipOn, offsetFlat, ribFault, ribOn, snapFault, snapOn } from "./enclosure";
import { meshFlatFaces, meshModel, meshParts, stlBadPoint, stlTriangles, type MeshModel, type MeshCylinder, type MeshFace, type MeshStandIn } from "./meshRound";
import { holeFromLines } from "../doc/holeSizes";
import { anchorOf, freeformFaces, meshViews, mergeRuns, straightRun as flatRun, viewEdge } from "./viewLines";
import { endToEnd, entitiesWire, pathOf, regionFaces, regionHoleWires, regionWire, withFittedSplines } from "./sketchGeom";
import { stretchShape } from "./stretch";
import { clearOf, facesNear, farFrom, meshMade } from "./nearFaces";
import { imprint, onFace as linesOnFace, seenFrom, wrapOnto } from "./wrap";
import { featureLinks } from "../doc/featureFamily";
import type { BodyHealth, BodyMesh, BodyProps, ProjectedView, ViewBody, ViewEdge, ViewSpec, ConstructionInfo, EdgeInfo, ExportFormat, FaceInfo, FeatureError, RegenResult } from "./protocol";

type Bodies = Map<string, Shape3D>;
type SketchState = SketchFeature & { boundary: SketchEntity[] };

const allCurves = (s: SketchState): SketchEntity[] => [...s.entities, ...s.boundary];

interface Ctx {
  bodies: Bodies;
  sketches: Map<string, SketchState>;
  planes: Map<string, ConstructionInfo>;
  axes: Map<string, ConstructionInfo>;
  /**
   * Bodies that are still a freeform cage moved/scaled by an affine map: they can
   * be rebuilt exactly (e.g. stretched along X/Y/Z, which other bodies can't be).
   */
  freeforms: Map<string, { feature: Extract<Feature, { type: "freeform" }>; m: Affine }>;
  /** The paths sweeps ran along (by sweep): an offset of a sweep's end follows its path back. */
  sweeps: Map<string, Wire>;
  /**
   * Bodies linked to one another (a copy or a pattern made with Link on, and what it was made from): which group
   * each is of, and where it stands in it - the map that takes the group's shape to this body. A step that changes
   * one of a group changes the others the same way (see `followLinks`).
   */
  links: Map<string, { group: string; m: Affine }>;
  /**
   * What each step did to the bodies that were there before it (by step): the body as it was and as the step left
   * it. A mirror or a pattern of a feature repeats the difference.
   */
  made: Map<string, { body: string; before: Shape3D; after: Shape3D }[]>;
  /**
   * The mirrors and patterns of features (by step): the body, and the maps that take the feature to each copy.
   * `at`: about where the feature is. A later step on one side is done on the others through them (matchSides).
   */
  repeats: Map<string, { body: string; maps: Affine[]; at: Vec3 }>;
}

/**
 * What a step read of the model before it, as it ran: so that when an
 * earlier step changes, a step that read nothing of what changed is not
 * rebuilt - its result is put on the model as it is now.
 */
interface Reads {
  /** Each thing it asked for ("bodies|id") and what it got (undefined: not there). */
  one: Map<string, unknown>;
  /** Kinds it looked through all of (any change among them is a change for it). */
  all: Set<keyof Ctx>;
  written: Set<string>;
}
let reading: Reads | null = null;
const KINDS = ["bodies", "sketches", "planes", "axes", "freeforms", "sweeps", "links", "made", "repeats"] as const;
const rawGet = <V>(m: Map<string, V>, k: string): V | undefined => Map.prototype.get.call(m, k) as V | undefined;
const rawHas = (m: Map<string, unknown>, k: string): boolean => Map.prototype.has.call(m, k) as boolean;
const rawEntries = <V>(m: Map<string, V>): [string, V][] => [...(Map.prototype.entries.call(m) as IterableIterator<[string, V]>)];

/** A map of the model (its bodies, sketches…) that notes what a step reads of it. */
class Noted<V> extends Map<string, V> {
  private live = false;
  constructor(readonly kind: keyof Ctx, from?: Map<string, V>) {
    super();
    if (from) for (const [k, v] of rawEntries(from)) super.set(k, v);
    this.live = true;
  }
  private saw(k: string, v: unknown): void {
    const key = `${this.kind}|${k}`;
    if (reading && !reading.written.has(key) && !reading.one.has(key)) reading.one.set(key, v);
  }
  get(k: string): V | undefined {
    const v = super.get(k);
    this.saw(k, v);
    return v;
  }
  has(k: string): boolean {
    this.saw(k, super.get(k));
    return super.has(k);
  }
  set(k: string, v: V): this {
    if (this.live) reading?.written.add(`${this.kind}|${k}`);
    return super.set(k, v);
  }
  delete(k: string): boolean {
    reading?.written.add(`${this.kind}|${k}`);
    return super.delete(k);
  }
  clear(): void {
    reading?.all.add(this.kind);
    super.clear();
  }
  get size(): number {
    reading?.all.add(this.kind);
    return super.size;
  }
  keys(): MapIterator<string> {
    reading?.all.add(this.kind);
    return super.keys();
  }
  values(): MapIterator<V> {
    reading?.all.add(this.kind);
    return super.values();
  }
  entries(): MapIterator<[string, V]> {
    reading?.all.add(this.kind);
    return super.entries();
  }
  forEach(fn: (value: V, key: string, map: Map<string, V>) => void, thisArg?: unknown): void {
    reading?.all.add(this.kind);
    super.forEach(fn, thisArg);
  }
  [Symbol.iterator](): MapIterator<[string, V]> {
    reading?.all.add(this.kind);
    return super[Symbol.iterator]();
  }
}
/** The model for the next step to work on: a copy to change, the one before it left as it is. */
function fork(ctx: Ctx): Ctx {
  return {
    bodies: new Noted("bodies", ctx.bodies),
    sketches: new Noted("sketches", ctx.sketches),
    planes: new Noted("planes", ctx.planes),
    axes: new Noted("axes", ctx.axes),
    freeforms: new Noted("freeforms", ctx.freeforms),
    sweeps: new Noted("sweeps", ctx.sweeps),
    links: new Noted("links", ctx.links),
    made: new Noted("made", ctx.made),
    repeats: new Noted("repeats", ctx.repeats),
  };
}
/** How many steps the last rebuild ran, took as they were (nothing before them changed), or put back (nothing they read changed). */
export const rebuildStats = { ran: 0, kept: 0, reused: 0 };

interface CacheEntry {
  key: string;
  ctx: Ctx;
  /** The step, and its values as text (hashed): the same step, unchanged? */
  id?: string;
  json?: string;
  /** What it read of the model before it, that model, and what it changed in it. */
  reads?: Reads;
  input?: Ctx;
  delta?: [keyof Ctx, string, unknown, boolean][];
  /** The steps switched off when it ran (a failed step's words depend on it). */
  off?: string;
  error?: string;
  /** Worked, but had to give something up (shown on the step in History). */
  note?: string;
  /** Which of its faces a face is (see provenance.ts): for steps made from a sketch. */
  origin?: OriginOf;
  /**
   * The thread this version of the step cut, or the threaded bodies it scaled (see threadsCut, threadsScaled).
   * Kept with the step as built: a step taken from an earlier build brings its own.
   */
  thread?: ThreadCut;
  scaled?: Set<string>;
}

const meshCache = new WeakMap<Shape3D, BodyMesh>();
/** The Freeform Face steps of the project being rebuilt (their faces are patches of one smooth surface). */
let smoothSteps = new Set<string>();
/** Freeform and Freeform Face steps that are on (what an Edit Freeform step can edit). */
let editable = new Set<string>();
/** The next mesh's key (see BodyMesh.key). */
let meshKey = 1;
const importCache = new Map<string, Shape3D>();
let cache: CacheEntry[] = [];
/**
 * The saved project's steps, kept while a step is being changed (its previews
 * fill `cache`): Cancel goes back to them at once, not after a rebuild of
 * every step after the one that was open.
 */
let savedCache: CacheEntry[] = [];
/** The project with its threads left plain, as drawings draw it (kept apart from `cache`). */
let drawingCache: CacheEntry[] = [];
/** While drawings rebuild into `drawingCache`: the model's own steps, for the ones before its first thread. */
let alsoCache: CacheEntry[] = [];
/** A rebuild ended by Stop part way: the steps it had built, kept for when it is asked again. */
let partCache: CacheEntry[] = [];
/**
 * The project's last few versions as built (before `cache`'s): Undo and Redo go back to one of them, and its steps
 * are found here as they were - not built again from the step that was changed on (an early step's change undone
 * rebuilt every step after it). As many as there is room for (see pastVersions.ts): each holds the bodies its steps
 * made. The last one used first.
 */
let pastCaches: CacheEntry[][] = [];
/** The kept versions, what each holds (MB, roughly) and how long working that out took the last time (ms): for the tests. */
export function keptVersions(): { count: number; mb: number[]; ms: number } {
  return { count: pastCaches.length, mb: pastCosts.slice(0, pastCaches.length), ms: pastMs };
}
let pastCosts: number[] = [];
let pastMs = 0;

/**
 * Stop asked for (the page's Stop), for the rebuild with this id: it ends before its next step, keeping what it
 * built. That rebuild only - an export or a drawing working through the same steps is not it (a Stop meant for the
 * rebuild waiting behind an export failed the export, and the rebuild then ran on) - and it holds till that rebuild
 * has begun and ended (asked while the engine was still being loaded afresh, it was forgotten when the rebuild began).
 */
let stopFor: number | null = null;
export function askStop(of: number): void {
  stopFor = of;
}
/** The rebuild the engine is on (its request's id); null: other work, or none - nothing a Stop is for. */
let rebuilding: number | null = null;
export function rebuildBegins(id: number): void {
  rebuilding = id;
}
export function rebuildEnds(id: number): void {
  if (stopFor === id) stopFor = null;
  rebuilding = null;
}
/** Told each step the rebuild builds, as it begins (a Stop that has to throw the engine away says where it was). */
export let onStep: ((featureId: string) => void) | null = null;
export function setOnStep(f: ((featureId: string) => void) | null): void {
  onStep = f;
}
/**
 * The step being built now, said again from inside it: a round or bevel that says nothing for a minute is taken
 * for one the kernel will never come back from, and refused. The app's own blend of many edges is slow and does
 * end - it says so piece by piece. (The kernel's own, the ones with no end, say nothing.)
 */
let stepNow: string | null = null;
function stillAtIt(): void {
  if (stepNow) onStep?.(stepNow);
}
/** A rebuild ended by Stop before step `featureId` (every step before it built, and kept). */
export class Stopped extends Error {
  constructor(readonly featureId: string) {
    super(`Stopped:${featureId}`);
  }
}
/** When the rebuild last let other work in (a Stop asked for meanwhile). */
let lastYield = 0;
let pauses = 0;
/**
 * Other work let in for a moment: a Stop asked for. By a message to itself, not a timer: timers set one from the
 * other are each held to 4 ms by the browser - a tenth of the time of a long rebuild made of short steps. Now and
 * then by a timer all the same, so that nothing which waits its turn behind one is kept out.
 */
function pause(): Promise<void> {
  if (typeof MessageChannel === "undefined" || ++pauses % 8 === 0) return new Promise((done) => setTimeout(done, 0));
  return new Promise((done) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => {
      c.port1.close();
      done();
    };
    c.port2.postMessage(0);
  });
}

/**
 * The engine itself broke down on a step (out of memory, a fault inside
 * OpenCascade): nothing it holds can be trusted after that. Whoever runs the
 * engine loads a fresh one, calls `resetKernel`, and asks again - the step
 * that did it is remembered (by its key) and refused with words from then on.
 */
export class KernelFault extends Error {
  constructor(readonly featureId: string) {
    super("The geometry engine broke down and has to be restarted");
  }
}
const FAULT_TEXT = "This step made the geometry engine run out of memory or break down (a value far too big, or too small?) - change its values, or delete it";
/** Steps (by key) that broke the engine: not tried again. */
const crashed = new Map<string, string>();
/**
 * Steps (by id) the page says broke an engine down before - one since thrown away, which had them in `crashed`:
 * refused the same way, on a new engine too. (A new engine knew nothing of them, tried again, and broke down again.)
 */
let refusedIds = new Set<string>();
/**
 * Of those, the ones refused for never coming back: a round or a bevel the kernel went on working at for a minute
 * with no end (a shelled freeform's thin rim rounded 1: fifteen minutes and no answer; nothing can stop the kernel
 * inside a step, so the page puts a new engine in its place - see client.ts). Said as that.
 */
let stuckIds = new Set<string>();
const STUCK_TEXT = "This step did not finish: the geometry engine kept working on it with no end. Try another size, or fewer edges at once - or delete it";
/** The same for a sweep or a loft (the words for a round asked for fewer edges, which they have none of). */
const STUCK_SWEEP_TEXT = "This step did not finish: the geometry engine kept working on it with no end. Try a smoother path (rounded corners), a smaller profile or less twist - or delete it";
const STUCK_LOFT_TEXT = "This step did not finish: the geometry engine kept working on it with no end. Try fewer or simpler profiles, or fewer guide curves - or delete it";
const stuckText = (f: Feature): string => (f.type === "sweep" ? STUCK_SWEEP_TEXT : f.type === "loft" ? STUCK_LOFT_TEXT : STUCK_TEXT);
const isRefusal = (text: string | undefined): boolean => text === FAULT_TEXT || text === STUCK_TEXT || text === STUCK_SWEEP_TEXT || text === STUCK_LOFT_TEXT;
/**
 * Steps the engine broke down on once, in an engine that had done other work before. That may be what it did
 * before, not the step: an engine that has caught a few hundred thousand of the kernel's errors breaks down on
 * anything (see kernelErrors.ts), and a shape let go too early is only found by a step that reads it again from
 * the kept steps. So the step gets a second go on a fresh engine; only if that breaks too is it the step.
 * (A breakdown on a fresh engine's first rebuild from nothing is the step's own - it does the same on every
 * fresh engine - and is refused at once: one restart, not two, with every step built again each time.)
 */
const suspects = new Set<string>();
function blame(key: string, text = FAULT_TEXT): void {
  if (crashed.size > 200) crashed.clear();
  if (suspects.size > 200) suspects.clear();
  if (firstBuild || suspects.has(key)) crashed.set(key, text);
  else suspects.add(key);
}
/** The engines (each OpenCascade as loaded) that have built anything yet. */
const usedEngines = new WeakSet<object>();
/** The rebuild under way is a fresh engine's first, every step built from nothing (see blame). */
let firstBuild = false;

/** Is this the engine breaking down (not a step that merely can't be done)? */
export function isFault(err: unknown): boolean {
  if (err instanceof KernelFault) return true;
  // (The kernel's own error, for a step it could not do: counted, once - not let go here, see kernelErrors.ts.)
  if (isKernelError(err)) {
    seen(err);
    return false;
  }
  // (A step refused for breaking the engine down before: its words say "out of memory", and were taken for the engine
  // breaking down again - the refusal itself blamed, the engine loaded afresh and the rebuild run again, till it gave
  // up and every body was gone from the screen.)
  if (err instanceof Error && isRefusal(err.message)) return false;
  if (typeof WebAssembly !== "undefined" && err instanceof WebAssembly.RuntimeError) return true;
  const text = err instanceof Error ? `${err.name} ${err.message}` : typeof err === "string" ? err : "";
  return /memory access out of bounds|out of memory|unreachable|table index is out of bounds|null function or function signature mismatch|Aborted\(|Maximum call stack|Expected null or instance of|Cannot pass deleted object|BindingError/i.test(text);
}

/** After a fresh OpenCascade was loaded: everything made with the old one is dropped. */
export function resetKernel(): void {
  cache = [];
  savedCache = [];
  pastCaches = [];
  drawingCache = [];
  partCache = [];
  lastBodies = new Map();
  importCache.clear();
  sketchWas.clear();
  loopsWas.clear();
}

/**
 * `work`, and if the engine breaks down in it: a fresh engine (`reload` loads
 * OpenCascade again) and once more, the step that did it now refused.
 */
export async function withFreshKernel<T>(reload: () => Promise<void>, work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (err) {
      if (!isFault(err) || attempt >= 3) throw err;
      await reload();
      resetKernel();
    }
  }
}

/** Is a step as it was last rebuilt, and everything it read of the model then still what is there now? */
function unchangedFor(was: CacheEntry, json: string, ctx: Ctx, off: string): boolean {
  if (was.json !== json || !was.reads || !was.delta || !was.input) return false;
  // (What a failed step says, or a note on one that worked, can depend on which steps are switched off.)
  if ((was.error || was.note) && was.off !== off) return false;
  for (const [key, value] of was.reads.one) {
    const at = key.indexOf("|");
    if (rawGet(ctx[key.slice(0, at) as keyof Ctx] as Map<string, unknown>, key.slice(at + 1)) !== value) return false;
  }
  for (const kind of was.reads.all) {
    const [a, b] = [rawEntries(ctx[kind] as Map<string, unknown>), was.input[kind] as Map<string, unknown>];
    if (a.length !== rawEntries(b).length || a.some(([k, v]) => rawGet(b, k) !== v || !rawHas(b, k))) return false;
  }
  return true;
}

/** The furthest from the origin a body may reach (mm): past it OpenCascade's own tolerances stop meaning anything. */
const MAX_REACH = 1e7;

/** A step's vectors, where the file should hold [x, y, z] (or [x, y]). */
const VECTOR_KEYS = new Set(["origin", "xDir", "normal", "dir", "mid", "center", "translate", "factors"]);
/**
 * A step's own sizes that must be numbers where the file has them at all. (Others written as text, "2", are taken
 * as the number they say, as they always were.)
 */
const NUMBER_KEYS = new Set(["distance"]);
/** A step's lists (the bodies it works on, its tools, edges, faces...): a list where the file has one at all. */
const LIST_KEYS = new Set(["tools", "bodies", "edges", "faces", "regions", "sections", "entities"]);
/**
 * Is a step's saved data broken (a damaged file, or one written by something
 * else): a vector that isn't numbers, a number that is missing from a list of them?
 */
function damaged(v: unknown, key = "", depth = 0): boolean {
  // (A step's own size written as text, "distance": "6" in a file written by hand, broke the engine down.)
  if (depth === 1 && NUMBER_KEYS.has(key) && v != null && !(typeof v === "number" && Number.isFinite(v))) return true;
  if (v === null || typeof v !== "object") return (VECTOR_KEYS.has(key) || LIST_KEYS.has(key)) && v !== undefined;
  if (Array.isArray(v)) {
    const numbers = v.some((x) => typeof x === "number");
    if (numbers && !v.every((x) => typeof x === "number" && Number.isFinite(x))) return true;
    if (VECTOR_KEYS.has(key) && (!numbers || v.length < 2 || v.length > 3)) return true;
    if (numbers) return false;
    return v.some((x) => damaged(x, "", depth + 1));
  }
  if (VECTOR_KEYS.has(key) || LIST_KEYS.has(key)) return true;
  for (const [k, x] of Object.entries(v)) {
    // (An imported file's bytes, a sketch's history: not values of the step.)
    if (depth === 0 && (k === "data" || k === "log")) continue;
    if (damaged(x, k, depth + 1)) return true;
  }
  return false;
}
const DAMAGED_TEXT = "This step's saved values are damaged or incomplete - open it and set them again, or delete it";

/** A face pushed out past where its sides end (see the extrude of a face). */
const PAST_SIDES = "past its sides";
/** A face moved on its own that broke the body (said so if no straight push can be made instead). */
const OFFSET_BROKE = "That edit would damage the body (the faces don't meet up) - try a different value";

/** The faces round a face's outline (its outer one: a hole in it is not its walls). */
function wallsOf(body: Shape3D, face: Face): Face[] {
  const rim = face.clone().outerWire().edges;
  return body.faces.filter((g) => !g.isSame(face) && g.edges.some((e) => rim.some((x) => x.isSame(e))));
}

/**
 * Every face round a flat face (its outline and any holes in it) stands square to it, all along where they meet and
 * in its middle: sides that go straight on. Moved, such a face is exactly a straight push or cut - and that is what
 * is made, not the face moved on its own (that remade a thin ellipse's side as a patch close to it, not on it, and
 * pushed back then, it left strips of the old side standing).
 */
function straightWalls(face: Face, body: Shape3D): boolean {
  const n = norm(face.normalAt().toTuple() as Vec3);
  const rim = face.edges;
  let any = false;
  for (const g of body.faces) {
    if (g.isSame(face)) continue;
    const shared = g.edges.filter((e) => rim.some((x) => x.isSame(e)));
    if (!shared.length) continue;
    any = true;
    const square = (v: Vec3) => Math.abs(dot(norm(v), n)) < 1e-6;
    try {
      if (!square(g.normalAt().toTuple() as Vec3)) return false;
      for (const e of shared) for (const t of [0.25, 0.5, 0.75]) if (!square(g.normalAt(e.pointAt(t)).toTuple() as Vec3)) return false;
    } catch {
      return false;
    }
  }
  return any;
}

/**
 * A boss's top (way -1: its sides go down) or a pocket's floor (way 1: they go up) whose sides all end at one level,
 * straight: how far that is. Null: not such a face (holes in it or its sides, sides ending at different levels).
 */
function evenWalls(body: Shape3D, face: Face, way: 1 | -1): number | null {
  if (face.clone().innerWires().length) return null;
  const n = norm(face.normalAt().toTuple() as Vec3);
  const h0 = dot(face.center.toTuple() as Vec3, n);
  const tol = sizeOf(body) * 1e-6;
  const walls = wallsOf(body, face);
  if (!walls.length) return null;
  let level: number | null = null;
  for (const w of walls) {
    if (w.clone().innerWires().length) return null;
    for (const e of w.edges)
      for (const q of [e.startPoint, e.endPoint]) {
        const h = (dot(q.toTuple() as Vec3, n) - h0) * way;
        if (Math.abs(h) <= tol) continue;
        if (h < 0) return null;
        if (level === null) level = h;
        else if (Math.abs(h - level) > tol) return null;
      }
  }
  return level;
}

/**
 * How far a flat face's walls rise from it: a pocket's floor, up to the lowest of its walls' tops (its rim). Null:
 * not a floor (a wall goes down from it - a boss's top, a step at the body's edge).
 */
function wallsRise(body: Shape3D, face: Face): number | null {
  const n = norm(face.normalAt().toTuple() as Vec3);
  const h0 = dot(face.center.toTuple() as Vec3, n);
  const tol = sizeOf(body) * 1e-6;
  const walls = wallsOf(body, face);
  if (!walls.length) return null;
  let low = Infinity;
  for (const w of walls) {
    let top = -Infinity;
    for (const e of w.edges)
      for (const q of [e.startPoint, e.endPoint]) {
        const h = dot(q.toTuple() as Vec3, n) - h0;
        if (h < -tol) return null;
        top = Math.max(top, h);
      }
    low = Math.min(low, top);
  }
  return low > tol ? low : null;
}

/**
 * How far a flat face's walls go down from it, each straight down (square to it): a boss's top, down to the
 * shallowest of its walls' feet. Null: not such a top (a wall goes up from it, or leans).
 */
function wallsDrop(body: Shape3D, face: Face): number | null {
  const n = norm(face.normalAt().toTuple() as Vec3);
  const h0 = dot(face.center.toTuple() as Vec3, n);
  const tol = sizeOf(body) * 1e-6;
  const walls = wallsOf(body, face);
  if (!walls.length) return null;
  let low = Infinity;
  for (const w of walls) {
    if (Math.abs(dot(norm(w.normalAt().toTuple() as Vec3), n)) > 1e-6) return null;
    let foot = Infinity;
    for (const e of w.edges)
      for (const q of [e.startPoint, e.endPoint]) {
        const h = dot(q.toTuple() as Vec3, n) - h0;
        if (h > tol) return null;
        foot = Math.min(foot, h);
      }
    low = Math.min(low, -foot);
  }
  return low > tol ? low : null;
}

// ------------------------------------------------------------------ public API

/** Each body's volume, area, centre of mass and box, measured on the solid (for its mass, in BIM). */
export async function bodyProperties(features: Feature[]): Promise<BodyProps[]> {
  const { ctx, numbers } = await run(features);
  const names = bodyNames(features, [...ctx.bodies.keys()], numbers);
  return [...ctx.bodies.entries()].map(([id, s]) => {
    let volume = 0;
    let center: Vec3 = [0, 0, 0];
    try {
      const p = volumeProperties(s);
      volume = Math.abs(p.volume);
      center = p.centerOfMass;
    } catch {
      // an open surface: no volume
    }
    let area = 0;
    try {
      area = trueArea(s);
    } catch {
      area = 0;
    }
    const [lo, hi] = s.boundingBox.bounds as [Vec3, Vec3];
    return { id, name: names.get(id) ?? id, volume, area, center, box: [lo, hi] };
  });
}

/**
 * One body's volume and box, measured on the solid (Measure asks for them when a body is picked: worked out from
 * its mesh, a 20 mm round bar measured 19.988 x 19.994 and its volume 0.16% short). Null: no such body.
 */
export async function bodySizes(features: Feature[], id: string): Promise<{ volume: number | null; box: [Vec3, Vec3] } | null> {
  const { ctx } = await run(features);
  const s = ctx.bodies.get(id);
  if (!s) return null;
  let volume: number | null = null;
  try {
    const v = Math.abs(measureVolume(s));
    if (Number.isFinite(v)) volume = v;
  } catch {
    // an open surface: no volume
  }
  const box = (boxByFaces(s) ?? s.boundingBox).bounds as [Vec3, Vec3];
  return { volume, box };
}

/** Each body's health: valid, closed, solids, faces, volume (for checking a model from the console or the command line). */
export async function bodyHealth(features: Feature[]): Promise<BodyHealth[]> {
  const { ctx, numbers } = await run(features);
  const names = bodyNames(features, [...ctx.bodies.keys()], numbers);
  return [...ctx.bodies.entries()].map(([id, s]) => healthReport(id, names.get(id) ?? id, s));
}

/** One body's health (also for tests and scripts that hold the solid). */
export function healthReport(id: string, name: string, s: Shape3D): BodyHealth {
  const h = healthOf(s);
  let edges = 0;
  let box: [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]];
  try {
    edges = s.edges.length;
    box = s.boundingBox.bounds as [Vec3, Vec3];
  } catch {
    // a broken shape: what healthOf found is the news
  }
  return { id, name, ...h, edges, box, healthy: isHealthy(h) };
}

/**
 * Drawings: the bodies seen along each view's direction, with hidden line
 * removal (OpenCascade's exact HLR), each body's edges kept apart so a balloon
 * can point at it. Edges come out as SVG path data in mm, y down.
 */
export async function projectViews(features: Feature[], views: ViewSpec[], only?: string[], method: "auto" | "exact" | "mesh" = "auto"): Promise<ProjectedView[]> {
  // Threads are drawn the way drawings show them (ISO 6410): the plain round
  // face, and a thin line at the thread's depth. Modelled, a valve's six
  // threads took the hidden line removal minutes.
  const threads = features.filter((f): f is Extract<Feature, { type: "thread" }> => f.type === "thread" && !f.suppressed);
  let ctx: Ctx;
  if (!threads.length) ctx = (await run(features)).ctx;
  else {
    const keep = cache;
    cache = drawingCache;
    alsoCache = keep;
    try {
      ctx = (await run(features.map((f) => (f.type === "thread" && !f.suppressed ? { ...f, suppressed: true } : f)))).ctx;
    } finally {
      drawingCache = cache;
      cache = keep;
      alsoCache = [];
    }
  }
  const bodies = [...ctx.bodies.entries()].filter(([id]) => !only || only.includes(id));
  const marks = threadMarks(threads, ctx);
  const withMarks = (out: ProjectedView[], views: ViewSpec[]) => {
    out.forEach((pv, k) =>
      pv.bodies.forEach((vb) => {
        for (const m of marks.filter((m) => m.body === vb.id)) {
          const line = threadLines(m, views[k], vb.edges);
          if (!line) continue;
          if (line.seen) vb.tangent += line.d;
          else vb.hidden += line.d;
        }
      }),
    );
    return out;
  };
  // Section views: the bodies cut, each on its own.
  const plain = views.filter((v) => !v.cut);
  const drawn = new Map<ViewSpec, ProjectedView>();
  if (plain.length) withMarks(drawViews(bodies, plain, method), plain).forEach((pv, k) => drawn.set(plain[k], pv));
  for (const v of views) if (v.cut) drawn.set(v, sectionView(bodies, v, method));
  return views.map((v) => drawn.get(v)!);
}

/**
 * A section view: each body cut by the plane through `cut` square to the
 * view, the part between the eye and the plane taken off. The faces the cut
 * makes come back as closed outlines, to hatch; hidden lines aren't drawn in
 * a section (ISO 128-40).
 */
function sectionView(bodies: [string, Shape3D][], v: ViewSpec, method: "auto" | "exact" | "mesh"): ProjectedView {
  const d = norm(v.dir as Vec3);
  const look = scale(d, -1);
  const X = norm(v.xAxis as Vec3);
  const Y = cross(d, X);
  const at = v.cut as Vec3;
  const to2 = (p: Vec3): [number, number] => [dot(p, X), -dot(p, Y)];
  const cut: [string, Shape3D][] = [];
  const faces = new Map<string, string>();
  for (const [id, s] of bodies) {
    let part: Shape3D;
    try {
      part = s.intersect(halfSpace({ origin: at, xDir: xDirFor(look), normal: look }, s));
    } catch {
      continue;
    }
    if (isEmpty(part)) continue;
    cut.push([id, part]);
    let path = "";
    for (const face of part.faces) {
      if (face.geomType !== "PLANE") continue;
      const pl = planeOf(face);
      if (Math.abs(Math.abs(dot(pl.normal, look)) - 1) > 1e-6 || Math.abs(dot(sub(pl.origin, at), look)) > 1e-4) continue;
      path += closedLoops(face.edges.map((e) => edgePoints(e).map(to2)));
    }
    if (path) faces.set(id, path);
  }
  if (!cut.length) return { id: v.id, bodies: [], box: null };
  const [pv] = drawViews(cut, [{ ...v, cut: undefined }], method);
  for (const b of pv.bodies) {
    b.hidden = "";
    delete b.under;
    const f = faces.get(b.id);
    if (f) b.section = f;
  }
  return pv;
}

/** An edge's points in space: its ends for a line, more along a curve. */
function edgePoints(e: Edge): Vec3[] {
  const oc = getOC();
  const ad = new oc.BRepAdaptor_Curve(e.wrapped as never);
  try {
    const u0 = ad.FirstParameter();
    const u1 = ad.LastParameter();
    const at = (u: number): Vec3 => {
      const p = ad.Value(u);
      const r: Vec3 = [p.X(), p.Y(), p.Z()];
      p.delete();
      return r;
    };
    if (ad.GetType() === oc.GeomAbs_CurveType.GeomAbs_Line) return [at(u0), at(u1)];
    let length = 0;
    for (let i = 1; i <= 8; i++) length += dist(at(u0 + ((u1 - u0) * (i - 1)) / 8), at(u0 + ((u1 - u0) * i) / 8));
    const n = Math.max(8, Math.min(96, Math.ceil(length / 0.5)));
    return Array.from({ length: n + 1 }, (_, i) => at(u0 + ((u1 - u0) * i) / n));
  } finally {
    ad.delete();
  }
}

/** Edges (as point runs, any order and way round) joined end to end into closed outlines: SVG path data. */
export function closedLoops(runs: [number, number][][]): string {
  const left = runs.filter((r) => r.length > 1);
  const same = (a: [number, number], b: [number, number]) => Math.abs(a[0] - b[0]) < 1e-3 && Math.abs(a[1] - b[1]) < 1e-3;
  let d = "";
  while (left.length) {
    const loop = [...left.shift()!];
    for (let grew = true; grew && !same(loop[0], loop[loop.length - 1]); ) {
      grew = false;
      const end = loop[loop.length - 1];
      const i = left.findIndex((r) => same(r[0], end) || same(r[r.length - 1], end));
      if (i < 0) break;
      const r = left.splice(i, 1)[0];
      loop.push(...(same(r[0], end) ? r : [...r].reverse()).slice(1));
      grew = true;
    }
    d += loop.map((p, i) => `${i ? "L" : "M"}${r3(p[0])} ${r3(p[1])}`).join("") + "Z";
  }
  return d;
}

/** Views drawn the usual way: exact hidden line removal, or from the meshes for freeform or very big models. */
function drawViews(bodies: [string, Shape3D][], views: ViewSpec[], method: "auto" | "exact" | "mesh"): ProjectedView[] {
  // Freeform faces (or a great many faces) take the exact hidden line removal
  // seconds to minutes a view: those models are drawn from their meshes.
  const meshes = bodies.map(([id, s]) => ({ id, shape: s, mesh: drawingMesh(id, s) }));
  const faces = meshes.reduce((n, m) => n + m.mesh.faces.length, 0);
  const free = meshes.reduce((n, m) => n + freeformFaces(m.mesh), 0);
  const how = method === "auto" ? (free > 0 || faces > 600 ? "mesh" : "exact") : method;
  if (how === "mesh") return meshViews(meshes, views);
  const oc = getOC();
  return views.map((v) => {
    const cam = new ProjectionCamera([0, 0, 0], v.dir, v.xAxis);
    const algo = new oc.HLRBRep_Algo();
    for (const [, s] of bodies) algo.Add(s.wrapped, 0);
    const projector = new oc.HLRAlgo_Projector(cam.wrapped);
    algo.Projector(projector);
    algo.Update();
    algo.Hide();
    const out = new oc.HLRBRep_HLRToShape(algo);
    let lo: [number, number] = [Infinity, Infinity];
    let hi: [number, number] = [-Infinity, -Infinity];
    // Hidden edges lying exactly under seen ones (the back of a box, seen
    // straight on) are left out: they would only be drawn over.
    const drawn = new Set<string>();
    const key = (a: [number, number], b: [number, number]) => {
      const [p, q] = [`${r3(a[0])} ${r3(a[1])}`, `${r3(b[0])} ${r3(b[1])}`].sort();
      return `${p}|${q}`;
    };
    const result: ViewBody[] = bodies.map(([id, s]) => {
      const seen: [number, number][][] = [];
      const edges: ViewEdge[] = [];
      const paths = (parts: unknown[], keep: boolean) => {
        let d = "";
        for (const part of parts) {
          const shape = part as { IsNull(): boolean };
          if (shape.IsNull()) continue;
          for (const e of (cast(shape as never) as AnyShape).edges) {
            oc.BRepLib.BuildCurves3d(e.wrapped as never);
            const { pts, kind } = edgeSamples(e);
            const k = key(pts[0], pts[pts.length - 1]);
            if (keep) drawn.add(k);
            else if (pts.length === 2 && drawn.has(k)) continue;
            for (const p of pts) {
              lo = [Math.min(lo[0], p[0]), Math.min(lo[1], p[1])];
              hi = [Math.max(hi[0], p[0]), Math.max(hi[1], p[1])];
            }
            if (keep) {
              seen.push(pts);
              const edge = viewEdge(kind, pts);
              if (edge) edges.push(edge);
            }
            d += pts.map((p, i) => `${i ? "L" : "M"}${r3(p[0])} ${r3(p[1])}`).join("");
          }
        }
        return d;
      };
      const w = s.wrapped;
      const visible = paths([out.VCompound(w), out.OutLineVCompound(w)], true);
      const tangent = paths([out.Rg1LineVCompound(w)], true);
      return { id, visible, tangent, hidden: "", anchor: anchorOf(seen), edges };
    });
    // Hidden edges once every body's seen ones are known. A body hidden
    // whole (inside a housing) still gets a spot a balloon can point at.
    bodies.forEach(([, s], i) => {
      let d = "";
      const under: [number, number][][] = [];
      const twice: [[number, number], [number, number]][] = [];
      for (const part of [out.HCompound(s.wrapped), out.OutLineHCompound(s.wrapped)]) {
        if (part.IsNull()) continue;
        for (const e of (cast(part) as AnyShape).edges) {
          oc.BRepLib.BuildCurves3d(e.wrapped as never);
          let { pts } = edgeSamples(e);
          if (pts.length === 2 && drawn.has(key(pts[0], pts[1]))) continue;
          // Straight hidden pieces drawn once, those on one line joined (see straightRun in viewLines.ts): a pocket's
          // front and back floor edges lie on one line seen from the front, and drawn twice, from opposite ends, came
          // out solid.
          const flat = flatRun(pts);
          if (flat) pts = flat;
          if (!result[i].anchor) under.push(pts);
          if (flat) twice.push(flat);
          else d += pts.map((p, j) => `${j ? "L" : "M"}${r3(p[0])} ${r3(p[1])}`).join("");
        }
      }
      for (const ab of mergeRuns(twice)) d += ab.map((p, j) => `${j ? "L" : "M"}${r3(p[0])} ${r3(p[1])}`).join("");
      result[i].hidden = d;
      if (!result[i].anchor && under.length) result[i].under = anchorOf(under);
    });
    out.delete();
    projector.delete();
    algo.delete();
    cam.delete();
    return { id: v.id, bodies: result, box: lo[0] <= hi[0] ? [lo, hi] : null };
  });
}

const r3 = (n: number) => String(Math.round(n * 1000) / 1000);

/** A thread as a drawing marks it: its round face's axis and length, and the radius of its thin line. */
type ThreadMark = { body: string; c: Vec3; a: Vec3; r: number; rc: number; t0: number; t1: number };

/** Where the threads are, on the plain bodies (a face that moved since its thread step is left unmarked). */
function threadMarks(threads: Extract<Feature, { type: "thread" }>[], ctx: Ctx): ThreadMark[] {
  const out: ThreadMark[] = [];
  for (const f of threads) {
    const body = ctx.bodies.get(f.face.body);
    if (!body) continue;
    try {
      const face = threadTarget(body, f);
      const cy = cylinderOf(face);
      if (!cy) continue;
      const a = norm(cy.a);
      const ts: number[] = [];
      for (const e of face.edges) for (const k of [0, 0.5, 1]) ts.push(dot(sub(e.pointAt(k).toTuple() as Vec3, cy.c), a));
      const inside = cy.s < 0;
      const depth = threadDepth(f.pitch, inside);
      out.push({ body: f.face.body, c: cy.c, a, r: cy.r, rc: inside ? cy.r + depth : cy.r - depth, t0: Math.min(...ts), t1: Math.max(...ts) });
    } catch {
      // Not found: no mark.
    }
  }
  return out;
}

/**
 * A thread's thin line in a view, as path data: along its axis, two lines at
 * the thread's depth (seen where the round face's outline is); looking down
 * it, three quarters of a circle (seen where its edge circle is).
 */
function threadLines(m: ThreadMark, v: ViewSpec, edges: ViewEdge[]): { d: string; seen: boolean } | null {
  const d = norm(v.dir);
  const X = norm(v.xAxis);
  const Y = cross(d, X);
  const to2 = (p: Vec3): [number, number] => [dot(p, X), -dot(p, Y)];
  const along = Math.abs(dot(m.a, d));
  const tol = Math.max(0.02, m.r * 0.02);
  if (along < 1e-6) {
    const p0 = to2(add(m.c, scale(m.a, m.t0)));
    const p1 = to2(add(m.c, scale(m.a, m.t1)));
    const u = norm([p1[0] - p0[0], p1[1] - p0[1], 0]);
    const n: [number, number] = [-u[1], u[0]];
    let path = "";
    let seen = false;
    for (const sgn of [1, -1]) {
      const off = (p: [number, number], r: number): [number, number] => [p[0] + n[0] * r * sgn, p[1] + n[1] * r * sgn];
      // The round face's outline on this side, among the seen straight edges.
      const o0 = off(p0, m.r);
      const across = (q: [number, number]) => Math.abs((q[0] - o0[0]) * n[0] + (q[1] - o0[1]) * n[1]);
      if (edges.some((e) => !("m" in e) && across(e.a) < tol && across(e.b) < tol)) seen = true;
      const [a, b] = [off(p0, m.rc), off(p1, m.rc)];
      path += `M${r3(a[0])} ${r3(a[1])}L${r3(b[0])} ${r3(b[1])}`;
    }
    return { d: path, seen };
  }
  if (along > 1 - 1e-6) {
    // The end the view looks at.
    const near = dot(m.a, d) > 0 ? m.t0 : m.t1;
    const c = to2(add(m.c, scale(m.a, near)));
    const seen = edges.some((e) => "m" in e && Math.abs(e.r - m.r) < tol && Math.hypot(e.c[0] - c[0], e.c[1] - c[1]) < tol);
    const n = 48;
    const pts = Array.from({ length: n + 1 }, (_, i) => {
      const t = (i / n) * 1.5 * Math.PI;
      return [c[0] + m.rc * Math.cos(t), c[1] - m.rc * Math.sin(t)];
    });
    return { d: pts.map((p, i) => `${i ? "L" : "M"}${r3(p[0])} ${r3(p[1])}`).join(""), seen };
  }
  return null;
}

/**
 * Points along a projected edge (y flipped, for the paper): a line's two
 * ends, a curve sampled finely enough to print - read from one curve adaptor
 * (a drawing of a big assembly has thousands of edges).
 */
function edgeSamples(e: Edge): { pts: [number, number][]; kind: "line" | "circle" | "other" } {
  const oc = getOC();
  const ad = new oc.BRepAdaptor_Curve(e.wrapped as never);
  try {
    const T = oc.GeomAbs_CurveType;
    const type = ad.GetType();
    const u0 = ad.FirstParameter();
    const u1 = ad.LastParameter();
    const at = (u: number): [number, number] => {
      const p = ad.Value(u);
      const r: [number, number] = [p.X(), -p.Y()];
      p.delete();
      return r;
    };
    if (type === T.GeomAbs_Line) return { pts: [at(u0), at(u1)], kind: "line" };
    // As many points as its length asks for (one every half millimetre, 8 to 96).
    let len = 0;
    let prev = at(u0);
    for (let i = 1; i <= 8; i++) {
      const q = at(u0 + ((u1 - u0) * i) / 8);
      len += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
      prev = q;
    }
    const n = Math.max(8, Math.min(96, Math.ceil(len / 0.5)));
    return { pts: Array.from({ length: n + 1 }, (_, i) => at(u0 + ((u1 - u0) * i) / n)), kind: type === T.GeomAbs_Circle ? "circle" : "other" };
  } finally {
    ad.delete();
  }
}

/** The colour of a body that has none of its own, as the view shows it (view/viewport.ts COLORS.body). */
const STEP_GREY = "#b9bec7";

/**
 * A name as a STEP file writes text: letters beyond plain ASCII as the file's own code for them (\X2\00E4\X0\ for ä,
 * \X4\0001F600\X0\ beyond that), as the standard asks. They were written as they were, and other programs showed a
 * name like "Träger" as odd letters. (The writer doubles a backslash of the name itself, and quotes.)
 */
function stepText(name: string): string {
  return name.replace(/[^\x20-\x7e]+/gu, (run) => {
    let out = "";
    let wide: boolean | null = null;
    for (const ch of run) {
      const c = ch.codePointAt(0)!;
      const w = c > 0xffff;
      if (w !== wide) out += (wide === null ? "" : "\\X0\\") + (w ? "\\X4\\" : "\\X2\\");
      wide = w;
      out += c.toString(16).toUpperCase().padStart(w ? 8 : 4, "0");
    }
    return out + "\\X0\\";
  });
}

/**
 * A STEP file of named, coloured bodies, written as the kernel library's own writer does it, but each colour given
 * as its exact light (red, green, blue from 0 to 1). The library's writer took the colour as a code of 255 steps of
 * light, too coarse for dark colours: they came back a few steps off after the file was read again.
 */
function writeSTEP(items: { shape: AnyShape; name: string; light: [number, number, number] }[]): Blob {
  const oc = getOC() as any;
  const doc = new oc.TDocStd_Document(new oc.TCollection_ExtendedString("XmlOcaf", true));
  const session = new oc.XSControl_WorkSession();
  const writer = new oc.STEPCAFControl_Writer(session, false);
  const progress = new oc.Message_ProgressRange();
  try {
    oc.XCAFDoc_ShapeTool.SetAutoNaming(false);
    const main = doc.Main();
    const tool = oc.XCAFDoc_DocumentTool.ShapeTool(main);
    const colours = oc.XCAFDoc_DocumentTool.ColorTool(main);
    for (const { shape, name, light } of items) {
      const node = tool.NewShape();
      tool.SetShape(node, shape.wrapped);
      oc.TDataStd_Name.Set(node, new oc.TCollection_ExtendedString(stepText(name), true));
      const c = new oc.Quantity_ColorRGBA(light[0], light[1], light[2], 1);
      colours.SetColor(node, c, oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf);
      c.delete();
    }
    tool.UpdateAssemblies();
    writer.SetColorMode(true);
    writer.SetLayerMode(true);
    writer.SetNameMode(true);
    oc.Interface_Static.SetIVal("write.surfacecurve.mode", 1);
    oc.Interface_Static.SetIVal("write.precision.mode", 0);
    oc.Interface_Static.SetIVal("write.step.assembly", 2);
    oc.Interface_Static.SetIVal("write.step.schema", 5);
    if (!writer.Perform(doc, "export.step", progress)) throw new Error("The STEP file could not be written");
    const file = oc.FS.readFile("/export.step");
    oc.FS.unlink("/export.step");
    return new Blob([file], { type: "application/STEP" });
  } finally {
    progress.delete();
    writer.delete();
    session.delete();
    doc.delete();
  }
}

export async function exportBodies(features: Feature[], format: ExportFormat, only?: string[], colors?: Record<string, string>, given?: Record<string, string>): Promise<Blob> {
  const { ctx, numbers } = await run(features);
  const shapes = [...ctx.bodies.entries()].filter(([id]) => !only || only.includes(id));
  if (shapes.length === 0) throw new Error("Nothing to export");
  const names = bodyNames(features, [...ctx.bodies.keys()], numbers);
  if (format === "mesh") {
    // As fine as the STL (the view's own mesh is coarser, for speed).
    const out = shapes.map(([id, s]) => {
      const m = printMesh(s);
      return { id, positions: Array.from(m.vertices), indices: Array.from(m.triangles) };
    });
    return new Blob([JSON.stringify(out)], { type: "application/json" });
  }
  // A body's colour goes into the STEP file with it, as it does into a 3MF: other programs show it. One with no
  // colour of its own is written in the app's own grey (left to the writer, every such body was marked red).
  // (The writer takes the colour's numbers for light as it is, not as a screen shows it, and writes them the
  // other way: given the colour as it is on screen, the file said a brighter one. It is given the light.)
  if (format === "step") {
    // (The light given exactly: rounded to 255 steps of light, a dark colour came back a few steps off.)
    const light = (hex: string) =>
      [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
    const ofBody = (id: string) => (colors?.[id] && /^#[0-9a-f]{6}$/i.test(colors[id]) ? colors[id] : STEP_GREY);
    // A body's name given in Items goes in with it, as into a 3MF (each was Body 1, Body 2... in the other program).
    const named = (id: string) => (typeof given?.[id] === "string" && given[id].trim()) || names.get(id)!;
    return writeSTEP(shapes.map(([id, shape]) => ({ shape, name: named(id), light: light(ofBody(id)) })));
  }
  // (Written here from the bodies' own meshes: OpenCascade's writer meshes them
  // all as one shape first - gigabytes for a body of thousands of faces.)
  return new Blob([binarySTL(shapes.map(([, s]) => printMesh(s))) as BlobPart], { type: "application/sla" });
}

/**
 * A body's mesh for printing - of a copy of it: meshed itself, the body kept
 * those triangles (ten times the view's, megabytes on a part of a few hundred
 * faces) for as long as it was there, and every later copy of it carried them.
 * Kept here with the body instead, for the next file made of it.
 */
const printMeshes = new WeakMap<Shape3D, FaceMesh>();
function printMesh(s: Shape3D): FaceMesh {
  let m = printMeshes.get(s);
  if (!m) {
    // (A thin wire wound many times - a spring - came out at 700 000 triangles, 35 MB, more than the app itself
    // takes back in: meshed again a little coarser until it is under that, still well within what a printer draws.)
    // Told first from a coarse mesh (quick, and small): each finer setting gives about 2.5 times the triangles,
    // and the finest is made only when it will be under that - made to find out, the spring's took a gigabyte, and
    // the engine's memory never shrinks. (One copy, its triangles taken off again between meshes.)
    const copy = deepCopy(s);
    const coarse = meshFaces(copy, 0.04, 0.12);
    meshOff(copy);
    const n = coarse.triangles.length / 3;
    if (n * 7 <= PRINT_MOST) m = meshFaces(copy, PRINT_TOLERANCE, PRINT_ANGLE);
    else if (n * 2.8 <= PRINT_MOST) m = meshFaces(copy, 0.02, 0.08);
    else m = coarse;
    meshOff(copy);
    printMeshes.set(s, m!);
  }
  return m!;
}

/**
 * How finely a mesh for printing (STL, 3MF) follows curved surfaces: within
 * 0.01 mm, and a facet per 0.05 rad (under 3°). Slicers draw each facet flat,
 * so round faces showed as polygons at the view's coarser setting.
 */
const PRINT_TOLERANCE = 0.01;
const PRINT_ANGLE = 0.05;
/** The most triangles a body's print mesh has, where a coarser one will do (what the app takes back in: 250 000). */
const PRINT_MOST = 240000;

export async function regenerate(features: Feature[], saved = false, refuse: string[] = [], stuck: string[] = []): Promise<RegenResult> {
  const t0 = performance.now();
  refusedIds = new Set(refuse);
  stuckIds = new Set(stuck);
  const { ctx, errors, numbers, notes, whole } = await run(features, saved);
  const names = bodyNames(features, [...ctx.bodies.keys()], numbers);
  const meshes: BodyMesh[] = [];
  for (const [id, shape] of ctx.bodies) {
    try {
      meshes.push(meshBody(id, names.get(id)!, shape));
    } catch (err) {
      if (isFault(err)) {
        // The last step that changed this body is the one whose result can't be shown.
        let k = cache.length - 1;
        while (k > 0 && cache[k - 1].ctx.bodies.get(id) === shape) k--;
        if (cache[k]) blame(cache[k].key);
        throw new KernelFault(features[k]?.id ?? baseId(id));
      }
      errors.push({ featureId: baseId(id), message: `Could not display body: ${errorText(err)}` });
      letGo(err);
    }
  }
  const sketchPlanes: Record<string, PlaneDef> = {};
  const sketchBoundaries: Record<string, SketchEntity[]> = {};
  // Sketches that follow a body: their curves where the engine put them (the page takes them as the sketch's own).
  let sketchEntities: Record<string, SketchEntity[]> | undefined;
  const asGiven = new Map(features.map((f) => [f.id, f]));
  let loops: Record<string, SketchEntity[]> | undefined;
  for (const [id, s] of ctx.sketches) {
    sketchPlanes[id] = s.plane;
    if (s.boundary.length) sketchBoundaries[id] = s.boundary;
    if (isLoop(id)) (loops ??= {})[id] = s.entities;
    const f = asGiven.get(id);
    if (f?.type === "sketch" && f.links?.length && s.entities !== f.entities && JSON.stringify(s.entities) !== JSON.stringify(f.entities)) (sketchEntities ??= {})[id] = s.entities;
  }
  return { bodies: meshes, errors, notes, sketchPlanes, sketchBoundaries, ...(sketchEntities ? { sketchEntities } : {}), ...(loops ? { loops } : {}), ...(whole ? { whole } : {}), planes: [...ctx.planes.values()], axes: [...ctx.axes.values()], ms: performance.now() - t0, ...(features.length && !rebuildStats.kept && !rebuildStats.reused ? { fromNothing: true } : {}) };
}

/**
 * Replay features in order. Results are cached per feature, keyed by the JSON
 * of every feature up to it, so editing feature k only rebuilds k onwards.
 */
/** The solids of the last rebuild (for tests that check the real geometry, not just its mesh). */
let lastBodies: Map<string, Shape3D> = new Map();
export function debugBodies(): Map<string, Shape3D> {
  return lastBodies;
}

/** The steps being built (what a step's message may look back on). */
let runFeatures: Feature[] = [];

async function run(features: Feature[], saved = false) {
  runFeatures = features;
  stepsNow = new Set(features.map((f) => f.id));
  // The threads of this build only: filled in step by step, below.
  threadsCut.clear();
  threadsScaled.clear();
  {
    const oc = getOC();
    firstBuild = !usedEngines.has(oc) && !cache.length && !savedCache.length && !alsoCache.length && !partCache.length && !pastCaches.length;
    usedEngines.add(oc);
  }
  useSafeBooleans();
  useReleases();
  // Steps after the History's breakpoint: off, like suppressed ones.
  if (features.some((f) => f.rolledBack)) features = features.map((f) => (f.rolledBack && !f.suppressed ? { ...f, suppressed: true } : f));
  // Edit Freeform steps: put into the freeforms they edit (those build with the new cage).
  features = applyFreeformEdits(features);
  editable = new Set(features.filter((f) => (f.type === "freeform" || f.type === "faceFreeform") && !f.suppressed).map((f) => f.id));
  const errors: FeatureError[] = [];
  const notes: FeatureError[] = [];
  let ctx: Ctx = fork({ bodies: new Map(), sketches: new Map(), planes: new Map(), axes: new Map(), freeforms: new Map(), sweeps: new Map(), links: new Map(), made: new Map(), repeats: new Map() });
  // The steps built on one side of a mirror or a pattern of features (what they do is matched on the other sides).
  const sides = featureLinks(features);
  switchedOff = new Set(features.filter((f) => f.suppressed).map((f) => f.id));
  const off = [...switchedOff].sort().join();
  // The steps as last rebuilt (by step, wherever in the list they are now).
  const before = new Map<string, CacheEntry>();
  for (const e of [...cache, ...savedCache, ...alsoCache, ...partCache]) if (e.id && !before.has(e.id)) before.set(e.id, e);
  lastYield = performance.now();
  rebuildStats.ran = rebuildStats.kept = rebuildStats.reused = 0;
  smoothSteps = new Set(features.filter((f) => f.type === "faceFreeform").map((f) => f.id));
  let key = "";
  const next: CacheEntry[] = [];
  let hit = true;
  // Which of a step's faces is which, for the steps so far (a step looking for
  // the face it was built on asks; so does the mesh, for what gets picked next).
  const origins = new Map<string, OriginOf>();
  setOrigins(origins);

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    // Chained hashes, not the text itself: a key holding every step's JSON
    // grew with the square of the project (an import's megabytes in each one).
    // (A step's `whole` is what it worked out the first time, taken in by the
    // page: not a change to build again for.)
    const text = JSON.stringify((f.type === "boolean" || f.type === "delete") && f.whole ? { ...f, whole: undefined } : f, shortBig);
    const json = `${hash53(text, 3)}.${text.length}`;
    key = chainKey(key, text);
    let cached: CacheEntry | undefined = !hit || refusedIds.has(f.id) ? undefined : cache[i]?.key === key ? cache[i] : savedCache[i]?.key === key ? savedCache[i] : alsoCache[i]?.key === key ? alsoCache[i] : partCache[i]?.key === key ? partCache[i] : pastCaches.find((p) => p[i]?.key === key)?.[i];
    // (Refused before, by the page's word, and not now: built, not its refusal kept.)
    if (isRefusal(cached?.error) && !crashed.has(key)) cached = undefined;
    hit = !!cached;
    let entry: CacheEntry;
    const was = before.get(f.id);
    if (cached) {
      entry = cached;
      rebuildStats.kept++;
    } else if (was && !f.suppressed && !crashed.has(key) && !refusedIds.has(f.id) && !isRefusal(was.error) && unchangedFor(was, json, ctx, off)) {
      // Something before it changed, but nothing it read: its result as it was, on the model as it is now.
      const out = fork(ctx);
      for (const [kind, k, v, there] of was.delta!) {
        if (there) Map.prototype.set.call(out[kind], k, v);
        else Map.prototype.delete.call(out[kind], k);
      }
      entry = { ...was, key, ctx: out, input: ctx };
      rebuildStats.reused++;
    } else {
      // A step to build. (Not one switched off or rolled back: those take no time, and a rebuild stopped at one
      // had built everything there was to build - nothing was shown of it.) The page is told which, as it begins:
      // a Stop that has to throw the engine away then knows where it was - told only now and then, the first step
      // of a rebuild was never named, and a project whose slow step came first could not be stopped. Now and then
      // other work is let in - a Stop asked for, between two steps (a step itself can't be broken off). What is
      // built so far is kept: asked again, it carries on from here.
      if (!f.suppressed) {
        stepNow = f.id;
        onStep?.(f.id);
        if (performance.now() - lastYield > 40) {
          await pause();
          lastYield = performance.now();
        }
        if (stopFor !== null && stopFor === rebuilding) {
          stopFor = null;
          partCache = next;
          throw new Stopped(f.id);
        }
      }
      const out = fork(ctx);
      entry = { key, ctx: out, id: f.id, json, off, input: ctx };
      rebuildStats.ran++;
      if (!f.suppressed) {
        const reads: Reads = { one: new Map(), all: new Set(), written: new Set() };
        entry.reads = reads;
        try {
          editNotes.length = 0;
          sameSizesAgain();
          if (crashed.has(key)) throw new Error(crashed.get(key));
          if (refusedIds.has(f.id)) throw new Error(stuckIds.has(f.id) ? stuckText(f) : faultText(f, ctx));
          if (damaged(f)) throw new Error(DAMAGED_TEXT);
          reading = reads;
          const touched = touchedBodies(f, ctx);
          // An edit works on copies of the bodies it may touch: OpenCascade is
          // allowed to adjust the shapes it is given, and the earlier steps'
          // results (kept in the cache) must never change - not even when this
          // step fails. Bodies it leaves alone get their originals back.
          const copies = new Map<string, Shape3D>();
          if (GUARDED.has(f.type)) {
            for (const id of touched) {
              const b = out.bodies.get(id);
              if (!b || out.freeforms.has(id)) continue;
              // (Faces moved as one piece, the body already taken apart for them: it is only read - a drag's every
              // step made a copy of the whole body.)
              if (f.type === "moveFace" && f.faces?.length && groupPartsKept.get(b)?.key === JSON.stringify(f.faces)) continue;
              const c = deepCopy(b);
              copiedFrom.set(c, b);
              inheritTags(b, c);
              // (The same shape: its volume is known - a big body's, measured
              // again on every step's copy, was a quarter of a small cut's time.)
              const v = volumes.get(b);
              if (v !== undefined) volumes.set(c, v);
              copies.set(id, c);
              out.bodies.set(id, c);
            }
          }
          await apply(f, out);
          // Offset Face cut in as deep as the body is thick, or deeper: the whole body was taken away, without a word.
          if (f.type === "extrude" && f.source.kind === "face" && f.mode !== "new" && f.target === f.source.face.body && ctx.bodies.has(f.target) && !out.bodies.has(f.target))
            throw new Error("That cuts in as deep as the body is thick, so nothing of it would be left - try a smaller value");
          entry.origin = originsOf(f, out);
          reading = null;
          if (entry.origin) origins.set(f.id, entry.origin);
          for (const [id, c] of copies) if (out.bodies.get(id) === c) out.bodies.set(id, ctx.bodies.get(id)!);
          // Nothing kilometres across, or away: a typo (a size with six noughts
          // too many), and more than the engine or the view can work with.
          for (const [id, after] of out.bodies) {
            if (after === ctx.bodies.get(id)) continue;
            // (The quick box first - never smaller than the body: its exact one, up to a second for a curved body
            // and asked after every step, only for a body that may be over a limit.)
            let lo: number[], hi: number[];
            try {
              [lo, hi] = looseBox(after) as [number[], number[]];
              if (!(Math.max(...lo.map(Math.abs), ...hi.map(Math.abs)) < MAX_REACH) || Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) < 1e-2) [lo, hi] = after.boundingBox.bounds;
            } catch (err) {
              // Nothing left of the body (a hole wider than it, a cut as deep as it): it has no box, and the kernel
              // says so with an error. Said as what it is. (Left as the kernel's error, the step said it was given
              // a length of zero.)
              if (isFault(err) || !isEmpty(after)) throw err;
              letGo(err);
              if (!GUARDED.has(f.type)) throw new Error(NOTHING_LEFT);
              [lo, hi] = [[1, 1, 1], [-1, -1, -1]];
            }
            const reach = Math.max(...lo.map(Math.abs), ...hi.map(Math.abs));
            // (An empty result has an upside-down box: left to the checks below.)
            if (lo[0] <= hi[0] && !(reach < MAX_REACH)) throw new Error("This would reach more than 10 km from the origin - check its values (a typo?)");
            // ...and nothing scaled away to a speck (a factor of 0.0000008).
            if (lo[0] <= hi[0] && Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) < 1e-4) throw new Error("This would be smaller than a ten-thousandth of a mm - check its values (a typo?)");
          }
          // Every edit of a solid ends in one: checked (and tidied) before it counts.
          if (GUARDED.has(f.type)) {
            for (const [id, after] of [...out.bodies]) {
              const before = ctx.bodies.get(id);
              if (after === before) continue;
              // A freeform left as an open surface (a sheet) isn't a solid to check; a solid
              // freeform is - its edits are checked like any body's.
              if (before && (out.freeforms.has(id) || ctx.freeforms.has(id)) && !subShapes(before, "SOLID").length) continue;
              // Offsetting a face of the body itself is a face move: it doesn't split it either.
              const inPlace = f.type === "extrude" && f.source.kind === "face" && f.mode !== "new" && f.target === f.source.face.body;
              let kept: Shape3D | null;
              try {
                kept = guardEdit(before, after, !NO_SPLIT.has(f.type) && !inPlace, f.type !== "fillet" && f.type !== "chamfer");
              } catch (err) {
                // Rounds or chamfers that tear the body open ran into each other (a
                // cookie cutter's 1.2 wall, both its top edges rounded 1): a flat face
                // patched over the gap isn't what was asked for - said, not repaired.
                if ((f.type === "fillet" || f.type === "chamfer") && !isFault(err) && /tear the body open/.test(errorText(err))) throw new Error(f.type === "fillet" ? EDGES_CLASH.replace("@", "rounds") : EDGES_CLASH.replace("@", "chamfers"));
                // A round face that bulges out (a corner's round, a slot's round end) offset in: the faces it ran smoothly
                // into no longer meet it. "Would break the body into pieces" was said, which it would not.
                if (inPlace && f.type === "extrude" && f.source.kind === "face" && before && !isFault(err) && /into pieces/.test(errorText(err)) && (f.mode === "cut" || (f.mode !== "join" && f.distance < 0))) {
                  let bulges = false;
                  try {
                    bulges = (cylinderOf(resolveFace(before, f.source.face))?.s ?? 0) > 0;
                  } catch {
                    // (not found: as it was said)
                  }
                  if (bulges) throw new Error(ROUND_IN);
                }
                // A shell that came out torn or broken: its walls ran into each other ("would tear the body open" said nothing of walls).
                // A sweep with round corners whose profile reaches across a sharp corner of the path (a tube drawn a little
                // off the path, towards the inside of the bend): it runs into itself there. "Try a smaller value, or
                // another face" was all that was said; mitred, it builds.
                if (f.type === "sweep" && !isFault(err) && f.corner !== "mitre" && /tear the body open/.test(errorText(err))) {
                  const spine = out.sweeps.get(f.id);
                  if (spine && sharpCorners(spine)) throw new Error("The sweep runs into itself at a sharp corner of the path (the profile reaches across the corner) - set Corners to Mitre, or round the corner (a small fillet in the path's sketch)");
                }
                // A closed loop of profiles with corners (squares round an axis) and no centre line: carried round
                // through their middles it came out torn open, and "try a smaller value" was all that was said. Along a
                // centre line picked as its guide, it builds.
                if (f.type === "loft" && f.closed && !f.guide && !isFault(err) && /tear the body open/.test(errorText(err)))
                  throw new Error("These profiles can't be carried round a closed loop by themselves - draw the loop's centre line through them and pick it as the Centre line");
                if (f.type !== "shell" || isFault(err)) throw err;
                if (before && stretchedUnevenly(f.id, id, before)) throw new Error(STRETCHED_SHELL);
                throw new Error(/break the body into pieces/.test(errorText(err)) ? SHELL_LOOSE : WALLS_CLASH);
              }
              // Cut away to dust: the body is gone.
              if (kept) out.bodies.set(id, kept);
              else out.bodies.delete(id);
            }
          }
          // Built on one side of a mirror or a pattern of features: the same on its other sides.
          const linked = sides.get(f.id);
          if (linked?.length) {
            reading = reads;
            try {
              matchSides(ctx, out, linked);
            } finally {
              reading = null;
            }
          }
          // Which step made each face: kept from what it was made from, this step's own otherwise.
          // (Bodies the step names; the others were only there - see tagBody.)
          const named = touchedBodies(f, ctx, false);
          const from = [...named.map((id) => ctx.bodies.get(id)!), ...named.flatMap((id) => (copies.has(id) ? [copies.get(id)!] : []))];
          const others = touched.filter((id) => !named.includes(id)).map((id) => ctx.bodies.get(id)!);
          for (const [id, body] of out.bodies) {
            const was = ctx.bodies.get(id);
            if (body !== was) tagBody(body, f.id, was ? [was, ...from] : from, was ? others.filter((o) => o !== was) : others);
          }
          // Linked bodies: the others of a changed one's group follow it. (Any change among the links is a change
          // for this step: it is built again then.)
          // (A pattern of a hole changes its body's shape, as a cut does: the body's linked ones follow.)
          if (f.type !== "transform" || f.hole || f.steps?.length) {
            reads.all.add("links");
            followLinks(f.id, ctx, out);
          }
          // What it did to the bodies that were there (a mirror or a pattern of this feature repeats it).
          {
            const did: { body: string; before: Shape3D; after: Shape3D }[] = [];
            for (const [id, after] of rawEntries(out.bodies)) {
              const before = rawGet(ctx.bodies, id);
              if (before && before !== after) did.push({ body: id, before, after });
            }
            if (did.length) Map.prototype.set.call(out.made, f.id, did);
          }
          if (editNotes.length) entry.note = [...new Set(editNotes)].join(" ");
          // Anything but a move/scale changing a freeform body makes it an ordinary body.
          if (f.type !== "freeform" && f.type !== "transform") for (const id of [...out.freeforms.keys()]) if (out.bodies.get(id) !== ctx.bodies.get(id)) out.freeforms.delete(id);
        } catch (err) {
          reading = null;
          if (isFault(err)) {
            blame(key, faultText(f, ctx));
            console.error(err);
            throw new KernelFault(f.id);
          }
          // (The kernel's own error: what it says chooses the words, where they tell more; then it is let go.)
          entry.error = kernelRefusal(f.type, err) ?? errorText(err);
          // A body swept round a sharp corner of its path (a bent rod, rounded or mitred there) can't be hollowed, at any
          // thickness: "try a smaller thickness" or "a thinner wall" was all that was said.
          // (A ring swept so: said plainly, not told to sweep a ring, which it is.)
          const swept = f.type === "shell" ? sweptRoundCorner(ctx.bodies.get(f.body), ctx) : null;
          if (swept) entry.error = sweptRing(features.find((g) => g.id === swept), ctx) ? SHELL_RING_CORNER : SHELL_SWEEP_CORNER;
          letGo(err);
          const sketches = f.type === "sketch" ? new Noted("sketches", ctx.sketches) : ctx.sketches;
          if (f.type === "sketch") Map.prototype.set.call(sketches, f.id, { ...f, boundary: [] });
          entry.ctx = { ...ctx, sketches };
        }
        if (!entry.error) {
          entry.thread = threadsCut.get(f.id);
          entry.scaled = threadsScaled.get(f.id);
        }
        // What it changed in the model (and each of those as it was is something it went by).
        entry.delta = [];
        for (const kind of KINDS) {
          const [a, b] = [entry.ctx[kind] as Map<string, unknown>, ctx[kind] as Map<string, unknown>];
          if (a === b) continue;
          for (const k of new Set([...rawEntries(a).map((x) => x[0]), ...rawEntries(b).map((x) => x[0])])) {
            if (rawGet(a, k) === rawGet(b, k) && rawHas(a, k) === rawHas(b, k)) continue;
            entry.delta.push([kind, k, rawGet(a, k), rawHas(a, k)]);
            if (!reads.one.has(`${kind}|${k}`)) reads.one.set(`${kind}|${k}`, rawGet(b, k));
          }
        }
      }
    }
    // The thread's record of the step as it is in this build - built now, or taken from an earlier build. (Kept
    // from whichever version of the step was built last, a thread's pitch changed and put back by Undo, or tried
    // in a preview and cancelled, left the other pitch here: a clearance hole was cut with it round the bolt, and
    // touched it. A scale put back the same way was not known as one, and the cut broke the engine down.)
    if (entry.thread) threadsCut.set(f.id, entry.thread);
    else threadsCut.delete(f.id);
    if (entry.scaled) threadsScaled.set(f.id, entry.scaled);
    else threadsScaled.delete(f.id);
    if (entry.origin) origins.set(f.id, entry.origin);
    if (entry.error) errors.push({ featureId: f.id, message: entry.error });
    if (entry.note && !entry.error) notes.push({ featureId: f.id, message: entry.note });
    ctx = entry.ctx;
    next.push(entry);
  }
  // (The project's own versions only - not a tool's previews; another project's let go, their bodies with them.)
  // (And not the same version again - asked for twice at the start, after Play: it would take another's place.)
  const sameVersion = (p: CacheEntry[]) => p.length === next.length && p[p.length - 1]?.key === next[next.length - 1]?.key;
  if (saved && savedCache.length && savedCache !== next && !sameVersion(savedCache)) {
    const same = savedCache.some((e) => !!e.id && stepsNow.has(e.id));
    // As many as there is room for, the last used first. (Not the version undone or redone to: it is the project now
    // - kept twice over, it took the place of one still to come, and Undo pressed again and again went back two
    // versions at once at most.)
    const t = performance.now();
    const keep = same ? keepVersions([savedCache, ...pastCaches.filter((p) => p !== savedCache && !sameVersion(p))], next, (s) => meshCache.get(s)) : { kept: [], costs: [] };
    pastCaches = keep.kept;
    pastCosts = keep.costs;
    pastMs = performance.now() - t;
  }
  cache = next;
  if (saved) savedCache = next;
  partCache = [];
  lastBodies = ctx.bodies;
  // Steps that don't say yet which patterns they used whole: as they were made.
  let whole: Record<string, string[]> | undefined;
  features.forEach((f, i) => {
    // (A move, mirror or pattern, or a split: only one that names copies of a pattern - of one body alone there is
    // nothing to keep.)
    if (f.type !== "boolean" && f.type !== "delete" && f.type !== "transform" && f.type !== "split") return;
    const named = f.type === "transform" ? (f.hole || f.steps?.length ? [] : f.bodies) : f.type === "split" ? (f.tools ?? []) : null;
    if ((named && !named.some((b) => copyOf(b))) || f.whole || f.suppressed) return;
    // (A join, cut or intersect: its body too - the original of a row joined with all its copies is a whole row.)
    const ids: unknown = f.type === "boolean" ? (Array.isArray(f.tools) ? [f.target, ...f.tools] : f.tools) : f.type === "split" ? f.tools : f.bodies;
    const there = next[i]?.input?.bodies;
    // (Not for a step that failed: its saved values may be damaged.)
    if (there && !next[i].error && Array.isArray(ids) && ids.every((x) => typeof x === "string")) (whole ??= {})[f.id] = wholeOf(ids, new Set(rawEntries(there).map(([k]) => k)));
  });
  // Bodies are numbered in the order they first appeared (a body that's
  // deleted later keeps its number used, so the others don't change names).
  const numbers = new Map<string, number>();
  for (const e of next) for (const id of e.ctx.bodies.keys()) if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
  return { ctx, errors, numbers, notes, whole };
}

async function apply(f: Feature, ctx: Ctx): Promise<void> {
  const { bodies } = ctx;
  switch (f.type) {
    case "sketch": {
      const plane = f.attachedTo ? followFace(f, bodies) : f.onPlane ? followPlane(f, ctx) : f.plane;
      // On a face, the face outline takes part in regions: a line across the face splits it. (A 3D Sketch sketch: the
      // outline of the body's flat faces its lines lie on - a line from one of a face's corners to another makes,
      // with the face's edges, shapes of it to extrude.)
      const outline = f.attachedTo ? faceBoundary(f.attachedTo, plane, bodies) : drawnOnOutline(f.entities, plane, bodies);
      // Offsets of the outline, made from it as it is now (they follow the face).
      const boundary = [...outline, ...outlineOffsetCurves(outline, f.outlineOffsets)];
      // Curves that follow a body's edge go where it is now, the rest by its dimensions to them.
      const entities = f.links?.length ? followEdges(f, plane, bodies) : f.entities;
      const state: SketchState = { ...f, entities, plane, boundary };
      // The same sketch as last time, to the last digit (the page took the
      // curves the engine moved as the sketch's own): it is that one, and
      // the steps made from it have nothing new to read.
      const text = JSON.stringify(state);
      const was = sketchWas.get(f.id);
      if (was?.text === text) ctx.sketches.set(f.id, was.state);
      else {
        sketchWas.set(f.id, { text, state });
        ctx.sketches.set(f.id, state);
      }
      // A 3D Sketch's lines lying flat together off its plane close shapes there: each such plane a sketch of its own
      // for them (see loopPlanes), facing out of the body they are drawn on.
      // (Its own only, and not as a reading of every sketch: the step would be built again whenever any sketch changed.)
      for (const k of [...Map.prototype.keys.call(ctx.sketches)] as string[]) if (k.startsWith(f.id + LOOP)) ctx.sketches.delete(k);
      const now = ctx.sketches.get(f.id)!;
      if (now.entities.some((e) => e.kind === "spline" && !!e.on && !onPlane(e))) {
        const drawnOn = [...new Set(now.entities.flatMap((e) => (e.kind === "spline" && e.on ? [e.on] : [])))].map((b) => bodies.get(b));
        const key = text;
        let loops = loopsWas.get(f.id);
        if (!loops || loops.key !== key || loops.bodies.length !== drawnOn.length || loops.bodies.some((b, i) => b !== drawnOn[i])) {
          const planes = loopPlanes(f.id, plane, now.entities, (pl, at, id) => {
            const body = bodies.get(id);
            if (!body) return false;
            const step = Math.max(sizeOf(body) * 1e-4, 1e-4);
            const [ahead, behind] = insideOf(body, [add(at, scale(pl.normal, step)), add(at, scale(pl.normal, -step))]);
            return ahead && !behind;
          });
          // (Each as one state, kept: the steps made from it find it the same while nothing changed.)
          loops = { key, bodies: drawnOn, planes: planes.map((l) => ({ ...now, id: l.id, plane: l.plane, entities: l.entities, boundary: [], attachedTo: undefined, onPlane: undefined, links: undefined, constraints: undefined, outlineOffsets: undefined, fills: undefined, repeats: undefined, refs: undefined })) };
          loopsWas.set(f.id, loops);
        }
        for (const l of loops.planes) ctx.sketches.set(l.id, l);
      }
      return;
    }

    case "extrude": {
      const ext = f.extent ?? "distance";
      if (ext === "distance" && Math.abs(f.distance) < 1e-6) throw new Error("Distance is zero");
      if (ext === "to" && f.symmetric) throw new Error("Up to works one way only - switch Sides back to One side");
      if (ext === "to" && !f.to?.face && !f.to?.plane) throw new Error("Pick the face or plane it goes up to");
      // Where it starts: at the shape, or `start` from it along its normal.
      const startFaces = () => {
        const src = sourceFaces(f.source, ctx);
        return f.start ? src.map(({ face, normal }) => ({ face: face.clone().translate(scale(normal, f.start!)) as Face, normal })) : src;
      };
      // Up to: the face (where it is now) or the plane it stops at.
      const upTo = ext === "to" ? extrudeTarget(f.to!, ctx) : null;
      // How far: the distance, or far enough to come out of everything (the way the distance's sign says, or towards the target).
      let distance = f.distance;
      if (ext === "through" && !ctx.bodies.size) throw new Error("Through all goes through the bodies there are - there are none yet: set a Distance");
      if (ext !== "distance") {
        const src = startFaces();
        const reach = reachOf(ctx, src.map((s) => s.face as unknown as Shape3D), upTo?.shape);
        const n = src[0]?.normal ?? [0, 0, 1];
        const c = src[0]?.face.center.toTuple() as Vec3 | undefined;
        let way = upTo && c ? Math.sign(dot(sub(upTo.point, c), n)) || 1 : Math.sign(f.distance) || 1;
        distance = way * reach;
        // Up to a plane (or a flat face's plane): the way it goes is where the line from the shape meets the plane, and
        // it goes far enough to get there. A plane along the way it goes is never met. (A plane standing beside the
        // shape gave a block as tall as everything's span, one through it half of one; a tilted plane whose point was
        // on the other side, or a steep one met far off, gave a block of the wrong height, and nothing said.)
        const pl = upTo?.plane;
        if (pl && c) {
          const k = dot(n, pl.normal);
          if (Math.abs(k) < 1e-6) throw new Error("That face or plane runs along the way it goes, so it never gets there - pick one across its way");
          way = Math.sign(dot(sub(pl.origin, c), pl.normal) / k) || 1;
          let far = 0;
          for (const s of src) {
            const [a, b] = (s.face as unknown as Shape3D).boundingBox.bounds;
            for (let i = 0; i < 8; i++) {
              const p: Vec3 = [(i & 1 ? b : a)[0], (i & 2 ? b : a)[1], (i & 4 ? b : a)[2]];
              far = Math.max(far, dot(sub(pl.origin, p), pl.normal) / (way * k));
            }
          }
          distance = way * Math.max(reach, far * 1.001 + 0.01);
        }
        // Sides leaning in: only as long as it has to be to get there (at twice everything's span a small shape's
        // sides met long before, and Through all or Up to with a draft was refused for a pocket in a plain block).
        if (f.draft && f.draft > 0 && c) {
          const along = (p: Vec3) => (f.symmetric ? Math.abs(dot(sub(p, c), n)) : way * dot(sub(p, c), n));
          const corners = (s: Shape3D): Vec3[] => {
            const [a, b] = s.boundingBox.bounds;
            return [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [(i & 1 ? b : a)[0], (i & 2 ? b : a)[1], (i & 4 ? b : a)[2]] as Vec3);
          };
          let need = 0;
          const pl = upTo?.plane;
          if (pl) {
            // Each corner of the shapes carried along the normal until it meets the plane.
            const k = way * dot(n, pl.normal);
            for (const s of src) for (const p of corners(s.face as unknown as Shape3D)) need = Math.max(need, Math.abs(k) > 1e-9 ? dot(sub(pl.origin, p), pl.normal) / k : Infinity);
          } else for (const s of [...ctx.bodies.values(), ...(upTo ? [upTo.shape] : [])]) for (const p of corners(s)) need = Math.max(need, along(p));
          if (need > 0 && Number.isFinite(need)) distance = way * Math.min(Math.abs(distance), need * 1.001 + 0.01);
        }
        // Through all adding a body or joining (a pin through a plate): it ends where the last body in its way ends. It
        // ran on twice everything's span past it, a rod standing far out of the plate. With no body that way (out of a
        // top face): said (a tower 70 high was made).
        const adds = f.mode === "new" || f.mode === "join" || (f.mode === "auto" && way > 0 && (!!f.target || !!f.byDirection));
        if (ext === "through" && !f.draft && adds && c) {
          const far = throughEnd(startFaces(), distance, !!f.symmetric, c, n, ctx);
          if (!(far > 1e-6)) throw new Error("Through all goes through the bodies in its way - there are none that way: Flip direction, or set a Distance");
          distance = way * far;
        }
      }
      const plain = ext === "distance" && !f.start && !f.draft;
      // (A point just inside each shape's own solid, in the order the shapes were picked: which body is which.)
      const apartFrom = (): Vec3[] | undefined =>
        f.separate
          ? startFaces().map(({ face, normal }) => add(pointOnFace(face as unknown as Shape3D, face).p, scale(normal, (Math.sign(distance) || 1) * Math.min(1e-3, Math.abs(distance) / 2))))
          : undefined;
      // Pushing/pulling a face of its own body offsets it: the neighbouring faces
      // extend along their own surfaces (a round side stays round).
      const tapered = f.taper !== undefined && Math.abs(f.taper - 1) > 1e-9;
      if (tapered && f.symmetric) throw new Error("Taper works one way only - switch Sides back to One side");
      if (tapered) {
        // Sides leaning in (or out): each shape's outline to a scaled copy at the far end.
        // Pieces that meet are one shape first: a circle drawn on a small face
        // is split by the face's outline into a disc and a ring round it (the
        // ring was refused as "a shape with a hole", and each piece would have
        // shrunk towards its own middle).
        if (ext !== "distance" || f.draft) throw new Error("Taper end % works with a set distance and no draft - set Taper end back to 100%");
        const src = startFaces();
        const parts = mergedFaces(src.map((s) => s.face), src[0]?.normal ?? [0, 0, 1]).map((face) => ({ face, normal: src[0].normal })).map(({ face, normal }) => {
          // (replicad's outerWire() and innerWires() free the face they're asked
          // of: they're asked of copies.)
          const c = face.center.toTuple() as Vec3;
          if (face.clone().innerWires().length) throw new Error("Taper works on shapes without holes");
          const w0 = face.clone().outerWire();
          const k = Math.max(0.002, f.taper!);
          // Straight-edged shapes: flat sides (a loft makes them curved surfaces,
          // and then nothing that needs a flat face - sketch on it, move it - works).
          const flat = taperedPrism(face, c, normal, k, distance);
          if (flat) return flat;
          const w1 = w0.clone().scale(k, c).translate(scale(normal, distance));
          try {
            return loft([w0, w1], { ruled: true }) as Shape3D;
          } catch {
            throw new Error("This shape can't be tapered");
          }
        });
        combine(f.id, f.mode, f.target, fuseAll(parts), distance < 0, ctx, apartFrom());
        return;
      }
      if (plain && f.source.kind === "face" && f.mode !== "new" && f.mode !== "intersect" && f.target === f.source.face.body && !f.symmetric) {
        const body = need(bodies, f.target);
        const face = resolveFace(body, f.source.face);
        const d = f.mode === "cut" ? -Math.abs(f.distance) : f.mode === "join" ? Math.abs(f.distance) : f.distance;
        // The end of a sweep pushed in: shortened along its path, the new end
        // square to the path there (not the old end's plane slid along).
        const trimmed = d < 0 ? trimSweepEnd(body, face, -d, ctx) : null;
        if (trimmed) {
          bodies.set(f.target, staysClosed(body, trimmed));
          return;
        }
        // A straight push (Add) or cut from `from`, `len` long the way the face looks, the face's pocket or boss taken out
        // first when `fill`: true when that left the body as whole and sound as it was (else it is as it was) - and, when
        // `same`, with no more faces than it had (a side or a round the face's neighbour carried on in two, a seam).
        const pushStraight = (from: Face, len: number, fill: boolean, same = false): boolean => {
          try {
            const n = norm(face.normalAt().toTuple() as Vec3);
            const solid = basicFaceExtrusion(from, new Vector(n).multiply(len)) as Shape3D;
            if (fill) {
              const filled = deleteBodyFaces(body, [face, ...wallsOf(body, face)]);
              if (subShapes(filled, "SOLID").length !== subShapes(body, "SOLID").length || !shapeValid(filled)) return false;
              bodies.set(f.target!, filled);
            }
            combine(f.id, d > 0 ? "join" : "cut", f.target, solid, d < 0, ctx);
            const out = bodies.get(f.target!);
            if (out && subShapes(out, "SOLID").length === subShapes(body, "SOLID").length && shapeValid(out) && (!same || out.faces.length <= body.faces.length)) return true;
          } catch {
            // (as it was)
          }
          bodies.set(f.target!, body);
          return false;
        };
        try {
          // A pocket's floor pulled out as far as its rim or further: not the face moved on its own (past the walls'
          // end there is nothing to carry them on, and what came of it could keep the old walls inside the body).
          if (d > 0 && face.geomType === "PLANE") {
            const rise = wallsRise(body, face);
            if (rise !== null && d >= rise - sizeOf(body) * 1e-6) throw new Error(PAST_SIDES);
          }
          // A boss's top with straight sides pushed back as far as its foot or further: a straight cut is what that
          // makes, exactly (moved on its own, bits of its old side were left standing).
          const drop = d < 0 && face.geomType === "PLANE" ? wallsDrop(body, face) : null;
          if (drop !== null && -d >= drop - sizeOf(body) * 1e-6) throw new Error(OFFSET_BROKE);
          // Any flat face with straight sides (and no round on them: it would be left in two): a straight push or cut,
          // exact.
          if (face.geomType === "PLANE" && !hasBlends(body, face) && straightWalls(face, body)) {
            // A boss made taller, a pocket deeper: the boss or pocket taken out and made again, the new length, from
            // where its sides end - one side, as it was (the push added to it left its side in two, a seam round it).
            const level = evenWalls(body, face, d > 0 ? -1 : 1);
            const n = norm(face.normalAt().toTuple() as Vec3);
            if (level !== null && pushStraight(face.clone().translate(scale(n, d > 0 ? -level : level)) as Face, d > 0 ? level + d : d - level, true, true)) return;
            if (pushStraight(face.clone(), d, false, true)) return;
          }
          const out = staysClosed(body, offsetFace(body, face, d));
          // Pushed back less than that, the top and its sides are all there is to change: more faces than before are
          // bits of the old side left standing (thin strips at an ellipse's tip) - the straight cut again.
          if (drop !== null && out.faces.length > body.faces.length) throw new Error(OFFSET_BROKE);
          // Hair-thin faces left behind (a face pushed over a fillet): a straight push is cleaner.
          if (face.geomType === "PLANE" && slivers(out) > slivers(body)) throw new Error("slivers");
          // Pulled out past where its sides end (a pocket's floor brought up out of the body, flush or beyond): the face
          // moved on its own comes apart or doesn't close. A straight push from it, added, is what was meant - as New
          // and then Union gave.
          // Moved on its own it broke the body (in pieces, or faces that don't meet - a thin ellipse boss's top pushed
          // back, its side carried down): a pocket's floor pulled out is the pocket filled and a push added; any other
          // flat face, a straight push or cut (below). Found here, not after the step: then it was only refused.
          if (face.geomType === "PLANE" && (subShapes(out, "SOLID").length > subShapes(body, "SOLID").length || (shapeValid(body) && !shapeValid(out)))) throw new Error(d > 0 && wallsRise(body, face) !== null ? PAST_SIDES : OFFSET_BROKE);
          bodies.set(f.target, out);
          return;
        } catch (err) {
          if (err instanceof Error && err.message === PAST_SIDES) {
            const starts = startFaces();
            let solid = fuseAll(starts.map(({ face: s, normal }) => basicFaceExtrusion(s, new Vector(normal).multiply(d)) as Shape3D));
            // (Its sides all ending at one level: where the pocket was filled, the push starts there - started at the
            // floor, it crossed the face and met it along a curve close to the outline, not on it.)
            const rim = evenWalls(body, face, 1);
            // (Where it starts, found now: the face is gone from the body once the pocket is filled.)
            const apart = f.separate ? starts.map(({ face: s, normal }) => add(pointOnFace(s as unknown as Shape3D, s).p, scale(normal, Math.min(1e-3, d / 2)))) : undefined;
            // The pocket filled first (its floor and walls taken out, as Delete Faces does): its walls, made by a face
            // pushed in, need not lie exactly where the push's sides do - joined as they were, both stayed, a seam
            // inside the body. Not possible: joined to the body as it is.
            try {
              const filled = deleteBodyFaces(body, [face, ...wallsOf(body, face)]);
              if (subShapes(filled, "SOLID").length === subShapes(body, "SOLID").length && shapeValid(filled)) {
                bodies.set(f.target, filled);
                if (rim !== null && d - rim <= sizeOf(body) * 1e-6) return;
                if (rim !== null) solid = fuseAll(starts.map(({ face: s, normal }) => basicFaceExtrusion(s.clone().translate(scale(normal, rim)) as Face, new Vector(normal).multiply(d - rim)) as Shape3D));
              }
            } catch {
              // (joined to the body as it is)
            }
            combine(f.id, "join", f.target, solid, false, ctx, apart);
            return;
          }
          // Faces whose neighbours don't enclose them still get a straight push -
          // but not one with a fillet on it (the old fillet would stay standing).
          // (Nor one whose sides meet before it gets there: straight sides would be another shape.)
          if (face.geomType !== "PLANE" || hasBlends(body, face) || (err instanceof Error && (err.message === SIDES_MEET || err.message === CLOSES))) throw err;
          // (The way the step goes: Cut always in, Add always out - the plain push below goes by the distance's sign.)
          if (pushStraight(face.clone(), d, false)) return;
        }
        // The plain extrusion below goes the same way (it went by the distance's sign: a top face cut 10 deep into a
        // block 10 tall went up out of it, cut nothing and said it missed, where -10 took the block away).
        distance = d;
      }
      // Symmetric: from `distance` behind the shape to `distance` in front.
      const parts = startFaces().map(({ face, normal }) => {
        // Draft: the sides lean from the shape's own plane - both ways, each half in towards its own end (leaned as
        // one piece, the half behind the shape widened as the one in front narrowed).
        if (f.symmetric && f.draft) {
          const half = (k: number) => drafted(basicFaceExtrusion(face.clone(), new Vector(normal).multiply(k * distance)) as Shape3D, scale(normal, k * (Math.sign(distance) || 1)), face.center.toTuple() as Vec3, f.draft!);
          return half(1).fuse(half(-1)) as Shape3D;
        }
        const straight = f.symmetric ? basicFaceExtrusion(face.clone().translate(scale(normal, -distance)), new Vector(normal).multiply(2 * distance)) : basicFaceExtrusion(face, new Vector(normal).multiply(distance));
        return f.draft ? drafted(straight, scale(normal, Math.sign(distance) || 1), face.center.toTuple() as Vec3, f.draft) : straight;
      });
      let solid = fuseAll(parts);
      // Up to: what goes past the face or plane is cut off.
      if (upTo) solid = trimmedTo(solid, upTo, startFaces()[0]?.face.center.toTuple() as Vec3, startFaces().map(({ face, normal }) => face.clone().translate(scale(normal, distance)) as unknown as Shape3D));
      // Auto: other bodies the extrusion runs into get cut through. Drawn on
      // its own (no body it belongs to), it then only cuts - no new body.
      // (By the way it goes: going +, a shape drawn on its own is a new body, whatever it runs into.)
      if (f.mode === "auto" && !(f.byDirection && !f.target && distance >= 0)) {
        const hit = overlapping(solid, ctx, f.target);
        // Started inside a body (drawn on a plane through it) and reaching out
        // of it: cut, and the part outside left off - said so (a pipe's branch
        // drawn on the floor through the pipe came out a notch, no word why).
        if (hit.length && !f.target && Math.abs(distance) > 1e-9) {
          const dir = Math.sign(distance);
          const starts = startFaces().flatMap(({ face, normal }) => { const { p } = pointOnFace(face as unknown as Shape3D, face); const e = 1e-3; return [add(p, scale(normal, e * dir)), add(p, scale(normal, -e * dir))]; });
          const inside = hit.some((id) => insideOf(need(bodies, id), starts).every(Boolean));
          if (inside) {
            let rest: Shape3D = solid;
            for (const id of hit) rest = checkedBoolean("cut", rest, need(bodies, id));
            if (!isEmpty(rest) && Math.abs(measureVolume(rest)) > 1e-3 * Math.abs(measureVolume(solid))) editNotes.push(AUTO_CUT_INSIDE);
          }
        }
        for (const id of hit) {
          const cut = checkedBoolean("cut", need(bodies, id), solid);
          if (isEmpty(cut)) bodies.delete(id);
          else bodies.set(id, cut);
          ctx.freeforms.delete(id);
        }
        if (hit.length && !f.target) return;
      }
      // A 3D Sketch sketch's shape (a triangle in a face's plane above a step, between its edges and a line drawn from
      // one corner to another): going in, Auto cuts only where there is something to cut - all of it in the open, it is
      // added. (It cut nothing and said so: the triangle was there to fill the step.)
      let inward = distance < 0;
      if (inward && f.mode === "auto" && f.target && f.source.kind === "profile") {
        const sk = profileSketch(ctx, f.source.sketch);
        const body = ctx.bodies.get(f.target);
        if (body && sk?.entities.some((e) => e.kind === "spline" && !!e.on)) {
          const spots = startFaces().flatMap(({ face, normal }) => spotsOn(body, face, 5).map(({ p }) => add(p, scale(normal, distance / 2))));
          if (spots.length && !insideOf(body, spots).some(Boolean)) inward = false;
        }
      }
      combine(f.id, f.mode, f.target, solid, inward, ctx, apartFrom());
      return;
    }

    case "revolve": {
      if (Math.abs(f.angle) < 1e-6) throw new Error("Angle is zero");
      const axis = resolveAxis(f.axis, ctx);
      // A shape across the axis turns into itself (the kernel only said it
      // "could not compute this"). With a Travel too: the body came out with
      // the part across the axis taken off its volume, and nothing said.
      for (const { face } of sourceFaces(f.source, ctx)) if (crossesAxis(face, axis.origin, norm(axis.dir))) throw new Error("The shape crosses the axis - it has to stay on one side of it (touching it is fine)");
      if (f.travel && Math.abs(f.travel) > 1e-9) {
        // Moving along the axis while turning: a helical sweep (threads, springs).
        const parts = withHoles(f.source, ctx, (w) => helicalSweep(w, axis.origin, norm(axis.dir), f.angle, f.travel!));
        // A turn or more whose travel per turn is less than the shape is tall along the axis: each turn runs into the
        // next. The body came out looking whole, its volume counted twice where they cross, and nothing said so.
        if (Math.abs(f.angle) >= 360 - 1e-6) {
          const pitch = (Math.abs(f.travel) * 360) / Math.abs(f.angle);
          const hit = sourceFaces(f.source, ctx).some(({ face }) => {
            try {
              const next = face.clone().translate(scale(norm(axis.dir), pitch)) as Face;
              return trueArea(fuzzyBoolean("common", face.clone() as unknown as Shape3D, next as unknown as Shape3D)) > 1e-6 * Math.max(1e-9, trueArea(face));
            } catch {
              return false;
            }
          });
          if (hit) editNotes.push(TURNS_OVERLAP);
        }
        combine(f.id, f.mode, f.target, fuseAll(parts), false, ctx);
        return;
      }
      if (Math.abs(f.angle) > 360 + 1e-6) throw new Error("More than one turn needs a Travel along the axis (or it overlaps itself)");
      const whole = Math.abs(Math.abs(f.angle) - 360) < 1e-6;
      const turnFace = (face: Face): Shape3D => {
        // A whole ellipse turned all the way round is a ring with one face and
        // no edges: later unions break it (a combustor ring took one fuel
        // nozzle, then came out inside out). Two halves, joined, are sound.
        if (whole && face.edges.length === 1 && face.edges[0].geomType === "ELLIPSE") {
          const half = revolution(face, axis.origin, axis.dir, 180) as Shape3D;
          return half.fuse(half.clone().rotate(180, axis.origin, axis.dir));
        }
        return revolution(face, axis.origin, axis.dir, f.angle) as Shape3D;
      };
      // An axis square to the shape's plane (an axis up Z, the shape drawn on the floor): turned round it, the
      // shape stays in its plane and makes nothing. It was said as nothing solid left, or as the engine failing
      // where the bodies meet.
      if (sourceFaces(f.source, ctx).every(({ face, normal }) => face.geomType === "PLANE" && Math.abs(dot(norm(normal), norm(axis.dir))) > 1 - 1e-9))
        throw new Error("The axis stands square to the shape's plane, so turning round it makes nothing - pick an axis that lies in the shape's plane");
      const turn = () => sourceFaces(f.source, ctx).map(({ face }) => turnFace(face));
      let parts: Shape3D[];
      try {
        parts = turn();
      } catch {
        // A profile whose exact spline won't turn (it touches the axis awkwardly): a close fit does.
        parts = withFittedSplines(turn);
      }
      combine(f.id, f.mode, f.target, fuseAll(parts), false, ctx);
      return;
    }

    case "sweep": {
      const spine = pathWire(f.path, ctx);
      // The profile keeps its turn round the path as it goes (OpenCascade's
      // corrected Frenet), not the path's own Frenet frame: that one flips
      // half a turn where a bend changes side (an S curve) and is undefined
      // where the path runs straight, so the tube broke into pieces that
      // jumped sideways there - a profile off the path's centre most of all.
      const k = f.scale ?? 1;
      if (!(k > 0)) throw new Error("The end size must be more than 0");
      const twist = f.twist ?? 0;
      const parallel = f.orientation === "parallel";
      if (parallel && Math.abs(twist) > 1e-9) throw new Error("A twist turns the profile with the path: set Orientation to Normal to path");
      const corner = f.corner === "mitre" ? "right" : "round";
      // Moved onto the path: its centre to the path's nearer end, turned square to the path there.
      const place = f.position === "start" ? onPathStart(sourceFaces(f.source, ctx), spine) : null;
      // Along a straight line square to the profiles, from one of its ends,
      // unturned and the same size all the way: an extrusion, made as one (the
      // sweep's faces looked the same but wouldn't take a chamfer round a
      // gear's teeth that the extrusion's took).
      const ends = Math.abs(k - 1) < 1e-9 && Math.abs(twist) < 1e-9 && !place ? straightRun(spine) : null;
      if (ends) {
        const faces = sourceFaces(f.source, ctx);
        const [a, b] = ends;
        const L = dist(a, b);
        const runs = faces.map(({ face, normal }) => {
          const n = norm(normal);
          if (len(cross(norm(sub(b, a)), n)) > 1e-9) return null;
          const o = face.center.toTuple() as Vec3;
          if (Math.abs(dot(sub(a, o), n)) < L * 1e-9) return sub(b, a);
          if (Math.abs(dot(sub(b, o), n)) < L * 1e-9) return sub(a, b);
          return null;
        });
        if (runs.every((r) => r)) {
          const parts = faces.map(({ face }, i) => basicFaceExtrusion(face, new Vector(runs[i]!)) as Shape3D);
          combine(f.id, f.mode, f.target, fuseAll(parts), false, ctx);
          ctx.sweeps.set(f.id, spine);
          return;
        }
      }
      const scaled = Math.abs(k - 1) > 1e-9;
      const twisted = Math.abs(twist) > 1e-9;
      // Facing the same way all along, the profile has no thickness where the
      // path runs in the profile's own plane (up a post, then sideways): that
      // leg came out missing without a word, or as a body "damaged", and a
      // ring's never came back at all (the engine hung). Said, before it's tried.
      if (parallel) {
        const src = sourceFaces(f.source, ctx);
        const facing = place ? norm(spine.tangentAt(dist(src[0].face.center.toTuple() as Vec3, spine.startPoint.toTuple() as Vec3) <= dist(src[0].face.center.toTuple() as Vec3, spine.endPoint.toTuple() as Vec3) ? 0 : 1).toTuple() as Vec3) : norm(src[0]?.normal ?? [0, 0, 1]);
        // (Or where the path turns back past square to the profile - round a ring, round a U: the profile slides through
        // its own plane there and the sweep folds back over itself. It was said as the body turning inside out.)
        if (runsAcross(spine, facing) > 0.02 || turnsBack(spine, facing)) throw new Error("Facing the same way, the profile slides along its own plane on part of this path and has no thickness there - turn the profile to face along that part, or set Orientation to Normal to path");
      }
      // One profile along one path is one solid. Round a sharp corner of the
      // path a profile that changes size, or turns as it goes, came out in two
      // pieces run through each other (or broken): said as what it is.
      const corners = (scaled || twisted) && sharpCorners(spine);
      const cornerTrouble = () =>
        new Error(`A profile that ${scaled && twisted ? "changes size and turns" : scaled ? "changes size" : "turns"} as it goes can't get round a sharp corner of the path - round the corner (a small fillet in the path's sketch), or set ${scaled && twisted ? "End size back to 100% and Twist to 0" : scaled ? "End size back to 100%" : "Twist back to 0"}`);
      // The profile not square to the path where it stands (edge-on to it, or at a slant): worked out when asked.
      let slant: boolean | null = null;
      const slanted = (): boolean => {
        if (slant !== null) return slant;
        if (place || parallel) return (slant = false);
        const faces = sourceFaces(f.source, ctx);
        return (slant = faces.some(({ face, normal }) => Math.abs(dot(norm(normal), pathNear(spine, areaProperties(face).center).t)) < 0.999));
      };
      const whole = (part: Shape3D): Shape3D => {
        const pieces = subShapes(part, "SOLID").length;
        const sound = shapeValid(part);
        // One piece but not a sound solid, the profile not square to the path (drawn edge-on to it, or at a slant to
        // it with mitred corners): repairing it gave a body of no volume, or two pieces, or never finished. Said.
        if (pieces === 1 && !sound && !twisted && slanted()) throw new Error(SWEEP_BROKEN);
        if (pieces === 1 && !(corners && !sound)) return part;
        if (corners) throw cornerTrouble();
        if (twisted) throw new Error("The twist didn't build along this path - try a smoother path (no sharp corners) or less twist");
        throw new Error("The sweep came apart along this path - try a smoother path (no sharp corners, no tight turns)");
      };
      // (With holes - a tube: each wire's sweep may be sound and the one cut from the other still not.)
      const loop = dist(spine.startPoint.toTuple() as Vec3, spine.endPoint.toTuple() as Vec3) < 1e-6 * Math.max(1, len(sub(...(spine.boundingBox.bounds as [Vec3, Vec3]))));
      const made = () => withHoles(f.source, ctx, (w0, outer0) => {
        const w = place ? place(w0) : w0;
        const outer = place ? place(outer0) : outer0;
        // (A profile at the path's far end keeps its own size there and grows or shrinks towards the start: the
        // size went by the path's direction, so the profile drawn at its end came out End size times as big.)
        const [lo, hi] = outer.boundingBox.bounds as [Vec3, Vec3];
        const mid = scale(add(lo, hi), 0.5);
        const atEnd = dist(mid, spine.endPoint.toTuple() as Vec3) < dist(mid, spine.startPoint.toTuple() as Vec3) - 1e-6;
        const law = scaled ? scaleLaw(spine, k, atEnd) : null;
        if (parallel) return whole(flatFaces(fixedSweep(w, spine, corner, law)));
        // A circle round the path's start, square to it, is the same twisted or not (a gear's bore): swept
        // plainly it stays a true cylinder (twisted, a spline with a winding seam that threads couldn't use).
        if (!twisted || roundAboutPath(w, spine)) {
          try {
            return whole(flatFaces(genericSweep(w, spine, { frenet: false, transitionMode: corner, law }) as Shape3D));
          } catch (err) {
            // (Along some curves through space - a spline climbing as it winds - the kernel cannot work out the
            // corrected frame at all: the path's own frame, where it gives one sound solid, is the sweep.)
            if (isFault(err) || (err instanceof Error && /sharp corner|came apart|twist/.test(err.message))) throw err;
            const again = whole(flatFaces(genericSweep(w, spine, { frenet: true, transitionMode: corner, law }) as Shape3D));
            if (!shapeValid(again)) throw err;
            return again;
          }
        }
        // Twisted: the profile's sideways direction follows a curve wound round the path.
        if (dist(spine.startPoint.toTuple() as Vec3, spine.endPoint.toTuple() as Vec3) < 1e-6 * Math.max(1, len(sub(...(spine.boundingBox.bounds as [Vec3, Vec3])))) && !twistClosesUp(w, outer, spine, twist))
          throw new Error(`Round a closed path the profile's end meets its start: a twist of ${Math.round(twist * 1000) / 1000}° leaves it turned against itself there - use a twist that turns it onto itself (a square: a multiple of 90; any shape: 360)`);
        const reach = Math.max(1, len(sub(...(outer.boundingBox.bounds as [Vec3, Vec3]))));
        try {
          return whole(flatFaces(genericSweep(w, spine, { auxiliarySpine: twistGuide(spine, twist, reach), transitionMode: "right", law }) as Shape3D));
        } catch (err) {
          if (err instanceof Error && /Could not sweep/.test(err.message)) throw new Error("The twist didn't build along this path - try a smoother path (no sharp corners) or less twist");
          throw err;
        }
      }, loop);
      let parts: Shape3D[];
      try {
        parts = made();
      } catch (err) {
        if (!corners || isFault(err) || (err instanceof Error && /sharp corner/.test(err.message))) throw err;
        throw cornerTrouble();
      }
      if (corners && parts.some((part) => subShapes(part, "SOLID").length !== 1 || !shapeValid(part))) throw cornerTrouble();
      // Mitred: each leg of the path is a piece of its own, so a flat side
      // running round (a picture frame's front) was four faces meeting along
      // the mitres - a chamfer round its inside edge "didn't fit", a round
      // round its outside took more than it should at the corners. One face each.
      if (corner === "right") parts = parts.map((part) => unify(part));
      // A curve of the path that bends tighter than the profile is wide: the body folds over itself on the inside of
      // the bend and comes out lumpy there - said, with both sizes (it is no fault of the build; it looked like one).
      if (!parallel) {
        const bend = tightestBend(spine);
        const reach = Math.max(0, ...sourceFaces(f.source, ctx).map(({ face }) => {
          const c = face.center.toTuple() as Vec3;
          let far = 0;
          for (const e of face.edges) for (let i = 0; i <= 8; i++) far = Math.max(far, dist(e.pointAt(i / 8).toTuple() as Vec3, c));
          return far;
        })) * Math.max(1, k);
        const mm = (v: number) => String(Math.round(v * 10) / 10);
        if (bend < reach * 0.98) {
          editNotes.push(`The path bends tighter (a radius of about ${mm(bend)} mm) than the profile reaches from its middle (${mm(reach)} mm): the body folds over itself inside that bend. A gentler bend, or a smaller profile, keeps it even.`);
        }
        // A part of the path between sharp corners (or from its end to one) too short for the profile to turn them:
        // the body folds over itself there. It came out as two pieces run through each other, its volume too big,
        // and all that was said was that it had been repaired.
        // (Along a flat path only the profile's reach in the path's plane counts there: a thin wall 20 tall swept
        // round a 15 mm square was said to fold over itself at every corner, the body sound.)
        const pathPts = wirePoints(spine);
        const flat = pathPts.length > 2 && coplanar(pathPts, 1e-6 * (1 + spine.boundingBox.width + spine.boundingBox.height + spine.boundingBox.depth)) ? norm(polyNormal(pathPts)) : null;
        const sideReach = !flat ? reach : Math.max(0, ...sourceFaces(f.source, ctx).map(({ face }) => {
          const c = face.center.toTuple() as Vec3;
          let far = 0;
          for (const e of face.edges)
            for (let i = 0; i <= 8; i++) {
              const v = sub(e.pointAt(i / 8).toTuple() as Vec3, c);
              far = Math.max(far, len(sub(v, scale(flat, dot(v, flat)))));
            }
          return far;
        })) * Math.max(1, k);
        const short = tooShortAtCorners(spine, sideReach);
        if (short !== null) editNotes.push(`A straight part of the path (${mm(short)} mm) is too short for the profile to turn its corners (it reaches ${mm(sideReach)} mm from its middle): the body folds over itself there. Longer parts, or a smaller profile, keep it even.`);
        // A path that comes back near itself (a coil whose turns are closer than the profile is wide, a path that
        // crosses itself): the body runs through itself there. It came out as one sound-looking solid, its volume
        // counted twice where it overlaps, and nothing was said.
        const near = short === null && bend >= reach * 0.98 ? comesNearItself(spine, sideReach) : null;
        if (near !== null) editNotes.push(`The path comes back within ${mm(near)} mm of itself, closer than the profile is wide (${mm(2 * sideReach)} mm): the body runs through itself there. Keep the parts of the path further apart, or make the profile smaller.`);
      }
      combine(f.id, f.mode, f.target, fuseAll(parts), false, ctx);
      ctx.sweeps.set(f.id, spine);
      return;
    }

    case "loft": {
      if (f.sections.length < 2) throw new Error("Pick at least two profiles");
      // Each section's own plane (a profile's sketch, or the face).
      const frames = f.sections.map((s) => sectionFrame(s, ctx));
      let order = f.sections.map((_, i) => i);
      const n0 = frames[0].normal;
      // Parallel sections go in their order along the normal, whatever order they were picked in
      // (a loft that doubles back on itself isn't a solid).
      if (!f.closed && !f.guide && frames.every((fr) => Math.abs(dot(fr.normal, n0)) > 0.999)) {
        const h = (i: number) => dot(sub(frames[i].origin, frames[0].origin), n0);
        order.sort((a, b) => h(a) - h(b));
        for (let k = 1; k < order.length; k++) if (Math.abs(h(order[k]) - h(order[k - 1])) < 1e-6) throw new Error("Two profiles lie on the same plane: loft needs them one above another");
      }
      // The same profile picked twice counts once.
      order = order.filter((i, k) => k === 0 || JSON.stringify(f.sections[i]) !== JSON.stringify(f.sections[order[k - 1]]));
      if (order.length < 2) throw new Error("Pick at least two different profiles");
      // The holes of each profile (a ring, a face with a hole): only its outline was lofted, the hole filled in
      // without a word. One hole in each: lofted the same way and cut out (a tube); any other mix is refused.
      const holesOf = (src: ExtrudeSource): Wire[] => {
        if (src.kind === "profile") {
          const sk = profileSketch(ctx, src.sketch);
          return sk && src.regions[0] ? regionHoleWires(allCurves(sk), sk.plane, src.regions[0]) : [];
        }
        return resolveFace(need(ctx.bodies, src.face.body), src.face).innerWires();
      };
      const holes = order.map((i) => holesOf(f.sections[i]));
      // A tube: every profile a ring (one hole each). Any other mix of holes (a plate's face with its screw holes
      // lofted to a plain shape) lofts by the outlines alone, as it always did.
      const tube = holes.every((h) => h.length === 1);
      if (tube && (f.rails?.length || f.connections?.length)) throw new Error("Guide curves and connections work on profiles without holes");
      const build = (start: Wire[]): Shape3D => {
        let wires = start;
        if ((f.startContinuity || f.endContinuity) && !f.guide && !f.closed) {
          if (f.ruled) throw new Error("Straight sides can't also leave a profile smoothly: switch off Straight sides");
          const nrm = order.map((i) => frames[i].normal);
          wires = withEndPulls(wires, nrm, f.startContinuity, f.startWeight ?? 1, f.endContinuity, f.endWeight ?? 1);
        }
        if (f.rails?.length || f.connections?.length) {
          if (f.guide || f.closed) throw new Error("Guide curves and connections can't be used with a centre line or a closed loop");
          const rails = (f.rails ?? []).map((r) => pathWire(r, ctx));
          const conns = (f.connections ?? []).map((c) => order.map((i) => c[i]));
          return railLoft(wires, rails, conns);
        }
        if (f.guide || f.closed) {
          if (f.closed && wires.length < 3 && !f.guide) throw new Error("A closed loop needs at least three profiles");
          return loftAlong(wires, f.guide ? pathWire(f.guide, ctx) : null, !!f.closed);
        }
        try {
          // One smooth side where the sections' starts are in line already (see loftAlign.ts).
          const inLine = loftInLine(wires, f.ruled);
          return inLine && shapeValid(inLine) && quickVolume(inLine) > 0 ? inLine : loft(wires, { ruled: f.ruled });
        } catch {
          throw new Error("These profiles can't be lofted together");
        }
      };
      let shape = build(order.map((i) => sourceWires(f.sections[i], ctx)[0]));
      if (tube) {
        const out = shape.cut(build(holes.map((h) => h[0])));
        if (isEmpty(out) || !shapeValid(out)) throw new Error("The holes of these profiles can't be lofted together");
        shape = out;
      }
      combine(f.id, f.mode, f.target, shape, false, ctx);
      return;
    }

    case "fillet":
    case "chamfer": {
      // (None left - every edge taken off it: it did nothing, and nothing said so.)
      if (!f.edges?.length) throw new Error(`Tap the edges to ${f.type === "fillet" ? "round" : "chamfer"}`);
      // (A size of 0 - typed, or a variable set to 0 - gave a round or bevel of 1 mm; one below 0 did nothing, and
      // nothing was said either way.)
      if (!(f.radius > 0)) throw new Error(`The ${f.type === "fillet" ? (f.chord ? "width" : "radius") : "distance"} must be more than 0`);
      const byBody = new Map<string, EdgeRef[]>();
      for (const e of f.edges) byBody.set(e.body, [...(byBody.get(e.body) ?? []), e]);
      const rounded: { name: string; pts: Vec3[] }[] = [];
      roundedEdges.set(f.id, rounded);
      for (const [bodyId, refs] of byBody) {
        const given = need(bodies, bodyId);
        // (An edge next to nothing in length - the end of a sliver, picked with the
        // rest of a face's outline before such ends were cleared away - isn't one to round.)
        const real = refs.filter((r) => r.length > 1e-4);
        // A sliver of a picked run gone (a blade's root cut short where the hub's seam
        // crossed it, moved when the blade did) is skipped: the round runs on along the
        // smooth run it was part of. A whole edge gone still says so.
        const picked = real.length ? real : refs;
        const longest = Math.max(...picked.map((r) => r.length));
        const findOn = (on: Shape3D) =>
          picked.map((r) => {
            try {
              return resolveEdge(on, r, true);
            } catch (err) {
              if (err instanceof Error && (err.message === EDGE_GONE || err.message === EDGE_OFF) && r.length < longest * 0.05) return null;
              throw err;
            }
          });
        let found = findOn(given);
        let body = given;
        // Faces that are flat but kept as freeform patches (a freeform's creased flat bottom) made flat first, and
        // flat pieces of one plane side by side made one face: the kernel's round along such a rim never came back
        // at 1 and refused 0.3 (the bottom a freeform patch), and refused 0.3 on the same body hollowed (its open
        // rim eight flat pieces); made plain, it rounds both at once. The same body, the same shape - taken only
        // where every picked edge is still there in it, just as it was (merging can join edges, or take away one
        // between two pieces of a face).
        {
          const flat = flatSplinesPlain(given);
          const one = unify(flat);
          const ways = [...(one.faces.length < flat.faces.length && shapeValid(one) ? [one] : []), ...(flat !== given ? [flat] : [])];
          for (const w of ways) {
            try {
              const there = findOn(w);
              if (there.every((e, i) => (e === null) === (found[i] === null) && (!e || Math.abs(e.length - found[i]!.length) <= 1e-6 * Math.max(1, e.length)))) {
                body = w;
                found = there;
                break;
              }
            } catch (err) {
              if (isFault(err)) throw err;
            }
          }
        }
        let edges = found.filter((e): e is Edge => !!e);
        if (!edges.length) throw new Error(EDGE_GONE);
        // An edge picked whole and since cut in pieces by a step put in before it (a notch across it): every piece,
        // not just the one by its old middle (the round went on that one alone, and nothing said so).
        edges = withPieces(body, picked, found, edges);
        // Where each picked edge was, with the faces it lay between: to name the faces this step makes by them.
        found.forEach((e, i) => {
          const cs = picked[i].curves;
          if (e && cs?.length) rounded.push({ name: `round:${capsLoose(cs).join("+")}`, pts: Array.from({ length: 9 }, (_, k) => e.pointAt(k / 8).toTuple() as Vec3) });
        });
        const pickedAll = edges;
        // Edges with no corner along them, picked with others that have one (a face's whole outline, one side of
        // it running smoothly into a round made before): left as they are, the rest rounded. The kernel, given one
        // such edge among the others, refuses them all - and "too big" was all that was said.
        if (edges.length > 1) {
          const sharp = edges.filter((e) => !smoothEdge(body, e));
          if (sharp.length && sharp.length < edges.length) {
            const n = edges.length - sharp.length;
            editNotes.push(`${n} of the edges ${n > 1 ? "are" : "is"} smooth already (no corner to ${f.type === "fillet" ? "round" : "cut"}) and ${n > 1 ? "were" : "was"} left as ${n > 1 ? "they are" : "it is"}.`);
            edges = sharp;
          }
        }
        // (Plain rounds and bevels only: the others are built on whole edges, each in its own way.)
        const plainAsked = (f.type === "fillet" && !f.g2 && !f.chord && !(f.radius2 !== undefined && f.radius2 > 0 && Math.abs(f.radius2 - f.radius) > 1e-9)) || (f.type === "chamfer" && !(f.distance2 !== undefined && f.distance2 > 0));
        // (Set where the round below is the kernel's own that no check passed, kept for want of any other.)
        let lastResort = false;
        // The round (or bevel) of these edges on this body, by every way there is - or the reason it can't be.
        const attempt = (body: Shape3D, edges: Edge[]): Shape3D => {
        let result: Shape3D | null = null;
        // Two-Distance chamfer: each edge's first distance runs along one of
        // its two faces (Flip: the other one), the second along the other.
        const d2 = f.type === "chamfer" && f.distance2 !== undefined && f.distance2 > 0 ? f.distance2 : null;
        const sideOf = (e: Edge): Face => {
          const two = facesBeside(body, e);
          if (!two.length) throw new Error("That edge has no face beside it to measure the chamfer along");
          return two[f.flip && two.length > 1 ? 1 : 0];
        };
        const twoDistance = (r: number) => {
          // (The body's faces listed before the kernel's bevel is asked for, never first inside it: what is listed there
          // is let go as the bevel ends - see release.ts.)
          besideTable(body);
          return body.chamfer((e: Edge) => (edges.some((x) => x.isSame(e)) ? { distances: [r, (d2! * r) / f.radius] as [number, number], selectedFace: (finder) => finder.inList([sideOf(e)]) } : null));
        };
        // Variable fillet: the radius runs evenly from one end of each edge to the other.
        const r2 = f.type === "fillet" && f.radius2 !== undefined && f.radius2 > 0 && Math.abs(f.radius2 - f.radius) > 1e-9 ? f.radius2 : null;
        const variable = (r: number) =>
          body.fillet((e: Edge) => {
            if (!edges.some((x) => x.isSame(e))) return null;
            const ends: [number, number] = [r, (r2! * r) / f.radius];
            return f.flip ? [ends[1], ends[0]] : ends;
          });
        if (f.type === "fillet" && f.g2 && (r2 || f.chord)) throw new Error("Smooth (G2) takes one radius - set Type to Constant and Size to Radius");
        const edge = (r: number) =>
          f.type === "fillet" && f.g2 ? g2Fillet(body, edges, r) : f.type === "fillet" ? (f.chord ? chordFillet(body, edges, r, r2 ? (r2 * r) / f.radius : r, !!f.flip) : r2 ? variable(r) : body.fillet(r, (finder) => finder.inList(edges))) : d2 ? twoDistance(r) : body.chamfer(r, (finder) => finder.inList(edges));
        // What any round or bevel must be, whoever made it (the kernel, the app's own exact one, one edge after
        // another): a sound solid in one piece, and - on outside corners - no bigger than the body it was made on
        // (on inside corners, no smaller). The kernel can hand back, without a word, a shape that is none of these
        // on a body whose faces were pulled about: a round that took nearly three times what it should and was
        // not closed, a bevel that added an eighth of the body. Such a result is not taken; the next way is tried.
        const plainKind = (f.type === "fillet" && !f.g2 && !r2 && !f.chord) || (f.type === "chamfer" && !d2);
        const turns = plainKind ? edges.map((e) => edgeTurn(body, e)) : [];
        const allOut = turns.length > 0 && turns.every((k) => k === 1);
        const allIn = turns.length > 0 && turns.every((k) => k === -1);
        const lumps = subShapes(body, "SOLID").length;
        const rightWay = (s: Shape3D, on: Shape3D = body): boolean => {
          // (Outside corners and inside ones picked together, or one next to flat: no side to hold it to, and nothing
          // to measure. The round faces' volume is most of what a preview frame of a guitar's back edge took.)
          if (!allOut && !allIn) return true;
          const [v0, v1] = [Math.abs(volumeOf(on)), Math.abs(volumeOf(s))];
          return !(allOut && v1 > v0 * (1 + 1e-7)) && !(allIn && v1 < v0 * (1 - 1e-7));
        };
        const sane = (s: Shape3D | null, on: Shape3D = body): s is Shape3D => {
          if (!s) return false;
          try {
            return shapeValid(s) && subShapes(s, "SOLID").length === lumps && rightWay(s, on);
          } catch (err) {
            if (isFault(err)) throw err;
            return false;
          }
        };
        // One edge (or run) on a body: the kernel's, a hair smaller where the exact size fails; where that is not
        // a shape to keep, the app's own exact round. (Each made plain as a step's result is - flat faces flat -
        // before the next edge is worked on it.)
        const one = (b: Shape3D, list: Edge[]): Shape3D => {
          let last: unknown = null;
          for (const k of [...(plainKind && takesWholeFace(b, list, f.radius, f.type === "chamfer") ? [] : [1]), 1 - 1e-6, 1 - 1e-5, 1 - 1e-4, 1 - 1e-3]) {
            try {
              const r = f.radius * k;
              const got = flatSplinesPlain((f.type === "fillet" ? b.fillet(r, (finder) => finder.inList(list)) : b.chamfer(r, (finder) => finder.inList(list))) as Shape3D);
              if (sane(got, b)) return got;
              last = new Error("not sound");
              break;
            } catch (err) {
              // (The engine breaking down: not tried again on it, a hair smaller. Nor where the kernel found no edge
              // there to round at all: no size makes those.)
              if (isFault(err)) throw err;
              letGo(err);
              last = err;
              if (noEdgesToRound(err)) break;
            }
          }
          if (f.type === "fillet") return flatSplinesPlain(blendFillet(b, list, f.radius, false));
          for (const past of [1, 0]) {
            try {
              const cut = flatSplinesPlain(planeChamfer(b, list, f.radius, past));
              if (sane(cut, b)) return cut;
            } catch (err) {
              if (isFault(err)) throw err;
            }
          }
          throw last;
        };
        /** What a bevel of these edges takes, about: a wedge along each, half the distance squared by the sine of its corner. */
        const wedgeTaken = () =>
          edges.reduce((sum, e) => {
            const two = facesBeside(body, e);
            if (two.length !== 2) return sum;
            const [n1, n2] = two.map((fc) => norm(fc.normalAt(e.pointAt(0.5)).toTuple() as Vec3));
            return sum + 0.5 * f.radius * f.radius * len(cross(n1, n2)) * e.length;
          }, 0);
        let wrong = false;
        let asGiven: Shape3D | null = null;
        // (Two rounds side by side on a face too narrow for both: refused before the kernel is asked - it went
        // round for ever on one.)
        if (plainKind && roundsCollide(body, edges, f.radius, f.type === "chamfer")) {
          const what = f.type === "fillet" ? "radius" : "distance";
          throw new Error(`That ${f.type} doesn't fit here: two of the edges are on either side of a face too narrow for both (a thin wall's two rims?) - try a smaller ${what}, or ${f.type === "fillet" ? "round" : "bevel"} one side only.`);
        }
        try {
          // Edges that run on from each other along one line but lie between different walls: one after another
          // (see edgesApart). Else all at once.
          const plain = plainKind;
          // (Exactly a face's whole width: not asked of the kernel - see takesWholeFace. A hair less, below.)
          if (plain && takesWholeFace(body, edges, f.radius, f.type === "chamfer")) throw new Error("kernel: the whole width of a face");
          const runs = plain ? edgesApart(body, edges) : null;
          result = (runs && oneAfterAnother(body, runs, (b, list) => (f.type === "fillet" ? b.fillet(f.radius, (finder) => finder.inList(list)) : b.chamfer(f.radius, (finder) => finder.inList(list))) as Shape3D)) ?? edge(f.radius);
        } catch (err) {
          if (err instanceof Error && !/WebAssembly|kernel/i.test(err.message)) throw err;
          letGo(err);
          // Exactly the size that uses up a face (4 mm on both edges of an
          // 8 mm block: a full round): the two roundings meet with nothing
          // between, and that exact case fails where 3.999 works. A hair
          // less gives the same shape, to a millionth of a millimetre.
          // (A little more than a hair where a face beside it is not exact: a shelled bowl's inner rim is a curve
          // fitted to a circle, its wall a 1 mm that is not 1 everywhere, and both rim edges rounded 0.5 - a full
          // round rim - failed at 0.49995 too and worked at 0.499. Three thousandths less at most: 0.0015 mm of that rim.
          // Only where the round comes to within a hundredth of a face's whole width, as there: anywhere else it
          // made nothing, and on a loft one such try took 13 seconds.)
          // (None of it where the kernel found no edge there to round at all - the faces beside it meet smoothly: no
          // size makes those.)
          // (Each of the smaller sizes makes rounds that none of the others makes, so all of them are asked, in that
          // order, the likeliest first.)
          for (const k of noEdgesToRound(err) ? [] : [1 - 1e-6, 1 - 1e-5, 1 - 1e-4, 1 - 1e-3, 1 - 3e-3]) {
            if (k === 1 - 3e-3 && plainKind && !takesWholeFace(body, edges, f.radius, f.type === "chamfer", 1e-2)) break;
            try {
              result = edge(f.radius * k);
              break;
            } catch (err) {
              // a bit less again (not on an engine that broke down)
              if (isFault(err)) throw err;
              letGo(err);
              if (noEdgesToRound(err)) break;
            }
          }
        }
        if (result && plainKind && !sane(result)) {
          // (No corner along the edge at all: said as that.)
          if (edges.every((e) => smoothEdge(body, e))) throw new Error(`${edges.length > 1 ? "Those edges are" : "That edge is"} smooth already: the faces either side run into each other with no corner to ${f.type === "fillet" ? "round" : "cut"}. Pick an edge with a corner.`);
          wrong = true;
          asGiven = result;
          result = null;
        }
        // Several edges rounded (or bevelled) at once that came out loose: where they meet, the kernel can leave a
        // corner whose pieces do not quite reach each other - "sound" only because it marks the corner as good to
        // within a millimetre or so. Drawn, that is a dark slit beside the round and stray marks on it. One edge
        // after another has no such corner to patch: taken instead where it comes out tight.
        // (One edge too: a round or a bevel big for the faces beside it can come out the same way - on one model a
        // single round was "good to within 37 mm", a lump where the corner had been, and every later step on the
        // body failed. The app's own exact round is tried in its place; a result still that loose is refused.)
        const plainFaces = () => {
          const PLAIN = new Set(["PLANE", "CYLINDRE", "CONE", "SPHERE", "TORUS"]);
          return body.faces.every((fc) => PLAIN.has(fc.geomType) || !fc.edges.some((x) => edges.some((e) => e.isSame(x))));
        };
        // Every edge of a body with flat faces only (a faceted shape, its corners of four, five, six edges, inside
        // folds among them - the kernel builds no corner there or one with gaps, and edge by edge the rounds run
        // past each other in fins): the whole body rounded at once, as a ball rolling over it leaves it.
        const flatWhole = (): Shape3D | null => {
          if (f.type !== "fillet" || f.g2 || r2 || f.chord || (f.setback ?? 0) > 0) return null;
          if (!body.faces.every((fc) => fc.geomType === "PLANE") || !body.edges.every((e) => pickedAll.some((x) => x.isSame(e)))) return null;
          try {
            const all = flatSplinesPlain(roundFlatBody(body, f.radius));
            if (!sane(all) || pinchedEdges(all) > pinchedEdges(body) || looseness(all) > Math.max(sizeOf(body) * 1e-4, looseness(body) * 1.05)) return null;
            // Every flat face of the body still has a flat part in the result. A part thinner than twice the radius
            // comes to nothing as the faces are moved in, and was left out with no word: a 4 mm leg of an L-shaped
            // body rounded 2.5 was gone whole, the body one sound piece all the same. (A face with nothing left of
            // it is a round that does not fit there: not taken, and the other ways or a refusal follow.)
            const flatAt = (fc: Face) => {
              const c = fc.center;
              return { p: c.toTuple() as Vec3, n: norm(fc.normalAt(c).toTuple() as Vec3) };
            };
            const left = all.faces.filter((fc) => fc.geomType === "PLANE").map((fc) => ({ fc, ...flatAt(fc) }));
            const tolF = sizeOf(body) * 1e-6;
            for (const fc of body.faces) {
              const was = flatAt(fc);
              if (!left.some((x) => dot(x.n, was.n) > 1 - 1e-7 && Math.abs(dot(sub(x.p, was.p), was.n)) < tolF && distanceBetween(x.fc, fc) < tolF)) return null;
            }
            // (The nearly flat edges, said above to be left as they are: rounded with the rest here.)
            for (let i = editNotes.length - 1; i >= 0; i--) if (/smooth already/.test(editNotes[i])) editNotes.splice(i, 1);
            // (No note: the result is exact and whole, and a note shows as a mark on the step.)
            return all;
          } catch (err) {
            if (isFault(err)) throw err;
            return null;
          }
        };
        if (result && ((f.type === "fillet" && !f.g2 && !r2 && !f.chord) || (f.type === "chamfer" && !d2))) {
          const slack = sizeOf(body) * 1e-4;
          const was = looseness(result);
          if (was > Math.max(slack, looseness(body) * 1.05)) {
            const all = flatWhole();
            if (all) result = all;
          }
          // (Tight enough to take in its place: a tenth of how loose the kernel's was, and no looser than a
          // twentieth of a millimetre or so - the app's own round of 18.5 came out good to 0.03.)
          // (Nor is it held to be tighter than the body it is made on: a body loose already stays that loose.)
          const base = looseness(body);
          const tight = (than: number) => Math.max(base * 1.05, Math.min(than / 10, Math.max(slack * 5, 0.05)));
          // Outside corners and inside ones together (two bodies joined, every edge picked - the groove where they
          // meet, with the edges that run into it): where the two kinds meet at a point, the kernel's corner comes
          // out with gaps. The outside ones, then the inside ones on the body those left (or the other way round):
          // each kind alone is a corner the kernel builds whole. (Before the app's own round, whose corner there
          // came out as small flat steps and a spike.)
          if (looseness(result) > Math.max(slack, base * 1.05) && turns.includes(1) && turns.includes(-1) && plainFaces()) {
            const groups = [edges.filter((_, i) => turns[i] !== -1), edges.filter((_, i) => turns[i] === -1)];
            const tolAlong = sizeOf(body) * 1e-5;
            for (const order of [groups, [groups[1], groups[0]]]) {
              try {
                const first = one(body, order[0]);
                if (!sane(first)) continue;
                // (What is left of each edge: its longest piece. The first kind's rounds can cut an edge of the other
                // kind in three at its ends - the short end pieces rounded too stopped the round there, in a step;
                // from the long piece the kernel carries it on to the corner itself.)
                const rest = order[1].flatMap((old) => edgesAlong(first, [old], tolAlong).sort((p, q) => q.length - p.length).slice(0, 1));
                if (rest.length < order[1].length) continue;
                const both = one(first, rest);
                // (Not one with hair-thin faces or pinched edges the body did not have: the step's last check
                // turns it down, where the kernel's own round of all the edges at once was taken before - a bar
                // with a round bar through it at a slant, its side's outline rounded 0.5, was refused.)
                if (shapeValid(both) && subShapes(both, "SOLID").length === lumps && looseness(both) < tight(was) && hairThin(both) <= hairThin(body) && pinchedEdges(both) <= pinchedEdges(body)) {
                  result = both;
                  // Where an inside edge and outside ones end in one point, the two rounds are left meeting in a
                  // pointed crease: that corner cut out and closed with one smooth patch. (Kept only where every
                  // such corner takes its patch: a body with some corners patched and some not reads as broken.)
                  try {
                    const P3 = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
                    const tolC = sizeOf(body) * 1e-6;
                    const endsOf = (list: Edge[]) => list.flatMap((e) => [P3(e.startPoint), P3(e.endPoint)]);
                    const [outer, inner] = [endsOf(groups[0]), endsOf(groups[1])];
                    const mixed: Vec3[] = [];
                    for (const p of inner) if (!mixed.some((c) => dist(c, p) < tolC) && outer.some((q) => dist(q, p) < tolC)) mixed.push(p);
                    // (The ball: half as big again as the round - it reaches past where the rounds run into each other.)
                    const K = 1.5;
                    let patched = both;
                    for (const c of mixed) patched = patchedCorner(patched, c, f.radius * K, tolC);
                    // (And no further from the unpatched body than the balls are big: a patch changes nothing outside them.)
                    const ballsHold = mixed.length * (4 / 3) * Math.PI * Math.pow(f.radius * K, 3);
                    if (mixed.length && shapeValid(patched) && subShapes(patched, "SOLID").length === lumps && looseness(patched) < Math.max(tight(was), slack) && Math.abs(measureVolume(patched) - measureVolume(both)) <= ballsHold) result = patched;
                  } catch (err) {
                    if (isFault(err)) throw err;
                  }
                  editNotes.push(`The inside corners and the outside ones were ${f.type === "fillet" ? "rounded" : "bevelled"} one after the other: together, the corner where they meet came out with a gap.`);
                  break;
                }
              } catch (err) {
                if (isFault(err)) throw err;
              }
            }
          }
          // (Not where the two kinds in turn came out tight already: on many edges, each alone takes minutes.)
          if (looseness(result) > Math.max(slack, base * 1.05) && edges.length > 1) {
            try {
              const each = oneAfterAnother(body, edges.map((e) => [e]), one);
              if (each && sane(each) && looseness(each) < tight(was)) {
                result = each;
                editNotes.push(`The edges were ${f.type === "fillet" ? "rounded" : "bevelled"} one after another: all at once, the corner where they meet came out with a gap.`);
              }
            } catch (err) {
              if (isFault(err)) throw err;
            }
          }
          if (f.type === "fillet" && looseness(result) > Math.max(slack, base * 1.05)) {
            try {
              const exact = flatSplinesPlain(blendFillet(body, edges, f.radius, false));
              
              if (sane(exact) && looseness(exact) < tight(looseness(result))) {
                result = exact;
                editNotes.push("The round was built exactly by the app: the kernel's own came out with gaps here (it is big for a face beside it).");
              }
            } catch (err) {
               if (isFault(err)) throw err;
            }
          }
          // A bevel the same way: on straight edges between flat faces it is a plain wedge cut off, exact. Taken
          // where it is tight and takes away what the kernel's own took (to 3%: the same bevel, not another).
          if (f.type === "chamfer" && looseness(result) > Math.max(slack, base * 1.05)) {
            // (Run past the edge's ends, where the body stops there; or just from end to end, where it goes on.)
            for (const past of [1, 0]) {
              try {
                const exact = flatSplinesPlain(planeChamfer(body, edges, f.radius, past));
                const [v0, v1, v2] = [volumeOf(body), volumeOf(result), volumeOf(exact)].map(Math.abs);
                // (Or, where the kernel's own is too broken to measure by, what such a bevel takes: a wedge along
                // each edge, half the distance squared by the sine of the corner - give or take its ends.)
                const wedge = wedgeTaken();
                const asKernel = Math.abs(v2 - v1) <= 0.03 * Math.max(v0 - v1, 1e-9);
                const asWedge = wedge > 0 && v0 - v2 > 0.6 * wedge && v0 - v2 < 1.5 * wedge;
                if (shapeValid(exact) && subShapes(exact, "SOLID").length === 1 && looseness(exact) < tight(looseness(result)) && (asKernel || asWedge)) {
                  result = exact;
                  editNotes.push("The bevel was cut exactly by the app: the kernel's own came out with gaps here.");
                  break;
                }
              } catch (err) {
                if (isFault(err)) throw err;
              }
            }
          }
          // Still far from closed (half its own size, and well past what a clean body is - a helical gear's teeth
          // bevelled 0.5 come out good to a tenth of that, and are sound): not a shape to
          // build on - said, with what to do, instead of a body that breaks the steps after it.
          const left = looseness(result); 
          // (And really apart there, not only allowed to be: a drill housing's eleven edges rounded 3 are marked good to
          // 3.1 where its edges end 0.15 from their corners, and it is sound to build on.)
          if (left > Math.max(slack * 20, f.radius * 0.5, base * 3) && realGap(result) > Math.max(slack * 20, base * 3)) {
            const what = f.type === "fillet" ? "radius" : "distance";
            throw new Error(`That ${f.type} doesn't come out whole here: at this ${what} its faces don't close up (it is too big for a face beside ${edges.length > 1 ? "those edges" : "that edge"}). Try a smaller ${what}.`);
          }
        }
        // Too big for a face beside it (OpenCascade gives up): built as a true round that
        // cuts on through that face's far edge (overflow: keep surface).
        // (Or the kernel's own was not a shape to keep, see above. The app's round is held to the same; where all the
        // edges at once do not pass, one after another.)
        if (!result && plainKind) {
          // (One after another only where the kernel's or the app's own came out and was not a shape to keep: a
          // round that does not fit - two that run into each other on a thin wall - is not made to fit that way.)
          let broken = wrong;
          {
            const all = flatWhole();
            if (all) result = all;
          }
          if (!result && f.type === "fillet")
            try {
              const exact = flatSplinesPlain(blendFillet(body, edges, f.radius, false));
              if (!sane(exact) || pinchedEdges(exact) > pinchedEdges(body)) broken = true;
              else {
                result = exact;
                editNotes.push(wrong ? "The round was built exactly by the app: the kernel's own came out broken here." : "The round was too big for a face beside it, so it cuts on through that face's far edge (still exactly round).");
              }
            } catch (err) {
              if (isFault(err)) throw err;
              broken = false;
            }
          // A bevel the kernel would not make at all, on straight edges between flat faces: the plain wedge cut
          // off (see above), where it is sound and takes what such a bevel takes. (An edge ending at a round
          // made before: refused at any distance on one side of a part, made with a gap on the other.)
          if (!result && f.type === "chamfer" && !wrong)
            for (const past of [1, 0]) {
              try {
                const exact = flatSplinesPlain(planeChamfer(body, edges, f.radius, past));
                const [v0, v2] = [volumeOf(body), volumeOf(exact)].map(Math.abs);
                const wedge = wedgeTaken();
                if (sane(exact) && looseness(exact) <= Math.max(sizeOf(body) * 5e-4, looseness(body) * 1.05) && wedge > 0 && v0 - v2 > 0.6 * wedge && v0 - v2 < 1.5 * wedge) {
                  result = exact;
                  editNotes.push("The bevel was cut exactly by the app: the kernel could not make it here.");
                  break;
                }
              } catch (err) {
                if (isFault(err)) throw err;
              }
            }
          if (!result && broken && (edges.length > 1 || f.type === "chamfer"))
            try {
              const each = oneAfterAnother(body, edges.map((e) => [e]), one);
              if (sane(each)) {
                result = each;
                if (edges.length > 1) editNotes.push(`The edges were ${f.type === "fillet" ? "rounded" : "bevelled"} one after another: all at once, they did not come out whole.`);
              }
            } catch (err) {
              if (isFault(err)) throw err;
            }
        }
        // Inside corners and outside ones picked together (a face's whole outline, a boss's foot on it with its
        // outer edges): where they meet, the kernel builds no corner for a bevel, and for a round only sometimes.
        // The inside ones, then the outside ones - each found again on the body the first left, shortened where
        // the first ran into them (or the other way round, where that is what comes out sound).
        // (Both only between plain faces - flat, round, cone, ball: on a loft's free-form sides, a second bevel
        // on the body the first left brought the kernel down.)
        if (!result && plainKind && turns.includes(1) && turns.includes(-1) && plainFaces()) {
          const groups = [edges.filter((_, i) => turns[i] === -1), edges.filter((_, i) => turns[i] !== -1)];
          const tolAlong = sizeOf(body) * 1e-5;
          for (const order of [groups, [groups[1], groups[0]]]) {
            try {
              const first = one(body, order[0]);
              if (!sane(first)) continue;
              const rest = edgesAlong(first, order[1], tolAlong);
              if (!rest.length) continue;
              const both = one(first, rest);
              // (Each took from its own side: the whole is held to being sound and in one piece.)
              if (shapeValid(both) && subShapes(both, "SOLID").length === lumps) {
                result = both;
                editNotes.push(`The inside corners and the outside ones were ${f.type === "fillet" ? "rounded" : "bevelled"} one after the other: together, the kernel builds no corner where they meet.`);
                break;
              }
            } catch (err) {
              if (isFault(err)) throw err;
            }
          }
        }
        // Still nothing, and several edges: each in its turn on the body the one before left - found again there
        // by where it ran, whole or what is left of it (straight or curved). The kernel builds many an outline edge
        // by edge that it will not build at once: a face's outline where one corner was bevelled before, smaller
        // than the round now asked for - every edge of it took the round alone, and all of them together "did not
        // fit". Held to what any result is: sound, in one piece, material taken from the right side.
        if (!result && plainKind && edges.length > 1 && edges.length <= 40 && plainFaces()) {
          const tolAlong = sizeOf(body) * 1e-5;
          for (const order of [edges, [...edges].reverse()]) {
            try {
              let now = body;
              let did = 0;
              for (const e of order) {
                const list = now === body ? [e] : edgesAlong(now, [e], tolAlong);
                // (Nothing left of it: a round before it took its place.)
                if (!list.length) continue;
                const next = one(now, list);
                if (!shapeValid(next) || subShapes(next, "SOLID").length !== lumps) throw new Error("not sound");
                now = next;
                did++;
              }
              if (did > 1 && sane(now)) {
                result = now;
                editNotes.push(`The edges were ${f.type === "fillet" ? "rounded" : "bevelled"} one after another: all at once, the kernel could not build where they meet.`);
                break;
              }
            } catch (err) {
              if (isFault(err)) throw err;
            }
          }
        }
        // (No other way made it either: the kernel's own, where it at least took material from the right side - a
        // helical wheel's 180 tooth edges bevelled come out "not valid" to the kernel's own check, and sound. The
        // checks every edit ends with still stand in its way.)
        if (!result && asGiven && rightWay(asGiven)) {
          result = asGiven;
          lastResort = true;
        }
        if (result && f.type === "fillet" && !f.g2 && (f.setback ?? 0) > 0) result = setbackCorners(result, edges, f.setback!, f.radius * Math.max(1, r2 ? r2 / f.radius : 1));
        if (!result) {
          const what = f.type === "fillet" ? "radius" : "distance";
          // No corner there at all: the faces either side run smoothly into each other (the lines between a
          // freeform's patches, where a round already ends). Said as that - "too big" sent people to try smaller.
          if (edges.every((e) => smoothEdge(body, e))) throw new Error(`${edges.length > 1 ? "Those edges are" : "That edge is"} smooth already: the faces either side run into each other with no corner to ${f.type === "fillet" ? "round" : "cut"}. Pick an edge with a corner.`);
          throw new Error(`That ${f.type} doesn't fit here - the ${what} is too big for the faces around ${edges.length > 1 ? "those edges" : "that edge"}. Try a smaller ${what}.`);
        }
        return result;
        };
        // A round face's seam at an end of one of the edges (see seam.ts): the kernel rounds and bevels next to
        // nothing that ends on one - it throws, or hands back a body with a gap or half of it gone, and what the
        // other ways then make of it is a poorer shape. So where there is such a seam, and the kernel's own is not
        // clean as the body is, the body with the seam taken out of the way is worked on first; the face is made
        // whole again after. (Where the kernel's own is clean, the body is left as it is: a ball with a boss on it
        // took its rounds either way, and with the seam moved a later cut left it in two.)
        const kernelClean = (): boolean => {
          try {
            const r = (f.type === "fillet" ? body.fillet(f.radius, (finder) => finder.inList(edges)) : body.chamfer(f.radius, (finder) => finder.inList(edges))) as Shape3D;
            return isHealthy(healthOf(r)) && subShapes(r, "SOLID").length === subShapes(body, "SOLID").length && looseness(r) <= Math.max(sizeOf(body) * 1e-4, looseness(body) * 1.05);
          } catch (err) {
            if (isFault(err)) throw err;
            return false;
          }
        };
        let result: Shape3D | null = null;
        let seamless = false;
        const away = plainAsked ? seamsAway(body, edges) : null;
        if (away && !kernelClean())
          try {
            const made = attempt(away.body, away.edges);
            const [was, now] = [healthOf(body), healthOf(made)];
            if (isHealthy(now) && now.shells === was.shells) {
              result = made;
              seamless = true;
            }
          } catch (err) {
            if (isFault(err)) throw err;
          }
        if (!result) {
          const notesBefore = editNotes.length;
          let why: unknown = null;
          lastResort = false;
          try {
            result = attempt(body, edges);
          } catch (err) {
            if (isFault(err)) throw err;
            why = err;
          }
          // Refused, or only the kernel's own broken one to give: the edges that run on smoothly from the picked ones
          // taken with them (see smoothRun) - a loft's top rim, one of its arcs picked: refused at every size, the
          // whole rim made at once by the kernel. Only the kernel's own, asked once (a hair less where that would
          // take a face's whole width, as takesWholeFace), and only where it comes out clean (as kernelClean) and
          // takes material from the side the picked edges do. Where nothing runs on smoothly from the picked edges
          // a refusal costs only a look at the edges that meet them. (A second try a hair less, as the kernel's
          // round above, made nothing more this way, and cost a kernel's try each time.)
          // (Not where the picked edges have no corner at all: what runs on from those is other edges altogether.)
          // (Nor with a setback: the round carried on is made without one, and the setback's own refusal - its
          // corners not all picked, or too small - is what has to be said.)
          // (Looked for too where the picked edges were refused as a thin wall's two rims: a run of more than 64
          // edges is past what that check looks at, and the kernel may make it - a star loft's top rim of 69 arcs,
          // six of them picked and rounded 1.)
          const setback = f.type === "fillet" && (f.setback ?? 0) > 0;
          const run = plainAsked && !setback && (why || lastResort) ? smoothRun(body, edges, (e) => !smoothEdge(body, e)) : null;
          const bevel = f.type === "chamfer";
          if (run && !edges.every((e) => smoothEdge(body, e)) && !roundsCollide(body, run, f.radius, bevel))
            try {
              const r = takesWholeFace(body, run, f.radius, bevel) ? f.radius * (1 - 1e-6) : f.radius;
              const turns = edges.map((e) => edgeTurn(body, e));
              const v0 = Math.abs(volumeOf(body));
              const all = (bevel ? body.chamfer(r, (finder) => finder.inList(run)) : body.fillet(r, (finder) => finder.inList(run))) as Shape3D;
              const v1 = Math.abs(volumeOf(all));
              const side = turns.every((t) => t === 1) ? v1 < v0 : turns.every((t) => t === -1) ? v1 > v0 : true;
              if (side && isHealthy(healthOf(all)) && subShapes(all, "SOLID").length === subShapes(body, "SOLID").length && looseness(all) <= Math.max(sizeOf(body) * 1e-4, looseness(body) * 1.05)) {
                const n = run.length - edges.length;
                editNotes.length = notesBefore;
                editNotes.push(`The ${bevel ? "bevel" : "round"} was carried on along ${n} more edge${n > 1 ? "s" : ""} that ${n > 1 ? "run" : "runs"} on smoothly from ${edges.length > 1 ? "those" : "the one"} picked: it could not stop where they meet.`);
                result = all;
                why = null;
              }
            } catch (err) {
              if (isFault(err)) throw err;
            }
          if (why) throw why;
        }
        let made = flatSplinesPlain(result!);
        if (seamless)
          try {
            const one = unify(made);
            if (one.faces.length < made.faces.length && shapeValid(one) && openEdges(one).length === 0 && Math.abs(volumeOf(one) - volumeOf(made)) <= 1e-7 * Math.abs(volumeOf(made))) made = one;
          } catch (err) {
            if (isFault(err)) throw err;
          }
        bodies.set(bodyId, made);
      }
      return;
    }

    case "shell": {
      // (0 thick: the kernel was asked for walls of nothing and worked at it for over 20 minutes.)
      if (!(Math.abs(f.thickness) > 1e-6)) throw new Error("The wall thickness must be more than 0");
      const body = need(bodies, f.body);
      let faces = f.faces.map((r) => resolveFace(body, r));
      shellSources.set(f.id, wallSources(body));
      // Every face picked (a ball's one round face) leaves no wall to keep: hollow it sealed instead.
      if (faces.length && body.faces.every((g) => faces.some((h) => h.isSame(g)))) {
        faces = [];
        editNotes.push("Every face of the body was picked, so there's no opening: it's hollow inside, sealed. Pick fewer faces for an opening.");
      }
      // A freeform: drop the picked cage faces and thicken the rest inward -
      // exact, where shelling its smooth surfaces is unreliable.
      const ff = ctx.freeforms.get(f.body);
      // (Not an open one given a Thickness: its body is the thickened sheet - shelled as any body is. It was
      // taken for its bare sheet, and a thin sheet with a patch missing came out beside it.)
      if (ff && faces.length && !ff.feature.thickness) {
        bodies.set(f.body, shellFreeform(ff, faces, Math.abs(f.thickness)));
        ctx.freeforms.delete(f.body);
        return;
      }
      // A body of several solids apart (two shapes pulled up as one body, a block a slot cut in two): each shelled on
      // its own, with the faces picked on it (one with none picked hollowed sealed, as a body shelled whole had them).
      // Two round pieces were refused, "try a smaller thickness", whatever the thickness.
      const solids = ff ? [] : (subShapes(body, "SOLID").map((s) => cast(s)) as Shape3D[]);
      if (solids.length > 1) {
        const parts: Shape3D[] = [];
        for (const s of solids) {
          const own = faces.filter((g) => s.faces.some((h) => h.isSame(g)));
          const one = new Map(bodies);
          one.set(f.body, s);
          await apply({ ...f, faces: own.map((g) => ({ body: f.body, center: faceInfoKept(g).center, normal: faceInfoKept(g).normal, area: faceInfoKept(g).area })) }, { ...ctx, bodies: one });
          parts.push(one.get(f.body)!);
        }
        shellSources.set(f.id, wallSources(body));
        bodies.set(f.body, makeCompound(parts as never) as unknown as Shape3D);
        return;
      }
      // A round body with a point at its tip (a ball, a dome) stretched unevenly by a Scale: refused before the kernel
      // is asked. With a face opened it broke the engine, which was restarted before the same refusal was shown.
      if (stretchedUnevenly(f.id, f.body, body) && body.edges.some((e) => getOC().BRep_Tool.Degenerated(e.wrapped))) throw new Error(STRETCHED_SHELL);
      // Positive thickness shells inward (negative grows outward with rounded corners).
      const t = Math.abs(f.thickness);
      // (To a thousandth first: a hollowed body is well off what it was. Only one within a hundredth is measured exactly.)
      const q0 = Math.abs(quickVolume(body));
      const hollowed = (s: Shape3D | null): s is Shape3D => !!s && (Math.abs(Math.abs(quickVolume(s)) - q0) > 0.01 * q0 || Math.abs(Math.abs(volumeOf(s)) - Math.abs(volumeOf(body))) > 1e-6 * Math.abs(volumeOf(body)));
      // A shell to trust: hollow, a sound solid, a wall behind every face it
      // kept and nothing left deep inside. OpenCascade can "succeed" without
      // hollowing anything, or hollowing only a corner of it - or hollow it
      // and leave a wall out: where two faces are closer together than two
      // walls (a pocket 1.7 mm from a hole, 1 mm walls) it dropped the
      // pocket's walls without a word, the pocket a window into the hollow.
      const kept = body.faces.filter((g) => !faces.some((h) => h.isSame(g)));
      const gaps = openEdges(body).length;
      // (No hair-thin faces either, as every edit is held to: the exact case
      // above comes out "fine" with its inside rounds shrunk to slivers.)
      const thin0 = hairThin(body);
      const fine = (s: Shape3D) => {
        if (hairThin(s) <= thin0) return true;
        try {
          return hairThin(unify(s)) <= thin0;
        } catch {
          return false;
        }
      };
      // (The quick checks first: measuring the volume of a way that came out
      // wrong took 6.6 s in a split box's shell, the hair-thin faces that
      // turned it down a fifth of a second.)
      const good = (s: Shape3D | null): s is Shape3D => !!s && shapeValid(s) && openEdges(s).length <= gaps && fine(s) && hollowed(s) && wallsStand(body, s, kept, t) && hollowInside(body, s, kept, t);
      // The ways there are, in turn: in one step (no face picked: that gives
      // only the inner core back - a battery case came out solid); hollowed
      // with an offset copy of the body, the openings cut through (many-faced
      // shapes trip the one-step shell); and that a hair thicker - a wall
      // exactly as thick as the corners are round (2 mm walls in a box with
      // 2 mm corners) has inside corners that shrink to nothing, and that
      // exact case defeats both: a hair thicker gives the sharp inside corner
      // it should have.
      const ways: (() => Shape3D | null)[] = [
        () => {
          if (!faces.length) return null;
          try {
            return body.shell(t, (finder) => finder.inList(faces));
          } catch {
            return null;
          }
        },
        // ...the same with the walls' inside corners met sharp: on a cone or a tapered extrude opened at an end the
        // first way fails, and the next one carried the hollow straight out through the last wall's depth - a lip
        // inside the opening where the walls widen, a thin rim where they narrow.
        () => (faces.length ? thickSolid(body, faces, t) : null),
        () => shellByOffset(body, faces, t),
        // (Sealed too: a closed box with 2 mm rounds hollowed 2 thick.)
        // (And two thousandths of a mm more: a thousandth of 1 mm walls round 1 mm rounds was still too close, and
        // the box was refused - it took the walls more than a thousandth of a mm past the rounds.)
        ...[t * (1 + 1e-4), t * (1 + 1e-3), t + 2e-3].map((w) => () => shellByOffset(body, faces, w)),
        // ...and the hollow put together from what is cut out of the body, each
        // cut-out grown on its own: where two of them are closer than two walls
        // (a pocket 1.7 mm from a hole, 1 mm walls) offsetting the whole body fails.
        () => shellByOffset(body, faces, t, true),
      ];
      let out: Shape3D | null = null;
      // (Hollow, but torn or broken: put right below, if nothing better comes -
      // the first of them, found only then: its volume can be slow to measure.)
      const tried: Shape3D[] = [];
      for (const way of ways) {
        const made = way();
        if (good(made)) {
          out = made;
          break;
        }
        if (made) tried.push(made);
      }
      const rough = out ? null : (tried.find((m) => hollowed(m)) ?? null);
      if (!out && rough) {
        // Put right as any edit's result is - and then held to the same: a
        // broken shell "repaired" came out sound and a sixth too light, the
        // walls round two bores gone.
        const fixed = repairShape(rough, { maxSolids: Math.max(1, subShapes(body, "SOLID").length) });
        if (fixed && good(fixed.shape)) {
          if (fixed.fixes.length) editNotes.push(`Repaired automatically: ${fixed.fixes.join(", ")}.`);
          out = fixed.shape;
        }
      }
      // (A pocket or a blind hole cut into the face being opened hangs from that face alone.)
      const loose = faces.some((g) => g.clone().innerWires().length > 0);
      // (A curved body stretched more one way than another: its curved faces are fitted surfaces the kernel cannot
      // move in by a wall, and the walls said not to fit, which was not it.)
      if (!out && stretchedUnevenly(f.id, f.body, body)) throw new Error(STRETCHED_SHELL);
      // Walls that meet in the middle: said as that, with the thickness that fits. (A ball 20 across with walls of 10
      // was told of holes near sides and pockets near holes it does not have; a block "try a smaller thickness".)
      // Across the body's box each way: walls from both sides, from one where a face that way is open, none where
      // both are. (Said only where every open face is flat and square to the box: others it cannot tell.)
      if (!out) {
        const bb = body.boundingBox;
        const sizes = [bb.width, bb.height, bb.depth];
        const open = [0, 0, 0].map(() => new Set<number>());
        let square = true;
        for (const g of faces) {
          const n = g.geomType === "PLANE" ? norm(g.normalAt().toTuple() as Vec3) : null;
          const a = n ? n.findIndex((x) => Math.abs(x) > 1 - 1e-9) : -1;
          if (a < 0) square = false;
          else open[a].add(Math.sign(n![a]));
        }
        const room = sizes.map((d, a) => (open[a].size === 2 ? Infinity : open[a].size === 1 ? d : d / 2));
        const most = Math.min(...room);
        const across = sizes[room.indexOf(most)];
        if (square && t >= most * (1 - 1e-9)) throw new Error(`Walls ${+t.toFixed(4)} mm thick leave no room inside: the body is ${+across.toFixed(4)} mm across${most < across ? "" : ", open on one side,"} there - make them thinner than ${+most.toFixed(4)} mm`);
      }
      if (!out) throw new Error(!rough ? "Shell didn't work on this shape (try a smaller thickness)" : loose ? `${WALLS_CLASH} - or what is cut into the opened face would be left standing loose (open another face)` : WALLS_CLASH);
      bodies.set(f.body, out);
      return;
    }

    case "boolean": {
      let target = need(bodies, f.target);
      // (The body itself counts towards a whole pattern: the original of a row joined with all its copies took in
      // none of the new ones when the row got longer.)
      const toolIds = bodyList([f.target, ...f.tools], bodies, "tools", f.whole).filter((t) => t !== f.target);
      if (!toolIds.length) throw bodyGone(f.tools);
      const solidsIn = (x: Shape3D) => distinctCount(x.wrapped, "SOLID");
      // Subtract: every tool at once (see cutAway), each kept the clearance
      // away if one is set, cut from the body, the tools or all of them.
      if (f.op === "subtract" && toolIds.length) {
        const tools = toolIds.map((t) => need(bodies, t));
        if (!solidsIn(target) || tools.some((t) => !solidsIn(t)))
          throw new Error("One of these is an open surface (e.g. a freeform with a hole), not a solid. Close it first: tap an edge of the hole → Fill hole, or give it a Thickness - then Union.");
        const gap = Math.max(0, f.clearance ?? 0);
        const from = f.cutFrom ?? "body";
        // Each body grown by the gap it keeps from the others (once each).
        const grown = new Map<Shape3D, Map<number, Shape3D[]>>();
        const grow = (s: Shape3D, by: number): Shape3D[] => {
          if (!(by > 0)) return [s.clone()];
          let g = grown.get(s)?.get(by);
          if (!g) {
            // (A threaded body: the same thread cut on the body grown. The kernel can't grow a thread's own faces.)
            // (One it can't grow: said at once - see grownThreaded.)
            const t = grownThreaded(s, by, toolIds[tools.indexOf(s)] ?? (s === target ? f.target : ""), ctx.made);
            if (typeof t === "string") throw new Error(t);
            g = t ?? grownBy(s, by) ?? undefined;
            if (!g) throw new Error(NOT_CLEAR.replace("@", String(+by.toFixed(4))));
            grown.set(s, (grown.get(s) ?? new Map()).set(by, g));
          }
          return g.map((x) => x.clone());
        };
        if (from === "body") {
          const out = cutAway(target, tools.flatMap((t) => grow(t, gap)));
          // Nothing cut (the bodies only touch it, or are apart from it): said - they were taken away and the body
          // stayed as it was, without a word.
          if (Math.abs(volumeOf(out) - volumeOf(target)) <= Math.abs(volumeOf(target)) * 1e-9) editNotes.push(SUBTRACT_MISSED);
          if (!f.keepTools) for (const t of toolIds) bodies.delete(t);
          // Kept as it was: the result is a body of its own.
          bodies.set(f.keepTarget ? f.id : f.target, out);
          return;
        }
        // The others give way: each cut by the body, grown by the gap.
        if (from === "tools") {
          const outs = tools.map((t) => cutAway(t, grow(target, gap)));
          outs.forEach((o, k) => bodies.set(toolIds[k], o));
          return;
        }
        // All of them, in turn: each gives way half the gap to the ones still
        // to come, and the ones before it what's left - itself less the
        // earlier ones grown by the whole gap, but its own core (itself
        // brought in by half the gap) kept. So any two end up the gap apart,
        // half from each where they overlapped: a peg through a plate, a hole
        // r + gap/2 and a pin r - gap/2. Only the bodies as they were are
        // grown or brought in (the kernel can't grow a cut one: its round
        // from the cut is the gap's own radius).
        const ids = [f.target, ...toolIds];
        const was = [target, ...tools];
        const now = was.map((b, k) => {
          const by = was.slice(k + 1).flatMap((x) => grow(x, gap / 2));
          if (k > 0) {
            let early = fuseAll(was.slice(0, k).flatMap((x) => grow(x, gap)));
            const core = gap > 0 ? broughtIn(b, gap / 2) : b.clone();
            // (Its core not kept, if that cut fails: more is cut away, still the gap apart.)
            if (core) {
              try {
                early = fuzzyBoolean("cut", early, core);
              } catch (err) {
                if (isFault(err)) throw err;
              }
            }
            if (!isEmpty(early)) by.push(early);
          }
          return by.length ? cutAway(b, by) : b;
        });
        now.forEach((s, k) => bodies.set(ids[k], s));
        return;
      }
      let open: number | undefined;
      // Union: a body that only touches one picked after it is joined once that one is in (picked in another
      // order, a row of three was refused as not touching).
      const queue = [...toolIds];
      let waited = 0;
      while (queue.length) {
        const t = queue.shift()!;
        const tool = need(bodies, t);
        const openWas = open;
        const solids = (x: Shape3D) => distinctCount(x.wrapped, "SOLID");
        // An open freeform (a surface with a hole) isn't a solid: nothing to join into.
        if (!solids(target) || !solids(tool))
          throw new Error("One of these is an open surface (e.g. a freeform with a hole), not a solid. Close it first: tap an edge of the hole → Fill hole, or give it a Thickness - then Union.");
        const before = f.op === "union" ? solids(target) + solids(tool) : 0;
        const prev = target;
        target = f.op === "union" ? target.fuse(tool) : f.op === "subtract" ? target.cut(tool) : target.intersect(tool);
        // A join that leaves a gap (a coil wound round a hollowed cowl: one
        // edge left open where the two met): the tolerant join closes it.
        if (f.op === "union") {
          open ??= openEdges(prev).length;
          let now = openEdges(target).length;
          if (now > open + openEdges(tool).length) {
            try {
              const fz = fuzzyBoolean("fuse", prev, tool);
              const nz = openEdges(fz).length;
              if (nz < now && booleanVolumeOk("fuse", prev, tool, fz)) [target, now] = [fz, nz];
            } catch {
              // keep the plain result: the usual checks speak for it
            }
          }
          open = now;
        }
        // A union joins: a body that doesn't touch would only be grouped with it, not joined.
        if (f.op === "union" && solids(target) >= before) {
          if (waited < queue.length) {
            queue.push(t);
            target = prev;
            open = openWas;
            waited++;
            continue;
          }
          // (Meeting only along an edge or at a point, they were said not to touch at all.)
          let meet = false;
          try {
            meet = distanceBetween(prev, tool) <= 1e-7;
          } catch {
            // can't tell: said as apart
          }
          throw new Error(meet ? "These bodies only meet along an edge or at a point - Union needs them to overlap or share a face (move one onto the other first)" : "These bodies don't touch - Union needs them to overlap or touch (move one onto the other first)");
        }
        waited = 0;
        if (!(f.op === "intersect" && f.keepTools)) bodies.delete(t);
      }
      // (Intersect of bodies that only touch or are apart: said why, not only that nothing came out.)
      if (isEmpty(target)) throw new Error(f.op === "intersect" ? "The result is empty: no space is inside all of these bodies at once - move them so they overlap" : "The result is empty");
      bodies.set(f.op === "intersect" && f.keepTarget ? f.id : f.target, target);
      return;
    }

    case "transform":
      transform(f, ctx);
      return;

    case "split": {
      const body = need(bodies, f.body);
      for (const q of [...(f.noPlane ? [] : [f.plane]), ...(f.planes ?? [])]) if (!(len(q.normal) > 1e-9) || q.normal.some((v) => !Number.isFinite(v))) throw new Error("A split plane has no direction: pick it again");
      // Several planes, or bodies, at once: every piece they cut it into. The
      // first stays the body (the biggest, or by place with two planes or
      // more); the others are new ones.
      if (f.planes?.length || f.tools?.length || f.noPlane) {
        const planes = [...(f.noPlane ? [] : [f.plane]), ...(f.planes ?? [])];
        // (A whole pattern of tools stays whole when its count changes: see bodyList.)
        const tools = (f.tools?.length ? bodyList(f.tools, bodies, "tools", f.whole) : []).filter((t) => t !== f.body).map((t) => need(bodies, t));
        if (!planes.length && !tools.length) throw new Error("Pick a plane or a body to split it with");
        const pieces = splitAll(body, planes, tools);
        if (pieces.length < 2) throw new Error("Nothing it's split with cuts through the body");
        bodies.set(f.body, pieces[0]);
        pieces.slice(1).forEach((p, k) => bodies.set(k ? `${f.id}:${k + 1}` : f.id, p));
        return;
      }
      const half = halfSpace(f.plane, body);
      let a: Shape3D | null = null, b: Shape3D | null = null;
      try {
        a = body.intersect(half);
        b = body.cut(half);
      } catch {
        // Faces lying on the plane (a coil's end drawn on it) can stop the
        // plain split: the tolerant one treats them as on it.
      }
      // A plane crossing a round face's seam twice (the top off a ball turned
      // round the pipe's axis) gives the plain split an empty, broken half,
      // with no error: the halves must be sound and add up to the body.
      const whole = Math.abs(volumeOf(body));
      const sound = (s: Shape3D | null) => !!s && !isEmpty(s) && shapeValid(s);
      const addsUp = () => Math.abs(Math.abs(volumeOf(a!)) + Math.abs(volumeOf(b!)) - whole) <= Math.max(1e-9, whole * 1e-4);
      if (!sound(a) || !sound(b) || !addsUp()) {
        a = fuzzyBoolean("common", body, half);
        b = fuzzyBoolean("cut", body, half);
      }
      const [inside, outside] = [a as Shape3D, b as Shape3D];
      if (isEmpty(inside) || isEmpty(outside)) throw new Error("The plane doesn't cut through the body");
      bodies.set(f.body, outside);
      bodies.set(f.id, inside);
      return;
    }

    case "plane": {
      let plane = f.plane;
      // The faces it was made from: its square is drawn by them.
      const by: Face[] = [];
      if (f.face) {
        const body = bodies.get(f.face.body);
        // (Its body switched off or gone: the plane stays where it was made, with a word - it went back there quietly,
        // and what was drawn on it with it, though the face had moved since.)
        if (!body) editNotes.push(switchedOff.has(f.face.body) ? "The body of the face this plane was made from is switched off: the plane stays where it was made until that step is back on." : "The body of the face this plane was made from is gone: the plane stays where it was made.");
        if (body) {
          const face = resolveFace(body, f.face);
          by.push(face);
          const info = faceInfoKept(face);
          // (Its own X kept when the face turned only a little, laid onto the face: kept as it was, it stood off the
          // face, and a sketch on the plane came out skewed and tilted.)
          if (info.plane) {
            const n = norm(info.plane.normal);
            const x = sub(f.plane.xDir, scale(n, dot(f.plane.xDir, n)));
            plane = { ...info.plane, xDir: dot(info.plane.normal, f.plane.normal) > 0.999 && len(x) > 1e-9 ? norm(x) : info.plane.xDir };
          }
        }
      }
      for (const r of f.near ?? []) {
        try {
          const body = bodies.get(r.body);
          if (body) by.push(resolveFace(body, r));
        } catch {
          // (A face it was made by is gone: drawn by the others, or as before.)
        }
      }
      plane = { ...plane, origin: add(plane.origin, scale(plane.normal, f.offset)) };
      // (A plane as far off as a body may not reach: an offset of a million million was taken, and the view with it.)
      if (!(Math.max(...plane.origin.map(Math.abs)) < MAX_REACH)) throw new Error("This would be more than 10 km from the origin - check its values (a typo?)");
      // (Older projects: how it was made, from its name.)
      const kind = f.kind ?? (/^Midplane/.test(f.name) ? "mid" : /3 Points/.test(f.name) ? "3pt" : /Perp/.test(f.name) ? "perp" : /on Curve/.test(f.name) ? "curve" : /Angle/.test(f.name) ? "angle" : /Parallel/.test(f.name) ? "parallel" : "offset");
      // Its square: half as big again as the faces it was made from, over their middle (as they are seen along the
      // plane's normal) - or where and as big as the step itself says.
      let at = f.shown?.at;
      let size = f.shown?.size;
      if (by.length) {
        const u = norm(plane.xDir);
        const v = cross(norm(plane.normal), u);
        let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
        for (const face of by) {
          for (const e of face.edges) {
            for (const k of [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1]) {
              const q = sub(e.pointAt(k).toTuple() as Vec3, plane.origin);
              const [a, b] = [dot(q, u), dot(q, v)];
              u0 = Math.min(u0, a);
              u1 = Math.max(u1, a);
              v0 = Math.min(v0, b);
              v1 = Math.max(v1, b);
            }
          }
        }
        if (u1 > u0 || v1 > v0) {
          size = 1.5 * Math.max(u1 - u0, v1 - v0);
          at ??= add(add(plane.origin, scale(u, (u0 + u1) / 2)), scale(v, (v0 + v1) / 2));
        }
      }
      ctx.planes.set(f.id, { id: f.id, name: f.name, plane, kind, ...(at ? { at } : {}), ...(size && size > 0 ? { size } : {}) });
      return;
    }

    case "axis":
      ctx.axes.set(f.id, { id: f.id, name: f.name, plane: { origin: f.origin, normal: norm(f.dir), xDir: xDirFor(norm(f.dir)) } });
      return;

    case "import": {
      const rounding = f.format === "stl" && !!f.round;
      const cacheKey = rounding ? `round:${f.data}` : f.data;
      let shape = importCache.get(cacheKey);
      if (!shape) {
        const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
        const blob = new Blob([bytes]);
        // (A corner that is not a number: the kernel's reader never came back from such a file.)
        if (f.format === "stl" && stlBadPoint(bytes)) throw new Error("This STL file is damaged: some of its corners are not numbers");
        try {
          // (A mesh asked to be made into faces: its flat faces built whole here, whichever way they face; where
          // that cannot be done, the kernel's own reading of the file.)
          const whole = rounding ? meshBodyOf(bytes) : null;
          shape = whole?.shape ?? ((f.format === "step" ? await importSTEP(blob) : f.format === "brep" ? readBRep(bytes) : readSTL(bytes)) as Shape3D);
        } catch (err) {
          // (The engine itself breaking down is for whoever runs it - it was
          // taken for a file that couldn't be read, and the broken engine kept.
          // A mesh too big says so in its own words.)
          if (isFault(err) || err instanceof TooBig) throw err;
          // (OpenCascade's own words were "This shape has not type, it is null".)
          throw new Error(f.format === "step" ? "This STEP file couldn't be read - it may be damaged" : f.format === "brep" ? "This file's shape couldn't be read - it may be damaged, or saved by a newer version of its program" : "This STL file couldn't be read");
        }
        if (isEmpty(shape)) throw new Error("The file contains no solid geometry");
        importCache.set(cacheKey, shape);
      }
      // A file of several solids (an assembly; this app's own STEP of two bodies): each a body of its own, to pick,
      // hide, move and cut by itself. (They came in as one body of several pieces: the two bodies of a project
      // saved as STEP and opened again were one, that nothing could take apart.)
      const solids = f.apart && (f.format === "step" || f.format === "brep" || rounding) ? subShapes(shape, "SOLID") : [];
      // Surfaces lying loose beside the solids (a sketch face, a reference surface saved with the part): one body of
      // their own after the solids. (With one solid they came in as part of its body, whose volume then read wrong;
      // with several they were dropped without a word.)
      const loose = solids.length && (f.format === "step" || f.format === "brep") ? looseSheets(shape) : [];
      if (solids.length > 1 || loose.length) {
        solids.forEach((s, i) => bodies.set(i ? `${f.id}:${i}` : f.id, cast(s) as Shape3D));
        if (loose.length) bodies.set(`${f.id}:${solids.length}`, (loose.length === 1 ? loose[0] : makeCompound(loose)) as Shape3D);
        return;
      }
      bodies.set(f.id, shape);
      return;
    }

    case "delete":
      for (const b of bodyList(f.bodies, bodies, "bodies", f.whole)) bodies.delete(b);
      return;

    case "image":
      return; // drawn by the UI only

    case "freeformEdit":
      // (Put into its freeform before the rebuild: nothing more to do here.)
      if (!editable.has(f.target)) throw new Error("The freeform this edits is gone (deleted, or switched off)");
      return;

    case "freeform":
      bodies.set(f.id, freeformShape(f, AFFINE_ID));
      ctx.freeforms.set(f.id, { feature: f, m: AFFINE_ID });
      return;

    case "scaleFace": {
      const body = need(bodies, f.face.body);
      bodies.set(f.face.body, staysClosed(body, scaleFace(body, resolveFace(body, f.face), f.u, f.factors)));
      return;
    }

    case "faceFreeform": {
      const body = need(bodies, f.face.body);
      const face = resolveFace(body, f.face);
      if (!f.cage?.verts?.length) throw new Error("Made before Freeform Face had a cage: tap the face, Edit Freeform, and shape it again");
      // The cage follows the face (an earlier step moved it).
      const c = face.center.toTuple() as Vec3;
      const cage = { faces: f.cage.faces, verts: f.cage.verts.map((v) => add(c, v)) };
      // Several faces side by side: one smooth surface over them all (no fitted way for those).
      if (f.more?.length) {
        const Fs = [face, ...f.more.map((r) => resolveFace(body, r))];
        const n = facesNormal(Fs.map((F) => F.normalAt().toTuple() as Vec3));
        try {
          bodies.set(f.face.body, staysClosed(body, sheetFaces(body, Fs, cage, n)));
        } catch (err) {
          if (isFault(err) || (err instanceof Error && /holes in them/.test(err.message))) throw err;
          throw new Error("These faces can't be made one smooth surface like that - move the points less, or pick fewer faces");
        }
        return;
      }
      const n = norm(face.normalAt().toTuple() as Vec3);
      // Through the cage's surface twice as fine as the cage; if the face
      // can't be filled through that many points (a fine cage on an outline
      // with inward corners), through the cage's own.
      if (!faceCagePoints(cage, n, false)) return;
      // The cage's own smooth surface, its border on the face's edges. (A cage
      // whose border doesn't follow the edges - laid before it did - or a
      // body that won't close round it: fitted through its points instead.)
      try {
        bodies.set(f.face.body, staysClosed(body, sheetFace(body, face, cage)));
        return;
      } catch (err) {
        if (isFault(err) || (err instanceof Error && /holes in them/.test(err.message))) throw err;
      }
      let last: unknown;
      for (const fine of [true, false]) {
        const pts = faceCagePoints(cage, n, fine);
        if (!pts) return;
        try {
          bodies.set(f.face.body, staysClosed(body, freeformFace(body, face, onFace(face, pts))));
          return;
        } catch (err) {
          if (isFault(err)) throw err;
          last = err;
        }
      }
      throw last;
    }

    case "replaceFace": {
      const body = need(bodies, f.face.body);
      const face = resolveFace(body, f.face);
      // Follow the target face if it's still there; else the plane as saved.
      let plane = f.plane;
      if (f.target) {
        const tb = bodies.get(f.target.body);
        const tf = tb && (() => {
          try {
            return resolveFace(tb, f.target!);
          } catch {
            return null;
          }
        })();
        if (tf?.geomType === "PLANE") plane = planeOf(tf);
      }
      // Keep the face pointing the way it pointed (outward).
      const n0 = planeOf(face).normal;
      const n = dot(plane.normal, n0) < 0 ? scale(plane.normal, -1) : plane.normal;
      const put = staysClosed(body, replaceFacePlane(body, face, { origin: plane.origin, normal: n, xDir: xDirFor(n) }));
      // (A part running through the face - a big round nose poking out below a plate's bottom - can come out
      // touching the rest only along lines, with nothing said: a body every later step stumbles on.)
      if (pinchedEdges(put) > pinchedEdges(body))
        throw new Error("Put on that plane, the face would leave the body joined to itself only along a line (a part that runs through the face meets it there) - pick a plane that clears that part, or one that cuts well into it");
      bodies.set(f.face.body, put);
      return;
    }

    case "hole": {
      const body = need(bodies, f.face.body);
      const face = resolveFace(body, f.face, (g) => g.geomType === "PLANE");
      const out = norm(face.normalAt().toTuple() as Vec3);
      const on = planeOf(face).origin;
      // Where: the centre of the round edge it was put on, the face's middle, or the place itself - on the face's
      // plane as it is now (the face moved out or in since: the hole starts at it still).
      let at = f.at;
      if (f.around) {
        try {
          at = roundCentre(resolveEdge(body, f.around)) ?? at;
        } catch {
          // The edge is gone: where it was put.
        }
      } else if (f.centered) at = faceMiddle(face);
      else if (f.from) {
        try {
          const lines = f.from.map((x) => {
            const e = resolveEdge(body, x.edge);
            if (e.geomType !== "LINE") throw new Error("not straight");
            return { a: e.pointAt(0).toTuple() as Vec3, b: e.pointAt(1).toTuple() as Vec3, d: x.d };
          });
          at = holeFromLines(at, faceMiddle(face), out, lines[0], lines[1]) ?? at;
        } catch {
          // An edge is gone, or round now: where it was put.
        }
      }
      at = sub(at, scale(out, dot(sub(at, on), out)));
      const into = scale(out, -1);
      // Right through: past the far side of the body, wherever that is.
      let depth = f.depth;
      if (f.through) {
        const [lo, hi] = body.boundingBox.bounds as [Vec3, Vec3];
        depth = 0;
        for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) depth = Math.max(depth, dot(sub([x, y, z], at), into));
        depth += Math.max(1, f.diameter);
      }
      const fault = holeFault(f, depth);
      if (fault) throw new Error(fault);
      // Its mouth is open: nothing of the body over it. (Put on the plate under a boss - the boss's foot is a round
      // edge to catch on - it was drilled from the plate's face down, a hollow under the boss that nothing showed.)
      if (insideOf(body, [add(at, scale(out, Math.max(2e-3, f.diameter * 0.05)))])[0]) throw new Error("The body covers the hole there: tap the face the screw goes in from.");
      const made = body.cut(holeCutter(f, at, into, depth, Math.max(1e-3, f.diameter * 0.01))) as Shape3D;
      if (!(volumeOf(body) - volumeOf(made) > 1e-9)) throw new Error("The hole is off the body there: nothing to drill into. Drag it onto the face.");
      if (pinchedEdges(made) > pinchedEdges(body)) editNotes.push(PINCHED_CUT);
      bodies.set(f.face.body, made);
      return;
    }

    case "boss":
    case "snap": {
      const body = need(bodies, f.face.body);
      const face = resolveFace(body, f.face, (g) => g.geomType === "PLANE");
      const out = norm(face.normalAt().toTuple() as Vec3);
      const fault = f.type === "boss" ? bossFault(f) : snapFault(f);
      if (fault) throw new Error(fault);
      const at = placedAt(body, face, out, f);
      bodies.set(f.face.body, f.type === "boss" ? bossOn(body, f, at, out) : snapOn(body, f, at, out));
      return;
    }

    case "lip": {
      if (!f.faces.length) throw new Error("Tap the rim the lip goes along");
      const fault = lipFault(f);
      if (fault) throw new Error(fault);
      const id = f.faces[0].body;
      if (f.faces.some((x) => x.body !== id)) throw new Error("The rim's faces must be of one body");
      const body = need(bodies, id);
      bodies.set(id, lipOn(body, f.faces.map((x) => resolveFace(body, x, (g) => g.geomType === "PLANE")), f, editNotes));
      return;
    }

    case "rib": {
      const fault = ribFault(f);
      if (fault) throw new Error(fault);
      if (f.path.kind !== "sketch") throw new Error("A rib is made from lines of a sketch");
      const sketch = ctx.sketches.get(f.path.sketch);
      if (!sketch) throw new Error("The rib's sketch was deleted");
      // Lines that do not run end to end (a cross, two apart): a rib along each by itself.
      let wires: Wire[];
      try {
        wires = [pathWire(f.path, ctx)];
      } catch (err) {
        const path = f.path;
        if (path.entities.length < 2 || path.entities.some((e) => !sketch.entities.some((x) => x.id === e))) throw err;
        wires = path.entities.map((e) => entitiesWire(sketch.entities, [e], sketch.plane));
      }
      // The body named, or the first one the lines are on or over.
      const ids = f.target && bodies.has(f.target) ? [f.target] : [...bodies.keys()];
      for (const wire of wires) {
        let why: Error | null = null;
        let made = false;
        for (const id of ids) {
          try {
            bodies.set(id, ribOn(bodies.get(id)!, wire, sketch.plane.normal, f));
            made = true;
            break;
          } catch (err) {
            why ??= err as Error;
          }
        }
        if (!made) throw why ?? new Error("There is no body for the rib to stand on");
      }
      return;
    }

    case "thread": {
      const body = need(bodies, f.face.body);
      const face = threadTarget(body, f);
      const cy = cylinderOf(face);
      // (How it was cut is kept by its step: a clearance round the body is the same thread cut on the body grown -
      // see grownThreaded.)
      if (cy) {
        const a = norm(cy.a);
        const ts: number[] = [];
        for (const e of face.edges) for (const k of [0, 0.25, 0.5, 0.75, 1]) ts.push(dot(sub(e.pointAt(k).toTuple() as Vec3, cy.c), a));
        const used: { phase?: number } = {};
        // (`whole`: the face goes all the way round, all along - see beforeThreads.)
        const whole = trueArea(face) > 2 * Math.PI * cy.r * (Math.max(...ts) - Math.min(...ts)) * (1 - 1e-4);
        const made = threadFace(body, face, f.pitch, !!f.left, undefined, used, threadStarts(f.starts));
        threadsCut.set(f.id, { body: f.face.body, c: cy.c, a, r: cy.r, inside: cy.s < 0, pitch: f.pitch, left: !!f.left, t0: Math.min(...ts), t1: Math.max(...ts), phase: used.phase, starts: threadStarts(f.starts), step: f.id, whole });
        bodies.set(f.face.body, made);
        return;
      }
      bodies.set(f.face.body, threadFace(body, face, f.pitch, !!f.left, undefined, undefined, threadStarts(f.starts)));
      return;
    }

    case "generate": {
      if (!ctx.sketches.get(f.sketch)) throw noSketch(f.sketch);
      // (The surface under a name of its own: a solid closed later, or opened, does not take its place.)
      const made = generateGeometry(f.sketch, ctx);
      made.solids.forEach((p, i) => bodies.set(i ? `${f.id}:${i}` : f.id, p));
      if (made.surface) bodies.set(made.solids.length ? `${f.id}:surface` : f.id, made.surface);
      return;
    }

    case "imprint": {
      const body = need(bodies, f.body);
      if (f.source) {
        const src = sourceFaces(f.source, ctx);
        if (!src.length) throw new Error("Nothing to project");
        const n = src[0].normal;
        bodies.set(f.body, imprint(body, src.flatMap((s) => s.face.edges), n, seenFrom(body, src[0].face.center.toTuple() as Vec3, n)));
        return;
      }
      if (!f.edges?.length || !f.face) throw new Error("Pick the edges, then the face to project them onto");
      const F = resolveFace(body, f.face);
      const curves = f.edges.map((r) => resolveEdge(need(bodies, r.body), r));
      bodies.set(f.body, imprint(body, curves, F.normalAt(F.center).toTuple() as Vec3, linesOnFace(body, F)));
      return;
    }

    case "wrap": {
      const body = need(bodies, f.face.body);
      const round = resolveFace(body, f.face, (g) => g.geomType === "CYLINDRE");
      bodies.set(f.face.body, wrapOnto(body, round, sourceFaces(f.source, ctx), f.height));
      return;
    }

    case "connect": {
      const [ra, rb] = f.faces;
      const A = need(bodies, ra.body);
      const B = need(bodies, rb.body);
      const fa = resolveFace(A, ra);
      const fb = resolveFace(B, rb);
      if (ra.body === rb.body && fa.isSame(fb)) throw new Error("Pick two different faces to connect");
      // A face already inside the other body (a post made taller, now up into the knob): nothing between them to
      // bridge. Said at once - lower Bends worked at it for half a minute and then blamed the overlap being small.
      if (ra.body !== rb.body) {
        const off = (g: Face, of: Shape3D) => {
          const at = areaProperties(g).center;
          const n = norm(g.normalAt().toTuple() as Vec3);
          const q = add(at, scale(n, 1e-3));
          return q.every(Number.isFinite) && insideOf(of, [q])[0];
        };
        if (off(fa, B) || off(fb, A)) throw new Error("These faces are already inside the other body (the bodies overlap there), so there is nothing between them to bridge - join the bodies instead, or pick faces with a gap between them");
      }
      const m = f.mode === "auto" ? "join" : f.mode;
      const size = f.size ?? 1;
      // Cut between two faces of one body: a tunnel, into the faces (else out of them).
      const inward = m === "cut" && ra.body === rb.body;
      // Cutting a face's whole outline out: the cutter a hair wider, so no sliver stays on the walls beside it.
      const cutSize = m === "cut" && !inward && size > 0.99 ? size * 1.002 : size;
      const ea = bridgeEnd(A, fa, cutSize, inward, m !== "new");
      const eb = bridgeEnd(B, fb, cutSize, inward, m !== "new");
      const reach = Math.max(ea.reach, eb.reach);
      // The bridge's outline at each end (the fold check carries them along the curve).
      const rings = { a: ea.ring, b: eb.ring };
      let along: (t: number) => Vec3;
      // Turning with its curve, the outline never runs back over itself (the
      // bridge folding through itself: a solid no join or cut can use). Where
      // it would - `slide`: the way the outline keeps facing instead, all the
      // way, sliding along the curve without turning.
      let sound = true;
      let slide: Vec3 | undefined;
      // Points taken along the curve for the sweep's path (two arcs: more, or the
      // path fitted through them wavers where the arcs meet and the sweep breaks).
      let samples = 60;
      if (f.guide) {
        // Eased onto the guide over a longer stretch when it leaves the face
        // steeply; where the guide itself turns tighter than the bridge is
        // wide, rounded off a little at a time until it fits.
        const drawn = curvePoints(pathWire(f.guide, ctx).wrapped, 200);
        const fit = (pts: Vec3[]) => [1.5, 2.5, 3.5, 5].map((k) => guideCurve(pts, ea.center, eb.center, ea.dir, eb.dir, k * reach)).find((c) => gentle(c, rings));
        let pts = oriented(evenly(drawn, 60), ea.center, eb.center);
        let found = fit(pts);
        for (let k = 0; k < 40 && !found; k++) found = fit((pts = smoothed(pts, 10, ea.dir, eb.dir)));
        along = found ?? guideCurve(drawn, ea.center, eb.center, ea.dir, eb.dir, 1.5 * reach);
        sound = !!found;
        if (!sound) slide = slideAxis(along, ea.dir, scale(eb.dir, -1), reach) ?? undefined;
      } else {
        const plain = plainSpine(ea.center, ea.dir, eb.center, eb.dir, f.bulge ?? 1, rings);
        along = plain.along;
        sound = plain.gentle;
        if (!sound) {
          // Faces too wide for how close they are (or how far to the side of
          // each other): two arcs - the gentlest way from one to the other -
          // or, facing each other, a bridge that slides along the plain curve.
          const arcs = arcSpine(ea.center, ea.dir, eb.center, eb.dir);
          if (arcs && gentle(arcs, rings)) (along = arcs), (sound = true), (samples = 180);
          else {
            const sliding = slidingSpine(ea.center, ea.dir, eb.center, eb.dir, f.bulge ?? 1, reach);
            if (sliding) (along = sliding.along), (slide = sliding.axis);
          }
        }
      }
      // Its way from one face to the other runs through a body (faces that point away from each other, one behind
      // the other): the bridge went straight through both bodies, kept as a body of its own or joined, with no word.
      if (!f.guide && !inward) {
        const way = Array.from({ length: 39 }, (_, i) => along((i + 1) / 40));
        if (insideOf(A, way, true).some(Boolean) || (B !== A && insideOf(B, way, true).some(Boolean)))
          throw new Error("These faces point away from each other, so the bridge would run through a body on its way - draw a curve for it to follow round, or pick faces that face each other");
      }
      // Into both bodies (one, when both faces are on it).
      const into = (bridge: Shape3D) => {
        combine(f.id, m, ra.body, bridge, false, ctx);
        if (rb.body !== ra.body) {
          if (m === "join") {
            combine(f.id, "join", ra.body, need(bodies, rb.body), false, ctx);
            bodies.delete(rb.body);
            ctx.freeforms.delete(rb.body);
          } else combine(f.id, "cut", rb.body, bridge, false, ctx);
        }
        ctx.freeforms.delete(ra.body);
      };
      try {
        const made = sweepBridge(ea, eb, along, { guided: !!f.guide, exact: true, slide, samples });
        if (m === "new") {
          bodies.set(f.id, made.shape);
          return;
        }
        if (!made.exact) return into(made.shape);
        // Starting on the faces' very edges, its walls lie on the bodies' own:
        // where joining (or cutting) that fails, the bridge made the other way
        // (a little inside the edges) - on the bodies as they were.
        const was = [ra.body, rb.body].map((id) => [id, bodies.get(id), ctx.freeforms.get(id)] as const);
        try {
          into(made.shape);
        } catch (err) {
          if (isFault(err)) throw err;
          for (const [id, body, ff] of was) {
            if (body) bodies.set(id, body);
            if (ff) ctx.freeforms.set(id, ff);
          }
          into(sweepBridge(ea, eb, along, { guided: !!f.guide, exact: false, slide, samples }).shape);
        }
      } catch (err) {
        // On a curve too tight for it the bridge runs through itself: whatever
        // went wrong with it after that, this is why.
        if (isFault(err) || sound || slide) throw err;
        throw new Error(bridgeFailed(!!f.guide));
      } finally {
        for (const e of [ea, eb]) (e.outline.delete(), e.rim.delete());
      }
      return;
    }

    case "fill": {
      bodies.set(f.id, fillNetwork(f, ctx));
      return;
    }

    case "thicken": {
      if (!(Math.abs(f.thickness) > 1e-6)) throw new Error("The thickness must be more or less than 0");
      const oc = getOC();
      const body = need(bodies, f.body);
      const t = Math.abs(f.thickness);
      const size = sizeOf(body);
      // The faces as one sheet (one face alone too: the kernel thickens a shell).
      const sheetOf = (faces: Face[]): unknown => {
        const sew = new oc.BRepBuilderAPI_Sewing(Math.max(size * 1e-6, 1e-7), true, true, true, false);
        const progress = new oc.Message_ProgressRange();
        try {
          for (const fc of faces) sew.Add(fc.wrapped);
          sew.Perform(progress);
          const made = sew.SewedShape();
          if (made.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_SHELL) return made;
          if (made.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_FACE) {
            const builder = new oc.TopoDS_Builder();
            const shell = new oc.TopoDS_Shell();
            builder.MakeShell(shell);
            builder.Add(shell, made);
            builder.delete();
            return shell;
          }
          throw new Error(WONT);
        } finally {
          sew.delete();
          progress.delete();
        }
      };
      const WONT = "That thickness doesn't fit this surface (it folds into itself, or bends tighter than that) - try a thinner one, or the other side";
      const checked = (made: Shape3D): Shape3D => {
        if (!shapeValid(made) || subShapes(made, "SOLID").length !== 1 || !(Math.abs(volumeOf(made)) > 1e-9)) throw new Error(WONT);
        return made;
      };
      const thick = (faces: Face[], side: "up" | "down" | "both"): Shape3D => {
        try {
          return checked(thickenSheet(sheetOf(faces), { thickness: t, side }));
        } catch (err) {
          if (isFault(err)) throw err;
          throw new Error(WONT);
        }
      };
      // The faces thickened. Where they all run smoothly into each other (or there is one), as one sheet. Where
      // some meet at a corner, the kernel's thickening of the sheet comes out short there (two faces of a block:
      // a third less than the two slabs) - so each face its own slab, joined, and along each straight corner
      // between flat faces the gap between the slabs filled to where their outsides meet.
      const slab = (faces: Face[], side: "up" | "down" | "both"): Shape3D => {
        const P = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
        const shared: { e: Edge; a: Face; b: Face }[] = [];
        for (let i = 0; i < faces.length; i++)
          for (let k = i + 1; k < faces.length; k++) for (const e of faces[i].edges) if (faces[k].edges.some((x) => x.isSame(e))) shared.push({ e, a: faces[i], b: faces[k] });
        const corner = ({ e, a, b }: { e: Edge; a: Face; b: Face }) => {
          const at = e.pointAt(0.5);
          return len(cross(norm(P(a.normalAt(at))), norm(P(b.normalAt(at))))) > 0.05;
        };
        if (faces.length === 1) return thick(faces, side);
        // (As one sheet where that can be; faces that do not touch are a slab each, below.)
        if (shared.length && !shared.some(corner))
          try {
            return thick(faces, side);
          } catch (err) {
            if (isFault(err)) throw err;
          }
        let out: Shape3D | null = null;
        // (Held to what a union is: both pieces, less what they share. A cylinder's side and its top came out as one
        // slab alone - the other's thickness gone without a word. Slabs that will not join are kept side by side,
        // each joined to the body or cut from it.)
        const join = (piece: Shape3D) => {
          if (!out) return (out = piece);
          const [a, b] = [Math.abs(volumeOf(out)), Math.abs(volumeOf(piece))];
          const both = Math.abs(volumeOf(out.intersect(piece) as Shape3D));
          for (const fuse of [() => out!.fuse(piece) as Shape3D, () => fuzzyBoolean("fuse", out!, piece)]) {
            const made = fuse();
            if (Math.abs(Math.abs(volumeOf(made)) - (a + b - both)) <= (a + b) * 1e-6) return (out = made);
          }
          if (f.newBody) throw new Error("These faces thickened do not join up into one body - thicken them one at a time, or onto the body");
          out = makeCompound([out, piece] as never) as unknown as Shape3D;
        };
        for (const fc of faces) join(thick([fc], side));
        for (const c of shared) {
          if (!corner(c) || c.e.geomType !== "LINE" || c.a.geomType !== "PLANE" || c.b.geomType !== "PLANE") continue;
          const [p0, p1] = [P(c.e.startPoint), P(c.e.endPoint)];
          const mid = c.e.pointAt(0.5);
          for (const [way, d] of (side === "both" ? [[1, t / 2], [-1, t / 2]] : [[side === "up" ? 1 : -1, t]]) as [number, number][]) {
            const [n1, n2] = [scale(norm(P(c.a.normalAt(mid))), way), scale(norm(P(c.b.normalAt(mid))), way)];
            const k = 1 + dot(n1, n2);
            if (k < 0.05) continue;
            const q = (v: Vec3): Vec3 => add(p0, v);
            try {
              join(basicFaceExtrusion(makePolygon([p0, q(scale(n1, d)), q(scale(add(n1, n2), d / k)), q(scale(n2, d))]), new Vector(sub(p1, p0))) as Shape3D);
            } catch (err) {
              if (isFault(err)) throw err;
            }
          }
        }
        // (Slabs of faces apart are apart: sound, each of them.)
        if (!out || !shapeValid(out) || !subShapes(out, "SOLID").length) throw new Error(WONT);
        return out;
      };
      const side = f.both ? "both" : f.thickness > 0 ? "up" : "down";
      if (!f.faces?.length) {
        if (subShapes(body, "SOLID").length) throw new Error("This body is a solid already: tap the faces of it to thicken - or Offset Face, Shell");
        bodies.set(f.body, slab(body.faces, side));
        ctx.freeforms.delete(f.body);
        return;
      }
      const faces = f.faces.map((r) => resolveFace(body, r));
      let made: Shape3D;
      try {
        made = slab(faces.map((fc) => fc.clone()), f.thickness > 0 ? "up" : "down");
      } catch (err) {
        // The body's whole skin, closed all round (a ball's one face): it was said to fold into itself or bend too
        // tightly, a ball 20 across thickened 2.
        if (!isFault(err) && errorText(err) === WONT && body.faces.every((g) => faces.some((h) => h.isSame(g))))
          throw new Error("These faces are the body's whole skin, closed all round (a ball's one face), which can't be thickened - for a wall inside it use Shell; to make it bigger, Scale it");
        throw err;
      }
      if (f.newBody || !subShapes(body, "SOLID").length) {
        bodies.set(f.id, made);
        return;
      }
      // (Slabs kept side by side, overlapping where two faces meet: each its own, in turn - cut as one, all but one
      // was lost.)
      const slabs = subShapes(made, "SOLID");
      let next = body;
      if (slabs.length > 1) for (const x of slabs) next = (f.thickness > 0 ? next.fuse(cast(x) as Shape3D) : next.cut(cast(x) as Shape3D)) as Shape3D;
      else next = (f.thickness > 0 ? body.fuse(made) : body.cut(made)) as Shape3D;
      // Cut in, a flat face's slab ends square to it: where the face meets a flat side at an outside corner wider than
      // square (a sloping top running down to an upright end), a thin wedge of that side was left standing above the
      // face's new place. The wedge goes too: from the slab's end to where the face's new place meets that side.
      if (f.thickness < 0 && !f.both) {
        const P = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
        for (const fc of faces) {
          if (fc.geomType !== "PLANE") continue;
          const at = P(fc.center);
          for (const e of fc.edges) {
            if (e.geomType !== "LINE") continue;
            const side = facesBeside(body, e).find((g) => !g.isSame(fc));
            if (!side || side.geomType !== "PLANE" || faces.some((g) => g.isSame(side))) continue;
            const [p0, p1] = [P(e.startPoint), P(e.endPoint)];
            const mid = e.pointAt(0.5);
            const [n1, n2] = [norm(P(fc.normalAt(mid))), norm(P(side.normalAt(mid)))];
            const c = dot(n1, n2);
            if (!(c > 1e-6 && c < 0.999)) continue;
            // (An outside corner: the face lies on the body's side of the side face.)
            const along = norm(sub(p1, p0));
            const w = sub(at, P(mid));
            const into = sub(sub(w, scale(along, dot(w, along))), scale(n1, dot(w, n1)));
            if (!(dot(into, n2) < 0)) continue;
            const k = 1 - c * c;
            const down = add(scale(n1, -t / k), scale(n2, (t * c) / k));
            try {
              next = next.cut(basicFaceExtrusion(makePolygon([p0, add(p0, scale(n1, -t)), add(p0, down)]), new Vector(sub(p1, p0))) as Shape3D) as Shape3D;
            } catch (err) {
              if (isFault(err)) throw err;
            }
          }
        }
      }
      // A slab that could not be joined or cut (a round thickened in by exactly its radius: the slab's inner side a
      // line) left the body as it was, without a word.
      if (!(Math.abs(Math.abs(volumeOf(next)) - Math.abs(volumeOf(body))) > Math.abs(volumeOf(made)) * 1e-6)) throw new Error(WONT);
      bodies.set(f.body, next);
      return;
    }

    case "fillToPlane": {
      const sheet = need(bodies, f.body);
      bodies.set(f.body, fillToPlane(sheet, f.plane));
      ctx.freeforms.delete(f.body);
      return;
    }

    case "repair": {
      for (const id of f.bodies) {
        const body = need(bodies, id);
        const r = repairShape(body);
        if (!r) {
          // Closed, sound and whole, only some faces very small (a mesh brought in: the tiny triangles where it
          // turns tightly): a solid to build on as it is - kept, not refused.
          const h = healthOf(body);
          if (h.valid && h.solids >= 1 && h.openEdges === 0 && !h.pinched && h.volume > 0 && h.thin > 0) {
            editNotes.push(`Nothing to repair - it's a closed solid already (${h.thin} of its faces are very small, as a mesh's tiny triangles are; they do no harm and are kept).`);
            continue;
          }
          throw new Error(`This body can't be made a clean solid: ${whatsWrong(h)}`);
        }
        editNotes.push(r.fixes.length ? `Repaired: ${r.fixes.join(", ")}.` : "Nothing to repair - it's a clean solid already.");
        bodies.set(id, r.shape);
      }
      return;
    }

    case "deleteGeom": {
      const start = need(bodies, f.body);
      let body = start;
      // Picked together, taken out together: a slot's two walls and floor close
      // up as one gap (one wall alone has nothing to close it).
      let together: Shape3D | null = null;
      let why: unknown = null;
      if (f.faces.length > 1) {
        try {
          together = deleteBodyFaces(body, f.faces.map((r) => resolveFace(body, r)));
        } catch (err) {
          if (isFault(err)) throw err;
          together = null;
          why = err;
        }
      }
      if (together) body = together;
      else
        try {
          for (const r of f.faces) body = deleteFace(body, resolveFace(body, r));
        } catch (err) {
          // (One by one failing too: why they can't go together is the reason to give - one piece of a fillet
          // between flat faces said "its neighbours don't close the gap", where the fillet's other side is freeform.)
          if (why instanceof Error && /freeform/.test(why.message) && !isFault(err)) throw why;
          throw err;
        }
      for (const r of f.edges) body = deleteEdge(body, r);
      for (const v of f.vertices) body = deleteVertex(body, v);
      bodies.set(f.body, staysClosed(start, body));
      return;
    }

    case "moveFace": {
      let r = f.rotate && Math.abs(f.rotate.angle) > 1e-9 ? f.rotate : undefined;
      let translate = f.translate;
      const move = (p: Vec3) => add(r ? rotateAbout(p, r.origin, r.axis, r.angle) : p, translate);
      const turn = (n: Vec3) => (r ? norm(sub(rotateAbout(add(r.origin, n), r.origin, r.axis, r.angle), r.origin)) : n);
      if (f.faces?.length) {
        const id = f.faces[0].body;
        const body = need(bodies, id);
        // Turned about a point picked with the faces: the point goes where the faces have gone since (a pocket's sketch
        // moved afterwards). Left where it was, the pocket swung round it, off to another place or out over the edge.
        if (r) {
          let d: Vec3 = [0, 0, 0];
          let n = 0;
          for (const ref of f.faces)
            try {
              d = add(d, sub(faceInfoKept(resolveFace(body, ref)).center, ref.center));
              n++;
            } catch {
              // (Gone: the move says so itself.)
            }
          if (n) r = { ...r, origin: add(r.origin, scale(d, 1 / n)) };
        }
        bodies.set(id, staysClosed(body, moveFaceGroup(body, f.faces, translate, r)));
        return;
      }
      if (f.face) {
        const body = need(bodies, f.face.body);
        const face = resolveFace(body, f.face);
        const { origin, normal } = planeOf(face);
        const nn = norm(normal);
        // Pushed straight out (or tilted about a line in it) when it was made:
        // still that, square to the face as it is now - a step before it that
        // turns the face a little more mustn't make the push a slide.
        const was = f.face.normal && len(f.face.normal) > 1e-9 ? norm(f.face.normal) : undefined;
        if (was) {
          const way = dot(nn, was) < 0 ? -1 : 1;
          const out = dot(translate, was);
          if (len(sub(translate, scale(was, out))) <= 1e-6 * Math.max(1, Math.abs(out))) translate = scale(nn, out * way);
          if (r && Math.abs(dot(norm(r.axis), was)) <= 1e-6) {
            const inPlane = sub(r.axis, scale(nn, dot(r.axis, nn)));
            if (len(inPlane) > 1e-9) r = { ...r, axis: norm(inPlane) };
          }
          // Tilted about a line on the face when it was made: still about a line on it, where the face is now. (A
          // block made taller afterwards kept the line at the old height, and its tilted top came out higher.)
          if (r && f.face.center && Math.abs(dot(sub(r.origin, f.face.center), was)) <= 1e-6 * Math.max(1, len(f.face.center)))
            r = { ...r, origin: add(r.origin, scale(nn, dot(sub(origin, r.origin), nn))) };
        }
        // Slid within its own plane, or turned about its normal: its corners
        // move and the faces round it follow (a plane alone can't show that -
        // the face stayed where it was).
        const slide = sub(translate, scale(nn, dot(translate, nn)));
        const twist = !!r && Math.abs(dot(norm(r.axis), nn)) > 1e-6;
        if (len(slide) > 1e-9 || twist) {
          const size = Math.hypot(body.boundingBox.width, body.boundingBox.height, body.boundingBox.depth) || 1;
          const loop = faceLoop(face, size * 1e-6);
          const out = loop ? movePolyhedronPoints(body, loop.map((v) => [v, move(v)] as [Vec3, Vec3])) : null;
          if (!out) throw new Error("Sliding or turning a face within its plane works on bodies of flat, straight-edged faces - push or tilt it instead");
          bodies.set(f.face.body, staysClosed(body, out));
          return;
        }
        // Drawn inside a bigger flat face (projected onto it): moving its plane
        // moves nothing - raised, it's a prism joined on; sunk, one cut out.
        if (inFlatFace(body, face)) {
          if (r) throw new Error("This face lies in a bigger flat face: it can be pushed straight out or in, not tilted (Extrude it at an angle instead)");
          const d = dot(translate, nn);
          if (Math.abs(d) < 1e-12) return;
          const prism = basicFaceExtrusion(face, new Vector(scale(nn, d))) as Shape3D;
          const size = Math.hypot(body.boundingBox.width, body.boundingBox.height, body.boundingBox.depth) || 1;
          const { p } = pointOnFace(body, face);
          const [into] = insideOf(body, [add(p, scale(nn, Math.sign(d) * Math.min(Math.abs(d) / 2, size * 1e-3)))]);
          bodies.set(f.face.body, staysClosed(body, checkedBoolean(into ? "cut" : "fuse", body, prism)));
          return;
        }
        const n = turn(normal);
        bodies.set(f.face.body, staysClosed(body, replaceFacePlane(body, face, { origin: move(origin), normal: n, xDir: xDirFor(n) })));
        return;
      }
      if (f.vertex) {
        if (ctx.freeforms.has(f.vertex.body)) throw new Error("A freeform's shape comes from its cage: use Edit Freeform to move its points");
        const body = need(bodies, f.vertex.body);
        bodies.set(f.vertex.body, staysClosed(body, moveVertex(body, f.vertex.at, move(f.vertex.at))));
        return;
      }
      if (!f.edge) throw new Error("Nothing to move");
      const eb = need(bodies, f.edge.body);
      bodies.set(f.edge.body, staysClosed(eb, moveEdge(eb, f.edge, move, f.scale ?? 1)));
      return;
    }
    default:
      // A step of a kind this app does not have (a project from a newer one, or a file made by hand): it was passed
      // over without a word, and what it did was missing from the model.
      throw new Error(`This step is of a kind this version of the app does not know ("${String((f as { type?: unknown }).type)}") - reload the page to update`);
  }
}

// ------------------------------------------------------------ affine maps

/** x' = A x + t, as [a00 a01 a02 t0, a10 a11 a12 t1, a20 a21 a22 t2]. */
type Affine = number[];
const AFFINE_ID: Affine = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const applyAffine = (m: Affine, p: Vec3): Vec3 => [0, 1, 2].map((r) => m[r * 4] * p[0] + m[r * 4 + 1] * p[1] + m[r * 4 + 2] * p[2] + m[r * 4 + 3]) as Vec3;
/** The map that undoes m (null: it squashes something flat, and has none). */
function affineInverse(m: Affine): Affine | null {
  const [a, b, c, , d, e, f, , g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!(Math.abs(det) > 1e-12)) return null;
  const r = [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det, (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det, (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det];
  const t = [m[3], m[7], m[11]];
  return [0, 1, 2].flatMap((k) => [r[k * 3], r[k * 3 + 1], r[k * 3 + 2], -(r[k * 3] * t[0] + r[k * 3 + 1] * t[1] + r[k * 3 + 2] * t[2])]);
}
const affineDet = (m: Affine): number => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
/** A move, turn, mirroring or even scaling (not a stretch): the only maps a shape is put through as it is. */
function affineIsSimilar(m: Affine): boolean {
  const cols = [0, 1, 2].map((c) => [m[c], m[4 + c], m[8 + c]] as Vec3);
  const L = len(cols[0]);
  if (!(L > 1e-9)) return false;
  return cols.every((c) => Math.abs(len(c) - L) < 1e-9 * L) && Math.abs(dot(cols[0], cols[1])) < 1e-9 * L * L && Math.abs(dot(cols[0], cols[2])) < 1e-9 * L * L && Math.abs(dot(cols[1], cols[2])) < 1e-9 * L * L;
}
/** A shape put through a move, turn, mirroring or even scaling: a new shape, the one given left as it is. */
function shapeThrough(s: Shape3D, m: Affine): Shape3D {
  const oc = getOC();
  const t = new oc.gp_Trsf();
  t.SetValues(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11]);
  const mk = new oc.BRepBuilderAPI_Transform(s.wrapped, t, true, false);
  try {
    // (Mended where the copier left a round's point-like edge with no curve: see mendFlatFaces. A body with no
    // point-like edge at all has none in its copy: see plainCopies.)
    const made = mk.Shape();
    if (hasPointEdgeIn(s)) mendFlatFaces(made);
    return castOwn(made) as Shape3D;
  } finally {
    mk.delete();
    t.delete();
  }
}

/**
 * Linked bodies follow each other: a step that changed one body of a group (rounded an edge of it, cut a hole in
 * it, joined something to it...) leaves every other body of the group changed the same way - the changed body's
 * new shape, put where the other stands. Moving or turning one of them is its own business: that only changes where it stands. One deleted,
 * or used up by a join, leaves the group; the others stay.
 */
function followLinks(step: string, before: Ctx, out: Ctx): void {
  const links = rawEntries(before.links);
  if (!links.length) return;
  const done = new Set<string>();
  for (const [id, lk] of links) {
    const now = rawGet(out.bodies, id);
    if (!now) {
      Map.prototype.delete.call(out.links, id);
      continue;
    }
    if (now === rawGet(before.bodies, id) || done.has(lk.group)) continue;
    done.add(lk.group);
    const back = affineInverse(lk.m);
    if (!back) continue;
    for (const [other, ol] of links) {
      if (other === id || ol.group !== lk.group) continue;
      const was = rawGet(out.bodies, other);
      // (Gone, or changed by this very step itself - a join of two of the group: left as the step left it.)
      if (!was || was !== rawGet(before.bodies, other)) continue;
      const rel = affineThen(back, ol.m);
      const mended = shapesMended();
      const s = shapeThrough(now, rel);
      const det = affineDet(rel);
      // (Mended as it was copied - see mendFlatFaces: not its body's edges in its body's order, and meshed for itself.)
      if (shapesMended() === mended) movedFrom.set(s, { from: new WeakRef(now), m: rel, flip: det < 0 });
      movedTags(now, s, step, rel);
      const v = volumes.get(now);
      if (v !== undefined) volumes.set(s, v * Math.abs(det));
      out.bodies.set(other, s);
      // (No longer the freeform it was: its shape is the changed body's now.)
      out.freeforms.delete(other);
    }
  }
}

/** First m, then n. */
function affineThen(m: Affine, n: Affine): Affine {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) out.push(n[r * 4] * m[c] + n[r * 4 + 1] * m[4 + c] + n[r * 4 + 2] * m[8 + c]);
    out.push(n[r * 4] * m[3] + n[r * 4 + 1] * m[7] + n[r * 4 + 2] * m[11] + n[r * 4 + 3]);
  }
  return out;
}
const scaleAbout = (c: Vec3, k: Vec3): Affine => [k[0], 0, 0, c[0] * (1 - k[0]), 0, k[1], 0, c[1] * (1 - k[1]), 0, 0, k[2], c[2] * (1 - k[2])];

/** The affine map that a point map `f` is (it must be one). */
function affineFrom(f: (p: Vec3) => Vec3): Affine {
  const o = f([0, 0, 0]);
  const cols = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((e) => sub(f(e as Vec3), o));
  return [0, 1, 2].flatMap((r) => [cols[0][r], cols[1][r], cols[2][r], o[r]]);
}

/** The affine map of a move/scale/mirror step (null for patterns). */
function opAffine(op: Extract<Feature, { type: "transform" }>["op"]): Affine | null {
  const fromPoints = affineFrom;
  switch (op.kind) {
    case "move": {
      const r = op.rotate && Math.abs(op.rotate.angle) > 1e-9 ? op.rotate : null;
      return fromPoints((p) => add(r ? rotateAbout(p, r.origin, r.axis, r.angle) : p, op.translate));
    }
    case "scale":
      return scaleAbout(op.center, [op.factor, op.factor, op.factor]);
    case "scaleXYZ":
      return scaleAbout(op.center, op.factors);
    case "mirror": {
      const k = norm(op.plane.normal);
      return fromPoints((p) => sub(p, scale(k, 2 * dot(sub(p, op.plane.origin), k))));
    }
    default:
      return null;
  }
}

/** Shell a freeform: remove the cage quads under the picked faces, thicken the sheet inward. */
/**
 * A freeform's cage placed by m. A mirror turns every face over (its points go round the other way): wound back, so
 * the faces still face out of the shape - a mirrored one's Thickness and Shell went the wrong side.
 */
function placedCage<C extends Extract<Feature, { type: "freeform" }>["cage"]>(cage: C, m: Affine): C {
  const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
  const verts = cage.verts.map((v) => applyAffine(m, v));
  return det < 0 ? { ...cage, verts, faces: cage.faces.map((f) => [f[0], f[3], f[2], f[1]] as typeof f) } : { ...cage, verts };
}

function shellFreeform(ff: { feature: Extract<Feature, { type: "freeform" }>; m: Affine }, faces: Face[], t: number): Shape3D {
  const cage = placedCage(ff.feature.cage, ff.m);
  // Each body face is one cage quad's patch: match by the patch's middle point.
  const sub3 = subdivide(cage, 3);
  const mid = sub3.n / 2;
  const centres = sub3.grids.map((g) => sub3.points[g[mid][mid]]);
  const drop = new Set<number>();
  for (const face of faces) {
    const c = face.center.toTuple() as Vec3;
    let best = 0;
    centres.forEach((q, i) => {
      if (dist(q, c) < dist(centres[best], c)) best = i;
    });
    drop.add(best);
  }
  if (drop.size >= cage.faces.length) throw new Error("Shell needs at least one face to stay");
  const pieces = facePieces(cage);
  if (pieces) return shellPieces(cage, pieces, drop, t);
  const open = deleteFaces(cage, [...drop]);
  // Closed cages face outward, so "down" (against the normals) is inward.
  return cageToShape(open, 3, { thickness: t, side: "down" });
}

/**
 * A freeform of several pieces (shapes added to it) shelled: all of it hollowed, open where faces were picked.
 * From the pieces joined, each piece's inside - the piece brought in by the wall all round - is cut away: where two
 * run into each other their hollows are one, and neither's wall stands in the other's hollow. Then the openings:
 * the wall behind each picked face. (Built as one cage with the picked faces dropped, each piece is made by itself
 * and only an open one gets a wall: a ball added beside a box stayed solid, and one run into the box filled the
 * box's hollow and lost what stood outside it.) `of`: which piece each face is of; `drop`: the picked faces.
 */
function shellPieces(cage: Cage, of: number[], drop: Set<number>, t: number): Shape3D {
  const NO = "Shell didn't work on this shape (try a smaller thickness)";
  const oc = getOC();
  const parts = cageParts(cage);
  // (The pieces in the order their first faces come, as cageParts gives them.)
  const names = [...new Set(of)];
  const solids: Shape3D[] = [];
  const picked: number[][] = [];
  let out: Shape3D | null = null;
  parts.forEach((part, k) => {
    if (!isClosed(part)) throw new Error("Shell can't hollow a freeform with an open surface among its shapes - fill its hole or delete it first");
    const mine = of.flatMap((name, i) => (name === names[k] ? [i] : []));
    picked.push(mine.flatMap((i, j) => (drop.has(i) ? [j] : [])));
    if (picked[k].length >= part.faces.length) throw new Error("Shell needs at least one face of each shape to stay");
    solids.push(cageToShape(part, 3));
    out = out ? (out.fuse(solids[k].clone()) as Shape3D) : solids[k].clone();
  });
  const v0 = Math.abs(quickVolume(out!));
  solids.forEach((solid, k) => {
    const inner = grownBy(solid, -t);
    if (inner) {
      for (const x of inner) out = out!.cut(x) as Shape3D;
      return;
    }
    // (A piece no thicker than two walls is all wall: left solid. Any other the kernel could not bring in.)
    const [lo, hi] = looseBox(solid);
    if (picked[k].length || Math.min(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) > 2 * t * 1.05) throw new Error(NO);
  });
  // The openings: the picked faces of each piece, those side by side as one sheet, thickened inward through the
  // wall. (From a quarter of the wall outside the piece to a quarter inside its hollow: ended a hair from the
  // piece's own faces, the cut took half a minute.)
  const over = 0.25 * t;
  parts.forEach((part, k) => {
    if (!picked[k].length) return;
    const sub = subdivide(part, 3);
    const mid = sub.n / 2;
    const faces = solids[k].faces;
    const centres = faces.map((g) => g.center.toTuple() as Vec3);
    // (Each of the piece's faces is one cage face's patch: matched by the patch's middle point.)
    const faceOf = (j: number): number => {
      const q = sub.points[sub.grids[j][mid][mid]];
      let best = 0;
      centres.forEach((c, i) => {
        if (dist(c, q) < dist(centres[best], q)) best = i;
      });
      return best;
    };
    const left = new Set(picked[k]);
    while (left.size) {
      // (Picked faces that share an edge, taken together.)
      const group: number[] = [];
      const next = [left.values().next().value as number];
      left.delete(next[0]);
      while (next.length) {
        const j = next.pop()!;
        group.push(j);
        for (const i of [...left])
          if (part.faces[i].filter((v) => part.faces[j].includes(v)).length >= 2) {
            left.delete(i);
            next.push(i);
          }
      }
      const sew = new oc.BRepBuilderAPI_Sewing(Math.max(sizeOf(solids[k]) * 1e-6, 1e-7), true, true, true, false);
      const progress = new oc.Message_ProgressRange();
      const mk = new oc.BRepOffsetAPI_MakeOffsetShape();
      try {
        for (const i of new Set(group.map(faceOf))) sew.Add(faces[i].wrapped);
        sew.Perform(progress);
        let sheet = sew.SewedShape();
        if (sheet.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_FACE) {
          const builder = new oc.TopoDS_Builder();
          const shell = new oc.TopoDS_Shell();
          builder.MakeShell(shell);
          builder.Add(shell, sheet);
          builder.delete();
          sheet = shell;
        }
        if (sheet.ShapeType() !== oc.TopAbs_ShapeEnum.TopAbs_SHELL) throw new Error(NO);
        mk.PerformBySimple(sheet, over);
        if (!mk.IsDone()) throw new Error(NO);
        out = out!.cut(thickenSheet(mk.Shape(), { thickness: t + 2 * over, side: "down" })) as Shape3D;
      } finally {
        sew.delete();
        progress.delete();
        mk.delete();
      }
    }
  });
  const v = Math.abs(quickVolume(out!));
  if (!(v > 0 && v < v0) || !shapeValid(out!)) throw new Error(NO);
  return out!;
}

/** A freeform's shape with its cage mapped by m (thickness grows with the overall scale). */
function freeformShape(f: Extract<Feature, { type: "freeform" }>, m: Affine): Shape3D {
  const cage = placedCage(f.cage, m);
  const det = Math.abs(m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]));
  // The wall grows with the scale across it: a sheet that faces mostly one way (a flat one, a shallow dish) by how
  // far that way is stretched - made longer only, its wall is as thick as it was (it grew with the cube root of the
  // whole, a quarter thicker for twice as long); one that faces every way, with the overall scale.
  let grow = Math.cbrt(det || 1);
  if (f.thickness) {
    let sum: Vec3 = [0, 0, 0];
    let all = 0;
    for (const q of f.cage.faces) {
      const [p0, p1, p2, p3] = q.map((i) => f.cage.verts[i]);
      const n = cross(sub(p2, p0), sub(p3, p1));
      sum = add(sum, n);
      all += len(n);
    }
    if (all > 0 && len(sum) > 0.8 * all) {
      const n = norm(sum);
      const across = len([m[0] * n[0] + m[1] * n[1] + m[2] * n[2], m[4] * n[0] + m[5] * n[1] + m[6] * n[2], m[8] * n[0] + m[9] * n[1] + m[10] * n[2]]);
      if (across > 0) grow = across;
    }
  }
  const thicken = f.thickness ? { thickness: f.thickness * grow, side: f.thickSide ?? "up", round: !!f.thickRound } : undefined;
  return checkedFreeform(cage, thicken);
}

/**
 * A freeform's body, only if it's a clean one: a surface that passes through
 * itself (a cage point pulled through the body) or collapses (points on top
 * of each other) would make a solid every later edit trips over.
 */
function checkedFreeform(cage: { verts: Vec3[]; faces: [number, number, number, number][] }, thicken?: { thickness: number; side: "up" | "down" | "both"; round?: boolean }): Shape3D {
  // A damaged cage (a damaged file): said before the surfaces are worked out - a face naming a point that is not
  // there broke them with no word of what was wrong, and a face given twice made a body that was not sound.
  const nv = cage.verts?.length ?? 0;
  if (!nv || !cage.faces?.length) throw new Error("This freeform's cage is empty - the file may be damaged");
  if (cage.verts.some((v) => !Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite))) throw new Error("A point of this freeform's cage is not a number - the file may be damaged");
  const seenFaces = new Set<string>();
  for (const f of cage.faces) {
    if (!Array.isArray(f) || f.length !== 4 || f.some((i) => !Number.isInteger(i) || i < 0 || i >= nv)) throw new Error("A face of this freeform's cage names a point that is not there - the file may be damaged");
    const key = [...f].sort((a, b) => a - b).join(",");
    if (seenFaces.has(key)) throw new Error("A face of this freeform's cage is there twice - the file may be damaged");
    seenFaces.add(key);
  }
  if (selfCrossings(cage, 2, 1).length) throw new Error("This freeform passes through itself (a cage point pulled through the body, or faces folded over) - pull it back; it shows red while you edit it");
  let shape: Shape3D;
  try {
    shape = cageToShape(cage, 3, thicken, undefined, editNotes);
  } catch (e) {
    if (thicken) throw new Error("That thickness doesn't fit this surface (it folds into itself) - try a thinner one, or the other side");
    throw e;
  }
  // (Several pieces: all closed, or the open ones given a wall - solids, as many at most as there are pieces.)
  const parts = cageParts(cage);
  const closed = !!thicken || parts.every((p) => isClosed(p));
  const degenerate = "This freeform has collapsed somewhere (cage points on top of each other, or a face squashed flat) - move those points apart";
  if (!shapeValid(shape)) {
    const r = repairShape(shape, { maxSolids: parts.length });
    if (!r) throw new Error(thicken ? "That thickness doesn't fit this surface (it folds into itself) - try a thinner one, or the other side" : degenerate);
    editNotes.push(`Repaired automatically: ${r.fixes.join(", ")}.`);
    shape = r.shape;
  }
  const solids = closed ? subShapes(shape, "SOLID").length : 1;
  if (closed && (solids < 1 || solids > parts.length || !(quickVolume(shape) > 0))) throw new Error(degenerate);
  return shape;
}

/**
 * Scale a flat face within its plane: each flat neighbour turns about its far
 * side so it passes through the face's moved edge (like a taper).
 */
function scaleFace(body: Shape3D, face: Face, u0: Vec3, [su, sv]: [number, number]): Shape3D {
  if (face.geomType !== "PLANE") throw new Error("Scale Face works on flat faces");
  if (su <= 0 || sv <= 0) throw new Error("Scale factors must be positive");
  const { normal: n } = planeOf(face);
  const c = face.center.toTuple() as Vec3;
  const u = norm(sub(u0, scale(n, dot(u0, n))));
  const v = cross(n, u);
  const map = (p: Vec3): Vec3 => {
    const d = sub(p, c);
    return add(c, add(add(scale(u, su * dot(d, u)), scale(v, sv * dot(d, v))), scale(n, dot(d, n))));
  };
  const targets = face.edges.map((edge) => {
    if (edge.geomType !== "LINE") throw new Error("Scale Face needs straight edges (round edges can't taper yet)");
    const g = facesBeside(body, edge).find((x) => !x.isSame(face));
    if (!g) throw new Error("A neighbouring face is missing");
    if (g.geomType !== "PLANE") throw new Error("Scale Face works when the faces around it are flat");
    const a = edge.startPoint.toTuple() as Vec3;
    const b = edge.endPoint.toTuple() as Vec3;
    const a2 = map(a);
    const b2 = map(b);
    const d = norm(sub(b, a));
    const off = (p: Vec3) => len(sub(sub(p, a), scale(d, dot(sub(p, a), d))));
    const pts = g.edges.flatMap((e) => [e.startPoint.toTuple() as Vec3, e.endPoint.toTuple() as Vec3]);
    const far = pts.reduce((m, p) => (off(p) > off(m) ? p : m), pts[0]);
    const old = planeOf(g);
    let nn = norm(cross(sub(b2, a2), sub(far, a2)));
    if (dot(nn, old.normal) < 0) nn = scale(nn, -1);
    return { sig: faceInfo(g), plane: { origin: a2, normal: nn, xDir: xDirFor(nn) } };
  });
  let out = body;
  for (const t of targets) {
    // A side that stays where it is (scaled 1 that way): left alone - it may
    // run the whole length of the part (a lever's side, from the hub to the tip).
    const old = { origin: t.sig.center, normal: norm(t.sig.normal) };
    if (Math.abs(dot(norm(t.plane.normal), old.normal)) > 1 - 1e-12 && Math.abs(dot(sub(t.plane.origin, old.origin), old.normal)) < sizeOf(body) * 1e-9) continue;
    out = replaceFacePlane(out, resolveFace(out, { body: "", center: t.sig.center, normal: t.sig.normal, area: t.sig.area }), t.plane);
  }
  return out;
}

/** Rotate point p about the axis through o along a (degrees). */
function rotateAbout(p: Vec3, o: Vec3, a: Vec3, deg: number): Vec3 {
  const k = norm(a);
  const v = sub(p, o);
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  // Rodrigues' rotation formula.
  const r = add(add(scale(v, c), scale(cross(k, v), s)), scale(k, dot(k, v) * (1 - c)));
  return add(o, r);
}

/**
 * Move a straight edge: each flat face on it turns about its far side so it
 * passes through the edge's new position.
 */
function moveEdge(body: Shape3D, ref: EdgeRef, move: (p: Vec3) => Vec3, factor = 1): Shape3D {
  const edge = resolveEdge(body, ref);
  if (edge.geomType !== "LINE") throw new Error(factor !== 1 ? "Only straight edges can be scaled" : "Only straight edges can be moved");
  if (!(factor > 0)) throw new Error("The scale has to be more than 0");
  const a = edge.startPoint.toTuple() as Vec3;
  const b = edge.endPoint.toTuple() as Vec3;
  // (Scale Edge: its two ends, each as far from its middle as the scale says.)
  const mid = scale(add(a, b), 0.5);
  const grow = (p: Vec3): Vec3 => (factor === 1 ? p : add(mid, scale(sub(p, mid), factor)));
  const a2 = move(grow(a));
  const b2 = move(grow(b));
  // A body of flat faces: just the edge's two corners move; every other corner
  // stays (bending faces are split) - repeated moves don't drift or pile up.
  const poly = movePolyhedronPoints(body, [[a, a2], [b, b2]]);
  if (poly) return poly;
  // (Longer or shorter along its own line: the two faces on it stay in their planes - there is nothing to turn. It
  // is the faces at its ends that follow, and only a body of flat faces has those worked out.)
  if (factor !== 1) throw new Error("Scale Edge works on bodies of flat, straight-edged faces");
  const d2 = norm(sub(b2, a2));
  const faces = body.faces.filter((g) => g.edges.some((e) => e.isSame(edge)));
  if (faces.some((g) => g.geomType !== "PLANE")) throw new Error("Only edges between flat faces can be moved");
  const targets = faces.map((g) => {
    const old = planeOf(g);
    // The face's point farthest from the edge stays put.
    const pts = g.edges.flatMap((e) => [e.startPoint.toTuple() as Vec3, e.endPoint.toTuple() as Vec3]);
    const d = norm(sub(b, a));
    const off = (p: Vec3) => len(sub(sub(p, a), scale(d, dot(sub(p, a), d))));
    const far = pts.reduce((m, p) => (off(p) > off(m) ? p : m), pts[0]);
    let n = norm(cross(d2, sub(far, a2)));
    if (dot(n, old.normal) < 0) n = scale(n, -1);
    return { sig: faceInfo(g), plane: { origin: a2, normal: n, xDir: xDirFor(n) } };
  });
  let out = body;
  for (const t of targets) out = replaceFacePlane(out, resolveFace(out, { body: ref.body, center: t.sig.center, normal: t.sig.normal, area: t.sig.area }), t.plane);
  return out;
}

/**
 * Move one corner: every flat face meeting at it turns about its far edge (the
 * one not touching the corner) so it passes through the corner's new place.
 */
function moveVertex(body: Shape3D, at: Vec3, to: Vec3): Shape3D {
  // A body of flat faces moves just the point: faces that would bend are split
  // into a triangle at the corner and the untouched rest.
  const poly = movePolyhedronVertex(body, at, to);
  if (poly) return poly;
  return moveVertexByPlanes(body, at, to);
}

/** Outer loop of a flat, straight-edged face as ordered corners (null if it isn't one). */
function faceLoop(face: Face, tol: number): Vec3[] | null {
  // (outerWire / innerWires use up the face they're called on: ask clones.)
  if (face.geomType !== "PLANE" || face.clone().innerWires().length) return null;
  const edges = face.clone().outerWire().edges;
  if (edges.some((e) => e.geomType !== "LINE")) return null;
  const segs = edges.map((e) => [e.startPoint.toTuple() as Vec3, e.endPoint.toTuple() as Vec3]);
  const loop: Vec3[] = [segs[0][0], segs[0][1]];
  const used = new Set([0]);
  while (used.size < segs.length) {
    const last = loop[loop.length - 1];
    const k = segs.findIndex((sg, i) => !used.has(i) && (dist(sg[0], last) < tol || dist(sg[1], last) < tol));
    if (k < 0) return null;
    used.add(k);
    loop.push(dist(segs[k][0], last) < tol ? segs[k][1] : segs[k][0]);
  }
  if (dist(loop[0], loop[loop.length - 1]) > tol) return null;
  loop.pop();
  // Wind it so its normal is the face's outward normal.
  const n = face.normalAt().toTuple() as Vec3;
  if (dot(polyNormal(loop), n) < 0) loop.reverse();
  return loop;
}

function polyNormal(pts: Vec3[]): Vec3 {
  let n: Vec3 = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) n = add(n, cross(pts[i], pts[(i + 1) % pts.length]));
  return n;
}

function coplanar(pts: Vec3[], tol: number): boolean {
  const n = norm(polyNormal(pts));
  if (!Number.isFinite(n[0]) || len(n) < 0.5) return false;
  return pts.every((p) => Math.abs(dot(sub(p, pts[0]), n)) < tol);
}

function movePolyhedronVertex(body: Shape3D, at: Vec3, to: Vec3): Shape3D | null {
  return movePolyhedronPoints(body, [[at, to]]);
}

/**
 * A straight-edged shape tapered: its outline, the outline scaled about its
 * centre at the far end, and a flat four-sided face between each pair of
 * edges (a scaled edge stays parallel to its original, so each side is flat).
 * Null when the outline isn't all straight lines or it doesn't come out solid.
 */
function taperedPrism(face: Face, c: Vec3, normal: Vec3, k: number, d: number): Shape3D | null {
  const bb = face.boundingBox;
  const size = Math.hypot(bb.width, bb.height, bb.depth) || 1;
  const loop = faceLoop(face, size * 1e-6);
  if (!loop || loop.length < 3) return null;
  const off = scale(normal, d);
  const top = loop.map((p) => add(add(c, scale(sub(p, c), k)), off));
  const n = loop.length;
  const polys: Vec3[][] = [[...loop].reverse(), top];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    polys.push([loop[i], loop[j], top[j], top[i]]);
  }
  try {
    const build = (list: Vec3[][]) => makeSolid(list.map((pl) => makePolygon(pl))) as unknown as Shape3D;
    let solid = build(polys);
    if (measureVolume(solid) < 0) solid = build(polys.map((pl) => [...pl].reverse()));
    const v = measureVolume(solid);
    if (!Number.isFinite(v) || v <= 0 || !shapeValid(solid)) return null;
    return solid;
  } catch {
    return null;
  }
}

/**
 * A body of flat, straight-edged faces with some corners moved: every other
 * corner stays exactly where it is. A face whose corners no longer lie in one
 * plane keeps its unmoved part, and the moved corners get triangles (fanned
 * from the unmoved corner before them); coplanar pieces merge again after.
 */
function movePolyhedronPoints(body: Shape3D, moves: [Vec3, Vec3][]): Shape3D | null {
  const size = Math.hypot(body.boundingBox.width, body.boundingBox.height, body.boundingBox.depth) || 1;
  const tol = size * 1e-6;
  // A body in separate pieces (a block added that doesn't touch the rest): the
  // piece with the corners moves, the others stay as they are. (Made as one,
  // the pieces came out as a group, not a solid - every move of a corner failed.)
  const pieces = subShapes(body, "SOLID");
  if (pieces.length > 1) {
    const on = (piece: Shape3D) => piece.edges.some((e) => moves.some(([a]) => dist(e.startPoint.toTuple() as Vec3, a) < tol || dist(e.endPoint.toTuple() as Vec3, a) < tol));
    let hit = false;
    const out: Shape3D[] = [];
    for (const p of pieces) {
      const piece = cast(p) as Shape3D;
      if (!on(piece)) {
        out.push(piece);
        continue;
      }
      hit = true;
      const moved = movePolyhedronPoints(piece, moves);
      if (!moved) return null;
      out.push(moved);
    }
    return hit ? (makeCompound(out as never) as unknown as Shape3D) : null;
  }
  const loops = body.faces.map((f) => faceLoop(f, tol));
  if (loops.some((l) => !l)) return null;
  const movedTo = (p: Vec3): Vec3 | null => moves.find(([a]) => dist(a, p) < tol)?.[1] ?? null;
  const polys: Vec3[][] = [];
  let touched = 0;
  for (const loop of loops as Vec3[][]) {
    const isMoved = loop.map((p) => movedTo(p) !== null);
    if (!isMoved.some(Boolean)) {
      polys.push(loop);
      continue;
    }
    touched++;
    const moved = loop.map((p) => movedTo(p) ?? p);
    if (coplanar(moved, tol * 10)) {
      polys.push(moved);
      continue;
    }
    // Cut triangles off at the moved corners (ear clipping in the face's own
    // plane, so concave faces stay valid); what's left never moved and stays flat.
    const { tris, rest } = clipMovedCorners(loop, isMoved);
    if (rest.length >= 3) polys.push(rest.map((k) => loop[k]));
    for (const t of tris) polys.push(t.map((k) => moved[k]));
  }
  if (!touched) throw new Error("That corner is no longer there");
  // A body of flat faces: this is the way to move its corners. If the result
  // folds through itself, say so - another method would only give a mangled
  // shape (and dragging would jump between the two).
  const folded = "That would fold the faces through each other - move it less far, or another way";
  let solid: Shape3D;
  let v: number;
  try {
    const build = (list: Vec3[][]) => unify(makeSolid(list.map((pl) => makePolygon(pl))) as unknown as Shape3D);
    solid = build(polys);
    v = measureVolume(solid);
    // Inside out: wind every face the other way.
    if (v < 0) {
      solid = build(polys.map((pl) => [...pl].reverse()));
      v = measureVolume(solid);
    }
  } catch {
    throw new Error(folded);
  }
  if (!Number.isFinite(v) || v < 1e-9 * size ** 3 || solid.faces.length < 4 || !shapeValid(solid)) throw new Error(folded);
  return solid;
}

/**
 * Ear clipping of a flat face's loop that removes the moved corners first:
 * triangles holding a moved corner, plus the untouched rest as one polygon.
 */
function clipMovedCorners(loop: Vec3[], isMoved: boolean[]): { tris: number[][]; rest: number[] } {
  const n = norm(polyNormal(loop));
  const x = norm(sub(loop[1], loop[0]));
  const y = cross(n, x);
  const P = loop.map((p) => [dot(sub(p, loop[0]), x), dot(sub(p, loop[0]), y)] as [number, number]);
  const area2 = (a: number, b: number, c: number) => (P[b][0] - P[a][0]) * (P[c][1] - P[a][1]) - (P[b][1] - P[a][1]) * (P[c][0] - P[a][0]);
  const idx = loop.map((_, k) => k);
  const tris: number[][] = [];
  const isEar = (i: number): boolean => {
    const m = idx.length;
    const a = idx[(i + m - 1) % m];
    const b = idx[i];
    const c = idx[(i + 1) % m];
    if (area2(a, b, c) <= 1e-12) return false;
    for (const k of idx) {
      if (k === a || k === b || k === c) continue;
      if (area2(a, b, k) >= -1e-12 && area2(b, c, k) >= -1e-12 && area2(c, a, k) >= -1e-12) return false;
    }
    return true;
  };
  const clip = (i: number) => {
    const m = idx.length;
    tris.push([idx[(i + m - 1) % m], idx[i], idx[(i + 1) % m]]);
    idx.splice(i, 1);
  };
  let guard = loop.length * 4;
  while (idx.length > 3 && idx.some((k) => isMoved[k]) && guard-- > 0) {
    const m = idx.length;
    const order = idx.map((_, i) => i);
    // Ears at a moved corner first, then ears next to one, then any ear.
    const rank = (i: number) => (isMoved[idx[i]] ? 0 : isMoved[idx[(i + 1) % m]] || isMoved[idx[(i + m - 1) % m]] ? 1 : 2);
    order.sort((p, q) => rank(p) - rank(q));
    const ear = order.find(isEar);
    if (ear === undefined) break;
    clip(ear);
  }
  if (idx.some((k) => isMoved[k])) {
    // Down to a triangle (or clipping got stuck): all of it moves.
    if (idx.length === 3) tris.push([...idx]);
    else for (let q = 1; q + 1 < idx.length; q++) tris.push([idx[0], idx[q], idx[q + 1]]);
    return { tris, rest: [] };
  }
  return { tris, rest: idx };
}

function moveVertexByPlanes(body: Shape3D, at: Vec3, to: Vec3): Shape3D {
  const size = Math.hypot(body.boundingBox.width, body.boundingBox.height, body.boundingBox.depth) || 1;
  const tol = size * 1e-6;
  const ends = (e: Edge): Vec3[] => [e.startPoint.toTuple() as Vec3, e.endPoint.toTuple() as Vec3];
  const faces = body.faces.filter((g) => g.edges.some((e) => ends(e).some((p) => dist(p, at) < tol)));
  if (!faces.length) throw new Error("That corner is no longer there");
  if (faces.some((g) => g.geomType !== "PLANE")) throw new Error("Only corners where flat faces meet can be moved");
  const targets = faces.map((g) => {
    const old = planeOf(g);
    // The far edge: both ends away from the corner, the farthest such edge.
    const far = g.edges
      .filter((e) => e.geomType === "LINE" && ends(e).every((p) => dist(p, at) > tol))
      .sort((a, b) => dist(b.pointAt(0.5).toTuple() as Vec3, at) - dist(a.pointAt(0.5).toTuple() as Vec3, at))[0];
    if (!far) throw new Error("Moving this corner needs straight-edged faces around it");
    const [p1, p2] = ends(far);
    let n = norm(cross(sub(p1, to), sub(p2, to)));
    if (len(n) < 1e-9 || !Number.isFinite(n[0])) throw new Error("The corner can't go there (a face would fold flat)");
    if (dot(n, old.normal) < 0) n = scale(n, -1);
    return { sig: faceInfo(g), plane: { origin: to, normal: n, xDir: xDirFor(n) } };
  });
  let out = body;
  for (const t of targets) out = replaceFacePlane(out, resolveFace(out, { body: "", center: t.sig.center, normal: t.sig.normal, area: t.sig.area }), t.plane);
  return out;
}

/**
 * Remove an edge: merge its faces when they lie on one surface, otherwise drop
 * the blend face it bounds (fillet/chamfer) so its neighbours meet again.
 */
function deleteEdge(body: Shape3D, ref: EdgeRef): Shape3D {
  const edge = resolveEdge(body, ref);
  const merged = unify(body);
  if (merged.edges.length < body.edges.length && !hasEdge(merged, ref)) return merged;
  const adjacent = body.faces.filter((g) => g.edges.some((e) => e.isSame(edge)));
  // Try the curved / smaller face first: that's the blend.
  adjacent.sort((a, b) => (a.geomType === "PLANE" ? 1 : 0) - (b.geomType === "PLANE" ? 1 : 0) || measureArea(a) - measureArea(b));
  for (const g of adjacent) {
    try {
      return deleteFace(body, g);
    } catch {
      // try the other face
    }
  }
  throw new Error("This edge can't be removed - the faces around it wouldn't close up");
}

function hasEdge(body: Shape3D, ref: EdgeRef): boolean {
  try {
    const e = edgeInfo(resolveEdge(body, ref));
    // (A whole ellipse's length was once stored a little long: an edge saved then is still this edge.)
    return dist(e.mid, ref.mid) < (ref.length || 1) * 1e-3 && Math.abs(e.length - ref.length) < (ref.length || 1) * (e.type === "ELLIPSE" ? 0.03 : 1e-3);
  } catch {
    return false;
  }
}

/**
 * A profile turned `angle` degrees about an axis while moving `travel` along
 * it: swept along a helix through the profile's centre, keeping its
 * orientation to the axis (binormal mode), as threads are made.
 */
function helicalSweep(wire: Wire, origin: Vec3, dir: Vec3, angle: number, travel: number): Shape3D {
  const bb = wire.boundingBox;
  const c = bb.center as Vec3;
  // The helix runs through the profile's centre (or, on the axis, its far side).
  const radial = (p: Vec3) => {
    const v = sub(p, origin);
    return sub(v, scale(dir, dot(v, dir)));
  };
  let start = c;
  if (len(radial(c)) < 1e-6 * (1 + bb.width + bb.height + bb.depth)) {
    const far = wire.edges.flatMap((e) => [0, 0.5, 1].map((t) => e.pointAt(t).toTuple() as Vec3)).sort((a, b) => len(radial(b)) - len(radial(a)))[0];
    start = far;
  }
  const turns = Math.abs(angle) / 360;
  const n = Math.max(16, Math.ceil(turns * 48));
  const pts: Vec3[] = [];
  const rel = sub(start, origin);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const th = (angle * Math.PI * t) / 180;
    // Rodrigues' rotation about the axis, plus the travel so far.
    const v = add(add(scale(rel, Math.cos(th)), scale(cross(dir, rel), Math.sin(th))), scale(dir, dot(dir, rel) * (1 - Math.cos(th))));
    pts.push(add(add(origin, v), scale(dir, travel * t)));
  }
  const spine = assembleWire([makeBSplineApproximation(pts, { tolerance: 1e-5 * (1 + len(rel)), degMax: 5, degMin: 3 })]);
  const oc = getOC();
  const sweep = (segments?: number): Shape3D | null => {
    const builder = new oc.BRepOffsetAPI_MakePipeShell(spine.wrapped);
    const bi = new oc.gp_Dir(dir[0], dir[1], dir[2]);
    try {
      builder.SetMode(bi);
      if (segments) builder.SetMaxSegments(segments);
      builder.Add(wire.wrapped, false, false);
      builder.Build();
      if (!builder.IsDone()) return null;
      builder.MakeSolid();
      const shape = cast(builder.Shape());
      return isShape3D(shape) ? shape : null;
    } finally {
      builder.delete();
      bi.delete();
    }
  };
  // (Not built with the kernel's own number of pieces, more for the turns: past about ten turns it ran out of them, and
  // a twenty-turn spring was refused as "can't be swept round this axis".)
  const shape = sweep() ?? (turns > 8 ? sweep(Math.ceil(turns * 12)) : null);
  if (!shape) throw new Error("The profile can't be swept round this axis");
  return shape;
}

/**
 * Fill: a surface over a network of curves (BRepOffsetAPI_MakeFilling). The
 * boundary's edges bound it; along a body's edge it can meet that body's face
 * tangentially (G1) or with matching curvature (G2). Guides are curves it
 * passes through. The surface is an open body of its own.
 */
function fillNetwork(f: Extract<Feature, { type: "fill" }>, ctx: Ctx): Shape3D {
  if (!f.boundary.length) throw new Error("Pick the curves or edges round the surface");
  const oc = getOC();
  const orderOf = (c?: string) => (c === "g2" ? oc.GeomAbs_Shape.GeomAbs_G2 : c === "g1" ? oc.GeomAbs_Shape.GeomAbs_G1 : oc.GeomAbs_Shape.GeomAbs_C0);
  // Each body edge: its own continuity, else the one for all.
  const cont = (r?: EdgeRef) => (r && f.edgeContinuity?.[fillEdgeKey(r)]) ?? f.continuity;
  let g2 = f.continuity === "g2";
  const edgesOf = (p: PathRef): Edge[] => {
    if (p.kind === "edges") return p.edges.map((r) => resolveEdge(need(ctx.bodies, r.body), r));
    try {
      return pathWire(p, ctx).edges;
    } catch (err) {
      // Curves of one sketch that do not join each other (two lines bridging two bodies' edges): each its own. All
      // the taps on one sketch are one list, and the fill was refused as not closing a loop.
      const sketch = ctx.sketches.get(p.sketch);
      if (isFault(err) || !sketch || p.entities.length < 2) throw err;
      return p.entities.flatMap((e) => entitiesWire(sketch.entities, [e], sketch.plane).edges);
    }
  };
  const fill = new oc.BRepOffsetAPI_MakeFilling(3, 15, 2, false, 1e-5, 1e-4, 0.01, 0.1, 8, 9);
  try {
    let n = 0;
    for (const p of f.boundary)
      edgesOf(p).forEach((e, k) => {
        // A body's edge, held to the face beside it (the first one of that body that has it).
        const c = p.kind === "edges" ? cont(p.edges[k]) : undefined;
        if (c === "g2") g2 = true;
        const beside = p.kind === "edges" && c && c !== "g0" ? need(ctx.bodies, p.edges[k].body).faces.find((fc) => fc.edges.some((x) => x.isSame(e))) : undefined;
        if (beside) fill.Add(e.wrapped, beside.wrapped, orderOf(c), true);
        else fill.Add(e.wrapped, oc.GeomAbs_Shape.GeomAbs_C0, true);
        n++;
      });
    const only = n === 1 ? edgesOf(f.boundary[0])[0] : null;
    if (n === 0 || (only && dist(only.startPoint.toTuple() as Vec3, only.endPoint.toTuple() as Vec3) > 1e-6)) throw new Error("The boundary needs curves that close a loop");
    for (const p of f.guides ?? []) for (const e of edgesOf(p)) fill.Add(e.wrapped, oc.GeomAbs_Shape.GeomAbs_C0, false);
    fill.Build(new oc.Message_ProgressRange());
    if (!fill.IsDone()) throw new Error("no fill");
    const made = cast(fill.Shape()) as AnyShape;
    const faces = "faces" in made ? (made as unknown as { faces: Face[] }).faces : [made as unknown as Face];
    if (!faces.length) throw new Error("no fill");
    const builder = new oc.TopoDS_Builder();
    const shell = new oc.TopoDS_Shell();
    builder.MakeShell(shell);
    for (const fc of faces) builder.Add(shell, fc.wrapped);
    builder.delete();
    return cast(shell) as Shape3D;
  } catch (err) {
    if (err instanceof Error && /boundary needs/.test(err.message)) throw err;
    if (g2) throw new Error("Curvature (G2) couldn't be held along these edges - Tangent (G1) can be tried");
    throw new Error("These curves don't make a surface - the boundary must close a loop (end to end), and guides lie across it");
  } finally {
    fill.delete();
  }
}

/**
 * Generate Geometry: a 3D Sketch's closed shapes made faces - on its own plane (of what is drawn there: not the outline
 * of a face its lines lie on) and on each of its loop planes (see sketch/loopPlanes), each plane's shapes one face where
 * they meet - and sewn along the lines they share: what they close all round is a solid; what is left, a surface.
 * The solids, then the surface (all of it one body).
 */
function generateGeometry(sketchId: string, ctx: Ctx): { solids: Shape3D[]; surface: Shape3D | null } {
  const oc = getOC();
  const faces: Face[] = [];
  const planes = [...ctx.sketches].filter(([id]) => id === sketchId || id.startsWith(sketchId + LOOP)).map(([id, s]) => ({ id, s, shapes: arrangement(s.entities).regions, kept: [] as Region[] }));
  for (const p of planes) {
    const { id, shapes: all } = p;
    // A shape inside a hole of another on its plane, each of its lines also round a shape on another plane (a
    // frame's hole, its inner walls drawn): the hole's walls, not a face across it. (Filled, the frame came out a
    // solid block, its inner walls a loose surface.)
    const elsewhere = new Set(planes.filter((p) => p.id !== id).flatMap((p) => p.shapes.flatMap((g) => g.curves)));
    const piecesOf = (l: { pieces: { piece: number }[] }) => l.pieces.map((x) => x.piece).sort((a, b) => a - b).join();
    p.kept = all.filter((g) => !(g.curves.every((c) => elsewhere.has(c)) && all.some((o) => o !== g && o.holes.some((h) => piecesOf(h) === piecesOf(g.outer)))));
  }
  // The lines inside a plane's face (its shapes on both sides of them, all along: the line across a house's gable
  // end where its walls stop and its roof starts).
  const within = planes.map(({ s, kept }) => {
    const arr = arrangement(s.entities);
    const sides = new Map<number, number>();
    for (const g of kept) for (const l of [g.outer, ...g.holes]) for (const x of l.pieces) sides.set(x.piece, (sides.get(x.piece) ?? 0) + 1);
    const lines = new Map<string, boolean>();
    arr.pieces.forEach((pc, k) => {
      const src = arr.prims[pc.prim].src;
      lines.set(src, (lines.get(src) ?? true) && (sides.get(k) ?? 0) >= 2);
    });
    return new Set([...lines].filter(([, inside]) => inside).map(([src]) => src));
  });
  // A shape with a line inside another plane's face stands on that face like a wall inside a room (the square across
  // a house where its walls stop, the roof drawn on it): no closed skin goes through it. Sewn with the rest, the
  // skin closed or not by chance - with points tapped a hair off a face, the house came out an open surface. Kept
  // out of the sewing, it is left over as a surface.
  const hanging: Face[] = [];
  planes.forEach(({ s, kept }, k) => {
    const hangs = (g: Region) => g.curves.some((c) => within.some((w, j) => j !== k && w.has(c)));
    const [loose, rest] = [kept.filter(hangs), kept.filter((g) => !hangs(g))];
    if (rest.length) faces.push(...regionFaces(s.entities, s.plane, rest.map(regionRef)));
    if (loose.length) hanging.push(...regionFaces(s.entities, s.plane, loose.map(regionRef)));
  });
  if (!faces.length && !hanging.length) throw new Error("The wireframe has no closed shape to make geometry of - close one (tap a line's first point again)");
  if (!faces.length) return { solids: [], surface: makeCompound(hanging as never) as unknown as Shape3D };
  const size = Math.max(...faces.map((f) => {
    const [a, b] = f.boundingBox.bounds;
    return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }));
  const gc: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(x: T): T => (gc.push(x), x);
  try {
    // (As loosely as a line counts as lying on a plane - see loopPlanes: a line two planes share is laid on each, a
    // hair apart where its points were tapped on a face's picture.)
    const sew = keep(new oc.BRepBuilderAPI_Sewing(Math.max(size * 4e-5, 1e-5), true, true, true, false));
    for (const fc of faces) sew.Add(fc.wrapped);
    sew.Perform(keep(new oc.Message_ProgressRange()));
    const sewn = cast(sew.SewedShape()) as Shape3D;
    const solids: Shape3D[] = [];
    const open: Shape3D[] = [];
    const shells = subShapes(sewn, "SHELL");
    for (const sh of shells) {
      const shell = oc.TopoDS.Shell(sh);
      // Closed all round: what it holds, a solid (its faces turned to face out).
      if (oc.BRep_Tool.IsClosed(shell)) {
        try {
          const ms = keep(new oc.BRepBuilderAPI_MakeSolid());
          ms.Add(shell);
          const solid = ms.Solid();
          oc.BRepLib.OrientClosedSolid(solid);
          const fix = keep(new oc.ShapeFix_Solid());
          fix.Init(solid);
          fix.Perform(keep(new oc.Message_ProgressRange()));
          const out = cast(fix.Solid()) as Shape3D;
          if (shapeValid(out) && Math.abs(measureVolume(out)) > size ** 3 * 1e-12) {
            solids.push(out);
            continue;
          }
        } catch (err) {
          if (isFault(err)) throw err;
        }
      }
      open.push(cast(sh) as Shape3D);
    }
    // (Faces sewn to nothing: in no shell.)
    const shellFaces = shells.flatMap((sh) => (cast(sh) as Shape3D).faces.map((x) => x.wrapped));
    for (const fc of sewn.faces) if (!shellFaces.some((g) => g.IsSame(fc.wrapped))) open.push(fc as unknown as Shape3D);
    open.push(...(hanging as unknown as Shape3D[]));
    return { solids, surface: open.length ? (makeCompound(open as never) as unknown as Shape3D) : null };
  } finally {
    for (const x of gc.reverse()) x.delete();
  }
}

/** Sweep a profile along a path without turning it (Orientation: Parallel to profile). */
/** The shells of a shape that belong to no solid, and the faces that belong to no shell. */
function looseSheets(shape: Shape3D): Shape3D[] {
  const oc = getOC();
  const E = oc.TopAbs_ShapeEnum;
  const out: Shape3D[] = [];
  for (const [kind, avoid] of [[E.TopAbs_SHELL, E.TopAbs_SOLID], [E.TopAbs_FACE, E.TopAbs_SHELL]]) {
    const ex = new oc.TopExp_Explorer(shape.wrapped, kind, avoid);
    for (; ex.More(); ex.Next()) {
      const item = ex.Current();
      out.push(cast(kind === E.TopAbs_SHELL ? oc.TopoDS.Shell(item) : oc.TopoDS.Face(item)) as Shape3D);
      item.delete();
    }
    ex.delete();
  }
  return out;
}

const SWEEP_BROKEN = "The sweep came out broken along this path: the profile doesn't stand square to the path - draw it on a plane square to the path where it stands, or set Profile position to Start";

function fixedSweep(wire: Wire, spine: Wire, corner: "round" | "right", law: ReturnType<typeof scaleLaw> | null): Shape3D {
  const oc = getOC();
  const builder = new oc.BRepOffsetAPI_MakePipeShell(spine.wrapped);
  const p = new oc.gp_Pnt(0, 0, 0);
  const d = new oc.gp_Dir(0, 0, 1);
  const ax = new oc.gp_Ax2(p, d);
  try {
    builder.SetMode(ax);
    builder.SetTransitionMode(corner === "right" ? oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_RightCorner : oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_RoundCorner);
    if (law) builder.SetLaw(wire.wrapped, law, false, false);
    else builder.Add(wire.wrapped, false, false);
    builder.Build();
    if (!builder.IsDone()) throw new Error("The profile can't be swept along this path facing the same way - try Normal to path");
    builder.MakeSolid();
    const shape = cast(builder.Shape());
    if (!isShape3D(shape)) throw new Error("The profile can't be swept along this path facing the same way - try Normal to path");
    return shape;
  } finally {
    builder.delete();
    ax.delete();
    p.delete();
    d.delete();
  }
}

/**
 * Profile Position "start": a function that moves a wire of the profile so
 * the profile's centre is on the path's end nearer to it, and turns it square
 * to the path there (its normal along the path, pointing on along it).
 */
function onPathStart(faces: { face: Face; normal: Vec3 }[], spine: Wire): (w: Wire) => Wire {
  if (!faces.length) return (w) => w;
  const c = faces[0].face.center.toTuple() as Vec3;
  const n = norm(faces[0].normal);
  const a = spine.startPoint.toTuple() as Vec3;
  const b = spine.endPoint.toTuple() as Vec3;
  const atStart = dist(c, a) <= dist(c, b);
  const p = atStart ? a : b;
  // On along the path, from that end.
  let t = norm(spine.tangentAt(atStart ? 0 : 1).toTuple() as Vec3);
  if (!atStart) t = scale(t, -1);
  // The profile's side that faces along the path stays its front (n·t > 0 after turning).
  const from = dot(n, t) < 0 ? scale(n, -1) : n;
  const axis = cross(from, t);
  const s = len(axis);
  const angle = (Math.atan2(s, dot(from, t)) * 180) / Math.PI;
  return (w) => {
    let out = w.clone();
    if (s > 1e-9 && Math.abs(angle) > 1e-9) out = out.rotate(angle, c, scale(axis, 1 / s));
    return out.translate(sub(p, c));
  };
}

/**
 * Loft end continuity: copies of the first (last) profile set a little way
 * along its normal, towards the next one, so the smooth loft leaves it
 * straight out (G1); a second copy further on holds the curve too (G2).
 */
function withEndPulls(wires: Wire[], normals: Vec3[], start: "g1" | "g2" | undefined, sw: number, end: "g1" | "g2" | undefined, ew: number): Wire[] {
  const centre = (w: Wire) => w.boundingBox.center as Vec3;
  const pulls = (w: Wire, n: Vec3, next: Wire, kind: "g1" | "g2", weight: number): Wire[] => {
    const toward = sub(centre(next), centre(w));
    const gap = Math.abs(dot(toward, n)) || len(toward);
    const dir = dot(toward, n) < 0 ? scale(n, -1) : n;
    const d = (gap * 0.25 * Math.max(weight, 0.05)) / (kind === "g2" ? 2 : 1);
    return (kind === "g2" ? [1, 2] : [1]).map((k) => w.clone().translate(scale(dir, d * k)));
  };
  const last = wires.length - 1;
  const head = start ? pulls(wires[0], norm(normals[0]), wires[1], start, sw) : [];
  const tail = end ? pulls(wires[last], norm(normals[last]), wires[last - 1], end, ew).reverse() : [];
  return [wires[0], ...head, ...wires.slice(1, last), ...tail, wires[last]];
}

/** Sweep a profile along a path, keeping it square to `up` (a helix: the profile stays in planes through the axis). */
function pipeAlong(profile: Wire, path: Wire, up: Vec3): Shape3D {
  const oc = getOC();
  const builder = new oc.BRepOffsetAPI_MakePipeShell(path.wrapped);
  const bi = new oc.gp_Dir(up[0], up[1], up[2]);
  try {
    builder.SetMode(bi);
    builder.Add(profile.wrapped, false, false);
    builder.Build();
    if (!builder.IsDone()) throw new Error("The thread's groove couldn't be made");
    builder.MakeSolid();
    const shape = cast(builder.Shape());
    if (!isShape3D(shape)) throw new Error("The thread's groove couldn't be made");
    return shape;
  } finally {
    builder.delete();
    bi.delete();
  }
}

/** Turns of a thread's groove made in one piece (see threadFace). */
const MAX_THREAD_TURNS = 8;

/** The round face a thread step threads. */
function threadTarget(body: Shape3D, f: Extract<Feature, { type: "thread" }>): Face {
  // Only a round face of the kind picked (a hole stays a hole): with the
  // boss its hole was in switched off, the nearest face was the box's
  // rounded corner - threaded, 60 turns of it, for over a minute. And
  // about its size: a shelled box's inside corner is a "hole" too.
  const round = (g: Face) => {
    if (g.geomType !== "CYLINDRE") return false;
    const cy = cylinderOf(g);
    return !!cy && (!f.round || ((cy.s < 0) === f.round.hole && cy.r < f.round.r * 2 && cy.r > f.round.r / 2));
  };
  try {
    return resolveFace(body, f.face, round);
  } catch {
    // Never a round face (a flat one picked): threadFace says threads go on round faces.
    if (!f.round) return resolveFace(body, f.face);
    // The very face picked, made by the same step from the same sketch circle, only much wider or narrower now: an
    // M10 shank's circle made 4 across said the face the thread was cut on was gone.
    const steps = f.face.step && f.face.curve ? faceSteps(body) : undefined;
    const origins = steps ? faceOrigins(body) : undefined;
    if (steps && origins) {
      const same = body.faces.filter((g, i) => steps[i] === f.face.step && origins[i] === f.face.curve && g.geomType === "CYLINDRE" && (cylinderOf(g)?.s ?? 0) < 0 === f.round!.hole);
      if (same.length === 1) return same[0];
    }
    throw new Error(f.round.hole ? "The hole it was cut in is gone" : "The round face it was cut on is gone");
  }
}

/**
 * Cut an ISO 60° thread into a round face: a V groove swept along a helix
 * round the face's axis (deepest at the minor diameter of a shank, the major
 * of a hole), kept to the face's own length, cut away. Cutting (never adding
 * a ridge) is the reliable way: a ridge only just overlapping its core can
 * come out of OpenCascade wrong without a word.
 */
/** A thread's starts as a whole number from 1 to 8 (missing, or nonsense: 1). */
const threadStarts = (n: number | undefined): number => (Number.isFinite(n) ? Math.max(1, Math.min(8, Math.round(n!))) : 1);

export function threadFace(body: Shape3D, face: Face, pitch: number, left = false, like?: { t0: number; t1: number; anchor?: number; phase?: number; shallow?: number; c?: Vec3; a?: Vec3 }, used?: { phase?: number }, starts = 1): Shape3D {
  if (face.geomType !== "CYLINDRE") throw new Error("Threads go on round faces (a shank or a hole)");
  if (!(pitch > 0)) throw new Error("The pitch must be more than 0");
  // (Finer than any standard thread: it failed with "try a slightly different pitch".)
  if (pitch < 0.2 - 1e-9) throw new Error("That pitch is too fine - the finest is 0.2 mm");
  const cy0 = cylinderOf(face);
  // (`like.c`, `like.a`: measured from the same point along the same axis as another thread. A face's own centre
  // and the way its axis points are the kernel's choice, and differ from one body to the same body grown - the
  // turns then started somewhere else, and ran into the first thread's.)
  const cy = cy0 && like?.c && like.a ? { ...cy0, c: like.c, a: like.a } : cy0;
  if (!cy) throw new Error("Threads go on round faces (a shank or a hole)");
  const inside = cy.s < 0;
  // (`like.shallow`: a groove that much less deep, and so that much narrower - the thread of a body grown by a
  // clearance. Its round face is already out by the clearance; with the V out by it once more, its sides stand
  // that clearance off the first thread's sides, not half of it.)
  const depth = threadDepth(pitch, inside) - (like?.shallow ?? 0);
  if (!(depth > 0)) throw new Error("That clearance is more than the thread is deep");
  // (Grooves deeper than 0.71 of the radius never cut: "try a slightly different pitch" was said, a 2 mm pitch on a
  // rod 3.3 across.)
  if (!inside && depth >= cy.r * 0.71) throw new Error("That pitch is too coarse for this diameter");
  const a = norm(cy.a);
  // The face's length along its axis.
  const ts: number[] = [];
  for (const e of face.edges) for (const k of [0, 0.25, 0.5, 0.75, 1]) ts.push(dot(sub(e.pointAt(k).toTuple() as Vec3, cy.c), a));
  // (`like`: along the same stretch and from the same start as another thread - one cut again on the body grown,
  // so its turns lie over the first one's.)
  const t0 = like ? like.t0 : Math.min(...ts);
  const t1 = like ? like.t1 : Math.max(...ts);
  if (t1 - t0 < pitch) throw new Error("This face is shorter than one turn of the thread");
  // The groove's section in a plane through the axis: a 60° V opening past the face, its bottom flat at the thread's
  // depth. Its sides are where the ISO profile has them: the V's point would lie past that bottom, H/6 on a shank,
  // (P - H)/2 in a hole drawn at the tap-drill size. (The point was at the bottom: the teeth came out a sixth of a
  // pitch too thick, and a bolt made here did not go into a nut made here, nor into a bought one.)
  const out = inside ? -1 : 1;
  const tip = cy.r - out * depth;
  const H = (Math.sqrt(3) / 2) * pitch;
  const flat = (inside ? (pitch - H) / 2 : H / 6) * Math.tan(Math.PI / 6);
  // (Out past the face no further than leaves the turns apart there, at most 0.2 P: turns that touched made every cut
  // find nothing.)
  const mouth = cy.r + out * Math.min(0.2 * pitch, (0.47 * pitch - flat) / Math.tan(Math.PI / 6) - depth);
  const hm = Math.abs(mouth - tip) * Math.tan(Math.PI / 6) + flat;
  // The groove stops just short of both ends: its ends never lie on a face of
  // the body (a groove run out through an end face makes OpenCascade's cut
  // take the wrong amount, every start tried), and under a head it mustn't
  // cut into the head anyway. That leaves a thin ring of the face at each end
  // and the groove's flat stub beside it: at an end with nothing past it (a
  // shank's free end, a hole's open end) - seen there as stray little faces
  // along its edge - a 45° chamfer down to the thread's root takes them away,
  // as a bolt's end (a nut's mouth) is made.
  const side = norm(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const side2 = cross(a, side);
  // The groove's floor has the body under it, all round, everywhere along the face: else it cuts right through the
  // wall there. (A tube 1 mm thick given a thread 1.2 deep came out cut through, its turns meeting edge to edge; a
  // cap's inside thread deeper than its wall said "try a slightly different pitch".)
  {
    const rr = tip - out * Math.min(0.05 * depth, 0.02);
    for (let k = 1; k <= 5; k++) {
      const ring: Vec3[] = [];
      for (let j = 0; j < 8; j++) {
        const th = (j * Math.PI) / 4;
        ring.push(add(add(cy.c, scale(a, t0 + ((t1 - t0) * k) / 6)), add(scale(side, rr * Math.cos(th)), scale(side2, rr * Math.sin(th)))));
      }
      let under = true;
      try {
        under = insideOf(body, ring, true).some(Boolean);
      } catch {
        // (Not known: cut as before.)
      }
      if (!under) throw new Error("The thread's groove would cut right through the wall here - make the wall thicker or the pitch finer");
    }
  }
  const freeAt = (t: number, way: number): boolean => {
    const rr = (cy.r + tip) / 2;
    const at: Vec3[] = [];
    for (let k = 0; k < 6; k++) {
      const th = (k * Math.PI) / 3;
      at.push(add(add(cy.c, scale(a, t + way * 0.3 * pitch)), add(scale(side, rr * Math.cos(th)), scale(side2, rr * Math.sin(th)))));
    }
    try {
      return !insideOf(body, at, true).some(Boolean);
    } catch {
      return false;
    }
  };
  const res = threadCut(body, face, cy, a, pitch, left, inside, depth, tip, mouth, hm, t0, t1, like?.phase, used, like?.anchor, starts, flat);
  if (res) {
    let r = res;
    // (A chamfer that leaves a sliver of the round face - where it meets a groove's end just so - is tried a little
    // deeper; failing that, left off.)
    const speck = pitch * pitch * 1e-3;
    const specks = (s: Shape3D) => s.faces.filter((g) => measureArea(g) < speck).length;
    for (const [t, way] of [[t0, -1], [t1, 1]] as const) {
      if (!freeAt(t, way)) continue;
      const n = specks(r);
      for (const more of [0, 0.1, 0.25]) {
        const c = threadEndChamfer(r, cy.c, a, side, cy.r, tip, out, t, way, pitch, more);
        if (c && specks(c) <= n) {
          r = c;
          break;
        }
      }
    }
    return r;
  }
  // A very fine pitch on a wide face is where this happens: "slightly different" sent people from 0.2 to 0.21.
  throw new Error(pitch < 0.1 * cy.r ? "The thread couldn't be cut here - try a coarser pitch" : "The thread couldn't be cut here - try a slightly different pitch");
}

/**
 * A thread's free end chamfered at 45° from the face down to the thread's
 * root (in to the minor diameter of a shank, out to the major of a hole), so
 * the groove's stopped end is cut away. Null when the cut goes wrong.
 */
function threadEndChamfer(body: Shape3D, c: Vec3, a: Vec3, side: Vec3, r: number, tip: number, out: number, t: number, way: number, pitch: number, more = 0): Shape3D | null {
  try {
    const e = (0.5 + more) * pitch;
    const air = r + out * e;
    const at = (rr: number, tt: number): Vec3 => add(add(c, scale(a, tt)), scale(side, rr));
    // A triangle in a plane through the axis, its slope through (root, end), turned all the way round.
    // (Through a point a little below the root: through the root itself, a sliver of the groove's stub stayed. In a
    // hole a fifth of a pitch below: 0.15 left a sliver of its wall by the first turn of its groove.)
    const root = tip - out * (out < 0 ? 0.2 : 0.15) * pitch;
    const tri = makePolygon([at(root - out * e, t + way * e), at(air, t + way * e), at(air, t - way * Math.abs(air - root))]);
    const ring = revolution(tri, c, a, 360) as Shape3D;
    // (Each volume once: this body is the groove's result, measured there already.)
    const v0 = Math.abs(volumeOf(body));
    const res = body.cut(ring);
    const v = Math.abs(volumeOf(res));
    // It takes a little (no more than the ring holds, at most the body's own share of it).
    const most = Math.abs(measureVolume(ring));
    if (!Number.isFinite(v) || !(v < v0) || v0 - v > most || subShapes(res, "SOLID").length !== subShapes(body, "SOLID").length) return null;
    return res;
  } catch {
    return null;
  }
}

/**
 * A groove's pieces, each ending on the flat face the next starts on, as one solid: those faces left out and the
 * rest joined along their edges. Null when that doesn't give one closed solid holding what they hold together.
 */
function grooveJoined(pieces: Shape3D[], a: Vec3, volume: number): Shape3D | null {
  try {
    const faces: Face[] = [];
    pieces.forEach((p, i) => {
      const all = p.faces;
      const along = (f: Face) => dot(f.center.toTuple() as Vec3, a);
      const flat = all.filter((f) => f.geomType === "PLANE").sort((x, y) => along(x) - along(y));
      if (flat.length !== 2) throw new Error("not a plain piece");
      for (const f of all) {
        if (i > 0 && f === flat[0]) continue;
        if (i < pieces.length - 1 && f === flat[1]) continue;
        faces.push(f);
      }
    });
    const solid = makeSolid(faces) as unknown as Shape3D;
    if (subShapes(solid, "SOLID").length !== 1) return null;
    return Math.abs(measureVolume(solid) - volume) < volume * 0.005 ? solid : null;
  } catch (err) {
    if (isFault(err)) throw err;
    return null;
  }
}

/** threadFace's groove, stopped just short of both ends; null when it can't be made right. */
function threadCut(
  body: Shape3D,
  face: Face,
  cy: NonNullable<ReturnType<typeof cylinderOf>>,
  a: Vec3,
  pitch: number,
  left: boolean,
  inside: boolean,
  depth: number,
  tip: number,
  mouth: number,
  hm: number,
  t0: number,
  t1: number,
  only?: number,
  used?: { phase?: number },
  anchor?: number,
  starts = 1,
  flat = 0,
): Shape3D | null {
  // Several starts: that many grooves side by side, each going `lead` along in one turn, a pitch from the next.
  const lead = pitch * starts;
  const lo = t0 + 0.05 * pitch;
  const hi = t1 - 0.05 * pitch;
  // Only along the face (a shank's thread mustn't run into the head).
  const reach = Math.max(cy.r, tip, mouth) + pitch * 2;
  const slab = makeCylinder(reach, hi - lo, add(cy.c, scale(a, lo)), a) as Shape3D;
  const v0 = Math.abs(volumeOf(body));
  // What it must take away: the groove inside the face (depth deep, 2·depth·tan30 wider at the face than its flat
  // bottom, 2·flat wide) along the helix through its centroid.
  const atFace = flat + depth * Math.tan(Math.PI / 6);
  const section = depth * (atFace + flat);
  const fromFace = (depth * (atFace + 2 * flat)) / (3 * (atFace + flat));
  const rc = inside ? cy.r + fromFace : cy.r - fromFace;
  // (As many grooves pass any one place along the face as it is pitches long, whatever the starts: each groove is
  // longer in a turn, and there are fewer turns of it.)
  const expect = section * Math.hypot(2 * Math.PI * rc, lead) * ((hi - lo) / lead) * starts;
  // A face that isn't a whole ring (a shank with flats cut along it, a slot
  // across a hole) loses less: what the groove overlaps, if that's no more.
  // (A whole ring must lose all of it: a groove that came out broken - a
  // crankshaft's M24 at one start overlapped the pin by half what it should -
  // took half, and "what the groove overlaps" passed it.)
  const whole = trueArea(face) > 2 * Math.PI * cy.r * (t1 - t0) * (1 - 1e-4);
  const ok = (r: Shape3D, cut: Shape3D) => {
    const v = Math.abs(volumeOf(r));
    if (!Number.isFinite(v)) return false;
    if (Math.abs(v0 - v - expect) < expect * 0.03) return true;
    if (whole) return false;
    try {
      const want = Math.abs(measureVolume(fuzzyBoolean("common", body, cut)));
      return want > expect * 0.05 && want < expect * 1.03 && Math.abs(v0 - v - want) < want * 0.03;
    } catch {
      return false;
    }
  };
  // Where the thread starts round the face doesn't matter: if OpenCascade
  // trips on one start (a groove lining up with the face's seams), another
  // is tried.
  for (const phase of only !== undefined ? [only] : [0, 0.37, 0.71]) {
    // (`anchor`: where another thread's stretch began - the turns start from there, whatever stretch this one has.)
    const start = (anchor !== undefined ? anchor + 0.05 * pitch : lo) - lead * (1 + phase);
    const turns = Math.ceil((hi - start) / lead) + 1;
    // An exact helix (a line wound on a cylinder, not a fitted spline: those
    // drift over many turns and the sweep fails), through the groove's middle.
    // Long threads go in pieces of a few whole turns: one 40-turn groove in an
    // M3 boss hole made OpenCascade's cut find nothing to cut (after 40 s).
    // Whole turns, so each piece ends on the very face the next starts on.
    const per = Math.ceil(turns / Math.ceil(turns / MAX_THREAD_TURNS));
    let cut: Shape3D;
    try {
     const grooves: Shape3D[] = [];
     for (let s = 0; s < starts; s++) {
      const lengths: Shape3D[] = [];
      for (let k = 0; k * per < turns; k++) {
        const n = Math.min(per, turns - k * per);
        // (The next start's groove: the same, one pitch along.)
        const base = add(cy.c, scale(a, start + s * pitch + k * per * lead));
        const helix = makeHelix(lead, lead * n, (tip + mouth) / 2, base, a, left);
        const r0 = sub(helix.startPoint.toTuple() as Vec3, base);
        const ur = norm(sub(r0, scale(a, dot(r0, a))));
        const at = (rr: number, t: number): Vec3 => add(add(base, scale(a, t)), scale(ur, rr));
        const profile = makePolygon(flat > 0 ? [at(mouth, -hm), at(tip, -flat), at(tip, flat), at(mouth, hm)] : [at(mouth, -hm), at(tip, 0), at(mouth, hm)]).outerWire();
        lengths.push(pipeAlong(profile, helix, a));
      }
      // The pieces joined by their faces into one groove: each ends on the very face the next starts on, so those
      // two faces go and the rest close up. (Fused, the kernel worked out where each piece met the next: near half
      // of a long thread's whole time.)
      // (What they hold together: the V's area, turned round the axis at its centre's distance.)
      const held = Math.abs(mouth - tip) * (hm + flat) * (mouth + ((tip - mouth) * (hm + 2 * flat)) / (3 * (hm + flat))) * 2 * Math.PI * turns;
      const joined = lengths.length > 1 ? grooveJoined(lengths, a, held) : null;
      if (joined) {
        grooves.push(joined.intersect(slab));
        continue;
      }
      const pieces = lengths.map((w) => w.intersect(slab));
      // Fused into one groove where it can be: cut as pieces, a little flat
      // triangle stayed where each piece met the next (a stray face on the
      // thread, all of them in a line down one side).
      let one: Shape3D | null = pieces.length === 1 ? pieces[0] : null;
      if (!one) {
        try {
          let f = pieces[0];
          for (const q of pieces.slice(1)) f = fuzzyBoolean("fuse", f, q);
          if (subShapes(f, "SOLID").length === 1) one = f;
        } catch {
          // the pieces, then
        }
      }
      grooves.push(one ?? (makeCompound(pieces) as unknown as Shape3D));
     }
     cut = grooves.length === 1 ? grooves[0] : (makeCompound(grooves) as unknown as Shape3D);
    } catch {
      continue;
    }
    for (const fuzzy of [true, false]) {
      try {
        const res = fuzzy ? fuzzyBoolean("cut", body, cut) : body.cut(cut);
        if (ok(res, cut)) {
          if (used) used.phase = phase;
          return res;
        }
      } catch {
        // the other way, or the next start
      }
    }
  }
  return null;
}

/**
 * Was this curved body stretched by a Scale with different X, Y, Z before step `stepId` (its curved faces fitted
 * again)? What Shell can't do with it.
 */
function stretchedUnevenly(stepId: string, id: string, body: Shape3D): boolean {
  const at = runFeatures.findIndex((g) => g.id === stepId);
  const stretched = runFeatures.slice(0, Math.max(0, at)).some((g) => g.type === "transform" && !switchedOff.has(g.id) && !g.copy && g.op.kind === "scaleXYZ" && g.bodies.includes(id) && new Set(g.op.factors).size > 1);
  return stretched && body.faces.some((g) => g.geomType !== "PLANE");
}
/**
 * What a step that broke the engine is refused with. A Shell of a curved body a Scale stretched unevenly says that:
 * a stretched ball broke the engine, and it said to look for a value far too big or too small.
 */
function faultText(f: Feature, ctx: Ctx): string {
  const body = f.type === "shell" ? ctx.bodies.get(f.body) : undefined;
  return f.type === "shell" && body && stretchedUnevenly(f.id, f.body, body) ? STRETCHED_SHELL : FAULT_TEXT;
}
/** A round face that bulges out, offset in. */
const ROUND_IN =
  "A round that bulges out (a corner's round, a slot's round end) can't be offset inwards: the faces it runs smoothly into would no longer meet it - make the round smaller where it was made (the Fillet, or the sketch)";
const STRETCHED_SHELL =
  "This body was stretched unevenly by a Scale (different X, Y, Z), and its curved faces can't be shelled now: shell it before the Scale - in History, Insert Breakpoint After the step before the Scale, add the Shell there, then Remove Breakpoint";

/** A shell in pieces: what was cut into the opened face hung from that face alone. */
const SHELL_LOOSE = "Opening this face would leave what is cut into it (a pocket, a blind hole) standing loose from the rest - open another face";
const SHELL_SWEEP_CORNER = "Shell can't hollow a sweep round a sharp corner of its path - sweep a ring instead (a circle with a smaller circle inside it as the profile), or round the corner in the path's sketch";

const SHELL_RING_CORNER = "Shell can't hollow a sweep round a sharp corner of its path - this one is hollow already, its profile a ring";

/** A body made by a sweep whose path has a sharp corner: that sweep's step (null: none). */
function sweptRoundCorner(body: Shape3D | undefined, ctx: Ctx): string | null {
  if (!body) return null;
  const steps = new Set(faceSteps(body) ?? []);
  for (const [id, spine] of ctx.sweeps) if (steps.has(id) && sharpCorners(spine)) return id;
  return null;
}

/** Is this a sweep of a profile with a hole in it (a ring)? */
function sweptRing(f: Feature | undefined, ctx: Ctx): boolean {
  if (f?.type !== "sweep") return false;
  try {
    return sourceFaces(f.source, ctx).some(({ face }) => face.clone().innerWires().length > 0);
  } catch {
    return false;
  }
}

const WALLS_CLASH =
  "Walls this thick don't fit everywhere: somewhere two faces are closer together than two walls (a hole near a side, a pocket near a hole), and their walls would run into each other - try a thinner wall";

/**
 * Does a shell have a wall behind every face it kept? Spots half a wall deep
 * behind points spread over each face (so in the wall wherever it is in the
 * body): every one of them that is in the body must be in the shell too.
 * (600 spots at most, shared out among the faces. Asked point by point: done
 * with booleans against little cubes, the check of a shelled mouse - spline
 * walls, offset faces inside - took half a minute.)
 */
function wallsStand(body: Shape3D, shell: Shape3D, kept: Face[], t: number): boolean {
  if (!kept.length || !(t > 0)) return true;
  try {
    const each = Math.max(1, Math.min(6, Math.floor(600 / kept.length)));
    const every = Math.ceil(kept.length / 600);
    const at: Vec3[] = [];
    // (Each told by a segment out through the face it is behind, to just past it: outside both.)
    const past: Vec3[] = [];
    for (const [i, g] of kept.entries()) {
      if (i % every) continue;
      for (const { p, n } of spotsOn(body, g, each)) {
        at.push(sub(p, scale(n, t / 2)));
        past.push(add(p, scale(n, t / 50)));
      }
    }
    if (!at.length) return true;
    const seen = keptCrossings();
    const inBody = insideAlong(body, at, past, true, t, seen);
    const keep = at.map((_, k) => k).filter((k) => inBody[k]);
    const inShell = insideAlong(shell, keep.map((k) => at[k]), keep.map((k) => past[k]), false, t, seen);
    return inShell.every(Boolean);
  } catch {
    // Can't tell: the usual checks speak for it.
    return true;
  }
}

/**
 * Which of the points are inside the solid, each told by a short segment from
 * it to a point known to be outside (just past the face the point sits
 * behind): inside when the segment crosses the solid's boundary an odd number
 * of times. All the segments go into one section with the solid, which only
 * looks at the faces near each one - where measuring each point's distance to
 * the whole solid (insideOf) took 50 s for a guitar's shelled body. A segment
 * the section can't tell about (it runs along a face, or a crossing lands on
 * one of its ends) is asked the slow way. `fine`: the wall thickness the points
 * are about; `kept`: crossings found with faces before (see crossingsOf).
 */
function insideAlong(s: Shape3D, from: Vec3[], to: Vec3[], sound = false, fine = 0, kept?: KeptCrossings): boolean[] {
  const out: (boolean | undefined)[] = from.map(() => undefined);
  const size = sizeOf(s);
  const tol = Math.max(1e-6, size * 1e-6);
  // ...and each one again the other way, right out of the solid: a sound
  // solid gives both the same answer. (A shell whose walls ran into each
  // other kept a pocket's face with no wall behind it - air on both sides:
  // the short way through it counted it, and said "inside".)
  // (Out the shortest way, square to the nearest side of its box: through
  // the middle of a guitar's body every ray crossed so many faces that this
  // took as long as asking each point the slow way.)
  const [lo, hi] = s.boundingBox.bounds;
  const margin = size * 0.01 + 1e-3;
  const back = from.map((a): Vec3 => {
    let best = Infinity;
    let end: Vec3 = a;
    for (let k = 0; k < 3; k++)
      for (const [edge, way] of [[lo[k], -1], [hi[k], 1]] as const) {
        const d = way * (edge - a[k]);
        if (d < best) {
          best = d;
          end = [...a] as Vec3;
          end[k] = edge + way * margin;
        }
      }
    return end;
  });
  const n = from.length;
  // (A solid known to be sound - a step's input, checked when it was made - needs only the short way.)
  const ends = sound ? to : [...to, ...back];
  const segs = (sound ? from : [...from, ...from]).map((a, i) => ({ a, b: ends[i], d: sub(ends[i], a), l: Math.hypot(...sub(ends[i], a)) }));
  const usable = segs.map((g) => g.l > 10 * tol);
  // (With the wall thickness, a solid with a freeform face is cut into fine triangles: see crossingsOf. Not a loose
  // one - a corner of it allowed further off than its triangles are from its faces: it is cut whole, as before. The
  // kernel takes a segment that near an edge or a corner to touch it, and which crossings near there it then takes
  // as one depends on which faces it is cut with: a mouse hollowed in one step, its corners 1.7 mm loose, gave other
  // answers face by face, and a missing wall was taken to be there.)
  const faces = fine > 0 ? s.faces : [];
  const kinds = faces.map((g) => g.geomType);
  const plain = kinds.map((k) => PLAIN_FACES.has(k));
  const deflection = finenessFor(size, fine);
  const loose = plain.some((p) => !p) ? looseness(s) : Infinity;
  const mesh: Meshed | null = loose <= deflection ? { faces, plain, deflection, of: cutAs(s, kinds), loose } : null;
  // Each segment's crossings (where along it: 0 at the point, 1 outside), and whether counting them can't tell.
  const count = (gs: { a: Vec3; b: Vec3; d: Vec3; l: number }[], use: boolean[]): { hits: number[][]; bad: boolean[] } | null => {
    const found = crossingsOf(s, gs, use, mesh, tol, kept);
    if (!found) return null;
    const hits: number[][] = gs.map(() => []);
    const bad = gs.map(() => false);
    const onto = (p: Vec3): number[] => {
      const at: number[] = [];
      gs.forEach((g, i) => {
        if (!use[i]) return;
        const u = dot(sub(p, g.a), g.d) / (g.l * g.l);
        if (u < -1e-9 || u > 1 + 1e-9) return;
        const off = sub(p, add(g.a, scale(g.d, u)));
        if (Math.hypot(...off) < tol * 10) at.push(i, u);
      });
      return at;
    };
    // (A segment lying along a face comes back as an edge: that one can't be told by counting.)
    for (const m of found.mids) {
      const at = onto(m);
      for (let k = 0; k < at.length; k += 2) bad[at[k]] = true;
    }
    for (const p of found.pts) {
      const at = onto(p);
      for (let k = 0; k < at.length; k += 2) {
        const [i, u] = [at[k], at[k + 1]];
        // On an end: the point itself on the boundary, or the outside point not outside.
        if (u * gs[i].l < tol * 10 || (1 - u) * gs[i].l < tol * 10) bad[i] = true;
        // (The same crossing twice: two faces meeting there.)
        else if (!hits[i].some((w) => Math.abs(w - u) * gs[i].l < tol * 10)) hits[i].push(u);
      }
    }
    return { hits, bad };
  };
  let first: { hits: number[][]; bad: boolean[] } | null = null;
  if (usable.some((u) => u))
    try {
      first = count(segs, usable);
    } catch {
      // (Asked the slow way below.)
    }
  if (first)
    for (let i = 0; i < n; i++) {
      const j = sound ? i : i + n;
      if (usable[i] && usable[j] && !first.bad[i] && !first.bad[j] && first.hits[i].length % 2 === first.hits[j].length % 2) out[i] = first.hits[i].length % 2 === 1;
    }
  // A short way that ends on a face - its point outside no more than a hair from the face: the triangles points are
  // spread from sag inside a curved face, and a fiftieth of a wall past one can land on the face itself (a dozen of
  // a guitar's two hundred) - is tried again a little longer, beside the way out to the box (see back): where both
  // tell, and agree, that is the point's answer, as a sound solid's must be. (Asked the slow way, they took a
  // twentieth of a second each, three seconds in a guitar's shell.) Only points well clear of every face, though:
  // the slow way takes a point near one (a thousandth, or its tolerance) to be on it, not inside.
  if (first && mesh && meshMade(mesh.of, mesh.deflection))
    try {
      const again = from
        .map((_, i) => i)
        .filter((i) => out[i] === undefined && usable[i] && first!.bad[i] && (sound || (usable[i + n] && !first!.bad[i + n])));
      const clear = again.length ? clearOf(mesh.of, mesh.deflection, again.map((i) => from[i]), mesh.deflection * 4 + tol * 10 + Math.max(0.01, 2 * mesh.loose)) : null;
      const which = clear ? again.filter((_, k) => clear[k]) : [];
      if (which.length) {
        const seg = (a: Vec3, b: Vec3) => ({ a, b, d: sub(b, a), l: Math.hypot(...sub(b, a)) });
        const longer = (i: number) => seg(from[i], add(to[i], scale(segs[i].d, (tol * 40) / segs[i].l)));
        const more = which.flatMap((i) => (sound ? [longer(i), seg(from[i], back[i])] : [longer(i)]));
        const r = count(more, more.map(() => true));
        if (r)
          which.forEach((i, k) => {
            const [a, b] = sound ? [2 * k, 2 * k + 1] : [k, -1];
            const out1 = r.hits[a].length % 2;
            const out2 = sound ? r.hits[b].length % 2 : first!.hits[i + n].length % 2;
            if (!r.bad[a] && (!sound || !r.bad[b]) && out1 === out2) out[i] = out1 === 1;
          });
      }
    } catch {
      // (Asked the slow way below.)
    }
  const left = from.map((_, i) => i).filter((i) => out[i] === undefined);
  if (left.length) {
    const slow = insideOf(s, left.map((i) => from[i]));
    left.forEach((i, k) => (out[i] = slow[k]));
  }
  return out as boolean[];
}

/** How fine a solid of this size is cut into triangles for checks about walls this thick (see Meshed). */
const finenessFor = (size: number, wall: number) => 2 ** Math.floor(Math.log2(Math.max(wall / 20, size * 1e-4)));

/**
 * The shape a solid's triangles are cut from: a step's working copy is cut as the body it was copied from (the
 * same faces, in the same order: checked by their kinds), so the next frame of a drag, working on a new copy,
 * finds them cut. `kinds`: its faces' kinds, in order.
 */
const faceKinds = new WeakMap<Shape3D, string>();
function cutAs(s: Shape3D, kinds: string[]): Shape3D {
  const from = copiedFrom.get(s);
  if (!from) return s;
  let theirs = faceKinds.get(from);
  if (theirs === undefined) faceKinds.set(from, (theirs = from.faces.map((g) => g.geomType).join()));
  return theirs === kinds.join() ? from : s;
}

/** Kinds of face the kernel crosses a segment with quickly (worked out, not searched for). */
const PLAIN_FACES = new Set(["PLANE", "CYLINDRE", "CONE", "SPHERE", "TORUS"]);

/**
 * A solid's faces, which of them are plain, how fine its triangles are (within a twentieth of a wall of their
 * faces - a power of two, so the next frame of a drag finds the same ones made - or a ten-thousandth of its size),
 * and the shape they are cut from (the solid, or the body a step's copy of it was made from). `loose`: how far off
 * the solid's loosest corner may be (see looseness) - no further than its triangles are from its faces (a looser
 * solid is cut whole: see insideAlong).
 */
type Meshed = { faces: Face[]; plain: boolean[]; deflection: number; of: Shape3D; loose: number };

/**
 * Where the segments cross the solid: the points of a section of them with it, and the middles of the pieces of
 * them lying along a face of it. Null: the kernel couldn't make the section.
 *
 * With `mesh` (the solid has a freeform face, and the wall thickness the segments are about is known), each
 * segment is cut only with the faces it comes near (see facesNear): freeform ones one at a time, plain ones together.
 * The kernel tries every segment against every face whose box its box overlaps, and the boxes of a freeform body's
 * big faces (a guitar's sides, and their walls inside) are round the whole body - a shelled guitar's checks spent
 * 7 s on faces the segments came nowhere near, 1.4 s cut like this. Each crossing is still the kernel's own (a
 * crossing where two faces meet comes once from each, taken as one, as the whole solid's section gave it twice
 * too). If a piece of it can't be made, the whole solid at once. With `kept`, what a freeform face's section gave for
 * each segment is kept, and a segment cut with that very face again (a shell keeps the body's own faces outside, and
 * its walls are checked along the same short ways as the body's) takes it from there.
 *
 * (Cutting a solid into fine triangles takes a tenth to half a second - a jet's cowl, a fan's hub - where its own
 * section of a few segments can take a hundredth: a solid not cut yet is asked about the first few of them in one
 * section, timed, and where the rest would take less than the cutting that way, they are asked so too.)
 */
function crossingsOf(s: Shape3D, segs: { a: Vec3; b: Vec3 }[], usable: boolean[], mesh: Meshed | null, tol: number, kept?: KeptCrossings): { pts: Vec3[]; mids: Vec3[] } | null {
  const idx = segs.map((_, i) => i).filter((i) => usable[i]);
  const whole = (list: number[]) => sectionOf(s.wrapped, list.map((i) => segs[i]));
  const all = () => whole(idx);
  if (!mesh) return all();
  const { faces, plain, deflection, of } = mesh;
  const pts: Vec3[] = [];
  const mids: Vec3[] = [];
  let rest = idx;
  if (!meshMade(of, deflection)) {
    if (idx.length <= SECTION_FIRST) return all();
    const few = idx.slice(0, SECTION_FIRST);
    rest = idx.slice(SECTION_FIRST);
    const t0 = performance.now();
    const r = whole(few);
    if (!r) return all();
    pts.push(...r.pts);
    mids.push(...r.mids);
    if (((performance.now() - t0) / few.length) * rest.length < WORTH_CUTTING_MS) {
      const more = whole(rest);
      return more ? { pts: [...pts, ...more.pts], mids: [...mids, ...more.mids] } : all();
    }
  }
  // A face out of a segment's way when its triangles are all more than four times their distance from it, and twice
  // the solid's looseness: the kernel has a segment touch a face's edge or corner anywhere within its tolerance.
  const near = facesNear(of, faces.length, rest.map((i) => segs[i]), deflection, deflection * 4 + tol * 10 + 2 * mesh.loose);
  if (!near) return all();
  // The segments (their places in `rest`) by the face they are cut with; -1: the plain faces, together.
  const groups = new Map<number, number[]>();
  near.forEach((fs, k) => {
    for (const key of new Set(fs.map((f) => (plain[f] ? -1 : f)))) {
      const list = groups.get(key);
      if (list) list.push(k);
      else groups.set(key, [k]);
    }
  });
  const oc = getOC();
  for (const [key, which] of groups) {
    let r: { pts: Vec3[]; mids: Vec3[] } | null = null;
    if (key >= 0) {
      const list = which.map((k) => segs[rest[k]]);
      const by = kept ? keptFor(kept, faces[key]) : null;
      const fresh = by ? list.filter((g) => !by.has(segKey(g))) : list;
      try {
        r = fresh.length ? sectionOf(faces[key].wrapped, fresh) : { pts: [], mids: [] };
      } catch {
        r = null;
      }
      if (r && by) {
        const on = (p: Vec3, g: { a: Vec3; b: Vec3 }) => {
          const d = sub(g.b, g.a);
          const l2 = dot(d, d);
          const u = dot(sub(p, g.a), d) / l2;
          return u >= -1e-9 && u <= 1 + 1e-9 && Math.hypot(...sub(p, add(g.a, scale(d, u)))) < tol * 10;
        };
        const asked = new Set(fresh);
        for (const g of fresh) by.set(segKey(g), { pts: r.pts.filter((p) => on(p, g)), mids: r.mids.filter((p) => on(p, g)) });
        for (const g of list) {
          if (asked.has(g)) continue;
          const had = by.get(segKey(g))!;
          pts.push(...had.pts);
          mids.push(...had.mids);
        }
      }
    } else {
      const flat = new Set(which.flatMap((k) => near[k]).filter((f) => plain[f]));
      const builder = new oc.TopoDS_Builder();
      const comp = new oc.TopoDS_Compound();
      try {
        builder.MakeCompound(comp);
        for (const f of flat) builder.Add(comp, faces[f].wrapped);
        r = sectionOf(comp, which.map((k) => segs[rest[k]]));
      } catch {
        r = null;
      } finally {
        comp.delete();
        builder.delete();
      }
    }
    if (!r) return all();
    pts.push(...r.pts);
    mids.push(...r.mids);
  }
  return { pts, mids };
}
/** (How many segments a solid not cut into triangles is first asked about, and what the rest may take so: see crossingsOf.) */
const SECTION_FIRST = 8;
const WORTH_CUTTING_MS = 300;

/** What freeform faces' sections gave, segment by segment (see crossingsOf): by the face's hash, each face's own. */
type KeptCrossings = Map<number, { face: Face; by: Map<string, { pts: Vec3[]; mids: Vec3[] }> }[]>;
const keptCrossings = (): KeptCrossings => new Map();
/** What is kept for this face (the very same face, not a copy of it). */
function keptFor(kept: KeptCrossings, face: Face): Map<string, { pts: Vec3[]; mids: Vec3[] }> {
  const h = getOC().ReplicadShapeHasher.HashCode(face.wrapped, HASH_CODE_MAX);
  let list = kept.get(h);
  if (!list) kept.set(h, (list = []));
  let mine = list.find((e) => e.face.wrapped.IsSame(face.wrapped));
  if (!mine) list.push((mine = { face, by: new Map() }));
  return mine.by;
}
const segKey = (g: { a: Vec3; b: Vec3 }) => `${g.a.join()};${g.b.join()}`;

/** The points where segments cross a shape, and the middles of the pieces of them lying along it: one section of them all with it. Null: not made. */
function sectionOf(tool: any, segs: { a: Vec3; b: Vec3 }[]): { pts: Vec3[]; mids: Vec3[] } | null {
  const oc = getOC();
  const sec = new oc.BRepAlgoAPI_Section();
  const progress = new oc.Message_ProgressRange();
  const args = new oc.NCollection_List_TopoDS_Shape();
  const tools = new oc.NCollection_List_TopoDS_Shape();
  // The segments as one group of edges, made here: each maker, point and handle deleted (replicad's makeLine
  // and makeCompound keep theirs - hundreds of edges on every shell of a plate full of holes).
  const builder = new oc.TopoDS_Builder();
  const comp = new oc.TopoDS_Compound();
  try {
    builder.MakeCompound(comp);
    for (const g of segs) {
      const [p, q] = [new oc.gp_Pnt(g.a[0], g.a[1], g.a[2]), new oc.gp_Pnt(g.b[0], g.b[1], g.b[2])];
      const mk = new oc.BRepBuilderAPI_MakeEdge(p, q);
      const edge = mk.Edge();
      builder.Add(comp, edge);
      edge.delete();
      mk.delete();
      p.delete();
      q.delete();
    }
    args.Append(comp);
    tools.Append(tool);
    sec.SetArguments(args);
    sec.SetTools(tools);
    sec.SetNonDestructive(true);
    sec.Build(progress);
    if (!sec.IsDone()) return null;
    const made = castOwn(sec.Shape());
    const mids = ("edges" in made ? made.edges : []).map((e) => e.pointAt(0.5).toTuple() as Vec3);
    const ex = new oc.TopExp_Explorer(made.wrapped, oc.TopAbs_ShapeEnum.TopAbs_VERTEX, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    const pts: Vec3[] = [];
    for (; ex.More(); ex.Next()) {
      const item = ex.Current();
      const v = oc.TopoDS.Vertex(item);
      const q = oc.BRep_Tool.Pnt(v);
      pts.push([q.X(), q.Y(), q.Z()]);
      q.delete();
      v.delete();
      item.delete();
    }
    ex.delete();
    return { pts, mids };
  } finally {
    sec.delete();
    progress.delete();
    args.delete();
    tools.delete();
    comp.delete();
    builder.delete();
  }
}

/**
 * Where a step put down on a flat face is now: the centre of the round edge it was put on, the face's middle, held
 * from two straight edges, or the place itself - on the face's plane as it is now (as a hole is).
 */
function placedAt(body: Shape3D, face: Face, out: Vec3, f: { at: Vec3; around?: EdgeRef; centered?: boolean; from?: [{ edge: EdgeRef; d: number }, { edge: EdgeRef; d: number }] }): Vec3 {
  const on = planeOf(face).origin;
  let at = f.at;
  if (f.around) {
    try {
      at = roundCentre(resolveEdge(body, f.around)) ?? at;
    } catch {
      // The edge is gone: where it was put.
    }
  } else if (f.centered) at = faceMiddle(face);
  else if (f.from) {
    try {
      const lines = f.from.map((x) => {
        const e = resolveEdge(body, x.edge);
        if (e.geomType !== "LINE") throw new Error("not straight");
        return { a: e.pointAt(0).toTuple() as Vec3, b: e.pointAt(1).toTuple() as Vec3, d: x.d };
      });
      at = holeFromLines(at, faceMiddle(face), out, lines[0], lines[1]) ?? at;
    } catch {
      // An edge is gone, or round now: where it was put.
    }
  }
  return sub(at, scale(out, dot(sub(at, on), out)));
}

/**
 * Which of the points are inside the solid (or any of its solids). (The
 * kernel's distance measure says when a point is inside a solid; its classifier
 * isn't in this build.) `any`: only whether one of them is - the rest are left
 * unasked (false) once one is found. (Each point asked measures its way to the
 * faces near it: a valve's six threads asked six points at each end, 1.4 s.)
 */
function insideOf(s: Shape3D, at: Vec3[], any = false): boolean[] {
  const oc = getOC();
  const out = at.map(() => false);
  const solids = subShapes(s, "SOLID");
  for (const solid of solids) {
    const d = new oc.BRepExtrema_DistShapeShape();
    try {
      d.LoadS1(solid);
      for (const [k, q] of at.entries()) {
        if (out[k]) continue;
        const point = makeVertex(q);
        d.LoadS2(point.wrapped);
        d.Perform();
        if (d.IsDone() && d.InnerSolution()) out[k] = true;
        if (any && out[k]) return out;
      }
    } finally {
      d.delete();
    }
  }
  return out;
}

/** Up to `n` points spread over a face (the middles of triangles of its mesh, taken evenly through them), each with the face's outward normal there. */
function spotsOn(body: Shape3D, face: Face, n: number): { p: Vec3; n: Vec3 }[] {
  const one = () => [pointOnFace(body, face)];
  if (n <= 1) return one();
  const tri = faceTriangles(face, sizeOf(body));
  if (!tri) return one();
  const count = tri.trianglesIndexes.length / 3;
  const v = (i: number): Vec3 => [tri!.vertices[3 * i], tri!.vertices[3 * i + 1], tri!.vertices[3 * i + 2]];
  const out: { p: Vec3; n: Vec3 }[] = [];
  for (let k = 0; k < Math.min(n, count); k++) {
    const at = Math.floor(((k + 0.5) * count) / Math.min(n, count)) * 3;
    const [a, b, c] = [0, 1, 2].map((j) => v(tri!.trianglesIndexes[at + j]));
    const p = scale(add(add(a, b), c), 1 / 3);
    try {
      out.push({ p, n: norm(face.normalAt(p).toTuple() as Vec3) });
    } catch {
      // (A spot the surface gives no normal at: the others will do.)
    }
  }
  return out.length ? out : one();
}

/**
 * Is a shell hollow where it should be? Spots three walls deep behind its
 * faces that are well clear of every face of the body (more than two walls:
 * past the sharpest inside corner a shell can have) must be empty - a shell
 * that hollowed one corner of a part and left the rest solid passed for one.
 */
function hollowInside(body: Shape3D, shell: Shape3D, kept: Face[], t: number): boolean {
  if (!kept.length || !(t > 0)) return true;
  try {
    const skin = subShapes(body, "SHELL");
    if (!skin.length) return true;
    const every = Math.ceil(kept.length / 40);
    const at: Vec3[] = [];
    const past: Vec3[] = [];
    const spots = kept.flatMap((g, i) => (i % every ? [] : [pointOnFace(body, g)]));
    const deep = spots.map(({ p, n }) => sub(p, scale(n, 3 * t)));
    // (Told by the body's triangles, where the wall checks cut it into them, for a spot clearly nearer or further
    // than that from them all: see farFrom. Clearly: by four times their distance from the faces, and twice the
    // body's looseness - where its edges are loose, the faces' own edges can be that far from the triangles'.)
    const size = sizeOf(body);
    const fineness = finenessFor(size, t);
    const of = cutAs(body, body.faces.map((g) => g.geomType));
    const told = meshMade(of, fineness) ? farFrom(of, fineness, deep, 2.1 * t, fineness * 4 + Math.max(1e-6, size * 1e-6) * 10 + 2 * looseness(body)) : null;
    // (One measurer for each skin, asked about every spot: one made for each
    // spot worked out the whole skin again, every time.)
    const oc = getOC();
    const far = told?.every((x) => x !== null)
      ? []
      : skin.map((sk) => {
          const d = new oc.BRepExtrema_DistShapeShape();
          d.LoadS1(sk);
          return d;
        });
    try {
      for (const [k, { p, n }] of spots.entries()) {
        const q = deep[k];
        let clear = told?.[k] ?? null;
        if (clear === null) {
          const point = makeVertex(q);
          let near = Infinity;
          for (const d of far) {
            d.LoadS2(point.wrapped);
            d.Perform();
            near = Math.min(near, d.Value());
          }
          clear = !(near < 2.1 * t);
        }
        if (!clear) continue;
        at.push(q);
        past.push(add(p, scale(n, t / 50)));
      }
    } finally {
      for (const d of far) d.delete();
    }
    if (!at.length) return true;
    const seen = keptCrossings();
    const inBody = insideAlong(body, at, past, true, t, seen);
    const keep = at.map((_, k) => k).filter((k) => inBody[k]);
    return !insideAlong(shell, keep.map((k) => at[k]), keep.map((k) => past[k]), false, t, seen).some(Boolean);
  } catch {
    // Can't tell: the usual checks speak for it.
    return true;
  }
}

/** A shell's own checks, as the Shell step asks them of each way it tries (for tests): a wall behind every face kept, and hollow inside. */
export function shellChecks(body: Shape3D, shell: Shape3D, kept: Face[], t: number): { walls: boolean; hollow: boolean } {
  return { walls: wallsStand(body, shell, kept, t), hollow: hollowInside(body, shell, kept, t) };
}

/**
 * A shape offset by `by` (outward, or inward when negative) as a solid: with
 * sharp corners where its offset faces meet, else round ones. Null: no go.
 */
function offsetSolid(off: any, shape: Shape3D, by: number): Shape3D | null {
  const oc = getOC();
  for (const join of [oc.GeomAbs_JoinType.GeomAbs_Intersection, oc.GeomAbs_JoinType.GeomAbs_Arc]) {
    const progress = new oc.Message_ProgressRange();
    try {
      off.PerformByJoin(shape.wrapped, by, 1e-6, oc.BRepOffset_Mode.BRepOffset_Skin, true, false, join, false, progress);
      if (!off.IsDone()) continue;
      let got = cast(off.Shape());
      // It can come back as a closed shell: make that a solid. (Asked of the
      // shape itself - class names are renamed in the app's build, so a
      // constructor.name test never matched there and the cut came out null.)
      if (got.wrapped.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_SHELL) got = makeSolid([got as never]);
      if (Math.abs(quickVolume(got as Shape3D)) > 0) return tightenEdges(got as Shape3D);
    } catch (err) {
      if (isFault(err)) throw err;
    } finally {
      progress.delete();
    }
  }
  return null;
}

/**
 * A body grown by `by` all round (what a clearance cut takes away), or brought
 * in when `by` is negative, as pieces that together are it - grown a piece at
 * a time: the kernel's offset of a body in two pieces (a peg cut into two
 * stubs) fails. Null: no go.
 */
function grownBy(s: Shape3D, by: number): Shape3D[] | null {
  const oc = getOC();
  const off = new oc.BRepOffsetAPI_MakeOffsetShape();
  try {
    const parts = subShapes(s, "SOLID");
    const out: Shape3D[] = [];
    for (const x of parts.length > 1 ? parts.map((p) => cast(p) as Shape3D) : [s]) {
      const g = offsetSolid(off, unify(x), by);
      const v = g ? Math.abs(measureVolume(g)) : 0, v0 = Math.abs(measureVolume(x));
      if (!g || !(by > 0 ? v > v0 : v < v0 && v > 0)) return null;
      out.push(g);
    }
    return out;
  } finally {
    off.delete();
  }
}

/**
 * A thread as its step cut it: on which body, the round face's axis, size and reach, the pitch. `shift`: how much
 * further along the axis its turns start than a thread cut along that axis would start them (one moved since).
 */
type ThreadCut = { body: string; c: Vec3; a: Vec3; r: number; inside: boolean; pitch: number; left: boolean; t0: number; t1: number; phase?: number; starts?: number; shift?: number; step?: string; whole?: boolean };
/** The threads cut in the project being built, by their step: those of the steps built or taken so far (see run). */
const threadsCut = new Map<string, ThreadCut>();
/**
 * Scale steps that scaled a threaded body, with the threaded bodies they made. The thread's faces are theirs then
 * (a face scaled is a new one), and no thread's record fits them: a thread scaled is not the one cut.
 */
const threadsScaled = new Map<string, Set<string>>();
/** The steps of the project being built (a thread's record is only good while its step is there). */
let stepsNow = new Set<string>();

/** Surfaces a thread's own sloping sides never are (a thread step's round or flat faces: its end chamfers...). */
const PLAIN_SURFACES = new Set(["PLANE", "CYLINDRE", "CONE", "SPHERE", "TORUS"]);

/**
 * The sloping sides of the threads on a body: the faces a thread step made, or a scale step made of them. A scale
 * step's faces are those of every body it scaled: of one that was not threaded then (`bodyId`: this body's name),
 * only those still a screw's - a thread's sides scaled evenly are. (All its faces taken, a plain rod scaled in one
 * step with a threaded bolt was refused as a scaled thread: an ellipse drawn out, a loft, a fillet's blend.)
 */
function threadFlanks(s: Shape3D, bodyId = ""): { i: number; step: string }[] {
  const steps = faceSteps(s);
  const threadMade = (step: string) => stepsNow.has(step) && (threadsCut.has(step) || threadsScaled.has(step));
  if (!steps?.some(threadMade)) return [];
  const faces = s.faces;
  return steps.flatMap((step, i) => {
    if (!threadMade(step) || PLAIN_SURFACES.has(faces[i].geomType)) return [];
    if (threadsCut.has(step) || threadsScaled.get(step)!.has(bodyId)) return [{ i, step }];
    // (A face spun round an axis is the same when turned about it too, going nowhere along: its lead comes out as
    // rounding's leftovers, 1e-15, not as nought. Any lead above nought taken, a ring spun from an ellipse and scaled
    // in one step with a threaded bolt was refused as a scaled thread.)
    return screwLead(faces[i], true) !== null ? [{ i, step }] : [];
  });
}

/** Which way from its axis a thread's turns start: where the kernel's helix round that axis starts. */
function helixStart(a: Vec3, left: boolean): Vec3 {
  const h = makeHelix(1, 1, 1, [0, 0, 0], a, left);
  try {
    const p = h.startPoint.toTuple() as Vec3;
    return norm(sub(p, scale(a, dot(p, a))));
  } finally {
    h.delete();
  }
}

/**
 * A thread's record moved, turned or mirrored with its body (`m`: a 3 x 4 matrix, row by row): its axis where the
 * thread is now, and where along it the turns start. A mirror turns a right-hand thread into a left-hand one. Null
 * when the body was made bigger or smaller: that is another thread.
 */
function threadMoved(t: ThreadCut, m: Affine): ThreadCut | null {
  const det = affineDet(m);
  if (!affineIsSimilar(m) || Math.abs(Math.abs(det) - 1) > 1e-6) return null;
  const turned = (v: Vec3): Vec3 => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[4] * v[0] + m[5] * v[1] + m[6] * v[2], m[8] * v[0] + m[9] * v[1] + m[10] * v[2]];
  const a = norm(turned(t.a));
  const left = det < 0 ? !t.left : t.left;
  // Where the first thread's turns started round its axis, now - and where a thread cut along the new axis would
  // start them: the angle between, as a way along. (Cut from the kernel's own start, a bolt turned 37 degrees got a
  // hole whose turns stood 0.07 mm off it, not the clearance's 0.2.)
  const was = norm(turned(helixStart(t.a, t.left)));
  // (The axis exactly as threadFace takes it, made a unit again.)
  const now = helixStart(norm(a), left);
  const angle = Math.atan2(dot(cross(was, now), a), dot(was, now));
  const lead = t.pitch * threadStarts(t.starts);
  let shift = ((((left ? -1 : 1) * angle) / (2 * Math.PI)) * lead) % lead;
  // (A lead or less back: the turns then start before the stretch, as they always do.)
  if (shift > 0) shift -= lead;
  return { ...t, c: applyAffine(m, t.c), a, left, shift };
}

/**
 * The threads on a body now: each thread whose sloping sides it has, where those sides are now - moved, turned or
 * mirrored with them since its step (a body moved, a copy, a pattern's or a mirror's, a body it was joined into).
 * A thread none of whose sides are left as it cut them (all cut into since), on the body it was cut on: as it was.
 * `flanks`: it has threads' sides; `scaled`: some of them no record fits.
 */
function threadsOn(s: Shape3D, bodyId: string): { cuts: ThreadCut[]; flanks: boolean; scaled: boolean } {
  const flanks = threadFlanks(s, bodyId);
  const moves = flanks.length ? faceMoves(s) : undefined;
  const cuts: ThreadCut[] = [];
  const seen: { step: string; m?: readonly number[] }[] = [];
  const same = (m?: readonly number[], n?: readonly number[]) => (!m || !n ? m === n : m.every((x, k) => Math.abs(x - n[k]) <= 1e-6 * (1 + Math.abs(x))));
  let scaled = false;
  for (const { i, step } of flanks) {
    const m = moves?.[i];
    if (seen.some((x) => x.step === step && same(x.m, m))) continue;
    seen.push({ step, m });
    const t = threadsCut.get(step);
    const now = t && (m ? threadMoved(t, [...m]) : t);
    if (now) cuts.push(now);
    else scaled = true;
  }
  for (const [step, t] of threadsCut) if (t.body === bodyId && stepsNow.has(step) && !seen.some((x) => x.step === step)) cuts.push(t);
  return { cuts, flanks: flanks.length > 0, scaled };
}

/** A clearance that can't be kept round a body, or round a thread (`@`: the clearance). */
const NOT_CLEAR = "Couldn't keep @ mm clear round one of the bodies - try a smaller clearance";
const THREAD_SCALED = "Couldn't keep @ mm clear round the thread on one of the bodies: it was scaled after the thread was cut. Scale it first, then cut the thread";
const THREAD_SHALLOW = "Couldn't keep @ mm clear round the thread on one of the bodies: that is more than the thread is deep - try a smaller clearance";
const THREAD_SHORT = "Couldn't keep @ mm clear round the thread on one of the bodies: part of it was cut off or split away after the thread was cut. Do that first, then cut the thread";
const THREAD_CHANGED = "Couldn't keep @ mm clear round a thread on one of the bodies: it was changed after it was cut. Cut the thread last, then subtract";

/**
 * The body is still there all along its thread and all round it: not cut shorter, or split along it, since the
 * thread was cut. (Filled back in for a clearance, the grooves of a half would come back with a whole ring.) Told
 * from the body's edges in the band the thread is in - and, along a stretch at an end with none of them, from what
 * is under the thread's roots there: an end taken into a body joined to it (a stud sunk into a plate, a head put on
 * over the thread's top) is still all there, one cut off is not.
 */
function threadWhole(s: Shape3D, t: ThreadCut): boolean {
  const depth = threadDepth(t.pitch, t.inside) * 1.05 + 0.25 * t.pitch;
  const [inner, outer] = t.inside ? [t.r, t.r + depth] : [0, t.r];
  const eps = 1e-3 * Math.max(1, t.r);
  const u = norm(cross(t.a, Math.abs(t.a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const v = cross(t.a, u);
  let lo = Infinity;
  let hi = -Infinity;
  const angles: number[] = [];
  for (const e of s.edges)
    for (const k of [0, 0.25, 0.5, 0.75, 1]) {
      const d = sub(e.pointAt(k).toTuple() as Vec3, t.c);
      const along = dot(d, t.a);
      const off = sub(d, scale(t.a, along));
      const rr = len(off);
      if (rr < inner - eps || rr > outer + eps) continue;
      lo = Math.min(lo, along);
      hi = Math.max(hi, along);
      if (rr > eps && along > t.t0 - eps && along < t.t1 + eps) angles.push(Math.atan2(dot(off, v), dot(off, u)));
    }
  if (angles.length < 3) return false;
  // (All round: no wide gap between the ways its edges lie from the axis.)
  angles.sort((x, y) => x - y);
  let gap = angles[0] + 2 * Math.PI - angles[angles.length - 1];
  for (let k = 1; k < angles.length; k++) gap = Math.max(gap, angles[k] - angles[k - 1]);
  if (!(gap < (2 * Math.PI) / 3)) return false;
  // All along: its edges reach both ends - or the stretch past them is still the body under the thread's roots
  // (a little further in than they go), all round, at least once a turn. (Told by its edges alone, a stud sunk into
  // the plate it was joined to was refused as cut short: the joint takes away the edges at that end.)
  const tol = 0.05 * t.pitch;
  const open: [number, number][] = [];
  if (!(lo <= t.t0 + tol)) open.push([t.t0, Math.min(lo, t.t1)]);
  if (!(hi >= t.t1 - tol)) open.push([Math.max(hi, t.t0), t.t1]);
  if (!open.length) return true;
  const under = t.r + (t.inside ? 1 : -1) * (threadDepth(t.pitch, t.inside) + 0.1 * t.pitch);
  const at: Vec3[] = [];
  for (const [a0, a1] of open) {
    const n = Math.max(1, Math.ceil((a1 - a0) / t.pitch));
    for (let k = 0; k < n; k++) {
      const along = add(t.c, scale(t.a, a0 + ((k + 0.5) * (a1 - a0)) / n));
      for (let j = 0; j < 8; j++) at.push(add(along, add(scale(u, under * Math.cos((j * Math.PI) / 4)), scale(v, under * Math.sin((j * Math.PI) / 4)))));
    }
  }
  // (One at a time: a stretch cut off is told by its first point.)
  return at.every((q) => insideOf(s, [q], true)[0]);
}

/**
 * A thread's sloping sides on the body, told by their shape: a screw's surface (the same when turned about an axis
 * and moved along it together) that goes as far along in a turn as a thread of this project does. A thread step's
 * faces are known by their step - but a side cut into since (a bolt split along its length) is the cut's face then,
 * and handed to the kernel's own offset it broke the engine down, or took minutes.
 */
function screwFaces(s: Shape3D): boolean {
  const leads = [...threadsCut].filter(([step]) => stepsNow.has(step)).map(([, t]) => t.pitch * threadStarts(t.starts));
  if (!leads.length) return false;
  for (const face of s.faces) {
    if (PLAIN_SURFACES.has(face.geomType)) continue;
    const lead = screwLead(face);
    if (lead !== null && leads.some((l) => Math.abs(lead - l) < 0.03 * l)) return true;
  }
  return false;
}

/**
 * How far along a face's surface goes in a turn round its axis, if it is a screw's (null: it is not one). Its
 * normals, sampled, must all be square to one motion that turns about an axis while it moves along it: the
 * smallest of six numbers (a matrix's eigenvalues) near nought, the next well clear of it (a round face has two
 * such motions, turning and sliding along). `along`: null too for a face that only turns (a spun one).
 */
function screwLead(face: Face, along = false): number | null {
  const oc = getOC();
  const g = new oc.BRepGProp_Face(face.wrapped, false);
  const p = new oc.gp_Pnt();
  const n = new oc.gp_Vec();
  try {
    const { uMin, uMax, vMin, vMax } = face.UVBounds;
    const at: Vec3[] = [];
    const dirs: Vec3[] = [];
    for (let i = 0; i < 5; i++)
      for (let j = 0; j < 5; j++) {
        g.Normal(uMin + ((uMax - uMin) * (i + 0.5)) / 5, vMin + ((vMax - vMin) * (j + 0.5)) / 5, p, n);
        const l = Math.hypot(n.X(), n.Y(), n.Z());
        if (!(l > 0)) continue;
        at.push([p.X(), p.Y(), p.Z()]);
        dirs.push([n.X() / l, n.Y() / l, n.Z() / l]);
      }
    if (at.length < 12) return null;
    const mid = scale(at.reduce((x, y) => add(x, y), [0, 0, 0] as Vec3), 1 / at.length);
    const size = Math.sqrt(at.reduce((m, q) => m + dot(sub(q, mid), sub(q, mid)), 0) / at.length);
    if (!(size > 0)) return null;
    // (Measured from the samples' middle, in their own spread: the six numbers alike in size.)
    const M = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
    for (let k = 0; k < at.length; k++) {
      const row = [...cross(scale(sub(at[k], mid), 1 / size), dirs[k]), ...dirs[k]];
      for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) M[i][j] += row[i] * row[j];
    }
    const [e0, e1] = eigenSym(M);
    if (!(e0.value < 1e-8 * at.length && e1.value > 100 * Math.max(e0.value, 1e-14 * at.length))) return null;
    // The motion: turning about `a` while moving `u` (along it, as much as it goes in a turn over 2 pi).
    const a = e0.vector.slice(0, 3) as Vec3;
    const u = e0.vector.slice(3) as Vec3;
    const aa = dot(a, a);
    if (!(aa > 1e-6)) return null;
    const lead = Math.abs((2 * Math.PI * dot(u, a)) / aa) * size;
    // (`along`: only a screw that does move along its axis - the finest thread on a wide, long bolt goes a
    // thousandth of the face's spread in a turn.)
    if (along && !(lead > 1e-5 * size)) return null;
    return lead;
  } catch {
    return null;
  } finally {
    g.delete();
    p.delete();
    n.delete();
  }
}

/** A symmetric matrix's eigenvalues, smallest first, each with its unit vector (Jacobi's turns). */
function eigenSym(A: number[][]): { value: number; vector: number[] }[] {
  const n = A.length;
  const a = A.map((r) => [...r]);
  const v = a.map((_, i) => a.map((__, j) => (i === j ? 1 : 0)));
  const turn = (m: number[][], k: number, p: number, q: number, c: number, s: number, rows: boolean) => {
    const x = rows ? m[p][k] : m[k][p];
    const y = rows ? m[q][k] : m[k][q];
    if (rows) [m[p][k], m[q][k]] = [c * x - s * y, s * x + c * y];
    else [m[k][p], m[k][q]] = [c * x - s * y, s * x + c * y];
  };
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    let diag = 0;
    for (let p = 0; p < n; p++) {
      diag += a[p][p] * a[p][p];
      for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q];
    }
    if (!(off > 1e-26 * diag)) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        if (a[p][q] === 0) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) turn(a, k, p, q, c, s, false);
        for (let k = 0; k < n; k++) turn(a, k, p, q, c, s, true);
        for (let k = 0; k < n; k++) turn(v, k, p, q, c, s, false);
      }
  }
  return a.map((_, i) => ({ value: a[i][i], vector: v.map((r) => r[i]) })).sort((x, y) => x.value - y.value);
}

/**
 * A body as it was before its threads were cut (a copy) - when it is the very body their steps left, nothing done to
 * it since (not moved, copied, joined or cut): what each of those steps was given is kept with the project. Null
 * otherwise - and for a thread on a face that didn't go all the way round (a shank with a flat along it): its
 * grooves filled in make a whole ring there, and the hole cut round it is one a nut turns in.
 */
function beforeThreads(s: Shape3D, cuts: ThreadCut[], made: Ctx["made"]): Shape3D | null {
  try {
    const first = copiedFrom.get(s) ?? s;
    let now = first;
    const left = [...cuts];
    while (left.length) {
      let did: { before: Shape3D; after: Shape3D } | undefined;
      const i = left.findIndex((t) => !!t.step && !!t.whole && !!(did = made.get(t.step)?.find((d) => d.after === now)));
      if (i < 0 || !did) return null;
      now = did.before;
      left.splice(i, 1);
    }
    return now === first ? null : deepCopy(now);
  } catch (err) {
    if (isFault(err)) throw err;
    return null;
  }
}

/**
 * A threaded body grown by `by` (the clearance a Subtract keeps round it). The kernel's own offset of a thread's
 * helical faces fails every time.
 * So: its grooves filled back in (a cylinder over the thread's reach - what it was before the thread), that
 * grown, and the same thread cut on its round face - a thread that much bigger all round (in a hole: that much
 * smaller), which is what a nut cut with it needs to turn on the bolt with that gap.
 * Null when the body has no thread of its own any more (the plain way is tried then). A body with a thread's sloping
 * sides on it that this can't grow: why, said at once (the kernel's own offset of them took from 15 s to over 15
 * minutes to fail, or broke the engine down).
 */
function grownThreaded(s: Shape3D, by: number, bodyId: string, made?: Ctx["made"]): Shape3D[] | string | null {
  const { cuts: cut, flanks, scaled } = threadsOn(s, bodyId);
  // (Its thread's sides told by their shape where no step says so: cut into since - see screwFaces.)
  const threaded = flanks || screwFaces(s);
  const no = (why = NOT_CLEAR) => (threaded ? why.replace("@", String(+by.toFixed(4))) : null);
  if (scaled) return no(THREAD_SCALED);
  if (!cut.length) return no(THREAD_CHANGED);
  // (No groove left to cut at that clearance: threadFace's "more than the thread is deep".)
  if (cut.some((t) => !(threadDepth(t.pitch, t.inside) - by > 0))) return no(THREAD_SHALLOW);
  if (cut.some((t) => !threadWhole(s, t))) return no(THREAD_SHORT);
  try {
    // Its grooves filled in.
    const v0 = Math.abs(measureVolume(s));
    // (The very body its thread steps left: the one they were given, as the project has it. Filling the grooves of
    // a bolt back in was a third of the time its nut took to cut.)
    let plain = (made && beforeThreads(s, cut, made)) ?? s;
    for (const t of plain === s ? cut : []) {
      // The whole band the thread is in - from under its roots to its round face - taken out and put back as one
      // clean ring. (A cylinder simply added over the grooves left their edges in the body: grown, that body broke
      // the engine.)
      const depth = threadDepth(t.pitch, t.inside) * 1.05 + 0.25 * t.pitch;
      const from = add(t.c, scale(t.a, t.t0));
      const h = t.t1 - t.t0;
      const [inner, outer] = t.inside ? [t.r, t.r + depth] : [Math.max(t.r - depth, t.r * 0.05), t.r];
      const ring = (makeCylinder(outer, h, from, t.a) as Shape3D).cut(makeCylinder(inner, h, from, t.a) as Shape3D) as Shape3D;
      plain = unify((plain.cut(ring.clone()) as Shape3D).fuse(ring) as Shape3D);
    }
    // (Nothing filled: there is no thread on it now - something else was done to it since.)
    if (!(Math.abs(measureVolume(plain)) > v0 * (1 + 1e-9))) return no();
    // (A thread's sides still there: one no record is known for - a thread repeated as a feature, say.)
    if (screwFaces(plain)) return no(THREAD_CHANGED);
    const grown = grownBy(plain, by);
    if (!grown || grown.length !== 1) return no();
    let out = grown[0];
    for (const t of cut) {
      const want = t.r + (t.inside ? -by : by);
      if (!(want > 0)) return no(THREAD_SHALLOW);
      const face = out.faces.find((g) => {
        if (g.geomType !== "CYLINDRE") return false;
        const cy = cylinderOf(g);
        if (!cy || cy.s < 0 !== t.inside || Math.abs(cy.r - want) > 1e-4 * Math.max(1, want)) return false;
        if (Math.abs(dot(norm(cy.a), t.a)) < 0.9999) return false;
        // (The same axis: its centre is on the thread's axis line.)
        const d = sub(cy.c, t.c);
        return len(sub(d, scale(t.a, dot(d, t.a)))) < 1e-4 * Math.max(1, want);
      });
      if (!face) return no();
      // Along the first thread's own stretch - but not into what has grown towards it: an end that stops at a
      // shoulder (under a bolt's head) stops the clearance short of where it did, the shoulder having come that
      // much nearer. (Run on to the old end, the groove cut into the grown head, and the hole had a ridge there.)
      const along: number[] = [];
      for (const e of face.edges) for (const k of [0, 0.25, 0.5, 0.75, 1]) along.push(dot(sub(e.pointAt(k).toTuple() as Vec3, t.c), t.a));
      const g0 = Math.min(...along);
      const g1 = Math.max(...along);
      out = threadFace(out, face, t.pitch, t.left, { t0: Math.max(t.t0, g0), t1: Math.min(t.t1, g1), anchor: t.t0 + (t.shift ?? 0), phase: t.phase, shallow: by, c: t.c, a: t.a }, undefined, t.starts ?? 1);
    }
    return Math.abs(quickVolume(out)) > 0 ? [out] : no();
  } catch (err) {
    if (isFault(err)) throw err;
    return no();
  }
}

/** A body brought in by `by` all round (one shape), or null when that doesn't work. */
function broughtIn(s: Shape3D, by: number): Shape3D | null {
  const g = grownBy(s, -by);
  return g ? (g.length > 1 ? fuseAll(g) : g[0]) : null;
}

/**
 * An offset solid with its loose edges made again. Where two offset faces
 * meet smoothly (a shelled mouse's top and the round along its rim), the
 * kernel's edge between them strays (0.2 mm off, 0.14 mm allowed) while its
 * curves on the two faces are exact: any cut across that edge left the faces
 * "not meeting up", at every tolerance. Each such edge is made again from its
 * curve on each face (one edge per face), the faces with them, all sewn back
 * together. Kept only if that comes out one sound solid of the same volume;
 * else the solid as it was.
 */
function tightenEdges(s: Shape3D): Shape3D {
  const oc = getOC();
  const size = sizeOf(s);
  const loose = size * 1e-5;
  if (!s.edges.some((e) => oc.BRep_Tool.Tolerance(e.wrapped) > loose)) return s;
  const gc: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(x: T): T => (gc.push(x), x);
  try {
    const copy = deepCopy(s);
    const faces = copy.faces;
    // Per face: its loose edges and what takes their place there.
    const swaps = new Map<number, [any, any][]>();
    for (const e of copy.edges) {
      if (oc.BRep_Tool.Tolerance(e.wrapped) <= loose) continue;
      const owners = faces.map((f, i) => [f, i] as const).filter(([f]) => f.edges.some((g) => g.wrapped.IsSame(e.wrapped)));
      // (A seam - one face on both sides - or an edge of three faces: left as it is.)
      if (owners.length !== 2) continue;
      // (No curve on a face to build from: read anyway, the kernel reads nothing as a curve and breaks down.)
      if (owners.some(([f]) => !hasCurveOn(e.wrapped, f.wrapped))) continue;
      const made = owners.map(([f]) => {
        const c2 = keep(new oc.BRepAdaptor_Curve2d(e.wrapped, f.wrapped));
        const mk = keep(new oc.BRepBuilderAPI_MakeEdge(c2.Curve(), oc.BRep_Tool.Surface(f.wrapped), c2.FirstParameter(), c2.LastParameter()));
        const edge = mk.Edge();
        oc.BRepLib.BuildCurve3d(edge, 1e-7, oc.GeomAbs_Shape.GeomAbs_C1, 14, 200);
        return edge;
      });
      // The two must be the same curve (exact curves on both faces), within what an edge may be off.
      const [a, b] = made.map((x) => keep(new oc.BRepAdaptor_Curve(x)));
      let apart = 0;
      for (let k = 0; k <= 32; k++) {
        const p = a.Value(a.FirstParameter() + ((a.LastParameter() - a.FirstParameter()) * k) / 32);
        const q = b.Value(b.FirstParameter() + ((b.LastParameter() - b.FirstParameter()) * k) / 32);
        apart = Math.max(apart, p.Distance(q));
        p.delete();
        q.delete();
      }
      if (apart > loose) continue;
      owners.forEach(([, i], k) => swaps.set(i, [...(swaps.get(i) ?? []), [e.wrapped, made[k]]]));
    }
    if (!swaps.size) return s;
    // A face's wire with its loose edges swapped, in its own order and directions (a seam twice).
    const rewire = (w: any, swap: [any, any][]) => {
      const tb = keep(new oc.TopoDS_Builder());
      const nw = new oc.TopoDS_Wire();
      tb.MakeWire(nw);
      const ex = keep(new oc.TopExp_Explorer(w, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
      for (; ex.More(); ex.Next()) {
        const ed = ex.Current();
        const to = swap.find(([o]) => ed.IsSame(o));
        tb.Add(nw, to ? to[1].Oriented(ed.Orientation()) : ed);
      }
      return nw;
    };
    const sew = keep(new oc.BRepBuilderAPI_Sewing(size * 1e-6, true, true, true, false));
    faces.forEach((f, i) => {
      const swap = swaps.get(i);
      if (!swap) return void sew.Add(f.wrapped);
      const fwd = oc.TopoDS.Face(f.wrapped.Oriented(oc.TopAbs_Orientation.TopAbs_FORWARD));
      const outer = oc.BRepTools.OuterWire(fwd);
      const mk = keep(new oc.BRepBuilderAPI_MakeFace(oc.BRep_Tool.Surface(fwd), rewire(outer, swap), true));
      const ex = keep(new oc.TopExp_Explorer(fwd, oc.TopAbs_ShapeEnum.TopAbs_WIRE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
      for (; ex.More(); ex.Next()) if (!ex.Current().IsSame(outer)) mk.Add(rewire(oc.TopoDS.Wire(ex.Current()), swap));
      if (!mk.IsDone()) throw new Error("face");
      const nf = mk.Face();
      sew.Add(f.wrapped.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED ? nf.Reversed() : nf);
    });
    sew.Perform(keep(new oc.Message_ProgressRange()));
    const shells = subShapes(cast(sew.SewedShape()) as Shape3D, "SHELL");
    if (shells.length !== 1) return s;
    const ms = keep(new oc.BRepBuilderAPI_MakeSolid());
    ms.Add(oc.TopoDS.Shell(shells[0]));
    const solid = ms.Solid();
    oc.BRepLib.OrientClosedSolid(solid);
    const fix = keep(new oc.ShapeFix_Solid());
    fix.Init(solid);
    fix.Perform(keep(new oc.Message_ProgressRange()));
    const out = cast(fix.Solid()) as Shape3D;
    const v0 = Math.abs(measureVolume(s));
    const ok = shapeValid(out) && subShapes(out, "SOLID").length === 1 && openEdges(out).length === 0 && Math.abs(Math.abs(measureVolume(out)) - v0) <= v0 * 1e-4;
    return ok ? out : s;
  } catch (err) {
    if (isFault(err)) throw err;
    return s;
  } finally {
    for (const x of gc.reverse()) x.delete();
  }
}

/**
 * A body brought in by t all round, worked out from what is cut out of it:
 * the box round the body brought in by t, less every lump of what the box
 * holds besides the body (a pocket's room, a hole's) grown by t. The same
 * shape as the body offset inward - which OpenCascade gives up on when the
 * offsets of two cut-outs run into each other (a pocket and a hole less than
 * two walls apart). Grown one by one and joined, they just overlap.
 */
function innerByCutouts(off: any, body: Shape3D, t: number): Shape3D | null {
  const [lo, hi] = body.boundingBox.bounds as [Vec3, Vec3];
  if ([0, 1, 2].some((k) => hi[k] - lo[k] <= 2 * t)) return null;
  const room = makeBox([lo[0] + t, lo[1] + t, lo[2] + t], [hi[0] - t, hi[1] - t, hi[2] - t]) as Shape3D;
  const beside = fuzzyBoolean("cut", makeBox(lo, hi) as Shape3D, body);
  if (isEmpty(beside)) return room;
  const lumps = subShapes(beside, "SOLID").map((x) => cast(x) as Shape3D);
  if (!lumps.length || lumps.length > 60) return null;
  const grown: Shape3D[] = [];
  for (const lump of lumps) {
    const g = offsetSolid(off, lump, t);
    if (!g) return null;
    grown.push(g);
  }
  const inner = fuzzyBoolean("cut", room, fuseAll(grown));
  if (isEmpty(inner) || !(Math.abs(quickVolume(inner)) > 0)) return null;
  // Held to what it is for: nowhere nearer the body's skin than t (a lump that
  // didn't grow all the way round - one ending in a knife edge - would leave the wall thin there).
  const clear = Math.min(...subShapes(body, "SHELL").map((skin) => measureDistanceBetween(inner, cast(skin) as AnyShape)));
  return clear >= t * (1 - 1e-3) ? inner : null;
}

/** The body hollowed in one step, the faces removed, the walls' inside corners met sharp (not rounded). */
function thickSolid(body: Shape3D, faces: Face[], t: number): Shape3D | null {
  const oc = getOC();
  const list = new oc.NCollection_List_TopoDS_Shape();
  const make = new oc.BRepOffsetAPI_MakeThickSolid();
  try {
    for (const g of faces) list.Append(g.wrapped);
    make.MakeThickSolidByJoin(body.wrapped, list, -t, 1e-3, oc.BRepOffset_Mode.BRepOffset_Skin, false, false, oc.GeomAbs_JoinType.GeomAbs_Intersection, false);
    return make.IsDone() ? (cast(make.Shape()) as Shape3D) : null;
  } catch (err) {
    if (isFault(err)) throw err;
    return null;
  } finally {
    list.delete();
    make.delete();
  }
}

/**
 * Shell without BRepOffsetAPI_MakeThickSolid: body − (body offset inward by t)
 * leaves a closed skin; each removed flat face then gets a hole cut through
 * it (its outline shrunk by t, pushed through the skin). `cutouts`: the body
 * offset inward is put together from what is cut out of it (innerByCutouts).
 */
function shellByOffset(body: Shape3D, faces: Face[], t: number, cutouts = false): Shape3D | null {
  const oc = getOC();
  const off = new oc.BRepOffsetAPI_MakeOffsetShape();
  try {
    const src = unify(body);
    const inner = cutouts ? innerByCutouts(off, src, t) : offsetSolid(off, src, -t);
    if (!inner) return null;
    const tol = sizeOf(body) * 1e-6;
    // The openings: the hollow's own floor behind each opened face, carried on
    // out through the wall (the hollow and its way out, cut away as one). So
    // what stands in the hollow there keeps its walls right down to the
    // opening - a bore through the floor, its tube: cut by the face's outline
    // brought in, as it was, the tube ended a wall and a half short of it.
    let hollow: Shape3D = inner;
    const byOutline: { face: Face; n: Vec3 }[] = [];
    for (const face of faces) {
      if (face.geomType !== "PLANE") return null;
      const n = norm(face.normalAt().toTuple() as Vec3);
      const at = face.pointOnSurface(0.5, 0.5).toTuple() as Vec3;
      const floors = inner.faces.filter((g) => {
        if (g.geomType !== "PLANE" || dot(norm(g.normalAt().toTuple() as Vec3), n) < 1 - 1e-6) return false;
        const { p } = pointOnFace(inner!, g);
        if (Math.abs(dot(sub(p, at), n) + t) > tol * 10) return false;
        // (Another face of the body on the same plane, not opened: its floor stays.)
        return measureDistanceBetween(makeVertex(add(p, scale(n, t))), face) < tol * 10;
      });
      if (!floors.length) byOutline.push({ face, n });
      for (const g of floors) hollow = hollow.fuse(basicFaceExtrusion(g.clone(), new Vector(scale(n, t * 1.5))) as Shape3D);
    }
    let skin = body.cut(hollow);
    for (const { face, n } of byOutline) {
      // (No such floor found: the face's outline brought in by the wall thickness, pushed through.)
      const wire = offsetFlat(face.clone().outerWire(), -t, "intersection", n);
      const start = new Vector(scale(n, t * 0.5));
      const hole = basicFaceExtrusion(makeFace(wire).translate(start), new Vector(scale(n, -t * 2)));
      skin = skin.cut(hole);
    }
    return skin;
  } catch {
    return null;
  } finally {
    off.delete();
  }
}

/** Remove a vertex that only splits an edge or face (merges what it separates). */
function deleteVertex(body: Shape3D, at: Vec3): Shape3D {
  const merged = unify(body);
  const tol = 1e-6 * (Math.hypot(body.boundingBox.width, body.boundingBox.height, body.boundingBox.depth) || 1);
  const still = merged.edges.some((e) => dist(e.startPoint.toTuple() as Vec3, at) < tol || dist(e.endPoint.toTuple() as Vec3, at) < tol);
  if (still) throw new Error("This corner can't be removed - it's where faces meet");
  return merged;
}

// ------------------------------------------------------------ feature helpers

/** Steps switched off in this rebuild (a step made from one says so, not "deleted"). */
let switchedOff = new Set<string>();
const noSketch = (id: string) => new Error(switchedOff.has(id) ? "Its sketch is switched off - turn it back on in History" : "Its sketch was deleted");

/** Faces (with their outward normal) for a profile or a body face. */
function sourceFaces(src: ExtrudeSource, ctx: Ctx): { face: Face; normal: Vec3 }[] {
  if (src.kind === "profile") {
    const sketch = profileSketch(ctx, src.sketch);
    if (!sketch) throw noSketch(src.sketch);
    return regionFaces(allCurves(sketch), sketch.plane, src.regions).map((face) => ({ face, normal: sketch.plane.normal }));
  }
  const face = resolveFace(need(ctx.bodies, src.face.body), src.face);
  if (face.geomType !== "PLANE") throw new Error("Only flat faces can be used here");
  return [{ face, normal: norm(face.normalAt().toTuple() as Vec3) }];
}

/** Plane of a loft section. */
function sectionFrame(src: ExtrudeSource, ctx: Ctx): { origin: Vec3; normal: Vec3 } {
  if (src.kind === "profile") {
    const sketch = profileSketch(ctx, src.sketch);
    if (!sketch) throw noSketch(src.sketch);
    return { origin: sketch.plane.origin, normal: norm(sketch.plane.normal) };
  }
  const face = resolveFace(need(ctx.bodies, src.face.body), src.face);
  return { origin: face.center.toTuple() as Vec3, normal: norm(face.normalAt().toTuple() as Vec3) };
}

function sourceWires(src: ExtrudeSource, ctx: Ctx): Wire[] {
  if (src.kind === "profile") {
    const sketch = profileSketch(ctx, src.sketch);
    if (!sketch) throw noSketch(src.sketch);
    return src.regions.map((r) => regionWire(allCurves(sketch), sketch.plane, r));
  }
  return [resolveFace(need(ctx.bodies, src.face.body), src.face).outerWire()];
}

/**
 * Each profile's body made from its outline, its holes made the same way and
 * cut out (a sweep or a coil only follows a wire: a gear's bore or a tube's
 * inside was filled in). `make` gets the outline too, to size things by it.
 */
function withHoles(src: ExtrudeSource, ctx: Ctx, make: (w: Wire, outer: Wire) => Shape3D, round = false): Shape3D[] {
  const outers = sourceWires(src, ctx);
  let holes: Wire[][];
  if (src.kind === "profile") {
    const sketch = profileSketch(ctx, src.sketch)!;
    holes = src.regions.map((r) => regionHoleWires(allCurves(sketch), sketch.plane, r));
  } else holes = [resolveFace(need(ctx.bodies, src.face.body), src.face).innerWires()];
  return outers.map((w, i) => {
    const body = make(w, w);
    const cuts = (holes[i] ?? []).map((h) => make(h, w));
    // (`round`: along a path that closes on itself. Each hole is then a tube closed on itself inside the body.)
    // (Along an open path: put together from the faces where that works, see hollowed.)
    return cuts.length ? ((round ? voided(body, cuts) : hollowed(body, cuts)) || body.cut(fuseAll(cuts))) : body;
  });
}

/**
 * A profile with holes swept along an open path (a tube): the outline's sweep with each hole's sweep taken out, put
 * together from their faces - the outline's sides, each hole's sides turned inside out, and the two ends with the
 * holes' ends in them. Cut out, a tube along a path through space (a 3D sketch's spline) took 15 s, and one wound
 * round as a coil was refused as leaving nothing solid. Null: not that (a hole's two ends not found on the
 * outline's ends, or the volume not the outline's less the holes').
 */
function hollowed(body: Shape3D, tubes: Shape3D[]): Shape3D | null {
  const oc = getOC();
  try {
    const tol = sizeOf(body) * 1e-7 + 1e-9;
    const ends = body.faces.filter((f) => f.geomType === "PLANE");
    const holes: Wire[][] = ends.map(() => []);
    const sides: Face[] = [];
    for (const t of tubes) {
      let found = 0;
      for (const g of t.faces) {
        if (g.geomType === "PLANE") {
          const pg = planeOf(g);
          const k = ends.findIndex((F) => {
            const pf = planeOf(F);
            return Math.abs(dot(pf.normal, pg.normal)) > 1 - 1e-9 && Math.abs(dot(sub(pg.origin, pf.origin), pf.normal)) < tol && measureArea(g) < measureArea(F);
          });
          if (k >= 0) {
            holes[k].push(g.clone().outerWire());
            found++;
            continue;
          }
        }
        sides.push(cast(g.wrapped.Reversed()) as Face);
      }
      if (found !== 2) return null;
    }
    const faces = body.faces.map((f) => {
      const k = ends.findIndex((F) => F.isSame(f));
      if (k < 0 || !holes[k].length) return f;
      // (The holes' ends face the same way as the outline's: their outlines run its way round, so set as holes, turned.)
      const mk = new oc.BRepBuilderAPI_MakeFace(f.clone().outerWire().wrapped, true);
      const fix = new oc.ShapeFix_Face();
      try {
        for (const w of [...f.clone().innerWires(), ...holes[k]]) mk.Add(w.wrapped);
        fix.Init(mk.Face());
        fix.Perform(new oc.Message_ProgressRange());
        fix.FixOrientation();
        return cast(fix.Face()) as Face;
      } finally {
        fix.delete();
        mk.delete();
      }
    });
    const out = makeSolid([...faces, ...sides]) as unknown as Shape3D;
    const want = Math.abs(volumeOf(body)) - tubes.reduce((sum, t) => sum + Math.abs(volumeOf(t)), 0);
    const ok = want > 0 && shapeValid(out) && subShapes(out, "SOLID").length === 1 && !openEdges(out).length && Math.abs(Math.abs(volumeOf(out)) - want) <= want * 1e-5;
    return ok ? out : null;
  } catch (err) {
    if (isFault(err)) throw err;
    return null;
  }
}

/**
 * A body with tubes closed on themselves inside it, touching nothing (a profile's holes swept round a closed path):
 * one solid of the body's skin and each tube's skin as its hollows. Cut out, a square ring with a round hole twisted
 * round a circle took 20 s and came out with nothing left. Null: not that (a piece more than one, or the volumes do
 * not add up).
 */
function voided(body: Shape3D, tubes: Shape3D[]): Shape3D | null {
  const oc = getOC();
  const gc: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(x: T): T => (gc.push(x), x);
  try {
    const skins = [body, ...tubes].map((b) => (subShapes(b, "SOLID").length === 1 ? subShapes(b, "SHELL") : []));
    if (skins.some((sh) => sh.length !== 1)) return null;
    const ms = keep(new oc.BRepBuilderAPI_MakeSolid());
    skins.forEach(([sh], i) => ms.Add(oc.TopoDS.Shell(i ? sh.Reversed() : sh)));
    const fix = keep(new oc.ShapeFix_Solid());
    fix.Init(ms.Solid());
    fix.Perform(keep(new oc.Message_ProgressRange()));
    const out = cast(fix.Solid()) as Shape3D;
    const want = Math.abs(volumeOf(body)) - tubes.reduce((sum, t) => sum + Math.abs(volumeOf(t)), 0);
    const ok = want > 0 && shapeValid(out) && subShapes(out, "SOLID").length === 1 && Math.abs(volumeOf(out) - want) <= want * 1e-4;
    return ok ? out : null;
  } catch (err) {
    if (isFault(err)) throw err;
    return null;
  } finally {
    for (const x of gc.reverse()) x.delete();
  }
}

function pathWire(path: PathRef, ctx: Ctx): Wire {
  if (path.kind === "sketch") {
    const sketch = ctx.sketches.get(path.sketch);
    if (!sketch) throw new Error("The path sketch was deleted");
    return entitiesWire(sketch.entities, path.entities, sketch.plane);
  }
  const edges: Edge[] = path.edges.map((r) => resolveEdge(need(ctx.bodies, r.body), r));
  // (In the order they run, whatever order they were tapped in: out of order, the path started part way round a
  // loop and the sweep was refused, or a curve was left out of it without a word.)
  return pathOf(endToEnd(edges));
}

/** The smallest radius any curve of the wire bends with (its corners between curves don't count; a straight wire: Infinity). */
function tightestBend(w: Wire): number {
  let least = Infinity;
  for (const e of w.edges) {
    if (e.geomType === "LINE") continue;
    const n = 240;
    const p: Vec3[] = [];
    for (let i = 0; i <= n; i++) p.push(e.pointAt(i / n).toTuple() as Vec3);
    for (let i = 1; i < n; i++) {
      const ab = dist(p[i - 1], p[i]);
      const bc = dist(p[i], p[i + 1]);
      const ac = dist(p[i - 1], p[i + 1]);
      const s = (ab + bc + ac) / 2;
      const area = Math.sqrt(Math.max(0, s * (s - ab) * (s - bc) * (s - ac)));
      if (area > 1e-14 * ab * bc) least = Math.min(least, (ab * bc * ac) / (4 * area));
    }
  }
  return least;
}

/** A wire's points in order along it, close together (curves sampled finely). */
function wirePoints(w: Wire): Vec3[] {
  const pts: Vec3[] = [];
  for (const e of w.edges) {
    const n = e.geomType === "LINE" ? 1 : 200;
    let seg: Vec3[] = [];
    for (let i = 0; i <= n; i++) seg.push(e.pointAt(i / n).toTuple() as Vec3);
    // Edges run end to end, each its own way round.
    if (pts.length && dist(seg[seg.length - 1], pts[pts.length - 1]) < dist(seg[0], pts[pts.length - 1])) seg = seg.reverse();
    if (pts.length === 0 && w.edges.length > 1) {
      const next = w.edges[1];
      const ends = [next.pointAt(0).toTuple() as Vec3, next.pointAt(1).toTuple() as Vec3];
      const near = (p: Vec3) => Math.min(...ends.map((q) => dist(p, q)));
      if (near(seg[0]) < near(seg[seg.length - 1])) seg = seg.reverse();
    }
    pts.push(...(pts.length ? seg.slice(1) : seg));
  }
  return pts;
}

/**
 * Face F of `body` is the end of a sweep (square to its path's end, the path
 * ending on it): cut `by` off along the path, so the tube is that much
 * shorter and its new end is square to the path where it now ends. A disc
 * wider than the end is swept along that last piece of the path (starting a
 * little past the end) and cut away. Null when F isn't a sweep's end.
 */
function trimSweepEnd(body: Shape3D, F: Face, by: number, ctx: Ctx): Shape3D | null {
  if (F.geomType !== "PLANE" || !ctx.sweeps.size) return null;
  const { origin, normal } = planeOf(F);
  const bb = F.boundingBox;
  const size = Math.hypot(bb.width, bb.height, bb.depth);
  const c = F.center.toTuple() as Vec3;
  for (const spine of ctx.sweeps.values()) {
    const all = wirePoints(spine);
    // Every place the path passes through F's plane heading out through F
    // (the end itself, or where an earlier push left it): the one at F. On an
    // S-bend the plane cuts the path elsewhere too.
    const side = (p: Vec3) => dot(sub(p, origin), normal);
    const tolPlane = size * 0.05 + 1e-6;
    let best: { pts: Vec3[]; out: Vec3; d: number } | null = null;
    for (const way of [all, [...all].reverse()]) {
      for (let k = 0; k < way.length - 1; k++) {
        const a0 = side(way[k]);
        const a1 = side(way[k + 1]);
        if (!(a0 >= -tolPlane && a1 < a0 && a1 <= tolPlane)) continue;
        const out = norm(sub(way[k], way[k + 1]));
        if (Math.abs(dot(out, normal)) < 0.98) continue;
        // (The sweep turns its profile square to the path: a profile drawn a
        // little off square ends on a plane a hair off the path's end.)
        const t0 = a0 <= tolPlane && k === 0 ? 0 : Math.min(1, Math.max(0, a0 / (a0 - a1)));
        const q = add(way[k], scale(sub(way[k + 1], way[k]), t0));
        const d = dist(q, c);
        if (d <= size && (!best || d < best.d)) best = { pts: [q, ...way.slice(k + 1)], out, d };
      }
    }
    if (best) {
      const { pts, out } = best;
      const p0 = pts[0];
      // The piece of path to take off: from the end, `by` along it.
      const piece: Vec3[] = [p0];
      let run = 0;
      let i = 1;
      for (; i < pts.length; i++) {
        const step = dist(pts[i - 1], pts[i]);
        if (run + step >= by) {
          const t = (by - run) / step;
          piece.push(add(pts[i - 1], scale(sub(pts[i], pts[i - 1]), t)));
          run = by;
          break;
        }
        run += step;
        piece.push(pts[i]);
      }
      if (run < by - 1e-9 || i >= pts.length - 1) throw new Error("That's as long as the sweep's whole path or more - it would remove it");
      // Straight line pieces stay a line; a curve is fitted through its points.
      const straight = piece.every((p) => len(sub(sub(p, p0), scale(norm(sub(piece[piece.length - 1], p0)), dot(sub(p, p0), norm(sub(piece[piece.length - 1], p0)))))) < size * 1e-6);
      const lead = size * 0.05 + 1e-3;
      const start = add(p0, scale(out, lead));
      const curve = straight || piece.length < 4 ? makeLine(p0, piece[piece.length - 1]) : makeBSplineApproximation(piece, { tolerance: size * 1e-4 + 1e-6, degMax: 5, degMin: 2 });
      const path = assembleWire([makeLine(start, p0), curve]);
      let reach0 = 0;
      for (const e of F.edges) for (let j = 0; j <= 16; j++) reach0 = Math.max(reach0, dist(e.pointAt(j / 16).toTuple() as Vec3, p0));
      const r = reach0 * 1.1 + size * 0.02;
      const disc = assembleWire([makeCircle(r, start, scale(out, -1))]);
      const cutter = genericSweep(disc, path, { frenet: false, transitionMode: "round" }) as Shape3D;
      const result = fuzzyBoolean("cut", body, cutter);
      if (isEmpty(result)) throw new Error("That would remove the whole sweep");
      return result;
    }
  }
  return null;
}

function resolveAxis(a: AxisRef, ctx: Ctx): { origin: Vec3; dir: Vec3 } {
  const ax = axisOf(a, ctx);
  // (An axis with no length - a line drawn as a dot: the kernel turning round it never comes back.)
  if (!(len(ax.dir) > 0.5) || ax.dir.some((v) => !Number.isFinite(v)) || ax.origin.some((v) => !Number.isFinite(v))) throw new Error("The axis has no direction: pick a line or an axis that has some length");
  return ax;
}

function axisOf(a: AxisRef, ctx: Ctx): { origin: Vec3; dir: Vec3 } {
  if (a.ref?.kind === "sketchLine") {
    const s = ctx.sketches.get(a.ref.sketch);
    const e = s?.entities.find((x) => x.id === (a.ref as { entity: string }).entity);
    if (s && e?.kind === "line") {
      const p = toWorld(s.plane, e.a);
      return { origin: p, dir: norm(sub(toWorld(s.plane, e.b), p)) };
    }
    // (The line deleted: the axis as it was last saved, quietly. Said now.)
    editNotes.push("The sketch line used as its axis is gone, so the axis where that line last was is used - pick an axis again to change it.");
  }
  if (a.ref?.kind === "axis") {
    const ax = ctx.axes.get(a.ref.feature);
    if (ax) return { origin: ax.plane.origin, dir: ax.plane.normal };
    // (The construction axis switched off or deleted: the axis where it was when picked, quietly - moved since, the
    // body jumped back there with no word. Said now.)
    editNotes.push(switchedOff.has(a.ref.feature) ? "The axis it turns round is switched off, so that axis where it was when picked is used - switch it back on, or pick another axis." : "The axis it turns round is gone, so that axis where it was when picked is used - pick an axis again to change it.");
  }
  return { origin: a.origin, dir: norm(a.dir) };
}

/** Put a new solid into the model: new body, or join/cut a target. */
/** A join that only touches along an edge. */
const TURNS_OVERLAP = "Its turns run into each other: the Travel per turn is less than the shape is tall along the axis - make the Travel longer or the shape smaller.";
const SUBTRACT_MISSED = "Nothing was cut: the bodies subtracted only touch this one, or are apart from it - move them so they overlap it.";
const APART_JOIN = "This doesn't touch the body, so it was added as a piece standing apart from it - start it on or inside the body to join them.";
const PINCHED = "This only touches the body along an edge, so the two hang together by nothing - let them overlap a little (start it inside the body).";
/** A cut whose side just touches the body's side: the body is left joined along a line, by nothing. */
const PINCHED_CUT = "This cut only just reaches the body's side: the body is left joined along a line there, held by nothing - make the cut go past that side, or stop short of it.";

/** A cut that took nothing away: said (a pocket drawn on the wrong side did nothing, without a word). */
/** Auto, drawn inside a body and reaching out of it: cut, not added. */
export const AUTO_CUT_INSIDE = "Auto cut this out of the body it starts inside - what reaches past that body isn't added. To add it (a branch, a boss), pick Add.";
const MISSED_CUT = "This cut doesn't reach the body, so nothing was cut - check which way it goes (Flip), or make it longer.";
// (A body cut away whole vanished, and nothing said why.)
const WHOLE_CUT = "This cut takes in the whole body, so nothing of it is left - make the cut smaller, or check what it goes through.";
const TARGET_GONE = "The body it was made for is gone (a later step used it up), so it went on the body it meets instead.";
const TARGET_OFF = "The body it was made for is switched off (the step that made it), so it went on the body it meets instead.";

/**
 * The solids of a new body that stand apart, each by itself, in the order of the shapes they were made from
 * (`from`: a point inside each shape's own solid): the first shape's is the body, the rest are bodies of their own.
 * Shapes that touch or overlap are one solid, and so one body.
 */
function apartSolids(solid: Shape3D, from: Vec3[]): Shape3D[] {
  const pieces = subShapes(solid, "SOLID").map((x) => cast(x) as Shape3D);
  if (pieces.length < 2) return [solid];
  const rank = pieces.map((p) => {
    const i = insideOf(p, from).indexOf(true);
    return i < 0 ? from.length : i;
  });
  return pieces.map((p, i) => ({ p, r: rank[i], i })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.p);
}

function combine(id: string, mode: string, target: string | undefined, solid: Shape3D, negative: boolean, ctx: Ctx, apart?: Vec3[]): void {
  // (A mode that isn't one - a damaged file: the body was left as it was, and nothing said so.)
  if (typeof mode === "string" && !["auto", "new", "join", "cut", "intersect"].includes(mode)) throw new Error(DAMAGED_TEXT);
  const m = mode === "auto" ? (target ? (negative ? "cut" : "join") : "new") : mode;
  // The body it was made for is gone - used up by a step after the sketch was drawn on it (a Subtract), or never
  // made: it acts on what it runs into, as when none is named, and says so. (It was refused - "A body it uses no
  // longer exists" - with the body it stands on right there: an Add of rings onto a bracelet's bar.)
  if (target && !ctx.bodies.has(target) && m !== "new") {
    editNotes.push(madeOff(target) ? TARGET_OFF : TARGET_GONE);
    target = undefined;
  }
  // Add or Cut picked, with no body named (drawn on the floor, not on a face):
  // it acts on what it runs into - Add on the body it touches, Cut on every
  // body it overlaps. (It used to make a separate body: a nave "added" to its
  // tower stood beside it as Body 2.)
  if (!target && m === "cut") {
    const hits = overlapping(solid, ctx);
    if (!hits.length) editNotes.push(MISSED_CUT);
    for (const hit of hits) {
      const t = ctx.bodies.get(hit)!;
      const out = checkedBoolean("cut", t, solid);
      if (isEmpty(out)) editNotes.push(WHOLE_CUT);
      if (isEmpty(out)) ctx.bodies.delete(hit);
      else ctx.bodies.set(hit, out);
      ctx.freeforms.delete(hit);
    }
    return;
  }
  // Intersect: only what's in both stays - of the body named, or (none named) of every body it overlaps.
  if (m === "intersect") {
    const hits = target ? [target] : overlapping(solid, ctx);
    if (!hits.length) throw new Error("It overlaps no body - Intersect keeps only what's in both");
    for (const hit of hits) {
      const out = fuzzyBoolean("common", need(ctx.bodies, hit), solid);
      // (The body named and nothing in both: the body was taken away, and nothing said why.)
      if (isEmpty(out) && target) throw new Error("It overlaps no body - Intersect keeps only what's in both");
      if (isEmpty(out)) ctx.bodies.delete(hit);
      else ctx.bodies.set(hit, out);
      ctx.freeforms.delete(hit);
    }
    return;
  }
  if (!target && m === "join") target = touching(solid, ctx)[0];
  if (m === "new" || !target) {
    // (Shapes that stand apart: a body each. They were one body in pieces, to be split apart by hand.)
    const pieces = apart ? apartSolids(solid, apart) : [solid];
    ctx.bodies.set(id, pieces[0]);
    pieces.slice(1).forEach((p, k) => ctx.bodies.set(`${id}:${k + 2}`, p));
    return;
  }
  const t = need(ctx.bodies, target);
  const result = m === "join" ? checkedBoolean("fuse", t, solid) : m === "cut" ? checkedBoolean("cut", t, solid) : t;
  // Joined, but only touching along an edge (a back stood on the base's
  // edge): one body by name, two pieces held by nothing. Said, not refused.
  if (m === "join" && pinchedEdges(result) > pinchedEdges(t) + pinchedEdges(solid)) editNotes.push(PINCHED);
  // Joined, but apart from the body (drawn beside its face, not on it): one body by name, a piece standing on its own.
  else if (m === "join" && subShapes(result, "SOLID").length > subShapes(t, "SOLID").length) editNotes.push(APART_JOIN);
  if (m === "cut" && !isEmpty(result) && pinchedEdges(result) > pinchedEdges(t)) editNotes.push(PINCHED_CUT);
  // (Measured to a thousandth first: further apart than that, something was cut - and the exact measure isn't asked for.)
  if (m === "cut" && !isEmpty(result) && Math.abs(quickVolume(result) - quickVolume(t)) <= Math.abs(quickVolume(t)) * 0.01 && Math.abs(volumeOf(result) - volumeOf(t)) <= Math.abs(volumeOf(t)) * 1e-9) editNotes.push(MISSED_CUT);
  if (m === "cut" && isEmpty(result)) editNotes.push(WHOLE_CUT);
  if (isEmpty(result)) ctx.bodies.delete(target);
  else ctx.bodies.set(target, result);
}

/**
 * A join or a cut held to a volume it can have. OpenCascade can get a boolean
 * wrong without saying so (a thread only just overlapping the core it's
 * joined to): its volume then can't be right - the plain way is tried, and
 * if that's wrong too, said. (Every cut and join of a new solid goes through
 * here: one aimed at a body, and one that takes whatever it runs into.)
 */
function checkedBoolean(op: "fuse" | "cut", t: Shape3D, solid: Shape3D): Shape3D {
  const result = fuzzyBoolean(op, t, solid);
  if (booleanVolumeOk(op, t, solid, result)) return result;
  const plain = op === "fuse" ? t.fuse(solid) : t.cut(solid);
  if (!booleanVolumeOk(op, t, solid, plain)) throw new Error(op === "fuse" ? "Joining these didn't work out - the shapes only just overlap here: let them overlap more" : "This cut didn't work out - the shapes only just overlap here: let them overlap more, or less");
  return plain;
}

/**
 * The Subtract tool's cut: every tool at once - joined, then one tolerant cut
 * checked by its volume. Cut one by one, eight vents round a lamp shade left
 * it with no solid after the sixth, and the message blamed an "open surface".
 */
function cutAway(target: Shape3D, tools: Shape3D[]): Shape3D {
  const solidsIn = (x: Shape3D) => distinctCount(x.wrapped, "SOLID");
  const all = fuseAll(tools);
  let out = fuzzyBoolean("cut", target, all);
  if (!solidsIn(out) || !booleanVolumeOk("cut", target, all, out)) {
    const plain = target.cut(all);
    if (solidsIn(plain) && booleanVolumeOk("cut", target, all, plain)) out = plain;
    else if (isEmpty(out) && isEmpty(plain)) throw new Error("The result is empty");
    else throw new Error("Subtracting these didn't work out - the geometry engine lost the shape. Try the tools one or two at a time");
  }
  // The tolerant cut can leave faces that don't meet up where the plain one
  // is clean (a direction switch's slot through the housing's shelled top).
  else if (!shapeValid(out) && shapeValid(target)) {
    try {
      const plain = target.cut(all);
      if (solidsIn(plain) && shapeValid(plain) && booleanVolumeOk("cut", target, all, plain)) out = plain;
    } catch {
      // No plain cut either (it can come back empty): the tolerant one goes on to be checked.
    }
  }
  return out;
}

/**
 * A shape's (signed) volume, worked out once per shape: a cut asks for its
 * body's, its tool's and its result's in several checks, and again for the
 * same body on every move of a drag - slow on a freeform's curved faces.
 * (A shape turned right way out in place is measured again, not looked up.)
 */
const volumes = new WeakMap<Shape3D, number>();
function volumeOf(s: Shape3D): number {
  let v = volumes.get(s);
  if (v === undefined) {
    v = measureVolume(s);
    volumes.set(s, v);
  }
  return v;
}

/**
 * Can this be the volume of a ∪ b (or a − b)? A union is at least the bigger
 * of the two and at most both together; a cut is at most a and at least a − b.
 */
function booleanVolumeOk(op: "fuse" | "cut", a: Shape3D, b: Shape3D, r: Shape3D): boolean {
  try {
    // Measured to a thousandth first: clear of the limits by more than that can be out, it fits - and the measure
    // to a millionth (seconds, on curved bodies) is not asked for.
    {
      const near = (s: Shape3D) => volumes.get(s) ?? quickVolume(s);
      const [qa, qb, q] = [Math.abs(near(a)), Math.abs(near(b)), isEmpty(r) ? 0 : near(r)];
      const tol = Math.min(qa, qb) * 0.6 - (qa + qb + Math.abs(q)) * 0.005;
      if (tol > 0 && Number.isFinite(q) && q >= -tol && (op === "fuse" ? q >= Math.max(qa, qb) - tol && q <= qa + qb + tol : q <= qa + tol && q >= qa - qb - tol)) return true;
    }
    const va = Math.abs(volumeOf(a));
    const vb = Math.abs(volumeOf(b));
    const v = isEmpty(r) ? 0 : volumeOf(r);
    // A big many-faced body measures a little differently once a join splits
    // its faces (a jet engine's casing: 2 to 75 mm³ in 1.9 litres) - more than
    // the name raised on its pylon (158 mm³) could stand under a closer check.
    // A boolean gone wrong is off by about the smaller shape, or more.
    const fits = (va: number, vb: number, v: number) => {
      const tol = (va + vb) * 1e-5 + Math.min(va, vb) * 0.6 + 1e-9;
      if (!Number.isFinite(v) || v < -tol) return false;
      return op === "fuse" ? v >= Math.max(va, vb) - tol && v <= va + vb + tol : v <= va + tol && v >= va - vb - tol;
    };
    if (fits(va, vb, v)) return true;
    // The measured volume can be off by far more than a small tool on some
    // curved faces (a shelled loft: 455 mm³ either way on a drill's housing),
    // and differently once a cut splits a face near them - two terminal slots
    // (120 mm³) "took" 920. Counted from meshes, it's the true change - asked
    // only of a sound cut (a thread's failed joins, meshed, took 10 s each).
    if (op !== "cut" || isEmpty(r) || !shapeValid(r)) return false;
    const size = Math.max(sizeOf(a), sizeOf(b));
    return fits(Math.abs(meshVolume(a, size)), Math.abs(meshVolume(b, size)), meshVolume(r, size));
  } catch {
    return true; // can't tell: leave it to the usual checks
  }
}


/**
 * Flat pieces of one plane that meet, joined into one face each (pieces apart
 * stay apart): each lifted into a thin slab, the slabs joined, and the joined
 * slab's top brought back down (OpenCascade doesn't merge loose faces).
 */
function mergedFaces(faces: Face[], normal: Vec3): Face[] {
  if (faces.length < 2) return faces;
  try {
    const n = norm(normal);
    const h = Math.max(1e-3, Math.max(...faces.map((f) => sizeOf(f as unknown as Shape3D))) * 0.01);
    const slab = unify(fuseAll(faces.map((f) => basicFaceExtrusion(f, new Vector(scale(n, h))))));
    const top = slab.faces.filter((f) => f.geomType === "PLANE" && dot(norm(f.normalAt().toTuple() as Vec3), n) > 0.9999);
    const level = Math.max(...top.map((f) => dot(f.center.toTuple() as Vec3, n)));
    const out = top.filter((f) => Math.abs(dot(f.center.toTuple() as Vec3, n) - level) < h * 0.01).map((f) => f.translate(scale(n, -h)) as Face);
    return out.length ? out : faces;
  } catch {
    return faces;
  }
}

/**
 * A boolean that treats surfaces within a small tolerance as the same (OCCT's
 * fuzzy option): geometry built from a body's own edges lines up with it.
 */
function fuzzyBoolean(op: "cut" | "fuse" | "common", a: Shape3D, b: Shape3D): Shape3D {
  const oc = getOC();
  const tol = Math.max(1e-7, sizeOf(a) * 1e-6);
  const algo = op === "cut" ? new oc.BRepAlgoAPI_Cut() : op === "fuse" ? new oc.BRepAlgoAPI_Fuse() : new oc.BRepAlgoAPI_Common();
  const args = new oc.NCollection_List_TopoDS_Shape();
  const tools = new oc.NCollection_List_TopoDS_Shape();
  const progress = new oc.Message_ProgressRange();
  try {
    args.Append(a.wrapped);
    tools.Append(b.wrapped);
    algo.SetArguments(args);
    algo.SetTools(tools);
    algo.SetFuzzyValue(tol);
    // (Never adjusting a or b: they're earlier steps' results.)
    algo.SetNonDestructive(true);
    algo.Build(progress);
    if (!algo.IsDone()) throw new Error("boolean failed");
    // (The kernel's handle to what it made is deleted once the body has its own.)
    const made = algo.Shape();
    let out: Shape3D;
    try {
      out = cast(withoutInternals(made)) as Shape3D;
    } finally {
      made.delete();
    }
    // Fuse and cut keep their faces tidy like the usual booleans do.
    return op === "common" ? out : (unify(out, Math.max(sizeOf(a), sizeOf(b))) as Shape3D);
  } catch (err) {
    // (The engine itself breaking down is not a boolean to try another way.)
    if (isFault(err)) throw err;
    try {
      return op === "cut" ? a.cut(b) : op === "fuse" ? a.fuse(b) : a.intersect(b);
    } catch {
      // Neither way gave a shape (OpenCascade's "shape is null"): say so plainly.
      throw new Error("The geometry engine couldn't work this out where these meet - try moving one a little");
    }
  } finally {
    algo.delete();
    args.delete();
    tools.delete();
    progress.delete();
  }
}

/** Is the face flat (every point on one plane, every normal the same)? */
function isFlat(face: Face, tol: number): boolean {
  try {
    const mid = surfaceAt(face, 0.5, 0.5);
    const n0 = norm(mid.n);
    const o = mid.p;
    for (let i = 0; i <= 4; i++)
      for (let j = 0; j <= 4; j++) {
        const { p, n } = surfaceAt(face, i / 4, j / 4);
        if (Math.abs(dot(sub(p, o), n0)) > tol) return false;
        if (len(cross(norm(n), n0)) > 1e-7) return false;
      }
    return true;
  } catch {
    return false;
  }
}

/** The cylinder a face lies on (its axis and radius), if it's one: every normal square to one direction, meeting one line. */
function cylinderFit(face: Face, tol: number): { c: Vec3; a: Vec3; r: number } | null {
  const P: Vec3[] = [];
  const N: Vec3[] = [];
  for (let i = 0; i <= 4; i++)
    for (let j = 0; j <= 4; j++) {
      const { p, n } = surfaceAt(face, i / 4, j / 4);
      P.push(p);
      N.push(norm(n));
    }
  // The axis: square to the two normals furthest apart.
  let best = 0;
  let a: Vec3 = [0, 0, 0];
  for (let k = 1; k < N.length; k++) {
    const c = cross(N[0], N[k]);
    if (len(c) > best) [best, a] = [len(c), c];
  }
  if (best < 1e-3) return null;
  a = norm(a);
  if (N.some((n) => Math.abs(dot(n, a)) > 1e-7)) return null;
  // Where the normals at 0 and the furthest one meet (seen along the axis): the centre.
  const k = N.findIndex((n) => len(cross(N[0], n)) === best);
  const flat = (p: Vec3) => sub(p, scale(a, dot(p, a)));
  const [p0, pk, n0, nk] = [flat(P[0]), flat(P[k]), flat(N[0]), flat(N[k])];
  // p0 + t n0 = pk + s nk: solved in the plane square to the axis.
  const w = sub(pk, p0);
  const den = dot(cross(n0, nk), a);
  if (Math.abs(den) < 1e-9) return null;
  const t = dot(cross(w, nk), a) / den;
  const c = add(p0, scale(n0, t));
  const r = Math.abs(t);
  if (P.some((p) => Math.abs(len(sub(flat(p), c)) - r) > tol * 10)) return null;
  return { c, a, r };
}

/** The face rebuilt on a true cylinder, within its own edges (null if that doesn't work out). */
function asCylinder(face: Face, cyl: { c: Vec3; a: Vec3; r: number }, size: number): Face | null {
  const oc = getOC();
  const L = size * 4 + cyl.r;
  const solid = makeCylinder(cyl.r, 2 * L, sub(cyl.c, scale(cyl.a, L)), cyl.a);
  const side = solid.faces.find((g) => g.geomType === "CYLINDRE");
  if (!side) return null;
  const surface = oc.BRep_Tool.Surface(side.wrapped);
  const wires = [face.clone().outerWire(), ...face.clone().innerWires()];
  const maker = new oc.BRepBuilderAPI_MakeFace(surface, wires[0].wrapped, true);
  try {
    for (const w of wires.slice(1)) maker.Add(w.wrapped);
    if (!maker.IsDone()) return null;
    const fix = new oc.ShapeFix_Face(maker.Face());
    try {
      fix.Perform();
      fix.FixOrientation();
      const out = cast(fix.Face()) as Face;
      return out.geomType === "CYLINDRE" && Math.abs(measureArea(out) - measureArea(face)) < Math.max(1e-9, measureArea(face) * 1e-5) ? out : null;
    } finally {
      fix.delete();
    }
  } finally {
    maker.delete();
  }
}

/** A flat face rebuilt without its seam (see flatFaces): its other edges in loops, the biggest one outside. Null if they don't close up or it isn't the same face. */
function seamlessFace(f: Face, seam: Edge[], tol: number): Face | null {
  const left = f.edges.filter((e) => !seam.some((x) => x.isSame(e)));
  const pt = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
  const loops: Wire[] = [];
  while (left.length) {
    const run = [left.shift()!];
    const start = pt(run[0].startPoint);
    let end = pt(run[0].endPoint);
    while (dist(start, end) > tol * 100) {
      const k = left.findIndex((e) => dist(pt(e.startPoint), end) <= tol * 100 || dist(pt(e.endPoint), end) <= tol * 100);
      if (k < 0) return null;
      const [e] = left.splice(k, 1);
      end = dist(pt(e.startPoint), end) <= tol * 100 ? pt(e.endPoint) : pt(e.startPoint);
      run.push(e);
    }
    loops.push(assembleWire(run));
  }
  if (!loops.length) return null;
  const across = (w: Wire) => len(sub(...(w.boundingBox.bounds as [Vec3, Vec3])));
  loops.sort((a, b) => across(b) - across(a));
  const out = makeFace(loops[0], loops.slice(1));
  return Math.abs(measureArea(out) - measureArea(f)) <= Math.max(1e-9, measureArea(f) * 1e-6) ? out : null;
}

/**
 * Faces that are flat but not stored as planes - a straight side swept round
 * an arc is a "surface of revolution" - made planes: they merge with the flat
 * faces either side, and Move / Scale / Replace Face can tilt and trim them
 * (a lever's tip couldn't be narrowed, its bottom couldn't be brought down:
 * "the neighbouring faces don't enclose it"). The shape stays as it was if
 * anything doesn't come out exactly the same.
 */
function flatFaces(s: Shape3D): Shape3D {
  const size = sizeOf(s);
  const tol = size * 1e-7 + 1e-9;
  let changed = false;
  const faces = s.faces.map((f) => {
    if (f.geomType === "PLANE" || f.geomType === "CYLINDRE") return f;
    try {
      if (isFlat(f, tol)) {
        // A flat face that runs round to meet itself (the top of a square swept round a closed path) has its seam, a
        // line across it, twice in its outline. Made flat with that line still in, the line had a face on one side
        // only: the ring was refused as torn open. Made from the curves round it alone.
        const oc = getOC();
        const seam = f.edges.filter((e) => oc.BRep_Tool.IsClosed(e.wrapped, f.wrapped));
        // (outerWire uses up the face it is asked of.)
        const flat = seam.length ? seamlessFace(f, seam, tol) : makeFace(f.clone().outerWire(), f.clone().innerWires());
        if (!flat || flat.geomType !== "PLANE") return f;
        changed = true;
        return flat;
      }
      // A straight line swept round an arc, along its axis: a cylinder.
      const cyl = cylinderFit(f, tol);
      if (!cyl) return f;
      const round = asCylinder(f, cyl, size);
      if (!round) return f;
      changed = true;
      return round;
    } catch {
      return f;
    }
  });
  if (!changed) return s;
  try {
    const solid = makeSolid(faces) as unknown as Shape3D;
    const v = Math.abs(volumeOf(s));
    if (!shapeValid(solid) || Math.abs(Math.abs(volumeOf(solid)) - v) > Math.max(1e-9, v * 1e-6) || openEdges(solid).length > openEdges(s).length) return s;
    return unify(solid, size) as Shape3D;
  } catch {
    return s;
  }
}

/** Bodies (other than `skip`) that `solid` really overlaps (not just touches). */
function overlapping(solid: Shape3D, ctx: Ctx, skip?: string): string[] {
  // (Quick boxes, never smaller than the bodies: two that are apart can't overlap. And volumes to a thousandth:
  // is what they share more than a millionth of the smaller? Exact, both took seconds on curved bodies.)
  const sb = looseBox(solid);
  const about = (s: Shape3D) => volumes.get(s) ?? quickVolume(s);
  const vs = Math.abs(about(solid));
  const out: string[] = [];
  for (const [id, body] of ctx.bodies) {
    if (id === skip) continue;
    const bb = looseBox(body);
    const apart = [0, 1, 2].some((k) => bb[1][k] < sb[0][k] || bb[0][k] > sb[1][k]);
    if (apart) continue;
    try {
      // Tolerant: a wall drawn from the body's own edge (projected, offset…) sits a hair
      // off the body's surface, and an exact boolean then finds no overlap at all.
      const common = fuzzyBoolean("common", body, solid);
      if (!isEmpty(common) && Math.abs(quickVolume(common)) > Math.max(1e-9, Math.min(vs, Math.abs(about(body))) * 1e-6)) out.push(id);
    } catch {
      // can't tell: leave it alone
    }
  }
  return out;
}

/** Bodies the solid overlaps or touches, the most overlapped first. */
function touching(solid: Shape3D, ctx: Ctx): string[] {
  const over = overlapping(solid, ctx);
  const sb = looseBox(solid);
  const size = Math.max(1e-9, ...[0, 1, 2].map((k) => sb[1][k] - sb[0][k]));
  const tol = size * 1e-6 + 1e-7;
  const near: string[] = [];
  for (const [id, body] of ctx.bodies) {
    if (over.includes(id)) continue;
    const bb = looseBox(body);
    const apart = [0, 1, 2].some((k) => bb[1][k] < sb[0][k] - tol || bb[0][k] > sb[1][k] + tol);
    if (apart) continue;
    try {
      if (distanceBetween(body, solid) <= tol) near.push(id);
    } catch {
      // can't tell: not counted
    }
  }
  return [...over, ...near];
}

function fuseAll(parts: Shape3D[]): Shape3D {
  if (!parts.length) throw new Error("Nothing to build");
  // In pairs, then pairs of those…: each fuse joins two pieces of about the
  // same size. One by one onto a growing result, the scale of a ruler (170
  // ticks and digits) took over a minute; this way a few seconds.
  let level = parts;
  while (level.length > 1) {
    const next: Shape3D[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? level[i].fuse(level[i + 1]) : level[i]);
    level = next;
  }
  return level[0];
}

/**
 * A pattern of a hole: the hole's round wall as a plug - as long as the wall, a hair longer at an end that is open
 * - cut out of the body again at each place of the pattern. (A pattern started from a hole's wall copied the whole
 * body: there was no way to repeat a hole.)
 */
/**
 * The whole of a hole, from one of its round walls: that wall and the walls, cones (a countersink) and flat rings
 * (a counterbore's floor) on its axis joined to it, spun round the axis. (The wall alone was copied before: a
 * counterbored hole's copy was its narrow bore, short of the top face.) An end with nothing past it (the mouth, the
 * far side of a hole right through): a hair past it, so the cut comes out clean; an end with the body past it (a
 * blind hole's bottom): exactly there.
 */
function holePlug(body: Shape3D, face: Face, c: Vec3, a: Vec3, r0: number): Shape3D {
  const at = (p: Vec3) => {
    const rel = sub(p, c);
    const t = dot(rel, a);
    return { t, r: len(sub(rel, scale(a, t))) };
  };
  const onAxis = (p: Vec3) => at(p).r < Math.max(1e-6, r0 * 1e-5);
  const coaxial = (g: Face): boolean => {
    if (g.geomType === "CYLINDRE") {
      const q = cylinderOf(g);
      return !!q && q.s < 0 && len(cross(norm(q.a), a)) < 1e-6 && onAxis(q.c);
    }
    if (g.geomType === "CONE") {
      const q = coneOf(g);
      return !!q && len(cross(q.a, a)) < 1e-6 && onAxis(q.apex);
    }
    // A flat ring square to the axis, all its edges circles round it (a counterbore's floor - not the plate's top).
    if (g.geomType === "PLANE") {
      const n = norm(g.normalAt().toTuple() as Vec3);
      if (len(cross(n, a)) > 1e-6) return false;
      return g.edges.every((e) => e.geomType === "CIRCLE" && [0, 0.33, 0.66].every((k) => Math.abs(at(e.pointAt(k).toTuple() as Vec3).r - at(e.pointAt(0).toTuple() as Vec3).r) < 1e-6 * Math.max(1, r0)));
    }
    return false;
  };
  const all = body.faces;
  const got: Face[] = [face];
  for (let k = 0; k < got.length && got.length < 40; k++) {
    const es = got[k].edges;
    for (const g of all) if (!got.some((h) => h.isSame(g)) && g.edges.some((e) => es.some((x) => x.isSame(e))) && coaxial(g)) got.push(g);
  }
  // Each wall or cone a slice (t from, t to, the radius at each); the rings only join them.
  const slices: { t0: number; r0: number; t1: number; r1: number }[] = [];
  for (const g of got) {
    if (g.geomType === "PLANE") continue;
    const pts = g.edges.flatMap((e) => [0, 0.25, 0.5, 0.75, 1].map((k) => at(e.pointAt(k).toTuple() as Vec3)));
    const lo = pts.reduce((m, p) => (p.t < m.t ? p : m));
    const hi = pts.reduce((m, p) => (p.t > m.t ? p : m));
    if (hi.t - lo.t > 1e-9) slices.push({ t0: lo.t, r0: lo.r, t1: hi.t, r1: hi.r });
  }
  if (!slices.length) throw new Error("That hole has no depth to repeat");
  const tMin = Math.min(...slices.map((x) => x.t0));
  const tMax = Math.max(...slices.map((x) => x.t1));
  const hair = Math.max(1e-3, r0 * 0.02);
  const probe = Math.max(1e-4, Math.min(r0, tMax - tMin) * 0.01);
  const [past0, past1] = insideOf(body, [add(c, scale(a, tMin - probe)), add(c, scale(a, tMax + probe))]);
  // (A short round piece past a free end, its radius the end's: the slice itself moved out, a countersink's cone
  // came out less steep, and its copy took less.)
  for (const x of [...slices]) {
    if (!past0 && Math.abs(x.t0 - tMin) < 1e-9) slices.push({ t0: x.t0 - hair, r0: x.r0, t1: x.t0, r1: x.r0 });
    if (!past1 && Math.abs(x.t1 - tMax) < 1e-9) slices.push({ t0: x.t1, r0: x.r1, t1: x.t1 + hair, r1: x.r1 });
  }
  const side = norm(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const p = (t: number, r: number): Vec3 => add(add(c, scale(a, t)), scale(side, r));
  let plug: Shape3D | null = null;
  for (const x of slices) {
    const part = revolution(makePolygon([p(x.t0, 0), p(x.t0, x.r0), p(x.t1, x.r1), p(x.t1, 0)]), c, a, 360) as Shape3D;
    plug = plug ? (plug.fuse(part) as Shape3D) : part;
  }
  return plug!;
}

/** Each shell's body as it was before, by step: points on its faces, the way each faces there, each face's name. */
const shellSources = new Map<string, { p: Vec3; n: Vec3; name: string }[]>();
/** Points on each face of a body whose name is known (its step's and its own), and the way the face looks there. */
function wallSources(body: Shape3D): { p: Vec3; n: Vec3; name: string }[] {
  const steps = faceSteps(body);
  const origins = steps && faceOrigins(body);
  if (!steps || !origins) return [];
  const out: { p: Vec3; n: Vec3; name: string }[] = [];
  body.faces.forEach((face, i) => {
    if (origins[i] === undefined) return;
    const name = `wall:${capsLoose([`${steps[i]}|${origins[i]}`])[0]}`;
    for (const u of [0.1, 0.5, 0.9])
      for (const v of [0.1, 0.5, 0.9]) {
        try {
          const q = face.pointOnSurface(u, v);
          const nv = face.normalAt(q);
          out.push({ p: q.toTuple() as Vec3, n: norm(nv.toTuple() as Vec3), name });
          q.delete();
          nv.delete();
        } catch {
          // (A point that cannot be had: the others will do.)
        }
      }
  });
  return out;
}
/** Each round's or bevel's picked edges, by step: where each was, and the name its faces are given (see originsOf). */
const roundedEdges = new Map<string, { name: string; pts: Vec3[] }[]>();
/** Each hole pattern's copies, by step: where each one's axis runs (copy 1 first), to tell its faces apart by. */
const holeCopies = new Map<string, { p: Vec3; d: Vec3 | null }[]>();

function holePattern(f: Extract<Feature, { type: "transform" }>, ctx: Ctx): void {
  const op = f.op;
  if (op.kind !== "linear" && op.kind !== "circular") throw new Error("A hole is repeated with a pattern");
  const id = f.bodies[0];
  const body = need(ctx.bodies, id);
  const face = resolveFace(body, f.hole!);
  const cy = cylinderOf(face);
  if (!cy || cy.s >= 0) throw new Error("Pick the round wall of a hole to repeat the hole");
  patternCount(op.count);
  const a = norm(cy.a);
  const plug = holePlug(body, face, cy.c, a, cy.r);
  let step: (k: number) => Affine;
  if (op.kind === "linear") {
    if (Math.abs(op.spacing) < 1e-9 || len(op.dir) < 1e-12) throw new Error("The spacing is zero: the holes would all be in one place");
    step = (k) => affineFrom((p) => add(p, scale(norm(op.dir), op.spacing * k)));
  } else {
    if (Math.abs(op.angle) < 1e-9) throw new Error("The angle is zero: the holes would all be in one place");
    const ax = resolveAxis(op.axis, ctx);
    const full = Math.abs(Math.abs(op.angle) - 360) < 1e-6;
    const turn = op.angle / (full ? op.count : Math.max(1, op.count - 1));
    turnsApart(turn, op.count, "holes");
    step = (k) => affineFrom((p) => rotateAbout(p, ax.origin, ax.dir, turn * k));
  }
  let out = body;
  let missed = 0;
  const copies: { p: Vec3; d: Vec3 | null }[] = [];
  for (let k = 1; k < op.count; k++) {
    const m = step(k);
    copies.push({ p: applyAffine(m, cy.c), d: norm(sub(applyAffine(m, add(cy.c, a)), applyAffine(m, cy.c))) });
    const next = out.cut(shapeThrough(plug, step(k))) as Shape3D;
    if (isEmpty(next)) throw new Error("That pattern would cut the whole body away");
    // (A place off the body: nothing to cut there - said, and the others made.)
    if (Math.abs(quickVolume(next) - quickVolume(out)) <= Math.abs(quickVolume(out)) * 1e-9) missed++;
    out = next;
  }
  // (A count of 1: no copies, as said in its note - not "none on the body".)
  if (op.count > 1 && missed === op.count - 1) throw new Error("None of those holes is on the body - check the direction and the spacing");
  if (missed) editNotes.push(`${missed} of the ${op.count - 1} new holes ${missed === 1 ? "is" : "are"} off the body: nothing was cut there.`);
  const kept = guardEdit(body, out, true);
  if (!kept) throw new Error("That pattern would cut the whole body away");
  holeCopies.set(f.id, copies);
  ctx.bodies.set(id, kept);
  ctx.freeforms.delete(id);
}

/**
 * A mirror or a pattern of features: what each of the steps named added to the body is added again at each place,
 * and what it cut away is cut again - in the order the steps were made (a boss, then the hole in it).
 */
function featureRepeat(f: Extract<Feature, { type: "transform" }>, ctx: Ctx): void {
  const op = f.op;
  if (op.kind !== "mirror" && op.kind !== "linear" && op.kind !== "circular") throw new Error("A feature is repeated with Mirror or a pattern");
  const id = f.bodies[0];
  const body = need(ctx.bodies, id);
  const parts: { add?: Shape3D; cut?: Shape3D }[] = [];
  const tiny = Math.abs(quickVolume(body)) * 1e-9;
  // (Every step it repeats switched off: said so. It said the step was gone, or that it changed nothing.)
  const many = (f.steps?.length ?? 0) > 1;
  if (f.steps?.length && f.steps.every((s) => switchedOff.has(s))) throw new Error(`The step${many ? "s" : ""} it repeats ${many ? "are" : "is"} switched off - turn ${many ? "them" : "it"} back on in History`);
  for (const step of f.steps ?? []) {
    const did = ctx.made.get(step)?.find((x) => x.body === id);
    // (One of several that did nothing to this body - switched off, or on another body: the others are repeated.)
    if (!did && (f.steps?.length ?? 0) > 1) continue;
    if (!did) throw new Error("The step that made that feature is gone, or it did not change this body");
    const add = did.after.cut(did.before) as Shape3D;
    const cut = did.before.cut(did.after) as Shape3D;
    const part = { ...(!isEmpty(add) && quickVolume(add) > tiny ? { add } : {}), ...(!isEmpty(cut) && quickVolume(cut) > tiny ? { cut } : {}) };
    if (part.add || part.cut) parts.push(part);
  }
  if (!parts.length) throw new Error("That step changed nothing in the body that could be repeated");
  // The map to each copy's place.
  const maps: Affine[] = [];
  if (op.kind === "mirror") {
    const n = norm(op.plane.normal);
    maps.push(affineFrom((p) => sub(p, scale(n, 2 * dot(sub(p, op.plane.origin), n)))));
  } else if (op.kind === "linear") {
    patternCount(op.count);
    if (Math.abs(op.spacing) < 1e-9 || len(op.dir) < 1e-12) throw new Error("The spacing is zero: the copies would all sit in one place");
    for (let k = 1; k < op.count; k++) maps.push(affineFrom((p) => add(p, scale(norm(op.dir), op.spacing * k))));
  } else {
    patternCount(op.count);
    if (Math.abs(op.angle) < 1e-9) throw new Error("The angle is zero: the copies would all sit in one place");
    const ax = resolveAxis(op.axis, ctx);
    const full = Math.abs(Math.abs(op.angle) - 360) < 1e-6;
    const turn = op.angle / (full ? op.count : Math.max(1, op.count - 1));
    turnsApart(turn, op.count, "copies");
    for (let k = 1; k < op.count; k++) maps.push(affineFrom((p) => rotateAbout(p, ax.origin, ax.dir, turn * k)));
  }
  const places = maps.map((m) => (s: Shape3D) => shapeThrough(s, m));
  let out = body;
  let missed = 0;
  for (const place of places) {
    const was = out;
    for (const part of parts) {
      if (part.add) out = out.fuse(place(part.add)) as Shape3D;
      if (part.cut) out = out.cut(place(part.cut)) as Shape3D;
    }
    if (isEmpty(out)) throw new Error("That would cut the whole body away");
    if (Math.abs(quickVolume(out) - quickVolume(was)) <= Math.abs(quickVolume(was)) * 1e-9) missed++;
  }
  // (A count of 1: no copies, as said in its note - not "none of them changes the body".)
  if (places.length && missed === places.length) throw new Error(op.kind === "mirror" ? "Mirrored there, the feature changes nothing: it is there already, or off the body" : "None of the copies changes the body: check the direction and the spacing");
  if (missed) editNotes.push(`${missed} of the ${places.length} copies changed nothing: off the body, or there already.`);
  // (A piece added where the body is not: it would be a loose lump - said, not kept as a second solid.)
  // (Only cuts, and more pieces: the copies together cut a piece of the body off - a ring of holes that lap.)
  if (subShapes(out, "SOLID").length > subShapes(body, "SOLID").length)
    throw new Error(parts.some((p) => p.add) ? "There the feature does not touch the body: it would be a loose piece. Check the mirror plane, or the direction and the spacing." : "The copies together cut the body in pieces: space them further apart, or make fewer.");
  const kept = guardEdit(body, out, true);
  if (!kept) throw new Error("That would cut the whole body away");
  ctx.bodies.set(id, kept);
  ctx.freeforms.delete(id);
  ctx.repeats.set(f.id, { body: id, maps, at: middleOf(parts[0].add ?? parts[0].cut!) });
}

const middleOf = (s: Shape3D): Vec3 => {
  const [lo, hi] = s.boundingBox.bounds as [Vec3, Vec3];
  return scale(add(lo, hi), 0.5);
};

/**
 * A step built on one side of a mirror or a pattern of features has changed the body: what it added or cut there
 * is added or cut on the other sides too, so that they stay alike whichever of them is worked on. Where that
 * cannot be done (nothing to cut into there, a piece that would hang loose) the step is left as it is, with a note.
 */
function matchSides(ctx: Ctx, out: Ctx, linked: { repeat: string; side: "original" | "copy" }[]): void {
  for (const { repeat, side } of linked) {
    const rep = out.repeats.get(repeat);
    if (!rep) continue;
    const before = ctx.bodies.get(rep.body);
    const after = out.bodies.get(rep.body);
    if (!before || !after || before === after) continue;
    try {
      const tiny = Math.abs(quickVolume(after)) * 1e-9;
      const more = after.cut(before) as Shape3D;
      const less = before.cut(after) as Shape3D;
      const add = !isEmpty(more) && quickVolume(more) > tiny ? more : null;
      const cut = !isEmpty(less) && quickVolume(less) > tiny ? less : null;
      if (!add && !cut) continue;
      // Which of them it was made on - the feature itself or one of its copies: the one whose place is nearest to
      // the change. (Not told from the faces it names: a copy's flat top is on the same plane as the feature's,
      // and is put down to the same step.) From there back to the feature, and on to every other.
      const all = [AFFINE_ID, ...rep.maps];
      const c = middleOf(add ?? cut!);
      let j = 0;
      all.forEach((m, i) => {
        if (dist(applyAffine(m, rep.at), c) < dist(applyAffine(all[j], rep.at), c)) j = i;
      });
      const back = affineInverse(all[j]);
      if (!back) continue;
      const maps = all.filter((_, i) => i !== j).map((m) => affineThen(back, m));
      void side;
      let body = after;
      let done = 0;
      for (const m of maps) {
        const was = body;
        if (add) body = body.fuse(shapeThrough(add, m)) as Shape3D;
        if (cut) body = body.cut(shapeThrough(cut, m)) as Shape3D;
        if (Math.abs(quickVolume(body) - quickVolume(was)) > Math.abs(quickVolume(was)) * 1e-9) done++;
      }
      // (Alike already: a change made right across the mirror plane is its own mirror image.)
      if (!done) continue;
      if (isEmpty(body) || subShapes(body, "SOLID").length > subShapes(after, "SOLID").length) throw new Error("loose");
      const kept = guardEdit(after, body, true);
      if (kept) out.bodies.set(rep.body, kept);
    } catch (err) {
      if (isFault(err)) throw err;
      editNotes.push("This change could not be made on the other side as well: the two sides are no longer alike here.");
    }
  }
}

function transform(f: Extract<Feature, { type: "transform" }>, ctx: Ctx): void {
  const op = f.op;
  if (f.hole) return holePattern(f, ctx);
  if (f.steps?.length) return featureRepeat(f, ctx);
  // A whole pattern picked stays whole: its count raised, the new copies are moved or copied too; lowered, the
  // copies gone are left out. (A pattern of a pattern missed the first one's new copies, and failed when there
  // were fewer, saying a body no longer exists.)
  const ids = bodyList(f.bodies, ctx.bodies, "bodies", f.whole);
  // A threaded body scaled: its thread's sides are this step's faces now (see threadsScaled). (Left at its size,
  // its thread is the one cut.)
  if (op.kind === "scale" || op.kind === "scaleXYZ") {
    const same = (op.kind === "scale" ? [op.factor] : op.factors).every((k) => Math.abs(k - 1) < 1e-12);
    const threaded = same ? [] : ids.filter((id) => !!ctx.bodies.get(id) && threadFlanks(ctx.bodies.get(id)!, id).length > 0);
    // (A copy's name too: `${f.id}:${id}:0`.)
    if (threaded.length) threadsScaled.set(f.id, new Set(threaded.flatMap((id) => [id, `${f.id}:${id}:0`])));
    else threadsScaled.delete(f.id);
  }
  const copies: [string, Shape3D][] = [];
  for (const id of ids) {
    const body = need(ctx.bodies, id);
    const results: Shape3D[] = [];
    const mended = shapesMended();
    // (Each copy here is of this body, but for a stretch's or a freeform's: see plainCopies.)
    const make = () => {
    switch (op.kind) {
      case "move": {
        let s = body.clone();
        if (op.rotate && Math.abs(op.rotate.angle) > 1e-9) s = s.rotate(op.rotate.angle, op.rotate.origin, op.rotate.axis);
        if (len(op.translate) > 1e-9) s = s.translate(op.translate);
        results.push(s);
        break;
      }
      case "scale":
        if (op.factor <= 0) throw new Error("Scale must be positive");
        results.push(body.clone().scale(op.factor, op.center));
        break;
      case "scaleXYZ": {
        if (op.factors.some((k) => k <= 0)) throw new Error("Scale factors must be positive");
        const ff = ctx.freeforms.get(id);
        const [kx, ky, kz] = op.factors;
        // A freeform is rebuilt from its stretched cage (smooth as ever); any
        // other body is rebuilt face by face, stretched (all three the same: a plain scale).
        if (ff) results.push(freeformShape(ff.feature, affineThen(ff.m, scaleAbout(op.center, op.factors))));
        else if (Math.abs(kx - ky) < 1e-12 && Math.abs(ky - kz) < 1e-12) results.push(body.clone().scale(kx, op.center));
        else results.push(stretchShape(body, op.center, op.factors));
        break;
      }
      case "mirror":
        results.push(body.clone().mirror(op.plane.normal, op.plane.origin));
        break;
      case "linear":
        patternCount(op.count);
        if (Math.abs(op.spacing) < 1e-9 || len(op.dir) < 1e-12) throw new Error("The spacing is zero: the copies would all sit in one place");
        for (let k = 1; k < op.count; k++) results.push(body.clone().translate(scale(norm(op.dir), op.spacing * k)));
        break;
      case "circular": {
        patternCount(op.count);
        if (Math.abs(op.angle) < 1e-9) throw new Error("The angle is zero: the copies would all sit in one place");
        const ax = resolveAxis(op.axis, ctx);
        const full = Math.abs(Math.abs(op.angle) - 360) < 1e-6;
        const step = op.angle / (full ? op.count : Math.max(1, op.count - 1));
        turnsApart(step, op.count, "copies");
        for (let k = 1; k < op.count; k++) results.push(body.clone().rotate(step * k, ax.origin, ax.dir));
        break;
      }
    }
    };
    if (op.kind === "scaleXYZ") make();
    else plainCopies(body, make);
    // Moved without changing shape: its mesh can be this body's, moved.
    const rigid = (k: number): Affine | null => {
      if (op.kind === "move" || op.kind === "mirror") return opAffine(op);
      if (op.kind === "linear") return affineFrom((p) => add(p, scale(norm(op.dir), op.spacing * (k + 1))));
      if (op.kind === "circular") {
        const ax = resolveAxis(op.axis, ctx);
        const full = Math.abs(Math.abs(op.angle) - 360) < 1e-6;
        const step = op.angle / (full ? op.count : Math.max(1, op.count - 1));
        return affineFrom((p) => rotateAbout(p, ax.origin, ax.dir, step * (k + 1)));
      }
      return null;
    };
    // (Copies mended as they were made - see mendFlatFaces - are not this body's edges in its order: each is meshed
    // for itself.)
    const sameEdges = shapesMended() === mended;
    results.forEach((s, k) => {
      const m = rigid(k);
      if (!m) return;
      if (sameEdges) movedFrom.set(s, { from: new WeakRef(body), m, flip: op.kind === "mirror" });
      // (Its faces are still the steps' that made them: see movedTags.)
      movedTags(body, s, f.id, m);
    });
    const isPattern = op.kind === "linear" || op.kind === "circular";
    // Linked: the copies and what they were made from are a group (one already of a group: its copies join it);
    // each stands where its move put it. A linked body moved, turned, mirrored or scaled evenly stands somewhere
    // else in its group; stretched, it is no longer the others' shape, and leaves it.
    const placed = (k: number): Affine | null => {
      const m = rigid(k) ?? (isPattern ? null : opAffine(op));
      return m && affineIsSimilar(m) ? m : null;
    };
    const mine = ctx.links.get(id);
    if (isPattern || f.copy) {
      if (f.link && results.every((_, k) => placed(k))) {
        const at = mine ?? { group: `${f.id}:${id}`, m: AFFINE_ID };
        if (!mine) ctx.links.set(id, at);
        results.forEach((_, k) => ctx.links.set(`${f.id}:${id}:${k}`, { group: at.group, m: affineThen(at.m, placed(k)!) }));
      }
    } else if (mine) {
      const m = placed(0);
      if (m) ctx.links.set(id, { group: mine.group, m: affineThen(mine.m, m) });
      else ctx.links.delete(id);
    }
    // A freeform stays rebuildable through moves, scales and mirrors (copies too).
    const ff = ctx.freeforms.get(id);
    const step = ff && !isPattern ? opAffine(op) : null;
    if (isPattern || f.copy) {
      results.forEach((s, k) => copies.push([`${f.id}:${id}:${k}`, s]));
      if (ff && step) ctx.freeforms.set(`${f.id}:${id}:0`, { feature: ff.feature, m: affineThen(ff.m, step) });
      // (A pattern's copies too, each where it stands: taken for plain bodies, Shell on a copy of a box and a ball
      // in one freeform failed, "Shell didn't work on this shape".)
      else if (ff && isPattern)
        results.forEach((_, k) => {
          const m = rigid(k);
          if (m) ctx.freeforms.set(`${f.id}:${id}:${k}`, { feature: ff.feature, m: affineThen(ff.m, m) });
        });
    } else {
      ctx.bodies.set(id, results[0]);
      if (ff && step) ctx.freeforms.set(id, { feature: ff.feature, m: affineThen(ff.m, step) });
      else ctx.freeforms.delete(id);
    }
  }
  for (const [id, s] of copies) ctx.bodies.set(id, s);
}

/** Solid filling the positive side of a plane, big enough to contain `body`. */
/** A body cut by planes and other bodies' surfaces at once (OpenCascade's Splitter): the pieces, biggest first (by place when two planes or more). */
function splitAll(body: Shape3D, planes: PlaneDef[], tools: Shape3D[]): Shape3D[] {
  const oc = getOC();
  const sp = new oc.BRepAlgoAPI_Splitter();
  const args = new oc.NCollection_List_TopoDS_Shape();
  const list = new oc.NCollection_List_TopoDS_Shape();
  const progress = new oc.Message_ProgressRange();
  try {
    args.Append(body.wrapped);
    const bb = body.boundingBox;
    for (const plane of planes) {
      // A sheet of the plane wider than the body.
      const L = (Math.hypot(bb.width, bb.height, bb.depth) + dist(bb.center as Vec3, plane.origin)) * 2 + 10;
      const x = plane.xDir;
      const y = cross(plane.normal, x);
      const corner = (u: number, v: number): Vec3 => add(plane.origin, add(scale(x, u * L), scale(y, v * L)));
      list.Append(makePolygon([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]).wrapped);
    }
    for (const t of tools) list.Append(t.wrapped);
    sp.SetArguments(args);
    sp.SetTools(list);
    sp.SetFuzzyValue(1e-5);
    sp.Build(progress);
    if (!sp.IsDone()) throw new Error("It couldn't be split with those");
    const pieces = subShapes(cast(sp.Shape()) as Shape3D, "SOLID").map((x) => cast(x) as Shape3D);
    const vol = pieces.map((p) => Math.abs(volumeOf(p)));
    const kept = pieces.map((p, i) => ({ p, v: vol[i] })).filter((x) => x.v > 1e-9);
    if (planes.length < 2) return kept.sort((a, b) => b.v - a.v).map((x) => x.p);
    // Two planes or more: ranked by size, a piece's id moved to another piece
    // when a size changed (a bar made shorter gave its own id to the other
    // end), and later steps then worked on the wrong piece. Now they go by
    // where they lie: for each plane in turn, the pieces behind it (as with one
    // plane, the side the body keeps) before those in front of it. Pieces on
    // the same sides of every plane (a U cut across both arms) go by x, then
    // y, then z of their middles.
    const at = kept.map((x) => {
      let c: Vec3 = [0, 0, 0];
      try {
        c = volumeProperties(x.p).centerOfMass;
      } catch {
        c = x.p.boundingBox.center as Vec3;
      }
      return { ...x, c, side: planes.map((q) => (dot(sub(c, q.origin), norm(q.normal)) > 0 ? 1 : 0)) };
    });
    const tol = Math.max(1e-6, Math.hypot(bb.width, bb.height, bb.depth) * 1e-6);
    const order = (a: (typeof at)[number], b: (typeof at)[number]) => {
      for (let i = 0; i < planes.length; i++) if (a.side[i] !== b.side[i]) return a.side[i] - b.side[i];
      for (let i = 0; i < 3; i++) if (Math.abs(a.c[i] - b.c[i]) > tol) return a.c[i] - b.c[i];
      return b.v - a.v;
    };
    return at.sort(order).map((x) => x.p);
  } finally {
    sp.delete();
    args.delete();
    list.delete();
    progress.delete();
  }
}

function halfSpace(plane: PlaneDef, body: Shape3D): Shape3D {
  const bb = body.boundingBox;
  const L = (Math.hypot(bb.width, bb.height, bb.depth) + dist(bb.center as Vec3, plane.origin)) * 2 + 10;
  const x = plane.xDir;
  const y = cross(plane.normal, x);
  const o = plane.origin;
  const corner = (u: number, v: number): Vec3 => add(o, add(scale(x, u * L), scale(y, v * L)));
  const face = makePolygon([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]);
  return basicFaceExtrusion(face, new Vector(plane.normal).multiply(L));
}

/** What an extrusion goes up to: the face as it is now (a flat one: its whole plane), or a plane; and a point on it. */
function extrudeTarget(to: { face?: FaceRef; plane?: PlaneDef }, ctx: Ctx): { shape: Shape3D; point: Vec3; plane?: PlaneDef } {
  if (to.face) {
    const face = resolveFace(need(ctx.bodies, to.face.body), to.face);
    // A flat face: its whole plane (an extrusion wider than the face still stops there).
    if (face.geomType === "PLANE") {
      const point = face.center.toTuple() as Vec3;
      const normal = norm(face.normalAt().toTuple() as Vec3);
      return { shape: face as unknown as Shape3D, point, plane: { origin: point, normal, xDir: xDirFor(normal) } };
    }
    return { shape: face as unknown as Shape3D, point: face.center.toTuple() as Vec3 };
  }
  const plane = to.plane!;
  return { shape: makeVertex(plane.origin) as unknown as Shape3D, point: plane.origin, plane };
}

/** Far enough to come out of every body, the shapes and the target: twice everything's span. */
function reachOf(ctx: Ctx, shapes: Shape3D[], extra?: Shape3D): number {
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const s of [...ctx.bodies.values(), ...shapes, ...(extra ? [extra] : [])]) {
    const [a, b] = s.boundingBox.bounds;
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], a[k]);
      hi[k] = Math.max(hi[k], b[k]);
    }
  }
  if (!Number.isFinite(lo[0])) return 1000;
  return Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 2 + 10;
}

/**
 * Through all: how far from `c`, along `n`, the bodies in the extrusion's way reach (each way, when `both`) - the
 * furthest point of what the extrusion `distance` long shares with them. 0 when it meets none.
 */
function throughEnd(src: { face: Face; normal: Vec3 }[], distance: number, both: boolean, c: Vec3, n: Vec3, ctx: Ctx): number {
  let far = 0;
  for (const { face, normal } of src) {
    const prism = (both ? basicFaceExtrusion(face.clone().translate(scale(normal, -distance)) as Face, new Vector(normal).multiply(2 * distance)) : basicFaceExtrusion(face.clone(), new Vector(normal).multiply(distance))) as Shape3D;
    for (const body of ctx.bodies.values()) {
      let shared: Shape3D;
      try {
        shared = fuzzyBoolean("common", body, prism);
      } catch {
        continue;
      }
      if (isEmpty(shared)) continue;
      // (Turned so that n is up: its box's top and bottom are how far it reaches along n.)
      const axis = cross(n, [0, 0, 1]);
      const s = Math.hypot(...axis);
      const angle = (Math.atan2(s, n[2]) * 180) / Math.PI;
      const turned = s > 1e-9 ? shared.rotate(angle, c, scale(axis, 1 / s)) : n[2] < 0 ? shared.rotate(180, c, [1, 0, 0]) : shared;
      const [lo, hi] = turned.boundingBox.bounds;
      const way = Math.sign(distance) || 1;
      far = Math.max(far, both ? Math.max(Math.abs(hi[2] - c[2]), Math.abs(lo[2] - c[2])) : way > 0 ? hi[2] - c[2] : c[2] - lo[2]);
    }
  }
  return far;
}

/** An extrusion stopped at its target: a plane cuts off what's beyond it; a round face splits it and the part at the shape stays. */
function trimmedTo(solid: Shape3D, to: { shape: Shape3D; point: Vec3; plane?: PlaneDef }, from: Vec3, far: Shape3D[] = []): Shape3D {
  if (to.plane) {
    // The half beyond the plane (away from the shape) goes.
    const n = dot(sub(from, to.plane.origin), to.plane.normal) > 0 ? scale(to.plane.normal, -1) : to.plane.normal;
    const beyond = halfSpace({ ...to.plane, normal: n, xDir: xDirFor(n) }, solid);
    const out = fuzzyBoolean("cut", solid, beyond);
    if (isEmpty(out)) throw new Error("Nothing is left before that face or plane - it's behind the shape");
    return out;
  }
  const oc = getOC();
  const sp = new oc.BRepAlgoAPI_Splitter();
  const args = new oc.NCollection_List_TopoDS_Shape();
  const tools = new oc.NCollection_List_TopoDS_Shape();
  const progress = new oc.Message_ProgressRange();
  try {
    args.Append(solid.wrapped);
    tools.Append(to.shape.wrapped);
    sp.SetArguments(args);
    sp.SetTools(tools);
    sp.Build(progress);
    if (!sp.IsDone()) throw new Error("It couldn't be stopped at that face");
    const pieces = subShapes(cast(sp.Shape()) as Shape3D, "SOLID").map((x) => cast(x) as Shape3D);
    if (pieces.length < 2) throw new Error("It doesn't run all the way across that face - pick a face it passes through whole, or a plane");
    // The piece the shape starts from: the one nearest it.
    const at = makeVertex(from) as unknown as Shape3D;
    const d = pieces.map((p) => distanceBetween(p, at));
    const best = Math.min(...d);
    const kept = pieces.filter((_, i) => d[i] <= best + 1e-6);
    // What is kept still reaching the far end: the shape is wider than the face and went past it there (a bar
    // wider than a cylinder came out a fork as long as everything's span round it, nothing said).
    const span = Math.max(...far.map((s) => distanceBetween(s, at)), 0);
    if (kept.some((p) => far.some((s) => distanceBetween(p, s) < span * 1e-6))) throw new Error("It doesn't run all the way across that face - pick a face it passes through whole, or a plane");
    return fuseAll(kept);
  } finally {
    sp.delete();
    args.delete();
    tools.delete();
    progress.delete();
  }
}

/** A straight extrusion's sides leaned `deg` degrees in (a draft) towards its far end along `dir`, hinged on the plane through `origin`. */
function drafted(solid: Shape3D, dir: Vec3, origin: Vec3, deg: number): Shape3D {
  const oc = getOC();
  const n = norm(dir);
  const d = new oc.gp_Dir(n[0], n[1], n[2]);
  const at = new oc.gp_Pnt(origin[0], origin[1], origin[2]);
  const pln = new oc.gp_Pln(at, d);
  const mk = new oc.BRepOffsetAPI_DraftAngle(solid.wrapped);
  const progress = new oc.Message_ProgressRange();
  const fail = "These sides can't lean that far - try a smaller draft angle";
  try {
    for (const face of solid.faces) {
      // The ends stay as they are; every side leans.
      if (face.geomType === "PLANE" && Math.abs(dot(norm(face.normalAt().toTuple() as Vec3), n)) > 0.999) continue;
      mk.Add(oc.TopoDS.Face(face.wrapped), d, (DRAFT_SIGN * deg * Math.PI) / 180, pln, true);
      if (!mk.AddDone()) throw new Error(fail);
    }
    mk.Build(progress);
    if (!mk.IsDone()) throw new Error(fail);
    const out = cast(mk.Shape());
    if (!isShape3D(out) || !shapeValid(out)) throw new Error(fail);
    return out;
  } finally {
    mk.delete();
    pln.delete();
    at.delete();
    d.delete();
    progress.delete();
  }
}
/** Which way OpenCascade's draft angle leans (checked in tests: a positive draft narrows the far end). */
const DRAFT_SIGN = 1;

/** Each sketch as it was last made (see the sketch step). */
const sketchWas = new Map<string, { text: string; state: SketchState }>();
/** A 3D Sketch's loop planes as last worked out: again only when its lines or the bodies they are on change. */
const loopsWas = new Map<string, { key: string; bodies: (Shape3D | undefined)[]; planes: SketchState[] }>();

/**
 * The sketch a shape is of, by its id - a 3D Sketch's loop plane too: one whose key changed since the step was made (one
 * of the lines naming it taken away) is the one now holding those lines.
 */
function profileSketch(ctx: Ctx, id: string): SketchState | undefined {
  const s = ctx.sketches.get(id);
  if (s || !isLoop(id)) return s;
  const want = loopKeyLines(id);
  let best: SketchState | undefined;
  let most = 0;
  for (const [k, v] of ctx.sketches) {
    if (!k.startsWith(loopParent(id) + LOOP)) continue;
    const has = want.filter((w) => v.entities.some((e) => e.id === w)).length;
    if (has > most) (best = v), (most = has);
  }
  // (Both of them: one line alone lies on the plane next to it too - a cube's edge on two of its sides - and the
  // step would have moved over to that side.)
  return most === want.length ? best : undefined;
}

/** The same thing, every number within `tol` of the other's. */
function sameNumbers(a: unknown, b: unknown, tol: number): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= tol;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameNumbers(x, b[i], tol));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as object);
    return ka.length === Object.keys(b as object).length && ka.every((k) => sameNumbers((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], tol));
  }
  return a === b;
}

/**
 * A sketch's curves with those that follow a body's edge put where the edge
 * is now (seen straight onto the sketch's plane), and the rest moved by the
 * sketch's dimensions and constraints to them.
 */
function followEdges(f: SketchFeature, plane: PlaneDef, bodies: Bodies): SketchEntity[] {
  const links = new Map(f.links!.map((l) => [l.id, l]));
  let lost = 0;
  let moved = false;
  const entities = f.entities.map((e) => {
    const link = links.get(e.id);
    if (!link) return e;
    let made: SketchEntity | null = null;
    try {
      const edge = resolveEdge(need(bodies, link.edge.body), link.edge);
      // (A curve made as a spline - an older project's - stays one: sizes may be tied to its points.)
      made = projectPolyline(Array.from({ length: 25 }, (_, k) => edge.pointAt(k / 24).toTuple() as Vec3), plane, edge.geomType, false, e.kind !== "spline");
    } catch (err) {
      if (isFault(err)) throw err;
    }
    // Gone, or seen end-on from here (a point): the curve stays where it was.
    if (!made) {
      lost++;
      return e;
    }
    // Its ends the way round they were (what is tied to one end stays on that end).
    if ((made.kind === "line" || made.kind === "arc") && e.kind === made.kind) {
      const far = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (far(made.a, e.b) + far(made.b, e.a) < far(made.a, e.a) + far(made.b, e.b)) made = { ...made, a: made.b, b: made.a };
    }
    // (Part of an ellipse the same: run from the end it ran from before.)
    if (made.kind === "ellipse" && made.sweep !== undefined && e.kind === "ellipse" && e.sweep !== undefined) {
      const end = (x: Extract<SketchEntity, { kind: "ellipse" }>, t: number): [number, number] => {
        const px = x.rx * Math.cos(t);
        const py = x.ry * Math.sin(t);
        return [x.center[0] + px * Math.cos(x.rotation) - py * Math.sin(x.rotation), x.center[1] + px * Math.sin(x.rotation) + py * Math.cos(x.rotation)];
      };
      const far = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]);
      const [ma, mb] = [end(made, made.a0 ?? 0), end(made, (made.a0 ?? 0) + made.sweep)];
      const [ea, eb] = [end(e, e.a0 ?? 0), end(e, (e.a0 ?? 0) + e.sweep)];
      if (far(ma, eb) + far(mb, ea) < far(ma, ea) + far(mb, eb)) made = { ...made, a0: (made.a0 ?? 0) + made.sweep, sweep: -made.sweep };
    }
    const now = { ...made, id: e.id, ...(e.construction ? { construction: true } : {}) } as SketchEntity;
    if (sameNumbers(e, now, 1e-9)) return e;
    moved = true;
    return now;
  });
  if (lost) editNotes.push(lost === 1 ? "An edge this sketch follows is gone: that curve stays where it was." : `${lost} edges this sketch follows are gone: those curves stay where they were.`);
  if (!moved) return f.entities;
  if (!f.constraints?.length) return entities;
  // What is dimensioned to them goes with them first (a distance doesn't say which side).
  const r = solveFine(carried(f.entities, entities, f.constraints, new Set(links.keys())), f.constraints);
  if (r.ok) return r.entities;
  editNotes.push("The edge this sketch follows moved to where the sketch's dimensions can't all be kept: its other curves stay where they were.");
  return entities;
}

/** The outline of the face a sketch sits on, as sketch curves (ids "bnd-…"). */
function faceBoundary(ref: FaceRef, plane: PlaneDef, bodies: Bodies): SketchEntity[] {
  const body = bodies.get(ref.body);
  if (!body) return [];
  let face: Face;
  try {
    face = resolveFace(body, ref);
  } catch {
    return [];
  }
  if (face.geomType !== "PLANE") return [];
  return outlineCurves(face, ref.body, body, plane, "bnd-");
}

/**
 * A 3D Sketch sketch's lines lying on its plane (a flat face of a body): the outline of that body's faces on the plane,
 * as sketch curves (ids "bnd-…") - so a line from one corner of a face to another makes shapes of it with its edges.
 */
function drawnOnOutline(entities: SketchEntity[], plane: PlaneDef, bodies: Bodies): SketchEntity[] {
  const ids = [...new Set(entities.flatMap((e) => (e.kind === "spline" && e.on && onPlane(e) ? [e.on] : [])))];
  const n = norm(plane.normal);
  const out: SketchEntity[] = [];
  for (const id of ids) {
    const body = bodies.get(id);
    if (!body) continue;
    // (As loosely as a line counts as on a plane: the plane's own place is a point tapped on the body's picture.)
    const tol = Math.max(sizeOf(body) * 1e-5, 1e-5);
    const seen: Edge[] = [];
    body.faces.forEach((face, k) => {
      if (face.geomType !== "PLANE") return;
      const fn = norm(face.normalAt().toTuple() as Vec3);
      if (Math.abs(dot(fn, n)) < 1 - 1e-9) return;
      const c = face.center.toTuple() as Vec3;
      if (Math.abs(dot(sub(c, plane.origin), n)) > tol) return;
      out.push(...outlineCurves(face, id, body, plane, `bnd-${id}-${k}-`, seen));
    });
  }
  return out;
}

/**
 * A flat face's edges as sketch curves on the plane, each id the prefix and its place; an edge in `seen` (a face beside
 * it on the plane has it too) left out, and the rest put in it.
 */
function outlineCurves(face: Face, bodyId: string, body: Shape3D, plane: PlaneDef, prefix: string, seen?: Edge[]): SketchEntity[] {
  // A straight edge carries its reference: a shape of the sketch held from it follows it (see SketchTool.moveToGap).
  let table: ReturnType<typeof edgeTable> | null = null;
  const refOf = (e: Edge): EdgeRef | undefined => {
    try {
      table ??= edgeTable(body);
      const t = table;
      const info = edgeInfo(e);
      const tol = 1e-7 * Math.max(1, info.length);
      const k = t.edges.findIndex((_, j) => {
        const m = t.infoOf(j);
        return m.type === "LINE" && Math.abs(m.length - info.length) < tol && Math.hypot(m.mid[0] - info.mid[0], m.mid[1] - info.mid[1], m.mid[2] - info.mid[2]) < tol;
      });
      if (k < 0) return undefined;
      const steps = edgeSteps(body)?.[k];
      const curves = edgeOrigins(body)?.[k];
      return { body: bodyId, mid: info.mid, dir: info.dir, length: info.length, ...(steps ? { steps } : {}), ...(curves ? { curves } : {}) };
    } catch {
      return undefined;
    }
  };
  return face.edges.flatMap((e, i) => {
    if (seen) {
      if (seen.some((x) => x.wrapped.IsSame(e.wrapped))) return [];
      seen.push(e);
    }
    const pts = Array.from({ length: 25 }, (_, k) => e.pointAt(k / 24).toTuple() as Vec3);
    // (A face's own outline: as it always was - shapes are made of it.)
    const ent = projectPolyline(pts, plane, e.geomType, false, false);
    if (!ent) return [];
    const edge = ent.kind === "line" && e.geomType === "LINE" ? refOf(e) : undefined;
    return [{ ...ent, id: `${prefix}${i}`, ...(edge ? { edge } : {}) } as SketchEntity];
  });
}

/** A sketch drawn on a face moves with that face when earlier features change. */
/** A sketch drawn on a construction plane: where that plane is now (moved along it, or turned with it). */
function followPlane(f: SketchFeature, ctx: Ctx): PlaneDef {
  const p = ctx.planes.get(f.onPlane!)?.plane;
  if (!p) {
    // (The plane switched off or deleted: the sketch stays where it was drawn, as a sketch on a face that is gone
    // does - quietly, and the plane moved since by a change before it, the sketch jumped back.)
    editNotes.push(switchedOff.has(f.onPlane!) ? "The plane this sketch was drawn on is switched off: it stays where it was drawn until that plane is back on." : "The plane this sketch was drawn on is gone: it stays where it was drawn.");
    return f.plane;
  }
  const n = norm(p.normal);
  if (Math.abs(dot(n, norm(f.plane.normal))) < 0.9999) return { origin: p.origin, normal: p.normal, xDir: p.xDir };
  // The same way round: the sketch's own origin and X kept, moved onto the plane.
  return turnedLittle(f.plane, add(f.plane.origin, scale(n, dot(n, sub(p.origin, f.plane.origin)))), n);
}

/**
 * A sketch's plane moved to `origin`, on a face or plane whose normal is now `n` (within a few degrees of the
 * sketch's own, either way round): its own X kept, laid onto it. (Turned less than that by an earlier edit, the
 * sketch stayed level: on a face tilted 2 degrees it stood 1.7 mm off one end of a 100 mm face and sank into the other.)
 */
function turnedLittle(plane: PlaneDef, origin: Vec3, n: Vec3): PlaneDef {
  const was = norm(plane.normal);
  const m = dot(n, was) < 0 ? scale(n, -1) : n;
  const x = sub(plane.xDir, scale(m, dot(plane.xDir, m)));
  if (dot(m, was) > 1 - 1e-12 || !(len(x) > 1e-9)) return { ...plane, origin };
  return { origin, normal: m, xDir: norm(x) };
}

function followFace(f: SketchFeature, bodies: Bodies): PlaneDef {
  const ref = f.attachedTo!;
  const body = bodies.get(ref.body);
  if (!body) {
    // (Its whole body switched off or gone: said as a face that is gone is - it stayed where it was quietly.)
    if (switchedOff.has(ref.body) || (ref.step && switchedOff.has(ref.step))) editNotes.push("The face this sketch was drawn on was made by a step that is switched off: it stays where it was until that step is back on.");
    else editNotes.push("The face this sketch was drawn on is gone: it stays where it was. Tap it and pick a face to move it onto one.");
    return f.plane;
  }
  let face: Face;
  try {
    face = resolveFace(body, ref);
  } catch {
    // Its face is gone (the step that made it switched off or changed): the
    // sketch stays where it was, and says so - rather than stopping every step after it.
    // (Made by a step switched off: picking another face would leave it there once that step is back on.)
    if (ref.step && switchedOff.has(ref.step)) editNotes.push("The face this sketch was drawn on was made by a step that is switched off: it stays where it was until that step is back on.");
    else editNotes.push("The face this sketch was drawn on is gone: it stays where it was. Tap it and pick a face to move it onto one.");
    return f.plane;
  }

  const n = norm(face.normalAt().toTuple() as Vec3);
  const c = face.center.toTuple() as Vec3;
  const offset = dot(n, sub(c, f.plane.origin));
  const origin = add(f.plane.origin, scale(n, offset));
  // (Turned right round - its body's extrude typed the other way, the face now at the far end - the sketch keeps
  // its own way round, its shapes where they were drawn: given the face's normal, they came out mirrored, and a cut
  // made from them went in at the mirrored place.)
  return Math.abs(dot(n, f.plane.normal)) > 0.999 ? turnedLittle(f.plane, origin, n) : { origin, normal: n, xDir: xDirFor(n) };
}

// ----------------------------------------------------- geometric references

/**
 * One end of a Connect bridge: the face's outer edge as points in order, its
 * middle and outward normal, and how far the bridge may go into the body
 * behind it (a third of the face's size, less than half the body's depth
 * there - a 3 mm plate's end doesn't poke out of its back).
 */
/** `n` points along a wire (end to end; a closed one's start not repeated). */
function curvePoints(wire: any, n: number, closed = false): Vec3[] {
  const oc = getOC();
  const curve = new oc.BRepAdaptor_CompCurve(wire, false);
  const out: Vec3[] = [];
  try {
    const a = curve.FirstParameter();
    const b = curve.LastParameter();
    for (let k = 0; k < (closed ? n : n + 1); k++) {
      const p = curve.Value(a + ((b - a) * k) / n);
      out.push([p.X(), p.Y(), p.Z()]);
      p.delete();
    }
  } finally {
    curve.delete();
  }
  return out;
}

interface BridgeEnd {
  center: Vec3;
  /** The way the bridge leaves the face: out of it (into it, for a tunnel). */
  dir: Vec3;
  /** The outline swept (sized, and moved `depth` back against `dir`). */
  outline: any;
  /** The same outline on the face itself. */
  rim: any;
  depth: number;
  /** How far the outline reaches from the middle. */
  reach: number;
  /** Points round the outline (sized), from the middle. */
  ring: Vec3[];
  /** Made of two faces either side of a seam (its outline in more pieces than the face's own: a sweep pairs them up wrongly). */
  joined?: boolean;
  /** The face's area (sized). */
  area: number;
}

/**
 * One end of Connect's bridge: the face's outline (`size` of it, about its
 * middle), and the same moved a little way into its body when it's to be
 * joined or cut (so the bodies overlap it, not only touch) - never out of the
 * far side.
 */
/**
 * A patch on a round face that crosses the seam of its surface (where a
 * revolved body's surface starts and ends) comes in two faces, one each side:
 * the piece on the other side of `face`'s, and the outline of the two as one.
 * (A handle's pad projected onto a mug's side, on the seam: one tap picked
 * half of it, and the handle was bridged from half a pad.)
 */
function acrossSeam(body: Shape3D, face: Face): { other: Face; wire: any } | null {
  if (!["CYLINDRE", "CONE", "SPHERE", "TORUS", "REVOLUTION_SURFACE"].includes(face.geomType)) return null;
  const TAU = 2 * Math.PI;
  const onSeam = (f: Face, p: Vec3) => {
    const m = ((f.uvCoordinates(p)[0] % TAU) + TAU) % TAU;
    return m < 1e-6 || TAU - m < 1e-6;
  };
  try {
    for (const e of face.edges) {
      const mid = e.pointAt(0.5).toTuple() as Vec3;
      if (!onSeam(face, mid)) continue;
      const other = body.faces.find((g) => !g.isSame(face) && g.geomType === face.geomType && g.edges.some((x) => x.isSame(e)));
      // (The same surface going on smoothly across the edge.)
      if (!other || dot(norm(face.normalAt(mid).toTuple() as Vec3), norm(other.normalAt(mid).toTuple() as Vec3)) < 1 - 1e-6) continue;
      // The two outlines, the edge between them left out, end to end.
      const pool = [...face.clone().outerWire().edges, ...other.clone().outerWire().edges].filter((x) => !x.isSame(e));
      const chain = [pool.shift()!];
      const tol = sizeOf(body) * 1e-5;
      while (pool.length) {
        const end = chain[chain.length - 1].endPoint.toTuple() as Vec3;
        const end0 = chain[chain.length - 1].startPoint.toTuple() as Vec3;
        const i = pool.findIndex((x) => [x.startPoint, x.endPoint].some((q) => [end, end0].some((p) => dist(q.toTuple() as Vec3, p) < tol)));
        if (i < 0) return null;
        chain.push(pool.splice(i, 1)[0]);
      }
      return { other, wire: assembleWire(chain).wrapped };
    }
  } catch {
    // (Not one to join: the face as it is.)
  }
  return null;
}

function bridgeEnd(body: Shape3D, face: Face, size: number, inward: boolean, sink: boolean): BridgeEnd {
  const oc = getOC();
  const joined = acrossSeam(body, face);
  let info = faceInfo(face);
  if (joined) {
    // The middle, the area and the way out of the two pieces as one.
    const o = faceInfo(joined.other);
    const area = info.area + o.area;
    const center = scale(add(scale(info.center, info.area), scale(o.center, o.area)), 1 / area);
    info = { ...info, area, center, normal: norm(add(scale(info.normal, info.area), scale(o.normal, o.area))) };
  }
  const wire = joined?.wire ?? oc.BRepTools.OuterWire(face.wrapped);
  // (A joined outline evenly round by length: by the pieces' own measures, its
  // points bunched on the straight sides, few on the arcs, and the smooth
  // outline made through them bulged out past the pad.)
  const dense = joined ? curvePoints(wire, 512, true) : null;
  const ring = dense ? evenly([...dense, dense[0]], 65).slice(0, 64) : curvePoints(wire, 64, true);
  const reach = Math.max(...ring.map((p) => dist(p, info.center))) * size;
  const around = ring.map((p) => scale(sub(p, info.center), size));
  const dir = inward ? scale(info.normal, -1) : info.normal;
  // The ends start a little back from the faces so the bridge overlaps what it
  // joins (into the body, but not out of its back; for a tunnel, outside it).
  const [lo, hi] = body.boundingBox.bounds as [Vec3, Vec3];
  let behind = 0;
  for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) behind = Math.max(behind, dot(sub(info.center, [x, y, z]), info.normal));
  const depth = !sink ? 0 : inward ? reach * 0.25 : Math.max(1e-3, Math.min(reach * 0.25, behind * 0.45 || reach * 0.1));
  const t = new oc.gp_Trsf();
  const at = new oc.gp_Pnt(info.center[0], info.center[1], info.center[2]);
  t.SetScale(at, size);
  const move = new oc.gp_Trsf();
  const v = new oc.gp_Vec(-dir[0] * depth, -dir[1] * depth, -dir[2] * depth);
  move.SetTranslation(v);
  const both = move.Multiplied(t);
  const mk = new oc.BRepBuilderAPI_Transform(wire, both, true);
  const outline = mk.Shape();
  const mr = new oc.BRepBuilderAPI_Transform(wire, t, true);
  const rim = mr.Shape();
  for (const x of [t, at, move, v, both, mk, mr]) x.delete();
  return { center: info.center, dir, outline, rim, depth, reach, ring: around, area: info.area * size * size, joined: !!joined };
}

/**
 * Connect's bridge: face A's outline swept along `along` (0..1, from A's
 * middle to B's) turning into face B's - it starts and ends exactly on the
 * faces' edges (as sized by bridgeEnd), and goes on, straight, as far into
 * the bodies as bridgeEnd set it back.
 */
/** Why a bridge couldn't be made (its curve too tight for its width: the usual reason). */
const bridgeFailed = (guided: boolean) =>
  guided
    ? "The bridge can't be made along this curve (it turns too tightly for its width, or twists through itself) - try a gentler curve, or a smaller Size"
    : "The bridge can't be made between these two faces as they are (too close for its width, or outlines too unlike each other) - try a smaller Size or another Bend, or draw a curve for it to follow";

function sweepBridge(a: BridgeEnd, b: BridgeEnd, along: (t: number) => Vec3, how: { guided: boolean; exact: boolean; slide?: Vec3; samples: number }): { shape: Shape3D; exact: boolean } {
  const oc = getOC();
  const { guided, exact, slide, samples } = how;
  // A bridge is at least this big: its smaller end carried straight from one
  // face to the other (sliding, as little of that as the curve may lean). Less,
  // and the sweep went wrong without saying so - turned inside out part of the
  // way, its two halves cancelling (a solid of 128 mm3 for one of 30 000).
  const least = Math.min(a.area, b.area) * dist(a.center, b.center) * 0.15;
  // B's outline lined up with A's as A's arrives there carried along the
  // curve: the same way round, from the point A's first point comes to.
  // (Starting from another corner, or going round the other way, the bridge
  // twisted - half way round, or inside out to a solid of half a mm3.)
  const fr = carriedFrames(along, 120);
  const [f0, f1] = [fr[0], fr[fr.length - 1]];
  const arrived = a.ring.map((p): Vec3 => add(scale(f1.r, dot(p, f0.r)), scale(f1.s, dot(p, f0.s))));
  const flatten = (e: BridgeEnd, p: Vec3) => sub(p, scale(e.dir, dot(p, e.dir)));
  let bRing = b.ring;
  // (An outline joined across a seam is in more pieces than the face's own,
  // and the sweep pairs them up wrongly: only the lined-up ones are used.)
  const lined = !a.joined && !b.joined;
  {
    const n = b.ring.length;
    const step = Math.max(1, Math.round(n / a.ring.length));
    let best = Infinity;
    for (const ring of [b.ring, [...b.ring].reverse()])
      for (let k = 0; k < n; k++) {
        let cost = 0;
        for (let i = 0; i < arrived.length; i++) {
          const d = sub(flatten(b, arrived[i]), flatten(b, ring[(k + i * step) % n]));
          cost += dot(d, d);
        }
        if (cost < best) (best = cost), (bRing = [...ring.slice(k), ...ring.slice(0, k)]);
      }
  }
  const spine = (lead: boolean) => {
    // In from deep in A, straight out through its face; along the curve; and the same into B.
    const back = (e: BridgeEnd, rev: boolean) => {
      const k = [0, 1, 2, 3].map((i) => (e.depth * (rev ? i : 3 - i)) / 3);
      return lead && e.depth > 0 ? k.filter((x) => x > 0).map((x) => sub(e.center, scale(e.dir, x))) : [];
    };
    const pts = [...back(a, false), ...Array.from({ length: samples + 1 }, (_, i) => along(i / samples)), ...back(b, true)];
    const span = dist(pts[0], pts[pts.length - 1]) + 1;
    return assembleWire([makeBSplineApproximation(pts, { tolerance: span * 1e-4, degMax: 5, degMin: 3 })]);
  };
  const pipe = (path: ReturnType<typeof spine>, sections: (() => any[])[]): Shape3D | null => {
    // The way the outline is carried along: each copes with curves the others don't.
    for (const section of sections)
      for (const mode of slide ? ["slide"] : ["discrete", "corrected"]) {
        let ends: any[];
        try {
          ends = section();
        } catch {
          continue;
        }
        const mk = new oc.BRepOffsetAPI_MakePipeShell(path.wrapped);
        const progress = new oc.Message_ProgressRange();
        try {
          if (mode === "slide") {
            // Every section facing the same way: the outline slides along the curve, not turning with it.
            const x = xDirFor(slide!);
            const o = new oc.gp_Pnt(0, 0, 0);
            const n = new oc.gp_Dir(slide![0], slide![1], slide![2]);
            const vx = new oc.gp_Dir(x[0], x[1], x[2]);
            const ax = new oc.gp_Ax2(o, n, vx);
            mk.SetMode(ax);
            for (const d of [o, n, vx, ax]) d.delete();
          } else if (mode === "discrete") mk.SetDiscreteMode();
          else mk.SetMode(false);
          for (const w of ends) mk.Add(w, false, false);
          mk.Build(progress);
          if (!mk.IsDone()) throw new Error("sweep");
          mk.MakeSolid();
          let s = cast(mk.Shape()) as Shape3D;
          // (Its sign and that it isn't empty: the rough measure tells both.)
          const v = roughVolume(s);
          if (v < 0) s = cast(s.wrapped.Reversed()) as Shape3D;
          // (Ends that aren't flat aren't closed: a tube open at both ends.)
          if (!shapeValid(s) || !(Math.abs(v) > least) || openEdges(s).length) throw new Error("bad");
          return s;
        } catch {
          /* the next way, or none */
        } finally {
          mk.delete();
          progress.delete();
        }
      }
    return null;
  };
  // Set back into the bodies: from face to face, then each face's outline
  // straight on into its body (a plug). Swept from where it was set back
  // instead, the outline was already part way to the other face's where it
  // left its own - a square end into a small round one started inside the
  // square's edges.
  if (exact && lined && (a.depth > 0 || b.depth > 0)) {
    const plug = (e: BridgeEnd): Shape3D => {
      const mf = new oc.BRepBuilderAPI_MakeFace(oc.TopoDS.Wire(e.rim), true);
      const v = new oc.gp_Vec(-e.dir[0] * e.depth, -e.dir[1] * e.depth, -e.dir[2] * e.depth);
      try {
        if (!mf.IsDone()) throw new Error("not flat");
        const pr = new oc.BRepPrimAPI_MakePrism(mf.Face(), v, true, true);
        const s = cast(pr.Shape()) as Shape3D;
        pr.delete();
        return s;
      } finally {
        mf.delete();
        v.delete();
      }
    };
    const s = pipe(spine(false), [() => [a.rim, b.rim]]);
    if (s) {
      try {
        let out = s;
        for (const e of [a, b]) if (e.depth > 0) out = out.fuse(plug(e));
        if (quickVolume(out) < 0) out = cast(out.wrapped.Reversed()) as Shape3D;
        if (shapeValid(out) && distinctCount(out.wrapped, "SOLID") === 1 && measureVolume(out) > measureVolume(s)) return { shape: out, exact: true };
      } catch {
        /* (a curved face, or a plug that won't join) the way below */
      }
    }
  }
  // The faces' own outlines; and, where one can't be turned into the other (a
  // square into an L: not the same number of sides, corners that don't pair
  // up), each as one smooth closed curve through points round it. `flat`: laid
  // flat across the way out of the face (a patch on a round face - a mug's
  // side - has an outline that isn't flat, and no sweep closes on it).
  const smooth = (e: BridgeEnd, flat = false, own = false) => {
    const base = sub(e.center, scale(e.dir, e.depth));
    const ring = e === b && !own ? bRing : e.ring;
    // (A little inside the face's own edge: walls a hair apart from the body's make its join leave gaps.)
    const round = ring.map((p) => add(base, scale(flat ? flatten(e, p) : p, 0.97)));
    return assembleWire([makeBSplineApproximation([...round, round[0]], { tolerance: Math.max(1e-4, e.reach * 1e-3), degMax: 5, degMin: 3 })]).wrapped;
  };
  // (Faces' own outlines: tried first each the way it goes round;
  // then lined up. An L's outline lined up with a square's that way twisted the
  // bridge at its inward corner, and it wouldn't join.)
  const own = lined ? [() => [a.outline, b.outline], () => [smooth(a), smooth(b, false, true)]] : [];
  const s = pipe(spine(true), [...own, () => [smooth(a), smooth(b)], () => [smooth(a, true), smooth(b, true)]]);
  if (s) return { shape: s, exact: false };
  throw new Error(bridgeFailed(guided));
}

/**
 * Points on the smooth surface a Freeform Face cage makes (its border left
 * out: the face's own edges are kept), for the face to be filled through; null
 * when every inside point is still on the face (nothing to do).
 */
/**
 * Those of `pts` that lie over the flat face itself (seen along its normal),
 * clear of its edge. A cage's smooth surface cuts an inward corner of the
 * face's outline (an L's) a little short: the points it has out there, past
 * the edge, would fold the face over when it is filled through them.
 */
function onFace(face: Face, pts: Vec3[]): Vec3[] {
  const n = norm(face.normalAt().toTuple() as Vec3);
  const u = xDirFor(n);
  const v = norm(cross(n, u));
  // (outerWire uses up the face it's called on: a clone.)
  const wire = face.clone().outerWire();
  const loop = curvePoints(wire.wrapped, 600, true).map((p) => [dot(p, u), dot(p, v)]);
  wire.delete();
  const N = loop.length;
  let area = 0;
  for (let a = 0, b = N - 1; a < N; b = a++) area += loop[b][0] * loop[a][1] - loop[a][0] * loop[b][1];
  const margin = Math.sqrt(Math.abs(area) / 2) * 0.01;
  const kept = pts.filter((p) => {
    const x = dot(p, u);
    const y = dot(p, v);
    let inside = false;
    let near = Infinity;
    for (let a = 0, b = N - 1; a < N; b = a++) {
      const [ax, ay] = loop[a];
      const [bx, by] = loop[b];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
      const L = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = L > 0 ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / L)) : 0;
      near = Math.min(near, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)));
    }
    return inside && near > margin;
  });
  // (None left - a sliver of a face: as they were, and the fill says what it can't do.)
  return kept.length ? kept : pts;
}

function faceCagePoints(cage: { verts: Vec3[]; faces: [number, number, number, number][] }, normal: Vec3, fine = true): Vec3[] | null {
  const border = new Set(boundaryEdges(cage).flat());
  const inside = cage.verts.map((_, i) => i).filter((i) => !border.has(i));
  const o = cage.verts[[...border][0]];
  // All still in the face's plane: the smooth surface is the flat face itself.
  if (!o || !inside.some((i) => Math.abs(dot(sub(cage.verts[i], o), normal)) > 1e-9)) return null;
  // Twice as fine as the cage, as long as that isn't too many to fill through.
  const plan = cachedPlan(cage, !fine || inside.length > 60 ? 0 : 1);
  const pos = applyPlan(plan, cage.verts);
  const { ptr, idx } = plan.rows;
  const out: Vec3[] = [];
  for (let k = 0; k < ptr.length - 1; k++) {
    let onBorder = true;
    for (let t = ptr[k]; t < ptr[k + 1] && onBorder; t++) if (!border.has(idx[t])) onBorder = false;
    if (!onBorder) out.push([pos[3 * k], pos[3 * k + 1], pos[3 * k + 2]]);
  }
  return out;
}

function faceInfo(face: Face): FaceInfo {
  // (Middle and area from one measuring: each face of every body shown was measured twice.)
  const { area, center } = areaProperties(face);
  const normal = norm(face.normalAt().toTuple() as Vec3);
  const info: FaceInfo = { center, normal, area, type: face.geomType };
  if (face.geomType === "PLANE") info.plane = { origin: center, normal, xDir: xDirFor(normal) };
  if (face.geomType === "CYLINDRE") {
    const cy = cylinderOf(face);
    if (cy) info.round = { r: cy.r, hole: cy.s < 0 };
  }
  return info;
}

/**
 * A face's facts, kept from the last time it was shown: a step changes a few of a body's faces and leaves the rest
 * the very same faces, and each one's exact area was measured again for the whole body all the same (a freeform
 * shoe with a hole cut in it: 1.7 s of measuring faces that hadn't changed). Also for the faces looked through to
 * find the one a step was built on: measured afresh there, each step that looked measured a body's curved faces
 * again (1.3 s of the 62 s seven test projects took to build).
 */
let infosNow = new Map<number, { face: { IsEqual(o: unknown): boolean; IsNull(): boolean }; info: FaceInfo }[]>();
let infosWas = new Map<number, { face: { IsEqual(o: unknown): boolean; IsNull(): boolean }; info: FaceInfo }[]>();
let infosKept = 0;
function faceInfoKept(face: Face): FaceInfo {
  let hash = -1;
  try {
    // (The face's own hash, as replicad reads it: asked of the kernel's handle directly - HashCode on it - there is
    // no such thing in this build, so nothing was ever found again and every face was measured anew each time.)
    hash = face.hashCode;
    for (const kept of [infosNow, infosWas]) {
      const hit = kept.get(hash)?.find((x) => !x.face.IsNull() && x.face.IsEqual(face.wrapped));
      if (hit) {
        if (kept === infosWas) keepInfo(hash, hit);
        return hit.info;
      }
    }
  } catch {
    // Measured, below.
  }
  const info = faceInfo(face);
  if (hash >= 0) keepInfo(hash, { face: face.wrapped as never, info });
  return info;
}
function keepInfo(hash: number, entry: { face: { IsEqual(o: unknown): boolean; IsNull(): boolean }; info: FaceInfo }): void {
  // (Not for ever: the faces of bodies long gone are let go, two lots back.)
  if (infosKept >= 6000) {
    infosWas = infosNow;
    infosNow = new Map();
    infosKept = 0;
  }
  const list = infosNow.get(hash);
  if (list) list.push(entry);
  else infosNow.set(hash, [entry]);
  infosKept++;
}

/**
 * The length of an ellipse edge, from its two radii, summed in small pieces. (The kernel's own measure takes a whole
 * ellipse in one go: a 10 x 4 ellipse came out 46.156 long, not 46.026, and a 50 x 2 one 1.8% too long.)
 */
function ellipseLength(edge: Edge): number {
  const oc = getOC();
  const ad = new oc.BRepAdaptor_Curve(edge.wrapped as never);
  try {
    const el = ad.Ellipse();
    const [a, b] = [el.MajorRadius(), el.MinorRadius()];
    const [u0, u1] = [ad.FirstParameter(), ad.LastParameter()];
    el.delete();
    const speed = (u: number) => Math.hypot(a * Math.sin(u), b * Math.cos(u));
    // Five-point Gauss in each piece, the pieces doubled until the sum holds still.
    const X = [0, -0.5384693101056831, 0.5384693101056831, -0.906179845938664, 0.906179845938664];
    const W = [0.5688888888888889, 0.47862867049936647, 0.47862867049936647, 0.23692688505618908, 0.23692688505618908];
    const sum = (n: number) => {
      let s = 0;
      const h = (u1 - u0) / n;
      for (let i = 0; i < n; i++) {
        const m = u0 + h * (i + 0.5);
        for (let k = 0; k < 5; k++) s += W[k] * speed(m + (h / 2) * X[k]);
      }
      return (s * Math.abs(h)) / 2;
    };
    let was = sum(16);
    for (let n = 32; n <= 4096; n *= 2) {
      const now = sum(n);
      if (Math.abs(now - was) <= 1e-12 * now) return now;
      was = now;
    }
    return was;
  } catch {
    return edge.length;
  } finally {
    ad.delete();
  }
}

function edgeInfo(edge: Edge): EdgeInfo {
  const info: EdgeInfo = {
    mid: edge.pointAt(0.5).toTuple() as Vec3,
    dir: norm(edge.tangentAt(0.5).toTuple() as Vec3),
    length: edge.geomType === "ELLIPSE" ? ellipseLength(edge) : edge.length,
    start: edge.startPoint.toTuple() as Vec3,
    end: edge.endPoint.toTuple() as Vec3,
    type: edge.geomType,
  };
  return info;
}

/**
 * For a step made from a sketch (an extrusion, a revolve): which of its faces
 * a face is - the sketch curve its surface was drawn out of ("line3:0": the
 * curve's id and which piece of it), or an end ("cap:0" on the sketch's plane,
 * "cap:1" away from it, and the curve nearest its middle). Told from the face
 * as it is, so a face trimmed or cut by later steps still says the same.
 */
function originsOf(f: Feature, ctx: Ctx): OriginOf | undefined {
  // A shell's inside walls: named by the face of the body each lies behind ("wall:E|r:1"), where that face's own
  // name is known. Told apart only by where they were, a round on an inside corner went to another corner when the
  // box was made bigger.
  if (f.type === "shell") {
    const src = shellSources.get(f.id);
    if (!src?.length || (f.faces.length && ctx.freeforms.has(f.body))) return undefined;
    const t = Math.abs(f.thickness);
    return (face, back) => {
      const p = face.pointOnSurface(0.5, 0.5);
      let at = p.toTuple() as Vec3;
      const nv = face.normalAt(p);
      let n = norm(nv.toTuple() as Vec3);
      p.delete();
      nv.delete();
      if (back) ((at = back(at)), (n = norm(back(n, true))));
      let best: string | null = null;
      let bd = Infinity;
      for (const x of src) {
        if (Math.abs(dot(n, x.n)) < 0.9) continue;
        const d = Math.min(dist(sub(at, scale(n, t)), x.p), dist(add(at, scale(n, t)), x.p));
        if (d < bd) [best, bd] = [x.name, d];
      }
      return best;
    };
  }
  // A round's or a bevel's faces: named by the edge each was made on (the faces that edge lay between). Told apart
  // only by where they were, a bevel on the top rim of a rounded corner went to the bottom rim when the block was made
  // taller.
  if (f.type === "fillet" || f.type === "chamfer") {
    const rounded = roundedEdges.get(f.id);
    if (!rounded?.length) return undefined;
    return (face, back) => {
      const p = face.pointOnSurface(0.5, 0.5);
      let at = p.toTuple() as Vec3;
      p.delete();
      if (back) at = back(at);
      let best: string | null = null;
      let bd = Infinity;
      for (const r of rounded)
        for (let k = 0; k + 1 < r.pts.length; k++) {
          const [a, b] = [r.pts[k], r.pts[k + 1]];
          const ab = sub(b, a);
          const t = Math.max(0, Math.min(1, dot(sub(at, a), ab) / (dot(ab, ab) || 1)));
          const d = dist(at, add(a, scale(ab, t)));
          if (d < bd) [best, bd] = [r.name, d];
        }
      return best;
    };
  }
  // A pattern's copies of a hole or of features: which copy a face is, the one whose place is nearest it ("copy:2").
  // Told apart only by where they were, a chamfer on the third hole's rim went to another hole when the spacing changed.
  if (f.type === "transform" && (f.hole || f.steps?.length)) {
    const rep = ctx.repeats.get(f.id);
    const places = f.hole ? holeCopies.get(f.id) : rep?.maps.map((m) => ({ p: applyAffine(m, rep.at), d: null }));
    if (!places?.length) return undefined;
    return (face, back) => {
      const p = face.pointOnSurface(0.5, 0.5);
      let at = p.toTuple() as Vec3;
      p.delete();
      if (back) at = back(at);
      let best = 0;
      let bd = Infinity;
      places.forEach((c, k) => {
        const v = sub(at, c.p);
        const d = c.d ? len(sub(v, scale(c.d, dot(v, c.d)))) : len(v);
        if (d < bd) [best, bd] = [k, d];
      });
      return `copy:${best + 1}`;
    };
  }
  if ((f.type !== "extrude" && f.type !== "revolve") || f.source.kind !== "profile") return undefined;
  if (f.type === "extrude" && f.taper !== undefined && Math.abs(f.taper - 1) > 1e-9) return undefined;
  const s = profileSketch(ctx, f.source.sketch);
  if (!s) return undefined;
  // The curves round the shapes it was made from (all of the sketch's, when not known).
  const ids = new Set(f.source.regions.flatMap((r) => r.k ?? []));
  const known = f.source.regions.every((r) => r.k?.length);
  // (A side of a shape since taken apart into lines is one of that shape's curves still.)
  const curves = s.entities.filter((e) => !e.construction && (!known || ids.has(e.id) || (e.was !== undefined && ids.has(e.was.slice(0, e.was.lastIndexOf(":"))))));
  if (!curves.length || curves.length > 400) return undefined;
  const { origin, normal } = s.plane;
  const n = norm(normal);
  const u = norm(s.plane.xDir);
  const v = norm(cross(n, u));
  const flat = (p: Vec3): [number, number] => [dot(sub(p, origin), u), dot(sub(p, origin), v)];
  const nearest = (q: [number, number]) => {
    let best: { key: string; d: number } | null = null;
    for (const e of curves) {
      const c = closestOnEntity(e, q);
      // (A side of a rectangle taken apart into lines: named as that side was, so the steps on its faces still find them.)
      if (!best || c.d < best.d) best = { key: e.was ?? `${e.id}:${c.prim}`, d: c.d };
    }
    return best!;
  };
  const axis = f.type === "revolve" ? resolveAxis(f.axis, ctx) : null;
  // A revolve's lines that lie on its axis (they make no face).
  const offAxis = (q: [number, number]) => {
    const v = sub(add(origin, add(scale(u, q[0]), scale(v2, q[1]))), axis!.origin);
    return len(sub(v, scale(axis!.dir, dot(v, axis!.dir))));
  };
  const v2 = v;
  const onAxis = new Set(axis ? curves.filter((e) => e.kind === "line" && offAxis(e.a) < 1e-6 && offAxis(e.b) < 1e-6).map((e) => `${e.id}:0`) : []);
  return (face, back) => {
    const p = face.pointOnSurface(0.5, 0.5);
    let at = p.toTuple() as Vec3;
    p.delete();
    let fn = face.geomType === "PLANE" ? norm(face.normalAt().toTuple() as Vec3) : null;
    // (A face of a body moved since: taken back to where this step made it.)
    if (back) {
      at = back(at);
      if (fn) fn = norm(back(fn, true));
    }
    if (axis) {
      // An end of a part turn: a flat face the axis lies in.
      if (fn && Math.abs(dot(fn, axis.dir)) < 1e-6 && Math.abs(dot(sub(at, axis.origin), fn)) < 1e-4) return `cap:${Math.abs(dot(fn, n)) > 0.999 ? 0 : 1}`;
      // Turned back into the sketch's plane (either side of the axis).
      const along = dot(sub(at, axis.origin), axis.dir);
      const foot = add(axis.origin, scale(axis.dir, along));
      const r = dist(at, foot);
      const out = norm(cross(n, axis.dir));
      const at2 = (r: number) => {
        const a = nearest(flat(add(foot, scale(out, r))));
        const b = nearest(flat(add(foot, scale(out, -r))));
        return a.d <= b.d ? a : b;
      };
      const best = at2(r);
      const flatRing = fn && Math.abs(dot(fn, axis.dir)) > 0.999;
      if (best.d < 1e-3 + r * 1e-6 && !(flatRing && onAxis.has(best.key))) return best.key;
      // A flat face square to the axis (a washer's top, a knob's shoulder): the middle of its surface is on the axis -
      // in the hole, where no curve was found and the face had no name, or on the profile's line along the axis, which
      // then named every such face alike. Neither had its rims told apart: a round on a washer's top rim went to its
      // bottom rim when the washer was made thicker. Told by a point halfway across the face.
      if (flatRing) {
        const radii = face.edges.map((e) => {
          let m = e.pointAt(0.5).toTuple() as Vec3;
          e.delete();
          if (back) m = back(m);
          const v = sub(m, axis.origin);
          return len(sub(v, scale(axis.dir, dot(v, axis.dir))));
        });
        if (radii.length) {
          // (A disc has its rim alone: from its middle to the rim.)
          const [lo, hi] = [Math.min(...radii), Math.max(...radii)];
          const mid = (hi - lo > 1e-6 ? lo + hi : hi) / 2;
          const ring = at2(mid);
          if (ring.d < 1e-3 + mid * 1e-6) return ring.key;
        }
      }
      return null;
    }
    const q = flat(at);
    const hit = nearest(q);
    if (fn && Math.abs(dot(fn, n)) > 0.999) {
      const h = dot(sub(at, origin), n);
      return `cap:${Math.abs(h) < 1e-4 ? 0 : h > 0 ? 1 : 2}@${hit.key}`;
    }
    return hit.d < 1e-3 ? hit.key : null;
  };
}

/** Best-matching face for a stored signature (survives upstream edits). */
function resolveFace(body: Shape3D, ref: FaceRef, only?: (f: Face) => boolean): Face {
  const size = Math.sqrt(ref.area) || 1;
  let best: { face: Face; score: number } | null = null;
  // Only faces made by the step that made the one picked (see provenance.ts).
  let steps = ref.step ? faceSteps(body) : undefined;
  const faces = body.faces;
  // (Saved when a face on another body's plane was put down to that body's step: found by that.)
  const old = steps && !steps.includes(ref.step!) ? faceAliases(body) : undefined;
  if (old) steps = steps!.map((s, i) => old[i] ?? s);
  if (steps && !faces.some((_, i) => steps![i] === ref.step)) {
    // The step that made it makes no face here now (turned by 0, switched
    // off): the face that is plainly the same one - facing the same way within
    // a few degrees, its middle where it was, much the same size - else gone.
    let near: { face: Face; score: number } | null = null;
    for (const face of faces) {
      if (only && !only(face)) continue;
      const fi = faceInfoKept(face);
      const align = dot(fi.normal, ref.normal);
      const off = dist(fi.center, ref.center) / size;
      const grew = Math.abs(Math.log((fi.area + 1e-9) / (ref.area + 1e-9)));
      if (align < 0.99 || off > 0.25 || grew > 0.25) continue;
      const score = off + (1 - align) * 4 + grew;
      if (!near || score < near.score) near = { face, score };
    }
    if (near) return near.face;
    const twin = pushedTwin(faces, ref, size, only);
    if (twin) return twin;
    throw new Error(switchedOff.has(ref.step!) ? FACE_OFF : FACE_GONE);
  }
  // The one made from the same sketch curve, if that can be told: wherever it
  // is now. (Cut in two since: the nearer piece, below.)
  const origins = steps && ref.curve ? faceOrigins(body) : undefined;
  let curve = ref.curve;
  const sameAs = (c: string) => faces.filter((face, i) => steps![i] === ref.step && origins![i] === c && (!only || only(face)));
  let same = origins ? sameAs(curve!) : [];
  // The far end of an extrusion since turned to go the other way: still its far end.
  const turned = origins && !same.length ? otherEnd(curve!) : null;
  if (turned && !origins!.includes(curve!) && sameAs(turned).length) same = sameAs((curve = turned));
  if (same.length === 1) return same[0];
  for (const [i, face] of faces.entries()) {
    if (steps && steps![i] !== ref.step) continue;
    if (same.length && origins![i] !== curve) continue;
    if (only && !only(face)) continue;
    const fi = faceInfoKept(face);
    const align = dot(fi.normal, ref.normal);
    if (align < 0.5 && !same.length) continue;
    const score = dist(fi.center, ref.center) / size + (1 - align) * 4 + Math.abs(Math.log((fi.area + 1e-9) / (ref.area + 1e-9)));
    if (!best || score < best.score) best = { face, score };
  }
  if (!best) best = { face: pushedTwin(faces, ref, size, only)!, score: 0 };
  if (!best.face) throw new Error(FACE_GONE);
  return best.face;
}

/**
 * The face picked, pushed in or out since by a step put in before the pick was made (an Offset Face that failed
 * then and works now): the same outline, facing the same way, moved only along the way it faces. That step made it
 * anew, so it is not among its first step's faces any more.
 */
function pushedTwin(faces: Face[], ref: FaceRef, size: number, only?: (f: Face) => boolean): Face | null {
  let near: { face: Face; score: number } | null = null;
  for (const face of faces) {
    if (only && !only(face)) continue;
    const fi = faceInfoKept(face);
    if (dot(fi.normal, ref.normal) < 0.999) continue;
    const v = sub(fi.center, ref.center);
    const along = dot(v, ref.normal);
    const aside = Math.hypot(v[0] - along * ref.normal[0], v[1] - along * ref.normal[1], v[2] - along * ref.normal[2]) / size;
    const grew = Math.abs(Math.log((fi.area + 1e-9) / (ref.area + 1e-9)));
    if (aside > 0.02 || grew > 0.02) continue;
    const score = aside + grew + Math.abs(along) / size / 100;
    if (!near || score < near.score) near = { face, score };
  }
  return near?.face ?? null;
}

/** What a step says when what it was built on is gone (an earlier step was changed or switched off). */
const FACE_GONE = "The face it was built on is gone (something before it changed). Tap this step and pick the face again.";
const EDGE_GONE = "An edge it was built on is gone (something before it changed). Tap this step and pick the edges again.";
/** The same, when the step that made it is switched off: picking again would lose it once that step is back on. */
const FACE_OFF = "The face it was built on was made by a step that is switched off - turn that step back on in History.";
const EDGE_OFF = "An edge it was built on was made by a step that is switched off - turn that step back on in History.";

/**
 * How far apart two shapes are, as replicad's measureDistanceBetween has it - the same tool of the kernel's, asked the
 * same way - but the tool deleted as soon as it has answered. replicad's was left for JS to delete when it got round to
 * it, each holding both shapes till then: thousands of them on a gear's bevel (each of its 180 edges looked at from
 * both sides, and found again on the body).
 */
function distanceBetween(a: AnyShape, b: AnyShape): number {
  const tool = new (getOC() as any).BRepExtrema_DistShapeShape();
  try {
    tool.LoadS1(a.wrapped);
    tool.LoadS2(b.wrapped);
    tool.Perform();
    return tool.Value();
  } finally {
    tool.delete();
  }
}

/** `rounding`: for a fillet or chamfer - a seam (nothing to round) is never it. */
/** How far a point is from an edge (its curve, between its ends). */
function pointToEdge(p: Vec3, edge: Edge): number {
  const v = makeVertex(p);
  try {
    return distanceBetween(edge, v);
  } catch {
    return Infinity;
  } finally {
    v.delete();
  }
}

/** The edge (not a seam) whose curve runs through a picked edge's middle, along its direction (else null). */
function edgeByPlace(table: { edges: Edge[]; infoOf(i: number): EdgeInfo }, ref: EdgeRef, refDir: Vec3, seams?: boolean[]): Edge | null {
  let best: { edge: Edge; d: number } | null = null;
  for (const [i, edge] of table.edges.entries()) {
    if (seams?.[i]) continue;
    const ei = table.infoOf(i);
    const tol = Math.max(ref.length, ei.length) * 0.05;
    // (Too far for its middle to be on it at all.)
    if (dist(ei.mid, ref.mid) > ei.length / 2 + tol + 1e-9) continue;
    const d = pointToEdge(ref.mid, edge);
    if (!(d < tol) || (best && d >= best.d)) continue;
    // Along it there: the nearest of a few points on it, its direction.
    let k = 0;
    let kd = Infinity;
    for (let j = 0; j <= 20; j++) {
      const dj = dist(edge.pointAt(j / 20).toTuple() as Vec3, ref.mid);
      if (dj < kd) [k, kd] = [j, dj];
    }
    if (Math.abs(dot(norm(edge.tangentAt(k / 20).toTuple() as Vec3), refDir)) < 0.8) continue;
    best = { edge, d };
  }
  return best?.edge ?? null;
}

/**
 * A body's edges and where each is, measured once. Finding the picked edges of
 * a 300-edge chamfer measured all the body's edges again for each (300 x 1000
 * on a gear), and each measuring leaves engine objects only freed after the
 * rebuild: 1.5 GB, and the next rebuild ran out of memory.
 */
const edgeTables = new WeakMap<Shape3D, { wrapped: unknown; edges: Edge[]; info: (EdgeInfo | undefined)[] }>();
function edgeTable(body: Shape3D): { edges: Edge[]; infoOf(i: number): EdgeInfo } {
  let t = edgeTables.get(body);
  if (!t || t.wrapped !== body.wrapped) {
    const edges = body.edges;
    t = { wrapped: body.wrapped, edges, info: new Array(edges.length) };
    edgeTables.set(body, t);
  }
  const table = t;
  return { edges: table.edges, infoOf: (i) => (table.info[i] ??= edgeInfo(table.edges[i])) };
}

/**
 * A body's faces and each face's edges, listed once, with which faces have an edge of each hash. The checks before
 * a round or a bevel ask, for every picked edge and several times over, which faces it lies between: each asking went
 * through every face's edges again. Rounding a guitar's 40 frets spent most of each drag step there (the round itself
 * a tenth of it); bevelling a gear's 180 tooth edges, seconds. The lists handed out are only read, never changed.
 */
const besideTables = new WeakMap<Shape3D, { wrapped: unknown; faces: Face[]; edges: Edge[][]; byHash: Map<number, number[]> }>();
function besideTable(body: Shape3D): { faces: Face[]; edges: Edge[][]; byHash: Map<number, number[]> } {
  let t = besideTables.get(body);
  if (!t || t.wrapped !== body.wrapped) {
    const faces = body.faces;
    const edges = faces.map((fc) => fc.edges);
    const byHash = new Map<number, number[]>();
    edges.forEach((list, k) => {
      for (const x of list) {
        const h = x.hashCode;
        const at = byHash.get(h);
        if (!at) byHash.set(h, [k]);
        else if (at[at.length - 1] !== k) at.push(k);
      }
    });
    t = { wrapped: body.wrapped, faces, edges, byHash };
    besideTables.set(body, t);
  }
  return t;
}

/**
 * The faces of the body an edge lies on, in the body's own order: just what `body.faces.filter((fc) =>
 * fc.edges.some((x) => x.isSame(edge)))` gives (the same edge has the same hash), found by the edge's hash.
 */
function facesBeside(body: Shape3D, edge: Edge): Face[] {
  const t = besideTable(body);
  const at = t.byHash.get(edge.hashCode);
  return at ? at.filter((k) => t.edges[k].some((x) => x.isSame(edge))).map((k) => t.faces[k]) : [];
}

/** No corner along it: the two faces beside the edge look the same way at its middle (to about 3°). */
function smoothEdge(body: Shape3D, edge: Edge): boolean {
  const two = facesBeside(body, edge);
  if (two.length !== 2) return false;
  try {
    const mid = edge.pointAt(0.5);
    const [a, b] = two.map((fc) => {
      const n = fc.normalAt(mid);
      return norm([n.x, n.y, n.z]);
    });
    return Math.abs(dot(a, b)) > 0.9986;
  } catch {
    return false;
  }
}

/** An extrusion's far end named for the other side of its sketch ("…cap:1@…" for "…cap:2@…"); null: not a far end. */
function otherEnd(curve: string): string | null {
  const m = /^(.*\|)?cap:([12])@/.exec(curve);
  return m ? `${m[1] ?? ""}cap:${m[2] === "1" ? 2 : 1}@${curve.slice(m[0].length)}` : null;
}

/** An end's name: "…cap:1@r:0" (the step, which end, and the sketch curve nearest its middle). */
const CAP_NAME = /^((?:.*\|)?cap:\d)@.*$/;
/** Edge origins with each end named by its number alone (sorted, as saved). */
const capsLoose = (cs: string[]) => cs.map((c) => c.replace(CAP_NAME, "$1")).sort();
/** Which end of which step each end name is: the near one (on the sketch's plane) or the far one. */
function endsOf(cs: string[]): Map<string, "near" | "far"> {
  const out = new Map<string, "near" | "far">();
  for (const c of cs) {
    const m = /^(.*\|)?cap:(\d)@/.exec(c);
    if (m) out.set(m[1] ?? "", m[2] === "0" ? "near" : "far");
  }
  return out;
}

/**
 * The edges found for picked ones (`found[i]` for `refs[i]`), with the other pieces of any that is now shorter than
 * when it was picked: edges between the same two faces lying along where the picked edge ran (on its line, for a
 * straight one; within half its length of its middle, for a curved one).
 */
function withPieces(body: Shape3D, refs: EdgeRef[], found: (Edge | null)[], edges: Edge[]): Edge[] {
  const out = [...edges];
  refs.forEach((r, i) => {
    const e = found[i];
    if (!e || !(e.length < r.length * (1 - 1e-6))) return;
    const two = facesBeside(body, e);
    if (two.length !== 2) return;
    const dir = norm(r.dir);
    const tol = 1e-6 * Math.max(1, r.length);
    const straight = e.geomType === "LINE";
    for (const x of edgeTable(body).edges) {
      if (out.some((y) => y.isSame(x))) continue;
      const m = x.pointAt(0.5).toTuple() as Vec3;
      const off = sub(m, r.mid);
      const along = dot(off, dir);
      if (straight ? x.geomType !== "LINE" || len(sub(off, scale(dir, along))) > tol || Math.abs(along) > r.length / 2 + tol : dist(m, r.mid) > r.length / 2 + tol) continue;
      const f = facesBeside(body, x);
      if (f.length !== 2 || !f.every((a) => two.some((b) => b.isSame(a)))) continue;
      out.push(x);
    }
  });
  return out;
}

function resolveEdge(body: Shape3D, ref: EdgeRef, rounding = false): Edge {
  const size = ref.length || 1;
  // (Saved directions are of unit length; one that isn't - written by hand, or by a
  // script from a curve's raw tangent - made the likeness below go negative: any edge fitted.)
  const refDir = len(ref.dir) > 1e-12 ? norm(ref.dir) : ref.dir;
  let best: { edge: Edge; score: number } | null = null;
  // A piece of it, or what it's now a piece of (below): only when nothing else is
  // much the same edge - a lid made 20 wider had its corners' rounds go to the
  // long side its old middle now lay on.
  let piece: { edge: Edge; score: number } | null = null;
  // Last of all, one of the same steps lying the same way, whatever its length: the whole part made a lot smaller or
  // bigger by an earlier step (a bevel on a round's edge said the edge was gone when the part was made 5 times smaller).
  let resized: { edge: Edge; score: number } | null = null;
  // Only edges between faces made by the same steps as the one picked.
  let steps = ref.steps ? edgeSteps(body) : undefined;
  const seams = rounding && steps ? seamEdges(body) : undefined;
  const table = edgeTable(body);
  const all = table.edges;
  // (Saved with a face put down to another body's step: found by that.)
  if (steps && !steps.some((s, i) => sameSteps(s, ref.steps!) && !seams?.[i])) steps = oldEdgeSteps(body) ?? steps;
  if (steps && !all.some((_, i) => sameSteps(steps[i], ref.steps!) && !seams?.[i])) {
    // No edge between faces of those steps now: a later step took the faces over (a blade's
    // root, its face trimmed at the tip when it was one face, not when lofted straight in
    // pieces). Still there if an edge runs through where it was, the same way.
    const there = edgeByPlace(table, ref, refDir, seams);
    if (there) return there;
    throw new Error(ref.steps!.some((st) => switchedOff.has(st)) ? EDGE_OFF : EDGE_GONE);
  }
  // The one between the same two faces (by the sketch curves they came from), wherever it is now.
  const origins = steps && ref.curves ? edgeOrigins(body) : undefined;
  let curves = ref.curves;
  const isIt = (i: number) => !!origins?.[i] && sameSteps(origins[i]!, curves!) && !seams?.[i];
  let same = origins ? all.filter((_, i) => isIt(i)) : [];
  // An edge of the far end of an extrusion since turned to go the other way (10 up edited to 20 down): still
  // that end's edge. (Its end was named by the side of the sketch it is on: a rounding of five edges was left
  // on four - the fifth was looked for by place, and found an edge already taken.)
  if (origins && !same.length && curves!.some((c) => otherEnd(c))) {
    const turned = curves!.map((c) => otherEnd(c) ?? c).sort();
    const has = (cs: string[]) => origins.some((o, i) => !!o && sameSteps(o, cs) && !seams?.[i]);
    const ends = (c: string) => origins.some((o) => !!o && o.includes(c));
    if (has(turned) && !curves!.some((c) => otherEnd(c) && ends(c))) {
      curves = turned;
      same = all.filter((_, i) => isIt(i));
    }
  }
  // An end of an extrusion is named with the sketch curve nearest its middle ("cap:1@r:2"): which curve that is
  // changes with the sketch's proportions, or a cut across the end. Still that end: by its number alone. (A rounding
  // of a block's top edge went to its bottom edge when the block was made wider and taller.)
  let isOne = isIt;
  if (origins && !same.length && curves!.some((c) => CAP_NAME.test(c))) {
    const want = capsLoose(curves!);
    const one = (i: number) => !!origins[i] && !seams?.[i] && sameSteps(capsLoose(origins[i]!), want);
    const found = all.filter((_, i) => one(i));
    if (found.length) ((same = found), (isOne = one));
  }
  // Both faces it lay between are still there, but they no longer meet (the corner cut away by a notch, or
  // rounded by a step put in before): the edge is gone. Looked for by place, it went to another edge of the same
  // step - a round of a box's four corners with one notched away rounded three and said nothing.
  if (origins && !same.length && curves!.length === 2) {
    const fs = faceSteps(body)!;
    const fo = faceOrigins(body)!;
    const loose = (c: string) => c.replace(CAP_NAME, "$1");
    const there = new Set(fo.map((o, i) => (o === undefined ? "" : loose(`${fs[i]}|${o}`))));
    if (curves!.every((c) => there.has(loose(c)))) throw new Error(ref.steps!.some((st) => switchedOff.has(st)) ? EDGE_OFF : EDGE_GONE);
  }
  if (same.length === 1) return same[0];
  // Nor, looked for by place, an edge of the other end of the same step: the near end's for the far end's.
  const ends = endsOf(curves ?? []);
  const otherSide = (i: number) => {
    if (!ends.size || !origins?.[i]) return false;
    const mine = endsOf(origins[i]!);
    return [...mine].some(([k, side]) => ends.has(k) && ends.get(k) !== side);
  };
  for (const [i, edge] of all.entries()) {
    if (steps && !sameSteps(steps[i], ref.steps!)) continue;
    if (same.length && !isOne(i)) continue;
    if (seams?.[i]) continue;
    if (!same.length && otherSide(i)) continue;
    const ei = table.infoOf(i);
    const align = Math.min(1, Math.abs(dot(ei.dir, refDir)));
    const like = (1 - align) * 2 + Math.abs(Math.log((ei.length + 1e-9) / (ref.length + 1e-9)));
    // Picked with its steps, the candidates are edges of the same kind: the
    // nearest is it, however far a resize moved it (a 3 mm lid's corner edges,
    // 20 mm out when the lid was made 40 wider, were "gone") - if it's still
    // much the same edge (the lid made round: its 3 mm corners aren't the rim circles).
    if (steps && like > 1.5 && !same.length) {
      // A piece of this edge when picked (a blade's root cut in two where the hub's seam
      // crossed it, whole once the blade moved), or the whole of what's now in pieces:
      // its middle lies on (or right by) this one.
      const ratio = ei.length / ref.length;
      if (align > 0.995 && ratio > 0.05 && ratio < 20) {
        const far = dist(ei.mid, ref.mid) / size;
        if (!resized || far < resized.score) resized = { edge, score: far };
      }
      if (ei.length < ref.length && ei.length > ref.length * 0.05) continue;
      const near = pointToEdge(ref.mid, edge);
      if (!(near < Math.max(ref.length, ei.length) * 0.05)) continue;
      const score = near / size;
      if (!piece || score < piece.score) piece = { edge, score };
      continue;
    }
    const score = dist(ei.mid, ref.mid) / size + like;
    if (!best || score < best.score) best = { edge, score };
  }
  best ??= piece ?? resized;
  // Without steps, only one close by.
  if (!best || (!steps && best.score > 3)) throw new Error(EDGE_GONE);


  return best.edge;
}

// ------------------------------------------------------------------- meshing

/** The triangles and edge lines of a body, as the view shows them. */
/**
 * Bodies that are another body moved, turned or mirrored (a Move step, a
 * pattern's copies): their mesh is that body's, moved the same way - meshed
 * again, a fan's rotated casing took 3 s, and a pattern meshed every copy.
 * (The faces and edges come in the same order: the shape is the same. Not
 * so for a copy mended as it was made - see mendFlatFaces: a step that moved
 * one leaves it out of movedFrom, and a moved mesh that doesn't fit the
 * shape's faces and edges is never used - see fitsShape.)
 */
// (The body it was moved from held weakly: a chain of moves mustn't keep every earlier body alive.)
const movedFrom = new WeakMap<Shape3D, { from: WeakRef<Shape3D>; m: Affine; flip: boolean }>();
function movedMesh(shape: Shape3D) {
  const mv = movedFrom.get(shape);
  const was = mv?.from.deref();
  const src = was && (meshCache.get(was) ?? drawMeshes.get(was));
  if (!mv || !src) return null;
  const { m, flip } = mv;
  const at = (a: Float32Array, normal: boolean) => {
    const out = new Float32Array(a.length);
    for (let i = 0; i < a.length; i += 3) {
      const [x, y, z] = [a[i], a[i + 1], a[i + 2]];
      for (let r = 0; r < 3; r++) out[i + r] = m[r * 4] * x + m[r * 4 + 1] * y + m[r * 4 + 2] * z + (normal ? 0 : m[r * 4 + 3]);
    }
    return out;
  };
  let triangles = src.indices;
  if (flip) {
    // Mirrored: each triangle the other way round, or it faces inward.
    triangles = new Uint32Array(src.indices);
    for (let i = 0; i < triangles.length; i += 3) [triangles[i + 1], triangles[i + 2]] = [triangles[i + 2], triangles[i + 1]];
  }
  return {
    m: { vertices: at(src.positions, false), normals: at(src.normals, true), triangles, faceGroups: src.faceGroups },
    e: { lines: at(src.edgePositions, false), edgeGroups: src.edgeGroups },
  };
}

function meshLines(shape: Shape3D, fresh = false): { m: ReturnType<typeof meshFaces>; e: ReturnType<typeof meshEdgeLines>; moved?: true } {
  const moved = fresh ? null : movedMesh(shape);
  if (moved) return { ...moved, moved: true };
  // (About its size is enough for how fine to draw it: the exact box of a curved body takes up to a second.)
  const diag = sizeOf(shape);
  // (Never finer than 1/50 000 of its size: a 100 m arc at 0.1 mm is millions of triangles.)
  const tolerance = Math.max(Math.min(0.1, Math.max(0.001, diag * 0.0008)), diag * 2e-5);
  const angularTolerance = 0.25;
  const m = meshFaces(shape, tolerance, angularTolerance);
  const e = meshEdgeLines(shape, tolerance, angularTolerance);
  meshOff(shape);
  // A face made freeform is many patches, smooth across the lines between
  // them: those lines aren't edges to show or pick (drawn as nothing).
  const made = edgeSteps(shape);
  if (made && smoothSteps.size && e.edgeGroups.reduce((n, g) => n + g.count, 0) * 3 === e.lines.length) {
    const seams = seamEdges(shape);
    e.edgeGroups.forEach((g, i) => {
      if (made[i]?.length !== 1 || !smoothSteps.has(made[i][0]) || seams[i]) return;
      for (let k = 1; k < g.count; k++) for (let c = 0; c < 3; c++) e.lines[(g.start + k) * 3 + c] = e.lines[g.start * 3 + c];
    });
  }
  return { m, e };
}

/**
 * A mesh for a shape, as its faces and edges are: one moved from another body that has a line or a face more or
 * fewer than the shape (each line would be picked as the next edge, or a face as the next face) is made again.
 */
function fitsShape(made: ReturnType<typeof meshLines>, shape: Shape3D, faces: number, edges: number): ReturnType<typeof meshLines> {
  if (!made.moved || (made.m.faceGroups.length === faces && made.e.edgeGroups.length === edges)) return made;
  return meshLines(shape, true);
}

/**
 * For a drawing: the mesh with only what the drawing reads (the faces' and
 * edges' kinds) - the view's own when it has it. The model drawn without its
 * threads is bodies the view never showed: its full mesh took seconds more.
 */
const drawMeshes = new WeakMap<Shape3D, BodyMesh>();
function drawingMesh(id: string, shape: Shape3D): BodyMesh {
  const have = meshCache.get(shape) ?? drawMeshes.get(shape);
  if (have) return { ...have, id, name: id };
  const faceList = shape.faces;
  const edgeList = shape.edges;
  const { m, e } = fitsShape(meshLines(shape), shape, faceList.length, edgeList.length);
  const mesh: BodyMesh = {
    id,
    name: id,
    key: meshKey++,
    positions: new Float32Array(m.vertices),
    normals: new Float32Array(m.normals),
    indices: new Uint32Array(m.triangles),
    faceGroups: m.faceGroups.map((g, i) => ({ start: g.start, count: g.count, face: i })),
    edgePositions: new Float32Array(e.lines),
    edgeGroups: e.edgeGroups.map((g, i) => ({ start: g.start, count: g.count, edge: i })),
    faces: faceList.map((f) => ({ type: f.geomType }) as FaceInfo),
    edges: edgeList.map((x) => ({ type: x.geomType }) as EdgeInfo),
    openEdges: [],
  };
  drawMeshes.set(shape, mesh);
  return mesh;
}

function meshBody(id: string, name: string, shape: Shape3D): BodyMesh {
  const cached = meshCache.get(shape);
  if (cached) return { ...cached, id, name };
  const faceList = shape.faces;
  const edgeList = shape.edges;
  const { m, e } = fitsShape(meshLines(shape), shape, faceList.length, edgeList.length);
  // Group order matches shape.faces / shape.edges order (verified); ids are hashes.
  const mesh: BodyMesh = {
    id,
    name,
    key: meshKey++,
    positions: new Float32Array(m.vertices),
    normals: new Float32Array(m.normals),
    indices: new Uint32Array(m.triangles),
    faceGroups: m.faceGroups.map((g, i) => ({ start: g.start, count: g.count, face: i })),
    edgePositions: new Float32Array(e.lines),
    edgeGroups: e.edgeGroups.map((g, i) => ({ start: g.start, count: g.count, edge: i })),
    faces: faceList.map((f, i) => ({ ...faceInfoKept(f), step: faceSteps(shape)?.[i], curve: faceOrigins(shape)?.[i], ...(faceAliases(shape)?.[i] ? { was: faceAliases(shape)![i] } : {}) })),
    edges: edgeList.map((e, i) => ({ ...edgeInfo(e), steps: edgeSteps(shape)?.[i], curves: edgeOrigins(shape)?.[i], ...(oldEdgeSteps(shape) ? { was: oldEdgeSteps(shape)![i] } : {}), ...(seamEdges(shape)[i] ? { seam: true } : {}) })),

    openEdges: openEdges(shape),
  };
  meshCache.set(shape, mesh);
  return mesh;
}

/**
 * Edges used by fewer than two faces: the body is not closed (watertight)
 * there. Imported meshes and failed operations are the usual cause.
 */
// ------------------------------------------------------------------- helpers

/**
 * A face/edge/corner edit must not tear the body open: when the result has
 * gaps the body didn't have, the step stops with a message instead of
 * leaving a body with holes for the next steps to build on.
 */
/** How many faces are next to nothing in area (leftovers of an edit, not real faces). */
function slivers(s: Shape3D): number {
  const areas = s.faces.map((f) => measureArea(f));
  const total = areas.reduce((a, b) => a + b, 0);
  return areas.filter((a) => a < Math.max(1e-9, total * 1e-7)).length;
}

/**
 * The bodies an edit may change: the ones it names - and, for a solid made
 * from a sketch or face that joins/cuts whatever it runs into, all of them.
 */
function touchedBodies(f: Feature, ctx: Ctx, all = true): string[] {
  const named = new Set<string>();
  const walk = (v: unknown, key = ""): void => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x, key));
    if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, k);
      return;
    }
    if (typeof v === "string" && (key === "body" || key === "bodies" || key === "target" || key === "tools")) named.add(v);
  };
  walk(f);
  const mode = (f as { mode?: string }).mode;
  if (all && (f.type === "extrude" || f.type === "revolve" || f.type === "sweep" || f.type === "loft") && mode && mode !== "new") for (const id of ctx.bodies.keys()) named.add(id);
  return [...named].filter((id) => ctx.bodies.has(id));
}

/** Does a flat shape in a plane through the axis reach both sides of it? */
function crossesAxis(face: Face, origin: Vec3, dir: Vec3): boolean {
  const n = norm(face.normalAt().toTuple() as Vec3);
  if (Math.abs(dot(n, dir)) > 1e-6) return false; // tilted to the axis: not this question
  const side = cross(dir, n);
  let lo = 0, hi = 0;
  for (const e of face.edges)
    for (const k of [0, 0.25, 0.5, 0.75, 1]) {
      const d = dot(sub(e.pointAt(k).toTuple() as Vec3, origin), side);
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
  const tol = Math.max(1e-6, (hi - lo) * 1e-6);
  return lo < -tol && hi > tol;
}

/**
 * A pattern's count, held to what a phone can build: a typo (3000 for 30)
 * stops at once with a message, not after minutes (and again each time the
 * project is opened).
 */
const MAX_COPIES = 1000;
function patternCount(n: number): void {
  if (!(n >= 1) || !Number.isFinite(n)) throw new Error("The count must be 2 or more");
  if (n > MAX_COPIES) throw new Error(`${Math.round(n)} copies is too many - up to ${MAX_COPIES} at once`);
  // (A count from a variable that works out to 1 made no copies, with no word.)
  if (n <= 1) editNotes.push("The count is 1, so there are no copies - make it 2 or more.");
}

/**
 * A circular pattern turned `turn` degrees a step: refused where a copy comes round onto the first or onto another.
 * (Over more than a full turn, 3 copies over 720 degrees were three bodies in one place, with no word.)
 */
function turnsApart(turn: number, count: number, what: "copies" | "holes"): void {
  for (let k = 1; k < count; k++) {
    const off = (((turn * k) % 360) + 360) % 360;
    if (Math.min(off, 360 - off) < 1e-6) throw new Error(`The ${what} would sit on each other: that angle comes round past a full turn - keep it to 360 or less`);
  }
}

/**
 * Picked edges in runs to round one after another - or null when they can all be rounded at once, as nearly always.
 *
 * Two edges that run on from each other in one line are taken by the kernel as one edge to round, whatever is
 * either side of them. A block's upright corner with a slanting cut down its upper half is two such edges: the lower
 * between the left wall and the front, the upper between the left wall and the cut's slanting wall. Rounded as one,
 * the kernel made the lower round, a short piece of the upper, and between them a swooping surface down the slanting
 * wall. Rounded one after the other they are two plain
 * rounds, each the size asked. So: edges that meet end to end going the same way, with a wall beside one that is
 * not a wall beside the other and does not run on smoothly into it, are put in different runs.
 */
function edgesApart(body: Shape3D, edges: Edge[]): Edge[][] | null {
  if (edges.length < 2 || edges.length > 12) return null;
  const P = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
  const size = sizeOf(body);
  const tol = size * 1e-6;
  const info = edges.map((e) => ({ e, a: P(e.startPoint), b: P(e.endPoint), faces: facesBeside(body, e) }));
  // Which run each is in: together to begin with, apart where two of them meet as said above.
  const apart: [number, number][] = [];
  for (let i = 0; i < info.length; i++)
    for (let j = i + 1; j < info.length; j++) {
      const [u, v] = [info[i], info[j]];
      const at = [u.a, u.b].find((p) => dist(p, v.a) < tol || dist(p, v.b) < tol);
      if (!at) continue;
      // Going the same way where they meet (one line, or one smooth curve).
      const tu = norm(P(u.e.tangentAt(dist(at, u.a) < tol ? 0 : 1)));
      const tv = norm(P(v.e.tangentAt(dist(at, v.a) < tol ? 0 : 1)));
      if (Math.abs(dot(tu, tv)) < 0.9999) continue;
      // A wall of one that is no wall of the other, and turns away from each of the other's walls there.
      const turns = (fc: Face, others: Face[]) =>
        !others.some((o) => o.isSame(fc)) &&
        others.every((o) => {
          try {
            return Math.abs(dot(norm(P(fc.normalAt(at))), norm(P(o.normalAt(at))))) < Math.cos((2 * Math.PI) / 180);
          } catch {
            return false;
          }
        });
      if (u.faces.some((fc) => turns(fc, v.faces)) || v.faces.some((fc) => turns(fc, u.faces))) apart.push([i, j]);
    }
  if (!apart.length) return null;
  // The fewest runs: each edge in the first run that has none it must be apart from.
  const runs: number[][] = [];
  info.forEach((_, i) => {
    const run = runs.find((r) => !r.some((k) => apart.some(([x, y]) => (x === i && y === k) || (x === k && y === i))));
    if (run) run.push(i);
    else runs.push([i]);
  });
  return runs.length > 1 ? runs.map((r) => r.map((i) => edges[i])) : null;
}

/**
 * Straight edges between flat faces, bevelled by `d` along each face: the wedge at each edge cut off (a prism on a
 * triangle - the edge, and the two lines `d` in from it on its faces - run `past` times `d` beyond the edge's ends:
 * past them where the body ends there, 0 where it goes on). Throws
 * where an edge is not such a one, or is a hollow corner (a bevel there adds, it does not cut).
 */
function planeChamfer(body: Shape3D, edges: Edge[], d: number, past = 1): Shape3D {
  const P = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
  let out = body;
  for (const e of edges) {
    const two = facesBeside(body, e);
    if (e.geomType !== "LINE" || two.length !== 2 || two.some((fc) => fc.geomType !== "PLANE")) throw new Error("not a straight edge between flat faces");
    const [a, b] = [P(e.startPoint), P(e.endPoint)];
    const t = norm(sub(b, a));
    const mid = scale(add(a, b), 0.5);
    // Each face's way in from the edge, along the face.
    const [u1, u2] = two.map((fc) => {
      const u = norm(cross(norm(P(fc.normalAt())), t));
      return dot(sub(P(fc.center), mid), u) < 0 ? scale(u, -1) : u;
    });
    // (A twentieth of the bevel in from the edge: a thousandth was within what a body rounded before allows its
    // faces to be off by - neither side was told to be inside, and the bevel was not cut.)
    const eps = Math.max(1e-4, d * 0.05);
    const inward = norm(add(u1, u2));
    const [inn, outer] = insideOf(body, [add(mid, scale(inward, eps)), sub(mid, scale(inward, eps))]);
    if (!inn || outer) throw new Error("a hollow corner");
    const from = sub(a, scale(t, d * past));
    const q = (v: Vec3): Vec3 => add(from, v);
    const tool = basicFaceExtrusion(makePolygon([q(scale(u1, d)), q(scale(add(u1, u2), -d)), q(scale(u2, d))]), new Vector(scale(t, dist(a, b) + 2 * d * past))) as Shape3D;
    out = out.cut(tool) as Shape3D;
  }
  return out;
}

/**
 * How far apart a body's edges really are from the corners they are said to meet at: the farthest any edge's end
 * lies from the nearest corner point. (How loose a corner is *allowed* to be, see looseness, can be far more than
 * how loose it is: the kernel marks a corner where several rounds meet as good to within millimetres while its
 * edges end within a hair of it.)
 */
function realGap(s: Shape3D): number {
  const oc = getOC();
  const pts: Vec3[] = [];
  const ex = new oc.TopExp_Explorer(s.wrapped, oc.TopAbs_ShapeEnum.TopAbs_VERTEX, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  try {
    for (; ex.More(); ex.Next()) {
      const p = oc.BRep_Tool.Pnt(oc.TopoDS.Vertex(ex.Current()));
      pts.push([p.X(), p.Y(), p.Z()]);
      p.delete();
    }
  } finally {
    ex.delete();
  }
  let most = 0;
  for (const e of s.edges) {
    for (const end of [e.startPoint, e.endPoint]) {
      const q = end.toTuple() as Vec3;
      let near = Infinity;
      for (const p of pts) near = Math.min(near, dist(p, q));
      if (near < Infinity) most = Math.max(most, near);
    }
  }
  return most;
}

/** How far off a body's loosest corner is allowed to be (the biggest tolerance of its vertices): next to nothing on a clean one. */
function looseness(s: Shape3D): number {
  const oc = getOC();
  const ex = new oc.TopExp_Explorer(s.wrapped, oc.TopAbs_ShapeEnum.TopAbs_VERTEX, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  let most = 0;
  try {
    for (; ex.More(); ex.Next()) {
      const item = ex.Current();
      const v = oc.TopoDS.Vertex(item);
      most = Math.max(most, oc.BRep_Tool.Tolerance(v));
      v.delete();
      item.delete();
    }
  } finally {
    ex.delete();
  }
  return most;
}

/**
 * Runs of edges worked one run after another (`work` rounds or bevels a body's edges): the body after one run is the
 * body the next is worked on, its edges found again there. In the order given, or the other way round - which run
 * must go first depends on the shape (the upper edge before the lower, in the case above). Null if neither works:
 * the caller does them all at once, as before.
 */
function oneAfterAnother(body: Shape3D, runs: Edge[][], work: (body: Shape3D, edges: Edge[]) => Shape3D): Shape3D | null {
  const P = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
  const tol = sizeOf(body) * 1e-6;
  const ends = runs.map((run) => run.map((e) => [P(e.startPoint), P(e.endPoint)] as [Vec3, Vec3]));
  // An edge of the first body, on a later one: the same two ends, or - trimmed by a round before it - what is left
  // of it, on its line.
  const again = (now: Shape3D, [a, b]: [Vec3, Vec3]): Edge | null => {
    const d = norm(sub(b, a));
    const span = dist(a, b);
    const on = (p: Vec3) => {
      const t = dot(sub(p, a), d);
      return t > -tol && t < span + tol && dist(p, add(a, scale(d, t))) < tol * 10;
    };
    let best: { e: Edge; len: number } | null = null;
    for (const e of now.edges) {
      if (e.geomType !== "LINE") continue;
      const [p, q] = [P(e.startPoint), P(e.endPoint)];
      const len = dist(p, q);
      if (on(p) && on(q) && len > span * 0.05 && (!best || len > best.len)) best = { e, len };
    }
    return best?.e ?? null;
  };
  // (Straight edges only: what is left of a curved one cannot be told as simply.)
  if (runs.some((run) => run.some((e) => e.geomType !== "LINE"))) return null;
  for (const order of [runs.map((_, i) => i), runs.map((_, i) => runs.length - 1 - i)]) {
    try {
      let now = body;
      for (const k of order) {
        const list = k === order[0] ? runs[k] : ends[k].map((x) => again(now, x));
        if (list.some((e) => !e)) throw new Error("gone");
        now = work(now, list as Edge[]);
        if (!shapeValid(now) || subShapes(now, "SOLID").length !== 1) throw new Error("not sound");
      }
      return now;
    } catch (err) {
      if (isFault(err)) throw err;
    }
  }
  return null;
}

/** Edits that change a solid in place (their results are checked). */
const GUARDED = new Set<string>(["extrude", "revolve", "sweep", "loft", "boolean", "fillet", "chamfer", "shell", "moveFace", "scaleFace", "replaceFace", "deleteGeom", "split", "connect", "hole", "boss", "snap", "lip", "rib"]);
/** Edits that must not break a body into pieces (cuts and booleans may). */
const NO_SPLIT = new Set<string>(["fillet", "chamfer", "shell", "moveFace", "scaleFace", "replaceFace", "deleteGeom"]);

/**
 * The result of an edit must be a solid like the one it changed: crumbs a
 * cut left behind are swept away, a hollow left as loose surfaces is made a
 * solid, an inside-out one is turned right - and anything still broken
 * (invalid, hair-thin faces, split by an edit that shouldn't split) makes the
 * step stop with a message instead of leaving a damaged body to build on.
 */
const EDGES_CLASH = "That size is too big here: the @ run into each other or past a face (a wall thinner than two of them?) - try a smaller one";

/** A step that took the whole body away. */
const NOTHING_LEFT = "That edit would leave nothing solid";
function guardEdit(before: Shape3D | undefined, after: Shape3D, mayPart: boolean, mendTears = true): Shape3D | null {
  // (The kernel's handles to the solids looked at, each holding its solid: let go of once done.)
  const held: { delete(): void }[] = [];
  try {
    return guardEditHeld(held, before, after, mayPart, mendTears);
  } finally {
    for (const h of held) h.delete();
  }
}
function guardEditHeld(held: { delete(): void }[], before: Shape3D | undefined, after: Shape3D, mayPart: boolean, mendTears: boolean): Shape3D | null {
  const oc = getOC();
  const hold = <T extends { delete(): void }>(list: T[]): T[] => {
    held.push(...list);
    return list;
  };
  // A new body (made by this edit): held to being a good solid, like an edited one.
  const was = before ? solidCount(before) : Math.max(1, solidCount(after));
  // Not a solid before (an imported mesh, a sheet): nothing to hold it to.
  if (!was) return after;
  // (Volumes here to a thousandth: they tell dust from a body and inside out from right way out. To a millionth
  // they took seconds on a curved body - on every step that changed it.)
  const about = (s: Shape3D) => volumes.get(s) ?? quickVolume(s);
  const v0 = before ? Math.abs(about(before)) : 0;
  let solids = hold(subShapes(after, "SOLID"));
  if (!solids.length) {
    // A hollow (outer skin + inner skin) left as loose skins: one solid with a void.
    const shells = hold(subShapes(after, "SHELL"));
    if (!shells.length) throw new Error("That edit would leave nothing solid");
    const mk = new oc.BRepBuilderAPI_MakeSolid();
    for (const sh of shells) mk.Add(sh);
    const solid = mk.Solid();
    oc.BRepLib.OrientClosedSolid(solid);
    mk.delete();
    solids = hold([solid]);
    after = cast(solid) as Shape3D;
  }
  // A lump inside out among the others: the cut went wrong.
  // (One solid: the body itself - its volume, worked out once.)
  // (Or a group holding that one solid and nothing else, as a cut gives back: the same volume, likely known already.)
  const one = solids.length === 1 && (after instanceof Solid || distinctCount(after.wrapped, "FACE") === distinctCount(solids[0], "FACE"));
  const signed = one ? [about(after)] : solids.map((x) => quickVolume(cast(x) as Shape3D));
  if (solids.length > 1 && signed.some((v) => v < 0) && signed.some((v) => v > 0)) throw new Error("That edit would damage the body - try a different value");
  // Crumbs: lumps far smaller than the rest (left between coincident faces).
  const vols = signed.map((v) => Math.abs(v));
  const total = vols.reduce((a, b) => a + b, 0);
  // All of it cut away but dust: no body left.
  if (before && total < v0 * 1e-6) return null;
  const keep = solids.filter((_, i) => vols[i] > total * 1e-5);
  if (!keep.length) throw new Error("That edit would leave nothing solid");
  if (keep.length < solids.length) {
    if (keep.length === 1) after = cast(keep[0]) as Shape3D;
    else after = makeCompound(keep.map((x) => cast(x))) as Shape3D;
    solids = keep;
  }
  if (!mayPart && solids.length > was) throw new Error("That would break the body into pieces - try a smaller value");
  // Inside out (negative volume): turn it right - on a copy (its faces may be
  // shared with earlier steps' results, which must never change).
  if (about(after) < 0) {
    after = deepCopy(after);
    solids = hold(subShapes(after, "SOLID"));
    for (const x of solids) oc.BRepLib.OrientClosedSolid(x);
    if (quickVolume(after) < 0) throw new Error("That edit would turn the body inside out");
  }
  // Something wrong with it: repaired if that can be done without changing
  // the shape (noted in History); else the step stops with the message.
  const fixOr = (message: string): Shape3D => {
    const r = repairShape(after, { maxSolids: mayPart ? undefined : Math.max(1, was) });
    if (!r) throw new Error(message);
    editNotes.push(`Repaired automatically: ${r.fixes.join(", ")}.`);
    return r.shape;
  };
  // Gaps it didn't have before (an edge with a face on one side only).
  if (openEdges(after).length > (before ? openEdges(before).length : 0)) {
    if (!mendTears) throw new Error("That edit would tear the body open - try a smaller value, or another face");
    return fixOr("That edit would tear the body open - try a smaller value, or another face");
  }
  const validBefore = before ? shapeValid(before) : true;
  if (validBefore && !shapeValid(after)) return fixOr("That edit would damage the body (the faces don't meet up) - try a different value");
  const thinBefore = before ? hairThin(before) : 0;
  if (hairThin(after) > thinBefore) {
    // Often just faces left split on one surface: merge them, then look again.
    let merged: Shape3D | null = null;
    try {
      merged = unify(after);
    } catch {
      merged = null;
    }
    if (merged && hairThin(merged) <= thinBefore && (!validBefore || shapeValid(merged))) return merged;
    return fixOr("That edit would leave hair-thin faces - try a slightly different value");
  }
  return after;
}

/**
 * Faces moved as one piece (a pocket, a hole, a boss): taken out of the body as Delete takes them, the gap closed by
 * their neighbours; what they made - the material the feature took away, and the material it added - is the
 * difference between the two, and it goes back in moved (and turned).
 */
function moveFaceGroup(body: Shape3D, refs: FaceRef[], translate: Vec3, r?: { origin: Vec3; axis: Vec3; angle: number }): Shape3D {
  if (len(translate) < 1e-12 && !r) return body;
  const { plain, added, removed, size } = groupParts(body, refs);
  const moved = (s: Shape3D): Shape3D => {
    let out = s.clone() as Shape3D;
    if (r) out = out.rotate(r.angle, r.origin, r.axis) as Shape3D;
    if (len(translate) > 1e-12) out = out.translate(translate) as Shape3D;
    return out;
  };
  // Its foot (see groupParts): a move square to the face it stands in keeps it standing in it. A pocket pushed in
  // goes deeper and stays open; a boss pulled out grows from its face (moved whole, the pocket was sealed inside the
  // body, the boss left floating).
  const tol = size * 1e-6;
  const rooted = ({ solid, feet }: GroupPiece): Shape3D => {
    let out = moved(solid);
    let grown = false;
    for (const { face, n } of feet) {
      const d = dot(translate, n);
      if (Math.abs(d) < tol) continue;
      const foot = moved(face as unknown as Shape3D) as unknown as Face;
      const back = basicFaceExtrusion(foot, new Vector(scale(n, -d))) as Shape3D;
      out = out.fuse(back) as Shape3D;
      grown = true;
    }
    // (Only moved and turned: its volume is the piece's - not measured again for the join's check at every step.)
    if (!grown) volumes.set(out, volumeOf(solid));
    return out;
  };
  // (A piece that no longer meets the body - a pocket moved wholly off it, pulled out past its depth, a boss pushed in
  // past its height - went without a word: the feature was gone.)
  const put = (op: "fuse" | "cut", s: Shape3D, piece: Shape3D): Shape3D => {
    const next = checkedBoolean(op, s, piece);
    if (!(Math.abs(Math.abs(volumeOf(next)) - Math.abs(volumeOf(s))) > Math.abs(volumeOf(piece)) * 1e-6)) throw new Error("That would move it off the body, nothing of it left - try a smaller value (Delete takes it away)");
    return next;
  };
  let out = plain;
  for (const a of added) out = put("fuse", out, rooted(a));
  for (const c of removed) out = put("cut", out, rooted(c));
  // (The feature's foot back in its face: one face again, not a seam round it.)
  try {
    out = unify(out, size);
  } catch {
    /* as it is */
  }
  return out;
}

/** A piece a group of faces made (material added or taken away), and its feet: its flat faces where it meets the face it stands in. */
interface GroupPiece {
  solid: Shape3D;
  feet: { face: Face; n: Vec3 }[];
}

/**
 * What a group's move starts from - the same at every step of a drag, and most of a step's time: the body with the
 * faces taken out as Delete takes them (the gap closed by their neighbours), and what they made, the difference
 * between the two - the material the feature took away and the material it added. Kept for the body (the earlier
 * steps' result, kept while they are unchanged) and the faces picked.
 */
const groupPartsKept = new WeakMap<Shape3D, { key: string; parts: { plain: Shape3D; added: GroupPiece[]; removed: GroupPiece[]; size: number } }>();
/** The body a step's working copy was made from (a step works on copies: see regenerate). */
const copiedFrom = new WeakMap<Shape3D, Shape3D>();
function groupParts(body: Shape3D, refs: FaceRef[]): { plain: Shape3D; added: GroupPiece[]; removed: GroupPiece[]; size: number } {
  const key = JSON.stringify(refs);
  const from = copiedFrom.get(body) ?? body;
  const kept = groupPartsKept.get(from);
  if (kept?.key === key) return kept.parts;
  const faces = refs.map((x) => resolveFace(body, x));
  let plain: Shape3D;
  try {
    plain = deleteBodyFaces(body, faces);
  } catch {
    // (One by one, as Delete does when they won't go together.)
    plain = body;
    try {
      for (const g of faces) plain = deleteFace(plain, resolveSame(plain, g));
    } catch {
      throw new Error("These faces can't be taken out of the body to be moved - pick all the faces of one pocket, hole or boss");
    }
  }
  const size = sizeOf(body);
  const tol = size * 1e-6;
  const onPicked = (q: Vec3) => faces.some((g) => pointToShape(g, q) < tol);
  // (Its feet: its flat faces that are not one of the faces picked - a pocket's mouth, a boss's base.)
  const pieces = (x: Shape3D): GroupPiece[] =>
    (isEmpty(x) ? [] : subShapes(x, "SOLID").map((s: any) => cast(s) as Shape3D).filter((s) => Math.abs(quickVolume(s)) > size ** 3 * 1e-9)).map((solid) => ({
      solid,
      feet: solid.faces.flatMap((g) => (g.geomType === "PLANE" && !onPicked(pointOnFace(solid, g).p) ? [{ face: g, n: norm(planeOf(g).normal) }] : [])),
    }));
  const added = pieces(body.cut(plain));
  const removed = pieces(plain.cut(body));
  if (!added.length && !removed.length) throw new Error("Those faces don't make a pocket, hole or boss of their own to move - pick all of its faces");
  const parts = { plain, added, removed, size };
  groupPartsKept.set(from, { key, parts });
  return parts;
}

/** How far a point is from a shape (a face, an edge). */
function pointToShape(shape: { wrapped: any }, q: Vec3): number {
  const oc = getOC();
  const d = new oc.BRepExtrema_DistShapeShape();
  try {
    d.LoadS1(shape.wrapped);
    d.LoadS2(makeVertex(q).wrapped);
    d.Perform();
    return d.IsDone() ? d.Value() : Infinity;
  } finally {
    d.delete();
  }
}

/** A face of one body, found again in a body made from it (where it is the same face, untouched). */
function resolveSame(body: Shape3D, F: Face): Face {
  const c = F.center.toTuple() as Vec3;
  const a = trueArea(F);
  const g = body.faces.find((x) => dist(x.center.toTuple() as Vec3, c) < sizeOf(body) * 1e-6 && Math.abs(trueArea(x) - a) <= a * 1e-6);
  if (!g) throw new Error("gone");
  return g;
}

function staysClosed(before: Shape3D, after: Shape3D): Shape3D {
  if (openEdges(after).length > openEdges(before).length) throw new Error("That would tear the body open - try a smaller value, or another face");
  return after;
}

/**
 * The most triangles a mesh file may have. Every triangle is a face of the
 * body (flat neighbours merged), and a body takes time and memory by its
 * faces: 57 000 triangles come in in 13 s on a desktop, 115 000 in 41 s,
 * 250 000 in a minute and a half (a phone is several times slower, with less
 * memory). More is refused at once, in words: it used to run the engine out
 * of memory, which showed as a step that "broke down".
 */
const MESH_MAX = 250000;
class TooBig extends Error {
  constructor(count: number) {
    super(`This mesh has ${count.toLocaleString("en-US")} triangles - more than can be brought in (up to ${MESH_MAX.toLocaleString("en-US")}). Thin it out in a mesh program first`);
  }
}

/**
 * An STL file as a body. OpenCascade's reader hands back the triangles loose
 * (a pile of faces, no two sharing an edge - replicad's importSTL wanted a
 * shell and threw on every file, the app's own STL exports too). Sewn here:
 * one closed skin is a solid, its flat triangles merged; anything else (open,
 * several lumps) stays loose faces for Repair to close. (The reader used to
 * hand back a shell, and this looked for one: with none to find, every STL
 * came in as loose faces - a block of 12 triangles too - and nothing could be
 * joined to it or cut from it until it was Repaired.)
 */
function readSTL(bytes: Uint8Array): Shape3D {
  const oc = getOC();
  // A binary file is known by its length: 84 bytes and 50 for each triangle
  // it says it has (one with too many isn't read at all). OpenCascade's reader
  // goes by its first 134 bytes instead - binary if one of them is no letter
  // of plain text - and took for text a file with a blank or plain heading
  // whose first triangle's numbers were all such bytes (round sizes and no
  // normal: a 10 mm cube out of a 3MF) - "couldn't be read". Its heading,
  // which nothing reads, is given such a byte.
  let file = bytes;
  if (bytes.length >= 134) {
    const said = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);
    if (84 + said * 50 === bytes.length) {
      if (said > MESH_MAX) throw new TooBig(said);
      file = bytes.slice();
      file[79] = 0xff;
    }
  }
  const name = `stl-${Math.random().toString(36).slice(2)}.stl`;
  oc.FS.writeFile(`/${name}`, file);
  const reader = new oc.StlAPI_Reader();
  const read = new oc.TopoDS_Shell();
  try {
    if (!reader.Read(read, name)) throw new Error("This STL file couldn't be read");
    const loose = cast(read) as Shape3D;
    // (Counted straight off the shape: replicad's iterTopo checks each one against
    // all before it - 6 of the 10 s ten thousand triangles took to come in.)
    let count = 0;
    const each = new oc.TopExp_Explorer(read, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    for (; each.More(); each.Next()) count++;
    each.delete();
    if (count > MESH_MAX) throw new TooBig(count);
    if (count) {
      const size = sizeOf(loose);
      const sew = new oc.BRepBuilderAPI_Sewing(Math.max(1e-7, size * 1e-7), true, true, true, false);
      const progress = new oc.Message_ProgressRange();
      try {
        sew.Add(read);
        sew.Perform(progress);
        const shells = subShapes(cast(sew.SewedShape()) as Shape3D, "SHELL");
        // A hollow part (an outer skin and the skins of the voids inside it): one solid with its voids. (It came in
        // as loose triangles that Repair could not close either.)
        const voids = shells.length > 1 && sew.NbFreeEdges() === 0 ? hollowVolume(shells) : null;
        if ((shells.length === 1 || voids) && sew.NbFreeEdges() === 0) {
          const mk = new oc.BRepBuilderAPI_MakeSolid();
          for (const sh of shells) mk.Add(sh);
          const made = cast(mk.Solid()) as Shape3D;
          mk.delete();
          // (Each skin turned so the matter is on its inner side: the voids' skins face into the voids.)
          if (voids) oc.BRepLib.OrientClosedSolid(made.wrapped);
          // Flat triangles made one face each, as Repair leaves them. A file's
          // numbers are to seven digits, so a corner can be a hair off the
          // plane of the face it now belongs to, which the check calls damage
          // (a faceted ball came in "invalid"): its edges are given that room,
          // as Repair's first step does - or the triangles are kept as they are.
          let solid = unify(made, size);
          if (solid !== made && !shapeValid(solid)) {
            try {
              oc.BRepLib.BuildCurves3d(solid.wrapped);
              oc.BRepLib.SameParameter(solid.wrapped, size * 1e-7, true);
              oc.BRepLib.UpdateTolerances(solid.wrapped, true);
            } catch (err) {
              if (isFault(err)) throw err;
            }
            // (Looked at afresh: what a shape was found to be is remembered.)
            solid = cast(solid.wrapped) as Shape3D;
            if (!shapeValid(solid)) solid = made;
          }
          let v = measureVolume(solid);
          if (v < 0) {
            oc.BRepLib.OrientClosedSolid(solid.wrapped);
            v = measureVolume(solid);
          }
          if (v > 0 && !openEdges(solid).length && (!voids || Math.abs(v - voids) <= voids * 1e-6)) {
            // (Measured once: a body of a hundred thousand faces takes seconds to.)
            volumes.set(solid, v);
            return solid;
          }
        }
      } catch (err) {
        if (isFault(err)) throw err;
        // fall through: loose faces
      } finally {
        sew.delete();
        progress.delete();
      }
    }
    return loose;
  } finally {
    oc.FS.unlink(`/${name}`);
    reader.delete();
    read.delete();
  }
}

/**
 * Closed skins of which one holds all the others, each apart from the rest: the volume of the solid they make
 * (the outer one's less the voids'). Null when they are not so (separate parts, or a skin inside a void).
 */
function hollowVolume(shells: any[]): number | null {
  const oc = getOC();
  const each = shells.map((sh) => {
    const mk = new oc.BRepBuilderAPI_MakeSolid();
    mk.Add(sh);
    const s = cast(mk.Solid()) as Shape3D;
    mk.delete();
    return { v: Math.abs(measureVolume(s)), box: s.boundingBox.bounds as [Vec3, Vec3] };
  });
  const outer = each.reduce((a, b) => (b.v > a.v ? b : a));
  const holds = (a: [Vec3, Vec3], b: [Vec3, Vec3]) => [0, 1, 2].every((k) => a[0][k] <= b[0][k] && b[1][k] <= a[1][k]);
  const apart = (a: [Vec3, Vec3], b: [Vec3, Vec3]) => [0, 1, 2].some((k) => a[1][k] < b[0][k] || b[1][k] < a[0][k]);
  const inner = each.filter((e) => e !== outer);
  if (!inner.every((e) => holds(outer.box, e.box))) return null;
  if (!inner.every((e, i) => inner.every((f, j) => i === j || apart(e.box, f.box)))) return null;
  const v = outer.v - inner.reduce((a, e) => a + e.v, 0);
  return v > 0 ? v : null;
}

/**
 * A shape in the kernel's own text form (a .brep file; what a FreeCAD document keeps of each object): read as it
 * is - the exact faces, nothing converted. One solid in it: that solid; several, or none (surfaces): all of it.
 */
function readBRep(bytes: Uint8Array): Shape3D {
  const text = new TextDecoder().decode(bytes);
  if (!/CASCADE Topology/.test(text.slice(0, 400))) throw new Error("not a BRep file");
  // A file cut short inside its shapes sends the kernel's reader round for ever (the page hangs): it is read only
  // when whole - as many shapes as it says, each closed by its "*", and the shape they make named last.
  const shapes = /\nTShapes\s+(\d+)\s*\n/.exec(text);
  const stars = shapes ? text.slice(shapes.index).match(/(^|\s)\*(?=\s|$)/g)?.length ?? 0 : 0;
  if (!shapes || stars < Number(shapes[1]) || !/\*\s*[+\-]\d+\s+\d+\s*$/.test(text)) throw new Error("the file is cut short");
  const all = deserializeShape(text) as unknown as Shape3D;
  const solids = subShapes(all, "SOLID");
  return solids.length === 1 ? (cast(solids[0]) as Shape3D) : all;
}

/**
 * A mesh file as a body: its flat faces each one face, whichever way they face, and its round parts truly round
 * (see meshRound.ts). Null when the mesh cannot be read that way (open, tangled, nothing flat in it) - it then
 * comes in as the kernel reads it.
 */
function meshBodyOf(bytes: Uint8Array): { shape: Shape3D; made: number } | null {
  const all = stlTriangles(bytes);
  if (!all) return null;
  if (all.length / 9 > MESH_MAX) throw new TooBig(all.length / 9);
  // A file of several separate parts (a box and its lid): each read by itself, and together again as its solids -
  // a body each (see "import"). A part inside another (a hollow's inner skin) is not a part of its own: the old way.
  const parts = meshParts(all);
  if (!parts) return null;
  // Read first, all of it, which is quick; built only if it is worth building.
  const models = parts.map((p) => meshModel(p));
  if (models.some((m) => !m)) return null;
  // (A mesh with little flat in it - a figure, a scan, a bowl whose curves are cut into four-sided flats, two
  // triangles each: nearly a face a triangle, or a face to two. Building that face by face took as long again as
  // the kernel's own reader, for nothing - 11 s more on a bowl of 62,000 triangles, in one part or in four. Counted
  // after the round parts' strips are taken out, so a part that is mostly holes and bosses is not taken for one.)
  const count = all.length / 9;
  if (count > 5000 && models.reduce((s, m) => s + m!.faces.length, 0) > count * 0.4) return null;
  const made = parts.map((p, i) => meshPartBody(p, models[i]!));
  if (made.some((m) => !m)) return null;
  if (made.length === 1) return made[0];
  return { shape: makeCompound(made.map((m) => m!.shape.clone())) as unknown as Shape3D, made: made.reduce((s, m) => s + m!.made, 0) };
}

/** One part of a mesh, read (see meshModel), as a body: round parts stood in for and made round with a ring each. */
function meshPartBody(tris: Float64Array, model: MeshModel): { shape: Shape3D; made: number } | null {
  // Should any of the quick way not come out sound, the plain way: every strip a face, the round parts made round
  // one after another.
  const quick = model.rounds.length ? facesSolid(model.faces) : null;
  const rounded = quick && ringsOn(quick, model.rounds);
  if (rounded) {
    const more = model.rest.length ? roundMeshSolid(rounded, model.rest) : { shape: rounded, made: 0 };
    return { shape: more.shape, made: model.rounds.length + more.made };
  }
  const flat = model.rounds.length ? meshFlatFaces(tris) : model.faces;
  const plain = flat && facesSolid(flat);
  if (!plain) return null;
  const cyls = [...model.rounds.map((r) => r.cy), ...model.rest];
  return cyls.length ? roundMeshSolid(plain, cyls) : { shape: plain, made: 0 };
}

/** Flat faces, each given by its outline and holes, sewn into one closed skin: a solid - or null if they do not close into one sound solid. */
function facesSolid(faces: MeshFace[]): Shape3D | null {
  const oc = getOC();
  let lo: Vec3 = [Infinity, Infinity, Infinity];
  let hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const f of faces) for (const p of f.outer) for (let k = 0; k < 3; k++) (lo[k] = Math.min(lo[k], p[k])), (hi[k] = Math.max(hi[k], p[k]));
  const size = len(sub(hi, lo)) || 1;
  const sew = new oc.BRepBuilderAPI_Sewing(Math.max(1e-7, size * 1e-7), true, true, true, false);
  const progress = new oc.Message_ProgressRange();
  try {
    const wire = (ring: Vec3[]) => assembleWire(ring.map((p, i) => makeLine(p, ring[(i + 1) % ring.length])));
    for (const f of faces) {
      // (On its own plane, said outright: found again from the outline, a face with holes was "not flat".)
      const pln = new oc.gp_Pln(new oc.gp_Pnt(...f.outer[0]), new oc.gp_Dir(...f.n));
      const mk = new oc.BRepBuilderAPI_MakeFace(pln, wire(f.outer).wrapped, true);
      for (const h of f.holes) mk.Add(wire(h).wrapped);
      if (!mk.IsDone()) return null;
      sew.Add(mk.Face());
    }
    sew.Perform(progress);
    const shells = subShapes(cast(sew.SewedShape()) as Shape3D, "SHELL");
    if (shells.length !== 1 || sew.NbFreeEdges() !== 0) return null;
    const mk = new oc.BRepBuilderAPI_MakeSolid();
    mk.Add(shells[0]);
    let solid = cast(mk.Solid()) as Shape3D;
    mk.delete();
    if (measureVolume(solid) < 0) oc.BRepLib.OrientClosedSolid(solid.wrapped);
    // (Straight edges cut where a neighbour's corner met them: each one edge again.)
    const tidy = unify(solid, size);
    if (shapeValid(tidy)) solid = tidy;
    const v = measureVolume(solid);
    if (!(v > 0) || openEdges(solid).length || !shapeValid(solid)) return null;
    volumes.set(solid, v);
    return solid;
  } catch (err) {
    if (isFault(err)) throw err;
    return null;
  } finally {
    sew.delete();
    progress.delete();
  }
}

/**
 * The round parts of a mesh body that were stood in for (meshModel) made round: a ring from inside each stand-in
 * out to its true radius, cut from the body round a hole, joined to it round a boss - all the holes at once, all
 * the bosses at once. Null unless the body is then one sound solid whose volume changed by what lay between the
 * stand-ins and the round faces.
 */
function ringsOn(solid: Shape3D, rounds: MeshStandIn[]): Shape3D | null {
  const size = sizeOf(solid);
  let spare = 0;
  try {
    const tools = rounds.map((s) => {
      const cy = s.cy;
      const v = norm(cross(cy.a, cy.u));
      const at = (r: number, ang: number, t: number): Vec3 => add(add(cy.c, scale(cy.a, t)), add(scale(cy.u, r * Math.cos(ang)), scale(v, r * Math.sin(ang))));
      // An end with nothing past it: a cut goes a hair past it. An end with the body past it: a join goes a hair in.
      const hair = Math.max(2e-3, (cy.r - s.inner) * 0.25);
      const rp = s.inner + (cy.r - s.inner) * 0.25;
      const angs = [0.25, 0.5, 0.75].map((k) => cy.sweep * k);
      const ends: [number, number] = [...s.ends];
      [s.ends[0] - hair * 0.5, s.ends[1] + hair * 0.5].forEach((t, e) => {
        const inside = insideOf(solid, angs.map((ang) => at(rp, ang, t)));
        if (!inside.every((x) => x === !cy.concave)) return;
        ends[e] += e ? hair : -hair;
        // (The most that hair can take or add past the end, where the end is not as clean as a plate's face.)
        spare += ((cy.r * cy.r - s.inner * s.inner) * cy.sweep * hair) / 2;
      });
      const outline = makePolygon([at(s.inner, 0, ends[0]), at(cy.r, 0, ends[0]), at(cy.r, 0, ends[1]), at(s.inner, 0, ends[1])]);
      return revolution(outline, cy.c, cy.a, Math.min(360, (cy.sweep * 180) / Math.PI)) as Shape3D;
    });
    const holes = tools.filter((_, i) => rounds[i].cy.concave);
    const bosses = tools.filter((_, i) => !rounds[i].cy.concave);
    let out = solid;
    if (holes.length) out = booleanWith("cut", out, holes, size);
    if (bosses.length) out = booleanWith("fuse", out, bosses, size);
    const expect = rounds.reduce((sum, s) => sum + (s.cy.concave ? -s.volume : s.volume), 0);
    const most = rounds.reduce((sum, s) => sum + s.volume, 0);
    const change = measureVolume(out) - volumeOf(solid);
    if (Math.abs(change - expect) > Math.max(most * 0.01, size ** 3 * 1e-10) + spare) return null;
    if (subShapes(out, "SOLID").length !== 1 || openEdges(out).length || !shapeValid(out)) return null;
    return out;
  } catch (err) {
    if (isFault(err)) throw err;
    return null;
  }
}

/**
 * A mesh's cylinders made truly round (see meshRound.ts for how they are found).
 *
 * The flat strips lie just inside their cylinder, touching it at the creases - a hair's breadth from it where the
 * mesh is cut fine (a 4 mm hole in 252 strips: 0.00015 mm), which is nothing the kernel can cut along. So the
 * strips are first buried or cut away with room to spare, then the round face is made in clean material:
 *  - a hole: a ring that covers its wall, a little either side, is joined on (the hole is now too small, its strips
 *    inside the body), then a ring from inside that out to the true radius is cut away;
 *  - a boss: the same ring is cut away (the boss is now too thin), then one out to the true radius joined on.
 * Rings, not whole cylinders: a boss with a bore keeps its bore, a post standing in a hole stays. A ring ends
 * exactly where its strips end, or a hair past that where it does no harm (a cut into the open, a join into the body).
 *
 * All of them in three passes; checked: the body is still one sound solid, and its volume changed by what lay
 * between the strips and the round faces, no more. If not, one at a time, each checked, those that fail left as
 * strips. Returns how many were made round.
 */
const SLOW_ROUNDS_AT_ONCE = 24;
/**
 * How many round parts are tried one at a time the slow way: each try is two or three cuts of the whole body, and
 * that takes as long as the body has faces - two seconds on one of two thousand. Eight on a small body, none
 * on one of over 1500 faces. (By the body's size, not by the clock: the same file gives the same faces on a phone as on a desktop.)
 */
const slowRounds = (faces: number) => Math.min(8, Math.floor(1500 / Math.max(1, faces)));
export function roundMeshSolid(solid: Shape3D, cyls: MeshCylinder[]): { shape: Shape3D; made: number } {
  const size = sizeOf(solid);
  interface Job {
    cy: MeshCylinder;
    /** The most a ring's hair past an end can take or add there (a round that ends on a cone's flats: a little of them). */
    spare: number;
    /** The ring that buries (a hole) or removes (a boss) the strips, and the one that makes the round face. */
    rough: () => Shape3D;
    fine: () => Shape3D;
  }
  const jobs: Job[] = [];
  // Which to try: all of them where they are few enough to do at once; else the biggest few, by how big the body
  // is (see slowRounds) - chosen before anything is asked of the kernel about them (it was asked what lies past
  // each end of a hundred and fifty rounds, of which it then tried one).
  // (Strips that end at different heights - on a slope, at another feature - are not tried: a ring their whole
  // length would add or take where there is nothing of them.)
  // (A body too big for even one try: none - at once is a try like any other.)
  if (!slowRounds(solid.faces.length)) return { shape: solid, made: 0 };
  const even = cyls.filter((cy) => cy.even);
  const worth = (cy: MeshCylinder) => (cy.sweep > 2 * Math.PI - 1e-9 ? 1e6 : 1) * cy.r * cy.sweep * (cy.t1 - cy.t0);
  const atOnce = even.length <= SLOW_ROUNDS_AT_ONCE;
  const chosen = atOnce ? even : [...even].sort((x, y) => worth(y) - worth(x)).slice(0, slowRounds(solid.faces.length));
  for (const cy of chosen) {
    const half = cy.step / 2;
    const sag = cy.r * (1 - Math.cos(half));
    const room = Math.max(sag * 4, size * 2e-4);
    const inner = cy.r * Math.cos(half) - room;
    if (!(inner > 0) || !(sag > 0)) continue;
    const v = norm(cross(cy.a, cy.u));
    const at = (r: number, ang: number, t: number): Vec3 => add(add(cy.c, scale(cy.a, t)), add(scale(cy.u, r * Math.cos(ang)), scale(v, r * Math.sin(ang))));
    // What is past each end, just inside the strips: the body, or nothing.
    const hair = Math.max(2e-3, sag);
    const rp = cy.r * Math.cos(half) - sag * 0.25;
    const angs = [0.25, 0.5, 0.75].map((k) => cy.sweep * k);
    const past = [cy.t0 - hair * 0.5, cy.t1 + hair * 0.5].map((t) => insideOf(solid, angs.map((ang) => at(rp, ang, t))));
    const open = past.map((p) => p.every((x) => !x));
    const filled = past.map((p) => p.every((x) => x));
    const ring = (r0: number, r1: number, ends: [number, number]): Shape3D => {
      const outline = makePolygon([at(r0, 0, ends[0]), at(r1, 0, ends[0]), at(r1, 0, ends[1]), at(r0, 0, ends[1])]);
      return revolution(outline, cy.c, cy.a, Math.min(360, (cy.sweep * 180) / Math.PI)) as Shape3D;
    };
    const exact: [number, number] = [cy.t0, cy.t1];
    const intoOpen: [number, number] = [cy.t0 - (open[0] ? hair : 0), cy.t1 + (open[1] ? hair : 0)];
    const intoBody: [number, number] = [cy.t0 - (filled[0] ? hair : 0), cy.t1 + (filled[1] ? hair : 0)];
    const within = Math.max(0, inner - room);
    const spare = (((cy.r * cy.r - within * within) * cy.sweep * hair) / 2) * (cy.concave ? open : filled).filter(Boolean).length;
    jobs.push(
      cy.concave
        ? { cy, spare, rough: () => ring(inner, cy.r + room, exact), fine: () => ring(within, cy.r, intoOpen) }
        : { cy, spare, rough: () => ring(inner, cy.r + room, intoOpen), fine: () => ring(within, cy.r, intoBody) },
    );
  }
  const apply = (body: Shape3D, list: Job[]): Shape3D | null => {
    try {
      const holes = list.filter((j) => j.cy.concave);
      const bosses = list.filter((j) => !j.cy.concave);
      let out = body;
      if (holes.length) out = booleanWith("fuse", out, holes.map((j) => j.rough()), size);
      out = booleanWith("cut", out, [...holes.map((j) => j.fine()), ...bosses.map((j) => j.rough())], size);
      if (bosses.length) out = booleanWith("fuse", out, bosses.map((j) => j.fine()), size);
      const expect = list.reduce((s, j) => s + (j.cy.concave ? -j.cy.sliver : j.cy.sliver), 0);
      const most = list.reduce((s, j) => s + j.cy.sliver, 0);
      const change = measureVolume(out) - volumeOf(body);
      // (By what lay between the strips and the round faces - and no more than the hairs past the ends besides:
      // taken at holes, added at bosses.)
      const slack = Math.max(most * 0.03, size ** 3 * 1e-10);
      const took = holes.reduce((s, j) => s + j.spare, 0);
      const gave = bosses.reduce((s, j) => s + j.spare, 0);
      if (change - expect > slack + gave || expect - change > slack + took) return null;
      if (subShapes(out, "SOLID").length !== 1 || openEdges(out).length || !shapeValid(out)) return null;
      return out;
    } catch (err) {
      if (isFault(err)) throw err;
      return null;
    }
  };
  if (!jobs.length) return { shape: solid, made: 0 };
  // All at once where there are few enough for that to be likely; else, and if that fails, one at a time - the
  // biggest first, and no more than a handful: each try is two or three cuts of the whole body, and a part with
  // lettering has a hundred and fifty rounds a fifth of a millimetre across (a guitar pick: 18 s, for 3 made).
  // (By count, not by the clock: the same file gives the same faces on a phone as on a desktop.)
  const all = atOnce ? apply(solid, jobs) : null;
  if (all) return { shape: all, made: jobs.length };
  jobs.sort((x, y) => worth(y.cy) - worth(x.cy));
  let body = solid;
  let made = 0;
  for (const job of jobs.slice(0, slowRounds(solid.faces.length))) {
    const next = apply(body, [job]);
    if (next) (body = next), made++;
  }
  return { shape: body, made };
}

/** A join or cut of a body with several tools at once (that do not overlap each other), faces on one surface merged. */
function booleanWith(op: "cut" | "fuse", a: Shape3D, list: Shape3D[], size: number): Shape3D {
  const oc = getOC();
  const algo = op === "cut" ? new oc.BRepAlgoAPI_Cut() : new oc.BRepAlgoAPI_Fuse();
  const args = new oc.NCollection_List_TopoDS_Shape();
  const tools = new oc.NCollection_List_TopoDS_Shape();
  const progress = new oc.Message_ProgressRange();
  try {
    args.Append(a.wrapped);
    for (const b of list) tools.Append(b.wrapped);
    algo.SetArguments(args);
    algo.SetTools(tools);
    algo.SetFuzzyValue(Math.max(1e-7, size * 1e-6));
    algo.SetNonDestructive(true);
    algo.Build(progress);
    if (!algo.IsDone()) throw new Error("boolean failed");
    const made = algo.Shape();
    try {
      return unify(cast(withoutInternals(made)) as Shape3D, size);
    } finally {
      made.delete();
    }
  } finally {
    algo.delete();
    args.delete();
    tools.delete();
    progress.delete();
  }
}

const copyOf = (id: string) => /^([^:]+:.+):(\d+)$/.exec(id);

/**
 * The patterns a step uses whole: the original and every copy there is now
 * picked (`<pattern step>:<original>`). Some of the copies picked is that many
 * bodies, not the whole pattern.
 */
export function wholeOf(ids: string[], there: Set<string>): string[] {
  const groups = new Map<string, Set<number>>();
  for (const id of ids) {
    const m = copyOf(id);
    if (m) groups.set(m[1], (groups.get(m[1]) ?? new Set()).add(+m[2]));
  }
  const out: string[] = [];
  for (const [prefix, ks] of groups) {
    const original = prefix.slice(prefix.indexOf(":") + 1);
    const all = [...there].filter((k) => k.startsWith(`${prefix}:`) && /^\d+$/.test(k.slice(prefix.length + 1)));
    if (ids.includes(original) && all.length && all.every((k) => ks.has(+k.slice(prefix.length + 1)))) out.push(prefix);
  }
  return out;
}

/**
 * The bodies a step names, as they are now. A whole pattern picked (the
 * original and every copy - "Whole Pattern") stays whole when the pattern's
 * count changes: 8 vents subtracted, made 10, all 10 are cut (and made 6, the
 * step still works). Which those are is kept with the step (`whole`, worked
 * out when it was made); a step without it goes by what's there now. Copies no
 * longer there are left out with a note, as long as something is left to work with.
 */
function bodyList(ids: string[], bodies: Bodies, what: "tools" | "bodies", given?: string[]): string[] {
  const out: string[] = [];
  // (Only patterns whose original it still names: picks changed by hand since are bodies one by one.)
  const whole = new Set((Array.isArray(given) ? given : wholeOf(ids, new Set(bodies.keys()))).filter((p) => ids.includes(p.slice(p.indexOf(":") + 1))));
  // Copies of copies too (a row of holes, then mirrored: the mirror's copies of the row's copies).
  const add = (id: string) => {
    if (out.includes(id)) return;
    out.push(id);
    const of = new Set([...whole].filter((p) => p.slice(p.indexOf(":") + 1) === id));
    // A copy made since (its pattern, taken whole, made longer): its own copies by a later pattern are taken whole
    // too, where those of every copy picked are. (A grid of pegs - a row, the whole row patterned again - cut from a
    // plate: the row made longer, the new peg of the second row was left standing.)
    const m = copyOf(id);
    if (m && whole.has(m[1]) && !ids.includes(id)) {
      const orig = m[1].slice(m[1].indexOf(":") + 1);
      const sibs = ids.filter((k) => k.startsWith(`${m[1]}:`) && /^\d+$/.test(k.slice(m[1].length + 1)));
      for (const p of whole) {
        const step = p.slice(0, p.indexOf(":"));
        if (p === `${step}:${orig}` && sibs.length && sibs.every((k) => whole.has(`${step}:${k}`))) of.add(`${step}:${id}`);
      }
    }
    for (const p of of) for (const k of [...bodies.keys()]) if (k.startsWith(`${p}:`) && /^\d+$/.test(k.slice(p.length + 1))) add(k);
  };
  for (const id of ids) {
    const m = copyOf(id);
    if (!m || !whole.has(m[1])) add(id);
  }
  const have = [...new Set(out)].filter((id) => bodies.has(id));
  const gone = new Set(out).size - have.length;
  if (!have.length) throw bodyGone(out);
  // (Those switched off said as switched off: they were said not to exist, as if deleted.)
  const off = [...new Set(out)].filter((id) => !bodies.has(id) && madeOff(id)).length;
  if (gone) editNotes.push(`${gone} of the ${what === "tools" ? "bodies it used" : "bodies it named"} ${off === gone ? (gone > 1 ? "are" : "is") + " switched off (the step that made " + (gone > 1 ? "them" : "it") + ") - it works with the rest. Turn " + (gone > 1 ? "them" : "it") + " back on in History." : (gone > 1 ? "no longer exist" : "no longer exists") + " - it works with the rest."}`);
  return have;
}

/** A body is not there: said as switched off when a step it comes from is (it said "no longer exists", as if deleted). */
const madeOff = (id: string) => id.split(":").some((s) => switchedOff.has(s));
function bodyGone(ids: string[]): Error {
  return new Error(ids.some(madeOff) ? "A body it uses is switched off (the step that made it) - turn it back on in History" : "A body it uses no longer exists");
}

function need(bodies: Bodies, id: string): Shape3D {
  const b = bodies.get(id);
  if (!b) throw bodyGone([id]);
  return b;
}

function isEmpty(shape: AnyShape): boolean {
  try {
    return (shape as Shape3D).faces.length === 0;
  } catch {
    return true;
  }
}

/** Pattern copies are named `${featureId}:${body}:${k}`. */
function baseId(bodyId: string): string {
  return bodyId.split(":")[0];
}

/**
 * Plain names: Body 1, Body 2… (Freeform Body 1… for freeform ones, Surface 1… for open surfaces), numbered in the
 * order the bodies were made; imported files keep their file name.
 */
function bodyNames(features: Feature[], ids: string[], numbers: Map<string, number>): Map<string, string> {
  const isSurface = (x: Feature | undefined) => x?.type === "freeform" && !!x.surface && !x.thickness;
  const order = [...ids].sort((a, b) => (numbers.get(a) ?? 0) - (numbers.get(b) ?? 0));
  const out = new Map<string, string>();
  let bodies = 0;
  let surfaces = 0;
  let freeforms = 0;
  for (const id of order) {
    const f = features.find((x) => x.id === baseId(id));
    if (f?.type === "import") {
      // (One of several solids of a file: the file's name and which.)
      const part = /:(\d+)$/.exec(id);
      out.set(id, part ? `${f.fileName} (${Number(part[1]) + 1})` : f.fileName);
      continue;
    }
    // A copy of a surface is a surface too (its id holds the original's).
    const surface = id.split(":").some((part) => isSurface(features.find((x) => x.id === part)));
    // (So is a copy of a freeform body a freeform body.)
    const freeform = id.split(":").some((part) => features.find((x) => x.id === part)?.type === "freeform");
    out.set(id, surface ? `Surface ${++surfaces}` : freeform ? `Freeform Body ${++freeforms}` : `Body ${++bodies}`);
  }
  return out;
}

export function errorText(err: unknown): string {
  // A step whose saved values are missing or the wrong kind (a damaged file, a
  // step from a newer version) trips the code itself: said in words, not "x is not iterable".
  if (err instanceof RangeError && /allocation|array length|Array buffer|too large/i.test(err.message)) return "This is too big to compute (a value far too big?)";
  if (err instanceof TypeError || err instanceof RangeError || err instanceof ReferenceError) {
    console.error(err);
    return DAMAGED_TEXT;
  }
  // (The kernel's own words for a result that is nothing - "This shape has not type, it is null" - were shown as
  // they are, on a step whose face could no longer be offset after an earlier size was changed.)
  if (err instanceof Error && /has not type, it is null/i.test(err.message)) return "The geometry kernel could not make this shape (try other values)";
  if (err instanceof Error) return err.message.trim() || "The geometry kernel could not compute this (try other values)";
  // OpenCascade gave up (a raw exception from the kernel): say so in words.
  if (typeof err === "number" || String(err).includes("WebAssembly.Exception") || String(err) === "[object Object]") return "The geometry kernel could not compute this (try other values)";
  return String(err);
}

/** What's wrong with a body, in words (for a repair that couldn't fix it). */
function whatsWrong(h: ReturnType<typeof healthOf>): string {
  const out: string[] = [];
  // (A mesh with three triangles missing was "a surface that encloses nothing, 7 open edges": the hole is the point.)
  if (!h.solids && h.openEdges && h.openEdges <= Math.max(12, h.faces * 0.01)) out.push(`it isn't closed: it has a small hole, ${h.openEdges} open edge${h.openEdges > 1 ? "s" : ""} round it (a few faces or triangles missing) - close it where it was made, then bring it in again`);
  else {
    if (!h.solids) out.push(h.shells ? "it's a surface that doesn't close" : "it has no surface that encloses anything");
    if (h.openEdges) out.push(`${h.openEdges} open edge${h.openEdges > 1 ? "s" : ""} (a gap or a missing curved face)`);
  }
  if (!h.valid) out.push("faces that don't meet up");
  if (h.thin) out.push(`${h.thin} hair-thin face${h.thin > 1 ? "s" : ""}`);
  return out.join(", ") || "it doesn't enclose a volume";
}

/**
 * A step's big values (an imported model's megabytes) as a short fingerprint
 * in the text its key is made from, worked out once per value: hashing them
 * character by character on every rebuild cost 15 ms per 5 MB, every step of
 * a drag.
 */
const bigPrints = new Map<string, string>();
function shortBig(_k: string, v: unknown): unknown {
  if (typeof v !== "string" || v.length < 20_000) return v;
  let p = bigPrints.get(v);
  if (!p) {
    p = `\u0000big:${hash53(v, 11)}.${hash53(v, 13)}.${v.length}`;
    if (bigPrints.size > 64) bigPrints.clear();
    bigPrints.set(v, p);
  }
  return p;
}

/** Key of the steps so far: the previous key and this step's JSON, hashed (two 53-bit hashes, no collisions in practice). */
function chainKey(prev: string, json: string): string {
  return `${hash53(prev + json, 1)}.${hash53(json, 7)}.${json.length}`;
}

/** cyrb53: a fast, well-mixed 53-bit string hash. */
function hash53(str: string, seed: number): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * An open surface filled down to a plane: the surface swept straight towards
 * the plane (along its normal) and past it, then everything beyond the plane
 * cut away - sides straight down, the bottom its outline projected onto the
 * plane. Parts of the surface beyond the plane are left out.
 */
function fillToPlane(sheet: Shape3D, plane: PlaneDef): Shape3D {
  const oc = getOC();
  if (subShapes(sheet, "SOLID").length) throw new Error("Fill to Plane fills an open surface - this body is already a solid");
  if (!sheet.faces.length) throw new Error("This body has no surface to fill from");
  const n = norm(plane.normal);
  // Which side the surface is on (most of it): the fill goes from there to the plane.
  const side = Math.sign(dot(sub(sheet.boundingBox.center as Vec3, plane.origin), n));
  if (!side) throw new Error("The surface lies across the plane - move the plane to one side of it");
  // Seen from the plane, the surface must have some area: a plane side-on to it
  // (facing its edge) has nothing to fill.
  let facing = 0;
  let total = 0;
  // And which way it faces the plane, all over: both ways means it folds back
  // over itself as seen from the plane (the blocks under it overlap).
  let up = 0;
  let down = 0;
  for (const f of sheet.faces) {
    const a = measureArea(f);
    for (const [u, w] of [[0.5, 0.5], [0.15, 0.15], [0.85, 0.15], [0.15, 0.85], [0.85, 0.85]]) {
      let fn: Vec3;
      try {
        fn = norm(surfaceAt(f, u, w).n);
      } catch {
        continue;
      }
      const c = dot(fn, n);
      facing += (Math.abs(c) * a) / 5;
      total += a / 5;
      if (c > 0.02) up += a;
      else if (c < -0.02) down += a;
    }
  }
  const folds = Math.min(up, down) > Math.max(up, down) * 1e-3;
  if (facing < total * 0.3) throw new Error("The plane is side-on to the surface (facing its edge) - pick a plane the surface lies over, like the ground under it");
  const bb = sheet.boundingBox;
  const reach = (Math.hypot(bb.width, bb.height, bb.depth) + Math.abs(dot(sub(bb.center as Vec3, plane.origin), n))) * 2 + 1;
  const v = new oc.gp_Vec(-side * n[0] * reach, -side * n[1] * reach, -side * n[2] * reach);
  const mk = new oc.BRepPrimAPI_MakePrism(sheet.wrapped, v, true, true);
  let swept: Shape3D;
  try {
    swept = cast(mk.Shape()) as Shape3D;
  } finally {
    mk.delete();
    v.delete();
  }
  // The surface's side of the plane only - one cut for the whole sweep.
  const keep = halfSpace(side > 0 ? plane : { ...plane, normal: scale(n, -1) as Vec3 }, swept);
  const cut = swept.intersect(keep);
  if (isEmpty(cut)) throw new Error("The surface doesn't reach over the plane (seen along the plane's normal, there's nothing to fill)");
  // One block per surface patch, side by side: the walls between them (each
  // shared by two blocks) go, and the outside is sewn into one solid.
  const blocks = subShapes(cut, "SOLID").map((x) => cast(x) as Shape3D);
  const seen: { f: Face; n: number }[] = [];
  for (const b of blocks)
    for (const f of b.faces) {
      const had = seen.find((x) => x.f.isSame(f));
      if (had) had.n++;
      else seen.push({ f, n: 1 });
    }
  const outside = seen.filter((x) => x.n === 1).map((x) => x.f.wrapped);
  /** The blocks joined by unions (slow, but right where they overlap). */
  const joinAll = (): Shape3D => {
    try {
      // Each patch's sweep cut on its own (cutting them all at once mixes up the overlaps).
      const own = subShapes(swept, "SOLID").map((x) => (cast(x) as Shape3D).intersect(keep)).filter((x) => !isEmpty(x));
      const j = own.reduce((a, b) => a.fuse(b));
      if (isEmpty(j)) throw new Error("empty");
      return j;
    } catch {
      throw new Error(facing < total * 0.6 ? "The plane is too side-on to the surface - pick a plane the surface lies over, like the ground under it" : "The surface folds back over itself as seen from the plane too much to fill - pick a plane it lies flatter over");
    }
  };
  const size = Math.hypot(bb.width, bb.height, bb.depth);
  const sw = new oc.BRepBuilderAPI_Sewing(size * 1e-7, true, true, true, false);
  let solid: Shape3D;
  try {
    for (const f of outside) sw.Add(f);
    sw.Perform(new oc.Message_ProgressRange());
    const shells = subShapes(cast(sw.SewedShape()) as Shape3D, "SHELL");
    if (shells.length !== 1) solid = joinAll();
    else {
      const fix = new oc.ShapeFix_Solid();
      const made = fix.SolidFromShell(shells[0]);
      fix.delete();
      oc.BRepLib.OrientClosedSolid(oc.TopoDS.Solid(made));
      solid = cast(made) as Shape3D;
    }
  } finally {
    sw.delete();
  }
  // The surface folds back over itself as seen from the plane: the blocks
  // overlap instead of just touching - joined the slow, sure way instead.
  if (folds) solid = joinAll();
  // The bottom (one flat piece per patch) and flat sides become whole faces.
  try {
    solid = unify(solid);
  } catch {
    // keep it as sewn
  }
  const v0 = Math.abs(measureVolume(solid));
  if (!(v0 > reach ** 3 * 1e-12)) throw new Error("There's nothing between the surface and the plane to fill");
  const r = repairShape(solid);
  if (!r) throw new Error("The fill didn't come out as a clean solid (the surface folds back over itself as seen from the plane?)");
  if (r.fixes.length) editNotes.push(`Repaired automatically: ${r.fixes.join(", ")}.`);
  return r.shape;
}

/** A size that runs evenly from 1 at the path's start to k at its end (a sweep's end scale). */
function scaleLaw(spine: Wire, k: number, fromEnd = false) {
  const oc = getOC();
  const ad = new oc.BRepAdaptor_CompCurve(spine.wrapped, false);
  const t0 = ad.FirstParameter();
  const t1 = ad.LastParameter();
  ad.delete();
  const law = new oc.Law_Linear();
  // (Its own size where the profile is: at the path's end when it was drawn there.)
  if (fromEnd) law.Set(t0, k, t1, 1);
  else law.Set(t0, 1, t1, k);
  return law;
}

/**
 * A fillet sized by its chord: the straight width across the round, from one
 * face to the other. Where the faces' outward normals are θ apart, a round of
 * radius r is 2·r·sin(θ/2) across, so r = width / (2·sin(θ/2)), worked out
 * along each edge (faces that meet at a changing angle get a changing radius).
 */
function chordFillet(body: Shape3D, edges: Edge[], c1: number, c2: number, flip: boolean): Shape3D {
  const oc = getOC();
  const builder = new oc.BRepFilletAPI_MakeFillet(body.wrapped, oc.ChFi3d_FilletShape.ChFi3d_Rational);
  try {
    for (const e of edges) {
      const two = facesBeside(body, e);
      if (two.length < 2) throw new Error("That edge has a face on one side only: there's nothing to round across");
      const N = 9;
      const radii: number[] = [];
      for (let i = 0; i < N; i++) {
        const u = i / (N - 1);
        const n1 = normalOnEdge(two[0], e, u) ?? norm(two[0].normalAt(e.pointAt(u)).toTuple() as Vec3);
        const n2 = normalOnEdge(two[1], e, u) ?? norm(two[1].normalAt(e.pointAt(u)).toTuple() as Vec3);
        const half = len(sub(n1, n2)) / 2; // sin(θ/2)
        if (half < 1e-3) throw new Error("The faces meet almost flat there, so a chord width can't size the round - switch Size to Radius");
        const c = flip ? c2 + (c1 - c2) * u : c1 + (c2 - c1) * u;
        radii.push(c / (2 * half));
      }
      const even = radii.every((r, i) => Math.abs(r - (radii[0] + ((radii[N - 1] - radii[0]) * i) / (N - 1))) < 1e-7 * Math.max(1, radii[0]));
      if (even && Math.abs(radii[0] - radii[N - 1]) < 1e-9) builder.Add(radii[0], e.wrapped);
      else if (even) builder.Add(radii[0], radii[N - 1], e.wrapped);
      else {
        const table = new oc.NCollection_Array1_gp_Pnt2d(1, N);
        radii.forEach((r, i) => {
          const q = new oc.gp_Pnt2d(i / (N - 1), r);
          table.SetValue(i + 1, q);
          q.delete();
        });
        builder.Add(table, e.wrapped);
        table.delete();
      }
    }
    return cast(builder.Shape()) as Shape3D;
  } finally {
    builder.delete();
  }
}

/**
 * How much of a path (as a share of its length) runs across `facing` - in the
 * plane of a profile that faces that way: a profile held facing the same way
 * has no thickness along those parts.
 */
function runsAcross(spine: Wire, facing: Vec3): number {
  let total = 0;
  let across = 0;
  for (const e of spine.edges) {
    const L = e.length as number;
    const n = e.geomType === "LINE" ? 1 : 32;
    for (let i = 0; i < n; i++) {
      const t = norm(e.tangentAt((i + 0.5) / n).toTuple() as Vec3);
      if (Math.abs(dot(t, facing)) < 0.005) across += L / n;
    }
    total += L;
  }
  return total > 0 ? across / total : 0;
}

/** Does the path run with `facing` on one part and against it on another (it turns back past square to it)? */
function turnsBack(spine: Wire, facing: Vec3): boolean {
  let fore = false;
  let back = false;
  // (Along the path the way it runs: a curve's own direction may be the other way.)
  const pts = wirePoints(spine);
  for (let k = 0; k + 1 < pts.length; k++) {
    const step = sub(pts[k + 1], pts[k]);
    if (len(step) < 1e-9) continue;
    const d = dot(norm(step), facing);
    if (d > 0.005) fore = true;
    if (d < -0.005) back = true;
  }
  return fore && back;
}

/** Does a path have a sharp corner (two of its edges meeting at an angle)? */
function sharpCorners(spine: Wire): boolean {
  const edges = spine.edges;
  const size = edges.reduce((sum, e) => sum + (e.length as number), 0) || 1;
  const ends = edges.flatMap((e) => [0, 1].map((u) => ({ e, p: e.pointAt(u).toTuple() as Vec3, t: norm(e.tangentAt(u).toTuple() as Vec3) })));
  for (let i = 0; i < ends.length; i++)
    for (let j = i + 1; j < ends.length; j++) {
      if (ends[i].e === ends[j].e || dist(ends[i].p, ends[j].p) > size * 1e-7) continue;
      // (The same line through the point, whichever way each edge runs: within about two degrees.)
      if (Math.abs(dot(ends[i].t, ends[j].t)) < 0.9994) return true;
    }
  return false;
}

/**
 * A part of a path too short for its sharp corners: turning a corner, a profile that reaches `reach` from its middle
 * takes reach / tan(half the angle between the parts) of each part there. The length of the first part that has
 * less than that, or null.
 */
function tooShortAtCorners(spine: Wire, reach: number): number | null {
  const edges = spine.edges;
  const size = edges.reduce((sum, e) => sum + (e.length as number), 0) || 1;
  // Each end of each part, and the way along that part away from that end.
  const ends = edges.flatMap((e, k) => [0, 1].map((u) => ({ k, p: e.pointAt(u).toTuple() as Vec3, away: scale(norm(e.tangentAt(u).toTuple() as Vec3), u ? -1 : 1) })));
  const taken = edges.map(() => 0);
  for (let i = 0; i < ends.length; i++)
    for (let j = i + 1; j < ends.length; j++) {
      if (ends[i].k === ends[j].k || dist(ends[i].p, ends[j].p) > size * 1e-7) continue;
      const c = dot(ends[i].away, ends[j].away);
      if (c < -0.9994) continue; // straight on
      const half = Math.acos(Math.max(-1, Math.min(1, c))) / 2;
      const take = half > 1e-9 ? reach / Math.tan(half) : Infinity;
      taken[ends[i].k] += take;
      taken[ends[j].k] += take;
    }
  const k = edges.findIndex((e, k) => taken[k] > (e.length as number) * 1.02);
  return k < 0 ? null : (edges[k].length as number);
}

/**
 * How close a path comes back to itself (null: never closer than 2 x `reach`): two places on it nearer each other
 * than that, with the path between them going further away than that (so not two places beside each other on it).
 */
function comesNearItself(spine: Wire, reach: number): number | null {
  if (!(reach > 0)) return null;
  const raw = wirePoints(spine);
  let L = 0;
  for (let i = 1; i < raw.length; i++) L += dist(raw[i - 1], raw[i]);
  if (!(L > 0)) return null;
  // Evenly along it, a third of the reach apart (at most a thousand places).
  const h = Math.max(reach / 3, L / 1000);
  const pts: Vec3[] = [raw[0]];
  let left = h;
  for (let i = 1; i < raw.length; i++) {
    let a = raw[i - 1];
    let d = dist(a, raw[i]);
    while (d >= left) {
      a = add(a, scale(sub(raw[i], a), left / d));
      pts.push(a);
      d -= left;
      left = h;
    }
    left -= d;
  }
  if (dist(pts[pts.length - 1], raw[raw.length - 1]) > h * 1e-3) pts.push(raw[raw.length - 1]);
  const n = pts.length;
  const closed = dist(raw[0], raw[raw.length - 1]) < h * 1e-3;
  const near = 2 * reach * 0.98;
  const away = 2 * reach * 1.02;
  let least: number | null = null;
  for (let i = 0; i < n; i++) {
    let far = 0;
    for (let j = i + 1; j < n; j++) {
      const d = dist(pts[i], pts[j]);
      far = Math.max(far, d);
      if (far <= away || d >= near || (least !== null && d >= least)) continue;
      // (Round a closed path the other way between them too: the two places beside each other across its start.)
      if (closed) {
        let back = 0;
        for (let k = j; k < n + i && back <= away; k++) back = Math.max(back, dist(pts[i], pts[k % n]));
        if (back <= away) continue;
      }
      least = d;
    }
  }
  return least;
}

/** A path that runs straight from its start to its end: its ends (else null). */
function straightRun(spine: Wire): [Vec3, Vec3] | null {
  const oc = getOC();
  const ad = new oc.BRepAdaptor_CompCurve(spine.wrapped, true);
  const a = new oc.gp_Pnt();
  const b = new oc.gp_Pnt();
  try {
    ad.D0(ad.FirstParameter(), a);
    ad.D0(ad.LastParameter(), b);
    const p: Vec3 = [a.X(), a.Y(), a.Z()];
    const run = sub([b.X(), b.Y(), b.Z()], p);
    const L = len(run);
    if (L < 1e-9 || spine.edges.some((e) => e.geomType !== "LINE")) return null;
    const d = norm(run);
    for (const e of spine.edges)
      for (const t of [0, 1]) {
        const q = sub(e.pointAt(t).toTuple() as Vec3, p);
        if (len(cross(q, d)) > L * 1e-9) return null;
      }
    return [p, add(p, run)];
  } finally {
    b.delete();
    a.delete();
    ad.delete();
  }
}

/**
 * Every point of the wire as far from one point of the path, in the plane square to the path there (a circle round
 * it): at the path's start, or wherever along it the circle's middle lies.
 */
function roundAboutPath(w: Wire, spine: Wire): boolean {
  const oc = getOC();
  const ad = new oc.BRepAdaptor_CompCurve(spine.wrapped, true);
  const p = new oc.gp_Pnt();
  const v = new oc.gp_Vec();
  try {
    const tol = Math.max(1e-9, len(sub(...(w.boundingBox.bounds as [Vec3, Vec3]))) * 1e-7);
    const roundAt = (u: number): boolean => {
      ad.D1(u, p, v);
      const o: Vec3 = [p.X(), p.Y(), p.Z()];
      const t = norm([v.X(), v.Y(), v.Z()]);
      let r = -1;
      for (const e of w.edges)
        for (let i = 0; i <= 8; i++) {
          const q = sub(e.pointAt(i / 8).toTuple() as Vec3, o);
          if (Math.abs(dot(q, t)) > tol) return false;
          if (r < 0) r = len(q);
          else if (Math.abs(len(q) - r) > tol) return false;
        }
      return r > tol;
    };
    const u0 = ad.FirstParameter();
    const u1 = ad.LastParameter();
    if (roundAt(u0)) return true;
    // A circle drawn round the path further along (the middle of a closed path's side): its middle, from three of its
    // points, and the place on the path nearest it. Twisted, it went the twisted way, and round a closed path of
    // lines and arcs that came out squashed and a third too small, nothing said.
    const e0 = w.edges[0];
    if (!e0) return false;
    const [a, b, c] = [0, 1 / 3, 2 / 3].map((k) => e0.pointAt(k).toTuple() as Vec3);
    const ab = sub(b, a);
    const ac = sub(c, a);
    const n = cross(ab, ac);
    const nn = dot(n, n);
    if (!(nn > 1e-24)) return false;
    const mid = add(a, scale(add(scale(cross(n, ab), dot(ac, ac)), scale(cross(ac, n), dot(ab, ab))), 1 / (2 * nn)));
    const at = (u: number): number => {
      const q = ad.Value(u);
      const d = dist([q.X(), q.Y(), q.Z()], mid);
      q.delete();
      return d;
    };
    const steps = 2000;
    let best = u0;
    let least = Infinity;
    for (let i = 0; i <= steps; i++) {
      const u = u0 + ((u1 - u0) * i) / steps;
      const d = at(u);
      if (d < least) {
        least = d;
        best = u;
      }
    }
    let lo = Math.max(u0, best - (u1 - u0) / steps);
    let hi = Math.min(u1, best + (u1 - u0) / steps);
    for (let k = 0; k < 80; k++) {
      const m1 = lo + (hi - lo) / 3;
      const m2 = hi - (hi - lo) / 3;
      if (at(m1) < at(m2)) hi = m2;
      else lo = m1;
    }
    const u = (lo + hi) / 2;
    return at(u) <= tol && roundAt(u);
  } finally {
    v.delete();
    p.delete();
    ad.delete();
  }
}

/** The point of the path nearest `mid` (sampled, then narrowed down), and the path's direction there. */
function pathNear(spine: Wire, mid: Vec3): { o: Vec3; t: Vec3 } {
  const oc = getOC();
  const ad = new oc.BRepAdaptor_CompCurve(spine.wrapped, true);
  const p = new oc.gp_Pnt();
  const v = new oc.gp_Vec();
  try {
    const u0 = ad.FirstParameter();
    const u1 = ad.LastParameter();
    const at = (u: number): number => {
      const q = ad.Value(u);
      const d = dist([q.X(), q.Y(), q.Z()], mid);
      q.delete();
      return d;
    };
    const steps = 2000;
    let best = u0;
    let least = Infinity;
    for (let i = 0; i <= steps; i++) {
      const u = u0 + ((u1 - u0) * i) / steps;
      const d = at(u);
      if (d < least) {
        least = d;
        best = u;
      }
    }
    let lo = Math.max(u0, best - (u1 - u0) / steps);
    let hi = Math.min(u1, best + (u1 - u0) / steps);
    for (let k = 0; k < 80; k++) {
      const m1 = lo + (hi - lo) / 3;
      const m2 = hi - (hi - lo) / 3;
      if (at(m1) < at(m2)) hi = m2;
      else lo = m1;
    }
    ad.D1((lo + hi) / 2, p, v);
    return { o: [p.X(), p.Y(), p.Z()], t: norm([v.X(), v.Y(), v.Z()]) };
  } finally {
    v.delete();
    p.delete();
    ad.delete();
  }
}

/**
 * Round a closed path the profile's end meets its start: turned by the twist round the path, the wire `w` (the
 * outline or a hole of the profile whose outline is `outer`) must lie on itself again (a square by 90 or 180, any
 * shape by 360). Turned any other way, its end met its start askew, and the body came out with the two glued
 * together all the same, its volume wrong, nothing said.
 */
function twistClosesUp(w: Wire, outer: Wire, spine: Wire, deg: number): boolean {
  const turn = ((deg % 360) + 360) % 360;
  if (turn < 1e-6 || 360 - turn < 1e-6) return true;
  const pts = (x: Wire, n: number): Vec3[] => x.edges.flatMap((e) => Array.from({ length: n + 1 }, (_, i) => e.pointAt(i / n).toTuple() as Vec3));
  const around = pts(outer, 32);
  const mid = scale(around.reduce((a, b) => add(a, b), [0, 0, 0] as Vec3), 1 / around.length);
  // The place on the path the profile stands at, and the path's direction there.
  const { o, t } = pathNear(spine, mid);
  const a = (turn * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const turned = (q: Vec3): Vec3 => {
    const r = sub(q, o);
    return add(o, add(add(scale(r, c), scale(cross(t, r), s)), scale(t, dot(t, r) * (1 - c))));
  };
  const dense = pts(w, 400);
  const [lo, hi] = w.boundingBox.bounds as [Vec3, Vec3];
  const tol = Math.max(1e-6, dist(lo, hi) * 4e-3);
  return pts(w, 24).every((q) => {
    const r = turned(q);
    return dense.some((d) => dist(d, r) <= tol);
  });
}

/**
 * A curve wound round a sweep's path that turns `deg` degrees from start to
 * end, evenly by length, `reach` out from the path: a sweep that keeps the
 * profile pointing at it twists. It starts from the path's own frame that
 * doesn't spin (rotation minimizing, by double reflection), so a twist of 0
 * would be the plain sweep.
 */
function twistGuide(spine: Wire, deg: number, reach: number): Wire {
  const oc = getOC();
  const ad = new oc.BRepAdaptor_CompCurve(spine.wrapped, true);
  const u0 = ad.FirstParameter();
  const u1 = ad.LastParameter();
  const n = Math.min(600, 64 + Math.ceil((Math.abs(deg) / 360) * 32));
  const pts: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    const p = ad.Value(u0 + ((u1 - u0) * i) / n);
    pts.push([p.X(), p.Y(), p.Z()]);
    p.delete();
  }
  ad.delete();
  const tan = pts.map((_, i) => norm(sub(pts[Math.min(n, i + 1)], pts[Math.max(0, i - 1)])));
  // Any square-on direction to start with.
  const t0 = tan[0];
  let r = norm(cross(t0, Math.abs(t0[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const along = [0];
  for (let i = 1; i <= n; i++) along.push(along[i - 1] + len(sub(pts[i], pts[i - 1])));
  const total = along[n] || 1;
  const out: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    if (i > 0) {
      const v1 = sub(pts[i], pts[i - 1]);
      const c1 = dot(v1, v1);
      if (c1 > 1e-18) {
        const rL = sub(r, scale(v1, (2 / c1) * dot(v1, r)));
        const tL = sub(tan[i - 1], scale(v1, (2 / c1) * dot(v1, tan[i - 1])));
        const v2 = sub(tan[i], tL);
        const c2 = dot(v2, v2);
        r = norm(c2 > 1e-18 ? sub(rL, scale(v2, (2 / c2) * dot(v2, rL))) : rL);
      }
    }
    const a = ((deg * Math.PI) / 180) * (along[i] / total);
    const b = cross(tan[i], r);
    out.push(add(pts[i], scale(add(scale(r, Math.cos(a)), scale(b, Math.sin(a))), reach)));
  }
  return assembleWire([makeBSplineApproximation(out, { tolerance: reach * 1e-5, degMax: 5, degMin: 3 })]);
}

/**
 * A loft carried along a spine: the guide curve, or (a closed loop with no
 * guide) a smooth closed curve through the profiles' middles in the order
 * they were picked. Each profile sits where it is drawn; the body passes
 * through them in their order along the spine.
 */
function loftAlong(wires: Wire[], guide: Wire | null, closed: boolean): Shape3D {
  const oc = getOC();
  const mid = (w: Wire): Vec3 => {
    const [lo, hi] = w.boundingBox.bounds as [Vec3, Vec3];
    return scale(add(lo, hi), 0.5);
  };
  let spine = guide;
  let order = wires;
  if (!spine) {
    // A closed curve through the middles (Catmull-Rom: through each one, smooth all round).
    const c = wires.map(mid);
    const n = c.length;
    const pts: Vec3[] = [];
    const steps = 24;
    for (let i = 0; i < n; i++) {
      const [p0, p1, p2, p3] = [c[(i - 1 + n) % n], c[i], c[(i + 1) % n], c[(i + 2) % n]];
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        const t2 = t * t;
        const t3 = t2 * t;
        const w = [-t3 + 2 * t2 - t, 3 * t3 - 5 * t2 + 2, -3 * t3 + 4 * t2 + t, t3 - t2].map((x) => x / 2);
        pts.push(add(add(scale(p0, w[0]), scale(p1, w[1])), add(scale(p2, w[2]), scale(p3, w[3]))));
      }
    }
    pts.push(pts[0]);
    const size = Math.max(...c.map((p) => len(sub(p, c[0]))), 1);
    spine = assembleWire([makeBSplineApproximation(pts, { tolerance: size * 1e-5, degMax: 5, degMin: 3 })]);
  } else {
    // Along a guide: in the order they lie along it.
    const ad = new oc.BRepAdaptor_CompCurve(spine.wrapped, true);
    const u0 = ad.FirstParameter();
    const u1 = ad.LastParameter();
    const samples: Vec3[] = [];
    for (let i = 0; i <= 200; i++) {
      const p = ad.Value(u0 + ((u1 - u0) * i) / 200);
      samples.push([p.X(), p.Y(), p.Z()]);
      p.delete();
    }
    ad.delete();
    const at = (w: Wire) => {
      const m = mid(w);
      let best = 0;
      samples.forEach((p, i) => len(sub(p, m)) < len(sub(samples[best], m)) && (best = i));
      return best;
    };
    order = [...wires].sort((a, b) => at(a) - at(b));
  }
  const builder = new oc.BRepOffsetAPI_MakePipeShell(spine.wrapped);
  try {
    builder.SetMode(false);
    for (const w of order) builder.Add(w.wrapped, false, false);
    if (closed && guide) builder.Add(order[0].wrapped, false, false);
    builder.Build(new oc.Message_ProgressRange());
    if (!builder.IsDone()) throw new Error("no shape");
    builder.MakeSolid();
    const shape = cast(builder.Shape());
    if (!isShape3D(shape)) throw new Error("no solid");
    return shape;
  } catch {
    throw new Error(guide ? "The profiles can't be carried along that guide - each one needs to sit across it" : "These profiles can't be joined into a closed loop");
  } finally {
    builder.delete();
  }
}

/**
 * Where a round or a chamfer ends on a flat face, the kernel hands back the piece of that face beside its end as
 * a spline surface: flat, but not a plane to it, so it is never merged with the rest of the face - a cube's side
 * came out in five pieces, with curved lines across it where nothing bends. Those pieces are made planes again
 * and the body put together from its faces, so the face is one. Only if the result is sound and the same volume.
 */
function flatSplinesPlain(body: Shape3D): Shape3D {
  try {
    const faces = body.faces;
    if (faces.every((f) => f.geomType === "PLANE" || f.geomType === "CYLINDRE" || f.geomType === "CONE" || f.geomType === "SPHERE" || f.geomType === "TORUS")) return body;
    const size = sizeOf(body);
    const P = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
    let found = 0;
    const list = faces.map((f) => {
      if (f.geomType !== "BSPLINE_SURFACE" && f.geomType !== "BEZIER_SURFACE") return f.clone();
      // Flat: every point of it in one plane, the same way up everywhere.
      // (Read the way a face is measured, ocFree.surfaceAt: asking a twisted gear flank for a point's normal
      // by projection brought the kernel down.)
      const mid = surfaceAt(f, 0.5, 0.5);
      if (len(mid.n) < 1e-12) return f.clone();
      const n = norm(mid.n);
      for (const u of [0.02, 0.5, 0.98])
        for (const v of [0.02, 0.5, 0.98]) {
          const at = surfaceAt(f, u, v);
          if (len(at.n) < 1e-12 || Math.abs(dot(sub(at.p, mid.p), n)) > size * 1e-8 || len(cross(norm(at.n), n)) > 1e-7) return f.clone();
        }
      // Its edges in that plane too.
      if (f.edges.some((e) => [0, 0.5, 1].some((k) => Math.abs(dot(sub(P(e.pointAt(k)), mid.p), n)) > size * 1e-7))) return f.clone();
      const holes = f.clone().innerWires();
      const plain = makeFace(f.clone().outerWire(), holes.length ? holes : undefined);
      found++;
      return plain;
    });
    if (!found) return body;
    const made = unify(makeSolid(list) as unknown as Shape3D, size);
    if (made.faces.length >= faces.length || !shapeValid(made) || openEdges(made).length > 0) return body;
    const [v0, v1] = [measureVolume(body), measureVolume(made)];
    return Math.abs(v1 - v0) <= 1e-7 * Math.abs(v0) ? made : body;
  } catch {
    return body;
  }
}

/**
 * Smooth (G2) fillets: the blend's bend eases in from nothing at both faces
 * (no line in reflections where it starts), unlike a circular round whose
 * bend starts all at once. Its cross-section is a degree-5 Bezier whose first
 * and last three control points lie in the faces, so it leaves each face flat
 * (curvature 0) and tangent. It starts where a round of the same radius would.
 * Made for straight edges between flat faces (a prism of the corner, cut away
 * or, in an inside corner, added) and full circular edges between a flat face
 * and a cylinder (the same section spun round the axis).
 */
function g2Fillet(body: Shape3D, edges: Edge[], r: number): Shape3D {
  const out = blendFillet(body, edges, r, true);
  // Not taken with edges pinched that the body did not have: a sound-looking solid that is not one. (A block with a
  // pocket, every edge rounded Smooth 2: some outside cuts found nothing to cut after the fills, and the body was
  // kept with five pinched edges and no word.)
  if (pinchedEdges(out) > pinchedEdges(body)) throw new Error("Smooth can't round these edges together at this size: the rounds meet in a pinch - try another size, or set Blend to Round");
  return out;
}

/**
 * Rounds built from their own cross-section (see g2Fillet): `smooth`, the G2
 * Bezier; otherwise a true circular arc. Made with booleans, the round trims
 * whatever it runs into: a round too big for the face beside it cuts on
 * through that face's far edge, still exactly round (overflow, keep surface).
 */
function blendFillet(body: Shape3D, edges: Edge[], r: number, smooth: boolean): Shape3D {
  const P = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
  const made: { tool: Shape3D; convex: boolean; along: Vec3 | null; again?: Vec3; filled?: Vec3 }[] = [];
  // The straight inside edges picked, with their ends: where two of them meet end to end (a groove turning a
  // corner), their fills are mitred into each other there - see below.
  const inside = edges.filter((e) => e.geomType === "LINE" && edgeTurn(body, e) === -1).map((e) => ({ e, ends: [P(e.startPoint), P(e.endPoint)] as [Vec3, Vec3] }));
  // A Smooth round of a groove that turns a corner (two joined bodies, every edge picked): refused, saying so. Its
  // fills joined at the corner stood out past the faces there, and the outer rounds cut that into blocks and
  // crumbs; kept to the faces, they meet along a line only, which the kernel will not join.
  // (Only where an outside edge that is picked too ends at that corner. A pocket's floor edges, a floor edge with an
  // upright one, the foot of a step: no outer round arrives there, and those were refused with the rest.)
  if (smooth) {
    const tolV = Math.max(1e-7, sizeOf(body) * 1e-9);
    const outer = edges.filter((e) => edgeTurn(body, e) === 1).flatMap((e) => [P(e.startPoint), P(e.endPoint)]);
    if (outer.length && inside.some((a, i) => inside.some((b, j) => j > i && a.ends.some((p) => b.ends.some((q) => dist(p, q) < tolV) && outer.some((q) => dist(p, q) < tolV)))))
      throw new Error("Smooth can't round a groove that turns a corner yet - set Blend to Round, or leave the groove's edges out");
  }
  for (const e of edges) {
    stillAtIt();
    const two = facesBeside(body, e);
    if (two.length < 2) throw new Error("That edge has a face on one side only: there's nothing to round across");
    const [fa, fb] = two;
    const kinds = [fa.geomType, fb.geomType];
    // A point on the edge, the edge's direction there, and each face's way in from it.
    let at: Vec3;
    let t: Vec3;
    let length = 0;
    let axis: { c: Vec3; dir: Vec3 } | null = null;
    if (e.geomType === "LINE" && kinds.every((k) => k === "PLANE")) {
      const a = P(e.startPoint);
      const b = P(e.endPoint);
      length = len(sub(b, a));
      t = norm(sub(b, a));
      at = a;
    } else if (e.geomType === "CIRCLE" && kinds.includes("PLANE") && kinds.includes("CYLINDRE") && len(sub(P(e.startPoint), P(e.endPoint))) < 1e-7) {
      const [p0, p1, p2] = [0, 1 / 3, 2 / 3].map((u) => P(e.pointAt(u)));
      const n = norm(cross(sub(p1, p0), sub(p2, p0)));
      // The circle's centre: equally far from all three points.
      const ab = sub(p1, p0);
      const ac = sub(p2, p0);
      const abXac = cross(ab, ac);
      const c = add(p0, scale(add(scale(cross(abXac, ab), dot(ac, ac)), scale(cross(ac, abXac), dot(ab, ab))), 1 / (2 * dot(abXac, abXac))));
      axis = { c, dir: n };
      at = p0;
      t = norm(cross(n, sub(p0, c)));
    } else throw new Error(smooth ? "Smooth (G2) works on straight edges between flat faces and on the round edges of cylinders - set Blend to Round for this edge" : "unsupported edge");
    const probe = Math.max(1e-4, r * 1e-3);
    // (Asked at the edge's middle: at an end that is a wall's corner, a step either way is still on the face's rim.)
    const from = axis ? at : add(at, scale(t, length / 2));
    const inward = (face: Face): Vec3 => {
      const nrm = norm(P(face.normalAt(from)));
      let u = norm(cross(nrm, t));
      const q = makeVertex(add(from, scale(u, probe)));
      if (distanceBetween(face, q) > probe * 0.5) u = scale(u, -1);
      q.delete();
      return u;
    };
    const u1 = inward(fa);
    const u2 = inward(fb);
    const n1 = norm(P(fa.normalAt(from)));
    const n2 = norm(P(fb.normalAt(from)));
    const convex = dot(n1, u2) < 0;
    const cosA = Math.max(-1, Math.min(1, dot(u1, u2)));
    const phi = Math.acos(cosA);
    if (phi > Math.PI - 1e-3) throw new Error("The faces meet almost flat there: there's no corner to blend");
    const d = r / Math.tan(phi / 2);
    // The corner's section, pushed past the faces on the side away from the blend (no faces lying on faces).
    const back = convex ? 1 : -1;
    const ext = axis ? 0 : Math.max(d, length * 0.02);
    const O = sub(at, scale(t, ext));
    const A = add(O, scale(u1, d));
    const B = add(O, scale(u2, d));
    // The round's middle: on the bisector, a radius short of its centre.
    const bis = norm(add(u1, u2));
    const mkCurve = () =>
      smooth
        ? makeBezierCurve([A, add(O, scale(u1, 0.7 * d)), add(O, scale(u1, 0.4 * d)), add(O, scale(u2, 0.4 * d)), add(O, scale(u2, 0.7 * d)), B])
        : makeThreePointArc(A, add(O, scale(bis, r / Math.sin(phi / 2) - r)), B);
    const curve = mkCurve();
    const outB = add(B, scale(n2, back * d));
    const outO = add(O, scale(add(n1, n2), back * d));
    const outA = add(A, scale(n1, back * d));
    const wire = assembleWire([curve, makeLine(B, outB), makeLine(outB, outO), makeLine(outO, outA), makeLine(outA, A)]);
    const section = makeFace(wire);
    const tool = (axis ? revolution(section, axis.c, axis.dir, 360) : basicFaceExtrusion(section, new Vector(scale(t, length + 2 * ext)))) as Shape3D;
    // An inside edge's fill with its own section only, nothing of the block behind the two faces. (With that block,
    // a round bigger than a wall is thick stood out through the wall's far side: a hollow tray's inner edges
    // rounded 2.5 on walls 2 thick came out half a millimetre bigger all round, a rib's foot rounded 5 on a rib
    // 4 thick grew a bar along the rib's other side.)
    let bared: Shape3D | null = null;
    const bare = () => (bared ??= (tool.intersect(halfBox(at, n1, length * 4 + d * 8)) as Shape3D).intersect(halfBox(at, n2, length * 4 + d * 8)) as Shape3D);
    // The piece between the two faces and nowhere else (see heldByBoth).
    const held = () => (axis ? heldByRound(tool, kinds[0] === "PLANE" ? [fa, n1] : [fb, n2], kinds[0] === "PLANE" ? fb : fa, axis, d) : heldByBoth(convex ? tool : bare(), [fa, u2], [fb, u1], d));
    let piece: Shape3D | null = null;
    if (convex && !axis)
      try {
        const core = () => makeFace(assembleWire([mkCurve(), makeLine(B, O), makeLine(O, A)]));
        piece = cornerCut(body, tool, { e, fa, fb, n1, n2, u1, u2, t, at, length, ext, d, r, pad: makePolygon([O, B, outB, outO, outA, A]), core });
      } catch (err) {
        if (isFault(err)) throw err;
        piece = null;
      }
    // An inside edge's fill, at an end where another picked inside edge goes on from it: not cut to the two faces'
    // outlines there - that left the two fills touching along a line only, which the kernel will not join (two
    // bodies joined with every edge picked: "the shapes only just overlap") - but run on past the end and cut
    // on the plane halfway between the two edges, where it meets the other fill face to face.
    // (Only where the groove turns round an outside corner, the other edge leading away from both faces: the foot
    // of a tower, the seam of two joined bodies. In a pocket's corner the other edge runs along one of the faces,
    // and the two fills cut to their faces lie through each other there as they are.)
    const mitred = (): Shape3D | null => {
      if (convex || axis) return null;
      const tolV = Math.max(1e-7, length * 1e-7);
      const mine = [at, add(at, scale(t, length))];
      const planes: { v: Vec3; n: Vec3 }[] = [];
      const open: boolean[] = [];
      for (const [k, v] of mine.entries()) {
        const away = scale(t, k === 0 ? 1 : -1);
        const others = inside
          .filter((o) => !o.e.isSame(e) && o.ends.some((q) => dist(q, v) < tolV))
          .map((o) => norm(sub(dist(o.ends[0], v) < tolV ? o.ends[1] : o.ends[0], v)))
          .filter((w) => dot(w, u1) < 1e-3 && dot(w, u2) < 1e-3);
        open.push(!others.length);
        for (const w of others) {
          const n = sub(away, w);
          if (len(n) > 1e-6) planes.push({ v, n: norm(n) });
        }
      }
      if (!planes.length) return null;
      const long = bare();
      // (An end with no such edge: cut there by the faces' outlines as ever - by the half of the fill on that side.)
      let out: Shape3D = long;
      if (open.some(Boolean)) {
        const whole = held();
        const mid = add(at, scale(t, length / 2));
        const keepHeld = halfBox(mid, scale(t, open[0] ? -1 : 1), length * 4 + d * 8);
        const keepLong = halfBox(mid, scale(t, open[0] ? 1 : -1), length * 4 + d * 8);
        out = open.every(Boolean) ? whole : ((whole.intersect(keepHeld) as Shape3D).fuse(long.intersect(keepLong) as Shape3D) as Shape3D);
      }
      for (const pl of planes) out = out.intersect(halfBox(pl.v, pl.n, length * 4 + d * 8)) as Shape3D;
      return isEmpty(out) ? null : out;
    };
    let fill: Shape3D | null = null;
    try {
      fill = mitred();
    } catch (err) {
      if (isFault(err)) throw err;
    }
    // (An outside corner's cut, whole or fitted to its corners: a point just inside the old edge, which it takes away
    // - looked for again after the cuts, see below. Only the whole ones were: a slot's two upright edges at its
    // mouth, every edge of the block picked, Smooth 2, stayed sharp from end to end with no word.)
    const again = piece ? add(add(at, scale(t, length / 2)), scale(add(u1, u2), 0.05 * d)) : undefined;
    // (A straight inside edge's fill: a point just off the old corner, in the room the fill takes up.)
    const filled = !convex && !axis ? add(add(at, scale(t, length / 2)), scale(add(u1, u2), 0.05 * d)) : undefined;
    made.push({ tool: piece ?? (convex ? sparing(tool, held, body, r) : (fill ?? held())), convex, along: axis ? null : t, again, filled });
  }
  // Two rounds side by side that run into each other along their length (both
  // edges of a block narrower than the two of them): that isn't a round that
  // overflows a face, it doesn't fit. (Rounds meeting at a corner are fine.)
  for (let i = 0; i < made.length; i++)
    for (let j = i + 1; j < made.length; j++) {
      const [a, b] = [made[i], made[j]];
      if (!a.along || !b.along || Math.abs(dot(a.along, b.along)) < 0.999) continue;
      const both = a.tool.intersect(b.tool).intersect(body) as Shape3D;
      if (measureVolume(both) > 1e-6 * Math.pow(r, 3)) throw new Error("Those rounds run into each other - make the radius smaller");
    }
  let out = body;
  // (The inside corners' fills first, on the body as it is, then the outside corners' cuts - which trim a fill's
  // end where they cross it. A fill joined after the cuts beside it found its faces cut back there, and only
  // touched what was left: two bodies joined, every edge picked, came out as "the shapes only just overlap".)
  // (Several fills: joined to each other first, then to the body in one go. One by one, the fourth side of a
  // groove that runs all the way round came back from the kernel as nothing at all.)
  let filled = false;
  const fills = made.filter((x) => !x.convex && !isEmpty(x.tool)).map((x) => x.tool);
  // (A single fill too, here: left to the loop below, it was joined after the cuts taken off in groups, and its
  // ends stood as lumps on pinched edges - an L-shaped block with every edge picked came out unsound.)
  if (fills.length)
    try {
      out = checkedBoolean("fuse", body, fills.length > 1 ? fuseAll(fills) : fills[0]);
      filled = true;
    } catch (err) {
      if (isFault(err)) throw err;
      out = body;
    }
  const cutWith = (from: Shape3D, order: typeof made): Shape3D => {
    let out = from;
    // Many outside cuts: in groups of cuts that are clear of each other, each group taken off in one go. One by
    // one, each cut on a body the ones before had already made bigger, 160 of them took over two minutes; all in
    // one go, with the cuts crossing at every corner, a minute and a half. (Kept where the body comes out a little
    // smaller, as cuts leave it; else one by one as before.)
    let cutAll = false;
    {
      const cuts = order.filter((x) => x.convex && !isEmpty(x.tool)).map((x) => x.tool);
      if (cuts.length > 8)
        try {
          const boxes = cuts.map((c) => c.boundingBox.bounds as [Vec3, Vec3]);
          const apart = (a: [Vec3, Vec3], b: [Vec3, Vec3]) => [0, 1, 2].some((k) => a[0][k] > b[1][k] + 1e-6 || b[0][k] > a[1][k] + 1e-6);
          const groups: number[][] = [];
          for (let k = 0; k < cuts.length; k++) {
            const g = groups.find((list) => list.every((o) => apart(boxes[k], boxes[o])));
            if (g) g.push(k);
            else groups.push([k]);
          }
          let all = out;
          for (const g of groups) {
            stillAtIt();
            all = booleanWith("cut", all, g.map((k) => cuts[k]), sizeOf(body));
          }
          const [v0, v1] = [Math.abs(quickVolume(out)), Math.abs(quickVolume(all))];
          // (And in as many pieces as before, with no edge pinched that was not. Beside the end of an inside edge's
          // fill a group left a lump of the corner standing on two pinched edges - an L-shaped block with every
          // edge picked came out unsound, where one by one it is whole.)
          if (v1 > v0 * 0.5 && v1 < v0 && shapeValid(all) && solidCount(all) === solidCount(out) && pinchedEdges(all) <= pinchedEdges(out)) {
            out = all;
            cutAll = true;
          }
        } catch (err) {
          if (isFault(err)) throw err;
        }
    }
    for (const m of [...order.filter((x) => !x.convex), ...order.filter((x) => x.convex)]) {
      if (isEmpty(m.tool) || (filled && !m.convex) || (cutAll && m.convex)) continue;
      stillAtIt();
      if (!m.convex) out = checkedBoolean("fuse", out, m.tool);
      else {
        // (A cut that comes back as next to nothing - beside a fill's end, the kernel's plain cut left two crumbs
        // of the body - is made again the tolerant way, and refused where that is no better.)
        const plain = out.cut(m.tool) as Shape3D;
        if (booleanVolumeOk("cut", out, m.tool, plain)) out = plain;
        else {
          const tolerant = fuzzyBoolean("cut", out, m.tool);
          // (Saying what to try: a block with a square pocket, every edge picked, Smooth 1, was refused with only
          // "the blend's cut did not come out". Made first, before the others, that cut fails the same.)
          if (!booleanVolumeOk("cut", out, m.tool, tolerant))
            throw new Error(smooth ? "Smooth can't cut one of these edges with the others at this size - try another size, round fewer edges at once, or set Blend to Round" : "The round can't cut one of these edges with the others at this size - try another size, or round fewer edges at once");
          out = tolerant;
        }
      }
    }
    return out;
  };
  // An outside edge still there after its cut (a point just inside it is still in the body): the cuts made over,
  // those edges' first. (A cut's round face runs out flat along both faces, and after some of the others the
  // kernel finds nothing to cut there and hands the body back as it was: a block with all twelve edges picked,
  // Smooth, kept one of them sharp from end to end. On the body as it was, the same cut takes.)
  const kept = (s: Shape3D) => made.filter((m) => m.again && insideOf(s, [m.again])[0]);
  let done = cutWith(out, made);
  // (Up to three times, each with the edges left so far first; the one that leaves fewest is taken. It does not
  // always get them all: where two cuts' round faces touch on the face between their edges, both run out flat
  // there, and the kernel can fail to find the line they cross along. Not on a body of many edges, where each
  // time over is a long wait.)
  try {
    const first: typeof made = [];
    let left = made.filter((m) => m.convex).length > 40 ? [] : kept(done);
    for (let turn = 0; turn < 3 && left.length; turn++) {
      first.unshift(...left.filter((m) => !first.includes(m)));
      const over = cutWith(out, [...first, ...made.filter((m) => !first.includes(m))]);
      const still = kept(over);
      if (still.length < left.length && shapeValid(over) && solidCount(over) === solidCount(done) && pinchedEdges(over) <= pinchedEdges(done)) done = over;
      left = still;
    }
  } catch (err) {
    if (isFault(err)) throw err;
  }
  // Edges still sharp after all that: said so, not kept without a word. (A plus-shaped plate with every edge
  // picked, Smooth 2, kept one bottom edge sharp from end to end; a block with four square holes, Smooth 2, two; a
  // stepped block, Smooth 3, one outside edge and the step's inside edge, unfilled.)
  if (smooth) {
    const sharp = made.filter((m) => m.again || m.filled);
    const n = sharp.length ? insideOf(done, sharp.map((m) => (m.again ?? m.filled)!)).filter((x, i) => x === !!sharp[i].again).length : 0;
    if (n) editNotes.push(`${n === 1 ? "One of the edges was" : `${n} of the edges were`} left sharp: Smooth could not round ${n === 1 ? "it" : "them"} together with the others at this size. Try another size, or round ${n === 1 ? "it" : "them"} again on ${n === 1 ? "its" : "their"} own.`);
  }
  return done;
}

/** The half of space the normal points into from the plane through p, as a box `L` across. */
function halfBox(p: Vec3, n: Vec3, L: number): Shape3D {
  let box = makeBox([-L, -L, 0], [L, L, 2 * L]) as Shape3D;
  const across = Math.hypot(n[0], n[1]);
  if (across > 1e-9) box = box.rotate((Math.atan2(across, n[2]) * 180) / Math.PI, [0, 0, 0], [-n[1], n[0], 0]) as Shape3D;
  else if (n[2] < 0) box = box.rotate(180, [0, 0, 0], [1, 0, 0]) as Shape3D;
  return box.translate(p) as Shape3D;
}

/**
 * A blend's piece (an inside corner's fill, an outside corner's cut), kept to where both faces of its edge are:
 * made as long as the edge and a little more, and as deep as the radius, it took no notice of what stood there.
 * A fill stood out past a face that narrows to nothing at the edge's ends (the flat top of a round boss against
 * a wall) as a bar with a block under each end; a cut went on into a wall the edge ends at, or one standing on
 * the face nearer than the radius. Each face, made a slab on both sides of itself, cuts the piece to its own
 * outline: what is left lies between the two faces and nowhere else.
 */
function heldByBoth(tool: Shape3D, a: [Face, Vec3], b: [Face, Vec3], d: number): Shape3D {
  let out = tool;
  // (Each face's outline is carried the other face's way, not square to itself: in a corner that isn't square,
  // that is where the piece lies over it.)
  for (const [face, n] of [a, b]) {
    const slab = basicFaceExtrusion(face.clone().translate(scale(n, -1.5 * d)) as Face, new Vector(scale(n, 3 * d))) as Shape3D;
    out = out.intersect(slab) as Shape3D;
  }
  return out;
}

/**
 * The kernel's refusal of a round or a bevel because it found no edge there to work on at all (the faces beside it
 * meet smoothly): a refusal no other size changes.
 */
function noEdgesToRound(err: unknown): boolean {
  const said = kernelWords(err);
  return !!said && said.kind === "Standard_Failure" && /no suitable edges/i.test(said.words);
}

/** Which way a body turns at an edge: 1 an outside corner, -1 an inside one, 0 next to flat (to about 8 degrees) or not to be told. */
function edgeTurn(body: Shape3D, e: Edge): number {
  try {
    const P = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
    const two = facesBeside(body, e);
    if (two.length !== 2) return 0;
    const at = P(e.pointAt(0.5));
    const t = norm(sub(P(e.pointAt(0.51)), P(e.pointAt(0.49))));
    const [n1, n2] = two.map((fc) => norm(P(fc.normalAt(at))));
    const probe = Math.max(1e-4, e.length * 1e-3);
    let u2 = norm(cross(n2, t));
    const q = makeVertex(add(at, scale(u2, probe)));
    if (distanceBetween(two[1], q) > probe * 0.5) u2 = scale(u2, -1);
    q.delete();
    const s = dot(n1, u2);
    return Math.abs(s) < 0.14 ? 0 : s < 0 ? 1 : -1;
  } catch {
    return 0;
  }
}

/** Each edge's two ends, read once (by edge: the same edge object asked again). */
function edgeEnds(): (e: Edge) => Vec3[] {
  const got = new Map<Edge, Vec3[]>();
  return (e) => {
    let two = got.get(e);
    if (!two) got.set(e, (two = [e.startPoint.toTuple() as Vec3, e.endPoint.toTuple() as Vec3]));
    return two;
  };
}

/**
 * How far apart two edges' boxes are (0 where they overlap). Each box holds its whole edge, so no point of one edge
 * is nearer the other than this: a pair of edges whose boxes are already farther apart than what is looked for is
 * passed over without measuring point after point along them. (Both rims of a 16-sided tray rounded at once, 64
 * edges: the checks before the round measured thousands of pairs of them point by point, nearly all far apart - the
 * whole step took 2.2 s, now 0.7 s.)
 */
function edgesApartBy(a: Edge, b: Edge): number {
  const [p, q] = [looseBox(a as unknown as Shape3D), looseBox(b as unknown as Shape3D)];
  let s = 0;
  for (let k = 0; k < 3; k++) {
    const d = Math.max(0, p[0][k] - q[1][k], q[0][k] - p[1][k]);
    s += d * d;
  }
  return Math.sqrt(s);
}

/**
 * Two of the picked edges on either side of one flat face too narrow for both rounds (or bevels): each takes
 * r·tan(turn/2) of the face beside its edge - r at a square corner - and between them they would take more than
 * the face is wide, along most of its length. The kernel, asked for such a round (a hollow body's open rim: its
 * outer and inner edges both rounded 1 on a wall 1.5 thick), never came back. Edges that meet at a corner are
 * not counted (rounds there run into each other as they should).
 */
function roundsCollide(body: Shape3D, edges: Edge[], r: number, bevel: boolean): boolean {
  if (edges.length < 2 || edges.length > 64) return false;
  try {
    const P = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
    const takes = (e: Edge): number => {
      const two = facesBeside(body, e);
      if (two.length !== 2) return 0;
      if (bevel) return r;
      const at = P(e.pointAt(0.5));
      const [n1, n2] = two.map((fc) => norm(P(fc.normalAt(at))));
      const turn = Math.acos(Math.max(-1, Math.min(1, dot(n1, n2))));
      return r * Math.tan(Math.min(turn, Math.PI * 0.9) / 2);
    };
    const ends = edgeEnds();
    const meet = (a: Edge, b: Edge) => ends(a).some((p) => ends(b).some((q) => dist(p, q) < 1e-6 * Math.max(1, a.length)));
    const take = new Map<Edge, number>();
    const of = (e: Edge) => take.get(e) ?? (take.set(e, takes(e)), take.get(e)!);
    const table = besideTable(body);
    for (const [k, fc] of table.faces.entries()) {
      if (fc.geomType !== "PLANE") continue;
      const on = edges.filter((e) => table.edges[k].some((x) => x.isSame(e)));
      for (let i = 0; i < on.length; i++)
        for (let j = i + 1; j < on.length; j++) {
          const [a, b] = [on[i], on[j]];
          if (meet(a, b)) continue;
          const need = of(a) + of(b);
          if (!(need > 0)) continue;
          // (Their boxes that far apart: no point of one is nearer the other than that - see edgesApartBy.)
          if (edgesApartBy(a, b) >= need * (1 - 1e-4)) continue;
          let close = 0;
          const N = 9;
          for (let k = 0; k < N; k++) if (pointToEdge(P(a.pointAt((k + 0.5) / N)), b) < need * (1 - 1e-4)) close++;
          if (close > N / 2) return true;
        }
    }
  } catch (err) {
    if (isFault(err)) throw err;
  }
  return false;
}

/**
 * A round (or bevel) that takes a flat face beside its edge exactly to that face's far edge - or two that between
 * them take exactly all of it: 2 on the rim of a wall 2 thick, 4 on both edges of a block 8 wide. The kernel, asked
 * for exactly that, at best refuses and at worst breaks down altogether (a tray's rim rounded its wall's thickness:
 * two of its four sides were refused, the other two brought the engine down). A hair less is the same shape to a
 * millionth of a millimetre, and is what is asked for instead. (`near`: how close to exactly, as a part of the width.)
 */
function takesWholeFace(body: Shape3D, edges: Edge[], r: number, bevel: boolean, near = 1e-5): boolean {
  if (edges.length > 64) return false;
  try {
    const P = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
    const takes = (e: Edge): number => {
      const two = facesBeside(body, e);
      if (two.length !== 2) return 0;
      if (bevel) return r;
      const at = P(e.pointAt(0.5));
      const [n1, n2] = two.map((fc) => norm(P(fc.normalAt(at))));
      const turn = Math.acos(Math.max(-1, Math.min(1, dot(n1, n2))));
      return r * Math.tan(Math.min(turn, Math.PI * 0.9) / 2);
    };
    const ends = edgeEnds();
    const meet = (a: Edge, b: Edge) => ends(a).some((p) => ends(b).some((q) => dist(p, q) < 1e-6 * Math.max(1, a.length)));
    const table = besideTable(body);
    for (const [k, fc] of table.faces.entries()) {
      if (fc.geomType !== "PLANE") continue;
      const all = table.edges[k];
      for (const a of edges) {
        if (!all.some((x) => x.isSame(a))) continue;
        const mine = takes(a);
        if (!(mine > 0)) continue;
        for (const b of all) {
          if (b.isSame(a) || meet(a, b)) continue;
          const need = mine + (edges.some((x) => x.isSame(b)) ? takes(b) : 0);
          if (edgesApartBy(a, b) > need + near * Math.max(1, need)) continue;
          let exact = 0;
          const N = 5;
          for (let k = 0; k < N; k++) if (Math.abs(pointToEdge(P(a.pointAt((k + 0.5) / N)), b) - need) < near * Math.max(1, need)) exact++;
          if (exact > N / 2) return true;
        }
      }
    }
  } catch (err) {
    if (isFault(err)) throw err;
  }
  return false;
}

/** The flat faces next to a face, across its edges (not `but`) where the body hardly turns: the other half of a side whose corner was dragged. */
function flatNext(body: Shape3D, face: Face, but: Edge, not: Face): Face[] {
  const out: Face[] = [];
  try {
    for (const c of face.edges) {
      if (c.isSame(but)) continue;
      const g = facesBeside(body, c).find((x) => !x.isSame(face));
      if (!g || g.isSame(not) || g.geomType !== "PLANE" || out.some((x) => x.isSame(g))) continue;
      if (edgeTurn(body, c) === 0) out.push(g);
    }
  } catch {
    // none
  }
  return out;
}

/**
 * An outside corner's cut on a straight edge between flat faces: all of the body that lies in the corner (between
 * the two faces' planes and the round, `core`), from one end of the edge to the other. It was kept to under the
 * outlines of the two faces, each carried the other's way. On a solid whose corner was dragged, a side is two
 * triangles a few degrees apart: the triangle beside the edge narrows to a point at the edge's end, the cut narrowed
 * with it, and a spike of the old corner was left standing where the round should run out.
 *
 * What is spared (taken out of the cut): what stands above either face's plane (a wall on the face, a tower nearer
 * than the radius - but not the other triangle of a dragged side, a hair above the plane); what lies past an edge of
 * either face where the body turns inward (the base a side stands on); past an end of the edge, everything where the
 * body goes on there (a wall the edge ends at, the next edge of a bent run), and else any piece that does not reach
 * back to the end (the far side of a slot across the edge).
 */
function cornerCut(
  body: Shape3D,
  tool: Shape3D,
  g: { e: Edge; fa: Face; fb: Face; n1: Vec3; n2: Vec3; u1: Vec3; u2: Vec3; t: Vec3; at: Vec3; length: number; ext: number; d: number; r: number; pad: Face; core: () => Face },
): Shape3D {
  const P = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
  const small = 1e-6 * Math.pow(g.r, 3);
  const has = (s: Shape3D) => !isEmpty(s) && measureVolume(s) > small;
  const prism = (face: Face, by: Vec3) => basicFaceExtrusion(face, new Vector(by)) as Shape3D;
  let cutter = tool;
  const spare = (s: Shape3D) => {
    if (has(s)) cutter = cutter.cut(s) as Shape3D;
  };
  // Above the faces.
  let up = body.intersect(prism(g.pad, scale(g.t, g.length + 2 * g.ext))) as Shape3D;
  if (has(up)) {
    for (const [face, other, n] of [
      [g.fa, g.fb, g.n1],
      [g.fb, g.fa, g.n2],
    ] as [Face, Face, Vec3][])
      for (const flat of flatNext(body, face, g.e, other)) {
        if (Math.abs(dot(norm(P(flat.normalAt())), n)) < 0.5) continue;
        up = up.cut(prism(flat.clone().translate(scale(n, -0.25 * g.d)) as Face, scale(n, 2 * g.d))) as Shape3D;
      }
    spare(up);
  }
  // Past the edges where the body turns inward.
  const whole = prism(g.core(), scale(g.t, g.length + 2 * g.ext));
  for (const [face, other, carry] of [
    [g.fa, g.fb, g.u2],
    [g.fb, g.fa, g.u1],
  ] as [Face, Face, Vec3][]) {
    const n = norm(P(face.normalAt()));
    for (const c of face.edges) {
      if (c.isSame(g.e) || edgeTurn(body, c) !== -1) continue;
      const [a, b] = [P(c.startPoint), P(c.endPoint)];
      if (dist(a, b) < 1e-7) continue;
      if (other.edges.some((x) => x.isSame(c))) continue;
      const mid = P(c.pointAt(0.5));
      let w = norm(cross(n, norm(sub(b, a))));
      const probe = Math.max(1e-4, dist(a, b) * 1e-3);
      const q = makeVertex(add(mid, scale(w, probe)));
      if (distanceBetween(face, q) < probe * 0.5) w = scale(w, -1);
      q.delete();
      const far = 4 * g.d + g.ext;
      const quad = makePolygon([a, b, add(b, scale(w, far)), add(a, scale(w, far))].map((p) => sub(p, scale(carry, 1.5 * g.d))));
      spare(body.intersect(whole.intersect(prism(quad, scale(carry, 3 * g.d))) as Shape3D) as Shape3D);
    }
  }
  // Past the ends.
  const eps = Math.max(1e-4, Math.min(g.d, g.length) * 0.02);
  const bis = norm(add(g.u1, g.u2));
  const end = add(g.at, scale(g.t, g.length));
  const goesOn = insideOf(body, [add(sub(g.at, scale(g.t, eps)), scale(bis, 0.3 * eps)), add(add(end, scale(g.t, eps)), scale(bis, 0.3 * eps))]);
  const size = sizeOf(body);
  [0, 1].forEach((k) => {
    // (The core's section stands at the tool's start: a length of the tool before the edge's own start.)
    const section = (k ? g.core().translate(scale(g.t, g.ext + g.length)) : g.core().translate(scale(g.t, g.ext))) as Face;
    const zone = prism((k ? section.clone() : g.core()) as Face, scale(g.t, g.ext));
    const there = body.intersect(zone) as Shape3D;
    if (!has(there)) return;
    if (goesOn[k]) return spare(there);
    // (Whether a lump reaches back to the end: by its corners, one of them on the end's own plane - the zone is
    // the end's section carried along the edge, so what of it lies on that plane lies on the section. Asked of
    // the kernel as a distance, it was a third of the wait on a body with every edge picked.)
    const from = k ? end : g.at;
    for (const lump of subShapes(there, "SOLID")) {
      const piece = cast(lump) as Shape3D;
      const reaches = piece.edges.some((x) => [x.startPoint, x.endPoint].some((v) => Math.abs(dot(sub(P(v), from), g.t)) < size * 1e-6));
      if (!reaches) spare(piece);
    }
  });
  return cutter;
}

/**
 * An outside corner's cut is made bigger than the piece between the faces (out past both, and past the edge's
 * ends), so that none of its faces lies on the body's. Whatever of the body stands in that extra - a wall the
 * edge ends at, a tower on the face nearer than the radius - is spared: taken out of the cut first. Nothing
 * there (most edges): the cut as it is.
 */
function sparing(tool: Shape3D, held: () => Shape3D, body: Shape3D, r: number): Shape3D {
  try {
    const extra = tool.cut(held()) as Shape3D;
    if (isEmpty(extra)) return tool;
    const stands = body.intersect(extra) as Shape3D;
    if (isEmpty(stands) || measureVolume(stands) < 1e-6 * Math.pow(r, 3)) return tool;
    return tool.cut(stands) as Shape3D;
  } catch {
    return tool;
  }
}

/** The same for a round edge: the flat face's outline, and the cylinder's own height (a low boss, a thin disc). */
function heldByRound(tool: Shape3D, flat: [Face, Vec3], round: Face, axis: { c: Vec3; dir: Vec3 }, d: number): Shape3D {
  const [face, n] = flat;
  let out = tool.intersect(basicFaceExtrusion(face.clone().translate(scale(n, -1.5 * d)) as Face, new Vector(scale(n, 3 * d))) as Shape3D) as Shape3D;
  let lo = Infinity;
  let hi = -Infinity;
  let reach = 0;
  for (const e of round.edges)
    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      const p = sub(e.pointAt(u).toTuple() as Vec3, axis.c);
      const h = dot(p, axis.dir);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
      reach = Math.max(reach, len(sub(p, scale(axis.dir, h))));
    }
  if (hi - lo > 1e-9) out = out.intersect(makeCylinder(reach + 3 * d, hi - lo, add(axis.c, scale(axis.dir, lo)), axis.dir) as Shape3D) as Shape3D;
  return out;
}

/**
 * A body with flat faces only, every edge of it rounded `r` at once: what a ball of that radius leaves of it,
 * rolling over it. Outside corners of any number of edges come out as the ball's own (pieces of ball and of
 * cylinder, exact), an inside fold as the round the ball leaves rolling along it.
 * Made as the kernel can build it: the body cut along its inside folds into pieces with outside corners only;
 * each piece brought in by `r` (its flat faces moved in - not those of the cuts), with what the ball beside a fold
 * leaves standing there; each grown back by `r` with round corners; all of them joined.
 * Throws where it does not come out.
 */
function roundFlatBody(body: Shape3D, r: number): Shape3D {
  const oc = getOC();
  const size = sizeOf(body);
  const P = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
  type Flat = { p: Vec3; n: Vec3 };
  const flatOf = (fc: Face): Flat => {
    const c = fc.center;
    return { p: P(c), n: norm(P(fc.normalAt(c))) };
  };
  const onFlat = (fc: Face, pl: Flat) => {
    const q = flatOf(fc);
    return Math.abs(Math.abs(dot(q.n, pl.n)) - 1) < 1e-7 && Math.abs(dot(sub(q.p, pl.p), pl.n)) < size * 1e-7;
  };
  const vol = (x: Shape3D) => Math.abs(quickVolume(x));
  const none = (x: Shape3D) => !(vol(x) > size * size * size * 1e-12);
  const solidsOf = (x: Shape3D) => subShapes(x, "SOLID").map((one) => cast(one) as Shape3D);
  /** The half of space the normal points into, from the plane through p: a box far bigger than the body. */
  const half = (p: Vec3, n: Vec3): Shape3D => {
    const L = size * 4;
    let box = makeBox([-L, -L, 0], [L, L, 2 * L]) as Shape3D;
    const across = Math.hypot(n[0], n[1]);
    if (across > 1e-9) box = box.rotate((Math.atan2(across, n[2]) * 180) / Math.PI, [0, 0, 0], [-n[1], n[0], 0]) as Shape3D;
    else if (n[2] < 0) box = box.rotate(180, [0, 0, 0], [1, 0, 0]) as Shape3D;
    return box.translate(p) as Shape3D;
  };
  /** The two flats either side of an edge that folds inwards (none: an outside edge, or a flat one). */
  const foldAt = (on: Shape3D, e: Edge): [Flat, Flat] | null => {
    const two = facesBeside(on, e);
    if (two.length !== 2) return null;
    const [A, B] = two.map(flatOf);
    if (dot(A.n, B.n) > 1 - 1e-9) return null;
    const at = P(e.pointAt(0.5));
    const t = norm(sub(P(e.endPoint), P(e.startPoint)));
    const probe = Math.max(1e-4, e.length * 1e-3);
    let u = norm(cross(B.n, t));
    const q = makeVertex(add(at, scale(u, probe)));
    if (distanceBetween(two[1], q) > probe * 0.5) u = scale(u, -1);
    q.delete();
    return dot(A.n, u) > 1e-6 ? [A, B] : null;
  };
  // The pieces: cut along the plane that halves each inside fold, till none is left.
  type Piece = { s: Shape3D; cuts: Flat[] };
  const pieces: Piece[] = [];
  const split = (s: Shape3D, cuts: Flat[], depth: number) => {
    let fold: { p: Vec3; n: Vec3 } | null = null;
    for (const e of s.edges) {
      const two = foldAt(s, e);
      if (!two) continue;
      fold = { p: P(e.pointAt(0.5)), n: norm(sub(two[0].n, two[1].n)) };
      break;
    }
    if (!fold) {
      pieces.push({ s, cuts });
      if (pieces.length > 40) throw new Error("too many pieces");
      return;
    }
    if (depth > 12) throw new Error("the folds do not come apart");
    const whole = vol(s);
    for (const side of [1, -1]) {
      const box = half(fold.p, scale(fold.n, side));
      const part = s.intersect(box) as Shape3D;
      box.delete();
      for (const one of solidsOf(part)) {
        if (none(one)) continue;
        if (vol(one) > whole * (1 - 1e-9)) throw new Error("a fold that does not cut");
        split(one, [...cuts, fold], depth + 1);
      }
    }
  };
  split(body, [], 0);
  // Beside each inside fold: what a ball rolling along it outside leaves standing past the two moved-in flats
  // (between them and the ball's middle, twice the radius from where that runs).
  const folds: { A: Flat; B: Flat; left: Shape3D }[] = [];
  for (const e of body.edges) {
    const two = foldAt(body, e);
    if (!two) continue;
    const [A, B] = two;
    const m = norm(add(A.n, B.n));
    const k = r / dot(m, A.n);
    const [p, q] = [P(e.startPoint), P(e.endPoint)];
    const along = sub(q, p);
    const t = norm(along);
    const c = add(p, scale(m, k));
    const tri = makePolygon([add(c, scale(A.n, -2 * r)), sub(p, scale(m, k)), add(c, scale(B.n, -2 * r))]);
    const prism = basicFaceExtrusion(tri, new Vector(along)) as unknown as Shape3D;
    const roll = makeCylinder(2 * r, len(along) + 2 * r, sub(c, scale(t, r)), t) as Shape3D;
    folds.push({ A, B, left: prism.cut(roll) as Shape3D });
    roll.delete();
  }
  // A piece's flats to move in: its own (not the cuts'), and each face of the body it only touches - at a point
  // or along an edge, the piece all on the inner side of it. (A cut through a corner leaves the corner's other
  // faces on the far piece; the ball is held off by them all the same, and without them a round came out
  // standing a tenth of the radius proud of the side it ran into.)
  const bodyFlats = body.faces.map((fc) => ({ fc, pl: flatOf(fc) }));
  const flatsOf = (piece: Piece): { fc: Face; pl: Flat }[] => {
    const own = piece.s.faces.filter((fc) => !piece.cuts.some((c) => onFlat(fc, c))).map((fc) => ({ fc, pl: flatOf(fc) }));
    const points = piece.s.edges.flatMap((e) => [P(e.startPoint), P(e.endPoint)]);
    const tol = size * 1e-7;
    const touching = bodyFlats.filter(
      ({ fc, pl }) =>
        !own.some((o) => onFlat(o.fc, pl)) &&
        points.every((v) => dot(sub(v, pl.p), pl.n) < tol) &&
        points.some((v) => Math.abs(dot(sub(v, pl.p), pl.n)) < tol) &&
        distanceBetween(fc, piece.s) < tol * 10,
    );
    return [...own, ...touching];
  };
  const movedIn = (piece: Piece, flats: { fc: Face; pl: Flat }[], skip: (fc: Face) => boolean): Shape3D => {
    let now = piece.s;
    for (const { fc, pl } of flats) {
      if (skip(fc)) continue;
      const box = half(add(pl.p, scale(pl.n, -r)), pl.n);
      now = now.cut(box) as Shape3D;
      box.delete();
      if (none(now)) break;
    }
    return now;
  };
  const grown: Shape3D[] = [];
  for (const piece of pieces) {
    const flats = flatsOf(piece);
    let inner = movedIn(piece, flats, () => false);
    for (const fold of folds) {
      const room = movedIn(piece, flats, (fc) => onFlat(fc, fold.A) || onFlat(fc, fold.B));
      if (none(room)) continue;
      const left = fold.left.intersect(room) as Shape3D;
      if (none(left)) continue;
      inner = none(inner) ? left : unify(inner.fuse(left) as Shape3D, size);
    }
    if (none(inner)) continue;
    for (const one of solidsOf(inner)) {
      if (none(one)) continue;
      const off = new oc.BRepOffsetAPI_MakeOffsetShape();
      const progress = new oc.Message_ProgressRange();
      try {
        off.PerformByJoin(one.wrapped, r, 1e-6, oc.BRepOffset_Mode.BRepOffset_Skin, false, false, oc.GeomAbs_JoinType.GeomAbs_Arc, false, progress);
        if (!off.IsDone()) throw new Error("a piece did not grow back");
        let got = cast(off.Shape()) as AnyShape;
        if (got.wrapped.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_SHELL) got = makeSolid([got as never]);
        if (!shapeValid(got as Shape3D)) throw new Error("a piece grew back broken");
        grown.push(got as Shape3D);
      } finally {
        progress.delete();
        off.delete();
      }
    }
  }
  if (!grown.length) throw new Error("nothing is left of the body at this radius");
  // (A tolerance a third of the usual: at ten times this the pieces came together with whole sides missing.)
  return grown.length === 1 ? grown[0] : booleanWith("fuse", grown[0], grown.slice(1), size / 3);
}

/**
 * Setback corners: where three or more of the rounded edges meet, the rounds
 * stop `s` from the corner and one smooth patch joins them (it meets every
 * face round it tangentially), instead of the rolling ball's corner. Made by
 * cutting a ball of radius s out of the rounded corner and filling the hole.
 */
function setbackCorners(body: Shape3D, edges: Edge[], s: number, r: number): Shape3D {
  const P = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
  // The corners: points where three or more of the edges end.
  const ends = edges.flatMap((e) => [P(e.startPoint), P(e.endPoint)]);
  const tol = 1e-6 * (1 + Math.max(...ends.map((p) => len(p))));
  const corners: Vec3[] = [];
  for (const p of ends) if (!corners.some((c) => len(sub(c, p)) < tol) && ends.filter((q) => len(sub(q, p)) < tol).length >= 3) corners.push(p);
  if (!corners.length) throw new Error("Setback joins corners where three or more rounded edges meet - pick all the edges round a corner");
  if (s < r * 1.8) throw new Error(`The setback needs to be at least ${Math.ceil(r * 1.8 * 100) / 100} for this radius (it must reach past the rounds' own corner)`);
  for (const e of edges) {
    const at = corners.filter((c) => len(sub(c, P(e.startPoint))) < tol || len(sub(c, P(e.endPoint))) < tol).length;
    if (at && len(sub(P(e.endPoint), P(e.startPoint))) < s * at * 1.05) throw new Error("The setback is longer than an edge it runs along - make it smaller");
  }
  let out = body;
  for (const c of corners) out = patchedCorner(out, c, s, tol);
  return out;
}

/** A ball of radius `s` cut out of the body at `c`, and the hole filled with one patch that meets every face round it smoothly. */
function patchedCorner(body: Shape3D, c: Vec3, s: number, tol: number): Shape3D {
  const oc = getOC();
  const P = (v: { toTuple(): number[] }) => v.toTuple() as Vec3;
  const ball = makeSphere(s).translate(c);
  // (Cut from a copy: the kernel's cut works on the faces it is given, and left a round's face of the body itself
  // wrong - a boss's outline rounded 0.5 came out 196 mm3 bigger than before where the patch was not taken and
  // that body was kept.)
  const cut = deepCopy(body).cut(ball) as Shape3D;
  // (The ball's own faces: on its surface. By a point of the face itself - at an inside corner the hole is most of the
  // ball, and its middle is nowhere near the ball's surface.)
  const near = (fc: Face) => {
    if (fc.geomType !== "SPHERE") return false;
    try {
      return Math.abs(len(sub(P(fc.pointOnSurface(0.5, 0.5)), c)) - s) < s * 0.05 + tol;
    } catch {
      return Math.abs(len(sub(P(fc.center), c)) - s) < s * 0.5 + tol;
    }
  };
  const hole = cut.faces.filter(near);
  const keep = cut.faces.filter((fc) => !near(fc));
  if (!hole.length) throw new Error("The setback missed the corner");
  // The hole's rim, edge after edge, each held smooth to the face beside it.
  // (Not the ball's own seam, which is an edge of the hole's face too and of no face beside it - at an inside corner
  // the hole is big enough to have it.)
  const rim = hole
    .flatMap((fc) => fc.edges)
    .filter((e) => e.geomType !== "LINE" || len(sub(P(e.startPoint), P(e.endPoint))) > tol)
    .filter((e) => keep.some((fc) => fc.edges.some((x) => x.isSame(e))));
  const fill = new oc.BRepOffsetAPI_MakeFilling(3, 15, 2, false, 1e-5, 1e-4, 0.01, 0.1, 8, 9);
  try {
    for (const e of rim) {
      const beside = keep.find((fc) => fc.edges.some((x) => x.isSame(e)));
      if (beside) fill.Add(e.wrapped, beside.wrapped, oc.GeomAbs_Shape.GeomAbs_G1, true);
      else fill.Add(e.wrapped, oc.GeomAbs_Shape.GeomAbs_C0, true);
    }
    fill.Build(new oc.Message_ProgressRange());
    if (!fill.IsDone()) throw new Error("no patch");
    const patch = cast(fill.Shape()) as AnyShape;
    const patchFaces = "faces" in patch ? (patch as unknown as { faces: Face[] }).faces : [patch as unknown as Face];
    const made = makeSolid([...keep, ...patchFaces]);
    if (openEdges(made).length > 0 || !shapeValid(made)) throw new Error("leaky");
    return made;
  } catch {
    throw new Error("The corner patch didn't fit - try a different setback");
  } finally {
    fill.delete();
  }
}
