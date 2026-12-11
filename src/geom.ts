// Small vector / plane helpers shared by the UI and the kernel worker.

import type { PlaneDef, Vec2, Vec3 } from "./doc/types";
import { UNIT_MM, units } from "./units";

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const dist = (a: Vec3, b: Vec3): number => len(sub(a, b));

export const GROUND: PlaneDef = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };
export const FRONT: PlaneDef = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, -1, 0] };
export const RIGHT: PlaneDef = { origin: [0, 0, 0], xDir: [0, 1, 0], normal: [1, 0, 0] };

export function planeY(p: PlaneDef): Vec3 {
  return cross(p.normal, p.xDir);
}

export function toWorld(p: PlaneDef, uv: Vec2): Vec3 {
  const y = planeY(p);
  return add(p.origin, add(scale(p.xDir, uv[0]), scale(y, uv[1])));
}

export function toPlane(p: PlaneDef, w: Vec3): Vec2 {
  const d = sub(w, p.origin);
  return [dot(d, p.xDir), dot(d, planeY(p))];
}

/** Pick a stable in-plane x direction for a face normal (world X if possible). */
export function xDirFor(normal: Vec3): Vec3 {
  const ref: Vec3 = Math.abs(normal[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
  // Project ref onto the plane; for vertical faces this gives a horizontal x axis.
  const x = Math.abs(normal[2]) > 0.9 ? ref : cross(ref, normal);
  const proj = sub(x, scale(normal, dot(x, normal)));
  return norm(proj);
}


/** Round to a "nice" step (0.1, 0.5, 1, 5, 10, …) close to `raw`. */
/**
 * The same plane with its origin where the model's origin falls on it: a
 * sketch on a face then measures X / Y from the model's origin (a face's own
 * centre moves as things are added to it - the pole typed at 0, 0 on a base
 * with letters and buttons landed at -0.9, 1.2).
 */
export function originOnPlane(p: PlaneDef): PlaneDef {
  const n = p.normal;
  const k = (p.origin[0] * n[0] + p.origin[1] * n[1] + p.origin[2] * n[2]) / (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
  return { ...p, origin: [n[0] * k, n[1] * k, n[2] * k] };
}

/**
 * A default size: `v` rounded to two significant figures (217.4 -> 220, 0.0347 -> 0.035), in the project's unit (an
 * inch project's pattern spacing or corner round started at 24 or 2 mm, 0.945 or 0.079 in).
 */
export function roundSig(v: number, sig = 2, k = UNIT_MM[units()]): number {
  if (!Number.isFinite(v) || v === 0) return v;
  const p = Math.pow(10, Math.floor(Math.log10(Math.abs(v / k))) - sig + 1);
  return Math.round(v / k / p) * p * k;
}

/**
 * A linear pattern's spacing to start with: the copy clear of the original
 * (its size along the pattern plus a fifth), not a fixed 10 / 20 that piled
 * copies on top of a big part. `fallback` when there's no size to go by.
 */
export function patternSpacing(extent: number, fallback = 10): number {
  return extent > 1e-9 ? roundSig(extent * 1.2) : fallback;
}

/**
 * A size for a tool to start with: a share of what it is used on, as a round number of one figure (2, 30, 0.5).
 * (A fillet started at 1 mm whatever it was on: on an edge a metre long it could not be seen, and looked as if
 * nothing had happened.) `fallback` when there is no size to go by.
 */
export function startSize(extent: number, share: number, fallback: number, k = UNIT_MM[units()]): number {
  // (Round in the project's unit: in an inch project a round started at 2 mm, 0.079 in.)
  const v = (extent * share) / k;
  if (Number.isFinite(v) && v > 1e-9) return Number(v.toPrecision(1)) * k;
  // (Nothing to go by: the fallback, round in the unit too. The first extrude of a new inch project started at 10 mm,
  // 0.394 in.)
  return k !== 1 && fallback > 0 ? Number((fallback / k).toPrecision(1)) * k : fallback;
}

/** The next round size down (1, 2, 5 and tens of them): what a tool tries when the size it started with did not fit. */
export function smallerSize(v: number, k = UNIT_MM[units()]): number {
  if (!(v > 0)) return v;
  const p = Math.pow(10, Math.floor(Math.log10(v / k) + 1e-9));
  const m = v / k / p;
  return Number(((m > 5.0001 ? 5 : m > 2.0001 ? 2 : m > 1.0001 ? 1 : 0.5) * p).toPrecision(1)) * k;
}

/**
 * The step a drag goes in (mm), about `raw` mm: 1, 5 or 10 times a power of ten of the project's unit. (In mm alone:
 * in an inch project a dragged extrude or round came to 0.197 or 0.394 in.)
 */
export function niceStep(raw: number, k = UNIT_MM[units()]): number {
  const p = Math.pow(10, Math.floor(Math.log10(raw / k)));
  const m = raw / k / p;
  return (m < 2 ? 1 : m < 7 ? 5 : 10) * p * k;
}

/**
 * A dragged value: on the step nearest `raw`, or the value the drag began at while it is within half a step of it.
 * (A typed 12.3, its arrow pressed and let go where it was, became 12.)
 */
export function stepFrom(raw: number, start: number, step: number): number {
  return Math.abs(raw - start) < step / 2 ? start : Math.round(raw / step) * step;
}
