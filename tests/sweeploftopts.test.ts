// Sweep's Profile position, Orientation and Corners; Loft's start and end continuity.
// Run: npx tsx tests/sweeploftopts.test.ts
import type { EdgeRef, Feature, Vec3 } from "../src/doc/types";
import { dist } from "../src/geom";
import { after, block, check, circle, done, health, line, near, poly, rect, sketch, volume, XY, XZ, YZ } from "./kit";
import { arrangement, regionRef } from "../src/sketch/regions";
import { followSplit, splitAny } from "../src/sketch/edit";

const regions = (sk: Feature) => arrangement((sk as { entities: never }).entities).regions.map(regionRef);
const bounds = (s: { boundingBox: { bounds: [Vec3, Vec3] } } | undefined) => s?.boundingBox.bounds;

// An L-shaped path in XY: (0,0) → (40,0) → (40,40).
const path = sketch("p", XY(), [line("a", [0, 0], [40, 0]), line("b", [40, 0], [40, 40])]);
const sweep = (id: string, src: Feature, extra: Record<string, unknown> = {}): Feature =>
  ({ id, name: id, type: "sweep", source: { kind: "profile", sketch: src.id, regions: regions(src) }, path: { kind: "sketch", sketch: "p", entities: ["a", "b"] }, mode: "new", ...extra }) as Feature;

// A square profile square to the path at its start (on YZ through the origin).
const sq = sketch("q", YZ(), [poly("r", [[-3, -3], [3, -3], [3, 3], [-3, 3]])]);
{
  const round = await after([path, sq, sweep("S", sq)], "S");
  const mitre = await after([path, sq, sweep("S", sq, { corner: "mitre" })], "S");
  check("a round-cornered sweep builds", !round.err && volume(round.body) > 36 * 70, { err: round.err, v: volume(round.body) });
  check("a mitred one fills the corner out (more than round)", !mitre.err && volume(mitre.body) > volume(round.body) + 1, { err: mitre.err, round: volume(round.body), mitre: volume(mitre.body) });
  check("a mitred corner is square: the outside corner reaches (43, -3)", !mitre.err && near(bounds(mitre.body)![1][0], 43, 1e-3) && near(bounds(mitre.body)![0][1], -3, 1e-3), bounds(mitre.body));
}

// Profile position: a circle drawn off to the side, flat on XY - moved onto the path's start.
{
  const off = sketch("o", XY(), [circle("c", -20, 30, 2)]);
  const s = await after([path, off, sweep("S", off, { position: "start" })], "S");
  const want = Math.PI * 4 * 80; // about: the bend's a little less
  check("on the path's start: a tube along the path", !s.err && Math.abs(volume(s.body) - want) < want * 0.05, { err: s.err, v: volume(s.body), want });
  const b = bounds(s.body);
  check("it runs along the path (x 0…42, y -2…40)", !!b && near(b[0][0], 0, 0.05) && near(b[1][1], 40, 0.05), b);
}

// Orientation: along a slanted line (40 across, 20 up in Y), the square stays
// facing +X (parallel: its cross-section along X is 6×6 for 40 → 1440) or
// turns square to the line (normal: 6×6 for the line's whole 44.7 → 1610).
{
  const slant = sketch("p", XY(), [line("a", [0, 0], [40, 20])]);
  const one = (extra: Record<string, unknown>): Feature => ({ ...sweep("S", sq, extra), path: { kind: "sketch", sketch: "p", entities: ["a"] } }) as Feature;
  const s = await after([slant, sq, one({ orientation: "parallel" })], "S");
  check("parallel to profile: the square keeps facing +X", !s.err && near(volume(s.body), 36 * 40, 0.5), { err: s.err, v: volume(s.body) });
  const t = await after([slant, sq, one({ orientation: "parallel", twist: 30 })], "S");
  check("a twist with parallel says why it can't", !!t.err && /Normal to path/.test(t.err), t.err);
}

// Loft: two squares 30 apart, then the same with the start leaving straight out (G1).
{
  const a = sketch("la", XY(), [poly("r", [[-10, -10], [10, -10], [10, 10], [-10, 10]])]);
  const b = sketch("lb", XY(30), [poly("r", [[-4, -4], [4, -4], [4, 4], [-4, 4]])]);
  const loft = (extra: Record<string, unknown> = {}): Feature =>
    ({ id: "L", name: "L", type: "loft", sections: [a, b].map((s) => ({ kind: "profile", sketch: s.id, regions: regions(s) })), ruled: false, mode: "new", ...extra }) as Feature;
  const free = await after([a, b, loft()], "L");
  const g1 = await after([a, b, loft({ startContinuity: "g1" })], "L");
  const g2 = await after([a, b, loft({ startContinuity: "g2", endContinuity: "g1", endWeight: 2 })], "L");
  check("a free loft builds", !free.err && volume(free.body) > 0, free.err);
  check("G1 at the start: fuller near the start (more volume)", !g1.err && volume(g1.body) > volume(free.body) + 1, { err: g1.err, free: volume(free.body), g1: volume(g1.body) });
  check("G2 and G1 with a magnitude build", !g2.err && volume(g2.body) > 0, g2.err);
  check("the ends stay where they were (z 0…30)", !g1.err && near(bounds(g1.body)![0][2], 0, 1e-3) && near(bounds(g1.body)![1][2], 30, 1e-3), bounds(g1.body));
  const ruled = await after([a, b, loft({ ruled: true, startContinuity: "g1" })], "L");
  check("straight sides with continuity say why not", !!ruled.err, ruled.err);
}

// A curve of a sweep's path split in two: the sweep goes on along both pieces. It kept the first piece alone: a
// sweep whose last curve was split stopped at the split, one whose middle curve was split no longer joined.
{
  const path = sketch("zp", XY(), [line("za", [0, 0], [30, 0]), line("zb", [30, 0], [30, 20]), line("zc", [30, 20], [60, 20])]);
  const dot = sketch("zd", YZ(), [circle("zk", 0, 0, 1)]);
  const along: Feature = { id: "Z", name: "Z", type: "sweep", source: { kind: "profile", sketch: "zd", regions: regions(dot) }, path: { kind: "sketch", sketch: "zp", entities: ["za", "zb", "zc"] }, mode: "new" } as Feature;
  const whole = await after([path, dot, along], "Z");
  for (const [id, at] of [["zc", [45, 20]], ["zb", [30, 10]], ["za", [15, 0]]] as [string, [number, number]][]) {
    let k = 0;
    const out = splitAny((path as { entities: never[] }).entities, id, at, 1, false, () => `zn${k++}`)!;
    const fs = followSplit([{ ...path, entities: out.entities } as Feature, dot, along], "zp", id, out.parts);
    const got = await after(fs, "Z");
    check(`the path's curve ${id} split: the sweep is as it was`, !got.err && !whole.err && near(volume(got.body), volume(whole.body), 1e-6 * volume(whole.body)) && (fs[2] as { path: { entities: string[] } }).path.entities.length === 4, { err: got.err, v: got.body ? volume(got.body) : null, want: volume(whole.body) });
  }
  check("a split curve no path uses: the steps are left as they were", followSplit([path, dot, along], "zp", "other", ["other", "n"])[2] === along);
}

// Loft between rings: a tube, its hole lofted too (the holes were filled in: a solid rod, no message). Any other
// mix of holes (a ring to a disc, a plate with two holes) lofts by the outlines alone.
{
  const ring = (id: string, z: number, r: number) => sketch(id, XY(z), [circle(`${id}o`, 0, 0, r), circle(`${id}i`, 0, 0, r - 2)]);
  const lowRing = ring("ra", 0, 5);
  const highRing = ring("rb", 10, 5);
  const ringOnly = (sk: Feature) => ({ kind: "profile" as const, sketch: sk.id, regions: arrangement((sk as { entities: never }).entities).regions.filter((r) => r.holes.length).map(regionRef) });
  const lo = (secs: unknown[]): Feature => ({ id: "L", name: "L", type: "loft", sections: secs, ruled: false, mode: "new" }) as Feature;
  const tube = await after([lowRing, highRing, lo([ringOnly(lowRing), ringOnly(highRing)])], "L");
  check("a loft between rings is a tube", !tube.err && near(volume(tube.body), Math.PI * (25 - 9) * 10, 1e-3), { err: tube.err, v: volume(tube.body) });
  const disc = sketch("rd", XY(10), [circle("rdc", 0, 0, 5)]);
  const mixed = await after([lowRing, disc, lo([ringOnly(lowRing), { kind: "profile", sketch: "rd", regions: regions(disc) }])], "L");
  check("a ring lofted to a disc is a rod, from the outlines", !mixed.err && near(volume(mixed.body), Math.PI * 25 * 10, 1e-3), { err: mixed.err, v: mixed.body ? volume(mixed.body) : null });
  const plate = (id: string, z: number) => sketch(id, XY(z), [rect(`${id}r`, -10, -5, 10, 5), circle(`${id}a`, -5, 0, 2), circle(`${id}b`, 5, 0, 2)]);
  const pa = plate("pa", 0);
  const pb = plate("pb", 10);
  const two = await after([pa, pb, lo([ringOnly(pa), ringOnly(pb)])], "L");
  check("plates with two holes each loft by their outlines", !two.err && near(volume(two.body), 200 * 10, 1e-3), { err: two.err, v: two.body ? volume(two.body) : null });
}

// A part of the path shorter than the profile needs to turn its corners: a U whose middle is 10 long, a tube 11
// across. It came out as two pieces run through each other, too big, and only said it had been repaired.
{
  const u = sketch("u", XY(), [poly("ul", [[0, 0], [20, 0], [20, 10], [0, 10]], false)]);
  const tube = (r: number) => sketch("t", YZ(), [circle("tc", 0, 0, r)]);
  const along = (r: number) => ({ id: "U", name: "U", type: "sweep", source: { kind: "profile", sketch: "t", regions: regions(tube(r)) }, path: { kind: "sketch", sketch: "u", entities: ["ul"] }, mode: "new" }) as Feature;
  const fat = await after([u, tube(5.5), along(5.5)], "U");
  check("a part of the path too short for the corners is said", (fat.r.notes ?? []).some((n) => /too short for the profile to turn its corners/.test(n.message)), fat.r.notes);
  const thin = await after([u, tube(4.9), along(4.9)], "U");
  check("one that fits says nothing", !thin.err && !(thin.r.notes ?? []).length, [thin.err, thin.r.notes]);
}
// A thin wall standing on a flat path (2 wide, 20 tall, round a 15 mm square): it turns the corners within its
// 2 mm, so nothing is said. It was told it folded over itself at every corner (its 10 mm up counted as reach).
{
  const sq15 = sketch("w", XY(), [poly("wl", [[0, 0], [15, 0], [15, 15], [0, 15]])]);
  const wall = sketch("t", YZ(), [poly("wr", [[-1, 0], [1, 0], [1, 20], [-1, 20]])]);
  const s = await after([sq15, wall, { id: "W", name: "W", type: "sweep", source: { kind: "profile", sketch: "t", regions: regions(wall) }, path: { kind: "sketch", sketch: "w", entities: ["wl"] }, mode: "new" } as Feature], "W");
  check("a thin tall wall round a small square: built, nothing said", !s.err && !!s.body && !(s.r.notes ?? []).length, [s.err, s.r.notes]);
  const wide = sketch("t", YZ(), [poly("wr", [[-9, 0], [9, 0], [9, 2], [-9, 2]])]);
  const w = await after([sq15, wide, { id: "W", name: "W", type: "sweep", source: { kind: "profile", sketch: "t", regions: regions(wide) }, path: { kind: "sketch", sketch: "w", entities: ["wl"] }, mode: "new" } as Feature], "W");
  check("...one 18 wide flat on the same square: still said or refused", !!w.err || (w.r.notes ?? []).some((n) => /too short/.test(n.message)), [w.err, w.r.notes]);
}

// A circle round the middle of a side of a closed path of lines and arcs (a rounded square), twisted: a round tube
// all the same. It came out squashed and a third too small, nothing said.
{
  const r = 5;
  const arc = (id: string, cx: number, cy: number, a0: number) => ({ id, kind: "arc", a: [cx + r * Math.cos(a0), cy + r * Math.sin(a0)], m: [cx + r * Math.cos(a0 + Math.PI / 4), cy + r * Math.sin(a0 + Math.PI / 4)], b: [cx + r * Math.cos(a0 + Math.PI / 2), cy + r * Math.sin(a0 + Math.PI / 2)] }) as never;
  const rr = sketch("rr", XY(), [line("a", [5, 0], [35, 0]), arc("ab", 35, 5, -Math.PI / 2), line("b", [40, 5], [40, 35]), arc("bc", 35, 35, 0), line("c", [35, 40], [5, 40]), arc("cd", 5, 35, Math.PI / 2), line("d", [0, 35], [0, 5]), arc("da", 5, 5, Math.PI)]);
  const dot = sketch("rk", YZ(20), [circle("rkc", 0, 0, 1)]);
  const s = await after([rr, dot, { id: "T", name: "T", type: "sweep", source: { kind: "profile", sketch: "rk", regions: regions(dot) }, path: { kind: "sketch", sketch: "rr", entities: ["a", "ab", "b", "bc", "c", "cd", "d", "da"] }, mode: "new", twist: 90 } as Feature], "T");
  const want = Math.PI * (4 * 30 + 2 * Math.PI * 5);
  check("a twisted circle round a rounded square from the middle of a side: a round tube", !s.err && near(volume(s.body), want, want * 1e-4) && near(bounds(s.body)![1][2], 1, 1e-3), { err: s.err, v: volume(s.body), want, b: bounds(s.body) });
}

// Round a closed path (a circle) the profile's end meets its start: twisted 45 a square met itself askew, and the
// body came out glued together all the same, bulging past the square's corners, nothing said. Now refused; 90
// builds, and a 2 x 4 oblong turned a whole turn.
{
  const ring = sketch("cp", XY(), [circle("cpc", 0, 0, 20)]);
  const along = (sk: Feature, twist: number): Feature => ({ id: "C", name: "C", type: "sweep", source: { kind: "profile", sketch: sk.id, regions: regions(sk) }, path: { kind: "sketch", sketch: "cp", entities: ["cpc"] }, mode: "new", twist }) as Feature;
  const sq4 = sketch("cq", XZ(), [rect("cqr", 18, -2, 22, 2)]);
  const askew = await after([ring, sq4, along(sq4, 45)], "C");
  check("a square twisted 45 round a closed path: refused, with why", !!askew.err && /turned against itself/.test(askew.err), askew.err);
  const quarter = await after([ring, sq4, along(sq4, 90)], "C");
  check("...twisted 90: built, the right size, no wider than the square's corners", !quarter.err && near(health(quarter.body!).volume, 2 * Math.PI * 20 * 16, 2 * Math.PI * 20 * 16 * 3e-3) && bounds(quarter.body)![1][2] < 2 * Math.SQRT2 + 1e-3, { err: quarter.err, v: quarter.body && health(quarter.body).volume, b: bounds(quarter.body) });
  const oblong = sketch("cq", XZ(), [rect("cqr", 19, -2, 21, 2)]);
  const whole = await after([ring, oblong, along(oblong, 360)], "C");
  check("...a 2 x 4 oblong twisted 360: built", !whole.err && near(health(whole.body!).volume, 2 * Math.PI * 20 * 8, 2 * Math.PI * 20 * 8 * 3e-3), { err: whole.err, v: whole.body && health(whole.body).volume });
  const oblong90 = await after([ring, oblong, along(oblong, 90)], "C");
  check("...twisted 90: refused", !!oblong90.err && /turned against itself/.test(oblong90.err), oblong90.err);
  // A 6 x 6 square with a round hole of 3 in its middle, twisted 90 round it: refused after 20 s as leaving nothing
  // solid, though the square and the hole each built. Now the square ring with its round tunnel inside.
  const holed = sketch("cq", XZ(), [rect("cqr", 17, -3, 23, 3), circle("cqh", 20, 0, 1.5)]);
  const ringed = { ...along(holed, 90), source: { kind: "profile", sketch: "cq", regions: regions(holed).filter((r: any) => r.a > 20) } } as Feature;
  const tube = await after([ring, holed, ringed], "C");
  const tv = 2 * Math.PI * 20 * (36 - Math.PI * 2.25);
  check("...a square with a round hole twisted 90: built, the hole's tube taken out", !tube.err && !!tube.body && health(tube.body).valid && near(volume(tube.body), tv, tv * 1e-4), { err: tube.err, v: tube.body && volume(tube.body), want: tv });
}

// A profile not square to the path where it stands, the sweep from the kernel not a sound solid: a circle at 45
// degrees to an L path with mitred corners never finished (the repair went on for ever); one standing edge-on to the
// path's first leg came out as a body of no volume, or two pieces "repaired". Now said; square to the path, or
// moved onto its start, they build.
{
  const L = sketch("lp", XY(), [poly("lpl", [[0, 0], [40, 0], [40, 40]], false)]);
  const along = (sk: Feature, extra: Record<string, unknown> = {}): Feature => ({ id: "B", name: "B", type: "sweep", source: { kind: "profile", sketch: sk.id, regions: regions(sk) }, path: { kind: "sketch", sketch: "lp", entities: ["lpl"] }, mode: "new", ...extra }) as Feature;
  const slant = sketch("lq", { origin: [0, 0, 0], normal: [Math.SQRT1_2, Math.SQRT1_2, 0], xDir: [-Math.SQRT1_2, Math.SQRT1_2, 0] }, [circle("lqc", 0, 0, 2)]);
  const t0 = Date.now();
  const tilted = await after([L, slant, along(slant, { corner: "mitre" })], "B");
  check("a circle at 45 degrees to an L path, mitred: said, at once", !!tilted.err && /doesn't stand square/.test(tilted.err) && Date.now() - t0 < 20000, { err: tilted.err, ms: Date.now() - t0 });
  const edge = sketch("lq", XZ(), [circle("lqc", 20, 0, 2)]);
  for (const corner of ["round", "mitre"]) {
    const s = await after([L, edge, along(edge, { corner })], "B");
    check(`a circle edge-on to the first leg (${corner}): said, no body`, !!s.err && /doesn't stand square/.test(s.err) && !s.body, { err: s.err, v: s.body && health(s.body).volume });
  }
  const moved = await after([L, edge, along(edge, { position: "start" })], "B");
  check("...moved onto the path's start: built", !moved.err && health(moved.body!).solids === 1 && health(moved.body!).volume > Math.PI * 4 * 79, { err: moved.err, v: moved.body && health(moved.body).volume });
  const square = sketch("lq", YZ(), [circle("lqc", 0, 0, 2)]);
  const ok = await after([L, square, along(square, { corner: "mitre" })], "B");
  check("...square to the path, mitred: built, the right size", !ok.err && near(health(ok.body!).volume, Math.PI * 4 * 80, 1e-3), { err: ok.err, v: ok.body && health(ok.body).volume });
}

// A tube drawn 1 mm off an L path towards the inside of its bend, round corners: it runs into itself at the corner.
// "Try a smaller value, or another face" was all that was said. Now the corner is named, with what builds: mitred, it
// does; so does the corner rounded in the path's sketch.
{
  const L = sketch("op", XY(), [line("opa", [0, 0], [40, 0]), line("opb", [40, 0], [40, 30])]);
  const off = sketch("oq", YZ(), [circle("oqc", 1, 0, 2)]);
  const along = (path: string[], extra: Record<string, unknown> = {}): Feature => ({ id: "O", name: "O", type: "sweep", source: { kind: "profile", sketch: "oq", regions: regions(off) }, path: { kind: "sketch", sketch: "op", entities: path }, mode: "new", ...extra }) as Feature;
  const round = await after([L, off, along(["opa", "opb"])], "O");
  check("a tube off the path across a sharp corner, round corners: the corner is named", !!round.err && /sharp corner of the path/.test(round.err) && /Mitre/.test(round.err), round.err);
  const mitre = await after([L, off, along(["opa", "opb"], { corner: "mitre" })], "O");
  check("...mitred: built, sound", !mitre.err && health(mitre.body!).solids === 1 && health(mitre.body!).valid, mitre.err);
  const s = Math.SQRT1_2;
  const Lr = sketch("op", XY(), [line("opa", [0, 0], [35, 0]), { id: "opr", kind: "arc", a: [35, 0], m: [35 + 5 * s, 5 - 5 * s], b: [40, 5] } as never, line("opb", [40, 5], [40, 30])]);
  const rounded = await after([Lr, off, along(["opa", "opr", "opb"])], "O");
  check("...the corner rounded in the path's sketch: built, sound", !rounded.err && health(rounded.body!).solids === 1 && health(rounded.body!).valid, rounded.err);
}

// A closed loop of four 6 x 6 squares round an axis, no centre line: it came out torn open, and "try a smaller value,
// or another face" was all that was said. Now it says to pick the loop's centre line; with it, the ring builds (6 x 6
// round a circle of 20: 2 pi 20 x 36).
{
  const secs = [0, 1, 2, 3].map((i) => {
    const r = (i * Math.PI) / 2;
    const [c, s] = [Math.cos(r), Math.sin(r)];
    return sketch(`cl${i}`, { origin: [20 * c, 20 * s, 0], normal: [-s, c, 0], xDir: [c, s, 0] }, [rect(`cl${i}r`, -3, -3, 3, 3)]);
  });
  const centre = sketch("clg", XY(), [circle("clgc", 0, 0, 20)]);
  const ring = (extra: Record<string, unknown> = {}): Feature => ({ id: "R", name: "R", type: "loft", sections: secs.map((s) => ({ kind: "profile", sketch: s.id, regions: regions(s) })), ruled: false, mode: "new", closed: true, ...extra }) as Feature;
  const alone = await after([...secs, ring()], "R");
  check("a closed loop of squares, no centre line: says to pick one", !!alone.err && /Centre line/.test(alone.err), alone.err);
  const guided = await after([centre, ...secs, ring({ guide: { kind: "sketch", sketch: "clg", entities: ["clgc"] } })], "R");
  check("...with the centre line: a ring of 2 pi 20 x 36", !guided.err && near(health(guided.body!).volume, 2 * Math.PI * 20 * 36, 1e-2), { err: guided.err, v: guided.body && health(guided.body).volume });
}

// A square or a hexagon swept round a closed path (a circle 20 across the middle, a closed spline): a ring, its flat
// top and bottom made planes. It was refused as torn open (the flat faces' seam left with a face on one side only).
{
  const loop = sketch("rp", XY(), [circle("ra", 0, 20, 20)]);
  const spl = sketch("rp", XY(), [{ id: "ra", kind: "spline", points: [[0, 0], [30, -10], [50, 20], [20, 40], [-10, 25]], closed: true, mode: "fit" } as never]);
  const round = (prof: Feature, path: Feature): Feature => ({ id: "R", name: "R", type: "sweep", source: { kind: "profile", sketch: prof.id, regions: regions(prof) }, path: { kind: "sketch", sketch: "rp", entities: ["ra"] }, mode: "new" }) as Feature;
  const sq = sketch("rq", YZ(), [poly("r", [[-3, -3], [3, -3], [3, 3], [-3, 3]])]);
  const hex = sketch("rq", YZ(), [{ id: "r", kind: "polygon", center: [0, 0], radius: 3, sides: 6, angle: 0 } as never]);
  const dot = sketch("rq", YZ(), [circle("r", 0, 0, 3)]);
  const s = await after([loop, sq, round(sq, loop)], "R");
  check("a square round a closed circle: a sound ring of 36 x 2 pi 20, flat top and bottom", !s.err && near(volume(s.body), 36 * 2 * Math.PI * 20, 1e-3) && health(s.body!).healthy && s.body!.faces.filter((f) => f.geomType === "PLANE").length === 2, { err: s.err, v: volume(s.body) });
  const h = await after([loop, hex, round(hex, loop)], "R");
  check("a hexagon round it: 13.5 root 3 x 2 pi 20", !h.err && near(volume(h.body), 13.5 * Math.sqrt(3) * 2 * Math.PI * 20, 1e-3) && health(h.body!).healthy, { err: h.err, v: volume(h.body) });
  const a = await after([spl, sq, round(sq, spl)], "R");
  const b = await after([spl, dot, round(dot, spl)], "R");
  check("a square round a closed spline: as long as a circle's (area times length)", !a.err && !b.err && near(volume(a.body) / 36, volume(b.body) / (9 * Math.PI), 1e-3) && health(a.body!).healthy, { err: a.err, a: volume(a.body), b: volume(b.body) });
}

// A path of a block's top edges tapped out of order (back, front, left, right): the sweep runs round all four. Refused
// as not square to the path, or with the profile moved to the start, one edge left out without a word (100 of 140).
{
  const blk = block("B", 40, 30, 10);
  const { body: B } = await after(blk, "B");
  const edgeAt = (m: Vec3): EdgeRef => {
    const e = B!.edges.find((e) => dist(e.pointAt(0.5).toTuple() as Vec3, m) < 1e-6)!;
    return { body: "B", mid: e.pointAt(0.5).toTuple() as Vec3, dir: e.tangentAt(0.5).toTuple() as Vec3, length: e.length };
  };
  const edges = [edgeAt([20, 30, 10]), edgeAt([20, 0, 10]), edgeAt([0, 15, 10]), edgeAt([40, 15, 10])];
  const dot = sketch("ec", YZ(), [circle("k", 0, 10, 1)]);
  const round = (extra: Record<string, unknown>): Feature => ({ id: "E", name: "E", type: "sweep", source: { kind: "profile", sketch: "ec", regions: regions(dot) }, path: { kind: "edges", edges }, mode: "new", corner: "mitre", ...extra }) as Feature;
  for (const position of ["auto", "start"]) {
    const s = await after([...blk, dot, round({ position })], "E");
    check(`top edges tapped out of order (${position}): a ring of pi x 140`, !s.err && near(volume(s.body), Math.PI * 140, 1e-3), { err: s.err, v: volume(s.body) });
  }
}

// A ring (a tube 6 across, wall 0.5) swept along a 3D sketch's spline wound round twice as a coil: a sound hollow coil,
// its wall the ring's share of the solid one, built quickly. It was refused as leaving nothing solid after 9 s; along
// a spline climbing through space it took 16 s.
{
  const pts: [number, number][] = [];
  const zs: number[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = (i / 24) * 4 * Math.PI;
    pts.push([20 * Math.cos(t), 20 * Math.sin(t)]);
    zs.push(5 * i);
  }
  const coil = sketch("hp", XY(), [{ id: "ha", kind: "spline", points: pts, z: zs, closed: false, mode: "fit" } as never]);
  const ring = sketch("hc", YZ(), [circle("o", 0, 0, 3), circle("i", 0, 0, 2.5)]);
  const solid = sketch("hc", YZ(), [circle("o", 0, 0, 3)]);
  const wall = regions(ring).filter((r) => JSON.stringify(r).includes('"i"') && JSON.stringify(r).includes('"o"'));
  const along = (src: Feature, regs: unknown[]): Feature => ({ id: "H", name: "H", type: "sweep", source: { kind: "profile", sketch: "hc", regions: regs }, path: { kind: "sketch", sketch: "hp", entities: ["ha"] }, mode: "new", position: "start" }) as Feature;
  const full = await after([coil, solid, along(solid, regions(solid))], "H");
  const t0 = Date.now();
  const hollow = await after([coil, ring, along(ring, wall)], "H");
  const took = Date.now() - t0;
  const share = hollow.body && full.body ? health(hollow.body).volume / health(full.body).volume : 0;
  check("a tube wound round as a coil: sound, hollow, its wall the ring's share (2.75 of 9)", wall.length === 1 && !hollow.err && health(hollow.body!).healthy && Math.abs(share - 2.75 / 9) < 0.02 * (2.75 / 9), { err: hollow.err, share });
  check("...built in under 5 s", took < 5000, `${took} ms`);
}

// A rod swept round the L's sharp corner (rounded or mitred) shelled 0.1 thick: refused, saying why and what works
// (a ring swept, or the corner rounded). "Try a smaller thickness" or "a thinner wall" was said, whatever the thickness.
{
  const c = sketch("q", YZ(), [circle("k", 0, 0, 2)]);
  for (const corner of ["round", "mitre"]) {
    const s = await after([path, c, sweep("S", c, { corner }), { id: "H", name: "H", type: "shell", body: "S", faces: [], thickness: 0.1 } as Feature], "S");
    check(`a rod round a sharp corner (${corner}), shelled: says to sweep a ring or round the corner`, !!s.err && /sharp corner/.test(s.err) && /ring/.test(s.err), s.err);
  }
  // A ring swept round it, shelled: refused for the same reason, without being told to sweep a ring (it is one).
  const ring = sketch("q", YZ(), [circle("k", 0, 0, 2), circle("i", 0, 0, 1)]);
  const wall = regions(ring).filter((r) => (r as { k?: string[] }).k?.length === 2);
  const s = await after([path, ring, { ...sweep("S", ring), source: { kind: "profile", sketch: "q", regions: wall } } as Feature, { id: "H", name: "H", type: "shell", body: "S", faces: [], thickness: 0.1 } as Feature], "S");
  check("a ring round a sharp corner, shelled: says why, not to sweep a ring", !!s.err && /sharp corner/.test(s.err) && !/sweep a ring/.test(s.err), s.err);
}

// Facing the same way (parallel) round a closed circle: the profile slides through its own plane where the path turns
// back past square to it. Said as that; it was "would turn the body inside out". A path whose second line was drawn
// backwards (from its far end) still goes on forwards: built, 36 x 80 across X.
{
  const ring = sketch("pp", XY(), [circle("pa", 0, 20, 20)]);
  const kinked = sketch("pp", XY(), [line("pa", [0, 0], [40, 0]), line("pb", [80, 10], [40, 0])]);
  const flat = (p: Feature, ids: string[]): Feature => ({ id: "P", name: "P", type: "sweep", source: { kind: "profile", sketch: "q", regions: regions(sq) }, path: { kind: "sketch", sketch: p.id, entities: ids }, mode: "new", orientation: "parallel" }) as Feature;
  const r = await after([ring, sq, flat(ring, ["pa"])], "P");
  check("parallel round a closed circle: says the profile slides along its own plane", !!r.err && /own plane/.test(r.err), r.err);
  const k = await after([kinked, sq, flat(kinked, ["pa", "pb"])], "P");
  check("parallel along a path with a line drawn backwards: built, 36 x 80", !k.err && near(volume(k.body), 36 * 80, 1e-2), { err: k.err, v: volume(k.body) });
}

void XZ;
done();
