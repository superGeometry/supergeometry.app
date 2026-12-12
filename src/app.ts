import { eachFileName, exportBodies, exportName, fileNameOf, projectFileName, projectNameOf } from "./doc/exportName";
import { nameProblem, renameVariable } from "./doc/renameVariable";
import { isTouchDevice } from "./device";
import { circleAxis } from "./tools/slots";
import { CurvePointPlaneOp, EdgeAnglePlaneOp, FacePointPlaneOp, ThreePointPlaneOp } from "./tools/planeOps";
import { PlanesAxisOp, TwoPointAxisOp, surfaceAxis } from "./tools/axisOps";
import { ImprintOp, WrapOp } from "./tools/wrapOps";
import { DocStore, parseProject, renameBodies } from "./doc/store";
import { SUPPORT, openSupport, showSupport } from "./ui/support";
import { currentProjectId, forgetProject, keepProject, libraryEntries, newProjectId, projectText, renameProject, setCurrentProject } from "./doc/library";
import { showLibrary } from "./ui/library";
import { showAbout } from "./ui/about";
import { day, showWhatsNew } from "./ui/whatsNew";
import { initAssistant } from "./ui/assistant";
import { findAction, flatten, openCommandSearch, showShortcuts } from "./ui/commands";
import { appKey, customKeys, KeyRunner, strokeOf, type KeyCommand } from "./ui/keymap";
import { setKeySource, showKeys } from "./ui/keysWindow";
import type { EdgeFeature, EdgeRef, ExtrudeFeature, FaceRef, ExtrudeSource, Feature, FillToPlaneFeature, ThickenFeature, FreeformEditFeature, FreeformFeature, ImageFeature, LoftFeature, PathRef, PinDef, PinOf, PlaneDef, PlaneFeature, ProjectDoc, RevolveFeature, ShellFeature, SketchEntity, SketchFeature, SplitFeature, SweepFeature, TransformFeature, Units, Vec2, Vec3 } from "./doc/types";
import { bodyColor, emptyDoc } from "./doc/types";
import { editedStep, reopenWhyNot, retypeMove } from "./doc/freeformEdits";
import { DragTyping } from "./tools/dragTyping";
import { createVariable, insertFile, insertImage, acceptFor, MESH_MAX } from "./io/insert";
import { saveFile } from "./io/save";
import { RefImages } from "./ui/refImages";
import { WebWindow } from "./ui/webWindow";
import { numpadVariables } from "./ui/numpad";
import { variableTags } from "./doc/varAnchors";
import { VariableTags } from "./tools/variableTags";
import { VariablesTool } from "./tools/variablesTool";
import { freeformBodies } from "./doc/freeformCopies";
import { KernelClient } from "./kernel/client";
import type { ExportFormat, RegenResult } from "./kernel/protocol";
import { settings } from "./settings";
import { dimRefusals, dimVariables, PinLayer } from "./tools/annotate";
import { MeasureTool, gonePin, remeasured } from "./tools/measure";
import { BimTool } from "./bim/bimTool";
import { openSheet } from "./bim/sheet";
import { openDrawing } from "./bim/drawing";
import { ItemsPanel } from "./ui/items";
import { OffsetEdgeOp } from "./tools/offsetEdge";
import { faceFreeformTool } from "./tools/faceFreeform";
import { HoleOp } from "./tools/holeOp";
import { BossOp, LipOp, RibOp, SnapOp } from "./tools/enclosureOps";
import { bodyCenter, ScaleEdgeOp, AxisOp, ConnectOp, EdgeOp, ExtrudeOp, FillOp, FillToPlaneOp, ThickenOp, ThreadOp, ImageOp, LoftOp, MidplaneOp, MoveFaceOp, PlaneOp, ReplaceFaceOp, ScaleFaceOp, ScaleOp, ScaleRefOp, scaleWay, RevolveOp, ShellOp, SplitOp, SweepOp, TransformOp } from "./tools/ops";
import { add, dist, scale, xDirFor } from "./geom";
import { entityWorldPolylines } from "./sketch/curves";
import { FreeformTool } from "./tools/freeform";
import { sectionPlane, SectionTool, type SectionState } from "./tools/section";
import { groupCentre, SelectTool } from "./tools/select";
import { BooleanOp } from "./tools/booleanOp";
import { FeatureOp, sketchesUsed } from "./tools/featureOp";
import { Vector3 } from "three";
import { SketchTool, sketchSides, sketchVariant } from "./tools/sketch";
import { Tutorial, type TutorialHost } from "./ui/tutorial";
import { AssemblyTool } from "./assembly/assemblyTool";
import { mergedRef, mirroredSince } from "./assembly/joints";
import { definedCurves } from "./sketch/constraints";
import { keepSizes } from "./doc/unitChange";
import { bodiesOf, edgeRefOf, edgesOfFace, faceRefOf, profileHolding, samePickIn, sameSel, sourceFrame, sourcesOf, type AppContext, type Sel, type Tool } from "./tools/tool";
import { isLoop, loopParent } from "./sketch/loopPlanes";
import { builtFor, builtKey, keepBuilt } from "./doc/built";
import { setupRightColumn } from "./ui/panels";
import type { ToolItem } from "./ui/ui";
import { el, isExpression, UI } from "./ui/ui";
import { Timelapse } from "./ui/timelapse";
import { fileFreshBodies } from "./doc/insertProject";
import { Sentence } from "./ui/sentence";
import { Ghost } from "./tools/ghost";
import { onGuideOff, setDemoMode, showGuide } from "./ui/toolDemo";
import { ADDED, REMOVED } from "./tools/changeOutline";
import { arrangement, drawnRegions, materialRegions, pointInRegion, type Region } from "./sketch/regions";
import { evaluate, isValue, setUnits, setVariables, fmtLen, toDisplay, trim } from "./units";
import { InputRouter } from "./view/input";
import { pickTolerance } from "./device";
import { ViewCube } from "./view/viewcube";
import { PivotButton } from "./ui/pivot";
import { HelpPanel } from "./ui/help";
import { icons } from "./ui/icons";
import { comingUpdate, Updates } from "./ui/update";
import { Offline } from "./ui/offline";
import { Install, isInstalled, isIOS, notice } from "./ui/install";
import { onShortPage } from "./ui/steady";
import { exportThreeMF, zip } from "./io/threemf";
import { glb } from "./io/formats";
import { sketchToDXF } from "./io/dxf";
import { sketchToSVG } from "./io/svg";
import { isHeadset, screenClass } from "./device";
import { Viewport } from "./view/viewport";
import { VRMode, vrSupported } from "./view/xr";

/** The page's own title, from index.html (it names the app for search results). */
const PAGE_TITLE = document.title;


export class App implements AppContext {
  readonly store = new DocStore();
  readonly kernel = new KernelClient();
  readonly view: Viewport;
  readonly ui = new UI();
  /** The sentence bar: the pick, then what it offers, on one line - the way to the tools. */
  sentence!: Sentence;
  /** The look ahead a tool under the pointer is showing on the model (see ghost.ts). */
  private peekGhost: Ghost | null = null;
  /** Where the view was last tapped (the sentence bar starts a sketch tool that acts where it is tapped right there). */
  private lastTapAt: { x: number; y: number; type: "mouse" | "pen" | "touch" } | null = null;
  /** Pictures to look at while modelling, each in a window over the model (under the buttons). */
  readonly refImages = new RefImages((text, kind) => this.ui.toast(text, kind));
  readonly web = new WebWindow();
  private input: InputRouter;
  result: RegenResult | null = null;
  selection: Sel[] = [];
  section: SectionState | null = null;
  isolated: string[] | null = null;
  /** Variables switched on: their tags in the view. */
  varsOn = false;
  private varTags!: VariableTags;
  private hover: Sel | null = null;
  private selectTool: SelectTool;
  /** The headset mode (its pictures can be checked on the page: vr.snapshot). */
  vr: VRMode | null = null;
  private tool: Tool;
  /** The tutorial begun (More > Tutorial, and the welcome window's button). */
  private startTutorial: () => void = () => {};
  /** The tutorial (for the debug handle: a test steps it by hand where the browser draws seldom). */
  tutorial: Tutorial | null = null;
  private shownErrors = "";
  private pinLayer: PinLayer;
  private items: ItemsPanel;

  constructor(canvas: HTMLCanvasElement) {
    this.view = new Viewport(canvas);
    this.input = new InputRouter(this.view);
    // Two fingers tapped on the view: Undo. Three: Redo (as drawing apps on a tablet have it). Said in a word each
    // time, so that a tap not meant is seen for what it did.
    this.input.fingerTap = (fingers) => {
      const redo = fingers === 3;
      const button = document.getElementById(redo ? "redo-btn" : "undo-btn") as HTMLButtonElement | null;
      if (button?.disabled) return this.ui.toast(redo ? "Nothing to redo" : "Nothing to undo");
      navigator.vibrate?.(10);
      if (redo) this.redo();
      else this.undo();
      this.ui.toast(redo ? "Redo" : "Undo");
    };
    this.selectTool = new SelectTool(this);
    this.tool = this.selectTool;
    this.input.handler = this.tool;
    this.sentence = new Sentence({
      ui: this.ui,
      view: this.view,
      mainTools: () => this.mainTools(),
      selection: () => this.selection,
      mode: () => (this.tool === this.selectTool ? "model" : this.tool instanceof SketchTool ? "sketch" : this.tool instanceof FreeformTool ? "freeform" : "tool"),
      sketchPicked: () => (this.tool instanceof SketchTool ? this.tool.pickedCount : 0),
      waiting: () => (this.tool === this.selectTool ? this.selectTool.waiting : null),
      peek: (segs) => {
        this.peekGhost?.dispose();
        const tone = (segs as (number[] & { tone?: "added" | "removed" }) | null)?.tone;
        this.peekGhost = segs ? new Ghost(this.view, segs, tone === "added" ? ADDED : tone === "removed" ? REMOVED : undefined) : null;
      },
      pick: (sel) => this.setSelection(sel),
      adding: () => this.selectTool.adding,
      setAdding: (on) => ((this.selectTool.adding = on), this.sentence.changed()),
      stopWaiting: () => this.selectTool.stopWaiting(),
      anchor: () => this.pickAnchor(),
      retap: () => {
        const p = this.lastTapAt;
        if (p) this.tool.tap?.({ x: p.x, y: p.y, type: p.type, shift: false, tol: pickTolerance(p.type) }, 1);
      },
    });
    canvas.addEventListener(
      "pointerup",
      (e) => {
        const r = canvas.getBoundingClientRect();
        this.lastTapAt = { x: e.clientX - r.left, y: e.clientY - r.top, type: (e.pointerType || "mouse") as "mouse" | "pen" | "touch" };
      },
      true,
    );
    // Headsets: bigger targets everywhere (CSS) - aiming a controller is less precise than a mouse.
    if (isHeadset) document.body.classList.add("headset");
    // A spinner while the geometry engine works on something that takes a moment.
    const busy = document.createElement("div");
    busy.id = "busy";
    busy.hidden = true;
    busy.innerHTML = `<span class="spinner"></span><span>Working…</span><button type="button" class="busy-stop" title="Stop - takes back the last change">Stop</button>`;
    document.body.append(busy);
    busy.querySelector(".busy-stop")!.addEventListener("click", () => void this.stopWork());
    let busyTimer = 0;
    let busyWatch = 0;
    this.kernel.onBusy = (on) => {
      clearTimeout(busyTimer);
      clearInterval(busyWatch);
      // Only for waits you would notice (not every quick preview while dragging).
      if (on)
        busyTimer = window.setTimeout(() => {
          // (Not for the project just opened, shown as last built while the engine builds it behind: nothing waits.)
          if (!this.kernel.busy || this.quietBuild) return;
          busy.hidden = false;
          // Shown only while there is work: looked at again as it stands, so it can never stay up over nothing.
          busyWatch = window.setInterval(() => {
            if (this.kernel.busy && !this.quietBuild) return;
            busy.hidden = true;
            clearInterval(busyWatch);
          }, 400);
        }, 300);
      else busy.hidden = true;
    };
    this.kernel.onLost = () => {
      this.ui.toast("The geometry engine stopped and was started again - the last change may need doing again", "error");
      void this.regenerate();
    };
    this.kernel.onDead = () => this.ui.toast("The geometry engine could not be started. Check the connection, then reload the page.", "error");
    const cube = new ViewCube(this.view);
    document.getElementById("viewcube-host")!.append(cube.el);
    // The orbit centre button sits at the cube's bottom left (Views at its bottom right).
    cube.el.append(new PivotButton(this.view, (t) => this.ui.toast(t)).el);
    // Screenshots name the isolated bodies and surfaces (when isolating).
    const isolatedNames = () =>
      (this.isolated ?? []).flatMap((id) => {
        const b = this.view.bodyList.find((x) => x.id === id);
        return b ? [this.store.doc.names?.[id] ?? b.name ?? "Body"] : [];
      });
    // (Settings ends with Show variables: the tags on the model on or off. The Vars button that stood under Settings
    // while they were shown is gone; More > Variables opens their list.)
    setupRightColumn(this.ui, this.view, this.store, (u) => this.setUnits(u), isolatedNames, { on: () => this.varsOn, set: (on) => this.showVariables(on) });
    // VR only in a headset's own browser (never on a computer, headset connected or not). A viewer: the model as a real thing in your room.
    // On a phone or tablet it's AR: the model in the room through the camera.
    const handheld = isTouchDevice && !isHeadset;
    const vr: VRMode = (this.vr = new VRMode({
      renderer: this.view.renderer,
      handheld,
      scene: this.view.scene,
      bounds: () => this.view.modelBounds(),
      xray: () => {
        const on = settings.value.shader !== "xray";
        settings.set("shader", on ? "xray" : "shaded");
        return on ? "X-Ray" : "Shaded";
      },
      edges: () => {
        const on = !settings.value.showEdges;
        settings.set("showEdges", on);
        return on ? "Edges shown" : "Edges hidden";
      },
      looks: () => ({ xray: settings.value.shader === "xray" ? "Shaded" : "X-Ray", edges: settings.value.showEdges ? "Hide Edges" : "Show Edges" }),
      beforeFrame: () => this.view.xrFrame(),
      onEnter: () => {
        this.setTool(null);
        this.setSelection([]);
        this.view.xrMode(true);
      },
      onExit: () => this.view.xrMode(false),
      // A photo taken in AR: to the share sheet where the device has one for pictures (it is taken to be sent),
      // else saved as a file.
      picture: (blob) => void this.deliver(blob, `${projectFileName(this.store.doc.name, "in AR", " ")}.jpg`, "share"),
    }));
    // In the top bar, where it's seen, in a headset; under More on a phone or tablet (when its browser can show AR); never on a computer.
    const vrBtn = document.getElementById("vr-btn")!;
    if (handheld) {
      vrBtn.textContent = "Enter AR";
      vrBtn.title = "See the model in your room through the camera";
      // A phone or tablet: under More (History has its place in the top bar).
      vrBtn.className = "";
      vrBtn.addEventListener("click", () => (document.getElementById("more-menu")!.hidden = true));
      document.getElementById("more-menu")!.prepend(vrBtn);
    }
    // An iPhone or iPad: no AR in the page there, but the system's own AR viewer opens a USDZ file (quickLookAR).
    const appleAR = handheld && (() => {
      try {
        return document.createElement("a").relList.supports("ar");
      } catch {
        return false;
      }
    })();
    const checkVR = () => void vrSupported(handheld).then((ok) => (vrBtn.hidden = !isHeadset && !(handheld && (ok || appleAR))));
    if (isTouchDevice) {
      checkVR();
      (navigator as Navigator & { xr?: EventTarget }).xr?.addEventListener("devicechange", checkVR);
    } else vrBtn.remove();
    vrBtn.addEventListener("click", async () => {
      if (appleAR && !(await vrSupported(handheld))) return void this.quickLookAR();
      if (!(await vrSupported(handheld))) return this.ui.toast(handheld ? "This browser can't show AR - try Chrome" : "This browser can't open VR here - open superGeometry.app in the headset's own browser");
      vr.enter().catch((e: unknown) => this.ui.toast(`${handheld ? "AR" : "VR"} didn't start: ${e instanceof Error ? e.message : e}`));
    });
    this.pinLayer = new PinLayer(this.view);
    this.varTags = new VariableTags(this.view, {
      variables: () => this.store.doc.variables,
      toast: (text) => this.ui.toast(text),
      rename: (from, to) => this.renameVar(from, to),
      check: (name, expr, kind) => {
        const list = this.store.doc.variables;
        setVariables(list.map((v) => (v.name === name ? { name, expr } : v)));
        try {
          return evaluate(expr, "number") === null ? null : evaluate(name, kind);
        } finally {
          setVariables(list);
        }
      },
      setVariable: (name, expr) => this.setVar(name, expr),
    });
    // ƒx buttons on number fields create named variables.
    this.ui.variableFactory = (current) => createVariable(this, current);
    this.ui.variableNames = () => this.store.doc.variables.map((v) => v.name);
    numpadVariables({ names: () => this.store.doc.variables.map((v) => v.name), create: (value) => createVariable(this, value) });
    dimVariables((value) => createVariable(this, value));
    dimRefusals((words) => this.ui.toast(words));
    settings.onChange(() => this.showPins());
    // Quick buttons switched on or off (Settings): the tool in use shows its own, or takes them away, at once.
    let quick = settings.value.quickButtons;
    settings.onChange((s) => {
      if (s.quickButtons === quick) return;
      quick = s.quickButtons;
      this.tool.quickSwitched?.();
    });
    this.items = new ItemsPanel(this.store, {
      // A phone: like taps in the view, each body tapped in Items joins the
      // selection (tapped again, it leaves) - Subtract needs two bodies, and
      // the second one replaced the first.
      selectBody: (id) => {
        if (this.tool === this.selectTool && this.selectTool.pickFromList({ kind: "body", body: id })) return;
        // A pattern (mirror, move…) under way: the body joins it, or leaves it.
        // (After the first body the view's taps go to its direction: four
        // pockets to pattern across could only be had by starting again.)
        if (this.tool instanceof TransformOp && this.tool.toggleBody(id)) return;
        // Subtract, Shell… waiting for a body: it takes this one.
        if (this.tool instanceof FeatureOp && this.tool.pickBody(id)) return;
        this.togglePick({ kind: "body", body: id });
      },
      editSketch: (id) => this.setTool(new SketchTool(this, { sketchId: id })),
      selectPlane: (id) => this.togglePick({ kind: "plane", id }),
      deleteBody: (id) => this.store.add({ ...this.store.newIdentity("delete"), type: "delete", bodies: [id] }),
      deleteFeature: (id) => {
        // (As from History: a tool at work on what goes - the sketch being drawn in - is closed first.)
        if (this.tool !== this.selectTool) this.setTool(null);
        this.store.remove(id);
      },
      selectImage: (id) => this.togglePick({ kind: "image", id }),
      rename: (id, current, isBody) => this.renameItem(id, current, isBody),
      askName: async (title, current) => (await this.ui.dialog(title, [{ key: "name", label: "Name", value: current }]))?.name.trim() || null,
      isolated: () => this.isolatedWithSketches(),
      deselect: () => {
        if (this.tool === this.selectTool) this.setSelection([]);
      },
    });
    // Computers and tablets start with Items open (phones: History only, there's no room for both).
    // (A phone on its side is wider than 720 px but only ~375 tall: Items would cover a third of it.)
    if (screenClass() !== "phone") this.items.toggle(true);

    this.store.onChange(() => (this.timelapse.exit(), this.docChanged()));
    this.ui.playButton("idle", () => {
      if (this.timelapse.state === "idle") this.setTool(null);
      this.timelapse.press();
    });
    this.ui.recordButton(false, () => void this.recordTimelapse());
    window.addEventListener("keydown", (e) => e.key === "Escape" && this.timelapse.exit());
    window.addEventListener("keydown", (e) => this.onKey(e));
    // (The button a press landed on: Space and Enter do not click it again - see onKey. Space clicks on its release.)
    window.addEventListener("pointerdown", (e) => (this.clickedButton = (e.target as Element | null)?.closest?.("button") ?? null), true);
    window.addEventListener("keyup", (e) => e.key === " " && this.clickedByPointer(e) && e.preventDefault());
    this.view.canvas.addEventListener("pointermove", (e) => {
      const r = this.view.canvas.getBoundingClientRect();
      this.pointerAt = [e.clientX - r.left, e.clientY - r.top];
    });
    this.view.canvas.addEventListener("pointerleave", () => (this.pointerAt = null));
    // A phone may drop the page once it's in the background: save now, undo steps included.
    document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && void this.store.flush());
    window.addEventListener("pagehide", () => void this.store.flush());
    this.wireTopbar();
    this.tool.enter?.();

    this.ui.setStatus("Loading geometry kernel…");
    const loaded = this.store
      .load()
      .then(() => this.afterCrash())
      .then(() => this.attachLibrary());
    // Every visit starts at the projects, with a welcome: shown as soon as the
    // projects are read, while the geometry kernel is still loading behind it.
    void loaded.then(() => this.showProjects(true, true));
    Promise.all([this.kernel.ready, loaded])
      .then(async () => {
        this.ui.setStatus(null);
        await this.regenerate();
        // (Shown as last built already, and fitted then: the view is left where it may have been turned since.)
        if (!this.shownKept) this.view.fitAll(false);
        // A project never pictured (kept before it was ever drawn) showed a
        // blank shape on its card: now that it's drawn, it gets its picture -
        // in the welcome window too, if that's still open.
        const entry = (await libraryEntries()).find((e) => e.id === this.projectId);
        if (entry && !entry.thumb && this.store.features.length) {
          await this.keepInLibrary(JSON.stringify(this.store.doc), true);
          const thumb = (await libraryEntries()).find((e) => e.id === this.projectId)?.thumb;
          const pic = document.querySelector<HTMLElement>(".library-card.current .library-pic");
          if (thumb && pic && !pic.querySelector("img")) {
            const img = document.createElement("img");
            img.src = thumb;
            img.alt = "";
            img.draggable = false;
            pic.querySelector("svg")?.replaceWith(img);
          }
        }
      })
      .catch((err) => this.ui.setStatus(`Could not start the geometry kernel: ${err.message ?? err}`));
  }

  // ------------------------------------------------------------ state

  /**
   * An assembly's pose - where its parts were left - is on the screen while nothing is being worked on: no tool
   * open, nothing picked. With something picked or a tool open the parts are where they were modelled (a tool's
   * arrows and sizes are there). Assemblies itself shows its own.
   */
  private showPose(): void {
    if (this.tool instanceof AssemblyTool) return;
    this.view.setPoses(this.tool === this.selectTool && !this.selection.length ? AssemblyTool.posesOf(this) : null);
  }

  /** Where each sketch shape picked is (a point inside it), to find it again when the sketch changes under it. */
  private profileAt = new WeakMap<Sel, Vec2 | null>();

  setSelection(sel: Sel[]): void {
    const shapes = new Map<string, Region[]>();
    for (const s of sel) {
      if (s.kind !== "profile" || this.profileAt.has(s)) continue;
      if (!shapes.has(s.sketch)) shapes.set(s.sketch, arrangement(this.sketchCurves(s.sketch)).regions);
      const r = shapes.get(s.sketch)![s.region];
      this.profileAt.set(s, r ? pointInRegion(r) : null);
    }
    this.selection = sel;
    this.showPose();
    this.refreshHighlights();
    // Selected bodies, planes, axes and images light up in Items too.
    this.items?.markSelected(sel.flatMap((s) => (s.kind === "body" ? [s.body] : s.kind === "plane" || s.kind === "axis" || s.kind === "image" ? [s.id] : [])));
    if (this.tool === this.selectTool) this.selectTool.refresh();
  }

  setHover(h: Sel | null): void {
    if (h === this.hover || (h && this.hover && sameSel(h, this.hover))) return;
    this.hover = h;
    this.refreshHighlights();
  }

  /**
   * Print / Share: is the model fit to print (each body closed, no hair-thin
   * faces, one piece), and the files to take it away as. (Export was only in
   * File, under names a first-timer does not know.)
   */
  async printShare(): Promise<void> {
    const back = document.createElement("div");
    back.className = "dialog-back";
    const box = document.createElement("div");
    box.className = "dialog print-share";
    const head = document.createElement("div");
    head.className = "library-head";
    const title = document.createElement("div");
    title.className = "panel-title";
    title.textContent = "Print / Share";
    const x = document.createElement("button");
    x.className = "icon-btn library-close";
    x.title = "Close";
    x.innerHTML = icons.close;
    // (Its keys are its own while it is open: Escape closes it. They reached the model behind it instead - Delete
    // deleted the picked body - and Escape only let go of the pick.)
    const onKey = (e: KeyboardEvent) => {
      if (!back.isConnected) return window.removeEventListener("keydown", onKey, true);
      if (e.key === "Escape") (e.preventDefault(), close());
      // (Ctrl+S still saves the project, as with any window open.)
      if (!((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "s")) e.stopPropagation();
    };
    const close = () => (back.remove(), window.removeEventListener("keydown", onKey, true));
    window.addEventListener("keydown", onKey, true);
    x.addEventListener("click", close);
    head.append(title, x);
    const check = document.createElement("div");
    check.className = "print-check";
    check.textContent = "Checking the model…";
    const row = document.createElement("div");
    row.className = "print-files";
    const file = (label: string, note: string, run: () => void) => {
      const b = document.createElement("button");
      b.className = "text-btn print-file";
      b.type = "button";
      const l = document.createElement("b");
      l.textContent = label;
      const n = document.createElement("span");
      n.textContent = note;
      b.append(l, n);
      b.addEventListener("click", () => (close(), run()));
      row.append(b);
    };
    file("3MF", "For 3D printing (keeps sizes and colours)", () => void this.export3mf());
    file("STL", "For 3D printing (every slicer opens it)", () => void this.export("stl"));
    file("STEP", "For other CAD programs", () => void this.export("step"));
    file("Picture", "A PNG of the view as it is now", () => this.ui.runRight("shot"));
    box.append(head, check, row);
    back.append(box);
    back.addEventListener("pointerdown", (e) => e.target === back && close());
    document.body.append(back);
    try {
      const health = await this.kernel.health(this.store.doc.features);
      if (!back.isConnected) return;
      const hidden = new Set(this.store.doc.hidden ?? []);
      const bodies = health.filter((h) => !hidden.has(h.id));
      const bad = bodies.filter((h) => !h.healthy);
      check.replaceChildren();
      const line = (text: string, ok: boolean) => {
        const d = document.createElement("div");
        d.className = ok ? "print-ok" : "print-warn";
        d.textContent = text;
        check.append(d);
      };
      // (Every body hidden: said so. It said there was no body at all.)
      if (!bodies.length) line(health.length ? "Nothing to print: every body is hidden." : "Nothing to print yet: there is no solid body.", false);
      else if (!bad.length) line(bodies.length === 1 ? "Ready to print: the body is closed and solid." : `Ready to print: all ${bodies.length} bodies are closed and solid.`, true);
      for (const h of bad) {
        const why = [h.openEdges ? "it is not closed (open edges)" : "", h.thin ? "it has hair-thin faces" : "", h.pinched ? "parts of it only touch along an edge" : "", h.solids > 1 ? `it is ${h.solids} separate pieces` : "", !h.valid ? "its shape has a fault" : ""].filter(Boolean);
        // (By the name it has in Items: a body renamed there was called by its step's name.)
        line(`${this.store.doc.names?.[h.id] ?? h.name}: ${why.join(", ") || "it may not print as it is"}. Modify, Fix, Repair Body may mend it.`, false);
      }
      if (bodies.length) {
        const lo = [Infinity, Infinity, Infinity];
        const hi = [-Infinity, -Infinity, -Infinity];
        for (const h of bodies) for (let k = 0; k < 3; k++) ((lo[k] = Math.min(lo[k], h.box[0][k])), (hi[k] = Math.max(hi[k], h.box[1][k])));
        line(`Size: ${[0, 1, 2].map((k) => fmtLen(hi[k] - lo[k], 1)).join(" x ")}`, true);
      }
    } catch {
      if (back.isConnected) check.textContent = "The model could not be checked. The files can still be saved.";
    }
  }

  /** Where the last thing picked is on the model (the sentence bar's thread runs to it). */
  private pickAnchor(): Vec3 | null {
    const sel = this.selection;
    const s = sel[sel.length - 1];
    if (!s) return null;
    const view = this.view;
    if (s.kind === "face") return view.body(s.body)?.faces[s.face]?.center ?? null;
    if (s.kind === "edge") return view.body(s.body)?.edges[s.edge]?.mid ?? null;
    if (s.kind === "vertex") return view.vertexOf(s.body, s.vertex) ?? null;
    if (s.kind === "body") return bodyCenter(this, bodiesOf(sel));
    if (s.kind === "profile") {
      const src = sourcesOf(this, [s])[0];
      return src ? sourceFrame(this, src).base : null;
    }
    if (s.kind === "plane") return view.planeShownAt(s.id) ?? view.planeOf(s.id)?.origin ?? null;
    if (s.kind === "axis") return view.axisOf(s.id)?.plane.origin ?? null;
    return null;
  }

  setTool(tool: Tool | null): void {
    const next = tool ?? this.selectTool;
    const leavingOp = this.tool !== this.selectTool;
    // A sketch left right after a shape was closed in it: that shape is what comes next (see below).
    const closed = next === this.selectTool && this.tool instanceof SketchTool ? this.tool.justClosed : null;
    // A tool picked while History is playing: the playing ends (the project is shown again as it is).
    if (tool) this.timelapse.exit();
    this.tool.exit?.();
    this.light(null);
    this.tool = next;
    this.input.handler = next;
    // The pointer's shape was the last tool's (a hand over a picked body that can be dragged): it stayed a hand
    // all through a sketch started on that body's face, hiding where the next point would go.
    this.view.canvas.style.cursor = "";
    this.showPose();
    this.hover = null;
    this.ui.closeFlyout();
    this.ui.unfoldPanel();
    // A phone: History and Items go, so the tool, its arrows and its value
    // boxes aren't drawn under them (they can be opened again while it runs).
    if (next !== this.selectTool && window.innerWidth <= 720) {
      if (document.body.classList.contains("history-open")) this.ui.toggleHistory(false);
      if (document.getElementById("items")?.classList.contains("open")) this.items.toggle(false);
    }
    next.enter?.();
    // The video guide: the tool just started, acted out at the top of the screen (More > Video guide), until the
    // workspace is pressed. None for the tool that only picks.
    {
      const key = next === this.selectTool ? null : guideKeyOf(next);
      // (In a sketch or in Edit Freeform a button of the same name is another tool: Fillet, Move, Fill.)
      const id = (next as { id?: string }).id;
      setDemoMode(id === "sketch" ? "sketch" : id === "freeform" ? "freeform" : "model");
      showGuide(key, key ? ((next as { feature?: { name?: string } }).feature?.name ?? "").replace(/\s*\d+$/, "") : "");
    }
    this.updateUndo();
    // Leaving an operation drops its preview.
    if (leavingOp && next === this.selectTool) void this.regenerate();
    else this.refreshSketches();
    this.renderHistory();
    // Drawing goes straight on to 3D: the shape just closed is picked as the sketch is left, so its arrow is up
    // already - drag it, no tap on the shape first. (The last shape made of the sketch's curves: the one just drawn.)
    if (closed && this.tool === this.selectTool && !this.selection.length) {
      // (What was drawn - on a face the sketch's curves hold the face's outline too, and the last shape of them all
      // is the face less the shape: a circle drawn on a box's top had the top picked round it, not the circle.)
      const all = arrangement(this.sketchCurves(closed));
      const mine = drawnRegions(all, arrangement(this.store.find<SketchFeature>(closed)?.entities ?? []));
      const solid = mine.length ? mine : materialRegions(all);
      const region = all.regions.indexOf(solid[solid.length - 1]);
      if (region >= 0) {
        this.setSelection([{ kind: "profile", sketch: closed, region }]);
        // Seen straight on (as it was drawn), a pull has nowhere to show: the view swings round to see it rise.
        const pl = this.sketchPlane(closed);
        const dir = this.view.cam.viewDir();
        if (pl && Math.abs(dir.x * pl.normal[0] + dir.y * pl.normal[1] + dir.z * pl.normal[2]) > 0.95) {
          // (A floor sketch: the usual three-quarter view. Any other: from a little to its side and above.)
          if (Math.abs(pl.normal[2]) > 0.9) this.view.cam.iso();
          else this.view.cam.lookAlong([pl.normal[0] * 0.7 + pl.xDir[0] * 0.45, pl.normal[1] * 0.7 + pl.xDir[1] * 0.45, pl.normal[2] * 0.7 + pl.xDir[2] * 0.45 + 0.5]);
        }
      }
    }
  }

  /** The last section used: Section View off and on again brings it back. */
  private lastSection: SectionState | null = null;

  /**
   * Section View button: on → off (remembered); off → the remembered section,
   * or a new one - straight from a selected flat face if there is one.
   */
  private toggleSection(): void {
    if (this.section) {
      const keep = this.section;
      if (this.tool instanceof SectionTool) this.setTool(null);
      this.setSection(null);
      this.lastSection = keep;
      this.refreshTools();
      return;
    }
    const s = this.selection[0];
    const face = s?.kind === "face" ? this.view.body(s.body)?.faces[s.face] : undefined;
    if (face?.plane) {
      // Cut a hair inside the face so the face itself shows the cut.
      const inset = -this.view.cam.worldPerPixel(this.view.height);
      this.setSection({ plane: face.plane, offset: inset, flipped: false, inset });
    } else if (this.lastSection) this.setSection(this.lastSection);
    this.setTool(new SectionTool(this));
  }

  /** Re-draw the tool columns (e.g. after Section View changed). */
  private refreshTools(): void {
    if (this.tool === this.selectTool) this.selectTool.refresh();
    else this.ui.setBottom(this.bottomTools());
  }

  /** Thread the selected round face (a shank or a hole). */
  startThread(): void {
    // (The pick made last: with an edge picked, then a round face, the line is the face's - its first pick, the
    // edge, was taken, and Thread said to tap a round face.)
    let s = this.selection[this.selection.length - 1];
    // A round edge (a hole's rim): the round face of the same radius it bounds.
    if (s?.kind === "edge") {
      const body = this.view.body(s.body);
      const e = body?.edges[s.edge];
      if (body && e?.type === "CIRCLE") {
        const c = scale(add(e.start, e.mid), 0.5);
        const r = dist(e.start, e.mid) / 2;
        let best = -1;
        let bestD = Infinity;
        body.faces.forEach((f, i) => {
          if (!f.round || Math.abs(f.round.r - r) > r * 1e-4) return;
          const d = dist(f.center, c);
          if (d < bestD) (bestD = d), (best = i);
        });
        if (best >= 0) s = { kind: "face", body: s.body, face: best };
      }
    }
    // Any other edge (a revolved shank's seam runs right along its top): the
    // round face under the finger.
    const at = this.selectTool.tapPoint;
    if (s?.kind === "edge" && at) {
      const body = s.body;
      const under = this.view.facesAt(at.x, at.y).find((f) => f.kind === "face" && f.body === body && this.view.body(body)?.faces[f.face]?.round);
      if (under?.kind === "face") s = { kind: "face", body, face: under.face };
    }
    if (s?.kind !== "face") return void this.ui.toast("Threads go on round faces: tap a shank or a hole");
    const info = this.view.body(s.body)?.faces[s.face];
    const ref = faceRefOf(this, s);
    if (!info?.round || !ref) return void this.ui.toast("Threads go on round faces: tap a shank or a hole");
    this.setSelection([s]);
    this.setTool(new ThreadOp(this, ref, info.round));
  }

  /** Hole: a screw's hole in the flat face picked, where it was tapped (its middle when the tap is not known). */
  startHole(): void {
    this.startOnFace("hole");
  }

  startBoss(): void {
    this.startOnFace("boss");
  }

  startSnap(): void {
    this.startOnFace("snap");
  }

  /** A hole, a boss or a snap fit: on the flat face picked, where it was tapped. */
  private startOnFace(what: "hole" | "boss" | "snap"): void {
    // (The face picked last, as the line is for: see startThread.)
    const s = this.selection[this.selection.length - 1];
    const info = s?.kind === "face" ? this.view.body(s.body)?.faces[s.face] : undefined;
    const ref = s?.kind === "face" ? faceRefOf(this, s) : null;
    if (s?.kind !== "face" || !info?.plane || !ref) {
      return void this.ui.toast(what === "hole" ? "Holes go into flat faces: tap one where the screw goes" : what === "boss" ? "A boss stands on a flat face: tap one where the screw goes" : "A snap fit goes on a flat face: tap one where it stands");
    }
    const tap = this.selectTool.tapPoint;
    const hit = tap ? this.view.pick(tap.x, tap.y, { edgeTolPx: 0 }) : null;
    const at = hit?.kind === "face" && hit.body === s.body && hit.face === s.face ? hit.point : info.center;
    this.setSelection([s]);
    this.setTool(what === "hole" ? new HoleOp(this, ref, at, tap?.tol) : what === "boss" ? new BossOp(this, ref, at, tap?.tol) : new SnapOp(this, ref, at, tap?.tol));
  }

  /** A lip (or its groove) along the flat faces picked: a rim. */
  startLip(): void {
    const faces = this.selection.flatMap((x) => (x.kind === "face" && this.view.body(x.body)?.faces[x.face]?.plane ? [faceRefOf(this, x)!] : [])).filter(Boolean);
    this.setTool(new LipOp(this, faces.filter((f) => f.body === faces[0]?.body)));
  }

  /** A rib from the sketch lines picked (none: it asks for them). */
  startRib(): void {
    const curves = this.selection.flatMap((x) => (x.kind === "curve" ? [x] : []));
    const mine = curves.filter((c) => c.sketch === curves[0]?.sketch);
    this.setTool(new RibOp(this, mine.length ? { kind: "sketch", sketch: mine[0].sketch, entities: mine.map((c) => c.entity) } : null));
  }

  setSection(s: SectionState | null): void {
    this.section = s;
    // A section on screen is the one to remember (a deleted one is forgotten).
    if (s) this.lastSection = null;
    this.view.setSection(s ? sectionPlane(s) : null);
    this.view.setSectionStyle(s?.flat ? "flat" : s?.only ? "only" : "normal");
  }

  /**
   * The pinned measurements, as they are on the model now: each measured again from what it was pinned on (the
   * project keeps what it was when pinned). They stayed at the size they were pinned at when the model was changed.
   */
  get pins(): PinDef[] {
    const src = this.store.doc.pins;
    const c = this.pinsNow;
    if (c && c.src === src && c.result === this.result && c.units === this.store.doc.units) return c.out;
    // (Each from where its faces and edges were found last - through a drag, step by step - not from where they
    // were when the project last kept them.)
    const out = src.map((p) => {
      const last = this.pinTrack.get(p);
      // (Not built yet, on opening: as kept, not gone.)
      if (!this.result) return p;
      const now = remeasured(this.view, last ? { ...p, of: last } : p);
      if (now?.of) this.pinTrack.set(p, now.of);
      return now ?? gonePin(p);
    });
    this.pinsNow = { src, result: this.result, units: this.store.doc.units, out };
    return out;
  }
  /** Where each pin's faces and edges were found last. */
  private pinTrack = new WeakMap<PinDef, PinOf[]>();
  private pinKeep = 0;

  /**
   * The project keeps where its pins' faces and edges are now (a moment after the model has settled): opened again,
   * or a step undone, they are looked for from there. Not a step of its own to undo.
   */
  private keepPinTrack(): void {
    window.clearTimeout(this.pinKeep);
    this.pinKeep = window.setTimeout(() => {
      if (this.kernel.busy || this.tool !== this.selectTool) return;
      const live = this.pins;
      const kept = this.store.doc.pins;
      if (live.length !== kept.length || !live.some((p, i) => p.of && JSON.stringify(p.of) !== JSON.stringify(kept[i].of))) return;
      this.store.adopt((d) => (d.pins = d.pins.map((p, i) => (live[i]?.of ? { ...p, of: live[i].of } : p))));
    }, 800);
  }
  private pinsNow: { src: PinDef[]; result: RegenResult | null; units: Units; out: PinDef[] } | null = null;
  private pinsShown = "";

  setPins(p: PinDef[]): void {
    this.store.commit((d) => (d.pins = p));
  }

  addPin(pin: PinDef): void {
    this.setPins([...this.pins, pin]);
    this.ui.toast(`Pinned ${pin.text}`);
  }

  /** The pinned measurement whose label is at that place on the page (null: none). */
  pinAt(clientX: number, clientY: number): number | null {
    return this.pinLayer.hit(clientX, clientY);
  }

  /** Give a variable another name, everywhere it is used. What is wrong with the name, or null: done. */
  /** Items' Rename: a body's own name, or a step's name in History. */
  private async renameItem(id: string, current: string, isBody: boolean): Promise<void> {
    const v = await this.ui.dialog("Rename", [{ key: "name", label: "Name", value: current }]);
    const name = v?.name.trim();
    // (OK with the name as it was: nothing changes. A body's automatic name was stored as a name of its own, and it
    // no longer followed its step's name.)
    if (!name || name === current.trim()) return;
    if (isBody) this.store.commit((d) => (d.names = { ...(d.names ?? {}), [id]: name }));
    else this.store.update(id, { name });
  }

  renameVar(from: string, to: string): string | null {
    // (Tried on a copy: the name is taken everywhere it is used, or not at all.)
    const trial = structuredClone(this.store.doc);
    const problem = nameProblem(trial, from, to);
    if (problem) return problem;
    renameVariable(trial, from, to);
    this.store.commit((d) => {
      d.variables = trial.variables;
      d.features = trial.features;
    });
    return null;
  }

  /** Set a variable's formula; false when it isn't a valid value (nothing changes). */
  setVar(name: string, expr: string): boolean {
    const list = this.store.doc.variables;
    const next = list.map((v) => (v.name === name ? { name, expr } : v));
    setVariables(next);
    // (An angle - "30 deg" - is a value too: read only as a length, one in the project refused every change here.)
    const bad = next.some((v) => !isValue(v.expr));
    setVariables(list);
    if (bad) return false;
    if (list.find((v) => v.name === name)?.expr !== expr) this.store.commit((d) => (d.variables = next));
    return true;
  }

  /** A pinned measurement pointed at in Measure's list (null: none): shown lit on the model. */
  lightPin(i: number | null): void {
    this.pinLayer.light(i);
  }

  private showPins(): void {
    // (Only when they changed: this runs with every model made, a drag's previews too.)
    // A pin of bodies that are all hidden (in Items, or left out by isolating) is hidden with them. (Its value and
    // line stayed in the air where the body had been.)
    const off = this.pins.map((p) => !!p.of?.length && p.of.every((o) => this.view.isHidden(o.body)));
    const key = JSON.stringify([this.pins, settings.value.showPinned, off]);
    if (key === this.pinsShown) return;
    this.pinsShown = key;
    this.pinLayer.set(this.pins, settings.value.showPinned, off);
  }

  /** Bodies and features seen at the last rebuild: anything new while isolating joins the isolated set. */
  private known: Set<string> | null = null;

  revealInItems(ids: string[]): void {
    this.items.reveal(ids);
  }

  /** A pick from the Items list: it joins what's picked (picked already: it leaves), as taps in the view do. */
  private togglePick(s: Sel): void {
    // (Another tool's highlights aren't picks.)
    const had = this.tool === this.selectTool ? this.selection : [];
    this.setTool(null);
    const i = had.findIndex((x) => sameSel(x, s));
    this.setSelection(i >= 0 ? had.filter((_, k) => k !== i) : [...had, s]);
  }

  isolate(bodies: string[] | null): void {
    this.isolated = bodies?.length ? [...bodies] : null;
    // What exists now; anything made from here on joins the isolated set.
    this.known = new Set([...(this.result?.bodies ?? []).map((b) => b.id), ...this.store.doc.features.map((f) => f.id)]);
    this.applyVisibility();
    // Isolated bodies are all there is: sketches, planes, axes and images step out too.
    this.refreshConstruction();
    this.refreshSketches();
    if (this.tool === this.selectTool) this.selectTool.refresh();
    this.items.render(this.result);
  }

  /**
   * What isolating shows: the isolated bodies (and what was made since), plus
   * the sketches drawn on a face of one of those bodies - they belong to it,
   * so their shapes can be picked (extrude, offset…) like on any face.
   */
  isolatedWithSketches(): string[] | null {
    if (!this.isolated) return null;
    const iso = new Set(this.isolated);
    const onIsolated = this.store.doc.features.filter((f) => f.type === "sketch" && !!f.attachedTo && iso.has(f.attachedTo.body) && !iso.has(f.id)).map((f) => f.id);
    return onIsolated.length ? [...this.isolated, ...onIsolated] : this.isolated;
  }

  /** Hidden (Items) + not isolated → invisible and unpickable. */
  private applyVisibility(): void {
    const hidden = new Set(this.store.doc.hidden);
    if (this.isolated) for (const b of this.result?.bodies ?? []) if (!this.isolated.includes(b.id)) hidden.add(b.id);
    this.view.setHidden(hidden);
    this.showPins();
  }

  sketchPlane(id: string): PlaneDef | undefined {
    return this.result?.sketchPlanes[id] ?? this.store.find<SketchFeature>(id)?.plane;
  }

  sketchCurves(id: string): SketchEntity[] {
    return [...(this.sketchFeature(id)?.entities ?? []), ...(this.result?.sketchBoundaries[id] ?? [])];
  }

  /**
   * A sketch, by its id - or a 3D Sketch's loop plane (see sketch/loopPlanes): the sketch's lines lying flat on it, laid
   * on it, as a sketch of its own (its shapes are picked and extruded as any sketch's).
   */
  sketchFeature(id: string): SketchFeature | undefined {
    const f = this.store.find<SketchFeature>(id);
    if (f || !isLoop(id)) return f?.type === "sketch" ? f : undefined;
    const lines = this.result?.loops?.[id];
    const plane = this.result?.sketchPlanes[id];
    const parent = this.store.find<SketchFeature>(loopParent(id));
    return lines && plane && parent?.type === "sketch" ? ({ id, name: parent.name, type: "sketch", plane, entities: lines } as SketchFeature) : undefined;
  }

  /**
   * The Stop button by the spinner: the engine stops (between two steps, keeping what it built - or, stuck in one
   * long step, thrown away) and the change that started it is taken back: a live preview is cancelled, a committed
   * change undone. With nothing to take back - a project just opened or read again, or the rebuild after an earlier
   * Stop - the steps from the one it stopped at are rolled back (the History's breakpoint), so it is not all built
   * again: Stop stops. What is done while it is stopping stays as it is: nothing of it is taken back or closed.
   */
  private async stopWork(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    const button = document.querySelector<HTMLButtonElement>(".busy-stop");
    if (button) {
      button.disabled = true;
      button.textContent = "Stopping…";
    }
    try {
      const running = this.kernel.running;
      const doc = this.store.doc;
      const tool = this.tool;
      const committed = !running || running === doc.features;
      // (The rebuild a Stop itself started: taking back yet another change is not what this Stop is for.)
      const again = !!running && running === this.afterStop;
      // (The project as it was opened or read: no change of now to take back - the last one of the session before
      // is not it.)
      const opening = this.store.justOpened;
      const { at, fresh } = await this.kernel.stop();
      // The engine may take a few seconds to answer, and nothing is held up meanwhile. An edit made then, an Undo,
      // another project opened: the project is no longer the one this Stop was pressed for - it stops, and takes
      // nothing back (it undid that edit, and left the change it was pressed for). Nor is a tool opened meanwhile
      // the one to close.
      const moved = this.store.doc !== doc;
      if (this.tool === tool && tool !== this.selectTool && !(tool instanceof SketchTool)) this.setTool(null);
      if (moved) {
        void this.regenerate();
        return void this.ui.toast("Stopped");
      }
      if (!running) {
        // Other work (an export, a drawing): its engine is a fresh one - the model is built again.
        void this.regenerate();
        return void this.ui.toast("Stopped");
      }
      if (!committed) {
        void this.regenerate();
        return void this.ui.toast("Stopped - the change was cancelled");
      }
      if (!at && !fresh) return; // (It had finished.)
      if (this.store.canUndo && !again && !opening) {
        this.store.undo();
        this.afterStop = this.store.doc.features;
        return void this.ui.toast("Stopped - the last change was taken back");
      }
      const i = at ? this.store.features.findIndex((f) => f.id === at) : -1;
      if (i < 0) {
        void this.regenerate();
        return void this.ui.toast("Stopped");
      }
      const off = this.store.features.length - i;
      const name = this.store.features[i].name;
      this.store.commit((d) => d.features.forEach((f, k) => (k >= i ? (f.rolledBack = true) : delete f.rolledBack)));
      // (Rolled back from there already - nothing changed, so nothing asked for the model: what is built is shown.)
      if (this.store.doc === doc) void this.regenerate();
      this.afterStop = this.store.doc.features;
      this.ui.toast(`Stopped at ${name}: it and the steps after it (${off} in all) are rolled back. Remove the breakpoint in History to build them again.`);
    } finally {
      this.stopping = false;
      if (button) {
        button.disabled = false;
        button.textContent = "Stop";
      }
    }
  }
  private stopping = false;
  /** The steps a Stop went back to: stopped again while they are rebuilt, nothing more is taken back. */
  private afterStop: Feature[] | null = null;

  async preview(features: Feature[]): Promise<RegenResult | null> {
    const opened = this.opened;
    const r = await this.kernel.regenerate(features);
    // (A tool's try of the project left, answered after another was opened: not shown over that one.)
    if (this.opened !== opened) return null;
    if (r) this.apply(r, features);
    return r;
  }

  private docChanged(): void {
    setUnits(this.store.doc.units);
    setVariables(this.store.doc.variables);
    this.ui.refreshRight();
    this.showPins();
    this.view.setBodyColors(this.store.doc.colors ?? {}, this.store.doc.opacity ?? {});
    // New planes, sketches and names show in Items now, not once a long rebuild
    // has finished (a plane just made wasn't there to tap for seconds).
    this.items.render(this.result);
    // A change that leaves the model's steps as they were - a body renamed, coloured or hidden, a material, a joint,
    // an assembly's pose, a pin, a saved view - needs no model made again: what is shown is brought up to date from
    // the model there is. (Each of them went to the engine and back: a fifth of a second on a ten-step part.)
    const steps = JSON.stringify([this.store.doc.features, this.store.doc.variables]);
    // (Only the project's own model: one a tool is trying out is not the project's.)
    if (this.result && this.result === this.made && !this.regenerating && steps === this.madeFor) return this.apply(this.result, this.store.doc.features);
    // (The same while a project just opened is shown as last built, its build under way behind: a body hidden or
    // renamed then is shown so at once, and the build is not asked for again.)
    if (this.result && this.quietBuild && steps === this.madeFor) return this.apply(this.result, this.store.doc.features);
    this.madeFor = steps;
    void this.regenerate();
  }

  /** History's Play: the model built again step by step (ui/timelapse.ts). The sketch it is showing, hidden or not. */
  private playSketch: string | null = null;
  readonly timelapse: Timelapse = new Timelapse({
    view: () => this.view,
    steps: () => this.store.doc.features,
    build: (fs) => this.kernel.regenerate(fs),
    waiting: (on) => this.recording?.hold("build", on),
    show: (r, fs, sketch) => {
      this.playSketch = sketch;
      this.apply(r, fs);
      this.recording?.start();
    },
    restore: () => {
      this.playSketch = null;
      this.madeFor = "";
      void this.regenerate();
    },
    state: (s) => {
      this.ui.playButton(s);
      this.recording?.hold("paused", s === "paused");
      const rec = !!this.recording;
      this.ui.passingHint(
        s === "idle"
          ? null
          : s === "playing"
            ? rec
              ? "Recording: keep the app on screen until it ends, then the video is saved. Pause, then Reset, stops it and saves nothing."
              : "Playing how the model was built. Pause (in History) holds it; Esc brings the model back as it is."
            : rec
              ? "Recording paused. Reset (in History) stops it and saves nothing."
              : "Paused. Reset (in History) brings the model back as it is.",
      );
    },
    mark: (at) => {
      this.ui.playStep(at);
      this.recording?.caption(at);
    },
  });

  /** History's Play being recorded (ui/timelapseVideo.ts, loaded when first asked for). */
  private recording: import("./ui/timelapseVideo").TimelapseVideo | null = null;

  /** History played from the first step to the last and saved as a video: MP4, or WebM where the browser records no MP4. */
  private async recordTimelapse(): Promise<void> {
    if (this.timelapse.state !== "idle" || this.recording) return;
    if (!this.store.doc.features.some((f) => !f.suppressed && !f.rolledBack)) return this.ui.toast("Nothing to play yet: the project has no steps");
    const { TimelapseVideo } = await import("./ui/timelapseVideo");
    if (!TimelapseVideo.supported()) return this.ui.toast("This browser can't record video", "error");
    this.setTool(null);
    const rec = (this.recording = new TimelapseVideo(this.view));
    this.ui.recordButton(true);
    let blob: Blob | null = null;
    try {
      const whole = await this.timelapse.play(() => rec.insets());
      blob = await rec.finish(whole);
      if (!whole) this.ui.toast("Recording stopped - nothing was saved");
    } finally {
      this.recording = null;
      this.ui.recordButton(false);
    }
    if (!blob) return;
    if (rec.ext !== "mp4") this.ui.toast("This browser records WebM, not MP4: saved as .webm");
    await this.deliver(blob, `${projectFileName(this.store.doc.name, "timelapse")}.${rec.ext}`, "download");
  }

  /** The steps (and variables) the model on the screen was asked for, as text; and how many askings are under way. */
  private madeFor = "";
  private made: RegenResult | null = null;
  private regenerating = 0;

  /** The tags where the variables act on the model as it is now (Variables on). */
  private showVariableTags(): void {
    if (this.varsOn && this.result) this.varTags.set(variableTags(this.store.doc.variables, this.store.doc.features, this.result));
  }

  private toggleVariables(): void {
    if (this.varsOn) return this.variablesOff();
    this.varsOn = true;
    this.showVariableTags();
    this.varTags.setVisible(true);
    this.setTool(new VariablesTool(this));
  }

  /** The tags on or off, the card staying (its On switch). */
  showVariables(on: boolean): void {
    this.varsOn = on;
    if (on) this.showVariableTags();
    this.varTags.setVisible(on);
    this.refreshTools();
  }

  variablesOff(): void {
    this.varsOn = false;
    this.varTags.setVisible(false);
    if (this.tool instanceof VariablesTool) this.setTool(null);
    this.refreshTools();
  }

  private setUnits(u: Units): void {
    let kept = { changed: 0, lost: 0 };
    this.store.commit((d) => {
      // Every formula keeps the size it had: its plain lengths now say the unit they were typed in.
      kept = keepSizes(d, d.units ?? "mm", u);
      d.units = u;
    });
    if (kept.lost) this.ui.toast(`${kept.lost} formula${kept.lost === 1 ? "" : "s"} could not be kept as ${kept.lost === 1 ? "it was" : "they were"}: check the sizes that use ${kept.lost === 1 ? "it" : "them"}`, "error");
    else if (kept.changed) this.ui.toast(`Nothing changes size: the plain numbers in ${kept.changed === 1 ? "a formula" : `${kept.changed} formulas`} now say their unit`);
  }

  private async regenerate(): Promise<void> {
    const features = this.store.doc.features;
    const opened = this.opened;
    // (A change asked for while the project just opened is built behind what is shown: it is waited for - said so.)
    this.endQuiet();
    this.regenerating++;
    // A build that may be too much for the page - the first of a project just opened, or one with a file in it that
    // has not been built yet - is marked as under way. If the page dies in it, the next start finds the mark.
    const files = features.filter((f) => f.type === "import" && !f.suppressed && !this.builtFiles.has(f.id)).map((f) => f.id);
    const risky = files.length > 0 || !this.builtOnce;
    const mark = risky ? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` : "";
    if (risky) setBuilding({ mark, files, drawing: false });
    let r: RegenResult | null = null;
    const building = this.kernel.regenerate(features, true);
    // Just opened, not built here yet: shown at once as it was last built on this device, while it is built.
    if (!this.builtOnce) void this.showKept(features);
    try {
      r = await building;
    } finally {
      this.regenerating--;
    }
    // (Asked for before History's Play began, answered during it: not shown over the stage on show. Play ends by
    // asking again.)
    if (r && this.timelapse.state !== "idle") r = null;
    // (Asked for in the project open before another was opened, and finished all the same: that project's bodies
    // were shown in this one until its own were built, and it was taken for built here.)
    if (r && this.opened !== opened) r = null;
    if (r) {
      const own = features === this.store.doc.features;
      // (The model was on screen: what is picked on it is found again on the new one.)
      const from = this.result === this.made;
      this.made = r;
      this.apply(r, features, from);
      this.builtOnce = true;
      this.quietBuild = false;
      clearInterval(this.quietWatch);
      for (const id of files) this.builtFiles.add(id);
      if (own) this.keepBuiltSoon(r);
    }
    // (Not made - stopped, or overtaken: the next change asks again, whatever it is.)
    else {
      this.madeFor = "";
      this.endQuiet();
    }
    // Built: what is left is drawing it. The mark says so, and goes once a frame or two have been drawn - or a
    // moment later where frames are not being drawn (the page out of sight), or when the page is put out of sight.
    // (Stopped before it was made: no build is under way, and none died.)
    if (risky && !r && readBuilding()?.mark === mark) setBuilding(null);
    if (risky && r && readBuilding()?.mark === mark) {
      setBuilding({ mark, files, drawing: true });
      const clear = () => {
        if (readBuilding()?.mark !== mark) return;
        setBuilding(null);
        setDied(0);
      };
      requestAnimationFrame(() => requestAnimationFrame(clear));
      setTimeout(clear, 2500);
    }
  }

  /** The project just opened is shown as last built (see showKept) while the engine builds it: no spinner for that. */
  private quietBuild = false;
  /** A project has been shown as last built (and fitted) since the app started. */
  private shownKept = false;

  /**
   * The project just opened, as it was last built on this device for the same steps (doc/built.ts): given to the view
   * at once - to look at, turn and pick from - while the engine builds it behind (it is there to edit once built).
   */
  private async showKept(features: readonly Feature[]): Promise<void> {
    const id = this.projectId;
    // (Bodies a folder is still waiting for are filed by the build itself.)
    if (!id || this.quietBuild || this.store.doc.folders?.some((f) => f.fresh?.length)) return;
    const kept = await builtFor(id, builtKey(this.store.doc, features));
    // (Built meanwhile, changed, another project opened, or no build under way to take its place: not this.)
    if (!kept || this.builtOnce || this.quietBuild || !this.regenerating || this.store.doc.features !== features || this.projectId !== id) return;
    // Its meshes under keys no engine gives (theirs count up from 1): the build's own, the same bodies under the
    // same numbers, are drawn afresh - not taken for these. And nothing of it taken into the project (curves the
    // engine moved, patterns used whole): the build brings those.
    const shown: RegenResult = { ...kept, bodies: kept.bodies.map((b) => ({ ...b, key: --this.keptKey })), sketchEntities: undefined, whole: undefined };
    this.apply(shown, features);
    this.quietBuild = true;
    this.shownKept = true;
    this.kernel.onBusy?.(false);
    this.view.fitAll(false);
    // Anything else asked of the engine meanwhile (a tool's preview, an export) waits behind the build: said, then.
    clearInterval(this.quietWatch);
    this.quietWatch = window.setInterval(() => {
      if (!this.quietBuild) return clearInterval(this.quietWatch);
      if (this.kernel.waiting > 1) this.endQuiet();
    }, 300);
  }
  private keptKey = 0;
  private quietWatch = 0;
  /** The build behind a project shown as kept is waited for after all: the spinner, if the engine is at work. */
  private endQuiet(): void {
    if (!this.quietBuild) return;
    this.quietBuild = false;
    clearInterval(this.quietWatch);
    if (this.kernel.busy) this.kernel.onBusy?.(true);
  }

  /** The project's build, kept on this device a moment after it is shown (when nothing else is under way). */
  private keepTimer = 0;
  private keepBuiltSoon(r: RegenResult): void {
    const id = this.projectId;
    if (!id) return;
    const features = this.store.doc.features;
    const key = builtKey(this.store.doc);
    clearTimeout(this.keepTimer);
    // (When the engine is at rest: tried again a few times while it is not.)
    const tryKeep = (left: number) => {
      this.keepTimer = window.setTimeout(() => {
        if (this.projectId !== id || this.store.doc.features !== features) return;
        if (this.kernel.busy) return void (left > 0 && tryKeep(left - 1));
        void keepBuilt(id, key, r);
      }, 2000);
    };
    tryKeep(5);
  }

  /** The mark a build left behind before this start, if the page died in it: read, and taken away, before anything is built now. */
  private readonly diedBefore = takeBuilding();

  /** The project has been built once since it was opened; the files in it that have been built. */
  private builtOnce = false;
  /** How many times another project has been opened (a build asked for before that is not this project's). */
  private opened = 0;
  private builtFiles = new Set<string>();

  /**
   * At the start: did the page die building this project last time (it ran out of memory on a file brought in)?
   * Then it would die again now, and at every start after: the project could not be opened at all. The step it
   * died on is switched off - still in History, to delete or to try again - and that is said. So is a mesh far
   * over what can be brought in, from before files were checked on the way in.
   */
  private afterCrash(): void {
    // (The mark was read as the app was made - see diedBefore - not here: by now this start's own first build
    // has put its mark there, and that was taken for a death at every start.)
    const died = this.diedBefore;
    const fs = this.store.doc.features;
    const off = new Set<string>();
    // How sure it is. The page died while the engine was building a file that had not been built before: that file,
    // at once. Anything less plain - it died with no such file, or after the build, while drawing - may as well
    // have been a phone putting the page away, or a reload at the wrong moment: nothing is switched off for one
    // such start (a harmless Extrude was, after an ordinary reload). Twice running is no accident.
    const again = died ? readDied() + 1 : 0;
    setDied(again);
    const sure = !!died && ((!died.drawing && died.files.length > 0) || again >= 2);
    for (const id of farTooBig(fs)) off.add(id);
    for (const f of fs) if (sure && f.type === "import" && !f.suppressed && died!.files.includes(f.id)) off.add(f.id);
    // (Died twice with no file to blame: the last step that is on.)
    if (sure && !off.size) {
      const last = [...fs].reverse().find((f) => !f.suppressed && !f.rolledBack);
      if (last) off.add(last.id);
    }
    if (!off.size) return;
    setDied(0);
    const names = fs.filter((f) => off.has(f.id)).map((f) => (f.type === "import" && f.fileName) || f.name);
    this.store.adopt((d) => {
      for (const f of d.features) if (off.has(f.id)) f.suppressed = true;
    });
    void this.store.flush();
    const what = names.length === 1 ? names[0] : `${names.length} steps`;
    // (A window to close, not a line that is gone in a moment: it is why something of theirs is not there.)
    const note = `It ran out of memory, most likely. ${what} is switched off so that the project opens. In History, delete that step, or tap its eye to try it again.`;
    setTimeout(() => void this.ui.ask("This project did not finish opening last time", note, [{ id: "ok", label: "OK", primary: true }]), 1500);
  }

  /** Sketches the engine moved the curves of (they follow a body): those curves, by the sketch as it was sent. */
  private solved = new WeakMap<Feature, SketchEntity[]>();

  private apply(r: RegenResult, features: readonly Feature[], from = false): void {
    // The bodies and corners picked on, as they were (a pick's face or edge number is of the model it was made on).
    const was = from ? new Map(this.selection.flatMap((s) => (s.kind === "face" || s.kind === "edge" || s.kind === "vertex" ? [[s.body, this.view.body(s.body)] as const] : []))) : null;
    const corner = (s: Sel) => (s.kind === "vertex" ? this.view.vertexOf(s.body, s.vertex) : undefined);
    const corners = was ? this.selection.map(corner) : [];
    this.result = r;
    this.solved = new WeakMap();
    if (r.sketchEntities) {
      const moved = r.sketchEntities;
      for (const f of features) if (moved[f.id]) this.solved.set(f, moved[f.id]);
      // The project as it is (not a preview of a change): they are the sketch's curves from now on.
      if (features === this.store.doc.features) {
        this.store.adopt((d) => {
          for (const f of d.features) if (f.type === "sketch" && moved[f.id]) f.entities = moved[f.id];
        });
        features = this.store.doc.features;
      }
    }
    // Bodies of a project just inserted that its folder was waiting for (see doc/insertProject.ts): in they go.
    if (features === this.store.doc.features && this.store.doc.folders?.some((f) => f.fresh?.length)) {
      const built = r.bodies.map((b) => b.id);
      this.store.adopt((d) => void fileFreshBodies(d, built));
      features = this.store.doc.features;
    }
    // Which patterns a step used whole, as it was made: kept with it (they stay whole when a count changes).
    if (r.whole && features === this.store.doc.features) {
      const whole = r.whole;
      this.store.adopt((d) => {
        for (const f of d.features) if ((f.type === "boolean" || f.type === "delete" || f.type === "transform" || f.type === "split") && whole[f.id] && !f.whole) f.whole = whole[f.id];
      });
      features = this.store.doc.features;
    }
    const now = new Set([...r.bodies.map((b) => b.id), ...features.map((f) => f.id)]);
    if (this.isolated) {
      // Made while isolating (a copy, a new sketch or plane): it belongs with what's shown.
      if (this.known) for (const id of now) if (!this.known.has(id)) this.isolated.push(id);
      // (A body gone for a while stays on the list, so a step undone and done again brings it back as it was. A body
      // left out of isolating, its step undone and done again, came back shown with the isolated ones. And a preview
      // in which the isolated body failed for a moment - a size typed as 0 - ended isolating for good: only the
      // project as it is ends it.)
      if (features === this.store.doc.features && !this.isolated.some((id) => r.bodies.some((b) => b.id === id))) this.isolated = null;
    }
    // (Everything there has been since isolating: one undone and done again is not new.)
    if (this.known && this.isolated) for (const id of now) this.known.add(id);
    else this.known = now;
    this.view.setBodies(r.bodies);
    this.showPins();
    if (features === this.store.doc.features && this.store.doc.pins.length) this.keepPinTrack();
    this.applyVisibility();
    this.refreshConstruction(features);
    this.refreshSketches(features);
    // A model made again (a step undone, changed or added): each face, edge and corner picked is found on it again,
    // or let go. (A body whose mesh is the same keeps them as they are.)
    if (was?.size)
      this.selection = this.selection.flatMap((s, k): Sel[] => {
        const old = "body" in s ? was.get(s.body) : undefined;
        const now = "body" in s ? this.view.body(s.body) : undefined;
        if (!old || !now || old === now || old.key === now.key) return [s];
        if (s.kind === "face" || s.kind === "edge") {
          const i = samePickIn(old, now, s);
          return i < 0 ? [] : [s.kind === "face" ? { ...s, face: i } : { ...s, edge: i }];
        }
        if (s.kind !== "vertex") return [s];
        const p = corners[k];
        if (!p) return [];
        for (let i = 0; ; i++) {
          const q = this.view.vertexOf(s.body, i);
          if (!q) return [];
          if (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 1e-4) return [{ ...s, vertex: i }];
        }
      });
    // So is each sketch shape picked (its sketch changed - a curve undone - numbers its shapes again).
    if (from && this.selection.some((s) => s.kind === "profile")) {
      const shapes = new Map<string, Region[]>();
      this.selection = this.selection.flatMap((s): Sel[] => {
        const p = s.kind === "profile" ? this.profileAt.get(s) : undefined;
        if (s.kind !== "profile" || !p || !features.some((f) => f.id === s.sketch)) return [s];
        if (!shapes.has(s.sketch)) shapes.set(s.sketch, arrangement(this.sketchCurves(s.sketch)).regions);
        const i = profileHolding(shapes.get(s.sketch)!, p, s.region);
        if (i < 0) return [];
        if (i === s.region) return [s];
        const n = { ...s, region: i };
        this.profileAt.set(n, p);
        return [n];
      });
    }
    // Drop selections that point at geometry that no longer exists.
    this.selection = this.selection.filter((s) => {
      if (s.kind === "profile" || s.kind === "curve" || s.kind === "point") return !!this.sketchFeature(s.sketch) || features.some((f) => f.id === s.sketch);
      if (s.kind === "plane" || s.kind === "axis") return !!this.view.planeOf(s.id) || !!this.view.axisOf(s.id);
      if (s.kind === "image") return features.some((f) => f.id === s.id);
      if (s.kind === "origin") return true;
      const b = this.view.body(s.body);
      if (!b) return false;
      if (s.kind === "face") return s.face < b.faces.length;
      if (s.kind === "edge") return s.edge < b.edges.length;
      if (s.kind === "vertex") return !!this.view.vertexOf(s.body, s.vertex);
      return true;
    });
    this.refreshHighlights();
    // (Once: the selection tool's own refresh was run a second time after this.)
    this.tool.refresh?.();
    this.showPose();
    this.renderHistory();
    this.items.render(r);
    this.showVariableTags();
    const open = this.openBodies(r);
    this.ui.setWarning(
      open.length
        ? `⚠ ${open.length === 1 ? (this.store.doc.names?.[open[0].id] ?? open[0].name) : `${open.length} bodies`} not closed - ${open.reduce((s, b) => s + b.openEdges.length, 0)} open edge(s) shown in orange`
        : this.store.problems[0]
          ? `⚠ ${this.store.problems[0]}`
          : null,
    );
    // (Steps of the project only: one being tried - a Delete Face its
    // neighbours can't close - isn't in History, and says why itself.)
    const ids = new Set(this.store.features.map((f) => f.id));
    const failed = r.errors.filter((e) => ids.has(e.featureId));
    const errs = failed.map((e) => e.featureId + e.message).join();
    if (errs && errs !== this.shownErrors && this.tool === this.selectTool) {
      this.ui.toast(`${failed.length} step${failed.length > 1 ? "s" : ""} failed to rebuild - see History`, "error");
    }
    this.shownErrors = errs;
  }

  private refreshConstruction(features: readonly Feature[] = this.store.doc.features): void {
    const r = this.result;
    if (!r) return;
    const hidden = new Set(this.store.doc.hidden);
    // Isolating: only what's isolated (or was made since) shows.
    const shown = (id: string) => !hidden.has(id) && (!this.isolated || this.isolated.includes(id));
    this.view.setConstruction(r.planes.filter((p) => shown(p.id)), r.axes.filter((a) => shown(a.id)));
    this.view.setImages(features.filter((f): f is ImageFeature => f.type === "image" && !f.suppressed && !f.rolledBack && shown(f.id)));
  }

  /** The sketch being edited: which curves its constraints hold completely (worked out once per change). */
  private definedCache: { entities: unknown; constraints: unknown; defined: Set<string> | undefined; all: boolean } | null = null;

  private definedOf(s: SketchFeature): Set<string> | undefined {
    const c = this.definedCache;
    if (c && c.entities === s.entities && c.constraints === s.constraints) return c.defined;
    const r = definedCurves(s.entities, s.constraints ?? []);
    const all = !!r?.all && s.entities.some((e) => !e.construction);
    // Just became fully defined: say so (the curves have turned green).
    if (all && c && !c.all) this.ui.toast("Sketch fully defined");
    this.definedCache = { entities: s.entities, constraints: s.constraints, defined: r?.defined, all };
    return r?.defined;
  }

  /** Sketches hidden (after use) that were shown again: meant to be used again, so tappable through bodies. */
  private revealed = new Set<string>();
  private wasHidden = new Set<string>();

  private refreshSketches(features: readonly Feature[] = this.store.doc.features): void {
    const hidden = new Set(this.store.doc.hidden);
    for (const id of this.wasHidden) if (!hidden.has(id)) this.revealed.add(id);
    for (const id of hidden) this.revealed.delete(id);
    this.wasHidden = hidden;
    const iso = this.isolatedWithSketches();
    const sketches = features
      .filter((f): f is SketchFeature => f.type === "sketch" && !f.suppressed && !f.rolledBack && ((!hidden.has(f.id) && (!iso || iso.includes(f.id))) || f.id === this.tool.activeSketch || f.id === this.playSketch))
      .map((s) => ({ ...s, entities: this.solved.get(s) ?? s.entities, plane: this.result?.sketchPlanes[s.id] ?? s.plane, boundary: this.result?.sketchBoundaries[s.id] }))
      .map((s) => (s.id === this.tool.activeSketch ? { ...s, defined: this.definedOf(s) } : s));
    // A 3D Sketch's loop planes, with it: their shapes only (the lines are its own, drawn with it) - given as the plane's
    // outline, which is not drawn.
    sketches.push(
      ...Object.entries(this.result?.loops ?? {}).flatMap(([id, lines]) => {
        const of = sketches.find((s) => s.id === loopParent(id));
        const plane = this.result?.sketchPlanes[id];
        return of && plane && !hidden.has(id) ? [{ id, name: of.name, type: "sketch" as const, plane, entities: [], boundary: lines }] : [];
      }),
    );
    // Drawn but not made into anything yet: shown through bodies, and a tap on it finds it there
    // (a pocket sketched on a plane through the middle of a body is inside it). The same
    // for one used, hidden, and shown again in Items: the pocket's sketch shown to fill
    // the pocket with a core couldn't be tapped through the frame round it.
    const used = new Set(features.filter((f) => !f.suppressed && !f.rolledBack).flatMap(sketchesUsed));
    this.view.setSketches(sketches, this.tool.activeSketch, new Set(sketches.filter((s) => !used.has(s.id) || this.revealed.has(s.id)).map((s) => s.id)));
  }

  private refreshHighlights(): void {
    this.view.setHighlights(this.selection, this.lit.length ? [...(this.hover ? [this.hover] : []), ...this.lit] : this.hover);
  }

  /** Lit as the pointer is on the model is: a word of the bottom line the pointer is over (XY, 3D Sketch). */
  private lit: Sel[] = [];

  light(sels: Sel[] | null): void {
    if (!sels?.length && !this.lit.length) return;
    this.lit = sels ?? [];
    this.refreshHighlights();
  }

  // ------------------------------------------------------------ history

  /**
   * Bodies with open edges - except freeform surfaces that are meant to be
   * open sheets (not thickened): those aren't a problem.
   */
  private openBodies(r: RegenResult | null) {
    return (r?.bodies ?? []).filter((b) => {
      if (!b.openEdges?.length) return false;
      // A surface on purpose (or a copy of one) isn't meant to be closed.
      const f = this.store.find(b.id);
      const ff = f?.type === "freeform" ? editedStep<typeof f>(this.store.features, f.id) : freeformBodies(this.store.features).get(b.id)?.feature;
      return !(ff?.surface && !ff.thickness);
    });
  }

  /** What the History rows were last made from (everything a row shows). */
  private historyShown = "";

  private renderHistory(): void {
    const warnings = new Map<string, string>();
    for (const b of this.openBodies(this.result)) warnings.set(b.id.split(":")[0], `${b.name}: not closed - ${b.openEdges.length} open edge(s)`);
    for (const n of this.result?.notes ?? []) warnings.set(n.featureId, warnings.has(n.featureId) ? `${warnings.get(n.featureId)} ${n.message}` : n.message);
    // The same rows as are there: left as they are (every step of a drag's
    // preview rebuilt the whole list - 5 ms for 200 steps, far more on a phone).
    const doc = this.store.doc;
    const shown = JSON.stringify([
      doc.features.map((f) => [f.id, f.name, f.type, f.suppressed ? 1 : 0, f.rolledBack ? 1 : 0, f.type === "sketch" || f.type === "freeform" || f.type === "freeformEdit" ? (f.log ?? 0) : 0, f.type === "transform" && f.steps?.length ? (f.unlinked ? 2 : 1) : 0]),
      this.result?.errors ?? [],
      this.tool.editingId ?? this.tool.activeSketch ?? null,
      [...warnings],
      doc.hidden,
      doc.historyGroups ?? [],
    ]);
    if (shown === this.historyShown) return;
    this.historyShown = shown;
    // The rows are rebuilt: a hover on an old row is over.
    this.view.setStepHover(null);
    this.ui.renderHistory(this.store.doc.features, this.result?.errors ?? [], this.tool.editingId ?? this.tool.activeSketch ?? null, {
      edit: (id, pick, step) => this.editFeature(id, pick, step),
      hover: (id) => this.view.setStepHover(id ? this.stepTargets(id) : null),
      toggle: (id) => {
        const f = this.store.find(id);
        if (f) this.store.update(id, { suppressed: !f.suppressed });
      },
      relink: (id) => {
        const f = this.store.find(id);
        if (f?.type !== "transform") return;
        this.store.update(id, { unlinked: f.unlinked ? undefined : true });
        this.ui.toast(f.unlinked ? "Linked: what is made on one side from now on is made on the others too" : "Unlinked: each side is changed by itself from now on");
      },
      isHidden: (id) => this.store.doc.hidden.includes(id),
      toggleHidden: (id) => this.store.commit((d) => (d.hidden = d.hidden.includes(id) ? d.hidden.filter((x) => x !== id) : [...d.hidden, id])),
      remove: (id) => {
        if (this.tool !== this.selectTool) this.setTool(null);
        this.store.remove(id);
      },
      groups: this.store.doc.historyGroups ?? [],
      setGroups: (next) => this.store.commit((d) => (d.historyGroups = next.length ? next : undefined)),
      suppress: (ids, off) =>
        this.store.commit((d) => {
          for (const f of d.features) if (ids.includes(f.id)) f.suppressed = off || undefined;
        }),
      askName: async (title, current) => (await this.ui.dialog(title, [{ key: "name", label: "Name", value: current }]))?.name.trim() || null,
      breakAfter: (id) => this.breakAfter(id),
      retype: (id, index, at) => this.retypeMove(id, index, at),
      reopen: (id, index) => this.reopenAction(id, index),
      merge: () => void this.mergeHistory(),
    }, warnings);
  }

  /**
   * A gimbal action in a freeform's list, or an Edit Freeform's, opened again: Edit Freeform with the shape as it was
   * just after it, what it picked picked and its values to change - kept, the changes after it are done again on top
   * and later edits get the same change. Refused in words where something after it changed the cage's points.
   */
  private reopenAction(id: string, index: number): void {
    const why = reopenWhyNot(this.store.features, id, index);
    if (why) return void this.ui.toast(why, "error");
    const f = this.store.find(id);
    if (f?.type === "freeformEdit") {
      const t = editedStep(this.store.features, f.target, f.id);
      if (t?.type === "freeform") return this.setTool(new FreeformTool(this, { feature: t, keep: { edit: f.id, at: index } }));
    } else if (f?.type === "freeform") return this.setTool(new FreeformTool(this, { feature: f, keep: { inPlace: true, at: index } }));
    this.ui.toast("The freeform this edits is gone", "error");
  }

  /** The value box a move in a freeform edit's list is typed again in (one at a time). */
  private retyping: DragTyping | null = null;

  /**
   * A move in a freeform edit's list (History) typed again: its value box by that line, with ƒx - a number, or a
   * variable or formula for it to follow from now on, as the gimbal's box takes. Its points move by the difference in
   * that step and the edits after it (retypeMove); refused in words where a later change to the cage's points stands
   * in the way.
   */
  private retypeMove(id: string, index: number, at: DOMRect): void {
    const step = this.store.find<FreeformFeature | FreeformEditFeature>(id);
    const entry = step?.log?.[index];
    if (!entry || entry.d === undefined) return;
    this.retyping?.hideBox();
    const typing = (this.retyping = new DragTyping(this));
    const r = this.view.canvas.getBoundingClientRect();
    // (To the left of the History list, level with the line.)
    const p = { x: at.left - r.left - 190, y: at.top - r.top - 8, tol: 8, type: "mouse" as const, shift: false, add: false };
    typing.box(p, entry.expr ?? trim(toDisplay(entry.d)), {
      kind: "length",
      vars: true,
      apply: (v, text) => {
        const t = text?.trim() ?? "";
        const expr = isExpression(t) ? t : undefined;
        // (Tried on a copy first: refused, nothing is changed and nothing goes on Undo.)
        const why = retypeMove(structuredClone(this.store.doc.features), id, index, v, expr);
        if (why) return void this.ui.toast(why, "error");
        this.store.commit((d) => void retypeMove(d.features, id, index, v, expr));
      },
      commit: () => (typing.hideBox(), (this.retyping = null)),
    });
    // (A press in the workspace - empty space or the model: the box goes, as after Enter. It stayed on the screen.)
    const away = () => {
      if (this.retyping !== typing) return;
      typing.hideBox();
      this.retyping = null;
    };
    this.view.canvas.addEventListener("pointerdown", away, { once: true });
  }

  /**
   * The History's breakpoint: the steps after `id` off (the model as it was
   * there) until it's removed (null). New steps go in at the breakpoint.
   */
  private breakAfter(id: string | null): void {
    if (this.tool !== this.selectTool) this.setTool(null);
    const at = id ? this.store.features.findIndex((f) => f.id === id) : Infinity;
    const later = id ? this.store.features.length - 1 - at : 0;
    if (id && !later) return void this.ui.toast("It's the last step - there's nothing after it to roll back");
    this.store.commit((d) => {
      d.features.forEach((f, i) => {
        if (i > at) f.rolledBack = true;
        else delete f.rolledBack;
      });
    });
    this.ui.toast(id ? `Rolled back to here: ${later} later step${later === 1 ? "" : "s"} off until you remove the breakpoint` : "Breakpoint removed: every step is on again");
  }

  /**
   * Merge: the history flattened into the bodies as they are now (each kept
   * as its exact shape, its name, colour and material kept). Sketches and
   * variables can stay; every other step goes. Undo takes it back.
   */
  private async mergeHistory(): Promise<void> {
    const bodies = this.view.bodyList;
    if (!bodies.length) return void this.ui.toast("There are no bodies yet - nothing to merge into");
    const off = this.store.features.filter((f) => f.rolledBack || f.suppressed).length;
    const v = await this.ui.dialog(
      "Merge history",
      [
        { key: "sketches", label: "Keep the sketches", value: "1", check: true },
        { key: "variables", label: "Keep the variables", value: "1", check: true },
      ],
      `Every step becomes the bodies as they are now: they can't be edited by their steps any more.${off ? ` The ${off} step${off === 1 ? "" : "s"} switched off or after the breakpoint go too.` : ""} Undo takes it back.`,
    );
    if (!v) return;
    if (this.tool !== this.selectTool) this.setTool(null);
    const features = this.store.doc.features.filter((f) => !f.rolledBack);
    const made: Feature[] = [];
    const renamed = new Map<string, string>();
    for (const b of bodies) {
      const blob = await this.kernel.export(features, "step", [b.id], this.shownColors());
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      // The body keeps its id where it can be a step's (names, colours, folders stay with it).
      const id = /^[\w-]+$/.test(b.id) && !made.some((m) => m.id === b.id) ? b.id : this.store.newIdentity("import").id;
      if (id !== b.id) renamed.set(b.id, id);
      const name = this.store.doc.names[b.id] ?? b.name;
      made.push({ id, name, type: "import", format: "step", fileName: `${name}.step`, data: btoa(bin) });
    }
    const keepSketches = !!v.sketches;
    const keepVars = !!v.variables;
    this.store.commit((d) => {
      const sketches = keepSketches
        ? d.features.flatMap((f): Feature[] => {
            if (f.type !== "sketch" || f.rolledBack) return [];
            // Nothing left to follow: a merged body has no steps to point at. (Kept where it is now: a sketch on a face
            // or a plane that had moved since it was drawn went back to where it was drawn, inside the body.)
            const s: SketchFeature = { ...f, plane: this.result?.sketchPlanes[f.id] ?? f.plane, attachedTo: undefined, onPlane: undefined, outlineOffsets: undefined, links: undefined };
            s.constraints = s.constraints?.filter((c) => !/"(ref|lnk)-/.test(JSON.stringify(c)));
            if (!keepVars) delete s.exprs;
            return [s];
          })
        : [];
      d.features = [...made, ...sketches];
      if (!keepVars) d.variables = [];
      d.historyGroups = undefined;
      // The faces the joints were picked by, as they are now, made by the body's own step from here on.
      const merged = (r: FaceRef | undefined) => (r ? mergedRef(this.view.body(r.body)?.faces, r, renamed.get(r.body) ?? r.body) : r);
      // (Mirrored since it was made: turned the mirrored way for good, the mirror steps being gone.)
      d.joints = d.joints?.map((j) => ({ ...j, refA: merged(j.refA), refB: merged(j.refB), ...(j.mirrors ? { ...mirroredSince(j, features), mirrors: [] } : {}) }));
      renameBodies(d, renamed);
    });
    this.ui.toast(`History merged: ${made.length} bod${made.length === 1 ? "y" : "ies"}${keepSketches ? ", the sketches kept" : ""}`);
  }

  /** What a History step works on: its bodies (made or changed), sketches, and the edges it names. */
  private stepTargets(id: string): { bodies: string[]; lines: Vec3[][] } {
    const f = this.store.find(id);
    const bodies = new Set<string>();
    const sketches = new Set<string>();
    const edges: [Vec3, Vec3][] = [];
    if (!f) return { bodies: [], lines: [] };
    if (f.type === "sketch") sketches.add(f.id);
    // Bodies this step made (its own id, or copies "id:…").
    for (const b of this.result?.bodies ?? []) if (b.id === f.id || b.id.startsWith(`${f.id}:`)) bodies.add(b.id);
    const walk = (v: unknown, key = ""): void => {
      if (Array.isArray(v)) return v.forEach((x) => walk(x, key));
      if (!v || typeof v !== "object") {
        if (typeof v === "string" && (key === "body" || key === "bodies" || key === "target")) bodies.add(v);
        if (typeof v === "string" && key === "sketch") sketches.add(v);
        return;
      }
      const o = v as Record<string, unknown>;
      // An edge reference: draw the edge itself.
      if (Array.isArray(o.mid) && Array.isArray(o.dir) && typeof o.length === "number") {
        const m = o.mid as Vec3;
        const d = o.dir as Vec3;
        const h = (o.length as number) / 2;
        edges.push([[m[0] - d[0] * h, m[1] - d[1] * h, m[2] - d[2] * h], [m[0] + d[0] * h, m[1] + d[1] * h, m[2] + d[2] * h]]);
      }
      for (const [k, x] of Object.entries(o)) if (k !== "exprs") walk(x, k);
    };
    walk(f);
    // Only what's still there.
    const have = new Set((this.result?.bodies ?? []).map((b) => b.id));
    // Sketch curves in 3D.
    const lines: Vec3[][] = [...edges];
    for (const sid of sketches) {
      const plane = this.sketchPlane(sid);
      const sk = this.store.find<SketchFeature>(sid);
      if (!plane || !sk) continue;
      for (const e of sk.entities) lines.push(...entityWorldPolylines(e, plane));
    }
    return { bodies: [...bodies].filter((b) => have.has(b)), lines };
  }

  editStep(id: string): void {
    this.editFeature(id);
  }

  private editFeature(id: string, pick?: string[], step?: number): void {
    const f = this.store.find(id);
    if (!f) return;
    this.setSelection([]);
    // What the step works on can be off screen (or under History): once its
    // tool shows its picks, bring them into view. A sketch frames itself.
    if (f.type !== "sketch") {
      const before = this.tool;
      setTimeout(() => this.tool !== before && this.view.keepInView(), 400);
    }
    switch (f.type) {
      case "boolean":
        // Subtract / Intersect open their tool (picks, Keep options); Union has nothing to set.
        if (f.op !== "union") return this.setTool(new BooleanOp(this, f.op, f.target, f.tools, f));
        break;
      case "sketch": {
        // (From one of its steps in History: open with what that step made picked, ready to change.)
        const tool = new SketchTool(this, { sketchId: f.id });
        this.setTool(tool);
        // (A step that can be opened again - a move, a mirror, a pattern: its tool, with its values as they were.)
        if (step !== undefined && tool.reopenStep(step)) return;
        if (pick?.length) {
          tool.stopDrawing();
          tool.preselect(pick);
        }
        return;
      }
      case "extrude":
        return this.setTool(new ExtrudeOp(this, f.source, f as ExtrudeFeature));
      case "fillet":
      case "chamfer":
        return this.setTool(new EdgeOp(this, f.type, f.edges, f as EdgeFeature));
      case "revolve":
        return this.setTool(new RevolveOp(this, f.source, f as RevolveFeature));
      case "sweep":
        return this.setTool(new SweepOp(this, f.source, f as SweepFeature));
      case "loft":
        return this.setTool(new LoftOp(this, f.sections, [], f as LoftFeature));
      case "shell":
        return this.setTool(new ShellOp(this, f.body, f.faces, f as ShellFeature));
      case "split":
        return this.setTool(new SplitOp(this, f.body, f as SplitFeature));
      case "fillToPlane":
        return this.setTool(new FillToPlaneOp(this, f.body, f as FillToPlaneFeature));
      case "thicken":
        return this.setTool(new ThickenOp(this, f.body, f.faces ?? [], f as ThickenFeature));
      case "fill":
        return this.setTool(new FillOp(this, f.boundary, f));
      // (Its geometry is the sketch's: changed there, and the step follows.)
      case "generate":
        return this.store.find(f.sketch) ? this.setTool(new SketchTool(this, { sketchId: f.sketch })) : undefined;
      case "imprint":
        return this.setTool(new ImprintOp(this, f.source ? { source: f.source } : { edges: f.edges ?? [] }, f));
      case "wrap":
        return this.setTool(new WrapOp(this, f.source, f));
      case "thread":
        return this.setTool(new ThreadOp(this, f.face, f.round ?? { r: 5, hole: false }, f));
      case "hole":
        return this.setTool(new HoleOp(this, f.face, f.at, undefined, f));
      case "boss":
        return this.setTool(new BossOp(this, f.face, f.at, undefined, f));
      case "snap":
        return this.setTool(new SnapOp(this, f.face, f.at, undefined, f));
      case "lip":
        return this.setTool(new LipOp(this, f.faces, f));
      case "rib":
        return this.setTool(new RibOp(this, f.path, f));
      case "plane":
        return this.setTool(new PlaneOp(this, f.plane, f.face, f as PlaneFeature));
      case "transform": {
        if (f.op.kind === "scale" && f.op.ref) return this.setTool(new ScaleRefOp(this, f.bodies, f as TransformFeature));
        if (f.op.kind === "scale" || f.op.kind === "scaleXYZ") return this.setTool(new ScaleOp(this, f.op.kind === "scaleXYZ", f.bodies, f as TransformFeature));
        return this.setTool(new TransformOp(this, f.op.kind, f.bodies, f as TransformFeature));
      }
      case "scaleFace":
        return this.setTool(new ScaleFaceOp(this, f.face, { origin: f.face.center, normal: f.face.normal, xDir: f.u }, f));
      case "replaceFace":
        return this.setTool(new ReplaceFaceOp(this, f.face, f));
      case "image":
        return this.setTool(new ImageOp(this, f as ImageFeature));
      // (Opened from History: that step itself is edited.)
      case "freeform":
        return this.setTool(new FreeformTool(this, { feature: f, keep: { inPlace: true } }));
      case "freeformEdit": {
        // The shape as this edit left it; Done keeps the change in this step.
        const t = editedStep(this.store.features, f.target, f.id);
        if (t?.type === "freeform") return this.setTool(new FreeformTool(this, { feature: t, keep: { edit: f.id } }));
        if (t?.type === "faceFreeform") {
          const tool = faceFreeformTool(this, null, t, { edit: f.id });
          return tool ? this.setTool(tool) : undefined;
        }
        return this.ui.toast("The freeform this edits is gone");
      }
      case "connect":
        return this.setTool(new ConnectOp(this, [], f));
      case "faceFreeform":
        return this.setTool(faceFreeformTool(this, null, f, { inPlace: true }));
      case "moveFace": {
        const group = f.faces?.length ? { faces: f.faces, axis: f.axis ?? ([0, 0, 1] as Vec3), center: groupCentre(f.faces) } : null;
        const target = group ?? (f.face ? { face: f.face, plane: { origin: f.face.center, normal: f.face.normal, xDir: xDirFor(f.face.normal) } } : f.edge ? { edge: f.edge } : f.vertex ? { vertex: f.vertex } : null);
        // (An edge scaled: its own tool.)
        if (f.edge && f.scale !== undefined) return this.setTool(new ScaleEdgeOp(this, f.edge, f));
        if (target) return this.setTool(new MoveFaceOp(this, target, f));
        break;
      }
      default:
        this.ui.toast(`${f.name} has no values to edit. You can suppress or delete it.`);
    }
  }

  // ------------------------------------------------------------ menus

  /** Nothing selected: the top-level menu (the left tool column). */
  /** The edges picked for a fillet or chamfer: each edge, and every edge round each face. */
  private pickedEdges(): EdgeRef[] {
    const out: EdgeRef[] = [];
    const have = (r: EdgeRef) => out.some((e) => e.body === r.body && Math.hypot(e.mid[0] - r.mid[0], e.mid[1] - r.mid[1], e.mid[2] - r.mid[2]) < 1e-6);
    // (A round face's seam - the same face either side - is nothing to round:
    // picked, the step broke with "an edge it was built on is gone".)
    const seam = (body: string, k: number) => !!this.view.body(body)?.edges[k]?.seam;
    let seams = 0;
    for (const s of this.selection) {
      if (s.kind === "edge" && seam(s.body, s.edge)) seams++;
      const refs = s.kind === "edge" ? (seam(s.body, s.edge) ? [] : [edgeRefOf(this, s)]) : s.kind === "face" ? edgesOfFace(this, s.body, s.face).filter((k) => !seam(s.body, k)).map((k) => edgeRefOf(this, { body: s.body, edge: k })) : [];
      for (const r of refs) if (r && !have(r)) out.push(r);
    }
    if (seams) this.ui.toast("That line is a seam - where a round face starts and ends, no corner there to round or chamfer. Tap a real edge.");
    return out;
  }

  firstShape(): boolean {
    return !this.result?.bodies.length && this.view.profileCount > 0;
  }

  mainTools(): ToolItem[] {
    // (Marked: it asks for a pick after it is tapped. The sentence bar leaves those out - there the pick comes first.)
    const wait = (label: string, accepts: Sel["kind"][], run: () => void) =>
      Object.assign(
        () => {
          // (From the command search in a sketch or another tool: that one closes first, as it does for the tools that
          // start at once. It stayed open, the guide asked for a pick its taps could not give, and the tool started
          // on a tap long after it was closed.)
          if (this.tool !== this.selectTool) this.setTool(null);
          this.selectTool.waitFor(label, accepts, run);
          this.selectTool.refresh();
        },
        { needsPick: true },
      );
    const bodies = () => bodiesOf(this.selection);
    const transform = (kind: ConstructorParameters<typeof TransformOp>[1], label: string) =>
      wait(label, ["body", "face", "edge"], () => this.setTool(new TransformOp(this, kind, bodies())));
    const src = () => sourcesOf(this, this.selection)[0];
    return [
      // An empty project: Sketch pulses - that's where to start.
      { id: "sketch", label: "Sketch", icon: "sketch", shortcut: "S", pulse: this.store.features.length === 0, run: () => this.setTool(new SketchTool(this)) },
      {
        // A shape from a sketch's: pulled, turned, swept, lofted.
        id: "create",
        label: "Create",
        icon: "extrude",
        children: [
          // (The first shape drawn, nothing solid yet: this is the next step, it pulses.)
          { id: "extrude", label: "Extrude", icon: "extrude", pulse: this.firstShape(), run: wait("Extrude", ["profile", "face"], () => src() && this.setTool(new ExtrudeOp(this, src()!))) },
          { id: "revolve", label: "Revolve", icon: "revolve", run: wait("Revolve", ["profile", "face"], () => src() && this.setTool(new RevolveOp(this, src()!))) },
          { id: "sweep", label: "Sweep", icon: "sweep", run: wait("Sweep", ["profile", "face"], () => src() && this.setTool(new SweepOp(this, src()!))) },
          { id: "loft", label: "Loft", icon: "loft", run: wait("Loft", ["profile", "face"], () => this.setTool(new LoftOp(this, sourcesOf(this, this.selection).flatMap((s): ExtrudeSource[] => (s.kind === "profile" ? s.regions.map((r) => ({ ...s, regions: [r] })) : [s])), this.selection))) },
          { id: "hole", label: "Hole", icon: "hole", run: wait("Hole (tap a flat face where the screw goes)", ["face"], () => this.startHole()) },
          // What a printed case needs beyond its walls: in a row of their own under the first.
          { id: "lip", label: "Lip", icon: "lip", row: "Enclosure", run: wait("Lip (tap the rim: the flat face on top of the wall)", ["face"], () => this.startLip()) },
          { id: "boss", label: "Boss", icon: "boss", row: "Enclosure", run: wait("Boss (tap a flat face where the screw goes)", ["face"], () => this.startBoss()) },
          { id: "snap", label: "Snap Fit", icon: "snap", row: "Enclosure", run: wait("Snap Fit (tap a flat face where the hook stands)", ["face"], () => this.startSnap()) },
          { id: "rib", label: "Rib", icon: "rib", row: "Enclosure", run: () => this.startRib() },
        ],
      },
      {
        // A body changed where it is: edges, faces, walls, details.
        id: "modify",
        label: "Modify",
        icon: "fillet",
        children: [
          { id: "fillet", label: "Fillet", icon: "fillet", run: wait("Fillet", ["edge", "face"], () => this.setTool(new EdgeOp(this, "fillet", this.pickedEdges()))) },
          { id: "chamfer", label: "Chamfer", icon: "chamfer", run: wait("Chamfer", ["edge", "face"], () => this.setTool(new EdgeOp(this, "chamfer", this.pickedEdges()))) },
          { id: "shell", label: "Shell", icon: "shell", run: wait("Shell", ["face", "body"], () => {
            const s = this.selection[0];
            const faces = this.selection.flatMap((x) => (x.kind === "face" ? [faceRefOf(this, x)!] : []));
            this.setTool(new ShellOp(this, bodiesOf([s])[0], faces));
          }) },
          { id: "offsetFace", label: "Offset Face", icon: "offsetFace", run: wait("Offset Face", ["face"], () => src() && this.setTool(new ExtrudeOp(this, src()!))) },
          // A surface given a thickness: an open surface made a solid, or a slab on a solid's faces (added, cut in, or its own body).
          { id: "thick", label: "Thicken", icon: "thicken", run: wait("Thicken (tap a face, or a surface)", ["face", "body"], () => {
            const body = bodiesOf(this.selection)[0];
            const faces = this.selection.flatMap((x) => (x.kind === "face" && x.body === body ? [faceRefOf(this, x)!] : []));
            if (body) this.setTool(new ThickenOp(this, body, faces));
          }) },
          { id: "offsetEdge", label: "Offset Edge", icon: "offsetEdge", run: () => {
            const s = this.selection.find((x) => x.kind === "edge");
            this.setTool(new OffsetEdgeOp(this, s?.kind === "edge" ? s : undefined));
          } },
          { id: "thread", label: "Thread", icon: "thread", run: wait("Thread (tap a round face or its rim)", ["face", "edge"], () => this.startThread()) },
          { id: "wrap", label: "Wrap & Emboss", icon: "wrap", beta: true, run: wait("Wrap & Emboss (tap a sketch's shape)", ["profile"], () => src() && this.setTool(new WrapOp(this, src()!))) },
          // Holes filled, surfaces closed, broken bodies mended.
          {
            id: "fix",
            label: "Fix",
            icon: "check",
            children: [
              { id: "fillNetwork", label: "Fill", icon: "fill", sub: "a surface over curves", run: () => this.setTool(new FillOp(this, this.pickedCurves())) },
              { id: "fillToPlane", label: "Fill to Plane", icon: "fill", run: wait("Fill to Plane (tap the surface)", ["body", "face", "edge"], () => this.setTool(new FillToPlaneOp(this, bodiesOf(this.selection)[0]))) },
              {
                id: "repair",
                label: "Repair Body",
                icon: "check",
                run: wait("Repair Body", ["body", "face", "edge"], () => {
                  const ids = bodiesOf(this.selection);
                  if (!ids.length) return;
                  this.store.add({ ...this.store.newIdentity("repair"), type: "repair", bodies: ids });
                  this.ui.toast("Repair added to History - it notes what it fixed");
                }),
              },
            ],
          },
          { id: "replace", label: "Replace Face", icon: "replaceFace", run: wait("Replace Face", ["face"], () => {
            const s = this.selection[0];
            const ref = s?.kind === "face" ? faceRefOf(this, s) : null;
            if (ref) this.setTool(new ReplaceFaceOp(this, ref));
          }) },
        ],
      },
      {
        // Bodies together, apart, or cut in two.
        id: "combine",
        label: "Combine",
        icon: "union",
        children: [
          { id: "union", label: "Union", icon: "union", run: wait("Union (double-tap bodies)", ["body"], () => this.selectTool.refresh()) },
          { id: "subtract", label: "Subtract", icon: "subtract", run: () => this.setTool(new BooleanOp(this, "subtract")) },
          { id: "intersect", label: "Intersect", icon: "intersect", run: () => this.setTool(new BooleanOp(this, "intersect")) },
          { id: "split", label: "Split Body", icon: "split", run: wait("Split Body", ["body", "face"], () => this.setTool(new SplitOp(this, bodiesOf(this.selection)[0]))) },
        ],
      },
      {
        id: "transform",
        label: "Transform",
        icon: "transform",
        children: [
          // Moved: freely, along a line, round an axis.
          {
            id: "moveKinds",
            label: "Move",
            icon: "move",
            spread: true,
            children: [
              { id: "move", label: "Move/Rotate", icon: "move", shortcut: "M", run: transform("move", "Move/Rotate") },
              { id: "translate", label: "Translate", icon: "translate", run: transform("translate", "Translate") },
              { id: "rotate", label: "Rotate Around Axis", icon: "rotateAxis", run: transform("rotate", "Rotate Around Axis") },
            ],
          },
          { id: "scale", label: "Scale", icon: "scale", run: wait("Scale", ["body", "face", "edge"], () => this.setTool(scaleWay.kind === "ref" ? new ScaleRefOp(this, bodies()) : new ScaleOp(this, scaleWay.kind === "xyz", bodies()))) },
          // An edge alone, made longer or shorter: it asks for the edge.
          {
            id: "scaleEdge",
            label: "Scale Edge",
            icon: "scale",
            run: wait("Scale Edge (tap a straight edge)", ["edge"], () => {
              const s = this.selection.find((x): x is Extract<Sel, { kind: "edge" }> => x.kind === "edge");
              const ref = s && this.view.body(s.body)?.edges[s.edge]?.type === "LINE" ? edgeRefOf(this, s) : null;
              if (!ref) return this.ui.toast("Scale Edge needs one straight edge");
              this.setTool(new ScaleEdgeOp(this, ref));
            }),
          },
          { id: "mirror", label: "Mirror", icon: "mirror", run: transform("mirror", "Mirror") },
          {
            id: "pattern",
            label: "Pattern",
            icon: "patternLinear",
            children: [
              { id: "linear", label: "Linear", icon: "patternLinear", run: transform("linear", "Pattern – Linear") },
              { id: "circular", label: "Circular", icon: "patternCircular", run: transform("circular", "Pattern – Circular") },
            ],
          },
        ],
      },
      {
        id: "construct",
        label: "Construct",
        icon: "construct",
        children: [
          {
            // A tap: Offset Plane from the face or plane tapped next - or one of the other kinds, picked on the wheel.
            id: "plane",
            label: "Plane",
            icon: "plane",
            startsDefault: "offset",
            run: wait("Offset Plane", ["face", "plane"], () => {
              const s = this.selection[0];
              if (s?.kind === "face") {
                const f = this.view.body(s.body)?.faces[s.face];
                if (f?.plane) this.setTool(new PlaneOp(this, f.plane, faceRefOf(this, s)!));
                else this.ui.toast("An Offset Plane starts from a flat face or a plane", "error");
              } else if (s?.kind === "plane") {
                const p = this.view.planeOf(s.id);
                if (p) this.setTool(new PlaneOp(this, p, undefined));
              }
            }),
            children: [
              { id: "offset", label: "Offset Plane", short: "Offset", icon: "planeOffset", run: () => this.setTool(new PlaneOp(this, null, undefined)) },
              { id: "mid", label: "Midplane", icon: "planeMid", run: () => this.setTool(new MidplaneOp(this)) },
              { id: "3pt", label: "Through 3 Points", short: "3 Points", icon: "plane3pt", run: () => this.setTool(new ThreePointPlaneOp(this)) },
              { id: "curve", label: "On Curve at Point", short: "On Curve", icon: "planeCurve", run: () => this.setTool(new CurvePointPlaneOp(this, false)) },
              { id: "perp", label: "Perpendicular to Edge at Point", short: "Perpendicular", icon: "planePerp", run: () => this.setTool(new CurvePointPlaneOp(this, true)) },
              { id: "angle", label: "Through Edge at Angle", short: "At Angle", icon: "planeAngle", run: () => this.setTool(new EdgeAnglePlaneOp(this)) },
              { id: "parallel", label: "Parallel to Face at Point", short: "Parallel", icon: "planeParallel", run: () => this.setTool(new FacePointPlaneOp(this)) },
            ],
          },
          {
            id: "axis",
            label: "Axis",
            icon: "axis",
            // (Along X, Y or Z: the origin's own axes, tapped in the view.)
            children: [
              { id: "axisFace", label: "Square to Face", short: "Face", icon: "axisFace" as const, run: wait("Axis Square to Face", ["face"], () => {
                const s = this.selection[0];
                const f = s?.kind === "face" ? this.view.body(s.body)?.faces[s.face] : undefined;
                if (f) this.setTool(new AxisOp(this, f.center, f.plane?.normal ?? f.normal, undefined, "face"));
              }) },
              { id: "axisEdge", label: "Along Edge", short: "Edge", icon: "axisEdge" as const, run: wait("Axis Along Edge", ["edge"], () => {
                const s = this.selection[0];
                const e = s?.kind === "edge" ? this.view.body(s.body)?.edges[s.edge] : undefined;
                // A round edge: through its centre, square to it.
                const ax = e && (e.type === "CIRCLE" ? circleAxis(e.start, e.mid, e.end, e.dir) : { origin: e.start, dir: e.dir });
                if (ax) this.setTool(new AxisOp(this, ax.origin, ax.dir, undefined, e.type === "CIRCLE" ? "round" : "edge"));
              }) },
              { id: "axisRound", label: "Cylinder / Cone", icon: "axisRound" as const, run: wait("Axis of Cylinder / Cone", ["face"], () => {
                const s = this.selection[0];
                const ax = s?.kind === "face" ? surfaceAxis(this, s.body, s.face) : null;
                if (ax) this.setTool(new AxisOp(this, ax.origin, ax.dir, undefined, "round"));
                else this.ui.toast("Tap a round face - a cylinder, a hole or a cone - for the axis through its middle", "error");
              }) },
              { id: "axis2pt", label: "Point to Point", icon: "axis2pt" as const, run: () => this.setTool(new TwoPointAxisOp(this)) },
              { id: "axisPlanes", label: "Intersection of 2 Planes", short: "2 Planes", icon: "axisPlanes" as const, run: () => this.setTool(new PlanesAxisOp(this)) },
            ],
          },
        ],
      },
      {
        // Smooth shapes from a control cage.
        id: "freeform",
        label: "Freeform",
        icon: "freeform",
        children: [
          ...(["box", "sphere", "cylinder", "torus", "plane"] as const).map((k) => ({
            id: `ff-${k}`,
            label: { box: "Box", sphere: "Sphere", cylinder: "Cylinder", torus: "Torus", plane: "Surface" }[k],
            icon: ({ box: "ffBox", sphere: "ffSphere", cylinder: "ffCylinder", torus: "ffTorus", plane: "ffSurface" } as const)[k],
            run: () => this.setTool(new FreeformTool(this, { primitive: k })),
          })),
          // A flat face of a body made smooth (its edges stay put).
          {
            id: "faceFreeform",
            beta: true,
            label: "Freeform Face",
            icon: "faceFreeform" as const,
            sub: "a face of a body",
            run: wait("Freeform Face (tap a flat face)", ["face"], () => {
              const s = this.selection[0];
              if (s?.kind !== "face" || !this.view.body(s.body)?.faces[s.face]?.plane) return void this.ui.toast("Freeform Face works on flat faces for now");
              const t = faceFreeformTool(this, s);
              if (t) this.setTool(t);
            }),
          },
          // A smooth bridge between two faces.
          { id: "connect", label: "Connect", icon: "connect" as const, sub: "two faces", beta: true, run: () => this.setTool(new ConnectOp(this, this.selection.filter((s) => s.kind === "face").slice(0, 2))) },
        ],
      },
      {
        // Less often: a file or picture brought in, and the project as a building model.
        id: "more",
        label: "More",
        icon: "more",
        children: [
          {
            id: "insert",
            label: "Insert",
            icon: "insert",
            children: [
              { id: "image", label: "Image on plane", icon: "image", run: () => void insertImage(this).then((f) => f && this.setTool(new ImageOp(this, f))) },
              { id: "file", label: "File", icon: "file", sub: "STEP, STL, OBJ, 3MF, glTF, FreeCAD, BRep, IFC, DXF, SVG", run: () => void insertFile(this) },
              { id: "project", label: "Project", icon: "file", sub: ".super", run: () => void insertFile(this) },
              { id: "refImage", label: "Reference Image", icon: "refImage", sub: "a picture in its own window, over the model", run: () => void this.refImages.open() },
              // A web page or a video in a window over the model (open already: brought up again).
              { id: "browser", label: "Browser", icon: "browser", sub: "a web page or a video, in a window over the model", active: this.web.isOpen, run: () => this.web.open() },
            ],
          },
          {
            // The project as a building information model: real materials, and
            // from them the technical sheet and the drawings.
            id: "bim",
            label: "BIM",
            icon: "bim",
            children: [
              { id: "bimMaterials", label: "Materials", icon: "bim", sub: "a real material for each body", run: () => this.setTool(new BimTool(this)) },
              { id: "bimSheet", label: "Technical Sheet", icon: "sheet", sub: "parts list, masses, data", run: () => void openSheet(this) },
              { id: "bimDrawings", label: "Drawings", icon: "drawing", sub: "views with dimensions", run: () => void openDrawing(this) },
              { id: "bimAssemblies", label: "Assemblies", icon: "assembly", sub: "joints: how the parts move", beta: true, run: () => this.setTool(new AssemblyTool(this)) },
            ],
          },
        ],
      },
    ];
  }

  bottomTools(): ToolItem[] {
    return [
      // The one whose card is open pulses (as a tool does while its window is open).
      // (And so do Section View and Isolate for as long as they are on: the model is not shown whole, and the
      // button that brings it back draws the eye.)
      { id: "section", label: "Section View", icon: "section", sub: this.section ? "On" : this.lastSection ? "Off · tap to show" : "Off", active: !!this.section, pulse: !!this.section || this.tool instanceof SectionTool, run: () => this.toggleSection() },
      { id: "measure", label: "Measure", icon: "measure", active: this.tool instanceof MeasureTool, pulse: this.tool instanceof MeasureTool, run: () => this.setTool(this.tool instanceof MeasureTool ? null : new MeasureTool(this)) },
      // On: a tag per variable in the view (tap one to change it), and their card. Off again.
      { id: "variables", label: "Variables", icon: "variable", sub: this.varsOn ? "On" : this.store.doc.variables.length ? `Off · ${this.store.doc.variables.length}` : "Off", active: this.varsOn, pulse: this.tool instanceof VariablesTool, run: () => this.toggleVariables() },
      this.isolated
        ? { id: "isolate", label: "Isolate", icon: "isolate", sub: "On - tap to show all", active: true, pulse: true, run: () => this.isolate(null) }
        : {
            id: "isolate",
            label: "Isolate",
            icon: "isolate",
            sub: "Off",
            disabled: !bodiesOf(this.selection).length,
            why: "Select a body, face or edge to isolate",
            run: () => this.isolate(bodiesOf(this.selection)),
          },
      // The way out with what was made: is it fit to print, and the files to take it away as.
      { id: "printShare", label: "Print / Share", icon: "share", run: () => void this.printShare() },
    ];
  }

  /** The button the last press landed on (null once Tab moves the focus). */
  private clickedButton: Element | null = null;
  /** The key went to a button that has the focus because it was clicked or tapped, not reached with Tab. */
  private clickedByPointer(e: KeyboardEvent): boolean {
    return !!this.clickedButton && e.target === this.clickedButton && (e.target as HTMLElement).tagName === "BUTTON";
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === "Tab") this.clickedButton = null;
    // Space or Enter with the focus left on a button clicked with the mouse (Undo): not that button again - the key is
    // the page's, as if nothing had the focus. (A stray Space pressed Undo a second time.) A button reached with Tab
    // still takes them.
    if ((e.key === " " || e.key === "Enter") && this.clickedByPointer(e)) e.preventDefault();
    // Typing while holding a drag sets an exact value; Enter applies it and finishes.
    // (Checked first: a panel field may still have focus from before the drag.)
    if (this.input.dragging && this.tool.dragKey?.(e)) {
      e.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur?.();
      if (e.key === "Enter") this.input.endDrag();
      return;
    }
    const target = e.target as HTMLElement;
    if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) {
      // (Ctrl+S with the cursor in a size box saves the project too: it opened the browser's own Save Page window.)
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") (e.preventDefault(), this.save());
      return;
    }
    // A drop-down list keeps the keys it uses itself (a letter to find an item, the arrows, Space): in a sketch, T on
    // a pattern's Between / Total list switched to Trim and Backspace there deleted the picked curves. Enter, Escape,
    // a number and Ctrl keys still go on.
    if (target.tagName === "SELECT" && !e.ctrlKey && !e.metaKey && !e.altKey && ((e.key.length === 1 && !/^[0-9.,-]$/.test(e.key)) || /^(Arrow|Page|Home$|End$|Backspace$|Delete$)/.test(e.key))) return;
    // A window open over the model: no key acts on the model behind it. (A window of fields whose text was tapped
    // beside its boxes lost the keys to the model: Backspace there deleted the picked body.)
    if (document.querySelector(".dialog-back")) {
      // (Ctrl+S alone still saves the project: it went to the browser's own Save Page window.)
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "s") (e.preventDefault(), this.save());
      return;
    }
    // Help open: Escape is its own, it closes it (its listener) and nothing else. (It let go of the pick or closed the
    // tool under it as well.)
    if (e.key === "Escape" && this.help?.isOpen) return;
    // Shortcuts set by hand (Settings > Controls > Custom) come first: one runs its command, the start of a longer
    // one waits for the rest, and the app's own key of a command that was given another does nothing.
    // (Not a letter typed as a sketch's text straight after placing it, or into a size typed while drawing: with Line
    // given K, "Kettle" switched to Line at the K and lost the l, Line's old key; with Spline given Q, "25 in" lost
    // its i.)
    const asText = this.tool instanceof SketchTool && this.tool.takesText && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    const stroke = this.input.dragging || asText ? null : strokeOf(e);
    if (stroke && this.keyRunner.press(stroke)) {
      e.preventDefault();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === "z") {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (mod && k === "y") {
      e.preventDefault();
      this.redo();
      return;
    }
    // Select Through: pick what's behind the faces in front.
    if (mod && e.shiftKey && k === "s") {
      e.preventDefault();
      this.view.setSelectThrough(!this.view.selectThrough);
      this.ui.toast(this.view.selectThrough ? "Select Through on: edges and sketches behind the faces can be picked" : "Select Through off");
      return;
    }
    if (mod && k === "s") {
      e.preventDefault();
      this.save();
      return;
    }
    // Everything: Ctrl+A (the bodies, or with none the sketches' shapes; in a sketch, its curves).
    if (mod && !e.shiftKey && k === "a") {
      e.preventDefault();
      this.tool.selectAll?.();
      return;
    }
    // Search commands: Ctrl+F anywhere (X too, outside a sketch - see below).
    if (mod && k === "f") {
      e.preventDefault();
      this.searchCommands();
      return;
    }
    // The standard views: Ctrl (or Alt, where the browser keeps Ctrl+1… for its tabs) + 1 to 7.
    if ((mod || e.altKey) && /^[1-7]$/.test(e.key)) {
      e.preventDefault();
      this.viewByNumber(Number(e.key));
      return;
    }
    if (this.tool.key?.(e)) {
      e.preventDefault();
      return;
    }
    // A number typed with a tool open: into its main value (see Sentence.typeMain).
    if (!mod && !e.altKey && /^[0-9.,-]$/.test(e.key) && this.tool !== this.selectTool && this.sentence.typeMain(e.key === "," ? "." : e.key)) {
      e.preventDefault();
      return;
    }
    // Space over a face: zoom to it.
    if (k === " " && !mod && this.pointerAt) {
      const hit = this.view.pick(this.pointerAt[0], this.pointerAt[1], { edges: false, planes: false, profiles: false });
      if (hit?.kind === "face" && this.view.zoomToFace(hit.body, hit.face)) e.preventDefault();
      return;
    }
    if (this.tool !== this.selectTool) return;
    // The booleans: Ctrl+U / B / I.
    // (A key that several commands share - E is Extrude's and Offset Face's - is still the others' when one of them
    // has been given a shortcut of its own: only that one is left out.)
    const kept = (labels: string[]) => labels.filter((l) => !this.reboundTool(l));
    if (mod && !e.shiftKey && (k === "u" || k === "b" || k === "i")) {
      if (this.runCommand(kept([{ u: "Union", b: "Subtract", i: "Intersect" }[k]]))) e.preventDefault();
      return;
    }
    if (mod || e.altKey) return;
    if (k === "x") return void (e.preventDefault(), this.searchCommands());
    if (e.key === "?") return void showShortcuts();
    const none = !this.selection.length;
    if (k === "s" && none && !this.reboundTool("Sketch")) return void this.setTool(new SketchTool(this));
    if (k === "f" && none && !("app:fit" in customKeys.all)) return void this.fit();
    // A drawing tool's letter with nothing picked: a sketch, with that tool (once its plane is picked).
    const draw: Record<string, "line" | "arc" | "circle" | "rect" | "polygon" | "spline" | "offset" | "trim"> = { l: "line", a: "arc", c: "circle", r: "rect", g: "polygon", i: "spline", o: "offset", t: "trim" };
    const drawName: Record<string, string> = { line: "Line", arc: "Arc", circle: "Circle", rect: "Rectangle", polygon: "Polygon", spline: "Spline", offset: "Offset Edge", trim: "Trim" };
    if (draw[k] && none && !e.shiftKey && !(`sketch:${drawName[draw[k]]}` in customKeys.all)) return void this.setTool(new SketchTool(this, { kind: draw[k] }));
    // A modeling tool's letter: that tool, for what's picked (or waiting for it).
    const tools: Record<string, string[]> = {
      e: ["Extrude", "Offset Face"],
      f: ["Fillet"],
      h: ["Shell"],
      m: ["Move/Rotate"],
      n: ["Translate"],
      p: ["Project as Sketch"],
      s: ["Scale", "Scale Sketch"],
      v: ["Revolve"],
      w: ["Sweep"],
      o: ["Offset Edge"],
    };
    if (tools[k] && !e.shiftKey && this.runCommand(kept(tools[k]))) e.preventDefault();
  }

  /** Has this tool of the menus been given a shortcut of its own (or none)? Its own key is then not its any more. */
  private reboundTool(label: string): boolean {
    return Object.keys(customKeys.all).some((id) => id.startsWith("tool:") && (id === `tool:${label}` || id.endsWith(` › ${label}`)));
  }

  /** Where the pointer was last over the view (Space zooms to the face there). */
  private pointerAt: [number, number] | null = null;

  /** The help card (Escape closes it alone while it is open). */
  private help: HelpPanel | null = null;

  private keyRunner = new KeyRunner(
    () => this.keyCommands(),
    () => (this.tool instanceof SketchTool ? "sketch" : this.tool === this.selectTool ? "model" : "other"),
  );

  /**
   * Every command a shortcut can be given to (Settings > Controls > Custom), with the shortcut the app gives it:
   * the app's own (undo, save, search...), every tool of the menus, and a sketch's tools.
   */
  keyCommands(): KeyCommand[] {
    const out: KeyCommand[] = [];
    const app = (id: string, label: string, def: string | undefined, run: () => unknown) => out.push({ id: `app:${id}`, label, group: "General", def, run: () => (run(), true) });
    app("undo", "Undo", "Ctrl+Z", () => this.undo());
    app("redo", "Redo", "Ctrl+Shift+Z", () => this.redo());
    app("save", "Save project", "Ctrl+S", () => this.save());
    app("search", "Search commands", "Ctrl+F", () => this.searchCommands());
    app("all", "Select all", "Ctrl+A", () => this.tool.selectAll?.());
    app("through", "Select Through", "Ctrl+Shift+S", () => this.view.setSelectThrough(!this.view.selectThrough));
    app("fit", "Fit the view", "F", () => this.fit());
    app("list", "Keyboard shortcuts (the list)", "?", () => showShortcuts());
    app("custom", "Custom shortcuts (this window)", undefined, () => showKeys());
    ["Default view", "Front view", "Back view", "Top view", "Bottom view", "Right view", "Left view"].forEach((label, i) => app(`view${i + 1}`, label, `Ctrl+${i + 1}`, () => this.viewByNumber(i + 1)));
    // The tools of the menus, each once, by where it is. (The letters the app gives some of them.)
    const DEF: Record<string, string> = { Sketch: "S", Extrude: "E", "Offset Face": "E", Fillet: "F", Shell: "H", "Move/Rotate": "M", Translate: "N", Scale: "S", Revolve: "V", Sweep: "W", "Offset Edge": "O", Union: "Ctrl+U", Subtract: "Ctrl+B", Intersect: "Ctrl+I" };
    const seen = new Set<string>();
    for (const x of flatten(this.mainTools())) {
      if (!x.item.run || seen.has(x.path)) continue;
      seen.add(x.path);
      const top = x.path.split(" › ")[0];
      out.push({ id: `tool:${x.path}`, label: x.label, where: x.path, group: top === x.label ? "Tools" : top, def: DEF[x.label] ?? (x.item.shortcut && x.item.shortcut.length <= 2 ? x.item.shortcut.toUpperCase() : undefined), run: () => this.tool === this.selectTool && this.runCommand([x.label]) });
    }
    // A sketch's tools: in a sketch, as its buttons run them; from the model, those that draw begin a sketch.
    const SKETCH: [string, string?, ("line" | "arc" | "circle" | "rect" | "polygon" | "spline" | "offset" | "trim")?][] = [
      ["Select", "V"], ["Line", "L", "line"], ["Arc", "A", "arc"], ["Spline", "I", "spline"], ["Rectangle", "R", "rect"], ["Circle", "C", "circle"], ["Ellipse"], ["Polygon", "G", "polygon"], ["Text"], ["Project", "P"], ["Offset Edge", "O", "offset"], ["Fill Pattern"],
      ["Fillet"], ["Chamfer"], ["Mirror"], ["Trim", "T", "trim"], ["Align"], ["Extend", "E"], ["Split"], ["Move/Rotate", "M"], ["Rotate About"], ["Scale", "S"], ["Pattern"], ["Construction"],
    ];
    for (const [label, def, kind] of SKETCH)
      out.push({
        id: `sketch:${label}`,
        label,
        group: "Sketch",
        def,
        anywhere: !!kind,
        run: () => {
          if (this.tool instanceof SketchTool) {
            const hit = flatten(this.ui.offered()).find((a) => a.label.trim().toLowerCase() === label.toLowerCase() && a.item.run && !a.item.disabled);
            hit?.item.run!();
            return !!hit;
          }
          if (!kind || this.tool !== this.selectTool || this.selection.length) return false;
          this.setTool(new SketchTool(this, { kind }));
          return true;
        },
      });
    return out;
  }

  /** The picked sketch curves and edges, as paths (one per sketch, one per body): what Fill starts with. */
  private pickedCurves(): PathRef[] {
    const out: PathRef[] = [];
    for (const s of this.selection) {
      if (s.kind === "curve") {
        const p = out.find((x): x is Extract<PathRef, { kind: "sketch" }> => x.kind === "sketch" && x.sketch === s.sketch);
        if (p) p.entities.push(s.entity);
        else out.push({ kind: "sketch", sketch: s.sketch, entities: [s.entity] });
      } else if (s.kind === "edge") {
        const ref = edgeRefOf(this, s);
        if (!ref) continue;
        const p = out.find((x): x is Extract<PathRef, { kind: "edges" }> => x.kind === "edges" && x.edges[0]?.body === ref.body);
        if (p) p.edges.push(ref);
        else out.push({ kind: "edges", edges: [ref] });
      }
    }
    return out;
  }

  /** Run the first of these commands that's offered now (the picked thing's tools first). */
  private runCommand(labels: string[]): boolean {
    const hit = findAction(this.ui.offered(), this.mainTools(), labels);
    if (!hit) return false;
    hit.item.run!();
    return true;
  }

  private searchCommands(): void {
    openCommandSearch(
      () => this.ui.offered(),
      () => [...this.mainTools(), { id: "shortcuts", label: "Keyboard shortcuts", icon: "menu", shortcut: appKey("app:list", "?"), run: () => showShortcuts() }],
    );
  }

  /** 1 the default view; 2-7 front, back, top, bottom, right, left. */
  private viewByNumber(n: number): void {
    const cam = this.view.cam;
    if (n === 1) {
      cam.iso();
      this.view.fitAll();
      return;
    }
    const views: [Vec3, Vec3?][] = [
      [[0, -1, 0]],
      [[0, 1, 0], [-1, 0, 0]],
      [[0, 0, 1]],
      [[0, 0, -1]],
      [[1, 0, 0], [0, 1, 0]],
      [[-1, 0, 0], [0, -1, 0]],
    ];
    const [normal, xDir] = views[n - 2];
    // (In perspective: seen flat until the view is turned by hand, as from the view cube and the Views list. The keys
    // left it in perspective.)
    cam.flatUntilTurned();
    cam.lookAlong(normal, xDir);
  }

  private fit(): void {
    this.view.fitAll();
  }

  // ------------------------------------------------------------ files

  private wireTopbar(): void {
    const on = (id: string, fn: () => void) => document.getElementById(id)!.addEventListener("click", fn);
    const menu = document.getElementById("file-menu")!;
    const more = document.getElementById("more-menu")!;
    // Phones: one thing open at a time at the left - a menu closes Items.
    // Phones: one thing open at a time - a menu takes the place of Items and of History.
    const phoneItemsAway = () => {
      if (window.innerWidth > 720) return;
      if (document.getElementById("items")!.classList.contains("open")) this.items.toggle(false);
      if (document.body.classList.contains("history-open")) this.ui.toggleHistory(false);
    };
    on("file-btn", () => ((more.hidden = true), menu.toggleAttribute("hidden"), !menu.hidden && phoneItemsAway()));
    on("more-btn", () => ((menu.hidden = true), more.toggleAttribute("hidden"), !more.hidden && phoneItemsAway()));
    on("history-btn", () => ((menu.hidden = more.hidden = true), this.ui.toggleHistory()));
    // Version: a tap shows what is new.
    document.getElementById("m-version")!.textContent = `Version ${__APP_VERSION__} · What's new`;
    on("m-version", () => ((more.hidden = true), showWhatsNew(__APP_VERSION__)));
    // On a computer: the Claude button, bottom right.
    initAssistant();
    const moreItem = (id: string, fn: () => void) => on(id, () => ((more.hidden = true), fn()));
    // Fullscreen (the label follows the state; Esc also leaves it).
    const fs = document.getElementById("m-fullscreen")!;
    const doc = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
    const root = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    const isFull = () => !!(document.fullscreenElement ?? doc.webkitFullscreenElement);
    const paint = () => {
      fs.firstChild!.textContent = isFull() ? "Exit fullscreen" : "Fullscreen";
      // Tablets draw their own close button at the top left in fullscreen: the top bar makes room.
      document.body.classList.toggle("is-fullscreen", isFull());
    };
    document.addEventListener("fullscreenchange", paint);
    document.addEventListener("webkitfullscreenchange", paint);
    const goFull = () => {
      if (root.requestFullscreen) void root.requestFullscreen().catch(() => this.ui.toast("This browser won't go fullscreen here"));
      else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
      // An iPhone's browser has no full screen for pages - Apple gives it to videos only there (an iPad has it, and
      // Android): said, with the nearest thing there is, the app on the Home Screen. (It was a tip that went by in
      // three seconds and did not say why.)
      else if (isIOS()) install.offer(true, "On an iPhone, Apple lets only videos go full screen, not web pages. The nearest thing is superGeometry.app on your Home Screen, without Safari's bars.");
      else this.ui.toast("This browser won't go fullscreen here");
    };
    // Opened from an iPhone's Home Screen, the app has the screen already and the browser has no full screen to
    // give: there is nothing to offer. (The item was still on the menu, and the button in the welcome window: each
    // said to add the app to the Home Screen - to someone who had just opened it from there. Reported.)
    const nothingToOffer = typeof root.requestFullscreen !== "function" && typeof root.webkitRequestFullscreen !== "function" && isInstalled();
    fs.hidden = nothingToOffer;
    moreItem("m-fullscreen", () => {
      if (isFull()) return void (document.exitFullscreen?.() ?? doc.webkitExitFullscreen?.());
      goFull();
    });
    // The welcome window (and File → Open) has a Full screen button too (a
    // browser only allows it from a tap). Everywhere but an app that already
    // has the whole screen; where a browser has none (iPhone), it says how.
    this.fullscreen = !matchMedia("(display-mode: fullscreen)").matches && !nothingToOffer ? { isFull, toggle: () => (isFull() ? void (document.exitFullscreen?.() ?? doc.webkitExitFullscreen?.()) : goFull()) } : null;
    // Help and Tutorial: placeholders for now.
    // A newer build out? More pulses and its Update item says NEW.
    this.updates = new Updates(() => this.store.flush());
    // Shortcuts set by hand: the window that sets them reads the commands from here, and the buttons that show
    // a key beside their name are drawn again when one changes.
    setKeySource(() => this.keyCommands());
    this.ui.menuTools = () => [...this.ui.offered(), ...this.mainTools()];
    customKeys.onChange(() => this.ui.setBottom(this.bottomTools()));
    moreItem("m-update", () => void this.confirmReset());
    // Phones and tablets: an offer to add the app to the home screen (More → Install app too).
    const install = new Install((t) => this.ui.toast(t));
    // An iPhone's Home Screen app laid out short of its screen (ui/steady.ts): said once on the device, so that the
    // empty strip is known for the phone's doing and is not taken for a fault of the app (it was reported as one).
    // Once the window the app opens with is out of the way, and the question that follows it a moment later: the
    // notice would lie over their buttons.
    let stripWatched = false;
    onShortPage(() => {
      if (stripWatched) return;
      stripWatched = true;
      const tell = () => {
        try {
          if (localStorage.getItem("sg.stripTold") === "1") return;
          localStorage.setItem("sg.stripTold", "1");
        } catch {
          return;
        }
        notice("On this iPhone the tools at the bottom cannot reach the bottom of the screen. That is iOS's doing, not the app's: since iOS 26.1 an iPhone does not give a web app on its Home Screen the whole screen. Apple has the fault open.");
      };
      let timer = 0;
      const wait = () => {
        clearTimeout(timer);
        timer = window.setTimeout(() => {
          if (document.querySelector(".dialog-back")) return;
          watch.disconnect();
          tell();
        }, 700);
      };
      const watch = new MutationObserver(wait);
      watch.observe(document.body, { childList: true });
      wait();
    });
    const inst = document.getElementById("m-install")!;
    document.getElementById("more-btn")!.addEventListener("click", () => (inst.hidden = !install.available));
    moreItem("m-install", () => install.offer(true));
    // Help: a panel explaining every button (toggle it from More → Help).
    const help = (this.help = new HelpPanel());
    moreItem("m-help", () => help.toggle());
    // The guide text (what to tap next): on or off.
    // (Each a switch on its row - they said On or Off in words.)
    const switchOf = (id: string, on: boolean) => {
      const b = document.getElementById(id)!;
      b.classList.toggle("on", on);
      b.setAttribute("aria-checked", String(on));
    };
    const paintHints = () => switchOf("m-hints", settings.value.showHints);
    paintHints();
    // (Also switched off by the × on the guide text itself.)
    settings.onChange(paintHints);
    // (Switched off from the guide's own X: the switch here follows, and a word on where it is.)
    onGuideOff(() => {
      paintHints();
      this.ui.toast("Video guide is off. More \u2192 Video guide turns it on again.");
    });
    moreItem("m-hints", () => {
      settings.set("showHints", !settings.value.showHints);
      paintHints();
      this.ui.refreshHint();
    });
    // Offline mode: the app kept on this device, so it works with no connection.
    const offlineState = document.getElementById("m-offline-state")!;
    // (Its switch; beside it only how far the download is while it runs.)
    const offline = new Offline((t, k) => this.ui.toast(t, k), (state) => ((offlineState.textContent = state === "On" || state === "Off" ? "" : state), switchOf("m-offline", settings.value.offline)));
    this.updates.offline = { get on() { return settings.value.offline; }, download: (fresh) => offline.download(fresh) };
    moreItem("m-offline", () => void offline.toggle());
    // The tutorial: a first part, built one lit tap at a time (see ui/tutorial.ts).
    const tutorial = new Tutorial({
      tool: () => this.tool as unknown as ReturnType<TutorialHost["tool"]>,
      selection: () => this.selection,
      setSelection: (sel) => this.setSelection(sel),
      features: () => this.store.features,
      toScreen: (p) => this.view.toScreen(new Vector3(p[0], p[1], p[2])),
      canvas: () => this.view.canvas,
      faces: (body) => (this.view.body(body)?.faces ?? []).map((f) => ({ center: f.center, normal: f.normal, type: f.type })),
      bodies: () => this.view.bodyList.map((b) => b.id),
      eye: () => this.view.cam.camera.position,
      newProject: () => this.newProject(),
      setUp: () => {
        const circle = sketchVariant("circle", "center");
        const sides = sketchSides(6);
        return () => (circle && sketchVariant("circle", circle), sketchSides(sides));
      },
      closePanels: () => (this.ui.toggleHistory(false), this.items.toggle(false)),
      zoomTo: (mm, px) => {
        const now = this.view.cam.worldPerPixel(this.view.height);
        const want = mm / px;
        const off = this.view.cam.target.lengthSq() > 1e-12;
        // (Asked for each frame until the first circle is drawn: nothing is done when the view is there already.)
        if (!(now > 0) || (!off && Math.abs(now / want - 1) < 1e-3)) return;
        this.view.cam.target.set(0, 0, 0);
        this.view.cam.zoom(want / now);
        this.view.requestRender();
      },
      chamferAt: (z) => {
        const t = this.tool as unknown as { id: string; feature?: { edges: EdgeRef[] }; edgeSels?(): Sel[]; update?(): void };
        const body = t.feature?.edges[0]?.body;
        if (t.id !== "chamfer" || !t.feature || !body) return;
        const flat = (p: Vec3) => Math.abs(p[2] - z) < 1e-6;
        // (Once: with them chamfered, the body as it is shown has new edges at that height - the cuts' own.)
        if (t.feature.edges.some((e) => flat(e.mid))) return;
        const have = (m: Vec3) => t.feature!.edges.some((e) => e.body === body && Math.hypot(e.mid[0] - m[0], e.mid[1] - m[1], e.mid[2] - m[2]) < 1e-6);
        let added = false;
        (this.view.body(body)?.edges ?? []).forEach((e, i) => {
          if (e.type !== "LINE" || !flat(e.start) || !flat(e.end) || have(e.mid)) return;
          const ref = edgeRefOf(this, { body, edge: i });
          if (ref) (t.feature!.edges.push(ref), (added = true));
        });
        if (!added) return;
        if (t.edgeSels) this.setSelection(t.edgeSels());
        t.update?.();
      },
      plainTaps: (on) => void (this.input.plainTaps = on),
      exact: (kind, centre, edge) => void (this.tool instanceof SketchTool && this.tool.exact(kind, centre, edge)),
      setNumber: (field, mm) => {
        const t = this.tool as unknown as { id: string; feature?: Record<string, unknown>; render?(): void; update?(): void; setPitch?(v: number): void };
        if (!t.feature || t.id !== { clearance: "boolean", distance: "extrude", start: "extrude", pitch: "thread" }[field]) return;
        // (A thread: a plain right-hand one of one start, whatever the thread made last on a rod this size was.)
        if (field === "pitch") {
          t.feature.left = undefined;
          t.feature.starts = undefined;
          t.setPitch?.(mm);
          return;
        }
        t.feature[field] = mm;
        t.render?.();
        t.update?.();
      },
    });
    this.tutorial = tutorial;
    moreItem("m-tutorial", () => this.startTutorial());
    this.startTutorial = () => {
      // (The question whether to start it, should it be up: answered.)
      document.querySelector(".dialog.tutorial-ask")?.closest(".dialog-back")?.remove();
      void tutorial.start();
    };
    // About: the README, in the app. Support links open in a new tab (no access back to this page).
    moreItem("m-about", () => showAbout());
    // GitHub: the project's page (code, issues, README), in a new tab.
    moreItem("m-github", () => openSupport("https://github.com/superGeometry/supergeometry.app"));
    // Feedback: a bug report, suggestion or discussion, posted on GitHub's issues or r/supergeometry (the site's page,
    // in a new tab) - with the project, zipped, to drag into GitHub's page if they tick it. (Loaded on the first tap:
    // most visits never open it.)
    moreItem("m-feedback", () =>
      void import("./ui/feedback").then(({ showFeedback }) =>
        showFeedback({
          project: () => (this.store.doc.features.length ? { name: this.store.doc.name, text: JSON.stringify(this.store.doc) } : null),
          say: (t) => this.ui.toast(t),
        }),
      ),
    );
    // Support: a short list of ways (each opens in a new tab). One without a link yet says so.
    const donateList = document.getElementById("m-donate-list")!;
    on("m-donate", () => {
      donateList.hidden = !donateList.hidden;
      document.getElementById("m-donate-arrow")!.textContent = donateList.hidden ? "▸" : "▾";
    });
    for (const way of SUPPORT) {
      const { id, url } = way;
      const b = document.getElementById(`m-support-${id}`);
      if (!b) continue;
      if (!url) {
        b.querySelector(".menu-soon")!.textContent = "soon";
        b.classList.add("disabled");
      }
      moreItem(`m-support-${id}`, () => (url ? showSupport(way) : this.ui.toast("Coming soon")));
    }
    document.addEventListener("pointerdown", (e) => {
      if (!(e.target as HTMLElement).closest("#file-menu, #file-btn")) menu.hidden = true;
      if (!(e.target as HTMLElement).closest("#more-menu, #more-btn")) more.hidden = true;
    });
    const item = (id: string, fn: () => void) =>
      on(id, () => {
        menu.hidden = true;
        fn();
      });
    // Export and Export sketch: each a group. Tapped, the menu shows that group alone - its name at the top as the
    // way back, its kinds under it (a page of its own, as Settings' are: no long list to scroll on a phone). The
    // menu opened again starts at its first page.
    const groups = ["m-export", "m-exportsk"];
    const fold = (id: string, open: boolean) => {
      const head = document.getElementById(id)!;
      (document.getElementById(`${id}-list`) as HTMLElement).hidden = !open;
      head.classList.toggle("group-open", open);
      head.setAttribute("aria-expanded", String(open));
      head.title = open ? "Back to the File menu" : "";
      menu.classList.toggle("in-group", groups.some((g) => document.getElementById(g)!.classList.contains("group-open")));
    };
    for (const id of groups)
      on(id, () => {
        const open = !!(document.getElementById(`${id}-list`) as HTMLElement).hidden;
        for (const g of groups) fold(g, g === id && open);
      });
    on("file-btn", () => groups.forEach((g) => fold(g, false)));
    item("m-new", () => void this.newProject());
    item("m-open", () => void this.showProjects());
    item("m-save", () => this.save());
    // (The same as More > Insert > File: where a file is looked for first.)
    item("m-import", () => void insertFile(this));
    item("m-stl", () => void this.export("stl"));
    item("m-step", () => void this.export("step"));
    item("m-3mf", () => void this.export3mf());
    item("m-glb", () => void this.exportGLB());
    item("m-usdz", () => void this.exportUSDZ());
    item("m-each", () => {
      // Which format each body is saved in: a menu where the File menu was.
      const r = document.getElementById("file-btn")!.getBoundingClientRect();
      const row = (f: "stl" | "step" | "3mf" | "glb", label: string) => ({ label, run: () => void this.exportEach(f) });
      this.ui.menu(r.left, r.bottom + 4, [row("stl", "Each body as STL"), row("step", "Each body as STEP"), row("3mf", "Each body as 3MF"), row("glb", "Each body as GLB")]);
    });
    item("m-dxf", () => this.exportDXF());
    item("m-svg", () => this.exportDXF("download", "svg"));
    item("m-timelapse", () => void this.recordTimelapse());
    // A share button at the right of each export (and Save): straight to the share sheet.
    // Only for the file types this browser will really share (Chrome on Android,
    // for one, refuses 3D and CAD files: a button there would only download).
    {
      const shares: [string, string, () => void][] = [
        ["m-save", "super", () => this.save("share")],
        ["m-stl", "stl", () => void this.export("stl", "share")],
        ["m-step", "step", () => void this.export("step", "share")],
        ["m-3mf", "3mf", () => void this.export3mf("share")],
        ["m-glb", "glb", () => void this.exportGLB("share")],
        ["m-usdz", "usdz", () => void this.exportUSDZ("share")],
        ["m-dxf", "dxf", () => this.exportDXF("share")],
        ["m-svg", "svg", () => this.exportDXF("share", "svg")],
      ];
      // Android's share sheet turns these files away or mangles them: downloads only there.
      const android = /Android/i.test(navigator.userAgent);
      for (const [id, ext, run] of shares) {
        if (android || !canShareType(ext)) continue;
        const btn = document.getElementById(id)!;
        const sh = document.createElement("span");
        sh.className = "menu-share";
        sh.setAttribute("role", "button");
        sh.title = "Share";
        sh.innerHTML = icons.share;
        sh.addEventListener("click", (e) => {
          e.stopPropagation();
          menu.hidden = true;
          run();
        });
        btn.append(sh);
      }
    }
    on("undo-btn", () => this.undo());
    on("redo-btn", () => this.redo());
    this.store.onChange(() => this.updateUndo());
    this.updateUndo();

    // Project name: click and type; Enter or leaving the field renames.
    // (Editable text, not an input: a phone's browser hung its autofill bar -
    // passwords, cards, addresses - over the screen for an input.)
    const name = document.getElementById("project-name") as HTMLElement;
    name.contentEditable = "plaintext-only";
    if (name.contentEditable !== "plaintext-only") name.contentEditable = "true";
    const typed = () => (name.textContent ?? "").replace(/\s+/g, " ").trim();
    const show = () => {
      if (document.activeElement !== name) name.textContent = this.store.doc.name;
      // A new, unnamed project keeps the page's own title (what search results show).
      document.title = this.store.doc.name === "Untitled" ? PAGE_TITLE : `${this.store.doc.name} – superGeometry.app`;
    };
    const rename = () => {
      const v = typed();
      if (v && v !== this.store.doc.name) this.store.commit((d) => (d.name = v));
      name.textContent = this.store.doc.name;
      name.scrollLeft = 0;
    };
    name.addEventListener("blur", rename);
    // On a small screen, while it is being renamed, it opens over the buttons
    // beside it (File, Items, History, More) to the bar's end; they stay where
    // they are under it, kept in place by a spot of its old width.
    const spot = document.createElement("span");
    spot.className = "project-name-spot";
    name.addEventListener("focus", () => {
      if (!matchMedia("(max-width: 720px), (pointer: coarse)").matches) return;
      const bar = name.parentElement!;
      spot.style.width = `${name.offsetWidth}px`;
      spot.style.marginRight = getComputedStyle(name).marginRight;
      const left = name.offsetLeft;
      name.before(spot);
      name.classList.add("wide");
      name.style.left = `${left}px`;
      name.style.width = `${bar.clientWidth - left - 4}px`;
    });
    name.addEventListener("blur", () => {
      if (!name.classList.contains("wide")) return;
      name.classList.remove("wide");
      name.style.left = name.style.width = "";
      spot.remove();
    });
    name.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") e.preventDefault(), name.blur();
      if (e.key === "Escape") (name.textContent = this.store.doc.name), name.blur();
    });
    // Pasted: as plain text on one line.
    name.addEventListener("paste", (e) => {
      e.preventDefault();
      document.execCommand("insertText", false, (e.clipboardData?.getData("text/plain") ?? "").replace(/\s+/g, " "));
    });
    // A mouse selects the whole name to type over; a finger gets the caret
    // where it tapped (selecting all brought up the phone's Cut / Copy bar).
    name.addEventListener("focus", () => {
      if (!matchMedia("(pointer: fine)").matches) return;
      requestAnimationFrame(() => {
        if (document.activeElement !== name) return;
        const r = document.createRange();
        r.selectNodeContents(name);
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(r);
      });
    });
    this.store.onChange(show);
    show();
    // The saved mark at the end of the name: a tick once every change is on this device.
    const mark = () => {
      const saved = this.store.saved;
      name.classList.toggle("saving", !saved);
      name.title = `Project name - click to rename\n${saved ? "Saved on this device" : "Saving…"}`;
    };
    this.store.onSavedState(mark);
    mark();
  }

  /**
   * Undo: a tool with steps of its own (a freeform cage being shaped) takes
   * those back, and leaves the project alone while it's open - Ctrl+Z used to
   * throw the whole cage edit away and undo the step before it too.
   */
  private undo(): void {
    // (A drag still going - Undo tapped with another finger, or Ctrl+Z with the button held: it is broken off first.
    // Its let-go put back what the undo had just taken away.) A tool that takes the drag back itself: that is the
    // undo, all of it. (Edit Freeform took back the drag and then the edit before it as well.)
    if (this.input.breakDrag()) return this.updateUndo();
    if (this.tool.undo) {
      if (!this.tool.undo()) this.ui.toast("Nothing to undo in this edit yet (Cancel leaves it unchanged)");
      return this.updateUndo();
    }
    if (this.tool instanceof SketchTool) {
      if (this.tool.undoPoint()) return;
      this.tool.stopDrawing();
    } else if (this.tool !== this.selectTool) this.setTool(null);
    this.store.undo();
  }
  private redo(): void {
    this.input.breakDrag();
    if (this.tool.redo) {
      this.tool.redo();
      return this.updateUndo();
    }
    if (this.tool instanceof SketchTool) this.tool.stopDrawing();
    else if (this.tool !== this.selectTool) this.setTool(null);
    this.store.redo();
  }
  refreshUndo(): void {
    this.updateUndo();
  }

  private updateUndo(): void {
    const t = this.tool?.undo ? this.tool : null;
    (document.getElementById("undo-btn") as HTMLButtonElement).disabled = t ? !t.canUndo : !this.store.canUndo;
    (document.getElementById("redo-btn") as HTMLButtonElement).disabled = t ? !t.canRedo : !this.store.canRedo;
  }

  private updates!: Updates;

  /** More → Update: asked first (it reloads the app), with the option to save a copy. */
  private async confirmReset(): Promise<void> {
    // What the update brings, asked of the site first (a moment's wait at most): this page only knows the list it
    // was built with.
    const coming = await comingUpdate();
    const news = coming?.days.length ? el("div", "update-news") : undefined;
    if (news && coming) {
      // (Laid out as What's new is: the day, then what is new and what was put right on it.)
      for (const u of coming.days) {
        news.append(el("h3", "", day(u.date)));
        for (const [title, lines] of [["New", u.added], ["Fixed", u.fixed]] as const) {
          if (!lines?.length) continue;
          news.append(el("div", "whats-new-kind", title));
          const ul = el("ul", "");
          for (const line of lines) ul.append(el("li", "", line));
          news.append(ul);
        }
      }
    }
    const keeps = "Your project stays on this device.";
    const choice = await this.ui.ask(
      news && coming ? `Update to version ${coming.version}?` : "Update?",
      news
        ? `You have version ${__APP_VERSION__}. Everything that has come since is listed below, day by day. The app reloads with it. ${keeps}`
        : coming
          ? `You already have the newest version (${coming.version}): there is nothing new to bring in. Updating only loads the app's files afresh. ${keeps}`
          : `The app reloads with its newest version. ${keeps}`,
      // (The plain yes last, and the one Enter takes: a copy saved first is the extra.)
      [
        { id: "save", label: "Save a copy & update" },
        { id: "reset", label: "Yes, update", primary: true },
      ],
      news,
    );
    if (!choice) return;
    if (choice === "save") {
      this.save();
      // Give the download a moment to start before the page reloads.
      await new Promise((r) => setTimeout(r, 800));
    }
    await this.updates.reset();
  }

  /**
   * New project: the current one can be saved (downloaded) or discarded
   * first. Then the app checks for a newer version and, if there is one,
   * clears its cached files and reloads - a new project starts on the latest.
   */
  /** A new, empty project opened: false where the open one could not be kept, and it stays open. */
  private async newProject(): Promise<boolean> {
    const was = this.store.features.length ? this.store.doc.name : null;
    if (!(await this.switchProject(emptyDoc(), newProjectId()))) return false;
    if (was && !this.leftUnkept) this.ui.toast(`“${was}” is kept in File → Open`);
    // The first minute makes something: a new project opens in a sketch on the floor with Line on, as every new
    // sketch does - tap, tap, back to the start: a shape; Exit pulses, the shape is pulled up.
    if (!this.store.features.length && this.tool === this.selectTool) this.setTool(new SketchTool(this, { plane: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, kind: "line" }));
    // A newer version out: marked on More > Update, as at any other time. (It was taken at once here - the page
    // reloaded a moment into the new project, under whoever had begun to draw.)
    void this.updates.check();
    return true;
  }

  // ------------------------------------------------------------ library

  /** Which library project is open; null until the saved project is read. */
  private projectId: string | null = null;
  /** The open project has an entry in the library (an empty new one doesn't, yet). */
  private projectKept = false;
  /** The last project left could not be kept and was left anyway (its newest changes lost). */
  private leftUnkept = false;

  /** Startup: the open project is the library's current one (work from before the library is kept now). */
  private async attachLibrary(): Promise<void> {
    // (Which one the store opened: the library's open project, or the one the autosave says it is of.)
    const id = this.store.projectId ?? newProjectId();
    if ((await currentProjectId()) !== id) await setCurrentProject(id);
    this.projectId = id;
    this.store.projectId = id;
    // The project could not be read: it is kept as it was, and a new empty one is open (under its own id).
    const bad = this.store.unreadable;
    if (bad) {
      const note = bad.newer
        ? "It was saved by a newer version of the app. It is kept as it was in File → Open: update the app (More → Update), then open it from there. A new empty project is open meanwhile."
        : "Its saved copy is damaged. It is kept as it was in File → Open, where Download saves it as a file. A new empty project is open meanwhile.";
      setTimeout(() => void this.ui.ask("This project could not be opened", note, [{ id: "ok", label: "OK", primary: true }]), 1500);
    }
    // (The first build was asked for before the project was known: shown as last built now, while the engine loads.)
    if (!this.builtOnce) void this.showKept(this.store.doc.features);
    this.projectKept = (await libraryEntries()).some((e) => e.id === id);
    // The library's copy follows when the app goes to the background (the
    // autosave holds the newest state meanwhile, and is copied in at the next
    // start if need be) - no extra saving or drawing while modelling.
    this.store.onSaved = (text) => document.visibilityState === "hidden" && void this.keepInLibrary(text);
    // Its newest state is the autosave (a page closed mid-save left the library a step behind).
    const text = JSON.stringify(this.store.doc);
    // (No picture: nothing is drawn yet.)
    if ((this.projectKept || this.store.features.length) && (await projectText(id)) !== text) {
      this.projectKept = true;
      await keepProject(id, this.store.doc.name, text);
    }
  }

  /**
   * The open project into the library: with a new picture of the view now and then (it costs a moment). False: it
   * could not be written (the device's storage full), and the copy there is not this one.
   */
  private async keepInLibrary(text: string, picture = false): Promise<boolean> {
    const id = this.projectId;
    if (!id || (!this.projectKept && !this.store.features.length)) return true;
    // A new picture: opening the gallery, leaving the project, or the app going to the background.
    const snap = picture || document.visibilityState === "hidden";
    this.projectKept = true;
    if (await keepProject(id, this.store.doc.name, text, snap ? this.viewPicture() : undefined)) return true;
    return (await projectText(id)) === text && (await libraryEntries()).some((e) => e.id === id);
  }

  /** A small picture of the model (as the view looks at it, framed to fit), for the library. */
  private viewPicture(): string | undefined {
    try {
      return this.view.snapshot(320, 240, getComputedStyle(document.body).backgroundColor || "#2b2d31");
    } catch {
      return undefined;
    }
  }

  /**
   * Close the open project (it's kept, with a fresh picture) and open another. False: the open one could not be
   * kept, and it stays open.
   */
  private async switchProject(doc: ProjectDoc, id: string): Promise<boolean> {
    this.setTool(null);
    this.setSection(null);
    // (The cut Section View remembers is of this project: tapped in the next one, it brought this one's back.)
    this.lastSection = null;
    this.isolate(null);
    // The device's storage full: the open project's newest work could not go into its copy in the library. It was
    // left all the same, the next project's autosave went over that work, and New project said it was kept.
    // (A way out all the same: a project that can never fit on the device kept New project and Open refused for good.)
    this.leftUnkept = false;
    if (this.projectId && !(await this.keepInLibrary(JSON.stringify(this.store.doc), true))) {
      const go = await this.ui.ask(
        "This project could not be kept",
        "This device's storage is full, so its newest changes could not be kept here. Stay in it and save it as a file (File → Save), or delete projects you no longer need in File → Open, then try again. Or leave it anyway: its newest changes are then lost.",
        [
          { id: "stay", label: "Stay in this project", primary: true },
          { id: "leave", label: "Leave it, losing its newest changes" },
        ],
      );
      if (go !== "leave") return false;
      this.leftUnkept = true;
    }
    // A project with a mesh in it far over what can be brought in (saved before files were checked on the way
    // in, or made elsewhere): that step is switched off as it opens, and it is said - built, it would run the
    // page out of memory, and at every start after.
    const big = farTooBig(doc.features);
    if (big.length) {
      const names = doc.features.filter((f) => big.includes(f.id)).map((f) => (f.type === "import" && f.fileName) || f.name);
      for (const f of doc.features) if (big.includes(f.id)) f.suppressed = true;
      void this.ui.ask("A file in this project is too big to build", `${names.join(", ")} has far more triangles than can be brought in (up to ${MESH_MAX.toLocaleString("en-US")}). Its step is switched off so that the project opens: it is still in History.`, [{ id: "ok", label: "OK", primary: true }]);
    }
    const kept = (await libraryEntries()).some((e) => e.id === id);
    await setCurrentProject(id);
    // The id and the document change together: an autosave due meanwhile went to the old project.
    this.projectId = id;
    this.opened++;
    this.projectKept = kept;
    // (Its first build is one that may be too much: marked, as at the start.)
    this.builtOnce = false;
    // The last one's rebuild, if it is still going, is no use now: dropped, not waited for
    // (opening a small project while a guitar was still being built took the guitar's 90 s).
    // (Its own rebuild waits behind that one: built as soon as the engine lets go - between two steps, at once
    // mostly - or on a fresh engine when a long step holds it. Not waited for here; and what the rebuild thrown
    // away was at is no business of the project now opened.)
    if (this.kernel.running) void this.kernel.stop(KernelClient.SWITCH_WAIT_MS);
    this.kernel.newProject();
    // (Its autosaves say whose they are from now on.)
    this.store.projectId = id;
    this.store.openDoc(doc);
    // A new one starts from the default view (not looking up from below, as the last was left).
    if (!doc.features.length) this.view.cam.iso();
    setTimeout(() => this.fit(), 400);
    return true;
  }

  /** File → Open: the projects kept on this device, and Open file… for any other. */
  /** Full screen from the projects window (null: not offered here). */
  private fullscreen: { isFull(): boolean; toggle(): void } | null = null;

  private async showProjects(welcome = false, starting = false): Promise<void> {
    // The open one with its picture as it looks now (starting: nothing has changed, nor is it drawn yet).
    if (this.projectId && !starting) await this.keepInLibrary(JSON.stringify(this.store.doc), true);
    const entries = await libraryEntries();
    // The Tutorial button is for someone new: nothing kept on this device yet, and the tutorial never offered on
    // it. Anyone who has been here before has it under More > Tutorial - not in this window each time it opens.
    const someoneNew = !entries.length && !this.tutorialOffered(false);
    showLibrary(entries, this.projectId, {
      open: (id) => void this.openKept(id),
      ...(someoneNew ? { tutorial: () => (this.tutorialAsked(), this.startTutorial()) } : {}),
      newProject: () => void this.newProject(),
      openFile: () => this.open(),
      download: (id) => void this.downloadKept(id),
      remove: (id) => forgetProject(id),
      rename: async (id, current) => {
        const name = (await this.ui.dialog("Rename project", [{ key: "name", label: "Name", value: current }]))?.name.trim();
        if (!name || name === current) return null;
        // The open one through its document (the top bar and its autosave follow).
        if (id === this.projectId) this.store.commit((d) => (d.name = name));
        else await renameProject(id, name);
        return name;
      },
    }, { welcome, fullscreen: this.fullscreen, onClose: welcome ? () => this.offerTutorial() : undefined });
  }

  /** The tutorial has been offered on this device (or begun): it isn't offered again. */
  private tutorialAsked(): void {
    try {
      localStorage.setItem("sg.tutorialAsked", "1");
    } catch {
      /* a private window: asked again next time */
    }
  }

  /** Has it been? `unknown`: what to take it for where nothing can be kept (a browser with no storage). */
  private tutorialOffered(unknown: boolean): boolean {
    try {
      return localStorage.getItem("sg.tutorialAsked") === "1";
    } catch {
      return unknown;
    }
  }

  /**
   * The first time the app is opened on a device, once the welcome window is closed: would they like the tutorial?
   * Asked once, whatever the answer (More > Tutorial has it from then on).
   */
  private offerTutorial(): void {
    // (No storage: not offered - it would be offered every time.)
    if (this.tutorialOffered(true)) return;
    this.tutorialAsked();
    // (After what closing the window started - a new project, a file being opened - has had its turn.)
    setTimeout(() => {
      // (The welcome window was closed by its own Tutorial button: the tutorial is running, there is nothing to
      // ask - the question came up over it, where the tutorial lets nothing be tapped but its lit spot.
      // Seen in a private window - a first visit.)
      if (this.tutorial?.running) return;
      const back = el("div", "dialog-back");
      const box = el("div", "dialog tutorial-ask");
      box.append(el("div", "panel-title", "New here?"), el("div", "tutorial-ask-text", "The tutorial builds a bolt and the nut that fits it with you, one tap at a time. It takes a few minutes."));
      const row = el("div", "dialog-actions");
      const no = el("button", "text-btn", "Not now");
      const yes = el("button", "text-btn primary", "Start the tutorial");
      const close = () => back.remove();
      no.addEventListener("click", close);
      yes.addEventListener("click", () => (close(), this.startTutorial()));
      row.append(no, yes);
      box.append(row, el("div", "tutorial-ask-note", "It is under More > Tutorial whenever you want it."));
      back.append(box);
      document.body.append(back);
    }, 350);
  }

  private async openKept(id: string): Promise<void> {
    const text = await projectText(id);
    if (!text) return this.ui.toast("That project couldn't be read", "error");
    try {
      await this.switchProject(parseProject(text), id);
    } catch (err) {
      this.ui.toast(`Could not open: ${(err as Error).message}`, "error");
    }
  }

  private async downloadKept(id: string): Promise<void> {
    // The open one as it is now: its copy in the library is from when the window opened (a name given to it there
    // since came out as the old one, in the file's name and in it).
    if (id === this.projectId) return this.save();
    const text = await projectText(id);
    const e = (await libraryEntries()).find((x) => x.id === id);
    if (text && e) download(new Blob([text], { type: "application/json" }), `${exportName(e.name, [], {})}.super`);
  }

  private save(how: Delivery = "download"): void {
    void this.deliver(new Blob([JSON.stringify(this.store.doc)], { type: "application/json" }), `${exportName(this.store.doc.name, [], {})}.super`, how);
  }

  /**
   * Hand a made file over: download it, or share it (phones and tablets:
   * the system share sheet - mail, messages, a slicer app…).
   */
  private async deliver(blob: Blob, name: string, how: Delivery): Promise<void> {
    if (how === "download") return download(blob, name);
    const ext = name.split(".").pop()!.toLowerCase();
    const file = new File([blob], name, { type: MIME[ext] ?? (blob.type || "application/octet-stream") });
    if (!canShare(file)) {
      this.ui.toast(`This browser can't share .${ext} files - downloaded instead`, "error");
      return download(blob, name);
    }
    const share = () => navigator.share({ files: [file], title: name });
    try {
      await share();
    } catch (err) {
      const why = (err as Error).name;
      if (why === "AbortError") return; // closed the share sheet
      if (why !== "NotAllowedError") {
        this.ui.toast("Sharing didn't work here - downloaded instead", "error");
        return download(blob, name);
      }
      // Making the file took a moment and the browser no longer counts this as a
      // tap: one more tap shares it.
      // The share sheet is opened right in that tap (not after it), as iOS requires.
      let again: Promise<void> | null = null;
      const go = await this.ui.ask("Ready to share", name, [
        { id: "share", label: "Share", primary: true, run: () => (again = share()) },
        { id: "dl", label: "Download instead" },
      ]);
      if (go === "share" && again) {
        try {
          await again;
        } catch (e) {
          if ((e as Error).name === "AbortError") return;
          this.ui.toast("Sharing isn't available here - downloaded instead", "error");
          download(blob, name);
        }
      } else if (go === "dl") download(blob, name);
    }
  }

  private open(): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = acceptFor(".super,.tessel,application/json");
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const doc = parseProject(await file.text());
        doc.name = projectNameOf(file.name);
        // A project of its own in the library (the open one is kept as it was).
        await this.switchProject(doc, newProjectId());
      } catch (err) {
        this.ui.toast(`Could not open: ${(err as Error).message}`, "error");
      }
    };
    input.click();
  }

  /**
   * DXF of a sketch: the one open (e.g. picked in Items), or the one whose
   * curves or regions are selected. Without one, say how to pick it.
   */
  private exportDXF(how: Delivery = "download", as: "dxf" | "svg" = "dxf"): void {
    const fromSel = this.selection.flatMap((s) => (s.kind === "curve" || s.kind === "point" || s.kind === "profile" ? [s.sketch] : []))[0];
    const id = this.tool.activeSketch ?? fromSel;
    const sk = id ? this.store.find<SketchFeature>(id) : undefined;
    if (!sk || sk.type !== "sketch") {
      this.ui.toast(`Select a sketch first: open Items, tap the sketch, then File → Export sketch → ${as.toUpperCase()}.`);
      if (!document.getElementById("items")?.classList.contains("open")) this.items.toggle(true);
      return;
    }
    // A sketch on a face: the face's outline and its offsets with its own curves, as its shapes are made of them. (They
    // were left out: a plate's holes came without the plate, and a lip drawn as an offset of the rim was "empty".)
    const curves = this.sketchCurves(sk.id);
    if (!curves.length) return this.ui.toast("That sketch is empty");
    // (SVG: for a laser cutter, a plotter, a drawing program - millimetres, the page just round the drawing.)
    const file = as === "svg" ? new Blob([sketchToSVG(curves, `${this.store.doc.name} - ${sk.name}`)], { type: "image/svg+xml" }) : new Blob([sketchToDXF(curves)], { type: "application/dxf" });
    void this.deliver(file, `${projectFileName(this.store.doc.name, fileNameOf(sk.name, "Sketch"))}.${as}`, how);
    this.ui.toast(`Exported “${sk.name}” as ${as.toUpperCase()}`);
  }

  /**
   * The bodies' colours as they are shown, for the files written: a project saved with the first, brighter colours
   * shows their softer versions, and its files had the bright ones.
   */
  private shownColors(): Record<string, string> | undefined {
    const c = this.store.doc.colors;
    return c && Object.fromEntries(Object.entries(c).map(([id, hex]) => [id, bodyColor(hex) ?? hex]));
  }

  /** The bodies to export (chosen, else shown) with their fine meshes - for GLB. */
  private async fineMeshes(ids: string[]): Promise<{ name: string; positions: Float32Array; indices: Uint32Array; color?: string; opacity?: number }[]> {
    const fine = JSON.parse(await (await this.kernel.export(this.store.doc.features, "mesh", ids)).text()) as { id: string; positions: number[]; indices: number[] }[];
    const names = this.store.doc.names ?? {};
    return ids.flatMap((id) => {
      const b = this.result?.bodies.find((x) => x.id === id);
      const m = fine.find((x) => x.id === id);
      if (!b) return [];
      return [{ name: names[id] ?? b.name, positions: m ? new Float32Array(m.positions) : b.positions, indices: m ? new Uint32Array(m.indices) : b.indices, color: this.shownColors()?.[id], opacity: this.store.doc.opacity?.[id] }];
    });
  }

  /** The bodies as a USDZ file (io/usdz.ts, fetched when first asked for); null: nothing to show. */
  /**
   * What an exported file is called (without its ending), from the bodies in it (none named: all of them). One body:
   * its own name - by itself in a project that has no name yet, after the project's name otherwise (left out where
   * it is the project's only body and was never named). Several: the project's name. Every export was the project's
   * name alone: a body picked and exported for printing came out "Untitled" each time.
   */
  private exportName(ids: string[] = []): string {
    return exportName(this.store.doc.name, (this.result?.bodies ?? []).map((b) => ({ id: b.id, name: b.name })), this.store.doc.names ?? {}, ids);
  }

  /** The bodies an export of the meshes takes: those picked or isolated, else those in view. */
  private exportIds(): string[] {
    return exportBodies(this.result?.bodies ?? [], chosenBodies(this), (id) => this.view.isHidden(id));
  }

  private async usdzFile(): Promise<Blob | null> {
    const ids = chosenBodies(this);
    const bodies = (this.result?.bodies ?? []).filter((b) => (ids.length ? ids.includes(b.id) : !this.view.isHidden(b.id)));
    if (!bodies.length) return null;
    const { usdz } = await import("./io/usdz");
    const out = await usdz(await this.fineMeshes(bodies.map((b) => b.id)));
    return new Blob([out as BlobPart], { type: "model/vnd.usdz+zip" });
  }

  /** USDZ: for AR on an iPhone or iPad (it opens there at a tap), and for 3D viewers. */
  private async exportUSDZ(how: Delivery = "download"): Promise<void> {
    try {
      this.ui.setStatus("Exporting USDZ…");
      const blob = await this.usdzFile();
      if (!blob) return this.ui.toast("Nothing to export");
      await this.deliver(blob, `${this.exportName(this.exportIds())}.usdz`, how);
    } catch (err) {
      this.ui.toast(`Export failed: ${(err as Error).message}`, "error");
    } finally {
      this.ui.setStatus(null);
    }
  }

  /**
   * AR on an iPhone or iPad: Safari there has no AR of its own in a page, but opens a USDZ file in the room at a
   * tap on a link marked for it (AR Quick Look). The model is made such a file and that link is tapped for them.
   */
  private async quickLookAR(): Promise<void> {
    try {
      this.ui.setStatus("Getting the model ready for AR…");
      const blob = await this.usdzFile();
      if (!blob) return this.ui.toast("Nothing to show: the project has no bodies on show");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.rel = "ar";
      a.href = url;
      a.download = `${this.exportName(this.exportIds())}.usdz`;
      // (The viewer opens only for a link that holds a picture.)
      a.append(document.createElement("img"));
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 120_000);
    } catch (err) {
      this.ui.toast(`AR didn't start: ${(err as Error).message}`, "error");
    } finally {
      this.ui.setStatus(null);
    }
  }

  /** GLB (one-file glTF): for the web, AR and renderers - the bodies' meshes and colours. */
  private async exportGLB(how: Delivery = "download"): Promise<void> {
    const ids = chosenBodies(this);
    const bodies = (this.result?.bodies ?? []).filter((b) => (ids.length ? ids.includes(b.id) : !this.view.isHidden(b.id)));
    if (!bodies.length) return this.ui.toast("Nothing to export");
    try {
      this.ui.setStatus("Exporting GLB…");
      const out = glb(await this.fineMeshes(bodies.map((b) => b.id)), this.store.doc.name);
      await this.deliver(new Blob([out as BlobPart], { type: "model/gltf-binary" }), `${this.exportName(bodies.map((b) => b.id))}.glb`, how);
    } catch (err) {
      this.ui.toast(`Export failed: ${(err as Error).message}`, "error");
    } finally {
      this.ui.setStatus(null);
    }
  }

  /** Each body in a file of its own (named after it), together in a ZIP. */
  private async exportEach(format: "stl" | "step" | "3mf" | "glb"): Promise<void> {
    const ids = chosenBodies(this);
    const bodies = (this.result?.bodies ?? []).filter((b) => (ids.length ? ids.includes(b.id) : !this.view.isHidden(b.id)));
    if (!bodies.length) return this.ui.toast("Nothing to export");
    const names = this.store.doc.names ?? {};
    const used = new Set<string>();
    const fileName = (id: string, fallback: string) => eachFileName(names[id] ?? fallback, format, used);
    try {
      const files: { name: string; data: Uint8Array }[] = [];
      for (const [i, b] of bodies.entries()) {
        this.ui.setStatus(`Exporting body ${i + 1} of ${bodies.length}…`);
        let blob: Blob;
        if (format === "glb") blob = new Blob([glb(await this.fineMeshes([b.id]), names[b.id] ?? b.name) as BlobPart]);
        else if (format === "3mf") {
          const [m] = await this.fineMeshes([b.id]);
          blob = await exportThreeMF([m], m.name, await this.kernel.export(this.store.doc.features, "step", [b.id], this.shownColors(), this.store.doc.names));
        } else blob = await this.kernel.export(this.store.doc.features, format, [b.id], this.shownColors(), this.store.doc.names);
        files.push({ name: fileName(b.id, b.name), data: new Uint8Array(await blob.arrayBuffer()) });
      }
      const out = await zip(files);
      await this.deliver(new Blob([out], { type: "application/zip" }), `${projectFileName(this.store.doc.name, `${bodies.length} ${bodies.length === 1 ? "body" : "bodies"}`)}.zip`, "download");
      this.ui.toast(`${bodies.length} ${bodies.length === 1 ? "body" : "bodies"}, each its own ${format.toUpperCase()} file, in a ZIP`);
    } catch (err) {
      this.ui.toast(`Export failed: ${(err as Error).message}`, "error");
    } finally {
      this.ui.setStatus(null);
    }
  }

  /** 3MF for slicers: the meshes, with the exact STEP model packed inside. */
  private async export3mf(how: Delivery = "download"): Promise<void> {
    const ids = chosenBodies(this);
    const bodies = (this.result?.bodies ?? []).filter((b) => (ids.length ? ids.includes(b.id) : !this.view.isHidden(b.id)));
    if (!bodies.length) return this.ui.toast("Nothing to export");
    try {
      this.ui.setStatus("Exporting 3MF…");
      const step = await this.kernel.export(this.store.doc.features, "step", bodies.map((b) => b.id), this.shownColors(), this.store.doc.names);
      // A fine mesh, as for STL (the view's is coarse: round faces came out faceted in the slicer).
      const fine = JSON.parse(await (await this.kernel.export(this.store.doc.features, "mesh", bodies.map((b) => b.id))).text()) as { id: string; positions: number[]; indices: number[] }[];
      const names = this.store.doc.names ?? {};
      const blob = await exportThreeMF(
        bodies.map((b) => {
          const m = fine.find((x) => x.id === b.id);
          return { name: names[b.id] ?? b.name, positions: m ? new Float32Array(m.positions) : b.positions, indices: m ? new Uint32Array(m.indices) : b.indices, color: this.shownColors()?.[b.id] };
        }),
        this.store.doc.name,
        step,
      );
      await this.deliver(blob, `${this.exportName(bodies.map((b) => b.id))}.3mf`, how);
    } catch (err) {
      this.ui.toast(`Export failed: ${(err as Error).message}`, "error");
    } finally {
      this.ui.setStatus(null);
    }
  }

  private async export(format: ExportFormat, how: Delivery = "download"): Promise<void> {
    // Selected bodies win; otherwise what's isolated; otherwise every body on show. (Hidden bodies went into the
    // STL and STEP files too, where the other formats left them out.)
    const bodies = chosenBodies(this);
    const take = this.exportIds();
    if (!take.length) return this.ui.toast("Nothing to export");
    try {
      this.ui.setStatus(`Exporting ${bodies.length ? `${bodies.length} bod${bodies.length > 1 ? "ies" : "y"} as ` : ""}${format.toUpperCase()}…`);
      const blob = await this.kernel.export(this.store.doc.features, format, take, this.shownColors(), this.store.doc.names);
      await this.deliver(blob, `${this.exportName(take)}.${format === "step" ? "step" : "stl"}`, how);
    } catch (err) {
      this.ui.toast(`Export failed: ${(err as Error).message}`, "error");
    } finally {
      this.ui.setStatus(null);
    }
  }
}

/** Same choice of bodies as the other exports: selected, else isolated, else all. */
function chosenBodies(app: App): string[] {
  const picked = bodiesOf(app.selection);
  return picked.length ? picked : (app.isolated ?? []).filter((id) => app.result?.bodies.some((b) => b.id === id));
}

type Delivery = "download" | "share";

/** The file types the exports are shared as (the share sheet picks apps by them). */
const MIME: Record<string, string> = {
  stl: "model/stl",
  step: "model/step",
  "3mf": "model/3mf",
  glb: "model/gltf-binary",
  usdz: "model/vnd.usdz+zip",
  dxf: "image/vnd.dxf",
  svg: "image/svg+xml",
  super: "application/json",
};

function canShare(file: File): boolean {
  try {
    return typeof navigator.share === "function" && !!navigator.canShare?.({ files: [file] });
  } catch {
    return false;
  }
}

/** Will this browser share a file of this kind (the system share sheet)? */
function canShareType(ext: string): boolean {
  return canShare(new File(["x"], `x.${ext}`, { type: MIME[ext] ?? "application/octet-stream" }));
}

/** The mark of a build under way (see App.regenerate): kept where a page that dies leaves it behind. */
const BUILDING = "sg.building";
type Building = { mark: string; files: string[]; /** Built: it was being drawn. */ drawing: boolean };
/** How many starts running found a build that had died. */
const DIED = "sg.died";
function readDied(): number {
  try {
    return Number(localStorage.getItem(DIED)) || 0;
  } catch {
    return 0;
  }
}
function setDied(n: number): void {
  try {
    if (n > 0) localStorage.setItem(DIED, String(n));
    else localStorage.removeItem(DIED);
  } catch {
    /* no storage */
  }
}
function setBuilding(v: Building | null): void {
  try {
    if (v) localStorage.setItem(BUILDING, JSON.stringify(v));
    else localStorage.removeItem(BUILDING);
  } catch {
    /* no storage: no mark */
  }
}
function readBuilding(): Building | null {
  try {
    const v = JSON.parse(localStorage.getItem(BUILDING) ?? "null") as { mark?: unknown; files?: unknown; drawing?: unknown } | null;
    return v && typeof v.mark === "string" && Array.isArray(v.files) ? { mark: v.mark, files: v.files.filter((x): x is string => typeof x === "string"), drawing: v.drawing === true } : null;
  } catch {
    return null;
  }
}
/** The steps that are meshes far over what can be brought in, and are on. (A binary STL as text: four letters to three bytes, fifty bytes a triangle.) */
function farTooBig(features: readonly Feature[]): string[] {
  return features.filter((f) => f.type === "import" && !f.suppressed && f.format === "stl" && (f.data.length * 0.75) / 50 > MESH_MAX * 1.5).map((f) => f.id);
}
function takeBuilding(): Building | null {
  const v = readBuilding();
  setBuilding(null);
  return v;
}
// (The page left in the ordinary way - closed, reloaded, another site: not a build that died.)
window.addEventListener("pagehide", () => setBuilding(null));
// (Put out of sight with the build done and only the drawing marked: nothing is being drawn now.)
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && readBuilding()?.drawing && setBuilding(null));

/** A made file to the device: see io/save.ts (Android's "Save to" window where the browser has it, else a download). */
function download(blob: Blob, name: string): void {
  saveFile(blob, name);
}

/**
 * Which tool a tool in use is, as its button names it (the video guide's pictures go by those names): a step's
 * tool by the step it makes - the kind of boolean, of move, of plane - and any other by its own id.
 */
function guideKeyOf(tool: Tool): string | null {
  const f = (tool as { feature?: Record<string, unknown> }).feature;
  const id = (tool as { id?: string }).id ?? "";
  if (!f) return id === "freeform" ? "editFreeform" : id || null;
  const op = f.op as { kind?: string } | string | undefined;
  switch (f.type) {
    case "boolean":
      return typeof op === "string" ? op : "union";
    case "transform": {
      const kind = typeof op === "object" ? (op.kind ?? "move") : "move";
      return f.copy && kind === "move" ? "copy" : kind === "scaleXYZ" ? "scale" : kind;
    }
    case "plane":
      return typeof f.kind === "string" ? f.kind : "offset";
    case "axis":
      return typeof f.kind === "string" ? ({ face: "axisFace", edge: "axisEdge", round: "axisRound", points: "axis2pt", planes: "axisPlanes" }[f.kind] ?? "axis2pt") : "axis2pt";
    case "fill":
      return "fillNetwork";
    case "replaceFace":
      return "replace";
    case "imprint":
      return "proje";
    case "scaleFace":
      return "scale";
    case "thicken":
      return "thick";
    case "moveFace":
      return f.vertex ? "moveVertex" : f.edge ? (f.scale !== undefined ? "scaleEdge" : "moveEdge") : "moveFace";
    case "extrude":
      return (f.source as { kind?: string } | undefined)?.kind === "face" && f.mode !== "new" ? "offsetFace" : "extrude";
    default:
      return typeof f.type === "string" ? f.type : id || null;
  }
}
