// Run: npx tsx tests/tooldemo.test.ts - the video guide's scenes: every one runs through without failing, both
// drawn whole and asked only for its words (as the window times them). And the stylesheet: the guide's window put
// away is not shown, whatever layout it has (a phone's strip is a grid: that rule kept it on screen once).
import { readFileSync } from "node:fs";
import { DEMOS, demoFor, showGuide, tryDemos } from "../src/ui/toolDemo";
import { settings } from "../src/settings";

let failed = 0;
const check = (name: string, ok: boolean, more = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${more ? ` - ${more}` : ""}`);
};
const bad = tryDemos();
// Buttons that open a tool which has a picture show that picture: a body's Create Drawing and Material, and Joint
// beside a face on each of two parts (they showed none).
for (const [id, label, of] of [["drawing", "Create Drawing", "bimDrawings"], ["material", "Material", "bimMaterials"], ["joint", "Joint", "bimAssemblies"]]) {
  const d = demoFor(`v-more-${id}`, label);
  check(`${label} shows the picture of ${of}`, !!d && d.demo === DEMOS[of]);
}
check("every scene runs, whole and for its words", !bad.length, bad.join("; "));
const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
check("the guide's window put away is not shown, in any layout", /\.tool-demo\[hidden\]\s*\{\s*display:\s*none\s*!important;/.test(css));
{
  // A tool's guide up on a touch screen, then More > Video guide switched off: the guide goes. (It stayed, and came
  // back over the model as soon as the More list closed.) A few lines of page for it: elements that keep what is set.
  const g = globalThis as any;
  const make = (tag: string): any => ({ tag, dataset: {}, style: {}, children: [] as any[], hidden: false, textContent: "", offsetWidth: 208, offsetHeight: 180, clientHeight: 40, scrollHeight: 20, width: 0, height: 0,
    classList: { toggle() {}, remove() {}, add() {} }, setAttribute() {}, addEventListener() {}, append(...c: any[]) { this.children.push(...c); },
    getContext: () => new Proxy({}, { get: (t: any, k) => (k in t ? t[k] : () => ({ addColorStop() {}, width: 10 })), set: (t: any, k, v) => ((t[k] = v), true) }) });
  const frames: (() => void)[] = [];
  g.document = { createElement: make, body: make("body"), querySelector: () => null, querySelectorAll: () => [] };
  g.window = { innerWidth: 1200, innerHeight: 800, devicePixelRatio: 1 };
  g.matchMedia = () => ({ matches: true });
  g.requestAnimationFrame = (f: () => void) => (frames.push(f), frames.length);
  g.cancelAnimationFrame = () => {};
  Object.defineProperty(g, "localStorage", { value: { getItem: () => null, setItem() {}, removeItem() {} }, configurable: true });
  settings.set("showHints", true);
  showGuide("v-create-extrude", "Extrude");
  const box = g.document.body.children.find((c: any) => c.className === "tool-demo");
  check("a tool started by finger shows its guide", !!box && !box.hidden);
  settings.set("showHints", false);
  for (const f of frames.splice(0)) f();
  check("the video guide switched off: the guide that was up goes", !!box && box.hidden);
}
console.log(failed ? `${failed} FAILED` : "all 7 passed");
process.exit(failed ? 1 : 0);
