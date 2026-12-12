import type { PlaneDef, Vec3 } from "../doc/types";
import { add, cross, dot, niceStep, norm, scale, stepFrom, sub } from "../geom";
import { fmtLen } from "../units";
import type { ToolPointer } from "../view/input";
import { DragTyping } from "./dragTyping";
import { axisDrag, Handle, TurnHandle } from "./handles";
import { hitToSel, type AppContext, type Tool } from "./tool";

export interface SectionState {
  plane: PlaneDef;
  offset: number;
  flipped: boolean;
  /** Cut from a face: how far inside it the cut starts (a hair, so the face shows the cut); a plane placed there goes on the face. */
  inset?: number;
  /** Only the cut faces shown, the rest of the model gone. */
  only?: boolean;
  /** 2D: seen straight on, flat like a drawing, the edges beyond the cut drawn. */
  flat?: boolean;
}

export interface SectionHost extends AppContext {
  section: SectionState | null;
  setSection(s: SectionState | null): void;
}

/** The plane the view is cut with (offset and flip applied). */
export function sectionPlane(s: SectionState): PlaneDef {
  const n: Vec3 = s.flipped ? scale(s.plane.normal, -1) : s.plane.normal;
  return { origin: add(s.plane.origin, scale(s.plane.normal, s.offset)), normal: n, xDir: s.plane.xDir };
}

/** A direction turned by an angle (radians) about an axis (a unit vector). */
function turned(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1 - c)));
}

/**
 * The section, its plane turned by an angle (radians) about one of the plane's own two directions ("x": the one
 * across it, "y": the one up it), through the place the cut is at now - that place stays where it is.
 */
export function turnSection(s: SectionState, about: "x" | "y", angle: number): SectionState {
  const at = add(s.plane.origin, scale(s.plane.normal, s.offset));
  const axis = about === "x" ? norm(s.plane.xDir) : norm(cross(s.plane.normal, s.plane.xDir));
  const normal = norm(turned(s.plane.normal, axis, angle));
  const xDir = norm(turned(s.plane.xDir, axis, angle));
  // (No longer the face it was cut from: a plane placed on it goes where the cut is.)
  const { inset: _i, ...rest } = s;
  return { ...rest, plane: { origin: sub(at, scale(normal, s.offset)), normal, xDir } };
}

/** The section with its arrow moved to `at`, a point on the cut: the cut where it was, turned about there from now on. */
export function sectionAt(s: SectionState, at: Vec3): SectionState {
  return { ...s, plane: { ...s.plane, origin: sub(at, scale(s.plane.normal, s.offset)) } };
}

/**
 * Section view: pick a plane or flat face, then drag the cut along its normal - or turn it, by the two curved
 * double arrows in front of that arrow: one tips the cut up and down, the other swings it left and right, each
 * about a line through the arrow's foot.
 */
export class SectionTool implements Tool {
  readonly id = "section";
  private handle: Handle | null = null;
  private turns: { x: TurnHandle; y: TurnHandle } | null = null;
  private dragging: { from: ToolPointer; o0: number } | null = null;
  private turning: { about: "x" | "y"; from: ToolPointer; s0: SectionState; per: [number, number] } | null = null;

  /** `at`: started by a tap on the cut face - the arrows go there. */
  constructor(
    private app: SectionHost,
    private at?: Vec3,
  ) {}

  enter(): void {
    if (this.at && this.app.section) this.app.setSection(sectionAt(this.app.section, this.at));
    this.app.ui.setTools([{ id: "exit", label: "Exit Section", icon: "exit", shortcut: "Esc", run: () => this.app.setTool(null) }]);
    // The view tools stay, this one lit and pulsing (tap it again to close it).
    this.app.ui.setBottom(this.app.bottomTools());
    if (this.app.section) this.showControls();
    else this.askForPlane();
  }

  private dropHandles(): void {
    this.handle?.dispose();
    this.handle = null;
    this.turns?.x.dispose();
    this.turns?.y.dispose();
    this.turns = null;
  }

  /** The turn handle under the pointer (null: none, or the straight arrow is nearer). */
  private turnAt(p: ToolPointer): "x" | "y" | null {
    if (!this.turns) return null;
    const [dx, dy] = [this.turns.x.distance(p), this.turns.y.distance(p)];
    const d = Math.min(dx, dy);
    if (d > Math.max(16, p.tol * 1.2)) return null;
    const tip = this.handle?.grabPoint();
    if (tip && Math.hypot(tip[0] - p.x, tip[1] - p.y) < d) return null;
    return dx <= dy ? "x" : "y";
  }

  exit(): void {
    this.dropHandles();
    this.app.view.setOriginPlanesVisible(false);
    this.app.ui.showPanel(null);
    this.app.ui.setHint(null);
    this.app.ui.setLabel(0, 0, null);
  }

  private askForPlane(): void {
    this.app.view.setOriginPlanesVisible(true);
    this.app.ui.showPanel(null);
    this.app.ui.setHint("Tap a plane or a flat face to cut the view there, so you can see inside.");
  }

  hover(p: ToolPointer | null): void {
    // (The handle the pointer is on stands out: which of the three a press would take.)
    const turn = p && this.app.section ? this.turnAt(p) : null;
    this.turns?.x.setHot(turn === "x");
    this.turns?.y.setHot(turn === "y");
    this.handle?.setHot(!!p && !turn && !!this.app.section && this.handle.hit(p));
    if (!p || this.app.section) return this.app.setHover(null);
    const hit = this.app.view.pick(p.x, p.y, { edges: false, vertices: false, profiles: false, planes: true, planesFirst: true });
    const ok = hit && (hit.kind === "plane" || (hit.kind === "face" && !!this.app.view.body(hit.body)?.faces[hit.face]?.plane));
    this.app.setHover(ok ? hitToSel(hit) : null);
  }

  tap(p: ToolPointer): void {
    // With a section set, tapping empty space leaves the tool (the section stays on).
    const s = this.app.section;
    if (s) {
      // A tap on the cut face: the arrow and the turning arrows go there (as the view's turning centre goes where it is
      // tapped) - the cut stays, and it turns about that point from now on.
      const at = this.app.view.cutAt(p.x, p.y);
      if (at) {
        this.app.setSection(sectionAt(s, at));
        this.placeHandle();
        this.app.ui.setHint("The arrows are where you tapped: drag one to move or turn the cut about that point.");
        return;
      }
      if (!this.app.view.pick(p.x, p.y, { profiles: false })) this.app.setTool(null);
      return;
    }
    const hit = this.app.view.pick(p.x, p.y, { edges: false, profiles: false, planes: true, planesFirst: true });
    if (!hit) return this.app.setTool(null);
    let plane: PlaneDef | undefined;
    if (hit?.kind === "plane") plane = this.app.view.planeOf(hit.id);
    if (hit?.kind === "face") plane = this.app.view.body(hit.body)?.faces[hit.face]?.plane;
    if (!plane) return;
    this.app.view.setOriginPlanesVisible(false);
    // A face is cut slightly inside so the face itself shows the section.
    const inset = hit?.kind === "face" ? -this.app.view.cam.worldPerPixel(this.app.view.height) : 0;
    this.app.setSection({ plane, offset: inset, flipped: false, inset });
    this.showControls();
  }

  private showControls(): void {
    const s = this.app.section!;
    this.handle ??= new Handle(this.app.view, "arrow");
    this.turns ??= { x: new TurnHandle(this.app.view), y: new TurnHandle(this.app.view) };
    this.placeHandle();
    this.app.ui.setHint("Drag the arrow to move the cut, or one of the curved arrows in front of it to turn the cut. Tap the cut face to put them there. It stays until you delete it in History.");
    this.app.ui.showPanel({
      title: "Section View",
      items: [
        { type: "number", label: "Offset", value: s.offset, kind: "length", onInput: (v) => this.setOffset(v) },
        // (The cut as it is now: one dragged, turned or typed since the panel was made went back to where it was.)
        { type: "button", label: "Flip", icon: "flip", onClick: () => this.restyle({ flipped: !this.app.section!.flipped }) },
        { type: "toggle", label: "Section only", value: !!s.only, onChange: (v) => this.restyle({ only: v || undefined, flat: v ? undefined : s.flat }) },
        {
          type: "toggle",
          label: "2D section",
          value: !!s.flat,
          onChange: (v) => {
            this.restyle({ flat: v || undefined, only: v ? undefined : s.only });
            if (v) this.lookAtCut();
          },
        },
        { type: "button", label: "Normal to Section", icon: "normal", onClick: () => this.lookAtCut() },
        { type: "button", label: "Add Plane", icon: "plane", onClick: () => this.placePlane() },
      ],
      actions: [{ id: "delete", label: "Delete Section", icon: "trash", run: () => (this.app.setSection(null), this.dropHandles(), this.askForPlane()) }],
      onDone: () => this.app.setTool(null),
    });
  }

  private restyle(patch: Partial<SectionState>): void {
    const s = this.app.section;
    if (!s) return;
    this.app.setSection({ ...s, ...patch });
    this.showControls();
  }

  /** Look straight at the cut, from the side that's cut away. */
  private lookAtCut(): void {
    const s = this.app.section;
    if (!s) return;
    const p = sectionPlane(s);
    this.app.view.cam.lookAlong(p.normal, p.xDir);
    this.app.view.fitAll();
  }

  /** A construction plane where the cut is now (to sketch on, split with...). */
  private placePlane(): void {
    const s = this.app.section;
    if (!s) return;
    const id = this.app.store.newIdentity("plane", "Section Plane");
    // Exactly where the cut is - on the face itself while the cut is still the hair inside it.
    const untouched = s.inset !== undefined && Math.abs(s.offset - s.inset) < 1e-9;
    this.app.store.add({ ...id, type: "plane", kind: "offset", plane: s.plane, offset: untouched ? 0 : s.offset });
    this.app.ui.toast(`${id.name} placed on the cut`);
  }

  private setOffset(v: number): void {
    const s = this.app.section;
    if (!s) return;
    this.app.setSection({ ...s, offset: v });
    this.app.ui.updatePanelValues([v]);
    this.placeHandle();
  }

  private placeHandle(): void {
    const s = this.app.section;
    if (!s || !this.handle) return;
    const at = add(s.plane.origin, scale(s.plane.normal, s.offset));
    this.handle.set(at, s.plane.normal);
    // Each arc runs the way its turn takes the arrow: about the plane's across direction, up and down; about its
    // up direction, left and right.
    this.turns?.x.set(at, s.plane.xDir, s.plane.normal);
    this.turns?.y.set(at, cross(s.plane.normal, s.plane.xDir), s.plane.normal);
  }

  down(p: ToolPointer): boolean {
    const about = this.app.section ? this.turnAt(p) : null;
    if (about && this.turns) {
      this.turning = { about, from: p, s0: this.app.section!, per: this.turns[about].perRadian(p) };
      return true;
    }
    if (!this.handle?.hit(p) || !this.app.section) return false;
    this.dragging = { from: p, o0: this.app.section.offset };
    return true;
  }

  private get typing(): DragTyping {
    return (this._typing ??= new DragTyping(this.app));
  }
  private _typing: DragTyping | null = null;

  dragKey(e: KeyboardEvent): boolean {
    const dr = this.dragging;
    if (!dr) return false;
    return this.typing.key(e, {
      kind: "length",
      apply: (v) => this.setOffset(v),
      commit: () => ((this.dragging = null), this.app.setTool(null)),
      cancel: () => this.setOffset(dr.o0),
    });
  }

  drag(p: ToolPointer): void {
    const t = this.turning;
    if (t) {
      // As far round as the pointer has gone along the arc (as the arc lay on screen when it was taken), to the
      // whole degree.
      const l2 = t.per[0] * t.per[0] + t.per[1] * t.per[1];
      // (The arc seen edge on: no telling how far round from it - by how far across the screen, then.)
      const rad = l2 > 400 ? ((p.x - t.from.x) * t.per[0] + (p.y - t.from.y) * t.per[1]) / l2 : (p.x - t.from.x + (t.from.y - p.y)) / 124;
      const deg = Math.max(-180, Math.min(180, Math.round((rad * 180) / Math.PI)));
      this.app.setSection(turnSection(t.s0, t.about, (deg * Math.PI) / 180));
      this.placeHandle();
      this.app.ui.setLabel(p.x, p.y, `${deg}°`);
      return;
    }
    const s = this.app.section;
    if (!this.dragging || !s) return;
    this.typing.track(p);
    if (this.typing.active) return;
    const base = add(s.plane.origin, scale(s.plane.normal, this.dragging.o0));
    const raw = this.dragging.o0 + axisDrag(this.app.view, base, s.plane.normal, this.dragging.from, p);
    const step = niceStep(this.app.view.cam.worldPerPixel(this.app.view.height) * 4);
    this.setOffset(stepFrom(raw, this.dragging.o0, step));
    this.app.ui.setLabel(p.x, p.y, fmtLen(this.app.section!.offset));
  }

  /** A second finger came down mid-drag, or the system took the touch: the cut goes back to where the drag began. */
  breakOff(): void {
    if (this.turning) {
      this.app.setSection(this.turning.s0);
      this.placeHandle();
    } else if (this.dragging) this.setOffset(this.dragging.o0);
    this.up();
  }

  up(): void {
    if (this.turning) {
      this.turning = null;
      // (The panel's values are of the plane as it is now.)
      this.showControls();
    }
    this.dragging = null;
    this.typing.reset();
    this.app.ui.setLabel(0, 0, null);
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === "Escape" || e.key === "Enter") {
      this.app.setTool(null);
      return true;
    }
    return false;
  }
}
