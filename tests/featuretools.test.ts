// Run: npx tsx tests/featuretools.test.ts
// The step tools themselves (Pattern, Hole, ...) on a stand-in app: the real project store, the engine building the
// previews, a panel that keeps the items the tool shows. Each tool opened as a new step or on a step made before, and
// driven through its panel as a user would.
import { register } from "node:module";

// (The tools reach the sketch's fonts and the page as they load: stand-ins are enough here.)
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
const any: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : any), apply: () => any, construct: () => any, set: () => true });
for (const k of ["document", "window", "localStorage", "navigator", "matchMedia", "requestAnimationFrame", "HTMLElement", "getComputedStyle", "self", "location"]) if (!(k in globalThis)) (globalThis as any)[k] = any;

const { block, bodies, check, circle, cylinder, done, extrude, line, near, profile, rect, sketch, volume, XY, XZ, YZ } = await import("./kit");
const { regenerate } = await import("../src/kernel/engine");
const { DocStore } = await import("../src/doc/store");
const { ConnectOp, EdgeOp, ExtrudeOp, ImageOp, LoftOp, PlaneOp, RevolveOp, SplitOp, ScaleEdgeOp, ScaleFaceOp, ScaleOp, ScaleRefOp, ShellOp, SweepOp, ThickenOp, TransformOp } = await import("../src/tools/ops");
const { HoleOp } = await import("../src/tools/holeOp");
const { OffsetEdgeOp } = await import("../src/tools/offsetEdge");
const { WrapOp } = await import("../src/tools/wrapOps");
const { LipOp, SnapOp } = await import("../src/tools/enclosureOps");

/** A stand-in app on these steps: the store is the app's own, previews are built by the engine. */
function appWith(features: any[]) {
  const store = new DocStore();
  store.doc = { ...store.doc, features: structuredClone(features) };
  let result: any = null;
  let tool: any = null;
  const log = { panel: null as any, toasts: [] as string[] };
  const keep = (r: any) => ((result = r), r);
  const view: any = new Proxy({ get bodyList() { return result?.bodies ?? []; }, body: (id: string) => result?.bodies.find((b: any) => b.id === id), pick: () => null, facesAt: () => [], setOriginPlanesVisible() {}, toScreen: (p: number[]) => [p[0] * 10, p[1] * 10] }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
  const ui: any = new Proxy({ showPanel: (p: any) => (log.panel = p), toast: (s: string) => log.toasts.push(s) }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
  let pending: Promise<any> = Promise.resolve();
  const app: any = new Proxy(
    {
      store, view, ui,
      kernel: { idle: false },
      get result() { return result; },
      selection: [],
      setTool(t: any) { tool?.exit(); tool = t; t?.enter(); },
      preview: (fs: any[]) => (pending = pending.then(() => regenerate(structuredClone(fs)).then(keep))),
      sketchPlane: (id: string) => result?.sketchPlanes?.[id],
      sketchCurves: (id: string) => store.find<any>(id)?.entities ?? [],
    },
    { get: (t, k) => (k in t ? (t as any)[k] : k === "setTool" ? undefined : () => any) },
  );
  const settle = async () => {
    for (let i = 0; i < 4; i++) await pending, await new Promise((r) => setTimeout(r, 0));
  };
  const item = (label: string) => (log.panel?.items ?? []).find((i: any) => i.label === label);
  return { app, store, log, settle, item, build: () => regenerate(structuredClone(store.doc.features)).then(keep), open: (t: any) => app.setTool(t), tick: () => log.panel.onDone() };
}

// ---- In an inch project the Hole tool's first depth, the depth it deepens to for a head and a hole pattern's first
// spacing are round in inches (they were 10 mm, whole mm and hundredths of a mm: 0.394, 0.709, 0.201 in). (First in
// this file: the Hole tool starts from the last hole made.)
{
  const { setUnits } = await import("../src/units");
  setUnits("in");
  const s = appWith(block("B", 40, 30, 20));
  s.store.doc.units = "in";
  const top = (await s.build()).bodies[0].faces.find((f: any) => f.normal[2] > 0.99);
  const face = { body: "B", center: top.center, normal: top.normal, area: top.area };
  const h: any = new HoleOp(s.app, face as any, top.center, 12);
  s.open(h);
  await s.settle();
  const first = h.feature.depth / 25.4;
  s.item("Through").onChange(false);
  s.item("Head").onChange("counterbore");
  s.item("Screw").onChange("M12");
  const deep = h.feature.depth / 25.4;
  s.app.setTool(null);
  const P: any = new TransformOp(s.app, "linear", ["B"], undefined, undefined, false, face as any, 1.7);
  const spacing = P.feature.op.spacing / 25.4;
  setUnits("mm");
  const r = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
  check("inch project: a hole starts 0.4 in deep, deepens for an M12 head to a hundredth of an inch", Math.abs(first - 0.4) < 1e-9 && r(deep) && deep > first && deep * 25.4 > h.feature.headDepth, { first, deep });
  check("inch project: a hole pattern's first spacing is to a hundredth of an inch (3 x 1.7 mm: 0.2 in)", Math.abs(spacing - 0.2) < 1e-9, spacing);
  // (In mm, as it was: 5.1, and 10 deep.)
  const m: any = new TransformOp(s.app, "linear", ["B"], undefined, undefined, false, face as any, 1.7);
  check("mm project: the same hole pattern starts 5.1 apart", m.feature.op.spacing === 5.1, m.feature.op.spacing);
}

// ---- what a tool takes off a step it changes is gone from the step saved
{
  const P = { id: "P", name: "Pattern 01", type: "transform", bodies: ["B"], copy: false, op: { kind: "linear", dir: [1, 0, 0], spacing: 50, count: 3 }, link: true };
  const s = appWith([...block("B", 20, 20, 20), P]);
  await s.build();
  s.open(new TransformOp(s.app, "linear", ["B"], s.store.find<any>("P")));
  s.item("Link").onChange(false);
  s.tick();
  await s.settle();
  check("a linked pattern opened again, Link switched off: the pattern saved unlinked", !s.store.find<any>("P").link && s.store.canUndo, s.store.find("P"));
}
{
  const s0 = appWith(block("B", 40, 40, 20));
  const top = (await s0.build()).bodies[0].faces.find((f: any) => f.normal[2] > 0.99);
  const face = { body: "B", center: top.center, normal: top.normal, area: top.area };
  const H = { id: "H", name: "Hole 01", type: "hole", face, at: top.center, centered: true, size: "M3", diameter: 3.4, through: true, depth: 10, head: "none", headDiameter: 6.5, headDepth: 3.4 };
  const s = appWith([...block("B", 40, 40, 20), H]);
  await s.build();
  s.open(new HoleOp(s.app, face, top.center, 12, s.store.find<any>("H")));
  await s.settle();
  s.item("Screw").onChange("");
  s.tick();
  await s.settle();
  check("an M3 hole opened again, its screw set to Other: no longer an M3 hole", s.store.find<any>("H").size === undefined, s.store.find("H"));
  // (Its dot dragged off the middle of the face, to 10, 10.)
  const hole: any = new HoleOp(s.app, face, top.center, 12, s.store.find<any>("H"));
  s.open(hole);
  await s.settle();
  hole.place([10, 10, 20], 12);
  s.tick();
  await s.settle();
  const h = s.store.find<any>("H");
  check("a hole in the middle of its face opened again and moved off it: it stays where it was put", !h.centered && !!h.from && Math.hypot(h.at[0] - 10, h.at[1] - 10) < 1e-6, h);
}

// ---- Extrude: a cut with a formula for its distance, made Through all and flipped, goes the way shown
{
  const S2 = sketch("S2", XY(20), [circle("c", 20, 20, 5)]);
  const E = { ...extrude("E", S2, -5, "cut"), exprs: { distance: "-h" } } as any;
  const s = appWith([...block("B", 40, 40, 20), ...block("C", 40, 40, 10, [0, 0, 30]), S2, E]);
  s.store.doc.variables = [{ name: "h", expr: "5mm" }];
  await s.build();
  s.open(new ExtrudeOp(s.app, E.source, s.store.find<any>("E")));
  s.item("Ends").onChange("through");
  s.item("Flip direction").onClick();
  s.tick();
  await s.settle();
  await regenerate(structuredClone(s.store.doc.features));
  const v = (id: string) => volume(bodies().get(id));
  check("a cut through all flipped up, away from the body under it: the body above is cut, not the one under", near(v("B"), 32000, 1e-3) && near(v("C"), 16000 - Math.PI * 250, 1), { B: v("B"), C: v("C"), e: s.store.find("E") });
}

// ---- Scale by reference: a factor with a formula, then the distance typed
{
  const T = { id: "T", name: "Scale 01", type: "transform", bodies: ["B"], copy: false, op: { kind: "scale", center: [0, 0, 0], factor: 2, ref: [[0, 0, 0], [10, 0, 0]] }, exprs: { "op.factor": "k" } };
  const s = appWith([...block("B", 10, 10, 10), T]);
  s.store.doc.variables = [{ name: "k", expr: "2" }];
  await s.build();
  s.open(new ScaleRefOp(s.app, ["B"], s.store.find<any>("T")));
  s.item("Distance").onInput(30);
  s.tick();
  await s.settle();
  const t = s.store.find<any>("T");
  check("a scale by reference with factor k, the distance typed as 30 (10 before): three times as big, the formula let go", near(t.op.factor, 3) && !t.exprs, t);
}

// ---- Scale: a factor with a formula, then a size typed while its handle is dragged
{
  const T = { id: "T", name: "Scale 01", type: "transform", bodies: ["B"], copy: false, op: { kind: "scale", center: [5, 5, 5], factor: 2 }, exprs: { "op.factor": "k" } };
  const s = appWith([...block("B", 10, 10, 10), T]);
  s.store.doc.variables = [{ name: "k", expr: "2" }];
  await s.build();
  const t: any = new ScaleOp(s.app, false, ["B"], s.store.find<any>("T"));
  s.open(t);
  // (The middle handle held: 3 typed.)
  t.dragging = { part: { kind: "center" }, from: { x: 0, y: 0 }, k0: [2, 2, 2], r0: 60, exprs: t.feature.exprs };
  t.dragTarget().apply(3);
  t.dragging = null;
  s.tick();
  await s.settle();
  const f = s.store.find<any>("T");
  check("a scale by k, opened again, 3 typed while its handle is held: three times as big", near(f.op.factor, 3) && !f.exprs, f);
}

// ---- Scale Edge and Scale Face: a formula for the scale, then a length typed or a handle's size typed
{
  const b = (await appWith(block("B", 40, 30, 20)).build()).bodies[0];
  const e = b.edges.find((e: any) => Math.abs(e.mid[2] - 20) < 1e-6 && Math.abs(e.dir[0]) > 0.9);
  const edge = { body: "B", mid: e.mid, dir: e.dir, length: e.length };
  const tf = b.faces.find((f: any) => f.normal[2] > 0.99);
  const face = { body: "B", center: tf.center, normal: tf.normal, area: tf.area };
  {
    const s = appWith([...block("B", 40, 30, 20), { id: "M", name: "Scale Edge 01", type: "moveFace", edge, translate: [0, 0, 0], scale: 0.5, exprs: { scale: "k" } }]);
    s.store.doc.variables = [{ name: "k", expr: "0.5" }];
    await s.build();
    s.open(new ScaleEdgeOp(s.app, edge, s.store.find<any>("M")));
    s.item("Length").onInput(30);
    s.tick();
    await s.settle();
    const f = s.store.find<any>("M");
    check("an edge of 40 scaled by k, opened again, its length typed as 30: scale 0.75", near(f.scale, 0.75) && !f.exprs, f);
  }
  {
    const s = appWith([...block("B", 40, 30, 20), { id: "M", name: "Scale Face 01", type: "scaleFace", face, u: [1, 0, 0], factors: [0.5, 0.5], exprs: { "factors.0": "k" } }]);
    s.store.doc.variables = [{ name: "k", expr: "0.5" }];
    await s.build();
    const t: any = new ScaleFaceOp(s.app, face, { origin: face.center, normal: face.normal, xDir: [1, 0, 0] }, s.store.find<any>("M"));
    s.open(t);
    t.dragging = { part: { kind: "axis", i: 0 }, from: { x: 0, y: 0 }, k0: [0.5, 0.5], r0: 60, exprs: t.feature.exprs };
    t.dragTarget().apply(0.8);
    t.dragging = null;
    s.tick();
    await s.settle();
    const f = s.store.find<any>("M");
    check("a face scaled by k along X, opened again, 0.8 typed while its X handle is held: 0.8", near(f.factors[0], 0.8) && near(f.factors[1], 0.5) && !f.exprs, f);
  }
}

// ---- Scale and Scale Face opened again at 1.37 and 0.7: the middle handle pulled out by 1.3 stores the hundredth
// its box shows (it stored 1.781 under a box saying 1.78); pressed and let go where it began, the factor is as it was.
{
  (globalThis as any).innerWidth ??= 1000;
  (globalThis as any).innerHeight ??= 800;
  const T = { id: "T", name: "Scale 01", type: "transform", bodies: ["B"], copy: false, op: { kind: "scale", center: [5, 5, 5], factor: 1.37 } };
  const s = appWith([...block("B", 10, 10, 10), T]);
  await s.build();
  const t: any = new ScaleOp(s.app, false, ["B"], s.store.find<any>("T"));
  s.open(t);
  // (The stand-in's screen: the centre at 50, 50.)
  t.dragging = { part: { kind: "center" }, from: { x: 110, y: 50 }, k0: [1.37, 1.37, 1.37], r0: 60, exprs: t.feature.exprs };
  t.drag({ x: 128, y: 50, shift: false });
  const pulled = t.feature.op.factor;
  t.drag({ x: 110, y: 50, shift: false });
  const back = t.feature.op.factor;
  t.dragging = null;
  check("a scale of 1.37 pulled by 1.3: 1.78 as its box shows; back where it began: 1.37", pulled === 1.78 && back === 1.37, { pulled, back });
  s.app.setTool(null);
  const b = (await appWith(block("B", 40, 30, 20)).build()).bodies[0];
  const tf = b.faces.find((f: any) => f.normal[2] > 0.99);
  const face = { body: "B", center: tf.center, normal: tf.normal, area: tf.area };
  const s2 = appWith([...block("B", 40, 30, 20), { id: "M", name: "Scale Face 01", type: "scaleFace", face, u: [1, 0, 0], factors: [0.7, 0.7] }]);
  await s2.build();
  const f: any = new ScaleFaceOp(s2.app, face, { origin: face.center, normal: face.normal, xDir: [1, 0, 0] }, s2.store.find<any>("M"));
  s2.open(f);
  const c = [face.center[0] * 10, face.center[1] * 10];
  f.dragging = { part: { kind: "center" }, from: { x: c[0] + 60, y: c[1] }, k0: [0.7, 0.7], r0: 60, exprs: f.feature.exprs };
  f.drag({ x: c[0] + 78, y: c[1], shift: false });
  f.dragging = null;
  check("a face scaled by 0.7 pulled by 1.3: 0.91 each way, as its box shows", f.feature.factors[0] === 0.91 && f.feature.factors[1] === 0.91, f.feature.factors);
  s2.app.setTool(null);
}

// ---- Shell opened with the top face picked: a side tapped twice comes out again, the top tapped comes out
{
  const s = appWith(block("B", 40, 30, 20));
  const faces = (await s.build()).bodies[0].faces;
  const ti = faces.findIndex((f: any) => f.normal[2] > 0.99);
  const si = faces.findIndex((f: any) => f.normal[0] > 0.99);
  const ref = (i: number) => ({ body: "B", center: faces[i].center, normal: faces[i].normal, area: faces[i].area });
  const t: any = new ShellOp(s.app, "B", [ref(ti)]);
  s.open(t);
  const tap = (i: number) => t.slots[0].accept({ kind: "face", body: "B", face: i, point: faces[i].center });
  const ups = () => t.feature.faces.map((f: any) => f.normal.join(",")).join(" ");
  tap(si);
  tap(si);
  const a = ups();
  tap(ti);
  check("a side tapped twice: only the top is left open; the top tapped: nothing is", a === "0,0,1" && ups() === "", { a, b: ups() });
}

// ---- Sweep along a body's edge: the edge tapped again is left out, tapped once more it is the path
{
  const P = sketch("P", YZ(0), [circle("c", 0, 20, 2)]);
  const s = appWith([...block("B", 40, 30, 20), P]);
  const b = (await s.build()).bodies.find((x: any) => x.id === "B");
  const ei = b.edges.findIndex((e: any) => Math.abs(e.mid[2] - 20) < 1e-6 && Math.abs(e.mid[1]) < 1e-6);
  const t: any = new SweepOp(s.app, profile("P", P.entities));
  s.open(t);
  const tap = () => t.slots[0].accept({ kind: "edge", body: "B", edge: ei, point: b.edges[ei].mid });
  tap();
  tap();
  const twice = t.feature.path.edges.length;
  tap();
  s.tick();
  await s.settle();
  await regenerate(structuredClone(s.store.doc.features));
  const made = [...bodies().entries()].find(([k]) => k !== "B")?.[1];
  check("an edge tapped twice for the path: left out; once more: a rod 40 long along it", twice === 0 && near(volume(made), Math.PI * 4 * 40, 1e-3), { twice, v: volume(made) });
}

// ---- Thicken on a face that is gone (the boss it was on deleted): opened, the face is dropped, the one tapped is used
{
  const S2 = sketch("S2", XY(20), [rect("r2", 10, 10, 20, 20)]);
  const f = (await appWith([...block("B", 40, 30, 20), S2, extrude("E2", S2, 5, "join")]).build()).bodies[0].faces.find((f: any) => f.normal[2] > 0.99 && near(f.center[2], 25));
  const T = { id: "T", name: "Thicken 01", type: "thicken", body: "B", faces: [{ body: "B", center: f.center, normal: f.normal, area: f.area, step: f.step }], thickness: 2 };
  const s = appWith([...block("B", 40, 30, 20), S2, T]);
  const faces = (await s.build()).bodies[0].faces;
  const t: any = new ThickenOp(s.app, "B", T.faces, s.store.find<any>("T"));
  s.open(t);
  const ti = faces.findIndex((f: any) => f.normal[2] > 0.99);
  t.slots[0].accept({ kind: "face", body: "B", face: ti, point: faces[ti].center });
  s.tick();
  await s.settle();
  const r = await s.build();
  check("a thicken whose face is gone, opened and the top tapped: it thickens the top", !r.errors.length && s.store.find<any>("T").faces.length === 1 && near(volume(bodies().get("B")), 40 * 30 * 22, 1e-3), { e: r.errors, v: volume(bodies().get("B")) });
}

// ---- A reference image's width typed as a variable: the height follows the variable too
{
  const I = { id: "I", name: "Image 01", type: "image", plane: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, src: "data:image/png;base64,AAAA", width: 40, height: 30, opacity: 1 };
  const s = appWith([I]);
  s.store.doc.variables = [{ name: "w", expr: "100mm" }];
  s.open(new ImageOp(s.app, s.store.find<any>("I")));
  s.item("Width").onExpr("w");
  s.item("Width").onInput(100);
  s.tick();
  s.store.commit((d: any) => (d.variables = [{ name: "w", expr: "200mm" }]));
  const a = s.store.find<any>("I");
  check("an image 40 x 30, its width set to w, w made 200: 200 x 150", near(a.width, 200) && near(a.height, 150), a);
}

// ---- A reference image dragged, then a value typed: it stays where it was dragged, turned as it was
{
  const I = { id: "I", name: "Image 01", type: "image", plane: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, src: "data:image/png;base64,AAAA", width: 40, height: 30, opacity: 1 };
  const s = appWith([I]);
  s.app.view.rayToPlane = (x: number, y: number) => [x, y, 0];
  const t: any = new ImageOp(s.app, s.store.find<any>("I"));
  s.open(t);
  // Moved 30 along X by its middle, then turned a quarter (the ring sets the image's X direction).
  t.dragging = { from: { x: 0, y: 0 }, part: { kind: "center", i: 0 }, origin: [0, 0, 0], xDir: [1, 0, 0] };
  t.drag({ x: 30, y: 0 });
  t.up();
  t.dragging = { from: { x: 0, y: 0 }, part: { kind: "ring", i: 2 }, origin: [30, 0, 0], xDir: [1, 0, 0] };
  t.feature.plane = { ...t.feature.plane, xDir: [0, 1, 0] };
  t.up();
  const shown = [s.item("X").value, s.item("Y").value];
  s.item("Y").onInput(10);
  const p = t.feature.plane;
  check("an image dragged 30 along X and turned: X reads 30, Y typed 10 puts it at 30, 10, still turned", near(shown[0], 30) && near(shown[1], 0) && near(p.origin[0], 30) && near(p.origin[1], 10) && near(p.xDir[1], 1), { shown, p });
  s.item("On").onChange("front");
  const f = t.feature.plane;
  check("then stood up on the front plane: its middle at X 30, 10 up", near(f.origin[0], 30) && near(f.origin[2], 10) && near(f.normal[1], -1), f);
  // Its second arrow, dragged 15 up the front plane: the arrows stand on that plane now.
  s.app.view.rayToPlane = (x: number, y: number) => [x, 0, y];
  t.dragging = { from: { x: 0, y: 0 }, part: { kind: "axis", i: 1 }, origin: [...f.origin], xDir: [...f.xDir] };
  t.drag({ x: 0, y: 15 });
  t.up();
  const u = t.feature.plane.origin;
  check("on the front plane, its up arrow dragged 15: it goes 15 up", near(u[0], 30) && near(u[2], 25), u);
  // Undo in the tool back to the floor: the arrows lie on the floor again, the second one moves it along Y. (They
  // stayed standing on the front plane, and that arrow moved it not at all.)
  t.undo();
  const back = t.feature.plane;
  s.app.view.rayToPlane = (x: number, y: number) => [x, y, 0];
  t.dragging = { from: { x: 0, y: 0 }, part: { kind: "axis", i: 1 }, origin: [...back.origin], xDir: [...back.xDir] };
  t.drag({ x: 0, y: 15 });
  t.up();
  const o = t.feature.plane.origin;
  check("undone back onto the floor: its second arrow dragged 15 moves it 15 along Y", near(back.normal[2], 1) && near(o[1] - back.origin[1], 15) && near(o[2], back.origin[2]), { back, o });
}

// ---- Undo inside the tool takes back a pick: the slot waits again, nothing is made with the stand-in
{
  const s = appWith(block("B", 40, 30, 20, [0, 0, -10]));
  const faces = (await s.build()).bodies[0].faces;
  const xi = faces.findIndex((f: any) => f.normal[0] > 0.99);
  const t: any = new SplitOp(s.app, "B");
  s.open(t);
  t.slots[0].accept({ kind: "face", body: "B", face: xi, point: faces[xi].center });
  t.update();
  t.record();
  t.undo();
  const undone = !t.ready() && t.active === 0;
  t.redo();
  const back = t.ready() && near(t.feature.plane.origin[0], 40);
  t.undo();
  s.tick();
  await s.settle();
  check("a split's plane picked, then Undo: waiting for the plane, nothing made; Redo brings it back", undone && back && !s.store.features.some((f: any) => f.type === "split"), { undone, back });
}
{
  const P = sketch("P", XZ(0), [rect("r", 10, 0, 15, 10)]);
  const s = appWith([P]);
  await s.build();
  const t: any = new RevolveOp(s.app, profile("P", P.entities));
  s.open(t);
  t.slots[0].presets[0].apply();
  t.update();
  t.record();
  t.undo();
  check("a revolve's X axis picked, then Undo: waiting for the axis again (not turning about Z)", !t.ready() && /Tap/.test(t.slots[0].describe()), t.slots[0].describe());
}

// ---- The same for a construction plane: its base plane picked, then Undo
{
  const s = appWith(block("B", 40, 30, 20));
  await s.build();
  (s.app.view as any).planeOf = (id: string) => ({ XY: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, XZ: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, -1, 0] } })[id];
  const t: any = new PlaneOp(s.app, null, undefined);
  s.open(t);
  t.slots[0].presets[1].apply();
  t.update();
  t.record();
  t.undo();
  check("a plane's base (XZ) picked, then Undo: waiting for the base again", !t.ready(), t.slots[0].describe());
}

// ---- Loft: guide curves taken off, then Undo: they are back, and shown as picked (not built unseen)
{
  const sq = sketch("sq", XY(0), [rect("r", -10, -10, 10, 10)]);
  const ci = sketch("ci", XY(40), [circle("c", 0, 0, 12)]);
  const g = sketch("g", XZ(0), [line("l", [10, 0], [12, 40])]);
  const s = appWith([sq, ci, g]);
  await s.build();
  const t: any = new LoftOp(s.app, [profile("sq", sq.entities), profile("ci", ci.entities)], []);
  s.open(t);
  s.item("Guide curves").onClick();
  t.slots[t.active].accept({ kind: "curve", sketch: "g", entity: "l" });
  t.update();
  t.record();
  s.item("Remove guide curves").onClick();
  t.record();
  t.undo();
  const labels = (s.log.panel?.items ?? []).map((i: any) => i.label);
  check("a loft's guide curve removed, then Undo: the guide is back and its slot shows it, no Straight sides", !!t.feature.rails?.length && t.slots.some((x: any) => x.label === "Guide curves") && labels.includes("Remove guide curves") && !labels.includes("Straight sides"), labels);
}

// ---- Offset Edge: a distance typed, then Undo: the box says the distance the line is at
{
  const s = appWith(block("B", 40, 30, 20));
  const b = (await s.build()).bodies[0];
  const ei = b.edges.findIndex((e: any) => Math.abs(e.mid[2] - 20) < 1e-6 && Math.abs(e.mid[1]) < 1e-6);
  const fi = b.faces.findIndex((f: any) => f.normal[2] > 0.99);
  const t: any = new OffsetEdgeOp(s.app, { body: "B", edge: ei });
  s.open(t);
  t.slots[t.active].accept({ kind: "face", body: "B", face: fi, point: b.faces[fi].center });
  t.update();
  t.record();
  s.item("Distance").onInput(8);
  t.record();
  t.undo();
  const shown = s.item("Distance").value;
  s.tick();
  await s.settle();
  const y = s.store.features.at(-1)?.entities?.[0]?.a?.[1];
  check("an offset edge typed 8 (4 before), then Undo: 4 in the box and the line 4 from the edge", near(shown, 4) && near(y, -11), { shown, y });
}

// ---- Wrap: the round face tapped, then Undo: waiting for the face again, no wrap saved on no face
{
  const S = sketch("S", YZ(0), [rect("r", -3, 5, 3, 10)]);
  const s = appWith([...cylinder("C", 10, 20), S]);
  const b = (await s.build()).bodies.find((x: any) => x.id === "C");
  const fi = b.faces.findIndex((f: any) => f.round && !f.round.hole);
  const t: any = new WrapOp(s.app, profile("S", S.entities));
  s.open(t);
  t.slots[1].accept({ kind: "face", body: "C", face: fi, point: b.faces[fi].center });
  t.update();
  t.record();
  t.undo();
  const waits = !t.ready() && !t.slots[1].filled();
  s.tick();
  await s.settle();
  check("a wrap's round face tapped, then Undo: waiting for the face, nothing saved", waits && !s.store.features.some((f: any) => f.type === "wrap"), s.store.features.at(-1));
}

// ---- A hole in a saved project opened and closed with nothing changed: no undo step
{
  const { readFileSync } = await import("node:fs");
  const doc = JSON.parse(readFileSync(new URL("./fixtures/courselamp-hand.json", import.meta.url), "utf8"));
  const s = appWith(doc.features);
  s.store.commit(() => {});
  await s.build();
  const before = JSON.stringify(s.store.doc);
  const undos = (s.store as any).undoStack.length;
  const h = s.store.features.find((f: any) => f.type === "hole") as any;
  s.open(new HoleOp(s.app, h.face, h.at, undefined, h));
  await s.settle();
  s.tick();
  await s.settle();
  check("a saved hole opened and closed, nothing changed: the project as it was, no undo step", JSON.stringify(s.store.doc) === before && (s.store as any).undoStack.length === undos, { at: [h.at, s.store.find<any>(h.id).at] });
}

// ---- A guide's or a path's only curve tapped again: nothing picked (not a path of nothing, which failed)
{
  const G = sketch("G", XZ(0), [line("l", [10, 5], [30, 5])]);
  const s = appWith([...block("A", 10, 10, 10), ...block("B", 10, 10, 10, [30, 0, 0]), G]);
  const r = await s.build();
  const a = r.bodies.find((x: any) => x.id === "A"), b = r.bodies.find((x: any) => x.id === "B");
  const fa = a.faces.findIndex((f: any) => f.normal[0] > 0.99), fb = b.faces.findIndex((f: any) => f.normal[0] < -0.99);
  const t: any = new ConnectOp(s.app, []);
  s.open(t);
  t.slots[0].accept({ kind: "face", body: "A", face: fa, point: a.faces[fa].center });
  t.slots[1].accept({ kind: "face", body: "B", face: fb, point: b.faces[fb].center });
  t.slots[2].accept({ kind: "curve", sketch: "G", entity: "l" });
  t.slots[2].accept({ kind: "curve", sketch: "G", entity: "l" });
  s.tick();
  await s.settle();
  const e = (await s.build()).errors;
  check("a connect's guide tapped twice: no guide, the bridge is made", !s.store.features.at(-1).guide && !e.length, e);
}
{
  const P = sketch("P", YZ(0), [circle("c", 0, 20, 2)]);
  const Q = sketch("Q", XZ(0), [line("l", [0, 20], [40, 20])]);
  const s = appWith([P, Q]);
  await s.build();
  const t: any = new SweepOp(s.app, profile("P", P.entities));
  s.open(t);
  t.slots[0].accept({ kind: "curve", sketch: "Q", entity: "l" });
  t.slots[0].accept({ kind: "curve", sketch: "Q", entity: "l" });
  s.tick();
  await s.settle();
  check("a sweep's only path line tapped twice: waiting for a path, nothing made", !t.slots[0].filled() && !s.store.features.some((f: any) => f.type === "sweep"), s.store.features.at(-1));
}

// ---- A hole on a tray's floor split by a rib, a boss in the middle: opened again, it stays on the floor
{
  const hollow = sketch("hs", XY(20), [rect("hr", 2, 2, 58, 38)]);
  const tray = [...block("B", 60, 40, 20), hollow, extrude("H", hollow, -18, "cut", { target: "B" })];
  const f0 = (await appWith(tray).build()).bodies[0].faces.find((f: any) => f.normal[2] > 0.99 && near(f.center[2], 2));
  const floor = { body: "B", center: f0.center, normal: f0.normal, area: f0.area, step: f0.step, curve: f0.curve };
  const rs = sketch("rs", XY(2), [line("l", [20, 10], [20, 30])]);
  const Hh = { id: "Hh", name: "Hole 01", type: "hole", face: floor, at: [45, 10, 2], diameter: 3.4, head: "none", headDiameter: 6.5, headDepth: 3.4, through: true, depth: 10 };
  const fs = [...tray, { id: "K", name: "Boss 01", type: "boss", face: floor, at: [30, 20, 2], fit: "screw", diameter: 6, height: 10, hole: 2.5, holeDepth: 8, ribs: 0, ribThickness: 1.2, ribReach: 5 }, rs, { id: "R", name: "Rib 01", type: "rib", path: { kind: "sketch", sketch: "rs", entities: ["l"] }, thickness: 2, height: 8, extend: true }, Hh];
  const s = appWith(fs);
  await s.build();
  const t: any = new HoleOp(s.app, floor, Hh.at, undefined, s.store.find<any>("Hh"));
  s.open(t);
  await s.settle();
  const sizes = t.distances();
  s.tick();
  await s.settle();
  const at = s.store.find<any>("Hh").at;
  check("a hole on a floor split by a rib, a boss in the middle, opened again: on the floor, its sizes from the edges shown", near(at[2], 2) && !!sizes, { at, sizes });
}

// ---- Thicken with its thickness 0, ticked: it says why and stays open (it closed without a word); a thickness then
// typed and ticked makes the step
{
  const s = appWith([...block("B", 40, 30, 20)]);
  const faces = (await s.build()).bodies[0].faces;
  const top = faces.find((f: any) => f.normal[2] > 0.99);
  const t: any = new ThickenOp(s.app, "B", [{ body: "B", center: top.center, normal: top.normal, area: top.area }], undefined);
  s.open(t);
  await s.settle();
  s.item("Thickness").onInput(0);
  await s.settle();
  s.tick();
  await s.settle();
  const said = s.log.toasts.includes("The thickness must be more or less than 0");
  const none = !s.store.features.some((f: any) => f.type === "thicken");
  s.item("Thickness").onInput(2);
  await s.settle();
  s.tick();
  await s.settle();
  check("Thicken ticked at 0: said why, kept open; at 2 the step is made", said && none && s.store.features.some((f: any) => f.type === "thicken" && f.thickness === 2), s.log.toasts);
}

// ---- Lip whose rim is gone (the frame raising the rim deleted): opened, the rim is dropped, the one tapped is used
{
  const hs = sketch("hs", XY(20), [rect("hr", 2, 2, 58, 38)]);
  const tray = [...block("B", 60, 40, 20), hs, extrude("H", hs, -18, "cut", { target: "B" })];
  const fr = sketch("fr", XY(20), [rect("fo", 0, 0, 60, 40), rect("fi", 2, 2, 58, 38)]);
  const r1 = await appWith([...tray, fr, extrude("E2", fr, 5, "join")]).build();
  const f = r1.bodies[0].faces.find((f: any) => f.normal[2] > 0.99 && near(f.center[2], 25));
  const L = { id: "L", name: "Lip 01", type: "lip", faces: [{ body: "B", center: f.center, normal: f.normal, area: f.area, step: f.step }], kind: "lip", side: "inside", width: 1, height: 1.5, clearance: 0.2 };
  const s = appWith([...tray, L]);
  const r = await s.build();
  const faces = r.bodies[0].faces;
  const t: any = new LipOp(s.app, L.faces, s.store.find<any>("L"));
  s.open(t);
  const ti = faces.findIndex((f: any) => f.normal[2] > 0.99 && near(f.center[2], 20));
  t.slots[0].accept({ kind: "face", body: "B", face: ti, point: faces[ti].center });
  s.tick();
  await s.settle();
  const r2 = await s.build();
  check("a lip whose rim is gone, opened and the rim tapped: it is on that rim", /is gone/.test(r.errors[0]?.message ?? "") && !r2.errors.length && s.store.find<any>("L").faces.length === 1, { e0: r.errors, e: r2.errors, faces: s.store.find<any>("L").faces.length });
}

// ---- A round dragged across its edge into a bevel: the round's own sizes (end radius, chord, corner setback) go
{
  const r0 = await appWith(block("B", 40, 30, 20)).build();
  const e = r0.bodies[0].edges.find((e: any) => near(e.mid[2], 20) && near(e.mid[1], 0));
  const F = { id: "F", name: "Fillet 01", type: "fillet", edges: [{ body: "B", mid: e.mid, dir: e.dir, length: e.length, steps: e.steps }], radius: 2, radius2: 3, chord: true, setback: 1, exprs: { setback: "1 mm" } };
  const s = appWith([...block("B", 40, 30, 20), F]);
  await s.build();
  const t: any = new EdgeOp(s.app, "fillet", F.edges as any, s.store.find<any>("F"));
  s.open(t);
  await s.settle();
  // (The pointer's ray: square to the edge's outward line, x along it.)
  const ax = t.axis, o = t.origin;
  const side = Math.abs(ax[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const perp = [ax[1] * side[2] - ax[2] * side[1], ax[2] * side[0] - ax[0] * side[2], ax[0] * side[1] - ax[1] * side[0]];
  s.app.view.pointerRay = (x: number) => ({ o: [0, 1, 2].map((i) => o[i] + ax[i] * x - perp[i] * 100), d: perp });
  s.app.view.cam = { worldPerPixel: () => 0.01 };
  t.dragging = { from: { x: 0, y: 0, type: "mouse", tol: 8 }, r0: 2, onDot: true };
  t.drag({ x: -5, y: 0, type: "mouse", tol: 8 });
  t.up();
  s.tick();
  await s.settle();
  const g = s.store.find<any>("F");
  check("a round dragged into a bevel: saved without the round's own sizes", g.type === "chamfer" && near(g.radius, 3) && g.radius2 === undefined && g.chord === undefined && g.setback === undefined && g.g2 === undefined && !g.exprs?.setback, g);
}

// ---- A snap hook made a slot: the arm's length and thickness go from the step (saved, they did nothing); made a hook
// again in the same go, they come back
{
  const r0 = await appWith(block("B", 40, 30, 20)).build();
  const top = r0.bodies[0].faces.find((f: any) => f.normal[2] > 0.99);
  const face = { body: "B", center: top.center, normal: top.normal, area: top.area, step: top.step };
  const N = { id: "N", name: "Snap 01", type: "snap", face, at: [20, 15, 20], kind: "hook", angle: 0, length: 7, width: 5, thickness: 1.5, overhang: 1.2, hookHeight: 2, clearance: 0.2, exprs: { length: "7 mm" } };
  const s = appWith([...block("B", 40, 30, 20), N]);
  await s.build();
  const t: any = new SnapOp(s.app, face as any, [20, 15, 20], 12, s.store.find<any>("N"));
  s.open(t);
  await s.settle();
  s.item("Make").onChange("slot");
  s.item("Make").onChange("hook");
  const back = t.feature.length === 7 && t.feature.thickness === 1.5 && t.feature.exprs?.length === "7 mm";
  s.item("Make").onChange("slot");
  await s.settle();
  s.tick();
  await s.settle();
  const g = s.store.find<any>("N");
  const r = await s.build();
  check("a hook made a slot: saved without the arm's sizes; made a hook again first, they were back", back && g.kind === "slot" && g.length === undefined && g.thickness === undefined && !g.exprs?.length && !r.errors.length, { back, g, e: r.errors });
}

// ---- Snap Fit's Turn 90: from 45 it goes on to 135 (it jumped to 180), from a quarter to the next quarter
{
  const r0 = await appWith(block("B", 40, 30, 20)).build();
  const top = r0.bodies[0].faces.find((f: any) => f.normal[2] > 0.99);
  const face = { body: "B", center: top.center, normal: top.normal, area: top.area, step: top.step };
  const turns: number[][] = [];
  for (const angle of [45, 0, 90, 315, 30]) {
    const N = { id: "N", name: "Snap 01", type: "snap", face, at: [20, 15, 20], kind: "hook", angle, length: 7, width: 5, thickness: 1.5, overhang: 1.2, hookHeight: 2, clearance: 0.2 };
    const s = appWith([...block("B", 40, 30, 20), N]);
    await s.build();
    const t: any = new SnapOp(s.app, face as any, [20, 15, 20], 12, s.store.find<any>("N"));
    s.open(t);
    await s.settle();
    s.item("Turn 90°").onClick();
    const once = t.feature.angle;
    s.item("Turn 90°").onClick();
    turns.push([angle, once, t.feature.angle]);
    await s.settle();
  }
  check("Snap Fit, Turn 90 twice: 45 to 135 to 225, 0 to 90 to 180, 90 to 180 to 270, 315 to 45 to 135, 30 to 90 to 180", JSON.stringify(turns) === JSON.stringify([[45, 135, 225], [0, 90, 180], [90, 180, 270], [315, 45, 135], [30, 90, 180]]), turns);
}

// ---- A counterbored hole whose depth is a variable, made for a bigger screw: deepened past the bigger head, it stays
// that deep at the tick (the variable's depth came back, too shallow for the head)
{
  const s0 = appWith(block("B", 40, 40, 20));
  const top = (await s0.build()).bodies[0].faces.find((f: any) => f.normal[2] > 0.99);
  const face = { body: "B", center: top.center, normal: top.normal, area: top.area };
  const H = { id: "H", name: "Hole 01", type: "hole", face, at: top.center, centered: true, size: "M3", diameter: 3.4, through: false, depth: 5, head: "counterbore", headDiameter: 6.5, headDepth: 3.4, exprs: { depth: "d" } };
  const s = appWith([...block("B", 40, 40, 20), H]);
  s.store.doc.variables = [{ name: "d", expr: "5 mm" }];
  await s.build();
  const hole: any = new HoleOp(s.app, face, top.center, 12, s.store.find<any>("H"));
  s.open(hole);
  await s.settle();
  s.item("Screw").onChange("M8");
  const deep = hole.feature.depth;
  s.tick();
  await s.settle();
  const h = s.store.find<any>("H");
  check("a hole with a variable depth made for M8: it keeps the depth past the head", deep > h.headDepth && h.depth === deep && !h.exprs?.depth, { deep, h });
}

// ---- Connect with the same face as From and To: the tick refuses it in the panel's words (it saved the failing step)
{
  const s = appWith([...block("A", 10, 10, 10)]);
  const a = (await s.build()).bodies[0];
  const fa = a.faces.findIndex((f: any) => f.normal[0] > 0.99);
  const t: any = new ConnectOp(s.app, []);
  s.open(t);
  t.slots[0].accept({ kind: "face", body: "A", face: fa, point: a.faces[fa].center });
  t.slots[1].accept({ kind: "face", body: "A", face: fa, point: a.faces[fa].center });
  await s.settle();
  s.tick();
  await s.settle();
  check("Connect from a face to itself, ticked: refused with the panel's words, nothing saved", !s.store.features.some((f: any) => f.type === "connect") && s.log.toasts.includes("Pick two different faces to connect"), s.log.toasts);
}

// ---- Split's More planes: a plane tapped again comes out, as a face tapped again comes out of Shell (only Undo took
// one out)
{
  const s = appWith([...block("B", 40, 30, 20), ...block("C", 10, 10, 10, [60, 0, 0])]);
  const r = await s.build();
  const c = r.bodies.find((b: any) => b.id === "C");
  const at = (n: number) => c.faces.findIndex((f: any) => f.normal[n] > 0.99);
  const t: any = new SplitOp(s.app, "B");
  s.open(t);
  const bf = r.bodies[0].faces.findIndex((f: any) => f.normal[0] > 0.99);
  t.slots[0].accept({ kind: "face", body: "B", face: bf, point: r.bodies[0].faces[bf].center });
  const more = t.slots[1];
  for (const n of [1, 2]) more.accept({ kind: "face", body: "C", face: at(n), point: c.faces[at(n)].center });
  const two = t.feature.planes?.length;
  more.accept({ kind: "face", body: "C", face: at(1), point: c.faces[at(1)].center });
  const left = t.feature.planes ?? [];
  check("Split's More planes: two picked, the first tapped again comes out", two === 2 && left.length === 1 && Math.abs(left[0].normal[2]) > 0.99, { two, left });
  s.app.setTool(null);
}

// ---- Two pick slots, the second tapped and filled first: the first waits for the next tap. (No slot waited: a tap
// on the model did nothing, and nothing said why.)
{
  const { TwoPointAxisOp } = await import("../src/tools/axisOps");
  const s = appWith(block("B", 40, 30, 20));
  await s.build();
  let next: any = null;
  s.app.view.pick = () => next;
  const op: any = new TwoPointAxisOp(s.app);
  s.open(op);
  const slots = () => s.log.panel.items.filter((i: any) => i.type === "slot");
  slots()[1].onClick();
  next = { kind: "origin", point: [0, 0, 0] };
  op.tap({ x: 0, y: 0, type: "mouse", tol: 4 });
  const waits = slots().map((i: any) => !!i.active);
  next = { kind: "origin", point: [10, 20, 5] };
  op.tap({ x: 100, y: 200, type: "mouse", tol: 4 });
  await s.settle();
  const ax = s.store.doc.features.find((f: any) => f.type === "axis") as any;
  check("Axis through two points, its second point picked first: the first point's slot waits, the next tap fills it and the axis is made", waits[0] && !waits[1] && !!ax && near(ax.origin[0], 10) && near(ax.dir[0] * 10 + ax.dir[1] * 20 + ax.dir[2] * 5, -Math.hypot(10, 20, 5), 1e-6), { waits, ax });
}

// ---- Move's Copy is one switch, by the gimbal and in the panel, and the next Move starts as it was left. (Switched in
// the panel, the next Move did not copy; with the switch by the gimbal lit, Move from the line said Copy off.)
{
  const { copyMode } = await import("../src/tools/copyToggle");
  const s = appWith(block("B", 40, 30, 20));
  await s.build();
  copyMode.on = false;
  s.open(new TransformOp(s.app, "move", ["B"]));
  s.item("Copy").onChange(true);
  const kept = copyMode.on;
  s.app.setTool(null);
  const next: any = new TransformOp(s.app, "move", ["B"]);
  s.open(next);
  check("Copy switched on in Move's panel: the switch is on, the next Move starts with Copy on", kept && next.feature.copy === true && s.item("Copy").value === true, { kept, copy: next.feature.copy });
  s.item("Copy").onChange(false);
  s.app.setTool(null);
  const off: any = new TransformOp(s.app, "move", ["B"]);
  check("then switched off: the next Move moves the body itself", !copyMode.on && !off.feature.copy, { on: copyMode.on, copy: off.feature.copy });
  const m: any = new TransformOp(s.app, "mirror", ["B"]);
  check("a Mirror still starts as a copy", m.feature.copy === true);
}

// ---- A size that follows a variable, dragged sideways on the bottom line: the step takes the size dragged to, a plain
// number. (The formula stayed with it: the line said 32 mm and the round was made 2 mm.)
{
  const { Sentence } = await import("../src/ui/sentence");
  const { setVariables } = await import("../src/units");
  const s = appWith(block("B", 40, 30, 20));
  s.store.doc.variables = [{ name: "r", expr: "2mm" }];
  setVariables(s.store.doc.variables);
  const B = (await s.build()).bodies[0];
  const e = B.edges.find((x: any) => Math.abs(x.mid[2] - 20) < 1e-6 && Math.abs(x.dir[0]) > 0.99 && x.mid[1] < 1);
  s.open(new EdgeOp(s.app, "fillet", [{ body: "B", mid: e.mid, dir: e.dir, length: e.length, type: e.type }], undefined, "r"));
  await s.settle();
  const line: any = Object.create(Sentence.prototype);
  line.host = { ui: { syncPanelValue() {} } };
  line.changed = () => {};
  const w = line.said(s.log.panel).find((x: any) => x.kind === "value");
  const had = w?.value.expr;
  line.scrub({ querySelector: () => null }, w, w.value.now, 7 * 30);
  s.tick();
  await s.settle();
  const f = s.store.doc.features.find((x: any) => x.type === "fillet") as any;
  check("a fillet radius following r = 2 mm dragged 30 steps on the line: made 32 mm, following no variable", had === "r" && f?.radius === 32 && !f.exprs, f);
  setVariables([]);
}

// ---- Body edges tapped into a Sweep's path or a Fill's boundary show as picked, and tapped again they do not.
// (Only sketch curves showed: a path of edges showed nothing picked.)
{
  const { FillOp } = await import("../src/tools/ops");
  const P = sketch("P", YZ(0), [circle("c", 0, 20, 1)]);
  const s = appWith([...block("B", 40, 30, 20), P]);
  const B = (await s.build()).bodies[0];
  let shown: any[] = [];
  s.app.setSelection = (x: any[]) => (shown = x);
  const e = B.edges.findIndex((x: any) => Math.abs(x.mid[2] - 20) < 1e-6 && Math.abs(x.dir[0]) > 0.99 && x.mid[1] < 1);
  s.app.view.pick = () => ({ kind: "edge", body: "B", edge: e, point: B.edges[e].mid });
  for (const op of [new SweepOp(s.app, profile("P", (P as any).entities)), new FillOp(s.app, [])] as any[]) {
    s.open(op);
    op.tap({ x: 0, y: 0, type: "mouse", tol: 4 });
    const lit = shown.some((x) => x.kind === "edge" && x.edge === e);
    op.tap({ x: 0, y: 0, type: "mouse", tol: 4 });
    const after = shown.some((x) => x.kind === "edge" && x.edge === e);
    check(`${op.feature.type}: an edge of a body tapped into it shows picked, tapped again it does not`, lit && !after, { lit, after });
    s.app.setTool(null);
  }
}

// ---- A step that shows an error is not put in by the tick or Enter: the tick is off and says why, Enter says why and
// the tool stays open. The error gone (a size typed and the tick tapped before the preview came back): it is put in.
{
  const s = appWith(block("B", 40, 30, 20));
  const B = (await s.build()).bodies[0];
  const e = B.edges.find((x: any) => Math.abs(x.mid[2] - 20) < 1e-6 && Math.abs(x.dir[0]) > 0.99 && x.mid[1] < 1);
  const t: any = new EdgeOp(s.app, "fillet", [{ body: "B", mid: e.mid, dir: e.dir, length: e.length, type: e.type }]);
  s.open(t);
  await s.settle();
  s.item("Radius").onInput(200);
  await s.settle();
  const err = t.error;
  const off = s.log.panel.doneOff?.() ?? null;
  s.log.toasts.length = 0;
  t.key({ key: "Enter" });
  await s.settle();
  const fillets = () => s.store.doc.features.filter((x: any) => x.type === "fillet").length;
  check("a 200 mm round on a 40 x 30 x 20 block: the tick is off with the error", !!err && off === err, { err, off });
  const { Sentence } = await import("../src/ui/sentence");
  const line: any = Object.create(Sentence.prototype);
  line.host = { ui: {} };
  const built = line.tool([], { title: "Fillet", items: [], actions: [], done: s.log.panel.onDone, doneOff: off }, "model");
  check("the bottom line's tick carries why it is off", built.done?.off === err, built.done);
  check("Enter: nothing put in, the error said, the tool open", fillets() === 0 && s.log.toasts.includes(err) && !t.finished, s.log.toasts);
  s.tick();
  await s.settle();
  check("the tick tapped all the same: nothing put in", fillets() === 0 && !t.finished);
  s.item("Radius").onInput(2);
  s.tick();
  await s.settle();
  check("2 typed and the tick tapped at once: the round is put in", fillets() === 1 && s.store.doc.features.some((x: any) => x.type === "fillet" && x.radius === 2), s.store.doc.features.at(-1));
}

done();
