// Run: npx tsx tests/sketchtool.test.ts
// The Sketch tool itself on a stand-in app: the real project store and engine, a view that turns a point of the
// sketch's plane into a screen point and back at 10 px a millimetre, a panel and a tool column that keep what the tool
// shows. Driven as a user does: presses, moves and releases at points of the plane, the tools in the column, the
// boxes and buttons of the panel.
import { register } from "node:module";
register(
  "data:text/javascript," +
    encodeURIComponent(`export async function resolve(s, c, n) {
  if (s === "opentype.js") return { url: "data:text/javascript,export const parse = () => null; export default {}", shortCircuit: true };
  return n(s, c);
}
export async function load(url, ctx, next) {
  if (/\\.(woff2?|ttf|otf|css|png|svg)($|[?])/.test(url)) return { format: "module", source: "export default ''", shortCircuit: true };
  return next(url, ctx);
}`),
);
const any: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : k === Symbol.iterator ? undefined : any), apply: () => any, construct: () => any, set: () => true });
const cls = new Set<string>();
const body = new Proxy({ classList: { add: (...c: string[]) => c.forEach((x) => cls.add(x)), remove: (...c: string[]) => c.forEach((x) => cls.delete(x)), toggle: (c: string, on?: boolean) => ((on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c), cls.has(c)), contains: (c: string) => cls.has(c) } }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
const store0 = new Map<string, string>();
const g = globalThis as any;
g.document = new Proxy({ body, querySelector: () => null, querySelectorAll: () => [], activeElement: null, createElement: () => any, getElementById: () => any, addEventListener() {}, removeEventListener() {} }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
g.window = new Proxy({ innerWidth: 1400, innerHeight: 900, devicePixelRatio: 1, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
g.innerWidth = 1400;
g.innerHeight = 900;
g.devicePixelRatio = 1;
g.localStorage = { getItem: (k: string) => store0.get(k) ?? null, setItem: (k: string, v: string) => store0.set(k, v), removeItem: (k: string) => store0.delete(k) };
if (!("navigator" in g) || !g.navigator?.userAgent) g.navigator = { userAgent: "node", maxTouchPoints: 0 };
let raf: (() => void)[] = [];
g.requestAnimationFrame = (f: () => void) => (raf.push(f), raf.length);
g.cancelAnimationFrame = () => {};
for (const k of ["MutationObserver", "ResizeObserver", "matchMedia", "HTMLElement", "HTMLInputElement", "getComputedStyle", "self", "location", "Image", "CanvasTexture"]) if (!(k in g)) g[k] = any;

const { settings } = await import("../src/settings");
settings.value.snap = { ...settings.value.snap, grid: false, guideLines: false, points3d: false };
settings.value.numpad = false;
const kit = await import("./kit");
const { regenerate } = await import("../src/kernel/engine");
const { DocStore } = await import("../src/doc/store");
const { SketchTool } = await import("../src/tools/sketch");
const vp = await import("../src/view/viewport");
const geom = await import("../src/geom");
const C = await import("../src/sketch/constraints");
const three = await import("three");

/** Screen: 10 px a millimetre, the plane's origin at (500, 500), v up. */
const S = 10, O = 500;
const XY = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };

function makeApp(features: any[] = []) {
  const store = new DocStore();
  store.doc = { ...store.doc, features: structuredClone(features) };
  let result: any = null;
  let tool: any = null;
  let plane: any = XY;
  const log = { panel: null as any, hints: [] as (string | null)[], toasts: [] as string[], tools: [] as any[], bottom: [] as any[], unknown: new Set<string>() };
  const w2s = (w: number[]) => {
    const uv = geom.toPlane(plane, w as any);
    return [O + uv[0] * S, O - uv[1] * S] as [number, number];
  };
  const s2w = (x: number, y: number, pl: any) => {
    const p0 = vp.sketchToWorld(plane, [(x - O) / S, (O - y) / S]).toArray();
    const n = plane.normal;
    const den = n[0] * pl.normal[0] + n[1] * pl.normal[1] + n[2] * pl.normal[2];
    if (Math.abs(den) < 1e-9) return null;
    const t = ((pl.origin[0] - p0[0]) * pl.normal[0] + (pl.origin[1] - p0[1]) * pl.normal[1] + (pl.origin[2] - p0[2]) * pl.normal[2]) / den;
    return [p0[0] + n[0] * t, p0[1] + n[1] * t, p0[2] + n[2] * t];
  };
  const cam = new Proxy(
    {
      worldPerPixel: () => 1 / S,
      viewDir: () => new three.Vector3(-plane.normal[0], -plane.normal[1], -plane.normal[2]),
      ortho: true,
      flatForNow: false,
      target: new three.Vector3(),
      setOrtho() {},
      lookAlong() {},
      fit() {},
      get camera() {
        const c = new three.PerspectiveCamera(50, 1, 0.1, 1e5);
        const n = plane.normal, o = plane.origin;
        c.position.set(o[0] + n[0] * 500, o[1] + n[1] * 500, o[2] + n[2] * 500);
        c.up.set(...(plane.xDir[2] === 0 && n[2] !== 0 ? [0, 1, 0] : [0, 0, 1]));
        c.lookAt(o[0], o[1], o[2]);
        c.updateMatrixWorld();
        return c;
      },
    },
    { get: (t, k) => (k in t ? (t as any)[k] : any) },
  );
  /** The sketch's curves and points under a screen spot (points first), as the view picks them. */
  const pick = (x: number, y: number, opts: any = {}) => {
    if (!opts.curves) return null;
    const sid = typeof opts.curves === "string" ? opts.curves : tool?.activeSketch;
    if (!sid) return null;
    const tol = (opts.edgeTolPx ?? 8) / S;
    const w = s2w(x, y, plane);
    if (!w) return null;
    const uv = geom.toPlane(plane, w as any);
    const es = app.sketchCurves(sid);
    let bestP: any = null;
    for (const e of es) {
      if (e.id.startsWith("bnd-") || e.id.startsWith("lnk-")) continue;
      for (const q of C.pointsOf(e)) {
        const d = Math.hypot(q.at[0] - uv[0], q.at[1] - uv[1]);
        if (d < tol && (!bestP || d < bestP.d)) bestP = { d, e: e.id, p: q.p, at: q.at };
      }
    }
    if (bestP && opts.points !== false) return { kind: "point", sketch: sid, entity: bestP.e, p: bestP.p, point: w };
    let best: any = null;
    for (const e of es) {
      const d = Math.min(...curves.entityPrims(e).map((pr: any) => curves.closestOnPrim(pr, uv).d));
      if (d < tol && (!best || d < best.d)) best = { d, id: e.id };
    }
    return best ? { kind: "curve", sketch: sid, entity: best.id, point: w } : null;
  };
  const view: any = new Proxy(
    {
      width: 1000,
      height: 1000,
      cam,
      grid: { setPlane: (p: any) => p !== geom.GROUND && (plane = p) },
      get bodyList() { return result?.bodies ?? []; },
      get shownBodies() { return (result?.bodies ?? []).map((b: any) => b.id); },
      body: (id: string) => result?.bodies.find((b: any) => b.id === id),
      construction: { planes: [], axes: [] },
      pick,
      surfaceAt: () => null,
      rayToPlane: (x: number, y: number, pl: any) => s2w(x, y, pl),
      toScreen: (v: any) => w2s(Array.isArray(v) ? v : v.toArray()),
      coveredInsets: () => ({ left: 0, right: 0, top: 0, bottom: 0 }),
      setOriginPlanesVisible() {},
      requestRender() {},
      planeOf: (id: string) => ({ XY, XZ: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, -1, 0] }, YZ: { origin: [0, 0, 0], xDir: [0, 1, 0], normal: [1, 0, 0] } } as any)[id],
    },
    { get: (t, k) => (k in t ? (t as any)[k] : (log.unknown.add("view." + String(k)), any)) },
  );
  const ui: any = new Proxy(
    {
      showPanel: (p: any) => (log.panel = p),
      setHint: (h: string | null) => log.hints.push(h),
      toast: (s: string) => log.toasts.push(s),
      setTools: (t: any[]) => (log.tools = t),
      setBottom: (t: any[]) => (log.bottom = t),
      setLabel() {},
      updatePanelValues() {},
      setPanelWarning() {},
    },
    { get: (t, k) => (k in t ? (t as any)[k] : (log.unknown.add("ui." + String(k)), any)) },
  );
  let pending: Promise<any> = Promise.resolve();
  const take = (r: any, fs: any[]) => {
    result = r;
    if (r.sketchEntities && fs === store.doc.features) store.adopt((d: any) => { for (const f of d.features) if (f.type === "sketch" && r.sketchEntities[f.id]) f.entities = r.sketchEntities[f.id]; });
    tool?.refresh?.();
    return r;
  };
  const app: any = new Proxy(
    {
      store,
      view,
      ui,
      kernel: { idle: false, regenerate },
      get result() { return result; },
      selection: [],
      setSelection() {},
      setHover() {},
      light() {},
      refreshUndo() {},
      firstShape: () => false,
      isolated: null,
      bottomTools: () => [],
      mainTools: () => [],
      setTool(t: any) {
        const was = tool;
        tool = null;
        was?.exit();
        tool = t;
        t?.enter();
      },
      preview(fs: any[]) {
        pending = pending.then(async () => take(await regenerate(structuredClone(fs)), fs));
        return pending;
      },
      sketchPlane: (id: string) => result?.sketchPlanes?.[id] ?? store.find(id)?.plane,
      sketchCurves: (id: string) => [...(store.find<any>(id)?.entities ?? []), ...(result?.sketchBoundaries?.[id] ?? [])],
      sketchFeature: (id: string) => store.find(id),
    },
    { get: (t, k) => (k in t ? (t as any)[k] : (log.unknown.add("app." + String(k)), () => undefined)) },
  );
  // The project changed: built again, as the app does.
  store.onChange(() => {
    const fs = store.doc.features;
    pending = pending.then(async () => (fs === store.doc.features ? take(await regenerate(structuredClone(fs as any[])), fs as any[]) : null));
  });
  const settle = async () => {
    for (let i = 0; i < 6; i++) {
      await pending;
      await new Promise((r) => setTimeout(r, 0));
      const q = raf;
      raf = [];
      for (const f of q) f();
    }
  };
  const build = async () => take(await regenerate(structuredClone(store.doc.features as any[])), store.doc.features as any[]);
  const items = () => (log.panel?.items ?? []) as any[];
  const item = (label: string) => {
    const it = items().find((i) => i.label === label || (typeof i.label === "string" && i.label.startsWith(label + " (")));
    if (!it) throw new Error(`no item ${label}: ${items().map((i) => i.label ?? i.type).join(", ")}`);
    return it;
  };
  const type = (label: string, v: number, expr: string | null = null) => {
    const it = item(label);
    it.onExpr?.(expr);
    it.onInput(v);
  };
  // Pointer, at a point of the sketch's plane.
  const P = (u: number, v: number, extra: any = {}) => ({ x: O + u * S, y: O - v * S, type: "mouse", shift: false, tol: 8, ...extra });
  let mode: "idle" | "captured" | "pending" = "idle";
  let at0: any = null;
  const press = (u: number, v: number, extra: any = {}) => {
    const p = P(u, v, extra);
    tool.hover?.(p);
    at0 = p;
    mode = tool.down?.(p) ? "captured" : "pending";
  };
  const move = (u: number, v: number, extra: any = {}) => {
    const p = P(u, v, extra);
    if (mode === "captured") return tool.drag?.(p);
    if (mode === "pending" && Math.hypot(p.x - at0.x, p.y - at0.y) >= 4) {
      if (tool.dragStart?.(at0)) {
        mode = "captured";
        tool.drag?.(p);
      } else mode = "idle";
    }
    if (mode === "idle" && !at0) tool.hover?.(p);
  };
  const release = (u: number, v: number, count = 1, extra: any = {}) => {
    const p = P(u, v, extra);
    if (mode === "captured") tool.up?.(p);
    else if (mode === "pending") tool.tap?.(p, count);
    mode = "idle";
    at0 = null;
  };
  /** A click: hover, press, release where it was (a tap). */
  const click = (u: number, v: number, count = 1, extra: any = {}) => {
    tool.hover?.(P(u, v, extra));
    press(u, v, extra);
    release(u, v, count, extra);
  };
  /** Press at one point, move in steps to another, let go there. */
  const drag = (u0: number, v0: number, u1: number, v1: number, extra: any = {}) => {
    press(u0, v0, extra);
    for (let i = 1; i <= 5; i++) move(u0 + ((u1 - u0) * i) / 5, v0 + ((v1 - v0) * i) / 5, extra);
    release(u1, v1, 1, extra);
  };
  const key = (k: string, extra: any = {}) => tool.key?.({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, preventDefault() {}, stopPropagation() {}, ...extra });
  /** The app's Undo and Redo while the tool is on. */
  const undo = () => {
    if (tool instanceof SketchTool) {
      if (tool.undoPoint()) return;
      tool.stopDrawing();
    } else if (tool) app.setTool(null);
    store.undo();
  };
  const redo = () => {
    if (tool instanceof SketchTool) tool.stopDrawing();
    else if (tool) app.setTool(null);
    store.redo();
  };
  const toolItem = (id: string) => {
    const all = [...log.tools, ...log.tools.flatMap((t: any) => t.children ?? []), ...log.bottom];
    const it = all.find((t: any) => t.id === id);
    if (!it) throw new Error(`no tool ${id}: ${all.map((t: any) => t.id).join(", ")}`);
    return it;
  };
  return { app, store, log, settle, build, items, item, type, press, move, release, click, drag, key, undo, redo, toolItem, P, get tool() { return tool; }, open: (t: any) => app.setTool(t), get plane() { return plane; } };
}
const curves = await import("../src/sketch/curves");
const edit = await import("../src/sketch/edit");
const params = await import("../src/doc/params");

/** What is wrong with a sketch's ties: names of curves that are gone, and constraints the solver would move. */
function integrity(f: any): string[] {
  const bad: string[] = [];
  const ids = new Set((f.entities ?? []).map((e: any) => e.id));
  for (const c of f.constraints ?? []) for (const id of C.refsOf(c)) if (!ids.has(id)) bad.push(`constraint ${c.type} ${c.id} names gone ${id}`);
  for (const l of f.links ?? []) if (!ids.has(l.id)) bad.push(`link names gone ${l.id}`);
  for (const r of f.repeats ?? []) {
    for (const id of r.src ?? []) if (!ids.has(id)) bad.push(`repeat ${r.id} src gone ${id}`);
  }
  for (const r of f.refs ?? []) if (!ids.has(r.id)) bad.push(`ref gone ${r.id}`);
  const ents = new Map((f.entities ?? []).map((e: any) => [e.id, e]));
  for (const e of f.entities ?? []) for (const k of Object.values(e)) if (typeof k === "number" && !Number.isFinite(k)) bad.push(`entity ${e.id} has ${k}`);
  // Solved again as each rebuild does: nothing moves.
  if (f.constraints?.length) {
    const r = C.solveFine(f.entities, f.constraints, f.refs?.length ? { fixed: new Set(f.refs.map((x: any) => x.id)) } : {});
    if (!r.ok) bad.push("constraints can't all be met");
    else
      r.entities.forEach((e: any, i: number) => {
        const a = JSON.stringify(e, (_k, v) => (typeof v === "number" ? Math.round(v * 1e7) / 1e7 : v));
        const b = JSON.stringify(f.entities[i], (_k, v) => (typeof v === "number" ? Math.round(v * 1e7) / 1e7 : v));
        if (a !== b) bad.push(`solving moves ${e.id}: ${b} -> ${a}`);
      });
  }
  void ents;
  return bad;
}

// ---------------------------------------------------------------- the checks

const { check, done } = kit;
const sketchOf = (A: any) => A.store.features.find((f: any) => f.type === "sketch");
const near = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9;
/** A 20 x 10 outline of four lines drawn with the Line tool (level and upright as drawn), and a circle at (30, 5). */
async function outline() {
  const A = makeApp();
  A.open(new SketchTool(A.app, { plane: XY as any }));
  await A.settle();
  A.toolItem("line").run();
  for (const [u, v] of [[0, 0], [20, 0], [20, 10], [0, 10], [0, 0]]) A.click(u, v);
  A.toolItem("circle-center").run();
  A.click(30, 5);
  A.click(33, 5);
  A.toolItem("select").run();
  await A.settle();
  return A;
}
const lineAt = (A: any, a: number[], b: number[]) => sketchOf(A).entities.find((e: any) => e.kind === "line" && near(e.a, a) && near(e.b, b));

// Rotate and Move's turn, applied: the curves stay where they were turned to (their Horizontal and Vertical went on
// holding them, and the next solve turned them back).
{
  const A = await outline();
  A.toolItem("rotate").run();
  A.click(10, 0, 2);
  A.click(0, 0);
  A.type("Angle", 30);
  A.item("Apply").onClick();
  await A.settle();
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
  const at = (u: number, v: number) => [u * c - v * s, u * s + v * c];
  check("outline turned 30 degrees stays turned", !!lineAt(A, at(0, 0), at(20, 0)) && !!lineAt(A, at(20, 0), at(20, 10)) && !!lineAt(A, at(20, 10), at(0, 10)), sketchOf(A).entities);
  check("its level and upright ties let go", !(sketchOf(A).constraints ?? []).some((k: any) => k.type === "horizontal" || k.type === "vertical"));
  A.undo();
  await A.settle();
  check("undo: back square", !!lineAt(A, [0, 0], [20, 0]) && (sketchOf(A).constraints ?? []).some((k: any) => k.type === "horizontal"));
}
{
  const A = await outline();
  A.toolItem("move").run();
  A.click(20, 5);
  A.type("Rotate", 30);
  A.item("Apply").onClick();
  await A.settle();
  const l = sketchOf(A).entities.find((e: any) => e.kind === "line" && Math.abs(e.a[0] - e.b[0]) > 1e-6 && Math.abs(e.a[1] - e.b[1]) > 1e-6);
  check("Move with Rotate 30: the side is turned", !!l && Math.abs(Math.abs(Math.atan2(l.b[1] - l.a[1], l.b[0] - l.a[0])) * 180 / Math.PI - 120) < 1e-6, l);
}

// Split on a curve of a pattern whose count follows a variable: the pattern is of both pieces (it kept the first piece
// alone, and the next count made copies of half the curve).
{
  const A = await outline();
  A.store.commit((d: any) => (d.variables = [{ name: "n", expr: "3" }]));
  await A.settle();
  A.toolItem("patternLinear").run();
  A.click(20, 5);
  A.type("Count", 3, "n");
  A.type("Spacing", 30);
  A.type("Direction", 0);
  A.item("Apply").onClick();
  A.toolItem("select").run();
  A.key("Escape");
  A.toolItem("split").run();
  A.click(20, 3);
  await A.settle();
  A.store.commit((d: any) => (d.variables = [{ name: "n", expr: "4" }]));
  await A.settle();
  const s = sketchOf(A);
  const column = (x: number) => s.entities.filter((e: any) => e.kind === "line" && Math.abs(e.a[0] - x) < 1e-9 && Math.abs(e.b[0] - x) < 1e-9).reduce((t: number, e: any) => t + Math.abs(e.b[1] - e.a[1]), 0);
  check("split pattern side: every copy still the whole side", [50, 80, 110].every((x) => Math.abs(column(x) - 10) < 1e-9), [50, 80, 110].map(column));
  check("the pattern is of both pieces", s.repeats?.[0]?.src.length === 2, s.repeats);
}

// Join on two lines drawn on, the second one's end held on the first one's run: no tie of the line to itself is left.
{
  const A = await outline();
  A.toolItem("line").run();
  A.click(30, 20);
  A.click(35, 20);
  A.click(40, 20);
  A.click(40, 20, 2);
  A.toolItem("trim-join").run();
  A.click(32, 20);
  await A.settle();
  const s = sketchOf(A);
  const l = lineAt(A, [30, 20], [40, 20]);
  check("joined into one line", !!l && s.entities.length === 6, s.entities);
  check("no constraint holds the line's end on itself", !(s.constraints ?? []).some((c: any) => c.pts?.length === 1 && c.curves?.[0] === c.pts[0].e), s.constraints);
}

// Extend with two taps: the two ends that now meet stay joined (the join was put on, then dropped with the ties on
// points that moved). The line to reach tapped on its far half grows at its near end.
{
  const A = await outline();
  A.toolItem("line").run();
  A.click(25, 12);
  A.click(25, 20);
  A.click(25, 20, 2);
  A.click(40, 30);
  A.click(45, 30);
  A.click(45, 30, 2);
  A.click(50, 32);
  A.click(50, 40);
  A.click(50, 40, 2);
  A.toolItem("extend").run();
  A.click(25, 13);
  A.click(5, 0);
  A.click(44, 30);
  A.click(50, 33);
  await A.settle();
  const s = sketchOf(A);
  const bottom = lineAt(A, [0, 0], [25, 0]);
  const up = lineAt(A, [25, 0], [25, 20]);
  const l1 = lineAt(A, [40, 30], [50, 30]);
  const l2 = lineAt(A, [50, 30], [50, 40]);
  check("Extend: the bottom grows to the upright, it is not turned round", !!bottom && !!up, s.entities);
  const joined = (x: any, y: any) => !!x && !!y && (s.constraints ?? []).some((c: any) => c.type === "coincident" && c.pts?.length === 2 && c.pts.some((p: any) => p.e === x.id) && c.pts.some((p: any) => p.e === y.id));
  check("Extend: the upright's end is joined to the bottom", joined(bottom, up), s.constraints);
  check("Extend: two free lines that now meet are joined", !!l1 && !!l2 && joined(l1, l2), s.entities.slice(-2));
}

// Scale by reference: the circle's centre and a point on it can be tapped as the two points (the scale gimbal sits
// on the centre and took those taps).
{
  const A = await outline();
  A.toolItem("scale").run();
  A.click(33, 5);
  A.item("Reference: stays put").onClick();
  A.click(30, 5);
  A.click(33, 5);
  const t: any = A.tool;
  check("Scale reference: both points taken", JSON.stringify([t.edit.refA, t.edit.refB]) === "[[30,5],[33,5]]", [t.edit.refA, t.edit.refB]);
}

// Trim or Fillet on a curve of a pattern whose count follows a variable: the pattern is of what is left of the curve,
// and its copies follow (a trimmed side's second piece was left out; a rectangle trimmed or rounded took its pattern
// with it, and the copies no longer followed the count).
for (const how of ["trim", "trim rectangle", "fillet rectangle"]) {
  const A = await outline();
  A.store.commit((d: any) => (d.variables = [{ name: "n", expr: "3" }]));
  await A.settle();
  const rect = how.endsWith("rectangle");
  if (rect) (A.toolItem("rect-diagonal").run(), A.click(40, 20), A.click(44, 30));
  else (A.toolItem("line").run(), A.click(15, 5), A.click(25, 5), A.toolItem("line").run(), A.click(15, 8), A.click(25, 8));
  A.toolItem("select").run();
  await A.settle();
  A.toolItem("patternLinear").run();
  A.click(rect ? 40 : 20, rect ? 25 : 2);
  A.type("Count", 3, "n");
  A.type("Spacing", 30);
  A.type("Direction", 0);
  A.item("Apply").onClick();
  A.toolItem("select").run();
  A.key("Escape");
  await A.settle();
  if (how === "trim") (A.toolItem("trim-cut").run(), A.click(20, 6.5));
  if (how === "trim rectangle") (A.toolItem("trim-cut").run(), A.click(44, 25));
  if (how === "fillet rectangle") (A.toolItem("fillet-round").run(), A.click(44, 30), A.click(60, -20), A.toolItem("select").run());
  await A.settle();
  A.store.commit((d: any) => (d.variables = [{ name: "n", expr: "4" }]));
  await A.settle();
  const s = sketchOf(A);
  const src = s.repeats?.[0]?.src ?? [];
  const want = how === "trim" ? 2 : how === "trim rectangle" ? 3 : 5;
  check(`${how} on a pattern's curve: the pattern is of what is left`, src.length === want && integrity(s).length === 0, [s.repeats, integrity(s)]);
  const copies = s.entities.filter((e: any) => e.id.startsWith("rp-"));
  check(`${how} on a pattern's curve: the copies follow the count`, copies.length === want * 3, copies.length);
}

// Mirror: a tap on a line of the shape picked mirrors the shape across that line, as the hint says (the tap let the
// line go instead). A single picked line tapped again is let go.
{
  const A = await outline();
  A.toolItem("mirror").run();
  A.click(10, 0);
  const picked = A.tool.selected.size;
  A.click(20, 5);
  await A.settle();
  const s = sketchOf(A);
  check("Mirror across the shape's own side: the outline is mirrored", picked === 4 && !!lineAt(A, [40, 0], [20, 0]) && !!lineAt(A, [20, 10], [40, 10]) && s.entities.filter((e: any) => e.kind === "line").length === 7, s.entities);
  const B = await outline();
  B.toolItem("line").run();
  B.click(50, 0);
  B.click(50, 10);
  B.toolItem("mirror").run();
  B.click(50, 5);
  B.click(50, 6);
  await B.settle();
  check("Mirror: the one picked line tapped again is let go", B.tool.selected.size === 0 && sketchOf(B).entities.length === 6, [B.tool.selected.size, sketchOf(B).entities.length]);
}

// A pattern's count typed far too big (a key held too long): no more copies than a count from a variable makes, and
// said (200000 made the tool throw on each redraw).
{
  const A = await outline();
  A.toolItem("patternLinear").run();
  A.click(20, 5);
  A.type("Count", 200000);
  A.type("Spacing", 30);
  A.item("Apply").onClick();
  await A.settle();
  const copies = sketchOf(A).entities.length - 5;
  check("a linear pattern's count of 200000: 499 copies, and said", copies === 499 && A.log.toasts.some((t: string) => /Up to 500 copies/.test(t)), [copies, A.log.toasts]);
}

// A finger dragging a corner, or a rectangle's corner, when a second finger comes down (the view router breaks the
// drag off): the sketch is as it was, no step, no drag left going; closed, nothing of the half move is kept.
{
  for (const rect of [false, true]) {
    const A = await outline();
    if (rect) (A.toolItem("rect-diagonal").run(), A.click(40, 20), A.click(44, 30), A.toolItem("select").run(), await A.settle());
    const before = JSON.stringify(sketchOf(A));
    const u0 = A.store.undoStack.length;
    const T = { type: "touch", tol: 10 };
    const [u, v] = rect ? [44, 30] : [20, 0];
    A.press(u, v, T);
    A.move(u + 1, v, T);
    A.move(u + 3, v, T);
    const moved = JSON.stringify(sketchOf(A)) !== before;
    A.tool.breakOff();
    await A.settle();
    const live = !!(A.tool as any).sdrag;
    A.app.setTool(null);
    await A.settle();
    check(`${rect ? "a rectangle's corner" : "a corner"} dragged, a second finger: the sketch as it was, no step, no drag left`, moved && !live && JSON.stringify(sketchOf(A)) === before && A.store.undoStack.length === u0, { moved, live, steps: A.store.undoStack.length - u0 });
  }
  // Undo tapped with another finger while a corner is dragged: the app breaks the drag off (as above), then undoes.
  // The circle drawn last stays gone when the finger lifts (the let-go of the drag put it back).
  const A = await outline();
  const u0 = A.store.undoStack.length;
  A.press(20, 0);
  A.move(21, 0);
  A.move(23, 0);
  A.tool.breakOff();
  A.undo();
  A.release(25, 0);
  await A.settle();
  const kinds = sketchOf(A).entities.map((e: any) => e.kind).join(",");
  check("Undo while a corner is dragged: the last shape is gone and stays gone, the corner where it was", kinds === "line,line,line,line" && !!lineAt(A, [0, 0], [20, 0]) && A.store.undoStack.length === u0 - 1 && A.store.redoStack.length === 1, { kinds, steps: A.store.undoStack.length - u0 });
}

// ---- The grid locked (Settings): the sketch gimbal's arrows move by the grid's size, as the drawing tools go by it.
// (They stepped by the zoom: 10 px a millimetre here gives half millimetres, and what was moved left the grid's lines.)
{
  const A = makeApp();
  A.open(new SketchTool(A.app, { plane: XY as any }));
  const t: any = A.tool;
  const slide = (to: number) => {
    t.sdrag = { kind: "gimbal", part: { kind: "axis", i: 0 }, from: A.P(0, 0), refs: [], center: [0, 0], last: { d: [0, 0], ang: 0 } };
    t.dragGeometry(A.P(to, 0));
    const d = t.sdrag.last.d[0];
    t.sdrag = null;
    return d;
  };
  const free = slide(3.3);
  settings.value.gridLocked = true;
  settings.value.gridStep = 2;
  const locked = slide(3.3);
  settings.value.gridLocked = false;
  settings.value.gridStep = 1;
  check("an arrow of the sketch gimbal dragged 3.3 mm: by the zoom 3.5, with a 2 mm grid locked 4", Math.abs(free - 3.5) < 1e-9 && Math.abs(locked - 4) < 1e-9, { free, locked });
}

done();
