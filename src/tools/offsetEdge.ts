// Offset Edge: an edge picked, then a flat face: a line on that face,
// parallel to the edge at the distance typed, from one side of the face's
// outline to the other (cut back where it would run past the face, carried on
// where it would stop short). It's made as a sketch on the face, so it splits
// the face into regions to extrude, cut or offset. The line itself is worked
// out in offsetEdgeGeom.ts. A round edge (a hole's rim, a rounded corner, a curve)
// along the face: the same curve that far from it, whole (offsetCurveOnFace).
// Single: as many edges as are tapped, a line for
// each. Chain: no edge - the face's whole outline, brought in (a lid's lip),
// made again from the face as it is whenever the face changes.

import type { PlaneDef, SketchFeature, Vec3 } from "../doc/types";
import type { BodyMesh } from "../kernel/protocol";
import { add, dot, len, niceStep, norm, roundSig, scale, stepFrom, sub } from "../geom";
import type { PanelItem } from "../ui/ui";
import { fmtLen } from "../units";
import type { ToolPointer } from "../view/input";
import { DimWidget } from "./annotate";
import { DragTyping } from "./dragTyping";
import { FeatureOp, type Slot } from "./featureOp";
import { axisDrag, Handle } from "./handles";
import { edgePoints, faceOutlinePoint, offsetCurveOnFace, offsetLineOnFace } from "./offsetEdgeGeom";
import { faceRefOf, type AppContext, type Sel } from "./tool";

interface EdgePick {
  start: Vec3;
  end: Vec3;
  sel: Sel;
  /** LINE, CIRCLE, BSPLINE_CURVE... (not a line: its points, and its middle). */
  type: string;
  pts: Vec3[];
  mid: Vec3;
}

interface FacePick {
  body: BodyMesh;
  face: number;
  plane: PlaneDef;
  sel: Sel;
}

const placeholder = (): PlaneDef => ({ origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] });

/** Single (edges tapped, a line for each) or Chain (the face's whole outline), as it was used last. */
type Way = "single" | "chain";
let lastWay: Way = (() => {
  try {
    return localStorage.getItem("sg.offsetEdgeWay") === "chain" ? "chain" : "single";
  } catch {
    return "single";
  }
})();

export class OffsetEdgeOp extends FeatureOp<SketchFeature> {
  readonly id = "offsetEdge";
  /** The edges tapped (Single: a line alongside each; more than one, they all move together). */
  private edges: EdgePick[] = [];
  private way: Way = lastWay;
  private face: FacePick | null = null;
  /** The face tapped, by body and number (what Undo inside the tool puts back: see restored). */
  private faceAt: { body: string; face: number } | null = null;
  private distance = 5;
  private typed = false;
  /** Why there's no line (the edge across the face, the line off it). */
  private problem: string | null = null;
  /** The line as it is now, in the world (the arrow sits on its middle). */
  private line: { a: Vec3; b: Vec3 } | null = null;
  /** The first edge a round one: on it and on its curve beside it, where the arrow sits (the line's middle for a line). */
  private grip: { foot: Vec3; mid: Vec3 } | null = null;
  /** A double arrow on the line, dragged to set how far from the edge it runs; the distance in a box beside it. */
  private arrows: [Handle, Handle] | null = null;
  private dim: DimWidget | null = null;
  private dragging: { from: ToolPointer; d0: number; foot: Vec3; out: Vec3 } | null = null;
  private typing = new DragTyping(this.app);

  /** Started from an edge (Offset Edge) or from the face (Offset from Edge): the other is tapped next. */
  constructor(app: AppContext, start?: { body: string; edge: number }, onFace?: { body: string; face: number }) {
    super(app, { ...app.store.newIdentity("sketch", "Offset Edge"), type: "sketch", plane: placeholder(), entities: [], log: [{ op: "Offset Edge", n: 1 }] });
    if (start) this.takeEdge(start.body, start.edge);
    if (onFace) this.takeFace(onFace.body, onFace.face);
    // (Started from an edge: that edge is what is offset - Single, whatever was used last.)
    if (start) this.way = "single";
    this.setSlots();
    this.finishWhenPicked = false;
    // (Undo inside the tool takes back the edges, the face, the way and the distance with the lines: left as they
    // were, a distance taken back by Undo still showed the new value, and the line was made at the old one.)
    this.undoKeeps = ["edges", "faceAt", "way", "distance", "typed"];
  }

  protected restored(): void {
    const at = this.faceAt;
    const body = at ? this.app.view.body(at.body) : undefined;
    const plane = at ? body?.faces[at.face]?.plane : undefined;
    this.face = at && body && plane ? { body, face: at.face, plane, sel: { kind: "face", body: at.body, face: at.face } } : null;
    this.setSlots();
    this.sync();
  }

  /** Single: the edges, then the face. Chain: the face only (its outline is the chain). */
  private setSlots(): void {
    this.slots = this.way === "chain" ? [this.faceSlot()] : [this.edgeSlot(), this.faceSlot()];
    this.active = this.slots.findIndex((s) => !s.filled());
  }

  private setWay(w: Way): void {
    this.way = lastWay = w;
    try {
      localStorage.setItem("sg.offsetEdgeWay", w);
    } catch {
      // (Not kept: next time it starts as Single.)
    }
    this.setSlots();
    this.sync();
    this.render();
    this.update();
  }

  /** A tap on an edge: added (a line alongside it too), or - tapped again - taken off. */
  private takeEdge(body: string, edge: number): boolean {
    const b = this.app.view.body(body);
    const info = b?.edges[edge];
    // (Not where a round face meets itself: nothing there to draw beside.)
    if (!b || !info || info.seam) return false;
    const at = this.edges.findIndex((e) => e.sel.kind === "edge" && e.sel.body === body && e.sel.edge === edge);
    if (at >= 0) this.edges.splice(at, 1);
    else this.edges.push({ start: info.start, end: info.end, sel: { kind: "edge", body, edge }, type: info.type, pts: info.type === "LINE" ? [] : edgePoints(b, edge), mid: info.mid });
    // A tenth of the first edge to start with (5 mm was lost on a big part), until one is typed. (A round one: a
    // twentieth of the way round - a fifth of a hole's radius, about.)
    if (!this.typed && this.edges.length === 1) this.distance = roundSig(info.type === "LINE" ? len(sub(info.end, info.start)) * 0.1 : info.length * 0.035) || this.distance;
    this.sync();
    return true;
  }

  private edgeSlot(): Slot {
    return {
      label: "Edges",
      multi: true,
      describe: () => (this.edges.length > 1 ? `${this.edges.length} edges` : this.edges.length ? (this.edges[0].type === "LINE" ? "Straight edge" : "Round edge") : "Tap edges"),
      filled: () => this.edges.length > 0,
      pick: { profiles: false, planes: false, edges: true, vertices: false, curves: false },
      rejectHint: "Tap an edge of a body",
      shows: () => this.edges.map((e) => e.sel),
      accept: (hit) => hit.kind === "edge" && this.takeEdge(hit.body, hit.edge),
    };
  }

  private faceSlot(): Slot {
    return {
      label: "On face",
      describe: () => (this.face ? "Face" : "Tap the flat face to draw on"),
      filled: () => !!this.face,
      pick: { profiles: false, planes: false, edges: false, vertices: false, curves: false },
      rejectHint: "Tap a flat face",
      shows: () => (this.face ? [this.face.sel] : []),
      accept: (hit) => hit.kind === "face" && this.takeFace(hit.body, hit.face),
    };
  }

  private takeFace(id: string, face: number): boolean {
    const body = this.app.view.body(id);
    const plane = body?.faces[face]?.plane;
    if (!body || !plane) return false;
    this.face = { body, face, plane, sel: { kind: "face", body: id, face } };
    this.faceAt = { body: id, face };
    const ref = faceRefOf(this.app, { body: id, face });
    if (ref) this.feature.attachedTo = ref;
    this.feature.plane = plane;
    // Chain, nothing typed: a twentieth of the face across to start with.
    if (this.way === "chain" && !this.typed) this.distance = roundSig(Math.sqrt(body.faces[face]?.area ?? 100) * 0.05) || this.distance;
    this.sync();
    return true;
  }

  /** The lines from the picks and the distance into the sketch - or, Chain, the face's outline brought in. */
  private sync(): void {
    this.problem = null;
    this.line = null;
    this.grip = null;
    this.feature.entities = [];
    delete this.feature.outlineOffsets;
    if (!this.face) return;
    if (this.way === "chain") {
      // The face's own outline, offset as the sketch does it (made again whenever the face changes).
      const at = faceOutlinePoint(this.face.body, this.face.face, this.face.plane);
      if (!at) {
        this.problem = "That face has no outline to offset";
        return;
      }
      this.feature.outlineOffsets = [{ id: "chain", distance: -this.distance, at }];
      return;
    }
    if (!this.edges.length) return;
    const why: string[] = [];
    this.edges.forEach((e, k) => {
      const id = `offset${k ? `-${k}` : ""}`;
      if (e.type !== "LINE") {
        const c = offsetCurveOnFace(this.face!.body, this.face!.face, this.face!.plane, e.pts, e.type, e.mid, this.distance);
        if (typeof c === "string") return void why.push(c);
        this.feature.entities.push({ ...c.entity, id });
        if (!this.line && !this.grip) this.grip = { foot: c.foot, mid: c.mid };
        return;
      }
      const l = offsetLineOnFace(this.face!.body, this.face!.face, this.face!.plane, e.start, e.end, this.distance);
      if (typeof l === "string") return void why.push(l);
      this.feature.entities.push({ id, kind: "line", a: l.a2, b: l.b2 });
      // (The double arrow sits on the first one's middle.)
      if (!this.line && !this.grip) this.line = { a: l.a, b: l.b };
    });
    if (!this.feature.entities.length) this.problem = why[0] ?? "No line could be drawn";
    else if (why.length) this.problem = null;
  }

  /**
   * Where the line's middle is measured from on the edge, and the way a
   * bigger distance goes (across the face, away from the edge).
   */
  private frame(): { foot: Vec3; out: Vec3 } | null {
    // (A round edge: from the edge's middle to the curve beside it.)
    if (this.grip && this.face) {
      const w = sub(this.grip.mid, this.grip.foot);
      return len(w) < 1e-9 || !this.distance ? null : { foot: this.grip.foot, out: scale(norm(w), Math.sign(this.distance)) };
    }
    const edge = this.edges[0];
    if (!edge || !this.face || !this.line) return null;
    const n = norm(this.face.plane.normal);
    const flat = (p: Vec3): Vec3 => sub(p, scale(n, dot(sub(p, this.face!.plane.origin), n)));
    const e0 = flat(edge.start);
    const along = norm(sub(flat(edge.end), e0));
    const mid = scale(add(this.line.a, this.line.b), 0.5);
    const foot = add(e0, scale(along, dot(sub(mid, e0), along)));
    const w = sub(mid, foot);
    if (len(w) < 1e-9 || !this.distance) return null;
    return { foot, out: scale(norm(w), Math.sign(this.distance)) };
  }

  private setDistance(v: number): void {
    this.typed = true;
    this.distance = v;
    this.sync();
    this.app.ui.updatePanelValues([v]);
    this.dim?.setValue(v);
    this.update();
  }

  /** The double arrow and the value box come up once there is a line. */
  protected onDraftChanged(): void {
    const fr = this.dragging ?? this.frame();
    const mid = this.grip ? this.grip.mid : this.line ? scale(add(this.line.a, this.line.b), 0.5) : null;
    if (!fr || !mid) {
      // (Dragged off the face: they stay where they were, to drag back.)
      if (!this.dragging) this.dropGrip();
      return;
    }
    if (!this.arrows) {
      this.arrows = [new Handle(this.app.view, "arrow", 34), new Handle(this.app.view, "arrow", 34)];
      this.dim = new DimWidget(this.app.view, { boxAt: "beyond", boxGap: 96, dir: fr.out, value: this.distance, onInput: (v) => this.setDistance(v), onCommit: () => this.done() });
    }
    this.arrows[0].set(mid, fr.out);
    this.arrows[1].set(mid, scale(fr.out, -1));
    this.dim!.set(fr.foot, mid);
    this.dim!.setValue(this.distance);
  }

  private dropGrip(): void {
    this.arrows?.forEach((h) => h.dispose());
    this.arrows = null;
    this.dim?.dispose();
    this.dim = null;
  }

  exit(): void {
    this.dropGrip();
    super.exit();
  }

  hover(p: ToolPointer | null): void {
    const on = !!p && !!this.arrows && (!!this.dragging || this.arrows.some((h) => h.hit(p)));
    this.arrows?.forEach((h) => h.setHot(on));
    if (!on) super.hover(p);
  }

  down(p: ToolPointer): boolean {
    const fr = this.frame();
    if (!fr || !this.arrows?.some((h) => h.hit(p))) return false;
    this.dragging = { from: p, d0: this.distance, ...fr };
    return true;
  }

  drag(p: ToolPointer): void {
    const dr = this.dragging;
    if (!dr) return;
    this.typing.track(p);
    if (this.typing.active) return;
    const raw = dr.d0 + axisDrag(this.app.view, add(dr.foot, scale(dr.out, dr.d0)), dr.out, dr.from, p);
    const step = niceStep(this.app.view.cam.worldPerPixel(this.app.view.height) * 4);
    this.setDistance(stepFrom(raw, dr.d0, step));
    this.app.ui.setLabel(p.x, p.y, `${fmtLen(this.distance)}  · type a value`);
  }

  up(): void {
    this.dragging = null;
    this.typing.reset();
    this.app.ui.setLabel(0, 0, null);
    this.arrows?.forEach((h) => h.setHot(false));
    this.onDraftChanged();
  }

  dragKey(e: KeyboardEvent): boolean {
    const dr = this.dragging;
    if (!dr) return false;
    return this.typing.key(e, {
      kind: "length",
      apply: (v) => this.setDistance(v),
      commit: () => ((this.dragging = null), this.done()),
      cancel: () => this.setDistance(dr.d0),
    });
  }

  protected ready(): boolean {
    if (this.way === "chain") return super.ready() && !this.problem && !!this.feature.outlineOffsets?.length;
    return super.ready() && !this.problem && this.feature.entities.length > 0;
  }

  protected items(): PanelItem[] {
    return [
      // Single: the edges tapped (one or several), a line for each. Chain: the face's whole outline, brought in.
      { type: "choice", options: [{ id: "single", label: "Single" }, { id: "chain", label: "Chain" }], value: this.way, onChange: (w) => this.setWay(w as Way) },
      {
        type: "number",
        label: "Distance",
        value: this.distance,
        kind: "length",
        onInput: (v) => {
          this.typed = true;
          this.distance = v;
          this.sync();
          this.dim?.setValue(v);
          this.update();
        },
      },
    ];
  }

  protected hint(): string {
    if (this.problem) return `⚠ ${this.problem}`;
    if (this.way === "chain") return this.face ? "The face's whole outline, brought in by the distance (negative: out). It follows the face when the face changes." : "Tap the flat face: its whole outline is brought in.";
    if (!this.edges.length) return this.face ? "Tap edges (one or several): a line on this face runs alongside each - beside a round one, the same curve." : "Tap edges: a line runs alongside each - beside a round one, the same curve.";
    if (!this.face) return "Tap the flat face to draw the lines on.";
    return this.edges.length > 1 ? "Drag the double arrow, or type, to set how far from the edges - they all move. Tap another edge to add it, or one again to take it off." : "Drag the double arrow, or type, to set how far from the edge. Negative: the other side. Tap more edges to add them.";
  }
}
