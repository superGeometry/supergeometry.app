// Run: npx tsx tests/numpadkeys.test.ts
// The number pad's keys under a finger, on a page of a few lines: a key pressed and let go types it; a key pressed,
// slid off and let go elsewhere types nothing (a finger's lift comes to the key it pressed wherever it is).
const g = globalThis as any;
const all: any[] = [];
const make = (tag: string): any => {
  const on: Record<string, ((e: any) => void)[]> = {};
  const cls = new Set<string>();
  const e: any = {
    tag, textContent: "", dataset: {}, style: {}, children: [] as any[], parent: null, hidden: false, value: "",
    classList: { add: (c: string) => cls.add(c), remove: (c: string) => cls.delete(c), toggle: (c: string, v?: boolean) => ((v ?? !cls.has(c)) ? cls.add(c) : cls.delete(c)), contains: (c: string) => cls.has(c) },
    set className(v: string) { cls.clear(); for (const c of String(v).split(/\s+/).filter(Boolean)) cls.add(c); },
    get className() { return [...cls].join(" "); },
    set innerHTML(_v: string) { e.children = []; },
    append(...c: any[]) { for (const x of c) if (typeof x === "object") ((x.parent = e), e.children.push(x)); },
    prepend(...c: any[]) { e.append(...c); },
    remove() { if (e.parent) e.parent.children = e.parent.children.filter((x: any) => x !== e); },
    replaceChildren(...c: any[]) { e.children = []; e.append(...c); },
    addEventListener(t: string, f: (ev: any) => void) { (on[t] ??= []).push(f); },
    removeEventListener() {},
    dispatchEvent(ev: any) { for (const f of on[ev.type] ?? []) f(ev); return true; },
    closest: () => null,
    contains(x: any) { for (let n = x; n; n = n.parent) if (n === e) return true; return false; },
    get isConnected() { let n = e; while (n.parent) n = n.parent; return n === g.document.body; },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 }),
    setPointerCapture() {}, focus() {}, blur() {}, setSelectionRange() {}, querySelector: () => null, querySelectorAll: () => [],
    offsetWidth: 60, offsetHeight: 20,
  };
  all.push(e);
  return e;
};
g.document = { createElement: make, body: make("body"), addEventListener() {}, removeEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: make("html") };
g.window = globalThis;
g.addEventListener = () => {};
g.removeEventListener = () => {};
g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
g.matchMedia = () => ({ matches: false, addEventListener() {} });
g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
g.cancelAnimationFrame = () => {};
g.innerWidth = 1400;
g.innerHeight = 900;
g.getComputedStyle = () => ({});
g.HTMLInputElement = class {};
g.HTMLElement = class {};

const { settings } = await import("../src/settings");
settings.value.numpad = true;
const { openNumpad } = await import("../src/ui/numpad");

let failed = 0;
const check = (name: string, ok: boolean, info: unknown = "") => {
  if (!ok) failed++;
  console.log(ok ? "ok  " : "FAIL", name, ok ? "" : JSON.stringify(info));
};

const input = make("input");
Object.setPrototypeOf(input, g.HTMLInputElement.prototype);
input.value = "12";
input.dataset.numpad = "1";
g.document.body.append(input);
openNumpad(input);
const key = all.find((e) => e.tag === "button" && e.textContent === "7");
key.getBoundingClientRect = () => ({ left: 100, top: 100, right: 150, bottom: 140, width: 50, height: 40 });
const ev = (type: string, x: number, y: number) => ({ type, pointerId: 5, pointerType: "touch", clientX: x, clientY: y, button: 0, preventDefault() {}, stopPropagation() {} });

// Pressed on 7, slid well off it (the finger's moves and lift still come to the key), let go there: nothing typed.
key.dispatchEvent(ev("pointerdown", 120, 120));
key.dispatchEvent(ev("pointermove", 300, 300));
key.dispatchEvent(ev("pointerup", 300, 300));
check("a key pressed, slid off and let go elsewhere: nothing typed", input.value === "12", input.value);
// A tap that rolls a little, past the key's edge by a few pixels: typed.
key.dispatchEvent(ev("pointerdown", 120, 120));
key.dispatchEvent(ev("pointerup", 153, 121));
check("a key tapped, the finger rolling a little past its edge: typed (over the number, the first key)", input.value === "7", input.value);
key.dispatchEvent(ev("pointerdown", 120, 120));
key.dispatchEvent(ev("pointerup", 121, 121));
check("a key tapped again: typed after it", input.value === "77", input.value);
// Pressed 2 px inside its edge, the thumb rolling 9 px, out past it by 7, as it lifts: a tap still, as on the model (it typed
// nothing: let go 6 px past the edge and more is off the key).
key.dispatchEvent(ev("pointerdown", 148, 120));
key.dispatchEvent(ev("pointerup", 157, 121));
check("a key tapped by its edge, the thumb rolling 9 px off it: typed", input.value === "777", input.value);
// Pressed by the same edge and slid 12 px off: nothing.
key.dispatchEvent(ev("pointerdown", 148, 120));
key.dispatchEvent(ev("pointerup", 160, 120));
check("a key pressed by its edge and slid 12 px off: nothing typed", input.value === "777", input.value);

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
