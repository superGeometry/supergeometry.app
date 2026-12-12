// Run: npx tsx tests/savedviews.test.ts - the names saved views are given: never one a saved view has already.
import { newViewName } from "../src/doc/types";

let failed = 0;
const check = (name: string, ok: boolean, info = "") => {
  if (!ok) failed++;
  console.log(ok ? "ok  " : "FAIL", name, info);
};
const V = (...names: string[]) => names.map((name) => ({ name }));

check("the first view: View 1", newViewName([]) === "View 1", newViewName([]));
check("two saved: View 3", newViewName(V("View 1", "View 2")) === "View 3", newViewName(V("View 1", "View 2")));
// Views 1 and 2 saved, View 1 deleted: the next was "View 2" again, and deleting it deleted both.
check("View 1 deleted, View 2 left: the next is not View 2", newViewName(V("View 2")) === "View 3", newViewName(V("View 2")));
check("names of one's own in between: the first free number", newViewName(V("Front detail", "View 3", "View 4")) === "View 5", newViewName(V("Front detail", "View 3", "View 4")));

// A view saved and brought back: as it was saved, a view rotated 90 degrees too (it came back level).
const { CameraController } = await import("../src/view/camera");
const cam = (ortho: boolean) => {
  const c = new CameraController(1.5);
  c.animate = false;
  c.setOrtho(ortho);
  return c;
};
{
  const a = cam(false);
  a.lookAlong([0, -1, 0]);
  a.rollBy(Math.PI / 2);
  const b = cam(false);
  b.restore(a.savedView("Side"));
  check("a rotated view comes back rotated", Math.abs(b.roll - Math.PI / 2) < 1e-12 && Math.abs(b.elevation) < 1e-12, `${b.roll}`);
  // Saved from a view of the cube's (flat for now, in perspective): brought back flat, in perspective once turned.
  // It stayed flat when turned (until the model was next drawn).
  const f = cam(false);
  f.flatUntilTurned();
  f.lookAlong([0, 0, 1]);
  const v = f.savedView("Top");
  const g = cam(false);
  g.restore(v);
  const flat = g.ortho;
  g.orbit(20, 0);
  check("a flat view saved comes back flat, then in perspective once turned", flat && !g.ortho, `${flat} ${g.ortho}`);
  // Orthographic chosen in Settings: a view saved in perspective comes back orthographic, and stays so.
  const o = cam(true);
  o.restore(a.savedView("Side"));
  o.orbit(20, 0);
  check("orthographic chosen: a perspective view saved stays orthographic", o.ortho);
  // Saved before views kept their turn (no roll): level, as they were.
  const old = cam(false);
  old.restore({ name: "Old", target: [0, 0, 0], distance: 100, azimuth: 0, elevation: 0, ortho: false });
  check("a view saved before keeps coming back level", old.roll === 0 && !old.ortho);
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
