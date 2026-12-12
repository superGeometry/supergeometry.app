// Run: npx tsx tests/selecttool.test.ts
// The Select tool and what it offers for a pick, on a stand-in app: the real project store and engine, the app's
// own rule for what stays picked when the model is made again, and a line that keeps the actions offered. Things are
// picked as the tool would have them (a face, an edge, a body), then an action on the line is run, the tool it opens
// cancelled, the project undone and redone.
import { register } from "node:module";
register(
  "data:text/javascript," +
    encodeURIComponent(`export async function resolve(s, c, n) {
  if (s === "opentype.js") return { url: "data:text/javascript,export const parse = () => null; export default {}", shortCircuit: true };
  return n(s, c);
}
export async function load(url, ctx, next) {
  if (/\\.(woff2?|ttf|otf|css|png|svg|md|txt|html)($|[?])/.test(url)) return { format: "module", source: "export default ''", shortCircuit: true };
  return next(url, ctx);
}`),
);
const any: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : k === Symbol.iterator ? undefined : any), apply: () => any, construct: () => any, set: () => true });
const el = (): any => new Proxy({ style: {}, hidden: false, value: "", classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, append() {}, remove() {}, addEventListener() {}, querySelector: () => el(), offsetWidth: 60, offsetHeight: 20 } as any, { get: (t, k) => (k in t ? t[k] : any), set: (t, k, v) => ((t[k] = v), true) });
const g = globalThis as any;
const store0 = new Map<string, string>();
g.document = new Proxy({ body: el(), querySelector: () => null, querySelectorAll: () => [], activeElement: null, createElement: () => el(), getElementById: () => el(), addEventListener() {}, removeEventListener() {} }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
g.window = new Proxy({ innerWidth: 1400, innerHeight: 900, devicePixelRatio: 1, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
g.innerWidth = 1400;
g.innerHeight = 900;
g.localStorage = { getItem: (k: string) => store0.get(k) ?? null, setItem: (k: string, v: string) => store0.set(k, v), removeItem: (k: string) => store0.delete(k) };
if (!("navigator" in g) || !g.navigator?.userAgent) g.navigator = { userAgent: "node", maxTouchPoints: 0 };
g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
g.cancelAnimationFrame = () => {};
for (const k of ["MutationObserver", "ResizeObserver", "matchMedia", "HTMLElement", "HTMLInputElement", "getComputedStyle", "self", "location", "Image", "CanvasTexture"]) if (!(k in g)) g[k] = any;

const { block, check, circle, done, rect, sketch, XY, XZ, YZ } = await import("./kit");
const { regenerate } = await import("../src/kernel/engine");
const { DocStore } = await import("../src/doc/store");
const { SelectTool } = await import("../src/tools/select");
const { edgeRefOf } = await import("../src/tools/tool");
const { arrangement, regionRef } = await import("../src/sketch/regions");
const { App } = await import("../src/app");
const T = await import("three");

/**
 * A stand-in app: the Select tool on these steps, the model made again on each change. What it does with what is
 * picked is the app's own (App's apply, setSelection, sketchCurves and the starts of Hole and Thread, run on it);
 * the rest of the page is left out.
 */
function appWith(features: any[]) {
  const store = new DocStore();
  store.doc = { ...store.doc, features: structuredClone(features) };
  const log = { toasts: [] as string[], tools: [] as any[] };
  const view: any = new Proxy(
    {
      get bodyList() { return app.result?.bodies ?? []; },
      body: (id: string) => app.result?.bodies.find((b: any) => b.id === id),
      isHidden: (id: string) => (store.doc.hidden ?? []).includes(id),
      vertexOf: () => undefined,
      planeOf: (id: string) => app.result?.planes?.find((p: any) => p.id === id)?.plane ?? ({ XY: XY(), XZ: XZ(), YZ: YZ() } as any)[id],
      axisOf: (id: string) => app.result?.axes?.find((p: any) => p.id === id),
      planeShownAt: () => null,
      clearHelpers() {},
      setBodies() {},
      profileList: () => [],
      facesAt: () => [],
      thinProfileNear: () => null,
      selectThrough: false,
      canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 1000 }), style: {} },
      toScreen: (p: number[]) => [p[0] * 10, p[1] * 10],
      cam: new Proxy({ worldPerPixel: () => 0.1, viewDir: () => new T.Vector3(-0.5, -0.6, -0.62).normalize() }, { get: (t, k) => (k in t ? (t as any)[k] : any) }),
      construction: { planes: [], axes: [] },
    },
    { get: (t, k) => (k in t ? (t as any)[k] : any) },
  );
  const ui: any = new Proxy({ toast: (s: string) => log.toasts.push(s), setTools: (t: any) => (log.tools = t) }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
  let pending: Promise<any> = Promise.resolve();
  // The app's own code for these; any other method of the app does nothing here, and its other fields are unset.
  const own = new Set(["apply", "setSelection", "sketchCurves", "sketchFeature", "sketchPlane", "startHole", "startThread", "startOnFace"]);
  const app: any = new Proxy(
    {
      store, view, ui,
      kernel: { idle: false },
      result: null,
      made: null,
      selection: [] as any[],
      profileAt: new WeakMap(),
      solved: new WeakMap(),
      items: any,
      openBodies: () => [],
      setTool(t: any) {
        app.tool?.exit?.();
        app.tool = t ?? app.selectTool;
        app.tool.enter?.();
      },
      preview: (fs: any[]) => (pending = pending.then(async () => {
        const r = await regenerate(structuredClone(fs));
        App.prototype["apply"].call(app, r, fs);
        return r;
      })),
      mainTools: () => [],
      bottomTools: () => [],
      firstShape: () => false,
    } as any,
    { get: (t, k) => (k in t ? (t as any)[k] : own.has(k as string) ? (App.prototype as any)[k] : k in App.prototype ? () => undefined : undefined) },
  );
  /** The app's regenerate: the model made, shown with what is picked found on it (when the model was on screen). */
  const regen = () => {
    const fs = store.doc.features;
    pending = pending.then(async () => {
      if (fs !== store.doc.features) return;
      const r = await regenerate(structuredClone(fs as any[]));
      const from = app.result === app.made;
      app.made = r;
      App.prototype["apply"].call(app, r, fs, from);
    });
  };
  store.onChange(regen);
  app.selectTool = new SelectTool(app);
  app.tool = app.selectTool;
  const settle = async () => {
    for (let i = 0; i < 6; i++) await pending, await new Promise((r) => setTimeout(r, 0));
  };
  const flat = (its: any[]): any[] => its.flatMap((i: any) => [i, ...flat(i.children ?? [])]);
  const act = (id: string) => flat(log.tools).find((i: any) => i.id === id);
  return { app, store, log, view, settle, act, build: async () => (regen(), await settle()), get tool() { return app.tool; } };
}

// ---- What is picked stays the same thing when the model is made again (a step undone under it)
{
  const s = appWith(block("B", 40, 30, 20));
  await s.build();
  const e = s.view.body("B").edges.findIndex((x: any) => Math.abs(x.mid[2] - 20) < 1e-6 && Math.abs(x.dir[0]) > 0.99 && x.mid[1] < 1);
  s.store.add({ ...s.store.newIdentity("fillet"), type: "fillet", edges: [edgeRefOf(s.app, { body: "B", edge: e })], radius: 5 } as any);
  await s.settle();
  const faceOf = (sel: any) => s.view.body("B").faces[sel.face];
  const where = (n: number[]) => s.view.body("B").faces.findIndex((f: any) => f.plane && f.normal.every((v: number, i: number) => Math.abs(v - n[i]) < 1e-9));
  const round = s.view.body("B").faces.findIndex((f: any) => !f.plane);
  s.app.setSelection([{ kind: "face", body: "B", face: round }]);
  s.store.undo();
  await s.settle();
  check("the round's face picked, the round undone: nothing is picked (it was the body's back face)", s.app.selection.length === 0, s.app.selection.map(faceOf));
  for (const n of [[1, 0, 0], [0, 0, 1]]) {
    s.store.redo();
    await s.settle();
    s.app.setSelection([{ kind: "face", body: "B", face: where(n) }]);
    s.store.undo();
    await s.settle();
    const f = s.app.selection[0] && faceOf(s.app.selection[0]);
    check(`a face facing ${n} picked, the round undone: that face is still the one picked`, s.app.selection.length === 1 && n.every((v, i) => Math.abs(f.normal[i] - v) < 1e-9), f);
  }
}

// ---- The floor of a pocket picked, that pocket undone: nothing is picked, not the floor of another pocket as deep.
// A top picked after a block was joined level with it, the join undone: the top is still picked.
{
  const s = appWith(block("B", 60, 30, 20));
  await s.build();
  const faces = () => s.view.body("B").faces;
  for (const [id, x] of [["1", 5], ["2", 35]] as const) {
    const p = sketch(`p${id}`, XY(20), [rect(`r${id}`, x, 5, x + 15, 20)]);
    s.store.add(p as any);
    await s.settle();
    s.store.add({ id: `P${id}`, name: `P${id}`, type: "extrude", source: { kind: "profile", sketch: p.id, regions: arrangement((p as any).entities).regions.map(regionRef) }, distance: -5, mode: "cut" } as any);
    await s.settle();
  }
  const floor = faces().findIndex((f: any) => f.normal[2] > 0.99 && Math.abs(f.center[2] - 15) < 1e-6 && f.center[0] > 30);
  s.app.setSelection([{ kind: "face", body: "B", face: floor }]);
  s.store.undo();
  await s.settle();
  check("the second pocket's floor picked, that pocket undone: nothing is picked (it was the first pocket's floor)", floor >= 0 && s.app.selection.length === 0, s.app.selection.map((x: any) => faces()[x.face]));
}
{
  const s = appWith(block("B", 40, 30, 20));
  await s.build();
  const j = sketch("j", XY(0), [rect("c", 40, 0, 60, 30)]);
  s.store.add(j as any);
  await s.settle();
  s.store.add({ id: "J", name: "J", type: "extrude", source: { kind: "profile", sketch: "j", regions: arrangement((j as any).entities).regions.map(regionRef) }, distance: 20, mode: "join", target: "B" } as any);
  await s.settle();
  const faces = () => s.view.body("B").faces;
  s.app.setSelection([{ kind: "face", body: "B", face: faces().findIndex((f: any) => f.normal[2] > 0.99) }]);
  s.store.undo();
  await s.settle();
  const f = s.app.selection[0] && faces()[s.app.selection[0].face];
  check("the top picked after a level join, the join undone: the block's top is still picked", s.app.selection.length === 1 && f.normal[2] > 0.99 && Math.abs(f.area - 1200) < 1e-6, f);
}

// ---- Split Body from a face: the body the face's plane goes through
{
  const s = appWith([...block("B", 40, 30, 20), ...block("C", 10, 10, 10, [60, 0, 0]), ...block("D", 10, 10, 40, [80, 0, 0])]);
  await s.build();
  const top = s.view.body("B").faces.findIndex((f: any) => f.normal[2] > 0.99);
  s.app.setSelection([{ kind: "face", body: "B", face: top }]);
  s.act("split").run();
  await s.settle();
  const f = s.tool.feature;
  check("the top of one of three blocks picked, Split Body: the tall block its plane goes through is split, not the low one", f?.type === "split" && f.body === "D" && !s.app.result.errors.length, { body: f?.body, errors: s.app.result.errors });
}

// ---- Shell from faces of two bodies: the faces of the first body are opened, nothing said gone
{
  const s = appWith([...block("B", 40, 30, 20), ...block("C", 10, 10, 10, [60, 0, 0])]);
  await s.build();
  const top = (b: string) => s.view.body(b).faces.findIndex((f: any) => f.normal[2] > 0.99);
  s.app.setSelection([{ kind: "face", body: "B", face: top("B") }, { kind: "face", body: "C", face: top("C") }]);
  s.act("shell").run();
  await s.settle();
  const f = s.tool.feature;
  check("the tops of two blocks picked, Shell: the first block opened at its top, no face said to be gone", f?.type === "shell" && f.body === "B" && f.faces.length === 1 && f.faces[0].body === "B" && !s.app.result.errors.length, { faces: f?.faces, errors: s.app.result.errors });
}

// ---- Delete Face refused (its neighbours cannot close the gap): said, and the face stays picked
{
  const s = appWith(block("B", 40, 30, 20));
  await s.build();
  const sel = [{ kind: "face", body: "B", face: s.view.body("B").faces.findIndex((f: any) => f.normal[2] > 0.99) }];
  s.app.setSelection(structuredClone(sel));
  const before = JSON.stringify(s.store.doc);
  s.act("delete").run();
  await s.settle();
  check("a block's top picked, Delete Face: refused with a message, nothing changed, the top still picked", s.log.toasts.some((t) => /can't be removed/.test(t)) && JSON.stringify(s.store.doc) === before && JSON.stringify(s.app.selection) === JSON.stringify(sel), { toasts: s.log.toasts, sel: s.app.selection });
}

// ---- A sketch shape picked, then Undo takes a curve of the sketch away: the shape is still the one picked, or none
{
  const s = appWith([...block("B", 40, 30, 20), sketch("S", XY(0), [rect("r0", 60, 0, 70, 10)])]);
  await s.build();
  s.store.update("S", { entities: [rect("r0", 60, 0, 70, 10), circle("c1", 100, 0, 3)] } as any);
  await s.settle();
  const regions = () => arrangement(s.store.find<any>("S").entities).regions;
  const middle = (r: any) => r.outer.poly.reduce((a: number, p: number[]) => a + p[0], 0) / r.outer.poly.length;
  const square = regions().findIndex((r: any) => middle(r) < 80);
  const round = regions().findIndex((r: any) => middle(r) > 80);
  s.app.setSelection([{ kind: "profile", sketch: "S", region: round }]);
  s.store.undo();
  await s.settle();
  check("the circle of a sketch picked, Undo takes the circle away: nothing is picked (Extrude opened with no shape)", s.app.selection.length === 0, s.app.selection);
  // (The square deleted, the circle picked, the delete undone: the square is the sketch's first shape again.)
  s.store.redo();
  await s.settle();
  s.store.update("S", { entities: [circle("c1", 100, 0, 3)] } as any);
  await s.settle();
  s.app.setSelection([{ kind: "profile", sketch: "S", region: 0 }]);
  s.store.undo();
  await s.settle();
  const r = regions()[s.app.selection[0]?.region];
  check("a square deleted from a sketch, its circle picked, the delete undone: the circle is still the one picked", s.app.selection.length === 1 && !!r && middle(r) > 80, { square, sel: s.app.selection });
}

// ---- A box drawn to add (Shift, or a finger) that catches nothing: what was picked stays picked
{
  const s = appWith(block("B", 40, 30, 20));
  await s.build();
  const sel = [{ kind: "face", body: "B", face: 1 }];
  s.app.setSelection(structuredClone(sel));
  s.tool.box({ x: 900, y: 900 }, { x: 950, y: 950 }, false, true);
  s.tool.box({ x: 900, y: 900 }, { x: 950, y: 950 }, true, true);
  check("a face picked, a box drawn to add round empty space: the face is still picked", JSON.stringify(s.app.selection) === JSON.stringify(sel), s.app.selection);
  s.tool.box({ x: -10, y: -10 }, { x: 450, y: 350 }, false, true);
  s.tool.box({ x: -10, y: -10 }, { x: 450, y: 350 }, true, true);
  check("then a box drawn to add round the whole block: the block is picked", JSON.stringify(s.app.selection) === JSON.stringify([{ kind: "body", body: "B" }]), s.app.selection);
}

// ---- An edge picked, then a face: the line is the face's, and its Hole and Thread start on that face
{
  const s = appWith([...block("B", 40, 30, 20), sketch("P", XY(20), [circle("p", 20, 15, 5)]), { id: "PE", name: "PE", type: "extrude", source: { kind: "profile", sketch: "P", regions: [] }, distance: 10, mode: "join" }]);
  s.store.doc.features[3].source = (await import("./kit")).profile("P", [circle("p", 20, 15, 5)]);
  await s.build();
  const B = s.view.body("B");
  const top = B.faces.findIndex((f: any) => f.normal[2] > 0.99 && f.center[2] < 21);
  const pin = B.faces.findIndex((f: any) => !!f.round);
  const edge = B.edges.findIndex((e: any) => e.type === "LINE");
  for (const [what, face] of [["hole", top], ["thread", pin]] as const) {
    s.app.setTool(null);
    s.log.toasts.length = 0;
    s.app.setSelection([{ kind: "edge", body: "B", edge }, { kind: "face", body: "B", face }]);
    const a = s.act(what);
    a?.run();
    await s.settle();
    check(`an edge picked, then ${what === "hole" ? "the top face" : "a pin's round side"}: ${what} offered and started on that face`, !!a && !a.disabled && s.tool?.id === what && !s.log.toasts.length, { tool: s.tool?.id, toasts: s.log.toasts });
  }
}

// ---- A tool that asks for a pick (Extrude, Fillet, Shell...), run from the command search while a sketch or another
// tool is open: that one closes and the guide asks for the pick, as for a tool that starts at once. (It stayed open,
// the guide asked for a pick its taps could not give, and the tool started on a tap long after.)
{
  const s = appWith(block("B", 40, 30, 20));
  await s.build();
  // (The page's windows, which the menu only asks whether they are open.)
  s.app.web = any;
  s.app.refImages = any;
  const flatAll = (its: any[]): any[] => its.flatMap((i: any) => [i, ...flatAll(i.children ?? [])]);
  for (const label of ["Extrude", "Fillet", "Shell"]) {
    let closed = 0;
    const other = { id: "sketch", exit: () => closed++ };
    s.app.tool = other;
    flatAll(App.prototype.mainTools.call(s.app)).find((i: any) => i.label === label).run();
    await s.settle();
    check(`${label} from the command search with a sketch open: the sketch closes, ${label} waits for its pick`, s.tool === s.app.selectTool && closed === 1 && s.app.selectTool.waiting === label, { tool: s.tool?.id, closed, waiting: s.app.selectTool.waiting });
    s.app.selectTool.key?.({ key: "Escape", preventDefault() {}, stopPropagation() {} });
  }
}

// ---- A flat face with no step's name (an imported part's), its middle in a hole of it (a square ring), the hole
// then made wider: the face is still found, on its plane where it was. (It was let go: its middle is no part of it.)
{
  const { samePickIn } = await import("../src/tools/tool");
  const ring = (h: number) => {
    const o = [0, 0, 20, 0, 20, 20, 0, 20];
    const i = [10 - h, 10 - h, 10 + h, 10 - h, 10 + h, 10 + h, 10 - h, 10 + h];
    const positions = new Float32Array([...o, ...i].flatMap((v, k) => (k % 2 ? [v, 5] : [v])));
    const indices = new Uint32Array([0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
    const area = 400 - 4 * h * h;
    return { positions, indices, faceGroups: [{ face: 0, start: 0, count: 24 }], faces: [{ type: "PLANE", plane: true, center: [10, 10, 5], normal: [0, 0, 1], area }], edges: [] } as any;
  };
  check("a square ring face with no step's name, its hole made wider: still the face picked", samePickIn(ring(5), ring(6), { kind: "face", face: 0 }) === 0);
}

// ---- A face picked, Fillet or Chamfer on the line: the edges round that face only. (A second boss's top at the same
// height, on the same plane, was rounded with it.)
{
  const kit = await import("./kit");
  const b2 = sketch("b2", XY(10), [rect("r1", 5, 5, 15, 15), rect("r2", 25, 5, 35, 15)]);
  const h = sketch("h", XY(10), [circle("hc", 20, 25, 2)]);
  const s = appWith([...block("B", 40, 30, 10), b2, kit.extrude("J", b2, 10, "join", { target: "B" }), h, kit.extrude("H", h, -10, "cut"), ...kit.cylinder("C", 5, 10, 60, 0)]);
  await s.build();
  const face = (b: string, t: (f: any) => boolean) => s.view.body(b).faces.findIndex(t);
  for (const [what, body, which, n] of [
    ["one of two bosses' tops", "B", (f: any) => f.normal[2] > 0.99 && Math.abs(f.center[2] - 20) < 1e-6 && f.center[0] < 20, 4],
    ["the block's top round them, a hole in it", "B", (f: any) => f.normal[2] > 0.99 && Math.abs(f.center[2] - 10) < 1e-6, 13],
    ["a cylinder's round side", "C", (f: any) => !!f.round, 2],
  ] as const)
    for (const kind of ["fillet", "chamfer"]) {
      s.app.setTool(null);
      await s.build();
      const f = face(body, which);
      s.app.setSelection([{ kind: "face", body, face: f }]);
      s.act(kind).run();
      await s.settle();
      const es = s.tool?.feature?.edges ?? [];
      check(`${what} picked, ${kind}: its ${n} edges`, f >= 0 && es.length === n, es.map((e: any) => e.mid));
    }
}

// ---- A body with a round side picked, Fillet or Chamfer on the line: its rims, not the round face's seam. (The seam
// was taken too, and the step said an edge it was built on is gone.)
{
  const s = appWith([...block("B", 40, 30, 20), ...(await import("./kit")).cylinder("C", 5, 10, 60, 0)]);
  await s.build();
  for (const kind of ["fillet", "chamfer"]) {
    s.app.setTool(null);
    await s.build();
    s.app.setSelection([{ kind: "body", body: "B" }, { kind: "body", body: "C" }]);
    s.act(kind).run();
    await s.settle();
    const es = s.tool?.feature?.edges ?? [];
    check(`a block and a cylinder picked, ${kind}: the block's 12 edges and the cylinder's 2 rims, the step made`, es.length === 14 && !s.app.result.errors.length, { n: es.length, errors: s.app.result.errors });
  }
}

// ---- A round face's seam picked: Fillet and Chamfer not offered (said why); with a rim picked too, only the rim is
// rounded. (They were offered, and the step said an edge it was built on is gone.)
{
  const s = appWith((await import("./kit")).cylinder("C", 5, 10, 60, 0));
  await s.build();
  const C = s.view.body("C");
  const seam = C.edges.findIndex((e: any) => !!e.seam);
  const rim = C.edges.findIndex((e: any) => e.type === "CIRCLE");
  s.app.setSelection([{ kind: "edge", body: "C", edge: seam }]);
  const f = s.act("fillet"), c = s.act("chamfer");
  check("a cylinder's seam picked: Fillet and Chamfer offered as not for it, with why", seam >= 0 && !!f?.disabled && !!c?.disabled && /seam/.test(f.why ?? ""), { f: f?.disabled, why: f?.why });
  s.app.setSelection([{ kind: "edge", body: "C", edge: seam }, { kind: "edge", body: "C", edge: rim }]);
  s.act("fillet").run();
  await s.settle();
  const es = s.tool?.feature?.edges ?? [];
  check("the seam and a rim picked, Fillet: the rim alone, the step made", es.length === 1 && !s.app.result.errors.length, { n: es.length, errors: s.app.result.errors });
}

// ---- Shapes of two sketches picked, Delete: each sketch loses the shape picked in it, in one undo step. (The first
// sketch lost the shapes with the other's numbers too, and the other kept its own.)
{
  const s = appWith([sketch("S1", XY(0), [rect("a", 0, 0, 10, 10), rect("a2", 15, 0, 25, 10)]), sketch("S2", XY(0), [rect("b", 30, 0, 40, 10), rect("b2", 45, 0, 55, 10)])]);
  await s.build();
  const at = (id: string, x: number) => arrangement(s.store.find<any>(id).entities).regions.findIndex((r: any) => r.outer.poly.some((p: number[]) => Math.abs(p[0] - x) < 1e-9));
  s.app.setSelection([{ kind: "profile", sketch: "S1", region: at("S1", 0) }, { kind: "profile", sketch: "S2", region: at("S2", 55) }]);
  s.act("delete").run();
  await s.settle();
  const ids = (id: string) => s.store.find<any>(id).entities.map((e: any) => e.id).join();
  const one = ids("S1") === "a2" && ids("S2") === "b";
  s.store.undo();
  await s.settle();
  check("a shape of each of two sketches picked, Delete: those two gone, the others kept, one undo brings both back", one && ids("S1") === "a,a2" && ids("S2") === "b,b2", { S1: ids("S1"), S2: ids("S2") });
}

done();
