import { entityPolylines } from "../sketch/curves";
import { arrangement, pointInRegion, regionRef } from "../sketch/regions";
import { pointInPoly } from "../sketch/curves";
import { groupsWithGaps } from "./historyGroups";
import { resolveDoc } from "./params";
import { currentProjectId, keepProject, libraryEntries, newProjectId, projectText } from "./library";
import { emptyDoc, type Feature, type FeatureType, type ProjectDoc, type SketchEntity } from "./types";

/** While set, commits made under the same key join into one undo step. */
let mergeKey: object | null = null;

/**
 * Run `fn` with its commits merged with the ones made before under the same
 * key (and nothing else in between): a value typed key by key into one box -
 * 3, 30, 30.5 - is one undo step, not three.
 */
export function mergingCommits(key: object, fn: () => void): void {
  const was = mergeKey;
  mergeKey = key;
  try {
    fn();
  } finally {
    mergeKey = was;
  }
}

// Earlier builds were called "Tessel": their autosave is still picked up.
const LEGACY_KEY = "tessel.autosave.v1";
const DB_NAME = "supergeometry";
const OLD_DB_NAME = "tessel";
const MAX_UNDO = 200;

type Listener = () => void;

export const LABELS: Record<FeatureType, string> = {
  sketch: "Sketch",
  extrude: "Extrude",
  fillet: "Fillet",
  chamfer: "Chamfer",
  boolean: "Boolean",
  delete: "Delete",
  revolve: "Revolve",
  sweep: "Sweep",
  loft: "Loft",
  shell: "Shell",
  transform: "Transform",
  split: "Split",
  plane: "Plane",
  axis: "Axis",
  import: "Import",
  image: "Image",
  deleteGeom: "Delete",
  moveFace: "Move Face",
  freeform: "Freeform",
  scaleFace: "Scale Face",
  replaceFace: "Replace Face",
  repair: "Repair",
  fillToPlane: "Fill to Plane",
  thicken: "Thicken",
  fill: "Fill",
  connect: "Connect",
  faceFreeform: "Freeform Face",
  freeformEdit: "Edit Freeform",
  thread: "Thread",
  hole: "Hole",
  boss: "Boss",
  snap: "Snap Fit",
  lip: "Lip",
  rib: "Rib",
  imprint: "Project as Edge",
  generate: "Generate Geometry",
  wrap: "Wrap & Emboss",
};

/** Steps still being tried out: shown with a BETA tag wherever they appear. */
export const BETA_TYPES: ReadonlySet<string> = new Set(["connect", "faceFreeform", "imprint", "wrap", "generate"]);

/**
 * Holds the document and its undo/redo history. Every change goes through
 * `commit`, which snapshots the previous state, so undo is exact.
 */
/**
 * Undo snapshots are whole documents as text. Big values in them (an imported
 * model, an image - megabytes of base64) are kept once, and each snapshot
 * holds only a short reference: otherwise 200 undo steps would hold 200 copies.
 */
const BIG = 50_000;
const bigById = new Map<string, string>();
const idOfBig = new Map<string, string>();
const REF = "\u0000sg-big:";
/** The next big value's number: never one already given (after a reload the history brings back only the numbers
 * it still uses - counting them gave a new import the number of an older one, which it then took the place of). */
let nextBig = 0;

function pack(doc: ProjectDoc): string {
  return JSON.stringify(doc, (_k, v) => {
    if (typeof v !== "string" || v.length < BIG) return v;
    let id = idOfBig.get(v);
    if (!id) {
      id = `${REF}${nextBig++}`;
      idOfBig.set(v, id);
      bigById.set(id, v);
    }
    return id;
  });
}

function unpack(text: string): ProjectDoc {
  return JSON.parse(text, (_k, v) => (typeof v === "string" && v.startsWith(REF) ? (bigById.get(v) ?? v) : v));
}

export class DocStore {
  doc: ProjectDoc = emptyDoc();
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private listeners = new Set<Listener>();
  private saveTimer = 0;

  /**
   * The library project the document is (null: not known yet). Its id is written with each autosave: the autosave
   * is one slot for every project, and a second tab, or a page that died just after another project was opened,
   * left one project's work in it while the library said another was open. At the next start it was taken for
   * that other one and written over its copy.
   */
  projectId: string | null = null;
  /** The project to open could not be read at the start (newer: a newer app saved it). It is kept as it was. */
  unreadable: { newer: boolean } | null = null;

  /** Restore the autosaved project (IndexedDB, or the old localStorage slot). */
  async load(): Promise<void> {
    const saved = (await idbGet("autosave")) ?? (await idbGet("autosave", OLD_DB_NAME)) ?? legacyAutosave();
    const entries = await libraryEntries();
    const plan = startPlan({ saved, of: await idbGet(AUTOSAVE_OF), current: await currentProjectId(), entries });
    let from = plan.from;
    let id = plan.id;
    try {
      // Another project's newest work: into its own library copy, before anything can be written over it.
      if (plan.keep && saved) {
        const d = migrate(JSON.parse(saved));
        // It cannot be written there (the device is full): then that project is the one that opens, its work still
        // in the autosave. The other project opened, and its first save went over that work.
        if ((d.features.length || entries.some((e) => e.id === plan.keep)) && !(await keepProject(plan.keep, d.name, saved))) {
          from = "autosave";
          id = plan.keep;
        }
      }
    } catch {
      // (Unreadable: kept beside its project's copy, never over it.)
      if (plan.keep && saved) await keepAside(saved, plan.keep);
    }
    this.projectId = id;
    // The open project's copy is there but not on the list of projects (the list damaged, or written by another tab
    // at that moment): it opens, and goes back on the list. An empty project opened in its place, and its first
    // change was saved over that copy.
    if (from === "none" && id && (await projectText(id))) from = "library";
    const text = from === "autosave" ? saved : from === "library" && id ? await projectText(id) : null;
    if (text) {
      try {
        this.doc = migrate(JSON.parse(text));
      } catch {
        // It cannot be read: damaged, or saved by a newer app. It opened as an empty project with no word, and that
        // was then saved over its library copy and its autosave. Now it is kept as it is, it is said, and a new
        // empty project opens under its own id.
        let raw: { version?: unknown } | null = null;
        try {
          raw = JSON.parse(text);
        } catch {
          // (Not even its text.)
        }
        this.unreadable = { newer: typeof raw?.version === "number" && raw.version > 2 };
        if (from === "autosave") await keepAside(text, id);
        this.projectId = newProjectId();
      }
      // (The undo steps on their own: they never keep the project from opening.)
      if (from === "autosave" && !this.unreadable) await this.loadHistory(text).catch(() => undefined);
    }
    this.loaded = true;
    this.untouched = true;
    this.listeners.forEach((fn) => fn());
  }
  /** Until the saved project is read, saving would overwrite it with an empty one. */
  private loaded = false;
  /**
   * Nothing changed since the project was read or opened: what the engine is building then is the project as it
   * came, not a change to take back. (The undo steps of the session before come back with it: Stop pressed while
   * it was built again after a reload took the last of those back.)
   */
  private untouched = false;
  get justOpened(): boolean {
    return this.untouched;
  }

  /**
   * Undo survives a reload (a phone drops the page whenever it likes): the
   * stacks are saved beside the project, and taken back only if they end at
   * exactly the project that was loaded.
   */
  private async loadHistory(saved: string): Promise<void> {
    const text = await idbGet("undo");
    if (!text) return;
    const h = JSON.parse(text) as SavedHistory;
    if (h.head !== hashText(saved) || !Array.isArray(h.undo) || !Array.isArray(h.redo)) return;
    for (const [id, v] of h.big ?? []) {
      bigById.set(id, v);
      idOfBig.set(v, id);
      const n = Number(id.slice(REF.length));
      if (Number.isFinite(n)) nextBig = Math.max(nextBig, n + 1);
    }
    // Each upgraded as an opened project is (an undo to one saved by an older app brought that project back as it was
    // then). One that cannot be read: no undo steps, as with a history that does not fit.
    try {
      const up = (list: string[]) => list.map((t) => pack(migrate(unpack(t))));
      [this.undoStack, this.redoStack] = [up(h.undo), up(h.redo)];
    } catch {
      return;
    }
  }

  private historyTimer = 0;
  private saveHistory(docText: string): Promise<boolean> {
    clearTimeout(this.historyTimer);
    // The newest steps first, up to a few MB (200 snapshots of a big model would be hundreds).
    const keep = (stack: string[]) => {
      const out: string[] = [];
      let left = HISTORY_BYTES / 2;
      for (let i = stack.length - 1; i >= 0 && left - stack[i].length >= 0; i--) {
        left -= stack[i].length;
        out.unshift(stack[i]);
      }
      return out;
    };
    const undo = keep(this.undoStack), redo = keep(this.redoStack);
    const refs = new Set<string>();
    for (const t of [...undo, ...redo]) for (const m of t.matchAll(/\\u0000sg-big:(\d+)/g)) refs.add(REF + m[1]);
    const big = [...refs].filter((id) => bigById.has(id)).map((id) => [id, bigById.get(id)!] as [string, string]);
    const h: SavedHistory = { head: hashText(docText), undo, redo, big };
    return idbSet("undo", JSON.stringify(h));
  }

  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get features(): readonly Feature[] {
    return this.doc.features;
  }

  find<T extends Feature = Feature>(id: string): T | undefined {
    return this.doc.features.find((f) => f.id === id) as T | undefined;
  }

  /** Unique id + "Extrude 03"-style name for a new feature. */
  newIdentity(type: FeatureType, label = LABELS[type]): { id: string; name: string } {
    // One past the highest number in use (a step deleted from the middle doesn't free its number for a duplicate).
    // Only "<label> <number>": "Freeform surface 01" isn't one of the "Freeform"s.
    const mine = this.doc.features.filter((f) => f.name.startsWith(label + " ") && /^\d+$/.test(f.name.slice(label.length + 1)));
    const n = Math.max(0, mine.length, ...mine.map((f) => Number(f.name.slice(label.length + 1)))) + 1;
    return { id: newId(type), name: `${label} ${String(n).padStart(2, "0")}` };
  }

  /** Expressions that couldn't be evaluated / sketches that can't be solved. */
  problems: string[] = [];
  private transientBase: string | null = null;

  /** Apply a mutation as one undoable step. */
  commit(mutate: (doc: ProjectDoc) => void): void {
    const before = this.transientBase ?? pack(this.doc);
    const next = unpack(pack(this.doc));
    mutate(next);
    // With a breakpoint: what's after it stays last, so a new step goes in at the breakpoint.
    if (next.features.some((f) => f.rolledBack)) {
      next.features = [...next.features.filter((f) => !f.rolledBack), ...next.features.filter((f) => f.rolledBack)];
      // (A breakpoint inside a History group: the new step is one of the group.)
      if (next.historyGroups?.length) next.historyGroups = groupsWithGaps(next.features.map((f) => f.id), next.historyGroups);
    }
    this.problems = resolveDoc(next);
    const wasLive = this.transientBase !== null;
    this.transientBase = null;
    if (pack(next) === before) {
      // No change overall - but after a drag that came back to where it began,
      // the document must still end up there (not at the drag's last frame).
      if (wasLive) {
        this.untouched = false;
        this.doc = next;
        this.listeners.forEach((fn) => fn());
      }
      return;
    }
    this.untouched = false;
    // The same box typed into again: still the step it began (its first undo state stays).
    const joins = mergeKey !== null && mergeKey === this.lastMerge && this.undoStack.length > 0;
    if (!joins) this.undoStack.push(before);
    this.lastMerge = mergeKey;
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.redoStack = [];
    this.doc = next;
    this.changed();
  }

  /** The merge key of the last commit (see mergingCommits). */
  private lastMerge: object | null = null;

  /**
   * Live edits during a drag: update the document and notify, but leave undo
   * alone; the next `commit` records everything since the drag began as one step.
   */
  transient(mutate: (doc: ProjectDoc) => void): void {
    this.transientBase ??= pack(this.doc);
    const next = unpack(pack(this.doc));
    mutate(next);
    this.untouched = false;
    this.doc = next;
    this.listeners.forEach((fn) => fn());
  }

  /**
   * What the engine worked out for the project as it is (a sketch's curves
   * where the edges they follow are now): taken in as it stands - not a step
   * to undo, and nothing for the engine to do again.
   */
  adopt(mutate: (doc: ProjectDoc) => void): void {
    const next = unpack(pack(this.doc));
    mutate(next);
    this.doc = next;
    this.changed(false);
  }

  add(feature: Feature): void {
    // (A step that is there already - by its id - is that step changed, never a second one of it.)
    this.commit((d) => {
      const at = d.features.findIndex((f) => f.id === feature.id);
      if (at >= 0) d.features[at] = feature;
      else d.features.push(feature);
    });
  }

  update(id: string, patch: Partial<Feature>): void {
    this.commit((d) => {
      const i = d.features.findIndex((f) => f.id === id);
      if (i >= 0) d.features[i] = { ...d.features[i], ...patch } as Feature;
    });
  }

  remove(id: string): void {
    this.commit((d) => {
      const gone = d.features.find((f) => f.id === id);
      d.features = d.features.filter((f) => f.id !== id);
      // Its sketches, now used by nothing, come back into view to be used again
      // (they were hidden once used: deleting a cut left its sketch invisible).
      const used = (f: Feature) => sketchesOf(f);
      const still = new Set(d.features.flatMap(used));
      const free = gone ? used(gone).filter((s) => !still.has(s)) : [];
      if (free.length) d.hidden = d.hidden.filter((h) => !free.includes(h));
      // What was said of the bodies it made - names, colours, see-through, materials, hidden, folders - goes with
      // them (a body's id is its step's, or holds it: "split:2", "pattern:body:0"; ids are never given again). They
      // stayed in the project for good, a line more in the file for each body ever deleted this way.
      const its = (k: string) => k.split(":").includes(id);
      const drop = <T>(r: Record<string, T> | undefined) => (r && Object.keys(r).some(its) ? Object.fromEntries(Object.entries(r).filter(([k]) => !its(k))) : r);
      d.names = drop(d.names)!;
      d.colors = drop(d.colors);
      d.opacity = drop(d.opacity);
      d.materials = drop(d.materials);
      if (d.hidden.some(its)) d.hidden = d.hidden.filter((h) => !its(h));
      if (d.folders?.some((f) => f.items.some(its))) d.folders = d.folders.map((f) => ({ ...f, items: f.items.filter((x) => !its(x)) }));
    });
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** A live edit under way when undo or redo comes: dropped, the document as it was before it (its start must not
   * stay the state before the undo - its commit would put the undone step back). */
  private dropLive(): void {
    if (this.transientBase === null) return;
    this.doc = unpack(this.transientBase);
    this.transientBase = null;
  }

  /** A live edit called off (a drag broken off): the document as it was before it began, no step to undo. */
  cancelLive(): void {
    if (this.transientBase === null) return;
    this.dropLive();
    this.problems = resolveDoc(this.doc);
    this.listeners.forEach((fn) => fn());
  }

  undo(): void {
    if (!this.undoStack.length) return;
    this.dropLive();
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.untouched = false;
    this.lastMerge = null;
    this.redoStack.push(pack(this.doc));
    this.doc = unpack(prev);
    // (The warnings are the state's own: gone with their cause undone.)
    this.problems = resolveDoc(this.doc);
    this.changed();
  }

  redo(): void {
    if (!this.redoStack.length) return;
    this.dropLive();
    const next = this.redoStack.pop();
    if (!next) return;
    this.untouched = false;
    this.lastMerge = null;
    this.undoStack.push(pack(this.doc));
    this.doc = unpack(next);
    this.problems = resolveDoc(this.doc);
    this.changed();
  }

  /**
   * Switch to another project (from the library, a file, or a new one): its
   * own document, with no undo history - undo never reaches into another project.
   */
  openDoc(doc: ProjectDoc): void {
    this.doc = migrate(structuredClone(doc));
    this.problems = resolveDoc(this.doc);
    this.transientBase = null;
    this.undoStack = [];
    this.redoStack = [];
    // The big values the last project's undo steps held (its imports, its images): nothing refers to them now. They
    // stayed in memory until the page was reloaded, megabytes more for each project opened.
    bigById.clear();
    idOfBig.clear();
    this.lastMerge = null;
    this.untouched = true;
    this.changed();
  }

  /** Called with the project's text each time it is autosaved (the library keeps its copy). */
  onSaved: ((text: string) => void) | null = null;

  /** Replace the whole document (open file / new project). Undoable. */
  replace(doc: ProjectDoc): void {
    this.commit((d) => {
      // Drop every key first: anything the new document doesn't have (folders,
      // colours, custom names…) must not linger from the old one.
      for (const k of Object.keys(d)) delete (d as unknown as Record<string, unknown>)[k];
      Object.assign(d, structuredClone(doc));
    });
  }

  /** Save the project now (before the page reloads). */
  async flush(): Promise<void> {
    if (!this.loaded) return;
    clearTimeout(this.saveTimer);
    const v = this.edits;
    const text = JSON.stringify(this.doc);
    if (await this.writeAutosave(text)) this.wrote(v);
    this.onSaved?.(text);
    await this.saveHistory(text);
  }

  /** The autosave, with which project it is of (in the same write: the two never disagree). */
  private writeAutosave(text: string): Promise<boolean> {
    const id = this.projectId;
    if (!id) return idbSet("autosave", text);
    const of: AutosaveOf = { id, head: hashText(text), at: Date.now() };
    return idbSetAll([["autosave", text], [AUTOSAVE_OF, JSON.stringify(of)]]);
  }

  /** Every change made is written to this device (false from a change until its save is done). */
  saved = true;
  private edits = 0;
  private savedListeners = new Set<Listener>();
  onSavedState(fn: Listener): void {
    this.savedListeners.add(fn);
  }
  private setSaved(on: boolean): void {
    if (this.saved === on) return;
    this.saved = on;
    this.savedListeners.forEach((fn) => fn());
  }
  /** A save of the state after change `v` is written: saved, unless more came since. */
  private wrote(v: number): void {
    if (v === this.edits) this.setSaved(true);
  }

  private changed(tell = true): void {
    this.edits++;
    this.setSaved(false);
    if (tell) this.listeners.forEach((fn) => fn());
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      const v = this.edits;
      const text = JSON.stringify(this.doc);
      // (A write that failed is tried again: left, the name's mark said "Saving…" from then on.)
      const write = (tries: number): void =>
        void this.writeAutosave(text).then(
          (ok) => (ok ? this.wrote(v) : tries > 0 && v === this.edits && window.setTimeout(() => write(tries - 1), 2000)),
          () => tries > 0 && v === this.edits && window.setTimeout(() => write(tries - 1), 2000),
        );
      write(3);
      this.onSaved?.(text);
      // The undo steps less eagerly: they're bigger, and only matter after a reload.
      clearTimeout(this.historyTimer);
      this.historyTimer = window.setTimeout(() => void this.saveHistory(text), 1200);
    }, 400);
  }
}

/** Undo history as saved: the stacks, the big values they refer to, and the project they lead up to. */
interface SavedHistory {
  head: string;
  undo: string[];
  redo: string[];
  big: [string, string][];
}
const HISTORY_BYTES = 8_000_000;

/**
 * Written beside the autosave, in the same write: which library project it is of, its fingerprint, and when. An
 * app from before this does not write it: the fingerprint then does not match the autosave, and the autosave is
 * taken as the open project's, as it always was.
 */
const AUTOSAVE_OF = "autosave-of";
interface AutosaveOf {
  id: string;
  head: string;
  at: number;
}

/** What is stored at the start: the autosave, what says whose it is, the library's open project and its projects. */
export interface StartState {
  saved: string | null;
  of: string | null;
  current: string | null;
  entries: readonly { id: string; modified: number }[];
}
/**
 * What opens at the start: the autosave, the open project's library copy, or nothing (an empty project); under
 * which project id (null: none known, a new one is given). `keep`: the autosave is another project's newer work,
 * to go into that project's own library copy.
 */
export interface StartPlan {
  from: "autosave" | "library" | "none";
  id: string | null;
  keep: string | null;
}

export function startPlan(s: StartState): StartPlan {
  const has = (id: string | null) => !!id && s.entries.some((e) => e.id === id);
  // (No autosave: the open project as the library has it. It was an empty project, then saved over that copy.)
  if (!s.saved) return { from: has(s.current) ? "library" : "none", id: s.current, keep: null };
  let of: AutosaveOf | null = null;
  try {
    const o = JSON.parse(s.of ?? "null") as AutosaveOf | null;
    if (o && typeof o.id === "string" && o.head === hashText(s.saved)) of = o;
  } catch {
    // (Unreadable: as if there were none.)
  }
  // Not said whose (an older app wrote it), or the open project's own: it is the open project's newest state.
  if (!of || !s.current || of.id === s.current) return { from: "autosave", id: s.current ?? of?.id ?? null, keep: null };
  // Another project's: the open one opens from its library copy, and the autosave goes to its own project, unless
  // that project's copy was kept after it (it was, when the project was left: the autosave may be a step behind).
  const own = s.entries.find((e) => e.id === of.id);
  return { from: has(s.current) ? "library" : "none", id: s.current, keep: !own || own.modified < of.at ? of.id : null };
}

/**
 * An autosave that cannot be read: into the library as a project of its own, as it is (to open after an update, or
 * to download), unless its project's copy there is the same text. That copy is never written over.
 */
async function keepAside(text: string, id: string | null): Promise<void> {
  if (id && (await projectText(id)) === text) return;
  let name = "Project that could not be opened";
  try {
    const n = JSON.parse(text).name;
    if (typeof n === "string" && n) name = n;
  } catch {
    // (Its name is not readable either.)
  }
  await keepProject(newProjectId(), name, text);
}

/** A short fingerprint of a saved project (FNV-1a, plus the length). */
function hashText(t: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193);
  return `${t.length}:${(h >>> 0).toString(36)}`;
}

/** The sketches a step makes something from (its profiles). */
function sketchesOf(f: Feature): string[] {
  if (f.type === "generate") return [f.sketch];
  const srcs = f.type === "extrude" || f.type === "revolve" || f.type === "sweep" ? [f.source] : f.type === "loft" ? f.sections : [];
  return srcs.flatMap((s) => (s.kind === "profile" ? [s.sketch] : []));
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Bodies given new ids (Merge history: a pattern's copy or a split piece becomes a step of its own): what is said
 * of each - its name, colour, see-through, material, hidden, folder - goes to its new id, and so do the joints that
 * hold it, the body standing still, the drawings it is on and the measurements pinned to it. (Those last four kept
 * the old ids: a merged planet gear's hinge held nothing.)
 */
export function renameBodies(d: ProjectDoc, renamed: ReadonlyMap<string, string>): void {
  const re = (id: string) => renamed.get(id) ?? id;
  const reKeys = <T>(r: Record<string, T> | undefined) => (r ? Object.fromEntries(Object.entries(r).map(([k, x]) => [re(k), x])) : r);
  d.names = reKeys(d.names)!;
  d.colors = reKeys(d.colors);
  d.opacity = reKeys(d.opacity);
  d.materials = reKeys(d.materials);
  d.hidden = d.hidden.map(re);
  d.folders = d.folders?.map((f) => ({ ...f, items: f.items.map(re) }));
  if (!renamed.size) return;
  const face = <T extends { body: string } | undefined>(r: T): T => (r ? { ...r, body: re(r.body) } : r);
  d.joints = d.joints?.map((j) => ({ ...j, a: re(j.a), b: re(j.b), refA: face(j.refA), refB: face(j.refB) }));
  if (d.ground) d.ground = re(d.ground);
  const drawn = <T extends { bodies?: string[] }>(o: T): T => (o.bodies ? { ...o, bodies: o.bodies.map(re) } : o);
  d.drawings = d.drawings?.map(drawn);
  if (d.drawing) d.drawing = drawn(d.drawing);
  d.pins = d.pins?.map((p) => (p.of ? { ...p, of: p.of.map(face) } : p));
}

export function parseProject(text: string): ProjectDoc {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // (Not the parser's "Expected ',' or '}' at position 47".)
    throw new Error("The file is damaged - cut short, or not a project file");
  }
  return migrate(raw);
}

// ------------------------------------------------------------------ migration

/** Bring any saved project up to the current format. */
/**
 * A project file can come from anyone: what the app later puts on the page as a colour is kept to what a colour
 * is ("#rrggbb"), and what it uses as a number is a number. Anything else is dropped (the body is the default grey).
 */
function cleanLooks(doc: ProjectDoc): void {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
  // (As #rrggbb, what everything reads them as: "#f80" and "#ff880080" went into a GLB as null and a 3MF as
  // "#F80FF". How see-through a body is, is its opacity.)
  const six = (c: string) => (c.length === 4 ? `#${[...c.slice(1)].map((x) => x + x).join("")}` : c.slice(0, 7));
  const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  if (doc.colors !== undefined) doc.colors = record(doc.colors) ? Object.fromEntries(Object.entries(doc.colors).filter((e): e is [string, string] => typeof e[1] === "string" && hex.test(e[1])).map(([k, c]) => [k, six(c)])) : undefined;
  if (doc.opacity !== undefined) doc.opacity = record(doc.opacity) ? Object.fromEntries(Object.entries(doc.opacity).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]))) : undefined;
  if (Array.isArray(doc.customMaterials)) for (const m of doc.customMaterials) m.color = typeof m.color === "string" && hex.test(m.color) ? six(m.color) : "#9aa3ad";
}

export function migrate(raw: unknown): ProjectDoc {
  const out = migrate0(raw);
  // A list or a table the file has as null or as something else (a file written by a script or by hand): empty, as in
  // a new project. (Kept, the app failed on it later: a change of unit with "variables": null, an insert into a
  // project with "hidden": null.)
  const fresh = emptyDoc() as unknown as Record<string, unknown>;
  const mine = out as unknown as Record<string, unknown>;
  for (const k of ["variables", "views", "hidden", "pins"]) if (!Array.isArray(mine[k])) mine[k] = fresh[k];
  if (!mine.names || typeof mine.names !== "object" || Array.isArray(mine.names)) mine.names = fresh.names;
  if (typeof mine.name !== "string") mine.name = fresh.name;
  cleanLooks(out);
  // One step, once: a step saved several times over (a tool's Done run again after it had closed put the same step
  // in again) is kept where it first stands - the others built nothing and only crowded History.
  const seen = new Set<string>();
  out.features = out.features.filter((f) => !seen.has(f.id) && !!seen.add(f.id));
  // 3D Sketch draws lines between points, the body left as it is: steps that split a body's faces along its lines, and
  // Raise / Sink's, from projects saved while they were tried, are taken out. (A sketch's own list of what was done in
  // it said Body draw for 3D Sketch then.)
  out.features = out.features.filter((f) => !["bodyDraw", "raise"].includes((f as { type: string }).type));
  for (const f of out.features) if (f.type === "sketch" && Array.isArray(f.log)) for (const e of f.log) if (e?.op === "Body draw") e.op = "3D Sketch";
  // A sketch's plane written with directions not one long (a file made by hand or by a script): made so. (Its normal
  // [0, 0, 2] - or [1, 1, 0] for a plane at 45 degrees - stretched the sketch and made every extrude of it that many
  // times longer than its distance.)
  const unit = (v: unknown) => {
    const l = Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number") ? Math.hypot(...(v as number[])) : 0;
    return l > 0 && Math.abs(l - 1) > 1e-9 ? (v as number[]).map((x) => x / l) : v;
  };
  for (const f of out.features) {
    if (f.type !== "sketch" || !f.plane || typeof f.plane !== "object") continue;
    const [xDir, normal] = [unit(f.plane.xDir), unit(f.plane.normal)];
    if (xDir !== f.plane.xDir || normal !== f.plane.normal) f.plane = { ...f.plane, xDir, normal } as typeof f.plane;
  }
  return out;
}

function migrate0(raw: unknown): ProjectDoc {
  const doc = raw as ProjectDoc & { version: number };
  // "tessel" is the format name of files saved before the rename.
  if (!doc || (doc.format !== "super" && (doc.format as string) !== "tessel") || !Array.isArray(doc.features)) throw new Error("Not a superGeometry.app project file");
  if (doc.version === 2) return { ...emptyDoc(), ...doc, format: "super" };
  // A newer app saved it: read as an old one, it would come out mangled.
  if (doc.version > 2) throw new Error("This project was saved by a newer version of the app - reload the page to update");

  // v1: rect {a, b}; extrude profiles referenced entity ids.
  const sketches = new Map<string, SketchEntity[]>();
  for (const f of doc.features as unknown as Array<Record<string, any>>) {
    if (f.type === "sketch") {
      f.entities = f.entities.map((e: any) => {
        if (e.kind === "rect" && e.a) {
          return { id: e.id, kind: "rect", center: [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2], w: Math.abs(e.b[0] - e.a[0]), h: Math.abs(e.b[1] - e.a[1]), rotation: 0 };
        }
        return e;
      });
      sketches.set(f.id, f.entities);
    }
    if (f.type === "extrude" && f.source?.kind === "profile" && f.source.entities) {
      const entities = sketches.get(f.source.sketch) ?? [];
      f.source = { kind: "profile", sketch: f.source.sketch, regions: regionsForEntities(entities, f.source.entities) };
    }
  }
  return { ...emptyDoc(), ...doc, format: "super", version: 2 } as ProjectDoc;
}

/** v1 profiles were "entity minus what's inside it": pick the regions that matches. */
function regionsForEntities(entities: SketchEntity[], ids: string[]) {
  const arr = arrangement(entities);
  const outline = (e: SketchEntity) => entityPolylines(e).flat();
  const areaOf = (pts: [number, number][]) => {
    let a = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
    return Math.abs(a / 2);
  };
  return arr.regions
    .filter((r) => {
      // (A point inside the region, not its centroid: a plate's centroid is in its middle hole, a U's between its arms,
      // and such a shape was given to the wrong curve - an old project's extrude came in with nothing to build.)
      const at = pointInRegion(r);
      const owners = entities.filter((e) => pointInPoly(at, outline(e)));
      if (!owners.length) return false;
      const smallest = owners.reduce((a, b) => (areaOf(outline(a)) < areaOf(outline(b)) ? a : b));
      return ids.includes(smallest.id);
    })
    .map(regionRef);
}

// ---------------------------------------------------------------- IndexedDB

function db(name = DB_NAME): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbGet(key: string, dbName = DB_NAME): Promise<string | null> {
  const d = await db(dbName);
  if (!d) return null;
  return new Promise((resolve) => {
    const req = d.transaction("kv").objectStore("kv").get(key);
    req.onsuccess = () => resolve((req.result as string) ?? null);
    req.onerror = () => resolve(null);
  });
}

/** False: not written (the device's storage full, most often - the browser refuses the write). */
export function idbSet(key: string, value: string): Promise<boolean> {
  return idbSetAll([[key, value]]);
}

/** Several keys in one write: all of them are written, or none. */
export async function idbSetAll(pairs: [string, string][]): Promise<boolean> {
  const d = await db();
  if (!d) return true;
  return new Promise<boolean>((resolve) => {
    try {
      const t = d.transaction("kv", "readwrite");
      for (const [key, value] of pairs) t.objectStore("kv").put(value, key);
      // (A refused write was taken as done: the project was marked saved, and its newest work lost at the next start.)
      t.oncomplete = () => resolve(true);
      t.onerror = t.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/**
 * A key read, changed and written back in one write: another tab's write cannot come between the reading and the
 * writing. `change` is given what is there (null: nothing). False: not written.
 */
export async function idbUpdate(key: string, change: (was: string | null) => string): Promise<boolean> {
  const d = await db();
  if (!d) return true;
  return new Promise<boolean>((resolve) => {
    try {
      const t = d.transaction("kv", "readwrite");
      const s = t.objectStore("kv");
      const req = s.get(key);
      req.onsuccess = () => {
        try {
          s.put(change((req.result as string) ?? null), key);
        } catch {
          t.abort();
        }
      };
      t.oncomplete = () => resolve(true);
      t.onerror = t.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbDel(key: string): Promise<void> {
  const d = await db();
  if (!d) return;
  await new Promise<void>((resolve) => {
    const t = d.transaction("kv", "readwrite");
    t.objectStore("kv").delete(key);
    t.oncomplete = t.onerror = t.onabort = () => resolve();
  });
}

function legacyAutosave(): string | null {
  try {
    return localStorage.getItem(LEGACY_KEY);
  } catch {
    return null;
  }
}
