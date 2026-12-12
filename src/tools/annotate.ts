// 3D dimension annotations: a dimension line with arrowheads, an optional
// floating input (Total/Offset + value + pin), and the layer of pinned measurements.

import { BufferGeometry, ConeGeometry, Group, Line, LineBasicMaterial, LineDashedMaterial, Mesh, MeshBasicMaterial, Vector3 } from "three";
import { mergingCommits } from "../doc/store";
import type { PinDef, Vec3 } from "../doc/types";
import { el } from "../ui/ui";
import { numpadInput, openNumpad, typingInto } from "../ui/numpad";
import { settings } from "../settings";
import { evaluate, toDisplay, trim, UNIT_LABEL, units } from "../units";
import type { Viewport } from "../view/viewport";

const COLOR = 0xdfe6f3;

/** Making a variable from a value box (the app says how): the window that asks its name, with the box's value in it. */
let newVariable: ((value: string) => Promise<string | null>) | null = null;
export function dimVariables(create: (value: string) => Promise<string | null>): void {
  newVariable = create;
}
/** Saying why Enter was refused in a value box (the app says how: a message). */
let refused: ((words: string) => void) | null = null;
export function dimRefusals(say: (words: string) => void): void {
  refused = say;
}
/** Why Enter was refused in another value box by the model (a pattern's count), said the same way. */
export function sayRefused(words: string): void {
  refused?.(words);
}

/** Dashed line a→b with screen-constant arrowheads at both ends. */
class DimLine {
  readonly group = new Group();
  private line: Line;
  private heads: Mesh[];
  private a = new Vector3();
  private b = new Vector3();

  constructor(
    private view: Viewport,
    color = COLOR,
    private solid = false,
  ) {
    const opts = { color, depthTest: false, transparent: true };
    this.line = new Line(new BufferGeometry(), solid ? new LineBasicMaterial(opts) : new LineDashedMaterial({ ...opts, dashSize: 1, gapSize: 1 }));
    this.line.renderOrder = 11;
    const mat = new MeshBasicMaterial({ color, depthTest: false, transparent: true });
    this.heads = [0, 1].map(() => {
      const m = new Mesh(new ConeGeometry(0.35, 1, 12), mat);
      m.renderOrder = 11;
      return m;
    });
    this.group.add(this.line, ...this.heads);
  }

  set(a: Vec3, b: Vec3): void {
    this.a.set(...a);
    this.b.set(...b);
    this.line.geometry.setFromPoints([this.a, this.b]);
    this.layout();
  }

  /** A line through many points (an angle's arc): an arrowhead at each end, pointing the way the line runs out there. */
  setPath(pts: Vec3[]): void {
    const n = pts.length;
    this.a.set(...pts[0]);
    this.b.set(...pts[n - 1]);
    this.ends = [this.a.clone().sub(new Vector3(...pts[1])).normalize(), this.b.clone().sub(new Vector3(...pts[n - 2])).normalize()];
    this.pathLen = pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1], p[2] - pts[i - 1][2]) : 0), 0);
    this.line.geometry.setFromPoints(pts.map((p) => new Vector3(...p)));
    this.layout();
  }
  /** A path's two ways out, at its start and its end (null: a straight line from a to b). */
  private ends: [Vector3, Vector3] | null = null;
  private pathLen = 0;

  layout(): void {
    const wpp = this.view.cam.worldPerPixel(this.view.height);
    if (!this.solid) {
      const mat = this.line.material as LineDashedMaterial;
      mat.dashSize = wpp * 6;
      mat.gapSize = wpp * 4;
      this.line.computeLineDistances();
    }
    const dir = this.b.clone().sub(this.a);
    const len = this.ends ? this.pathLen : dir.length();
    const show = len > wpp * 20;
    dir.normalize();
    const s = wpp * 11;
    for (const [i, h] of this.heads.entries()) {
      h.visible = show;
      h.scale.setScalar(s);
      // Cone points +Y; tips sit on the ends, pointing outwards.
      const out = this.ends ? this.ends[i].clone() : i === 0 ? dir.clone().negate() : dir.clone();
      h.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), out);
      h.position.copy(i === 0 ? this.a : this.b).addScaledVector(out, -s / 2);
    }
  }

  dispose(): void {
    this.line.geometry.dispose();
    this.heads.forEach((h) => h.geometry.dispose());
  }
}

export interface DimWidgetOptions {
  value: number;
  modes?: { id: string; label: string }[];
  mode?: string;
  onMode?(id: string): void;
  /** The value typed (and the text, for a formula with variables). */
  onInput?(v: number, text: string): void;
  onCommit?(): void;
  onPin?(): void;
  /** Text to restore into the input (when another tool takes over while typing). */
  typed?: string;
  focus?: boolean;
  /** Draw the dimension as a solid line of this colour (it *is* the geometry, e.g. a line being drawn). */
  solidColor?: number;
  /**
   * Keep the value box off the geometry: "side" puts it beside the middle of
   * the dimension, "beyond" past its end b (e.g. outside a fillet arc).
   * "clear": beside the middle where the line is long enough on screen for
   * the box to sit there, else back past its start a (a line just drawn:
   * the way it came from, not over its end, where the next point is tapped).
   */
  boxAt?: "middle" | "side" | "beyond" | "clear";
  /** Extra screen distance past the end for "beyond" (e.g. to clear a drag arrow there). */
  boxGap?: number;
  /** Which way "beyond" goes when the dimension has no length yet (e.g. the arrow's direction). */
  dir?: Vec3;
  /** An angle in degrees (no unit conversion, ° label) instead of a length. */
  angle?: boolean;
  /** No dimension line (just the box, e.g. at the corner between two lines). */
  noLine?: boolean;
  /**
   * Shown at once, but taps go through it to the model for this many ms: a double-click for the whole body still
   * reaches the body when the box came up under it. (It was shown that much later instead, and the quick buttons,
   * up at once, moved out of its way as you reached for them.)
   */
  tapsAfter?: number;
  /**
   * The face the value belongs to, by its outward normal: seen from behind,
   * the box steps aside (the value is in the tool's card then). It sat over
   * whatever is in front of that face: a funnel's spout end, tapped from
   * below to open it too, went to Shell's thickness box on the top face.
   */
  facing?: Vec3;
  /** Variables to choose from (a ƒx menu before the pin): the value becomes that variable. */
  variables?: string[];
  onVariable?(name: string): void;
}

/**
 * A dimension in the viewport: dashed line with arrows and, at its middle,
 * a small editable value with an optional mode dropdown and a pin button.
 */
export class DimWidget {
  private line: DimLine;
  private box = el("div", "dim-widget");
  private input = document.createElement("input");
  private mid = new Vector3();
  private ends: [Vector3, Vector3] = [new Vector3(), new Vector3()];
  private boxAt: "middle" | "side" | "beyond" | "clear";
  private boxGap: number;
  private dir?: Vec3;
  private facing?: Vec3;
  private hook = () => this.layout();

  constructor(
    private view: Viewport,
    opts: DimWidgetOptions,
  ) {
    this.line = opts.solidColor !== undefined ? new DimLine(view, opts.solidColor, true) : new DimLine(view);
    this.boxAt = opts.boxAt ?? "middle";
    this.boxGap = opts.boxGap ?? 0;
    this.dir = opts.dir;
    this.facing = opts.facing;
    view.overlay.add(this.line.group);
    if (opts.modes) {
      const sel = document.createElement("select");
      for (const m of opts.modes) {
        const o = document.createElement("option");
        o.value = m.id;
        o.textContent = m.label;
        sel.append(o);
      }
      sel.value = opts.mode ?? opts.modes[0].id;
      sel.addEventListener("change", () => opts.onMode?.(sel.value));
      this.box.append(sel);
      this.modeSel = sel;
    }
    this.input.inputMode = "decimal";
    numpadInput(this.input);
    this.input.spellcheck = false;
    this.angle = !!opts.angle;
    this.line.group.visible = !opts.noLine;
    if (opts.tapsAfter) {
      this.box.style.pointerEvents = "none";
      this.tapsTimer = window.setTimeout(() => (this.box.style.pointerEvents = ""), opts.tapsAfter);
    }
    this.input.value = opts.typed ?? this.show(opts.value);
    this.input.readOnly = !opts.onInput;
    // A box you type into (the tool's other values attach under it as a list).
    this.box.classList.toggle("editable", !!opts.onInput);
    this.input.addEventListener("input", () => {
      const v = evaluate(this.input.value, this.angle ? "angle" : "length");
      this.input.classList.toggle("invalid", v === null);
      // Key by key into this box: one undo step for the value typed.
      if (v !== null) mergingCommits(this, () => opts.onInput?.(v, this.input.value));
    });
    this.input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        // A box left red (a typo, or emptied) is not finished with: the step kept the last value the box could read on
        // the way, and "25 mn" made a 25 m step (from "25 m"). Said, and the tool stays open.
        const text = this.input.value.trim();
        if (opts.onInput && evaluate(text, this.angle ? "angle" : "length") === null) {
          this.input.classList.add("invalid");
          return refused?.(text ? `"${text}" is not ${this.angle ? "an angle" : "a size"}: type a number, a formula or a variable` : `Type ${this.angle ? "an angle" : "a size"} first`);
        }
        opts.onCommit?.();
      }
      if (e.key === "Escape") this.input.blur();
    });
    this.box.append(this.input, el("span", "dim-unit", this.angle ? "°" : UNIT_LABEL[units()]));
    if (opts.onVariable && opts.variables?.length) {
      // ƒx: pick one of the project's variables for this value.
      const sel = document.createElement("select");
      sel.className = "dim-var";
      sel.title = "Use a variable";
      const head = document.createElement("option");
      head.value = "";
      head.textContent = "ƒx";
      sel.append(head);
      for (const name of opts.variables) {
        const o = document.createElement("option");
        o.value = name;
        o.textContent = name;
        sel.append(o);
      }
      sel.addEventListener("change", () => {
        if (sel.value) opts.onVariable!(sel.value);
      });
      this.box.append(sel);
    } else if (opts.onInput && newVariable) {
      // ƒx in a box that can be typed into: a variable made of its value. The window asks for its name; made, its
      // name goes into the box in place of the number, and the size follows the variable from then on.
      const fx = el("button", "dim-var dim-fx", "ƒx");
      fx.type = "button";
      fx.title = "Make a variable of this value";
      fx.addEventListener("pointerdown", (e) => e.stopPropagation());
      // (One window at a time: tapped again while it is open - a slow tablet - it opened another over it, and
      // each answered in turn.)
      let asking = false;
      fx.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (asking) return;
        asking = true;
        let name: string | null = null;
        try {
          name = await newVariable!(this.input.value.trim());
        } finally {
          asking = false;
        }
        if (!name || !this.box.isConnected) return;
        this.input.value = name;
        this.input.dispatchEvent(new Event("input"));
        opts.onCommit?.();
      });
      this.box.append(fx);
    }
    if (opts.onPin) {
      const pin = el("button", "dim-pin", "📌");
      pin.title = "Pin this measurement";
      pin.addEventListener("click", () => opts.onPin!());
      this.box.append(pin);
    }
    // Clicks on the widget must not reach the viewport.
    this.box.addEventListener("pointerdown", (e) => e.stopPropagation());
    document.body.append(this.box);
    view.frameHooks.add(this.hook);
    view.helpers.add(this);
    if (opts.focus) {
      setTimeout(() => {
        // The numpad opens on it straight away (on touch screens focus alone may not happen) -
        // unless it opened because keys were typed: then the keyboard carries on in it.
        if (settings.value.numpad && opts.typed === undefined) return openNumpad(this.input);
        this.input.focus();
        const n = this.input.value.length;
        this.input.setSelectionRange(n, n);
      }, 0);
    }
  }

  private angle = false;
  private tapsTimer = 0;

  private show(v: number): string {
    return this.angle ? trim(v, 2) : trim(toDisplay(v), 3);
  }

  get text(): string {
    return this.input.value;
  }

  /** Being typed into now (by keys, or the number pad open on it). */
  get typing(): boolean {
    return typingInto(this.input);
  }

  set(a: Vec3, b: Vec3): void {
    this.line.set(a, b);
    this.ends[0].set(...a);
    this.ends[1].set(...b);
    this.mid.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    this.layout();
    this.view.requestRender();
  }

  private modeSel: HTMLSelectElement | null = null;
  /** Show another of its modes (the tool switched it). */
  setMode(id: string): void {
    if (this.modeSel) this.modeSel.value = id;
  }

  setValue(v: number): void {
    if (!typingInto(this.input)) this.input.value = this.show(v);
    this.box.classList.remove("typing", "invalid");
  }

  /** Start typing into the box with this first character (keys pressed elsewhere). */
  focusWith(ch: string): void {
    this.input.value = ch;
    this.input.focus();
    this.input.setSelectionRange(1, 1);
    this.input.dispatchEvent(new Event("input"));
  }

  /** Mark the value as not usable (e.g. a fillet radius too big for the lines). */
  markInvalid(bad: boolean): void {
    this.box.classList.toggle("invalid", bad);
  }

  /** Text typed elsewhere (keys while drawing), shown in the box with a caret. */
  setText(text: string, invalid = false): void {
    if (document.activeElement === this.input) return;
    this.input.value = text;
    this.box.classList.add("typing");
    this.box.classList.toggle("invalid", invalid);
  }

  /**
   * The box put in another window - the card of the pick's quick buttons, at its top - or (null) back on the model
   * by itself. In a window it is that window's to place and to hide; the dimension's line stays on the model.
   */
  dockIn(parent: HTMLElement | null): void {
    if (this.gone || this.docked === !!parent) return;
    this.docked = !!parent;
    this.box.classList.toggle("docked", this.docked);
    this.box.style.transform = "";
    this.box.hidden = false;
    // (Typed into as it is moved - the card made again under it: it is still typed into after.)
    const typing = document.activeElement === this.input ? [this.input.selectionStart, this.input.selectionEnd] : null;
    if (parent) parent.prepend(this.box);
    else document.body.append(this.box);
    if (typing) {
      this.input.focus({ preventScroll: true });
      if (typing[0] !== null) this.input.setSelectionRange(typing[0], typing[1]);
    }
    this.layout();
  }

  private docked = false;
  private gone = false;

  private layout(): void {
    this.line.layout();
    let s = this.view.toScreen(this.mid);
    const sa = this.view.toScreen(this.ends[0]);
    const sb = this.view.toScreen(this.ends[1]);
    if (this.docked) {
      if (sa && sb) this.box.dataset.seg = `${Math.round(sa[0])},${Math.round(sa[1])},${Math.round(sb[0])},${Math.round(sb[1])}`;
      else delete this.box.dataset.seg;
      return;
    }
    if (s && sa && sb && this.boxAt !== "middle") {
      let dx = sb[0] - sa[0];
      let dy = sb[1] - sa[1];
      // No length yet: use the given direction on screen.
      if (Math.hypot(dx, dy) < 2 && this.dir) {
        const e = this.view.toScreen(this.ends[1].clone().add(new Vector3(...this.dir).multiplyScalar(this.view.cam.worldPerPixel(this.view.height) * 50)));
        if (e) [dx, dy] = [e[0] - sb[0], e[1] - sb[1]];
      }
      const l = Math.hypot(dx, dy) || 1;
      const half = { w: this.box.offsetWidth / 2 + 10, h: this.box.offsetHeight / 2 + 10 };
      // Too short for the box beside it (it would cover both ends): behind the start.
      const behind = this.boxAt === "clear" && l < 2 * Math.hypot(half.w, half.h) + 24;
      if (behind) {
        const k = Math.abs((dx / l) * half.w) + Math.abs((dy / l) * half.h) + 6;
        s = [sa[0] - (dx / l) * k, sa[1] - (dy / l) * k];
      } else if (this.boxAt === "beyond") {
        // Past the end, far enough that the box's own size clears it.
        const k = Math.abs((dx / l) * half.w) + Math.abs((dy / l) * half.h) + this.boxGap;
        s = [sb[0] + (dx / l) * k, sb[1] + (dy / l) * k];
      } else {
        // Beside the middle, on the upper side of the line.
        let n: [number, number] = [-dy / l, dx / l];
        if (n[1] > 0) n = [-n[0], -n[1]];
        const k = Math.abs(n[0] * half.w) + Math.abs(n[1] * half.h);
        s = [s[0] + n[0] * k, s[1] + n[1] * k];
      }
    }
    // Its face turned away (seen from behind): out of the way - and out of
    // the numpad's hands (on a phone it has it from the start), the value
    // then typed in the tool's card.
    if (s && this.facing) {
      const v = this.view.cam.viewDir();
      if (v.x * this.facing[0] + v.y * this.facing[1] + v.z * this.facing[2] > 0.05) {
        s = null;
        if (this.input === document.activeElement) this.input.blur();
      }
    }
    this.box.hidden = !s;
    // The dimension on screen (the tool's options card keeps off it).
    if (sa && sb) this.box.dataset.seg = `${Math.round(sa[0])},${Math.round(sa[1])},${Math.round(sb[0])},${Math.round(sb[1])}`;
    else delete this.box.dataset.seg;
    if (s && this.input === document.activeElement && this.held) s = this.held;
    if (s) {
      // Always where you can reach it: on screen, clear of the side panels.
      s = clampToFree(s, this.box.offsetWidth / 2, this.box.offsetHeight / 2);
      this.held = s;
      this.box.style.transform = `translate(${Math.round(s[0])}px, ${Math.round(s[1])}px) translate(-50%, -50%)`;
    }
  }

  /** Where the box was last put (it stays put while you type in it). */
  private held: [number, number] | null = null;

  dispose(): void {
    this.gone = true;
    clearTimeout(this.tapsTimer);
    this.view.helpers.delete(this);
    this.view.frameHooks.delete(this.hook);
    this.view.overlay.remove(this.line.group);
    this.line.dispose();
    this.box.remove();
    this.view.requestRender();
  }
}

/** A screen point moved (if needed) so a box of these half sizes is on screen and off the open side panels. */
/** The side panels' and the tool card's places, measured at most every 120 ms (not per box per frame). */
let freeCache: { t: number; sides: DOMRect[]; panel: DOMRect | null; low: DOMRect[] } | null = null;
function freeAreas(): { sides: DOMRect[]; panel: DOMRect | null; low: DOMRect[] } {
  const now = performance.now();
  if (freeCache && now - freeCache.t < 120) return freeCache;
  const sides: DOMRect[] = [];
  for (const id of ["items", "history"]) {
    const e = document.getElementById(id);
    if (e && !e.hidden && e.offsetWidth) sides.push(e.getBoundingClientRect());
  }
  const p = document.getElementById("panel");
  const panel = document.documentElement.dataset.screen === "phone" && p && !p.hidden && p.offsetHeight ? p.getBoundingClientRect() : null;
  // What sits along the bottom - the line with its tools, and on a phone undo and the guide text over it: a value
  // box stays above them (pulled down into a cut on a phone, the box sat on the guide text).
  const low: DOMRect[] = [];
  for (const id of ["sentence", "undo-dock", "hint"]) {
    const e = document.getElementById(id);
    const r = e && !e.hidden && e.offsetHeight && getComputedStyle(e).visibility !== "hidden" ? e.getBoundingClientRect() : null;
    if (r && r.top > window.innerHeight * 0.5) low.push(r);
  }
  low.sort((a, b) => b.top - a.top);
  freeCache = { t: now, sides, panel, low };
  return freeCache;
}

export function clampToFree(s: [number, number], hw: number, hh: number): [number, number] {
  let left = 8;
  let right = window.innerWidth - 8;
  const free = freeAreas();
  for (const r of free.sides) {
    if (r.width > window.innerWidth * 0.6) continue; // a phone sheet over everything: ignore
    if (r.left < window.innerWidth / 2) left = Math.max(left, r.right + 8);
    else right = Math.min(right, r.left - 8);
  }
  if (right - left < hw * 2) [left, right] = [8, window.innerWidth - 8];
  const x = Math.max(left + hw, Math.min(right - hw, s[0]));
  let y = Math.max(52 + hh, Math.min(window.innerHeight - 8 - hh, s[1]));
  // Phones: the tool's options card sits fixed along the bottom - the box stays above it.
  if (free.panel) {
    const r = free.panel;
    if (x + hw > r.left - 6 && x - hw < r.right + 6 && y + hh > r.top - 6) y = Math.max(52 + hh, r.top - 8 - hh);
  }
  for (const r of free.low) if (x + hw > r.left - 6 && x - hw < r.right + 6 && y + hh > r.top - 6 && y - hh < r.bottom + 6) y = Math.max(52 + hh, r.top - 8 - hh);
  return [x, y];
}

/** Pinned measurements: label + (optional) dimension line, always on top. */
export class PinLayer {
  private group = new Group();
  private lines: DimLine[] = [];
  private labels: HTMLElement[] = [];
  private pins: PinDef[] = [];
  /** How wide each label is (measured once: this runs every frame). */
  private widths: number[] = [];
  private visible = true;
  /** The pins of bodies all hidden (by Items or by isolating): not shown, value nor line. */
  private off: boolean[] = [];
  private host = document.getElementById("pins")!;

  constructor(private view: Viewport) {
    view.overlay.add(this.group);
    view.frameHooks.add(() => this.layout());
  }

  set(pins: PinDef[], visible: boolean, off: boolean[] = []): void {
    this.lines.forEach((l) => (this.group.remove(l.group), l.dispose()));
    this.labels.forEach((l) => l.remove());
    this.light(null);
    this.pins = pins;
    this.visible = visible;
    this.off = off;
    this.widths = [];
    this.lines = [];
    this.labels = pins.map((p, i) => {
      if ((p.a && p.b) || (p.path && p.path.length > 1)) {
        const l = new DimLine(this.view, 0x8fb4ff);
        if (p.path && p.path.length > 1) l.setPath(p.path);
        else l.set(p.a!, p.b!);
        l.group.visible = !off[i];
        this.group.add(l.group);
        this.lines.push(l);
      }
      const tag = el("div", "pin", p.text);
      this.host.append(tag);
      return tag;
    });
    this.group.visible = visible;
    this.view.requestRender();
  }

  /** The pin whose label is under that place on the page (null: none). The topmost, where they lie on one another. */
  hit(clientX: number, clientY: number): number | null {
    for (let i = this.labels.length - 1; i >= 0; i--) {
      const tag = this.labels[i];
      if (tag.hidden) continue;
      const r = tag.getBoundingClientRect();
      if (clientX >= r.left - 2 && clientX <= r.right + 2 && clientY >= r.top - 2 && clientY <= r.bottom + 2) return i;
    }
    return null;
  }

  /** The pin pointed at in the list of pinned measurements (null: none): its label lit, and its line drawn bright. */
  private litAt: number | null = null;
  private litLine: DimLine | null = null;
  light(i: number | null): void {
    if (i === this.litAt) return;
    this.litAt = i;
    if (this.litLine) {
      this.view.overlay.remove(this.litLine.group);
      this.litLine.dispose();
      this.litLine = null;
    }
    this.labels.forEach((tag, k) => tag.classList.toggle("lit", k === i));
    const p = i === null ? undefined : this.pins[i];
    if (p && ((p.a && p.b) || (p.path && p.path.length > 1))) {
      this.litLine = new DimLine(this.view, 0xffd23a, true);
      if (p.path && p.path.length > 1) this.litLine.setPath(p.path);
      else this.litLine.set(p.a!, p.b!);
      this.view.overlay.add(this.litLine.group);
    }
    this.layout();
    this.view.requestRender();
  }

  private layout(): void {
    this.lines.forEach((l) => l.layout());
    this.litLine?.layout();
    // Labels that would lie on one another (two things pinned of the same pick: the distance between two edges and
    // their angle are both said at the middle) go one under the other.
    const taken: { x: number; y: number; w: number }[] = [];
    this.pins.forEach((p, i) => {
      const s = this.view.toScreen(p.at);
      const tag = this.labels[i];
      // (The one pointed at shows even with the pinned ones switched off: that is how to tell which it is.)
      tag.hidden = ((!this.visible || !!this.off[i]) && i !== this.litAt) || !s;
      if (!s || tag.hidden) return;
      const w = (this.widths[i] ||= tag.offsetWidth || 60);
      let y = s[1];
      for (let n = 0; n < 12 && taken.some((t) => Math.abs(t.x - s[0]) < (t.w + w) / 2 + 2 && Math.abs(t.y - y) < 22); n++) y += 24;
      taken.push({ x: s[0], y, w });
      tag.style.transform = `translate(${Math.round(s[0])}px, ${Math.round(y)}px) translate(-50%, -50%)`;
    });
  }
}
