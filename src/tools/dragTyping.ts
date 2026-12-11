// Type a value while holding a drag: digits set the value live, Enter applies
// it and finishes, Esc drops what was typed. "," is accepted as decimal point.

import { mergingCommits } from "../doc/store";
import { evaluate, UNIT_LABEL, units } from "../units";
import { numpadInput } from "../ui/numpad";
import type { ToolPointer } from "../view/input";
import type { AppContext } from "./tool";

export interface DragTypingTarget {
  kind: "length" | "angle" | "number";
  /** Apply a typed value (mm for lengths, degrees for angles), and the text it was typed as (a variable's name in it: keep following it). */
  apply(v: number, text?: string): void;
  /** Enter: finish with the current value. */
  commit(): void;
  /** Esc: drop the typed text and go back to following the pointer. */
  cancel?(): void;
  /** Tab: move to the next dimension (e.g. rectangle width → height). */
  next?(): boolean;
  /** Show the typed text somewhere else than the pointer label (e.g. a dimension box). */
  show?(text: string, invalid: boolean): void;
  /** It keeps a variable typed into it (apply hears the text): the value box gets ƒx. */
  vars?: boolean;
}

export class DragTyping {
  text = "";
  private at: { x: number; y: number } = { x: 0, y: 0 };
  private static all = new Set<DragTyping>();

  constructor(private app: AppContext) {
    DragTyping.all.add(this);
  }

  /** Every floating value box away (the tool that showed it ended). */
  static hideAll(): void {
    for (const t of DragTyping.all) t.hideBox();
  }

  // ------------------------------------------------- floating value box
  // A drag's value in a box by the pointer that stays after letting go: tap
  // it to type (the numpad on a phone) - every drag gets one, like the
  // extrude arrow's. (It also shows what's typed during the drag: no second
  // "Enter ↵ apply" label.)
  private boxEl: HTMLDivElement | null = null;
  private boxInput: HTMLInputElement | null = null;
  private boxTarget: DragTypingTarget | null = null;

  /** Show / move the value box at the pointer with this value. */
  box(p: ToolPointer, value: string, target: DragTypingTarget): void {
    this.at = { x: p.x, y: p.y };
    this.boxTarget = target;
    if (!this.boxEl) {
      const box = document.createElement("div");
      box.className = "dim-widget editable float-value";
      const input = document.createElement("input");
      input.inputMode = "decimal";
      input.spellcheck = false;
      numpadInput(input);
      const unit = document.createElement("span");
      unit.className = "dim-unit";
      box.append(input, unit);
      // ƒx, as by the other value boxes: one of the project's variables here, or a new one made from this value.
      const fx = document.createElement("button");
      fx.type = "button";
      fx.className = "fx-btn";
      fx.textContent = "ƒx";
      fx.title = "Variables: use one here, or make a new one from this value";
      fx.addEventListener("click", async (e) => {
        e.preventDefault();
        const ui = this.app.ui;
        const t = this.boxTarget;
        if (!t || !ui.variableFactory) return;
        const now = input.value;
        const names = ui.variableNames();
        let name: string | null = null;
        if (names.length) {
          const pick = await ui.ask("Variables", "Use a variable for this value, or make a new one from it.", [...names.slice(0, 8).map((n) => ({ id: `v:${n}`, label: n })), { id: "new", label: "New variable", primary: true }]);
          if (!pick) return;
          name = pick === "new" ? await ui.variableFactory(now) : pick.slice(2);
        } else name = await ui.variableFactory(now);
        // (The box gone meanwhile - the tool ended: nothing to put it in. Its target made again meanwhile: that one.)
        const to = this.boxTarget;
        if (!name || !to || this.boxInput !== input) return;
        const v = evaluate(name, to.kind);
        if (v === null) return;
        input.value = name;
        input.classList.remove("invalid");
        mergingCommits(input, () => to.apply(v, name!));
      });
      box.append(fx);
      input.addEventListener("input", () => {
        const t = this.boxTarget;
        if (!t) return;
        const v = evaluate(input.value, t.kind);
        input.classList.toggle("invalid", v === null);
        if (v !== null) mergingCommits(input, () => t.apply(v, input.value));
      });
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          const t = this.boxTarget;
          // A box left red (a typo, or emptied) is not finished with: the step kept the last value the box could read
          // on the way ("25 m" on the way to "25 mn"). Said, and the box stays.
          const text = input.value.trim();
          if (t && evaluate(text, t.kind) === null) {
            input.classList.add("invalid");
            return this.app.ui.toast(text ? `"${text}" is not ${t.kind === "angle" ? "an angle" : t.kind === "length" ? "a size" : "a number"}: type a number, a formula or a variable` : "Type a value first");
          }
          this.hideBox();
          t?.commit();
        }
        if (e.key === "Escape") input.blur();
      });
      box.addEventListener("pointerdown", (e) => e.stopPropagation());
      document.body.append(box);
      this.boxEl = box;
      this.boxInput = input;
    }
    const unit = target.kind === "length" ? UNIT_LABEL[units()] : target.kind === "angle" ? "°" : "";
    (this.boxEl.querySelector(".dim-unit") as HTMLElement).textContent = unit;
    (this.boxEl.querySelector(".fx-btn") as HTMLElement).hidden = !target.vars || !this.app.ui.variableFactory;
    if (document.activeElement !== this.boxInput) this.boxInput!.value = value.replace(/\s*(mm|cm|m|in|ft|°|")$/, "").replace(/^×/, "");
    const r = this.app.view.canvas.getBoundingClientRect();
    this.boxEl.hidden = false;
    // Below right of the finger - or left of it / above it where that runs off
    // the screen (a face pushed out at a phone's right edge had its box at
    // x 387 on a 375 screen: there, but not to be tapped).
    const w = this.boxEl.offsetWidth;
    const h = this.boxEl.offsetHeight;
    const M = 8;
    let x = r.left + p.x + 22;
    let y = r.top + p.y + 16;
    if (x + w > innerWidth - M) x = r.left + p.x - 22 - w;
    if (y + h > innerHeight - M) y = r.top + p.y - 16 - h;
    x = Math.max(M, Math.min(x, innerWidth - M - w));
    y = Math.max(M, Math.min(y, innerHeight - M - h));
    this.boxEl.style.left = `${Math.round(x)}px`;
    this.boxEl.style.top = `${Math.round(y)}px`;
    this.app.ui.setLabel(0, 0, null);
  }

  hideBox(): void {
    this.boxEl?.remove();
    this.boxEl = null;
    this.boxInput = null;
    this.boxTarget = null;
  }

  /** While text is typed, pointer motion shouldn't change the value. */
  get active(): boolean {
    return this.text.length > 0;
  }

  /** Remember where the pointer is (the typed value is shown next to it). */
  track(p: ToolPointer): void {
    this.at = { x: p.x, y: p.y };
    if (this.active) this.show();
  }

  reset(): void {
    this.text = "";
  }

  /** Handle a key during a drag; true if it was used. */
  key(e: KeyboardEvent, t: DragTypingTarget): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    this.display = t.show ?? null;
    this.unit = t.kind === "length" ? UNIT_LABEL[units()] : t.kind === "angle" ? "°" : "";
    if (e.key === "Enter") {
      // (Typed text that is no value, its box marked "?": not finished with the last value it read on the way,
      // 1,000 finished as 1.)
      if (this.text && evaluate(this.text.replace(/(\d),$/, "$1."), t.kind) === null) return true;
      this.text = "";
      this.app.ui.setLabel(0, 0, null);
      t.commit();
      return true;
    }
    if (e.key === "Escape") {
      if (!this.text) return false;
      this.text = "";
      this.app.ui.setLabel(0, 0, null);
      t.cancel?.();
      return true;
    }
    if (e.key === "Tab") {
      if (!t.next?.()) return false;
      this.text = "";
      this.show();
      return true;
    }
    if (e.key === "Backspace") {
      this.text = this.text.slice(0, -1);
    } else if (e.key.length === 1 && /[0-9.,+\-*/()a-z"' ]/i.test(e.key)) {
      // (A comma stays a comma: read as a decimal comma where it is one, as in a value box. Made a point, min(10,20)
      // was 10.2 and 1,000 was 1. One at the end is a decimal comma on its way.)
      this.text += e.key;
    } else return false;
    const typed = this.text.replace(/(\d),$/, "$1.");
    const v = typed ? evaluate(typed, t.kind) : null;
    if (v !== null) t.apply(v, typed);
    else if (!this.text) t.cancel?.();
    this.show(v === null && !!this.text);
    return true;
  }

  private unit = "";
  private display: DragTypingTarget["show"] | null = null;

  private show(invalid = false): void {
    if (this.display) return this.display(this.text, invalid);
    // What's typed goes into the value box on screen (this drag's, or the
    // tool's own on the model): a second blue "Enter ↵ apply" box isn't needed.
    const into = this.boxInput ?? [...document.querySelectorAll<HTMLInputElement>(".dim-widget.editable input")].find((i) => i.offsetParent);
    if (into) {
      if (this.text) into.value = this.text;
      into.classList.toggle("invalid", invalid);
      this.app.ui.setLabel(0, 0, null);
      return;
    }
    this.app.ui.setLabel(this.at.x, this.at.y, this.text ? `${this.text}▌ ${this.unit}${invalid ? "  ?" : ""}` : null);
  }
}
