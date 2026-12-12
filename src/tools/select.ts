import { shownKey } from "../ui/keymap";
import { AssemblyTool } from "../assembly/assemblyTool";
import { QuickActions, type QuickKind, type QuickPlace } from "./quickActions";
import { circleAxis } from "./slots";
import { hoverReach, isTouchDevice } from "../device";
import { peekSegs } from "./ghost";
import { settings } from "../settings";
import { BODY_COLORS, BODY_OPACITY, DEFAULT_BODY_COLOR, bodyColor } from "../doc/types";
import { featureFamily } from "../doc/featureFamily";
import type { DeleteGeomFeature, Feature, EdgeLink, FaceFreeformFeature, FreeformFeature, EdgeRef, ExtrudeSource, FaceRef, ImageFeature, PlaneDef, PlaneFeature, SketchFeature, Vec3 } from "../doc/types";
import { sayRounds } from "../io/insert";
import { editedStep } from "../doc/freeformEdits";
import { arrangement } from "../sketch/regions";
import { projectPolyline, uid } from "../sketch/edit";
import type { MenuRow, ToolItem } from "../ui/ui";
import { ALIAS, GROUP_OF } from "../ui/toolGroups";
import type { ToolPointer } from "../view/input";
import { add, cross, dot, len, norm, originOnPlane, planeY, scale, sub } from "../geom";
import { evaluate, fmtLen } from "../units";
import { DimWidget } from "./annotate";
import { Gimbal, IN_PLANE } from "./gimbal";
import { Handle } from "./handles";
import { CopyToggle, copyMode } from "./copyToggle";
import { SketchMoveOp } from "./sketchMove";
import { FreeformTool } from "./freeform";
import { isClosed } from "../freeform/cage";
import { detachFreeformCopy, freeformBodies } from "../doc/freeformCopies";
import { connectEdges } from "../doc/freeformConnect";
import { OffsetEdgeOp } from "./offsetEdge";
import { isLoop, loopParent } from "../sketch/loopPlanes";
import { faceFreeformTool } from "./faceFreeform";
import { ScaleEdgeOp, AxisOp, bodyCenter as centerOf, ConnectOp, EdgeOp, ExtrudeOp, FillToPlaneOp, ThickenOp, ImageOp, LoftOp, MoveFaceOp, PlaneMoveOp, PlaneOp, planeAxes, ReplaceFaceOp, ScaleFaceOp, ScaleOp, ScaleRefOp, scaleWay, RevolveOp, ShellOp, SplitOp, SweepOp, TransformOp } from "./ops";
import { SketchTool, type SketchKind } from "./sketch";
import { SectionTool, type SectionHost } from "./section";
import { BooleanOp } from "./booleanOp";
import { pickColor } from "../ui/colorPicker";
import { BimTool } from "../bim/bimTool";
import { openDrawing } from "../bim/drawing";
import { EdgeAnglePlaneOp } from "./planeOps";
import { ImprintOp, ProjectSketchOp, WrapOp } from "./wrapOps";
import { materialOf } from "../bim/materials";
import { bodiesOf, edgeRefOf, edgesOfFace, faceRefOf, hitToSel, oppositeFace, sameSel, sourceFrame, sourcesOf, viewMenu, type AppContext, type Sel, type Tool } from "./tool";

/** How faded an opacity is, as the Fade list names it ("40%"). */
const seeThrough = (opacity: number) => `${Math.round((1 - opacity) * 100)}%`;

/**
 * The default tool. Tap things to select them; the selection decides which
 * tools are listed, and the most likely one gets a handle you can drag right away.
 */
export class SelectTool implements Tool {
  readonly id = "select";
  private handle: Handle | null = null;
  private handleAction: (() => Tool) | null = null;
  private gimbal: Gimbal | null = null;
  /** The next tools for what's picked, as buttons beside it. */
  private quick: QuickActions | null = null;
  private copyToggle: CopyToggle | null = null;
  private dim: DimWidget | null = null;
  /** A tool chosen with nothing selected waits for the selection. */
  private pending: { label: string; accepts: Sel["kind"][]; run: () => void } | null = null;

  constructor(private app: AppContext) {}

  enter(): void {
    this.refresh();
  }

  /** Quick buttons switched on or off in Settings: what is picked gets its own or loses them, and the guide text follows. */
  quickSwitched(): void {
    this.refresh();
  }

  exit(): void {
    // Another tool started: a tool that was waiting for a pick (Plane's Offset Plane) waits no more.
    this.pending = null;
    this.clearHandle();
    this.app.ui.setHint(null);
    this.app.setHover(null);
  }

  hover(p: ToolPointer | null): void {
    // (Gone from over the model: nothing is lit, and a tap takes what is under it.)
    if (!p) {
      this.lastHover = null;
      return this.app.setHover(null);
    }
    const g = this.gimbal?.hit(p) ?? null;
    this.gimbal?.setHot(g);
    const onHandle = !!this.handle?.hit(p);
    this.handle?.setHot(onHandle);
    if (g || onHandle) {
      this.app.view.canvas.style.cursor = "grab";
      this.lastHover = null;
      return this.app.setHover(null);
    }
    this.app.view.canvas.style.cursor = "";
    // Over the section's cut face: a tap there brings the cut's arrow and buttons.
    if (this.onCut(p)) {
      this.app.view.canvas.style.cursor = "pointer";
      this.lastHover = null;
      return this.app.setHover(null);
    }
    const hit = this.pickAt(p);
    this.lastHover = { x: p.x, y: p.y, hit };
    this.app.setHover(hitToSel(hit));
    // Direct touch: over what is picked and can be dragged by itself, the pointer says so.
    if ((this.handleAction || (this.gimbal && this.app.selection[0]?.kind === "body")) && this.onPick(p, hit)) this.app.view.canvas.style.cursor = "grab";
  }

  /** What the last hover highlighted, and where: tapping there selects exactly that. */
  private lastHover: { x: number; y: number; hit: ReturnType<SelectTool["pickAt"]> } | null = null;

  private tapHit(p: ToolPointer) {
    const h = this.lastHover;
    if (h?.hit && Math.hypot(h.x - p.x, h.y - p.y) < hoverReach(p.type)) return h.hit;
    return this.pickAt(p);
  }

  /**
   * The gimbal and the extrude arrow take over only once the pointer moves
   * (dragStart): a click or double-click on top of them still selects what's
   * under it - e.g. double-clicking a face seen straight on, where the arrow
   * points at you and sits right on the face.
   */
  down(): boolean {
    return false;
  }

  dragStart(p: ToolPointer): boolean {
    // Direct touch: a picked body dragged by itself slides over the floor.
    if (this.gimbal && !this.gimbal.hit(p) && this.app.selection[0]?.kind === "body" && this.onPick(p)) {
      const op = new TransformOp(this.app, "move", bodiesOf(this.app.selection), undefined, undefined, copyMode.on).grabAnywhere();
      this.app.setTool(op);
      return op.down(p);
    }
    if (this.gimbal?.hit(p)) {
      const s = this.app.selection[0];
      const img = s?.kind === "image" ? this.app.store.find<ImageFeature>(s.id) : undefined;
      const plane = s?.kind === "plane" ? this.app.store.find<PlaneFeature>(s.id) : undefined;
      // A vertex: its gimbal moves just that corner (the faces around it follow).
      const at = s?.kind === "vertex" ? this.app.view.vertexOf(s.body, s.vertex) : undefined;
      const edge = s?.kind === "edge" ? this.edgeRefs()[0] : undefined;
      const op = img
        ? new ImageOp(this.app, img)
        : plane
          ? new PlaneMoveOp(this.app, plane)
          : s?.kind === "vertex" && at
          ? new MoveFaceOp(this.app, { vertex: { body: s.body, at } })
          : edge
            ? new MoveFaceOp(this.app, { edge })
            : new TransformOp(this.app, "move", bodiesOf(this.app.selection), undefined, undefined, s?.kind === "body" && copyMode.on);
      this.app.setTool(op);
      return op.down(p);
    }
    if (!this.handleAction) return false;
    // Direct touch: the picked face, shape or edge dragged by itself is its arrow or dot dragged.
    const direct = !this.handle?.hit(p) && this.onPick(p);
    if (!this.handle?.hit(p) && !direct) return false;
    const op = this.handleAction();
    if (direct) (op as { grabAnywhere?(): unknown }).grabAnywhere?.();
    this.app.setTool(op);
    return op.down?.(p) ?? false;
  }

  /** Direct touch is on and the press is on what is picked (the thing its arrow or dot is for). */
  private onPick(p: ToolPointer, hit: ReturnType<SelectTool["pickAt"]> = this.pickAt(p)): boolean {
    if (!settings.value.direct || this.pending || p.shift) return false;
    const picked = (s: Sel | null) => !!s && this.app.selection.some((x) => sameSel(x, s) || (x.kind === "body" && "body" in s && s.body === x.body && s.kind !== "vertex"));
    if (picked(hitToSel(hit))) return true;
    // (Only a sketch's shape can lie over the pick: anything else under the press is what it is.)
    if (hit && hit.kind !== "profile" && hit.kind !== "curve") return false;
    // (A face or body picked that has a sketch lying on it: the press is on it all the same.)
    return (this.app.selection[0]?.kind === "face" || this.app.selection[0]?.kind === "body") && picked(hitToSel(this.app.view.pick(p.x, p.y, { profiles: false, planes: false, axes: false, curves: false, edgeTolPx: p.tol })));
  }

  /**
   * A finger held still on a face, a sketch's shape or an edge (direct
   * touch): it is picked, and - where the pick has something to drag - the
   * same touch goes on to drag it. (Else the hold is the menu, as before.)
   */
  grab(p: ToolPointer): boolean {
    if (!settings.value.direct || this.pending) return false;
    if (this.gimbal?.hit(p) || this.handle?.hit(p)) return false;
    const s = hitToSel(this.pickAt(p));
    if (!s || (s.kind !== "face" && s.kind !== "profile" && s.kind !== "edge")) return false;
    if (!this.app.selection.some((x) => sameSel(x, s))) this.app.setSelection([s]);
    return !!this.handleAction;
  }

  /** Sketch curves win near them; a face outline copied into a sketch ("bnd-…") is the body's edge. */
  private pickAt(p: ToolPointer) {
    const hit = this.app.view.pick(p.x, p.y, { edgeTolPx: p.tol, curves: true });
    if (hit?.kind !== "curve" && hit?.kind !== "point") return hit;
    const under = this.app.view.pick(p.x, p.y, { edgeTolPx: p.tol });
    if (hit.entity.startsWith("bnd-")) return under;
    // A sketch curve behind a body (seen through it) doesn't win over the body in front.
    if (under && !this.app.view.selectThrough && (under.kind === "face" || under.kind === "edge" || under.kind === "vertex")) {
      const eye = this.app.view.cam.camera.position.toArray() as Vec3;
      const far = (q: Vec3) => Math.hypot(q[0] - eye[0], q[1] - eye[1], q[2] - eye[2]);
      if (far(under.point) < far(hit.point) - this.app.view.cam.worldPerPixel(this.app.view.height) * 2) return under;
    }
    return hit;
  }

  /** Chosen from the list of overlapping faces: the next tap's hit. */
  private chosenHit: ReturnType<SelectTool["pickAt"]> | null = null;

  /** On the section's cut face (with nothing waiting for a pick): a tap there is the section's. */
  private onCut(p: ToolPointer): boolean {
    return !this.pending && !!(this.app as AppContext & Partial<SectionHost>).section && !!this.app.view.cutAt(p.x, p.y);
  }

  tap(p: ToolPointer, count: number): void {
    // The cut face of a section: its arrow to move the cut, and its buttons (Add Plane, Flip...).
    if (!p.add && this.onCut(p)) {
      this.app.setSelection([]);
      // (Its arrows where the cut was tapped, as the view's turning centre goes where it is tapped.)
      return this.app.setTool(new SectionTool(this.app as AppContext & SectionHost, this.app.view.cutAt(p.x, p.y) ?? undefined));
    }
    this.pick(p, count);
  }

  /** What's picked, as rows of the Items list: bodies, planes, axes, images, sketches. */
  private pickedIds(): string[] {
    return [...new Set(this.app.selection.flatMap((s) => (s.kind === "body" || s.kind === "face" || s.kind === "edge" || s.kind === "vertex" ? [s.body] : s.kind === "plane" || s.kind === "axis" || s.kind === "image" ? [s.id] : s.kind === "curve" || s.kind === "point" || s.kind === "profile" ? [s.sketch] : [])))];
  }

  /** A tap on the model. False when it only put up the list of overlapping faces (the tap comes again from there). */
  private pick(p: ToolPointer, count: number): boolean {
    const forced = this.chosenHit;
    this.chosenHit = null;
    let hit = forced ?? this.tapHit(p);
    // Waiting for edges (Fillet, Chamfer): a corner within a finger's reach
    // isn't one - the edge under the finger is (a slot's rim, tapped from the
    // top, gave the corner of the wheel standing in it). So for a shape or a
    // face (Extrude): a keyway's box drawn across a bore gave the corner on
    // the bore's seam, which Extrude can't take.
    const wants = this.pending?.accepts;
    if (!forced && hit?.kind === "vertex" && wants && !wants.includes("vertex") && (wants.includes("edge") || wants.includes("face") || wants.includes("profile"))) hit = this.app.view.pick(p.x, p.y, { edgeTolPx: p.tol, vertices: false }) ?? hit;
    // Faces of several bodies in the same place (a bolt flush with the flange
    // it cuts): which one, from a list by the pointer.
    if (!forced && hit?.kind === "face" && count < 2 && !this.app.view.selectThrough) {
      const all = this.app.view.facesAt(p.x, p.y);
      if (all.length > 1) {
        const r = this.app.view.canvas.getBoundingClientRect();
        const name = (b: string) => this.app.store.doc.names[b] ?? this.app.view.body(b)?.name ?? b;
        this.app.ui.menu(
          r.left + p.x,
          r.top + p.y,
          all.map((h) => ({
            label: `${h.kind === "face" ? name(h.body) : ""} – face`,
            run: () => {
              this.chosenHit = h;
              this.tap(p, count);
            },
          })),
        );
        return false;
      }
    }
    // A sketch's shape too narrow where it was tapped to tap without its outline (the frame round a face left by a
    // small offset of its edge): the tap is the shape - its line, the body's edge beside it or the face under it
    // took it every time, on any screen. (A double tap on its line still opens the sketch.)
    if (!forced && count < 2 && !this.app.view.selectThrough && hit && (hit.kind === "curve" || hit.kind === "point" || hit.kind === "edge" || hit.kind === "vertex" || hit.kind === "face") && (!this.pending || this.pending.accepts.includes("profile"))) {
      const thin = this.app.view.thinProfileNear(p.x, p.y, p.tol);
      if (thin) hit = thin;
    }
    // A finger on a thin shape (a ruler's tick, a letter) is always on its
    // outline too: one tap takes the shape under it (to extrude); a double
    // tap opens the sketch to edit. (A mouse can aim for one or the other.)
    // (Also while a tool waits for a shape: Loft took no taps on a thin blade tip.)
    if (hit?.kind === "curve" && count < 2 && isTouchDevice && (!this.pending || this.pending.accepts.includes("profile"))) {
      const under = this.app.view.pick(p.x, p.y, { edgeTolPx: 0, curves: false, profiles: true, edges: false, vertices: false });
      // A shape of another sketch under the finger wins too: a path drawn from
      // the middle of the circle to sweep along opened its sketch instead.
      if (under?.kind === "profile") hit = under;
    }
    // A double tap on a sketch's line opens its sketch, even where the line
    // lies on a body (a sketch drawn on a face: its corner or the face won
    // the pick, and the double tap took the whole body instead).
    if (count >= 2 && !forced && !this.pending && (hit?.kind === "vertex" || hit?.kind === "edge" || hit?.kind === "face" || hit?.kind === "profile")) {
      const line = this.app.view.pick(p.x, p.y, { edgeTolPx: p.tol, curves: true, vertices: false, edges: false, profiles: false, planes: false, axes: false });
      if (line?.kind === "curve" || line?.kind === "point") hit = line;
    }
    // Tapping a line/curve/point of a finished sketch opens it for editing, with that piece selected.
    if ((hit?.kind === "curve" || hit?.kind === "point") && !this.pending) {
      const tool = new SketchTool(this.app, { sketchId: hit.sketch });
      this.app.setSelection([]);
      this.app.setTool(tool);
      if (hit.kind === "curve") tool.preselect([hit.entity]);
      else tool.preselect([], [{ e: hit.entity, p: hit.p }]);
      return true;
    }
    // Where the tap was: Edit Freeform picks the cage element there.
    this.lastTap = p;
    let s = hitToSel(hit);
    const sel = this.app.selection;
    if (!s) {
      this.app.setSelection([]);
      return true;
    }
    // Double tap selects the whole body (what its first tap picked there gives way to it).
    const whole = count >= 2 && (s.kind === "face" || s.kind === "edge" || s.kind === "vertex");
    if (whole) s = { kind: "body", body: (s as { body: string }).body };
    // With bodies selected, tapping another body adds it (Union/Subtract need
    // two) - and tapping a picked body anywhere lets it go.
    if (sel[0]?.kind === "body" && (s.kind === "face" || s.kind === "edge" || s.kind === "vertex")) s = { kind: "body", body: s.body };
    if (this.pending && (!sel.length || sel[0].kind !== s.kind)) {
      // A tool waiting for its pick: what's tapped is the pick.
      this.app.setSelection([s]);
    } else if (whole) {
      const b = (s as { body: string }).body;
      this.app.setSelection([...sel.filter((x) => !("body" in x && x.body === b)), s]);
    } else {
      // Each tap adds to what is picked, whatever it is (a face, then an edge, then a plane); a tap on a picked one
      // lets that one go; a tap on nothing lets them all go.
      // (A tap had picked that thing alone, with a + on the line - or Shift - to add.)
      const i = sel.findIndex((x) => sameSel(x, s!));
      this.app.setSelection(i >= 0 ? sel.filter((_, j) => j !== i) : [...sel, s]);
    }
    // Waiting for a body, and a corner of one was tapped (an STL's faces meet
    // in corners everywhere): that body is the pick.
    if (this.pending && s.kind === "vertex" && !this.pending.accepts.includes("vertex") && this.pending.accepts.includes("body")) {
      s = { kind: "body", body: s.body };
      this.app.setSelection([s]);
    }
    // Fillet or Chamfer waiting, and a round face's seam tapped: nothing to
    // round there - said, and still waiting (it took the wait, and the next
    // edge tapped was only picked: a fillet's dot on a chamfer).
    if (this.pending && /^(Fillet|Chamfer)$/.test(this.pending.label) && s.kind === "edge" && this.app.view.body(s.body)?.edges[s.edge]?.seam) {
      this.app.setSelection([]);
      this.app.ui.toast("That line is a seam - where a round face starts and ends, no corner there to round or chamfer. Tap a real edge.");
      return true;
    }
    if (this.pending && this.pending.accepts.includes(s.kind)) {
      const run = this.pending.run;
      this.pending = null;
      run();
      return true;
    }
    // (A shape's region tapped is picked, like anything else: its arrow to drag and its tools beside it - Extrude,
    // Revolve, Delete and the rest. It went straight into Extrude, which showed the arrow alone. Extrude still starts by dragging the arrow or the shape, or typing a size.)
    return true;
  }

  /** What a box takes (Tab while dragging cycles; B, F, E pick one, A all). */
  private boxKind: "all" | "body" | "face" | "edge" = "all";
  private boxing = false;

  private boxHint(): void {
    const name = { all: "everything", body: "bodies", face: "faces", edge: "edges" }[this.boxKind];
    this.app.ui.setHint(`Box: ${name}. Tab changes the kind. Left to right: what is inside. Right to left: what it touches.`);
  }

  /**
   * Box selection. Dragged left to right it takes what's wholly inside; right
   * to left, whatever it touches. Bodies, faces or edges (Tab while dragging).
   */
  /** The box begun ended with none (a tap that slipped, a cancelled drag): its hint gone, the keys B, F, E, A, Tab free. */
  boxCancel(): void {
    if (!this.boxing) return;
    this.boxing = false;
    this.boxKind = "all";
    this.app.ui.setHint(null);
  }

  box(a: { x: number; y: number }, b: { x: number; y: number }, final: boolean, add: boolean): void {
    if (!final) {
      if (!this.boxing) ((this.boxing = true), this.boxHint());
      return;
    }
    this.boxing = false;
    this.app.ui.setHint(null);
    const kind = this.boxKind;
    this.boxKind = "all";
    const touching = b.x < a.x;
    const x0 = Math.min(a.x, b.x);
    const x1 = Math.max(a.x, b.x);
    const y0 = Math.min(a.y, b.y);
    const y1 = Math.max(a.y, b.y);
    const view = this.app.view;
    const inBox = (x: number, y: number, z: number) => {
      const s = view.toScreen([x, y, z]);
      return !!s && s[0] >= x0 && s[0] <= x1 && s[1] >= y0 && s[1] <= y1;
    };
    // Points (some of them, on a big mesh): all inside, or any (touching).
    const takes = (count: number, at: (i: number) => [number, number, number]) => {
      const step = Math.max(1, Math.floor(count / 400));
      for (let i = 0; i < count; i += step) {
        const p = at(i);
        const inside = inBox(p[0], p[1], p[2]);
        if (touching && inside) return true;
        if (!touching && !inside) return false;
      }
      return !touching && count > 0;
    };
    // Touching: what's under points spread over the box counts too (a box in
    // the middle of a big face has none of its corners inside).
    const under = new Set<string>();
    if (touching)
      for (let i = 0; i <= 6; i++)
        for (let j = 0; j <= 6; j++)
          for (const h of view.facesAt(x0 + ((x1 - x0) * i) / 6, y0 + ((y1 - y0) * j) / 6)) if (h.kind === "face") under.add(`${h.body}|${h.face}`), under.add(h.body);
    // An edge crossing the box (no point of it inside): its pieces on screen cut a side.
    const crosses = (p: number[], q: number[]) => {
      const side = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) => {
        const d = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
        if (Math.abs(d) < 1e-12) return false;
        const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / d;
        const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / d;
        return t >= 0 && t <= 1 && u >= 0 && u <= 1;
      };
      return side(p[0], p[1], q[0], q[1], x0, y0, x1, y0) || side(p[0], p[1], q[0], q[1], x1, y0, x1, y1) || side(p[0], p[1], q[0], q[1], x1, y1, x0, y1) || side(p[0], p[1], q[0], q[1], x0, y1, x0, y0);
    };
    const picked: Sel[] = [];
    for (const body of view.bodyList) {
      if (view.isHidden(body.id)) continue;
      const P = body.positions;
      const vertex = (v: number): [number, number, number] => [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
      if (kind === "all" || kind === "body") {
        if (under.has(body.id) || takes(P.length / 3, vertex)) picked.push({ kind: "body", body: body.id });
      } else if (kind === "face") {
        for (const g of body.faceGroups) if (under.has(`${body.id}|${g.face}`) || takes(g.count, (i) => vertex(body.indices[g.start + i]))) picked.push({ kind: "face", body: body.id, face: g.face });
      } else {
        const E = body.edgePositions;
        const pt = (i: number): [number, number, number] => [E[3 * i], E[3 * i + 1], E[3 * i + 2]];
        for (const g of body.edgeGroups) {
          let hit = takes(g.count, (i) => pt(g.start + i));
          // (Edge points come in pairs: each pair a piece of the edge.)
          for (let i = g.start; touching && !hit && i + 1 < g.start + g.count; i += 2) {
            const p = view.toScreen(pt(i));
            const q = view.toScreen(pt(i + 1));
            if (p && q && crosses(p, q)) hit = true;
          }
          if (hit) picked.push({ kind: "edge", body: body.id, edge: g.edge });
        }
      }
    }
    // No body in the box: the closed shapes of the sketches in it (an imported drawing's hundreds of shapes,
    // picked one tap at a time before - "I tried click drag release around them all").
    if (kind === "all" && !picked.length) for (const pr of view.profileList()) if (takes(pr.points.length, (i) => pr.points[i])) picked.push({ kind: "profile", sketch: pr.sketch, region: pr.region });
    // (Adding, and the box caught nothing: what was picked stays. It was all let go.)
    if (add && !picked.length) return;
    const k = picked[0]?.kind ?? (kind === "all" ? "body" : kind);
    const base = add ? this.app.selection.filter((s) => s.kind === k) : [];
    this.app.setSelection([...base, ...picked.filter((s) => !base.some((x) => sameSel(x, s)))]);
  }

  /** Ctrl + A: every body shown; with no bodies, every closed shape of the sketches shown. */
  selectAll(): boolean {
    const view = this.app.view;
    const bodies: Sel[] = view.bodyList.filter((b) => !view.isHidden(b.id)).map((b) => ({ kind: "body", body: b.id }));
    const all: Sel[] = bodies.length ? bodies : view.profileList().map((pr) => ({ kind: "profile", sketch: pr.sketch, region: pr.region }));
    if (!all.length) return false;
    this.app.setSelection(all);
    return true;
  }

  /** Keys while a box is being dragged: which kind it takes. */
  dragKey(e: KeyboardEvent): boolean {
    if (!this.boxing) return false;
    const order = ["all", "body", "face", "edge"] as const;
    const k = e.key.toLowerCase();
    if (k === "tab") this.boxKind = order[(order.indexOf(this.boxKind) + (e.shiftKey ? 3 : 1)) % 4];
    else if (k === "b" || k === "f" || k === "e" || k === "a") this.boxKind = ({ b: "body", f: "face", e: "edge", a: "all" } as const)[k];
    else return false;
    this.boxHint();
    return true;
  }

  /**
   * Right-click: a menu by the pointer. With something picked, its tools
   * (as in the column, groups apart) and Deselect All; always the view's
   * switches. A tool waiting for a pick lets go of it, as before.
   */
  context(p: ToolPointer): void {
    if (this.pending) {
      this.pending = null;
      this.app.setSelection([]);
      return;
    }
    const rows: (MenuRow | "-")[] = [];
    if (this.app.selection.length) {
      // Its tools by group, as the line at the bottom has them (Create, Modify, Transform...): each group folded
      // away under its name, opened by a tap - every tool in one list ran off the screen for a face.
      const main = this.app.mainTools();
      const where = new Map<string, string>();
      const walk = (its: ToolItem[], g: string) => {
        for (const it of its) {
          if (!where.has(it.id)) where.set(it.id, g);
          walk(it.children ?? [], g);
        }
      };
      for (const g of main) walk([g], g.id);
      const groups = new Map<string, MenuRow[]>();
      for (const it of this.actions()) {
        if (it.id.startsWith("---")) continue;
        // A tool with variants (Fillet with variables): its first one.
        const run = it.run ?? it.children?.find((c) => c.run && !c.disabled)?.run;
        if (!run) continue;
        // (Its key as it is now: one given another in Settings is not run by its old letter, so that is not shown.)
        const row: MenuRow = { label: it.label, shortcut: shownKey(it.label, it.shortcut, false), disabled: it.disabled, run: () => run() };
        // (Deselect All stays in plain sight, first.)
        if (it.id === "deselect") {
          rows.push(row);
          continue;
        }
        let g = GROUP_OF[it.id] ?? where.get(ALIAS[it.id] ?? it.id) ?? "more";
        if (g === "own") g = "more";
        groups.set(g, [...(groups.get(g) ?? []), row]);
      }
      const named = new Map(main.map((g) => [g.id, g.label]));
      for (const id of [...main.map((g) => g.id).filter((id) => id !== "more"), "more"]) {
        const list = groups.get(id);
        if (!list?.length) continue;
        // (A group of one is that tool itself.)
        if (list.length === 1) rows.push(list[0]);
        else rows.push({ label: named.get(id) ?? "More", kids: list, run: () => {} });
        groups.delete(id);
      }
      for (const list of groups.values()) rows.push(...list);
      // Where it is in the Items list.
      const ids = this.pickedIds();
      if (ids.length) rows.push("-", { label: "Reveal in Items", run: () => this.app.revealInItems(ids) });
    }
    // (The menu starts with a search for any tool - with something picked, its own tools are found first.)
    viewMenu(this.app, p.x, p.y, rows, true);
  }

  key(e: KeyboardEvent): boolean {
    if (this.boxing && this.dragKey(e)) return true;
    const k = e.key.toLowerCase();
    if (k === "escape" && (this.app.selection.length || this.pending)) {
      this.pending = null;
      this.app.setSelection([]);
      return true;
    }
    // A sketch region selected: just type the height - the extrude starts with it.
    const sel = this.app.selection;
    if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[0-9.\-]$/.test(e.key) && sel.length && sel.every((x) => x.kind === "profile")) {
      const src = sourcesOf(this.app, sel)[0];
      if (src) {
        const v = Number(e.key);
        this.app.setTool(new ExtrudeOp(this.app, src, undefined, "auto", { distance: Number.isFinite(v) ? v : 0, typed: e.key }));
        return true;
      }
    }
    // One flat or round face: the number typed is its offset (Total: the wall
    // left); edges: the fillet radius. The tool armed on tap takes the value.
    if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[0-9.]$/.test(e.key) && sel.length) {
      const first = sel[0];
      if (first.kind === "face" && sel.length === 1 && offsettable(this.app.view.body(first.body)?.faces[first.face]?.type) && !this.sheetFreeform(first.body)) {
        const src = sourcesOf(this.app, sel)[0];
        if (src) {
          this.app.setTool(new ExtrudeOp(this.app, src, undefined, "auto", { typed: e.key }));
          return true;
        }
      }
      if (first.kind === "edge" && sel.every((x) => x.kind === "edge") && !this.sheetFreeform(first.body)) {
        const refs = this.edgeRefs();
        if (refs.length) {
          this.app.setTool(new EdgeOp(this.app, "fillet", refs.map((r) => ({ ...r })), undefined, undefined, e.key));
          return true;
        }
      }
    }
    if (e.ctrlKey || e.metaKey) return false;
    const want = k === "delete" || k === "backspace" ? "DEL" : k.toUpperCase();
    // (Its key as it is now: a tool given a shortcut of its own in Settings is not run by its old letter.)
    const action = flatten(this.actions()).find((a) => shownKey(a.label, a.shortcut, false)?.toUpperCase() === want && !a.disabled && a.run);
    if (action) {
      action.run!();
      return true;
    }
    return false;
  }

  /** Re-derive tools and handle from the current selection. */
  refresh(): void {
    if (!this.app.selection.length) this.adding = false;
    this.clearHandle();
    // Whatever an earlier tool left on screen goes too (no ghost arrows or dots).
    this.app.view.clearHelpers([]);
    const sel = this.app.selection;
    const items = sel.length ? this.actions() : this.app.mainTools();
    this.app.ui.setTools(items);
    this.app.ui.setBottom(this.app.bottomTools());
    // (First the quick buttons: the guide says when there are some.)
    if (sel[0]) this.showQuick(items);
    this.app.ui.setHint(
      this.pending
        ? `${this.pending.label}: tap ${this.pending.accepts.map((k) => withArticle(label({ kind: k } as Sel, 1))).join(" or ")}`
        : sel.length === 0
          ? this.app.firstShape()
            ? "Your shape is ready: tap it, then drag its arrow up."
            : this.app.store.features.length
              ? "Tap part of the model: the line at the bottom shows what you can do with it. Or pick a tool there first."
              : "Tap Sketch to start: draw a shape, then pull it into 3D."
          : this.armedHint(),
    );
    const first = sel[0];
    // (Picks of different kinds: no one handle is for all of them.)
    if (!first || sel.some((x) => x.kind !== first.kind)) return;
    // The most likely next step gets a handle.
    // Several picked: the handle is on the one picked last - where the hand and the eye are. The tool started from it works from there too.
    const lastFirst = sel.length > 1 ? [sel[sel.length - 1], ...sel.slice(0, -1)] : sel;
    if (first.kind === "profile") {
      const src = sourcesOf(this.app, lastFirst)[0];
      if (src) this.showHandle(sourceFrame(this.app, src), "arrow", () => new ExtrudeOp(this.app, src));
    } else if (first.kind === "face" && sel.length === 1 && offsettable(this.app.view.body(first.body)?.faces[first.face]?.type)) {
      // Flat and round faces: drag the arrow to offset (round faces change radius).
      const src = sourcesOf(this.app, sel)[0];
      if (src) {
        this.showHandle(sourceFrame(this.app, src), "arrow", () => new ExtrudeOp(this.app, src));
        if (this.app.view.body(first.body)?.faces[first.face]?.plane) this.showFaceDimension(first, src);
      }
    } else if (first.kind === "face" && sel.length === 2 && sel[1].kind === "face") {
      this.showFacesDistance(first, sel[1]);
    } else if (first.kind === "body") {
      // Body: the Move/Rotate gimbal is ready to drag (with Copy beside it).
      this.gimbal = new Gimbal(this.app.view);
      this.gimbal.setCenter(centerOf(this.app, bodiesOf(sel)));
      const g = this.gimbal;
      this.copyToggle = new CopyToggle(this.app.view, () => g.origin);
    } else if (first.kind === "vertex" && sel.length === 1) {
      const v = this.app.view.vertexOf(first.body, first.vertex);
      // (A freeform's: its points are moved in Edit Freeform, so no gimbal here - dragged, it moved nothing.)
      if (v && !this.freeformOf(first.body)) {
        this.gimbal = new Gimbal(this.app.view);
        this.gimbal.setCenter(v);
      }
    } else if (first.kind === "image") {
      const img = this.app.store.find<ImageFeature>(first.id);
      if (img) {
        const pl = img.plane;
        this.gimbal = new Gimbal(this.app.view, { axes: [pl.xDir, planeY(pl), pl.normal], parts: IN_PLANE });
        this.gimbal.setCenter(pl.origin);
      }
    } else if (first.kind === "plane" && sel.length === 1) {
      // A plane of the model (not an origin one): its gimbal moves or turns it, Copy beside it.
      const pl = this.app.store.find<PlaneFeature>(first.id)?.type === "plane" ? this.app.view.planeOf(first.id) : undefined;
      if (pl) {
        this.gimbal = new Gimbal(this.app.view, { axes: planeAxes(pl) });
        this.gimbal.setCenter(this.app.view.planeShownAt(first.id) ?? pl.origin);
        const g = this.gimbal;
        this.copyToggle = new CopyToggle(this.app.view, () => g.origin);
      }
    } else if (first.kind === "edge") {
      // (Not on a round face's seam: nothing there to round.)
      const all = sel.flatMap((x) => (x.kind === "edge" && !this.app.view.body(x.body)?.edges[x.edge]?.seam ? [edgeRefOf(this.app, x)!].filter(Boolean) : []));
      const e = all[all.length - 1];
      // An edge's most likely next step is rounding it: the fillet's dot is
      // ready to drag, and a number typed is the radius. Moving a straight
      // edge (its faces tilt to follow) is Move/Rotate Edge (M) in the list.
      // (A freeform's edges get neither: its shape comes from the cage.)
      if (e && !this.sheetFreeform(first.body)) this.showHandle({ base: e.mid, normal: e.dir }, "dot", () => new EdgeOp(this.app, "fillet", [e, ...all.slice(0, -1)]).grabFromEdge());
    }
  }

  /**
   * What the tool armed by this selection does, and how to use it right
   * away (drag its handle, or just type the value). Other tools: the list.
   */
  /** What the pick is ready for, in one line: its handle, then the other tools (the round buttons beside it when there are). */
  private armedHint(): string {
    const sel = this.picks;
    const first = sel[0];
    const n = sel.length;
    const tap = isTouchDevice ? "tap" : "click";
    const or = this.quick ? `or ${tap} a button beside it` : "or pick a tool";
    const direct = settings.value.direct;
    if (direct && first.kind === "profile") return `Drag the shape (or its arrow) to pull it into 3D, ${or}.`;
    if (direct && first.kind === "face" && n === 1 && offsettable(this.app.view.body(first.body)?.faces[first.face]?.type) && !this.sheetFreeform(first.body)) return `Drag the face (or its arrow) to push or pull it, ${or}.`;
    if (direct && first.kind === "edge" && !this.sheetFreeform(first.body)) return `Drag ${n > 1 ? "an edge" : "the edge"} (or its dot) to round ${n > 1 ? "them" : "it"}, ${or}.`;
    if (direct && first.kind === "body") return `Drag it to slide it over the floor, or its arrows and arcs to move and turn it, ${or}.`;
    if (first.kind === "profile") return `Drag the arrow to extrude, ${or}.`;
    if (first.kind === "face" && n === 1 && offsettable(this.app.view.body(first.body)?.faces[first.face]?.type) && !this.sheetFreeform(first.body)) return `Drag the arrow to move the face, ${or}.`;
    if (first.kind === "face" && n === 2 && sel[1].kind === "face") return "The distance between the faces is shown. Pick a tool for them.";
    if (first.kind === "edge" && !this.sheetFreeform(first.body)) return `Drag the dot to round ${n > 1 ? "the edges" : "the edge"}, ${or}.`;
    if (first.kind === "body") return `Drag the arrows or arcs to move it, ${or}.`;
    return this.quick ? `${cap(tap)} a button beside it, or pick a tool on the line at the bottom.` : `Pick a tool for ${n > 1 ? "them" : "it"}, or ${tap} another to add it.`;
  }

  /** Called by the app when a top-level tool needs a selection first. */
  /**
   * A pick made in Items (a phone's surest way to pick a body): a tool waiting
   * for one takes it - Repair Body sat on "select body" while the pod was
   * picked in the list. False when nothing waits for it.
   */
  pickFromList(s: Sel): boolean {
    if (!this.pending || !this.pending.accepts.includes(s.kind)) return false;
    const run = this.pending.run;
    this.pending = null;
    this.app.setSelection([s]);
    run();
    return true;
  }

  /** Each tap adds to the pick (the + beside its name is on): off again once nothing is picked. */
  adding = false;

  /** The tool started with nothing picked that is waiting for its pick now (the sentence bar says so over the line), and letting it go. */
  get waiting(): string | null {
    return this.pending?.label ?? null;
  }
  stopWaiting(): void {
    if (!this.pending) return;
    this.pending = null;
    this.refresh();
  }

  waitFor(label: string, accepts: Sel["kind"][], run: () => void): void {
    this.pending = { label, accepts, run };
    this.app.setSelection([]);
  }

  // --------------------------------------------------------------- menus

  /** The list for what's picked, its groups apart with a dim line. */
  private actions(): ToolItem[] {
    // Each tool that has a telling picture of what it would do to the pick shows it while the pointer is over it.
    const sel = this.picks;
    const look = (items: ToolItem[]): ToolItem[] =>
      items.map((it) => ({ ...it, peek: () => peekSegs(this.app, it.id, sel), ...(it.children ? { children: look(it.children) } : {}) }));
    return withGroups(look(this.actionList()));
  }

  /**
   * What the tools are for: everything picked - or, picks of different kinds
   * (a face, then an edge), the ones of the kind picked last.
   */
  private get picks(): Sel[] {
    const sel = this.app.selection;
    const k = sel[sel.length - 1]?.kind;
    return sel.every((x) => x.kind === k) ? sel : sel.filter((x) => x.kind === k);
  }

  private actionList(): ToolItem[] {
    const all = this.app.selection;
    const sel = this.picks;
    if (!sel.length) return [];
    const mixed = all.length > sel.length;
    const head: ToolItem[] = [{ id: "deselect", label: "Deselect All", icon: "deselect", shortcut: "Esc", sub: mixed ? `${all.length} items` : `${sel.length} ${label(sel[0], sel.length)}`, run: () => this.app.setSelection([]) }];
    // A freeform body (or a face/edge/point of one): open its cage, picking the spot that was tapped.
    const first = sel[0];
    const ffBody = "body" in first ? first.body : "";
    const ff = ffBody ? this.freeformOf(ffBody) : undefined;
    // Editing a copy: it becomes its own freeform first (unless it is linked).
    const own = () => this.ownFreeform(ffBody) ?? ff!;
    if (ff?.type === "freeform") head.push({ id: "editFreeform", label: "Edit Freeform", icon: "editFreeform", shortcut: "F2", run: () => this.editFreeform(own(), ffBody, this.app.selection) });
    // Border edges of open freeforms (one surface or two): connect them with new faces.
    const edgeSel = sel.filter((x): x is Extract<Sel, { kind: "edge" }> => x.kind === "edge");
    if (edgeSel.length >= 2 && edgeSel.length === sel.length) {
      const bodies = [...new Set(edgeSel.map((x) => x.body))];
      const open = bodies.every((b) => {
        const f = this.freeformOf(b);
        return !!f && !isClosed(f.cage);
      });
      if (open && bodies.length <= 2) head.push({ id: "connect", label: "Connect", icon: "connect", sub: bodies.length === 2 ? "Join the two surfaces" : "New faces between the edges", run: () => this.connectEdges(edgeSel) });
    }
    // An open freeform (faces deleted, or a surface): close a hole, or give it a thickness.
    if (ff?.type === "freeform" && !isClosed(ff.cage)) {
      if (first.kind === "edge") {
        const at = sel.flatMap((x) => (x.kind === "edge" ? [this.app.view.body(x.body)?.edges[x.edge]?.mid].filter((p): p is Vec3 => !!p) : []));
        head.push({
          id: "fillHole",
          label: "Fill hole",
          icon: "fill",
          run: () => {
            const tool = new FreeformTool(this.app, { feature: own() });
            this.app.setTool(tool);
            if (!tool.fillHoleAt(at)) this.app.ui.toast("No hole there to fill");
            else this.app.ui.toast("Hole filled - Done keeps it");
          },
        });
      }
      head.push({ id: "thicken", label: "Thickness…", icon: "shell", run: () => this.app.setTool(new FreeformTool(this.app, { feature: own() })) });
    }
    // A face, edge or point of a freeform left as an open surface: its shape comes from the cage - fillet, chamfer,
    // offset face... don't apply. (A finished freeform solid has every tool a body has: it was held to these few.)
    if (ff?.type === "freeform" && this.sheetFreeform(ffBody) && (first.kind === "face" || first.kind === "edge" || first.kind === "vertex")) {
      const bodies = bodiesOf(sel);
      const app = this.app;
      return [
        ...head,
        { id: "moveBody", label: "Move/Rotate Body", icon: "move", run: () => app.setTool(new TransformOp(app, "move", bodies)) },
        { id: "mirror", label: "Mirror", icon: "mirror", run: () => app.setTool(new TransformOp(app, "mirror", bodies)) },
        { id: "patl", label: "Pattern – Linear", icon: "patternLinear", run: () => app.setTool(new TransformOp(app, "linear", bodies)) },
        { id: "patc", label: "Pattern – Circular", icon: "patternCircular", run: () => app.setTool(new TransformOp(app, "circular", bodies)) },
        { id: "deleteBody", label: "Delete Body", icon: "trash", run: () => (app.store.add({ ...app.store.newIdentity("delete"), type: "delete", bodies }), app.setSelection([])) },
      ];
    }
    switch (sel[0].kind) {
      case "profile":
        return [...head, ...this.profileActions()];
      case "face":
        return [...head, ...this.faceActions()];
      case "edge":
        return [...head, ...this.edgeActions()];
      case "body":
        return [...head, ...this.bodyActions()];
      case "plane":
        return [...head, ...this.planeActions()];
      case "axis":
        return [...head, ...this.axisActions()];
      case "vertex": {
        const bodies = bodiesOf(sel);
        const s = sel[0] as Extract<Sel, { kind: "vertex" }>;
        const pivot = this.app.view.vertexOf(s.body, s.vertex);
        const at = sel.flatMap((x) => (x.kind === "vertex" && x.body === s.body ? [this.app.view.vertexOf(x.body, x.vertex)!].filter(Boolean) : []));
        // A freeform's points move in Edit Freeform (at the top of this list), not here.
        const isFreeform = this.sheetFreeform(s.body);
        return [
          ...head,
          ...(isFreeform ? [] : [{ id: "moveVertex", label: "Move Vertex", icon: "point" as const, shortcut: "M", active: true, disabled: !pivot, run: () => pivot && this.app.setTool(new MoveFaceOp(this.app, { vertex: { body: s.body, at: pivot } })) }]),
          // 3D Sketch from the corners picked: the line starts at one; three or more on one plane are the outline
          // through them at once (SketchTool.throughCorners).
          {
            id: "sketch3d",
            label: "3D Sketch",
            icon: "bodyDraw",
            beta: true,
            run: () => {
              const through = sel.flatMap((x) => {
                const p = x.kind === "vertex" ? this.app.view.vertexOf(x.body, x.vertex) : undefined;
                return x.kind === "vertex" && p ? [{ p, body: x.body }] : [];
              });
              this.app.setSelection([]);
              this.app.setTool(new SketchTool(this.app, { through }));
            },
          },
          { id: "move", label: "Move/Rotate Body", icon: "move", run: () => this.app.setTool(new TransformOp(this.app, "move", bodies, undefined, pivot)) },
          { id: "delete", label: "Delete Vertex", icon: "trash", shortcut: "Del", run: () => this.deleteGeom(s.body, { vertices: at }) },
        ];
      }
      case "image": {
        const img = this.app.store.find<ImageFeature>((sel[0] as Extract<Sel, { kind: "image" }>).id);
        if (!img) return head;
        return [
          ...head,
          { id: "move", label: "Move/Rotate", icon: "move", shortcut: "M", active: true, run: () => this.app.setTool(new ImageOp(this.app, img)) },
          { id: "scale", label: "Scale / Fade", icon: "scale", shortcut: "S", run: () => this.app.setTool(new ImageOp(this.app, img)) },
          { id: "delete", label: "Delete", icon: "trash", shortcut: "Del", run: () => (this.app.store.remove(img.id), this.app.setSelection([])) },
        ];
      }
      default:
        return head;
    }
  }

  private profileActions(): ToolItem[] {
    const app = this.app;
    const sel = this.picks;
    const src = sourcesOf(app, sel)[0] as Extract<ExtrudeSource, { kind: "profile" }> | undefined;
    const sketchId = (sel[0] as Extract<Sel, { kind: "profile" }>).sketch;
    const plane = app.sketchPlane(sketchId);
    // (A shape on a 3D Sketch's loop plane: its sketch is the 3D Sketch - opened, that one; and no copy or delete of
    // the plane's own, which is no sketch to copy.)
    const loop = isLoop(sketchId);
    const inSketch = (kind: string) => () => this.openSketch(loopParent(sketchId), kind);
    const frame = src ? sourceFrame(app, src) : null;
    const all: ToolItem[] = [
      { id: "sketch", label: "Sketch", icon: "sketch", run: inSketch("line") },
      { id: "move", label: "Move/Rotate", icon: "move", shortcut: "M", run: inSketch("move") },
      // The whole sketch to a parallel plane (or slid in its own), as a copy or moved.
      { id: "copySketch", label: "Copy to Plane", icon: "copy", sub: "Gimbal: parallel plane", run: () => frame && app.setTool(new SketchMoveOp(app, sketchId, frame.base, true)) },
      { id: "scale", label: "Scale Sketch", icon: "scale", run: inSketch("scale") },
      { id: "patl", label: "Pattern – Linear", icon: "patternLinear", run: inSketch("patternLinear") },
      { id: "patc", label: "Pattern – Circular", icon: "patternCircular", run: inSketch("patternCircular") },
      // Starts at the last distance used (the preview shows at once: Enter keeps it).
      { id: "extrude", label: "Extrude", icon: "extrude", shortcut: "E", active: true, pulse: app.firstShape(), run: () => src && app.setTool(new ExtrudeOp(app, src, undefined, "auto", { distance: 0 })) },
      { id: "axis", label: "Axis – Perp. to Face", icon: "axisFace", run: () => frame && app.setTool(new AxisOp(app, frame.base, frame.normal, undefined, "face")) },
      { id: "plane", label: "Plane – Offset", icon: "plane", run: () => plane && app.setTool(new PlaneOp(app, plane, undefined)) },
      { id: "text", label: "Text", icon: "text", run: inSketch("text") },
      // In the sketch: the shape turns about a point you tap (not a 3D axis).
      { id: "rotate", label: "Rotate About", icon: "rotateAxis", sub: "a point you tap", run: inSketch("rotate") },
      { id: "mirror", label: "Mirror", icon: "mirror", run: inSketch("mirror") },
      { id: "loft", label: "Loft", icon: "loft", run: () => app.setTool(new LoftOp(app, sourcesOf(app, sel).flatMap(splitRegions), sel)) },
      { id: "split", label: "Split Body", icon: "split", disabled: !app.view.bodyList.length || !plane, why: "Needs a body", run: () => this.splitWith(plane!) },
      { id: "revolve", label: "Revolve", icon: "revolve", shortcut: "R", run: () => src && app.setTool(new RevolveOp(app, src)) },
      { id: "sweep", label: "Sweep", icon: "sweep", shortcut: "W", run: () => src && app.setTool(new SweepOp(app, src)) },
      { id: "offset", label: "Offset Edge", icon: "offset", shortcut: "O", run: inSketch("offset") },
      // A new sketch on a plane or face picked next, the shapes drawn onto it.
      { id: "projs", label: "Project as Sketch", icon: "project", run: () => src && app.setTool(new ProjectSketchOp(app, src)) },
      // Drawn onto the body's faces seen from the sketch; wrapped round a round face.
      { id: "proje", label: "Project as Edge", icon: "projectEdge", beta: true, run: () => src && app.setTool(new ImprintOp(app, { source: src })) },
      { id: "wrap", label: "Wrap & Emboss", icon: "wrap", beta: true, run: () => src && app.setTool(new WrapOp(app, src)) },
      { id: "delete", label: "Delete", icon: "trash", shortcut: "Del", run: () => this.deleteProfiles() },
    ];
    return loop ? all.filter((it) => it.id !== "copySketch" && it.id !== "delete") : all;
  }

  private faceActions(): ToolItem[] {
    const app = this.app;
    const sel = this.picks;
    const s = sel[0] as Extract<Sel, { kind: "face" }>;
    const info = app.view.body(s.body)?.faces[s.face];
    const flat = !!info?.plane;
    const one = sel.length === 1;
    const src = sourcesOf(app, sel)[0];
    const faceRefs = sel.flatMap((x) => (x.kind === "face" ? [faceRefOf(app, x)!] : []));
    const needFlat = { disabled: !flat || !one, why: "Needs one flat face" };
    const allFlat = sel.every((x) => x.kind === "face" && x.body === s.body && !!app.view.body(x.body)?.faces[x.face]?.plane);
    const freeFaces = { disabled: !allFlat, why: one ? "Needs a flat face" : "Needs flat faces of one body" };
    const ref = faceRefOf(app, s);
    const bodies = bodiesOf(sel);
    // (One round wall of a hole picked: a pattern started here repeats the hole. So does its flat bottom, or the
    // step of a counterbore - any face a Hole step made: a shallow recess has a wall too thin to tap, and a
    // pattern started from its bottom made copies of the whole body.)
    const holeRef = ((): NonNullable<typeof ref> | undefined => {
      if (!one || !info || !ref) return undefined;
      if (info.round?.hole) return ref;
      const made = info.step ? app.store.features.find((f) => f.id === info.step) : undefined;
      if (made?.type !== "hole") return undefined;
      const wall = app.view.body(s.body)?.faces.findIndex((g) => g.step === info.step && !!g.round?.hole) ?? -1;
      return wall >= 0 ? (faceRefOf(app, { body: s.body, face: wall }) ?? undefined) : undefined;
    })();
    // Faces a later step made on the body (a boss, a pocket, a rib - not the step that made the body itself): a
    // feature. Mirror and the patterns repeat it in its body, with every step built on it (featureFamily).
    const feature = ((): string[] | undefined => {
      const mesh = app.view.body(s.body);
      const made = [...new Set(sel.flatMap((x) => (x.kind === "face" && x.body === s.body ? [mesh?.faces[x.face]?.step] : [])))];
      if (!made.length || made.some((id) => !id || id === s.body || s.body.startsWith(`${id}:`))) return undefined;
      const family = featureFamily(app.store.features, made as string[]);
      return family.length ? family : undefined;
    })();
    // A round face: its axis (from its mesh).
    const axis = info?.round && one ? roundAxis(app, s.body, s.face) : null;
    // Faces to move as one piece: several of one body, or one round face (a hole's wall, a pin).
    const group = (() => {
      const fs = sel.filter((x): x is Extract<Sel, { kind: "face" }> => x.kind === "face");
      if (fs.length !== sel.length || fs.some((x) => x.body !== s.body) || (one && (flat || !wallDir(app, s.body, s.face)))) return null;
      return faceGroup(app, fs);
    })();
    // A face a Freeform Face step made: that step opens again to reshape it.
    const shaped = info?.step ? app.store.find(info.step) : undefined;
    const editFree: ToolItem[] = shaped?.type === "faceFreeform" && one ? [{ id: "editFreeform", label: "Edit Freeform", icon: "editFreeform", active: true, beta: true, run: () => {
      // (A new Edit Freeform step in History, from the shape as its edits have left it.)
      const t = faceFreeformTool(app, null, editedStep<FaceFreeformFeature>(app.store.features, shaped.id));
      if (t) app.setTool(t);
    } }] : [];
    // What only a flat face can take (a sketch, an extrude, a plane on it) isn't
    // offered for a round or curved one at all, the way the body's tools aren't
    // offered for an edge: only what the face can do is listed.
    const flatOnly = new Set(["sketch", "move", "scale", "offsetFromEdge", "extrude", "plane", "loft", "faceFreeform", "split", "revolve", "sweep", "replace", "projs"]);
    return [
      ...editFree,
      { id: "sketch", label: "Sketch", icon: "sketch", shortcut: "S", ...needFlat, run: () => this.sketchOnFace() },
      // One flat face: moves just it; the rest of the body stretches to follow. Several faces of one body (a pocket's
      // walls and floor, a boss's sides and top), or a hole's round wall: moved as one piece, the old place closed up.
      group
        ? { id: "move", label: "Move/Rotate Faces", icon: "moveFace", shortcut: "M", run: () => app.setTool(new MoveFaceOp(app, group)) }
        : { id: "move", label: "Move/Rotate Face", icon: "moveFace", shortcut: "M", ...needFlat, run: () => ref && info?.plane && app.setTool(new MoveFaceOp(app, { face: ref, plane: info.plane })) },
      // Scales just this face, within its plane; the sides tilt to follow.
      { id: "scale", label: "Scale Face", icon: "scale", ...needFlat, run: () => ref && info?.plane && app.setTool(new ScaleFaceOp(app, ref, info.plane)) },
      { id: "hole", label: "Hole", icon: "hole", ...needFlat, run: () => app.startHole() },
      { id: "lip", label: "Lip", icon: "lip", row: "Enclosure", ...freeFaces, run: () => app.startLip() },
      { id: "boss", label: "Boss", icon: "boss", row: "Enclosure", ...needFlat, run: () => app.startBoss() },
      { id: "snap", label: "Snap Fit", icon: "snap", row: "Enclosure", ...needFlat, run: () => app.startSnap() },
      { id: "thread", label: "Thread", icon: "thread", disabled: !one || !info?.round, why: "Needs one round face (a shank or a hole)", run: () => app.startThread() },
      // Two faces, one on each of two bodies: the joint between the two (Assemblies opens with it made).
      (() => {
        const fs = this.picks.filter((p): p is Extract<Sel, { kind: "face" }> => p.kind === "face");
        const pair = this.picks.length === 2 && fs.length === 2 && fs[0].body !== fs[1].body;
        return { id: "joint", label: "Joint", icon: "assembly", disabled: !pair, why: "Needs a face on each of two parts", run: () => pair && app.setTool(new AssemblyTool(app, { a: fs[0], b: fs[1] })) } as ToolItem;
      })(),
      { id: "offsetFace", label: "Offset Face", icon: "offsetFace", shortcut: "E", active: !editFree.length, disabled: !one || !offsettable(info?.type), why: "Needs one flat or round face, or the side of a shape pulled straight", run: () => src && app.setTool(new ExtrudeOp(app, src)) },
      // A line on this face, parallel to an edge (tapped next): Offset Edge started from the face.
      { id: "offsetFromEdge", label: "Offset from Edge", icon: "offsetFromEdge", ...needFlat, run: () => app.setTool(new OffsetEdgeOp(app, undefined, { body: s.body, face: s.face })) },
      { id: "fillet", label: "Fillet", icon: "fillet", shortcut: "F", run: () => this.edgesOfFaces("fillet") },
      { id: "chamfer", label: "Chamfer", icon: "chamfer", run: () => this.edgesOfFaces("chamfer") },
      { id: "extrude", label: "Extrude", icon: "extrude", ...needFlat, run: () => src && app.setTool(new ExtrudeOp(app, src, undefined, "new")) },
      // (The open faces of the first face's body: a face of another body picked too was taken as a face gone.)
      { id: "shell", label: "Shell", icon: "shell", run: () => app.setTool(new ShellOp(app, s.body, faceRefs.filter((r) => r.body === s.body))) },
      { id: "thick", label: "Thicken", icon: "thicken", run: () => app.setTool(new ThickenOp(app, s.body, faceRefs.filter((r) => r.body === s.body))) },
      axis
        ? { id: "axis", label: "Axis – Cylinder", icon: "axisRound", run: () => app.setTool(new AxisOp(app, axis.origin, axis.dir, undefined, "round")) }
        : { id: "axis", label: "Axis – Perp. to Face", icon: "axisFace", run: () => info && app.setTool(new AxisOp(app, info.center, info.normal, undefined, "face")) },
      { id: "plane", label: "Plane – Offset", icon: "plane", ...needFlat, run: () => info?.plane && app.setTool(new PlaneOp(app, info.plane, faceRefOf(app, s)!)) },
      { id: "loft", label: "Loft", icon: "loft", ...needFlat, run: () => app.setTool(new LoftOp(app, sourcesOf(app, sel).flatMap(splitRegions), sel)) },
      // The face made smooth: a grid of points over it to pull out or push in; its edges stay put.
      // (Several flat faces of one body, side by side: one smooth surface over them all, no edge where they met.)
      { id: "faceFreeform", label: "Freeform Face", icon: "faceFreeform", beta: true, ...freeFaces, run: () => { const t = faceFreeformTool(app, sel as Extract<Sel, { kind: "face" }>[]); if (t) app.setTool(t); } },
      // A smooth freeform bridge between two faces (the second tapped next when one is picked).
      { id: "connect", label: "Connect", icon: "connect", beta: true, disabled: sel.length > 2, why: "Needs two faces", run: () => app.setTool(new ConnectOp(app, sel)) },
      { id: "split", label: "Split Body", icon: "split", disabled: !flat || app.view.bodyList.length < 2, why: "Needs another body to split", run: () => this.splitWith(info!.plane!, s.body) },
      { id: "revolve", label: "Revolve", icon: "revolve", ...needFlat, run: () => src && app.setTool(new RevolveOp(app, src)) },
      { id: "sweep", label: "Sweep", icon: "sweep", ...needFlat, run: () => src && app.setTool(new SweepOp(app, src)) },
      // The face's body moved, copied round or mirrored, without picking the body first.
      // (A hole's round wall: the pattern repeats the hole in its body - it copied the whole body, and there was no
      // way to repeat a hole.)
      { id: "patl", label: "Pattern – Linear", icon: "patternLinear", ...(holeRef ? { sub: "repeats this hole" } : feature ? { sub: "repeats this feature" } : {}), run: () => app.setTool(new TransformOp(app, "linear", holeRef || feature ? [s.body] : bodies, undefined, undefined, false, holeRef, holeRef ? info?.round?.r : feature && info ? Math.sqrt(info.area) / 2 : undefined, holeRef ? undefined : feature)) },
      { id: "patc", label: "Pattern – Circular", icon: "patternCircular", ...(holeRef ? { sub: "repeats this hole" } : feature ? { sub: "repeats this feature" } : {}), run: () => app.setTool(new TransformOp(app, "circular", holeRef || feature ? [s.body] : bodies, undefined, undefined, false, holeRef, undefined, holeRef ? undefined : feature)) },
      { id: "translate", label: "Translate", icon: "translate", shortcut: "N", run: () => app.setTool(new TransformOp(app, "translate", bodies)) },
      { id: "rotate", label: "Rotate Around Axis", icon: "rotateAxis", run: () => app.setTool(new TransformOp(app, "rotate", bodies)) },
      // (Faces of a feature - a boss, a pocket, a rib: the feature is mirrored in its body, with all that was built on it.)
      { id: "mirror", label: "Mirror", icon: "mirror", ...(feature ? { sub: "mirrors this feature" } : {}), run: () => app.setTool(new TransformOp(app, "mirror", feature ? [s.body] : bodies, undefined, undefined, false, undefined, undefined, feature)) },
      { id: "replace", label: "Replace Face", icon: "replaceFace", ...needFlat, run: () => ref && app.setTool(new ReplaceFaceOp(app, ref)) },
      { id: "projs", label: "Project as Sketch", icon: "project", ...needFlat, run: () => this.projectFace("select") },
      // The neighbours extend to close the gap (fillets, chamfers, holes).
      { id: "delete", label: one ? "Delete Face" : "Delete Faces", icon: "trash", shortcut: "Del", run: () => this.deleteGeom(s.body, { faces: faceRefs.filter((f) => f.body === s.body) }) },
    ].filter((t) => flat || !flatOnly.has(t.id) || (t.id === "move" && group)) as ToolItem[];
  }

  private edgeActions(): ToolItem[] {
    const app = this.app;
    const sel = this.picks;
    const s = sel[0] as Extract<Sel, { kind: "edge" }>;
    const info = app.view.body(s.body)?.edges[s.edge];
    const bodies = bodiesOf(sel);
    const straight = info?.type === "LINE";
    // The edges as picked now: Fillet starts at once (its preview takes the body's place in the
    // view) and its list stays open - the selection's edge numbers then point at the preview's
    // edges, and "Drag / type" picked two other edges (rounding the valve's creases failed).
    const picked = this.edgeRefs();
    // What can be rounded: not a round face's seam (no corner there - the step said an edge it was built on is gone).
    const seam = (x: Sel) => x.kind === "edge" && !!app.view.body(x.body)?.edges[x.edge]?.seam;
    const roundable = this.app.selection.flatMap((x) => (x.kind === "edge" && !seam(x) ? [edgeRefOf(app, x)!].filter(Boolean) : []));
    const seams = !roundable.length ? { disabled: true, why: "Needs an edge with a corner: a seam is where a round face starts and ends" } : {};
    // (The edge picked last first: the tool's dot and its size are at that one.)
    const refs = () => {
      const all = roundable.map((r) => ({ ...r }));
      return all.length > 1 ? [all[all.length - 1], ...all.slice(0, -1)] : all;
    };
    const ref = picked[0];
    // With variables defined, Fillet/Chamfer open a list: a free size, or one of the variables.
    const vars = app.store.doc.variables ?? [];
    const sized = (kind: "fillet" | "chamfer"): Partial<ToolItem> =>
      vars.length
        ? {
            sub: "Pick a size",
            children: [
              { id: `${kind}-free`, label: "Drag / type", icon: kind, run: () => app.setTool(new EdgeOp(app, kind, refs())) },
              ...vars.map((v) => ({ id: `${kind}-var-${v.name}`, label: `${v.name} = ${v.expr}`, icon: "variable" as const, run: () => app.setTool(new EdgeOp(app, kind, refs(), undefined, v.name)) })),
            ],
          }
        : {};
    return [
      { id: "fillet", label: "Fillet", icon: "fillet", shortcut: "F", active: true, run: () => app.setTool(new EdgeOp(app, "fillet", refs())), ...sized("fillet"), ...seams },
      { id: "chamfer", label: "Chamfer", icon: "chamfer", shortcut: "C", run: () => app.setTool(new EdgeOp(app, "chamfer", refs())), ...sized("chamfer"), ...seams },
      // A line on a face, parallel to this edge (the face is tapped next).
      // (Round too: the same curve beside it.)
      { id: "offsetEdge", label: "Offset Edge", icon: "offsetEdge", disabled: sel.length !== 1 || !!info?.seam, why: "Needs one edge", run: () => app.setTool(new OffsetEdgeOp(app, s)) },
      // Moves just this edge: the faces on it tilt to follow.
      { id: "move", label: "Move/Rotate Edge", icon: "moveEdge", shortcut: "M", disabled: !straight || sel.length !== 1, why: "Needs one straight edge", run: () => ref && app.setTool(new MoveFaceOp(app, { edge: ref })) },
      // Longer or shorter about its middle: the faces at its ends turn to follow.
      { id: "scaleEdge", label: "Scale Edge", icon: "scale", disabled: !straight || sel.length !== 1, why: "Needs one straight edge", run: () => ref && app.setTool(new ScaleEdgeOp(app, ref)) },
      { id: "moveBody", label: "Move/Rotate Body", icon: "move", run: () => app.setTool(new TransformOp(app, "move", bodies)) },
      // A round edge (a hole's rim, a shank's end): thread the round face it bounds - in a small hole the rim is what a finger hits.
      ...(info?.type === "CIRCLE" && sel.length === 1 ? [{ id: "thread", label: "Thread", icon: "thread" as const, run: () => app.startThread() }] : []),
      // Along a straight edge; through the centre of a round one (a rim, a hole).
      {
        id: "axis",
        label: info?.type === "CIRCLE" ? "Axis – Through Centre" : "Axis – Along Edge",
        icon: info?.type === "CIRCLE" ? "axisRound" : "axisEdge",
        disabled: !straight && info?.type !== "CIRCLE",
        why: "Needs a straight or round edge",
        run: () => {
          if (!info) return;
          const ax = info.type === "CIRCLE" ? circleAxis(info.start, info.mid, info.end, info.dir) : { origin: info.start, dir: info.dir };
          if (ax) app.setTool(new AxisOp(app, ax.origin, ax.dir, undefined, info.type === "CIRCLE" ? "round" : "edge"));
        },
      },
      { id: "planePerp", label: "Plane – Perp. to Edge", icon: "plane", run: () => info && app.setTool(new PlaneOp(app, { origin: info.mid, normal: info.dir, xDir: perpTo(info.dir) }, undefined, undefined, { at: info.mid, size: info.length })) },
      { id: "translate", label: "Translate", icon: "translate", shortcut: "N", run: () => app.setTool(new TransformOp(app, "translate", bodies)) },
      { id: "rotate", label: "Rotate Around Axis", icon: "rotateAxis", run: () => app.setTool(new TransformOp(app, "rotate", bodies)) },
      // Through a straight edge, turned about it from a face by an angle.
      { id: "planeEdge", label: "Plane – Through Edge", icon: "planeAngle", disabled: !straight || sel.length !== 1, why: "Needs one straight edge", run: () => info && app.setTool(new EdgeAnglePlaneOp(app, { body: s.body, edge: s.edge, point: info.mid })) },
      // The edges drawn onto a face picked next (split along them).
      { id: "proje", label: "Project as Edge", icon: "projectEdge", beta: true, run: () => app.setTool(new ImprintOp(app, { edges: refs() })) },
      // The edges in a new sketch, on the plane they lie on.
      { id: "projs", label: "Project as Sketch", icon: "project", run: () => this.projectEdges() },
      { id: "delete", label: "Delete Edge", icon: "trash", shortcut: "Del", run: () => this.deleteGeom(s.body, { edges: this.edgeRefs().filter((e) => e.body === s.body) }) },
    ];
  }

  private bodyActions(): ToolItem[] {
    const app = this.app;
    const bodies = bodiesOf(this.picks);
    const multi = bodies.length >= 2;
    // An open surface (it has open edges: a sheet, not a solid).
    const openSurface = bodies.length === 1 && !!app.view.bodyList.find((b) => b.id === bodies[0])?.openEdges?.length;
    const freeformSheet = openSurface && app.store.features.some((x) => x.id === bodies[0] && x.type === "freeform");
    const boolean = (op: "union" | "subtract" | "intersect") => () => {
      const f = { ...app.store.newIdentity("boolean", cap(op)), type: "boolean" as const, op, target: bodies[0], tools: bodies.slice(1) };
      // Tried first: one that can't be done (e.g. Union of bodies that don't touch) says why and isn't added.
      void app.preview([...app.store.features, f]).then((r) => {
        const err = r?.errors.find((e) => e.featureId === f.id);
        if (err) {
          app.ui.toast(err.message);
          void app.preview([...app.store.features]);
          return;
        }
        app.store.add(f);
        app.setSelection([{ kind: "body", body: bodies[0] }]);
      });
    };
    // A body of a pattern picked: the rest of it in one tap (eight vents to
    // subtract were eight double-taps on small targets).
    const chosen = new Set(bodies);
    const ids = app.view.bodyList.map((b) => b.id);
    const pattern = app.store.features
      .flatMap((f) => (f.type === "transform" && (f.op.kind === "linear" || f.op.kind === "circular") && !f.suppressed ? f.bodies.map((b) => [b, ...ids.filter((id) => id.startsWith(`${f.id}:${b}:`))]) : []))
      .find((g) => g.length > 1 && g.some((id) => chosen.has(id)) && !g.every((id) => chosen.has(id)));
    return [
      ...(pattern
        ? [{ id: "wholePattern", label: "Whole Pattern", icon: "patternCircular" as const, sub: `${pattern.length} bodies`, run: () => app.setSelection([...app.selection, ...pattern.filter((id) => !chosen.has(id)).map((body) => ({ kind: "body" as const, body }))]) }]
        : []),
      { id: "move", label: "Move/Rotate", icon: "move", shortcut: "M", active: true, run: () => app.setTool(new TransformOp(app, "move", bodies)) },
      {
        id: "scale",
        label: "Scale",
        icon: "scale",
        // Starts the way used last; its three ways are a choice on the tool's own line (ops.ts scaleWays), not a
        // list to open here first - that was a tap more for the same thing.
        sub: { uniform: "Uniform", xyz: "X / Y / Z", ref: "By reference" }[scaleWay.kind],
        run: () => app.setTool(scaleWay.kind === "ref" ? new ScaleRefOp(app, bodies) : new ScaleOp(app, scaleWay.kind === "xyz", bodies)),
      },
      { id: "translate", label: "Translate", icon: "translate", shortcut: "N", run: () => app.setTool(new TransformOp(app, "translate", bodies)) },
      { id: "patl", label: "Pattern – Linear", icon: "patternLinear", run: () => app.setTool(new TransformOp(app, "linear", bodies)) },
      { id: "patc", label: "Pattern – Circular", icon: "patternCircular", run: () => app.setTool(new TransformOp(app, "circular", bodies)) },
      { id: "rotate", label: "Rotate Around Axis", icon: "rotateAxis", run: () => app.setTool(new TransformOp(app, "rotate", bodies)) },
      { id: "mirror", label: "Mirror", icon: "mirror", run: () => app.setTool(new TransformOp(app, "mirror", bodies)) },
      { id: "union", label: "Union", icon: "union", shortcut: "U", disabled: !multi, why: "Select 2+ bodies", run: boolean("union") },
      // Subtract / Intersect open their tool with the bodies picked (+ the first, − the rest): Keep options there.
      { id: "subtract", label: "Subtract", icon: "subtract", disabled: !multi, why: "Select 2+ bodies (first is kept)", run: () => app.setTool(new BooleanOp(app, "subtract", bodies[0], bodies.slice(1))) },
      { id: "intersect", label: "Intersect", icon: "intersect", disabled: !multi, why: "Select 2+ bodies", run: () => app.setTool(new BooleanOp(app, "intersect", bodies[0], bodies.slice(1))) },
      { id: "split", label: "Split Body", icon: "split", run: () => app.setTool(new SplitOp(app, bodies[0])) },
      // An open surface (a freeform sheet): filled down to a plane to make it a solid.
      ...(openSurface ? [{ id: "fillToPlane", label: "Fill to Plane", icon: "fill" as const, run: () => app.setTool(new FillToPlaneOp(app, bodies[0])) }] : []),
      // ... or given a thickness. (A freeform sheet has its own, in Edit Freeform.)
      ...(openSurface && !freeformSheet ? [{ id: "thick", label: "Thicken", icon: "thicken" as const, run: () => app.setTool(new ThickenOp(app, bodies[0], [])) }] : []),
      { id: "shell", label: "Shell", icon: "shell", run: () => app.setTool(new ShellOp(app, bodies[0], [])) },
      // A mesh put in before meshes were given faces: the same now, by asking. (What was built on its triangles
      // may have to be picked again: said.)
      ...(() => {
        const mesh = bodies.length === 1 ? app.store.doc.features.find((f) => f.id === bodies[0] && f.type === "import" && f.format === "stl" && !f.round) : undefined;
        if (!mesh) return [];
        return [
          {
            id: "meshFaces",
            label: "Make Faces",
            icon: "check" as const,
            sub: "flat and round faces from the mesh",
            run: () => {
              const before = app.view.body(mesh.id)?.faces.length ?? -1;
              app.store.update(mesh.id, { round: true } as Partial<Feature>);
              app.ui.toast("Making the mesh's flat faces whole and its round parts round. A step built on its old triangles may ask for its face again.");
              sayRounds(app, mesh.id, "fileName" in mesh ? mesh.fileName : mesh.name, before);
            },
          },
        ];
      })(),
      // Every edge of the body rounded or bevelled (each can be taken off in the list after).
      { id: "fillet", label: "Fillet", icon: "fillet", shortcut: "F", run: () => this.edgesOfBodies("fillet", bodies) },
      { id: "chamfer", label: "Chamfer", icon: "chamfer", run: () => this.edgesOfBodies("chamfer", bodies) },
      // The body on a drawing sheet: views, dimensions, sections.
      { id: "drawing", label: "Create Drawing", icon: "drawing", run: () => void openDrawing(app) },
      {
        id: "color",
        label: "Color",
        icon: "color",
        sub: BODY_COLORS.find((c) => c.hex === bodyColor((app.store.doc.colors ?? {})[bodies[0]]))?.name ?? ((app.store.doc.colors ?? {})[bodies[0]] ? "Custom" : "Grey"),
        children: [...BODY_COLORS.map((c, i): ToolItem => ({
          id: `color-${i}`,
          label: c.name,
          icon: "color",
          swatch: c.hex,
          active: bodyColor((app.store.doc.colors ?? {})[bodies[0]]) === c.hex,
          // (Tapped again while lit: back to the grey every body has to start with.)
          run: () =>
            app.store.commit((d) => {
              const colors = { ...(d.colors ?? {}) };
              const off = bodies.every((b) => bodyColor(colors[b]) === c.hex);
              for (const b of bodies) if (off) delete colors[b];
              else colors[b] = c.hex;
              d.colors = colors;
            }),
        })),
        // Any colour (a dark lamp base, a brass shade): the seven soft ones
        // couldn't give what a model made by code had.
        ((): ToolItem => {
          const now = bodyColor((app.store.doc.colors ?? {})[bodies[0]]);
          const custom = !!now && !BODY_COLORS.some((c) => c.hex === now);
          return {
            id: "color-custom",
            label: "Custom…",
            icon: "color" as const,
            ...(custom ? { swatch: now } : {}),
            active: custom,
            run: async () => {
              const before = app.store.doc.colors;
              const write = (hex: string) => (d: { colors?: Record<string, string> }) => {
                const colors = { ...(d.colors ?? {}) };
                for (const b of bodies) colors[b] = hex;
                d.colors = colors;
              };
              // One undo step for the whole pick: live while choosing, kept on Done.
              const hex = await pickColor("Custom colour", now ?? DEFAULT_BODY_COLOR, (h) => app.store.transient(write(h)));
              if (hex) app.store.commit(write(hex));
              else app.store.commit((d) => (d.colors = before));
            },
          };
        })(),
        ],
      },
      // BIM: what it is made of (its colour, mass and technical data come with it).
      { id: "material", label: "Material", icon: "bim", sub: materialOf(app.store.doc, bodies[0])?.name ?? "None", run: () => app.setTool(new BimTool(app)) },
      {
        // Next to Color: Fade, how see-through the body is.
        id: "opacity",
        label: "Fade",
        inOrder: true,
        icon: "color",
        sub: BODY_OPACITY.find((o) => o.value === ((app.store.doc.opacity ?? {})[bodies[0]] ?? 1))?.name ?? seeThrough((app.store.doc.opacity ?? {})[bodies[0]] ?? 1),
        children: [...BODY_OPACITY.map((o, i): ToolItem => ({
          id: `opacity-${i}`,
          label: o.name,
          icon: "color",
          active: ((app.store.doc.opacity ?? {})[bodies[0]] ?? 1) === o.value,
          run: () =>
            app.store.commit((d) => {
              const op = { ...(d.opacity ?? {}) };
              for (const b of bodies) if (o.value >= 1) delete op[b];
              else op[b] = o.value;
              d.opacity = op;
            }),
        })),
        // Any amount: typed in, as how see-through (40 = 40%).
        ((): ToolItem => {
          const now = (app.store.doc.opacity ?? {})[bodies[0]] ?? 1;
          const custom = !BODY_OPACITY.some((o) => o.value === now);
          const put = (pct: number) =>
            app.store.commit((d) => {
              const v = Math.round(Math.min(95, Math.max(0, pct)));
              const op = { ...(d.opacity ?? {}) };
              for (const b of bodies) if (v <= 0) delete op[b];
              else op[b] = (100 - v) / 100;
              d.opacity = op;
            });
          const typed = String(Math.round((1 - now) * 100));
          return {
            id: "opacity-custom",
            label: "Custom…",
            icon: "numpad",
            ...(custom ? { sub: seeThrough(now) } : {}),
            active: custom,
            value: { now: typed, put, int: true, min: 0, max: 95 },
            run: async () => {
              const r = await app.ui.dialog("Custom fade", [{ key: "pct", label: "Fade (%)", value: typed }]);
              const v = r ? parseFloat(r.pct) : NaN;
              if (Number.isFinite(v)) put(v);
            },
          };
        })(),
        ],
      },
      { id: "delete", label: "Delete", icon: "trash", shortcut: "Del", run: () => this.deleteBodies(bodies) },
    ];
  }

  private planeActions(): ToolItem[] {
    const app = this.app;
    const s = this.picks[0] as Extract<Sel, { kind: "plane" }>;
    const plane = app.view.planeOf(s.id);
    const isFeature = !!app.store.find(s.id);
    return [
      { id: "sketch", label: "Sketch", icon: "sketch", shortcut: "S", run: () => plane && (app.setSelection([]), app.setTool(new SketchTool(app, { plane, onPlane: isFeature ? s.id : undefined }))) },
      { id: "plane", label: "Plane – Offset", icon: "plane", run: () => plane && app.setTool(new PlaneOp(app, plane, undefined)) },
      { id: "split", label: "Split Body", icon: "split", disabled: !app.view.bodyList.length, why: "Needs a body", run: () => plane && this.splitWith(plane) },
      { id: "delete", label: "Delete", icon: "trash", shortcut: "Del", disabled: !isFeature, why: "Origin planes can't be deleted", run: () => (app.store.remove(s.id), app.setSelection([])) },
    ];
  }

  private axisActions(): ToolItem[] {
    const app = this.app;
    const s = this.picks[0] as Extract<Sel, { kind: "axis" }>;
    return [{ id: "delete", label: "Delete", icon: "trash", shortcut: "Del", run: () => (app.store.remove(s.id), app.setSelection([])) }];
  }

  // ------------------------------------------------------------- helpers

  private showHandle(frame: { base: Vec3; normal: Vec3 }, shape: "arrow" | "dot", action: () => Tool): void {
    this.handle = new Handle(this.app.view, shape);
    this.handle.set(frame.base, shape === "arrow" ? frame.normal : undefined);
    this.handleAction = action;
  }

  /**
   * Whatever is picked - a face, edge or point of a body (several of a kind:
   * beside the last), a body, a sketch's shape, a plane, an axis, an image -
   * its next tools as buttons beside it (QuickActions).
   */
  private showQuick(items: ToolItem[]): void {
    const sel = this.picks;
    // (Switched off in Settings: none - nor is where they would stand worked out.)
    if (!sel.length || this.pending || !settings.value.quickButtons) return;
    const view = this.app.view;
    const s = sel[sel.length - 1];
    const show = (kind: QuickKind, at: Vec3 | undefined, place?: QuickPlace) => {
      if (at) this.quick = QuickActions.show(view, kind, items, at, place, true);
      this.quick?.hold(this.dim);
    };
    if (s.kind === "face") {
      const f = view.body(s.body)?.faces[s.face];
      if (f) show("face", f.center, f.plane ? { facing: f.normal } : {});
    } else if (s.kind === "edge") show("edge", view.body(s.body)?.edges[s.edge]?.mid);
    else if (s.kind === "vertex") show("vertex", view.vertexOf(s.body, s.vertex), { gap: 110 });
    else if (s.kind === "body") show("body", centerOf(this.app, bodiesOf(sel)), { gap: 120 });
    else if (s.kind === "profile") {
      const src = sourcesOf(this.app, [s])[0];
      const fr = src && sourceFrame(this.app, src);
      if (fr) show("profile", fr.base, { facing: fr.normal, hideBack: false });
    } else if (s.kind === "plane") {
      const pl = view.planeOf(s.id);
      show("plane", view.planeShownAt(s.id) ?? pl?.origin, { gap: 110 });
    } else if (s.kind === "axis") show("axis", view.axisOf(s.id)?.plane.origin, { gap: 40 });
    else if (s.kind === "image") show("image", this.app.store.find<ImageFeature>(s.id)?.plane.origin, { gap: 110 });
  }

  private clearHandle(): void {
    this.quick?.dispose();
    this.quick = null;
    this.handle?.dispose();
    this.handle = null;
    this.handleAction = null;
    this.gimbal?.dispose();
    this.gimbal = null;
    this.copyToggle?.dispose();
    this.copyToggle = null;
    this.dim?.dispose();
    this.dim = null;
  }

  /**
   * A selected flat face shows its thickness to the opposite face (Total);
   * typing a value or switching to Offset starts Offset Face right away.
   */
  private showFaceDimension(s: Extract<Sel, { kind: "face" }>, src: ExtrudeSource): void {
    const f = this.app.view.body(s.body)!.faces[s.face];
    const opp = oppositeFace(this.app, s.body, s.face);
    if (!opp) return;
    const start = (measure: "total" | "offset", distance: number, typed?: string) =>
      this.app.setTool(new ExtrudeOp(this.app, src, undefined, "auto", { measure, distance, typed }));
    // Beside the face, up with the quick buttons (they keep off it) - but a double-click for the body goes through it
    // to the body for a moment, should it have come up under the pointer.
    {
      this.dim = new DimWidget(this.app.view, {
        tapsAfter: 400,
        value: opp.distance,
        // Past the tip of the extrude arrow, which starts at the face.
        boxAt: "beyond",
        boxGap: 96,
        dir: f.normal,
        modes: [{ id: "total", label: "Total" }, { id: "offset", label: "Offset" }],
        mode: "total",
        onMode: (m) => start(m as "total" | "offset", 0),
        onInput: (v) => start("total", v - opp.distance, this.dim?.text),
        onPin: () => this.app.addPin({ text: fmtLen(opp.distance), a: opp.point, b: f.center, at: scale(add(opp.point, f.center), 0.5) }),
        // ƒx: the thickness becomes a variable (and follows it when it changes).
        variables: this.app.store.doc.variables.map((v) => v.name),
        onVariable: (name) => {
          const v = evaluate(name, "length");
          if (v === null) return;
          const offset = Math.round((v - opp.distance) * 1e9) / 1e9;
          this.app.setTool(new ExtrudeOp(this.app, src, undefined, "auto", { measure: "total", distance: offset, expr: `${name} - ${Math.round(opp.distance * 1e6) / 1e6}mm` }));
        },
      });
      this.dim.set(opp.point, f.center);
      this.quick?.hold(this.dim);
    }
  }

  /**
   * Two faces: their distance as a dimension with a pin. Parallel flat faces:
   * the gap between them; otherwise centre to centre.
   */
  private showFacesDistance(a: Extract<Sel, { kind: "face" }>, b: Extract<Sel, { kind: "face" }>): void {
    const fa = this.app.view.body(a.body)?.faces[a.face];
    const fb = this.app.view.body(b.body)?.faces[b.face];
    if (!fa || !fb) return;
    const n = fa.normal;
    const parallel = !!fa.plane && !!fb.plane && Math.abs(dot(n, fb.normal)) > 0.9999;
    const p0 = fa.center;
    const p1 = parallel ? add(p0, scale(n, dot(sub(fb.center, p0), n))) : fb.center;
    const d = len(sub(p1, p0));
    this.dim = new DimWidget(this.app.view, {
      value: d,
      boxAt: "side",
      onPin: () => this.app.addPin({ text: fmtLen(d), a: p0, b: p1, at: scale(add(p0, p1), 0.5) }),
    });
    this.dim.set(p0, p1);
    this.quick?.hold(this.dim);
    this.app.ui.setHint(`${parallel ? "Distance between the faces" : "Centre to centre"}: ${fmtLen(d)}`);
  }

  private edgeRefs(): EdgeRef[] {
    return this.app.selection.flatMap((s) => (s.kind === "edge" ? [edgeRefOf(this.app, s)!].filter(Boolean) : []));
  }

  /** Fillet/chamfer every edge round the selected faces: on a flat one's plane, or a round one's rims. */
  private edgesOfFaces(kind: "fillet" | "chamfer"): void {
    const refs: EdgeRef[] = [];
    for (const s of this.picks) {
      if (s.kind !== "face") continue;
      const b = this.app.view.body(s.body);
      const f = b?.faces[s.face];
      if (!b || !f) continue;
      const ax = f.round ? roundAxis(this.app, s.body, s.face) : null;
      const r = f.round?.r ?? 0;
      const onFace = (p: Vec3) =>
        f.plane
          ? Math.abs((p[0] - f.center[0]) * f.normal[0] + (p[1] - f.center[1]) * f.normal[1] + (p[2] - f.center[2]) * f.normal[2]) < 1e-5
          : !!ax && Math.abs(len(cross(sub(p, ax.origin), ax.dir)) - r) < Math.max(1e-4, r * 1e-4);
      if (!f.plane && !ax) continue;
      // (Only the face's own edges: a second boss's top at the same height, on that plane too, was rounded with it.)
      const own = new Set(edgesOfFace(this.app, s.body, s.face));
      b.edges.forEach((e, i) => {
        if (own.size && !own.has(i)) return;
        // A round face's seam (a straight line along it) is no edge to round.
        if (ax && e.type === "LINE") return;
        if ([e.start, e.end, e.mid].every(onFace)) refs.push(edgeRefOf(this.app, { body: s.body, edge: i })!);
      });
    }
    if (!refs.length) return this.app.ui.toast("Select flat or round faces, or tap the edges directly");
    this.app.setTool(new EdgeOp(this.app, kind, refs));
  }

  /** Fillet/chamfer every edge of the bodies. */
  private edgesOfBodies(kind: "fillet" | "chamfer", bodies: string[]): void {
    // (Not a round face's seam: no corner there, and the step said an edge it was built on is gone - a cylinder
    // picked, Fillet failed.)
    const refs = bodies.flatMap((body) => (this.app.view.body(body)?.edges ?? []).flatMap((e, edge) => (e.seam ? [] : [edgeRefOf(this.app, { body, edge })!])).filter(Boolean));
    if (!refs.length) return this.app.ui.toast("That body has no edges to round");
    this.app.setTool(new EdgeOp(this.app, kind, refs));
  }

  private sketchOnFace(kind?: string): void {
    const s = this.picks[0] as Extract<Sel, { kind: "face" }>;
    const info = this.app.view.body(s.body)?.faces[s.face];
    if (!info?.plane) return;
    const ref = faceRefOf(this.app, s)!;
    this.app.setSelection([]);
    const tool = new SketchTool(this.app, { plane: originOnPlane(info.plane), attachedTo: ref });
    this.app.setTool(tool);
    if (kind) tool.setKind(kind as SketchKind);
  }

  /** Project the face outline into a new sketch on that face. */
  /** The picked edges in a new sketch: on a flat face they all lie on, or else on the plane through them. */
  private projectEdges(): void {
    const app = this.app;
    const picked = this.picks.filter((x): x is Extract<Sel, { kind: "edge" }> => x.kind === "edge");
    const infos = picked.map((x) => ({ s: x, b: app.view.body(x.body), e: app.view.body(x.body)?.edges[x.edge] })).filter((x) => x.b && x.e);
    if (!infos.length) return;
    const pts = infos.flatMap((x) => [x.e!.start, x.e!.mid, x.e!.end]);
    const size = Math.max(1, ...pts.map((p) => len(sub(p, pts[0]))));
    const onPlane = (o: Vec3, n: Vec3) => pts.every((p) => Math.abs(dot(sub(p, o), n)) < 1e-6 * size);
    // A flat face of the first edge's body holding them all (its sketch stays on it).
    const b0 = infos[0].b!;
    const fi = b0.faces.findIndex((f) => !!f.plane && onPlane(f.center, f.normal));
    let plane: PlaneDef | null = fi >= 0 ? b0.faces[fi].plane! : null;
    if (!plane) {
      // The plane through them: the two points furthest apart, and the one furthest off their line.
      const a = pts[0];
      const b = pts.reduce((m, p) => (len(sub(p, a)) > len(sub(m, a)) ? p : m), a);
      const u = norm(sub(b, a));
      const c = pts.reduce((m, p) => (len(cross(sub(p, a), u)) > len(cross(sub(m, a), u)) ? p : m), a);
      const n = cross(u, sub(c, a));
      if (len(n) < 1e-6 * size) return app.ui.toast("One straight edge alone gives no plane: pick one more, or a face");
      if (!onPlane(a, norm(n))) return app.ui.toast("Those edges aren't on one plane");
      plane = { origin: a, normal: norm(n), xDir: u };
    }
    // Linked: each curve follows its edge when the body changes (Unlink in the sketch, tapping it).
    const links: EdgeLink[] = [];
    const entities = infos.flatMap(({ b, e, s }) => {
      const g = b!.edgeGroups.find((x) => x.edge === s.edge);
      if (!g) return [];
      const ps: Vec3[] = [];
      for (let k = g.start; k < g.start + g.count; k++) if ((k - g.start) % 2 === 0 || k === g.start + g.count - 1) ps.push([b!.edgePositions[k * 3], b!.edgePositions[k * 3 + 1], b!.edgePositions[k * 3 + 2]]);
      const ref = edgeRefOf(app, s);
      // (A free copy - no steps to follow: with as few points as hold it.)
      const ent = projectPolyline(ps, plane!, e!.type, !ref?.steps?.length);
      if (!ent) return [];
      if (!ref?.steps?.length) return [ent];
      const id = `ref-${uid()}`;
      links.push({ id, edge: ref });
      return [{ ...ent, id }];
    });
    const attachedTo = fi >= 0 ? faceRefOf(app, { body: infos[0].s.body, face: fi }) : undefined;
    const sk: SketchFeature = { ...app.store.newIdentity("sketch"), type: "sketch", plane, ...(attachedTo ? { attachedTo } : {}), entities, ...(links.length ? { links } : {}) };
    app.store.add(sk);
    if (links.length) app.ui.toast("Linked: the curves follow the edges when the body changes (tap one to unlink it)");
    this.openSketch(sk.id, "select");
  }

  private projectFace(then: string): void {
    const s = this.picks[0] as Extract<Sel, { kind: "face" }>;
    const b = this.app.view.body(s.body);
    const f = b?.faces[s.face];
    if (!b || !f?.plane) return;
    const plane = f.plane;
    const links: EdgeLink[] = [];
    const entities = b.edges.flatMap((e, i) => {
      const on = [e.start, e.end, e.mid].every((p) => Math.abs((p[0] - f.center[0]) * f.normal[0] + (p[1] - f.center[1]) * f.normal[1] + (p[2] - f.center[2]) * f.normal[2]) < 1e-5);
      if (!on) return [];
      const g = b.edgeGroups.find((x) => x.edge === i)!;
      const pts: Vec3[] = [];
      for (let k = g.start; k < g.start + g.count; k++) if ((k - g.start) % 2 === 0 || k === g.start + g.count - 1) pts.push([b.edgePositions[k * 3], b.edgePositions[k * 3 + 1], b.edgePositions[k * 3 + 2]]);
      // Linked: it follows the face's edge when the body changes.
      const ref = edgeRefOf(this.app, { body: s.body, edge: i });
      const ent = projectPolyline(pts, plane, e.type, !ref?.steps?.length);
      if (!ent) return [];
      if (!ref?.steps?.length) return [ent];
      const id = `ref-${uid()}`;
      links.push({ id, edge: ref });
      return [{ ...ent, id }];
    });
    const sk: SketchFeature = { ...this.app.store.newIdentity("sketch"), type: "sketch", plane, attachedTo: faceRefOf(this.app, s)!, entities, ...(links.length ? { links } : {}) };
    this.app.store.add(sk);
    this.openSketch(sk.id, then);
  }

  private openSketch(sketchId: string, kind: string): void {
    // Preselect the curves bounding the selected regions for sketch-level edits.
    const sk = this.app.store.find<SketchFeature>(sketchId);
    const regions = this.app.selection.filter((s): s is Extract<Sel, { kind: "profile" }> => s.kind === "profile" && s.sketch === sketchId).map((s) => s.region);
    const ids = new Set<string>();
    if (sk) {
      const arr = arrangement(this.app.sketchCurves(sketchId));
      for (const ri of regions) {
        const r = arr.regions[ri];
        for (const loop of [r?.outer, ...(r?.holes ?? [])])
          for (const ref of loop?.pieces ?? []) {
            const src = arr.prims[arr.pieces[ref.piece].prim].src;
            if (!src.startsWith("bnd-")) ids.add(src);
          }
      }
    }
    this.app.setSelection([]);
    const tool = new SketchTool(this.app, { sketchId });
    this.app.setTool(tool);
    tool.setKind(kind as SketchKind);
    if (ids.size && kind !== "line" && kind !== "text") tool.preselect(ids);
  }

  private splitWith(plane: PlaneDef, exceptBody?: string): void {
    // The body the plane goes through, of those shown (the first body in the list was taken: from a face of one of
    // two bodies, the other one, which the face's plane often misses - refused at once, no way to pick the other).
    const others = this.app.view.bodyList.filter((b) => b.id !== exceptBody);
    const crosses = (b: (typeof others)[number]) => {
      const n = plane.normal, o = plane.origin, p = b.positions;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < p.length; i += 3) {
        const d = (p[i] - o[0]) * n[0] + (p[i + 1] - o[1]) * n[1] + (p[i + 2] - o[2]) * n[2];
        lo = Math.min(lo, d);
        hi = Math.max(hi, d);
      }
      return lo < -1e-4 && hi > 1e-4;
    };
    const body = (others.find((b) => !this.app.view.isHidden(b.id) && crosses(b)) ?? others[0])?.id;
    if (body) this.app.setTool(new SplitOp(this.app, body, undefined, plane));
  }

  private deleteProfiles(): void {
    const sel = this.app.selection.filter((s): s is Extract<Sel, { kind: "profile" }> => s.kind === "profile");
    // Each sketch's own shapes picked, from each sketch. (Shapes of two sketches picked: the first sketch lost the
    // shapes with the other's numbers, and the other sketch kept its own.)
    const out = new Map<string, SketchFeature["entities"]>();
    for (const id of new Set(sel.map((s) => s.sketch))) {
      const sk = this.app.store.find<SketchFeature>(id);
      if (!sk) continue;
      const arr = arrangement(this.app.sketchCurves(sk.id));
      // Remove curves that only bound the selected regions (face outline curves aren't the sketch's).
      const used = new Map<string, Set<number>>();
      arr.regions.forEach((r) => {
        for (const loop of [r.outer, ...r.holes]) for (const ref of loop.pieces) {
          const src = arr.prims[arr.pieces[ref.piece].prim].src;
          used.set(src, (used.get(src) ?? new Set()).add(r.index));
        }
      });
      const chosen = new Set(sel.filter((s) => s.sketch === id).map((s) => s.region));
      const doomed = [...used].filter(([, rs]) => [...rs].every((r) => chosen.has(r))).map(([id]) => id);
      out.set(id, sk.entities.filter((e) => !doomed.includes(e.id)));
    }
    if (!out.size) return;
    // (One undo step for them all.)
    this.app.store.commit((d) => {
      d.features = d.features.map((f) => (f.type === "sketch" && out.has(f.id) ? { ...f, entities: out.get(f.id)! } : f));
    });
    this.app.setSelection([]);
  }

  private lastTap: ToolPointer | null = null;
  /** Where the last tap on the model was (screen px). */
  get tapPoint(): ToolPointer | null {
    return this.lastTap;
  }

  /**
   * Connect picked border edges of freeform surfaces: two edges get a face
   * between them, two rows a strip, two hole rims a tube. Edges on two
   * surfaces make them one surface (ready for a Thickness).
   */
  private connectEdges(edges: Extract<Sel, { kind: "edge" }>[]): void {
    const picks = edges.flatMap((x) => {
      const mid = this.app.view.body(x.body)?.edges[x.edge]?.mid;
      return mid ? [{ body: x.body, mid }] : [];
    });
    // Copies become their own freeforms first (their ids change).
    const ids = new Map<string, string>();
    for (const b of new Set(picks.map((p) => p.body))) {
      const f = this.ownFreeform(b);
      if (!f) return this.app.ui.toast("Connect works on freeform surfaces");
      ids.set(b, f.id);
    }
    const out = connectEdges(this.app.store.doc, picks.map((p) => ({ body: ids.get(p.body)!, mid: p.mid })));
    if ("error" in out) return this.app.ui.toast(out.error);
    this.app.store.commit((d) => {
      d.features = out.doc.features;
      d.hidden = out.doc.hidden;
    });
    this.app.setSelection([{ kind: "body", body: out.body }]);
    this.app.ui.toast("Connected - Thickness… makes it a solid");
  }

  /**
   * A freeform that is still an open surface (faces deleted from it, or made as a surface): the one kind of freeform
   * body that isn't worked on like any other - no arrow to push its faces, no dot to round its edges, its points
   * moved in Edit Freeform. A finished freeform solid is a body like any other: every body tool is its too. Edit Freeform is still there for it -
   * beside the body when it is double tapped, and in History.
   */
  private sheetFreeform(body: string): boolean {
    const live = freeformBodies(this.app.store.features).get(body)?.feature;
    if (!live) return false;
    const now = editedStep<FreeformFeature>(this.app.store.features, live.id) ?? live;
    return !isClosed(now.cage);
  }

  /** The freeform a body is made from (its own, or the one a copy was made of). */
  private freeformOf(body: string): FreeformFeature | undefined {
    const f = this.app.store.find<FreeformFeature>(body);
    if (f?.type === "freeform") return editedStep<FreeformFeature>(this.app.store.features, f.id);
    return freeformBodies(this.app.store.features).get(body)?.feature;
  }

  /**
   * The freeform to edit for a body. A copy that isn't linked to its original
   * becomes its own freeform first, so editing it leaves the original alone.
   */
  private ownFreeform(body: string): FreeformFeature | undefined {
    const f = this.app.store.find<FreeformFeature>(body);
    if (f?.type === "freeform") return editedStep<FreeformFeature>(this.app.store.features, f.id);
    const id = this.app.store.newIdentity("freeform").id;
    const out = detachFreeformCopy(this.app.store.doc, body, id);
    if (!out) return freeformBodies(this.app.store.features).get(body)?.feature;
    this.app.store.commit((d) => {
      d.features = out.doc.features;
      d.hidden = out.doc.hidden;
      d.names = out.doc.names;
      if (out.doc.colors) d.colors = out.doc.colors;
      if (out.doc.materials) d.materials = out.doc.materials;
      if (out.doc.opacity) d.opacity = out.doc.opacity;
      if (out.doc.folders) d.folders = out.doc.folders;
      if (out.doc.historyGroups) d.historyGroups = out.doc.historyGroups;
    });
    return this.app.store.find<FreeformFeature>(id);
  }

  private editFreeform(ff: FreeformFeature, body?: string, sel: Sel[] = []): void {
    const at = this.lastTap;
    const view = this.app.view;
    const tool = new FreeformTool(this.app, { feature: ff });
    this.app.setTool(tool);
    // Faces, edges and points of it picked: their cage faces, edges and points are picked in it, every one (only the
    // one tapped last was). (Where they are: a copy made its own freeform first has another id.)
    const mine = body ? sel.filter((s) => (s.kind === "face" || s.kind === "edge" || s.kind === "vertex") && s.body === body) : [];
    const faces = mine.flatMap((s) => (s.kind === "face" ? [view.body(s.body)?.faces[s.face]?.center].filter((c): c is Vec3 => !!c) : []));
    const edges = mine.flatMap((s): [Vec3, Vec3][] => {
      const e = s.kind === "edge" ? view.body(s.body)?.edges[s.edge] : undefined;
      return e ? [[e.start, e.end]] : [];
    });
    const verts = mine.flatMap((s) => (s.kind === "vertex" ? [view.vertexOf(s.body, s.vertex)].filter((v): v is Vec3 => !!v) : []));
    if (mine.length && tool.selectFrom({ faces, edges, verts })) return;
    if (at) tool.selectAt(at);
  }

  /** Delete faces/edges/vertices of one body; tells the user when it can't heal. */
  private deleteGeom(body: string, what: { faces?: FaceRef[]; edges?: EdgeRef[]; vertices?: Vec3[] }): void {
    // A freeform body: the cage loses the faces there, and stays open for a thickness.
    const ff = this.sheetFreeform(body) ? this.ownFreeform(body) : undefined;
    if (ff) {
      const tool = new FreeformTool(this.app, { feature: ff });
      this.app.setTool(tool);
      if (what.faces?.length) tool.deleteAt(what.faces.map((f) => f.center), "face");
      else if (what.edges?.length) tool.deleteAt(what.edges.map((e) => e.mid), "edge");
      else if (what.vertices?.length) tool.deleteAt(what.vertices, "vertex");
      return;
    }
    const f: DeleteGeomFeature = { ...this.app.store.newIdentity("deleteGeom"), type: "deleteGeom", body, faces: what.faces ?? [], edges: what.edges ?? [], vertices: what.vertices ?? [] };
    // (Refused: what was picked stays picked, for another tool. It was let go before the try, and had to be picked again.)
    this.app.preview([...this.app.store.features, f]).then((r) => {
      const err = r?.errors.find((e) => e.featureId === f.id);
      if (err) {
        this.app.ui.toast(err.message);
        this.app.preview([...this.app.store.features]);
      } else {
        this.app.setSelection([]);
        this.app.store.add(f);
      }
    });
  }

  private deleteBodies(bodies: string[]): void {
    this.app.store.add({ ...this.app.store.newIdentity("delete"), type: "delete", bodies });
    this.app.setSelection([]);
  }
}

/** Loft wants one profile per section. */
export function splitRegions(s: ExtrudeSource): ExtrudeSource[] {
  return s.kind === "profile" ? s.regions.map((r) => ({ ...s, regions: [r] })) : [s];
}

/** Faces Offset Face can push: flat ones and round (cylindrical) ones. */
function offsettable(type: string | undefined): boolean {
  // (And the side of a shape pulled straight - an ellipse's, a spline's, and such a side once moved: moved square to itself where its ends are flat
  // and square to it, refused in words elsewhere.)
  return type === "PLANE" || type === "CYLINDRE" || type === "EXTRUSION_SURFACE" || type === "OFFSET_SURFACE";
}

function flatten(items: ToolItem[]): ToolItem[] {
  return items.flatMap((i) => [i, ...flatten(i.children ?? [])]);
}

function perpTo(d: Vec3): Vec3 {
  const a: Vec3 = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const x: Vec3 = [a[1] * d[2] - a[2] * d[1], a[2] * d[0] - a[0] * d[2], a[0] * d[1] - a[1] * d[0]];
  const l = Math.hypot(...x) || 1;
  return [x[0] / l, x[1] / l, x[2] / l];
}

function label(s: Sel, n: number): string {
  const base = { face: "face", edge: "edge", vertex: "corner", body: "body", profile: "shape", curve: "line", point: "point", image: "image", plane: "plane", axis: "axis", origin: "origin" }[s.kind];
  return n === 1 ? base : base === "body" ? "bodies" : base === "axis" ? "axes" : `${base}s`;
}

function withArticle(word: string): string {
  return `${/^[aeio]/.test(word) ? "an" : "a"} ${word}`;
}

function cap(s: string): string {
  return s[0].toUpperCase() + s.slice(1);
}

/** Which Scale was used last (the button starts that one). */

/** Which group a list entry belongs to (a dim line goes between groups). */
const GROUP: Record<string, string> = {
  deselect: "pick", editFreeform: "pick", connect: "pick", fillHole: "pick", thicken: "pick", wholePattern: "pick",
  move: "move", moveVertex: "move", moveBody: "move", scale: "move", scaleEdge: "move", translate: "move", rotate: "move", mirror: "move", patl: "move", patc: "move", copySketch: "move", align: "move",
  sketch: "make", extrude: "make", revolve: "make", sweep: "make", loft: "make", shell: "make", split: "make", fillet: "make", chamfer: "make", thread: "make", hole: "make", lip: "make", boss: "make", snap: "make", rib: "make", meshFaces: "make", offsetFace: "make", offsetEdge: "make", offset: "make", replace: "make", fill: "make", fillToPlane: "make", thick: "make", text: "make", wrap: "make", proje: "make", projs: "make", total: "make",
  union: "combine", subtract: "combine", intersect: "combine",
  axis: "construct", plane: "construct", planePerp: "construct",
  color: "look", opacity: "look",
  delete: "delete", deleteBody: "delete",
};

function withGroups(items: ToolItem[]): ToolItem[] {
  const out: ToolItem[] = [];
  let last = "";
  items.forEach((it, i) => {
    const g = GROUP[it.id] ?? last;
    if (i > 0 && g !== last) out.push({ id: `---${i}`, label: "", icon: "more" });
    out.push(it);
    last = g;
  });
  return out;
}

/** A round face's axis, from its mesh: square to every normal on it, its radius in from its surface (out of a hole). */
/**
 * Faces of one body to move as one piece, and the way it stands: the direction most of them run along (a pocket's or
 * a boss's walls run along it, its floor or top faces it; a hole's wall runs round it) - its gimbal's main axis.
 */
export function faceGroup(app: AppContext, fs: Extract<Sel, { kind: "face" }>[]): { faces: FaceRef[]; center: Vec3; axis: Vec3 } | null {
  const b = app.view.body(fs[0]?.body ?? "");
  const faces = fs.flatMap((x) => faceRefOf(app, x) ?? []);
  if (!b || faces.length !== fs.length) return null;
  const dirs = fs.flatMap((x): { d: Vec3; flat: boolean }[] => {
    const info = b.faces[x.face];
    if (info?.plane) return [{ d: norm(info.plane.normal), flat: true }];
    const d = wallDir(app, x.body, x.face);
    return d ? [{ d, flat: false }] : [];
  });
  // The faces' areas added up as arrows (each triangle of their mesh, out of the body): a pocket's, a boss's or a
  // blind hole's faces leave open only the mouth where it stands in its face, so they add up to an arrow square to
  // that face, out of it - drafted, tilted or curved walls too. Square to X, Y or Z: that way exactly.
  const sum: Vec3 = [0, 0, 0];
  let area = 0;
  for (const x of fs) {
    const g = b.faceGroups.find((q) => q.face === x.face);
    if (!g) continue;
    const P = b.positions;
    const N = b.normals;
    const I = b.indices;
    const at = (i: number): Vec3 => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
    for (let k = g.start; k + 2 < g.start + g.count; k += 3) {
      const p0 = at(I[k]);
      let c = scale(cross(sub(at(I[k + 1]), p0), sub(at(I[k + 2]), p0)), 0.5);
      const n: Vec3 = [N[3 * I[k]], N[3 * I[k] + 1], N[3 * I[k] + 2]];
      if (dot(c, n) < 0) c = scale(c, -1);
      for (let j = 0; j < 3; j++) sum[j] += c[j];
      area += len(c);
    }
  }
  if (area > 0 && len(sum) > area * 0.02) {
    const d = norm(sum);
    const w = d.findIndex((v) => Math.abs(v) > 1 - 1e-4);
    const axis: Vec3 = w >= 0 ? ([0, 1, 2].map((j) => (j === w ? Math.sign(d[w]) : 0)) as Vec3) : d;
    return { faces, center: groupCentre(faces), axis };
  }
  // (Nothing left open but its ends - a hole through: the way its walls run.)
  // Each way: how many faces run along it (flat faces square to it, round ones round it), then how many face it.
  let best: Vec3 = [0, 0, 1];
  let most = -1;
  // (A flat face's way first: out of the floor or the top, where a curved wall's could point either way along it.)
  for (const { d } of [...dirs.filter((o) => o.flat), ...dirs.filter((o) => !o.flat)]) {
    const along = dirs.filter((o) => (o.flat ? Math.abs(dot(o.d, d)) < 1e-3 : Math.abs(dot(o.d, d)) > 0.999)).length;
    const facing = dirs.filter((o) => o.flat && Math.abs(dot(o.d, d)) > 0.999).length;
    const score = along * 10 + facing;
    if (score > most) (most = score), (best = d);
  }
  return { faces, center: groupCentre(faces), axis: best };
}

/**
 * The way a curved wall runs, from its mesh: a wall swept straight along one way (a circle's, an ellipse's, a spline's
 * or an arc's side, pulled up or cut down) has every normal square to it. Null for a face that is not such a wall (a
 * ball, a round on an edge).
 */
function wallDir(app: AppContext, body: string, face: number): Vec3 | null {
  const b = app.view.body(body);
  const info = b?.faces[face];
  const g = b?.faceGroups.find((x) => x.face === face);
  if (!b || !info || info.plane || !g || g.count < 3) return null;
  const N = b.normals;
  const I = b.indices;
  const nAt = (i: number): Vec3 => norm([N[3 * i], N[3 * i + 1], N[3 * i + 2]]);
  const n0 = nAt(I[g.start]);
  let best: Vec3 | null = null;
  let most = 0;
  for (let k = g.start; k < g.start + g.count; k++) {
    const c = cross(n0, nAt(I[k]));
    const l = len(c);
    if (l > most) (most = l), (best = c);
  }
  if (!best || most < 1e-2) return null;
  const d = norm(best);
  for (let k = g.start; k < g.start + g.count; k++) if (Math.abs(dot(nAt(I[k]), d)) > 0.02) return null;
  return d;
}

/** The middle of some faces, by their areas. */
export function groupCentre(faces: FaceRef[]): Vec3 {
  let a = 0;
  const c: Vec3 = [0, 0, 0];
  for (const f of faces) {
    const w = f.area || 1;
    a += w;
    for (let k = 0; k < 3; k++) c[k] += f.center[k] * w;
  }
  return a ? (c.map((v) => v / a) as Vec3) : c;
}

export function roundAxis(app: AppContext, body: string, face: number): { origin: Vec3; dir: Vec3 } | null {
  const b = app.view.body(body);
  const info = b?.faces[face];
  const g = b?.faceGroups.find((x) => x.face === face);
  if (!b || !info?.round || !g || g.count < 3) return null;
  const N = b.normals;
  const P = b.positions;
  const I = b.indices;
  const nAt = (i: number): Vec3 => [N[3 * i], N[3 * i + 1], N[3 * i + 2]];
  const n0 = nAt(I[g.start]);
  let best: Vec3 | null = null;
  let most = 0;
  for (let k = g.start; k < g.start + g.count; k++) {
    const c = cross(n0, nAt(I[k]));
    const l = len(c);
    if (l > most) (most = l), (best = c);
  }
  if (!best || most < 1e-3) return null;
  const dir = norm(best);
  const i = I[g.start];
  const p: Vec3 = [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  const o = add(p, scale(norm(n0), info.round.hole ? info.round.r : -info.round.r));
  // Its middle level with the face's.
  return { origin: add(o, scale(dir, dot(sub(info.center, o), dir))), dir };
}
