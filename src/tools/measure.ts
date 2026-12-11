import type { PinDef, PinOf, Vec3 } from "../doc/types";
import type { Viewport } from "../view/viewport";
import { settings } from "../settings";
import { cross, dist, dot, len, sub } from "../geom";
import type { BodyMesh } from "../kernel/protocol";
import { icons } from "../ui/icons";
import { el } from "../ui/ui";
import { trim, UNIT_MM, UNIT_LABEL, units } from "../units";
import type { ToolPointer } from "../view/input";
import { hitToSel, sameSel, type AppContext, type Sel, type Tool } from "./tool";

export interface MeasureHost extends AppContext {
  readonly pins: PinDef[];
  setPins(p: PinDef[]): void;
  /** A pinned measurement shown lit on the model (null: none). */
  lightPin(i: number | null): void;
  /** The pinned measurement whose label is at that place on the page (null: none). */
  pinAt(clientX: number, clientY: number): number | null;
}

interface Row {
  name: string;
  value: string;
  at: Vec3;
  a?: Vec3;
  b?: Vec3;
  /** A line through these points instead (an angle's arc). */
  path?: Vec3[];
}

/** Where the Measure window was moved to (its top left corner, on the page): it opens there again. */
let placed: { x: number; y: number } | null = null;
/** Its two switches folded away (a phone's arrow beside the X): room for the values on a small screen. */
let folded = false;

/**
 * The highest a movable window may go: under the bar across the top of the page. Dragged up under the project's
 * name and File, Items, More, its top bar was behind them - every try to drag it back pressed one of those.
 */
export function topLimit(): number {
  const bar = document.getElementById("topbar")?.getBoundingClientRect();
  return bar && bar.height ? bar.bottom + 4 : 4;
}

/**
 * Measure: tap faces, edges or bodies; a window lists what can be measured
 * about them (and between two of them). Pin any value to keep it visible.
 *
 * The window is moved by its top bar and closed by its X. It stays short: the values of what is picked, and under
 * them the pinned ones in a list of their own that scrolls - many pins do not make the window any taller.
 */
export class MeasureTool implements Tool {
  readonly id = "measure";
  private items: Sel[] = [];
  private card: HTMLElement | null = null;
  private deltas = false;

  constructor(private app: MeasureHost) {
    // What is picked when Measure is opened is what it measures: picked first and Measure tapped after, it began
    // with nothing and asked for it all again. (Taken here: the tool being left lets its picks go as it closes.)
    this.items = app.selection.filter((s) => s.kind === "body" || s.kind === "face" || s.kind === "edge" || s.kind === "vertex");
  }

  enter(): void {
    this.app.ui.setTools([{ id: "exit", label: "Exit Measure", icon: "exit", shortcut: "Esc", run: () => this.app.setTool(null) }]);
    // The view tools stay, this one lit and pulsing (tap it again to close it).
    this.app.ui.setBottom(this.app.bottomTools());
    this.app.ui.setHint("Tap faces, edges or points to see their sizes. Double-tap for a whole body.");
    this.card = el("div", "measure-card");
    document.body.append(this.card);
    if (placed) this.moveTo(placed.x, placed.y);
    // (The page made smaller, the phone turned: back inside it.)
    window.addEventListener("resize", this.keepIn);
    if (this.items.length) this.app.setSelection(this.items);
    this.render();
  }

  private keepIn = (): void => {
    if (placed) this.moveTo(placed.x, placed.y);
  };

  /** The window with its top left corner there - as near as the page lets it be (it never leaves it). */
  private moveTo(x: number, y: number): void {
    const c = this.card;
    if (!c) return;
    const r = c.getBoundingClientRect();
    const nx = Math.max(4, Math.min(window.innerWidth - r.width - 4, x));
    const ny = Math.max(topLimit(), Math.min(window.innerHeight - Math.min(r.height, 80) - 4, y));
    c.style.width = `${r.width}px`;
    c.style.left = `${nx}px`;
    c.style.top = `${ny}px`;
    c.style.right = "auto";
    c.style.bottom = "auto";
    placed = { x: nx, y: ny };
  }

  exit(): void {
    this.app.lightPin(null);
    window.removeEventListener("resize", this.keepIn);
    this.card?.remove();
    this.app.ui.setHint(null);
    this.app.setSelection([]);
    this.app.setHover(null);
  }

  /**
   * The pinned measurements as they were before each change made to them here, and those taken back: the list's own
   * undo and redo, which leave the model's steps alone.
   */
  private pinUndo: PinDef[][] = [];
  private pinRedo: PinDef[][] = [];
  /** About to change them (one pinned, one unpinned, all cleared). */
  private pinsChange(): void {
    this.pinUndo.push(this.app.pins);
    this.pinRedo.length = 0;
  }

  /** The rows of the pinned list, in the pins' order. */
  private pinRows: HTMLElement[] = [];
  /** The pin whose label on the model is pointed at (null: none). */
  private overPin: number | null = null;

  /** The pin whose label is under the pointer. */
  private pinUnder(p: ToolPointer): number | null {
    const r = this.app.view.canvas.getBoundingClientRect();
    return this.app.pinAt(p.x + r.left, p.y + r.top);
  }

  /**
   * A pin pointed at on the model: lit there, and its row lit in the list - brought into view where the list is long
   * and it was scrolled out of it. (The list lit the model's; the other way round there was nothing.)
   */
  private pointAtPin(i: number | null): void {
    if (i === this.overPin) return;
    this.overPin = i;
    this.pinRows.forEach((row, k) => row.classList.toggle("lit", k === i));
    this.app.lightPin(i);
    if (i !== null) this.pinRows[i]?.scrollIntoView({ block: "nearest" });
  }

  hover(p: ToolPointer | null): void {
    const pin = p ? this.pinUnder(p) : null;
    this.pointAtPin(pin);
    if (pin !== null) return void this.app.setHover(null);
    this.app.setHover(p ? hitToSel(this.app.view.pick(p.x, p.y, { edgeTolPx: p.tol, profiles: false, planes: false })) : null);
  }

  tap(p: ToolPointer, count: number): void {
    // A tap on a pin's label (a finger has no hover): it and its row lit; tapped again, let go.
    const pin = this.pinUnder(p);
    if (pin !== null) return this.pointAtPin(pin === this.overPin && p.type === "touch" ? null : pin);
    let s = hitToSel(this.app.view.pick(p.x, p.y, { edgeTolPx: p.tol, profiles: false, planes: false }));
    if (!s) {
      // Empty space: first clears, second leaves Measure.
      if (!this.items.length) return this.app.setTool(null);
      this.items = [];
    } else {
      if (count >= 2 && (s.kind === "face" || s.kind === "edge" || s.kind === "vertex")) s = { kind: "body", body: s.body };
      const i = this.items.findIndex((x) => sameSel(x, s!));
      // (Any number of them: faces add up to a total area, edges to a total length. Tapped again, one is let go.)
      if (i >= 0) this.items.splice(i, 1);
      else this.items = [...this.items, s];
    }
    this.app.setSelection(this.items);
    this.render();
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === "Escape") {
      if (this.items.length) {
        this.items = [];
        this.app.setSelection([]);
        this.render();
      } else this.app.setTool(null);
      return true;
    }
    return false;
  }

  private render(): void {
    if (!this.card) return;
    // (Where its pinned list was scrolled to stays, as the rest is drawn again.)
    const scrolled = this.card.querySelector(".measure-pins")?.scrollTop ?? 0;
    this.card.innerHTML = "";
    // Its top bar: the window is moved by it; the X closes Measure.
    const bar = el("div", "measure-bar");
    bar.append(el("div", "panel-title", "Measure"));
    const close = el("button", "icon-btn");
    close.type = "button";
    close.title = "Close Measure";
    close.innerHTML = icons.close;
    close.addEventListener("pointerdown", (e) => e.stopPropagation());
    close.addEventListener("click", () => this.app.setTool(null));
    // (A phone: an arrow that folds the two switches away, and brings them back.)
    const fold = el("button", "icon-btn measure-fold");
    fold.type = "button";
    fold.title = folded ? "Show the options" : "Hide the options";
    fold.innerHTML = folded ? icons.foldDown : icons.foldUp;
    fold.addEventListener("pointerdown", (e) => e.stopPropagation());
    fold.addEventListener("click", () => ((folded = !folded), this.render()));
    bar.append(fold, close);
    this.card.classList.toggle("folded", folded);
    let grab: { id: number; dx: number; dy: number } | null = null;
    bar.addEventListener("pointerdown", (e) => {
      const r = this.card!.getBoundingClientRect();
      grab = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
      bar.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    bar.addEventListener("pointermove", (e) => {
      if (grab && e.pointerId === grab.id) this.moveTo(e.clientX - grab.dx, e.clientY - grab.dy);
    });
    const drop = (e: PointerEvent) => {
      if (grab && e.pointerId === grab.id) grab = null;
    };
    bar.addEventListener("pointerup", drop);
    bar.addEventListener("pointercancel", drop);
    this.card.append(bar);
    const rows = this.measurements();
    const head = el("label", "measure-toggle");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = this.deltas;
    box.addEventListener("change", () => ((this.deltas = box.checked), this.render()));
    head.append(box, " Include X, Y, Z deltas");
    const show = el("label", "measure-toggle");
    const sbox = document.createElement("input");
    sbox.type = "checkbox";
    sbox.checked = settings.value.showPinned;
    sbox.addEventListener("change", () => settings.set("showPinned", sbox.checked));
    show.append(sbox, " Show pinned measurements");
    this.card.append(head, show);
    if (!rows.length) this.card.append(el("div", "measure-empty", this.items.length ? "Pick a second thing to measure to" : "Nothing selected"));
    for (const r of rows) {
      const row = el("div", "measure-row");
      row.append(el("div", "measure-value", r.value), el("div", "measure-name", r.name));
      const pin = el("button", "icon-btn", "📌");
      pin.title = "Pin to always show";
      // (With what it is of: it is measured again when the model changes.)
      const kind = baseName(r.name);
      const nth = rows.filter((x) => baseName(x.name) === kind).indexOf(r);
      const of = this.items.every((s) => s.kind === "body" || s.kind === "face" || s.kind === "edge" || s.kind === "vertex") ? (structuredClone(this.items) as PinOf[]).map((o) => marked(this.app.view, o)) : undefined;
      pin.addEventListener("click", () => (this.pinsChange(), this.app.addPin({ name: kind, ...(of ? { of, nth } : {}), text: r.value, at: r.at, a: r.a, b: r.b, ...(r.path ? { path: r.path } : {}) }), this.render()));
      row.append(pin);
      this.card.append(row);
    }
    // The pinned ones: a list of their own, a few lines tall, that scrolls - however many there are.
    const pins = this.app.pins;
    if (!pins.length) this.pinRows = [];
    // Its head: how many, and - for the pinned ones alone - back a step, forward a step, and all of them off.
    const phead = el("div", "measure-pins-head");
    phead.append(el("span", "", `Pinned (${pins.length})`));
    const tools = el("div", "measure-pins-tools");
    const step = (icon: string, title: string, from: PinDef[][], to: PinDef[][]) => {
      const b = el("button", "icon-btn");
      b.type = "button";
      b.title = title;
      b.innerHTML = icon;
      b.disabled = !from.length;
      b.addEventListener("click", () => {
        const back = from.pop();
        if (!back) return;
        to.push(this.app.pins);
        this.app.lightPin(null);
        this.app.setPins(back);
        this.render();
      });
      return b;
    };
    const clear = el("button", "text-btn", "Clear all");
    clear.disabled = !pins.length;
    clear.addEventListener("click", () => (this.pinsChange(), this.app.setPins([]), this.render()));
    tools.append(step(icons.undo, "Undo the last change to the pinned measurements", this.pinUndo, this.pinRedo), step(icons.redo, "Redo it", this.pinRedo, this.pinUndo), clear);
    phead.append(tools);
    // (All of them taken off: the head stays, for the way back.)
    if (!pins.length && (this.pinUndo.length || this.pinRedo.length)) this.card.append(phead);
    if (pins.length) {
      const list = el("div", "measure-pins");
      // Each by what it measures, numbered among its own kind: "Minimum distance (2)". Pointed at, it is lit on the
      // model - a list of bare numbers said nothing of which was which.
      const seen = new Map<string, number>();
      this.pinRows = [];
      pins.forEach((p, i) => {
        const row = el("div", "measure-pin");
        this.pinRows.push(row);
        if (i === this.overPin) row.classList.add("lit");
        const kind = p.name ?? "Measurement";
        const k = (seen.get(kind) ?? 0) + 1;
        seen.set(kind, k);
        const text = el("div", "");
        text.append(el("div", "measure-value", p.text), el("div", "measure-name", `${kind} (${k})`));
        row.append(text);
        row.addEventListener("pointerenter", () => (row.classList.add("lit"), this.app.lightPin(i)));
        row.addEventListener("pointerleave", () => (row.classList.remove("lit"), this.app.lightPin(null)));
        // (A finger has no hover: a tap on the row lights it, another lets it go.)
        row.addEventListener("click", (e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          const on = !row.classList.contains("lit");
          list.querySelectorAll(".measure-pin.lit").forEach((x) => x.classList.remove("lit"));
          row.classList.toggle("lit", on);
          this.app.lightPin(on ? i : null);
        });
        const off = el("button", "icon-btn");
        off.type = "button";
        off.title = "Unpin";
        off.innerHTML = icons.close;
        off.addEventListener("click", () => (this.pinsChange(), this.app.lightPin(null), this.app.setPins(this.app.pins.filter((_, n) => n !== i)), this.render()));
        row.append(off);
        list.append(row);
      });
      this.card.append(phead, list);
      list.scrollTop = scrolled;
    }
    // (Drawn again taller or shorter: still inside the page.)
    if (placed) this.moveTo(placed.x, placed.y);
  }

  /** The model was made again (a step undone, a size changed): the values shown are the new ones. */
  refresh(): void {
    this.render();
  }

  private measurements(): Row[] {
    // A body's volume and size measured on the solid, asked of the engine once for the mesh shown: the mesh's figures
    // are shown until they come, then these in their place.
    for (const s of this.items) {
      if (s.kind !== "body") continue;
      const b = this.app.view.body(s.body);
      if (!b || !wantExactSizes(b)) continue;
      void this.app.kernel
        .sizes(this.app.store.doc.features, s.body)
        .then((got) => {
          // (Only for the mesh it was asked for: the model made again since has its own.)
          if (got && this.app.view.body(s.body)?.positions === b.positions && setExactSizes(b, got) && this.card) this.render();
        })
        .catch(() => {
          // (The mesh's figures stay.)
        });
    }
    return measureRows(this.app.view, this.items, this.deltas);
  }
}

const baseName = (name: string) => name.split(" · ")[0];

/**
 * A pinned measurement as it is on the model now: measured again from what it was pinned on. Null where it carries
 * nothing to measure from (an older pin, an angle pinned in a sketch) or what it measured is not there any more.
 */
export function remeasured(view: Viewport, pin: PinDef): PinDef | null {
  if (!pin.of?.length || !pin.name) return null;
  const of = pin.of.map((o) => found(view, o));
  if (of.some((o) => !o)) return null;
  // (How near two things come is worked out only for a pin of it: it is the costly one, and this runs on every
  // preview of a drag.)
  const rows = measureRows(view, of as Sel[], /^(Δ|Point)/.test(pin.name), true, pin.name === NEAREST).filter((r) => baseName(r.name) === pin.name);
  const r = rows[pin.nth ?? 0];
  if (!r) return null;
  const { a: _a, b: _b, path: _p, ...rest } = pin;
  return { ...rest, of: of as PinOf[], text: r.value, at: r.at, ...(r.a && r.b ? { a: r.a, b: r.b } : {}), ...(r.path ? { path: r.path } : {}) };
}

/**
 * A pinned measurement that could not be measured again (remeasured gave null) as shown: one whose pick is not there
 * any more stays pinned and says it is gone, with what it was (it went on showing its old value as if it were still
 * so); an older one with nothing to measure from, as it was pinned.
 */
export function gonePin(pin: PinDef): PinDef {
  return pin.of?.length && pin.name ? { ...pin, text: `Gone (was ${pin.text})` } : pin;
}

/**
 * How big a body is (the diagonal of its box): what "near" and "far" are measured against on it. Kept by its mesh's
 * corners: a body a step did not change keeps them, even as another object under another name.
 */
const spans = new WeakMap<object, number>();
function span(b: BodyMesh): number {
  let d = spans.get(b.positions);
  if (d === undefined) {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < b.positions.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], b.positions[i]);
      hi[i % 3] = Math.max(hi[i % 3], b.positions[i]);
    }
    d = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
    spans.set(b.positions, d);
  }
  return d;
}

/** A thing picked, with what it looks like now (a face's or an edge's middle, direction and size) to find it by later. */
export function marked(view: Viewport, s: PinOf): PinOf {
  const b = view.body(s.body);
  const { at: _a, dir: _d, size: _s, ...bare } = s;
  if (s.kind === "face" && s.face !== undefined && b?.faces[s.face]) {
    const f = b.faces[s.face];
    return { ...bare, at: f.center, dir: f.normal, size: f.area };
  }
  if (s.kind === "edge" && s.edge !== undefined && b?.edges[s.edge]) {
    const e = b.edges[s.edge];
    return { ...bare, at: e.mid, dir: e.dir, size: e.length };
  }
  // (A point too, by where it is: points are numbered anew when the body changes anywhere.)
  if (s.kind === "vertex" && s.vertex !== undefined) {
    const v = view.vertexOf(s.body, s.vertex);
    if (v) return { ...bare, at: v };
  }
  return bare;
}

/**
 * A thing a pin measures, as it is on the model now: the face or the edge of its body most like the one it was -
 * nearest, facing or running the same way, about as big - whatever number it has there now (null: nothing like it
 * is left). A step that moves a face makes that face anew, and the body's faces are numbered differently after it:
 * by number alone, a pin on two faces ended up measuring another face altogether.
 */
export function found(view: Viewport, o: PinOf): PinOf | null {
  const b = view.body(o.body);
  if (!b) return null;
  // A point: the body's point nearest where it was, if one is near. By its number alone, a round put on another edge
  // of the block numbered the points anew, and a pin from a corner measured from another corner.
  if (o.kind === "vertex") {
    if (!o.at) return marked(view, o);
    let best = { i: -1, d: Infinity };
    for (let i = 0; ; i++) {
      const v = view.vertexOf(o.body, i);
      if (!v) break;
      const d = dist(v, o.at);
      if (d < best.d) best = { i, d };
    }
    if (best.i < 0 || best.d > 0.1 * span(b)) return null;
    return marked(view, { ...o, vertex: best.i });
  }
  if (o.kind !== "face" && o.kind !== "edge") return o;
  // (A pin from before it kept these: by its number, and marked from here on.)
  if (!o.at || !o.dir || o.size === undefined) return marked(view, o);
  const L = span(b);
  const cost = (at: Vec3, dir: Vec3, size: number, same: boolean) => dist(at, o.at!) / L + (1 - (same ? dot(dir, o.dir!) : Math.abs(dot(dir, o.dir!)))) + (0.25 * Math.abs(size - o.size!)) / Math.max(size, o.size!, 1e-9);
  let best = { i: -1, c: Infinity };
  if (o.kind === "face")
    b.faces.forEach((f, i) => {
      const c = cost(f.center, f.normal, f.area, true);
      if (c < best.c) best = { i, c };
    });
  else
    b.edges.forEach((e, i) => {
      const c = cost(e.mid, e.dir, e.length, false);
      if (c < best.c) best = { i, c };
    });
  if (best.i < 0 || best.c > 1.2) return null;
  return marked(view, o.kind === "face" ? { ...o, face: best.i } : { ...o, edge: best.i });
}

/** The row of how near two things come, at their nearest points. */
const NEAREST = "Minimum distance";

/**
 * What can be measured about the things picked (and between two of them). `strict`: nothing unless every one is there.
 * `nearestToo`: with how near two things come (false: without it, for a pin of something else).
 */
export function measureRows(view: Viewport, items: Sel[], deltas: boolean, strict = false, nearestToo = true): Row[] {
  {
    const out: Row[] = [];
    const info = items.map((s) => describe(view, s, deltas)).filter((x): x is Described => !!x);
    if (strict && info.length !== items.length) return [];
    const mid = (p: Vec3, q: Vec3): Vec3 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
    const middle = (ps: Vec3[]): Vec3 => [0, 1, 2].map((k) => ps.reduce((s, p) => s + p[k], 0) / ps.length) as Vec3;
    // The order: how far apart two things are at their nearest, then between their middles; then area; then the rest.
    // The angle of two straight things. Two edges that meet at a corner: the angle between them there, as it is
    // (a hexagon's is 120 degrees, not 60), said at that corner. Anything else: the angle their directions make.
    let angle: Row | null = null;
    if (info.length === 2 && info[0].dir && info[1].dir) {
      const [a, b] = info;
      const [ea, eb] = items.map((s) => (s.kind === "edge" ? view.body(s.body)?.edges[s.edge] : undefined));
      let corner: { at: Vec3; u: Vec3; v: Vec3 } | null = null;
      if (ea && eb) {
        const tol = 1e-6 * (1 + ea.length + eb.length);
        for (const [p, p2] of [[ea.start, ea.end], [ea.end, ea.start]] as [Vec3, Vec3][])
          for (const [q, q2] of [[eb.start, eb.end], [eb.end, eb.start]] as [Vec3, Vec3][]) if (!corner && dist(p, q) < tol) corner = { at: p, u: sub(p2, p), v: sub(q2, q) };
      }
      // Two edges that do not touch: where their lines cross, run on (the angle between the ways from there to each
      // edge) - or, where they never cross or only far off, at the end of the first nearest the second, with the
      // second's direction carried there.
      if (!corner && ea && eb) {
        const far = (e: typeof ea, x: Vec3): Vec3 => (dist(e.start, x) > dist(e.end, x) ? e.start : e.end);
        const [d1, d2, w] = [sub(ea.end, ea.start), sub(eb.end, eb.start), sub(ea.start, eb.start)];
        const [A, B, C, D, E] = [dot(d1, d1), dot(d1, d2), dot(d2, d2), dot(d1, w), dot(d2, w)];
        const den = A * C - B * B;
        const size = ea.length + eb.length;
        if (den > 1e-9 * A * C) {
          const [s, t] = [(B * E - C * D) / den, (A * E - B * D) / den];
          const p: Vec3 = [ea.start[0] + d1[0] * s, ea.start[1] + d1[1] * s, ea.start[2] + d1[2] * s];
          const q: Vec3 = [eb.start[0] + d2[0] * t, eb.start[1] + d2[1] * t, eb.start[2] + d2[2] * t];
          if (dist(p, q) < 1e-6 * (1 + size) && dist(p, a.anchor) < 4 * size && dist(p, b.anchor) < 4 * size) corner = { at: p, u: sub(far(ea, p), p), v: sub(far(eb, p), p) };
        }
        if (!corner && den > 1e-9 * A * C) {
          const at = dist(ea.start, b.anchor) <= dist(ea.end, b.anchor) ? ea.start : ea.end;
          const u = sub(far(ea, at), at);
          const k = (dot(u, d2) >= 0 ? 1 : -1) * (len(u) / (len(d2) || 1));
          corner = { at, u, v: [d2[0] * k, d2[1] * k, d2[2] * k] };
        }
      }
      // Two flat faces: seen along the line their planes meet in, they are two lines - the arc is between those, at
      // that line (on the edge they share, where they share one), from the way to one face round to the way to the
      // other. Planes that meet only far off: at the first face, the second's way carried there.
      const [fa, fb] = items.map((s) => (s.kind === "face" ? view.body(s.body)?.faces[s.face] : undefined));
      if (fa?.plane && fb?.plane) {
        const [n1, n2] = [fa.normal, fb.normal];
        const L = cross(n1, n2);
        const k = dot(n1, n2);
        if (len(L) > 1e-6) {
          const M = mid(fa.center, fb.center);
          const [g1, g2] = [dot(n1, sub(fa.center, M)), dot(n2, sub(fb.center, M))];
          const [p, q] = [(g1 - k * g2) / (1 - k * k), (g2 - k * g1) / (1 - k * k)];
          const X: Vec3 = [M[0] + p * n1[0] + q * n2[0], M[1] + p * n1[1] + q * n2[1], M[2] + p * n1[2] + q * n2[2]];
          const l = len(L);
          const across = (c: Vec3): Vec3 => {
            const w = sub(c, X);
            const t = dot(w, L) / (l * l);
            return [w[0] - L[0] * t, w[1] - L[1] * t, w[2] - L[2] * t];
          };
          const [u, v] = [across(fa.center), across(fb.center)];
          const size = Math.sqrt(fa.area) + Math.sqrt(fb.area);
          if (len(u) > 1e-9 && len(v) > 1e-9) {
            // (Out to most of the way to the nearer face's middle: an arc a third of that was a speck under its own label.)
            if (len(u) < 4 * size && len(v) < 4 * size) corner = { at: X, u: u.map((x) => x * 2.4) as Vec3, v: v.map((x) => x * 2.4) as Vec3 };
            else {
              const r = Math.sqrt(fa.area);
              corner = { at: fa.center, u: u.map((x) => (-x / len(u)) * r) as Vec3, v: v.map((x) => (-x / len(v)) * r) as Vec3 };
            }
          }
        }
      }
      const cos = corner ? dot(corner.u, corner.v) / (len(corner.u) * len(corner.v) || 1) : Math.abs(dot(a.dir!, b.dir!));
      // (A flat face's way is its normal: an edge with a face makes the angle to the face, not to its normal - an
      // upright edge on a top face is at 90 degrees to it.)
      const toNormal = !corner && (items[0].kind === "face") !== (items[1].kind === "face");
      const ang = (toNormal ? 90 : 0) + ((toNormal ? -1 : 1) * Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
      angle = { name: "Angle", value: `${trim(ang, 2)}°`, at: corner?.at ?? mid(a.anchor, b.anchor) };
      // At a corner: the arc from one edge round to the other, a third of the way along the shorter one, and the
      // angle said at the middle of it.
      const th = (ang * Math.PI) / 180;
      if (corner && th > 0.02 && th < Math.PI - 0.02) {
        const [lu, lv] = [len(corner.u), len(corner.v)];
        const r = Math.min(lu, lv) / 3;
        const path: Vec3[] = [];
        for (let k = 0; k <= 24; k++) {
          const t = k / 24;
          const [p, q] = [Math.sin((1 - t) * th) / Math.sin(th), Math.sin(t * th) / Math.sin(th)];
          path.push([0, 1, 2].map((i) => corner!.at[i] + r * ((p * corner!.u[i]) / lu + (q * corner!.v[i]) / lv)) as Vec3);
        }
        angle.path = path;
        angle.at = path[12];
      }
    }
    const edgePair = items.length === 2 && items.every((s) => s.kind === "edge");
    if (info.length === 2) {
      const [a, b] = info;
      // (Two points: one distance, not the same one twice under two names.)
      const m = nearestToo && !items.every((s) => s.kind === "vertex") ? nearest(a.pieces(), b.pieces()) : null;
      if (m) out.push({ name: NEAREST, value: lenText(m.d), at: mid(m.p, m.q), a: m.p, b: m.q });
      out.push({ name: "Distance (centers)", value: lenText(dist(a.anchor, b.anchor)), at: mid(a.anchor, b.anchor), a: a.anchor, b: b.anchor });
      // (Two edges: their angle next - it is what two edges are picked for.)
      if (angle && edgePair) out.push(angle);
    }
    // Faces add up: one total, not a line for each. (One face alone: its own area, with what kind of face it is.)
    const faces = items.flatMap((s) => (s.kind === "face" ? [view.body(s.body)?.faces[s.face]] : [])).filter((f): f is NonNullable<typeof f> => !!f);
    if (faces.length > 1) out.push({ name: `Total surface area · ${faces.length} faces`, value: fmtArea(faces.reduce((s, f) => s + f.area, 0)), at: middle(faces.map((f) => f.center)) });
    // ...and so do edges.
    const edges = items.flatMap((s) => (s.kind === "edge" ? [view.body(s.body)?.edges[s.edge]] : [])).filter((e): e is NonNullable<typeof e> => !!e);
    if (edges.length > 1) out.push({ name: `Total length · ${edges.length} edges`, value: lenText(edges.reduce((s, e) => s + e.length, 0)), at: middle(edges.map((e) => e.mid)) });
    // Each thing's own sizes - with many picked, not its area or its length again (those are in the totals).
    const first = (d: Described) => d.rows.filter((r) => /^(Volume|Surface area)/.test(r.name));
    for (const d of info) if (faces.length <= 1) out.push(...first(d));
    for (const d of info) out.push(...d.rows.filter((r) => !/^(Volume|Surface area)/.test(r.name) && !(edges.length > 1 && /^Length/.test(r.name)) && !(info.length > 2 && /^(Diameter|Radius)/.test(r.name))));
    if (info.length === 2) {
      const [a, b] = info;
      if (deltas) {
        const d = sub(b.anchor, a.anchor);
        ["X", "Y", "Z"].forEach((n, i) => {
          const end = [...a.anchor] as Vec3;
          end[i] = b.anchor[i];
          out.push({ name: `Δ${n}`, value: lenText(Math.abs(d[i])), at: mid(a.anchor, end), a: a.anchor, b: end });
        });
      }
      if (angle && !edgePair) out.push(angle);
    }
    return out;
  }
}

function describe(view: Viewport, s: Sel, deltas: boolean): Described | null {
  {
    if (s.kind !== "face" && s.kind !== "edge" && s.kind !== "body" && s.kind !== "vertex") return null;
    const b = view.body(s.body);
    if (!b) return null;
    if (s.kind === "vertex") {
      const v = view.vertexOf(s.body, s.vertex);
      if (!v) return null;
      // (A point has no size of its own: it is picked to measure from. Its X, Y, Z are listed only with the X, Y, Z
      // deltas asked for.)
      const u = UNIT_MM[units()];
      return { rows: deltas ? [{ name: "Point (X, Y, Z)", value: v.map((c) => trim(c / u, 3)).join(", "), at: v }] : [], anchor: v, pieces: () => prepare({ k: 1, c: Float64Array.from(v) }) };
    }
    if (s.kind === "face") {
      const f = b.faces[s.face];
      if (!f) return null;
      const g = b.faceGroups.find((x) => x.face === s.face);
      const rows: Row[] = [{ name: `Surface area · ${niceType(f.type)}`, value: fmtArea(f.area), at: f.center }];
      // A round face (a shaft, a hole): its diameter, pinned as a line straight across it.
      if (f.round) {
        const r = f.round.r;
        const across = acrossCylinder(b, s.face, r, f.round.hole, f.center);
        rows.push({ name: f.round.hole ? "Diameter · hole" : "Diameter", value: `Ø ${lenText(2 * r)}`, at: across?.mid ?? f.center, ...(across ? { a: across.a, b: across.b } : {}) });
        rows.push({ name: "Radius", value: `R ${lenText(r)}`, at: across?.b ?? f.center, ...(across ? { a: across.mid, b: across.b } : {}) });
      }
      return { rows, anchor: f.center, pieces: () => trianglesOf(b, g?.start ?? 0, g?.count ?? 0), dir: f.plane ? f.normal : undefined };
    }
    if (s.kind === "edge") {
      const e = b.edges[s.edge];
      if (!e) return null;
      const g = b.edgeGroups.find((x) => x.edge === s.edge);
      const pts = edgePoints(b, g);
      const rows: Row[] = [{ name: `Length · ${niceType(e.type)}`, value: lenText(e.length), at: e.mid, ...(e.type === "LINE" ? { a: e.start, b: e.end } : {}) }];
      let anchor = e.mid;
      if (e.type === "CIRCLE" && pts.length >= 3) {
        const three: [Vec3, Vec3, Vec3] = [pts[0], pts[Math.floor(pts.length / 3)], pts[Math.floor((2 * pts.length) / 3)]];
        const r = circumradius(...three);
        if (r) rows.push({ name: "Diameter", value: lenText(2 * r), at: e.mid }, { name: "Radius", value: lenText(r), at: e.mid });
        // (A whole circle is measured from its centre - two pins' top circles 30 apart are 30 apart, not rim to rim.)
        const c = circumcentre(...three);
        if (c && dist(e.start, e.end) < 1e-6 * (1 + e.length)) anchor = c;
      }
      // (Its line pieces: each two points of its group one piece, as the edge is drawn.)
      return { rows, anchor, pieces: () => (g ? kept(b.edgePositions, b.edgePositions, `e${g.start}:${g.count}`, () => linePieces(b.edgePositions, g.start, g.count)) : prepare({ k: 2, c: new Float64Array(0) })), dir: e.type === "LINE" ? e.dir : undefined };
    }
    // (Its box and its volume from its mesh as it is, worked out once for that mesh: not again on every model made for
    // a pin of its volume, or of anything else between it and another.)
    const { min, max, volume } = bodySizes(b);
    const center: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const area = b.faces.reduce((s2, f) => s2 + f.area, 0);
    return {
      rows: [
        // (A whole body: how much of it there is, then its skin, then the box it fits in.)
        // (Not closed - a mesh with a hole, a sheet: it holds no volume. The figure worked out for it meant nothing: a
        // 40 mm cube with two triangles missing showed 21,340 mm³.)
        { name: "Volume", value: b.openEdges?.length ? "none - it is not closed" : fmtVolume(volume), at: center },
        { name: "Surface area", value: fmtArea(area), at: center },
        { name: "Size (X × Y × Z)", value: `${figures((max[0] - min[0]) / UNIT_MM[units()])} × ${figures((max[1] - min[1]) / UNIT_MM[units()])} × ${lenText(max[2] - min[2])}`, at: center },
      ],
      anchor: center,
      pieces: () => trianglesOf(b, 0, b.indices.length),
    };
  }
}

interface Described {
  rows: Row[];
  anchor: Vec3;
  /** What it is made of, to measure how near it comes - made only when that is asked (a body's are many). */
  pieces: () => Prepared;
  dir?: Vec3;
}

/**
 * A thing's pieces: its mesh's triangles (a face, a body), its line's pieces (an edge), or one point. Each has `k`
 * corners, and `c` is their x, y, z one after another, piece after piece. (From a mesh, as it holds them: its
 * numbers are all a Float32Array's, and the same numbers read the same from one.)
 */
interface Pieces {
  k: number;
  c: Float32Array | Float64Array;
}

/** Pieces with their tree of boxes (null: there are none), ready to be measured how near they come to others. */
interface Prepared {
  pieces: Pieces;
  tree: BoxTree | null;
}

const prepare = (pieces: Pieces): Prepared => ({ pieces, tree: boxTree(pieces) });

/**
 * What was worked out from a mesh to measure it, kept with that mesh: its pieces and their trees (a face's, the whole
 * body's, an edge's), and the body's box and volume. Measure is asked about the same things again and again - the
 * window on every model made, a pin of the nearest distance on every preview of a drag - and the trees of two bodies'
 * triangles were most of that (10 ms for two of 30,000 triangles each, every time).
 *
 * Kept by the mesh's own arrays, weakly (they go, it goes): a body a step did not change keeps the very same arrays,
 * and one changed or moved comes with new ones - it is never measured from what was made for the old ones. (Nothing
 * writes into a mesh's arrays once it is made.)
 */
interface MeshWork {
  parts: Map<string, Prepared>;
  sizes?: { min: number[]; max: number[]; volume: number };
  /** The same measured on the solid, once the engine has said (asked: it has been asked). */
  exact?: { min: number[]; max: number[]; volume: number };
  asked?: boolean;
}
const work = new WeakMap<object, WeakMap<object, MeshWork>>();
function workOf(a: object, b: object): MeshWork {
  let inner = work.get(a);
  if (!inner) work.set(a, (inner = new WeakMap()));
  let w = inner.get(b);
  if (!w) inner.set(b, (w = { parts: new Map() }));
  return w;
}

/**
 * The trees kept, the longest unused first, each with how many pieces it has: past MOST_KEPT pieces in all, the
 * longest unused are let go (a tree takes about 150 bytes a triangle, and a phone has only so much); one with more
 * than that on its own is never kept. Held weakly here too: one whose mesh is gone is gone, and only its count is
 * left to let go.
 */
interface Kept {
  p: WeakRef<Prepared>;
  parts: WeakRef<Map<string, Prepared>>;
  key: string;
  n: number;
}
const recent = new Set<Kept>();
const keptAs = new WeakMap<Prepared, Kept>();
let keptPieces = 0;
const MOST_KEPT = 200_000;
/** How many trees were made (for the tests: the same things measured again are not made again). */
let made = 0;
export const treesMade = (): number => made;

/** A mesh's pieces (and their tree) by `key`, as made before for these arrays - or made now, and kept. */
function kept(a: object, b: object, key: string, make: () => Pieces): Prepared {
  const parts = workOf(a, b).parts;
  let p = parts.get(key);
  if (p) {
    const k = keptAs.get(p);
    if (k) recent.delete(k), recent.add(k);
    return p;
  }
  p = prepare(make());
  made++;
  const n = p.pieces.c.length / (3 * p.pieces.k);
  // (One past MOST_KEPT on its own is used for this call and not kept: nor is anything kept let go for it. Kept, it
  // stayed as long as its mesh did, and a body of 300,000 triangles measured second held 46 MB.)
  if (n > MOST_KEPT) return p;
  parts.set(key, p);
  const k: Kept = { p: new WeakRef(p), parts: new WeakRef(parts), key, n };
  keptAs.set(p, k);
  recent.add(k);
  keptPieces += k.n;
  for (const o of recent) {
    if (keptPieces <= MOST_KEPT && recent.size <= 1000) break;
    if (o === k) continue;
    recent.delete(o);
    keptPieces -= o.n;
    const q = o.p.deref();
    const m = o.parts.deref();
    if (q && m?.get(o.key) === q) m.delete(o.key);
  }
  return p;
}

/** The triangles of a mesh's index range, with their tree: a face's, or the whole body's. */
function trianglesOf(b: BodyMesh, start: number, count: number): Prepared {
  return kept(b.positions, b.indices, `t${start}:${count}`, () => triangles(b.positions, b.indices, start, count));
}

function triangles(positions: Float32Array, indices: Uint32Array, start: number, count: number): Pieces {
  const n = count - (count % 3);
  const c = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    const v = indices[start + i] * 3;
    c[3 * i] = positions[v];
    c[3 * i + 1] = positions[v + 1];
    c[3 * i + 2] = positions[v + 2];
  }
  return { k: 3, c };
}

/** An edge's line pieces: its group's points two by two (an odd one at the end left out). */
function linePieces(edgePositions: Float32Array, start: number, count: number): Pieces {
  const n = count - (count % 2);
  const c = new Float32Array(3 * n);
  for (let i = 0; i < 3 * n; i++) c[i] = edgePositions[3 * start + i];
  return { k: 2, c };
}

/**
 * Should the engine be asked for this body's volume and box, measured on the solid? Once for each mesh: true the
 * first time only. (The mesh's own are a little short on round bodies: a 20 mm round bar measured 19.988 x 19.994,
 * its volume 0.16% less than it is.)
 */
export function wantExactSizes(b: BodyMesh): boolean {
  const w = workOf(b.positions, b.indices);
  if (w.asked) return false;
  return (w.asked = true);
}

/** The engine's volume and box for this mesh's body: shown from now on. True if they are new. */
export function setExactSizes(b: BodyMesh, got: { volume: number | null; box: [Vec3, Vec3] }): boolean {
  const w = workOf(b.positions, b.indices);
  const [min, max] = got.box;
  if (w.exact || ![...min, ...max].every(Number.isFinite) || max.some((x, i) => x < min[i])) return false;
  // (An open surface has no volume: the mesh's figure stays, as before.)
  const volume = got.volume ?? bodySizes(b).volume;
  w.exact = { min: [...min], max: [...max], volume };
  return true;
}

/** A body's box and volume, worked out once for its mesh (or as the engine measured them on the solid). */
function bodySizes(b: BodyMesh): { min: number[]; max: number[]; volume: number } {
  const w = workOf(b.positions, b.indices);
  if (w.exact) return w.exact;
  if (w.sizes) return w.sizes;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const P = b.positions;
  for (let i = 0; i < P.length; i++) {
    const v = P[i];
    if (v < min[i % 3]) min[i % 3] = v;
    if (v > max[i % 3]) max[i % 3] = v;
  }
  return (w.sizes = { min, max, volume: volume(P, b.indices) });
}

function edgePoints(b: BodyMesh, g: { start: number; count: number } | undefined): Vec3[] {
  if (!g) return [];
  const out: Vec3[] = [];
  for (let i = g.start; i < g.start + g.count; i++) out.push([b.edgePositions[i * 3], b.edgePositions[i * 3 + 1], b.edgePositions[i * 3 + 2]]);
  return out;
}

/**
 * A line straight across a round face, through its axis, level with the
 * middle of the face: its ends on the surface (null where the face's own
 * normals can't tell the axis).
 */
function acrossCylinder(b: BodyMesh, face: number, r: number, hole: boolean, center: Vec3): { a: Vec3; b: Vec3; mid: Vec3 } | null {
  const g = b.faceGroups.find((x) => x.face === face);
  if (!g || !g.count) return null;
  const at = (i: number): { p: Vec3; n: Vec3 } => {
    const v = b.indices[i] * 3;
    return { p: [b.positions[v], b.positions[v + 1], b.positions[v + 2]], n: [b.normals[v], b.normals[v + 1], b.normals[v + 2]] };
  };
  const first = at(g.start);
  // The surface's normals all stand square to the axis: two far apart give it.
  let axis: Vec3 | null = null;
  let best = 0.2;
  for (let i = g.start; i < g.start + g.count; i++) {
    const c = cross(first.n, at(i).n);
    const l = len(c);
    if (l > best) {
      best = l;
      axis = [c[0] / l, c[1] / l, c[2] / l];
    }
  }
  if (!axis) return null;
  // (A hole's surface faces its axis, a shaft's away from it.)
  const k = hole ? r : -r;
  const onAxis: Vec3 = [first.p[0] + first.n[0] * k, first.p[1] + first.n[1] * k, first.p[2] + first.n[2] * k];
  const t = dot(sub(center, onAxis), axis);
  const mid: Vec3 = [onAxis[0] + axis[0] * t, onAxis[1] + axis[1] * t, onAxis[2] + axis[2] * t];
  const side = dot(first.n, axis);
  const u0: Vec3 = [first.n[0] - axis[0] * side, first.n[1] - axis[1] * side, first.n[2] - axis[2] * side];
  const ul = len(u0);
  if (ul < 1e-9) return null;
  const u: Vec3 = [u0[0] / ul, u0[1] / ul, u0[2] / ul];
  return { a: [mid[0] - u[0] * r, mid[1] - u[1] * r, mid[2] - u[2] * r], b: [mid[0] + u[0] * r, mid[1] + u[1] * r, mid[2] + u[2] * r], mid };
}

const along = (p: Vec3, d: Vec3, t: number): Vec3 => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/**
 * The most pairs of pieces measured exactly for one nearest distance, and the most whose boxes are looked at: past
 * either, the nearest found so far is it (a fraction of a second at most, on a mesh made to be slow to measure).
 */
const MOST_TESTS = 200_000;
const MOST_LOOKS = 20_000_000;

/**
 * How near two things come: the nearest points of their pieces (triangles, line pieces, points) - not only of their
 * meshes' corners, which a flat face has four of (a plate and a cube 5 over it measured 63.8 between corners). Null
 * where one of them has no pieces.
 *
 * Each one's pieces are in a tree of boxes, and two parts of the trees are looked into only where their boxes come
 * nearer than the best so far, the nearest first: most pairs are never looked at. (All pairs were, each passed over
 * only where a ball round each piece was too far - and a long thin triangle's ball is big: two plates with many
 * holes took most of a second, again on every preview of a drag with a pin on them.)
 */
function nearest({ pieces: a, tree: ta }: Prepared, { pieces: b, tree: tb }: Prepared): { d: number; p: Vec3; q: Vec3 } | null {
  if (!ta || !tb) return null;
  let best = { d: Infinity, p: [0, 0, 0] as Vec3, q: [0, 0, 0] as Vec3 };
  // (Boxes this far apart, squared, or farther are passed over: no nearer than the best, to a billionth of it.)
  let far = Infinity;
  let tests = 0;
  let looks = 0;
  const visit = (i: number, j: number, gap: number): void => {
    if (gap >= far || tests >= MOST_TESTS || looks >= MOST_LOOKS) return;
    const leafA = ta.right[i] < 0;
    const leafB = tb.right[j] < 0;
    if (leafA && leafB) {
      for (let x = ta.left[i], xe = x - ta.right[i]; x < xe; x++)
        for (let y = tb.left[j], ye = y - tb.right[j]; y < ye; y++) {
          const pa = ta.order[x];
          const pb = tb.order[y];
          looks++;
          if (gap2(ta.box, pa, tb.box, pb) >= far) continue;
          // (Their boxes near, but one wholly to one side of the other's plane, farther than the best: no nearer.
          // A shaft in a hole: each piece of its side has a few of the hole's boxes about it.)
          const side = Math.max(aside(ta, pa, b, pb), aside(tb, pb, a, pa));
          if (side * side >= far) continue;
          const across = apart(ta, a, pa, tb, b, pb);
          if (across * across >= far) continue;
          tests++;
          const m = piecesNearest(piece(a, pa), piece(b, pb));
          if (m.d < best.d) {
            best = m;
            far = m.d * m.d * (1 - 2e-9);
            // (Touching: nothing comes nearer.)
            if (m.d === 0) return;
          }
        }
      return;
    }
    // The bigger of the two is looked into: its two halves, the nearer first.
    if (leafB || (!leafA && reach(ta.node, i) >= reach(tb.node, j))) {
      const l = ta.left[i];
      const r = ta.right[i];
      const gl = gap2(ta.node, l, tb.node, j);
      const gr = gap2(ta.node, r, tb.node, j);
      if (gl <= gr) {
        visit(l, j, gl);
        visit(r, j, gr);
      } else {
        visit(r, j, gr);
        visit(l, j, gl);
      }
    } else {
      const l = tb.left[j];
      const r = tb.right[j];
      const gl = gap2(ta.node, i, tb.node, l);
      const gr = gap2(ta.node, i, tb.node, r);
      if (gl <= gr) {
        visit(i, l, gl);
        visit(i, r, gr);
      } else {
        visit(i, r, gr);
        visit(i, l, gl);
      }
    }
  };
  visit(0, 0, gap2(ta.node, 0, tb.node, 0));
  return best;
}

/** One of the pieces, as its corners. */
function piece({ k, c }: Pieces, i: number): Vec3[] {
  const out: Vec3[] = [];
  for (let t = 0, o = 3 * k * i; t < k; t++, o += 3) out.push([c[o], c[o + 1], c[o + 2]]);
  return out;
}

/** How far apart two boxes are, squared (0: they meet). Each is six numbers from `i`, `j` six times on: lowest x, y, z, then highest. */
function gap2(A: Float64Array, i: number, B: Float64Array, j: number): number {
  let s = 0;
  for (let x = 0; x < 3; x++) {
    const g = Math.max(A[6 * i + x] - B[6 * j + 3 + x], B[6 * j + x] - A[6 * i + 3 + x]);
    if (g > 0) s += g * g;
  }
  return s;
}

/**
 * How far another piece's corners all are to one side of a triangle's plane, at the least (0: on both sides of it,
 * or a piece with no plane): no point of the two comes nearer than that.
 */
function aside(t: BoxTree, i: number, { k, c }: Pieces, j: number): number {
  const nx = t.plane[4 * i];
  const ny = t.plane[4 * i + 1];
  const nz = t.plane[4 * i + 2];
  const h = t.plane[4 * i + 3];
  if (!nx && !ny && !nz) return 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (let s = 0, o = 3 * k * j; s < k; s++, o += 3) {
    const v = nx * c[o] + ny * c[o + 1] + nz * c[o + 2] - h;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return lo > 0 ? lo : hi < 0 ? -hi : 0;
}

/**
 * How far apart two pieces are along the way from the middle of one's box to the middle of the other's, at the least
 * (0: they overlap that way): two long thin slanted triangles side by side have boxes that overlap, and are far apart.
 */
function apart(ta: BoxTree, a: Pieces, i: number, tb: BoxTree, b: Pieces, j: number): number {
  const ux = tb.box[6 * j] + tb.box[6 * j + 3] - ta.box[6 * i] - ta.box[6 * i + 3];
  const uy = tb.box[6 * j + 1] + tb.box[6 * j + 4] - ta.box[6 * i + 1] - ta.box[6 * i + 4];
  const uz = tb.box[6 * j + 2] + tb.box[6 * j + 5] - ta.box[6 * i + 2] - ta.box[6 * i + 5];
  const l = Math.sqrt(ux * ux + uy * uy + uz * uz);
  if (!(l > 0)) return 0;
  let hi = -Infinity;
  for (let s = 0, o = 3 * a.k * i; s < a.k; s++, o += 3) hi = Math.max(hi, ux * a.c[o] + uy * a.c[o + 1] + uz * a.c[o + 2]);
  let lo = Infinity;
  for (let s = 0, o = 3 * b.k * j; s < b.k; s++, o += 3) lo = Math.min(lo, ux * b.c[o] + uy * b.c[o + 1] + uz * b.c[o + 2]);
  return Math.max(0, (lo - hi) / l);
}

/** How big a box is: the sum of its sides. */
const reach = (A: Float64Array, i: number) => A[6 * i + 3] - A[6 * i] + A[6 * i + 4] - A[6 * i + 1] + A[6 * i + 5] - A[6 * i + 2];

/**
 * Pieces in a tree of boxes: each node's box holds its pieces, and a node of more than a few is split in two across
 * the way their middles spread most, at the middle of that spread.
 */
interface BoxTree {
  /** Each piece's box (six numbers: lowest x, y, z, then highest). */
  box: Float64Array;
  /** Each node's box. Node 0 holds them all. */
  node: Float64Array;
  /** A node's two halves; for one not split, where its pieces start in `order`, and minus how many there are. */
  left: Int32Array;
  right: Int32Array;
  /** The pieces' numbers, a node's together. */
  order: Int32Array;
  /**
   * Each triangle's plane: the way it faces (of length 1), then how far along that way it is. All 0 for a piece with
   * no plane: a line piece, a point, or a triangle too thin to tell its way well.
   */
  plane: Float64Array;
}

function boxTree({ k, c }: Pieces): BoxTree | null {
  const n = Math.floor(c.length / (3 * k));
  if (!n) return null;
  const box = new Float64Array(6 * n);
  const middle = new Float64Array(3 * n);
  for (let i = 0; i < n; i++)
    for (let x = 0; x < 3; x++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let t = 0, o = 3 * k * i + x; t < k; t++, o += 3) {
        if (c[o] < lo) lo = c[o];
        if (c[o] > hi) hi = c[o];
      }
      box[6 * i + x] = lo;
      box[6 * i + 3 + x] = hi;
      middle[3 * i + x] = (lo + hi) / 2;
    }
  const plane = new Float64Array(4 * n);
  if (k === 3)
    for (let i = 0, o = 0; i < n; i++, o += 9) {
      const ux = c[o + 3] - c[o];
      const uy = c[o + 4] - c[o + 1];
      const uz = c[o + 5] - c[o + 2];
      const vx = c[o + 6] - c[o];
      const vy = c[o + 7] - c[o + 1];
      const vz = c[o + 8] - c[o + 2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
      // (A sliver's way is not told well from its sides: its plane is not used.)
      if (!(l > 1e-4 * Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz))) continue;
      plane[4 * i] = nx / l;
      plane[4 * i + 1] = ny / l;
      plane[4 * i + 2] = nz / l;
      plane[4 * i + 3] = (nx * c[o] + ny * c[o + 1] + nz * c[o + 2]) / l;
    }
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  const node = new Float64Array(12 * n);
  const left = new Int32Array(2 * n);
  const right = new Int32Array(2 * n);
  let nodes = 0;
  // (Nothing made anew for each node - no lists of six or of two - as a body's tree is made on every preview of a
  // drag that moves it, with a pin on it.)
  const build = (s: number, e: number, depth: number): number => {
    const id = nodes++;
    const at = 6 * id;
    if (e - s <= 4) {
      left[id] = s;
      right[id] = s - e;
      // A node not split: its pieces' boxes together.
      for (let x = 0; x < 3; x++) {
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = s; i < e; i++) {
          const p = 6 * order[i] + x;
          if (box[p] < lo) lo = box[p];
          if (box[p + 3] > hi) hi = box[p + 3];
        }
        node[at + x] = lo;
        node[at + 3 + x] = hi;
      }
      return id;
    }
    // Across the way the pieces' middles spread most, at the middle of that spread.
    let x0 = Infinity;
    let y0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let z1 = -Infinity;
    for (let i = s; i < e; i++) {
      const p = 3 * order[i];
      if (middle[p] < x0) x0 = middle[p];
      if (middle[p] > x1) x1 = middle[p];
      if (middle[p + 1] < y0) y0 = middle[p + 1];
      if (middle[p + 1] > y1) y1 = middle[p + 1];
      if (middle[p + 2] < z0) z0 = middle[p + 2];
      if (middle[p + 2] > z1) z1 = middle[p + 2];
    }
    const axis = x1 - x0 >= y1 - y0 && x1 - x0 >= z1 - z0 ? 0 : y1 - y0 >= z1 - z0 ? 1 : 2;
    const cut = axis === 0 ? (x0 + x1) / 2 : axis === 1 ? (y0 + y1) / 2 : (z0 + z1) / 2;
    const spread = axis === 0 ? x1 - x0 : axis === 1 ? y1 - y0 : z1 - z0;
    let m = s;
    if (spread > 0 && depth < 60)
      for (let i = s; i < e; i++)
        if (middle[3 * order[i] + axis] < cut) {
          const t = order[i];
          order[i] = order[m];
          order[m++] = t;
        }
    // (All on one side - or a tree grown too deep - halves by count.)
    if (m === s || m === e) m = (s + e) >> 1;
    const l = build(s, m, depth + 1);
    const r = build(m, e, depth + 1);
    left[id] = l;
    right[id] = r;
    // A node split: its two halves' boxes together.
    for (let x = 0; x < 3; x++) {
      let lo = Infinity;
      let hi = -Infinity;
      if (node[6 * l + x] < lo) lo = node[6 * l + x];
      if (node[6 * l + 3 + x] > hi) hi = node[6 * l + 3 + x];
      if (node[6 * r + x] < lo) lo = node[6 * r + x];
      if (node[6 * r + 3 + x] > hi) hi = node[6 * r + 3 + x];
      node[at + x] = lo;
      node[at + 3 + x] = hi;
    }
    return id;
  };
  build(0, n, 0);
  // (Kept for as long as its mesh is: without the room made for more nodes than there are.)
  return { box, node: node.slice(0, 6 * nodes), left: left.slice(0, nodes), right: right.slice(0, nodes), order, plane };
}

function piecesNearest(a: Vec3[], b: Vec3[]): { d: number; p: Vec3; q: Vec3 } {
  const flat = (t: Vec3[]) => t.length === 3 && len(cross(sub(t[1], t[0]), sub(t[2], t[0]))) < 1e-12;
  // (A triangle with no area is its three sides.)
  if (flat(a)) return [[a[0], a[1]], [a[1], a[2]], [a[2], a[0]]].map((s) => piecesNearest(s, b)).reduce((x, y) => (y.d < x.d ? y : x));
  if (flat(b)) return [[b[0], b[1]], [b[1], b[2]], [b[2], b[0]]].map((s) => piecesNearest(a, s)).reduce((x, y) => (y.d < x.d ? y : x));
  if (a.length < 3 && b.length < 3) {
    const [p, q] = segSeg(a[0], a[1] ?? a[0], b[0], b[1] ?? b[0]);
    return { d: dist(p, q), p, q };
  }
  if (a.length < 3) return segTri(a[0], a[1] ?? a[0], b);
  if (b.length < 3) {
    const m = segTri(b[0], b[1] ?? b[0], a);
    return { d: m.d, p: m.q, q: m.p };
  }
  let best = segTri(a[0], a[1], b);
  for (const [s, t] of [[a[1], a[2]], [a[2], a[0]]]) {
    const m = segTri(s, t, b);
    if (m.d < best.d) best = m;
  }
  for (const [s, t] of [[b[0], b[1]], [b[1], b[2]], [b[2], b[0]]]) {
    const m = segTri(s, t, a);
    if (m.d < best.d) best = { d: m.d, p: m.q, q: m.p };
  }
  return best;
}

/** The nearest points of a line piece (or a point: both ends the same) and a triangle. */
function segTri(s: Vec3, t: Vec3, tri: Vec3[]): { d: number; p: Vec3; q: Vec3 } {
  const hit = segThroughTri(s, t, tri);
  if (hit) return { d: 0, p: hit, q: hit };
  const qs = ptTri(s, tri);
  let best = { d: dist(s, qs), p: s, q: qs };
  const qt = ptTri(t, tri);
  if (dist(t, qt) < best.d) best = { d: dist(t, qt), p: t, q: qt };
  for (const [u, v] of [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]]) {
    const [p, q] = segSeg(s, t, u, v);
    if (dist(p, q) < best.d) best = { d: dist(p, q), p, q };
  }
  return best;
}

/** The nearest points of two line pieces (either may be a point). */
function segSeg(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): [Vec3, Vec3] {
  const [d1, d2, r] = [sub(q1, p1), sub(q2, p2), sub(p1, p2)];
  const [a, e, f] = [dot(d1, d1), dot(d2, d2), dot(d2, r)];
  const eps = 1e-18;
  let s = 0;
  let t = 0;
  if (a <= eps && e <= eps) return [p1, p2];
  if (a <= eps) t = clamp01(f / e);
  else {
    const c = dot(d1, r);
    if (e <= eps) s = clamp01(-c / a);
    else {
      const b = dot(d1, d2);
      const den = a * e - b * b;
      s = den > eps ? clamp01((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) [t, s] = [0, clamp01(-c / a)];
      else if (t > 1) [t, s] = [1, clamp01((b - c) / a)];
    }
  }
  return [along(p1, d1, s), along(p2, d2, t)];
}

/** The point of a triangle nearest a point. */
function ptTri(p: Vec3, [a, b, c]: Vec3[]): Vec3 {
  const [ab, ac, ap] = [sub(b, a), sub(c, a), sub(p, a)];
  const [d1, d2] = [dot(ab, ap), dot(ac, ap)];
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b);
  const [d3, d4] = [dot(ab, bp), dot(ac, bp)];
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return along(a, ab, d1 / (d1 - d3));
  const cp = sub(p, c);
  const [d5, d6] = [dot(ab, cp), dot(ac, cp)];
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return along(a, ac, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return along(b, sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6)));
  const den = 1 / (va + vb + vc);
  return along(along(a, ab, vb * den), ac, vc * den);
}

/** Where a line piece goes through a triangle (null where it does not). */
function segThroughTri(p: Vec3, q: Vec3, [a, b, c]: Vec3[]): Vec3 | null {
  const [e1, e2, d] = [sub(b, a), sub(c, a), sub(q, p)];
  const h = cross(d, e2);
  const det = dot(e1, h);
  if (Math.abs(det) < 1e-12) return null;
  const s = sub(p, a);
  const u = dot(s, h) / det;
  if (u < 0 || u > 1) return null;
  const w = cross(s, e1);
  const v = dot(d, w) / det;
  if (v < 0 || u + v > 1) return null;
  const t = dot(e2, w) / det;
  return t < 0 || t > 1 ? null : along(p, d, t);
}

function circumcentre(a: Vec3, b: Vec3, c: Vec3): Vec3 | null {
  const [ab, ac] = [sub(b, a), sub(c, a)];
  const n = cross(ab, ac);
  const n2 = dot(n, n);
  if (n2 < 1e-18) return null;
  const [u, v] = [cross(n, ab), cross(ac, n)];
  const [k1, k2] = [dot(ac, ac) / (2 * n2), dot(ab, ab) / (2 * n2)];
  return [0, 1, 2].map((i) => a[i] + u[i] * k1 + v[i] * k2) as Vec3;
}

function circumradius(a: Vec3, b: Vec3, c: Vec3): number | null {
  const ab = len(sub(b, a));
  const bc = len(sub(c, b));
  const ca = len(sub(a, c));
  const area2 = len(cross(sub(b, a), sub(c, a)));
  return area2 > 1e-12 ? (ab * bc * ca) / (2 * area2) : null;
}

/** Signed-tetrahedron volume of the (closed) mesh. */
function volume(p: Float32Array, indices: Uint32Array): number {
  let v = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3;
    const c = indices[i + 1] * 3;
    const d = indices[i + 2] * 3;
    v += (p[a] * (p[c + 1] * p[d + 2] - p[c + 2] * p[d + 1]) - p[a + 1] * (p[c] * p[d + 2] - p[c + 2] * p[d]) + p[a + 2] * (p[c] * p[d + 1] - p[c + 1] * p[d])) / 6;
  }
  return Math.abs(v);
}

/**
 * A length in the project's unit: three decimals, or three figures below 1 (a 0.3 mm gap in a project in metres said
 * 0 m, in feet 0.001 ft). What is less than a millionth of a mm is 0: two faces that touch, not 1e-9.
 */
function lenText(mm: number): string {
  return `${Math.abs(mm) < 1e-6 ? "0" : figures(mm / UNIT_MM[units()])} ${UNIT_LABEL[units()]}`;
}

function fmtArea(mm2: number): string {
  const k = UNIT_MM[units()];
  return `${figures(mm2 / (k * k))} ${UNIT_LABEL[units()]}²`;
}

function fmtVolume(mm3: number): string {
  const k = UNIT_MM[units()];
  return `${figures(mm3 / (k * k * k))} ${UNIT_LABEL[units()]}³`;
}

/** Three decimals, or three figures below 1: a 2 mm cube in inches is 0.000488 in³ (it said 0 in³). */
function figures(v: number): string {
  return Math.abs(v) >= 1 || v === 0 ? trim(v, 3) : String(Number(v.toPrecision(3)));
}

function niceType(t: string): string {
  return t.toLowerCase().replace(/_/g, " ").replace("bspline", "free-form").replace("cylindre", "cylinder");
}
