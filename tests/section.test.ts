// Run: npx tsx tests/section.test.ts - Section View's cut: where it is, which way it faces, what its buttons keep.
import { sectionPlane, SectionTool, turnSection, type SectionState } from "../src/tools/section";

let failed = 0;
function check(what: string, ok: boolean, got?: unknown): void {
  if (!ok) failed++;
  console.log(ok ? "ok  " : "FAIL", what, got === undefined ? "" : JSON.stringify(got));
}
const near = (a: number[], b: number[]) => a.every((x, i) => Math.abs(x - b[i]) < 1e-9);

// The cut's plane: the offset along the plane's normal, the flip turning only the side that is cut away.
const base: SectionState = { plane: { origin: [0, 0, 5], normal: [0, 0, 1], xDir: [1, 0, 0] }, offset: 3, flipped: false };
check("offset moves the cut along the normal", near(sectionPlane(base).origin, [0, 0, 8]));
const fl = sectionPlane({ ...base, flipped: true });
check("a flipped cut stays where it is", near(fl.origin, [0, 0, 8]) && near(fl.normal, [0, 0, -1]), fl);
// Turned about the cut's own place: that place stays.
const t = turnSection(base, "x", Math.PI / 2);
check("a turned cut stays through the same point", near(sectionPlane(t).origin, [0, 0, 8]), sectionPlane(t).origin);
check("turned a quarter about x", near(t.plane.normal, [0, -1, 0]), t.plane.normal);

// The tool, with a stand-in for the screen: the panel's buttons act on the cut as it is now.
type Item = { label: string; onInput?: (v: number) => void; onClick?: () => void };
let panel: { items: Item[] } | null = null;
const host = {
  section: base as SectionState | null,
  setSection(s: SectionState | null) {
    host.section = s;
  },
  setTool() {},
  bottomTools: () => [],
  store: { newIdentity: () => ({ id: "p1", name: "Plane" }), add() {} },
  ui: {
    setTools() {},
    setBottom() {},
    setHint() {},
    setLabel() {},
    toast() {},
    updatePanelValues() {},
    showPanel(p: { items: Item[] } | null) {
      panel = p;
    },
  },
  view: { setOriginPlanesVisible() {}, cam: { lookAlong() {} }, fitAll() {} },
};
const tool = new SectionTool(host as never);
const fake = { set() {}, dispose() {}, setHot() {}, hit: () => false, grabPoint: () => null };
Object.assign(tool, { handle: fake, turns: { x: fake, y: fake } });
tool.enter();
const item = (label: string) => panel!.items.find((i) => i.label === label)!;
// An offset typed (or the arrow dragged), then Flip: the cut stays at the new place (it went back to the old one).
item("Offset").onInput!(12);
item("Flip").onClick!();
check("Flip after a new offset keeps the offset", host.section!.offset === 12 && host.section!.flipped, host.section);
item("Offset").onInput!(-4);
item("Flip").onClick!();
check("Flip again keeps the next offset too", host.section!.offset === -4 && !host.section!.flipped, host.section);
// The arrow's drag broken off by a second finger (or the system taking the touch): the cut goes back to where it was.
{
  const tl: any = tool;
  tl.dragging = { from: { x: 0, y: 0 }, o0: -4 };
  item("Offset").onInput!(9);
  if (tl.breakOff) tl.breakOff();
  else tl.up();
  check("an arrow drag broken off: the cut back at -4", host.section!.offset === -4 && !tl.dragging, host.section!.offset);
  const s0 = host.section!;
  tl.turning = { about: "x", from: { x: 0, y: 0 }, s0, per: [1, 0] };
  host.setSection(turnSection(s0, "x", 0.5));
  if (tl.breakOff) tl.breakOff();
  else tl.up();
  check("a turn broken off: the cut faces the way it did", host.section === s0 && !tl.turning, host.section);
}

// A body shown moved (an assembly's pose) and cut: its cap and its outline are where it is shown. A 20 mm cube about
// the origin, shown 100 mm along y, cut at x = 5: the outline is the square x = 5, y 90..110 (it was at y -10..10, in
// the air where the cube was modelled, and the cap there left the cut face hollow).
{
  const stub: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : stub), apply: () => stub, construct: () => stub, set: () => true });
  for (const k of ["document", "window", "localStorage", "navigator", "matchMedia", "requestAnimationFrame", "HTMLElement", "getComputedStyle", "self", "location"]) if (!(k in globalThis)) (globalThis as any)[k] = stub;
  const { Box3, BoxGeometry, BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, Plane, Vector3 } = await import("three");
  const { Viewport } = await import("../src/view/viewport");
  const pos = new BoxGeometry(20, 20, 20).toNonIndexed().getAttribute("position").array as Float32Array;
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setIndex([...Array(pos.length / 3).keys()]);
  g.computeBoundingSphere();
  const body = { data: { id: "b1" }, mesh: new Mesh(g), cap: new Mesh(), capStencil: [new Mesh(g)], outline: null as any, edges: new Mesh(), hidden: new Mesh() };
  const v: any = Object.create(Viewport.prototype);
  Object.assign(v, { bodies: new Map([["b1", body]]), capGroup: new Group(), hiddenIds: new Set(), outlineMat: {}, poses: null, dirty: false, requestRender() {} });
  v.clip = new Plane().setFromNormalAndCoplanarPoint(new Vector3(-1, 0, 0), new Vector3(5, 0, 0));
  v.setPoses(new Map([["b1", new Matrix4().makeTranslation(0, 100, 0).toArray()]]));
  const box = () => (body.outline ? (body.outline.updateMatrixWorld(true), new Box3().expandByObject(body.outline)) : new Box3());
  const b = box();
  check("a moved body's cut outline is where it is shown", near(b.min.toArray(), [5, 90, -10]) && near(b.max.toArray(), [5, 110, 10]), [b.min.toArray(), b.max.toArray()]);
  check("its cap is there too", near(body.cap.position.toArray(), [5, 100, 0]), body.cap.position.toArray());
  v.setPoses(null);
  const h = box();
  check("back where it was modelled, so is its outline", near(h.min.toArray(), [5, -10, -10]) && near(h.max.toArray(), [5, 10, 10]), [h.min.toArray(), h.max.toArray()]);

  // In AR or a headset the page's scene is carried into the room: turned y up, made metres, set on the floor in
  // front of you. A cut that keeps z up to 10 mm keeps the same part of the model there (it stayed at the page's
  // millimetres in the room, the model shown whole or not at all), and is back as it was after.
  const { Scene } = await import("three");
  const room = new Scene();
  const holder = new Group();
  const page = new Scene();
  room.add(holder);
  const x: any = Object.create(Viewport.prototype);
  Object.assign(x, { frameHooks: [], scene: page, grid: { mesh: new Group() }, axesGroup: new Group(), imageGroup: new Group(), constructionGroup: new Group(), sketchGroup: new Group(), highlightGroup: new Group(), overlay: new Group(), dirty: false });
  x.clip = new Plane().setFromNormalAndCoplanarPoint(new Vector3(0, 0, -1), new Vector3(0, 0, 10));
  const home = x.clip.clone();
  x.xrMode(true);
  holder.add(page);
  page.rotation.set(-Math.PI / 2, 0, 0);
  holder.scale.setScalar(0.001);
  holder.position.set(0.3, 0.8, -0.6);
  holder.rotation.set(0, 0.7, 0);
  x.xrFrame();
  // (As the renderer has the room when it draws it.)
  room.updateMatrixWorld(true);
  const inRoom = (p: number[]) => new Vector3(...p).applyMatrix4(page.matrixWorld);
  const kept = [[0, 0, 5], [40, -30, 9], [-12, 7, 0]].every((p) => x.clip.distanceToPoint(inRoom(p)) > 0);
  const cut = [[0, 0, 15], [40, -30, 11], [-12, 7, 60]].every((p) => x.clip.distanceToPoint(inRoom(p)) < 0);
  check("in AR the cut keeps below 10 mm of the model and cuts away above it", kept && cut, x.clip);
  page.removeFromParent();
  page.rotation.set(0, 0, 0);
  page.updateMatrixWorld(true);
  x.xrMode(false);
  check("…and back on the page the cut is where it was", x.clip.normal.equals(home.normal) && Math.abs(x.clip.constant - home.constant) < 1e-12, x.clip);
}

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
