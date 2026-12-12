// Run: npx tsx tests/projectlife.test.ts
// A project's life on this device, on a stand-in app: the real project store and library, and the app's own code for
// New project, opening a kept project or a file and keeping the open one (App's switchProject, newProject,
// keepInLibrary, attachLibrary, open), on a fake browser storage that can refuse writes as a full device does. After
// each sequence the fake storage is read back and held to what must be there.
import { register } from "node:module";
register(
  "data:text/javascript," +
    encodeURIComponent(`export async function resolve(s, c, n) {
  if (s === "opentype.js") return { url: "data:text/javascript,export const parse = () => null; export default {}", shortCircuit: true };
  if ((s === "./ui/library" || s === "./ui/library.ts") && c.parentURL && c.parentURL.includes("/src/app.ts")) return { url: "data:text/javascript,export function showLibrary(...a){ globalThis.__lib = a; }", shortCircuit: true };
  if ((s === "./io/save" || s === "./io/save.ts") && c.parentURL && c.parentURL.includes("/src/app.ts")) return { url: "data:text/javascript,export function saveFile(b, n){ (globalThis.__saved ??= []).push([n, b]); }", shortCircuit: true };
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
const ls = new Map<string, string>();
const inputs: any[] = [];
g.document = new Proxy({ body: el(), querySelector: () => null, querySelectorAll: () => [], activeElement: null, visibilityState: "visible", createElement: (t: string) => { const e = el(); if (t === "input") inputs.push(e); return e; }, getElementById: () => el(), addEventListener() {}, removeEventListener() {} }, { get: (t, k) => (k in t ? (t as any)[k] : any) });

// The page's own waits (the autosave's): run by hand, so a change can be left unsaved on purpose.
let now = 0;
let timers: { id: number; at: number; fn: () => void }[] = [];
let nextTimer = 1_000_000;
const turns = async (n = 40) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};
const tick = async (ms: number) => {
  const end = now + ms;
  for (;;) {
    timers.sort((a, b) => a.at - b.at);
    const t = timers[0];
    if (!t || t.at > end) break;
    timers.shift();
    now = t.at;
    t.fn();
    await turns();
  }
  now = end;
  await turns();
};
const realClear = clearTimeout;
g.clearTimeout = (id: any) => (typeof id === "number" && id >= 1_000_000 ? (timers = timers.filter((t) => t.id !== id)) : realClear(id));
g.window = new Proxy({ innerWidth: 1400, innerHeight: 900, devicePixelRatio: 1, addEventListener() {}, removeEventListener() {}, setTimeout: (fn: () => void, ms = 0) => (timers.push({ id: nextTimer, at: now + ms, fn }), nextTimer++), clearTimeout: g.clearTimeout }, { get: (t, k) => (k in t ? (t as any)[k] : any) });
g.innerWidth = 1400;
g.innerHeight = 900;
g.localStorage = { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => ls.set(k, v), removeItem: (k: string) => ls.delete(k) };
if (!("navigator" in g) || !g.navigator?.userAgent) g.navigator = { userAgent: "node", maxTouchPoints: 0 };
g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
g.cancelAnimationFrame = () => {};
for (const k of ["MutationObserver", "ResizeObserver", "matchMedia", "HTMLElement", "HTMLInputElement", "getComputedStyle", "self", "location", "Image", "CanvasTexture"]) if (!(k in g)) g[k] = any;

// A fake IndexedDB, shared by every "tab" on the device. Transactions on a database run one after another, as the
// browser runs them; a write is refused when the project store would go over `quota` characters.
const dbs = new Map<string, Map<string, unknown>>();
const idb = { quota: Infinity };
const later = (fn: () => void) => setImmediate(fn);
const size = (kv: Map<string, unknown>) => [...kv.values()].reduce((s: number, v) => s + (typeof v === "string" ? v.length : 1000), 0);
const busy = new Map<string, Promise<void>>();
g.indexedDB = {
  open(name: string) {
    const req: any = {};
    later(() => {
      if (!dbs.has(name)) dbs.set(name, new Map());
      const kv = dbs.get(name)!;
      req.result = {
        createObjectStore() {},
        transaction() {
          const t: any = {};
          let finish!: () => void;
          const turn = busy.get(name) ?? Promise.resolve();
          busy.set(name, turn.then(() => new Promise<void>((r) => (finish = r))));
          const puts = new Map<string, unknown>();
          const dels = new Set<string>();
          const reqs: any[] = [];
          let open = 0;
          let started = false;
          const end = () => {
            if (open > 0) return;
            later(() => {
              if (open > 0) return;
              const after = new Map(kv);
              for (const [k, v] of puts) after.set(k, v);
              for (const k of dels) after.delete(k);
              if (puts.size && name === "supergeometry" && size(after) > idb.quota) {
                for (const r of reqs) r.onerror?.();
                t.onabort?.();
              } else {
                for (const [k, v] of puts) kv.set(k, v);
                for (const k of dels) kv.delete(k);
                for (const r of reqs) r.onsuccess?.();
                t.oncomplete?.();
              }
              finish();
            });
          };
          const run = (fn: () => void) => {
            open++;
            void turn.then(() => later(() => (fn(), open--, end())));
          };
          if (!started) (started = true), void turn.then(() => later(() => end()));
          t.objectStore = () => ({
            get(k: string) {
              const r: any = {};
              run(() => ((r.result = puts.has(k) ? puts.get(k) : dels.has(k) ? undefined : kv.get(k)), r.onsuccess?.()));
              return r;
            },
            put(v: unknown, k: string) {
              const r: any = {};
              reqs.push(r);
              run(() => (puts.set(k, v), dels.delete(k)));
              return r;
            },
            delete(k: string) {
              const r: any = {};
              reqs.push(r);
              run(() => (dels.add(k), puts.delete(k)));
              return r;
            },
          });
          t.abort = () => (open = -1e9);
          return t;
        },
      };
      req.onsuccess?.();
    });
    return req;
  },
};
const kv = () => {
  if (!dbs.has("supergeometry")) dbs.set("supergeometry", new Map());
  return dbs.get("supergeometry")! as Map<string, string>;
};

const { check, done } = await import("./kit");
const { DocStore } = await import("../src/doc/store");
const { App } = await import("../src/app");

const ext = (id: string, d = 10): any => ({ id, name: id, type: "extrude", source: { kind: "profile", sketch: "s", regions: [] }, distance: d, mode: "new" });
const stl = (id: string, chars: number): any => ({ id, name: id, type: "import", format: "stl", fileName: id + ".stl", data: "x".repeat(chars) });
const steps = (text: string | undefined) => (text ? (JSON.parse(text).features as { id: string }[]).map((f) => f.id).join(",") : "<none>");
const listed = () => (JSON.parse(kv().get("library") ?? "[]") as { id: string; name: string }[]).map((e) => e.id);

/** A tab: the store and the app's own library code on it; the rest of the app does nothing. */
async function tab() {
  const store = new DocStore();
  const log = { toasts: [] as string[], asks: [] as string[] };
  const own = new Set(["downloadKept", "save", "deliver", "switchProject", "newProject", "attachLibrary", "keepInLibrary", "showProjects", "openKept", "open", "viewPicture", "tutorialOffered"]);
  const app: any = new Proxy(
    {
      store,
      ui: new Proxy({ toast: (s: string) => log.toasts.push(s), ask: async (t: string) => (log.asks.push(t), "ok"), dialog: async () => app.answer }, { get: (t, k) => (k in t ? (t as any)[k] : any) }),
      view: new Proxy({ snapshot: () => "data:image/jpeg;base64," + "P".repeat(2000), cam: any }, { get: (t, k) => (k in t ? (t as any)[k] : any) }),
      kernel: { running: false, newProject() {}, stop: async () => {} },
      updates: { check() {} },
      selectTool: { id: "select" },
      builtOnce: true,
      projectId: null,
      projectKept: false,
      setTool() {},
      setSection() {},
      isolate() {},
      fit() {},
      showKept: async () => {},
    } as any,
    { get: (t, k) => (k in t ? (t as any)[k] : own.has(k as string) ? (App.prototype as any)[k] : k in App.prototype ? () => undefined : undefined) },
  );
  app.tool = app.selectTool;
  await store.load();
  await app.attachLibrary();
  await turns();
  const call = (m: string, ...a: unknown[]) => (App.prototype as any)[m].apply(app, a);
  return { app, store, log, call };
}

{
  // The device's storage nearly full and a big project open: its newest work cannot go into its library copy. New
  // project went ahead all the same (and said it was kept), and the new project's autosave went over that work.
  kv().clear();
  const t = await tab();
  idb.quota = 350_000;
  t.store.add(stl("mesh", 200_000));
  t.store.add(ext("e1"));
  await tick(3000);
  const id = t.app.projectId;
  await t.call("newProject");
  await tick(3000);
  const kept = [...kv().entries()].some(([k, v]) => (k === "autosave" || k.startsWith("project:")) && steps(v) === "mesh,e1");
  check("storage full: New project leaves the open one open, says so, and its work is still on the device", t.app.projectId === id && steps(JSON.stringify(t.store.doc)) === "mesh,e1" && kept && t.log.asks.length === 1 && !t.log.toasts.length, { id: t.app.projectId === id, asks: t.log.asks, toasts: t.log.toasts, keys: [...kv().keys()] });
  // Room again: it goes.
  idb.quota = Infinity;
  await t.call("newProject");
  await tick(3000);
  check("...and with room again, New project keeps it and opens a new one", t.app.projectId !== id && steps(kv().get(`project:${id}`)) === "mesh,e1" && listed().includes(id), { listed: listed() });
}
{
  // A project that can never fit on the device: New project and Open were refused every time. A way out is offered,
  // in words that say its newest changes are lost; taken, the new project opens.
  kv().clear();
  const t = await tab();
  idb.quota = 350_000;
  t.store.add(stl("mesh", 400_000));
  t.store.add(ext("e1"));
  await tick(3000);
  const id = t.app.projectId;
  let offered: { id: string; label: string }[] = [];
  let note = "";
  t.app.ui.ask = async (_t: string, n: string, choices: { id: string; label: string }[]) => ((note = n), (offered = choices), offered.find((c) => /leave/i.test(c.label))?.id ?? "ok");
  await t.call("newProject");
  await tick(3000);
  idb.quota = Infinity;
  const leave = offered.find((c) => /leave/i.test(c.label));
  check("a project too big to keep: leaving it anyway is offered, saying its newest changes are lost", !!leave && /lost/.test(leave.label + note) && offered.length === 2, offered);
  check("...and taken, the new project opens (no word that the old one is kept)", t.app.projectId !== id && !t.store.features.length && !t.log.toasts.some((s) => /is kept/.test(s)), { id: t.app.projectId, toasts: t.log.toasts });
}

{
  // Two tabs change the list of projects at the same moment: a project deleted in one while another is kept in the
  // other, both tabs put away as the browser closes. Each read the list, then wrote it back as it had read it.
  const one = await import("../src/doc/library.ts?tab=1");
  const two = await import("../src/doc/library.ts?tab=2");
  const doc = (n: string) => JSON.stringify({ format: "super", version: 2, name: n, features: [ext(n)] });
  kv().clear();
  await one.keepProject("X", "X", doc("X"));
  await one.keepProject("Y", "Y", doc("Y"));
  await Promise.all([one.forgetProject("X"), two.keepProject("Z", "Z", doc("Z"))]);
  await Promise.all([one.keepProject("Y", "Y", doc("Y")), two.keepProject("W", "W", doc("W"))]);
  const ids = listed().sort().join();
  check("two tabs change the list at once: every change is in it (X deleted, W and Z new), each with its project", ids === "W,Y,Z" && listed().every((id) => kv().has(`project:${id}`)), ids);
}

{
  // The open project's copy kept, but not on the list of projects (the list damaged, or another project's only):
  // an empty project opened under its id, and its first change went over that copy.
  for (const list of ["{damaged", JSON.stringify([{ id: "Q", name: "Q", modified: 1, size: 1 }])]) {
    kv().clear();
    const was = JSON.stringify({ format: "super", version: 2, name: "X", features: [ext("x1")] });
    kv().set("library", list);
    kv().set("library-current", "X");
    kv().set("project:X", was);
    const t = await tab();
    const opened = steps(JSON.stringify(t.store.doc));
    t.store.add(ext("x2"));
    await tick(3000);
    await t.call("showProjects");
    check(`the open project's copy not on the list (${list.slice(0, 9)}): it opens, its work is kept, and it is listed again`, opened === "x1" && t.app.projectId === "X" && steps(kv().get("project:X")) === "x1,x2" && listed().includes("X"), { opened, x: steps(kv().get("project:X")), listed: listed() });
  }
}

{
  // Projects with big imports opened one after another: each one left's imports stayed in memory (held for undo steps
  // that were gone), 20 MB more for each project here.
  const { setFlagsFromString } = await import("node:v8");
  const { runInNewContext } = await import("node:vm");
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void;
  const heap = () => (gc(), process.memoryUsage().heapUsed / 1e6);
  kv().clear();
  const t = await tab();
  const before = heap();
  for (let p = 0; p < 4; p++) {
    t.store.add({ ...stl(`mesh${p}`, 0), data: String.fromCharCode(97 + p).repeat(20_000_000) });
    t.store.add(ext("e1"));
    t.store.add(ext("e2"));
    await tick(3000);
    await t.call("newProject");
    await tick(3000);
    kv().clear();
  }
  const grew = heap() - before;
  check("four projects with 20 MB imports opened one after another: their imports are not all kept in memory", grew < 30, `${grew.toFixed(0)} MB`);
  t.store.undo();
  check("...and undo in the new project reaches none of their steps", t.store.doc.features.length === 0 && !t.store.canUndo);
}

{
  // What says which builds are kept, damaged (null): deleting a project in File → Open threw half way (its card
  // stayed), and no build was kept from then on.
  for (const bad of ["null", "5"]) {
    kv().clear();
    ls.set("supergeometry.built.v1", bad);
    const t = await tab();
    t.store.add(ext("a"));
    await t.call("newProject");
    const old = listed()[0];
    await t.call("showProjects");
    let err = "";
    try {
      await (globalThis as any).__lib[2].remove(old);
    } catch (e) {
      err = String(e);
    }
    check(`builds kept saved as ${bad}: a project deleted in File → Open goes, with nothing thrown`, !err && !listed().includes(old) && !kv().has(`project:${old}`), err);
  }
  ls.delete("supergeometry.built.v1");
}

{
  // The open project renamed in File → Open, then its Download tapped there: the file had the old name, and the
  // project in it was as it was when the window opened.
  kv().clear();
  const t = await tab();
  t.store.add(ext("a"));
  await tick(500);
  await t.call("showProjects");
  const act = (globalThis as any).__lib[2];
  t.app.answer = { name: "Bracket" };
  await act.rename(t.app.projectId, "Untitled");
  (globalThis as any).__saved = [];
  act.download(t.app.projectId);
  await turns();
  const [name, blob] = (globalThis as any).__saved[0] ?? [];
  const inside = blob ? JSON.parse(await blob.text()).name : null;
  check("the open project renamed in File → Open and downloaded there: the file has its new name, inside too", name === "Bracket.super" && inside === "Bracket", { name, inside });
}

{
  // Section View turned off in one project, then another opened: tapping Section View there brought back the cut of
  // the first.
  kv().clear();
  const t = await tab();
  for (const m of ["setSection", "toggleSection"]) t.app[m] = (App.prototype as any)[m];
  Object.assign(t.app, { section: null, lastSection: null, selection: [], refreshTools() {} });
  t.app.setSection({ plane: { origin: [0, 0, 5], xDir: [1, 0, 0], normal: [0, 0, 1] }, offset: 3, flipped: false });
  t.app.toggleSection();
  const kept = !!t.app.lastSection;
  await t.call("switchProject", { format: "super", version: 2, name: "Other", units: "mm", features: [], variables: [], pins: [], hidden: [], names: {} }, "other");
  t.app.toggleSection();
  check("Section View off, another project opened, Section View on: no cut of the first project's", kept && t.app.section === null, t.app.section);
}

{
  // A project's build still under way (or still waiting for the engine to start) when another project is opened,
  // and finished all the same: its bodies were shown in the project now open until that one's own were built, and
  // the new project was taken for built (it was not shown as it was last built, meanwhile).
  kv().clear();
  const t = await tab();
  t.store.add(ext("a"));
  let answer!: (r: unknown) => void;
  const shown: unknown[] = [];
  Object.assign(t.app, {
    regenerate: (App.prototype as any).regenerate,
    opened: 0,
    regenerating: 0,
    builtOnce: false,
    builtFiles: new Set(),
    timelapse: { state: "idle" },
    result: null,
    made: null,
    apply: (r: unknown) => shown.push(r),
    keepBuiltSoon() {},
    kernel: { running: false, newProject() {}, stop: async () => {}, regenerate: () => new Promise((done) => (answer = done)) },
  });
  const building = t.app.regenerate();
  await t.call("switchProject", { format: "super", version: 2, name: "Other", units: "mm", features: [], variables: [], pins: [], hidden: [], names: {} }, "other");
  answer({ bodies: [{ id: "a" }] });
  await building;
  check("a build of the project left, finished after another was opened: not shown in it, nor taken for its build", shown.length === 0 && t.app.builtOnce === false, { shown: shown.length, builtOnce: t.app.builtOnce });
  // The same for a tool's try of the project left (its tool closed as the other opened).
  t.app.preview = (App.prototype as any).preview;
  const trying = t.app.preview([]);
  await t.call("switchProject", { format: "super", version: 2, name: "Third", units: "mm", features: [], variables: [], pins: [], hidden: [], names: {} }, "third");
  answer({ bodies: [{ id: "a" }] });
  check("...and a tool's try of it: not shown either", (await trying) === null && shown.length === 0, shown.length);
}

{
  // A project saved with the first, brighter body colours shows their softer versions: its files are written with
  // those too (they had the bright ones).
  const shown = (App.prototype as any).shownColors.call({ store: { doc: { colors: { a: "#e05a4f", b: "#123456" } } } });
  const none = (App.prototype as any).shownColors.call({ store: { doc: {} } });
  check("an old project's bright colour is written to files as the softer one it is shown as; other colours as they are", shown.a === "#b9726b" && shown.b === "#123456" && none === undefined, shown);
}

done();
