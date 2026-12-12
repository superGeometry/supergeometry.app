// Run: npx tsx tests/projectupgrade.test.ts
// Projects saved by the first version of the app (format 1: a rectangle by two corners, an extrude by the ids of the
// curves it used, meaning each curve's inside less what lies inside that) brought up to today's form:
// - A plate with a hole in its middle, a ring, a U: the shape's centroid is in the hole or outside it, and the shape
//   was given to the wrong curve - the plate's extrude came in with nothing to build, or the hole only.
import { parseProject } from "../src/doc/store";
import { arrangement, regionRef, resolveRegion } from "../src/sketch/regions";
import { check, done } from "./kit";

const old = (entities: unknown[], used: string[]) =>
  JSON.stringify({
    format: "tessel",
    version: 1,
    features: [
      { id: "s", name: "Sketch", type: "sketch", plane: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, entities },
      { id: "e", name: "Extrude", type: "extrude", source: { kind: "profile", sketch: "s", entities: used }, distance: 5, mode: "new" },
    ],
  });
/** The areas of the regions the upgraded extrude uses, smallest first. */
const used = (text: string) => {
  const d = parseProject(text);
  const sk = d.features.find((f) => f.id === "s") as { entities: never[] };
  const ex = d.features.find((f) => f.id === "e") as { source: { regions: never[] } };
  const arr = arrangement(sk.entities);
  return ex.source.regions.map((r) => Math.round(resolveRegion(arr, r)!.area * 10) / 10).sort((a, b) => a - b);
};
const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 0.5);

const plate = { id: "r", kind: "rect", a: [0, 0], b: [20, 20] };
const hole = { id: "c", kind: "circle", center: [10, 10], radius: 3 };
const p = used(old([plate, hole], ["r"]));
check("a plate with a hole in its middle: the plate less the hole", same(p, [371.7]), p);
const h = used(old([plate, hole], ["c"]));
check("...the hole's circle: the disc", same(h, [28.3]), h);
const both = used(old([plate, hole], ["r", "c"]));
check("...both: both", same(both, [28.3, 371.7]), both);
const ring = used(old([{ id: "b", kind: "circle", center: [0, 0], radius: 10 }, { id: "c", kind: "circle", center: [0, 0], radius: 5 }], ["b"]));
check("a ring of two circles, the big one used: the ring", same(ring, [235.5]), ring);
const u = used(old([{ id: "p", kind: "polyline", closed: true, points: [[0, 0], [30, 0], [30, 30], [20, 30], [20, 5], [10, 5], [10, 30], [0, 30]] }], ["p"]));
check("a U, its centroid between its arms: the U", same(u, [650]), u);
{
  // A step of a kind this app does not know (a newer app's, or a file made by hand): said so, not passed over.
  const { after, block } = await import("./kit");
  const d = parseProject(JSON.stringify({ format: "super", version: 2, name: "p", features: [...block("b", 10, 10, 10), { id: "x", name: "Zap 01", type: "zap" }] }));
  const { errors } = await after(d.features);
  check("a step of an unknown kind is named as one the app does not know", errors.some((e) => e.startsWith("x:") && /does not know \("zap"\)/.test(e)), errors);
  // Lists and tables written as null (a file made by a script): empty, and the project can be worked on.
  const { keepSizes } = await import("../src/doc/unitChange");
  const { insertProjectInto } = await import("../src/doc/insertProject");
  const n = parseProject(JSON.stringify({ format: "super", version: 2, name: null, features: block("b", 10, 10, 10), variables: null, views: null, hidden: null, pins: null, names: null }));
  let ok = "";
  try {
    keepSizes(n, "mm", "in");
    insertProjectInto(n, parseProject(JSON.stringify({ format: "super", version: 2, features: block("c", 5, 5, 5) })), "c.super", (t) => `${t}-n`);
    ok = "yes";
  } catch (e) {
    ok = (e as Error).message;
  }
  check("lists written as null open empty: its unit can be changed and a project inserted into it", ok === "yes" && n.variables.length === 0 && n.name === "Untitled" && n.hidden.length === 0, ok);
}
{
  // A file written by hand with a sketch plane's normal not one long ([0, 0, 2], or [1, 1, 0] for 45 degrees): the
  // plate of 60 x 40 extruded 6 came out 12 thick (the sketch stretched as well), as from a script it no longer does.
  const { after, volume } = await import("./kit");
  const vols: number[] = [];
  for (const plane of [{ origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 2] }, { origin: [0, 0, 0], xDir: [0, 0, 1], normal: [1, 1, 0] }, { origin: [0, 0, 0], xDir: [2, 0, 0], normal: [0, 0, 1] }]) {
    const d = parseProject(JSON.stringify({ format: "super", version: 2, name: "p", features: [
      { id: "s", name: "Sketch", type: "sketch", plane, entities: [{ id: "r", kind: "rect", center: [30, 20], w: 60, h: 40, rotation: 0 }] },
      { id: "e", name: "Extrude", type: "extrude", source: { kind: "profile", sketch: "s", regions: [] }, distance: 6, mode: "new" },
    ] }));
    const sk = d.features[0] as { entities: never[] };
    (d.features[1] as { source: { regions: unknown[] } }).source.regions = arrangement(sk.entities).regions.map(regionRef);
    const r = await after(d.features, "e");
    vols.push(Math.round(volume(r.body)));
  }
  check("a hand-written plane's normal or x direction not one long: the plate is 60 x 40 x 6 all the same", vols.every((v) => v === 14400), vols);
}
done();
