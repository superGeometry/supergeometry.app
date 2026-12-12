// Run: npx tsx tests/inputrouter.test.ts
// The view's pointer handling (src/view/input.ts) driven by pointer events as a pen, a mouse and fingers send them:
// a box that never ends (a pen's tap that slipped, a cancelled drag, a second finger) is called off, its frame
// hidden; a pinch with a finger the browser took away is no two-finger tap (Undo).
const listeners: Record<string, ((e: any) => void)[]> = {};
const mkEl = () => ({
  style: {} as Record<string, string>,
  classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
  hidden: false,
  id: "",
  addEventListener(t: string, fn: any) {
    (listeners[t] ??= []).push(fn);
  },
  setPointerCapture() {},
  getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }),
});
const g = globalThis as any;
g.document = { createElement: () => mkEl(), body: { append() {} }, addEventListener() {}, removeEventListener() {} };
g.window ??= globalThis;
g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
g.matchMedia = () => ({ matches: false, addEventListener() {} });
g.requestAnimationFrame = (f: any) => setTimeout(f, 0);
g.cancelAnimationFrame = () => {};

const { InputRouter } = await import("../src/view/input");

let failed = 0;
const check = (name: string, ok: boolean, info = "") => {
  if (!ok) failed++;
  console.log(ok ? "ok  " : "FAIL", name, ok ? "" : info);
};

const canvas = mkEl();
const cam = { orbit() {}, pan() {}, zoom() {}, mark: () => ({}), back() {}, animate: true, twist() {}, settleRoll() {} };
const view: any = { canvas, cam, requestRender() {}, height: 600, width: 800, worldUnder: () => [0, 0, 0] };
const fire = (type: string, e: any) =>
  listeners[type].forEach((fn) => fn({ button: 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, buttons: 1, preventDefault() {}, ...e }));

/** A router whose handler logs its box and tap calls; `boxing` is what a tool that keeps a box's state would hold. */
function router() {
  for (const k of Object.keys(listeners)) delete listeners[k];
  const log: string[] = [];
  const r = new InputRouter(view);
  r.plainTaps = true;
  const h = { boxing: false };
  r.handler = {
    box: (_a: any, _b: any, final: boolean) => (log.push(`box(${final})`), (h.boxing = !final)),
    boxCancel: () => (log.push("boxCancel"), (h.boxing = false)),
    tap: () => log.push("tap"),
    boxByFinger: true,
  };
  return { r, log, h, marquee: () => (r as any).marquee.hidden as boolean };
}

// A pen's tap that slid a little (a box begun, then taken as a tap where it landed): the box is called off.
{
  const { log, h, marquee } = router();
  fire("pointerdown", { pointerId: 1, pointerType: "pen", clientX: 100, clientY: 100, timeStamp: 0 });
  fire("pointermove", { pointerId: 1, pointerType: "pen", clientX: 115, clientY: 100, timeStamp: 60 });
  fire("pointermove", { pointerId: 1, pointerType: "pen", clientX: 118, clientY: 101, timeStamp: 80 });
  fire("pointerup", { pointerId: 1, pointerType: "pen", clientX: 115, clientY: 100, timeStamp: 120 });
  check("a pen's tap that slipped: a tap, and the box it began called off", log.includes("tap") && !h.boxing && marquee(), log.join(", "));
}

// A pen's tip that slid 12 px as it landed is a tap with no box begun at all; one that slid 36 px over 0.45 s (the
// hand on its way) is still a tap; a stroke of 70 px is a box, and so is a slow one of 30 px.
{
  const stroke = (dx: number, ms: number) => {
    const { log } = router();
    fire("pointerdown", { pointerId: 1, pointerType: "pen", clientX: 100, clientY: 100, timeStamp: 0 });
    fire("pointermove", { pointerId: 1, pointerType: "pen", clientX: 100 + dx / 2, clientY: 100, timeStamp: ms / 2 });
    fire("pointermove", { pointerId: 1, pointerType: "pen", clientX: 100 + dx, clientY: 100, timeStamp: ms * 0.9 });
    fire("pointerup", { pointerId: 1, pointerType: "pen", clientX: 100 + dx, clientY: 100, timeStamp: ms });
    return log;
  };
  const a = stroke(12, 100);
  check("a pen sliding 12 px: a tap, no box begun", a.join() === "tap", a.join(", "));
  const b = stroke(36, 450);
  check("a pen sliding 36 px in 0.45 s: still a tap", b.includes("tap") && !b.includes("box(true)"), b.join(", "));
  const c = stroke(70, 300);
  check("a pen's stroke of 70 px: a box", c.includes("box(true)") && !c.includes("tap"), c.join(", "));
  const d = stroke(30, 900);
  check("a pen's slow stroke of 30 px: a box", d.includes("box(true)") && !d.includes("tap"), d.join(", "));
}

// A mouse's box the browser cancelled: its frame hidden, the box called off.
{
  const { log, h, marquee } = router();
  fire("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 100, timeStamp: 0 });
  fire("pointermove", { pointerId: 1, pointerType: "mouse", clientX: 200, clientY: 200, timeStamp: 600 });
  fire("pointermove", { pointerId: 1, pointerType: "mouse", clientX: 210, clientY: 210, timeStamp: 700 });
  fire("pointercancel", { pointerId: 1, pointerType: "mouse", timeStamp: 800 });
  check("a cancelled box: frame hidden, box called off", !h.boxing && marquee(), `${log.join(", ")} hidden=${marquee()}`);
}

// A finger's box (box by finger) and a second finger comes down: a pinch, the box called off.
{
  const { log, h, marquee } = router();
  fire("pointerdown", { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, timeStamp: 0 });
  fire("pointermove", { pointerId: 1, pointerType: "touch", clientX: 200, clientY: 200, timeStamp: 600 });
  fire("pointermove", { pointerId: 1, pointerType: "touch", clientX: 210, clientY: 210, timeStamp: 700 });
  fire("pointerdown", { pointerId: 2, pointerType: "touch", clientX: 400, clientY: 300, timeStamp: 800 });
  check("a finger's box joined by a second finger: frame hidden, box called off", !h.boxing && marquee(), `${log.join(", ")} hidden=${marquee()}`);
}

// Two fingers down, the browser cancels one, the other lifts at once: no two-finger tap (Undo).
{
  router();
  const r = new InputRouter(view);
  let taps = 0;
  r.fingerTap = (n: number) => (taps = n);
  r.handler = {};
  fire("pointerdown", { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, timeStamp: 0 });
  fire("pointerdown", { pointerId: 2, pointerType: "touch", clientX: 200, clientY: 100, timeStamp: 10 });
  fire("pointercancel", { pointerId: 2, pointerType: "touch", timeStamp: 50 });
  fire("pointerup", { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, timeStamp: 100 });
  check("a pinch with one finger cancelled is no two-finger tap", taps === 0, `fingerTap(${taps})`);
}

// Still a two-finger tap when both lift (Undo works).
{
  router();
  const r = new InputRouter(view);
  let taps = 0;
  r.fingerTap = (n: number) => (taps = n);
  r.handler = {};
  fire("pointerdown", { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, timeStamp: 0 });
  fire("pointerdown", { pointerId: 2, pointerType: "touch", clientX: 200, clientY: 100, timeStamp: 10 });
  fire("pointerup", { pointerId: 2, pointerType: "touch", clientX: 200, clientY: 100, timeStamp: 80 });
  fire("pointerup", { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, timeStamp: 100 });
  check("two fingers tapped together: a two-finger tap", taps === 2, `fingerTap(${taps})`);
}

/** The camera's calls written down (zoom factors to 4 places). */
const camLog = () => {
  const out: string[] = [];
  Object.assign(cam, {
    pan: (dx: number, dy: number) => (dx || dy) && out.push(`pan ${+dx.toFixed(2)},${+dy.toFixed(2)}`),
    zoom: (f: number) => out.push(`zoom ${+f.toFixed(4)}`),
    orbit: (dx: number, dy: number) => out.push(`orbit ${dx},${dy}`),
  });
  return out;
};

// Three fingers moving the view, one lifted: the two left still pinch and pan.
{
  router();
  const out = camLog();
  const t = (type: string, id: number, x: number, y: number, ms: number) => fire(type, { pointerId: id, pointerType: "touch", clientX: x, clientY: y, timeStamp: ms });
  t("pointerdown", 1, 100, 100, 0);
  t("pointerdown", 2, 300, 100, 10);
  t("pointerdown", 3, 200, 300, 20);
  t("pointermove", 1, 80, 100, 100);
  t("pointermove", 2, 320, 100, 110);
  t("pointerup", 3, 200, 300, 200);
  out.length = 0;
  t("pointermove", 1, 60, 100, 300);
  t("pointermove", 2, 340, 100, 310);
  t("pointermove", 1, 40, 100, 320);
  check("three fingers, one lifted: the other two still zoom the view", out.some((s) => s.startsWith("zoom") && parseFloat(s.slice(5)) < 1), out.join(", "));
}

// A wheel notch counted in lines (Firefox: 3 lines) zooms as far as one counted in pixels (100 px); a page as far as
// the view's height in pixels.
{
  router();
  const out = camLog();
  const w = (deltaY: number, deltaMode: number) => fire("wheel", { clientX: 400, clientY: 300, deltaX: 0, deltaY, deltaMode, buttons: 0 });
  w(100, 0);
  w(3, 1);
  w(1, 2);
  w(600, 0);
  check("a wheel notch in lines zooms as one in pixels, a page as its pixels", out[0] === out[1] && out[2] === out[3] && out[0] !== "zoom 1", out.join(", "));
}

// A drag a tool holds, taken by the system (pointercancel): broken off as for a second finger, not let go as a drop.
{
  router();
  const r = new InputRouter(view);
  const log: string[] = [];
  r.handler = { down: () => true, drag: () => log.push("drag"), up: () => log.push("up"), breakOff: () => log.push("breakOff") };
  fire("pointerdown", { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, timeStamp: 0 });
  fire("pointermove", { pointerId: 1, pointerType: "touch", clientX: 150, clientY: 100, timeStamp: 50 });
  fire("pointercancel", { pointerId: 1, pointerType: "touch", clientX: 150, clientY: 100, timeStamp: 60 });
  check("a held drag cancelled by the system is broken off, not dropped", log.join() === "drag,breakOff" && !r.dragging, log.join(", "));
}

// A palm resting on the screen before the pen lands: the pen's stroke is the tool's, and the palm lifted is no tap.
{
  router();
  const r = new InputRouter(view);
  const log: string[] = [];
  const out = camLog();
  r.handler = { down: (p: any) => (log.push(`down ${p.type}`), p.type === "pen"), drag: (p: any) => log.push(`drag ${p.type}`), up: (p: any) => log.push(`up ${p.type}`), tap: (p: any) => log.push(`tap ${p.type}`) };
  fire("pointerdown", { pointerId: 1, pointerType: "touch", clientX: 500, clientY: 500, timeStamp: 0 });
  fire("pointerdown", { pointerId: 2, pointerType: "pen", clientX: 100, clientY: 100, timeStamp: 400 });
  fire("pointermove", { pointerId: 2, pointerType: "pen", clientX: 150, clientY: 100, timeStamp: 450 });
  fire("pointermove", { pointerId: 1, pointerType: "touch", clientX: 520, clientY: 500, timeStamp: 460 });
  fire("pointerup", { pointerId: 2, pointerType: "pen", clientX: 150, clientY: 100, timeStamp: 500 });
  fire("pointerup", { pointerId: 1, pointerType: "touch", clientX: 520, clientY: 500, timeStamp: 900 });
  check("a palm resting, then a pen stroke: the stroke is the tool's, the view still", log.join() === "down touch,down pen,drag pen,up pen" && !out.length, `${log.join(", ")} | ${out.join(", ")}`);
}

// A mouse drag whose release never came (a dialog, the window left), then a press again: the old drag is broken off
// before the tool is pressed again.
{
  router();
  const r = new InputRouter(view);
  const log: string[] = [];
  r.handler = { down: () => (log.push("down"), true), drag: () => log.push("drag"), up: () => log.push("up"), breakOff: () => log.push("breakOff") };
  fire("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 100, timeStamp: 0 });
  fire("pointermove", { pointerId: 1, pointerType: "mouse", clientX: 150, clientY: 100, timeStamp: 50 });
  fire("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: 300, clientY: 300, timeStamp: 900 });
  check("a drag whose release was lost, pressed again: broken off first", log.join() === "down,drag,breakOff,down", log.join(", "));
}

// The mouse lit a face (hover), then a finger taps elsewhere on the touch screen: what the mouse lit goes dark.
{
  router();
  const r = new InputRouter(view);
  const log: string[] = [];
  r.handler = { hover: (p: any) => log.push(p ? "lit" : "dark"), tap: () => log.push("tap") };
  fire("pointermove", { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 100, buttons: 0, timeStamp: 0 });
  await new Promise((ok) => setTimeout(ok, 5));
  fire("pointerdown", { pointerId: 2, pointerType: "touch", clientX: 300, clientY: 300, timeStamp: 500 });
  fire("pointerup", { pointerId: 2, pointerType: "touch", clientX: 300, clientY: 300, timeStamp: 560 });
  check("lit by the mouse, then a finger's tap: dark before the tap", log.join() === "lit,dark,tap", log.join(", "));
}

// Undo while a tool holds a drag (tapped with another finger, or Ctrl+Z with the button held): the app breaks the drag
// off first; the rest of that touch is ignored until it lifts.
{
  router();
  const r = new InputRouter(view);
  const log: string[] = [];
  r.handler = { down: () => (log.push("down"), true), drag: () => log.push("drag"), up: () => log.push("up"), breakOff: () => log.push("breakOff") };
  fire("pointerdown", { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, timeStamp: 0 });
  fire("pointermove", { pointerId: 1, pointerType: "touch", clientX: 150, clientY: 100, timeStamp: 50 });
  r.breakDrag();
  fire("pointermove", { pointerId: 1, pointerType: "touch", clientX: 180, clientY: 100, timeStamp: 80 });
  fire("pointerup", { pointerId: 1, pointerType: "touch", clientX: 180, clientY: 100, timeStamp: 100 });
  check("a drag broken off from outside: told once, the rest of the touch ignored", log.join() === "down,drag,breakOff" && !r.dragging, log.join(", "));
}
// A handle pressed but not moved yet, then Ctrl+Z: the press is ended, and the undo goes on to the step before. (It
// only ended the press: the undo was spent on a drag that had changed nothing.) Moved, the drag is the undo.
{
  router();
  const r = new InputRouter(view);
  const log: string[] = [];
  r.handler = { down: () => (log.push("down"), true), drag: () => log.push("drag"), up: () => log.push("up"), breakOff: () => log.push("breakOff") };
  fire("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 100, timeStamp: 0 });
  const still = r.breakDrag();
  fire("pointerup", { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 100, timeStamp: 100 });
  fire("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 100, timeStamp: 200 });
  fire("pointermove", { pointerId: 1, pointerType: "mouse", clientX: 130, clientY: 100, timeStamp: 250 });
  const moved = r.breakDrag();
  fire("pointerup", { pointerId: 1, pointerType: "mouse", clientX: 130, clientY: 100, timeStamp: 300 });
  check("pressed and held still: broken off, the undo goes on; moved: the drag is the undo", !still && moved && log.join() === "down,breakOff,down,drag,breakOff", `${still} ${moved} ${log.join(", ")}`);
}

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
