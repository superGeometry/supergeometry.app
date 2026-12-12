// Run: npx tsx tests/drawingpage.test.ts
// The drawing workspace driven on a page of a few lines (elements that hold their children, classes, text and
// listeners; the sheet's SVG held as text, its screen matrix the paper's own mm), with the real engine for the views
// and the real project store: dimensions put on by taps, their boxes typed into.
import { register } from "node:module";

// (The workspace reaches the fonts and the page as it loads: stand-ins are enough here.)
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
// ---- the page
// A fake page for the drawing workspace (openDrawing): a few lines of DOM, the sheet's SVG held as text with a
// stand-in <svg> whose screen matrix is the paper's own mm, the real engine for the views and the bodies' figures.
const g = globalThis as any;
const all: any[] = [];
const svgStub = (holder: any) => {
  const m = /viewBox="([-\d.e]+) ([-\d.e]+) ([-\d.e]+) ([-\d.e]+)"/.exec(holder._html) ?? [];
  const ident: any = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, inverse: () => ident };
  return {
    viewBox: { baseVal: { width: Number(m[3] ?? 420), height: Number(m[4] ?? 297) } },
    attrs: {} as Record<string, string>,
    setAttribute(k: string, v: string) { this.attrs[k] = v; },
    getAttribute(k: string) { return this.attrs[k] ?? null; },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    querySelectorAll: () => [],
    hover: null as any,
    querySelector(sel: string) { return sel === "#d-hover" ? this.hover : null; },
    append(x: any) { this.hover = x; },
    insertAdjacentHTML(_w: string, s: string) { holder._extra = (holder._extra ?? "") + s; },
    getScreenCTM: () => ident,
  };
};
const make = (tag: string): any => {
  const on: Record<string, ((e: any) => void)[]> = {};
  const cls = new Set<string>();
  let html = "";
  let svg: any = null;
  const e: any = {
    tag, textContent: "", dataset: {}, style: {}, children: [] as any[], attrs: {} as Record<string, string>, parent: null, title: "", hidden: false, checked: false, disabled: false, selected: false, type: "", scrollTop: 0, offsetWidth: 60, offsetHeight: 20,
    get _html() { return html; },
    get className() { return [...cls].join(" "); },
    set className(v: string) { cls.clear(); for (const c of String(v).split(/\s+/).filter(Boolean)) cls.add(c); },
    classList: { add: (c: string) => cls.add(c), remove: (c: string) => cls.delete(c), toggle: (c: string, on?: boolean) => ((on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c), cls.has(c)), contains: (c: string) => cls.has(c) },
    setAttribute(k: string, v: string) { this.attrs[k] = v; },
    getAttribute(k: string) { return this.attrs[k] ?? null; },
    append(...c: any[]) { for (const x of c) { if (typeof x === "object") { x.parent?.children && x.remove(); x.parent = this; } this.children.push(x); } },
    prepend(...c: any[]) { for (const x of c) if (typeof x === "object") x.parent = this; this.children.unshift(...c); },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter((x: any) => x !== this); this.parent = null; },
    get lastElementChild() { const k = this.children.filter((x: any) => typeof x === "object"); return k[k.length - 1] ?? null; },
    get options() { return walk(this).filter((x: any) => x.tag === "option"); },
    addEventListener(t: string, f: (e: any) => void) { (on[t] ??= []).push(f); },
    removeEventListener() {},
    dispatchEvent(ev: any) { for (const f of on[ev.type] ?? []) f(ev); if (ev.type === "change" && this.onchange) this.onchange(ev); return true; },
    fire(t: string, extra: any = {}) { const ev = { type: t, target: this, preventDefault() {}, stopPropagation() {}, ...extra }; for (const f of on[t] ?? []) f(ev); if (t === "change" && this.onchange) this.onchange(ev); },
    click(extra: any = {}) { for (const f of on.click ?? []) f({ type: "click", preventDefault() {}, stopPropagation() {}, ...extra }); },
    focus() {}, blur() {}, scrollIntoView() {}, setPointerCapture() {}, before() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 700 }),
    querySelector(sel: string) {
      if (sel === "svg") return html.includes("<svg") ? (svg ??= svgStub(e)) : null;
      return find(this, sel)[0] ?? null;
    },
    querySelectorAll(sel: string) { return find(this, sel); },
    text(): string { return [this.textContent, ...this.children.map((c: any) => (typeof c === "string" ? c : c.text()))].join(""); },
  };
  Object.defineProperty(e, "innerHTML", { get: () => html, set: (v: string) => { html = String(v); svg = null; e._extra = ""; for (const c of e.children) if (typeof c === "object") c.parent = null; e.children = []; } });
  // A select's value: its picked option's (set: that one picked).
  if (tag === "select")
    Object.defineProperty(e, "value", {
      get: () => (e.options.find((o: any) => o.selected) ?? e.options[0])?.value ?? "",
      set: (v: string) => { for (const o of e.options) o.selected = o.value === v; },
    });
  all.push(e);
  return e;
};
const walk = (e: any): any[] => e.children.filter((c: any) => typeof c === "object").flatMap((c: any) => [c, ...walk(c)]);
const find = (root: any, sel: string) => {
  const m = /^(\w+)?(?:\.([\w-]+))?$/.exec(sel);
  if (!m) return [];
  return walk(root).filter((x) => (!m[1] || x.tag === m[1]) && (!m[2] || x.classList.contains(m[2])));
};
const tree = walk;
const winOn: Record<string, ((e: any) => void)[]> = {};
g.document = { createElement: make, createElementNS: (_n: string, t: string) => make(t), body: make("body"), head: make("head"), getElementById: () => null, querySelector: (s: string) => find(g.document.body, s)[0] ?? null, querySelectorAll: (s: string) => find(g.document.body, s), addEventListener() {}, removeEventListener() {}, documentElement: make("html"), execCommand() {}, activeElement: null };
g.window = { setTimeout, clearTimeout, innerWidth: 1400, innerHeight: 900, addEventListener: (t: string, f: any) => (winOn[t] ??= []).push(f), removeEventListener: (t: string, f: any) => (winOn[t] = (winOn[t] ?? []).filter((x) => x !== f)), dispatchEvent() {}, matchMedia: () => ({ matches: false }) };
const winKeys = () => winOn.keydown ?? [];
g.addEventListener = () => {};
g.removeEventListener = () => {};
g.matchMedia = () => ({ matches: false, addEventListener() {} });
g.Event = class { constructor(public type: string) {} };
g.CSS = { escape: (s: string) => s };
g.innerWidth = 1400;
g.innerHeight = 900;
g.requestAnimationFrame = (f: (t: number) => void) => setTimeout(() => f(performance.now() + 1000), 0) as unknown as number;
g.cancelAnimationFrame = (h: any) => clearTimeout(h);
g.DOMPoint = class { constructor(public x: number, public y: number) {} matrixTransform(m: any) { return { x: m.a * this.x + m.c * this.y + m.e, y: m.b * this.x + m.d * this.y + m.f }; } };
const stored = new Map<string, string>();
g.localStorage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) };
const any: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : k === Symbol.iterator ? undefined : any), apply: () => any, construct: () => any, set: () => true });
for (const k of ["navigator", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "getComputedStyle", "self", "location", "MutationObserver", "ResizeObserver", "getSelection"]) if (!(k in g)) g[k] = any;
const downloads: { name: string; blob: Blob }[] = [];
const blobs = new Map<string, Blob>();
let nBlob = 0;
URL.createObjectURL = (b: Blob) => { const u = `blob:${++nBlob}`; blobs.set(u, b); return u; };
URL.revokeObjectURL = () => {};
// An <a> clicked: its file kept.
const make0 = g.document.createElement;
g.document.createElement = (t: string) => {
  const e = make0(t);
  if (t === "a") e.click = () => downloads.push({ name: e.download, blob: blobs.get(e.href)! });
  return e;
};

const kit = await import("./kit");
const E = await import("../src/kernel/engine");
const { DocStore } = await import("../src/doc/store");
const DS = await import("../src/bim/drawingSheet");
const D = await import("../src/bim/drawing");
const SHEET = await import("../src/bim/sheet");

/** The app as the drawing sees it: the store, the bodies shown, toasts, the engine. */
function makeApp(features: any[]) {
  const store = new DocStore();
  store.doc = { ...store.doc, name: "Plate", features: structuredClone(features) };
  let shown: any[] = [];
  const toasts: string[] = [];
  /** Every view the engine drew, the last of each id (the sheet the drawing shows uses these). */
  const drawn = new Map<string, any>();
  const calls: { views: string[]; features: string }[] = [];
  const app: any = {
    store,
    selection: [] as any[],
    view: { get bodyList() { return shown; } },
    ui: new Proxy({ toast: (s: string) => toasts.push(s), dialog: async () => null }, { get: (t, k) => (k in t ? (t as any)[k] : () => undefined) }),
    kernel: {
      drawing: async (fs: any[], vs: any[], ids?: string[]) => {
        calls.push({ views: vs.map((v) => v.id), features: JSON.stringify(fs) });
        const r = await E.projectViews(structuredClone(fs), vs, ids);
        for (const v of r) drawn.set(v.id, v);
        return r;
      },
      properties: async (fs: any[]) => E.bodyProperties(structuredClone(fs)),
    },
  };
  /** The model built again, as the app does after each change (the bodies shown). */
  const rebuild = async () => {
    const r = await E.regenerate(structuredClone(store.doc.features));
    shown = r.bodies.map((b: any) => ({ id: b.id, name: b.name }));
    return r;
  };
  return { app, store, toasts, drawn, calls, rebuild };
}

const settle = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 5));
};
const sheetEl = () => g.document.body.children.find((c: any) => c.classList?.contains("bim-sheet"));
const byText = (root: any, t: string | RegExp, tag = "button") => walk(root).filter((x) => x.tag === tag && (typeof t === "string" ? x.text().trim() === t || x.title === t : t.test(x.text() + " " + x.title)));
const button = (root: any, t: string | RegExp) => {
  const b = byText(root, t)[0];
  if (!b) throw new Error(`no button ${t}: ${walk(root).filter((x) => x.tag === "button").map((x) => (x.text().trim() || x.title)).join(" | ")}`);
  return b;
};
/** The dialog open now: OK (or Cancel) pressed. */
const answer = (ok = true) => {
  const back = [...g.document.body.children].reverse().find((c: any) => c.classList?.contains("dialog-back"));
  if (!back) throw new Error("no dialog");
  button(back, ok ? /^OK/ : /^Cancel/).click();
};
const dialogOpen = () => g.document.body.children.find((c: any) => c.classList?.contains("dialog-back"));
const target = (ann?: string, view?: string, grip = false) => ({
  closest: (sel: string) => {
    if (sel.includes(".bim-dhandle-grip")) return grip ? {} : null;
    if (sel.includes("bim-dhandle-scale")) return null;
    if (sel.includes("[data-ann]") && ann) return { getAttribute: () => ann };
    if (sel.includes("[data-view]") && view) return { getAttribute: () => view };
    return null;
  },
});
let pid = 1;
/** The paper of the sheet open now. */
const paper = () => tree(sheetEl()).find((x: any) => x.classList.contains("bim-drawing-paper"));
const ev = (type: string, x: number, y: number, o: { ann?: string; view?: string; grip?: boolean; id?: number; button?: number } = {}) =>
  paper().fire(type, { pointerId: o.id ?? pid, button: o.button ?? 0, clientX: x, clientY: y, pointerType: "mouse", target: target(o.ann, o.view, o.grip) });
/** A tap (press, release) at a point of the paper (mm). */
const tap = async (q: [number, number], o: { ann?: string; view?: string; grip?: boolean } = {}) => {
  pid++;
  ev("pointerdown", q[0], q[1], o);
  ev("pointerup", q[0], q[1], o);
  await settle(3);
};
/** A drag from a to b in a few moves. */
const drag = async (a: [number, number], b: [number, number], o: { ann?: string; view?: string; grip?: boolean } = {}) => {
  pid++;
  ev("pointerdown", a[0], a[1], o);
  for (let i = 1; i <= 4; i++) {
    ev("pointermove", a[0] + ((b[0] - a[0]) * i) / 4, a[1] + ((b[1] - a[1]) * i) / 4, o);
    await settle(1);
  }
  ev("pointerup", b[0], b[1], o);
  await settle(3);
};
const key = (k: string, extra: any = {}) => {
  const e = { key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, target: { closest: () => null }, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, stopped: false, prevented: false, ...extra };
  for (const f of winKeys()) f(e);
  return e;
};

// ---- the model and the drawing open on it
const { check, done } = kit;
// A 100 x 60 x 10 plate, its top right corner cut at 45 degrees (20 mm across), a 20 mm hole at (30, 30).
const sk = kit.sketch("s", kit.XY(), [kit.poly("p", [[0, 0], [100, 0], [100, 40], [80, 60], [0, 60]])]);
const hs = kit.sketch("h", kit.XY(10), [kit.circle("c", 30, 30, 10)]);
const { app, store, toasts, drawn, rebuild } = makeApp([sk, kit.extrude("E", sk, 10), hs, kit.extrude("H", hs, -10, "cut", { target: "E" })]);
await rebuild();
const opening = D.openDrawing(app);
await settle(5);
answer(true);
await opening;
await settle(5);
const sheet = sheetEl();
const cur = () => DS.drawingsOf(store.doc)[0];
const opts = () => DS.drawingOptions({ ...store.doc, drawing: cur() });

const parts = SHEET.partsList(app, new Map((await E.bodyProperties(structuredClone(store.doc.features))).map((p: any) => [p.id, p])));
const layoutNow = () => DS.drawingSVG({ doc: { ...store.doc, drawing: cur() }, views: drawn, parts, date: new Date() }).layout;
const placed = (id: string) => layoutNow().views.find((v: any) => v.id === id)!;
/** The middle of a straight edge of a view, on the paper. */
const lineAt = (id: string, test: (a: number[], b: number[]) => boolean): [number, number] => {
  const p = placed(id);
  const e = drawn.get(p.src ?? p.id).bodies.flatMap((b: any) => b.edges).find((e: any) => !("c" in e) && test(e.a, e.b));
  return DS.toPaper(p, [(e.a[0] + e.b[0]) * 0.5, (e.a[1] + e.b[1]) * 0.5]);
};
const len = (a: number[], b: number[]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const horiz = (L: number) => (a: number[], b: number[]) => Math.abs(a[1] - b[1]) < 1e-6 && Math.abs(len(a, b) - L) < 1e-6;
const html = () => paper()._html as string;
const has = (t: string) => html().includes(`>${t}<`);
const tool = (label: string, group?: string) => {
  if (group && !byText(sheet, label).length) button(sheet, group).click();
  button(sheet, label).click();
};

// ---- A dimension's Distance box: a size on the sheet is taken; what is not one is refused with words and the box
// shows the distance again ("1e999" was kept as no distance, saved as null).
tool("Line Length", "Dimensions");
await tap(lineAt("front", horiz(100)));
check("line length on the front view: 100", opts().dims.length === 1 && Math.abs(len(opts().dims[0].a, opts().dims[0].b!) - 100) < 1e-6 && has("100"), opts().dims.length);
const d0 = opts().dims[0];
key("Escape");
await settle(2);
await tap(DS.toPaper(placed("front"), d0.a), { ann: d0.id });
const far = () => tree(sheet).find((x: any) => x.classList.contains("bim-dim-far"));
check("the dimension picked: its Distance box shows", !!far());
for (const [typed, want] of [["12", 12], ["0", null], ["-5", null], ["1e999", null], ["Infinity", null], ["NaN", null], ["abc", null], ["", null], ["1e300", null], ["1,5", 1.5], [" 7.5 ", 7.5]] as [string, number | null][]) {
  const was = Math.abs(opts().dims.find((d: any) => d.id === d0.id)!.offset);
  const told = toasts.length;
  const box = far();
  box.value = typed;
  box.fire("change");
  await settle(2);
  const now = opts().dims.find((d: any) => d.id === d0.id)!.offset;
  const ok = want === null ? now === -was && toasts.length === told + 1 && Number(far().value) === was : Math.abs(now + want) < 1e-9;
  check(`Distance typed "${typed}": ${want ?? `refused with words, kept ${was}`}`, ok, [now, toasts.slice(told), far().value]);
}
check("the project as saved has every distance a number", !JSON.stringify(store.doc).includes(":null"));

// ---- A dimension's tolerance typed as "1e999": said, and nothing changed (it was dropped without a word, the
// dimension saved with no tolerance).
{
  const tolerance = async (upper: string) => {
    button(sheet, "Text and tolerance").click();
    await settle(2);
    const back = dialogOpen();
    const field = (label: string) => tree(back).find((x: any) => x.classList?.contains("dialog-field") && x.text().startsWith(label));
    const control = (label: string) => field(label).children.find((c: any) => typeof c === "object" && !c.classList?.contains("field-label"));
    control("Tolerance").value = "sym";
    control("Upper").value = upper;
    const told = toasts.length;
    answer(true);
    await settle(3);
    return { tol: opts().dims.find((d: any) => d.id === d0.id)!.tol, said: toasts.slice(told) };
  };
  const huge = await tolerance("1e999");
  check('tolerance typed "1e999": refused with words, no tolerance made', !huge.tol && huge.said.length === 1 && /not a size/.test(huge.said[0]), huge);
  const fine = await tolerance("0,1");
  check('tolerance typed "0,1": ± 0.1', fine.tol?.kind === "sym" && Math.abs((fine.tol?.up ?? 0) - 0.1) < 1e-9 && !fine.said.length, fine);
}

// ---- Ctrl+Z inside the drawing undoes a modelling step too: the views are drawn again from the model as it is now
// (they stayed as they were, showing what had been undone, until the drawing was opened again).
{
  const holes = () => drawn.get("top").bodies.flatMap((b: any) => b.edges).filter((e: any) => "c" in e).length;
  const h2 = kit.sketch("h2", kit.XY(10), [kit.circle("c2", 70, 20, 5)]);
  store.commit((d: any) => d.features.push(h2, kit.extrude("H2", h2, -10, "cut", { target: "E" })));
  await rebuild();
  await settle(20);
  check("a second hole made: the sheet's top view has two", holes() === 2, holes());
  const withTwo = html();
  store.undo();
  await rebuild();
  await settle(20);
  check("Ctrl+Z: the hole undone, the top view drawn again with one", holes() === 1 && html() !== withTwo, holes());
  store.redo();
  await rebuild();
  await settle(20);
  check("Ctrl+Shift+Z: the hole back on the sheet", holes() === 2 && html() === withTwo, holes());
  store.undo();
  await rebuild();
  await settle(20);
}

// ---- Keys typed into the workspace's typing boxes (editable text, not inputs) are the box's: an F, a 0, a minus or a
// plus zoomed the sheet instead, and Backspace deleted what was picked on the sheet.
{
  const inBox = { closest: () => null, isContentEditable: true, tagName: "SPAN" };
  key("Escape");
  await settle(2);
  await tap(DS.toPaper(placed("front"), d0.a), { ann: d0.id });
  const dims = opts().dims.length;
  const bs = key("Backspace", { target: inBox });
  await settle(2);
  check("Backspace in the title box with a dimension picked: the dimension stays", opts().dims.length === dims && !bs.prevented, opts().dims.length);
  key("Escape");
  tool("Note");
  await tap([300, 40]);
  const box = tree(sheet).find((x: any) => x.classList.contains("bim-note-input"));
  check("a note box is open", !!box);
  for (const k of ["f", "F", "0", "-", "+", "="]) {
    const e = key(k, { target: inBox });
    check(`"${k}" typed into the note: the note's, not a zoom`, !e.prevented, e.prevented);
  }
  box.fire("keydown", { key: "Escape" });
  await settle(2);
}

// ---- The workspace's keys are its own: the model's shortcuts behind it are not run from here (a letter opened a
// modelling tool behind the sheet, Delete with nothing picked on it deleted the bodies picked in the model). Undo,
// redo and save are still the app's.
{
  check("the sheet is open, nothing picked, no tool on", !!sheetEl() && /Drag a dimension/.test(tree(sheet).find((x: any) => x.classList.contains("bim-dhint"))?.text() ?? ""));
  for (const [k, extra, passed] of [["Delete", {}, false], ["Backspace", {}, false], ["e", {}, false], ["x", {}, false], ["a", { ctrlKey: true }, false], ["z", { ctrlKey: true }, true], ["Z", { ctrlKey: true, shiftKey: true }, true], ["y", { ctrlKey: true }, true], ["s", { metaKey: true }, true]] as [string, any, boolean][]) {
    const e = key(k, extra);
    check(`${extra.ctrlKey ? "Ctrl+" : extra.metaKey ? "Cmd+" : ""}${k} on the sheet: ${passed ? "passed on to the app" : "kept from the model behind"}`, e.stopped === !passed, e.stopped);
  }
  const onSelect = { closest: (s: string) => (s === "select" ? {} : null) };
  const e = key("a", { target: onSelect });
  check("a letter on a Properties list: kept from the model behind, left to the list", e.stopped && !e.prevented, e);
  const inDialog = key("Escape", { target: { closest: (s: string) => (s.includes(".dialog") ? {} : null) } });
  check("Escape in one of the workspace's windows: left to the window", !inDialog.stopped && !inDialog.prevented && !!sheetEl(), inDialog);
}

// ---- Drags broken off: a system cancel, Escape and Ctrl+Z in the middle of a note's drag take the drag back (the
// note stayed where the drag broke off; after Ctrl+Z the release put back what was undone). A finger's tap with a
// tool on is the tool's when it lifts: the first finger of a pinch put a dimension on.
{
  const note = (text: string, at: [number, number]) => {
    tool("Note");
    ev("pointerdown", at[0], at[1]);
    ev("pointerup", at[0], at[1]);
    const box = tree(sheet).find((x: any) => x.classList.contains("bim-note-input"));
    box.value = text;
    box.fire("keydown", { key: "Enter" });
  };
  note("A", [300, 40]);
  await settle(2);
  note("B", [300, 80]);
  await settle(2);
  const B = () => opts().notes.find((n: any) => n.text === "B");
  check("two notes on the sheet", opts().notes.length === 2 && !!B(), opts().notes);
  const half = (o: { id?: number } = {}) => {
    pid++;
    const id = o.id ?? pid;
    ev("pointerdown", 300, 80, { ann: B()!.id, id });
    for (let i = 1; i <= 3; i++) ev("pointermove", 300 + 10 * i, 80, { ann: B()!.id, id });
    return id;
  };
  const steps = () => (store as any).undoStack?.length ?? JSON.stringify(store.doc).length;
  {
    const was = steps();
    const id = half();
    ev("pointercancel", 330, 80, { ann: B()!.id, id });
    await settle(3);
    check("a note's drag cut short by the system: the note stays where it was, nothing saved", B()!.x === 300 && steps() === was, [B(), steps(), was]);
  }
  {
    const id = half();
    const e = key("Escape");
    ev("pointerup", 330, 80, { ann: B()!.id, id });
    await settle(3);
    check("Escape in the middle of a note's drag: the note goes back", B()!.x === 300 && e.prevented, B());
  }
  {
    const id = half();
    const e = key("z", { ctrlKey: true });
    if (!e.stopped) store.undo();
    ev("pointerup", 330, 80, { ann: B()!.id, id });
    await settle(3);
    check("Ctrl+Z in the middle of a note's drag: only the drag is taken back (note B stays, at its place)", B()?.x === 300 && opts().notes.length === 2, opts().notes);
  }
  {
    const id = half();
    ev("pointerup", 330, 80, { ann: B()!.id, id });
    await settle(3);
    check("a whole drag still moves the note", Math.abs(B()!.x - 330) < 1e-6, B());
  }
  {
    tool("Note");
    const touch = (type: string, x: number, y: number, id: number) => paper().fire(type, { pointerId: id, button: 0, clientX: x, clientY: y, pointerType: "touch", target: target() });
    const boxes = () => tree(sheet).filter((x: any) => x.classList.contains("bim-note-input")).length;
    touch("pointerdown", 200, 150, 91);
    touch("pointerdown", 260, 150, 92);
    touch("pointermove", 240, 150, 92);
    touch("pointerup", 240, 150, 92);
    touch("pointerup", 200, 150, 91);
    await settle(2);
    check("a pinch with the Note tool on: no note box opened where the first finger came down", boxes() === 0, boxes());
    touch("pointerdown", 200, 150, 93);
    touch("pointerup", 200, 150, 93);
    await settle(2);
    check("  a finger's tap with the tool on still opens the note box", boxes() === 1, boxes());
    tree(sheet).find((x: any) => x.classList.contains("bim-note-input"))?.fire("keydown", { key: "Escape" });
    await settle(2);
  }
}
done();
