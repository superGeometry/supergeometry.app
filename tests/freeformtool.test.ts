// Run: npx tsx tests/freeformtool.test.ts
// The Freeform tool itself on a stand-in app: the real project store and engine, a fixed flat (orthographic) camera
// whose screen points and pointer rays are worked out here, the bodies picked by a ray through their meshes, and a
// panel that keeps what the tool shows. Driven as a user does: taps and drags at screen points, the gimbal's arrows,
// the value box a drag leaves, the line's buttons and boxes, the tick.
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
const el = (): any => new Proxy({ style: {}, hidden: false, value: "", classList: { add() {}, remove() {}, toggle() {} }, append() {}, remove() {}, addEventListener() {}, querySelector: () => el(), offsetWidth: 60, offsetHeight: 20 } as any, { get: (t, k) => (k in t ? t[k] : any), set: (t, k, v) => ((t[k] = v), true) });
const g = globalThis as any;
const store0 = new Map<string, string>();
g.document = new Proxy({ body: el(), querySelector: () => null, querySelectorAll: () => [], activeElement: null, createElement: () => el(), getElementById: () => any, addEventListener() {}, removeEventListener() {} }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
g.window = new Proxy({ innerWidth: 1400, innerHeight: 900, devicePixelRatio: 1, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
g.innerWidth = 1400;
g.innerHeight = 900;
g.devicePixelRatio = 1;
g.localStorage = { getItem: (k: string) => store0.get(k) ?? null, setItem: (k: string, v: string) => store0.set(k, v), removeItem: (k: string) => store0.delete(k) };
if (!("navigator" in g) || !g.navigator?.userAgent) g.navigator = { userAgent: "node", maxTouchPoints: 0 };
g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
g.cancelAnimationFrame = () => {};
for (const k of ["MutationObserver", "ResizeObserver", "matchMedia", "HTMLElement", "HTMLInputElement", "getComputedStyle", "self", "location", "Image", "CanvasTexture"]) if (!(k in g)) g[k] = any;

const { check, done } = await import("./kit");
const { regenerate } = await import("../src/kernel/engine");
const { DocStore } = await import("../src/doc/store");
const { FreeformTool } = await import("../src/tools/freeform");
const { boxCage } = await import("../src/freeform/cage");
const { cageKey, editedStep } = await import("../src/doc/freeformEdits");
const T = await import("three");
const { LineMaterial } = await import("three/examples/jsm/lines/LineMaterial.js");

const SZ = 1000;
const J = (x: unknown) => JSON.stringify(x);

/** The app around the tool, the camera looking from `dir` at the origin, `span` mm across the screen. */
function makeApp(features: any[], dir0: number[] = [1, -1.3, 0.9], span = 200) {
  const store = new DocStore();
  store.doc = { ...store.doc, features: structuredClone(features) };
  let result: any = null;
  let tool: any = null;
  const dir = new T.Vector3(...dir0).normalize();
  const camera = new T.OrthographicCamera(-span / 2, span / 2, span / 2, -span / 2, 0.1, 1e5);
  camera.position.copy(dir.clone().multiplyScalar(2000));
  camera.up.set(0, 0, 1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const log = { panel: null as any, toasts: [] as string[], hidden: new Set<string>() };
  const toScreen = (v: any): [number, number] => {
    const w = new T.Vector3(...(Array.isArray(v) ? v : v.toArray())).project(camera);
    return [((w.x + 1) / 2) * SZ, ((1 - w.y) / 2) * SZ];
  };
  const caster = (x: number, y: number) => {
    const r = new T.Raycaster();
    r.setFromCamera(new T.Vector2((x / SZ) * 2 - 1, -(y / SZ) * 2 + 1), camera);
    return r;
  };
  const rayToPlane = (x: number, y: number, pl: any) => {
    const { origin: o, direction: d } = caster(x, y).ray;
    const n = pl.normal;
    const den = d.x * n[0] + d.y * n[1] + d.z * n[2];
    if (Math.abs(den) < 1e-9) return null;
    const t = ((pl.origin[0] - o.x) * n[0] + (pl.origin[1] - o.y) * n[1] + (pl.origin[2] - o.z) * n[2]) / den;
    return [o.x + d.x * t, o.y + d.y * t, o.z + d.z * t];
  };
  /** The shown bodies' faces under a screen point (a ray through their meshes). */
  const pick = (x: number, y: number) => {
    const meshes = (result?.bodies ?? [])
      .filter((b: any) => !log.hidden.has(b.id))
      .map((b: any) => {
        const geo = new T.BufferGeometry();
        geo.setAttribute("position", new T.BufferAttribute(b.positions, 3));
        geo.setIndex(new T.BufferAttribute(b.indices, 1));
        const m = new T.Mesh(geo, new T.MeshBasicMaterial({ side: T.DoubleSide }));
        m.userData.body = b;
        return m;
      });
    const h = caster(x, y).intersectObjects(meshes, false)[0];
    if (!h) return null;
    const b = h.object.userData.body;
    const k = h.faceIndex! * 3;
    return { kind: "face", body: b.id, face: b.faceGroups.find((q: any) => k >= q.start && k < q.start + q.count)?.face ?? 0, point: h.point.toArray() };
  };
  const view: any = new Proxy(
    {
      width: SZ,
      height: SZ,
      canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: SZ, height: SZ }), style: {} },
      cam: { camera, worldPerPixel: () => span / SZ, viewDir: () => dir.clone().negate(), fit() {} },
      overlay: { add() {}, remove() {} },
      frameHooks: new Set(),
      helpers: new Set(),
      lineMaterial: () => new LineMaterial({ color: 0xffffff, linewidth: 2 }),
      releaseLineMaterial() {},
      get bodyList() { return result?.bodies ?? []; },
      body: (id: string) => result?.bodies.find((b: any) => b.id === id),
      construction: { planes: [], axes: [] },
      pick,
      pointerRay: (x: number, y: number) => { const r = caster(x, y).ray; return { o: r.origin.toArray(), d: r.direction.toArray() }; },
      rayToPlane,
      toScreen,
      coveredInsets: () => ({ left: 0, right: 0, top: 0, bottom: 0 }),
      setOriginPlanesVisible() {},
      setHidden: (s: Set<string>) => (log.hidden = new Set(s)),
      requestRender() {},
    },
    { get: (t, k) => (k in t ? (t as any)[k] : any) },
  );
  const ui: any = new Proxy({ showPanel: (p: any) => (log.panel = p), setHint() {}, toast: (s: string) => log.toasts.push(s), setTools() {}, setBottom() {}, setLabel() {}, variableFactory: undefined }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
  let pending: Promise<any> = Promise.resolve();
  const app: any = new Proxy(
    {
      store,
      view,
      ui,
      get result() { return result; },
      selection: [],
      setSelection() {},
      setHover() {},
      refreshUndo() {},
      setTool(t: any) {
        const was = tool;
        tool = null;
        was?.exit();
        tool = t;
        t?.enter();
      },
      preview: (fs: any[]) => regenerate(structuredClone(fs)),
    },
    { get: (t, k) => (k in t ? (t as any)[k] : () => undefined) },
  );
  store.onChange(() => {
    const fs = store.doc.features;
    pending = pending.then(async () => (fs === store.doc.features ? (result = await regenerate(structuredClone(fs as any[]))) : null));
  });
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await pending;
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  const build = async () => (result = await regenerate(structuredClone(store.doc.features as any[])));
  const items = () => (log.panel?.items ?? []) as any[];
  const has = (label: string) => items().some((i) => i.label === label || i.menu === label);
  const P = (x: number, y: number) => ({ x, y, type: "mouse", shift: false, tol: 8 });
  /** A tap: hover, press, let go where it was. */
  const click = (x: number, y: number) => {
    tool.hover?.(P(x, y));
    if (tool.down?.(P(x, y))) tool.up?.(P(x, y));
    else tool.tap?.(P(x, y), 1);
  };
  /** Press, move in steps, let go. */
  const drag = (x0: number, y0: number, x1: number, y1: number) => {
    tool.hover?.(P(x0, y0));
    const captured = tool.down?.(P(x0, y0)) || tool.dragStart?.(P(x0, y0));
    if (!captured) throw new Error("the press took nothing");
    for (let i = 1; i <= 5; i++) tool.drag(P(x0 + ((x1 - x0) * i) / 5, y0 + ((y1 - y0) * i) / 5));
    tool.up(P(x1, y1));
  };
  /** A value typed into the box the drag left, a variable's name (`text`) or a number, and Enter. */
  const typeBox = (v: number, text = String(v)) => {
    const t = tool.typing.boxTarget;
    if (!t) throw new Error("no value box");
    t.apply(v, text);
    tool.typing.hideBox();
    t.commit();
  };
  return { app, store, log, settle, build, items, has, click, drag, typeBox, toScreen, camera, get tool() { return tool; }, open: (t: any) => app.setTool(t), get result() { return result; } };
}

type App = ReturnType<typeof makeApp>;
const mid = (c: any, ids: number[]) => [0, 1, 2].map((k) => ids.reduce((s, i) => s + c.verts[i][k], 0) / ids.length);
/** The cage face turned most towards the eye. */
function frontFace(A: App): number {
  const c = A.tool.cage;
  const d = A.camera.getWorldDirection(new T.Vector3());
  let best = -1, bd = -Infinity;
  c.faces.forEach((f: number[], i: number) => {
    const V = f.map((k) => new T.Vector3(...c.verts[k]));
    const n = V[2].clone().sub(V[0]).cross(V[3].clone().sub(V[1])).normalize();
    if (-n.dot(d) > bd) ((bd = -n.dot(d)), (best = i));
  });
  return best;
}
const tapPoint = (A: App, i: number) => A.click(...A.toScreen(A.tool.cage.verts[i]));
/** Where on the screen the gimbal takes this part. */
function gimbalSpot(A: App, want: { kind: string; i?: number }): [number, number] {
  const gm = A.tool.gimbal;
  const c = A.toScreen(gm.origin);
  for (let r = 4; r < 140; r += 3)
    for (let a = 0; a < 360; a += 4) {
      const x = c[0] + r * Math.cos((a * Math.PI) / 180), y = c[1] + r * Math.sin((a * Math.PI) / 180);
      const h = gm.hit({ x, y, tol: 8 });
      if (h && h.kind === want.kind && (want.i === undefined || h.i === want.i)) return [x, y];
    }
  throw new Error("no gimbal part " + J(want));
}
/** The gimbal's arrow `i` dragged `px` pixels along itself on the screen. */
function pullArrow(A: App, i: number, px: number) {
  const gm = A.tool.gimbal;
  const a = A.toScreen(gm.origin), b = A.toScreen(gm.origin.map((x: number, k: number) => x + A.tool.axes[i][k] * 10));
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const s = gimbalSpot(A, { kind: "axis", i });
  A.drag(s[0], s[1], s[0] + ((b[0] - a[0]) / l) * px, s[1] + ((b[1] - a[1]) / l) * px);
}

// ------------------------------------------------------------------ a variable typed on a mirrored shape

{
  // A freeform box, then (in some projects) a Mirror step that flips it in place. Edit Freeform, a top point pulled up,
  // "lift" typed in the value box, the tick: the points follow the variable, as on a shape that is not mirrored.
  for (const mirrored of [false, true]) {
    const feats: any[] = [{ id: "F", name: "F", type: "freeform", cage: boxCage([30, 30, 30], 2) }];
    if (mirrored) feats.push({ id: "M", name: "M", type: "transform", bodies: ["F"], op: { kind: "mirror", plane: { origin: [30, 0, 0], xDir: [0, 1, 0], normal: [1, 0, 0] } } });
    const A = makeApp(feats);
    A.store.doc = { ...A.store.doc, variables: [{ name: "lift", expr: "6" }] } as any;
    await A.build();
    A.open(new FreeformTool(A.app, { feature: editedStep(A.store.features, "F") as any }));
    tapPoint(A, A.tool.cage.faces[frontFace(A)][0]);
    pullArrow(A, 2, 30);
    A.typeBox(6, "lift");
    A.log.panel.onDone();
    await A.settle();
    const e: any = A.store.features.at(-1);
    const saved = e.patch?.cage;
    check(
      `${mirrored ? "mirrored by a later step" : "not mirrored"}: the edit keeps the point's move by "lift", its line in the list keyed to the cage kept (to type again from History)`,
      e.type === "freeformEdit" && e.patch.follow?.length === 1 && e.exprs?.["patch.follow.0.distance"] === "lift" && e.patch.follow[0].key === cageKey(saved) && e.log?.[0]?.key === cageKey(saved) && !A.result.errors.length,
      { follow: e.patch?.follow, exprs: e.exprs, log: e.log, errors: A.result.errors },
    );
  }
}

// ------------------------------------------------------------------ Thickness, Direction, Round edge and Symmetry in Undo

{
  // A surface: its Thickness typed (3, then 4: one step), Direction Down, Round edge off, a mirror across its middle.
  // Undo takes them back one by one, Redo brings them again.
  const { planeCage } = await import("../src/freeform/cage");
  const A = makeApp([{ id: "F1", name: "F1", type: "freeform", cage: planeCage([30, 30], 2, [-30, 0, 0]), surface: true }], [0.2, -0.3, 1]);
  await A.build();
  A.open(new FreeformTool(A.app, { feature: A.store.find("F1") as any }));
  const t: any = A.tool;
  const item = (label: string) => A.items().find((i) => i.label === label);
  const state = () => J([t.thickness, t.thickSide, t.thickRound, t.syms.length]);
  const states = [state()];
  item("Thickness").onInput(3);
  item("Thickness").onInput(4);
  states.push(state());
  item("Direction").onChange("down");
  states.push(state());
  item("Round edge").onChange(false);
  states.push(state());
  t.setSymmetry([-30, 0, 0], [1, 0, 0]);
  states.push(state());
  const undone: string[] = [];
  for (let k = 0; k < 4; k++) undone.push((t.undo(), state()));
  const redone: string[] = [];
  for (let k = 0; k < 4; k++) redone.push((t.redo(), state()));
  const want = [states[3], states[2], states[1], states[0]];
  check("Edit Freeform: Thickness (typed twice), Direction, Round edge and a mirror, each one Undo step, Redo brings them back", J(undone) === J(want) && J(redone) === J(states.slice(1)) && states[4] === J([4, "down", false, 1]), { states, undone, redone });
  // A Thickness typed, the shape then changed, that change undone, and another Thickness typed: a step of its own -
  // Redo has nothing to bring back, and Undo goes to the first Thickness. (It was taken for the same typing: Redo
  // brought the undone change back over it with the first Thickness, the one just typed lost.)
  for (let k = 0; k < 4; k++) t.undo();
  item("Thickness").onInput(3);
  t.remember();
  t.undo();
  item("Thickness").onInput(5);
  const redid = t.redo();
  const now = t.thickness;
  t.undo();
  check("Edit Freeform: a Thickness typed after an Undo is a new step: Redo brings nothing back, Undo goes to the one before", !redid && now === 5 && t.thickness === 3, { redid, now, after: t.thickness });
}

// ------------------------------------------------------------------ taking in a shape with a thickness, then Undo

{
  // Two surfaces side by side, the second 2 thick. Edit the first, tap the second (taken in: its thickness comes too),
  // Undo (taken out again), the tick: the first is as it was - no thickness, no step.
  const { planeCage } = await import("../src/freeform/cage");
  const feats = [
    { id: "F1", name: "F1", type: "freeform", cage: planeCage([30, 30], 2, [-30, 0, 0]), surface: true },
    { id: "F2", name: "F2", type: "freeform", cage: planeCage([30, 30], 2, [30, 0, 0]), surface: true, thickness: 2, thickSide: "up", thickRound: false },
  ];
  const A = makeApp(feats, [0.2, -0.3, 1]);
  await A.build();
  const doc0 = J(A.store.doc);
  A.open(new FreeformTool(A.app, { feature: A.store.find("F1") as any }));
  const t: any = A.tool;
  A.click(...A.toScreen([30, 0, 1]));
  const tookIn = t.taken.length === 1 && t.thickness === 2;
  t.undo();
  const out = t.taken.length === 0 && t.thickness === 0;
  t.redo();
  const back = t.taken.length === 1 && t.thickness === 2;
  t.undo();
  A.log.panel.onDone();
  await A.settle();
  check("a thick surface taken in, Undo: taken out with its thickness, Redo brings both, and the tick then changes nothing", tookIn && out && back && J(A.store.doc) === doc0, { tookIn, out, back, features: A.store.features.map((f: any) => [f.id, f.type, f.thickness]) });
}

// ------------------------------------------------------------------ a shape another step uses can't be taken in

{
  // The second box has a moved copy (another step uses it). Tapped while the first is edited: refused, and the last
  // word is why - with a face of the first picked, that stays picked.
  const feats = [
    { id: "F1", name: "F1", type: "freeform", cage: boxCage([20, 20, 20], 2, [-25, 0, 0]) },
    { id: "F2", name: "F2", type: "freeform", cage: boxCage([20, 20, 20], 2, [25, 0, 0]) },
    { id: "C", name: "Copy", type: "transform", bodies: ["F2"], copy: true, op: { kind: "move", translate: [0, 40, 0] } },
  ];
  const A = makeApp(feats, [0.3, -1, 0.6], 120);
  await A.build();
  A.open(new FreeformTool(A.app, { feature: A.store.find("F1") as any }));
  const t: any = A.tool;
  for (const picked of [false, true]) {
    if (picked) A.click(...A.toScreen(mid(t.cage, t.cage.faces[frontFace(A)])));
    const had = J(t.picks);
    A.click(...A.toScreen([22, -10, 8]));
    check(`F2 tapped${picked ? " with a face picked" : ""}: not taken in, the toast says Copy uses it${picked ? ", the face still picked" : ""}`, !t.taken.length && /F2 is used by Copy/.test(A.log.toasts.at(-1) ?? "") && J(t.picks) === had && (!picked || t.picks.length === 1), { toasts: A.log.toasts.slice(-2), picks: t.picks });
  }
}

// ------------------------------------------------------------------ a tap on what is picked, where the gimbal's dot is

{
  // A new box, kept (the first tick). A point, an edge, a face picked by a tap, then tapped again right there - where
  // the gimbal's middle dot sits: the point and the edge are let go, the face gives the face behind it, a third tap
  // lets go. The dot dragged off onto another cage point still puts the gimbal there.
  const A = makeApp([], undefined, 100);
  A.open(new FreeformTool(A.app, { primitive: "box" }));
  A.log.panel.onDone();
  const t: any = A.tool;
  const f = frontFace(A);
  const [a, b] = t.cage.faces[f];
  const spots: [string, () => [number, number]][] = [
    ["a point", () => A.toScreen(t.cage.verts[a])],
    ["an edge", () => A.toScreen(mid(t.cage, [a, b]))],
  ];
  for (const [what, at] of spots) {
    A.click(...at());
    const one = t.picks.length === 1;
    A.click(...at());
    check(`${what} tapped again where it is (the gimbal's dot): let go`, one && t.picks.length === 0, t.picks);
  }
  const fc = () => A.toScreen(mid(t.cage, t.cage.faces[f]));
  A.click(...fc());
  const first = J(t.picks);
  A.click(...fc());
  const behind = J(t.picks);
  A.click(...fc());
  check("a face tapped again in its middle: the face behind it, then let go", first === J([{ kind: "face", f }]) && behind !== first && t.picks.length === 0, { first, behind, now: t.picks });
  // A finger's tap on the dot that rolls 7 px as it lands (a tap to the rest of the app, up to 10): lets go, as a
  // mouse's tap does. It was taken for a drag of the dot, and the point stayed picked.
  {
    A.click(...A.toScreen(t.cage.verts[a]));
    const one = t.picks.length === 1;
    const [x, y] = A.toScreen(t.gimbal.origin);
    const F = (x: number, y: number) => ({ x, y, type: "touch", shift: false, tol: 20 });
    const took = t.down(F(x, y));
    t.drag(F(x + 5, y + 5));
    t.up(F(x + 5, y + 5));
    check("a finger's tap on the dot rolling 7 px: the point is let go", one && took && t.picks.length === 0, t.picks);
  }
  A.click(...A.toScreen(t.cage.verts[a]));
  const dot = A.toScreen(t.gimbal.origin);
  const to = A.toScreen(t.cage.verts[b]);
  A.drag(dot[0], dot[1], to[0], to[1]);
  check("the dot dragged onto another point: the gimbal stands there, the points stay", J(t.gimbal.origin.map((x: number) => +x.toFixed(6))) === J(t.cage.verts[b].map((x: number) => +x.toFixed(6))) && J(t.picks) === J([{ kind: "vert", i: a }]), { gimbal: t.gimbal.origin, b: t.cage.verts[b] });
}

// ------------------------------------------------------------------ a new ring sized by its boxes

{
  // A new Ring, 40 across and 12 thick as it comes. Its diameter typed down under twice the thickness, or its
  // thickness typed past half the diameter: still a ring (its tube at most half the diameter), and the two ticks keep
  // it - it went through itself, shown red, and Done refused it.
  const { selfCrossings } = await import("../src/freeform/cage");
  for (const [what, d, th] of [["diameter 20", 20, null], ["diameter 10", 10, null], ["thickness 30", null, 30]] as const) {
    const A = makeApp([]);
    A.open(new FreeformTool(A.app, { primitive: "torus" }));
    const t: any = A.tool;
    const box = (label: string) => A.items().find((i) => i.label === label);
    if (d !== null) box("Diameter").onInput(d);
    if (th !== null) box("Thickness").onInput(th);
    const size = [...t.live.size];
    const crossing = selfCrossings(t.cage, 2, 1).length;
    A.log.panel.onDone();
    A.log.panel.onDone();
    await A.settle();
    const f: any = A.store.features[0];
    check(`a new ring, ${what}: its tube at most half across, kept, built`, size[2] <= size[0] / 2 + 1e-9 && !crossing && f?.type === "freeform" && !A.result?.errors.length && A.result?.bodies.length === 1, { size, crossing, toasts: A.log.toasts, errors: A.result?.errors });
  }
}

// ------------------------------------------------------------------ a step's sliders after it is kept

{
  // A face pulled out (Length, Bend, Taper on the line) or inset, Escape (the face let go, the sliders still there),
  // then a tap on empty space keeps the step: the line is the plain one again - no sliders left that do nothing.
  const A = makeApp([], undefined, 150);
  A.open(new FreeformTool(A.app, { primitive: "box" }));
  A.log.panel.onDone();
  const t: any = A.tool;
  for (const [button, slider] of [["Extrude face", "Length"], ["Inset", "Inset"]]) {
    A.click(...A.toScreen(mid(t.cage, t.cage.faces[frontFace(A)])));
    A.items().find((i) => i.label === button).onClick();
    t.key({ key: "Escape", preventDefault() {} });
    const before = A.has(slider);
    A.click(5, 5);
    check(`${button}, Escape, a tap on empty space: the step kept, its ${slider} gone from the line`, before && !t.live && !A.has(slider) && A.has("Add"), A.items().map((i) => i.label ?? i.menu));
  }
}

// ------------------------------------------------------------------ Move, Turn or Scale chosen after a drag

{
  // An edge pulled up by the arrow (its value box left by it), then Scale chosen on the line: the move's box goes. The
  // tick keeps the move, and its line in History, opened again, is that move (its value, no Scale) - it was a scale
  // by 1 when the old box was typed into after the switch.
  const A = makeApp([{ id: "F", name: "F", type: "freeform", cage: boxCage([30, 30, 30], 2) }]);
  await A.build();
  A.open(new FreeformTool(A.app, { feature: A.store.find("F") as any, keep: { inPlace: true } }));
  const t: any = A.tool;
  const f = t.cage.faces[frontFace(A)];
  A.click(...A.toScreen(mid(t.cage, [f[0], f[1]])));
  pullArrow(A, 2, 30);
  const boxed = !!t.typing.boxTarget;
  A.items().find((i) => i.type === "choice" && !i.label && !i.menu).onChange("scaleU");
  const gone = !t.typing.boxTarget;
  // (Still there: typed into, as a user would.)
  if (!gone) A.typeBox(9);
  A.log.panel.onDone();
  await A.settle();
  const line: any = (A.store.find("F") as any).log?.[0];
  A.open(new FreeformTool(A.app, { feature: A.store.find("F") as any, keep: { inPlace: true, at: 0 } }));
  check("Scale chosen after a move: the move's value box goes, its line stays a move, opened again as one", boxed && gone && line?.g?.kind === "move" && line?.d === line?.g?.d?.[2] && !A.has("Scale") && /mm$/.test(A.tool.boxText), { boxed, gone, line, box: A.tool.boxText });
}

// ------------------------------------------------------------------ Escape while a new shape is put in place

{
  // A new box over a body: it starts whole and picked, to be put in place. Escape lets go of it and it is there to
  // shape (as a tap does): the line has its tools. It stayed in placing with only Select on the line. Escape again
  // with nothing picked closes, nothing made.
  const A = makeApp([{ id: "F", name: "F", type: "freeform", cage: boxCage([30, 30, 30], 2) }]);
  await A.build();
  A.open(new FreeformTool(A.app, { primitive: "box" }));
  const t: any = A.tool;
  const placing = t.placing;
  t.key({ key: "Escape", preventDefault() {} });
  check("a new shape being put in place, Escape: let go, ready to shape, the line's tools there", placing && !t.placing && !t.picks.length && A.has("Add"), { placing, now: t.placing, items: A.items().map((i: any) => i.label ?? i.menu) });
  t.key({ key: "Escape", preventDefault() {} });
  check("... Escape again: closed, nothing made", !A.tool && A.store.features.length === 1, A.store.features.length);
}

// ------------------------------------------------------------------ Ctrl+A

{
  // Ctrl+A picks every point of the cage. The app takes Ctrl+A before a tool's own keys and asks the tool to pick all:
  // Edit Freeform had nothing for that, and Ctrl+A picked nothing.
  const A = makeApp([{ id: "F1", name: "F1", type: "freeform", cage: boxCage([20, 20, 20], 2) }], [0.3, -1, 0.6], 120);
  await A.build();
  A.open(new FreeformTool(A.app, { feature: A.store.find("F1") as any }));
  const t: any = A.tool;
  t.selectAll?.();
  check("Ctrl+A in Edit Freeform: every point of the cage picked", t.picks.length === t.cage.verts.length && t.picks.every((p: any) => p.kind === "vert"), t.picks.length);
  A.escape?.();
}

// ------------------------------------------------------------------ a second finger on a gimbal drag

{
  // A finger on the gimbal (pressed only, or moved 20 px) when a second finger comes down to turn the view: the view
  // router breaks the drag off. Nothing is picked or let go, the points stay, no step is left to undo.
  for (const part of [{ kind: "center" }, { kind: "plane", i: 2 }]) {
    for (const px of [0, 20]) {
      const A = makeApp([{ id: "F", name: "F", type: "freeform", cage: boxCage([30, 30, 30], 2) }]);
      await A.build();
      A.open(new FreeformTool(A.app, { feature: editedStep(A.store.features, "F") as any }));
      const t: any = A.tool;
      tapPoint(A, t.cage.faces[frontFace(A)][0]);
      const picks0 = J(t.picks), verts0 = J(t.cage.verts), past0 = t.past.length;
      const s = gimbalSpot(A, part);
      const P = (x: number, y: number) => ({ x, y, type: "touch", shift: false, tol: 10 });
      const cap = t.down(P(...s));
      for (let k = 1; k <= 4 && px; k++) t.drag(P(s[0], s[1] - (px * k) / 4));
      // (As the router does: breakOff where the tool has it, else the drag let go.)
      if (t.breakOff) t.breakOff();
      else t.up(P(s[0], s[1] - px));
      check(`Edit Freeform, gimbal ${part.kind} pressed${px ? " and moved" : ""}, a second finger: picks and points as they were, no step`, cap && J(t.picks) === picks0 && J(t.cage.verts) === verts0 && t.past.length === past0 && !t.dragging && !t.pivotDrag, { cap, picks: J(t.picks) === picks0, verts: J(t.cage.verts) === verts0, steps: t.past.length - past0 });
    }
  }
}

done();
