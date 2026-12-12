// What an AI assistant working in the tab builds with (on the `sg` handle): one call per change, a short answer back.
//
// An assistant pays for every call (the whole conversation is sent again each time) and for every character it reads.
// So: `sg.make` / `sg.add` / `sg.change` / `sg.remove` / `sg.vars` each change the model, wait for it to be built and
// answer in a few lines - what failed, each body's size and volume - so there is nothing to look at afterwards.
// Changes go into the open project one undo step at a time (Ctrl + Z steps back through them); only `sg.make`
// starts a project. `sg.ref` gives faces and edges as the references a step takes, a few asked for by a word, not the
// whole list. `sg.guide` gives one part of the reference (public/llms-full.txt), not all of it.
import type { App } from "./app";
import type { Feature, ProjectDoc } from "./doc/types";
import type { BodyMesh } from "./kernel/protocol";
import { LABELS, parseProject } from "./doc/store";
import { newProjectId } from "./doc/library";
import { headFor, holeFor, screwSize } from "./doc/holeSizes";
import { nameProblem } from "./doc/renameVariable";
import { isValue, setVariables } from "./units";

type V3 = [number, number, number];
type Loose = Record<string, unknown>;
interface Insides {
  switchProject(doc: ProjectDoc, id: string): Promise<void>;
}

const PLANES: Record<string, { origin: V3; xDir: V3; normal: V3 }> = {
  XY: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] },
  XZ: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, -1, 0] },
  YZ: { origin: [0, 0, 0], xDir: [0, 1, 0], normal: [1, 0, 0] },
};
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const r3 = (x: number) => Math.round(x * 1e3) / 1e3;
const v4 = (v: number[]) => v.map(r4) as V3;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A body's box from what the page has of it - nothing asked of the engine: every point of its surface and its
 * edges as drawn, and for its round edges the circle itself. (Drawn, a circle is a many-sided shape just inside
 * it: by the points alone a cylinder 16 across came out 15.98. By the two ends and the middle of each edge, as it
 * was first, a whole circle is two points, and the cylinder was "16 x 0".)
 */
export function meshBox(b: BodyMesh): [V3, V3] | null {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  const add = (p: ArrayLike<number>, i = 0) => {
    for (let a = 0; a < 3; a++) {
      const v = p[i + a];
      if (v < lo[a]) lo[a] = v;
      if (v > hi[a]) hi[a] = v;
    }
  };
  for (const ps of [b.positions, b.edgePositions]) for (let i = 0; i + 2 < ps.length; i += 3) add(ps, i);
  const sub = (p: V3, q: V3): V3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const cross = (p: V3, q: V3): V3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const dot = (p: V3, q: V3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const len = (p: V3) => Math.hypot(p[0], p[1], p[2]);
  for (const g of b.edgeGroups) {
    const e = b.edges[g.edge];
    if (e?.type === "ELLIPSE" && g.count >= 6) {
      // An ellipse's edge: where it turns back along each axis lies between two of the points it is drawn through -
      // found from the three points round the furthest one (the curve is smooth there).
      const pts: V3[] = [];
      for (let k = 0; k < g.count; k += 2) pts.push([b.edgePositions[(g.start + k) * 3], b.edgePositions[(g.start + k) * 3 + 1], b.edgePositions[(g.start + k) * 3 + 2]]);
      const last = g.start + g.count - 1;
      pts.push([b.edgePositions[last * 3], b.edgePositions[last * 3 + 1], b.edgePositions[last * 3 + 2]]);
      const closed = len(sub(pts[0], pts[pts.length - 1])) < 1e-6 * Math.max(1, e.length);
      const ring = closed ? pts.slice(0, -1) : pts;
      for (let a = 0; a < 3; a++)
        for (const s of [1, -1]) {
          let k = 0;
          for (let i = 1; i < ring.length; i++) if (s * ring[i][a] > s * ring[k][a]) k = i;
          if (!closed && (k === 0 || k === ring.length - 1)) continue;
          const [p0, p1, p2] = [ring[(k + ring.length - 1) % ring.length], ring[k], ring[(k + 1) % ring.length]];
          // (How far along the curve each of the three is, measured across this axis: they are not evenly spaced.)
          const across: V3 = sub(p2, p0);
          across[a] = 0;
          const al = len(across);
          if (!(al > 0)) continue;
          const [x0, x2] = [dot(sub(p0, p1), across) / al, dot(sub(p2, p1), across) / al];
          if (!(x0 < 0 && x2 > 0)) continue;
          const [d1, d2] = [(p1[a] - p0[a]) / -x0, (p2[a] - p1[a]) / x2];
          const bend = (d2 - d1) / (x2 - x0);
          if (!(s * bend < 0)) continue;
          const slope = d1 + bend * -x0;
          const p: V3 = [...p1];
          p[a] = p1[a] - (slope * slope) / (4 * bend);
          add(p);
        }
      continue;
    }
    if (e?.type !== "CIRCLE" || g.count < 3) continue;
    const at = (k: number): V3 => [b.edgePositions[(g.start + k) * 3], b.edgePositions[(g.start + k) * 3 + 1], b.edgePositions[(g.start + k) * 3 + 2]];
    const whole = len(sub(e.start, e.end)) < 1e-7 * Math.max(1, e.length);
    // Its circle: a whole one from its start and the point across from it (and the way it lies from how it is
    // drawn); an arc from its two ends and its middle.
    let c: V3, r: number, n: V3;
    if (whole) {
      c = [(e.start[0] + e.mid[0]) / 2, (e.start[1] + e.mid[1]) / 2, (e.start[2] + e.mid[2]) / 2];
      r = len(sub(e.start, e.mid)) / 2;
      n = cross(sub(at(Math.floor(g.count / 3)), at(0)), sub(at(Math.floor((2 * g.count) / 3)), at(0)));
    } else {
      const [u, v] = [sub(e.mid, e.start), sub(e.end, e.start)];
      n = cross(u, v);
      const nn = dot(n, n);
      if (!(nn > 1e-24)) continue;
      const [uu, vv] = [dot(u, u), dot(v, v)];
      const [w1, w2] = [cross(v, n), cross(n, u)];
      c = [e.start[0] + (uu * w1[0] + vv * w2[0]) / (2 * nn), e.start[1] + (uu * w1[1] + vv * w2[1]) / (2 * nn), e.start[2] + (uu * w1[2] + vv * w2[2]) / (2 * nn)];
      r = len(sub(e.start, c));
    }
    const nl = len(n);
    if (!(nl > 1e-12) || !(r > 0)) continue;
    n = [n[0] / nl, n[1] / nl, n[2] / nl];
    // Where it reaches furthest each way: on a whole circle always; on an arc only where the arc passes.
    const x = sub(e.start, c).map((t) => t / r) as V3;
    const y = cross(n, x);
    const angle = (p: V3) => {
      const t = Math.atan2(dot(sub(p, c), y), dot(sub(p, c), x));
      return t < 0 ? t + 2 * Math.PI : t;
    };
    const [tm, te] = whole ? [0, 0] : [angle(e.mid), angle(e.end)];
    const onArc = (p: V3) => whole || (tm < te ? angle(p) <= te + 1e-9 : angle(p) >= te - 1e-9);
    for (let a = 0; a < 3; a++) {
      const reach = r * Math.sqrt(Math.max(0, 1 - n[a] * n[a]));
      if (!(reach > 0)) continue;
      // (The way along this axis, laid in the circle's own plane.)
      const axis: V3 = [0, 0, 0];
      axis[a] = 1;
      const d: V3 = [axis[0] - n[a] * n[0], axis[1] - n[a] * n[1], axis[2] - n[a] * n[2]];
      const dl = len(d);
      for (const s of [1, -1]) {
        const p: V3 = [c[0] + (s * r * d[0]) / dl, c[1] + (s * r * d[1]) / dl, c[2] + (s * r * d[2]) / dl];
        if (onArc(p)) add(p);
      }
    }
  }
  return lo[0] <= hi[0] ? [lo, hi] : null;
}

/**
 * A step as an assistant may write it, made the step the app stores. The short ways:
 *   plane: "XY" | "XZ" | "YZ", or "XY@10" (that plane, 10 along its normal)
 *   a shape in `source.regions` named by its curves alone: "r" or ["a", "l"]
 *   a rect without `rotation`, a polygon without `angle`: 0; an extrude without `mode`: "new"
 *   a hole by its screw alone ({ face, at, size: "M4", head? }) or its diameter: the other sizes from the table;
 *   without `at`: the middle of the face
 */
/** What each kind of sketch curve must have: p a point [x, y], n a number, ps a list of points. */
const CURVE_NEEDS: Record<string, [string, "p" | "n" | "ps"][]> = {
  line: [["a", "p"], ["b", "p"]],
  arc: [["a", "p"], ["m", "p"], ["b", "p"]],
  circle: [["center", "p"], ["radius", "n"]],
  rect: [["center", "p"], ["w", "n"], ["h", "n"]],
  polygon: [["center", "p"], ["radius", "n"], ["sides", "n"]],
  ellipse: [["center", "p"], ["rx", "n"], ["ry", "n"]],
  polyline: [["points", "ps"]],
  spline: [["points", "ps"]],
};
const point = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === "number" && Number.isFinite(x));

export function fullStep(step: Loose, was?: Loose): Loose {
  const s: Loose = { ...step };
  const planeOf = (text: string) => {
    const [name, at] = text.split("@");
    const p = PLANES[name.trim().toUpperCase()];
    // (A height that is not a number, "XY@abc" or "XY@10mm", put the sketch on the ground with no word.)
    const d = Number(at ?? 0);
    if (!p || !Number.isFinite(d)) throw new Error(`No plane "${text}": use "XY", "XZ", "YZ" (or "XY@10"), or { origin, xDir, normal }.`);
    return { ...p, origin: p.normal.map((n) => n * d) };
  };
  if (typeof s.plane === "string") s.plane = planeOf(s.plane);
  // A sketch's plane written with directions not one long: made so. (Its normal [0, 0, 2] - or [1, 1, 0] for a plane
  // at 45 degrees - made every extrude of the sketch that many times longer than its distance.)
  const unit = (v: unknown) => {
    const l = Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number") ? Math.hypot(...(v as number[])) : 0;
    return l > 0 && Math.abs(l - 1) > 1e-12 ? (v as number[]).map((x) => x / l) : v;
  };
  if (s.type === "sketch" && obj(s.plane)) s.plane = { ...s.plane, xDir: unit(s.plane.xDir), normal: unit(s.plane.normal) };
  // A mirror's plane the same short way as a sketch's.
  const op = s.op as Loose | undefined;
  if (s.type === "transform" && op && typeof op === "object" && op.kind === "mirror" && typeof op.plane === "string") s.op = { ...op, plane: planeOf(op.plane) };
  const src = s.source as Loose | undefined;
  if (src && Array.isArray(src.regions)) {
    s.source = {
      kind: "profile",
      ...src,
      regions: src.regions.map((r) => (typeof r === "string" ? { c: [0, 0], a: 0, k: [r] } : Array.isArray(r) ? { c: [0, 0], a: 0, k: [...(r as string[])].sort() } : r)),
    };
  }
  if (s.type === "sketch" && Array.isArray(s.entities)) {
    // (An ellipse too: without its rotation it was taken in, drew nothing, and the extrude of it then said a profile
    // "no longer exists in its sketch".)
    s.entities = (s.entities as Loose[]).map((e) => ((e.kind === "rect" || e.kind === "ellipse") && e.rotation === undefined ? { ...e, rotation: 0 } : e.kind === "polygon" && e.angle === undefined ? { ...e, angle: 0 } : e));
    // Each curve has what it needs, or the step is refused with what is missing: an arc given as a centre and
    // angles was saved, and every sketch of the project failed to draw from then on.
    for (const e of s.entities as Loose[]) {
      const need = CURVE_NEEDS[e.kind as string];
      if (!need) continue;
      const bad = need.filter(([k, t]) => (t === "p" ? !point(e[k]) : t === "n" ? !(typeof e[k] === "number" && Number.isFinite(e[k])) : !(Array.isArray(e[k]) && (e[k] as unknown[]).length >= 2 && (e[k] as unknown[]).every(point))));
      if (bad.length) throw new Error(`Sketch "${s.id ?? s.name ?? ""}": the ${e.kind} "${e.id ?? ""}" needs ${need.map(([k, t]) => `${k}${t === "p" ? " [x, y]" : t === "n" ? " (a number)" : " [[x, y], ...]"}`).join(", ")}${e.kind === "arc" ? " (a: start, m: any point on it, b: end)" : ""}.`);
    }
  }
  // `was`: the step a change is made to - what the change does not give is its own, not a default. (sg.change of a
  // cut's distance made it a new body; of a hole's place, it was refused for want of a size; of its size, its
  // counterbore and its depth went.)
  if (s.type === "extrude" && s.mode === undefined && !was) s.mode = "new";
  if (s.type === "hole" && (!was || ["size", "diameter", "head", "depth", "through"].some((k) => k in s))) {
    const w = was ?? {};
    const head = (s.head as "none" | "counterbore" | "countersink" | undefined) ?? (w.head as "none" | "counterbore" | "countersink" | undefined) ?? "none";
    // (A diameter given alone is no screw's.)
    const named = (s.size ?? (s.diameter !== undefined ? undefined : w.size)) as string | undefined;
    const screw = screwSize(named);
    if (named !== undefined && !screw) throw new Error(`No screw size "${named}": M2, M2.5, M3, M4, M5, M6, M8, M10, M12 (or give "diameter").`);
    const diameter = s.diameter ?? (screw ? undefined : w.diameter);
    const sizes = screw ? holeFor(screw, head) : typeof diameter === "number" ? { diameter, ...headFor(diameter, head) } : null;
    if (!sizes) throw new Error(`A hole needs "size" (like "M4") or "diameter".`);
    const face = (s.face ?? w.face) as { center?: number[] } | undefined;
    const through = s.through ?? (s.depth !== undefined ? false : was ? w.through : true);
    const keep = was && !["size", "diameter", "head"].some((k) => k in s);
    Object.assign(s, {
      head,
      through,
      depth: s.depth ?? w.depth ?? 10,
      ...(keep ? {} : { size: screw ? screw.name : undefined, ...sizes }),
      ...(s.diameter !== undefined ? { diameter: s.diameter } : {}),
      ...(s.headDiameter !== undefined ? { headDiameter: s.headDiameter } : {}),
      ...(s.headDepth !== undefined ? { headDepth: s.headDepth } : {}),
      at: s.at ?? w.at ?? face?.center,
    });
  }
  return s;
}

const vec3 = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x));
const obj = (v: unknown): v is Loose => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** The step kinds the pages for assistants describe; any other kind the app has is passed on as it is. */
/** What a sketch has when its shapes are made of its own curves alone. */
const PLAIN_SKETCH = new Set(["id", "name", "type", "plane", "entities", "constraints", "exprs", "log", "suppressed", "folder"]);
const DESCRIBED = ["sketch", "extrude", "revolve", "fillet", "chamfer", "hole", "shell", "boolean", "transform"];

/**
 * A step as written, held to what the pages for assistants say it takes - before anything is put in the project.
 * What was wrong is said with the step and the field: a step written with a number as text, a body that is not
 * there, a sketch that comes later, or a kind of step the app does not have, went in anyway, and came out as the
 * engine broken down and restarted, a cut in another body, "Its sketch was deleted", or nothing at all.
 * `steps`: the step ids before this one; `bodies`: the bodies there are before the list began; `curves`: the curve
 * ids of the plain sketches of the list (no patterns, offsets or face outlines: their shapes are their curves alone).
 */
export function checkStep(s: Loose, at: number, steps: Map<string, string>, bodies: Set<string>, types: Set<string>, curves: Map<string, Set<string>>): void {
  const who = `Step ${at} (${typeof s.id === "string" && s.id ? `"${s.id}", ` : ""}${String(s.type)})`;
  const no = (field: string, what: string, got?: unknown): never => {
    const seen = got === undefined ? "missing" : JSON.stringify(got)?.slice(0, 40);
    throw new Error(`${who}: "${field}" ${what} - it is ${seen}.`);
  };
  if (!types.has(s.type as string)) throw new Error(`${who}: there is no step of type ${JSON.stringify(s.type)}. Types: ${DESCRIBED.join(", ")} (more in sg.guide()).`);
  if (s.id !== undefined && !(typeof s.id === "string" && s.id)) no("id", "must be a word (text)", s.id);
  const number = (o: Loose, k: string, field = k, opt = false, more?: (x: number) => boolean, what = "a number (mm, or degrees for an angle), like 6") => {
    if (opt && o[k] === undefined) return;
    if (!num(o[k]) || (more && !more(o[k] as number))) no(field, `must be ${what}`, o[k]);
  };
  const oneOf = (o: Loose, k: string, list: string[], field = k, opt = false) => {
    if (opt && o[k] === undefined) return;
    if (!list.includes(o[k] as string)) no(field, `must be one of ${list.map((x) => `"${x}"`).join(", ")}`, o[k]);
  };
  const body = (v: unknown, field: string) => {
    if (typeof v !== "string" || !v) no(field, "must be a body's id (the id of the step that made it)", v);
    const id = v as string;
    const made = [...steps].filter(([, t]) => t !== "sketch").map(([k]) => k);
    if (!bodies.has(id) && !steps.has(id) && ![...steps.keys()].some((k) => id.startsWith(k + ":")))
      no(field, `names no body made before this step (bodies are named by the id of the step that made them${made.length ? `: ${made.slice(-8).join(", ")}` : ""})`, v);
  };
  const vector = (o: Loose, k: string, field: string) => vec3(o[k]) || no(field, "must be [x, y, z] (three numbers)", o[k]);
  const plane = (v: unknown, field: string) => {
    if (!obj(v)) no(field, `must be "XY", "XZ", "YZ" (or "XY@10") or { origin, xDir, normal }`, v);
    for (const k of ["origin", "xDir", "normal"]) vector(v as Loose, k, `${field}.${k}`);
    if (!(Math.hypot(...((v as Loose).normal as number[])) > 0)) no(`${field}.normal`, "must have a length (it is the way the plane faces)", (v as Loose).normal);
  };
  const axis = (v: unknown, field: string) => {
    if (!obj(v)) no(field, "must be { origin: [x, y, z], dir: [x, y, z] }", v);
    vector(v as Loose, "origin", `${field}.origin`);
    vector(v as Loose, "dir", `${field}.dir`);
  };
  const refs = (v: unknown, field: string, need: [string, string][], empty = false) => {
    if (!Array.isArray(v) || (!empty && !v.length)) no(field, `must be a list of ${field === "faces" ? "faces" : "edges"} (from sg.ref.${field === "faces" ? "faces" : "edges"})`, v);
    (v as unknown[]).forEach((x, i) => {
      if (!obj(x)) no(`${field}.${i}`, `must be { ${need.map(([k]) => k).join(", ")} }`, x);
      body((x as Loose).body, `${field}.${i}.body`);
      for (const [k] of need) if (k !== "body") vector(x as Loose, k, `${field}.${i}.${k}`);
    });
  };
  const face = (v: unknown, field: string) => {
    if (!obj(v)) no(field, "must be a face { body, center, normal, area } (from sg.ref.faces)", v);
    body((v as Loose).body, `${field}.body`);
    vector(v as Loose, "center", `${field}.center`);
    vector(v as Loose, "normal", `${field}.normal`);
  };
  const source = () => {
    const src = s.source;
    if (!obj(src)) no("source", `must be { sketch: "<sketch id>", regions: ["<curve id>"] }`, src);
    const o = src as Loose;
    if (o.kind === "face") return face(o.face, "source.face");
    if (typeof o.sketch !== "string" || !steps.has(o.sketch)) no("source.sketch", `must be the id of a sketch step before this one`, o.sketch);
    if (steps.get(o.sketch as string) !== "sketch") no("source.sketch", `must be the id of a sketch step (it names a ${steps.get(o.sketch as string)})`, o.sketch);
    if (!Array.isArray(o.regions) || !o.regions.length) no("source.regions", `must be a list of shapes: ["<curve id>"], or [["<curve id>", "<hole's curve id>"]]`, o.regions);
    (o.regions as unknown[]).forEach((r, i) => (obj(r) && Array.isArray(r.k) && r.k.length && r.k.every((x) => typeof x === "string")) || no(`source.regions.${i}`, `must be a curve's id, or a list of them`, r));
    // (A curve the sketch does not have: "A profile it used no longer exists in its sketch", of a sketch just made.)
    const has = curves.get(o.sketch as string);
    if (has) (o.regions as Loose[]).forEach((r, i) => (r.k as string[]).forEach((k) => has.has(k) || no(`source.regions.${i}`, `names a curve sketch "${o.sketch}" does not have (it has ${[...has].slice(0, 12).join(", ")})`, k)));
  };
  const mode = () => {
    oneOf(s, "mode", ["new", "join", "cut", "intersect", "auto"], "mode", true);
    if (s.target !== undefined) body(s.target, "target");
  };
  switch (s.type) {
    case "sketch": {
      plane(s.plane, "plane");
      if (!Array.isArray(s.entities)) no("entities", "must be a list of curves", s.entities);
      const ids = new Set<string>();
      (s.entities as unknown[]).forEach((e, i) => {
        if (!obj(e)) no(`entities.${i}`, "must be a curve { id, kind, ... }", e);
        const c = e as Loose;
        if (!CURVE_NEEDS[c.kind as string]) no(`entities.${i}.kind`, `must be one of ${Object.keys(CURVE_NEEDS).join(", ")}`, c.kind);
        if (typeof c.id !== "string" || !c.id) no(`entities.${i}.id`, "must be a word: the shapes to extrude are named by it", c.id);
        if (ids.has(c.id as string)) no(`entities.${i}.id`, "is used by another curve of this sketch: each needs its own", c.id);
        ids.add(c.id as string);
        const pos = (x: number) => x > 0;
        if (c.kind === "rect") for (const k of ["w", "h"]) number(c, k, `entities.${i}.${k}`, false, (x) => x !== 0, "a number other than 0");
        if (c.kind === "circle" || c.kind === "polygon") number(c, "radius", `entities.${i}.radius`, false, pos, "more than 0");
        if (c.kind === "ellipse") for (const k of ["rx", "ry"]) number(c, k, `entities.${i}.${k}`, false, pos, "more than 0");
        if (c.kind === "polygon") number(c, "sides", `entities.${i}.sides`, false, (x) => Number.isInteger(x) && x >= 3 && x <= 64, "a whole number from 3 to 64");
        for (const k of ["rotation", "angle"]) number(c, k, `entities.${i}.${k}`, true, undefined, "a number");
      });
      break;
    }
    case "extrude":
      source();
      number(s, "distance");
      oneOf(s, "extent", ["distance", "through", "to"], "extent", true);
      for (const k of ["taper", "draft", "start"]) number(s, k, k, true);
      mode();
      break;
    case "revolve":
      source();
      axis(s.axis, "axis");
      number(s, "angle", "angle", true);
      mode();
      break;
    case "fillet":
    case "chamfer":
      number(s, "radius", "radius", false, (x) => x > 0, "a number more than 0 (mm)");
      // (Its direction too: an edge without one passed, and the step said its saved values were damaged.)
      refs(s.edges, "edges", [["body", ""], ["mid", ""], ["dir", ""]]);
      break;
    case "hole":
      face(s.face, "face");
      vector(s, "at", "at");
      for (const k of ["diameter", "depth", "headDiameter", "headDepth"]) number(s, k, k, true, (x) => x > 0, "a number more than 0 (mm)");
      oneOf(s, "head", ["none", "counterbore", "countersink"]);
      break;
    case "shell":
      body(s.body, "body");
      number(s, "thickness");
      refs(s.faces, "faces", [["body", ""], ["center", ""], ["normal", ""]], true);
      break;
    case "boolean":
      oneOf(s, "op", ["union", "subtract", "intersect"]);
      body(s.target, "target");
      if (!Array.isArray(s.tools) || !s.tools.length) no("tools", `must be a list of body ids: ["b"]`, s.tools);
      (s.tools as unknown[]).forEach((t, i) => (body(t, `tools.${i}`), t === s.target && no(`tools.${i}`, "is the target itself", t)));
      number(s, "clearance", "clearance", true);
      break;
    case "transform": {
      if (!Array.isArray(s.bodies) || !s.bodies.length) no("bodies", `must be a list of body ids: ["a"]`, s.bodies);
      (s.bodies as unknown[]).forEach((b, i) => body(b, `bodies.${i}`));
      if (!obj(s.op)) no("op", `must be { kind: "move" | "mirror" | "linear" | "circular", ... }`, s.op);
      const op = s.op as Loose;
      oneOf(op, "kind", ["move", "mirror", "linear", "circular", "scale", "scaleXYZ"], "op.kind");
      const count = () => number(op, "count", "op.count", false, (x) => Number.isInteger(x) && x >= 2, "a whole number, 2 or more (it counts the original)");
      if (op.kind === "move") vector(op, "translate", "op.translate");
      if (op.kind === "mirror") plane(op.plane, "op.plane");
      if (op.kind === "linear") (vector(op, "dir", "op.dir"), number(op, "spacing", "op.spacing"), count());
      if (op.kind === "circular") (axis(op.axis, "op.axis"), count(), number(op, "angle", "op.angle"));
      if (op.kind === "scale") (vector(op, "center", "op.center"), number(op, "factor", "op.factor", false, (x) => x > 0, "a number more than 0"));
      break;
    }
  }
}

/** A value set at a path ("entities.0.w") in a step. */
function setAt(obj: Loose, path: string, value: unknown): void {
  const keys = path.split(".");
  // (Not the language's own links between objects: "__proto__.x" set x on every object in the page.)
  if (keys.some((k) => k === "__proto__" || k === "prototype" || k === "constructor")) throw new Error(`Nothing at "${path}" in that step.`);
  let o = obj as Record<string, unknown>;
  for (const k of keys.slice(0, -1)) {
    if (o[k] == null || typeof o[k] !== "object") throw new Error(`Nothing at "${path}" in that step.`);
    o = o[k] as Record<string, unknown>;
  }
  o[keys[keys.length - 1]] = value;
}

export function assistMethods(app: App, idle: () => Promise<boolean>) {
  const inside = app as unknown as Insides;
  const features = () => app.store.doc.features;
  const stepOf = (key: string): Feature => {
    const f = features().find((x) => x.id === key) ?? features().find((x) => same(x.name, key));
    if (!f) throw new Error(`No step "${key}". Steps: ${features().map((x) => `${x.id} (${x.name})`).join(", ") || "none"}.`);
    return f;
  };
  const bodyOf = (key: string) => {
    const names = app.store.doc.names ?? {};
    const list = app.view.bodyList;
    const b = list.find((x) => x.id === key) ?? list.find((x) => same(names[x.id] ?? x.name, key));
    if (!b) throw new Error(`No body "${key}". Bodies: ${list.map((x) => x.id).join(", ") || "none"}.`);
    return b;
  };
  /** Steps as written, made whole: ids and names given where missing, the app's defaults filled in. */
  const whole = (steps: Loose[], among: Feature[]): Feature[] => {
    const taken = [...among];
    // (What there is before each step: the step ids and their kinds, and the bodies shown when steps are added.)
    const ids = new Map(among.map((f) => [f.id, f.type as string]));
    const shown = new Set(among.length ? app.view.bodyList.map((b) => b.id) : []);
    const types = new Set(Object.keys(LABELS));
    const curves = new Map<string, Set<string>>();
    const full = steps.map((raw, i) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`Step ${i + 1}: a step is { type, ... } - it is ${JSON.stringify(raw)?.slice(0, 60)}.`);
      const s = fullStep(raw);
      if (typeof s.type !== "string") throw new Error(`A step needs a "type": ${JSON.stringify(raw).slice(0, 80)}`);
      checkStep(s, i + 1, ids, shown, types, curves);
      const label = s.type[0].toUpperCase() + s.type.slice(1);
      let n = taken.filter((f) => f.type === s.type).length + 1;
      // (One made up for a step written without one: past those taken. A step removed from the middle left its number
      // to the next, and the next such step was refused as "already a step with the id" it had not given.)
      let free = n;
      while (taken.some((f) => f.id === `${s.type}${free}`)) free++;
      const id = typeof s.id === "string" && s.id ? s.id : `${s.type}${free}`;
      if (taken.some((f) => f.id === id)) throw new Error(`Step ${i + 1}: there is already a step with the id "${id}". Use sg.change("${id}", {...}) to change it, or another id.`);
      ids.set(id, s.type);
      if (s.type === "sketch" && Object.keys(s).every((k) => PLAIN_SKETCH.has(k) || (k === "boundary" && !(s.boundary as unknown[] | undefined)?.length))) curves.set(id, new Set((s.entities as Loose[]).map((e) => e.id as string)));
      while (taken.some((f) => f.name === `${label} ${String(n).padStart(2, "0")}`)) n++;
      const f = { ...s, id, name: typeof s.name === "string" && s.name ? s.name : `${label} ${String(n).padStart(2, "0")}` } as unknown as Feature;
      taken.push(f);
      return f;
    });
    return parseProject(JSON.stringify({ format: "super", version: 2, name: "x", features: full })).features as Feature[];
  };

  /** The model as it stands, in a few lines: what failed, and each body measured. */
  const report = async () => {
    await idle();
    const r = app.result;
    const byId = new Map(features().map((f) => [f.id, f.name]));
    const errors = [...app.store.problems, ...(r?.errors ?? []).map((e) => `${e.featureId} (${byId.get(e.featureId) ?? "?"}): ${e.message}`)];
    let bodies: unknown[] = [];
    try {
      bodies = (await app.kernel.health(features())).map((b) => {
        const box = b.box as [V3, V3] | undefined;
        return {
          id: b.id,
          ...(box ? { size: [0, 1, 2].map((i) => r3(box[1][i] - box[0][i])), from: box[0].map(r3) } : {}),
          volume: r3(b.volume),
          ...(b.healthy ? {} : { broken: true }),
        };
      });
    } catch {
      bodies = app.view.bodyList.map((b) => ({ id: b.id }));
    }
    return { ok: errors.length === 0, steps: features().length, ...(errors.length ? { errors } : {}), bodies, ...(await firstTime()) };
  };

  /**
   * The first time an assistant works in the app in this browser - whether the person is new to the app or has
   * used it for months without one: that answer says so, with what to do about it - offer, once, to teach them the
   * app step by step. In the answer itself, where the assistant reads it as it replies. Remembered in the browser,
   * so it is said once and never again there.
   */
  const OFFERED = "sg.lessonsOffered";
  const firstTime = async (): Promise<{ offerLessons?: string }> => {
    try {
      if (localStorage.getItem(OFFERED)) return {};
      localStorage.setItem(OFFERED, "1");
    } catch {
      return {};
    }
    return { offerLessons: "This is the first time an assistant has worked in this app in this browser. End your reply with one line offering to teach them the app step by step, at their pace, while they do the tapping (you would then run sg.teach()). Offer once; if they do not take it up, do not mention it again." };
  };

  const closeWindows = () => document.querySelectorAll<HTMLElement>(".dialog-back .library-close").forEach((b) => b.click());

  return {
    /**
     * Start a model: these steps (or a whole project) as a new project - in the open one if it is still empty.
     * Answers with what was built. For a change to the model that is open, use add / change / remove instead.
     */
    async make(steps: Loose[] | Loose, name?: string) {
      closeWindows();
      app.setTool(null);
      // (Anything but a list of steps or a project made an empty project, or threw the language's own words.)
      if (!steps || typeof steps !== "object") throw new Error(`sg.make takes a list of steps (or a whole project) - it was given ${JSON.stringify(steps)?.slice(0, 60)}.`);
      const given = Array.isArray(steps) ? { features: steps } : steps;
      if (!Array.isArray(given.features) || !given.features.length) throw new Error(`sg.make needs at least one step: sg.make([{ id: "s", type: "sketch", ... }, ...], "Name").`);
      const list = whole((given.features as Loose[]) ?? [], []);
      const doc = parseProject(JSON.stringify({ format: "super", version: 2, ...given, name: name ?? (given.name as string) ?? "Untitled", features: list }));
      if (!features().length) {
        app.store.commit((d) => {
          // (A whole project: all of it, as when it opens as a new one - its units, body names and colours went.)
          if (!Array.isArray(steps)) {
            const { name: _name, ...rest } = doc;
            Object.assign(d, rest);
          }
          d.features = doc.features;
          d.variables = doc.variables;
          if (name ?? given.name) d.name = doc.name;
        });
      } else await inside.switchProject(doc, newProjectId());
      return report();
    },

    /** Add steps at the end of the open project (one undo step). Answers with what the model is now. */
    async add(...steps: (Loose | Loose[])[]) {
      app.setTool(null);
      const list = whole(steps.flat() as Loose[], features());
      app.store.commit((d) => void d.features.push(...list));
      return report();
    },

    /**
     * Change a step (by id or name): the values given replace its own. A key with dots reaches inside:
     * sg.change("s1", { "entities.0.w": 80 }). A value that followed a formula follows it no more.
     */
    async change(key: string, patch: Loose) {
      app.setTool(null);
      const id = stepOf(key).id;
      app.store.commit((d) => {
        const at = d.features.findIndex((x) => x.id === id);
        const f = d.features[at] as unknown as Loose;
        const was = structuredClone(f);
        const full = fullStep({ ...patch, type: f.type }, was);
        for (const [k, v] of Object.entries(full)) {
          if (k === "type" || k === "id") continue;
          setAt(f, k, v);
          const ex = f.exprs as Record<string, string> | undefined;
          if (ex && k !== "exprs") for (const p of Object.keys(ex)) if (p === k || p.startsWith(k + ".")) delete ex[p];
        }
        // The step as changed is held to what a step takes, as one added is ("distance": "6" broke the engine down).
        // Not what was wrong with it before the change: that is the step's own, and stays as it was.
        const ids = new Map(d.features.slice(0, at).map((x) => [x.id, x.type as string]));
        const check = (x: Loose) => checkStep(x, at + 1, ids, new Set(app.view.bodyList.map((b) => b.id)), new Set(Object.keys(LABELS)), new Map());
        try {
          check(f);
        } catch (e) {
          let before = true;
          try {
            check(was);
          } catch {
            before = false;
          }
          if (before) throw e;
        }
      });
      return report();
    },

    /** Delete steps (by id or name). */
    async remove(...keys: string[]) {
      app.setTool(null);
      const ids = new Set(keys.map((k) => stepOf(k).id));
      app.store.commit((d) => void (d.features = d.features.filter((f) => !ids.has(f.id))));
      return report();
    },

    /** Set variables: sg.vars({ t: 6, w: "t * 10" }). A new name is added; null deletes one. */
    async vars(values: Record<string, number | string | null>) {
      // Each held to what the Variables window takes, before anything is set: a name like "2x", "my var" or "pi",
      // or a value like "abc", was set and answered ok - a variable no formula could use.
      const was = app.store.doc.variables ?? [];
      const next = [...was];
      for (const [name, v] of Object.entries(values)) {
        const i = next.findIndex((x) => x.name === name);
        if (v === null) {
          if (i >= 0) next.splice(i, 1);
          continue;
        }
        const problem = i >= 0 ? null : nameProblem({ ...app.store.doc, variables: next }, "", name);
        if (problem) throw new Error(`sg.vars: no variable "${name}": ${problem}.`);
        if (i >= 0) next[i] = { ...next[i], expr: String(v) };
        else next.push({ name, expr: String(v) });
      }
      setVariables(next);
      const bad = next.find((x) => x.name in values && !isValue(x.expr));
      setVariables(was);
      if (bad) throw new Error(`sg.vars: "${bad.name}" cannot be ${JSON.stringify(bad.expr)}: give a number, a size with its unit ("6 mm", "30 deg"), or a formula of numbers and other variables ("t * 2").`);
      app.store.commit((d) => {
        const list = [...(d.variables ?? [])];
        for (const [name, v] of Object.entries(values)) {
          const i = list.findIndex((x) => x.name === name);
          if (v === null) i >= 0 && list.splice(i, 1);
          else if (i >= 0) list[i] = { ...list[i], expr: String(v) };
          else list.push({ name, expr: String(v) });
        }
        d.variables = list;
      });
      return report();
    },

    /** The model as it stands: errors, and each body's size, lowest corner and volume. */
    check: report,

    /**
     * Faces and edges as the references a step takes, picked by words (all must hold):
     *   faces: top bottom left right front back (the way it faces), flat, round, hole, largest, smallest
     *   edges: top bottom left right front back (where it lies on the body), vertical, straight, round, longest, shortest
     * sg.ref.faces("plate", "top")   sg.ref.edges("plate", "vertical")   sg.ref.edges("knob", "round top")
     */
    ref: {
      faces(body: string, where = "") {
        const b = bodyOf(body);
        const want = where.toLowerCase().split(/[\s,]+/).filter(Boolean);
        const dirs: Record<string, V3> = { top: [0, 0, 1], bottom: [0, 0, -1], right: [1, 0, 0], left: [-1, 0, 0], back: [0, 1, 0], front: [0, -1, 0] };
        let list = b.faces.filter((f) =>
          want.every((w) => {
            if (dirs[w]) return f.type === "PLANE" && f.normal[0] * dirs[w][0] + f.normal[1] * dirs[w][1] + f.normal[2] * dirs[w][2] > 0.999;
            if (w === "flat") return f.type === "PLANE";
            if (w === "round") return f.type !== "PLANE";
            if (w === "hole") return !!(f.round as { hole?: boolean } | undefined)?.hole;
            if (w === "largest" || w === "smallest") return true;
            throw new Error(`"${w}" is not a word for faces: top bottom left right front back flat round hole largest smallest.`);
          }),
        );
        if (want.includes("largest")) list = [...list].sort((x, y) => y.area - x.area).slice(0, 1);
        if (want.includes("smallest")) list = [...list].sort((x, y) => x.area - y.area).slice(0, 1);
        return list.slice(0, 60).map((f) => ({ body: b.id, center: v4(f.center), normal: v4(f.normal), area: r4(f.area) }));
      },
      edges(body: string, where = "") {
        const b = bodyOf(body);
        const want = where.toLowerCase().split(/[\s,]+/).filter(Boolean);
        const pts = b.edges.flatMap((e) => [e.start, e.end, e.mid]);
        const lo = [0, 1, 2].map((i) => Math.min(...pts.map((p) => p[i])));
        const hi = [0, 1, 2].map((i) => Math.max(...pts.map((p) => p[i])));
        const tol = Math.max(1e-6, Math.max(...hi.map((h, i) => h - lo[i])) * 1e-5);
        const side: Record<string, [number, boolean]> = { top: [2, true], bottom: [2, false], right: [0, true], left: [0, false], back: [1, true], front: [1, false] };
        const dirOf = (e: (typeof b.edges)[number]): V3 => {
          const d = [e.end[0] - e.start[0], e.end[1] - e.start[1], e.end[2] - e.start[2]];
          const l = Math.hypot(d[0], d[1], d[2]);
          if (l > 1e-9) return [d[0] / l, d[1] / l, d[2] / l];
          // A closed edge (a whole circle): along it at its start, as near as the middle tells.
          const m = [e.mid[0] - e.start[0], e.mid[1] - e.start[1], e.mid[2] - e.start[2]];
          const flat = Math.abs(m[2]) < tol ? [-m[1], m[0], 0] : Math.abs(m[1]) < tol ? [-m[2], 0, m[0]] : [0, -m[2], m[1]];
          const fl = Math.hypot(flat[0], flat[1], flat[2]) || 1;
          return [flat[0] / fl, flat[1] / fl, flat[2] / fl];
        };
        let list = b.edges.filter((e) =>
          want.every((w) => {
            if (side[w]) {
              const [i, up] = side[w];
              const at = up ? hi[i] : lo[i];
              return [e.start, e.mid, e.end].every((p) => Math.abs(p[i] - at) < tol);
            }
            if (w === "straight") return e.type === "LINE";
            if (w === "round") return e.type === "CIRCLE";
            if (w === "vertical") return e.type === "LINE" && Math.abs(dirOf(e)[2]) > 0.999;
            if (w === "longest" || w === "shortest") return true;
            throw new Error(`"${w}" is not a word for edges: top bottom left right front back vertical straight round longest shortest.`);
          }),
        );
        if (want.includes("longest")) list = [...list].sort((x, y) => y.length - x.length).slice(0, 1);
        if (want.includes("shortest")) list = [...list].sort((x, y) => x.length - y.length).slice(0, 1);
        return list.slice(0, 60).map((e) => ({ body: b.id, mid: v4(e.mid), dir: v4(dirOf(e)), length: r4(e.length) }));
      },
    },

    /**
     * What the person has just done, in a line or two - for teaching, where the person does the tapping and the
     * assistant only looks: the tool that is open, the sketch being drawn in (its shapes and their sizes), what is
     * picked, how many steps there are and what the last one is, each body's size, what the app is saying.
     * Read off what is on screen: nothing is built or measured for it, so it costs next to nothing to ask.
     */
    now() {
      const fs = features();
      const names = app.store.doc.names ?? {};
      const tool = app as unknown as { tool: { id: string; editingId?: string; activeSketch?: string; sketchId?: string; entities?: Feature[] } };
      const ui = app.ui as unknown as { hintText: string | null; panelSpec: { title: string } | null };
      const n = (x: number) => r3(x);
      const about = (f: Feature): string => {
        const g = f as unknown as Loose;
        switch (f.type) {
          case "sketch": {
            const kinds = new Map<string, number>();
            for (const e of f.entities) kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1);
            const pl = f.plane.normal;
            const on = Math.abs(pl[2]) > 0.999 ? "flat" : Math.abs(pl[1]) > 0.999 ? "front (XZ)" : Math.abs(pl[0]) > 0.999 ? "side (YZ)" : "tilted";
            return `sketch, ${on}${Math.abs(f.plane.origin[2]) > 1e-9 && on === "flat" ? ` at height ${n(f.plane.origin[2])}` : ""}: ${[...kinds].map(([k, c]) => `${c} ${k}`).join(", ") || "empty"}`;
          }
          case "extrude":
            return `extrude ${n(g.distance as number)}${g.mode && g.mode !== "new" && g.mode !== "auto" ? ` (${g.mode})` : ""}${g.symmetric ? ", both ways" : ""}`;
          case "revolve":
            return `revolve ${n((g.angle as number) ?? 360)} degrees`;
          case "fillet":
          case "chamfer":
            return `${f.type} ${n(g.radius as number)} on ${(g.edges as unknown[] | undefined)?.length ?? 0} edge(s)`;
          case "shell":
            return `shell, walls ${n(g.thickness as number)}, ${(g.faces as unknown[] | undefined)?.length ?? 0} face(s) open`;
          case "hole":
            return `hole ${g.size ?? n(g.diameter as number)}${g.head && g.head !== "none" ? `, ${g.head}` : ""}${g.through ? ", through" : `, ${n(g.depth as number)} deep`} at ${(g.at as number[]).map(n).join(", ")}${g.centered ? " (middle of the face)" : ""}`;
          case "boolean":
            return `${g.op} of ${g.target} with ${(g.tools as string[]).join(", ")}`;
          case "transform": {
            const op = g.op as Loose;
            return `${op.kind}${g.copy ? " (copy)" : ""}${op.count ? `, ${op.count} in all` : ""}`;
          }
          default:
            return f.type;
        }
      };
      const open = tool.tool.editingId ?? tool.tool.activeSketch ?? tool.tool.sketchId ?? null;
      const sk = open ? fs.find((f) => f.id === open) : undefined;
      // (A sketch being drawn is the sketch tool's own until it is left: its shapes are read off the tool.)
      const sketching = tool.tool.id === "sketch";
      const shapes = sketching && Array.isArray(tool.tool.entities) ? (tool.tool.entities as unknown[]) : sk?.type === "sketch" ? (sk.entities as unknown[]) : null;
      const drawn =
        shapes
          ? shapes.slice(-8).map((e) => {
              const x = e as unknown as Loose & { kind: string };
              const v = (q: unknown) => (q as number[]).map(n).join(", ");
              if (x.kind === "rect") return `rectangle ${n(x.w as number)} x ${n(x.h as number)} at ${v(x.center)}`;
              if (x.kind === "circle") return `circle radius ${n(x.radius as number)} at ${v(x.center)}`;
              if (x.kind === "line") return `line ${v(x.a)} to ${v(x.b)} (${n(Math.hypot((x.b as number[])[0] - (x.a as number[])[0], (x.b as number[])[1] - (x.a as number[])[1]))} long)`;
              if (x.kind === "polygon") return `polygon, ${x.sides} sides, radius ${n(x.radius as number)}`;
              if (x.kind === "arc") return `arc ${v(x.a)} to ${v(x.b)}`;
              return x.kind;
            })
          : undefined;
      const errs = (app.result?.errors ?? []).map((e) => `${fs.find((f) => f.id === e.featureId)?.name ?? e.featureId}: ${e.message}`);
      const last = fs[fs.length - 1];
      return {
        tool: tool.tool.id === "select" ? "none" : (ui.panelSpec?.title ?? tool.tool.id),
        ...(shapes ? { inSketch: sk?.name ?? "a new sketch", drawn, sizes: ((tool.tool as unknown as { constraints?: unknown[] }).constraints ?? (sk as unknown as { constraints?: unknown[] } | undefined)?.constraints ?? []).length } : {}),
        picked: app.selection.map((s) => {
          const x = s as unknown as Loose & { kind: string };
          return x.body ? `${x.kind === "body" ? "body" : `a ${x.kind} of`} ${names[x.body as string] ?? x.body}`.replace("body ", "body ") : x.kind === "profile" ? "a sketch shape" : x.kind;
        }),
        steps: fs.length,
        ...(last ? { last: `${last.name}: ${about(last)}` } : {}),
        bodies: app.view.bodyList.map((b) => {
          const box = meshBox(b);
          const size = box ? [0, 1, 2].map((a) => n(box[1][a] - box[0][a])) : [];
          return { id: b.id, size, faces: b.faces.length };
        }),
        ...(ui.hintText ? { says: ui.hintText } : {}),
        ...(errs.length ? { errors: errs } : {}),
      };
    },

    /**
     * For teaching the app: no number - how to teach, and the list of lessons; a number - that lesson
     * (public/llms-teach.txt, a lesson at a time so that only what is being taught is read).
     */
    async teach(lesson?: number): Promise<string> {
      // (Teaching has begun: nothing left to offer.)
      try {
        localStorage.setItem(OFFERED, "1");
      } catch {
        /* no storage: the offer may be made once more */
      }
      const text = await (await fetch("./llms-teach.txt")).text();
      const parts = text.split(/\n(?=## Lesson \d+)/);
      if (lesson === undefined) return parts[0].trim();
      const hit = parts.find((p) => new RegExp(`^## Lesson ${lesson}\\b`).test(p));
      return hit ? hit.trim() : `No lesson ${lesson}. There are ${parts.length - 1}: await sg.teach() lists them.`;
    },

    /**
     * One part of the reference, by a word of its heading ("revolve", "hole", "shell", "variables", "example").
     * No word: the list of parts.
     */
    async guide(topic?: string): Promise<string> {
      const text = await (await fetch("./llms-full.txt")).text();
      const parts = text.split(/\n(?=#{2,4} |\*\*[A-Z][^*\n]*\*\*(?: \([^\n]*\))?\n)/);
      const titles = parts.map((p) => p.split("\n")[0].replace(/^#+\s*/, "").replace(/\*\*/g, ""));
      if (!topic) return `Parts: ${titles.slice(1).join(" | ")}. sg.guide("<a word of one>") gives it.`;
      const word = topic.toLowerCase();
      // The part that begins with the word, if there is one ("hole": the Hole step, not the example with holes in it).
      const first = parts.filter((_, i) => i > 0 && titles[i].toLowerCase().startsWith(word));
      const hits = first.length ? first : parts.filter((_, i) => i > 0 && titles[i].toLowerCase().includes(word));
      return hits.length ? hits.join("\n").trim() : `No part "${topic}". Parts: ${titles.slice(1).join(" | ")}.`;
    },
  };
}
