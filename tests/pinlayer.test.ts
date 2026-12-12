// Run: npx tsx tests/pinlayer.test.ts - the pinned measurements over the view (PinLayer in src/tools/annotate.ts).
// A pin of bodies that are all hidden is hidden with them: its value and its line stayed in the air where the body
// had been. The one pointed at in Measure's list still shows.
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
const mkEl = (): any => ({
  style: {},
  classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
  hidden: false,
  offsetWidth: 50,
  append() {},
  remove() {},
  addEventListener() {},
  setAttribute() {},
  querySelector: () => null,
  querySelectorAll: () => [],
  dataset: {},
});
const any: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : any), apply: () => any, construct: () => any, set: () => true });
const g0 = globalThis as any;
g0.document = { createElement: () => mkEl(), getElementById: () => mkEl(), addEventListener() {}, removeEventListener() {}, body: mkEl(), documentElement: mkEl(), querySelector: () => null, querySelectorAll: () => [] };
for (const k of ["window", "localStorage", "navigator", "matchMedia", "requestAnimationFrame", "HTMLElement", "getComputedStyle", "self", "location"]) if (!(k in globalThis)) g0[k] = any;
const { PinLayer } = await import("../src/tools/annotate");

let failed = 0;
function check(what: string, ok: boolean, got?: unknown): void {
  if (!ok) failed++;
  console.log(ok ? "ok  " : "FAIL", what, got === undefined ? "" : JSON.stringify(got));
}

const hooks: (() => void)[] = [];
const view: any = {
  overlay: { add() {}, remove() {} },
  frameHooks: { add: (f: () => void) => hooks.push(f) },
  toScreen: (p: number[]) => [p[0], p[1]],
  cam: { worldPerPixel: () => 0.1 },
  height: 600,
  requestRender() {},
};
const layer: any = new PinLayer(view);
const pins: any[] = [
  { text: "20 mm", at: [10, 10, 0], a: [0, 10, 0], b: [20, 10, 0], of: [{ kind: "body", body: "A" }] },
  { text: "5 mm", at: [100, 10, 0], a: [90, 10, 0], b: [110, 10, 0], of: [{ kind: "body", body: "B" }] },
];
layer.set(pins, true, [true, false]);
hooks.forEach((f) => f());
const shown = () => layer.labels.map((t: any) => !t.hidden);
const lines = () => layer.lines.map((l: any) => l.group.visible);
check("the pin of the hidden body: its value and line hidden, the other's shown", shown().join() === "false,true" && lines().join() === "false,true", { labels: shown(), lines: lines() });
layer.light(0);
check("...pointed at in Measure's list: its value shows", shown().join() === "true,true", shown());
layer.light(null);
layer.set(pins, true);
hooks.forEach((f) => f());
check("the body shown again: both shown", shown().join() === "true,true" && lines().join() === "true,true", { labels: shown(), lines: lines() });

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
