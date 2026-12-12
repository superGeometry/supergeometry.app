// Run: npx tsx tests/dragvalues.test.ts
// What a drag of a tool's handle makes, held to figures worked out by hand: a stand-in app (the real project store,
// previews built by the engine) seen through the app's own camera, so a pointer move of so many pixels is a known
// length in the model.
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
const any: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : any), apply: () => any, construct: () => any, set: () => true });
for (const k of ["document", "window", "localStorage", "navigator", "matchMedia", "requestAnimationFrame", "HTMLElement", "getComputedStyle", "self", "location"]) if (!(k in globalThis)) (globalThis as any)[k] = any;
(globalThis as any).innerWidth ??= 1000;
(globalThis as any).innerHeight ??= 800;
(globalThis as any).MutationObserver ??= class { observe() {} disconnect() {} };

const { check, done, extrude, rect, sketch, XY } = await import("./kit");
const { regenerate } = await import("../src/kernel/engine");
const { DocStore } = await import("../src/doc/store");
const { CameraController } = await import("../src/view/camera");
const { ExtrudeOp, EdgeOp, PlaneOp } = await import("../src/tools/ops");
const { setUnits } = await import("../src/units");
const { Raycaster, Vector2, Vector3 } = await import("three");

const WIDTH = 1000;
const HEIGHT = 800;

/** The app's camera looking from (azimuth, elevation) in degrees at `target`, `dist` away. */
function camera(az: number, el: number, dist: number, target: number[], ortho = false) {
  const c = new CameraController(WIDTH / HEIGHT);
  c.animate = false;
  c.target.set(target[0], target[1], target[2]);
  c.distance = dist;
  c.azimuth = (az * Math.PI) / 180;
  c.elevation = (el * Math.PI) / 180;
  c.setOrtho(ortho);
  return c;
}

const ptr = (x: number, y: number, shift = false) => ({ x, y, type: "mouse" as const, shift, add: false, tol: 6 });

function appWith(features: any[], cam: InstanceType<typeof CameraController>) {
  const store = new DocStore();
  store.doc = { ...store.doc, features: structuredClone(features) };
  let result: any = null;
  let tool: any = null;
  const log = { label: null as string | null };
  const keep = (r: any) => ((result = r), r);
  const ray = new Raycaster();
  const setRay = (x: number, y: number) => ray.setFromCamera(new Vector2((x / WIDTH) * 2 - 1, -(y / HEIGHT) * 2 + 1), cam.camera);
  const own: any = {
    cam, width: WIDTH, height: HEIGHT,
    get bodyList() { return result?.bodies ?? []; },
    body: (id: string) => result?.bodies.find((b: any) => b.id === id),
    pick: () => null,
    facesAt: () => [],
    setOriginPlanesVisible() {},
    toScreen(v: any) {
      const p = Array.isArray(v) ? new Vector3(...v) : v.clone();
      p.project(cam.camera);
      if (p.z > 1 || p.z < -1) return null;
      return [((p.x + 1) / 2) * WIDTH, ((1 - p.y) / 2) * HEIGHT];
    },
    pointerRay(x: number, y: number) {
      setRay(x, y);
      return { o: ray.ray.origin.toArray(), d: ray.ray.direction.clone().normalize().toArray() };
    },
    rayToPlane(x: number, y: number, plane: { origin: number[]; normal: number[] }) {
      setRay(x, y);
      const n = new Vector3(...plane.normal);
      const den = n.dot(ray.ray.direction);
      if (Math.abs(den) < 1e-9) return null;
      const t = new Vector3(...plane.origin).sub(ray.ray.origin).dot(n) / den;
      return ray.ray.origin.clone().addScaledVector(ray.ray.direction, t).toArray();
    },
  };
  const view: any = new Proxy(own, { get: (t, k) => (k in t ? (t as any)[k] : any) });
  const ui: any = new Proxy({ showPanel() {}, toast() {}, setLabel: (_x: number, _y: number, s: string | null) => (log.label = s) }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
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
  /** Pressed at `a`, moved through the points, let go at the last; what the pointer's label said before letting go. */
  const drag = (t: any, a: number[], ...pts: number[][]) => {
    t.down(ptr(a[0], a[1]));
    for (const q of pts) t.drag(ptr(q[0], q[1]));
    const label = log.label;
    const last = pts[pts.length - 1] ?? a;
    t.up(ptr(last[0], last[1]));
    return label;
  };
  return { app, store, settle, drag, build: () => regenerate(structuredClone(store.doc.features)).then(keep), open: (t: any) => app.setTool(t) };
}

// A 20 x 20 square on the ground pulled up 10. Seen from the front, 300 away: 2 x 300 x tan 20 / 800 = 0.27296 mm a
// pixel, so the arrow dragged 100 pixels up is 27.3 mm more: 37 in whole mm. Seen flat from 45 degrees up, the
// upright arrow is foreshortened by cos 45: 100 pixels are 38.6 mm, 49.
const S = sketch("S", XY(0), [rect("r", 0, 0, 20, 20)]);
async function extrudeDrag(d: number, cam: InstanceType<typeof CameraController>, dy: number, back = false) {
  const s = appWith([S, extrude("E", S, d, "new")], cam);
  await s.build();
  const t: any = new ExtrudeOp(s.app, (s.store.find<any>("E") as any).source, s.store.find<any>("E"));
  s.open(t);
  await s.settle();
  const h = t.handle.grabPoint();
  const label = s.drag(t, h, [h[0], h[1] - dy], ...(back ? [[h[0], h[1]]] : []));
  s.app.setTool(null);
  return { d: t.feature.distance, label };
}
{
  const front = await extrudeDrag(10, camera(-90, 0, 300, [10, 10, 10]), 100);
  check("an extrude of 10 seen from the front, its arrow dragged 100 px up: 37, as its label says", front.d === 37 && /^37 mm/.test(front.label ?? ""), front);
  const slant = await extrudeDrag(10, camera(-90, 45, 300, [10, 10, 10], true), 100);
  check("the same seen flat from 45 degrees up: 49", slant.d === 49, slant);
  const end = await extrudeDrag(10, camera(-90, 89.9, 300, [10, 10, 10]), 100);
  check("the same seen from straight above (the arrow points at the eye): it grows by the finger's way up, 37", end.d === 37, end);
  setUnits("in");
  const inch = await extrudeDrag(10, camera(-90, 0, 300, [10, 10, 10]), 100);
  setUnits("mm");
  check("in an inch project: 1.45 in (37.3 mm in steps of 0.05 in)", Math.abs(inch.d / 25.4 - 1.45) < 1e-9, inch);
}

// ---- A value pressed and dragged, then let go where it began, is as it was (a typed 12.3 became 12).
{
  const back = await extrudeDrag(12.3, camera(-90, 0, 300, [10, 10, 10]), 30, true);
  check("an extrude of 12.3, its arrow dragged up and back to where it was: still 12.3", back.d === 12.3, back);
  const away = await extrudeDrag(12.3, camera(-90, 0, 300, [10, 10, 10]), 30);
  check("dragged 30 px up and let go there: on a whole mm, 20", away.d === 20, away);
}
{
  const B = sketch("B", XY(0), [rect("r", 0, 0, 40, 30)]);
  const E = extrude("E", B, 20, "new");
  const s0 = appWith([B, E], camera(-90, 0, 300, [20, 15, 10]));
  const b = (await s0.build()).bodies[0];
  const ei = b.edges.findIndex((e: any) => Math.abs(e.mid[2] - 20) < 1e-6 && Math.abs(e.mid[1]) < 1e-6);
  const e = b.edges[ei];
  const F = { id: "F", name: "Fillet 01", type: "fillet", edges: [{ body: E.id, mid: e.mid, dir: e.dir, length: e.length }], radius: 2.3 };
  const s = appWith([B, E, F], camera(-90, 20, 300, [20, 15, 10]));
  await s.build();
  const t: any = new EdgeOp(s.app, "fillet", F.edges as any, s.store.find<any>("F"));
  s.open(t);
  await s.settle();
  const h = t.handle.grabPoint();
  s.drag(t, h, [h[0] + 20, h[1] - 20], [h[0], h[1]]);
  check("a round of 2.3, its dot dragged off and back: still 2.3", t.feature.radius === 2.3 && t.feature.type === "fillet", t.feature);
  s.app.setTool(null);
}
{
  const P = { id: "P", name: "Plane 01", type: "plane", plane: XY(0), offset: 7.7 };
  const s = appWith([P], camera(-90, 0, 300, [0, 0, 0]));
  await s.build();
  const t: any = new PlaneOp(s.app, XY(0), undefined, s.store.find<any>("P"));
  s.open(t);
  await s.settle();
  const h = t.handle.grabPoint();
  s.drag(t, h, [h[0], h[1] - 40], [h[0], h[1]]);
  check("a plane 7.7 up, its arrow dragged and back: still 7.7", t.feature.offset === 7.7, t.feature);
  s.app.setTool(null);
}

// ---- A drag broken off (a second finger came down to pinch, or the system took the touch): the value goes back to
// what it was when the press began. (The half-dragged value stayed in the tool, and Done kept it.)
{
  const s = appWith([S, extrude("E", S, 12.3, "new")], camera(-90, 0, 300, [10, 10, 10]));
  await s.build();
  const t: any = new ExtrudeOp(s.app, (s.store.find<any>("E") as any).source, s.store.find<any>("E"));
  s.open(t);
  await s.settle();
  // (As the view's pointer code does: the tool's break-off if it has one, else a let-go.)
  const breakOff = (p: any) => (t.breakOff ? t.breakOff() : t.up(p));
  let h = t.handle.grabPoint();
  t.onDown?.({ isPrimary: true });
  t.down(ptr(h[0], h[1]));
  t.drag(ptr(h[0], h[1] - 30));
  breakOff(ptr(h[0], h[1] - 30));
  check("an extrude of 12.3 dragged 30 px up, a second finger comes down: back to 12.3", t.feature.distance === 12.3 && !t.dragging, t.feature.distance);
  s.drag(t, h, [h[0], h[1] - 30]);
  check("dragged again and let go: 20", t.feature.distance === 20, t.feature.distance);
  h = t.handle.grabPoint();
  t.onDown?.({ isPrimary: true });
  t.down(ptr(h[0], h[1]));
  t.drag(ptr(h[0], h[1] - 30));
  t.onDown?.({ isPrimary: false });
  t.drag(ptr(h[0], h[1] - 60));
  breakOff(ptr(h[0], h[1] - 60));
  check("then dragged on and the second finger's touch taken by the system: back to 20, not the 12.3 of the start", t.feature.distance === 20, t.feature.distance);
  // Dragged with the pen (or the mouse), and Undo tapped with a finger meanwhile: the finger is the first touch, but
  // not where the drag began. (The drag was taken back to where it was when the finger came down: kept.)
  for (const by of ["pen", "mouse"]) {
    h = t.handle.grabPoint();
    t.onDown?.({ isPrimary: true, pointerType: by });
    t.down(ptr(h[0], h[1]));
    t.drag(ptr(h[0], h[1] - 30));
    t.onDown?.({ isPrimary: true, pointerType: "touch" });
    t.onUp?.({ isPrimary: true, pointerType: "touch" });
    breakOff(ptr(h[0], h[1] - 30));
    check(`dragged with the ${by}, Undo tapped with a finger: back to 20`, t.feature.distance === 20 && !t.dragging, t.feature.distance);
  }
  s.app.setTool(null);
}
{
  const P = { id: "P", name: "Plane 01", type: "plane", plane: XY(0), offset: 7.7 };
  const s = appWith([P], camera(-90, 0, 300, [0, 0, 0]));
  await s.build();
  const t: any = new PlaneOp(s.app, XY(0), undefined, s.store.find<any>("P"));
  s.open(t);
  await s.settle();
  // (Opened by the press itself, as a drag on a picked plane's arrow opens it: no press seen by the tool.)
  const h = t.handle.grabPoint();
  t.down(ptr(h[0], h[1]));
  t.drag(ptr(h[0], h[1] - 40));
  if (t.breakOff) t.breakOff();
  else t.up(ptr(h[0], h[1] - 40));
  check("a plane 7.7 up opened by the drag itself, the drag broken off: 7.7", t.feature.offset === 7.7, t.feature.offset);
  s.app.setTool(null);
}

// ---- A hole's dot taken a little off its middle moves by as much as the finger (it jumped to the finger), and let
// go where it was taken leaves the hole where it was typed (12.3 from an edge came out at 15). Seen from above, 200
// away: 0.182 mm a pixel, a step of 1.
{
  const { HoleOp } = await import("../src/tools/holeOp");
  const B = sketch("B", XY(0), [rect("r", 0, 0, 40, 40)]);
  const E = extrude("E", B, 20, "new");
  const top = (await appWith([B, E], camera(-90, 89.9, 200, [20, 20, 20])).build()).bodies[0].faces.find((f: any) => f.normal[2] > 0.99);
  const face = { body: "E", center: top.center, normal: top.normal, area: top.area };
  const hole = async (moves: number[]) => {
    const s = appWith([B, E], camera(-90, 89.9, 200, [20, 20, 20]));
    await s.build();
    const h: any = new HoleOp(s.app, face as any, top.center, 12);
    s.open(h);
    await s.settle();
    h.place([12.3, 7.7, 20], 0, 0);
    h.moved();
    const g = h.handle.grabPoint();
    s.drag(h, [g[0] + 15, g[1]], ...moves.map((dx) => [g[0] + 15 + dx, g[1]]));
    s.app.setTool(null);
    return h.feature.at;
  };
  const back = await hole([25, 0]);
  check("a hole 12.3 and 7.7 from two edges, its dot pressed beside the middle, dragged and back: where it was", Math.abs(back[0] - 12.3) < 1e-9 && Math.abs(back[1] - 7.7) < 1e-9, back);
  const moved = await hole([25]);
  check("dragged 25 px right: 4.55 mm further, 16.85 from the edge, 17 in whole mm (not 20, under the finger)", Math.abs(moved[0] - 17) < 1e-9, moved);
}

// ---- The top of a 12.7 plate pushed, measured as the Total thickness: the total shown lands on whole mm (it said
// 26.7, 27.7 ...). 50 px up from the front is 13.6 mm: a total of 26.
{
  const B = sketch("B", XY(0), [rect("r", 0, 0, 40, 30)]);
  const s = appWith([B, extrude("E", B, 12.7, "new")], camera(-90, 0, 300, [20, 15, 12]));
  const top = (await s.build()).bodies[0].faces.find((f: any) => f.normal[2] > 0.99);
  const t: any = new ExtrudeOp(s.app, { kind: "face", face: { body: "E", center: top.center, normal: top.normal, area: top.area } } as any);
  s.open(t);
  await s.settle();
  const h = t.handle.grabPoint();
  const label = s.drag(t, h, [h[0], h[1] - 50]);
  check("a 12.7 plate's top pushed 50 px, Total: 26 mm in all, as its label says", Math.abs(t.feature.distance + 12.7 - 26) < 1e-9 && /^Total 26 mm/.test(label ?? ""), { d: t.feature.distance, label });
  s.app.setTool(null);
}

done();
