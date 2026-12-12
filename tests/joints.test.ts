// Run: npx tsx tests/joints.test.ts
// Assemblies: where bodies are when their joints move. A joint's value is how far it is from where the bodies were
// modelled; all at 0 is the model as built.
import type { Vec3 } from "../src/doc/types";
import { apply, driverOf, effective, faceOfRef, mergedRef, mirroredSince, newJointName, present, propose, solve, threadFor, tree, turnAxis, type Joint } from "../src/assembly/joints";

let failed = 0;
const check = (name: string, ok: boolean, info: unknown = "") => {
  if (!ok) failed++;
  console.log(ok ? "ok  " : "FAIL", name, info);
};
const near = (p: Vec3, q: Vec3, tol = 1e-9) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < tol;
const J = (id: string, type: Joint["type"], a: string, b: string, origin: Vec3, axis: Vec3, more: Partial<Joint> = {}): Joint => ({ id, name: id, type, a, b, origin, axis, ...more });

// ---- one joint of each kind
{
  const hinge = J("h", "hinge", "base", "door", [10, 0, 0], [0, 0, 1]);
  const at0 = solve([hinge], ["base", "door"], {});
  check("all at 0: every body where it was modelled", near(apply(at0.get("door")!, [20, 0, 5]), [20, 0, 5]) && near(apply(at0.get("base")!, [1, 2, 3]), [1, 2, 3]));
  const at90 = solve([hinge], ["base", "door"], { h: 90 });
  check("a hinge at 90: the door's point 10 out from the hinge line is 10 round it, its height kept", near(apply(at90.get("door")!, [20, 0, 5]), [10, 10, 5]), apply(at90.get("door")!, [20, 0, 5]));
  check("the base stays", near(apply(at90.get("base")!, [1, 2, 3]), [1, 2, 3]));

  const slide = J("s", "slide", "base", "drawer", [0, 0, 0], [0, 2, 0]);
  check("a slide at 25: 25 mm along its line, whatever the line's length", near(apply(solve([slide], ["base", "drawer"], { s: 25 }).get("drawer")!, [3, 4, 5]), [3, 29, 5]));

  const screw = J("n", "screw", "bolt", "nut", [0, 0, 0], [0, 0, 1], { pitch: 1.5 });
  const two = solve([screw], ["bolt", "nut"], { n: 720 }).get("nut")!;
  check("a screw of pitch 1.5, two turns: 3 mm along, the same way round", near(apply(two, [8, 0, 0]), [8, 0, 3], 1e-9), apply(two, [8, 0, 0]));
  const quarter = solve([screw], ["bolt", "nut"], { n: 90 }).get("nut")!;
  check("a quarter turn: a quarter round, 0.375 along", near(apply(quarter, [8, 0, 0]), [0, 8, 0.375], 1e-9));

  const fixed = J("f", "fixed", "base", "lid", [0, 0, 0], [0, 0, 1]);
  check("a fixed joint moves nothing, whatever its value", near(apply(solve([fixed], ["base", "lid"], { f: 50 }).get("lid")!, [1, 1, 1]), [1, 1, 1]));
}

// ---- limits, and which body stands still
{
  const h = J("h", "hinge", "base", "door", [0, 0, 0], [0, 0, 1], { min: 0, max: 90 });
  check("kept in its limits: 140 asked of 0 to 90 is 90, -20 is 0", effective([h], { h: 140 }).h === 90 && effective([h], { h: -20 }).h === 0);
  const flipped = solve([h], ["base", "door"], { h: 90 }, "door");
  check("the door grounded: the base turns the other way round the same line", near(apply(flipped.get("base")!, [10, 0, 0]), [0, -10, 0]) && near(apply(flipped.get("door")!, [10, 0, 0]), [10, 0, 0]));
  check("no ground named: the first body of the project stands", tree([h], ["door", "base"]).roots[0] === "door" && tree([h], ["base", "door"]).roots[0] === "base");
}

// ---- a chain: an arm on an arm
{
  const j1 = J("j1", "hinge", "base", "arm1", [0, 0, 0], [0, 0, 1]);
  const j2 = J("j2", "hinge", "arm1", "arm2", [10, 0, 0], [0, 0, 1]);
  const m = solve([j1, j2], ["base", "arm1", "arm2"], { j1: 90, j2: 90 });
  // arm2's tip at (20,0,0): round j2 by 90 -> (10,10,0); then with arm1 round the origin by 90 -> (-10,10,0).
  check("two hinges in a row: the second turns on the first, which carries it", near(apply(m.get("arm2")!, [20, 0, 0]), [-10, 10, 0]), apply(m.get("arm2")!, [20, 0, 0]));
  check("the joint between them goes with the first arm", near(apply(m.get("arm1")!, [10, 0, 0]), [0, 10, 0]));
  const none = solve([j1, j2], ["base", "arm1", "arm2", "loose"], { j1: 30 });
  check("a body no joint holds is not moved", !none.has("loose"));
}

// ---- a ring of bodies: its last joint is left out, nothing is torn
{
  const a = J("a", "hinge", "p", "q", [0, 0, 0], [0, 0, 1]);
  const b = J("b", "hinge", "q", "r", [10, 0, 0], [0, 0, 1]);
  const c = J("c", "hinge", "r", "p", [5, 5, 0], [0, 0, 1]);
  const t = tree([a, b, c], ["p", "q", "r"]);
  check("three bodies in a ring: each held once", t.up.size === 2 && t.roots.length === 1);
}

// ---- one joint following another (gears)
{
  const g1 = J("g1", "hinge", "frame", "gear1", [0, 0, 0], [0, 0, 1]);
  const g2 = J("g2", "hinge", "frame", "gear2", [30, 0, 0], [0, 0, 1], { drive: { joint: "g1", ratio: -0.5 } });
  const v = effective([g1, g2], { g1: 90, g2: 999 });
  check("a joint that follows another: its value is the other's times the ratio, its own ignored", v.g2 === -45, v);
  const m = solve([g1, g2], ["frame", "gear1", "gear2"], { g1: 90 });
  check("the second gear turns half as far the other way, round its own line", near(apply(m.get("gear2")!, [40, 0, 0]), [30 + 10 * Math.cos(-Math.PI / 4), 10 * Math.sin(-Math.PI / 4), 0]));
  const d = driverOf([g1, g2], "g2");
  check("dragging the second drives the first, by the ratio", d?.joint.id === "g1" && d.ratio === -0.5);
  const loop = [J("x", "hinge", "f", "a", [0, 0, 0], [0, 0, 1], { drive: { joint: "y", ratio: 2 } }), J("y", "hinge", "f", "b", [0, 0, 0], [0, 0, 1], { drive: { joint: "x", ratio: 2 } })];
  check("two joints set to follow each other: no endless loop", Number.isFinite(effective(loop, { x: 1, y: 1 }).x));
}

// ---- exploded
{
  const n = J("n", "screw", "bolt", "nut", [0, 0, 0], [0, 0, 1], { pitch: 1.5 });
  const w = J("w", "fixed", "bolt", "washer", [0, 0, 0], [0, 0, 1]);
  const ex = { factor: 1, centers: { bolt: [0, 0, 13] as Vec3, nut: [0, 0, 4] as Vec3, washer: [12, 0, 13] as Vec3 }, sizes: { bolt: 15, nut: 10, washer: 4 } };
  const m = solve([n, w], ["bolt", "nut", "washer"], {}, undefined, ex);
  check("exploded: the nut goes off the bolt along the thread's line, away from the bolt's middle", near(apply(m.get("nut")!, [0, 0, 4]), [0, 0, 4 - 25]), apply(m.get("nut")!, [0, 0, 4]));
  check("a fixed part goes off from middle to middle", near(apply(m.get("washer")!, [12, 0, 13]), [12 + 19, 0, 13]));
  check("what is grounded stays", near(apply(m.get("bolt")!, [0, 0, 13]), [0, 0, 13]));
  const half = solve([n, w], ["bolt", "nut", "washer"], {}, undefined, { ...ex, factor: 0.5 });
  check("half way: half as far", near(apply(half.get("nut")!, [0, 0, 4]), [0, 0, 4 - 12.5]));
}

// ---- what two picks make
{
  const z: Vec3 = [0, 0, 1];
  check("two round faces on one axis: a hinge", propose({ origin: [0, 0, 0], dir: z, round: true }, { origin: [0, 0, 30], dir: [0, 0, -1], round: true }).type === "hinge");
  check("... a screw of the thread's pitch when one of the bodies is threaded", JSON.stringify(propose({ origin: [0, 0, 0], dir: z, round: false }, { origin: [0, 0, 8], dir: z, round: false }, 1.5)) === JSON.stringify({ type: "screw", origin: [0, 0, 0], axis: z, pitch: 1.5 }));
  check("two flat faces side by side: a slide along the first's normal", propose({ origin: [0, 0, 0], dir: [0, 1, 0], round: false }, { origin: [40, 0, 0], dir: [0, -1, 0], round: false }).type === "slide");
  check("two round faces on different axes: fixed", propose({ origin: [0, 0, 0], dir: z, round: true }, { origin: [30, 0, 0], dir: z, round: true }).type === "fixed");
  check("faces that lean against each other: fixed", propose({ origin: [0, 0, 0], dir: z, round: false }, { origin: [0, 0, 5], dir: [0, 1, 0], round: false }).type === "fixed");
  check("a face that gives no line (a freeform one): fixed", propose(null, null).type === "fixed");
}

// ---- the line a face is turned round, from its points and normals
{
  // A thread's flank: a helicoid round the line through (3, -2, 0) along a slanted direction, its normal leaning 30 degrees.
  const dir: Vec3 = [0.36, 0.48, 0.8];
  const ex: Vec3 = [0.8, -0.6, 0];
  const ey: Vec3 = [dir[1] * ex[2] - dir[2] * ex[1], dir[2] * ex[0] - dir[0] * ex[2], dir[0] * ex[1] - dir[1] * ex[0]];
  const o: Vec3 = [3, -2, 0];
  const pts: Vec3[] = [];
  const nrm: Vec3[] = [];
  for (let i = 0; i < 60; i++) {
    const a = i * 0.21;
    const r = 4 + (i % 5) * 0.2;
    const h = (1.5 * a) / (2 * Math.PI) + (i % 5) * 0.1;
    const rad: Vec3 = [ex[0] * Math.cos(a) + ey[0] * Math.sin(a), ex[1] * Math.cos(a) + ey[1] * Math.sin(a), ex[2] * Math.cos(a) + ey[2] * Math.sin(a)];
    pts.push([o[0] + rad[0] * r + dir[0] * h, o[1] + rad[1] * r + dir[1] * h, o[2] + rad[2] * r + dir[2] * h]);
    nrm.push([rad[0] * 0.866 + dir[0] * 0.5, rad[1] * 0.866 + dir[1] * 0.5, rad[2] * 0.866 + dir[2] * 0.5]);
  }
  const ax = turnAxis(pts, nrm);
  const along = ax ? Math.abs(ax.dir[0] * dir[0] + ax.dir[1] * dir[1] + ax.dir[2] * dir[2]) : 0;
  const w: Vec3 = ax ? [ax.origin[0] - o[0], ax.origin[1] - o[1], ax.origin[2] - o[2]] : [9, 9, 9];
  const t = w[0] * dir[0] + w[1] * dir[1] + w[2] * dir[2];
  const off = Math.hypot(w[0] - dir[0] * t, w[1] - dir[1] * t, w[2] - dir[2] * t);
  check("a thread's flank: its line found, direction and place", !!ax && along > 1 - 1e-9 && off < 1e-6, { along, off });
  // A flat face, a ball, a face bent one way only: no such line.
  const flat = Array.from({ length: 20 }, (_, i): Vec3 => [i % 5, Math.floor(i / 5), 0]);
  check("a flat face has none", turnAxis(flat, flat.map((): Vec3 => [0, 0, 1])) === null);
  const ball = Array.from({ length: 40 }, (_, i): Vec3 => {
    const u = Math.acos(1 - (2 * (i + 0.5)) / 40);
    const v = i * 2.399963;
    return [Math.sin(u) * Math.cos(v), Math.sin(u) * Math.sin(v), Math.cos(u)];
  });
  check("a ball has none (it turns round every line through its middle)", turnAxis(ball, ball) === null);
  const cyl = Array.from({ length: 40 }, (_, i): { p: Vec3; n: Vec3 } => ({ p: [5 * Math.cos(i * 0.4), 5 * Math.sin(i * 0.4), i % 4], n: [Math.cos(i * 0.4), Math.sin(i * 0.4), 0] }));
  const c = turnAxis(cyl.map((q) => q.p), cyl.map((q) => q.n));
  check("a cylinder's wall: its own axis", !!c && Math.abs(c.dir[2]) > 1 - 1e-9 && Math.hypot(c.origin[0], c.origin[1]) < 1e-6, c);
}

// ---- a joint that follows another keeps to its own limits: the one it follows stops where it would pass them
{
  const A = J("A", "hinge", "base", "g1", [0, 0, 0], [0, 0, 1]);
  const B = J("B", "hinge", "base", "g2", [20, 0, 0], [0, 0, 1], { min: -90, max: 0, drive: { joint: "A", ratio: -2 } });
  const C = J("C", "slide", "base", "g3", [0, 0, 0], [1, 0, 0], { min: -5, max: 30, drive: { joint: "B", ratio: 0.5 } });
  const e = effective([A, B], { A: 100 });
  check("a gear following at -2, held to -90..0: the one it follows stops at 45, the gear at -90", e.A === 45 && e.B === -90, e);
  const f = effective([A, B], { A: -10 });
  check("the other way: stops where the gear would pass 0", f.A === 0 && f.B === 0, f);
  const g = effective([A, { ...B, min: undefined, max: undefined }, C], { A: 100 });
  check("a joint two along (-5..30, at 0.5 of the gear): it stops the first at 5", g.A === 5 && g.B === -10 && g.C === -5, g);
}

// ---- a screw on a left-hand thread: a turn the way a right-hand one goes in brings it out
{
  const r = J("s", "screw", "bolt", "nut", [0, 0, 0], [0, 0, 1], { pitch: 2 });
  const l = { ...r, left: true };
  const [pr, pl] = [apply(solve([r], ["bolt", "nut"], { s: 90 }).get("nut")!, [5, 0, 0]), apply(solve([l], ["bolt", "nut"], { s: 90 }).get("nut")!, [5, 0, 0])];
  check("a quarter turn: right-hand up 0.5, left-hand down 0.5, both turned the same way", near(pr, [0, 5, 0.5], 1e-9) && near(pl, [0, 5, -0.5], 1e-9), { pr, pl });
}

// ---- exploded with a joint turned: a part is pushed along its joint's line as it is now, not as it was modelled
{
  const hinge = J("h", "hinge", "box", "lid", [0, 0, 10], [1, 0, 0]);
  const slide = J("s", "slide", "lid", "knob", [0, 5, 10], [0, 0, 1]);
  const centers: Record<string, Vec3> = { box: [0, 0, 5], lid: [0, 5, 10], knob: [0, 5, 12] };
  const sizes = { box: 10, lid: 10, knob: 2 };
  const posed = solve([hinge, slide], ["box", "lid", "knob"], { h: 90 });
  const apart = solve([hinge, slide], ["box", "lid", "knob"], { h: 90 }, undefined, { factor: 1, centers, sizes });
  const [k0, k1] = [apply(posed.get("knob")!, centers.knob), apply(apart.get("knob")!, centers.knob)];
  const moved: Vec3 = [k1[0] - k0[0], k1[1] - k0[1], k1[2] - k0[2]];
  check("the lid turned up a quarter: the knob pushed out along its slide as it now stands (with the lid's push)", near(moved, [20, -12, 0], 1e-9), moved);
}

// ---- exploded with a screw or slide moved along its line: pushed to the side it was modelled on
{
  const push = (j: Joint, bodies: [string, string], centers: Record<string, Vec3>, sizes: Record<string, number>, value: number): Vec3 => {
    const at = apply(solve([j], bodies, { [j.id]: value }).get(bodies[1])!, centers[bodies[1]]);
    const out = apply(solve([j], bodies, { [j.id]: value }, undefined, { factor: 0.5, centers, sizes }).get(bodies[1])!, centers[bodies[1]]);
    return [out[0] - at[0], out[1] - at[1], out[2] - at[2]];
  };
  // A nut modelled 5 below the bolt's middle, run five turns (10 mm) up the thread: past the middle.
  const screw = J("s", "screw", "bolt", "nut", [0, 0, 0], [0, 0, 1], { pitch: 2 });
  const sc = { bolt: [0, 0, 0] as Vec3, nut: [0, 0, -5] as Vec3 };
  const ss = { bolt: 20, nut: 5 };
  const [p0, p5] = [push(screw, ["bolt", "nut"], sc, ss, 0), push(screw, ["bolt", "nut"], sc, ss, 1800)];
  check("a nut run up its bolt past the bolt's middle: still pushed off the end it went on by, not out through the head", near(p0, [0, 0, -12.5], 1e-9) && near(p5, [0, 0, -12.5], 1e-9), { p0, p5 });
  // A drawer modelled a tenth in front of the cabinet's middle, slid in 0.2.
  const slide = J("d", "slide", "cabinet", "drawer", [0, 0, 0], [0, 1, 0]);
  const dc = { cabinet: [0, 0, 0] as Vec3, drawer: [0, 0.1, 0] as Vec3 };
  const ds = { cabinet: 20, drawer: 10 };
  const [q0, q1] = [push(slide, ["cabinet", "drawer"], dc, ds, 0), push(slide, ["cabinet", "drawer"], dc, ds, -0.2)];
  check("a drawer slid in past the cabinet's middle: pushed out the front still, not 30 mm to the back", near(q0, [0, 15, 0], 1e-9) && near(q1, [0, 15, 0], 1e-9), { q0, q1 });
  const hinge = J("h", "hinge", "a", "b", [0, 0, 0], [0, 0, 1]);
  const hc = { a: [0, 0, 0] as Vec3, b: [3, 0, 2] as Vec3 };
  check("a hinge turned: pushed along its line the side it was modelled on", [0, 90, 180].every((v) => near(push(hinge, ["a", "b"], hc, { a: 5, b: 5 }, v), [0, 0, 5], 1e-9)));
}

// ---- a joint others follow stays in its own limits too
{
  const A = J("A", "hinge", "base", "g1", [0, 0, 0], [0, 0, 1], { min: 10, max: 90 });
  const B = J("B", "hinge", "base", "g2", [20, 0, 0], [0, 0, 1], { min: -90, max: 0, drive: { joint: "A", ratio: -2 } });
  const [lo, hi] = [effective([A, B], { A: 0 }), effective([A, B], { A: 60 })];
  check("held to 10..90, its gear (at -2) to -90..0: it stops at its own 10 and the gear's 45", lo.A === 10 && lo.B === -20 && hi.A === 45 && hi.B === -90, { lo, hi });
  const C = { ...B, min: 0, max: 90 };
  const [c0, c30] = [effective([A, C], { A: 0 }), effective([A, C], { A: 30 })];
  check("limits that leave the two no room together: each kept to its own (not the driver to 0, below its From)", c0.A === 10 && c0.B === 0 && c30.A === 30 && c30.B === 0, { c0, c30 });
}

// ---- a joint whose body is gone (deleted, or combined into another) neither holds back nor drives another
{
  const A = J("A", "hinge", "base", "g1", [0, 0, 0], [0, 0, 1]);
  const B = J("B", "hinge", "base", "g2", [20, 0, 0], [0, 0, 1], { min: 0, max: 10, drive: { joint: "A", ratio: 1 } });
  const gone = solve([A, B], ["base", "g1"], { A: 90 });
  check("the gear that followed it gone: the first turns its full quarter, not 10 degrees", near(apply(gone.get("g1")!, [10, 0, 0]), [0, 10, 0], 1e-9) && effective([A, B], { A: 90 }, ["base", "g1"]).A === 90, apply(gone.get("g1")!, [10, 0, 0]));
  check("... and with it there, stopped at its limit as before", effective([A, B], { A: 90 }, ["base", "g1", "g2"]).A === 10 && effective([A, B], { A: 90 }).A === 10);
  const A2 = { ...A, min: 0, max: 10 };
  const B2 = { ...B, min: undefined, max: undefined };
  const bodies = ["base", "g2"];
  const e = effective([A2, B2], { A: 5, B: 30 }, bodies);
  check("the gear it drove, with it gone: at its own value, dragged by itself", e.B === 30 && driverOf(present([A2, B2], bodies), "B")?.joint.id === "B", e);
  check("a joint on one body twice holds nothing", present([J("x", "hinge", "base", "base", [0, 0, 0], [0, 0, 1])], ["base"]).length === 0);
}

// ---- which thread a screw joint runs on: its hand
{
  const T = (id: string, left: boolean, center: Vec3, body = id, r = 3) => ({ id, pitch: 1.5, ...(left ? { left } : {}), face: { body, center, normal: [1, 0, 0] as Vec3 }, round: { r } });
  const z = { origin: [0, 0, 0] as Vec3, axis: [0, 0, 1] as Vec3 };
  // A turnbuckle along z: the barrel's left-hand thread (made first) at one end, a right-hand one at the other, and the rods'.
  const [lh, rh, rodR, rodL] = [T("lh", true, [0, 0, 5], "bar"), T("rh", false, [0, 0, 35], "bar"), T("rodR", false, [0, 0, 45], "rodR"), T("rodL", true, [0, 0, -5], "rodL")];
  const r1 = threadFor([lh, rh, rodR], ["rodR", "extrude"], z);
  check("the right-hand rod picked by its thread's flank: right-hand, not the barrel's first thread", r1.thread?.id === "rodR" && !r1.left, [r1.thread?.id, r1.left]);
  const r2 = threadFor([lh, rh, rodR], ["extrude", undefined, "rh"], z);
  check("... or by the barrel's right-hand thread", r2.thread?.id === "rh" && !r2.left, [r2.thread?.id, r2.left]);
  check("the left-hand rod by its own: left-hand", threadFor([lh, rh, rodL], ["rodL"], z).left);
  check("no thread's own face picked, and threads both ways round the line: right-hand (for the Left-hand switch)", !threadFor([lh, rh, rodR], ["extrude", "shank"], z).left);
  // A plate with two threaded holes side by side, the left-hand one made first.
  const [h1, h2] = [T("h1", true, [0, 0, 0], "plate"), T("h2", false, [20, 0, 0], "plate")];
  const at2 = threadFor([h1, h2], [], { origin: [20, 0, 4], axis: [0, 0, -1] });
  const at1 = threadFor([h1, h2], [], { origin: [0, 0, 4], axis: [0, 0, 1] });
  check("two holes side by side: the one on the joint's line", at2.thread?.id === "h2" && !at2.left && at1.thread?.id === "h1" && at1.left, [at1.thread?.id, at1.left, at2.thread?.id, at2.left]);
  check("a left-hand bolt, its plain faces picked: left-hand, as before", threadFor([T("b", true, [0, 0, -15])], ["shank", "nut"], z).left);
  check("none on the line, every one left-hand: left", threadFor([h1, { ...h2, left: true }], [], { origin: [50, 0, 0], axis: [0, 0, 1] }).left);
  check("none on the line, both ways: right", !threadFor([h1, h2], [], { origin: [50, 0, 0], axis: [0, 0, 1] }).left && !threadFor([], [], z).left && !threadFor([], [], z).thread);
  // The rod tapped on a crest or its flat end, and the barrel on its end face: no thread's own face picked. The barrel
  // is both ways round the line, but the rod's only thread tells the hand.
  const c1 = threadFor([lh, rh, rodL], ["rodBody", undefined, "bar", undefined], z);
  check("the left-hand rod by a crest and the barrel's end: left-hand, the rod's thread", c1.left && c1.thread?.id === "rodL", [c1.thread?.id, c1.left]);
  const c2 = threadFor([lh, rh, rodR], ["rodBody", "bar"], z);
  check("... the right-hand rod so: right-hand, the rod's thread", !c2.left && c2.thread?.id === "rodR", [c2.thread?.id, c2.left]);
  check("the barrel alone, both ways round the line: right-hand (for the Left-hand switch)", !threadFor([lh, rh], ["bar", "shank"], z).left);
  // A stud, left-hand at one end and right-hand at the other, in a left-hand nut; and in a right-hand one.
  const [sl, sr] = [T("sl", true, [0, 0, -10], "stud"), T("sr", false, [0, 0, 10], "stud")];
  const n1 = threadFor([sl, sr, T("nl", true, [0, 0, -10], "nut")], ["stud", "nut"], z);
  const n2 = threadFor([sl, sr, T("nr", false, [0, 0, -10], "nut")], ["stud", "nut"], z);
  check("a two-way stud in a left-hand nut: left-hand; in a right-hand nut: right-hand", n1.left && n1.thread?.id === "nl" && !n2.left && n2.thread?.id === "nr", [n1.thread?.id, n1.left, n2.thread?.id, n2.left]);
  check("a left-hand bolt in a right-hand nut (each sure, not the same): right-hand (for the switch)", !threadFor([T("b", true, [0, 0, -15], "bolt"), T("n", false, [0, 0, -15], "nut")], ["shank", "nut"], z).left);
  check("a left-hand bolt in a left-hand nut: left-hand, the first's pitch", threadFor([T("b", true, [0, 0, -15], "bolt"), T("n", true, [0, 0, -15], "nut")], ["shank", "nut"], z).thread?.id === "b");
}

// ---- a new joint's name: never one a joint has already
{
  const named = (...ns: string[]) => ns.map((name) => ({ name }));
  check("the first: Joint 1; after two: Joint 3", newJointName([]) === "Joint 1" && newJointName(named("Joint 1", "Joint 2")) === "Joint 3");
  check("Joint 1 deleted, Joint 2 left: the next is Joint 3, not a second Joint 2", newJointName(named("Joint 2")) === "Joint 3", newJointName(named("Joint 2")));
}

// ---- the face a joint was picked by, after the model changed: the same hole, never another face
{
  const x: Vec3 = [1, 0, 0];
  const plate = (h1: number | null) => [
    { center: [60, 10, 2.5] as Vec3, normal: x, step: "P", curve: "r:1" },
    ...(h1 === null ? [] : [{ center: [h1, 10, 2.5] as Vec3, normal: x, step: "H", curve: "c1:0" }, { center: [40, 10, 2.5] as Vec3, normal: x, step: "H", curve: "c2:0" }]),
  ];
  const ref = { body: "P", center: [20, 10, 2.5] as Vec3, normal: x, area: 94.2, step: "H", curve: "c1:0" };
  check("its hole moved past the other one (20 to 50): still its own hole, not the one at 40", faceOfRef(plate(50), ref) === 1, faceOfRef(plate(50), ref));
  check("the holes switched off: no face (its line stays), not the plate's end facing the same way", faceOfRef(plate(null), ref) === null, faceOfRef(plate(null), ref));
  check("a pick saved with no step: the nearest face facing the same way, as before", faceOfRef(plate(50), { ...ref, step: undefined, curve: undefined }) === 2);
  const restepped = plate(20).map((f) => ({ ...f, step: "Q", curve: undefined, area: f.step === "H" ? 94.2 : 100 }));
  check("its step makes no face now, the same hole there under another step: that hole", faceOfRef(restepped, ref) === 1, faceOfRef(restepped, ref));
  // Merge history: every face is the body's own step from then on.
  const merged = (faces: ReturnType<typeof plate>) => faces.map((f) => ({ ...f, step: "P", curve: undefined }));
  const after = mergedRef(plate(50).map((f) => ({ ...f, area: 94.2 })), ref, "P");
  check("merged with its hole moved to 50: still that hole, not the one at 40 nor none", faceOfRef(merged(plate(50)), after) === 1 && faceOfRef(merged(plate(50)), ref) === null, after);
  check("merged with its hole switched off: still none", faceOfRef(merged(plate(null)), mergedRef(plate(null).map((f) => ({ ...f, area: 1 })), ref, "P")) === null);
}

// ---- both parts mirrored in place after the joint was made: the hinge swings as the mirror image of before
{
  const mirror = (id: string, normal: Vec3) => ({ id, name: id, type: "transform", bodies: ["P", "pin"], copy: false, op: { kind: "mirror", plane: { origin: [0, 0, 0], normal, xDir: [0, 1, 0] } } }) as any;
  const hinge = J("h", "hinge", "P", "pin", [20, 10, 0], [0, 0, 1], { mirrors: [] });
  const tip = apply(solve([hinge], ["P", "pin"], { h: 90 }).get("pin")!, [50, 10, 11]);
  const m = mirroredSince(hinge, [mirror("M", [1, 0, 0])]);
  const mirrored = { ...hinge, origin: [-20, 10, 0] as Vec3, axis: m.axis };
  const mtip = apply(solve([mirrored], ["P", "pin"], { h: 90 }).get("pin")!, [-50, 10, 11]);
  check("mirrored across x = 0: the arm at 90 is where the mirror image of the old one is", near(tip, [20, 40, 11], 1e-9) && near(mtip, [-20, 40, 11], 1e-9), [tip, mtip]);
  const mz = mirroredSince(hinge, [mirror("M", [0, 0, 1])]);
  check("mirrored across z = 0 (its own line turned over): the same turn as before seen from below", near(mz.axis, [0, 0, 1]), mz.axis);
  check("mirrored twice: as it was", near(mirroredSince(hinge, [mirror("M", [1, 0, 0]), mirror("N", [0, 1, 0])]).axis, [0, 0, 1]));
  check("a mirror made before the joint changes nothing", near(mirroredSince({ ...hinge, mirrors: ["M"] }, [mirror("M", [1, 0, 0])]).axis, [0, 0, 1]));
  check("a joint saved before mirrors were kept: as it was", near(mirroredSince({ ...hinge, mirrors: undefined }, [mirror("M", [1, 0, 0])]).axis, [0, 0, 1]));
  check("a mirror switched off changes nothing", near(mirroredSince(hinge, [{ ...mirror("M", [1, 0, 0]), suppressed: true }]).axis, [0, 0, 1]));
  // Made on parts mirrored then, that mirror switched off or rolled back since: the mirror image of how it swung, as
  // for a mirror added. (It swung the other way.)
  for (const off of [{ suppressed: true }, { rolledBack: true }, { bodies: ["other"] }])
    check(`a mirror there when it was made, ${Object.keys(off)[0]} since: turned as for a mirror added`, near(mirroredSince({ ...hinge, mirrors: ["M"] }, [{ ...mirror("M", [1, 0, 0]), ...off }]).axis, m.axis), mirroredSince({ ...hinge, mirrors: ["M"] }, [{ ...mirror("M", [1, 0, 0]), ...off }]).axis);
  check("...and one made since that, switched off: as it was", near(mirroredSince(hinge, [{ ...mirror("M", [1, 0, 0]), suppressed: true }]).axis, [0, 0, 1]));
  const slide = J("s", "slide", "P", "pin", [0, 0, 0], [1, 0, 0], { mirrors: [] });
  check("a slide mirrored across its line's square: slides the mirrored way", near(mirroredSince(slide, [mirror("M", [1, 0, 0])]).axis, [-1, 0, 0]));
  const screw = J("n", "screw", "P", "pin", [0, 0, 0], [0, 0, 1], { pitch: 1.5, mirrors: [] });
  const ms = mirroredSince(screw, [mirror("M", [1, 0, 0])]);
  check("a screw mirrored: its thread changes hand, and it still goes the mirrored way along", ms.left === true && near(apply(solve([{ ...screw, ...ms }], ["P", "pin"], { n: 90 }).get("pin")!, [-8, 0, 0]), [0, 8, 0.375], 1e-9), ms);
}

console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
