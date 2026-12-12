// Length units and expression evaluation for every numeric field.
// Internally everything is millimetres.

import type { Units, Variable } from "./doc/types";

export const UNIT_MM: Record<Units, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };
export const UNIT_LABEL: Record<Units, string> = { mm: "mm", cm: "cm", m: "m", in: "in", ft: "ft" };

let current: Units = "mm";
let variables: Variable[] = [];

export function setUnits(u: Units): void {
  current = u;
  known.clear();
}
export function units(): Units {
  return current;
}
export function setVariables(v: Variable[]): void {
  variables = v;
  known.clear();
}

/**
 * What each variable came to, for the unit and kind of field it was asked in: worked out once, however many values
 * use it. (Each use read its whole chain again: a variable used twice in each of twenty that build on one another
 * was a million readings.)
 */
const known = new Map<string, number>();

/** Names a variable can't have: a unit or a function would be read instead of it. */
export const RESERVED = /^(mm|cm|m|in|ft|deg|pi|sqrt|abs|sin|cos|tan|asin|acos|atan|floor|ceil|round|min|max)$/i;

/**
 * A variable's value as shown: "220 mm" is just "220" when mm is the unit in
 * use (it goes without saying). Formulas are shown as they are.
 */
export function bareExpr(expr: string): string {
  const m = /^\s*(-?\d*\.?\d+)\s*(mm|cm|m|in|ft)\s*$/i.exec(expr);
  return m && m[2].toLowerCase() === current ? m[1] : expr.trim();
}

/**
 * Typed as a plain number where the value had a unit ("220 mm" → "300"): it keeps that unit ("300 mm").
 * (A decimal comma or a dot at the end is a plain number too: "3,5" for "2 in" in a millimetre project was 3.5 mm.)
 */
export function withUnitOf(typed: string, original: string): string {
  const t = typed.trim();
  const unit = /^\s*-?(?:\d+[.,]?\d*|[.,]\d+)\s*(mm|cm|m|in|ft)\s*$/i.exec(original)?.[1];
  return unit && /^-?(?:\d+[.,]?\d*|[.,]\d+)$/.test(t) ? `${t} ${unit}` : t;
}

/** mm → display string in the current unit. */
export function fmtLen(mm: number, digits = 3): string {
  const v = mm / UNIT_MM[current];
  return `${trim(v, digits)} ${UNIT_LABEL[current]}`;
}

/** mm → number in the current unit (for input fields). */
export function toDisplay(mm: number): number {
  return mm / UNIT_MM[current];
}

export function trim(v: number, digits = 3): string {
  const p = Math.pow(10, digits);
  return String(Math.round(v * p) / p);
}

/**
 * Parse a field value: numbers, + - * / ^ ( ), sqrt sin cos tan abs pi, unit suffixes (25.4mm, 1in,
 * 2 ft), and variable names. Plain numbers are in the current unit.
 * Returns millimetres for lengths (kind "length"), the raw value otherwise.
 */
export function evaluate(text: string, kind: "length" | "number" | "angle" = "length"): number | null {
  try {
    const scaleFor = kind === "length" ? UNIT_MM[current] : 1;
    const v = new Parser(feetInches(decimalComma(text)), scaleFor, kind === "length", []).parse();
    // (2^1000 is a number, but no size: 1000 km is the most a box takes.)
    return Number.isFinite(v) && Math.abs(v) <= 1e9 ? v : null;
  } catch {
    return null;
  }
}

/**
 * A variable that uses itself through others (with these variables): the names round the loop, from it back to it
 * ("a", "b", "a"). Null: it uses itself through none.
 */
export function loopOf(name: string, vars: Variable[]): string[] | null {
  const uses = (expr: string) => vars.filter((v) => new RegExp(`(^|[^A-Za-z0-9_])${v.name}($|[^A-Za-z0-9_])`).test(expr)).map((v) => v.name);
  const seen = new Set<string>();
  const walk = (at: string, path: string[]): string[] | null => {
    for (const next of uses(vars.find((v) => v.name === at)?.expr ?? "")) {
      if (next === name) return [...path, next];
      if (seen.has(next)) continue;
      seen.add(next);
      const found = walk(next, [...path, next]);
      if (found) return found;
    }
    return null;
  };
  return walk(name, [name]);
}

/** A variable's formula can be read: as a length, or as an angle ("30 deg" is no length). */
export function isValue(text: string): boolean {
  return evaluate(text) !== null || evaluate(text, "angle") !== null;
}

/**
 * A formula's size in mm, read with these variables and with plain numbers counted as `scale` mm each (for working
 * out what a formula would come to in another unit, without changing the one in use).
 */
export function valueAt(text: string, scale: number, vars: Variable[]): number | null {
  const had = variables;
  variables = vars;
  known.clear();
  try {
    const v = new Parser(feetInches(decimalComma(text)), scale, true, []).parse();
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  } finally {
    variables = had;
    known.clear();
  }
}

/**
 * "5,5" is 5.5 (a decimal comma: much of Europe writes it so, and a phone's
 * keyboard offers it). "1,000" stays unread: one, or a thousand? ("0,125" is read: no thousands start with a 0.
 * It was refused with the others.)
 */
function decimalComma(text: string): string {
  // (In min(...) and max(...) a comma parts the values.)
  if (/\b(min|max)\s*\(/i.test(text)) return text;
  return /(?<!\d)(?!0,)\d+,\d{3}(?!\d)/.test(text) ? text : text.replace(/(\d),(\d)/g, "$1.$2");
}

/**
 * Feet and inches written the usual ways are the two added: 1'-6", 5'6", 5' 6", 5 ft 6 in are 18 and 66 inches
 * (1'-6" was read as a foot less six inches, the others refused). A whole number and a fraction of an inch too:
 * 1 1/2" and 5' 6 1/2". (A dash with a space before it stays a minus: 5' - 6".)
 */
function feetInches(text: string): string {
  if (!/['"]|ft|in/i.test(text)) return text;
  const mixed = /(?<![\d./])(\d+)\s+(\d+)\s*\/\s*(\d+)\s*(?:"|in(?![a-z]))/gi;
  const feet = /(?<![\d.])(\d+\.?\d*)\s*(?:'|ft(?![a-z]))(?:-|\s*)(\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+\.?\d*)\s*(?:"|in(?![a-z]))/gi;
  return text.replace(feet, (_m, f: string, i: string) => `(${f}'+${i.replace(/^(\d+)\s+(?=\d+\s*\/)/, '$1"+')}")`).replace(mixed, `($1"+$2/$3")`);
}

const DEG = Math.PI / 180;
/**
 * Functions a field can use: sqrt(3), sin(30) (degrees), abs(-2); asin, acos and atan give degrees; floor, ceil and
 * round make a whole number (how many holes fit: floor(length / pitch)); min and max take several values.
 */
const FUNCS: Record<string, (...x: number[]) => number> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  sin: (x) => Math.sin(x * DEG),
  cos: (x) => Math.cos(x * DEG),
  tan: (x) => Math.tan(x * DEG),
  asin: (x) => Math.asin(x) / DEG,
  acos: (x) => Math.acos(x) / DEG,
  atan: (x) => Math.atan(x) / DEG,
  floor: (x) => Math.floor(x + 1e-9),
  ceil: (x) => Math.ceil(x - 1e-9),
  round: Math.round,
  min: (...x) => Math.min(...x),
  max: (...x) => Math.max(...x),
};
const MANY = new Set(["min", "max"]);

// A plain number, with its sign, or plain numbers in brackets, or a power of them: (2*3)/8in and 2*-3/8in were 6 mm
// over 8 inches, a speck, and 2^2/8in was 4 mm over 8 inches.
// A function of plain numbers is one too, and pi: sqrt(4)*3/8in was 6 mm over 8 inches.
const PLAIN = {
  test: (t: string): boolean => {
    const u = t.replace(/\b(pi|sqrt|abs|sin|cos|tan|asin|acos|atan|floor|ceil|round|min|max)\b/gi, "0");
    return /\d/.test(u) && /^[\d\s.+\-*/^(),;]*$/.test(u);
  },
};

class Parser {
  private i = 0;
  constructor(
    private s: string,
    private defaultScale: number,
    private lengths: boolean,
    /** The variables being read on the way here: one of them met again goes round in a circle. */
    private chain: string[],
  ) {}

  parse(): number {
    const v = this.expr();
    this.ws();
    if (this.i < this.s.length) throw new Error("Unexpected input");
    return v;
  }

  private ws() {
    while (this.s[this.i] === " ") this.i++;
  }

  private expr(): number {
    let v = this.term();
    for (;;) {
      this.ws();
      const c = this.s[this.i];
      if (c === "+") (this.i++, (v += this.term()));
      else if (c === "-") (this.i++, (v -= this.term()));
      else return v;
    }
  }

  private term(): number {
    const start = this.i;
    let v = this.power();
    // (A plain number on the left, as in 3/8in, with its sign if it has one: the number pad's minus key puts one before
    // the whole value, and -3/8in was 3 mm over 8 inches, a speck.)
    let plain = PLAIN.test(this.s.slice(start, this.i));
    for (;;) {
      this.ws();
      const c = this.s[this.i];
      // Multiplying/dividing two lengths would square units; treat the right side as a plain number.
      // (Times or over a plain number, still plain on the left: 2*3/8in is twice three eighths of an inch, where
      // the unit was the 8's alone, 6 mm over 8 inches.)
      if (c === "*") {
        this.i++;
        const at = this.i;
        v *= this.power() / (this.lengths ? this.defaultScale : 1);
        if (plain && PLAIN.test(this.s.slice(at, this.i))) continue;
      } else if (c === "/") {
        this.i++;
        const at = this.i;
        const r = this.power();
        // A fraction with a unit after it is that much of the unit: 3/8in is three eighths of an inch (the unit
        // was the 8's alone: 3 mm over 3/8 of an inch, a speck).
        // (With a sign under the line too: 3/-8in was 3 mm over 8 inches.)
        const frac = this.lengths && plain ? /^\s*([+-]?)\s*(\d+\.?\d*|\.\d+)\s*(mm|cm|m|in|ft|"|')\s*$/i.exec(this.s.slice(at, this.i)) : null;
        const q = frac ? parseFloat(frac[2]) * (frac[1] === "-" ? -1 : 1) : 0;
        v = q ? (v / this.defaultScale / q) * (r / q) : v / (r / (this.lengths ? this.defaultScale : 1));
        if (!q && plain && PLAIN.test(this.s.slice(at, this.i))) continue;
      } else return v;
      plain = false;
    }
  }

  /** a ^ b, right to left; both sides as plain numbers in the field's unit. */
  private power(): number {
    // A sign before a power is the power's: -2^2 is -4.
    this.ws();
    if (this.s[this.i] === "-") return this.i++, -this.power();
    if (this.s[this.i] === "+") return this.i++, this.power();
    const v = this.factor();
    this.ws();
    if (this.s[this.i] !== "^") return v;
    this.i++;
    const k = this.lengths ? this.defaultScale : 1;
    return (v / k) ** (this.power() / k) * k;
  }

  private factor(): number {
    this.ws();
    const c = this.s[this.i];
    if (c === "-") {
      this.i++;
      return -this.factor();
    }
    if (c === "+") {
      this.i++;
      return this.factor();
    }
    if (c === "(") {
      this.i++;
      const v = this.expr();
      this.ws();
      if (this.s[this.i++] !== ")") throw new Error("Missing )");
      // Already in mm; a suffix re-interprets the bracketed number in that unit.
      return this.unit(v / this.defaultScale);
    }
    // (Also "5." - a dot typed and nothing after it yet.)
    const num = /^(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i.exec(this.s.slice(this.i));
    if (num) {
      this.i += num[0].length;
      return this.unit(parseFloat(num[0]));
    }
    const name = /^[a-z_][a-z0-9_]*/i.exec(this.s.slice(this.i));
    if (name) {
      this.i += name[0].length;
      const variable = variables.find((x) => x.name === name[0]);
      const k = this.lengths ? this.defaultScale : 1;
      const fn = !variable && FUNCS[name[0].toLowerCase()];
      if (fn) {
        // sqrt(3), sin(30): the bracket is a plain number in the field's unit (angles in degrees).
        this.ws();
        if (this.s[this.i++] !== "(") throw new Error("Missing (");
        const args = [this.expr() / k];
        this.ws();
        while (MANY.has(name[0].toLowerCase()) && (this.s[this.i] === "," || this.s[this.i] === ";")) {
          this.i++;
          args.push(this.expr() / k);
          this.ws();
        }
        if (this.s[this.i++] !== ")") throw new Error("Missing )");
        return fn(...args) * k;
      }
      if (!variable && name[0].toLowerCase() === "pi") return this.unit(Math.PI);
      if (!variable) throw new Error(`Unknown variable ${name[0]}`);
      // (A long chain is fine - it stopped at eight deep, and the ninth variable "couldn't be evaluated" - a circle is not.)
      if (this.chain.includes(variable.name) || this.chain.length > 200) throw new Error(`${variable.name} uses itself`);
      const key = `${variable.name}|${this.defaultScale}|${this.lengths}`;
      const had = known.get(key);
      if (had !== undefined) return had;
      const v = new Parser(feetInches(decimalComma(variable.expr)), this.defaultScale, this.lengths, [...this.chain, variable.name]).parse();
      known.set(key, v);
      return v;
    }
    throw new Error("Expected a number");
  }

  /**
   * Apply an optional unit suffix; no suffix = current unit. In a plain
   * number (a count, a ratio) a length is in mm: "shadeR / 16 mm" is the
   * ratio of two lengths - a variable like "55 mm" was refused there.
   */
  private unit(v: number): number {
    this.ws();
    // An angle or a plain number may say "deg" / "°" (a variable "30 deg" used for a revolve).
    const deg = !this.lengths && /^(deg|°)(?![a-z])/i.exec(this.s.slice(this.i));
    if (deg) {
      this.i += deg[0].length;
      return v;
    }
    const m = /^(mm|cm|m|in|ft|"|')(?![a-z])/i.exec(this.s.slice(this.i));
    if (m) {
      this.i += m[0].length;
      const u = m[0] === '"' ? "in" : m[0] === "'" ? "ft" : (m[0].toLowerCase() as Units);
      return v * UNIT_MM[u];
    }
    return v * this.defaultScale;
  }
}
