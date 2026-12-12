// Run: npx tsx tests/tutorial.test.ts
// The tutorial (More > Tutorial) on a few lines of page: what it leaves behind. It draws its circle from the centre
// and its polygon with six sides, whatever the person had chosen: what they had is theirs again when the tutorial
// ends or is left. And it runs only in the new project it opens, never over the person's own.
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
const any: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : k === Symbol.iterator ? undefined : any), apply: () => any, construct: () => any });
const kept = new Map<string, string>();
const g = globalThis as any;
const el = (): any => ({ className: "", hidden: false, textContent: "", style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, append() {}, remove() {}, addEventListener() {}, querySelector: () => el(), contains: () => false, offsetHeight: 80, getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }) });
g.document = new Proxy({ body: el(), querySelector: () => null, querySelectorAll: () => [], createElement: el, getElementById: () => any, addEventListener() {}, removeEventListener() {} }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
g.window = new Proxy({ innerWidth: 1400, innerHeight: 900, devicePixelRatio: 1, addEventListener() {}, removeEventListener() {}, setInterval: () => 1, clearInterval() {}, setTimeout, clearTimeout }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
g.CSS = { supports: () => true };
g.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) };
if (!("navigator" in g) || !g.navigator?.userAgent) g.navigator = { userAgent: "node", maxTouchPoints: 0 };
g.requestAnimationFrame = () => 1;
g.cancelAnimationFrame = () => {};
for (const k of ["MutationObserver", "ResizeObserver", "matchMedia", "HTMLElement", "HTMLInputElement", "getComputedStyle", "self", "location", "Image", "CanvasTexture"]) if (!(k in g)) g[k] = any;

const { sketchSides, sketchVariant } = await import("../src/tools/sketch");
const { Tutorial } = await import("../src/ui/tutorial");

let failed = 0;
const check = (name: string, ok: boolean, more: unknown = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${more !== "" ? ` - ${JSON.stringify(more)}` : ""}`);
};

// The person's own: a circle by three points, a polygon of eight sides.
sketchVariant("circle", "3pt");
sketchSides(8);
const circleNow = () => JSON.parse(kept.get("sg.sketchVariants") ?? "{}").circle;
const sidesNow = () => {
  const n = sketchSides(0);
  sketchSides(n);
  return n;
};

// The host as the app gives it (src/app.ts): its setUp as the app's, the rest doing nothing.
const host: any = new Proxy(
  {
    setUp: () => {
      const circle = sketchVariant("circle", "center");
      const sides = sketchSides(6);
      return () => (circle && sketchVariant("circle", circle), sketchSides(sides));
    },
    newProject: async () => true,
    tool: () => ({ id: "select" }),
    features: () => [],
    selection: () => [],
  },
  { get: (t, k) => (k in t ? (t as any)[k] : () => undefined) },
);

const tut = new Tutorial(host);
await tut.start();
check("in the tutorial: a circle by its centre, a polygon of six sides", circleNow() === "center" && sidesNow() === 6, [circleNow(), sidesNow()]);
tut.stop();
check("the tutorial left: the person's circle by three points and polygon of eight sides are back", circleNow() === "3pt" && sidesNow() === 8, [circleNow(), sidesNow()]);
// Started again and left again: the same.
await tut.start();
tut.stop();
check("started again and left: still the person's own", circleNow() === "3pt" && sidesNow() === 8, [circleNow(), sidesNow()]);
// The way the person had changed after the tutorial is not touched by a second stop.
sketchVariant("circle", "2pt");
tut.stop();
check("a stop with the tutorial not running changes nothing", circleNow() === "2pt", circleNow());
// Built to the end (the nut cut to fit, no tool open): the person's own is back at once, the card still up.
let built = false;
host.features = () => (built ? [{ id: "fit", type: "boolean" }] : []);
await tut.start();
check("started a third time: a circle by its centre again", circleNow() === "center", circleNow());
built = true;
(tut as unknown as { frame(): void }).frame();
check("the bolt and nut finished: the person's circle by two points is back before Finish is tapped", tut.running && circleNow() === "2pt" && sidesNow() === 8, [circleNow(), sidesNow()]);
tut.stop();
check("... and Finish leaves it so", circleNow() === "2pt" && sidesNow() === 8, [circleNow(), sidesNow()]);
// No new project could be opened (the device's storage full: the open one could not be kept, and the app says so):
// the tutorial does not begin over the person's own project.
host.newProject = async () => false;
await tut.start();
check("no new project opened: the tutorial does not begin, nothing of the person's is changed", !tut.running && circleNow() === "2pt" && sidesNow() === 8, [tut.running, circleNow(), sidesNow()]);
tut.stop();

console.log(failed ? `${failed} FAILED` : "all 8 passed");
process.exit(failed ? 1 : 0);
