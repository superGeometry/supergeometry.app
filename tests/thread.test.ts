// Run: npx tsx tests/thread.test.ts - the Thread step: an outside thread on a
// shank, an inside one in a nut's hole, left-handed, short faces refused,
// the head next to the shank left alone.
import opencascade from "replicad-opencascadejs";
import { measureVolume, setOC } from "replicad";
import { debugBodies, regenerate } from "../src/kernel/engine";
import { healthOf, isHealthy } from "../src/kernel/repair";
import { arrangement, regionRef } from "../src/sketch/regions";
import { defaultPitch, threadLabel } from "../src/kernel/threads";

setOC(await (opencascade as unknown as () => Promise<any>)());
let failed = 0;
const check = (name: string, ok: boolean, info = "") => {
  if (!ok) failed++;
  console.log(ok ? "ok  " : "FAIL", name, info);
};
const XY = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };
const regs = (es: any[]) => arrangement(es).regions.map(regionRef);
const R6 = 17 / Math.sqrt(3);
const head = [{ id: "h", kind: "polygon", center: [0, 0], radius: R6, sides: 6, angle: 0 }, { id: "c", kind: "circle", center: [0, 0], radius: 5 }];
const screw: any[] = [
  { id: "s1", name: "Sketch", type: "sketch", plane: XY, entities: head },
  { id: "b", name: "Head", type: "extrude", source: { kind: "profile", sketch: "s1", regions: regs(head) }, distance: 6.4, mode: "new" },
  { id: "shank", name: "Shank", type: "extrude", source: { kind: "profile", sketch: "s1", regions: regs(head).filter((r: any) => r.a < 100) }, distance: -30, mode: "join", target: "b" },
];
const r0: any = await regenerate(screw);
const s0 = debugBodies().get("b")!;
const v0 = Math.abs(measureVolume(s0));
const shankFace = r0.bodies[0].faces.find((f: any) => f.type === "CYLINDRE");
check("a plain M10 screw blank", !r0.errors.length && !!shankFace, r0.errors.map((e: any) => e.message).join());
const thr = { id: "t", name: "Thread", type: "thread", face: { body: "b", center: shankFace.center, normal: shankFace.normal, area: shankFace.area }, pitch: 1.5 };
let t = Date.now();
const r1: any = await regenerate([...screw, thr]);
const s1 = debugBodies().get("b")!;
const v1 = Math.abs(measureVolume(s1));
// The groove in the shank: d = 0.92 deep (17/24 H), its flat bottom P/6 wide, 0.875 P wide at the face (the ISO
// profile): 0.72 mm² round 2π·4.64 for 20 turns, about 419, and a little more for the chamfer at the free end.
check("outside thread cut: one clean solid, material taken from the shank only", !r1.errors.length && isHealthy(healthOf(s1)) && v1 < v0 && v0 - v1 < 450 && v0 - v1 > 410, `${r1.errors.map((e: any) => e.message).join()} ${v0.toFixed(1)} → ${v1.toFixed(1)} in ${Date.now() - t} ms`);
const hb = s1.boundingBox.bounds;
check("…the head is untouched (still 17 across flats, 6.4 high)", Math.abs(hb[1][2] - 6.4) < 1e-6 && Math.abs(hb[1][1] - hb[0][1] - 17) < 1e-3);
check("…label says M10 × 1.5", threadLabel(10, false, 1.5) === "M10 × 1.5" && defaultPitch(10, false) === 1.5);

// A nut: hex with an 8.5 hole (M10's tap drill), threaded inside.
const nutS = [{ id: "n", kind: "polygon", center: [0, 0], radius: R6, sides: 6, angle: 0 }, { id: "h", kind: "circle", center: [0, 0], radius: 4.25 }];
const nut: any[] = [
  { id: "s2", name: "Nut sketch", type: "sketch", plane: XY, entities: nutS },
  { id: "nut", name: "Nut", type: "extrude", source: { kind: "profile", sketch: "s2", regions: regs(nutS).filter((r: any) => r.a > 100) }, distance: 8, mode: "new" },
];
const rn: any = await regenerate(nut);
const hole = rn.bodies[0].faces.find((f: any) => f.type === "CYLINDRE");
const vn0 = Math.abs(measureVolume(debugBodies().get("nut")!));
check("hole picks M10 × 1.5 from its tap-drill size", defaultPitch(8.5, true) === 1.5 && threadLabel(8.5, true, 1.5) === "M10 × 1.5", `${defaultPitch(8.5, true)} ${threadLabel(8.5, true, 1.5)}`);
t = Date.now();
const rn1: any = await regenerate([...nut, { id: "nt", name: "Thread", type: "thread", face: { body: "nut", center: hole.center, normal: hole.normal, area: hole.area }, pitch: 1.5 }]);
const sn = debugBodies().get("nut")!;
const vn1 = Math.abs(measureVolume(sn));
check("inside thread cut into the nut", !rn1.errors.length && isHealthy(healthOf(sn)) && vn1 < vn0 && vn0 - vn1 > 50, `${rn1.errors.map((e: any) => e.message).join()} ${vn0.toFixed(1)} → ${vn1.toFixed(1)} in ${Date.now() - t} ms`);
const rl: any = await regenerate([...screw, { ...thr, left: true }]);
check("left-handed thread too", !rl.errors.length && isHealthy(healthOf(debugBodies().get("b")!)), rl.errors.map((e: any) => e.message).join());
const rc: any = await regenerate([...screw, { ...thr, pitch: 9 }]);
check("a pitch too coarse for the diameter: a clear message", rc.errors.some((e: any) => /too coarse|shorter/.test(e.message)), rc.errors.map((e: any) => e.message).join());
// (A groove 4.3 deep in the 5 radius: it said to try a slightly different pitch, as if one near it would do.)
const rc7: any = await regenerate([...screw, { ...thr, pitch: 7 }]);
check("a pitch of 7 on M10: too coarse, said so", rc7.errors.some((e: any) => /too coarse/.test(e.message)), rc7.errors.map((e: any) => e.message).join());
const flat = r0.bodies[0].faces.find((f: any) => f.type === "PLANE");
const rf: any = await regenerate([...screw, { ...thr, face: { body: "b", center: flat.center, normal: flat.normal, area: flat.area } }]);
check("a flat face: refused with a message", rf.errors.some((e: any) => /round faces/.test(e.message)), rf.errors.map((e: any) => e.message).join());
// Every common size, outside on a rod and inside a nut, right and left hand:
// each must come out (the kernel checks the cut against the groove's exact volume).
import { makeCylinder, makeBaseBox } from "replicad";
import { threadFace } from "../src/kernel/engine";
import { defaultPitch as dp } from "../src/kernel/threads";
const bad: string[] = [];
const stray: string[] = [];
let n = 0;
t = Date.now();
for (const D of [3, 4, 5, 6, 8, 10, 12, 16, 20, 24]) {
  const P = dp(D, false);
  for (const left of [false, true]) {
    n += 2;
    try {
      const rod = makeCylinder(D / 2, 3 * D, [0, 0, 0]) as any;
      const out = threadFace(rod, rod.faces.find((f: any) => f.geomType === "CYLINDRE"), P, left);
      if (!isHealthy(healthOf(out))) bad.push(`M${D} rod${left ? " left" : ""}: not clean`);
      // Clean ends: no flat bits left of the groove's stopped ends, nor where its pieces met - just the two end faces.
      const flats = out.faces.filter((f: any) => f.geomType === "PLANE").length;
      if (flats !== 2) stray.push(`M${D} rod${left ? " left" : ""}: ${flats} flat faces`);
    } catch (e) {
      bad.push(`M${D} rod${left ? " left" : ""}: ${(e as Error).message}`);
    }
    try {
      const nutB = (makeBaseBox(D * 2, D * 2, D) as any).cut(makeCylinder((D - P) / 2, D * 3, [0, 0, -D]));
      const hole = nutB.faces.find((f: any) => f.geomType === "CYLINDRE");
      const out = threadFace(nutB, hole, P, left);
      if (!isHealthy(healthOf(out))) bad.push(`M${D} nut${left ? " left" : ""}: not clean`);
      const flats = out.faces.filter((f: any) => f.geomType === "PLANE").length;
      if (flats !== 6) stray.push(`M${D} nut${left ? " left" : ""}: ${flats} flat faces`);
    } catch (e) {
      bad.push(`M${D} nut${left ? " left" : ""}: ${(e as Error).message}`);
    }
  }
}
check(`M3–M24, rods and nuts, both hands: all ${n} threaded`, !bad.length, `${bad.join("; ")} (${Date.now() - t} ms)`);
// The groove stops just short of each end; at a free end a 45° chamfer to the root takes away what that left
// (a thin ring of the face and the groove's flat stub: stray little faces along the end's edge).
check("…their ends clean: only the end faces flat (chamfered at the free ends)", !stray.length, stray.join("; "));
// Under the screw's head the thread stops short, unchamfered: the head is as it was (checked above), and the free end is chamfered.
const cones = s1.faces.filter((f) => f.geomType === "CONE").map((f) => f.center.z);
check("…the screw: its free end chamfered, nothing at the head", cones.length > 0 && cones.every((z) => z < -25), cones.map((z) => z.toFixed(2)).join(" "));

// The teeth as the ISO profile has them: at the pitch diameter (D − 0.6495 P) half of each pitch is the screw's
// tooth and half the nut's, so the screw goes into the nut (and into a bought one). Seen along a line at that
// radius, two pitches long, by points in the shown mesh. (The teeth were 0.665 P and 0.575 P: they overlapped.)
{
  const inMesh = (b: any, p: number[]) => {
    const P = b.positions, I = b.indices, d = [0.5773, 0.5774, 0.5775];
    let n = 0;
    for (let i = 0; i < I.length; i += 3) {
      const [a, c, e] = [I[i] * 3, I[i + 1] * 3, I[i + 2] * 3];
      const e1 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]], e2 = [P[e] - P[a], P[e + 1] - P[a + 1], P[e + 2] - P[a + 2]];
      const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
      const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
      if (Math.abs(det) < 1e-12) continue;
      const s = [p[0] - P[a], p[1] - P[a + 1], p[2] - P[a + 2]];
      const u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
      if (u < 0 || u > 1) continue;
      const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
      const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
      if (v < 0 || u + v > 1) continue;
      if ((e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det > 0) n++;
    }
    return n % 2 === 1;
  };
  const share = (b: any, z0: number) => {
    let k = 0;
    for (let i = 0; i < 400; i++) if (inMesh(b, [(10 - 0.6495 * 1.5) / 2, 0, z0 + (i + 0.5) * (3 / 400)])) k++;
    return k / 400;
  };
  const screwShare = share(r1.bodies.find((b: any) => b.id === "b"), -16);
  const nutShare = share(rn1.bodies.find((b: any) => b.id === "nut"), 2.5);
  check("M10 × 1.5 teeth at the pitch diameter: half a pitch each, screw and nut (they fit)", Math.abs(screwShare - 0.5) < 0.02 && Math.abs(nutShare - 0.5) < 0.02 && screwShare + nutShare <= 1.01, `screw ${screwShare} nut ${nutShare}`);
}

// A threaded shank, and a threaded hole, whose sketch circle is then made much smaller or bigger: the thread follows
// the face. (An M10 shank made 4 or 24 across said the face the thread was cut on was gone.)
{
  const rod = (r: number, hole: boolean): any[] => {
    const es = hole ? [{ id: "o", kind: "polyline", points: [[-15, -15], [15, -15], [15, 15], [-15, 15]], closed: true }, { id: "c", kind: "circle", center: [0, 0], radius: r }] : [{ id: "c", kind: "circle", center: [0, 0], radius: r }];
    const rs = regs(es).filter((g: any) => (hole ? g.a > 4 * r * r : true));
    return [{ id: "rs", name: "Sketch", type: "sketch", plane: XY, entities: es }, { id: "rod", name: "Rod", type: "extrude", source: { kind: "profile", sketch: "rs", regions: rs }, distance: 20, mode: "new" }];
  };
  const bad: string[] = [];
  for (const hole of [false, true]) {
    const r0: any = await regenerate(rod(hole ? 4.25 : 5, hole));
    const fc = r0.bodies[0].faces.find((f: any) => f.type === "CYLINDRE");
    const th = { id: "rt", name: "Thread", type: "thread", face: { body: "rod", center: fc.center, normal: fc.normal, area: fc.area, step: fc.step, curve: fc.curve }, pitch: 1.5, round: { r: hole ? 4.25 : 5, hole } };
    for (const r of hole ? [2, 9] : [2, 12]) {
      const plain = Math.abs(measureVolume((await regenerate(rod(r, hole)), debugBodies().get("rod")!)));
      const rr: any = await regenerate([...rod(r, hole), th]);
      const s = debugBodies().get("rod")!;
      if (rr.errors.length || !isHealthy(healthOf(s)) || !(Math.abs(Math.abs(measureVolume(s)) - plain) > 10)) bad.push(`${hole ? "hole" : "shank"} r ${r}: ${rr.errors.map((e: any) => e.message).join()}`);
    }
  }
  check("a threaded shank or hole made much narrower or wider: still threaded", !bad.length, bad.join("; "));
}

// A thread whose groove is deeper than the wall it is cut in: said plainly. (A tube 1 mm thick given an outside
// thread 1.2 deep came out cut through, its turns meeting edge to edge; a cap's inside thread deeper than its wall
// said "try a slightly different pitch".) A wall thick enough is threaded as before.
{
  const tube = (R: number, r: number): any[] => {
    const es = [{ id: "o", kind: "circle", center: [0, 0], radius: R }, { id: "i", kind: "circle", center: [0, 0], radius: r }];
    return [{ id: "ts", name: "Sketch", type: "sketch", plane: XY, entities: es }, { id: "tube", name: "Tube", type: "extrude", source: { kind: "profile", sketch: "ts", regions: regs(es).filter((g: any) => g.k.length === 2) }, distance: 12, mode: "new" }];
  };
  const said: string[] = [];
  for (const [R, r, hole, P, ok] of [[15, 14, false, 2, false], [15, 13.5, false, 2, true], [15.2, 14, true, 3, false], [15.2, 14, true, 2, true]] as const) {
    const r0: any = await regenerate(tube(R, r));
    const fc = r0.bodies[0].faces.find((f: any) => f.type === "CYLINDRE" && Math.abs(f.round.r - (hole ? r : R)) < 1e-6);
    const rr: any = await regenerate([...tube(R, r), { id: "tt", name: "Thread", type: "thread", face: { body: "tube", center: fc.center, normal: fc.normal, area: fc.area, step: fc.step, curve: fc.curve }, pitch: P, round: { r: hole ? r : R, hole } }]);
    const msg = rr.errors.map((e: any) => e.message).join();
    const good = ok ? !msg && isHealthy(healthOf(debugBodies().get("tube")!)) : /right through the wall/.test(msg);
    if (!good) said.push(`${hole ? "inside" : "outside"}, wall ${(R - r).toFixed(1)}, pitch ${P}: ${msg || "cut"}`);
  }
  check("a groove deeper than the wall: refused, saying so; a thick enough wall threaded", !said.length, said.join("; "));
}
process.exit(failed ? 1 : 0);
