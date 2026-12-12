// Run: npx tsx tests/assemblytool.test.ts
// Assemblies in the app: the tool itself on a stand-in app, its store committing at once and the tool shown the
// project again after each change, as the app does. What the pose is after a joint is changed, undone or redone.
import { register } from "node:module";
import type { Joint } from "../src/assembly/joints";

// (The tool reaches the sketch's fonts and the page as it loads: stand-ins are enough here.)
register(
  "data:text/javascript," +
    encodeURIComponent(`export async function resolve(s, c, n) {
  if (s === "opentype.js") return { url: "data:text/javascript,export const parse = () => null; export default {}", shortCircuit: true };
  return n(s, c);
}
export async function load(url, ctx, next) {
  if (/\\.(woff2?|ttf|otf|css|png|svg)($|[?])/.test(url)) return { format: "module", source: "export default ''", shortCircuit: true };
  return next(url, ctx);
}`),
);
const any: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : any), apply: () => any, construct: () => any, set: () => true });
for (const k of ["document", "window", "localStorage", "navigator", "matchMedia", "requestAnimationFrame", "HTMLElement", "getComputedStyle", "self", "location"]) if (!(k in globalThis)) (globalThis as any)[k] = any;
const { AssemblyTool } = await import("../src/assembly/assemblyTool");

let failed = 0;
const check = (name: string, ok: boolean, info: unknown = "") => {
  if (!ok) failed++;
  console.log(ok ? "ok  " : "FAIL", name, info);
};

/** A stand-in app with two bodies and the joints given; Undo puts the project back a step. */
function appWith(joints: Joint[]) {
  const doc: any = { features: [], joints };
  const undo: string[] = [];
  let tool: any = null;
  let shown: Map<string, number[]> | null = null;
  const hints: (string | null)[] = [];
  let panel: any = null;
  const body = (id: string) => ({ id, name: id, key: 1, positions: new Float32Array([0, 0, 0, 10, 10, 10]), normals: new Float32Array(6), indices: new Uint32Array([]), faces: [], faceGroups: [] });
  const bodies = [body("base"), body("door")];
  const app: any = {
    view: { body: (id: string) => bodies.find((b) => b.id === id), bodyList: bodies, isHidden: () => false, setPoses: (p: any) => (shown = p), overlay: { add() {}, remove() {} }, requestRender() {},
      // (Seen from above, down Z: a pointer at x, y is over the point x, y. The door's face is under it, at 10, 0.)
      facesAt: () => [{ kind: "face", body: "door", face: 0, point: [10, 0, 0] }],
      pointerRay: (x: number, y: number) => ({ o: [x, y, 100], d: [0, 0, -1] }) },
    store: {
      doc,
      commit(f: (d: any) => void) {
        undo.push(JSON.stringify(doc));
        f(doc);
        tool?.refresh();
      },
      undo() {
        const was = JSON.parse(undo.pop()!);
        for (const k of Object.keys(doc)) delete doc[k];
        Object.assign(doc, was);
        tool?.refresh();
      },
    },
    ui: new Proxy({}, { get: (_t, k) => (k === "setHint" ? (h: string | null) => hints.push(h) : k === "showPanel" ? (p: any) => (panel = p) : any) }),
    setSelection() {},
    setHover() {},
    setTool() {},
    bottomTools: () => [],
  };
  tool = new AssemblyTool(app);
  tool.enter();
  return { app, doc, tool, steps: () => undo.length, panel: () => panel, hint: () => hints[hints.length - 1], moved: (id: string) => (shown?.get(id) ?? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]).slice(12, 15) };
}

// ---- a joint made another kind starts at 0, its old value not brought back
{
  const { doc, tool, moved } = appWith([{ id: "h", name: "Joint 1", type: "hinge", a: "base", b: "door", origin: [0, 0, 0], axis: [0, 0, 1], min: 0, max: 90 }]);
  tool.setValue(doc.joints[0], 90);
  tool.save();
  tool.setType(doc.joints[0], "slide");
  const at = moved("door");
  check("a hinge at 90 degrees made a slide: at 0, not slid 90 mm", !doc.pose && !tool.values.h && Math.hypot(...at) < 1e-9, { pose: doc.pose, at });
}

// ---- Explode slid, then another tool picked from the bar (not Exit Assemblies): kept
{
  const { doc, tool } = appWith([{ id: "h", name: "Joint 1", type: "hinge", a: "base", b: "door", origin: [0, 0, 0], axis: [0, 0, 1] }]);
  tool.exploded = 0.6;
  tool.exit();
  check("Explode slid to 60%, another tool picked: the project keeps it", doc.pose?.exploded === 0.6, doc.pose);
}

// ---- a joint that moves nothing says why
{
  const J = (id: string, type: Joint["type"]): Joint => ({ id, name: id, type, a: "base", b: "door", origin: [0, 0, 0], axis: [0, 0, 1] });
  const { tool, hint } = appWith([J("Joint 1", "hinge"), J("Joint 2", "slide")]);
  tool.open("Joint 2");
  check("a second joint between the same two parts: says the first holds them", /held together already through another joint: Joint 2 does not move them/.test(hint() ?? ""), hint());
  tool.open("Joint 1");
  check("... the first one: how to move it", /^Drag door/.test(hint() ?? ""), hint());
  const gone = appWith([{ ...J("Joint 1", "hinge"), b: "lid" }]);
  gone.tool.open("Joint 1");
  check("a joint whose part is gone: says so", /is gone/.test(gone.hint() ?? ""), gone.hint());
}

// ---- a joint deleted (its part turned, the pose kept): one undo step brings it back, turned as it was
{
  const { app, doc, tool, steps, panel } = appWith([{ id: "h", name: "Joint 1", type: "hinge", a: "base", b: "door", origin: [0, 0, 0], axis: [0, 0, 1], min: 0, max: 90 }]);
  tool.setValue(doc.joints[0], 45);
  tool.save();
  tool.open("h");
  const n = steps();
  panel().actions.find((a: any) => a.id === "delete").run();
  const made = steps() - n;
  const gone = !doc.joints && !doc.pose;
  app.store.undo();
  check("a turned joint deleted: one undo step, and Undo brings the joint back at 45", made === 1 && gone && doc.joints?.length === 1 && doc.pose?.values?.h === 45, { made, joints: doc.joints, pose: doc.pose });
}

// ---- Escape in the middle of a drag: the part goes back to where the drag began, Assemblies stays open
{
  const { app, doc, tool } = appWith([{ id: "h", name: "Joint 1", type: "hinge", a: "base", b: "door", origin: [0, 0, 0], axis: [0, 0, 1], min: 0, max: 90 }]);
  tool.setValue(doc.joints[0], 30);
  tool.save();
  let left = false;
  app.setTool = () => (left = true);
  const P = (x: number, y: number) => ({ x, y, type: "mouse" });
  const took = tool.dragStart(P(10, 0));
  tool.drag(P(0, 10));
  const mid = tool.values.h;
  tool.key({ key: "Escape" });
  tool.drag(P(-10, 0));
  tool.up();
  check("Escape mid-drag: the hinge back at 30, kept so, the tool still open (it left with the half-dragged 90 kept)", took && mid === 90 && tool.values.h === 30 && doc.pose?.values?.h === 30 && !left, { mid, values: tool.values, pose: doc.pose, left });
}

console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
