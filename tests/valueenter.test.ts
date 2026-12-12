// Run: npx tsx tests/valueenter.test.ts
// Enter in a value box: the size box by the model and a tool card's number field, typed into key by key as a user
// does. A value the box can read is taken and Enter finishes; a box left red (a typo, emptied, below its least) is not
// finished with: said in words, and the tool stays open (it finished with the last value read on the way, and
// "25 mn" made a 25 m step from "25 m").
import { register } from "node:module";

// (The boxes reach the fonts and the page as they load: stand-ins are enough here.)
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
// ---- the page: elements that hold their children, classes and listeners
const g = globalThis as any;
const make = (tag: string): any => {
  const on: Record<string, ((e: any) => void)[]> = {};
  const cls = new Set<string>();
  const e: any = {
    tag, value: "", textContent: "", dataset: {}, style: {}, children: [] as any[], attrs: {} as Record<string, string>, readOnly: false, disabled: false, isConnected: true,
    get className() { return [...cls].join(" "); },
    set className(v: string) { cls.clear(); for (const c of String(v).split(/\s+/).filter(Boolean)) cls.add(c); },
    classList: { add: (c: string) => cls.add(c), remove: (...c: string[]) => c.forEach((x) => cls.delete(x)), toggle: (c: string, on?: boolean) => ((on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c), cls.has(c)), contains: (c: string) => cls.has(c) },
    setAttribute(k: string, v: string) { this.attrs[k] = v; },
    append(...c: any[]) { this.children.push(...c); },
    remove() {},
    addEventListener(t: string, f: (e: any) => void) { (on[t] ??= []).push(f); },
    removeEventListener() {},
    dispatchEvent(ev: any) { for (const f of on[ev.type] ?? []) f(ev); return true; },
    fire(t: string, extra: any = {}) { for (const f of on[t] ?? []) f({ type: t, target: this, preventDefault() {}, stopPropagation() {}, ...extra }); },
    focus() {}, blur() {}, select() {}, setSelectionRange() {},
    querySelector(sel: string): any {
      for (const c of this.children) if (typeof c === "object" && (c.classList.contains(sel.slice(1)) || c.querySelector(sel))) return c.classList.contains(sel.slice(1)) ? c : c.querySelector(sel);
      return null;
    },
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10, right: 10, bottom: 10 }),
    getClientRects: () => [1],
  };
  return e;
};
g.document = { createElement: make, body: make("body"), getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, documentElement: make("html"), activeElement: null };
g.window = { setTimeout, clearTimeout, innerWidth: 1400, innerHeight: 900, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }) };
g.matchMedia = () => ({ matches: false, addEventListener() {} });
g.Event = class { constructor(public type: string) {} };
g.HTMLInputElement = class {};
g.innerWidth = 1400;
g.innerHeight = 900;
g.requestAnimationFrame = () => 0;
const stored = new Map<string, string>();
g.localStorage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) };
const any: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : any), apply: () => any, construct: () => any, set: () => true });
for (const k of ["navigator", "HTMLElement", "getComputedStyle", "self", "location"]) if (!(k in g)) g[k] = any;

const { check, done } = await import("./kit");
const { DimWidget, dimRefusals } = await import("../src/tools/annotate");
const { UI } = await import("../src/ui/ui");
const { setUnits } = await import("../src/units");
const said: string[] = [];
dimRefusals((w) => said.push(w));
const view: any = new Proxy({ frameHooks: new Set(), helpers: new Set(), overlay: { add() {}, remove() {} } }, { get: (t, k) => (k in t ? (t as any)[k] : any) });

/** Keys typed one by one into a box (each one heard as the box hears it), then Enter. */
const typeThenEnter = (box: any, text: string) => {
  // (Emptied: as Backspace leaves it.)
  box.value = "";
  if (!text) box.fire("input");
  for (const ch of text) {
    box.value += ch;
    box.fire("input");
  }
  box.fire("keydown", { key: "Enter" });
};

// ---- The size box by the model
for (const [unit, typed, want, ends] of [
  ["mm", "25", 25, true],
  ["mm", "25 mn", 25000, false],
  ["mm", "", null, false],
  ["mm", "12/0", 12, false],
  ["mm", "1e999", 1, false],
  ["mm", "2 cm", 20, true],
  ["in", "10mm", 10, true],
  ["mm", "1in", 25.4, true],
  ["mm", "width*2", 2, false],
] as [string, string, number | null, boolean][]) {
  setUnits(unit as any);
  let value: number | null = null;
  let finished = false;
  const w = new DimWidget(view, { value: 5, onInput: (v) => (value = v), onCommit: () => (finished = true) });
  const box = (w as any).input;
  const before = said.length;
  typeThenEnter(box, typed);
  check(
    `size box (${unit}) "${typed}" then Enter: ${ends ? `taken (${want} mm), finished` : "not finished, said why"}`,
    finished === ends && (ends ? Math.abs((value ?? NaN) - want!) < 1e-9 : said.length === before + 1 && box.classList.contains("invalid")),
    [value, finished, said.slice(before)],
  );
}
setUnits("mm");
// An angle box: 370 and -10 are angles; 1e999 is not.
for (const [typed, ends] of [["370", true], ["-10", true], ["1e999", false], ["45deg", true]] as [string, boolean][]) {
  let finished = false;
  const w = new DimWidget(view, { value: 5, angle: true, onInput: () => {}, onCommit: () => (finished = true) });
  const before = said.length;
  typeThenEnter((w as any).input, typed);
  check(`angle box "${typed}" then Enter: ${ends ? "finished" : "not finished, said why"}`, finished === ends && said.length === before + (ends ? 0 : 1), said.slice(before));
}

// ---- The value box a drag leaves by the pointer (tapped to type into)
{
  const { DragTyping } = await import("../src/tools/dragTyping");
  const app: any = { ui: { toast: (w: string) => said.push(w), setLabel() {}, variableFactory: null }, view: { canvas: { getBoundingClientRect: () => ({ left: 0, top: 0 }) } } };
  for (const [typed, want, ends] of [["30", 30, true], ["30 mn", 30000, false], ["", null, false], ["3/0", 3, false]] as [string, number | null, boolean][]) {
    let value: number | null = null;
    let finished = false;
    const d = new DragTyping(app);
    d.box({ x: 10, y: 10 } as any, "5", { kind: "length", apply: (v) => (value = v), commit: () => (finished = true) });
    const box = (d as any).boxInput;
    const before = said.length;
    typeThenEnter(box, typed);
    check(
      `drag's value box "${typed}" then Enter: ${ends ? `taken (${want} mm), finished` : "not finished, said why, the box still there"}`,
      finished === ends && (ends ? Math.abs((value ?? NaN) - want!) < 1e-9 : said.length === before + 1 && (d as any).boxInput === box),
      [value, finished, said.slice(before)],
    );
    d.hideBox();
  }
}

// ---- A tool card's number field
const ui: any = Object.create(UI.prototype);
ui.toast = (w: string) => said.push(w);
for (const [typed, min, want, ends] of [
  ["4", 0, 4, true],
  ["4 mn", 0, 4000, false],
  ["", 0, null, false],
  ["-3", 0, null, false],
  ["-3", undefined, -3, true],
  ["3,5", 0, 3.5, true],
] as [string, number | undefined, number | null, boolean][]) {
  let value: number | null = null;
  let finished = false;
  const label = ui.numberField({ type: "number", label: "Depth", value: 2, ...(min !== undefined ? { min } : {}), onInput: (v: number) => (value = v) }, 0, { onDone: () => (finished = true) });
  const box = label.children.find((c: any) => c.tag === "input");
  const before = said.length;
  typeThenEnter(box, typed);
  check(
    `card field (least ${min}) "${typed}" then Enter: ${ends ? `taken (${want}), finished` : "not finished, said why"}`,
    finished === ends && (ends ? Math.abs((value ?? NaN) - want!) < 1e-9 : said.length === before + 1),
    [value, finished, said.slice(before)],
  );
}
// ---- A sketch pattern's count box by the model: a count that cannot be read, then Enter: said why, nothing applied
// (it took the last values it could read, without a word).
{
  const { PatternBox } = await import("../src/tools/patternBox");
  setUnits("mm");
  for (const [typed, ends] of [["5", true], ["abc", false], ["1e999", false], ["", false], ["1", false]] as [string, boolean][]) {
    const got: { count: number }[] = [];
    let finished = false;
    const b = new PatternBox(view, { count: 3, spacing: 10, measure: "between", onChange: (v) => got.push(v), onCommit: () => (finished = true) });
    const box = (b as any).count;
    const before = said.length;
    typeThenEnter(box, typed);
    check(
      `pattern count "${typed}" then Enter: ${ends ? "applied, finished" : "not finished, said why"}`,
      finished === ends && (ends ? got.at(-1)?.count === 5 : said.length === before + 1),
      [got.at(-1), finished, said.slice(before)],
    );
    b.dispose();
  }
}
done();
