// Freeform: shape a smooth body by pulling its control cage. Tap cage points,
// edges or faces (each tap adds, as on a body; a second tap drops it), then drag the
// gimbal - or type a value while dragging, or exact Move / Turn / Scale values
// in the card. The smooth surface updates live; Done turns it into a body.
// Undo/Redo step through the cage changes made here.
//
// Freeform Face uses it too: a flat face of a body gets a cage laid over it
// (its border round the face's edge, which stays put) and the inside points,
// edges and faces are moved the same way; Done makes the face that shape.

import { Box3, BufferAttribute, BufferGeometry, DoubleSide, Sprite, LineBasicMaterial, LineSegments, type Material, Mesh, MeshBasicMaterial, MeshStandardMaterial, Points, Raycaster, Vector2, Vector3 } from "three";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import type { FaceFreeformFeature, Feature, FreeformEditFeature, FreeformFeature, FreeformFollow, FreeformLog, PlaneDef, TransformFeature, Vec3 } from "../doc/types";
import { applyFreeformEdits, cageKey, carryChange, pointsAfter } from "../doc/freeformEdits";
import { applyAffine, freeformBodies, placementOf } from "../doc/freeformCopies";
import { mergingCommits } from "../doc/store";
import { isExpression } from "../ui/ui";
import { faceCage, facesNormal, liftOnto, onCorners, toFaces } from "../freeform/faceGrid";
import { carryCreases, edgeLoopOf, removeEdgeLoop, withCreases } from "../freeform/cage";
import { mirrorGroup, mirrorMove, mirrorPerms, twinsAcross, type Affine, type Mirror } from "../freeform/mirror";
import { applyPlan, archBridge, planeCage, roundWallCage, borderChains, cachedPlan, planIndices, smoothNormals, type SubdivPlan, connectChains, bridgeFaces, shapeCage, sweepFace, type Chain, boundaryEdges, bridgeLoops, cageEdgeKey, extendBorder, addCage, vertPieces, cageEdges, deleteFaces, extrudeFaces, fillHole, holeLoops, windingAgrees, insertEdgeLoop, insetFaces, isClosed, primitiveCage, refineCage, selfCrossings, subdivide, type Cage, type CagePrimitive } from "../freeform/cage";
import { add, cross, dot, len, niceStep, norm, scale, sub, xDirFor } from "../geom";
import type { PanelItem } from "../ui/ui";
import { fmtLen } from "../units";
import { TAP_SLOP, type ToolPointer } from "../view/input";
import { dotMaterial, planeMarkMaterial, PLANE_MARK_SIZE } from "../view/viewport";
import { isCoarse } from "../device";
import { DragTyping, type DragTypingTarget } from "./dragTyping";
import { Gimbal, GIMBAL_AXES, SCALE_PARTS, type GimbalPart } from "./gimbal";
import { axisDrag, axisFactor, ringTurn } from "./handles";
import { gimbalFrame } from "./ops";
import type { AppContext, Sel, Tool } from "./tool";

type Pick = { kind: "vert"; i: number } | { kind: "edge"; e: [number, number] } | { kind: "face"; f: number };
/** A drag of the gimbal (or of picked faces) under way: where it began, and how far it has gone. */
type Drag = { part: GimbalPart; from: ToolPointer; base: Vec3[]; center: Vec3; d: Vec3; ang: number; k: Vec3; r0: number; along?: Vec3; soft?: Map<number, number>; pivot0?: Vec3 | null };
/** A move that follows a variable (kept with the shape), the drag that made it, and the variable or formula. */
type Follow = { fo: FreeformFollow; expr: string; drag?: Drag };
/** An open shape's thickness, the way it goes and whether its edge is rounded. */
type Thick = { thickness: number; thickSide: "up" | "down" | "both"; thickRound: boolean };

/**
 * The step just taken, still being adjusted with sliders in the card (no
 * values to work out): the new shape's size, a face pulled out in steps
 * (Length, Bend, Taper), an inset (how far in), a bridge (how far it arches).
 * Re-made from `base` on every slider move; the next tap or step keeps it.
 */
type Live =
  /** (`base`: a shape added to a freeform being edited - the cage it is added to, the shape beside it.) */
  /** (`at`: how far it has been moved from where it is made - its sizes stay on the line after a move.) */
  | { kind: "shape"; prim: "box" | "cylinder" | "sphere" | "torus"; size: Vec3; rows: number; base?: Cage; at?: Vec3 }
  /** A new flat surface on the plane picked: its width, depth and faces in the card. */
  | { kind: "sheet"; size: [number, number]; rows: number; at: Vec3; x: Vec3; y: Vec3; n: Vec3; base?: Cage }
  | { kind: "sweep"; base: Cage; face: number; steps: number; length: number; bend: number; taper: number; size: number }
  | { kind: "inset"; base: Cage; faces: number[]; amount: number }
  | { kind: "bridge"; base: Cage; fa: number; fb: number; arch: number; segments: number; span: number };

import { OPEN_EDGE } from "../view/viewport";
const SEL = 0xffa31a;
// (Light blue: what is under the pointer has to be told from what is picked, which is orange.)
const HOVER = 0x45d4ff;
/** Freeform Face's cage presets: this many cells across the face's longer way. */
export const FACE_GRIDS = [3, 5, 7, 9];

/** A face being shaped (Freeform Face): its step (cage relative to the face's middle), and the face's triangles to lay a cage over. */
export interface FaceShaping {
  feature: FaceFreeformFeature;
  /** Editing a step already in History (else a new one). */
  existing: boolean;
  tris: [Vec3, Vec3, Vec3][];
  /** How an edit is kept (see FreeformTool's `keep`). */
  keep?: EditKeep;
}

/**
 * How Done keeps an edit of a freeform made earlier: as a new Edit Freeform
 * step in History (the default), into an Edit Freeform step opened from
 * History (`edit`: its id), or into the step itself (`inPlace`: the step
 * opened from History).
 */
/** `at`: opened at that change of its list (History) - the shape as it was just after it, that change's values to change. */
export type EditKeep = { edit?: string; inPlace?: boolean; at?: number };

/**
 * A cage `n` across over a face's triangles (relative to `center`) - or, if
 * the face's outline won't take that many, the nearest coarser preset. Over
 * several faces side by side: laid seen along `normal` (their middle way), then
 * put down onto them - where they meet, the cage bends, and the smooth surface
 * through it rounds the corner off.
 */
export function layFaceCage(tris: [Vec3, Vec3, Vec3][], center: Vec3, normal: Vec3, n: number, several = false): { cage: Cage; n: number } | null {
  for (const k of FACE_GRIDS.filter((g) => g <= n).reverse()) {
    const cage = faceCage(tris, center, normal, k);
    if (cage) return { cage: several ? onCorners(liftOnto(cage, center, normal, tris), center, tris) : cage, n: k };
  }
  return null;
}

/** The way a Freeform Face step's faces face (one face: its normal; several: the middle of theirs). */
export function faceStepNormal(f: FaceFreeformFeature): Vec3 {
  return f.more?.length ? facesNormal([f.face.normal, ...f.more.map((m) => m.normal)]) : norm(f.face.normal);
}

/** "Drag to select" (a finger draws the box): on until switched off. */
let boxByFinger = false;
/** Soft: how far round the picked points a move reaches (0: not at all). Kept for the next shape. */
let softRadius = 0;

export class FreeformTool implements Tool {
  readonly id = "freeform";
  private cage: Cage;
  private existing?: FreeformFeature;
  private picks: Pick[] = [];
  private hovered: Pick | null = null;
  private gimbal: Gimbal | null = null;
  private dragging: Drag | null = null;
  /**
   * Where the gimbal's middle dot was put (on a cage point, edge or face, or anywhere): the gimbal stands there and
   * turns the points about it, and goes along with what they are moved by. Null: in the middle of what is picked.
   */
  private pivot: Vec3 | null = null;
  /** The middle dot is being dragged (to put the gimbal somewhere), and what it is over. */
  private pivotDrag = false;
  /** Where the press on the middle dot was, and whether it has been dragged off it since. */
  private pivotFrom: ToolPointer | null = null;
  private pivotMoved = false;
  private pivotOn: Pick | null = null;
  /** The drag let go last: its value box stays where it was, and a value typed there does that drag again, to it. */
  private after: Drag | null = null;
  /** Where the drag's value box was put last, and what it said. */
  private boxP: ToolPointer | null = null;
  private boxText = "";
  /** Moves of the cage's points that follow a variable typed into the value box: kept with the shape. */
  private follows: Follow[] = [];
  /** What the gimbal up now is for (Move, Turn or Scale: its handles are that one's). */
  private gimbalFor = "";
  private typing: DragTyping;
  /** What the gimbal does to the picked points: Move, Turn or Scale ("place" is no longer offered). */
  private xform: "move" | "turn" | "scale" | "place" = "move";
  /** Scale: Uniform - every handle (and the middle) scales all three ways alike; X Y Z - each handle its own way. */
  private scaleUniform = true;
  /**
   * A finger drawing a box picks the points inside it (seen through: the
   * ones behind too) - a whole slice of a shape in one go from a side view.
   * Off, a finger orbits as usual. (Kept on for the next shape.)
   */
  get boxByFinger(): boolean {
    return boxByFinger;
  }
  private live: Live | null = null;
  private primKind: CagePrimitive | null = null;
  /** The last tap that picked a face (tap there again: the face behind it). */
  private lastFaceTap: { x: number; y: number; t: number; f: number } | null = null;
  /** Cage changes made in this edit, for Undo/Redo. */
  private past: { cage: Cage; picks: Pick[]; follows?: Follow[]; log?: FreeformLog; placing?: boolean; taken?: string[]; thick?: Thick; syms?: Mirror[] }[] = [];
  private future: { cage: Cage; picks: Pick[]; follows?: Follow[]; log?: FreeformLog; placing?: boolean; taken?: string[]; thick?: Thick; syms?: Mirror[] }[] = [];
  /** What this edit has done so far, for History (as a sketch's steps): Move face, Turn 2 faces, Add detail… */
  private log: FreeformLog = [];

  /** A change made: on the list (the same as the last one, running: counted with it). `again`: not counted again - a value changed further. */
  private note(op: string, again = true): void {
    const last = this.log[this.log.length - 1];
    if (last?.op === op) {
      if (again) last.n++;
    } else this.log.push({ op, n: 1 });
  }

  /** Which line of the list each drag made (a value typed after it changes that line). */
  private logOf = new Map<Drag, number>();

  /** The way a move drag goes (an arrow's, the faces' own, the way it was dragged), or null: a turn or a scale. */
  private moveWay(dr: Drag): Vec3 | null {
    if (dr.part.kind === "ring" || (this.xform === "scale" && (dr.part.kind === "axis" || dr.part.kind === "center"))) return null;
    return dr.along ?? (dr.part.kind === "axis" ? this.axes[dr.part.i] : len(dr.d) > 1e-9 ? norm(dr.d) : null);
  }

  /**
   * A drag let go, on the list. A move keeps how far along its way (mm) and what each point did for one unit of it -
   * the same as a variable's moves (soft points their share, mirrored ones mirrored) - so it can be typed again from
   * History; each is a line of its own (not counted with the one before).
   */
  private noteDrag(dr: Drag): void {
    const u = this.moveWay(dr);
    if (this.face) return this.note(this.dragLabel(dr));
    // (Each its own line, a turn and a scale too - with how it was done, to open it again from History. Two scales one
    // after the other were one line, ×2.)
    const entry: FreeformLog[number] = { op: this.dragLabel(dr), n: 1, key: this.keptKey() };
    if (u) {
      entry.d = dot(dr.d, u);
      entry.moves = this.unitMoves(dr, u, entry.d);
    }
    this.log.push(entry);
    this.logOf.set(dr, this.log.length - 1);
    this.syncLog(dr);
    this.syncG(dr);
  }

  /**
   * The key of the cage as Done keeps it, which a move's line and a variable's moves are matched against. (A shape
   * mirrored by a later step is edited with its faces turned round: keyed as shown, a variable typed there was dropped
   * at Done, and its moves could not be typed again from History.)
   */
  private keptKey(): string {
    return cageKey(this.turned ? { verts: this.cage.verts, faces: this.cage.faces.map(turnFace) } : this.cage);
  }

  /** A drag's line after its value or its variable changed (typed in its box). */
  private syncLog(dr: Drag): void {
    const i = this.logOf.get(dr);
    const entry = i !== undefined ? this.log[i] : undefined;
    const u = this.moveWay(dr);
    if (!entry || !u) return;
    entry.d = dot(dr.d, u);
    const f = this.follows.find((x) => x.drag === dr);
    if (f) ((entry.expr = f.expr), (entry.fid = f.fo.id));
    else (delete entry.expr, delete entry.fid);
  }

  /**
   * What each point does for one unit of move `u` of drag `dr` (in the coordinates the cage is kept in), worked out by
   * moving it one unit that way and putting it back at `back` along it.
   */
  private unitMoves(dr: Drag, u: Vec3, back: number): [number, number, number, number][] {
    const was = this.dragging;
    this.dragging = dr;
    const moves: [number, number, number, number][] = [];
    try {
      this.apply(u, 0);
      const inv = this.place.inv;
      this.cage.verts.forEach((q, i) => {
        const b = dr.base[i];
        if (!b || len(sub(q, b)) < 1e-12) return;
        const m = sub(inv(q), inv(b));
        moves.push([i, m[0], m[1], m[2]]);
      });
      this.apply(scale(u, back), 0);
    } finally {
      this.dragging = was;
    }
    return moves;
  }

  /** What a drag did, in words: Move, Push (faces by themselves), Turn or Scale, and what was picked. */
  private dragLabel(dr: Drag): string {
    const verb = dr.along ? "Push" : dr.part.kind === "ring" ? "Turn" : this.xform === "scale" && (dr.part.kind === "axis" || dr.part.kind === "center") ? "Scale" : "Move";
    const count = (k: Pick["kind"]) => this.picks.filter((p) => p.kind === k).length;
    const kinds = ([[count("face"), "face"], [count("edge"), "edge"], [count("vert"), "point"]] as [number, string][]).filter(([c]) => c > 0);
    const name = ([c, w]: [number, string]) => (c === 1 ? w : `${c} ${w}s`);
    const what = kinds.length === 1 ? name(kinds[0]) : kinds.map(([c, w]) => `${c} ${w}${c > 1 ? "s" : ""}`).join(", ");
    return what ? `${verb} ${what}` : verb;
  }
  /** Moves applied to the body later in History: the cage is shown (and edited) where the body is. */
  private place: Placement = { fwd: (v) => v, inv: (v) => v };
  /** The place mirrors the shape: the cage's faces are turned round while it is edited, and back as it is kept. */
  private turned = false;
  private surfaceSheet = false;
  private thickness = 0;
  private thickSide: "up" | "down" | "both" = "up";
  /** The thickened edge rounded over, as drawn (on for a new thickness; one made before keeps its square edge). */
  private thickRound = true;
  /** A new shape that spawned inside another body: first moved into place as a whole. */
  private placing = false;
  /**
   * Other freeform shapes of the project taken into this one while it is edited (tapped): their cages are pieces of
   * this cage from then on, to shape and to bridge to, and when the edit is kept they go from the project as shapes
   * of their own - one freeform, as two surfaces connected become one.
   */
  private taken: string[] = [];
  /** A new surface waiting for the plane it goes on. */
  private choosingPlane = false;
  /** The outer edges Extend surface last made (by their keys), and the cage's size then: while it has that many points and faces, they are those edges. */
  private extended: { verts: number; faces: number; keys: Set<string> } | null = null;
  /** Add, Surface: the cage it is added to, while its plane is chosen. */
  private addBase: Cage | null = null;
  /** Shaping a face of a body (Freeform Face), not a body of its own. */
  private face: FaceShaping | null = null;
  /** The gimbal's (and the drag's) axes: the world's, or along the face and out of it. */
  private axes: Vec3[] = GIMBAL_AXES;
  private lockedFor: Cage | null = null;
  private lockedSet = new Set<number>();
  /** The error the last preview of the face gave (shown in the hint). */
  private error: string | null = null;
  /** Closed (a preview that comes back after is dropped). */
  private gone = false;

  // Scene objects.
  private surface = new Mesh(new BufferGeometry(), new MeshStandardMaterial({ color: 0xb9c6dc, roughness: 0.5, metalness: 0.05, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  /**
   * An open shape given a Thickness: the solid it makes, drawn while it is shaped - the surface and the same moved
   * the thickness along its normals (up, down, or half each way, as the body is made), their rims joined. (It showed
   * only once Done made the body, and Done ends the edit.)
   */
  private thick = new Mesh(new BufferGeometry(), new MeshStandardMaterial({ color: 0xb9c6dc, roughness: 0.5, metalness: 0.05, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  /** The smooth surface's rim (its edges on one triangle only), for the plan it was worked out for. */
  private rimFor: SubdivPlan | null = null;
  private rim: [number, number][] = [];
  /**
   * Where one face meets the next, drawn on the smooth surface itself:
   * without them the faces of a smooth shape all ran together, hard to tell
   * apart while picking. Hidden behind the surface where it turns away.
   */
  private faceEdges: LineSegments2;
  /** The cage's sharp edges, drawn over its lines. */
  private creaseLines: LineSegments2;
  /** The shape's open edges (a hole's, a surface's outline) on the smooth surface, in red: what is picked is orange. */
  private openLines: LineSegments2;
  /** Which surface points the face outlines join (pairs), for the layout shown. */
  private faceEdgeIdx: Uint32Array = new Uint32Array(0);
  /**
   * The cage: what's in front of the shape bright, what's behind it faint
   * (all of it equally bright, the far side's points crowded the near ones).
   * The bright pass is depth-tested, pulled toward the eye by `pull` (a tenth
   * of the shape's size): a point just under the surface in a hollow still
   * counts as in front. The faint pass is the same points drawn through everything.
   */
  private pull = { value: 1 };
  private lines = new LineSegments(new BufferGeometry(), pulled(new LineBasicMaterial({ color: 0x5f8fe8, transparent: true, opacity: 0.85 }), this.pull));
  private dots = new Points(new BufferGeometry(), pulled(dotMaterial({ color: 0xffffff, size: isCoarse ? 13 : 9, depthTest: true }), this.pull));
  private backLines = new LineSegments(this.lines.geometry, new LineBasicMaterial({ color: 0x5f8fe8, transparent: true, opacity: 0.16, depthTest: false }));
  private backDots = new Points(this.dots.geometry, faint(dotMaterial({ color: 0xffffff, size: isCoarse ? 11 : 8, opacity: 0.28 })));
  // Picked points / edges / faces stand out: thick lines (a plain line is
  // always 1 px), bigger dots, and picked faces filled.
  private marks: LineSegments2;
  private markDots = new Points(new BufferGeometry(), dotMaterial({ color: SEL, size: isCoarse ? 20 : 15 }));
  private hoverMarks: LineSegments2;
  private hoverDots = new Points(new BufferGeometry(), dotMaterial({ color: HOVER, size: isCoarse ? 22 : 17 }));
  /** Counts each change of the shape; what the soft dots were last worked out for. */
  private shapeVersion = 0;
  private softShown = "";
  /** The points Soft takes along with a move of the picked ones: smaller, paler dots (Soft at 0: none). */
  private softDots = new Points(new BufferGeometry(), dotMaterial({ color: 0xffd9a0, size: isCoarse ? 13 : 10, opacity: 0.9 }));
  /**
   * Symmetry: every point moved moves its mirror images too - across each of these planes, and across them one after
   * another (two square planes: four copies of every point); points on a plane stay on it. `symPicking`: waiting for
   * a face and then its mirror image across the shape (the plane midway between them), or X / Y / Z - the first
   * plane, or one more; `symFirst`, the face tapped first (lit meanwhile).
   */
  private syms: Mirror[] = [];
  private symPicking = false;
  private symFirst: number | null = null;
  /** The moves the planes make together, and where each sends each point (from where they were before a change). */
  private symCache: { group: Affine[]; perms: Map<number, number>[] } | null = null;
  private symMarks = [0, 1, 2].map(() => new Sprite(planeMarkMaterial("symmetry")));
  private symPlane = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ color: 0xb36bff, transparent: true, opacity: 0.1, depthTest: false, side: DoubleSide, depthWrite: false }));
  private markFill = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ color: SEL, transparent: true, opacity: 0.35, depthTest: false, side: DoubleSide }));
  /** The face under the pointer, filled as a picked one is but paler: it is what a tap there picks. */
  private hoverFill = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ color: HOVER, transparent: true, opacity: 0.4, depthTest: false, side: DoubleSide }));

  constructor(
    private app: AppContext,
    from: { primitive: CagePrimitive } | { feature: FreeformFeature; keep?: EditKeep } | { face: FaceShaping },
  ) {
    this.keep = ("keep" in from ? from.keep : "face" in from ? from.face.keep : undefined) ?? {};
    if ("face" in from) {
      this.face = from.face;
      const f = from.face.feature;
      this.cage = { faces: structuredClone(f.cage.faces), verts: f.cage.verts.map((v) => add(f.face.center, v)) };
      this.surfaceSheet = true;
      const n = faceStepNormal(f);
      const u = xDirFor(n);
      this.axes = [u, norm(cross(n, u)), n];
    } else if ("feature" in from) {
      this.existing = from.feature;
      this.place = placementOf(app.store.features, from.feature.id);
      const c = structuredClone(from.feature.cage);
      // Mirrored by its moves: its faces turned round too, so they face out of the shape where it is shown. (Kept as
      // they were, they faced into it there: Extrude pushed faces in, and the wall of a Thickness was drawn on the
      // other side from where the body has it.)
      this.turned = mirrors(this.place.fwd);
      this.cage = { faces: this.turned ? c.faces.map(turnFace) : c.faces, verts: c.verts.map(this.place.fwd), ...(c.creases ? { creases: c.creases } : {}) };
      // Its moves that follow a variable (those made for this very cage), each with its variable or formula.
      const key = cageKey(c);
      this.follows = (from.feature.follow ?? []).flatMap((fo, k) => {
        const expr = from.feature.exprs?.[`follow.${k}.distance`];
        return expr && fo.key === key ? [{ fo: structuredClone(fo), expr }] : [];
      });
      this.surfaceSheet = !!from.feature.surface;
      this.thickness = from.feature.thickness ?? 0;
      this.thickSide = from.feature.thickSide ?? "up";
      this.thickRound = from.feature.thickRound ?? !from.feature.thickness;
      // The symmetry planes set last time: still there (and shown).
      for (const sy of [from.feature.symmetry, ...(from.feature.symmetryMore ?? [])]) {
        if (!sy) continue;
        const o = this.place.fwd(sy.origin);
        this.syms.push({ origin: o, normal: norm(sub(this.place.fwd(add(sy.origin, sy.normal)), o)) });
      }
    } else {
      this.cage = primitiveCage(from.primitive);
      this.surfaceSheet = from.primitive === "plane";
      this.primKind = from.primitive;
      // A new surface: first pick the plane (or flat face) it lies on, like a new sketch.
      this.choosingPlane = from.primitive === "plane";
    }
    this.typing = new DragTyping(app);
    this.marks = new LineSegments2(new LineSegmentsGeometry(), app.view.lineMaterial(SEL, 4, false));
    this.hoverMarks = new LineSegments2(new LineSegmentsGeometry(), app.view.lineMaterial(HOVER, 4.5, false));
    this.faceEdges = new LineSegments2(new LineSegmentsGeometry(), app.view.lineMaterial(0x2f3b52, 1.6, true));
    this.creaseLines = new LineSegments2(new LineSegmentsGeometry(), app.view.lineMaterial(0xff8a3d, 3.2, true));
    this.openLines = new LineSegments2(new LineSegmentsGeometry(), app.view.lineMaterial(OPEN_EDGE, 3, true));
    this.openLines.renderOrder = 11;
    this.openLines.visible = false;
    this.creaseLines.renderOrder = 12;
    this.creaseLines.visible = false;
    this.markFill.renderOrder = 67;
    this.hoverFill.renderOrder = 66.9;
    // Zoom to fit frames the cage being shaped (its points: the smooth shape lies inside them).
    this.dots.userData.fit = true;
    // The cage on top of everything (planes, other bodies, the gimbal).
    this.lines.renderOrder = 68;
    this.dots.renderOrder = 70;
    this.backLines.renderOrder = 66;
    this.backDots.renderOrder = 66.5;
    for (const o of [this.marks, this.hoverMarks]) o.renderOrder = 69;
    for (const o of [this.markDots, this.hoverDots]) o.renderOrder = 71;
    this.softDots.renderOrder = 70.5;
    this.log = this.logFrom();
    if (this.keep.at !== undefined && !this.face) this.openAt(this.keep.at);
  }

  private keep: EditKeep;

  /**
   * Opened at one of its changes (a gimbal action, from History): the shape taken back to just after it, what it picked
   * picked, the gimbal as it was, and its value in the box - the drag it was, let go a moment ago. `before`: the cage as
   * kept (its points), for the later edits to get the same change; `syms`: the step's own mirrors, kept with it.
   */
  private reopen: { index: number; dr: Drag; before: Vec3[]; syms: Mirror[] } | null = null;

  private openAt(index: number): void {
    const e = this.log[index];
    const g = e?.g;
    if (!g || !e.pre) return;
    const fwd = this.place.fwd;
    const o = fwd([0, 0, 0]);
    const vec = (v: Vec3) => sub(fwd(v), o);
    const before = this.cage.verts.map(this.place.inv);
    this.cage = { ...this.cage, verts: pointsAfter(before, this.log, index).map(fwd) };
    const base = this.cage.verts.map((v) => [...v] as Vec3);
    for (const [i, x, y, z] of e.pre) if (base[i]) base[i] = fwd([x, y, z]);
    this.picks = structuredClone(g.picks) as Pick[];
    this.axes = g.axes.map(vec) as [Vec3, Vec3, Vec3];
    this.xform = g.kind === "turn" ? "turn" : g.kind === "scale" ? "scale" : "move";
    if (g.uniform !== undefined) this.scaleUniform = g.uniform;
    const syms = this.syms;
    // (Mirrored as it was then: its own mirrors, the step's put back when it is kept.)
    this.syms = (g.syms ?? []).map((s) => ({ origin: fwd(s.origin), normal: norm(vec(s.normal)) }));
    this.symCache = null;
    const dr: Drag = { part: structuredClone(g.part), from: { x: 0, y: 0, tol: 8 } as ToolPointer, base, center: fwd(g.center), d: vec(g.d), ang: g.ang, k: [...g.k] as Vec3, r0: 60, ...(g.along ? { along: vec(g.along) } : {}), pivot0: g.pivot ? fwd(g.center) : null };
    if (g.pivot) this.pivot = fwd(g.center);
    this.logOf.set(dr, index);
    this.reopen = { index, dr, before, syms };
  }

  /** What a drag came to, as its value box shows it. */
  private valueText(dr: Drag): string {
    if (this.xform === "scale" && (dr.part.kind === "axis" || dr.part.kind === "center")) return `×${(dr.part.kind === "axis" && !this.scaleUniform ? dr.k[dr.part.i] : dr.k[0]).toFixed(2)}`;
    if (dr.part.kind === "ring") return `${+dr.ang.toFixed(2)}°`;
    const u = this.moveWay(dr);
    return fmtLen(u ? dot(dr.d, u) : len(dr.d));
  }

  /** Opened at a change: the gimbal on what it picked, its value in the box beside it. */
  private showReopen(): void {
    const r = this.reopen;
    if (!r) return;
    this.drawMarks();
    this.placeGimbal();
    this.panel();
    this.hint();
    const s = this.gimbal ? this.app.view.toScreen(this.gimbal.origin) : null;
    this.boxP = { x: (s?.[0] ?? 240) + 70, y: (s?.[1] ?? 240) - 60, tol: 8 } as ToolPointer;
    this.boxText = this.valueText(r.dr);
    this.after = r.dr;
    this.typing.box(this.boxP, this.boxText, this.targetFor(r.dr, true));
  }

  /** The line opened at a change: what it is, its options (Scale: Uniform or X Y Z), the tick to keep it. */
  private reopenPanel(): void {
    const r = this.reopen!;
    const e = this.log[r.index];
    const items: PanelItem[] = [];
    if (e.g?.kind === "scale")
      items.push({
        type: "choice",
        label: "Scale",
        options: [
          { id: "u", label: "Uniform" },
          { id: "xyz", label: "X Y Z" },
        ],
        value: this.scaleUniform ? "u" : "xyz",
        onChange: (v) => {
          this.scaleUniform = v === "u";
          // (Done again with the factor it has, the new way.)
          const dr = r.dr;
          const f = dr.part.kind === "axis" ? dr.k[dr.part.i] : dr.k[0];
          this.targetFor(dr, true).apply(f, undefined);
          this.boxText = this.valueText(dr);
          if (this.boxP) this.typing.box(this.boxP, this.boxText, this.targetFor(dr, true));
          this.panel();
        },
      });
    this.app.ui.showPanel({ title: `Freeform · ${e.op}`, items, actions: [], onDone: () => this.finishReopen(), enterApplies: true });
  }

  /**
   * Kept: the changes after it done again on top, in order (each with its own values, on the points as they now are),
   * the step's cage and list kept, and every later edit of the freeform given the same change. One step to undo.
   */
  private finishReopen(): void {
    const r = this.reopen;
    if (!r) return;
    this.typing.hideBox();
    this.after = null;
    for (let k = r.index + 1; k < this.log.length; k++) if (this.log[k].g) this.redoAction(this.log[k]);
    this.syms = r.syms;
    this.symCache = null;
    this.picks = [];
    const inv = this.place.inv;
    const after = this.cage.verts.map(inv);
    const cage = { faces: this.turned ? this.cage.faces.map(turnFace) : structuredClone(this.cage.faces), verts: after, ...(this.cage.creases?.length ? { creases: structuredClone(this.cage.creases) } : {}) };
    const id = this.keep.edit ?? this.existing?.id;
    const log = structuredClone(this.log);
    if (id)
      this.app.store.commit((d) => {
        const f = d.features.find((x) => x.id === id);
        // (The points as kept now have its variables' moves in them: they start from here.)
        if (f?.type === "freeformEdit") {
          f.patch = { ...f.patch, cage, ...(f.patch.follow ? { follow: f.patch.follow.map((fo) => ({ ...fo, at: fo.distance })) } : {}) };
          f.log = log;
        } else if (f?.type === "freeform") {
          f.cage = cage;
          if (f.follow) f.follow = f.follow.map((fo) => ({ ...fo, at: fo.distance }));
          f.log = log;
        }
        carryChange(d.features, id, r.before, after);
      });
    this.reopen = null;
    this.app.setTool(null);
  }

  /** A gimbal action done again, with its own values, on the points as they are now; where they were before it, anew. */
  private redoAction(e: FreeformLog[number]): void {
    const g = e.g!;
    const fwd = this.place.fwd;
    const o = fwd([0, 0, 0]);
    const vec = (v: Vec3) => sub(fwd(v), o);
    this.picks = structuredClone(g.picks) as Pick[];
    this.axes = g.axes.map(vec) as [Vec3, Vec3, Vec3];
    this.syms = (g.syms ?? []).map((s) => ({ origin: fwd(s.origin), normal: norm(vec(s.normal)) }));
    this.symCache = null;
    const ids = this.selectedVerts();
    // (Its middle: where the gimbal was put, or the middle of its points as they are now - a turn of one point, the shape's.)
    const center = g.pivot ? fwd(g.center) : g.kind === "turn" && ids.length === 1 ? this.centroid(this.cage.verts.map((_, i) => i)) : this.centroid(ids);
    const base = this.cage.verts.map((v) => [...v] as Vec3);
    const dr: Drag = { part: structuredClone(g.part), from: { x: 0, y: 0, tol: 8 } as ToolPointer, base, center, d: vec(g.d), ang: g.ang, k: [...g.k] as Vec3, r0: 60, ...(g.along ? { along: vec(g.along) } : {}), pivot0: null };
    const was = this.dragging;
    this.dragging = dr;
    try {
      if (g.kind === "scale") this.scaleBy(dr.k);
      else this.apply(dr.d, dr.ang);
    } finally {
      this.dragging = was;
    }
    const inv = this.place.inv;
    e.pre = [];
    base.forEach((b, i) => {
      const q = this.cage.verts[i];
      if (q && Math.hypot(q[0] - b[0], q[1] - b[1], q[2] - b[2]) > 1e-12) {
        const l = inv(b);
        e.pre!.push([i, l[0], l[1], l[2]]);
      }
    });
    g.center = inv(center);
  }

  /**
   * A gimbal action's line kept up to date: how it was done (to do it again, opened from History) and where the points
   * it moved were before it. A scale or a turn that follows a variable says which, as a move does.
   */
  private syncG(dr: Drag): void {
    const i = this.logOf.get(dr);
    const entry = i !== undefined ? this.log[i] : undefined;
    if (!entry || this.face) return;
    const inv = this.place.inv;
    const o = inv([0, 0, 0]);
    const vec = (v: Vec3) => sub(inv(v), o);
    const kind = dr.along ? "push" : dr.part.kind === "ring" ? "turn" : this.xform === "scale" && (dr.part.kind === "axis" || dr.part.kind === "center") ? "scale" : "move";
    entry.g = {
      kind,
      ...(kind === "scale" ? { uniform: this.scaleUniform } : {}),
      part: structuredClone(dr.part),
      picks: structuredClone(this.picks),
      axes: this.axes.map(vec) as [Vec3, Vec3, Vec3],
      center: inv(dr.center),
      ...(dr.pivot0 ? { pivot: true } : {}),
      d: vec(dr.d),
      ang: dr.ang,
      k: [...dr.k] as Vec3,
      ...(dr.along ? { along: vec(dr.along) } : {}),
      ...(this.syms.length ? { syms: this.syms.map((s) => ({ origin: inv(s.origin), normal: vec(s.normal) })) } : {}),
    };
    const pre: [number, number, number, number][] = [];
    dr.base.forEach((b, j) => {
      const q = this.cage.verts[j];
      if (q && Math.hypot(q[0] - b[0], q[1] - b[1], q[2] - b[2]) > 1e-12) {
        const l = inv(b);
        pre.push([j, l[0], l[1], l[2]]);
      }
    });
    entry.pre = pre;
    if (kind === "scale" || kind === "turn") {
      const f = this.follows.find((x) => x.drag === dr);
      if (f) ((entry.expr = f.expr), (entry.fid = f.fo.id));
      else (delete entry.expr, delete entry.fid);
    }
  }
  /** (The list an edit step opened again already has: it goes on from there.) */
  private logFrom(): FreeformLog {
    const step = this.keep.edit ? this.app.store.find<FreeformEditFeature>(this.keep.edit) : this.keep.inPlace && this.existing ? this.existing : undefined;
    return structuredClone(step?.log ?? []);
  }

  get editingId(): string | undefined {
    return this.keep.edit ?? this.existing?.id ?? (this.face?.existing ? this.face.feature.id : undefined);
  }

  /** The edit of a step made earlier, kept as `keep` says. */
  /** `exprs`: the variables its moves follow ("follow.N.distance"), kept where the cage is kept. */
  private saveEdit(target: string, patch: FreeformEditFeature["patch"], exprs?: Record<string, string>): void {
    const store = this.app.store;
    const own = (was: Record<string, string> | undefined, pre: string) => {
      if (!exprs) return was;
      const out = Object.fromEntries(Object.entries(was ?? {}).filter(([k]) => !k.startsWith(`${pre}follow.`)));
      for (const [k, v] of Object.entries(exprs)) out[pre + k] = v;
      return Object.keys(out).length ? out : undefined;
    };
    // (What it did, for History: with the step.)
    const log = this.log.length ? { log: structuredClone(this.log) } : {};
    if (this.keep.edit) store.update(this.keep.edit, { patch, ...log, ...(exprs ? { exprs: own(store.find(this.keep.edit)?.exprs, "patch.") } : {}) } as Partial<FreeformEditFeature>);
    else if (this.keep.inPlace) store.update(target, { ...patch, ...log, ...(exprs ? { exprs: own(store.find(target)?.exprs, "") } : {}) } as Partial<FreeformFeature>);
    else store.add({ ...store.newIdentity("freeformEdit"), type: "freeformEdit", target, patch, ...log, ...(exprs && Object.keys(exprs).length ? { exprs: own(undefined, "patch.") } : {}) });
  }

  /** The steps as they would be with this edit kept (for a preview). */
  private withEdit(target: string, patch: FreeformEditFeature["patch"]): Feature[] {
    const list = [...this.app.store.features];
    const at = (id: string) => list.findIndex((x) => x.id === id);
    if (this.keep.edit && at(this.keep.edit) >= 0) list[at(this.keep.edit)] = { ...(list[at(this.keep.edit)] as FreeformEditFeature), patch };
    else if (this.keep.inPlace && at(target) >= 0) list[at(target)] = { ...list[at(target)], ...patch } as Feature;
    else list.push({ id: "freeform-edit-draft", name: "Edit Freeform", type: "freeformEdit", target, patch } as FreeformEditFeature);
    return list;
  }

  /**
   * Freeform Face: the cage's border points (round the face's edge), which
   * stay put - picking them moves nothing. Worked out once per cage.
   */
  private locked(): Set<number> {
    if (!this.face) return this.lockedSet;
    if (this.lockedFor !== this.cage) {
      this.lockedFor = this.cage;
      this.lockedSet = new Set(boundaryEdges(this.cage).flat());
    }
    return this.lockedSet;
  }

  enter(): void {
    const view = this.app.view;
    if (this.syms.length) queueMicrotask(() => this.drawSymPlane());
    for (const m of this.symMarks) ((m.renderOrder = 72), (m.visible = false));
    view.overlay.add(this.creaseLines, this.openLines);
    view.overlay.add(this.symPlane, ...this.symMarks, this.surface, this.faceEdges, this.backLines, this.backDots, this.lines, this.dots, this.hoverFill, this.markFill, this.marks, this.markDots, this.hoverMarks, this.hoverDots, this.softDots, this.thick);
    // Editing an existing freeform: hide its finished body while the cage is out.
    if (this.existing) view.setHidden(new Set([...this.app.store.doc.hidden, this.existing.id]));
    // A face: the body itself shows the shape (previewed), not a surface of the cage's own on top of it.
    if (this.face) this.surface.visible = false;
    this.app.setSelection([]);
    // No Cancel: the tick ends the edit, keeping it, and Cancel did the same. (On a phone it stood in the column, and
    // the line showed it as an X beside the tick. Choosing a plane for a new surface has its own Cancel on its line.)
    this.app.ui.setTools([]);
    this.app.ui.setBottom([]);
    if (this.choosingPlane) {
      // Nothing shown yet: the origin planes (and flat faces) to put it on.
      for (const o of [this.surface, this.faceEdges, this.lines, this.dots, this.backLines, this.backDots]) o.visible = false;
      view.setOriginPlanesVisible(true);
      this.app.ui.setHint("Tap a plane or a flat face to put the shape on.");
      // The planes as buttons too (like Sketch): a plane behind a body, or the
      // floor among the three near the origin, is hard to hit with a finger.
      const on = (id: string) => () => {
        const plane = this.app.view.planeOf(id);
        if (plane && this.choosingPlane) this.placeOn({ plane, at: plane.origin });
      };
      this.app.ui.showPanel({
        title: "Freeform surface",
        items: [
          { type: "button", label: "XY (floor)", onClick: on("XY") },
          { type: "button", label: "XZ (front)", onClick: on("XZ") },
          { type: "button", label: "YZ (side)", onClick: on("YZ") },
          ...view.construction.planes.map((c) => ({ type: "button" as const, label: c.name, onClick: on(c.id) })),
        ],
        onCancel: () => this.cancel(),
      });
      return;
    }
    this.startEditing();
  }

  /** Show the cage and the shape, ready to edit. */
  private startEditing(): void {
    // A new box, cylinder or sphere: its size and rows in the card first.
    if (!this.existing && this.primKind && this.primKind !== "plane") {
      const prim = this.primKind;
      const size: Vec3 = prim === "torus" ? [40, 40, 12] : [40, 40, 40];
      this.live = { kind: "shape", prim, size, rows: 2 };
      this.cage = shapeCage(prim, size, 2);
    }
    this.rebuild();
    // A new shape inside another body (or a flat surface, which you'll want to place first): move it as a whole first.
    if (!this.existing && !this.face && (this.surfaceSheet || this.overlapsBodies())) {
      // Grab the whole shape first; point editing starts after it's been moved.
      this.placing = true;
      this.picks = this.cage.verts.map((_, i) => ({ kind: "vert" as const, i }));
      this.drawMarks();
      this.placeGimbal();
    }
    this.panel();
    this.hint();
    if (this.reopen) this.showReopen();
    // A new shape: framed, clear of the card (it used to appear tiny, half under it on a phone).
    if (!this.existing && !this.face) {
      const box = new Box3().setFromPoints(this.cage.verts.map((v) => new Vector3(...v)));
      this.app.view.cam.fit(box, true, this.app.view.coveredInsets());
    }
  }

  /** Does the cage's box overlap any visible body's box? */
  private overlapsBodies(): boolean {
    const lo = [0, 1, 2].map((k) => Math.min(...this.cage.verts.map((v) => v[k])));
    const hi = [0, 1, 2].map((k) => Math.max(...this.cage.verts.map((v) => v[k])));
    const hidden = new Set(this.app.store.doc.hidden);
    return this.app.view.bodyList.some((b) => {
      if (hidden.has(b.id) || !b.positions.length) return false;
      for (let k = 0; k < 3; k++) {
        let mn = Infinity;
        let mx = -Infinity;
        for (let i = k; i < b.positions.length; i += 3) {
          mn = Math.min(mn, b.positions[i]);
          mx = Math.max(mx, b.positions[i]);
        }
        if (mx < lo[k] || mn > hi[k]) return false;
      }
      return true;
    });
  }

  exit(): void {
    this.gone = true;
    const view = this.app.view;
    view.setOriginPlanesVisible(false);
    // (A sprite's geometry is shared by every sprite: only taken off, not disposed.)
    view.overlay.remove(...this.symMarks);
    view.overlay.remove(this.faceEdges);
    view.overlay.remove(this.creaseLines, this.openLines);
    // (They share the front pass's points and lines: disposed with those.)
    view.overlay.remove(this.backLines, this.backDots);
    for (const o of [this.symPlane, this.surface, this.lines, this.dots, this.hoverFill, this.markFill, this.marks, this.markDots, this.hoverMarks, this.hoverDots, this.softDots, this.thick]) {
      view.overlay.remove(o);
      o.geometry.dispose();
    }
    this.gimbal?.dispose();
    this.gimbal = null;
    view.setHidden(new Set(this.app.store.doc.hidden));
    this.app.ui.showPanel(null);
    this.app.ui.setHint(null);
    this.app.ui.setLabel(0, 0, null);
    this.typing.hideBox();
    for (const o of [this.marks, this.hoverMarks, this.faceEdges, this.creaseLines, this.openLines]) {
      o.geometry.dispose();
      view.releaseLineMaterial(o.material);
    }
    view.requestRender();
  }

  private hint(): void {
    if (this.reopen) return this.app.ui.setHint("Opened at this change: type its new value in the box, then the tick (or Enter). The changes after it are done again on top. Esc leaves it as it was.");
    if (this.face) {
      const more = isCoarse ? "tap more to add" : "click more to add";
      return this.app.ui.setHint(
        this.error
          ? `⚠ ${this.error}`
          : this.selectedVerts().length
            ? `Drag the arrows (along the face or out of it), or type; ${more}. Tap empty space to let go.`
            : this.picks.length
              ? "Those are on the face's edge, which stays put - pick points, edges or faces inside it."
              : "Tap the frame's points, edges or faces to pick them, then drag. Its border stays on the face's edge.",
      );
    }
    if (this.fillLoop) return this.app.ui.setHint("Tap a plane or a flat face: walls go straight down to it from the hole's edge, with a flat bottom there. Esc to let go.");
    if (this.fillFaces && this.fillFaces.length === this.cage.faces.length && !isClosed(this.cage)) return this.app.ui.setHint("Tap a plane or a flat face: the surface stays as it is and the space between it and the plane is filled - a solid body. A face of a freeform shape works too: the flat plane lying against it where you tap. Esc to let go.");
    if (this.fillFaces) return this.app.ui.setHint("Tap a plane or a flat face: the picked faces go straight down to it - walls from their outline, with a flat bottom there. A face of a freeform shape works too: the flat plane lying against it where you tap. With every face of an open surface picked, the surface stays and the space under it is filled: a solid body. Esc to let go.");
    if (this.symPicking)
      return this.app.ui.setHint(
        this.symFirst === null
          ? `${this.syms.length ? "Another mirror" : "Symmetry"}: tap a face, then its mirror image on the other side of the shape - the mirror goes midway between them. (Or Mirror across X, Y or Z.)`
          : `${this.syms.length ? "Another mirror" : "Symmetry"}: now tap the face's mirror image on the other side of the shape - the mirror goes midway between them. Esc to stop.`,
      );
    if (this.placing) return this.app.ui.setHint("First drag the arrows to put it in place. Then tap its points, edges or faces to shape it.");
    if (this.live && this.live.kind !== "shape" && this.live.kind !== "sheet") return this.app.ui.setHint("Shape it with its values on the line at the bottom. Tap the model to keep it.");
    if (this.live) return this.app.ui.setHint("Set the size and rows on the line at the bottom, then tap faces to shape it.");
    const more = isCoarse ? "Tap more to add; tap a face again for the one behind it" : "Click more to add; click a face again for the one behind it";
    this.app.ui.setHint(
      this.picks.length
        ? `Drag the arrows (their value box takes an exact value); drag the middle dot onto a cage point, edge or face to put the gimbal there, pointing its way. ${more}. Tap empty space to let go.`
        : `Tap the frame's points, edges or faces to pick them, then drag. Done makes it a body.${this.otherFreeforms() ? " Tap another freeform shape to make it part of this one - then a face on each can be bridged." : ""}`,
    );
  }

  /** About half as big as what is there, as a round number (40 on nothing). */
  private addSize(): number {
    const d = Math.max(0, ...[0, 1, 2].map((k) => Math.max(...this.cage.verts.map((v) => v[k])) - Math.min(...this.cage.verts.map((v) => v[k]))));
    if (!(d > 0)) return 40;
    const p = 10 ** Math.floor(Math.log10(d / 2));
    const m = d / 2 / p;
    return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
  }

  /** Add on the line: a box, cylinder, sphere, torus or surface more, in this freeform. */
  private addShape(prim: CagePrimitive): void {
    const s = this.addSize();
    if (prim === "plane") {
      // A surface: the plane (or flat face) it lies on first, as a new one.
      this.addBase = structuredClone(this.cage);
      this.choosingPlane = true;
      this.picks = [];
      this.drawMarks();
      this.gimbal?.dispose();
      this.gimbal = null;
      const view = this.app.view;
      view.setOriginPlanesVisible(true);
      this.app.ui.setHint("Tap a plane or a flat face to put the new surface on.");
      const on = (id: string) => () => {
        const plane = view.planeOf(id);
        if (plane && this.choosingPlane) this.placeOn({ plane, at: plane.origin });
      };
      this.app.ui.showPanel({
        title: "Add surface",
        items: [
          { type: "button", label: "XY (floor)", onClick: on("XY") },
          { type: "button", label: "XZ (front)", onClick: on("XZ") },
          { type: "button", label: "YZ (side)", onClick: on("YZ") },
          ...view.construction.planes.map((c) => ({ type: "button" as const, label: c.name, onClick: on(c.id) })),
        ],
        onCancel: () => this.stopAddPlane(),
      });
      return;
    }
    this.startLive({ kind: "shape", prim, size: prim === "torus" ? [s, s, s * 0.3] : [s, s, s], rows: 2, base: structuredClone(this.cage) }, true);
    this.note(`Add ${prim}`, false);
    this.app.ui.toast("Added beside the shape: set its size, drag the arrows to put it in place, then tap it to shape it");
  }

  /** Add, Surface given up before its plane was tapped: back to the shape as it was. */
  private stopAddPlane(): void {
    this.addBase = null;
    this.choosingPlane = false;
    this.app.setHover(null);
    this.app.view.setOriginPlanesVisible(false);
    this.panel();
    this.hint();
  }

  private panel(): void {
    if (this.reopen) return this.reopenPanel();
    if (this.addBase) return;
    const n = this.selectedVerts().length;
    const items: PanelItem[] = this.liveItems();
    if (n && (!this.live || this.live.kind === "shape" || this.live.kind === "sheet")) {
      // What the gimbal does: Move, Turn or Scale - nothing more on the line. (Its value box, which stays after letting
      // go, takes the exact value, a phone's too: the X, Y, Z boxes of each, Soft and Place at are gone.)
      if (this.xform === "place") this.xform = "move";
      softRadius = 0;
      // (One cage point alone: Move and Turn only - Scale has nothing to scale on one point. Set to Scale, it is Move.
      // Several, or with edges and faces - a box, Select's Points or All: Scale too. It went whenever any point was
      // among what was picked, and the box picks points.)
      const one = n === 1;
      if (one && this.xform === "scale") ((this.xform = "move"), queueMicrotask(() => this.placeGimbal()));
      // (Scale asks which as it is chosen: Uniform or X Y Z - it was only X Y Z by its handles, the middle ball's
      // uniform scale unsaid.)
      items.push({
        type: "choice",
        options: [{ id: "move", label: "Move" }, { id: "turn", label: "Turn" }, ...(one ? [] : [{ id: "scaleU", label: "Scale: Uniform" }, { id: "scaleXYZ", label: "Scale: X Y Z" }])],
        value: this.xform === "scale" ? (this.scaleUniform ? "scaleU" : "scaleXYZ") : this.xform,
        onChange: (v) => {
          // (The value box the last drag left is that drag's - a move's, a turn's: it goes. A move's box typed into
          // after Scale was chosen moved the points, but its line in History said a scale by 1, and opened from there it
          // was one.)
          if (this.after) this.closeBox();
          if (v === "scaleU" || v === "scaleXYZ") ((this.xform = "scale"), (this.scaleUniform = v === "scaleU"));
          else this.xform = v as typeof this.xform;
          this.panel();
          this.placeGimbal();
        },
      });
    }
    // A phone has no mouse to draw a box round the points: a finger draws it while this is on.
    if (isCoarse && !this.placing && (!this.live || this.live.kind === "shape" || this.live.kind === "sheet"))
      items.push({
        type: "toggle",
        label: "Drag to select",
        value: this.boxByFinger,
        onChange: (on) => {
          boxByFinger = on;
          // (Its switch on the line shows how it is now: it was read once, and stayed as it was however it was set.)
          this.panel();
          this.app.ui.setHint(on ? "Draw a box: to the right it picks what is wholly inside it, to the left all it touches - points, edges and faces, those behind too. Select then keeps only one kind. Two fingers still move the view." : "A finger turns the view again.");
        },
      });
    if (this.face) return this.facePanel(items);
    // Edges picked (only edges): Move / Turn / Scale, Edges (all they can have done to them, one menu), Fill to a
    // plane and Select - nothing more on the line.
    if (!this.live && !this.placing && this.picks.length && this.picks.every((x) => x.kind === "edge")) return this.edgePanel(items, n);
    // Symmetry: with nothing picked, only faces (the first side, or both), or everything (Select all) - not with
    // some of the points or edges.
    if (!this.live && !this.placing && (this.picks.every((x) => x.kind === "face") || this.allPicked())) {
      // Add: one more shape or surface in this freeform, beside what is there - to shape with it, bridge to it or
      // connect to it. (Before Symmetry.)
      items.push({
        type: "choice",
        menu: "Add",
        options: [{ id: "box", label: "Box" }, { id: "cylinder", label: "Cylinder" }, { id: "sphere", label: "Sphere" }, { id: "torus", label: "Torus" }, { id: "plane", label: "Surface" }],
        value: "",
        onChange: (id) => this.addShape(id as CagePrimitive),
      });
      this.symItems(items);
    }
    // Points on an open border picked (two or more along it): new faces beyond them.
    const pickedVerts = this.picks.filter((p): p is Extract<Pick, { kind: "vert" }> => p.kind === "vert").map((p) => p.i);
    // (Not with everything picked - Select all: the line is as on a shape with no hole.)
    const everything = this.allPicked();
    if (pickedVerts.length >= 2 && !this.placing && !this.live && !everything && extendBorder(this.cage, pickedVerts)) {
      items.push({
        type: "button",
        label: "Extend surface",
        icon: "extrude",
        onClick: () => {
          const r = extendBorder(this.cage, pickedVerts);
          if (r) this.changeCage(r.cage, r.verts.map((i) => ({ kind: "vert" as const, i })), "Extend surface");
        },
      });
    }
    const faces = this.picks.filter((p) => p.kind === "face").length;
    // (No Add detail with faces picked: it makes the whole cage finer, not what is picked.)
    const facesPicked = !!faces && !this.placing;
    if (faces && !this.placing) {
      items.push(
        { type: "button", label: `Extrude face${faces > 1 ? "s" : ""}`, icon: "extrude", onClick: () => this.extrudeSelected() },
        { type: "button", label: "Inset", icon: "offset", onClick: () => this.insetSelected() },
        // The picked faces straight down to a plane tapped next: walls from their outline, a flat bottom there - on
        // any shape, open or closed.
        {
          type: "button",
          label: "Fill to a plane…",
          icon: "fill",
          onClick: () => {
            this.fillLoop = null;
            this.fillFaces = this.picks.flatMap((x) => (x.kind === "face" ? [x.f] : []));
            this.app.view.setOriginPlanesVisible(true);
            this.hint();
          },
        },
      );
    }
    if (faces) items.push({ type: "button", label: `Delete face${faces > 1 ? "s" : ""}`, icon: "trash", onClick: () => this.deleteSelectedFaces() });
    // Two faces: a tube between them (a handle, a tunnel) - both open up and join. (Only two apart: two that touch -
    // side by side, or at a corner - can't be bridged, and the button only said so when tapped.)
    const two = faces === 2 ? this.pickedFaces() : [];
    const apart = two.length === 2 && !this.cage.faces[two[0]].some((v) => this.cage.faces[two[1]].includes(v));
    if (apart && !this.placing) {
      // (Right after Inset: at the end of the line, past Fill to a plane and Delete, it was off a narrow screen.)
      const at = items.findIndex((x) => x.type === "button" && x.label === "Fill to a plane…");
      items.splice(at >= 0 ? at : items.length, 0, { type: "button", label: "Bridge faces", icon: "loft", onClick: () => this.bridgeSelectedFaces() });
    }
    // One edge picked: a new loop of points across the faces it runs through.
    const edges = this.picks.filter((p) => p.kind === "edge");
    // Edges picked: made sharp - the surface keeps a crease along them instead of rounding over - or smooth again.
    // (Not an open edge - a hole's rim, a sheet's outline: the surface ends sharp there already, and Sharp edge did
    // nothing to see.)
    const open = new Set(boundaryEdges(this.cage).map(([a, b]) => cageEdgeKey(a, b)));
    const inner = edges.filter((p) => !open.has(cageEdgeKey((p as Extract<Pick, { kind: "edge" }>).e[0], (p as Extract<Pick, { kind: "edge" }>).e[1])));
    if (inner.length && !faces && !this.placing && !this.face) {
      const key = (e: [number, number]) => cageEdgeKey(e[0], e[1]);
      const sharp = new Set((this.cage.creases ?? []).map(key));
      const picked = inner.map((p) => (p as Extract<Pick, { kind: "edge" }>).e);
      const allSharp = picked.every((e) => sharp.has(key(e)));
      const many = picked.length > 1;
      items.push({
        type: "button",
        label: allSharp ? (many ? "Smooth edges" : "Smooth edge") : many ? "Sharp edges" : "Sharp edge",
        icon: "chamfer",
        onClick: () => {
          const drop = new Set(picked.map(key));
          this.setCreases(allSharp ? (this.cage.creases ?? []).filter((e) => !drop.has(key(e))) : [...(this.cage.creases ?? []), ...picked], allSharp ? (many ? "Smooth edges" : "Smooth edge") : many ? "Sharp edges" : "Sharp edge");
          this.app.ui.toast(allSharp ? "Smooth again" : "Sharp: the surface keeps a crease along it (shown orange)");
        },
      });
      // (One edge: the whole loop it is part of, in one tap.)
      if (!many) {
        const loop = edgeLoopOf(this.cage, picked[0][0], picked[0][1], true) ?? [];
        if (loop.length > 1) {
          const loopSharp = loop.every((e) => sharp.has(key(e)));
          items.push({
            type: "button",
            label: loopSharp ? "Smooth loop" : "Sharp loop",
            icon: "chamfer",
            onClick: () => {
              const drop = new Set(loop.map(key));
              this.setCreases(loopSharp ? (this.cage.creases ?? []).filter((e) => !drop.has(key(e))) : [...(this.cage.creases ?? []), ...loop], loopSharp ? "Smooth loop" : "Sharp loop");
              this.app.ui.toast(loopSharp ? "Smooth again" : `Sharp all the way along (${loop.length} edges)`);
            },
          });
        }
      }
    }
    if (edges.length === 1 && !faces && !this.placing) {
      items.push({ type: "button", label: "Add edge loop", icon: "splitLine", onClick: () => this.addEdgeLoop(edges[0].e) });
      // (The other way: the loop this edge is part of taken out, the faces either side of it made one.)
      if (removeEdgeLoop(this.cage, edges[0].e[0], edges[0].e[1]))
        items.push({
          type: "button",
          label: "Remove edge loop",
          icon: "trash",
          onClick: () => {
            const r = removeEdgeLoop(this.cage, edges[0].e[0], edges[0].e[1]);
            if (!r) return this.app.ui.toast("That loop cannot be taken out");
            this.changeCage(r, [], "Remove edge loop");
            this.app.ui.toast("Edge loop removed - the faces either side of it are one");
          },
        });
    }
    // Rim edges of holes picked: one hole → Fill, two facing holes → Bridge.
    // (Not while the whole shape is being placed: then every point is picked. Nor with faces picked - a face beside a
    // hole is shaped as on a shape with no hole - or everything.)
    const loops = this.placing || faces || everything ? [] : this.pickedLoops();
    if (loops.length === 1) items.push({ type: "button", label: "Fill hole", icon: "fill", onClick: () => this.fillHoles(loops) });
    // A hole's rim picked: walls straight down from it to a plane tapped next, and a flat bottom there - only from
    // these edges.
    // (Neither Fill to a plane with a cage point picked: shaping a point, it is not what is asked about.)
    const pointPicked = this.picks.some((x) => x.kind === "vert");
    if (loops.length === 1 && !this.face && !pointPicked)
      items.push({
        type: "button",
        label: "Fill to a plane…",
        icon: "fill",
        onClick: () => {
          this.fillLoop = loops[0];
          this.app.view.setOriginPlanesVisible(true);
          this.hint();
        },
      });
    if (loops.length === 2) items.push({ type: "button", label: "Bridge holes", icon: "loft", onClick: () => this.fillHoles(loops) });
    // Two runs of border edges (two edges, two rows): a strip of faces between them.
    {
      const runs = this.placing || faces || everything ? [] : this.pickedRuns();
      if (runs.length === 2 && !runs.every((r) => r.closed)) items.push({ type: "button", label: "Connect edges", icon: "loft", onClick: () => this.connectRuns(runs) });
    }
    // An open shape can be given a thickness to become a solid - with nothing picked. (With a point, an edge, a face or
    // everything picked, the line is as on a shape with no hole: its Thickness, the way it goes and Round edge were
    // there with a face picked, which is not what is asked about.) Fill to a plane is on this line too, for the whole
    // surface: it stays as it is and the space under it is filled, as with every face of it picked.
    if (!isClosed(this.cage) && !this.picks.length) {
      if (!this.live && !this.placing)
        items.push({
          type: "button",
          label: "Fill to a plane…",
          icon: "fill",
          onClick: () => {
            this.fillLoop = null;
            this.fillFaces = this.cage.faces.map((_, i) => i);
            this.app.view.setOriginPlanesVisible(true);
            this.hint();
          },
        });
      items.push(
        { type: "number", label: "Thickness", value: this.thickness, kind: "length", min: 0, onInput: (v) => (this.rememberSetting("Thickness"), (this.thickness = Math.max(0, v)), this.note("Thickness", false), this.drawThick(), this.panelHint()) },
        // (Named for what it sets - Direction, small over the way chosen: "Up" alone on the line didn't say what went
        // up, and the name alone didn't say which way.)
        { type: "choice", label: "Direction", options: [{ id: "up", label: "Up" }, { id: "down", label: "Down" }, { id: "both", label: "Symmetric" }], value: this.thickSide, onChange: (v) => {
            this.rememberSetting("Direction");
            this.thickSide = v as typeof this.thickSide;
            // A side picked with no thickness yet makes it solid (2 thick), not nothing.
            if (!(this.thickness > 0)) this.thickness = 2;
            this.drawThick();
            this.panel();
          },
        },
        // Its edge rounded over (as drawn), or cut square.
        ...[{
          type: "toggle",
          label: "Round edge",
          value: this.thickRound,
          onChange: (on: boolean) => {
            this.rememberSetting("Round edge");
            this.thickRound = on;
            this.note(on ? "Round edge" : "Square edge", false);
            this.drawThick();
            // (The line made again: its switch is told how it stands once, as the line is made - tapped a second
            // time it said "on" again, and the edge stayed round until the edit was closed and opened.)
            this.panel();
          },
        } as PanelItem],
      );
    }
    items.push(this.selectItem());
    const liveTitle = { shape: "New shape", sheet: "New surface", sweep: "Pulled out", inset: "Inset", bridge: "Bridge" };
    this.app.ui.showPanel({
      title: this.live ? `Freeform · ${liveTitle[this.live.kind]}` : `Freeform${n ? ` · ${n} point${n > 1 ? "s" : ""}` : ""}`,
      items,
      actions: [
        // Twice as many cage points everywhere, same shape (for finer shaping). (Not with a face or a cage point picked.)
        ...(facesPicked || pointPicked ? [] : [{ id: "refine", label: "Add detail", icon: "patternLinear" as const, run: () => this.addDetail() }]),
      ],
      onDone: () => this.tick(),
      // (No Cancel, its X: it closed the edit keeping what was done, as the tick does - the same button twice.)
      enterApplies: true,
    });
  }

  /**
   * The line with edges picked: what the gimbal does, then Edges - a menu of all that can be done to them (Sharp or
   * Smooth edge, Sharp or Smooth loop, Add or Remove edge loop, Fill hole, Bridge holes, Connect edges, and Round edge
   * for a thickened open shape) - Fill to a plane (a hole's rim picked: from it; else the whole surface's) and Select
   * all, which picks every edge. No Thickness, no Symmetry, no Add detail.
   */
  private edgePanel(items: PanelItem[], n: number): void {
    const edges = this.picks.flatMap((x) => (x.kind === "edge" ? [x.e] : []));
    const key = (e: [number, number]) => cageEdgeKey(e[0], e[1]);
    const open = new Set(boundaryEdges(this.cage).map(([a, b]) => key([a, b])));
    const inner = edges.filter((e) => !open.has(key(e)));
    const sharp = new Set((this.cage.creases ?? []).map(key));
    const acts: { id: string; label: string; run: () => void }[] = [];
    if (inner.length) {
      const all = inner.every((e) => sharp.has(key(e)));
      const many = inner.length > 1;
      const label = all ? (many ? "Smooth edges" : "Smooth edge") : many ? "Sharp edges" : "Sharp edge";
      acts.push({
        id: "sharp",
        label,
        run: () => {
          const drop = new Set(inner.map(key));
          this.setCreases(all ? (this.cage.creases ?? []).filter((e) => !drop.has(key(e))) : [...(this.cage.creases ?? []), ...inner], label);
          this.app.ui.toast(all ? "Smooth again" : "Sharp: the surface keeps a crease along it (shown orange)");
        },
      });
      if (!many) {
        const loop = edgeLoopOf(this.cage, inner[0][0], inner[0][1], true) ?? [];
        if (loop.length > 1) {
          const loopSharp = loop.every((e) => sharp.has(key(e)));
          acts.push({
            id: "loop",
            label: loopSharp ? "Smooth loop" : "Sharp loop",
            run: () => {
              const drop = new Set(loop.map(key));
              this.setCreases(loopSharp ? (this.cage.creases ?? []).filter((e) => !drop.has(key(e))) : [...(this.cage.creases ?? []), ...loop], loopSharp ? "Smooth loop" : "Sharp loop");
              this.app.ui.toast(loopSharp ? "Smooth again" : `Sharp all the way along (${loop.length} edges)`);
            },
          });
        }
      }
    }
    // (Every edge picked - Select all: as on a shape with no hole, none of a hole's tools.)
    const everything = this.allPicked();
    const rimPicked = !everything && edges.some((e) => open.has(key(e)));
    // Edges of the open border picked (one or several): the surface goes on beyond them, a new face from each, and
    // the new outer edges are picked - to drag further out.
    // (A button of its own on the line, after Edges: it is what an open edge is picked for.)
    const extend = rimPicked
      ? () => {
          const rim = edges.filter((e) => open.has(key(e)));
          // An edge extended a moment ago is still picked (to be dragged), and a tap on one more adds to it: only
          // the new one is extended - beside the first, joined to it - and both outer edges are picked after. (The
          // first went out once more, the second a step behind it.) Only those from before picked: out again.
          const was = this.extended && this.extended.verts === this.cage.verts.length && this.extended.faces === this.cage.faces.length ? this.extended.keys : null;
          const fresh = was ? rim.filter((e) => !was.has(key(e))) : rim;
          const use = fresh.length && fresh.length < rim.length ? fresh : rim;
          const r = extendBorder(this.cage, [], use);
          if (!r) return;
          const still = new Set(boundaryEdges(r.cage).map(([a, b]) => key([a, b])));
          const seen = new Set<string>();
          const picked = [...(use === rim ? [] : rim.filter((e) => was!.has(key(e)))), ...r.edges].filter((e) => still.has(key(e)) && !seen.has(key(e)) && !!seen.add(key(e)));
          this.changeCage(r.cage, picked.map((e) => ({ kind: "edge" as const, e })), "Extend surface");
          this.extended = { verts: r.cage.verts.length, faces: r.cage.faces.length, keys: new Set(picked.map(key)) };
          this.app.ui.toast("Extended: drag the arrows to pull the new edge further out");
        }
      : null;
    if (edges.length === 1) {
      const e = edges[0];
      acts.push({ id: "addloop", label: "Add edge loop", run: () => this.addEdgeLoop(e) });
      if (removeEdgeLoop(this.cage, e[0], e[1]))
        acts.push({
          id: "rmloop",
          label: "Remove edge loop",
          run: () => {
            const r = removeEdgeLoop(this.cage, e[0], e[1]);
            if (!r) return this.app.ui.toast("That loop cannot be taken out");
            this.changeCage(r, [], "Remove edge loop");
            this.app.ui.toast("Edge loop removed - the faces either side of it are one");
          },
        });
    }
    const loops = everything ? [] : this.pickedLoops();
    // (Fill hole: a button of its own on the line, beside Extend surface - the other thing an open end is picked for.)
    if (loops.length === 2) acts.push({ id: "bridge", label: "Bridge holes", run: () => this.fillHoles(loops) });
    const runs = everything ? [] : this.pickedRuns();
    // Two rows of open edges picked: Connect, a button of its own on the line - faces between the two. On two pieces
    // of the freeform (a shape or surface added beside another) it makes them one piece; on one surface it closes it
    // into a loop (a bent strip's two ends: a band). (It was in Edges for one piece, where it was not found.)
    const piece = runs.length === 2 ? vertPieces(this.cage) : [];
    const across = runs.length === 2 && (piece[runs[0].verts[0]] !== piece[runs[1].verts[0]] || !runs.every((r) => r.closed));
    // Round edge: the thickened wall's open edge - a rim edge picked. (An edge inside the shape: as on a shape with no hole.)
    if (rimPicked && this.thickness > 0)
      acts.push({
        id: "round",
        label: this.thickRound ? "Round edge ✓" : "Round edge",
        run: () => {
          this.rememberSetting("Round edge");
          this.thickRound = !this.thickRound;
          this.note(this.thickRound ? "Round edge" : "Square edge", false);
          this.drawThick();
          this.panel();
        },
      });
    if (acts.length) items.push({ type: "choice", menu: "Edges", options: acts.map(({ id, label }) => ({ id, label })), value: "", onChange: (id) => acts.find((a) => a.id === id)?.run() });
    if (extend) items.push({ type: "button", label: "Extend surface", icon: "extrude", onClick: extend });
    if (across) items.push({ type: "button", label: "Connect", icon: "loft", onClick: () => this.connectRuns(runs) });
    if (loops.length) items.push({ type: "button", label: loops.length > 1 ? "Fill holes" : "Fill hole", icon: "fill", onClick: () => this.fillEach(loops) });
    // Fill to a plane: from a hole's rim picked. (Edges inside the shape: as on a shape with no hole - the whole
    // surface's Fill to a plane is on the line with nothing picked.)
    if (loops.length === 1)
      items.push({
        type: "button",
        label: "Fill to a plane…",
        icon: "fill",
        onClick: () => {
          this.fillFaces = null;
          this.fillLoop = loops[0];
          this.app.view.setOriginPlanesVisible(true);
          this.hint();
        },
      });
    if (this.allPicked()) this.symItems(items);
    items.push(this.selectItem());
    this.app.ui.showPanel({
      title: `Freeform${n ? ` · ${n} point${n > 1 ? "s" : ""}` : ""}`,
      items,
      onDone: () => this.tick(),
      // (No Cancel, its X: it closed the edit keeping what was done, as the tick does - the same button twice.)
      enterApplies: true,
    });
  }

  /** Freeform Face's card: the cage presets, an edge loop, finer detail; nothing that changes the face's outline. */
  private facePanel(items: PanelItem[]): void {
    const f = this.face!;
    if (f.tris.length)
      items.push({
        type: "choice",
        label: "Cells across",
        options: FACE_GRIDS.map((n) => ({ id: String(n), label: String(n) })),
        value: String(f.feature.grid ?? ""),
        onChange: (v) => {
          const laid = layFaceCage(f.tris, f.feature.face.center, faceStepNormal(f.feature), Number(v), !!f.feature.more?.length);
          if (!laid) return this.app.ui.toast("This face's outline won't take a grid that fine");
          const moved = !this.flat();
          f.feature.grid = laid.n;
          this.changeCage({ faces: laid.cage.faces, verts: laid.cage.verts.map((p) => add(f.feature.face.center, p)) }, [], `Grid ${laid.n} across`);
          if (laid.n !== Number(v)) this.app.ui.toast(`This face's outline takes ${laid.n} across at most`);
          else if (moved) this.app.ui.toast("A new grid: the face starts flat again (Undo brings the last one back)");
        },
      });
    const edges = this.picks.filter((p) => p.kind === "edge");
    if (edges.length === 1 && !this.picks.some((p) => p.kind === "face")) items.push({ type: "button", label: "Add edge loop", icon: "splitLine", onClick: () => this.addEdgeLoop(edges[0].e) });
    const n = this.selectedVerts().length;
    this.app.ui.showPanel({
      title: `Freeform Face${n ? ` · ${n} point${n > 1 ? "s" : ""}` : ""}`,
      beta: true,
      items,
      actions: [
        { id: "all", label: "Select all", icon: "pointer", run: () => ((this.picks = this.cage.verts.map((_, i) => ({ kind: "vert" as const, i }))), this.selectionChanged()) },
        { id: "refine", label: "Add detail", icon: "patternLinear", run: () => this.addDetail() },
      ],
      onDone: () => this.tick(),
      // (No Cancel, its X: it closed the edit keeping what was done, as the tick does - the same button twice.)
      enterApplies: true,
    });
  }

  /** Is every cage point still on the face's plane (nothing shaped)? */
  private flat(): boolean {
    const f = this.face!.feature.face;
    // Several faces (a new step): every point still on them.
    const more = this.face!.feature.more;
    if (more?.length) {
      const n = faceStepNormal(this.face!.feature);
      return !this.face!.existing && this.cage.verts.every((v) => Math.abs(toFaces(v, n, this.face!.tris) ?? 1) < 1e-6);
    }
    return this.cage.verts.every((v) => Math.abs(dot(sub(v, f.center), f.normal)) < 1e-9);
  }

  /** The step as it is now (its cage relative to the face's middle). */
  private faceDraft(): FaceFreeformFeature {
    const f = this.face!.feature;
    return { ...f, cage: { faces: structuredClone(this.cage.faces), verts: this.cage.verts.map((v) => sub(v, f.face.center)) } };
  }

  /** The body previewed with the face shaped as the cage is now. */
  private previewFace(): void {
    const draft = this.faceDraft();
    let list = [...this.app.store.features];
    if (this.face?.existing) list = this.withEdit(draft.id, { cage: draft.cage, grid: draft.grid, ...(draft.more ? { more: draft.more } : {}) });
    else list.push(draft);
    void this.app.preview(list).then((r) => {
      if (!r || this.gone) return;
      const e = r.errors.find((x) => x.featureId === draft.id)?.message ?? null;
      if (e !== this.error) ((this.error = e), this.hint());
    });
  }

  private panelHint(): void {
    if (this.face) return this.hint();
    if (!isClosed(this.cage)) this.app.ui.setHint(this.thickness > 0 ? `Done makes a solid ${fmtLen(this.thickness)} thick.` : "Open shape: Done makes a surface. Give it a Thickness to make a solid.");
  }

  /** Holes whose rim edges are all picked (edges, or the points along them). */
  private pickedLoops(): number[][] {
    const verts = new Set(this.selectedVerts());
    const chosen = new Set<string>();
    const border = boundaryEdges(this.cage);
    for (const [a, b] of border) if (verts.has(a) && verts.has(b)) chosen.add(cageEdgeKey(a, b));
    if (!chosen.size) return [];
    // One edge of a hole's rim is enough: the hole is the whole rim it is on. (It took every edge of the rim picked,
    // which nothing said - one edge tapped offered only Add edge loop.)
    // (A hole, not a sheet's own outline: that is most of the sheet's points, and "filling" it would lay a second
    // face over the whole sheet. An outline with every edge picked is still taken, as before.)
    const exact = holeLoops(this.cage, chosen);
    const all = holeLoops(this.cage, new Set(border.map(([a, b]) => cageEdgeKey(a, b))));
    const whole = all.filter((loop) => loop.length * 2 <= this.cage.verts.length && loop.some((a, k) => chosen.has(cageEdgeKey(a, loop[(k + 1) % loop.length]))));
    return [...whole, ...exact.filter((l) => !whole.some((w) => w.length === l.length && w.every((x) => l.includes(x))))];
  }

  /** Picked border edges grouped into runs (edges picked, or the points along them). */
  private pickedRuns(): Chain[] {
    const verts = new Set(this.selectedVerts());
    const picked = new Set(this.picks.flatMap((p) => (p.kind === "edge" ? [cageEdgeKey(p.e[0], p.e[1])] : [])));
    const chosen = new Set<string>();
    for (const [a, b] of boundaryEdges(this.cage)) if (picked.has(cageEdgeKey(a, b)) || (verts.has(a) && verts.has(b) && !picked.size)) chosen.add(cageEdgeKey(a, b));
    return chosen.size ? borderChains(this.cage, chosen) : [];
  }

  private connectRuns(runs: Chain[]): void {
    const edges = (c: Chain) => (c.closed ? c.verts.length : c.verts.length - 1);
    if (runs[0].closed !== runs[1].closed) return this.app.ui.toast("Connect a hole with a hole, or a row of edges with a row");
    if (edges(runs[0]) !== edges(runs[1])) return this.app.ui.toast(`Both sides need the same number of edges (${edges(runs[0])} and ${edges(runs[1])})`);
    const next = connectChains(this.cage, runs[0], runs[1]);
    if (next === "touch") return this.app.ui.toast("These edges can't be connected (they touch each other)");
    if (next === "over") return this.app.ui.toast("These edges already have faces between them");
    if (next === "twist") return this.app.ui.toast("These edges can't be connected: the surface would be joined to itself turned over");
    this.remember();
    this.note("Connect edges");
    this.cage = carryCreases(this.cage, next);
    this.picks = [];
    this.rebuild();
    this.selectionChanged();
    this.panelHint();
  }

  /** A cage change: the new cage, what's picked after it, and a fresh preview (`op`: what it is, for History). */
  private changeCage(next: Cage, picks: Pick[], op?: string): void {
    this.remember();
    if (op) this.note(op);
    this.cage = carryCreases(this.cage, next);
    this.picks = picks;
    this.rebuild();
    this.selectionChanged();
    this.panelHint();
  }

  /** Typical cage edge length (for default sizes). */
  private edgeSize(): number {
    const es = cageEdges(this.cage);
    const t = es.reduce((s, [a, b]) => s + len(sub(this.cage.verts[a], this.cage.verts[b])), 0);
    return t / Math.max(1, es.length);
  }

  private pickedFaces(): number[] {
    return this.picks.flatMap((p) => (p.kind === "face" ? [p.f] : []));
  }

  /** The picked faces lift out a little, with new side faces; they stay picked to drag further. */
  private extrudeSelected(): void {
    const picked = this.pickedFaces();
    if (picked.length === 1) {
      // One face: pulled out in steps, with Length / Bend / Taper sliders.
      const q = this.cage.faces[picked[0]].map((v) => this.cage.verts[v]);
      const size = (len(sub(q[0], q[2])) + len(sub(q[1], q[3]))) / 2 / Math.SQRT2;
      this.startLive({ kind: "sweep", base: this.cage, face: picked[0], steps: 4, length: Math.round(size * 2), bend: 0, taper: 1, size });
      this.app.ui.toast("Pulled out - Length, Bend and Taper on the line at the bottom shape it (a spout: bend it up)");
      return;
    }
    const out = extrudeFaces(this.cage, this.pickedFaces(), this.edgeSize() * 0.4);
    if (!out) return;
    this.changeCage(out.cage, out.faces.map((f) => ({ kind: "face" as const, f })), `Extrude ${out.faces.length} faces`);
    this.app.ui.toast("Extruded - drag the gimbal to pull the faces further (or push them in)");
  }

  /** A smaller face inside each picked one (ringed by new faces), picked to shape on its own. */
  private insetSelected(): void {
    this.startLive({ kind: "inset", base: this.cage, faces: this.pickedFaces(), amount: 0.3 });
  }

  /** A new loop of points across every face the edge's ring runs through; the new points get picked. */
  private addEdgeLoop(e: [number, number]): void {
    const before = this.cage.verts.length;
    const next = insertEdgeLoop(this.cage, e[0], e[1]);
    if (!next) return this.app.ui.toast("No clean loop runs through this edge (its ring of faces crosses itself) - try a neighbouring edge");
    this.changeCage(next, next.verts.slice(before).map((_, k) => ({ kind: "vert" as const, i: before + k })), "Add edge loop");
    this.app.ui.toast("Edge loop added - its new points are picked (drag or scale them)");
  }

  /** The whole cage twice as fine: the shape doesn't change, there's just more to pull. */
  private addDetail(): void {
    if (this.cage.faces.length > 600) return this.app.ui.toast("The cage is fine enough already (it would get slow)");
    this.changeCage(refineCage(this.cage), [], "Add detail");
  }

  private bridgeSelectedFaces(): void {
    const [a, b] = this.pickedFaces();
    if (!bridgeFaces(this.cage, a, b)) return this.app.ui.toast("These two faces can't be bridged: the tube between them would run through the shape's own faces");
    const ca = scale(this.cage.faces[a].reduce((s, v) => add(s, this.cage.verts[v]), [0, 0, 0] as Vec3), 0.25);
    const cb = scale(this.cage.faces[b].reduce((s, v) => add(s, this.cage.verts[v]), [0, 0, 0] as Vec3), 0.25);
    const span = len(sub(ca, cb));
    // Faces looking the same way (two on the back of a can): a handle, arched out.
    // Facing each other (a tunnel): straight across.
    const same = dot(this.faceNormalOf(a), this.faceNormalOf(b)) > 0.3;
    this.startLive({ kind: "bridge", base: this.cage, fa: a, fb: b, arch: same ? Math.round(span * 0.9) : 0, segments: same ? 6 : 1, span });
    this.app.ui.toast(same ? "Bridged into a handle - Arch on the line at the bottom sets how far it reaches out" : "Bridged - the two faces are joined by a tube");
  }

  private faceNormalOf(f: number): Vec3 {
    const [p, q, r, t] = this.cage.faces[f].map((v) => this.cage.verts[v]);
    return norm(cross(sub(r, p), sub(t, q)));
  }

  // ---------------------------------------------------------- live steps

  private startLive(l: Live, placing = false): void {
    this.remember();
    // (A piece added, to be put in place first: from here on, so Undo goes back to before that.)
    if (placing) this.placing = true;
    this.live = l;
    if (!this.applyLive()) {
      this.live = null;
      if (placing) this.placing = false;
      this.past.pop();
      this.app.refreshUndo();
      return;
    }
    const op = l.kind === "sweep" ? "Extrude face" : l.kind === "inset" ? (l.faces.length > 1 ? `Inset ${l.faces.length} faces` : "Inset face") : l.kind === "bridge" ? "Bridge faces" : "";
    if (op) this.note(op);
    this.panel();
    this.hint();
  }

  /** Re-make the live step from its base with the card's current values. */
  private applyLive(): boolean {
    const l = this.live;
    if (!l) return false;
    let next: Cage | null = null;
    let picks: Pick[] = [];
    // (The whole of it picked - moved by the gimbal, its sizes then changed: still picked, the gimbal still on it.)
    const whole = this.placing || this.wholePicked();
    if (l.kind === "shape") {
      next = shapeCage(l.prim, l.size, l.rows);
      if (l.base) next = besideCage(l.base, next);
      const at = l.at;
      if (at) next = { ...next, verts: next.verts.map((v) => add(v, at)) };
      if (l.base) {
        // Added: beside the shape there is (clear of it, on the same floor), all of it picked to be moved into place.
        const r = addCage(l.base, next);
        next = r.cage;
        picks = r.verts.map((i) => ({ kind: "vert" as const, i }));
      } else if (whole) picks = next.verts.map((_, i) => ({ kind: "vert" as const, i }));
    } else if (l.kind === "sheet") {
      const flat = planeCage(l.size, Math.max(1, Math.round(l.rows)));
      next = { faces: flat.faces, verts: flat.verts.map((v) => add(l.at, add(add(scale(l.x, v[0]), scale(l.y, v[1])), scale(l.n, v[2])))) };
      if (l.base) {
        const r = addCage(l.base, next);
        next = r.cage;
        picks = r.verts.map((i) => ({ kind: "vert" as const, i }));
      } else if (whole) picks = next.verts.map((_, i) => ({ kind: "vert" as const, i }));
    } else if (l.kind === "sweep") {
      const r = sweepFace(l.base, l.face, l);
      if (r) ((next = r.cage), (picks = [{ kind: "face", f: r.face }]));
    } else if (l.kind === "inset") {
      const r = insetFaces(l.base, l.faces, l.amount);
      if (r) ((next = r.cage), (picks = r.faces.map((f) => ({ kind: "face" as const, f }))));
    } else {
      next = archBridge(l.base, l.fa, l.fb, l);
      if (!next) this.app.ui.toast("That would twist the handle - try less arch or more segments");
    }
    if (!next) return false;
    // (A live step is made again from the cage it began on: that one's sharp edges, each time.)
    this.cage = "base" in l && l.base ? carryCreases(l.base, next) : next;
    this.picks = picks;
    this.rebuild();
    this.placeGimbal();
    this.drawMarks();
    return true;
  }

  /** The points of the shape whose sizes are on the line: all of the cage, or the piece added to it. */
  private liveVerts(): number[] {
    const l = this.live;
    const from = l && (l.kind === "shape" || l.kind === "sheet") && l.base ? l.base.verts.length : 0;
    return this.cage.verts.map((_, i) => i).filter((i) => i >= from);
  }

  /** All of that shape picked, and nothing else. */
  private wholePicked(): boolean {
    const l = this.live;
    if (!l || (l.kind !== "shape" && l.kind !== "sheet")) return false;
    const want = this.liveVerts();
    const sel = new Set(this.selectedVerts());
    return want.length > 0 && sel.size === want.length && want.every((i) => sel.has(i));
  }

  /**
   * The new shape moved since it was made (the gimbal dragged, a distance typed): its place taken from where its
   * points are now, so its sizes go on from there - changed after a move, it was back where it was made.
   */
  private livePlace(): void {
    const l = this.live;
    if (!l || (l.kind !== "shape" && l.kind !== "sheet")) return;
    const ids = this.liveVerts();
    const mid = (c: Cage, list: number[]) => scale(list.reduce((s, i) => add(s, c.verts[i]), [0, 0, 0] as Vec3), 1 / (list.length || 1));
    const now = mid(this.cage, ids);
    let made: Cage;
    if (l.kind === "shape") {
      made = shapeCage(l.prim, l.size, l.rows);
      if (l.base) made = besideCage(l.base, made);
      if (made.verts.length !== ids.length) return;
      l.at = sub(now, mid(made, made.verts.map((_, i) => i)));
    } else {
      const flat = planeCage(l.size, Math.max(1, Math.round(l.rows)));
      if (flat.verts.length !== ids.length) return;
      const c = mid(flat, flat.verts.map((_, i) => i));
      l.at = sub(now, add(add(scale(l.x, c[0]), scale(l.y, c[1])), scale(l.n, c[2])));
    }
  }

  private setLive(patch: Partial<Record<string, number | Vec3>>): void {
    if (!this.live) return;
    // (A sheet's Centre X / Y / Z typed is its place itself.)
    if (!("at" in patch)) this.livePlace();
    const before = { ...this.live };
    Object.assign(this.live, patch);
    // Not possible (a handle that would twist): stay as it was.
    if (!this.applyLive()) ((this.live = before as Live), this.applyLive());
  }

  private frameTimer = 0;
  /** After a size change: frame the new size (once typing pauses). */
  private frameSoon(): void {
    clearTimeout(this.frameTimer);
    this.frameTimer = window.setTimeout(() => {
      const box = new Box3().setFromPoints(this.cage.verts.map((v) => new Vector3(...v)));
      this.app.view.cam.fit(box, true, this.app.view.coveredInsets());
    }, 500);
  }

  /** The live step's controls, at the top of the card. */
  private liveItems(): PanelItem[] {
    const l = this.live;
    if (!l) return [];
    if (l.kind === "sheet")
      return [
        { type: "number", label: "Width", value: l.size[0], kind: "length", min: 0.01, onInput: (v) => (this.setLive({ size: [v, l.size[1]] as unknown as Vec3 }), this.frameSoon()) },
        { type: "number", label: "Depth", value: l.size[1], kind: "length", min: 0.01, onInput: (v) => (this.setLive({ size: [l.size[0], v] as unknown as Vec3 }), this.frameSoon()) },
        { type: "slider", label: "Faces", value: l.rows, min: 1, max: 8, step: 1, onInput: (v) => this.setLive({ rows: v }) },
        // Where its middle is, from the origin: it lands on the middle of the
        // face tapped, which is rarely a round number (a base plate's top was
        // 1.43 off centre once a bumper ran along one edge) - ΔX / ΔY from there
        // were sums to do.
        ...([0, 1, 2] as const).map((k) => ({
          type: "number" as const,
          label: `Centre ${"XYZ"[k]}`,
          value: Math.round(l.at[k] * 1000) / 1000,
          kind: "length" as const,
          onInput: (v: number) => this.setLive({ at: l.at.map((x, i) => (i === k ? v : x)) as Vec3 }),
        })),
      ];
    if (l.kind === "shape") {
      const round = l.prim !== "box";
      // A ring's tube at most half its diameter across, so it has its hole: thicker, the ring passed through itself
      // (red, and Done refused) - a diameter typed under twice the thickness takes the thickness down with it.
      const tube = (d: number, t: number) => (l.prim === "torus" ? Math.min(t, d * 0.5) : t);
      const out: PanelItem[] = [
        { type: "number", label: round ? "Diameter" : "Width", value: l.size[0], kind: "length", min: 0.01, onInput: (v) => (this.setLive({ size: round ? [v, v, l.prim === "sphere" ? v : tube(v, l.size[2])] : [v, l.size[1], l.size[2]] }), l.prim === "torus" && this.app.ui.updatePanelValues([v, tube(v, l.size[2])]), this.frameSoon()) },
      ];
      if (l.prim === "box") out.push({ type: "number", label: "Depth", value: l.size[1], kind: "length", min: 0.01, onInput: (v) => (this.setLive({ size: [l.size[0], v, l.size[2]] }), this.frameSoon()) });
      // A ring: how thick its tube is, and how many faces round the tube.
      if (l.prim === "torus") {
        out.push({ type: "number", label: "Thickness", value: l.size[2], kind: "length", min: 0.01, onInput: (v) => (this.setLive({ size: [l.size[0], l.size[1], tube(l.size[0], v)] }), this.frameSoon()) });
        out.push({ type: "slider", label: "Rows", value: l.rows, min: 2, max: 6, step: 1, onInput: (v) => this.setLive({ rows: v }) });
      } else if (l.prim !== "sphere") {
        out.push({ type: "number", label: "Height", value: l.size[2], kind: "length", min: 0.01, onInput: (v) => (this.setLive({ size: [l.size[0], l.size[1], v] }), this.frameSoon()) });
        out.push({ type: "slider", label: l.prim === "box" ? "Faces" : "Rows", value: l.rows, min: 1, max: 8, step: 1, onInput: (v) => this.setLive({ rows: v }) });
      }
      return out;
    }
    if (l.kind === "sweep")
      return [
        // (A length like any other: typed and shown in the unit in use. As a slider it was typed in millimetres
        // whatever the unit, and stopped at ten times the face's size.)
        { type: "number", label: "Length", value: l.length, kind: "length", min: 0.01, onInput: (v) => this.setLive({ length: v }) },
        { type: "slider", label: "Bend", value: l.bend, min: -150, max: 150, step: 1, show: (v) => `${v}°`, onInput: (v) => this.setLive({ bend: v }) },
        { type: "slider", label: "Taper", value: l.taper, min: 0.2, max: 2.5, step: 0.05, show: (v) => `${v.toFixed(2)}×`, onInput: (v) => this.setLive({ taper: v }) },
        { type: "slider", label: "Steps", value: l.steps, min: 1, max: 12, step: 1, onInput: (v) => this.setLive({ steps: v }) },
      ];
    // (In percent, as it is shown: typed as a number it was taken as a fraction - 40 gave 90 %, the most there is.)
    if (l.kind === "inset") return [{ type: "slider", label: "Inset", value: Math.round(l.amount * 100), min: 5, max: 90, step: 1, show: (v) => `${Math.round(v)}%`, onInput: (v) => this.setLive({ amount: v / 100 }) }];
    return [
      { type: "number", label: "Arch", value: l.arch, kind: "length", min: 0, onInput: (v) => this.setLive({ arch: v, segments: v > 0 && l.segments < 2 ? 6 : l.segments }) },
      { type: "slider", label: "Segments", value: l.segments, min: 1, max: 12, step: 1, onInput: (v) => this.setLive({ segments: v }) },
    ];
  }

  /**
   * These faces taken out of the cage; back come the edges of the hole they leave, to be picked: what is done next
   * to a hole is most often to its edges (Extend surface, Fill, Connect), and they took a tap each.
   */
  private deleteAndPickHole(faces: number[]): Pick[] {
    const was = this.cage;
    const next = deleteFaces(was, faces);
    // (The points left are numbered again in their old order.)
    const left = [...new Set(was.faces.filter((_, i) => !faces.includes(i)).flat())].sort((a, b) => a - b);
    const now = new Map(left.map((v, i) => [v, i]));
    const open = new Set(boundaryEdges(next).map(([a, b]) => cageEdgeKey(a, b)));
    const seen = new Set<string>();
    const picks: Pick[] = [];
    for (const f of faces)
      for (let k = 0; k < 4; k++) {
        const a = now.get(was.faces[f][k]);
        const b = now.get(was.faces[f][(k + 1) % 4]);
        if (a === undefined || b === undefined) continue;
        const key = cageEdgeKey(a, b);
        if (!open.has(key) || seen.has(key)) continue;
        seen.add(key);
        picks.push({ kind: "edge", e: [a, b] });
      }
    this.cage = next;
    return picks;
  }

  private deleteSelectedFaces(): void {
    const faces = this.picks.flatMap((p) => (p.kind === "face" ? [p.f] : []));
    if (!faces.length) return;
    if (faces.length >= this.cage.faces.length) return this.app.ui.toast("At least one face has to stay");
    this.remember();
    this.note(faces.length > 1 ? `Delete ${faces.length} faces` : "Delete face");
    this.picks = this.deleteAndPickHole(faces);
    this.hovered = null;
    this.rebuild();
    this.selectionChanged();
    this.panelHint();
  }

  /**
   * From the select tool: fill the hole whose rim passes nearest the given
   * points (a tapped edge of the hole). Returns false if there's no hole.
   */
  fillHoleAt(points: Vec3[]): boolean {
    const rim = boundaryEdges(this.cage);
    if (!rim.length) return false;
    const loops = holeLoops(this.cage, new Set(rim.map(([a, b]) => cageEdgeKey(a, b))));
    if (!loops.length) return false;
    // The hole nearest the tap (by its rim points on the smooth surface).
    const sub3 = subdivide(this.cage, 3);
    const near = (loop: number[]) => {
      let best = Infinity;
      for (const q of points) for (const v of loop) best = Math.min(best, Math.hypot(...(sub(sub3.points[v], q) as [number, number, number])));
      return best;
    };
    const loop = loops.reduce((m, l) => (near(l) < near(m) ? l : m), loops[0]);
    this.fillHoles([loop]);
    return true;
  }

  /**
   * Each of these holes closed with faces (a tube's two open ends: a closed shape, a body). A hole with an odd
   * number of edges makes the cage twice as fine first; the holes after it are found again in that cage.
   */
  private fillEach(loops: number[][]): void {
    let cage = this.cage;
    let refined = false;
    let done = 0;
    for (const loop of loops) {
      const now = holeLoops(cage, new Set(boundaryEdges(cage).map(([a, b]) => cageEdgeKey(a, b)))).find((l) => l.includes(loop[0]) && l.includes(loop[1]));
      const filled = now && fillHole(cage, now);
      if (!filled) continue;
      cage = filled.cage;
      refined ||= filled.refined;
      done++;
    }
    if (!done) return this.app.ui.toast(loops.length > 1 ? "Those holes can't be filled" : "That hole can't be filled");
    this.remember();
    this.note(done > 1 ? `Fill ${done} holes` : "Fill hole");
    this.cage = carryCreases(this.cage, cage);
    this.picks = [];
    this.rebuild();
    this.selectionChanged();
    this.panelHint();
    const closed = isClosed(this.cage);
    this.app.ui.toast(`${done > 1 ? "Holes" : "Hole"} filled${refined ? " - the cage got twice as fine for it, the shape stays the same" : ""}${closed ? ". The shape is closed: it will be a solid body" : ""}`);
  }

  private fillHoles(loops: number[][]): void {
    let next: Cage | null;
    if (loops.length === 2) next = bridgeLoops(this.cage, loops[0], loops[1]);
    else {
      const filled = fillHole(this.cage, loops[0]);
      next = filled?.cage ?? null;
      if (filled?.refined) this.app.ui.toast("The cage got twice as fine so this hole could be closed - the shape stays the same");
    }
    if (!next) return this.app.ui.toast(loops.length === 2 ? "Bridging needs two holes with the same number of edges" : "That hole can't be filled");
    this.remember();
    this.note(loops.length === 2 ? "Bridge holes" : "Fill hole");
    this.cage = carryCreases(this.cage, next);
    this.picks = [];
    this.rebuild();
    this.selectionChanged();
  }

  // --------------------------------------------------------------- picking

  private selectedVerts(): number[] {
    const s = new Set<number>();
    for (const p of this.picks) {
      if (p.kind === "vert") s.add(p.i);
      else if (p.kind === "edge") p.e.forEach((i) => s.add(i));
      else this.cage.faces[p.f].forEach((i) => s.add(i));
    }
    const lock = this.locked();
    return [...s].filter((i) => !lock.has(i));
  }

  /** How far along the pointer's ray the smooth surface is (∞ if missed). */
  private surfaceDepth(p: ToolPointer): number {
    return this.surfaceHit(p).d;
  }

  /**
   * The smooth surface under the pointer: how far along its ray, and which cage face that part of it is made from
   * (each cage face is one grid of the surface, in order) - null where that can't be told (off it; a Freeform Face).
   */
  private surfaceHit(p: ToolPointer): { d: number; face: number | null; at?: Vec3 } {
    const view = this.app.view;
    const r = view.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new Vector2((p.x / r.width) * 2 - 1, -(p.y / r.height) * 2 + 1), view.cam.camera);
    const hit = this.ray.intersectObject(this.surface, false)[0];
    if (!hit) return { d: Infinity, face: null };
    const plan = this.shownPlan;
    const per = plan ? 2 * plan.n * plan.n : 0;
    const face = !this.face && plan && per && plan.grids.length === this.cage.faces.length && hit.faceIndex != null ? Math.floor(hit.faceIndex / per) : null;
    return { d: hit.distance, face: face !== null && face < this.cage.faces.length ? face : null, at: [hit.point.x, hit.point.y, hit.point.z] };
  }
  private ray = new Raycaster();

  /**
   * Is a cage point well behind the smooth surface, seen from the eye - along the ray of its own pixel? (Cast from the
   * camera's one position to it, as it was, is the eye's way only in a perspective view: in the flat view each pixel's
   * ray starts at its own place, and points away from the middle of the screen were judged wrongly, on the far side
   * picked and on the near side not.)
   */
  private hiddenPoint(q: Vec3): boolean {
    const view = this.app.view;
    const s = view.toScreen(q);
    if (!s) return false;
    const r = view.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new Vector2((s[0] / r.width) * 2 - 1, -(s[1] / r.height) * 2 + 1), view.cam.camera);
    const L = this.ray.ray.origin.distanceTo(new Vector3(...q));
    const hit = this.ray.intersectObject(this.surface, false)[0]?.distance ?? Infinity;
    const g = this.surface.geometry.boundingSphere;
    const margin = (g?.radius ?? 10) * 0.15;
    return hit < L - margin;
  }

  /**
   * The cage point, edge or (frontmost) face the tap is closest to. Points and
   * edges behind the smooth surface (the far side) don't count.
   */
  private pickAt(p: ToolPointer): Pick | null {
    const view = this.app.view;
    const scr = this.cage.verts.map((v) => view.toScreen(v));
    // Points are drawn on top of everything, and are picked that way too: a
    // generous reach, and one hidden behind the surface still counts (a point
    // in plain view nearby wins over it).
    const tol = Math.max(16, p.tol * 1.8);
    const under = this.surfaceHit(p);
    const wall = under.d;
    // (Over a face of the shape, a point's reach is less: the face in plain view is what is meant there, not a point
    // of the cage beside it.)
    const reachPt = under.face !== null ? Math.max(12, p.tol * 1.2) : tol;
    // How far along the pointer's own ray (where it starts and which way it goes, as the surface's depth was found):
    // measured from the camera's one position instead, in the flat view an edge away from the middle of the screen
    // was taken for behind the surface, and the face under it won - edges couldn't be picked.
    const o = this.ray.ray.origin.toArray() as Vec3;
    const dir = this.ray.ray.direction.toArray() as Vec3;
    const along = (q: Vec3) => dot(sub(q, o), dir);
    // In front of the smooth surface along the tap's ray, give or take a little:
    // a cage edge can lie just millimetres outside the surface (a cylinder's
    // sides), and where along it the tap falls is only estimated - with no
    // allowance, half the edges of a tall cylinder couldn't be picked.
    const reach = (this.surface.geometry.boundingSphere?.radius ?? 10) * 0.08;
    const visible = (q: Vec3) => along(q) < wall + reach;
    let best: { d: number; i: number } | null = null;
    scr.forEach((s, i) => {
      if (!s) return;
      const d = Math.hypot(s[0] - p.x, s[1] - p.y);
      if (d >= reachPt) return;
      const hidden = this.hiddenPoint(this.cage.verts[i]);
      // Behind the shape while the tap lands on it: that's a tap on the near
      // side - the spout's points showing through the can took taps meant for
      // the face in front of them.
      if (hidden && wall < Infinity) return;
      const score = d + (hidden ? tol : 0);
      if (!best || score < best.d) best = { d: score, i };
    });
    let bestE: { d: number; e: [number, number] } | null = null;
    for (const e of cageEdges(this.cage)) {
      const a = scr[e[0]];
      const b = scr[e[1]];
      if (!a || !b) continue;
      const { d, t } = segDist(p.x, p.y, a, b);
      const at = add(this.cage.verts[e[0]], scale(sub(this.cage.verts[e[1]], this.cage.verts[e[0]]), t));
      // (A line a few pixels wide: a mouse's own reach was too little to land on it. Over a face of the shape, only
      // right on it: the cage stands off the surface, and where it curves away its side edges lie over the faces
      // beside them on the screen - with a wider reach they took the pointer off the face in plain view.)
      if (d < (under.face !== null ? Math.max(6, p.tol * 0.6) : Math.max(10, p.tol)) && visible(at) && (!bestE || d < bestE.d)) bestE = { d, e };
    }
    // Faces: the one the smooth surface under the pointer is made from - the face in plain view. Off the surface (a
    // cage face standing out past it), inside the projected quad, the nearest to the camera. (Projected quads overlap
    // where the cage curves away: the nearest of them was often a face beside the one under the pointer.)
    let bestF: { d: number; f: number; mid: number } | null = null;
    if (under.face !== null) {
      const f = this.cage.faces[under.face];
      const m = view.toScreen(scale(f.reduce((s, i) => add(s, this.cage.verts[i]), [0, 0, 0] as Vec3), 0.25));
      bestF = { d: wall, f: under.face, mid: m ? Math.hypot(m[0] - p.x, m[1] - p.y) : Infinity };
    } else this.cage.faces.forEach((f, fi) => {
      const q = f.map((i) => scr[i]);
      if (q.some((s) => !s) || !inPoly(p.x, p.y, q as [number, number][])) return;
      const c = scale(f.reduce((s, i) => add(s, this.cage.verts[i]), [0, 0, 0] as Vec3), 0.25);
      const d = along(c);
      const m = view.toScreen(c);
      if (!bestF || d < bestF.d) bestF = { d, f: fi, mid: m ? Math.hypot(m[0] - p.x, m[1] - p.y) : Infinity };
    });
    // Whichever the tap is closest to: a point, an edge, or the middle of the
    // face under it. (Points always won within a fingertip's reach: on a
    // phone, among a detailed cage, a face's middle couldn't be tapped.)
    const pt = best as { d: number; i: number } | null;
    const ed = bestE as { d: number; e: [number, number] } | null;
    const fc = bestF as { d: number; f: number; mid: number } | null;
    const faceAt = fc ? fc.mid : Infinity;
    // A point gets a few pixels' start on the edges running out of it: a tap a
    // fingertip's wobble from a point lies right on those edges (aiming at the
    // nine inner points of a sheet picked three edges).
    const slack = Math.min(10, p.tol * 0.4);
    if (pt && pt.d <= Math.min((ed?.d ?? Infinity) + slack, faceAt)) return { kind: "vert", i: pt.i };
    if (ed && ed.d < faceAt) return { kind: "edge", e: ed.e };
    if (fc) return { kind: "face", f: fc.f };
    if (pt) return { kind: "vert", i: pt.i };
    return ed ? { kind: "edge", e: ed.e } : null;
  }

  /** Every cage face under the pointer, nearest first. */
  private facesUnder(p: ToolPointer): number[] {
    const view = this.app.view;
    const scr = this.cage.verts.map((v) => view.toScreen(v));
    this.surfaceDepth(p);
    const o = this.ray.ray.origin.toArray() as Vec3;
    const dir = this.ray.ray.direction.toArray() as Vec3;
    const out: { f: number; d: number }[] = [];
    this.cage.faces.forEach((f, fi) => {
      const q = f.map((i) => scr[i]);
      if (q.some((s) => !s) || !inPoly(p.x, p.y, q as [number, number][])) return;
      const c = scale(f.reduce((s, i) => add(s, this.cage.verts[i]), [0, 0, 0] as Vec3), 0.25);
      out.push({ f: fi, d: dot(sub(c, o), dir) });
    });
    return out.sort((a, b) => a.d - b.d).map((x) => x.f);
  }

  /** A hole's rim waiting for the plane its walls go down to (Fill to a plane), or null. */
  private fillLoop: number[] | null = null;
  /** Picked faces waiting for the plane they go down to (Fill to a plane), or null. */
  private fillFaces: number[] | null = null;

  /** Fill to a plane chosen, or let go: the planes hidden again. */
  private endFillPick(): void {
    this.fillLoop = null;
    this.fillFaces = null;
    this.app.setHover(null);
    this.app.view.setOriginPlanesVisible(false);
    this.hint();
  }

  /**
   * A hole's rim taken straight down to a plane: a point on the plane under each of its points (along the plane's
   * normal), a wall face between each rim edge and the one under it, the edges on the plane made sharp, and the hole
   * there closed - flat, as its points all lie on the plane. A cage still: it rounds off where the rim was, and is
   * shaped on as any other.
   */
  private fillRimToPlane(loop: number[], plane: PlaneDef, from: Cage = this.cage, what = "The hole's edge", cap?: { faces: number[][]; verts: Vec3[]; toFrom: (i: number) => number | undefined }): void {
    const n = norm(plane.normal);
    const V = from.verts;
    const ds = loop.map((i) => dot(sub(V[i], plane.origin), n));
    const tol = this.edgeSize() * 1e-3;
    if (ds.some((d) => Math.abs(d) < tol) || !(ds.every((d) => d > 0) || ds.every((d) => d < 0)))
      return this.app.ui.toast(`${what} has to be all on one side of the plane, clear of it - pick a plane under it`);
    const base = V.length;
    const m = loop.length;
    const q = loop.map((_, k) => base + k);
    // (The rim's order runs against its faces' edges: a wall face along it the other way round, as its neighbour.)
    const walls = loop.map((a, k) => [a, loop[(k + 1) % m], q[(k + 1) % m], q[k]] as [number, number, number, number]);
    const next: Cage = withCreases(
      { faces: [...from.faces, ...walls], verts: [...V, ...loop.map((i, k) => sub(V[i], scale(n, ds[k])))] },
      [...(from.creases ?? []), ...q.map((a, k) => [a, q[(k + 1) % m]] as [number, number])],
    );
    // The bottom as the faces above it, each straight under its own: the same rows and columns on the plane, four-sided
    // faces from side to side (not all of them run into one point in the middle). Only where that makes a whole
    // bottom - its border the walls' feet, no face turned over under a surface that curls back on itself.
    if (cap) {
      const foot = new Map(loop.map((v, k) => [v, q[k]]));
      const more: Vec3[] = [];
      const made = new Map<number, number>();
      const under = (i: number): number => {
        const f = cap.toFrom(i);
        if (f !== undefined && foot.has(f)) return foot.get(f)!;
        if (!made.has(i)) {
          made.set(i, base + m + more.length);
          more.push(sub(cap.verts[i], scale(n, dot(sub(cap.verts[i], plane.origin), n))));
        }
        return made.get(i)!;
      };
      const quads = cap.faces.map((f) => f.map(under) as [number, number, number, number]);
      const all = [...next.verts, ...more];
      const uses = new Map<string, number>();
      for (const f of quads) for (let k = 0; k < 4; k++) uses.set(cageEdgeKey(f[k], f[(k + 1) % 4]), (uses.get(cageEdgeKey(f[k], f[(k + 1) % 4])) ?? 0) + 1);
      const border = [...uses].filter(([, c]) => c === 1).map(([e]) => e);
      const feet = new Set(q.map((a, k) => cageEdgeKey(a, q[(k + 1) % m])));
      const turns = quads.map((f) => dot(cross(sub(all[f[2]], all[f[0]]), sub(all[f[3]], all[f[1]])), n));
      const flat = turns.every((t) => t > tol * tol) || turns.every((t) => t < -tol * tol);
      if (flat && border.length === m && border.every((e) => feet.has(e)) && [...uses.values()].every((c) => c <= 2))
        for (const faces of [quads, quads.map((f) => [f[3], f[2], f[1], f[0]] as [number, number, number, number])]) {
          const grid: Cage = withCreases({ faces: [...next.faces, ...faces], verts: all }, next.creases ?? []);
          if (!windingAgrees(grid)) continue;
          this.endFillPick();
          this.changeCage(grid, [], "Fill to a plane");
          return;
        }
    }
    const filled = fillHole(next, q);
    if (!filled) return this.app.ui.toast("That hole can't be filled down to the plane");
    this.endFillPick();
    this.changeCage(carryCreases(next, filled.cage), [], "Fill to a plane");
    if (filled.refined) this.app.ui.toast("The cage got twice as fine so the bottom could be closed - the shape stays the same");
  }

  /**
   * Picked faces taken straight down to a plane (Fill to a plane with faces picked): they go, and from their outline
   * walls run down to the plane, with a flat bottom there - as a hole's rim is filled down to it, so the shape stays
   * one cage to shape on. One patch of faces touching each other (one outline); else it says so.
   */
  private fillFacesToPlane(faces: number[], plane: PlaneDef): void {
    // Every face of an open surface: the surface stays as it is, and the space between it and the plane is filled -
    // walls from its border straight to the plane, a flat bottom there. Closed all round, so a solid body.
    // In a shape of several pieces, the open piece whose faces are all picked (with everything picked: the one open
    // piece). Its faces alone are copied onto the plane. (Every face of one surface beside another piece was refused
    // as not one patch; everything picked on a surface beside a box copied the box's faces too, and fell back to a
    // bottom of faces all run into one point.)
    const pick = new Set(faces);
    const piece = vertPieces(this.cage);
    const border = boundaryEdges(this.cage);
    const full = [...new Set(border.map(([a]) => piece[a]))].filter((p) => this.cage.faces.every((f, i) => piece[f[0]] !== p || pick.has(i)));
    if (full.length && (pick.size === this.cage.faces.length || faces.every((f) => full.includes(piece[this.cage.faces[f][0]])))) {
      if (full.length > 1) return this.app.ui.toast("Fill to a plane takes one surface at a time - pick the faces of one of them");
      const rims = holeLoops(this.cage, new Set(border.filter(([a]) => piece[a] === full[0]).map(([a, b]) => cageEdgeKey(a, b))));
      if (rims.length !== 1) return this.app.ui.toast("This surface has a hole in it - fill the hole first, then Fill to a plane");
      return this.fillRimToPlane(rims[0], plane, this.cage, "The surface", { faces: this.cage.faces.filter((f) => piece[f[0]] === full[0]), verts: this.cage.verts, toFrom: (i) => i });
    }
    const drop = new Set(faces);
    // Their outline: the edges that are edges of just one of them.
    const count = new Map<string, number>();
    for (const f of faces)
      for (let k = 0; k < 4; k++) {
        const e = cageEdgeKey(this.cage.faces[f][k], this.cage.faces[f][(k + 1) % 4]);
        count.set(e, (count.get(e) ?? 0) + 1);
      }
    const rest = deleteFaces(this.cage, faces);
    // (Its points numbered as deleteFaces numbers them: those still used, in order.)
    const used = [...new Set(this.cage.faces.filter((_, i) => !drop.has(i)).flat())].sort((a, b) => a - b);
    const to = new Map(used.map((v, i) => [v, i]));
    // (Not an edge on a hole's rim already: with the face gone it is no edge at all - the hole and theirs are one.)
    const wasOpen = new Set(boundaryEdges(this.cage).map(([a, b]) => cageEdgeKey(a, b)));
    const outline = new Set<string>();
    for (const f of faces)
      for (let k = 0; k < 4; k++) {
        const a = this.cage.faces[f][k];
        const b = this.cage.faces[f][(k + 1) % 4];
        if (count.get(cageEdgeKey(a, b)) === 1 && !wasOpen.has(cageEdgeKey(a, b)) && to.has(a) && to.has(b)) outline.add(cageEdgeKey(to.get(a)!, to.get(b)!));
      }
    // One patch: each face reached from the first across edges they share. (Two meeting only at a corner are not: their
    // outline runs through that corner twice, a figure eight, and was taken for one loop.)
    const seen = new Set([faces[0]]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const f of faces)
        if (!seen.has(f) && [...seen].some((g) => this.cage.faces[f].some((a, k) => {
          const b = this.cage.faces[f][(k + 1) % 4];
          return this.cage.faces[g].some((c, j) => cageEdgeKey(a, b) === cageEdgeKey(c, this.cage.faces[g][(j + 1) % 4]));
        })))
          ((grew = true), seen.add(f));
    }
    const rim = boundaryEdges(rest);
    const loops = holeLoops(rest, new Set(rim.map(([a, b]) => cageEdgeKey(a, b)))).filter((l) => l.some((a, k) => outline.has(cageEdgeKey(a, l[(k + 1) % l.length]))));
    // (The loop takes in their whole outline: a patch round a hole - a ring of faces - has two.)
    const whole = loops.length === 1 && [...outline].every((e) => loops[0].some((a, k) => cageEdgeKey(a, loops[0][(k + 1) % loops[0].length]) === e));
    if (!rest.faces.length || !outline.size || seen.size !== faces.length || !whole) return this.app.ui.toast("Fill to a plane takes faces that touch each other along their edges, all in one patch - pick one patch");
    this.fillRimToPlane(loops[0], plane, rest, "The picked faces' outline", { faces: faces.map((f) => this.cage.faces[f]), verts: this.cage.verts, toFrom: (i) => to.get(i) });
  }

  /** Which plane / flat face is under the pointer (choosing where a new surface goes). */
  private planeAt(p: ToolPointer): { plane: PlaneDef; at: Vec3; sel: Sel } | null {
    const hit = this.app.view.pick(p.x, p.y, { edges: false, vertices: false, planes: true, planesFirst: true, profiles: false, edgeTolPx: 0 });
    if (hit?.kind === "plane") {
      const plane = this.app.view.planeOf(hit.id);
      return plane ? { plane, at: plane.origin, sel: { kind: "plane", id: hit.id } } : null;
    }
    if (hit?.kind === "face") {
      const info = this.app.view.body(hit.body)?.faces[hit.face];
      // On a face: centred on it.
      if (info?.plane) return { plane: info.plane, at: info.center, sel: { kind: "face", body: hit.body, face: hit.face } };
    }
    return null;
  }

  /**
   * Where Fill to a plane's walls go to: a plane or a flat face - or a face of a freeform shape, which is not flat:
   * the flat plane that lies against it where it was tapped (through that point, square to the face). Another
   * freeform body's face, or one of this cage's own (not one of those being filled).
   */
  private fillTargetAt(p: ToolPointer): { plane: PlaneDef; sel: Sel | null } | null {
    const flat = this.planeAt(p);
    if (flat) return flat;
    const own = this.surfaceHit(p);
    const hit = this.app.view.pick(p.x, p.y, { edges: false, vertices: false, planes: false, profiles: false, edgeTolPx: 0 });
    if (hit?.kind === "face" && freeformBodies(this.app.store.features).has(hit.body)) {
      const info = this.app.view.body(hit.body)?.faces[hit.face];
      if (info && len(info.normal) > 1e-9) return { plane: { origin: info.center, xDir: xDirFor(norm(info.normal)), normal: norm(info.normal) }, sel: { kind: "face", body: hit.body, face: hit.face } };
    }
    if (own.face !== null && own.at && !this.fillFaces?.includes(own.face)) {
      const n = this.faceNormalOf(own.face);
      return { plane: { origin: own.at, xDir: xDirFor(n), normal: n }, sel: null };
    }
    return null;
  }

  hover(p: ToolPointer | null): void {
    if (this.fillLoop || this.fillFaces) {
      this.app.setHover(p ? (this.fillTargetAt(p)?.sel ?? null) : null);
      return;
    }
    if (this.choosingPlane) {
      this.app.setHover(p ? (this.planeAt(p)?.sel ?? null) : null);
      return;
    }
    if (this.dragging) return;
    // Symmetry waiting for faces: only a face lights under the pointer.
    if (this.symPicking) {
      const f = p ? this.faceAt(p) : null;
      this.hovered = f === null ? null : { kind: "face", f };
      this.drawMarks();
      return;
    }
    const g = p && this.gimbal?.hit(p);
    this.gimbal?.setHot(g ?? null);
    this.hovered = p && !g ? this.pickAt(p) : null;
    this.app.view.canvas.style.cursor = g ? "grab" : "";
    this.drawMarks();
  }

  tap(p: ToolPointer, count = 1): void {
    // (Opened at a change: only its value and options - what it picked stays picked.)
    if (this.reopen) return;
    if (this.symPicking && !this.choosingPlane) {
      // A face, then its mirror image: the mirror midway between them.
      const f = this.faceAt(p);
      if (f === null) return this.app.ui.toast(this.symFirst === null ? "Tap a face of the shape, then its mirror image on the other side" : "Tap the lit face's mirror image on the other side of the shape");
      if (this.symFirst === null) {
        this.symFirst = f;
        this.drawMarks();
        return this.hint();
      }
      if (f === this.symFirst) return this.app.ui.toast("That is the first face - tap its mirror image on the other side");
      // (Not its mirror image: it said so, and the first face stays lit for another try.)
      this.symFromFaces(this.symFirst, f);
      return;
    }
    if (this.fillLoop || this.fillFaces) {
      const at = this.fillTargetAt(p);
      if (!at) return this.app.ui.toast("Tap a plane, a flat face or a face of a freeform shape for the walls to go to");
      if (this.fillFaces) return this.fillFacesToPlane(this.fillFaces, at.plane);
      return this.fillRimToPlane(this.fillLoop!, at.plane);
    }
    if (this.choosingPlane) {
      const at = this.planeAt(p);
      if (!at) return this.app.ui.toast("Select a plane or a flat face");
      return this.placeOn(at);
    }
    // Tapped again where a face was just picked: the face behind it (a face
    // hidden behind another part - a handle's end behind its own arm - could
    // never be reached). Past the last one, it's dropped.
    this.tapCage(p, count);
  }

  /** The new flat sheet put on a plane or flat face (centred at `at`). */
  private placeOn(at: { plane: PlaneDef; at: Vec3 }): void {
    // The flat sheet (made on XY at the origin) laid onto that plane.
    const x = norm(at.plane.xDir);
    const n = norm(at.plane.normal);
    const y = cross(n, x);
    // Added to a freeform being edited: a piece more of its cage, all of it picked to be moved into place.
    if (this.addBase) {
      // (Onto the shape as it is now, not as it was when Add was tapped: an Undo or Redo while the plane was being
      // chosen was thrown away, the undone change back in the shape under the new surface.)
      const base = structuredClone(this.cage);
      const s = this.addSize();
      this.addBase = null;
      this.choosingPlane = false;
      this.app.setHover(null);
      this.app.view.setOriginPlanesVisible(false);
      this.startLive({ kind: "sheet", size: [s, s], rows: 4, at: at.at, x, y, n, base }, true);
      this.note("Add surface", false);
      return;
    }
    this.cage = { faces: this.cage.faces, verts: this.cage.verts.map((v) => add(at.at, add(add(scale(x, v[0]), scale(y, v[1])), scale(n, v[2])))) };
    // Its size and faces in the card, like a new box (a 50 × 30 pad was a
    // 60 × 60 sheet to be scaled by 0.83 and 0.5).
    this.live = { kind: "sheet", size: [60, 60], rows: 4, at: at.at, x, y, n };
    this.choosingPlane = false;
    this.app.setHover(null);
    this.app.view.setOriginPlanesVisible(false);
    for (const o of [this.surface, this.faceEdges, this.lines, this.dots, this.backLines, this.backDots]) o.visible = true;
    this.startEditing();
  }

  private tapCage(p: ToolPointer, count: number): void {
    const lt = this.lastFaceTap;
    if (lt && Math.hypot(p.x - lt.x, p.y - lt.y) < 14 && performance.now() - lt.t < 4000 && this.picks.some((x) => x.kind === "face" && x.f === lt.f)) {
      const under = this.facesUnder(p);
      const k = under.indexOf(lt.f);
      this.live = null;
      this.picks = this.picks.filter((x) => !(x.kind === "face" && x.f === lt.f));
      if (k >= 0 && k + 1 < under.length) {
        const f = under[k + 1];
        this.picks.push({ kind: "face", f });
        this.lastFaceTap = { x: p.x, y: p.y, t: performance.now(), f };
        this.app.ui.toast(k + 2 < under.length ? "The face behind - tap again for the next one" : "The face behind (tap again to drop it)");
      } else this.lastFaceTap = null;
      this.selectionChanged();
      return;
    }
    // Double-tap on empty space: finish, nothing left picked - its points, edges and faces are there to hover and pick
    // straight away (the whole body was left picked, and a tap on it only let it go). On a point, edge or face it's just
    // quick tapping: keep it picked.
    if (count >= 2) {
      const again = this.pickAt(p);
      if (again) {
        if (!this.picks.some((x) => JSON.stringify(x) === JSON.stringify(again))) {
          this.live = null;
          this.picks.push(again);
          this.selectionChanged();
        }
        return;
      }
      this.done();
      return;
    }
    this.lastFaceTap = null;
    const wasLive = !!this.live;
    this.live = null;
    // A tap while placing: they'd rather edit right away.
    if (this.placing) {
      this.placing = false;
      this.picks = [];
    }
    const hit = this.pickAt(p);
    if (!hit) {
      // Another freeform shape tapped: it is taken into this edit, and what was tapped on it is picked - with what
      // was picked already, so a face on each is two taps away from Bridge faces.
      const other = this.otherFreeformAt(p);
      if (other) {
        // (Refused - it is used by another step: that is said, and stays said. "Nothing picked" came straight after it,
        // in its place.)
        if (!this.takeIn(other)) return;
        const on = this.faceAt(p);
        if (on !== null) this.picks.push({ kind: "face", f: on });
        return this.selectionChanged();
      }
      // Empty space: deselect. With nothing selected it used to finish the
      // whole edit - one stray tap on a phone (meant to deselect) ended it
      // half made. Done, or a double-tap on empty space, finishes.
      if (this.picks.length) return ((this.picks = []), this.selectionChanged());
      this.app.ui.toast("Nothing picked. Done (or a double-tap on empty space) finishes the shape");
      // (A step's sliders still on the line - Extrude's Length, Inset - did nothing any more: the line as it is now.)
      if (wasLive) (this.panel(), this.hint());
      return;
    }
    const key = JSON.stringify(hit);
    const i = this.picks.findIndex((x) => JSON.stringify(x) === key);
    // Each tap adds, as on a body (a mouse too: a point, then an edge, then a face, moved together by the gimbal); a
    // second tap drops it; a tap on empty space lets them all go. (A click had picked that one alone, Shift to add.)
    if (i >= 0) this.picks.splice(i, 1);
    else this.picks.push(hit);
    if (hit.kind === "face" && this.picks.some((x) => x.kind === "face" && x.f === hit.f)) this.lastFaceTap = { x: p.x, y: p.y, t: performance.now(), f: hit.f };
    this.selectionChanged();
  }

  /** The other freeform shape under the pointer that could be taken into this edit, or null. */
  private otherFreeformAt(p: ToolPointer): string | null {
    if (this.face || this.reopen) return null;
    const hit = this.app.view.pick(p.x, p.y, { edges: false, vertices: false, planes: false, profiles: false, edgeTolPx: 0 });
    if (hit?.kind !== "face" || hit.body === this.existing?.id || this.taken.includes(hit.body)) return null;
    const ff = freeformBodies(this.app.store.features).get(hit.body);
    return ff && ff.feature.id === hit.body ? hit.body : null;
  }

  /** Whether the project has another freeform shape that could be taken in. */
  private otherFreeforms(): boolean {
    if (this.face || this.reopen) return false;
    for (const [id, ff] of freeformBodies(this.app.store.features)) if (ff.feature.id === id && id !== this.existing?.id && !this.taken.includes(id) && this.app.view.body(id)) return true;
    return false;
  }

  /** The finished bodies not shown while the cage is out: the one edited, and those taken into it. */
  private hideTaken(): void {
    this.app.view.setHidden(new Set([...this.app.store.doc.hidden, ...(this.existing ? [this.existing.id] : []), ...this.taken]));
  }

  /**
   * Another freeform shape made a piece of this one: its cage where the shape stands now, beside this cage's own.
   * (A shape that other steps use - cut from a body, patterned - stays as it is: it says which step.)
   */
  private takeIn(id: string): boolean {
    const feats = this.app.store.features;
    const ff = freeformBodies(feats).get(id);
    if (!ff) return false;
    const user = feats.find(
      (f) =>
        f.id !== id &&
        !(f.type === "freeformEdit" && f.target === id) &&
        JSON.stringify(f).includes(`"${id}"`) &&
        !(f.type === "transform" && !f.copy && ["move", "scale", "mirror", "scaleXYZ"].includes(f.op.kind)),
    );
    if (user) {
      this.app.ui.toast(`${ff.feature.name} is used by ${user.name}, so it can't be made part of this shape`);
      return false;
    }
    const fwd = (v: Vec3) => applyAffine(ff.m, v);
    // (Mirrored an odd number of times, a shape's faces run the other way round: turned back, to face out where it is,
    // as this cage's do.)
    const flip = mirrors(fwd);
    const fb = applyFreeformEdits([ff.feature])[0] as FreeformFeature;
    const c = fb.cage;
    const piece: Cage = {
      verts: c.verts.map(fwd),
      faces: c.faces.map((f) => (flip ? [f[0], f[3], f[2], f[1]] : [f[0], f[1], f[2], f[3]]) as Cage["faces"][number]),
      ...(c.creases?.length ? { creases: structuredClone(c.creases) } : {}),
    };
    this.remember();
    this.cage = addCage(this.cage, piece).cage;
    // A surface with a thickness taken into a shape that has none: its thickness comes with it (it was kept as a bare
    // surface, no longer a solid). One thickness for the whole shape: this one's, when it has one.
    const ft = fb.thickness ?? 0;
    if (!(this.thickness > 0) && ft > 0) {
      this.thickness = ft;
      this.thickSide = fb.thickSide ?? "up";
      this.thickRound = fb.thickRound ?? false;
    }
    this.taken.push(id);
    this.note(`Join ${ff.feature.name}`, false);
    this.hideTaken();
    this.rebuild();
    this.app.ui.toast(`${ff.feature.name} is part of this shape now: pick a face on each and Bridge faces joins them. Undo takes it out again.`);
    return true;
  }

  /** The shapes taken in go from the project as shapes of their own: their steps, their edits and their own moves. */
  private dropTaken(): void {
    const gone = new Set(this.taken);
    if (!gone.size) return;
    this.app.store.commit((d) => {
      d.features = d.features
        .filter((f) => !gone.has(f.id) && !(f.type === "freeformEdit" && gone.has(f.target)))
        .map((f) => (f.type === "transform" && f.bodies.some((b) => gone.has(b)) ? ({ ...f, bodies: f.bodies.filter((b) => !gone.has(b)) } as TransformFeature) : f))
        .filter((f) => !(f.type === "transform" && !f.bodies.length));
      d.hidden = d.hidden.filter((h) => !gone.has(h));
    });
  }

  private selectionChanged(): void {
    // (Something else picked: the last drag's value box is over, and the gimbal goes to the middle of the new picks -
    // turned as it was.)
    if (this.after) this.closeBox();
    this.pivot = null;
    this.drawMarks();
    this.placeGimbal();
    this.panel();
    this.hint();
  }

  private centroid(ids: number[]): Vec3 {
    return scale(ids.reduce((s, i) => add(s, this.cage.verts[i]), [0, 0, 0] as Vec3), 1 / Math.max(1, ids.length));
  }

  private placeGimbal(): void {
    const ids = this.selectedVerts();
    if (!ids.length) {
      this.gimbal?.dispose();
      this.gimbal = null;
      return;
    }
    // Move: the arrows and planes; Turn: the rings; Scale: the cube-ended handles and the middle.
    if (this.gimbal && this.gimbalFor !== this.xform) (this.gimbal.dispose(), (this.gimbal = null));
    this.gimbalFor = this.xform;
    const parts = this.xform === "turn" ? (q: GimbalPart) => q.kind === "ring" : this.xform === "scale" ? SCALE_PARTS : (q: GimbalPart) => q.kind !== "ring";
    this.gimbal ??= new Gimbal(this.app.view, { axes: this.axes, parts, cubes: this.xform === "scale" });
    this.gimbal.setCenter(this.gimbalAt(ids));
  }

  /** Where the gimbal's middle dot is: put somewhere (and moved along by a move since), else the picked points' middle. */
  private pivotNow(): Vec3 | null {
    const dr = this.dragging ?? this.after;
    return dr ? this.pivotOf(dr) : this.pivot;
  }

  /** Where drag `dr` leaves the gimbal put somewhere: moved along by a move, where it was by a turn or a scale. */
  private pivotOf(dr: Drag): Vec3 | null {
    if (!dr.pivot0) return null;
    return dr.part.kind === "ring" || (this.xform === "scale" && (dr.part.kind === "axis" || dr.part.kind === "center")) ? dr.pivot0 : add(dr.pivot0, dr.d);
  }

  private gimbalAt(ids: number[]): Vec3 {
    return this.pivotNow() ?? this.centroid(ids);
  }

  /**
   * The ways a cage part points, for the gimbal put on it: an edge along it (and square to its faces), a face square
   * to it (and along its longest side), a point square to its faces (and along one of its edges).
   */
  private cageFrame(hit: Pick): Vec3[] | null {
    const V = this.cage.verts;
    const withAll = (ids: number[]) => this.cage.faces.flatMap((f, i) => (ids.every((v) => f.includes(v)) ? [i] : []));
    const normalOf = (fs: number[]) => norm(fs.reduce((s, i) => add(s, this.faceNormalOf(i)), [0, 0, 0] as Vec3));
    let x: Vec3;
    let z: Vec3;
    if (hit.kind === "face") {
      const f = this.cage.faces[hit.f];
      if (!f) return null;
      z = this.faceNormalOf(hit.f);
      x = [0, 1, 2, 3].map((k) => sub(V[f[(k + 1) % 4]], V[f[k]])).reduce((m, e) => (len(e) > len(m) ? e : m));
    } else if (hit.kind === "edge") {
      x = sub(V[hit.e[1]], V[hit.e[0]]);
      z = normalOf(withAll(hit.e));
    } else {
      z = normalOf(withAll([hit.i]));
      const e = cageEdges(this.cage).find((q) => q.includes(hit.i));
      x = e ? sub(V[e[0] === hit.i ? e[1] : e[0]], V[hit.i]) : xDirFor(z);
    }
    if (!(len(z) > 0.5) || !(len(x) > 1e-9)) return null;
    z = norm(z);
    x = norm(x);
    // An edge: its arrow right along it, the one square to its faces made square to that. A face or a point: square
    // to it right, the arrow along its side made square to that.
    if (hit.kind === "edge") {
      z = sub(z, scale(x, dot(z, x)));
      z = len(z) > 1e-9 ? norm(z) : xDirFor(x);
    } else {
      x = sub(x, scale(z, dot(x, z)));
      x = len(x) > 1e-9 ? norm(x) : xDirFor(z);
    }
    return gimbalFrame(x, z);
  }

  // ------------------------------------------------------------ dragging

  /**
   * A drag from empty space: the box - everything of the cage under it is picked, points, edges and faces (those
   * behind too), with Shift / Ctrl added to what's picked. Dragged to the right (blue): what is wholly inside it;
   * to the left (green): all it touches - as on bodies. Select then keeps only the points, edges or faces of it.
   * (It picked points only.)
   */
  box(a: { x: number; y: number }, b: { x: number; y: number }, final: boolean, add: boolean): void {
    if (!final || this.choosingPlane || this.dragging || this.reopen) return;
    const [x0, x1] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
    const [y0, y1] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
    if (x1 - x0 < 3 && y1 - y0 < 3) return;
    const touching = b.x < a.x;
    const scr = this.cage.verts.map((v) => this.app.view.toScreen(v));
    const inside = (q: [number, number] | null | undefined) => !!q && q[0] >= x0 && q[0] <= x1 && q[1] >= y0 && q[1] <= y1;
    const pts = scr.flatMap((q, i) => (inside(q) ? [i] : []));
    const ptIn = new Set(pts);
    const crosses = (i: number, j: number) => !!scr[i] && !!scr[j] && segInRect(scr[i]!, scr[j]!, x0, y0, x1, y1);
    const edges = cageEdges(this.cage).filter(([i, j]) => (touching ? crosses(i, j) : ptIn.has(i) && ptIn.has(j)));
    const faces = this.cage.faces.flatMap((f, k) => {
      if (!touching) return f.every((i) => ptIn.has(i)) ? [k] : [];
      const q = f.map((i) => scr[i]);
      if (q.some((s) => !s)) return [];
      // (A corner inside, a side across it, or the box all inside the face.)
      const hit = f.some((i, m) => crosses(i, f[(m + 1) % 4])) || inPoly(x0, y0, q as [number, number][]);
      return hit ? [k] : [];
    });
    const got: Pick[] = [...pts.map((i) => ({ kind: "vert" as const, i })), ...edges.map((e) => ({ kind: "edge" as const, e })), ...faces.map((f) => ({ kind: "face" as const, f }))];
    if (add) {
      const had = new Set(this.picks.map((p) => JSON.stringify(p)));
      this.picks = [...this.picks, ...got.filter((p) => !had.has(JSON.stringify(p)))];
    } else this.picks = got;
    this.selectionChanged();
  }

  down(p: ToolPointer): boolean {
    if (this.choosingPlane || this.reopen) return false;
    const part = this.gimbal?.hit(p);
    if (!part || !this.gimbal) return false;
    // Another cage point right under the pointer: that's a tap on it, not a drag
    // of the gimbal's middle (arrows and rings still drag).
    if (part.kind === "center" || part.kind === "plane") {
      const hit = this.pickAt(p);
      const sel = new Set(this.selectedVerts());
      if (hit?.kind === "vert" && !sel.has(hit.i)) {
        const s = this.app.view.toScreen(this.cage.verts[hit.i]);
        if (s && Math.hypot(s[0] - p.x, s[1] - p.y) < Math.max(10, p.tol)) return false;
      }
    }
    // Move: the middle dot dragged puts the gimbal somewhere - on a cage point, an edge or a face it snaps there, and
    // let go it points that part's way (as Move/Rotate Faces' does). The points stay; move them by the arrows.
    if (part.kind === "center" && this.xform === "move") {
      if (this.after) this.closeBox();
      this.pivotDrag = true;
      this.pivotFrom = p;
      this.pivotMoved = false;
      this.pivotOn = null;
      this.gimbal.setHot(part);
      return true;
    }
    // One point turned about itself wouldn't move: it turns about the shape's centre instead (unless the gimbal was
    // put somewhere: then about that).
    const ids = this.selectedVerts();
    const center = part.kind === "ring" && ids.length === 1 && !this.pivotNow() ? this.centroid(this.cage.verts.map((_, i) => i)) : this.gimbal.origin;
    // A new shape, all of it moved: its sizes stay on the line - it may not be the size wanted yet. (Turned, scaled
    // or shaped point by point it is no longer the shape those sizes make: they go, as before.)
    const stays = this.xform === "move" && part.kind !== "ring" && this.wholePicked() ? this.live : null;
    this.remember();
    this.live = stays;
    // (Scale: the press's distance from the middle on screen is "as it is" for this drag.)
    const c = this.app.view.toScreen(this.gimbal.origin);
    const r0 = c ? Math.max(24, Math.hypot(p.x - c[0], p.y - c[1])) : 60;
    const pivot0 = this.pivotNow();
    this.dragging = { part, from: p, base: this.cage.verts.map((v) => [...v] as Vec3), center, d: [0, 0, 0], ang: 0, k: [1, 1, 1], r0, soft: this.softWeights(ids, this.cage.verts), pivot0 };
    this.after = null;
    this.gimbal.setHot(part);
    return true;
  }

  /**
   * A picked face pressed and dragged by itself (not by the gimbal): pushed in
   * or pulled out along its own normal - several picked: along their average.
   * (As everywhere else on the model: the thing picked is dragged.)
   */
  dragStart(p: ToolPointer): boolean {
    if (this.dragging || this.reopen || this.choosingPlane || this.symPicking || this.placing || (this.live && this.live.kind !== "shape" && this.live.kind !== "sheet")) return false;
    const hit = this.pickAt(p);
    const faces = this.picks.filter((x): x is Extract<Pick, { kind: "face" }> => x.kind === "face");
    if (hit?.kind !== "face" || !faces.some((x) => x.f === hit.f)) return false;
    const n = norm(faces.reduce((s, x) => add(s, this.faceNormalOf(x.f)), [0, 0, 0] as Vec3));
    if (len(n) < 0.5) return false;
    const ids = this.selectedVerts();
    this.remember();
    const pivot0 = this.pivotNow();
    this.dragging = { part: { kind: "axis", i: 2 }, from: p, base: this.cage.verts.map((v) => [...v] as Vec3), center: this.centroid(ids), d: [0, 0, 0], ang: 0, k: [1, 1, 1], r0: 60, along: n, soft: this.softWeights(ids, this.cage.verts), pivot0 };
    this.after = null;
    return true;
  }

  drag(p: ToolPointer): void {
    if (this.pivotDrag) return this.dragPivot(p);
    const dr = this.dragging;
    if (!dr) return;
    this.typing.track(p);
    if (this.typing.active) return;
    const view = this.app.view;
    const step = niceStep(view.cam.worldPerPixel(view.height) * 4);
    const snap = (v: number) => (p.shift ? v : Math.round(v / step) * step);
    const part = dr.part;
    if (dr.along) {
      const d = snap(axisDrag(view, dr.center, dr.along, dr.from, p));
      this.apply(scale(dr.along, d), 0);
      this.boxAt(p, fmtLen(d));
      return;
    }
    if (this.xform === "scale" && (part.kind === "axis" || part.kind === "center")) {
      const c = view.toScreen(dr.center);
      if (!c) return;
      let f = part.kind === "axis" ? axisFactor(view, dr.center, this.axes[part.i], dr.from, p, dr.r0) : Math.hypot(p.x - c[0], p.y - c[1]) / dr.r0;
      f = Math.max(0.01, p.shift ? f : Math.round(f * 100) / 100);
      this.scaleBy(part.kind === "axis" && !this.scaleUniform ? ([0, 1, 2].map((i) => (i === part.i ? f : 1)) as Vec3) : [f, f, f]);
      this.boxAt(p, `×${f.toFixed(2)}`);
      return;
    }
    if (part.kind === "axis") {
      const dir = this.axes[part.i];
      const d = snap(axisDrag(view, dr.center, dir, dr.from, p));
      this.apply(scale(dir, d), 0);
      this.boxAt(p, fmtLen(d));
    } else if (part.kind === "plane" || part.kind === "center") {
      const n: Vec3 = part.kind === "plane" ? this.axes[part.i] : (view.cam.viewDir().toArray() as Vec3);
      const plane = { origin: dr.center, normal: n, xDir: xDirFor(n) };
      const a = view.rayToPlane(dr.from.x, dr.from.y, plane);
      const b = view.rayToPlane(p.x, p.y, plane);
      if (!a || !b) return;
      const d = sub(b, a);
      this.apply([snap(d[0]), snap(d[1]), snap(d[2])], 0);
      this.boxAt(p, fmtLen(len(dr.d)));
    } else if (part.kind === "ring") {
      const axis = this.axes[part.i];
      if (!view.toScreen(dr.center)) return;
      const deg = ringTurn(view, dr.center, axis, dr.from, p);
      const total = p.shift ? deg : Math.round(deg);
      this.apply([0, 0, 0], total);
      this.boxAt(p, `${total}°`);
    }
  }

  /** The middle dot dragged: onto the cage point, edge or face under the pointer (snapped), or across the screen. */
  private dragPivot(p: ToolPointer): void {
    const view = this.app.view;
    const g = this.gimbal;
    if (!g) return;
    // (A hand's tremble on the dot is no drag of it: as far as a tap may roll elsewhere in the app, a finger's 10 px.
    // At 4 for all, a finger's tap there to let go of the pick moved the dot instead.)
    const f = this.pivotFrom;
    if (!this.pivotMoved && f && Math.hypot(p.x - f.x, p.y - f.y) < (TAP_SLOP[f.type] ?? 4)) return;
    this.pivotMoved = true;
    const hit = this.pickAt(p);
    const V = this.cage.verts;
    let at: Vec3 | null = null;
    if (hit?.kind === "vert") at = V[hit.i];
    else if (hit?.kind === "edge") {
      const a = view.toScreen(V[hit.e[0]]);
      const b = view.toScreen(V[hit.e[1]]);
      const t = a && b ? segDist(p.x, p.y, a, b).t : 0.5;
      at = add(V[hit.e[0]], scale(sub(V[hit.e[1]], V[hit.e[0]]), t));
    } else if (hit?.kind === "face") {
      const f = this.cage.faces[hit.f];
      const c = scale(f.reduce((s, i) => add(s, V[i]), [0, 0, 0] as Vec3), 0.25);
      const n = this.faceNormalOf(hit.f);
      at = view.rayToPlane(p.x, p.y, { origin: c, normal: n, xDir: xDirFor(n) }) ?? c;
    }
    if (!at) {
      const n = view.cam.viewDir().toArray() as Vec3;
      at = view.rayToPlane(p.x, p.y, { origin: g.origin, normal: n, xDir: xDirFor(n) });
    }
    if (!at) return;
    this.pivotOn = hit;
    this.pivot = [...at] as Vec3;
    g.setCenter(at);
    this.hovered = hit;
    this.drawMarks();
    this.app.ui.setLabel(p.x, p.y, hit?.kind === "vert" ? "Centre: on the point" : hit?.kind === "edge" ? "Centre: on the edge" : hit?.kind === "face" ? "Centre: on the face" : "Centre");
  }

  /** Scale the selected points from where the drag began, about the gimbal's middle, by k along its three axes. */
  private scaleBy(k: Vec3): void {
    const dr = this.dragging;
    if (!dr) return;
    dr.k = k;
    const ids = this.selectedVerts();
    for (const i of ids) {
      const v = sub(dr.base[i], dr.center);
      this.cage.verts[i] = this.axes.reduce((q, a, j) => add(q, scale(a, dot(v, a) * k[j])), dr.center);
    }
    this.mirrorMoved(ids);
    this.gimbal?.setCenter(this.gimbalAt(ids));
    this.rebuild();
  }

  /** Move the selected points from where the drag began: translate d, then turn `deg` about the gimbal axis. */
  private apply(d: Vec3, deg: number): void {
    const dr = this.dragging;
    if (!dr) return;
    dr.d = d;
    dr.ang = deg;
    const ids = this.selectedVerts();
    const axis = dr.part.kind === "ring" ? this.axes[dr.part.i] : null;
    const t = (deg * Math.PI) / 180;
    for (const i of ids) {
      let q = dr.base[i];
      if (axis && deg) {
        // Rodrigues' rotation about the axis through the centre.
        const v = sub(q, dr.center);
        const r = add(add(scale(v, Math.cos(t)), scale(cross(axis, v), Math.sin(t))), scale(axis, dot(axis, v) * (1 - Math.cos(t))));
        q = add(dr.center, r);
      }
      this.cage.verts[i] = add(q, d);
    }
    // (The points round them go along with a move, by their share - not with a turn.)
    const soft = dr.soft?.size && !deg ? this.softened(dr.soft, d, dr.base) : [];
    this.mirrorMoved([...ids, ...soft]);
    this.gimbal?.setCenter(this.gimbalAt(ids));
    this.rebuild();
  }

  // ----------------------------------------------------------- symmetry

  /** The cage's size (its box's diagonal): how near two points must be to be one. */
  private cageSize(verts: Vec3[] = this.cage.verts): number {
    return new Box3().setFromPoints(verts.map((v) => new Vector3(...v))).getSize(new Vector3()).length();
  }

  /**
   * Symmetry across this plane - if the shape is the same on both sides of it. Most points without a mirror image
   * across it (more than half): refused, saying so, and false. Some (a detail on one side only): on, and it says how
   * many move alone.
   */
  private setSymmetry(origin: Vec3, normal: Vec3): boolean {
    const n = norm(normal);
    if (len(n) < 0.5) return false;
    const pl: Mirror = { origin, normal: n };
    const size = this.cageSize();
    const tol = Math.max(1e-6, size * 1e-4);
    // (One more: not one that is there already, either way round.)
    if (this.syms.some((s) => Math.abs(Math.abs(dot(s.normal, n)) - 1) < 1e-6 && Math.abs(dot(sub(origin, s.origin), s.normal)) < tol)) {
      this.app.ui.toast("That mirror is there already - tap two other faces, or X, Y or Z", "error");
      return false;
    }
    // (Which point mirrors which across it, from where they are now: on the plane, a point is its own.)
    const { twins, alone } = twinsAcross(pl, this.cage.verts, tol);
    // (X / Y / Z across the middle of the shape's size, on a shape pulled out of true on one side: the mirror stood
    // off the middle, and was put on with nearly every point alone.)
    if (!twins || alone * 2 > this.cage.verts.length) {
      this.app.ui.toast(`The shape is not the same on both sides of that plane - ${alone} of its ${this.cage.verts.length} points have no mirror image across it`, "error");
      return false;
    }
    // (With the ones there: at an angle that never brings a point back where it was, mirrored over and over.)
    const all = [...this.syms, pl];
    if (!mirrorGroup(all, size)) {
      this.app.ui.toast("At that angle to the mirror there the images would repeat without end - pick a plane square to it (or at 45 or 60 degrees)", "error");
      return false;
    }
    this.rememberSetting("Symmetry");
    this.syms = all;
    this.symCache = null;
    this.note("Symmetry", false);
    this.symPicking = false;
    this.symFirst = null;
    this.drawSymPlane();
    this.picks = [];
    this.hovered = null;
    this.selectionChanged();
    const what = all.length > 1 ? `${all.length} mirrors` : "Symmetry on";
    this.app.ui.toast(
      alone
        ? `${what}. ${alone} of the ${this.cage.verts.length} points have no mirror image across the new one and move alone`
        : all.length > 1
          ? `${what}: what you move is mirrored across each of them`
          : "Symmetry on: what you move on one side moves on the other",
    );
    return true;
  }

  /**
   * Symmetry midway between cage faces `a` and `b`, each the other's mirror image: square to the line between their
   * middles, halfway along it - a face and the one across from it, or two side by side. Each corner of one has to land
   * on a corner of the other (the shape symmetric there): else refused, saying so.
   */
  private symFromFaces(a: number, b: number): boolean {
    const fa = this.cage.faces[a];
    const fb = this.cage.faces[b];
    if (!fa || !fb || a === b) return false;
    const ca = this.centroid([...fa]);
    const cb = this.centroid([...fb]);
    const box = new Box3().setFromPoints(this.cage.verts.map((v) => new Vector3(...v)));
    const size = box.getSize(new Vector3()).length();
    const d = sub(cb, ca);
    const n = norm(d);
    const o = scale(add(ca, cb), 0.5);
    // (The same reach as which point mirrors which.)
    const tol = Math.max(1e-6, size * 1e-4);
    const mir = (q: Vec3) => sub(q, scale(n, 2 * dot(sub(q, o), n)));
    const twin =
      len(d) > tol &&
      fa.length === fb.length &&
      fa.every((i) => {
        const w = mir(this.cage.verts[i]);
        return fb.some((j) => {
          const u = this.cage.verts[j];
          return Math.hypot(u[0] - w[0], u[1] - w[1], u[2] - w[2]) <= tol;
        });
      });
    if (!twin) {
      this.app.ui.toast("Those two faces are not mirror images of each other - Symmetry needs a face and its twin on the other side", "error");
      return false;
    }
    return this.setSymmetry(o, n);
  }

  /** Symmetry's switch on the line, and while it waits for its faces, Mirror across X / Y / Z. */
  private symItems(items: PanelItem[]): void {
    items.push({
      type: "toggle",
      label: "Symmetry",
      value: this.syms.length > 0 || this.symPicking,
      onChange: (on) => (on ? this.startSymPick() : this.symOff()),
    });
    // One more plane (up to three), once one is there: picked as the first was.
    if (this.syms.length && this.syms.length < 3 && !this.symPicking) items.push({ type: "button", label: "Add mirror", icon: "mirror", onClick: () => this.startSymPick() });
    if (this.symPicking) {
      // (The middle of its size, not of its points: more detail on one side - an inset face - pulled the mirror
      // towards it, and nothing on the two sides matched.)
      const vs = this.cage.verts;
      const mid = [0, 1, 2].map((k) => (Math.min(...vs.map((v) => v[k])) + Math.max(...vs.map((v) => v[k]))) / 2) as Vec3;
      items.push({ type: "choice", label: "Mirror across", options: [{ id: "x", label: "X" }, { id: "y", label: "Y" }, { id: "z", label: "Z" }], value: "", onChange: (k) => this.setSymmetry(mid, k === "x" ? [1, 0, 0] : k === "y" ? [0, 1, 0] : [0, 0, 1]) });
    }
  }

  /**
   * Select, a menu at the end of the line. Nothing picked: every cage point, every edge or every face. Something
   * picked: only that kind of it is kept - a filter (a box picks all three). All: everything. (It was Select all,
   * which picked every point - or every edge, with edges picked.) The one kind picked is lit.
   */
  private selectItem(): PanelItem {
    const allEdges = cageEdges(this.cage);
    const pts = new Set(this.picks.flatMap((p) => (p.kind === "vert" ? [p.i] : [])));
    const eds = new Set(this.picks.flatMap((p) => (p.kind === "edge" ? [cageEdgeKey(p.e[0], p.e[1])] : [])));
    const fcs = new Set(this.picks.flatMap((p) => (p.kind === "face" ? [p.f] : [])));
    const wholeP = pts.size > 0 && pts.size === this.cage.verts.length;
    const wholeE = eds.size > 0 && eds.size === allEdges.length;
    const wholeF = fcs.size > 0 && fcs.size === this.cage.faces.length;
    const kinds = new Set(this.picks.map((p) => p.kind));
    // (Lit: the one kind picked - kept by it, or picked whole.)
    const value = wholeP && wholeE && wholeF ? "all" : kinds.size !== 1 ? "" : kinds.has("vert") ? "points" : kinds.has("edge") ? "edges" : "faces";
    const points = () => this.cage.verts.map((_, i) => ({ kind: "vert" as const, i }));
    const edges = () => cageEdges(this.cage).map((e) => ({ kind: "edge" as const, e }));
    const faces = () => this.cage.faces.map((_, f) => ({ kind: "face" as const, f }));
    return {
      type: "choice",
      menu: "Select",
      options: [
        { id: "points", label: "Points" },
        { id: "edges", label: "Edges" },
        { id: "faces", label: "Faces" },
        { id: "all", label: "All" },
      ],
      value,
      onChange: (id) => {
        if (id === "all") this.picks = [...points(), ...edges(), ...faces()];
        else if (!this.picks.length) this.picks = id === "points" ? points() : id === "edges" ? edges() : faces();
        else {
          // Something picked (a box over part of the shape): only that kind of it is kept - a filter. None of that kind
          // among it: those its points make (faces picked, then Points: their corners).
          const kind = id === "points" ? "vert" : id === "edges" ? "edge" : "face";
          let kept = this.picks.filter((p) => p.kind === kind);
          if (!kept.length) {
            const on = new Set(this.selectedVerts());
            kept = id === "points" ? [...on].map((i) => ({ kind: "vert" as const, i })) : id === "edges" ? edges().filter((p) => on.has(p.e[0]) && on.has(p.e[1])) : faces().filter((p) => this.cage.faces[p.f].every((i) => on.has(i)));
          }
          if (!kept.length) return this.app.ui.toast(`No ${id} among what is picked`);
          this.picks = kept;
        }
        this.selectionChanged();
      },
    };
  }

  /** Everything picked (Select): every cage point, or every cage edge. */
  private allPicked(): boolean {
    const pts = new Set(this.picks.flatMap((p) => (p.kind === "vert" ? [p.i] : [])));
    if (this.cage.verts.length && pts.size === this.cage.verts.length) return true;
    const edges = cageEdges(this.cage);
    const picked = new Set(this.picks.flatMap((p) => (p.kind === "edge" ? [cageEdgeKey(p.e[0], p.e[1])] : [])));
    return edges.length > 0 && picked.size === edges.length;
  }

  /**
   * Waiting for a mirror's faces (the first plane, or one more). A face picked first: that is the first side - its
   * mirror image is tapped next. Two: the mirror goes midway between them (if they are each other's mirror image;
   * else the first one waits for its own).
   */
  private startSymPick(): void {
    const fs = this.picks.flatMap((p) => (p.kind === "face" ? [p.f] : []));
    if (fs.length === 2 && this.symFromFaces(fs[0], fs[1])) return;
    this.symPicking = true;
    this.symFirst = fs.length ? fs[0] : null;
    // (Nothing picked meanwhile: no gimbal over what is being tapped.)
    this.picks = [];
    this.hovered = null;
    this.selectionChanged();
  }

  /** No longer waiting for a mirror's faces (Esc, a right-click): the planes there stay. */
  private stopSymPick(): void {
    this.symPicking = false;
    this.symFirst = null;
    this.hovered = null;
    this.drawMarks();
    this.panel();
    this.hint();
  }

  /** Symmetry off: every plane gone. */
  private symOff(): void {
    if (this.syms.length) this.rememberSetting("Symmetry off");
    this.syms = [];
    this.symCache = null;
    this.drawSymPlane();
    this.stopSymPick();
  }

  /** The cage face under the pointer: the one the smooth surface there is made from, else the one picking finds. */
  private faceAt(p: ToolPointer): number | null {
    const f = this.surfaceHit(p).face;
    if (f !== null) return f;
    const h = this.pickAt(p);
    return h?.kind === "face" ? h.f : null;
  }

  /**
   * After points moved: their mirror images follow - across each plane, and across them together; a point on a plane
   * stays on it (on two, on their line). Which point is which one's image: from where they were before the change
   * (worked out once a change, then kept for its drag).
   */
  private mirrorMoved(ids: number[]): void {
    if (!this.syms.length || !ids.length) return;
    const base = this.dragging?.base ?? this.past[this.past.length - 1]?.cage.verts ?? this.cage.verts;
    if (base.length !== this.cage.verts.length) return;
    if (!this.symCache || this.symCache.perms[0]?.size !== base.length) {
      const size = this.cageSize(base);
      const group = mirrorGroup(this.syms, size);
      if (!group) return;
      this.symCache = { group, perms: mirrorPerms(group, base, Math.max(1e-6, size * 1e-4)) };
    }
    mirrorMove(this.symCache.group, this.symCache.perms, this.cage.verts, ids);
  }

  /** The symmetry planes, each a see-through square round the shape with its mark. */
  private drawSymPlane(): void {
    const g = this.symPlane.geometry;
    this.symMarks.forEach((m, k) => (m.visible = k < this.syms.length));
    if (!this.syms.length) {
      g.setAttribute("position", new BufferAttribute(new Float32Array(0), 3));
      this.app.view.requestRender();
      return;
    }
    const r = this.cageSize() * 0.6 + 1;
    const q: number[] = [];
    this.syms.forEach((s, k) => {
      const n = s.normal;
      const u = xDirFor(n);
      const w = cross(n, u);
      const P = (a: number, b: number) => add(s.origin, add(scale(u, a * r), scale(w, b * r)));
      q.push(...[P(-1, -1), P(1, -1), P(1, 1), P(-1, -1), P(1, 1), P(-1, 1)].flat());
      // Its mark at a corner (the symmetry symbol), so it reads as a mirror, not a plane of the model.
      const m = this.symMarks[k];
      if (!m) return;
      m.position.set(...P(-0.97, 0.97));
      m.scale.set(2 * r * PLANE_MARK_SIZE, 2 * r * PLANE_MARK_SIZE, 1);
    });
    g.setAttribute("position", new BufferAttribute(new Float32Array(q), 3));
    g.computeBoundingSphere();
    this.symPlane.renderOrder = 66;
    this.app.view.requestRender();
  }

  /**
   * A second finger came down (to turn or zoom the view): the drag begun on the gimbal or the picked faces is taken
   * back, and nothing is tapped. (Let go as a drop, a press on the gimbal that had not moved yet picked or unpicked
   * what lay under it, and one that had kept its half move as a change.)
   */
  breakOff(): void {
    if (this.pivotDrag) {
      this.pivotDrag = false;
      this.pivotFrom = null;
      this.pivotOn = null;
      this.hovered = null;
      this.app.ui.setLabel(0, 0, null);
      this.gimbal?.setHot(null);
      this.drawMarks();
      return;
    }
    if (!this.dragging) return;
    this.dragging = null;
    this.typing.reset();
    this.typing.hideBox();
    this.app.ui.setLabel(0, 0, null);
    this.gimbal?.setHot(null);
    // (The press kept the shape as it was, as a step to undo: that is where it goes back to.)
    const prev = this.past.pop();
    if (prev) this.restore(prev);
    this.placeGimbal();
  }

  /** `keep`: the value box stays (let go of the drag); Enter typed into it finishes it, box and all. */
  up(_p?: ToolPointer, keep = true): void {
    if (this.pivotDrag) {
      this.pivotDrag = false;
      // Pressed and let go without dragging it: a tap on what is under it, as on the gimbal's other parts. (The dot
      // sits on what is picked - a point, the middle of an edge or a face - and a tap there to let go of it, or for
      // the face behind, did nothing.)
      const from = this.pivotFrom;
      this.pivotFrom = null;
      if (!this.pivotMoved && from) {
        this.gimbal?.setHot(null);
        if (this.pickAt(from)) this.tap(from);
        return;
      }
      this.app.ui.setLabel(0, 0, null);
      this.hovered = null;
      this.drawMarks();
      // Put on a cage point, edge or face: the arrows turn to point its way (nothing: they stay as they are).
      const frame = this.pivotOn ? this.cageFrame(this.pivotOn) : null;
      this.pivotOn = null;
      if (frame && !frame.every((a, i) => dot(a, this.axes[i]) > 1 - 1e-9)) {
        this.axes = frame;
        this.gimbal?.dispose();
        this.gimbal = null;
        // (Made again with the new ways, where the dot was put: the pivot.)
        this.placeGimbal();
        this.app.ui.toast(frame === GIMBAL_AXES ? "The arrows point along X, Y and Z again" : "The arrows now point the way that part does");
      } else this.gimbal?.setHot(null);
      return;
    }
    const dr = this.dragging;
    const moved = !!this.dragging && (len(this.dragging.d) > 0 || this.dragging.ang !== 0 || this.dragging.k.some((x) => x !== 1));
    const from = this.dragging?.from;
    // A press on the gimbal that moved nothing isn't a step to undo…
    if (this.dragging && !moved) (this.past.pop(), this.app.refreshUndo());
    this.dragging = null;
    // …it's a tap on what's under it: the gimbal's arrows lie over the faces
    // next to the picked one, and picking the four faces of a cap one after
    // another only ever got the first.
    if (from && !moved && !this.typing.active && this.pickAt(from)) {
      this.typing.reset();
      this.app.ui.setLabel(0, 0, null);
      this.typing.hideBox();
      this.gimbal?.setHot(null);
      this.tap(from);
      return;
    }
    // (A move carries the gimbal, put somewhere, along with the points.)
    if (moved && dr?.pivot0) this.pivot = this.pivotOf(dr);
    if (moved && dr && !this.placing) this.noteDrag(dr);
    this.typing.reset();
    this.app.ui.setLabel(0, 0, null);
    // Let go after moving: the value box stays where it was, to type the exact value (or a variable) after all - it
    // does the same drag again, to that. (It went with the drag.)
    if (keep && moved && dr && this.boxP && !this.placing) {
      this.after = dr;
      this.typing.box(this.boxP, this.boxText, this.targetFor(dr, true));
    } else this.typing.hideBox();
    this.gimbal?.setHot(null);
    // (Let go while putting the new shape in place: the arrows stay, to move it again. A tap on the shape is what
    // goes on to its points, edges and faces - the arrows went at the first move, and it could not be moved twice.)
    this.placeGimbal();
    // (The line drawn again for where the drag left the points.)
    if (moved) this.panel();
  }

  /** What a typed value does to the drag under way. */
  private dragTarget(): DragTypingTarget | null {
    return this.dragging ? this.targetFor(this.dragging, false) : null;
  }

  /**
   * What a value typed for drag `dr` does: the drag done again from where it began, to that value - while it is under
   * way, or (`after`) in the box it left once let go. A move along one way (an arrow, picked faces pushed) keeps a
   * variable or formula typed there: the points it moves follow it.
   */
  private targetFor(dr: Drag, after: boolean): DragTypingTarget {
    const part = dr.part;
    const run = (f: () => void) => {
      if (this.dragging === dr) return f();
      const was = this.dragging;
      this.dragging = dr;
      try {
        f();
      } finally {
        this.dragging = was;
      }
      this.placeGimbal();
    };
    const commit = this.reopen ? () => this.finishReopen() : after ? () => this.closeBox() : () => this.up(undefined, false);
    // (Opened at a change from History: its value only - a variable is typed where it was made.)
    const vars = !this.face && !this.reopen;
    if (this.xform === "scale" && (part.kind === "axis" || part.kind === "center")) {
      const ks = (v: number): Vec3 => (part.kind === "axis" && !this.scaleUniform ? ([0, 1, 2].map((i) => (i === part.i ? v : 1)) as Vec3) : [v, v, v]);
      // (ƒx as a move's box has: a variable or formula typed, the points follow it. It had none.)
      return {
        kind: "number",
        vars,
        apply: (v, text) => {
          if (!(v > 0)) return;
          run(() => this.scaleBy(ks(v)));
          if (!this.reopen) this.linkScale(dr, ks, v, text);
          this.syncG(dr);
        },
        commit,
        cancel: () => run(() => this.scaleBy([1, 1, 1])),
      };
    }
    if (part.kind === "ring") return { kind: "angle", apply: (v) => (run(() => this.apply([0, 0, 0], v)), this.syncG(dr)), commit, cancel: () => run(() => this.apply([0, 0, 0], 0)) };
    // (Faces pushed by themselves go along their normal - typed, they went along the gimbal's third arrow instead.)
    const u = dr.along ?? (part.kind === "axis" ? this.axes[part.i] : len(dr.d) > 1e-9 ? norm(dr.d) : null);
    return {
      kind: "length",
      vars: !!u && vars,
      apply: (v, text) => {
        if (!u) return;
        run(() => this.apply(scale(u, v), 0));
        if (!this.reopen) this.linkMove(dr, u, v, text);
        this.syncLog(dr);
        this.syncG(dr);
      },
      commit,
      cancel: () => run(() => this.apply([0, 0, 0], 0)),
    };
  }

  /** The value box left by a drag let go: away (picked again, a new drag, Enter in it). */
  private closeBox(): void {
    this.typing.hideBox();
    if (this.after?.pivot0) this.pivot = this.pivotOf(this.after);
    this.after = null;
  }

  /**
   * A move typed with a variable or formula (`text`): the points it moves (soft ones their share, mirrored ones
   * mirrored) follow it from now on - each one's move for one unit of it kept with the shape. A plain number: they
   * don't (a variable typed before for this drag is let go).
   */
  private linkMove(dr: Drag, u: Vec3, v: number, text: string | undefined): void {
    this.follows = this.follows.filter((x) => x.drag !== dr);
    const e = text?.trim() ?? "";
    if (this.face || !isExpression(e)) return;
    // (Moved one unit that way and back to the value: what each point did is its share.)
    const moves = this.unitMoves(dr, u, v);
    const id = `m${Date.now().toString(36)}${Math.round(Math.random() * 1e6).toString(36)}`;
    if (moves.length) this.follows.push({ fo: { moves, distance: v, at: v, key: this.keptKey(), id }, expr: e, drag: dr });
  }

  /**
   * A scale typed with a variable or formula (`text`): the points it moves follow it from now on, as a move's do. A
   * scale moves each point by its distance from the middle times the factor less one - so for each one more of the
   * factor, by that distance: what each point does for one more is kept with the shape (mirrored ones mirrored). A plain
   * number: they don't (a variable typed before for this drag is let go).
   */
  private linkScale(dr: Drag, ks: (v: number) => Vec3, v: number, text: string | undefined): void {
    this.follows = this.follows.filter((x) => x.drag !== dr);
    const e = text?.trim() ?? "";
    if (this.face || !isExpression(e)) return;
    const was = this.dragging;
    this.dragging = dr;
    const moves: [number, number, number, number][] = [];
    try {
      // (Scaled one more and back to the value: what each point did is its share.)
      this.scaleBy(ks(v + 1));
      const up = this.cage.verts.map((q) => [...q] as Vec3);
      this.scaleBy(ks(v));
      const inv = this.place.inv;
      up.forEach((q, i) => {
        const b = this.cage.verts[i];
        if (!b || len(sub(q, b)) < 1e-12) return;
        const m = sub(inv(q), inv(b));
        moves.push([i, m[0], m[1], m[2]]);
      });
    } finally {
      this.dragging = was;
    }
    const id = `s${Date.now().toString(36)}${Math.round(Math.random() * 1e6).toString(36)}`;
    if (moves.length) this.follows.push({ fo: { moves, distance: v, at: v, key: this.keptKey(), id }, expr: e, drag: dr });
  }

  dragKey(e: KeyboardEvent): boolean {
    const t = this.dragTarget();
    return !!t && this.typing.key(e, t);
  }

  /** The drag's value in a box by the pointer (type into it while dragging). */
  private boxAt(p: ToolPointer, text: string): void {
    const t = this.dragTarget();
    this.boxP = p;
    this.boxText = text;
    if (t) this.typing.box(p, text, t);
  }

  /** The cage's sharp edges set to these (a step to undo). */
  private setCreases(list: [number, number][], op?: string): void {
    this.remember();
    if (op) this.note(op);
    this.cage = withCreases(this.cage, list);
    this.rebuild();
    this.panel();
  }

  /** How much of a move each unpicked point within the Soft distance of a picked one takes: 1 beside it, 0 at that distance. */
  private softWeights(ids: number[], verts: Vec3[]): Map<number, number> {
    const out = new Map<number, number>();
    if (!(softRadius > 0) || this.face) return out;
    const picked = new Set(ids);
    for (let j = 0; j < verts.length; j++) {
      if (picked.has(j)) continue;
      let d = Infinity;
      for (const i of ids) d = Math.min(d, len(sub(verts[j], verts[i])));
      if (d >= softRadius) continue;
      const u = 1 - (d / softRadius) ** 2;
      out.set(j, u * u);
    }
    return out;
  }

  /** Move the soft points by their share of `d` from where they were; those moved. */
  private softened(weights: Map<number, number>, d: Vec3, base: Vec3[]): number[] {
    for (const [j, w] of weights) if (base[j]) this.cage.verts[j] = add(base[j], scale(d, w));
    return [...weights.keys()];
  }

  // ---------------------------------------------------------------- undo

  /** Keep the cage as it is now, before a change (Undo goes back to it). */
  private remember(): void {
    this.live = null;
    this.symCache = null;
    this.past.push({ cage: structuredClone(this.cage), picks: structuredClone(this.picks), follows: this.follows.slice(), log: structuredClone(this.log), placing: this.placing, taken: this.taken.slice(), thick: this.thickNow(), syms: this.syms.slice() });
    if (this.past.length > 100) this.past.shift();
    this.future = [];
    this.app.refreshUndo();
  }
  /**
   * Keep things as they are before a setting changes (Thickness, Direction, Round edge, a mirror): Undo goes back to
   * it. A new shape's size boxes stay. A value typed on in the same box is the same step.
   */
  private rememberSetting(what: string): void {
    if (this.settingStep?.what === what && this.settingStep.at === this.past.length) return;
    const live = this.live;
    this.remember();
    this.live = live;
    this.settingStep = what === "Thickness" ? { what, at: this.past.length } : null;
  }
  private settingStep: { what: string; at: number } | null = null;
  private thickNow(): Thick {
    return { thickness: this.thickness, thickSide: this.thickSide, thickRound: this.thickRound };
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }
  undo(): boolean {
    const prev = !this.dragging && this.past.pop();
    if (!prev) return false;
    this.live = null;
    // (A Thickness typed after this is a step of its own, not more of the one typed before: it was, and Redo then
    // brought back what was undone over it.)
    this.settingStep = null;
    this.future.push({ cage: structuredClone(this.cage), picks: structuredClone(this.picks), follows: this.follows.slice(), log: structuredClone(this.log), placing: this.placing, taken: this.taken.slice(), thick: this.thickNow(), syms: this.syms.slice() });
    this.restore(prev);
    return true;
  }
  redo(): boolean {
    const next = !this.dragging && this.future.pop();
    if (!next) return false;
    this.live = null;
    this.settingStep = null;
    this.past.push({ cage: structuredClone(this.cage), picks: structuredClone(this.picks), follows: this.follows.slice(), log: structuredClone(this.log), placing: this.placing, taken: this.taken.slice(), thick: this.thickNow(), syms: this.syms.slice() });
    this.restore(next);
    return true;
  }
  private restore(st: { cage: Cage; picks: Pick[]; follows?: Follow[]; log?: FreeformLog; placing?: boolean; taken?: string[]; thick?: Thick; syms?: Mirror[] }): void {
    this.cage = st.cage;
    if (st.taken && st.taken.join() !== this.taken.join()) {
      this.taken = st.taken;
      this.hideTaken();
    }
    // (A shape taken in brings its thickness to one that had none: taken out again, that goes too. It stayed, and
    // Done gave the surface a thickness it never had. The thickness, its way and its edge, and the mirrors, are as they
    // were too: they were not taken back by Undo.)
    if (st.thick) ({ thickness: this.thickness, thickSide: this.thickSide, thickRound: this.thickRound } = st.thick);
    if (st.syms) {
      this.syms = st.syms.slice();
      this.symCache = null;
      this.drawSymPlane();
    }
    this.picks = st.picks;
    // (Whether a piece was still being put in place then. Undo straight after Add left that on with nothing to
    // place: the wrong hint, no Add or face and edge tools, drags not listed in History.)
    if (st.placing !== undefined) this.placing = st.placing;
    if (st.follows) this.follows = st.follows;
    if (st.log) this.log = st.log;
    this.rebuild();
    this.selectionChanged();
    this.panelHint();
    this.app.refreshUndo();
  }

  // --------------------------------------------------------------- drawing

  /** The plan the preview mesh was last built from (same layout: refill in place). */
  private shownPlan: SubdivPlan | null = null;
  private crossing = false;
  private crossTimer = 0;
  private crossAt = 0;

  /** Does the shape pass through itself? Red surface + a hint if so (kept cheap while dragging). */
  private checkCrossing(): void {
    const run = () => {
      this.crossAt = performance.now();
      this.crossTimer = 0;
      const was = this.crossing;
      this.crossing = selfCrossings(this.cage, this.cage.faces.length > 150 ? 1 : 2, 1).length > 0;
      (this.surface.material as MeshStandardMaterial).color.setHex(this.crossing ? 0xe06c6c : 0xb9c6dc);
      if (this.crossing !== was) {
        if (this.crossing) this.app.ui.setHint("The shape passes through itself here - pull the point back (it can't become a body like this).");
        else this.hint();
      }
      this.app.view.requestRender();
    };
    if (performance.now() - this.crossAt > 150) return run();
    if (!this.crossTimer) this.crossTimer = window.setTimeout(run, 150);
  }

  private rebuild(): void {
    this.shapeVersion++;
    this.checkCrossing();
    // The same smooth surface the body will have (points on the limit surface),
    // from weights kept per layout: while points are dragged or a slider moves,
    // the buffers are refilled in place (~0.3 ms, it was ~21 ms for a
    // watering can - 70–100 ms a finger move on a phone).
    const plan = cachedPlan(this.cage, 3);
    const g = this.surface.geometry;
    if (plan !== this.shownPlan) {
      this.shownPlan = plan;
      const pos = applyPlan(plan, this.cage.verts);
      const tri = planIndices(plan);
      g.setAttribute("position", new BufferAttribute(pos, 3));
      g.setAttribute("normal", new BufferAttribute(smoothNormals(pos, tri), 3));
      g.setIndex(new BufferAttribute(tri, 1));
      // The faces' outlines: each face's grid border, once per shared edge.
      this.faceEdgeIdx = faceBorders(plan);
    } else {
      const pa = g.getAttribute("position") as BufferAttribute;
      const na = g.getAttribute("normal") as BufferAttribute;
      applyPlan(plan, this.cage.verts, pa.array as Float32Array);
      smoothNormals(pa.array as Float32Array, g.getIndex()!.array as Uint32Array, na.array as Float32Array);
      pa.needsUpdate = true;
      na.needsUpdate = true;
    }
    g.computeBoundingSphere();
    this.pull.value = (g.boundingSphere?.radius || 10) * 0.1;
    this.sheetLines();
    const edges = cageEdges(this.cage).flatMap(([a, b]) => [...this.cage.verts[a], ...this.cage.verts[b]]);
    setPositions(this.lines, edges);
    setPositions(this.dots, this.cage.verts.flat());
    this.drawThick();
    this.drawMarks();
    if (this.face) this.previewFace();
  }

  /** The cage faces' outlines on the smooth surface (each face's grid border). */
  private sheetLines(): void {
    const sp = this.surface.geometry.getAttribute("position")?.array as Float32Array | undefined;
    if (!sp) return;
    const fe: number[] = new Array(this.faceEdgeIdx.length * 3);
    this.faceEdgeIdx.forEach((v, k) => ((fe[k * 3] = sp[v * 3]), (fe[k * 3 + 1] = sp[v * 3 + 1]), (fe[k * 3 + 2] = sp[v * 3 + 2])));
    setLines(this.faceEdges, fe);
    // (While a new surface's plane is still being chosen: not shown yet.)
    this.faceEdges.visible = this.surface.visible && fe.length > 0;
    // Its open edges, where the surface ends. (Not a face being shaped: that one ends on the body's own edges.)
    const oe: number[] = [];
    if (!this.face) for (const [a, b] of this.rimEdges()) oe.push(sp[a * 3], sp[a * 3 + 1], sp[a * 3 + 2], sp[b * 3], sp[b * 3 + 1], sp[b * 3 + 2]);
    setLines(this.openLines, oe);
    this.openLines.visible = this.surface.visible && oe.length > 0;
  }

  /** The surface's triangle edges that only one triangle has: its open edges (found once for each layout). */
  private rimEdges(): [number, number][] {
    const idx = this.surface.geometry.getIndex();
    if (!idx) return [];
    if (this.rimFor !== this.shownPlan) {
      this.rimFor = this.shownPlan;
      const I = idx.array as ArrayLike<number>;
      const count = new Map<string, [number, number, number]>();
      for (let k = 0; k < I.length; k += 3)
        for (let j = 0; j < 3; j++) {
          const a = I[k + j];
          const b = I[k + ((j + 1) % 3)];
          const key = a < b ? `${a},${b}` : `${b},${a}`;
          const was = count.get(key);
          if (was) was[2]++;
          else count.set(key, [a, b, 1]);
        }
      this.rim = [...count.values()].filter((e) => e[2] === 1).map(([a, b]) => [a, b] as [number, number]);
    }
    return this.rim;
  }

  /** The thickness on an open shape, drawn (nothing for a closed one, a Freeform Face, or no thickness). */
  private drawThick(): void {
    const t = this.thickness;
    const g = this.surface.geometry;
    const pa = g.getAttribute("position") as BufferAttribute | undefined;
    const na = g.getAttribute("normal") as BufferAttribute | undefined;
    const idx = g.getIndex();
    const on = !this.face && t > 0 && !!pa && !!na && !!idx && !isClosed(this.cage) && this.surface.visible;
    this.thick.visible = on;
    // (With the wall shown, the thin surface's edge is inside it.)
    if (on) this.openLines.visible = false;
    // (The thin surface in it hidden while the wall shows - its edge stood out of a rolled one. Still there to pick by.)
    (this.surface.material as MeshStandardMaterial).visible = !on;
    // (The faces' outlines go where the wall is: on the thin surface they were inside it, or showed through it in
    // dashes where they met its side.)
    if (!on) return (this.sheetLines(), this.app.view.requestRender());
    // Rolled over: the closed cage the body is built from, smoothed - what Done makes, exactly.
    if (this.thickRound) {
      const sc = roundWallCage(this.cage, t, this.thickSide);
      const plan = cachedPlan(sc, 3);
      const pos = applyPlan(plan, sc.verts);
      const tri = planIndices(plan);
      const tg = this.thick.geometry;
      tg.setAttribute("position", new BufferAttribute(pos, 3));
      tg.setAttribute("normal", new BufferAttribute(smoothNormals(pos, tri), 3));
      tg.setIndex(new BufferAttribute(tri, 1));
      tg.computeBoundingSphere();
      // The faces' outlines on it: both sides of the wall and round its edge (each face of the closed cage's grid border).
      const fb = faceBorders(plan);
      const fe: number[] = new Array(fb.length * 3);
      fb.forEach((v, k) => ((fe[k * 3] = pos[v * 3]), (fe[k * 3 + 1] = pos[v * 3 + 1]), (fe[k * 3 + 2] = pos[v * 3 + 2])));
      setLines(this.faceEdges, fe);
      return this.app.view.requestRender();
    }
    const P = pa!.array as Float32Array;
    const N = na!.array as Float32Array;
    const I = idx!.array as ArrayLike<number>;
    const n = P.length / 3;
    this.rimEdges();
    // (As the body is made: along the normals up, against them down, half each way both.)
    const s0 = this.thickSide === "up" ? 0 : this.thickSide === "down" ? -t : -t / 2;
    const pos = new Float32Array(n * 6);
    for (let i = 0; i < n; i++)
      for (let c = 0; c < 3; c++) {
        pos[3 * i + c] = P[3 * i + c] + N[3 * i + c] * s0;
        pos[3 * (n + i) + c] = P[3 * i + c] + N[3 * i + c] * (s0 + t);
      }
    const tri: number[] = [];
    let all: Float32Array;
    for (let k = 0; k < I.length; k += 3) tri.push(I[k], I[k + 2], I[k + 1], n + I[k], n + I[k + 1], n + I[k + 2]);
    // Square (rolled is drawn above): the rim with points of its own, so it turns a sharp corner at each skin.
    {
      all = new Float32Array(pos.length + this.rim.length * 12);
      all.set(pos);
      let m = 2 * n;
      for (const [a, b] of this.rim) {
        for (const i of [a, b, n + b, n + a]) all.set(pos.subarray(3 * i, 3 * i + 3), 3 * (m++));
        tri.push(m - 4, m - 3, m - 2, m - 4, m - 2, m - 1);
      }
    }
    const tg = this.thick.geometry;
    tg.deleteAttribute("normal");
    tg.setAttribute("position", new BufferAttribute(all, 3));
    tg.setIndex(tri);
    tg.computeVertexNormals();
    tg.computeBoundingSphere();
    // The faces' outlines on both sides of the wall.
    const fe: number[] = [];
    for (const k of [s0, s0 + t])
      for (const v of this.faceEdgeIdx) fe.push(P[3 * v] + N[3 * v] * k, P[3 * v + 1] + N[3 * v + 1] * k, P[3 * v + 2] + N[3 * v + 2] * k);
    setLines(this.faceEdges, fe);
    this.app.view.requestRender();
  }

  private drawMarks(): void {
    const seg = (ps: Pick[]) =>
      ps.flatMap((p) => {
        const V = this.cage.verts;
        // (A pick of a part the cage no longer has - a face just deleted: nothing to mark.)
        if (p.kind === "edge") return V[p.e[0]] && V[p.e[1]] ? [...V[p.e[0]], ...V[p.e[1]]] : [];
        if (p.kind === "face") {
          const f = this.cage.faces[p.f];
          if (!f) return [];
          return f.flatMap((i, k) => [...V[i], ...V[f[(k + 1) % 4]]]);
        }
        return [];
      });
    const pts = (ps: Pick[]) => ps.flatMap((p) => (p.kind === "vert" && this.cage.verts[p.i] ? [...this.cage.verts[p.i]] : []));
    setLines(this.creaseLines, (this.cage.creases ?? []).flatMap(([a, b]) => (this.cage.verts[a] && this.cage.verts[b] ? [...this.cage.verts[a], ...this.cage.verts[b]] : [])));
    // (Symmetry's first face, lit as picked while its mirror image is tapped.)
    const lit: Pick[] = this.symPicking && this.symFirst !== null && this.cage.faces[this.symFirst] ? [...this.picks, { kind: "face", f: this.symFirst }] : this.picks;
    setLines(this.marks, seg(lit));
    setPositions(this.markDots, pts(this.picks));
    // The points a move takes along by Soft, shown before it is made (changing Soft showed nothing).
    // (Worked out again only when the shape, the picks, Soft or the way changed: this runs on every hover move.)
    const key = `${this.shapeVersion}|${softRadius}|${this.xform}|${!!this.dragging}|${JSON.stringify(this.picks)}`;
    if (key !== this.softShown) {
      this.softShown = key;
      const soft = !this.dragging && (this.xform === "move" || this.xform === "place") ? [...this.softWeights(this.selectedVerts(), this.cage.verts).keys()] : [];
      setPositions(this.softDots, soft.flatMap((j) => [...this.cage.verts[j]]));
    }
    const h = this.hovered ? [this.hovered] : [];
    setLines(this.hoverMarks, seg(h));
    setPositions(this.hoverDots, pts(h));
    // Picked faces filled (two triangles each).
    const fill = lit.flatMap((p) => {
      if (p.kind !== "face" || !this.cage.faces[p.f]) return [];
      const [a, b, c, d] = this.cage.faces[p.f].map((i) => this.cage.verts[i]);
      return [...a, ...b, ...c, ...a, ...c, ...d];
    });
    const fg = this.markFill.geometry;
    fg.setAttribute("position", new BufferAttribute(new Float32Array(fill), 3));
    fg.computeBoundingSphere();
    // The face under the pointer, pale (not one already picked: that one is lit already).
    const hv = this.hovered;
    const hf = hv?.kind === "face" && this.cage.faces[hv.f] && !lit.some((x) => x.kind === "face" && x.f === hv.f) ? this.cage.faces[hv.f].map((i) => this.cage.verts[i]) : null;
    const hg = this.hoverFill.geometry;
    hg.setAttribute("position", new BufferAttribute(new Float32Array(hf ? [...hf[0], ...hf[1], ...hf[2], ...hf[0], ...hf[2], ...hf[3]] : []), 3));
    hg.computeBoundingSphere();
    this.app.view.requestRender();
  }

  // ------------------------------------------------------------- finishing

  /** Right-click: let go of the picked points/edges/faces; then finish (keeping the shape). */
  context(): void {
    if (this.dragging) return;
    if (this.symPicking) return this.stopSymPick();
    if (this.addBase) return this.stopAddPlane();
    if (this.picks.length) return ((this.picks = []), this.selectionChanged());
    if (this.choosingPlane) return this.cancel();
    this.done();
  }

  key(e: KeyboardEvent): boolean {
    if (this.reopen && e.key === "Escape") return (this.cancel(), true);
    if (this.reopen && e.key === "Enter") return (this.finishReopen(), true);
    if (e.key === "Escape") {
      if (this.addBase) return (this.stopAddPlane(), true);
      if (this.fillLoop || this.fillFaces) return (this.endFillPick(), true);
      if (this.symPicking) return (this.stopSymPick(), true);
      // A shape being put in place (all of it picked): let go, where it is, to shape - as a tap does. (Its picks went
      // and it stayed in placing, with only Select on the line.)
      if (this.placing && this.picks.length) {
        this.live = null;
        this.placing = false;
        this.picks = [];
        this.selectionChanged();
        this.app.ui.setHint("Now shape it: tap its points, edges or faces, then drag. The tick makes it a body.");
        return true;
      }
      if (this.picks.length) ((this.picks = []), this.selectionChanged());
      else this.cancel();
      return true;
    }
    // Still choosing where it goes: nothing to finish yet.
    if (e.key === "Enter" && this.choosingPlane) return true;
    if (e.key === "Enter") return (this.tick(), true);
    if ((e.key === "Delete" || e.key === "Backspace") && !this.face && this.picks.some((p) => p.kind === "face")) return (this.deleteSelectedFaces(), true);
    if (e.key.toLowerCase() === "a" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      return this.selectAll();
    }
    return false;
  }

  /** Ctrl+A: every point of the cage. (The app takes Ctrl+A before the tool's keys: it asks for this.) */
  selectAll(): boolean {
    this.picks = this.cage.verts.map((_, i) => ({ kind: "vert" as const, i }));
    this.selectionChanged();
    return true;
  }

  /**
   * The tick. A new shape still being sized or put in place: its size and place are kept and it is there to shape
   * straight away - its points, edges and faces to pick. The tick once more (or on anything else) saves and closes.
   */
  private tick(): void {
    if (!this.existing && !this.face && !this.choosingPlane && (this.placing || this.live?.kind === "shape" || this.live?.kind === "sheet")) {
      this.live = null;
      this.placing = false;
      this.picks = [];
      this.selectionChanged();
      this.app.ui.setHint("Now shape it: tap its points, edges or faces, then drag. The tick again makes it a body.");
      return;
    }
    this.done();
  }

  /** Save and close; returns the body id. */
  private done(): string | null {
    if (selfCrossings(this.cage, 2, 1).length) {
      this.app.ui.toast("The shape passes through itself (shown red) - pull the point back first", "error");
      return null;
    }
    if (this.face) {
      if (this.error) {
        this.app.ui.toast(this.error, "error");
        return null;
      }
      const f = this.faceDraft();
      // A new step that shapes nothing: no step at all.
      if (this.face.existing) this.saveEdit(f.id, { cage: f.cage, grid: f.grid, ...(f.more ? { more: f.more } : {}) });
      else if (!this.flat() || f.more?.length) this.app.store.add(f); // (several faces: made one smooth surface even as laid)
      this.app.setTool(null);
      return f.face.body;
    }
    // Stored where it was made: later move steps in History still apply on top.
    const cage = { faces: this.turned ? this.cage.faces.map(turnFace) : structuredClone(this.cage.faces), verts: this.cage.verts.map(this.place.inv), ...(this.cage.creases?.length ? { creases: structuredClone(this.cage.creases) } : {}) };
    const open = !isClosed(cage);
    const local = (s: Mirror) => {
      const o = this.place.inv(s.origin);
      return { origin: o, normal: norm(sub(this.place.inv(add(s.origin, s.normal)), o)) };
    };
    const symmetry = this.syms[0] ? local(this.syms[0]) : undefined;
    const symmetryMore = this.syms.length > 1 ? this.syms.slice(1).map(local) : undefined;
    // Its moves that follow a variable (made for this cage: an edge loop added since, they are dropped) - kept also
    // when there are none left, so those of an edit before are not put back.
    const key = cageKey(cage);
    const kept = this.follows.filter((x) => x.fo.key === key);
    const follow = kept.length || this.existing?.follow?.length ? kept.map((x) => x.fo) : undefined;
    const followExprs = follow ? Object.fromEntries(kept.map((x, k) => [`follow.${k}.distance`, x.expr])) : undefined;
    // (A surface closed up - its edges connected, its holes filled - is a surface no more: a solid, a freeform body.)
    const state = { surface: (this.surfaceSheet && open) || undefined, thickness: open && this.thickness > 0 ? this.thickness : undefined, thickSide: open && this.thickness > 0 ? this.thickSide : undefined, thickRound: open && this.thickness > 0 ? this.thickRound : undefined, symmetry, symmetryMore, follow };
    // (An edit names what it turns off - see FreeformEditFeature.patch.unset.)
    const unset = this.existing ? Object.entries(state).filter(([k, v]) => v === undefined && k !== "follow").map(([k]) => k) : [];
    const extra = { ...state, ...(unset.length ? { unset } : {}) };
    let id: string;
    // (The shapes taken in going and this one kept: one step to undo.)
    const one = {};
    mergingCommits(one, () => this.dropTaken());
    if (this.existing) {
      id = this.existing.id;
      // Opened and closed with nothing changed (from Edit Freeform beside a pick, say): no step for it in History.
      if (!sameFreeform(this.existing, { cage, ...extra })) mergingCommits(one, () => this.saveEdit(id, { cage, ...extra }, followExprs));
    } else {
      const f: FreeformFeature = { ...this.app.store.newIdentity("freeform", isClosed(cage) ? "Freeform" : "Freeform surface"), type: "freeform", cage, ...extra, ...(this.log.length ? { log: structuredClone(this.log) } : {}), ...(followExprs && Object.keys(followExprs).length ? { exprs: followExprs } : {}) };
      mergingCommits(one, () => this.app.store.add(f));
      id = f.id;
    }
    // Left open with no thickness: a surface, which nothing solid can be done with - said as it is made, with the ways on.
    if (open && !(this.thickness > 0)) this.app.ui.toast("This is an open surface, not a solid yet. Edit Freeform to give it a Thickness or fill its hole - or Fill to Plane.");
    this.app.setTool(null);
    return id;
  }

  private cancel(): void {
    this.app.setTool(null);
  }

  /** Select the cage element under the pointer (used when a tap on the body opens the tool). */
  /**
   * Delete the cage faces under picked body geometry (from the select tool):
   * a face → its patch; an edge or a point → every patch that touches it.
   * The shape opens up, so the Thickness choice shows.
   */
  deleteAt(points: Vec3[], kind: "face" | "edge" | "vertex"): void {
    const sub3 = subdivide(this.cage, 3);
    const n = sub3.n;
    const size = Math.max(1e-9, ...[0, 1, 2].map((k) => Math.max(...this.cage.verts.map((v) => v[k])) - Math.min(...this.cage.verts.map((v) => v[k]))));
    const dist3 = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const doomed = new Set<number>();
    for (const q of points) {
      if (kind === "face") {
        let best = -1;
        let bd = Infinity;
        sub3.grids.forEach((g, f) => {
          const d = dist3(sub3.points[g[n >> 1][n >> 1]], q);
          if (d < bd) [bd, best] = [d, f];
        });
        if (best >= 0) doomed.add(best);
        continue;
      }
      // Patches whose rim passes through the edge / point.
      const rim = sub3.grids.map((g) => {
        let d = Infinity;
        for (let i = 0; i <= n; i++)
          for (const [a, b] of [[0, i], [n, i], [i, 0], [i, n]]) d = Math.min(d, dist3(sub3.points[g[a][b]], q));
        return d;
      });
      const min = Math.min(...rim);
      rim.forEach((d, f) => d < min + size * 0.01 && doomed.add(f));
    }
    if (!doomed.size) return;
    if (doomed.size >= this.cage.faces.length) return this.app.ui.toast("At least one face has to stay");
    this.remember();
    this.note(doomed.size > 1 ? `Delete ${doomed.size} faces` : "Delete face");
    this.picks = this.deleteAndPickHole([...doomed]);
    this.hovered = null;
    this.rebuild();
    this.selectionChanged();
    this.app.ui.toast("The shape is no longer closed: give it a Thickness to make a solid, or Done for a surface.");
    this.panelHint();
  }

  selectAt(p: ToolPointer): void {
    const hit = this.pickAt(p);
    if (!hit) return;
    this.picks = [hit];
    this.selectionChanged();
  }

  /**
   * Faces, edges and points of the finished shape picked before Edit Freeform opened: the cage's own, every one (only
   * the one tapped last was). A face by the patch of the smooth surface nearest its middle (each cage face is one
   * patch); a point by the cage point whose place on the surface it is (a corner of its faces' patches); an edge by the
   * cage edge between the points at its two ends. False when none could be told.
   */
  selectFrom(q: { faces: Vec3[]; edges: [Vec3, Vec3][]; verts: Vec3[] }): boolean {
    const plan = this.shownPlan;
    if (this.face || !plan || plan.grids.length !== this.cage.faces.length) return false;
    const pos = this.surface.geometry.getAttribute("position").array as ArrayLike<number>;
    const P = (k: number): Vec3 => [pos[3 * k], pos[3 * k + 1], pos[3 * k + 2]];
    const n = plan.n;
    const r = this.surface.geometry.boundingSphere?.radius ?? 10;
    // Where each cage point lies on the surface: the patch corner that it weighs most in. (The corner nearest to it
    // was taken first: where the cage stands well off the surface that was often a neighbour's.)
    const { ptr, idx, w } = plan.rows;
    const limit = new Map<number, Vec3>();
    for (const g of plan.grids)
      for (const k of [g[0][0], g[0][n], g[n][0], g[n][n]]) {
        let top = -1;
        let tw = -Infinity;
        for (let j = ptr[k]; j < ptr[k + 1]; j++) if (w[j] > tw) ((tw = w[j]), (top = idx[j]));
        if (top >= 0 && !limit.has(top)) limit.set(top, P(k));
      }
    const pointAt = (x: Vec3): number => {
      let best = -1;
      let bd = r * 0.2;
      for (const [i, p] of limit) {
        const d = len(sub(p, x));
        if (d < bd) ((bd = d), (best = i));
      }
      return best;
    };
    const picks: Pick[] = [];
    const add = (p: Pick) => {
      if (!picks.some((x) => JSON.stringify(x) === JSON.stringify(p))) picks.push(p);
    };
    for (const c of q.faces) {
      let best = -1;
      let bd = r * 0.5;
      plan.grids.forEach((g, fi) => {
        const d = len(sub(P(g[n >> 1][n >> 1]), c));
        if (d < bd) ((bd = d), (best = fi));
      });
      if (best >= 0) add({ kind: "face", f: best });
    }
    for (const v of q.verts) {
      const i = pointAt(v);
      if (i >= 0) add({ kind: "vert", i });
    }
    if (q.edges.length) {
      const byKey = new Map(cageEdges(this.cage).map((e) => [[...e].sort((a, b) => a - b).join(","), e] as const));
      for (const [a, b] of q.edges) {
        const i = pointAt(a);
        const j = pointAt(b);
        const e = i >= 0 && j >= 0 && i !== j ? byKey.get([i, j].sort((x, y) => x - y).join(",")) : undefined;
        if (e) add({ kind: "edge", e });
      }
    }
    if (!picks.length) return false;
    this.picks = picks;
    this.selectionChanged();
    return true;
  }
}

/** Thick lines (segment pairs). */
/** Drawn as if `pull` (world units) nearer the eye - for the depth test only (never past halfway). */
function pulled<M extends Material>(m: M, pull: { value: number }): M {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.pull = pull;
    sh.vertexShader =
      "uniform float pull;\n" +
      sh.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n  mvPosition.z = min(mvPosition.z + pull, mvPosition.z * 0.5);\n  gl_Position = projectionMatrix * mvPosition;");
  };
  m.customProgramCacheKey = () => "pulled";
  return m;
}

/** A see-through dot: its texture's edge is cut at a lower alpha (the faint dot's whole alpha is under 0.5). */
function faint<M extends Material>(m: M): M {
  m.alphaTest = 0.05;
  return m;
}

function setLines(o: LineSegments2, xyz: number[]): void {
  const g = o.geometry as LineSegmentsGeometry;
  // (No segments: an empty instanced line draws nothing.)
  g.setPositions(xyz.length ? xyz : [0, 0, 0, 0, 0, 0]);
  // (three.js keeps how many segments a line had the first time it was drawn, till the line is thrown away: those
  // added later were not drawn - a fifth edge picked had no highlight, nor did more sharp edges than there first were.)
  delete (g as unknown as { _maxInstanceCount?: number })._maxInstanceCount;
  o.visible = xyz.length > 0;
}

function setPositions(o: LineSegments | Points, xyz: number[]): void {
  const g = o.geometry;
  g.setAttribute("position", new BufferAttribute(new Float32Array(xyz), 3));
  g.computeBoundingSphere();
  g.computeBoundingBox();
}

/** Screen distance from (x, y) to segment a–b, and where along it (0…1). */
function segDist(x: number, y: number, a: [number, number], b: [number, number]): { d: number; t: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2));
  return { d: Math.hypot(x - (a[0] + dx * t), y - (a[1] + dy * t)), t };
}

/** Does the segment p-q lie in or cross the rectangle x0..x1, y0..y1 (on the screen)? */
function segInRect(p: [number, number], q: [number, number], x0: number, y0: number, x1: number, y1: number): boolean {
  // (Clipped against each side in turn: what is left of it, if anything, is inside.)
  let t0 = 0;
  let t1 = 1;
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  for (const [a, b] of [[-dx, p[0] - x0], [dx, x1 - p[0]], [-dy, p[1] - y0], [dy, y1 - p[1]]] as [number, number][]) {
    if (a === 0) {
      if (b < 0) return false;
      continue;
    }
    const t = b / a;
    if (a < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

function inPoly(x: number, y: number, q: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const [xi, yi] = q[i];
    const [xj, yj] = q[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

interface Placement {
  fwd(v: Vec3): Vec3;
  inv(v: Vec3): Vec3;
}

/** The smooth surface's face outlines (each cage face's grid border), as line segment indices, shared edges once. */
function faceBorders(plan: SubdivPlan): Uint32Array {
  const seen = new Set<string>();
  const out: number[] = [];
  const seg = (a: number, b: number) => {
    const k = a < b ? `${a},${b}` : `${b},${a}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(a, b);
  };
  const n = plan.n;
  for (const g of plan.grids)
    for (let k = 0; k < n; k++) {
      seg(g[k][0], g[k + 1][0]);
      seg(g[k][n], g[k + 1][n]);
      seg(g[0][k], g[0][k + 1]);
      seg(g[n][k], g[n][k + 1]);
    }
  return Uint32Array.from(out);
}

/** The freeform as it was, and as it is about to be kept: the same cage (to a hair), surface, thickness and symmetry. */
function sameFreeform(was: FreeformFeature, now: { cage: FreeformFeature["cage"]; surface?: FreeformFeature["surface"]; thickness?: number; thickSide?: FreeformFeature["thickSide"]; thickRound?: boolean; symmetry?: FreeformFeature["symmetry"]; symmetryMore?: FreeformFeature["symmetryMore"]; follow?: FreeformFollow[] }): boolean {
  if ((now.thickness ?? 0) > 0 && !!was.thickRound !== !!now.thickRound) return false;
  if (JSON.stringify(was.follow ?? []) !== JSON.stringify(now.follow ?? [])) return false;
  const near = (a: Vec3, b: Vec3) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 1e-7;
  const c0 = was.cage, c1 = now.cage;
  if (c0.verts.length !== c1.verts.length || JSON.stringify(c0.faces) !== JSON.stringify(c1.faces)) return false;
  if (JSON.stringify(c0.creases ?? []) !== JSON.stringify(c1.creases ?? [])) return false;
  if (!c0.verts.every((v, i) => near(v, c1.verts[i]))) return false;
  if (!!was.surface !== !!now.surface || (was.thickness ?? 0) !== (now.thickness ?? 0)) return false;
  if ((was.thickness ?? 0) > 0 && (was.thickSide ?? "up") !== (now.thickSide ?? "up")) return false;
  const m0 = was.symmetryMore ?? [], m1 = now.symmetryMore ?? [];
  if (m0.length !== m1.length || m0.some((s, i) => !near(s.origin, m1[i].origin) || !near(s.normal, m1[i].normal))) return false;
  const s0 = was.symmetry, s1 = now.symmetry;
  if (!s0 !== !s1) return false;
  return !s0 || !s1 || (near(s0.origin, s1.origin) && near(s0.normal, s1.normal));
}

/** A new shape's cage moved beside the cage there is: clear of it along X, in line with its middle, on its floor. */
function besideCage(base: Cage, made: Cage): Cage {
  const box = (c: Cage, k: number) => [Math.min(...c.verts.map((v) => v[k])), Math.max(...c.verts.map((v) => v[k]))];
  const [b, m] = [[0, 1, 2].map((k) => box(base, k)), [0, 1, 2].map((k) => box(made, k))];
  const d: Vec3 = [b[0][1] - m[0][0] + (m[0][1] - m[0][0]) * 0.25, (b[1][0] + b[1][1]) / 2 - (m[1][0] + m[1][1]) / 2, b[2][0] - m[2][0]];
  return { ...made, verts: made.verts.map((v) => [v[0] + d[0], v[1] + d[1], v[2] + d[2]] as Vec3) };
}

/** Does this map mirror (turn a shape inside out)? */
function mirrors(fn: (v: Vec3) => Vec3): boolean {
  const o = fn([0, 0, 0]);
  return dot(sub(fn([1, 0, 0]), o), cross(sub(fn([0, 1, 0]), o), sub(fn([0, 0, 1]), o))) < 0;
}

/** A cage face the other way round. */
const turnFace = (f: Cage["faces"][number]): Cage["faces"][number] => [f[0], f[3], f[2], f[1]];
