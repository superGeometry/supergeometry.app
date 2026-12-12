// Run: npx tsx tests/kernelerrors.test.ts
// The kernel's own errors, and the engine breaking down. What the kernel says of a step it could not do is read
// once and let go once (a second time would free memory in use), and the refusal says what to try where the kind
// of error tells; what such errors take of the kernel's stack is added up. A step that breaks down a fresh engine
// on its first rebuild is refused after one restart, not two; one that breaks down an engine that had done other
// work first gets a second go on a fresh engine - and is built there, if that is where it works.
import opencascade from "replicad-opencascadejs";
import { getOC, makeBox, setOC, Solid } from "replicad";
import { after, block, check, circle, done, poly, profile, sketch, XY } from "./kit";
import { debugBodies, isFault, regenerate, resetKernel, withFreshKernel } from "../src/kernel/engine";
import { isKernelError, kernelRefusal, kernelStackTakenKB, kernelWords, letGo } from "../src/kernel/kernelErrors";
import type { Feature, PlaneDef, SketchEntity } from "../src/doc/types";

// ---------------------------------------------------------------- the kernel's words
{
  let caught: unknown;
  try {
    makeBox([0, 0, 0], [10, 10, 10]).fillet(20);
  } catch (err) {
    caught = err;
  }
  const before = kernelStackTakenKB();
  check("a round too big for a box: the kernel's own error, not an Error", isKernelError(caught) && !(caught instanceof Error));
  check("...not taken for the engine breaking down", !isFault(caught));
  check("...its kind read", kernelWords(caught)?.kind === "StdFail_NotDone", kernelWords(caught));
  letGo(caught);
  letGo(caught);
  check("asked of twice and let go twice: counted once, the 32 bytes of stack such an error takes", Math.abs((kernelStackTakenKB() - before) * 1024 - 32) < 1e-9, (kernelStackTakenKB() - before) * 1024);
  check("...its kind still known after", kernelWords(caught)?.kind === "StdFail_NotDone");
  check("the words for a round: what to try", /^The kernel could not finish this round here - try a smaller radius/.test(kernelRefusal("fillet", caught) ?? ""), kernelRefusal("fillet", caught));
  check("...none of the engine's own words in them", !/StdFail|BRep|Standard_|exception|memory|stack|—/.test(kernelRefusal("fillet", caught)!));
  check("a kind of step with no words of its own: the general ones (null here)", kernelRefusal("revolve", caught) === null);
  check("not the kernel's error: no words", kernelWords(new Error("x")) === null && kernelRefusal("fillet", new Error("x")) === null);
  let zero: unknown;
  try {
    new (getOC() as any).gp_Dir(0, 0, 0);
  } catch (err) {
    zero = err;
  }
  check("a direction of no length: said as something of no size", kernelWords(zero)?.kind === "Standard_ConstructionError" && /something of no size/.test(kernelRefusal("extrude", zero) ?? ""), kernelWords(zero));
  letGo(zero);
  // A box asked of an empty shape: the kernel's same kind of error, but no length was zero.
  let empty: unknown;
  try {
    const box = makeBox([0, 0, 0], [10, 10, 10]);
    void box.cut(makeBox([-1, -1, -1], [11, 11, 11])).boundingBox.bounds;
  } catch (err) {
    empty = err;
  }
  check("the box of a shape with nothing in it: the kernel's error", isKernelError(empty) && /Bnd_Box is void/.test(kernelWords(empty)?.words ?? ""), kernelWords(empty));
  check("...said as nothing left, not as something of no size", kernelRefusal("hole", empty) === "That edit would leave nothing solid", kernelRefusal("hole", empty));
  letGo(empty);
  // Many let go: the engine still works, and they are added up.
  const n0 = kernelStackTakenKB();
  for (let i = 0; i < 2000; i++)
    try {
      makeBox([0, 0, 0], [10, 10, 10]).fillet(20);
    } catch (err) {
      letGo(err);
    }
  check("2000 let go: 62.5 KB of stack added up", Math.abs(kernelStackTakenKB() - n0 - 62.5) < 1e-9, kernelStackTakenKB() - n0);
  const r = await regenerate(block("A", 10, 10, 10));
  check("...and the engine still builds", r.bodies.length === 1 && !r.errors.length);
}

// ---------------------------------------------------------------- a step's refusal in those words
{
  // A step that takes the whole body away: said as that. (It said the kernel was given a length of zero.)
  {
    const top = { body: "E", center: [10, 10, 20], normal: [0, 0, 1], area: 400 };
    const hole = (d: number, through: boolean) => ({ id: "H", name: "H", type: "hole", face: top, at: [10, 10, 20], diameter: d, through, depth: 30, head: "none", headDiameter: 4, headDepth: 1 }) as unknown as Feature;
    const slab = (t: number) => ({ id: "T", name: "T", type: "thicken", body: "E", faces: [top], thickness: t }) as unknown as Feature;
    for (const [what, f] of [["a hole wider than the body, through", hole(100, true)], ["...to a depth", hole(100, false)], ["a slab cut as deep as the body", slab(-20)], ["...deeper", slab(-25)]] as const) {
      const e = await after([...block("E", 20, 20, 20), f], "E");
      check(`${what}: refused as leaving nothing`, e.errors.length === 1 && /would leave nothing solid$/.test(e.errors[0]), e.errors);
    }
    const ok = await after([...block("E", 20, 20, 20), hole(5, true), slab(-5)], "E");
    check("...a hole and a slab cut that leave a body: built", !ok.errors.length && !!ok.body, ok.errors);
  }
  const disc = sketch("d", { origin: [0, 0, 0], xDir: [0, 1, 0], normal: [1, 0, 0] } as PlaneDef, [circle("dc", 0, 0, 2)]);
  const back = sketch("p", XY(), [poly("e", [[0, 0], [30, 0], [0, 0.5]], false)] as SketchEntity[]);
  const W = { id: "W", name: "W", type: "sweep", source: profile("d", (disc as any).entities), path: { kind: "sketch", sketch: "p", entities: ["e"] }, mode: "new" } as Feature;
  const a = await after([disc, back, W], "W");
  check("a sweep along a path that turns straight back: refused, saying what to try", a.err === "The kernel could not sweep the shape along this path - try a smaller shape, or gentler bends in the path", a.err);
}

// ---------------------------------------------------------------- the engine breaking down
// A round of 7.77 (or 6.66) breaks the engine down, as a kernel crash does: on every engine (or only on the
// first, standing for one an earlier session broke).
let trapAt: (r: number) => boolean = () => false;
const own = Solid.prototype.fillet;
(Solid.prototype as any).fillet = function (this: Solid, r: unknown, ...rest: unknown[]) {
  if (typeof r === "number" && trapAt(r)) throw new WebAssembly.RuntimeError("table index is out of bounds");
  return (own as any).call(this, r, ...rest);
};
const round = (id: string, radius: number) => ({ id, name: id, type: "fillet", edges: [{ body: "B", mid: [0, 0, 10], dir: [0, 0, 1], length: 20 }], radius }) as Feature;
const project = (more: Feature[] = []) => [...block("B", 20, 20, 20), ...more];
const load = async () => setOC(await (opencascade as unknown as () => Promise<any>)());
const errorOf = (r: any, id: string) => r.errors.find((e: any) => e.featureId === id)?.message ?? "";
{
  // A fresh engine's first rebuild (a project opened, a spare engine): refused after one restart.
  await load();
  resetKernel();
  trapAt = (r) => Math.abs(r - 7.77) < 0.01;
  let loads = 0;
  let tries = 0;
  const r: any = await withFreshKernel(
    async () => (loads++, await load()),
    () => (tries++, regenerate(project([round("R1", 7.77)]))),
  );
  check("broke down on a fresh engine's first rebuild: refused after one restart", loads === 1 && tries === 2, `${loads} restarts, ${tries} rebuilds`);
  check("...in words", /break down/.test(errorOf(r, "R1")), errorOf(r, "R1"));
  check("...the body before it there", debugBodies().has("B") && r.bodies.length === 1);

  // An engine that had built the project before: a second go on a fresh one (two restarts, as before).
  await regenerate(project());
  loads = tries = 0;
  const u: any = await withFreshKernel(
    async () => (loads++, await load()),
    () => (tries++, regenerate(project([round("R2", 7.77)]))),
  );
  check("broke down on an engine with work behind it: a second go on a fresh one, then refused", loads === 2 && tries === 3 && /break down/.test(errorOf(u, "R2")), `${loads} restarts, ${tries} rebuilds: ${errorOf(u, "R2")}`);

  // ...and a step that broke down only the engine with work behind it (what it did before, not the step) is
  // built on the fresh one, not refused.
  await regenerate(project());
  let once = true;
  trapAt = (r) => Math.abs(r - 6.66) < 0.01 && once && !(once = false);
  loads = tries = 0;
  const h: any = await withFreshKernel(
    async () => (loads++, await load()),
    () => (tries++, regenerate(project([round("R3", 6.66)]))),
  );
  check("broke down once, on an engine with work behind it: built on the fresh one", loads === 1 && tries === 2 && !errorOf(h, "R3") && h.bodies.length === 1, `${loads} restarts, ${tries} rebuilds: ${errorOf(h, "R3")}`);
  trapAt = () => false;
  const back = await regenerate(project([round("R4", 2)]));
  check("...and the engine builds a round after it all", !back.errors.length && back.bodies.length === 1, back.errors);
  // A sweep or loft given up for never finishing says what to try for it (not fewer edges, which it has none of).
  const sw: any = await regenerate(project([{ id: "SW", name: "Sweep", type: "sweep" } as unknown as Feature, { id: "LO", name: "Loft", type: "loft" } as unknown as Feature, round("R5", 2)]), false, ["SW", "LO", "R5"], ["SW", "LO", "R5"]);
  check("a sweep, a loft and a round that never finished: refused, each in its own words", /smoother path/.test(errorOf(sw, "SW")) && /fewer or simpler profiles/.test(errorOf(sw, "LO")) && /fewer edges/.test(errorOf(sw, "R5")), sw.errors);
}
(Solid.prototype as any).fillet = own;

// ---------------------------------------------------------------- the page: a fresh engine in its place
// Engines that answer at once, saying how much of the kernel's stack their errors have taken: past
// KERNEL_STACK_SPARE_KB more than the project's own build took, a spare is got ready and swapped in.
{
  class FakeEngine {
    static made: FakeEngine[] = [];
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onerror: unknown = null;
    stackKB = 5;
    builds = 0;
    gone = false;
    constructor() {
      FakeEngine.made.push(this);
    }
    postMessage(data: { id: number; msg: { type: string } }) {
      setTimeout(() => {
        if (this.gone) return;
        const { id, msg } = data;
        if (msg.type === "init") this.onmessage?.({ data: { id, msg: { type: "ready" } } });
        else if (msg.type === "regenerate") {
          // (The first build of an engine is from nothing: what the project itself takes.)
          const result = { bodies: [], sketchPlanes: {}, sketchBoundaries: {}, planes: [], axes: [], errors: [], ms: 0, memoryMB: 50, kernelStackKB: this.stackKB, ...(this.builds++ === 0 ? { fromNothing: true } : {}) };
          this.onmessage?.({ data: { id, msg: { type: "regenerated", result } } });
        }
      }, 0);
    }
    terminate() {
      this.gone = true;
    }
  }
  (globalThis as any).Worker = FakeEngine;
  const { KernelClient } = await import("../src/kernel/client");
  const client = new KernelClient();
  await client.ready;
  const fs = project();
  const first = FakeEngine.made[0];
  first.stackKB = 10;
  await client.regenerate(fs, true);
  first.stackKB = 10 + KernelClient.KERNEL_STACK_SPARE_KB - 1;
  await client.regenerate(fs, true);
  await new Promise((done) => setTimeout(done, 50));
  check("an engine whose errors took a little less than that: kept", FakeEngine.made.length === 1 && (client as any).worker === first, FakeEngine.made.length);
  first.stackKB = 10 + KernelClient.KERNEL_STACK_SPARE_KB + 1;
  await client.regenerate(fs, true);
  await new Promise((done) => setTimeout(done, 50));
  const spare = FakeEngine.made[1];
  check("...a little more: a spare got ready and swapped in while nothing runs", FakeEngine.made.length === 2 && (client as any).worker === spare && first.gone, FakeEngine.made.length);
  spare.stackKB = 5 + KernelClient.KERNEL_STACK_SPARE_KB - 1;
  await client.regenerate(fs, true);
  await new Promise((done) => setTimeout(done, 50));
  check("...the spare counted from what the project's own build took on it", FakeEngine.made.length === 2 && (client as any).worker === spare, FakeEngine.made.length);
  // The spare, swapped in, dies in the middle of a build: the build ends and a fresh engine takes over (the page
  // stayed working for good: nothing watched the swapped-in engine).
  {
    const quiet = console.error;
    console.error = () => {};
    let lost = 0;
    client.onLost = () => lost++;
    spare.gone = true;
    const building = client.regenerate(fs, true);
    await new Promise((done) => setTimeout(done, 20));
    (spare as any).onerror?.({ message: "out of memory" });
    const r = await Promise.race([building, new Promise((done) => setTimeout(() => done("waiting"), 500))]);
    await new Promise((done) => setTimeout(done, 50));
    console.error = quiet;
    client.onLost = null;
    check("a swapped-in engine that dies: the build waiting on it ends, a fresh engine is started, the page not left working", r === null && lost === 1 && (client as any).worker === FakeEngine.made[2] && !client.busy, { r, lost, engines: FakeEngine.made.length, busy: client.busy });
  }
  // A spare that dies while it gets ready is let go, and another is got ready when needed.
  {
    const now = FakeEngine.made[2];
    now.stackKB = 10;
    await client.regenerate(fs, true);
    now.stackKB = 10 + KernelClient.KERNEL_STACK_SPARE_KB + 1;
    const hold = FakeEngine.prototype.postMessage;
    // (The spare never answers: it dies before it is ready.)
    let dying: any = null;
    FakeEngine.prototype.postMessage = function (this: any, data: any) {
      if (this !== now) return void (dying = this);
      return hold.call(this, data);
    };
    await client.regenerate(fs, true);
    await new Promise((done) => setTimeout(done, 20));
    dying?.onerror?.({ message: "out of memory" });
    FakeEngine.prototype.postMessage = hold;
    const before = FakeEngine.made.length;
    await client.regenerate(fs, true);
    await new Promise((done) => setTimeout(done, 50));
    check("a spare that dies while it gets ready: another is got ready and swapped in", !!dying && FakeEngine.made.length === before + 1 && (client as any).worker === FakeEngine.made[before], { engines: FakeEngine.made.length - before });
  }
}
// ---------------------------------------------------------------- the page: mesh keys of a fresh engine
// Each engine counts its mesh keys from 1, and the view keeps what it drew for a body with the same key: a fresh
// engine's changed body must not come under the key the old engine gave the old shape.
{
  class KeyEngine {
    static made: KeyEngine[] = [];
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    key = 1;
    sent = new Set<number>();
    gone = false;
    hold = false;
    constructor() {
      KeyEngine.made.push(this);
    }
    postMessage(data: { id: number; msg: { type: string; features?: { size?: number }[] } }) {
      setTimeout(() => {
        if (this.gone) return;
        const { id, msg } = data;
        if (msg.type === "init") return this.onmessage?.({ data: { id, msg: { type: "ready" } } });
        if (msg.type !== "regenerate" || this.hold) return;
        const size = msg.features![0].size!;
        // (The engine's way: a new key for a new shape, the key alone for one the page has.)
        const k = size === (this as any).lastSize ? (this as any).lastKey : this.key++;
        const same = this.sent.has(k);
        (this as any).lastSize = size;
        (this as any).lastKey = k;
        this.sent = new Set([k]);
        const body = same ? { id: "B1", name: "Body", key: k, same: true } : { id: "B1", name: "Body", key: k, size };
        this.onmessage?.({ data: { id, msg: { type: "regenerated", result: { bodies: [body], sketchPlanes: {}, sketchBoundaries: {}, planes: [], axes: [], errors: [], ms: 0, memoryMB: 50, kernelStackKB: 5 } } } });
      }, 0);
    }
    terminate() {
      this.gone = true;
    }
  }
  (globalThis as any).Worker = KeyEngine;
  const { KernelClient } = await import("../src/kernel/client");
  const quiet = console.error;
  console.error = () => {};
  const client = new KernelClient();
  await client.ready;
  const at = (size: number) => [{ id: "b", name: "Block", type: "box", size }] as unknown as Feature[];
  const a = await client.regenerate(at(10), true);
  const again = await client.regenerate(at(10), true);
  // The block made 20 long; the engine dies on it and a fresh one builds it.
  KeyEngine.made[0].hold = true;
  const lost = client.regenerate(at(20), true);
  await new Promise((done) => setTimeout(done, 10));
  KeyEngine.made[0].onerror?.({ message: "out of memory" });
  await lost;
  const b = await client.regenerate(at(20), true);
  console.error = quiet;
  const was = a!.bodies[0] as any, now = b!.bodies[0] as any;
  check("an unchanged body keeps its key and mesh on the same engine", again!.bodies[0] === was);
  check("a fresh engine's changed body comes under a key the old shape never had", KeyEngine.made.length === 2 && now.size === 20 && now.key !== was.key, { was: was.key, now: now.key });
}
// ---------------------------------------------------------------- the page: an engine that cannot be started
// Each engine dies before it is ready (its file could not be loaded): a few are tried, then no more, it is said, and
// what is asked of the engine ends at once. (One was started after another without end, each saying it had stopped.)
{
  let made = 0;
  class DeadEngine {
    onmessage: unknown = null;
    onerror: ((e: unknown) => void) | null = null;
    constructor() {
      made++;
      setTimeout(() => this.onerror?.({ message: "could not load" }), 1);
    }
    postMessage() {}
    terminate() {}
  }
  (globalThis as any).Worker = DeadEngine;
  const { KernelClient } = await import("../src/kernel/client");
  const quiet = console.error;
  console.error = () => {};
  const client = new KernelClient();
  let lost = 0;
  let dead = 0;
  client.onLost = () => lost++;
  client.onDead = () => dead++;
  await new Promise((done) => setTimeout(done, 300));
  const r = await Promise.race([client.regenerate(project(), true), new Promise((done) => setTimeout(() => done("waiting"), 200))]);
  console.error = quiet;
  check("an engine that never starts: three tried, then said once; a build ends at once with nothing, the page not left working", made === 3 && lost === 2 && dead === 1 && r === null && !client.busy, { made, lost, dead, r, busy: client.busy });
}
// ---------------------------------------------------------------- the page: a round with no end, and one slept through
// An engine that says it began the round and answers when told to (never, for a round with no end). The page gives
// a round up after BLEND_LIMIT_MS of the time it saw pass - not of the clock's, which runs on while a phone is
// locked or a laptop asleep, page and engine both held still.
{
  class SlowEngine {
    static made: SlowEngine[] = [];
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onerror: unknown = null;
    gone = false;
    asked: { refuse?: string[]; stuck?: string[] }[] = [];
    /** How long the round takes (ms); 0: no end. */
    static takes = 0;
    constructor() {
      SlowEngine.made.push(this);
    }
    postMessage(data: { id: number; msg: { type: string; refuse?: string[]; stuck?: string[] } }) {
      setTimeout(() => {
        if (this.gone) return;
        const { id, msg } = data;
        if (msg.type === "init") return this.onmessage?.({ data: { id, msg: { type: "ready" } } });
        if (msg.type !== "regenerate") return;
        this.asked.push({ refuse: msg.refuse, stuck: msg.stuck });
        const answer = () => !this.gone && this.onmessage?.({ data: { id, msg: { type: "regenerated", result: { bodies: [], sketchPlanes: {}, sketchBoundaries: {}, planes: [], axes: [], errors: [], ms: 0, memoryMB: 50, kernelStackKB: 5 } } } });
        if (msg.refuse?.includes("R")) return answer();
        this.onmessage?.({ data: { id: 0, msg: { type: "step", featureId: "R" } } });
        if (SlowEngine.takes) setTimeout(answer, SlowEngine.takes);
      }, 0);
    }
    terminate() {
      this.gone = true;
    }
  }
  (globalThis as any).Worker = SlowEngine;
  const { KernelClient } = await import("../src/kernel/client");
  const limit = KernelClient.BLEND_LIMIT_MS;
  const clock = Date.now;
  const quiet = console.error;
  console.error = () => {};
  try {
    KernelClient.BLEND_LIMIT_MS = 5000;
    const fs = project([round("R", 2)]);
    // Asleep for five minutes just after the round began; the round itself takes three seconds.
    {
      const client = new KernelClient();
      await client.ready;
      SlowEngine.takes = 3000;
      const first = SlowEngine.made[SlowEngine.made.length - 1];
      const built = client.regenerate(fs, true);
      await new Promise((done) => setTimeout(done, 200));
      let ahead = 5 * 60_000;
      Date.now = () => clock() + ahead;
      await built;
      ahead = 0;
      Date.now = clock;
      check("a round the page slept through: not given up, the engine kept", (client as any).worker === first && !first.gone && first.asked.length === 1 && !(client as any).refused.size, { engines: SlowEngine.made.length, asked: first.asked.length });
    }
    // One with no end: given up once the page has watched it for that long, and the project built without it.
    {
      const before = SlowEngine.made.length;
      const client = new KernelClient();
      await client.ready;
      SlowEngine.takes = 0;
      const first = SlowEngine.made[before];
      const t0 = clock();
      await client.regenerate(fs, true);
      const took = clock() - t0;
      const second = SlowEngine.made[SlowEngine.made.length - 1];
      check("a round with no end: given up after the limit of watched time, built again without it on a new engine", first.gone && second !== first && second.asked.some((a) => !!a.refuse?.includes("R") && !!a.stuck?.includes("R")) && took >= 5000 && took < 9000, { took, engines: SlowEngine.made.length - before });
    }
    // A sweep with no end (a twisted one along a path with sharp corners): given up too, after its own limit. It
    // spun till Stop was pressed.
    {
      const sweepLimit = KernelClient.SWEEP_LIMIT_MS;
      KernelClient.SWEEP_LIMIT_MS = 5000;
      try {
        const before = SlowEngine.made.length;
        const client = new KernelClient();
        await client.ready;
        SlowEngine.takes = 0;
        const first = SlowEngine.made[before];
        const t0 = clock();
        await client.regenerate([...block("B", 20, 20, 20), { id: "R", name: "Sweep", type: "sweep" } as unknown as Feature], true);
        const took = clock() - t0;
        const second = SlowEngine.made[SlowEngine.made.length - 1];
        check("a sweep with no end: given up after its limit, built again without it on a new engine", first.gone && second !== first && second.asked.some((a) => !!a.refuse?.includes("R") && !!a.stuck?.includes("R")) && took >= 5000 && took < 9000, { took });
      } finally {
        KernelClient.SWEEP_LIMIT_MS = sweepLimit;
      }
      const at = (type: string) => KernelClient.stepLimitMs({ id: "x", name: "x", type } as unknown as Feature);
      check("...a loft too; rounds keep theirs; other steps have none, and no sweep that works is near it", at("loft") === KernelClient.SWEEP_LIMIT_MS && at("fillet") === KernelClient.BLEND_LIMIT_MS && at("chamfer") === KernelClient.BLEND_LIMIT_MS && at("extrude") === undefined && at("boolean") === undefined && KernelClient.SWEEP_LIMIT_MS >= 60_000);
    }
  } finally {
    KernelClient.BLEND_LIMIT_MS = limit;
    Date.now = clock;
    console.error = quiet;
  }
}
done();
