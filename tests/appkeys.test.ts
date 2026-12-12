// Run: npx tsx tests/appkeys.test.ts
// The app's own keys (App.onKey) on a page of a few lines, with the real engine and the real project store: windows
// over the model keep its keys from it, Escape closes one thing at a time, and a drop-down list keeps its own keys.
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
// A few lines of DOM: elements that hold their children, class, text and listeners; found by id or by class.
const g = globalThis as any;
const all: any[] = [];
const make = (tag: string): any => {
  const on: Record<string, ((e: any) => void)[]> = {};
  const cls = new Set<string>();
  const e: any = {
    tag, textContent: "", innerHTML: "", dataset: {}, style: {}, children: [] as any[], childNodes: [] as any[], attrs: {} as Record<string, string>, parent: null, title: "", hidden: false, checked: false, disabled: false,
    get className() { return [...cls].join(" "); },
    set className(v: string) { cls.clear(); for (const c of String(v).split(/\s+/).filter(Boolean)) cls.add(c); },
    classList: { add: (c: string) => cls.add(c), remove: (c: string) => cls.delete(c), toggle: (c: string, on?: boolean) => ((on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c), cls.has(c)), contains: (c: string) => cls.has(c) },
    setAttribute(k: string, v: string) { this.attrs[k] = v; },
    append(...c: any[]) { for (const x of c) { if (typeof x === "object") x.parent = this; this.children.push(x); } },
    prepend(...c: any[]) { for (const x of c) if (typeof x === "object") x.parent = this; this.children.unshift(...c); },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter((x: any) => x !== this); },
    addEventListener(t: string, f: (e: any) => void) { (on[t] ??= []).push(f); },
    removeEventListener() {},
    dispatchEvent(ev: any) { for (const f of on[ev.type] ?? []) f(ev); return true; },
    click(extra: any = {}) { for (const f of on.click ?? []) f({ type: "click", preventDefault() {}, stopPropagation() {}, ctrlKey: false, shiftKey: false, metaKey: false, ...extra }); },
    insertBefore(x: any, ref: any) { if (typeof x === 'object') x.parent = this; const i = this.children.indexOf(ref); this.children.splice(i < 0 ? this.children.length : i, 0, x); },
    replaceChildren(...c: any[]) { this.children = []; this.append(...c); },
    before() {}, after() {}, contains(x: any) { return x === this || walk(this).includes(x); }, closest(sel: string) { let n = this; while (n) { if (find({ children: [n] }, sel).length) return n; n = n.parent; } return null; },
    get isConnected() { let n = this; while (n.parent) n = n.parent; return n === g.document?.body; },
    get offsetParent() { return this.parent; }, offsetWidth: 60, offsetHeight: 20,
    focus() {},
    blur() {},
    scrollIntoView() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }),
    querySelector(sel: string) { return find(this, sel)[0] ?? null; },
    querySelectorAll(sel: string) { return find(this, sel); },
    text() { return [this.textContent, ...this.children.map((c: any) => (typeof c === "string" ? c : c.text()))].join(""); },
  };
  Object.defineProperty(e, "innerHTML", { get: () => "", set: () => { e.children = []; } });
  all.push(e);
  return e;
};
const walk = (e: any): any[] => e.children.filter((c: any) => typeof c === "object").flatMap((c: any) => [c, ...walk(c)]);
const find = (root: any, sel: string): any[] => {
  if (sel.includes(",")) return sel.split(",").flatMap((x) => find(root, x.trim()));
  const m = /^(\w+)?(?:\.([\w-]+))?(?:\[data-id="(.*)"\])?$/.exec(sel.replace(/:not\(.*\)/, ""));
  if (!m) return [];
  return walk(root).filter((x) => (!m?.[1] || x.tag === m[1]) && (!m?.[2] || x.classList.contains(m[2])) && (!m?.[3] || x.dataset.id === m[3]));
};
const byId = new Map<string, any>();
g.document = { createElement: make, body: make("body"), getElementById: (id: string) => (byId.has(id) ? byId.get(id) : (byId.set(id, make("div")), byId.get(id))), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, documentElement: make("html"), execCommand() {} };
g.window = { setTimeout: () => 0, clearTimeout() {}, innerWidth: 1400, innerHeight: 900, addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false }) };
g.addEventListener = () => {};
g.removeEventListener = () => {};
g.matchMedia = () => ({ matches: false, addEventListener() {} });
g.Event = class { constructor(public type: string) {} };
g.CSS = { escape: (s: string) => s };
g.innerWidth = 1400;
const stored = new Map<string, string>();
g.localStorage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) };
const any: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : k === Symbol.iterator ? undefined : any), apply: () => any, construct: () => any, set: () => true });
for (const k of ["navigator", "requestAnimationFrame", "HTMLElement", "HTMLInputElement", "getComputedStyle", "self", "location", "MutationObserver", "ResizeObserver"]) if (!(k in g)) g[k] = any;
g.innerHeight = 900;
try { Object.defineProperty(g, "navigator", { value: { userAgent: "node", maxTouchPoints: 0, platform: "Win32" }, configurable: true }); } catch {}
g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
g.cancelAnimationFrame = () => {};
g.window.setTimeout = setTimeout;
g.window.clearTimeout = clearTimeout;
// ---- a stand-in app: the app's selection rules, setTool back to Select, the real tools and engine
const kit = await import("./kit");
const { regenerate } = await import("../src/kernel/engine");
const { DocStore } = await import("../src/doc/store");
const T = await import("three");
const ST = await import("../src/tools/select");
const TOOL = await import("../src/tools/tool");
const { App } = await import("../src/app");

function makeApp(features: any[] = []) {
  const store = new DocStore();
  store.doc = { ...store.doc, features: structuredClone(features) };
  let result: any = null;
  const log = { panel: null as any, hints: [] as (string | null)[], toasts: [] as string[], tools: [] as any[], unknown: new Set<string>(), menus: [] as any[] };
  const vertexOf = (body: string, v: number) => {
    const b = result?.bodies.find((x: any) => x.id === body);
    return b?.vertices ? b.vertices[v] : undefined;
  };
  const view: any = new Proxy(
    {
      get bodyList() { return result?.bodies ?? []; },
      body: (id: string) => result?.bodies.find((b: any) => b.id === id),
      isHidden: (id: string) => (store.doc.hidden ?? []).includes(id),
      vertexOf,
      planeOf: (id: string) => result?.planes?.find((p: any) => p.id === id)?.plane ?? ({ XY: kit.XY(), XZ: kit.XZ(), YZ: kit.YZ() } as any)[id],
      axisOf: (id: string) => result?.axes?.find((p: any) => p.id === id),
      planeShownAt: () => null,
      clearHelpers() {},
      profileList: () => [],
      facesAt: () => [],
      thinProfileNear: () => null,
      selectThrough: false,
      canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 1000 }), style: {} },
      toScreen: (p: number[]) => [p[0] * 10, p[1] * 10],
      setOriginPlanesVisible() {},
      requestRender() {},
      cam: new Proxy({ worldPerPixel: () => 0.1, viewDir: () => new T.Vector3(-0.5, -0.6, -0.62).normalize(), camera: any }, { get: (t, k) => (k in t ? (t as any)[k] : any) }),
      construction: { planes: [], axes: [] },
    },
    { get: (t, k) => (k in t ? (t as any)[k] : (log.unknown.add("view." + String(k)), any)) },
  );
  const ui: any = new Proxy(
    {
      showPanel: (p: any) => (log.panel = p),
      setHint: (h: string | null) => log.hints.push(h),
      toast: (s: string) => log.toasts.push(s),
      setTools: (t: any) => (log.tools = t),
      setBottom() {},
      menu: (_x: number, _y: number, rows: any) => log.menus.push(rows),
    },
    { get: (t, k) => (k in t ? (t as any)[k] : (log.unknown.add("ui." + String(k)), any)) },
  );
  let tool: any = null;
  let select: any = null;
  let pending: Promise<any> = Promise.resolve();
  const sketchCurves = (id: string) => (store.find<any>(id)?.entities ?? []);
  /** The app's apply(): the result shown, the selection filtered as the app does. */
  let made: any = null;
  const apply = (r: any, features: any[], from = false) => {
    const was = from ? new Map(app.selection.flatMap((s: any) => (s.kind === "face" || s.kind === "edge" ? [[s.body, view.body(s.body)]] : []))) : null;
    result = r;
    if (was?.size)
      app.selection = app.selection.flatMap((s: any) => {
        const old: any = was.get(s.body), now = view.body(s.body);
        if (!old || !now || old === now || (s.kind !== "face" && s.kind !== "edge")) return [s];
        const i = TOOL.samePickIn(old, now, s);
        return i < 0 ? [] : [s.kind === "face" ? { ...s, face: i } : { ...s, edge: i }];
      });
    app.selection = app.selection.filter((s: any) => {
      if (s.kind === "profile" || s.kind === "curve" || s.kind === "point") return features.some((f: any) => f.id === s.sketch);
      if (s.kind === "plane" || s.kind === "axis") return !!view.planeOf(s.id) || !!view.axisOf(s.id);
      if (s.kind === "image") return features.some((f: any) => f.id === s.id);
      if (s.kind === "origin") return true;
      const b = view.body(s.body);
      if (!b) return false;
      if (s.kind === "face") return s.face < b.faces.length;
      if (s.kind === "edge") return s.edge < b.edges.length;
      if (s.kind === "vertex") return !!vertexOf(s.body, s.vertex);
      return true;
    });
    tool?.refresh?.();
  };
  const app: any = new Proxy(
    {
      store, view, ui,
      kernel: { idle: false, regenerate },
      get result() { return result; },
      selection: [] as any[],
      setSelection(sel: any[]) {
        app.selection = sel;
        if (tool === select) select.refresh();
      },
      setHover() {},
      light() {},
      refreshUndo() {},
      setTool(t: any) {
        const next = t ?? select;
        const leaving = tool !== select;
        tool?.exit?.();
        tool = next;
        next.enter?.();
        if (leaving && next === select) regen();
      },
      preview(fs: any[]) {
        const p = pending.then(async () => {
          const r = await regenerate(structuredClone(fs));
          apply(r, fs);
          return r;
        });
        pending = p;
        return p;
      },
      sketchPlane: (id: string) => result?.sketchPlanes?.[id] ?? store.find<any>(id)?.plane,
      sketchCurves,
      sketchFeature: (id: string) => store.find<any>(id),
      mainTools: () => App.prototype.mainTools.call(app),
      get selectTool() { return select; },
      bottomTools: () => [],
      firstShape: () => false,
      revealInItems() {},
      isolate() {},
    } as any,
    { get: (t, k) => (k in t ? (t as any)[k] : k in App.prototype && typeof (App.prototype as any)[k] === "function" ? (App.prototype as any)[k] : (log.unknown.add("app." + String(k)), () => undefined)) },
  );
  (log as any).started = null;
  const regen = () => {
    const fs = store.doc.features;
    pending = pending.then(async () => {
      if (fs !== store.doc.features) return;
      const r = await regenerate(structuredClone(fs as any[]));
      const from = result === made;
      made = r;
      apply(r, fs as any[], from);
    });
    return pending;
  };
  store.onChange(() => regen());
  select = new ST.SelectTool(app);
  tool = select;
  const settle = async () => {
    for (let i = 0; i < 6; i++) {
      await pending;
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  const flat = (its: any[]): any[] => its.flatMap((i: any) => [i, ...flat(i.children ?? [])]);
  const actions = () => flat(log.tools ?? []).filter((i: any) => !String(i.id).startsWith("---"));
  const act = (id: string) => {
    const a = actions().find((i: any) => i.id === id || i.label === id);
    if (!a) throw new Error(`no action ${id}: ${actions().map((i: any) => i.id).join(",")}`);
    return a;
  };
  const run = (id: string) => act(id).run();
  const key = (k: string, extra: any = {}) => tool?.key?.({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, preventDefault() {}, stopPropagation() {}, ...extra });
  const pick = (sel: any[]) => app.setSelection(sel);
  const faceWhere = (body: string, test: (f: any) => boolean) => view.body(body)?.faces.findIndex(test);
  const edgeWhere = (body: string, test: (e: any) => boolean) => view.body(body)?.edges.findIndex(test);
  const docKey = () => JSON.stringify(store.doc);
  return {
    app, store, log, view, settle, regen, actions, act, run, key, pick, faceWhere, edgeWhere, docKey,
    get tool() { return tool; }, get select() { return select; }, get result() { return result; },
    build: async () => { await regen(); await settle(); select.refresh(); },
    escape: () => { const t = tool; if (t?.key?.({ key: "Escape", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, preventDefault() {}, stopPropagation() {} })) return true; if (t?.cancel) return t.cancel(); log.panel?.onCancel?.(); return false; },
  };
}
// ---- the app's keys: the window's listeners as the page runs them (capture first, then the rest in the order they
// were added: the orbit-centre button, the app's own keys, Help)
const { check, done } = kit;
const { KeyRunner } = await import("../src/ui/keymap");
type L = { f: (e: any) => void; cap: boolean };
const winKeys: L[] = [];
g.document.querySelector = (sel: string) => g.document.body.querySelector(sel);
g.document.querySelectorAll = (sel: string) => g.document.body.querySelectorAll(sel);
g.addEventListener = g.window.addEventListener = (t: string, f: any, cap?: boolean) => t === "keydown" && winKeys.push({ f, cap: !!cap });
g.removeEventListener = g.window.removeEventListener = (t: string, f: any) => {
  const i = winKeys.findIndex((x) => x.f === f);
  if (i >= 0) winKeys.splice(i, 1);
};
const mk = g.document.createElement;
g.document.createElement = (t: string) => {
  const e = mk(t);
  if (t === "canvas") e.getContext = () => any;
  return e;
};
const h = makeApp(kit.block("B", 10, 10, 10));
const app = h.app;
const body = g.document.body;
Object.defineProperty(app, "tool", { get: () => h.tool });
app.keyRunner = new KeyRunner(() => App.prototype.keyCommands.call(app), () => "model");
app.input = { dragging: false, breakDrag() {} };
app.sentence = { typeMain: () => false };
app.pointerAt = null;
app.ui.offered = () => [];
app.kernel.health = async () => [];
await h.build();
const { PivotButton } = await import("../src/ui/pivot");
const pivot: any = new PivotButton({ canvas: { addEventListener() {}, style: {} }, overlay: { add() {} }, frameHooks: new Set(), cam: { pivot: null }, requestRender() {} } as any, () => {});
g.window.addEventListener("keydown", (e: any) => (App.prototype as any).onKey.call(app, e));
const { HelpPanel } = await import("../src/ui/help");
const help: any = new HelpPanel();
app.help = help;
/** A key pressed with the focus on `target` (the page by default). */
const press = (key: string, extra: any = {}) => {
  let stopped = false, now = false;
  const ev = { key, target: body, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, preventDefault() {}, stopPropagation: () => (stopped = true), stopImmediatePropagation: () => (stopped = now = true), ...extra };
  for (const phase of [true, false]) {
    if (stopped && !phase) break;
    for (const l of [...winKeys]) if (l.cap === phase && !now) l.f(ev);
  }
};
const bodies = () => h.result.bodies.map((b: any) => b.id).join(",");
const pickB = () => h.pick([{ kind: "body", body: "B" }]);

// Print / Share open: Delete with the body picked deleted it behind the window, and Escape only let go of the pick.
{
  pickB();
  await app.printShare();
  check("Print / Share is open", !!body.querySelector(".print-share"));
  for (const k of ["Delete", "Backspace", "x", "e"]) press(k);
  press("z", { ctrlKey: true });
  await h.settle();
  check("keys under Print / Share: the body is still there, still picked", bodies() === "B" && h.store.doc.features.length === 2 && app.selection.length === 1, [bodies(), h.store.doc.features.length, app.selection]);
  press("Escape");
  check("Escape closes Print / Share and leaves the pick", !body.querySelector(".print-share") && app.selection.length === 1, app.selection);
  press("Escape");
  check("Escape again lets go of the pick", app.selection.length === 0);
}
// Print / Share's check names a body as Items does, and says when every body is hidden.
{
  const was = app.kernel.health;
  const sick = { id: "B", name: "Extrude 1", healthy: false, valid: true, openEdges: 4, thin: false, pinched: false, solids: 1, box: [[0, 0, 0], [10, 10, 10]] };
  app.kernel.health = async () => [sick];
  h.store.doc.names = { B: "Lid" };
  await app.printShare();
  const lines = () => (body.querySelector(".print-check")?.children ?? []).map((c: any) => c.text());
  const said = lines()[0] ?? "";
  check("Print / Share: a body renamed Lid in Items is called Lid", said.startsWith("Lid: it is not closed"), said);
  press("Escape");
  h.store.doc.hidden = ["B"];
  await app.printShare();
  const hid = lines().join("|");
  check("Print / Share with every body hidden says so", hid === "Nothing to print: every body is hidden.", hid);
  press("Escape");
  h.store.doc.hidden = [];
  h.store.doc.names = {};
  app.kernel.health = was;
}
// A window of fields whose text was tapped beside its boxes (the focus on the page): Backspace deleted the picked body.
{
  pickB();
  const back = make("div");
  back.className = "dialog-back";
  body.append(back);
  press("Backspace");
  press("Delete");
  await h.settle();
  check("Backspace and Delete with a window open: the body behind it stays", bodies() === "B" && app.selection.length === 1, bodies());
  back.remove();
  h.pick([]);
}
// The Technical Sheet open: Delete deleted the picked body behind it, X opened the command search over it.
{
  const { openSheet } = await import("../src/bim/sheet");
  pickB();
  void openSheet(app).catch(() => {});
  await h.settle();
  check("the Technical Sheet is open", !!body.querySelector(".bim-sheet"));
  for (const k of ["Delete", "x", "s", "?"]) press(k);
  press("a", { ctrlKey: true });
  await h.settle();
  check("keys under the Technical Sheet: the body is still there, nothing opened over it", bodies() === "B" && !body.querySelector(".cmd-search") && body.querySelectorAll(".dialog-back").length === 0, [bodies(), body.children.map((c: any) => c.className)]);
  let saved = 0;
  const save = app.save;
  app.save = () => saved++;
  press("s", { ctrlKey: true });
  app.save = save;
  check("Ctrl+S under the Technical Sheet still saves", saved === 1);
  press("Escape");
  check("Escape closes the Technical Sheet and leaves the pick", !body.querySelector(".bim-sheet") && app.selection.length === 1);
  h.pick([]);
}
// Help open: Escape closed it and let go of the pick as well.
{
  pickB();
  help.toggle(true);
  press("Escape");
  check("Help open, Escape: Help closes, the pick stays", !help.isOpen && app.selection.length === 1, app.selection);
  press("Escape");
  check("Escape again lets go of the pick", app.selection.length === 0);
}
// Choosing the orbit centre: Escape stopped choosing and let go of the pick as well.
{
  pickB();
  pivot.setChoosing(true);
  press("Escape");
  check("choosing the orbit centre, Escape: stops choosing, the pick stays", !pivot.choosing && app.selection.length === 1, app.selection);
  h.pick([]);
}
// A drop-down list with the focus: its own keys (a letter to find an item, the arrows, Backspace) stay with it; in a
// sketch, T on a pattern's Between / Total list switched to Trim and Backspace deleted the picked curves.
{
  const seen: string[] = [];
  const t = { key: (e: any) => (seen.push(e.key), true) };
  h.app.setTool(t);
  const list = make("select");
  list.tagName = "SELECT";
  for (const k of ["t", "B", " ", "ArrowDown", "Backspace", "Delete", "Home"]) press(k, { target: list });
  check("letters, arrows, Space, Backspace and Delete on a list: not the tool's", seen.length === 0, seen);
  for (const k of ["Enter", "Escape", "5"]) press(k, { target: list });
  check("Enter, Escape and a number on a list: still the tool's", seen.join(" ") === "Enter Escape 5", seen);
  h.app.setTool(null);
}
// Text typed straight after placing it in a sketch, with a shortcut set by hand: with Line given K, "Kettle" switched to
// Line at the K and lost the l (Line's old key).
{
  const { customKeys } = await import("../src/ui/keymap");
  const { SketchTool } = await import("../src/tools/sketch");
  const box = make("span");
  box.value = "";
  box.setSelectionRange = () => {};
  const find = g.document.querySelector;
  g.document.querySelector = (sel: string) => (sel === "#panel .text-input" ? box : find(sel));
  const ran: string[] = [];
  app.ui.offered = () => [{ id: "line", label: "Line", run: () => ran.push("Line") }];
  app.keyRunner = new KeyRunner(() => App.prototype.keyCommands.call(app), () => (h.tool instanceof SketchTool ? "sketch" : "model"));
  const t: any = new SketchTool(app, { plane: kit.XY(), kind: "text" });
  t.enter = t.exit = t.refreshPreview = () => {};
  h.app.setTool(t);
  t.pts = [[0, 0]];
  customKeys.set("sketch:Line", "K");
  for (const ch of "Kettle") press(ch);
  check("Line given K, \"Kettle\" typed as a placed text: all of it is the text, no tool switched", box.value === "Kettle" && !ran.length && t.kind === "text", [box.value, ran]);
  customKeys.set("sketch:Line", null);
  g.document.querySelector = find;
  app.ui.offered = () => [];
  h.app.setTool(null);
}
// A size typed while drawing a line, with a shortcut set by hand: with Spline given Q, "25 in" lost its i (Spline's old
// key).
{
  const { customKeys } = await import("../src/ui/keymap");
  const { SketchTool } = await import("../src/tools/sketch");
  app.keyRunner = new KeyRunner(() => App.prototype.keyCommands.call(app), () => (h.tool instanceof SketchTool ? "sketch" : "model"));
  const t: any = new SketchTool(app, { plane: kit.XY(), kind: "line" });
  t.enter = t.exit = t.refreshPreview = t.setHint = t.applyLock = () => {};
  h.app.setTool(t);
  t.pts = [[0, 0]];
  customKeys.set("sketch:Spline", "Q");
  for (const ch of "25 in") press(ch);
  check("Spline given Q, \"25 in\" typed while drawing a line: all of it is the size", t._typing?.text === "25 in" && t.kind === "line", [t._typing?.text, t.kind]);
  customKeys.set("sketch:Spline", null);
  h.app.setTool(null);
}
// Ctrl+Z and Ctrl+Y with a drag still going (the button held): the view's drag is broken off before the step is undone.
{
  const was = app.input;
  const told: string[] = [];
  app.input = { dragging: false, breakDrag: () => told.push("break") };
  press("z", { ctrlKey: true });
  press("y", { ctrlKey: true });
  await h.settle();
  check("Ctrl+Z, Ctrl+Y: the drag under way broken off first", told.join() === "break,break", told);
  app.input = was;
}
// A window of fields tapped beside its boxes: the window itself takes the focus (it can: tabIndex -1), so Escape goes
// to it and closes it. (The focus went to the page, and Escape did nothing until a box was tapped again.)
{
  const { UI } = await import("../src/ui/ui");
  let got: any = "open";
  void UI.prototype.dialog.call({}, "Rename", [{ key: "name", label: "Name", value: "B" }]).then((v: any) => (got = v));
  const back = body.children.find((c: any) => c.classList?.contains("dialog-back"));
  const form = back?.children.find((c: any) => c.classList?.contains("dialog"));
  check("a window of fields can take the focus itself", form?.tabIndex === -1, form?.tabIndex);
  form?.dispatchEvent({ type: "keydown", key: "Escape", target: form, preventDefault() {}, stopPropagation() {} });
  await h.settle();
  check("Escape with the window itself focused closes it", got === null && !body.children.includes(back), got);
}
// Items, Rename: OK with the name left as it was stores no name of the body's own (it stopped following its step's
// name); a new name is stored.
{
  const rename = (App.prototype as any).renameItem;
  const fake: any = { store: h.store, ui: { dialog: async (_t: string, f: { value: string }[]) => ({ name: f[0].value }) } };
  const before = JSON.stringify(h.store.doc.names ?? {});
  await rename.call(fake, "B", "Block", true);
  check("Rename with the name unchanged: no name of its own stored", JSON.stringify(h.store.doc.names ?? {}) === before, h.store.doc.names);
  fake.ui.dialog = async () => ({ name: "Lid" });
  await rename.call(fake, "B", "Block", true);
  check("a new name is stored", h.store.doc.names?.B === "Lid", h.store.doc.names);
  h.store.commit((d: any) => (d.names = {}));
}
// The number keys for Front, Top and the other fixed views (Ctrl or Alt + 2 to 7) show them flat until the view is
// turned, as the view cube and the Views list do; 1, the default view, in perspective again. (They stayed in perspective.)
{
  const { CameraController } = await import("../src/view/camera");
  const cam = new CameraController(1.5);
  cam.animate = false;
  const host = { view: { cam, fitAll() {}, requestRender() {} } };
  const byNumber = (App.prototype as any).viewByNumber;
  byNumber.call(host, 4);
  const top = { ortho: cam.ortho, flat: cam.flatForNow };
  cam.orbit(30, 0);
  const turned = cam.ortho;
  byNumber.call(host, 2);
  byNumber.call(host, 1);
  check("Top by its number key: flat until turned, then in perspective", top.ortho && top.flat && !turned, { top, turned });
  check("1 after Front: the default view, in perspective", !cam.ortho, cam.ortho);
}
// Ctrl+S with the cursor in a size box saves the project (it went to the browser's Save Page window). Ctrl+F there is
// left to the browser.
{
  const box = g.document.createElement("input");
  box.tagName = "INPUT";
  body.append(box);
  let saved = 0;
  const save = app.save;
  app.save = () => saved++;
  let stopped = false;
  press("s", { ctrlKey: true, target: box, preventDefault: () => (stopped = true) });
  let found = false;
  press("f", { ctrlKey: true, target: box, preventDefault: () => (found = true) });
  app.save = save;
  check("Ctrl+S in a size box saves the project", saved === 1 && stopped, { saved, stopped });
  check("Ctrl+F in a size box is the browser's", !found);
  box.remove();
}
// Space or Enter with the focus left on a button clicked with the mouse (Undo): the button is not clicked again. One
// reached with Tab still is.
{
  const btn = g.document.createElement("button");
  btn.tagName = "BUTTON";
  body.append(btn);
  const kept = (key: string) => {
    let stopped = false;
    press(key, { target: btn, preventDefault: () => (stopped = true) });
    return stopped;
  };
  app.clickedButton = btn;
  const space = kept(" ");
  const enter = kept("Enter");
  check("a button clicked with the mouse: Space and Enter do not click it again", space && enter, { space, enter });
  press("Tab");
  const tabbed = [kept(" "), kept("Enter")];
  check("the same button reached with Tab: Space and Enter click it", !tabbed[0] && !tabbed[1], tabbed);
  btn.remove();
}
// Ctrl+Z in the middle of a drag in a tool that takes the drag back itself (Edit Freeform's points being dragged):
// only the drag goes. (The tool's own Undo ran after it and took back the edit before the drag as well.)
{
  const was = app.input;
  const undone: string[] = [];
  const t = { id: "stand-in", enter() {}, exit() {}, undo: () => (undone.push("edit"), true), breakOff() {} };
  h.app.setTool(t);
  app.input = { dragging: true, breakDrag: () => (undone.push("drag"), true) };
  press("z", { ctrlKey: true });
  await h.settle();
  check("Ctrl+Z mid-drag: the drag taken back, not the edit before it", undone.join() === "drag", undone);
  app.input = { dragging: false, breakDrag: () => false };
  press("z", { ctrlKey: true });
  await h.settle();
  check("Ctrl+Z after it: the edit before", undone.join() === "drag,edit", undone);
  app.input = was;
  h.app.setTool(null);
}
done();
