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
const docOn: Record<string, ((e: any) => void)[]> = {};
g.document = { createElement: make, body: make("body"), addEventListener: (t: string, f: (e: any) => void) => (docOn[t] ??= []).push(f), removeEventListener() {}, activeElement: null as any, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: make("html") };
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

// A keyboard used beside the pad: what it types moves the box's caret, and the pad's next key goes there. (5, then 1
// and 2 typed on the keyboard, then 3 on the pad gave 132; after a mouse's selection was typed over by the keyboard the
// pad's next key typed the whole number over.)
{
  const box = make("input");
  Object.setPrototypeOf(box, g.HTMLInputElement.prototype);
  box.dataset.numpad = "1";
  box.value = "777";
  box.selectionStart = box.selectionEnd = 3;
  box.setSelectionRange = (from: number, to: number) => ([box.selectionStart, box.selectionEnd] = [from, to]);
  g.document.body.append(box);
  g.document.activeElement = box;
  openNumpad(box);
  const press = (k: string) => {
    const b = all.find((e) => e.tag === "button" && e.textContent === k);
    b.dispatchEvent(ev("pointerdown", 5, 5));
    b.dispatchEvent(ev("pointerup", 5, 5));
  };
  /** Typed on a keyboard at the box's caret, as the browser does it (a trusted input event). */
  const typed = (text: string, from = box.selectionStart, to = box.selectionEnd) => {
    box.value = box.value.slice(0, from) + text + box.value.slice(to);
    box.selectionStart = box.selectionEnd = from + text.length;
    for (const f of docOn.input ?? []) f({ type: "input", target: box, isTrusted: true });
  };
  typed("5", 0, 3);
  press("3");
  check("the whole number typed over on a keyboard, then 3 on the pad: added to it", box.value === "53", box.value);
  typed("1");
  typed("2");
  press("4");
  check("then 1 and 2 on the keyboard, 4 on the pad: in that order", box.value === "53124", box.value);
  box.selectionStart = box.selectionEnd = 2;
  press("0");
  check("the caret moved by the keyboard's arrows into the middle: the pad's key goes there", box.value === "530124", box.value);
  // The sign flipped with the caret in the middle: the caret stays there (it went to the end, and the next key with it).
  box.value = "12.5";
  box.selectionStart = box.selectionEnd = 1;
  press("−");
  press("7");
  check("− with the caret after the 1 of 12.5, then 7: -172.5", box.value === "-172.5", box.value);
  press("−");
  press("4");
  check("− again (the sign off), then 4: 1742.5", box.value === "1742.5", box.value);
  // A second point in one number: not typed (2.5.3 was no number). A comma is a point too.
  press(".");
  press("3");
  check("a second point in 1742.5: not typed, the 3 is", box.value === "17432.5", box.value);
  box.value = "2,5";
  box.selectionStart = box.selectionEnd = 3;
  press(".");
  check("a point after 2,5: not typed", box.value === "2,5", box.value);
  box.value = "8";
  box.selectionStart = box.selectionEnd = 1;
  press(".");
  press("5");
  check("the first point is: 8.5", box.value === "8.5", box.value);
  g.document.activeElement = null;
}

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
