import { ConeGeometry, Group, Mesh, MeshBasicMaterial, SphereGeometry, Vector3 } from "three";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import type { Vec3 } from "../doc/types";
import type { Viewport } from "../view/viewport";
import type { ToolPointer } from "../view/input";

// Amber, so a handle never disappears against the blue of a selection.
const COLOR = 0xffa31a;
const HOT = 0xffd27a;
// (Slim and short: a line with a dark edge under it, so it reads over a lit face and over the grid alike, and a
// head sized for a finger whatever the arrow's length.)
const ARROW_PX = 64;
const HEAD_PX = 70;
const EDGE = 0x15171b;

/**
 * A drag handle drawn at constant screen size: an arrow along a direction, or a
 * dot. `hit` tests in screen space so it's easy to grab with a finger.
 */
export class Handle {
  private group = new Group();
  private base = new Vector3();
  private dir = new Vector3(0, 0, 1);
  // Transparent (at full opacity) so it's drawn in the last pass, over see-through
  // selection highlights - three.js draws all opaque things before those.
  private mat = new MeshBasicMaterial({ color: COLOR, depthTest: false, transparent: true });
  private head: Mesh;
  private shaft: LineSegments2 | null = null;
  /** The dark edge under the shaft. */
  private under: LineSegments2 | null = null;
  private underMat: ReturnType<Viewport["lineMaterial"]> | null = null;
  private lineMat;
  private onFrame = () => this.layout();

  /** `px`: how long an arrow is on screen (a pair back to back - a double arrow - is drawn shorter). */
  constructor(private view: Viewport, readonly shape: "arrow" | "dot", private px = ARROW_PX) {
    this.lineMat = view.lineMaterial(COLOR, 3);
    this.lineMat.transparent = true;
    this.head = new Mesh(shape === "arrow" ? new ConeGeometry(0.095, 0.3, 24) : new SphereGeometry(0.1, 20, 12), this.mat);
    this.head.renderOrder = 50;
    this.group.add(this.head);
    if (shape === "arrow") {
      this.underMat = view.lineMaterial(EDGE, 6);
      this.underMat.transparent = true;
      this.underMat.opacity = 0.55;
      this.under = new LineSegments2(new LineSegmentsGeometry(), this.underMat);
      this.under.renderOrder = 49;
      this.group.add(this.under);
      this.shaft = new LineSegments2(new LineSegmentsGeometry(), this.lineMat);
      this.shaft.renderOrder = 50;
      this.group.add(this.shaft);
    }
    view.overlay.add(this.group);
    view.frameHooks.add(this.onFrame);
    view.helpers.add(this);
  }

  private hot = false;

  /** Highlight while the pointer is over it (brighter and a bit bigger). */
  setHot(on: boolean): void {
    if (on === this.hot) return;
    this.hot = on;
    this.mat.color.setHex(on ? HOT : COLOR);
    if (this.shaft) {
      this.view.releaseLineMaterial(this.lineMat);
      this.lineMat = this.view.lineMaterial(on ? HOT : COLOR, on ? 4.5 : 3);
      this.lineMat.transparent = true;
      this.shaft.material = this.lineMat;
    }
    this.layout();
    this.view.requestRender();
  }

  set(base: Vec3, dir?: Vec3): void {
    this.base.set(...base);
    if (dir) this.dir.set(...dir).normalize();
    this.layout();
    this.view.requestRender();
  }

  /** Screen position of the grabbable part. */
  grabPoint(): [number, number] | null {
    return this.view.toScreen(this.tip());
  }

  /** Shown or not (a hidden one can't be grabbed). */
  setVisible(on: boolean): void {
    if (this.group.visible === on) return;
    this.group.visible = on;
    this.view.requestRender();
  }

  hit(p: ToolPointer): boolean {
    if (!this.group.visible) return false;
    const s = this.grabPoint();
    return !!s && Math.hypot(s[0] - p.x, s[1] - p.y) < Math.max(30, p.tol * 1.8);
  }

  dispose(): void {
    this.view.helpers.delete(this);
    this.view.frameHooks.delete(this.onFrame);
    this.view.overlay.remove(this.group);
    this.head.geometry.dispose();
    this.shaft?.geometry.dispose();
    this.under?.geometry.dispose();
    if (this.underMat) this.view.releaseLineMaterial(this.underMat);
    this.view.releaseLineMaterial(this.lineMat);
    this.view.requestRender();
  }

  private size(): number {
    return this.view.cam.worldPerPixel(this.view.height) * this.px;
  }

  private headScale(): number {
    return this.view.cam.worldPerPixel(this.view.height) * HEAD_PX * (this.hot ? 1.3 : 1);
  }

  private tip(): Vector3 {
    return this.shape === "arrow" ? this.base.clone().addScaledVector(this.dir, this.size()) : this.base.clone();
  }

  private layout(): void {
    const s = this.size();
    this.head.scale.setScalar(this.headScale());
    if (this.shape === "arrow") {
      const tip = this.tip();
      this.head.position.copy(tip);
      this.head.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), this.dir);
      // (From a little off its foot to the head's base; the head's point is the arrow's tip.)
      const h = this.headScale() * 0.3;
      this.head.position.copy(tip).addScaledVector(this.dir, -h / 2);
      const start = this.base.clone().addScaledVector(this.dir, Math.min(s * 0.12, Math.max(0, s - h)));
      const end = this.base.clone().addScaledVector(this.dir, Math.max(0, s - h));
      const at = [...start.toArray(), ...end.toArray()];
      (this.shaft!.geometry as LineSegmentsGeometry).setPositions(at);
      (this.under!.geometry as LineSegmentsGeometry).setPositions(at);
    } else {
      this.head.position.copy(this.base);
    }
  }
}

/** How far out a turn handle's arc is from its centre, and how far it runs to either side of straight ahead. */
const TURN_PX = 124;
const TURN_HALF = (32 * Math.PI) / 180;

/**
 * A curved double arrow, drawn at constant screen size: an arc about an axis through a point, in front of an arrow
 * there, with a head at each end. Dragged along itself it turns something about that axis.
 */
export class TurnHandle {
  private group = new Group();
  private mat = new MeshBasicMaterial({ color: COLOR, depthTest: false, transparent: true });
  private heads: Mesh[];
  private line: LineSegments2;
  private under: LineSegments2;
  private lineMat;
  private underMat;
  private center = new Vector3();
  private axis = new Vector3(1, 0, 0);
  private ahead = new Vector3(0, 0, 1);
  private onFrame = () => this.layout();
  private hot = false;

  constructor(private view: Viewport) {
    this.lineMat = view.lineMaterial(COLOR, 3);
    this.lineMat.transparent = true;
    this.underMat = view.lineMaterial(EDGE, 6);
    this.underMat.transparent = true;
    this.underMat.opacity = 0.55;
    this.under = new LineSegments2(new LineSegmentsGeometry(), this.underMat);
    this.under.renderOrder = 49;
    this.line = new LineSegments2(new LineSegmentsGeometry(), this.lineMat);
    this.line.renderOrder = 50;
    this.heads = [0, 1].map(() => {
      const m = new Mesh(new ConeGeometry(0.095, 0.3, 24), this.mat);
      m.renderOrder = 50;
      return m;
    });
    this.group.add(this.under, this.line, ...this.heads);
    view.overlay.add(this.group);
    view.frameHooks.add(this.onFrame);
    view.helpers.add(this);
  }

  /** About `axis` through `center`; `ahead` (square to the axis) is the middle of the arc. */
  set(center: Vec3, axis: Vec3, ahead: Vec3): void {
    this.center.set(...center);
    this.axis.set(...axis).normalize();
    this.ahead.set(...ahead).normalize();
    this.layout();
    this.view.requestRender();
  }

  setHot(on: boolean): void {
    if (on === this.hot) return;
    this.hot = on;
    this.mat.color.setHex(on ? HOT : COLOR);
    this.view.releaseLineMaterial(this.lineMat);
    this.lineMat = this.view.lineMaterial(on ? HOT : COLOR, on ? 4.5 : 3);
    this.lineMat.transparent = true;
    this.line.material = this.lineMat;
    this.layout();
    this.view.requestRender();
  }

  /** The point of the arc at an angle from straight ahead. */
  private at(angle: number): Vector3 {
    const r = this.view.cam.worldPerPixel(this.view.height) * TURN_PX;
    const side = this.axis.clone().cross(this.ahead);
    return this.center.clone().addScaledVector(this.ahead, r * Math.cos(angle)).addScaledVector(side, r * Math.sin(angle));
  }

  /** How near the pointer is to the arc, on screen (pixels; Infinity where the arc is out of view). */
  distance(p: ToolPointer): number {
    let best = Infinity;
    for (let k = 0; k <= 12; k++) {
      const s = this.view.toScreen(this.at(-TURN_HALF + (k / 12) * 2 * TURN_HALF));
      if (s) best = Math.min(best, Math.hypot(s[0] - p.x, s[1] - p.y));
    }
    return best;
  }

  /**
   * The pixels the arc moves across the screen for a turn of one radian (as an x, y on screen), where the pointer
   * took hold of it - seen at a slant, one end of the arc runs faster across the screen than the other.
   */
  perRadian(p: ToolPointer): [number, number] {
    let best = { d: Infinity, angle: 0 };
    for (let k = 0; k <= 12; k++) {
      const angle = -TURN_HALF + (k / 12) * 2 * TURN_HALF;
      const s = this.view.toScreen(this.at(angle));
      const d = s ? Math.hypot(s[0] - p.x, s[1] - p.y) : Infinity;
      if (d < best.d) best = { d, angle };
    }
    const a = this.view.toScreen(this.at(best.angle - 0.05));
    const b = this.view.toScreen(this.at(best.angle + 0.05));
    return a && b ? [(b[0] - a[0]) / 0.1, (b[1] - a[1]) / 0.1] : [0, 0];
  }

  dispose(): void {
    this.view.helpers.delete(this);
    this.view.frameHooks.delete(this.onFrame);
    this.view.overlay.remove(this.group);
    this.heads.forEach((h) => h.geometry.dispose());
    this.line.geometry.dispose();
    this.under.geometry.dispose();
    this.view.releaseLineMaterial(this.lineMat);
    this.view.releaseLineMaterial(this.underMat);
    this.view.requestRender();
  }

  private layout(): void {
    const wpp = this.view.cam.worldPerPixel(this.view.height);
    const hs = wpp * HEAD_PX * 0.7 * (this.hot ? 1.25 : 1);
    const h = hs * 0.3;
    // (The line stops where the heads begin: a head's length is that much of the arc.)
    const cut = Math.min(TURN_HALF * 0.6, h / (wpp * TURN_PX));
    const pts: number[] = [];
    const n = 14;
    for (let k = 0; k < n; k++) {
      const a0 = -TURN_HALF + cut + (k / n) * 2 * (TURN_HALF - cut);
      const a1 = -TURN_HALF + cut + ((k + 1) / n) * 2 * (TURN_HALF - cut);
      pts.push(...this.at(a0).toArray(), ...this.at(a1).toArray());
    }
    (this.line.geometry as LineSegmentsGeometry).setPositions(pts);
    (this.under.geometry as LineSegmentsGeometry).setPositions(pts);
    for (const [i, head] of this.heads.entries()) {
      const end = i === 0 ? -TURN_HALF : TURN_HALF;
      const tip = this.at(end);
      const back = this.at(end - (i === 0 ? -cut : cut));
      const out = tip.clone().sub(back).normalize();
      head.scale.setScalar(hs);
      head.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), out);
      head.position.copy(tip).addScaledVector(out, -h / 2);
    }
  }
}

/** Screen-space drag along a world axis → signed world distance. */
/**
 * How far (world units, signed along `dir`) the pointer has dragged along the
 * line through `origin` in direction `dir`: the point of that line under the
 * finger, now minus at the start. Exact at any zoom and from any side - the
 * arrow always follows the finger: drag outward, it goes outward.
 */
export function axisDrag(view: Viewport, origin: Vec3, dir: Vec3, from: ToolPointer, to: ToolPointer): number {
  const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const d: Vec3 = [dir[0] / dl, dir[1] / dl, dir[2] / dl];
  const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // Where along the line the pointer's ray passes closest.
  const along = (p: ToolPointer): number | null => {
    const r = view.pointerRay(p.x, p.y);
    const w: Vec3 = [origin[0] - r.o[0], origin[1] - r.o[1], origin[2] - r.o[2]];
    const b = dot3(d, r.d);
    const den = 1 - b * b;
    // Looking (almost) straight along the line: no good answer this way.
    if (den < 0.03) return null;
    return (b * dot3(r.d, w) - dot3(d, w)) / den;
  };
  const t0 = along(from);
  const t1 = along(to);
  if (t0 !== null && t1 !== null) return t1 - t0;
  // Nearly end-on: by the screen direction of a long piece of the line (or,
  // dead end-on, finger up = towards you).
  const wpp = view.cam.worldPerPixel(view.height);
  const L = wpp * 80;
  const o = new Vector3(...origin);
  const a = view.toScreen(o);
  const b = view.toScreen(o.clone().addScaledVector(new Vector3(...d), L));
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (a && b) {
    const vx = b[0] - a[0];
    const vy = b[1] - a[1];
    const l2 = vx * vx + vy * vy;
    if (l2 > 16) return ((dx * vx + dy * vy) / l2) * L;
  }
  const eye = view.pointerRay(view.width / 2, view.height / 2).d;
  const towardYou = dot3(d, eye) < 0 ? 1 : -1;
  return -dy * wpp * towardYou;
}

/**
 * The factor a scale handle along `dir` out of `origin` is pulled to, from `from` to `to`: the point of the axis under
 * the finger stays under it (factor 1 where it was taken). (By the pixels along the axis over the press's pixels from
 * the centre, an axis seen at a slant scaled up to twice as fast as the finger went.) `r0px`: the press's distance
 * from the centre on screen, for a press (almost) on the centre.
 */
export function axisFactor(view: Viewport, origin: Vec3, dir: Vec3, from: ToolPointer, to: ToolPointer, r0px: number): number {
  const wpp = view.cam.worldPerPixel(view.height);
  const c = view.toScreen(new Vector3(...origin));
  const reach = c ? axisDrag(view, origin, dir, { ...from, x: c[0], y: c[1] }, from) : 0;
  const d = axisDrag(view, origin, dir, from, to);
  return reach > wpp * 8 ? (reach + d) / reach : (r0px + d / wpp) / r0px;
}

/**
 * How far round `axis` (through `center`) the pointer has turned a ring from `from` to `to`, in degrees (-180 to
 * 180): by the points under the pointer on the plane across the axis, so the ring's point under the finger stays
 * under it seen at a slant too. (By the angle round the centre on screen, the ring turned half as far as the finger
 * seen at 30 degrees.) Seen nearly edge on: by that angle on screen, the way the ring faces the eye.
 */
export function ringTurn(view: Viewport, center: Vec3, axis: Vec3, from: ToolPointer, to: ToolPointer): number {
  const al = Math.hypot(axis[0], axis[1], axis[2]) || 1;
  const a = new Vector3(axis[0] / al, axis[1] / al, axis[2] / al);
  const c = new Vector3(...center);
  const s = view.toScreen(c);
  // (Edge on or not is told by the ring's centre, the same for the whole drag. Told by each point under the finger,
  // the turn jumped by up to 140 degrees as the finger crossed from one way to the other, a ring seen 10 to 25
  // degrees from edge on.)
  const flat = !s || Math.abs(new Vector3(...view.pointerRay(s[0], s[1]).d).dot(a)) < 0.15;
  const on = (p: ToolPointer): Vector3 | null => {
    const r = view.pointerRay(p.x, p.y);
    const d = new Vector3(...r.d);
    const f = d.dot(a);
    const o = new Vector3(...r.o);
    const t = Math.abs(f) > 1e-9 ? c.clone().sub(o).dot(a) / f : -1;
    // Past the plane's horizon (the ray never meets it ahead): the way the plane runs off there, where the point met
    // ran off to as the finger came up to it.
    const w = t > 0 ? o.addScaledVector(d, t).sub(c) : d.addScaledVector(a, -f);
    return w.length() > 1e-12 ? w : null;
  };
  const u = flat ? null : on(from);
  const v = flat ? null : on(to);
  let deg: number;
  if (u && v) deg = (Math.atan2(u.clone().cross(v).dot(a), u.dot(v)) * 180) / Math.PI;
  else {
    if (!s) return 0;
    const ang = (q: { x: number; y: number }) => Math.atan2(q.y - s[1], q.x - s[0]);
    // Screen y points down, so a turn counter-clockwise on screen is a negative atan2 change.
    const facing = new Vector3(...view.pointerRay(s[0], s[1]).d).dot(a) < 0 ? 1 : -1;
    deg = ((-(ang(to) - ang(from)) * 180) / Math.PI) * facing;
  }
  return ((deg + 540) % 360) - 180;
}
