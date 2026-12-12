// Run: npx tsx tests/xr.test.ts - AR on a phone and the headset view, on a stand-in browser: entering, a second
// tap while it starts, a session the browser ends by itself, coming back, and the page's scene as it was after.
import { Group, PerspectiveCamera, Scene } from "three";

let failed = 0;
function check(what: string, ok: boolean, got?: unknown): void {
  if (!ok) failed++;
  console.log(ok ? "ok  " : "FAIL", what, got === undefined ? "" : JSON.stringify(got));
}

// ---- the page: elements that hold their children, canvases whose drawing goes nowhere
const g = globalThis as any;
function element(tag: string): any {
  const el: any = {
    tag,
    style: {},
    children: [] as any[],
    parent: null as any,
    textContent: "",
    innerHTML: "",
    width: 0,
    height: 0,
    append(...kids: any[]) {
      for (const k of kids) {
        k.parent?.children.splice(k.parent.children.indexOf(k), 1);
        k.parent = el;
        el.children.push(k);
      }
    },
    remove() {
      if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1);
      el.parent = null;
    },
    addEventListener() {},
    setAttribute() {},
    getContext() {
      const fn: any = new Proxy(function () {}, { get: (_t, k) => (k === "canvas" ? el : k === "measureText" ? () => ({ width: 10 }) : fn), apply: () => fn, set: () => true });
      return fn;
    },
  };
  return el;
}
g.document = { createElement: element, body: element("body") };
g.requestAnimationFrame ??= () => 0;

// ---- the browser's WebXR: one immersive session at a time, asked for while another is starting or on: refused
class Session extends EventTarget {
  inputSources: unknown[] = [];
  domOverlayState = { type: "screen" };
  async end() {
    browser.active = null;
    this.dispatchEvent(new Event("end"));
  }
  requestReferenceSpace() {
    return Promise.resolve({});
  }
}
const browser = { ar: true, asked: 0, busy: false, active: null as Session | null };
const xr = {
  isSessionSupported: async (mode: string) => (mode === "immersive-ar" ? browser.ar : true),
  requestSession: async () => {
    browser.asked++;
    if (browser.busy || browser.active) throw new Error("An immersive session is already starting or on");
    browser.busy = true;
    await new Promise((r) => setTimeout(r, 20));
    browser.busy = false;
    return (browser.active = new Session());
  },
};
Object.defineProperty(g.navigator, "xr", { value: xr, configurable: true, writable: true });

const { VRMode } = await import("../src/view/xr");
const controllers: Group[] = [];
const scene = new Scene();
let exits = 0;
const host = (handheld: boolean) => ({
  handheld,
  scene,
  renderer: {
    xr: { enabled: false, setReferenceSpaceType() {}, async setSession() {}, getController: (i: number) => (controllers[i] ??= new Group()), getCamera: () => new PerspectiveCamera(), getReferenceSpace: () => null },
    getClearColor: (c: unknown) => c,
    getClearAlpha: () => 1,
    setClearColor() {},
    setAnimationLoop() {},
    render() {},
  } as any,
  bounds: () => ({ min: [-20, -10, 0] as [number, number, number], max: [20, 10, 30] as [number, number, number] }),
  xray: () => "X-Ray",
  edges: () => "Edges shown",
  looks: () => ({ xray: "X-Ray", edges: "Hide Edges" }),
  beforeFrame() {},
  onEnter() {},
  onExit: () => void exits++,
  picture() {},
});

// ---- a phone: Enter AR tapped twice
{
  const vr = new VRMode(host(true));
  const said: string[] = [];
  await Promise.all([vr.enter(), vr.enter()].map((p) => p.catch((e: Error) => said.push(e.message))));
  const overlays = g.document.body.children.length;
  check("Enter AR tapped twice: AR starts, with nothing said against it", vr.active && !said.length, said);
  check("…asked of the browser once", browser.asked === 1, browser.asked);
  check("…its Exit and photo buttons are on the screen", overlays === 1, overlays);
  check("the page's scene is in the room, turned y up", scene.parent !== null && Math.abs(scene.rotation.x + Math.PI / 2) < 1e-12);
  // The browser ends it by itself (the phone locked, the system's back gesture).
  await browser.active!.end();
  check("ended by the browser: the page is told once, the buttons are gone", exits === 1 && !vr.active && g.document.body.children.length === 0, { exits, kids: g.document.body.children.length });
  check("…and the page's scene is back as it was (no parent, not turned)", scene.parent === null && scene.rotation.x === 0 && scene.rotation.y === 0 && scene.rotation.z === 0);
  await vr.enter();
  check("AR can be entered again after", vr.active && g.document.body.children.length === 1);
  vr.exit();
  await new Promise((r) => setTimeout(r, 0));
  check("Exit: left, the buttons gone", !vr.active && exits === 2 && g.document.body.children.length === 0, exits);
}

// ---- a headset: in, out, and in again
{
  browser.ar = false;
  browser.asked = 0;
  const vr = new VRMode(host(false));
  await vr.enter();
  await browser.active!.end();
  await vr.enter();
  const count = (type: string) => ((controllers[0] as any)._listeners?.[type] ?? []).length;
  // (The browser keeps the same controller from one visit to the next: the last visit's listeners left on it ran too,
  // so a tap on a wheel button also moved the model to where the ring was.)
  check("the second visit: each controller listens once (trigger, grip, connect)", ["selectstart", "squeezestart", "squeezeend", "connected", "disconnected"].every((t) => count(t) === 1), ["selectstart", "squeezestart", "connected"].map(count));
  await browser.active!.end();
  check("left: nothing listens on the controllers", ["selectstart", "squeezestart", "connected"].every((t) => count(t) === 0) && !vr.active);
}

// ---- no WebXR in this browser
{
  Object.defineProperty(g.navigator, "xr", { value: undefined, configurable: true, writable: true });
  const vr = new VRMode(host(true));
  let threw = "";
  await vr.enter().catch((e: Error) => (threw = e.message));
  check("no WebXR: nothing starts, nothing thrown, no buttons left on the page", !vr.active && !threw && g.document.body.children.length === 0, threw);
}

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
