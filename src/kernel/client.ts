import type { Feature, Vec3 } from "../doc/types";
import type { BodyHealth, BodyMesh, BodyProps, ProjectedView, ViewSpec, Envelope, ExportFormat, RegenResult, Request, Response } from "./protocol";
import { isTouchDevice } from "../device";

/**
 * The steps as the engine needs them: a reference image without its picture
 * (megabytes the engine never reads, copied across and hashed on every rebuild
 * - every step of a drag). The same for every kind of call, so the engine sees
 * the same steps each time.
 */
function lean(features: Feature[]): Feature[] {
  return features.some((f) => f.type === "image" && f.src) ? features.map((f) => (f.type === "image" ? { ...f, src: "" } : f)) : features;
}

/** Promise-based wrapper around the kernel worker. */
export class KernelClient {
  private worker!: Worker;
  private nextId = 1;
  private pending = new Map<number, (r: Response) => void>();
  ready!: Promise<void>;
  /** The features the running regeneration is for (null when idle). */
  running: Feature[] | null = null;

  // Coalesce regenerations: while one runs, only the most recent request waits.
  private regenRunning = false;
  private regenQueued: { features: Feature[]; saved: boolean; resolve: (r: RegenResult | null) => void } | null = null;
  /** The last answer's meshes by key: the worker sends a mesh once, then just its key. */
  private meshes = new Map<number, BodyMesh>();
  /**
   * Every engine counts its mesh keys from 1, and the view keeps what it drew for a body whose key is the same: a
   * fresh engine (after Stop, after the engine died, a spare swapped in) gave a changed body the key the old engine
   * had given it before, and the old shape stayed on screen. The page's keys are the engine's plus this, new for
   * each engine.
   */
  private keyBase = 0;
  private static engines = 0;

  /**
   * The engine's memory never shrinks: what a step frees is used again by
   * the next ones, but the most it ever took stays taken. Most of what a
   * rebuild uses is freed as it ends; a little is still kept each time, and
   * a big project can still grow over a long session. Past this much a spare
   * engine is started, brought up to date in the background, and swapped in
   * while nothing is running - a phone would otherwise run out after a while
   * of editing. (Not sooner: the spare builds the whole project over again,
   * and the two engines' memory is taken at once until the swap.)
   */
  static RECYCLE_MB = 500;
  /**
   * The same past this much of the kernel's stack lost to the errors one engine caught (steps it could not do,
   * rounds tried again a hair smaller): each takes a little for good, and past about 8 MB the engine breaks down
   * on anything (see kernelErrors.ts). 3 MB: about 100 000 of the usual kind; an everyday rebuild takes 0-2 KB.
   */
  static KERNEL_STACK_SPARE_KB = 3072;
  /** How much of it the project's own build took on a fresh engine (a spare starts with that much gone). */
  private freshStackKB = 0;
  /**
   * The most the engine's kept versions of the project may hold of its memory (MB): Undo and Redo to one of them are
   * instant, the others build again from the step that changed. They fit below where a spare engine takes over
   * (which keeps none of them) all the same. A phone's or a tablet's tab has less to give: about what the four kept
   * before held on a big project (a guitar's are reckoned at 22 MB each), and twenty of a mid-size one's.
   */
  static KEEP_MB = isTouchDevice ? 96 : 200;
  private last: { features: Feature[]; saved: Feature[] | null } = { features: [], saved: null };
  /**
   * Some steps cost the engine tens of MB each time they are rebuilt (taken
   * faster than it is freed): dragging one of their sizes, a rebuild per move,
   * would fill it in seconds. After a rebuild seen to cost a lot, the next
   * previews wait a moment - fewer of them, the drag's last one always shown.
   */
  private memoryMB = 0;
  /** What the last few rebuilds cost, each (MB; the engine's memory grows in jumps, so one rebuild's own cost says little). */
  private costMB = 0;
  private restUntil = 0;
  /** How long previews rest after a rebuild that cost `mb` of the engine's memory (ms). */
  static restFor(mb: number): number {
    return mb < 4 ? 0 : Math.min(400, mb * 8);
  }
  private spare: { worker: Worker; bodies: BodyMesh[] | null; mb?: number; stackKB?: number } | null = null;
  /**
   * What a fresh engine took to build the project (the last spare's memory): a big project needs that much
   * however fresh. A spare is got ready only past this and RECYCLE_MB more - one past RECYCLE_MB alone came
   * out as big, and was replaced by another after every change: the whole project built over again, all the time.
   */
  private freshMB = 0;
  /** The step the rebuild is at (the engine says as each begins). */
  private atStep: string | null = null;
  /** When the engine began the step it is at. */
  private atStepSince = 0;
  /**
   * How long the engine has been at that step, as the page saw it pass: counted watch by watch, none of them for
   * more than a watch and a little. (It was the clock's time since the step began: a phone locked or a laptop asleep
   * for a minute in the middle of a round - page and engine both held still - woke to find the round a minute old,
   * and refused it as one with no end, though it had worked on it for a second.)
   */
  private atStepFor = 0;
  /**
   * A round or a bevel the engine has been at this long has no end to come to: the kernel's own rounding can go on
   * for ever on a thin curved rim, and nothing can stop it inside a step. The engine is put aside for a new one,
   * that step refused (in words, till it is changed) and the rest built - what Stop would do by hand, without the
   * wait. (Every such step that ever came back did so in seconds.)
   */
  static BLEND_LIMIT_MS = 60_000;
  /**
   * The same for a sweep or a loft: one that never finished spun till Stop was pressed (a twisted sweep along a
   * path with sharp corners). Longer than for a round: the slowest that do finish take a few seconds here, a phone
   * several times that.
   */
  static SWEEP_LIMIT_MS = 120_000;
  /** How long a step may take before it is given up as one with no end (undefined: no limit, it is waited for). */
  static stepLimitMs(f: Feature): number | undefined {
    if (f.type === "fillet" || f.type === "chamfer") return KernelClient.BLEND_LIMIT_MS;
    if (f.type === "sweep" || f.type === "loft") return KernelClient.SWEEP_LIMIT_MS;
    return undefined;
  }
  /** Steps refused for that, as they were then (see refused). */
  private stuck = new Set<string>();
  /**
   * Stops waiting for the engine: each is told the step it stopped before and whether the engine is a fresh one
   * (null: no answer in time). Each its own - a second Stop took the first one's place, and the first then threw
   * away whatever engine there was four seconds later, the next project's with it.
   */
  private stops = new Set<(r: { at?: string; fresh: boolean } | null) => void>();
  /**
   * Steps that broke an engine down even on a fresh one (it ran out of memory on them - a round on 1500 edges), as
   * they were then: refused from then on until they are changed, on every engine, the spare's too. (The rebuild
   * ended in that error and every body was gone from the screen; a new engine knew nothing of it and broke down on
   * the same step again.)
   */
  private refused = new Map<string, string>();

  /** The steps to refuse of these: those that broke an engine down, unchanged since. */
  private refuseFor(features: Feature[]): string[] | undefined {
    const ids = features.filter((f) => this.refused.get(f.id) === JSON.stringify(f)).map((f) => f.id);
    return ids.length ? ids : undefined;
  }

  /** The id of the rebuild the engine was last asked for (a Stop is for that one, not for an export in its way). */
  private regenId = 0;
  /** How long Stop waits for the engine to stop between two steps before throwing it away (a step can't be broken off). */
  static STOP_WAIT_MS = 4000;
  /** ... and when another project is being opened: its own rebuild is waiting behind the one stopped. */
  static SWITCH_WAIT_MS = 300;

  constructor() {
    this.start();
  }

  private handler = (e: MessageEvent<Envelope<Response>>) => {
    if (e.data.msg.type === "step") {
      this.atStep = e.data.msg.featureId;
      this.atStepSince = Date.now();
      this.atStepFor = 0;
      return;
    }
    const cb = this.pending.get(e.data.id);
    this.pending.delete(e.data.id);
    cb?.(e.data.msg);
  };

  private start(): void {
    // (None can be started: see watchDeath.)
    if (this.dead) {
      this.ready = Promise.reject(new Error(KernelClient.DEAD));
      this.ready.catch(() => {});
      return;
    }
    // A fresh worker sends every mesh again.
    this.meshes = new Map();
    this.keyBase = ++KernelClient.engines * 2 ** 32;
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = this.handler;
    this.watchDeath(this.worker);
    const worker = this.worker;
    this.ready = this.call({ type: "init" }).then((r) => {
      if (r.type === "error") throw new Error(r.message);
      this.up.add(worker);
      this.deadStarts = 0;
    });
    // (Nobody may be waiting for this one: a refusal is not left unhandled.)
    this.ready.catch(() => {});
  }

  /** Engines that answered that they were ready. */
  private up = new WeakSet<Worker>();
  /** Engines in a row that died before they were ready. */
  private deadStarts = 0;
  /** No engine can be started (see watchDeath): every call ends at once, with DEAD. */
  private dead = false;
  static DEAD = "The geometry engine could not be started";
  /** Told when no engine can be started (the page must be loaded again). */
  onDead: (() => void) | null = null;

  /**
   * The engine died without an answer (out of memory, a fault outside any step): what waits on it would wait for
   * ever, and "Working…" with it. Everything waiting ends, and a fresh engine is started. (A spare swapped in is
   * watched the same: it was not, and an engine that died after a swap left the page working for good.)
   */
  private watchDeath(worker: Worker): void {
    worker.onerror = (e) => {
      if (worker !== this.worker) return;
      // Three engines in a row that died before they were ready (the engine's file could not be loaded: offline
      // with it not kept, or a browser that cannot run it): no more are started. One was started after another
      // without end, each saying the engine had stopped and was started again.
      if (!this.up.has(worker) && ++this.deadStarts >= 3) {
        console.error(`${KernelClient.DEAD}:`, e.message);
        this.dead = true;
        this.hardStop();
        this.onDead?.();
        return;
      }
      console.error("The geometry engine stopped:", e.message);
      this.hardStop();
      this.onLost?.();
    };
  }

  /** A spare engine, given the last saved project (and the last preview): it's ready to take over. */
  private warmSpare(): void {
    if (this.spare) return;
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    const spare: { worker: Worker; bodies: BodyMesh[] | null; mb?: number; stackKB?: number } = { worker, bodies: null };
    this.spare = spare;
    let n = 0;
    const waiting = new Map<number, (r: Response) => void>();
    worker.onmessage = (e: MessageEvent<Envelope<Response>>) => waiting.get(e.data.id)?.(e.data.msg);
    // A spare that dies while it gets ready is let go: another is got ready when it is needed. (It stayed the spare,
    // never ready, and no other was ever started: the engine in use grew on for the rest of the session.)
    worker.onerror = () => {
      worker.terminate();
      if (this.spare === spare) this.spare = null;
    };
    const ask = (msg: Request) =>
      new Promise<Response>((resolve) => {
        waiting.set(++n, resolve);
        worker.postMessage({ id: n, msg } satisfies Envelope<Request>);
      });
    const { features, saved } = this.last;
    (async () => {
      if ((await ask({ type: "init" })).type !== "ready") throw new Error("init");
      const got = new Map<number, BodyMesh>();
      const regen = async (fs: Feature[], asSaved: boolean) => {
        const refuse = this.refuseFor(fs);
        const r = await ask({ type: "regenerate", features: lean(fs), saved: asSaved, refuse, stuck: refuse?.filter((id) => this.stuck.has(id)) });
        if (r.type !== "regenerated") throw new Error("regenerate");
        spare.mb = r.result.memoryMB;
        spare.stackKB = r.result.kernelStackKB;
        const bodies = r.result.bodies.map((b) => ((b as { same?: boolean }).same ? got.get(b.key)! : b));
        for (const b of bodies) got.set(b.key, b);
        return bodies;
      };
      let bodies = saved ? await regen(saved, true) : [];
      if (!saved || features !== saved) bodies = await regen(features, false);
      if (this.spare !== spare) throw new Error("stopped");
      spare.bodies = bodies;
      this.swapIfIdle();
    })().catch(() => {
      worker.terminate();
      if (this.spare === spare) this.spare = null;
    });
  }

  /** The spare engine takes over, if it's ready and nothing is running. */
  private swapIfIdle(): void {
    const s = this.spare;
    if (!s?.bodies || this.regenRunning || this.pending.size) return;
    this.spare = null;
    this.freshMB = s.mb ?? 0;
    this.freshStackKB = s.stackKB ?? 0;
    this.worker.terminate();
    this.worker = s.worker;
    this.worker.onmessage = this.handler;
    this.watchDeath(this.worker);
    this.up.add(this.worker);
    this.ready = Promise.resolve();
    // It sends meshes it already sent (to us, while warming) as keys only.
    const base = (this.keyBase = ++KernelClient.engines * 2 ** 32);
    this.meshes = new Map(s.bodies.map((b) => [base + b.key, { ...b, key: base + b.key }]));
  }

  /**
   * Stop. A rebuild ends before its next step, and what it built is kept (asked again, it carries on from there);
   * one that doesn't answer in time - a long step can't be broken off - or other work (an export) has its engine
   * thrown away and a fresh one started, with nothing built. Says the step it stopped before (or was at), and
   * whether the engine is a fresh one. What is asked for while it waits is built after it, on whichever engine.
   */
  async stop(wait = KernelClient.STOP_WAIT_MS): Promise<{ at?: string; fresh: boolean }> {
    if (this.regenRunning && this.running) {
      this.regenQueued?.resolve(null);
      this.regenQueued = null;
      this.worker.postMessage({ id: 0, msg: { type: "stop", of: this.regenId } } satisfies Envelope<Request>);
      let mine!: (r: { at?: string; fresh: boolean } | null) => void;
      const got = await new Promise<{ at?: string; fresh: boolean } | null>((done) => {
        mine = done;
        this.stops.add(done);
        setTimeout(() => done(null), wait);
      });
      this.stops.delete(mine);
      // (Answered - or the engine was thrown away meanwhile by another Stop, or broke down: said, not done again.)
      if (got) return got;
    }
    const at = this.atStep ?? undefined;
    this.hardStop();
    return { at, fresh: true };
  }

  /** A new engine in place of this one, whose memory is spent: what waits on the old one ends empty. */
  private freshWorker(): void {
    this.spare?.worker.terminate();
    this.spare = null;
    this.worker.terminate();
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const cb of waiting) cb({ type: "error", message: "Stopped" } as Response);
    this.memoryMB = 0;
    this.costMB = 0;
    this.start();
  }

  /** Another project is being opened: what the last one took of a fresh engine says nothing of this one. */
  newProject(): void {
    this.freshMB = 0;
    this.freshStackKB = 0;
  }

  /**
   * Throw the engine away and start a fresh one (what it was working on is lost). Waiting calls end empty; Stops
   * waiting for it are told; and a rebuild asked for since - another project opened, an edit made while a Stop was
   * waiting - is built on the fresh engine (it ended empty with the rest, and that project was never built).
   */
  private hardStop(): void {
    const at = this.atStep ?? undefined;
    this.spare?.worker.terminate();
    this.spare = null;
    this.worker.terminate();
    const waiting = [...this.pending.values()];
    this.pending.clear();
    const next = this.regenQueued;
    this.regenQueued = null;
    for (const cb of waiting) cb({ type: "error", message: "Stopped" } as Response);
    this.regenRunning = false;
    this.running = null;
    this.atStep = null;
    this.start();
    const stops = [...this.stops];
    this.stops.clear();
    for (const s of stops) s({ at, fresh: true });
    this.onBusy?.(false);
    if (next) void this.runRegen(next.features, next.saved, next.resolve);
  }

  /** Told when the kernel starts and stops being busy (to show a busy indicator). */
  onBusy: ((busy: boolean) => void) | null = null;
  /** Told when the engine died and was started again (what was being made is not made). */
  onLost: (() => void) | null = null;
  /** Is anything being worked on, or waiting to be? (What the busy indicator is checked against.) */
  /** How many things are asked of the engine and not yet answered. */
  get waiting(): number {
    return this.pending.size + (this.regenQueued ? 1 : 0);
  }

  get busy(): boolean {
    return this.pending.size > 0 || this.regenRunning || !!this.regenQueued;
  }

  private call(msg: Request): Promise<Response> {
    if (this.dead) return Promise.resolve({ type: "error", message: KernelClient.DEAD } as Response);
    const id = this.nextId++;
    if (this.pending.size === 0) this.onBusy?.(true);
    return new Promise((resolve) => {
      this.pending.set(id, (r) => {
        resolve(r);
        if (this.pending.size === 0 && !this.regenQueued) this.onBusy?.(false);
      });
      this.worker.postMessage({ id, msg } satisfies Envelope<Request>);
    });
  }

  /** Nothing being built and nothing waiting to be: a build asked for now is not in the way of another. */
  get idle(): boolean {
    return !this.regenRunning && !this.regenQueued;
  }

  /**
   * Rebuild geometry. If calls arrive faster than the kernel can answer, the
   * intermediate ones resolve with null (they were superseded).
   */
  regenerate(features: Feature[], saved = false): Promise<RegenResult | null> {
    return new Promise((resolve) => {
      if (this.regenRunning) {
        this.regenQueued?.resolve(null);
        this.regenQueued = { features, saved, resolve };
        return;
      }
      this.runRegen(features, saved, resolve);
    });
  }

  /** `saved`: the project as saved (not a tool's preview) - the engine keeps its steps for Cancel. */
  private async runRegen(features: Feature[], saved: boolean, resolve: (r: RegenResult | null) => void): Promise<void> {
    this.regenRunning = true;
    const worker = this.worker;
    try {
      await this.ready;
    } catch {
      // The engine could not be started. (Or was thrown away while starting: see below.)
    }
    // Thrown away while it waited for the engine to start (a Stop pressed again): it ends empty - it never ended at
    // all, and the page went on counting a rebuild under way. Whoever threw the engine away asks again.
    if (worker !== this.worker) return resolve(null);
    this.running = features;
    this.last = { features, saved: saved ? features : this.last.saved };
    this.atStep = null;
    this.regenId = this.nextId;
    // (A round, bevel, sweep or loft with no end: see BLEND_LIMIT_MS.)
    let gaveUp = false;
    let watched = Date.now();
    const watch = setInterval(() => {
      const now = Date.now();
      // (Since the last watch, or since the step began after it: 2.5 s of it at most, the page held still or not.)
      this.atStepFor += Math.max(0, Math.min(now - Math.max(watched, this.atStepSince), 2500));
      watched = now;
      const f = this.atStep ? features.find((x) => x.id === this.atStep) : undefined;
      const limit = f && KernelClient.stepLimitMs(f);
      if (worker !== this.worker || !f || limit === undefined || this.atStepFor < limit) return;
      clearInterval(watch);
      this.refused.set(f.id, JSON.stringify(f));
      this.stuck.add(f.id);
      console.error(`Refused from now on (it never finished): ${f.name ?? f.id}`);
      gaveUp = true;
      this.atStep = null;
      this.freshWorker();
    }, 2000);
    const refuse = this.refuseFor(features);
    const keep = { swapMB: KernelClient.RECYCLE_MB + this.freshMB, capMB: KernelClient.KEEP_MB };
    const r = await this.call({ type: "regenerate", features: lean(features), saved, refuse, stuck: refuse?.filter((id) => this.stuck.has(id)), keep });
    clearInterval(watch);
    // (Built again on the new engine, that step refused.)
    if (gaveUp) return this.runRegen(features, saved, resolve);
    // Stopped meanwhile: the fresh worker has its own queue.
    if (worker !== this.worker) return resolve(null);
    // A step broke the engine down for good (out of memory on it, fresh engine and all): refused from now on - until
    // it is changed - and the project built again without it, on a new engine (this one's memory is spent on the
    // tries). Everything else is shown, and that step says why. (Each step once at most: no going round.)
    if (r.type === "error" && r.fault && !this.stops.size) {
      const f = features.find((x) => x.id === r.fault);
      const json = f && JSON.stringify(f);
      if (json && this.refused.get(r.fault) !== json) {
        this.refused.set(r.fault, json);
        console.error(`Refused from now on (it broke the geometry engine down): ${f.name ?? r.fault}`);
        this.freshWorker();
        return this.runRegen(features, saved, resolve);
      }
    }
    // Stops waiting for this one: it stopped (before the step it names), or had finished anyway.
    const stoppedAt = r.type === "error" && r.message.startsWith("Stopped:") ? r.message.slice(8) : undefined;
    if (this.stops.size) {
      const stops = [...this.stops];
      this.stops.clear();
      for (const s of stops) s({ at: stoppedAt, fresh: false });
    }
    this.running = null;
    resolve(r.type === "regenerated" ? this.withMeshes(r.result) : null);
    if (r.type === "error" && stoppedAt === undefined) console.error(r.message);
    if (r.type === "regenerated" && r.result.memoryMB !== undefined) {
      // (A fresh engine starts small again: that isn't a rebuild giving memory back.)
      const cost = this.memoryMB ? Math.max(0, r.result.memoryMB - this.memoryMB) : 0;
      if (r.result.memoryMB < this.memoryMB) this.costMB = 0;
      this.memoryMB = r.result.memoryMB;
      // (A project built from nothing - just opened: that much is the project's own, not memory lost along the way.)
      if (r.result.fromNothing) this.freshMB = r.result.memoryMB;
      this.costMB = this.costMB * 0.7 + cost * 0.3;
      this.restUntil = performance.now() + KernelClient.restFor(this.costMB);
    }
    if (r.type === "regenerated" && r.result.fromNothing) this.freshStackKB = r.result.kernelStackKB ?? 0;
    // A preview waiting its turn rests first (whatever is asked meanwhile takes its place).
    const rest = this.restUntil - performance.now();
    if (this.regenQueued && !this.regenQueued.saved && rest > 0) {
      await new Promise((done) => setTimeout(done, rest));
      if (worker !== this.worker) return;
    }
    this.regenRunning = false;
    // A big engine: a spare is got ready (also in the middle of a drag, where
    // it used to wait for the drag to end), and takes over between two rebuilds.
    // (Or one whose kernel has caught a great many errors: see KERNEL_STACK_SPARE_KB.)
    if (r.type === "regenerated" && ((r.result.memoryMB ?? 0) > KernelClient.RECYCLE_MB + this.freshMB || (r.result.kernelStackKB ?? 0) > KernelClient.KERNEL_STACK_SPARE_KB + this.freshStackKB)) this.warmSpare();
    this.swapIfIdle();
    const q = this.regenQueued;
    this.regenQueued = null;
    if (q) this.runRegen(q.features, q.saved, q.resolve);
  }

  /** Meshes sent as their key only (unchanged bodies): the ones the page has. */
  private withMeshes(result: RegenResult): RegenResult {
    const bodies = result.bodies.map((b) => {
      const key = this.keyBase + b.key;
      if (!(b as { same?: boolean }).same) return { ...b, key };
      const had = this.meshes.get(key)!;
      // (The same object when nothing about it changed: the view keeps what it drew.)
      return had.id === b.id && had.name === b.name ? had : { ...had, id: b.id, name: b.name };
    });
    this.meshes = new Map(bodies.map((b) => [b.key, b]));
    return { ...result, bodies };
  }

  /** The bodies drawn in views, hidden lines found (for BIM drawings). */
  async drawing(features: Feature[], views: ViewSpec[], bodies?: string[]): Promise<ProjectedView[]> {
    await this.ready;
    const r = await this.call({ type: "drawing", features: lean(features), views, bodies });
    if (r.type === "drawing") return r.views;
    throw new Error(r.type === "error" ? r.message : "Could not draw the views");
  }

  /** Each body's volume, area, centre of mass and box (for BIM). */
  async properties(features: Feature[]): Promise<BodyProps[]> {
    await this.ready;
    const r = await this.call({ type: "properties", features: lean(features) });
    if (r.type === "properties") return r.bodies;
    throw new Error(r.type === "error" ? r.message : "Could not measure the bodies");
  }

  /** One body's volume and box, measured on the solid (for Measure). Null: no such body. */
  async sizes(features: Feature[], body: string): Promise<{ volume: number | null; box: [Vec3, Vec3] } | null> {
    await this.ready;
    const r = await this.call({ type: "sizes", features: lean(features), body });
    if (r.type === "sizes") return r.sizes;
    throw new Error(r.type === "error" ? r.message : "Could not measure the body");
  }

  /** Each body's health: valid, closed, solids, faces, volume (the console's sg.health()). */
  async health(features: Feature[]): Promise<BodyHealth[]> {
    await this.ready;
    const r = await this.call({ type: "health", features: lean(features) });
    if (r.type === "health") return r.bodies;
    throw new Error(r.type === "error" ? r.message : "Could not check the bodies");
  }

  /** `colors`: the bodies' colours ("#rrggbb" by body id), written into a STEP file; `names`: the names given to them, likewise. */
  async export(features: Feature[], format: ExportFormat, bodies?: string[], colors?: Record<string, string>, names?: Record<string, string>): Promise<Blob> {
    await this.ready;
    const r = await this.call({ type: "export", features: lean(features), format, bodies, colors, names });
    if (r.type === "exported") return r.blob;
    throw new Error(r.type === "error" ? r.message : "Export failed");
  }
}
