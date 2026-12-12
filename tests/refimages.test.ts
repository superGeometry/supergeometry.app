// Run: npx tsx tests/refimages.test.ts
// Reference pictures in windows over the model (ui/refImages.ts): the windows come back from what this device kept,
// each as far as it can be read.
import { check, done } from "./kit";

const g = globalThis as any;
// A few lines of page: elements that hold children, classes, attributes and a style.
const make = (tag: string): any => {
  const cls = new Set<string>();
  const attrs: Record<string, string> = {};
  const style: any = { setProperty: (k: string, v: string) => (style[k] = v), getPropertyValue: (k: string) => style[k] ?? "" };
  const e: any = {
    tag, children: [] as any[], style, textContent: "", title: "", innerHTML: "", parent: null,
    set className(v: string) { cls.clear(); for (const c of v.split(/\s+/).filter(Boolean)) cls.add(c); },
    classList: { add: (c: string) => cls.add(c), remove: (c: string) => cls.delete(c), toggle: (c: string, on?: boolean) => ((on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c)), contains: (c: string) => cls.has(c) },
    setAttribute: (k: string, v: string) => (attrs[k] = v),
    getAttribute: (k: string) => attrs[k] ?? null,
    get src() { return attrs.src ?? ""; },
    set src(v: string) { attrs.src = v; },
    append(...c: any[]) { for (const x of c) (x.parent = e), e.children.push(x); },
    replaceChildren(...c: any[]) { e.children = []; e.append(...c); },
    remove() { if (e.parent) e.parent.children = e.parent.children.filter((x: any) => x !== e); },
    addEventListener() {},
    querySelectorAll(sel: string) {
      const c = sel.slice(1);
      const walk = (x: any): any[] => x.children.flatMap((y: any) => [y, ...walk(y)]);
      return walk(e).filter((x) => x.classList.contains(c));
    },
    offsetWidth: 100, offsetHeight: 80,
  };
  return e;
};
g.document = { createElement: make, body: make("body") };
g.window = { addEventListener() {}, setTimeout: (f: () => void, ms: number) => setTimeout(f, ms) };
g.innerWidth = 1400;
g.innerHeight = 900;
// What this device kept, read back as the browser's storage does.
let kept: string | null = null;
const later = (f: () => void) => setTimeout(f, 0);
g.indexedDB = {
  open() {
    const req: any = {};
    later(() => {
      req.result = { transaction: () => ({ objectStore: () => ({ get() { const r: any = {}; later(() => ((r.result = kept), r.onsuccess())); return r; } }) }) };
      req.onsuccess();
    });
    return req;
  },
};
const { RefImages } = await import("../src/ui/refImages");
const PIC = { name: "plan", src: "data:image/png;base64,AAAA" };
const load = async (list: unknown) => {
  kept = JSON.stringify(list);
  const r: any = new RefImages(() => {});
  await new Promise((res) => setTimeout(res, 30));
  return r.describe() as { x: number; y: number; w: number; h: number; active: number; tabs: string[] }[];
};

{
  const d = await load([{ x: 0.25, y: 0.5, w: 300, h: 200, min: false, active: 0, refs: [PIC] }]);
  check("a window kept as it was comes back where it was", d.length === 1 && d[0].x === 350 && d[0].y === 450 && d[0].w === 300 && d[0].h === 200, d);
}
{
  const d = await load([{ x: "a", y: 0.1, w: 300, h: null, min: false, active: 5, refs: [PIC] }]);
  check("a kept place that is not a number: the window comes back where a new one goes, its picture shown", d.length === 1 && [d[0].x, d[0].y, d[0].w, d[0].h].every(Number.isFinite) && d[0].active === 0 && d[0].tabs.join() === "plan", d);
}
{
  const d = await load([{ x: 0.1, y: 0.1, w: 300, h: 200, refs: "abc" }, { refs: [null, { name: "x" }] }, { x: 0.2, y: 0.2, w: 300, h: 200, min: false, active: 0, refs: [{ ...PIC, name: "second" }] }]);
  check("windows with no picture that can be read are left out, and the ones after them still come back", d.length === 1 && d[0].tabs.join() === "second" && d[0].x === 280, d);
}
done();
