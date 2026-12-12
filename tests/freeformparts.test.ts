// Run: npx tsx tests/freeformparts.test.ts - a freeform of several pieces (shapes added in one edit), and a surface
// extended from border edges.
import type { Feature, Vec3 } from "../src/doc/types";
import { addCage, archBridge, borderChains, boundaryEdges, boxCage, bridgeChains, bridgeFaces, cageEdgeKey, cageParts, connectChains, deleteFaces, extendBorder, isClosed, planeCage, roundWallCage, selfCrossings, shapeCage, vertPieces, windingAgrees, type Cage } from "../src/freeform/cage";
import { subShapes } from "../src/kernel/health";
import { after, check, done, health, near, volume } from "./kit";
import { makeBaseBox, type Shape3D } from "replicad";

const moved = (c: Cage, d: Vec3): Cage => ({ ...c, verts: c.verts.map((v) => [v[0] + d[0], v[1] + d[1], v[2] + d[2]] as Vec3) });
const ff = (id: string, cage: Cage, extra: object = {}) => [{ id, name: id, type: "freeform", cage, ...extra } as unknown as Feature];
// A cage that holds together: every point on a face, no face with a point twice, no edge with more than two
// faces, and faces that agree which way is out across every edge they share.
const sound = (c: Cage): boolean => {
  const used = new Set(c.faces.flat());
  const count = new Map<string, number>();
  for (const f of c.faces) f.forEach((a, k) => count.set(cageEdgeKey(a, f[(k + 1) % 4]), (count.get(cageEdgeKey(a, f[(k + 1) % 4])) ?? 0) + 1));
  return used.size === c.verts.length && c.faces.every((f) => new Set(f).size === 4) && [...count.values()].every((n) => n <= 2) && windingAgrees(c);
};
const box = shapeCage("box", [40, 40, 40], 2);
const ball = shapeCage("sphere", [40, 40, 40], 2);
const one = await after(ff("A", box), "A");
const vBox = volume(one.body);
const vBall = volume((await after(ff("B", ball), "B")).body);

{
  const two = addCage(box, moved(ball, [100, 0, 0])).cage;
  const parts = cageParts(two);
  check("two shapes in one cage: two pieces, each closed, the same points and faces between them", parts.length === 2 && parts.every(isClosed) && parts[0].verts.length + parts[1].verts.length === two.verts.length && parts[0].faces.length === box.faces.length, parts.map((p) => p.faces.length));
  const r = await after(ff("T", two), "T");
  check("... apart: one body of two solids, as much as both", !r.err && !!r.body && subShapes(r.body, "SOLID").length === 2 && near(volume(r.body), vBox + vBall, 1e-3 * (vBox + vBall)), r.err ?? { v: volume(r.body), both: vBox + vBall });
}
{
  const two = addCage(box, moved(ball, [25, 0, 0])).cage;
  check("two shapes run into each other: not taken for a shape passing through itself", selfCrossings(two, 2, 1).length === 0);
  const r = await after(ff("J", two), "J");
  const v = volume(r.body);
  check("... made one solid: more than either, less than both", !r.err && !!r.body && subShapes(r.body, "SOLID").length === 1 && v > Math.max(vBox, vBall) * 1.02 && v < (vBox + vBall) * 0.98, r.err ?? { v, vBox, vBall });
}
{
  const sheet = moved(planeCage([60, 60], 2), [120, 0, 0]);
  const mix = addCage(box, sheet).cage;
  check("a box and a surface in one cage: the wall cage keeps the box, and makes the surface a closed wall", cageParts(roundWallCage(mix, 2, "up")).every(isClosed));
  for (const round of [true, false]) {
    const r = await after(ff(`M${+round}`, mix, { thickness: 2, thickSide: "up", thickRound: round }), `M${+round}`);
    const v = volume(r.body);
    check(`... with a thickness of 2 (${round ? "edge rolled" : "edge square"}): two solids, the box and a plate of about 60 x 60 x 2`, !r.err && !!r.body && subShapes(r.body, "SOLID").length === 2 && v - vBox > 60 * 60 * 2 * 0.6 && v - vBox < 60 * 60 * 2 * 1.2, r.err ?? { plate: v - vBox });
  }
  const bare = await after(ff("S", mix), "S");
  check("... with no thickness: built all the same (a solid and a surface)", !bare.err && !!bare.body && subShapes(bare.body, "SOLID").length === 1, bare.err);
}
{
  // One face, 60 x 60: its four edges are all border.
  const flat = planeCage([60, 60], 1);
  const edges = boundaryEdges(flat);
  const e0 = edges[0];
  const opposite = edges.find(([a, b]) => a !== e0[0] && a !== e0[1] && b !== e0[0] && b !== e0[1])!;
  const r1 = extendBorder(flat, [], [e0]);
  check("a surface extended from one border edge: one face more, the new outer edge given", !!r1 && r1.cage.faces.length === 2 && r1.edges.length === 1 && r1.verts.length === 2, r1 && r1.cage.faces.length);
  const r2 = extendBorder(flat, [], [e0, opposite]);
  check("... from two opposite edges: a face beyond each, none beyond the other two", !!r2 && r2.cage.faces.length === 3 && r2.edges.length === 2, r2 && r2.cage.faces.length);
  const far = r1 ? Math.max(...r1.verts.map((i) => Math.hypot(...(r1.cage.verts[i] as number[])))) : 0;
  check("... outwards: the new points further from the middle than any there was", far > Math.hypot(30, 30) + 1, far);
  const sharp = extendBorder({ ...flat, creases: [[e0[0], e0[1]]] }, [], [opposite]);
  check("... a sharp edge on it is still sharp", sharp?.cage.creases?.length === 1);
  const built = await after(ff("X", r2!.cage, { thickness: 2, thickSide: "up", thickRound: false }), "X");
  check("... and it builds: a plate three faces long", !built.err && volume(built.body) > 60 * 60 * 2 * 2, built.err ?? volume(built.body));
}
{
  // A box with its top taken off: the hole's edges extended go on up, the way the walls run.
  const top = box.faces.findIndex((f) => f.every((i) => box.verts[i][2] === Math.max(...box.verts.map((v) => v[2]))));
  const open = deleteFaces(box, box.faces.flatMap((f, i) => (f.every((v) => box.verts[v][2] === Math.max(...box.verts.map((q) => q[2]))) ? [i] : [])));
  const rim = boundaryEdges(open);
  const hi = Math.max(...open.verts.map((v) => v[2]));
  const r = extendBorder(open, [], rim);
  check("a box with its top deleted, the hole's edges extended: the walls go on upwards, a face from each edge", top >= 0 && !!r && r.cage.faces.length === open.faces.length + rim.length && r.verts.every((i) => r.cage.verts[i][2] > hi + 1), r && r.verts.map((i) => r.cage.verts[i][2]));
  const one = extendBorder(open, [], [rim[0]]);
  check("... one of its edges alone: one face more", !!one && one.cage.faces.length === open.faces.length + 1);
  const named = await after([...ff("FB", box), ...ff("FS", planeCage([20, 20], 1), { surface: true })]);
  const names = (named.r as any).bodies.map((b: any) => b.name).join();
  check("freeform bodies are named Freeform Body, an open one Surface", names === "Freeform Body 1,Surface 1", names);
}
{
  // A hole's whole edge extended: straight out of the hole, every point the same way (as Extrude pulls a face).
  const sheet = planeCage([60, 60], 4);
  const up = (c: Cage) => { const [a, b, , d] = c.faces[0].map((i) => c.verts[i]); return Math.sign((b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0])); };
  for (const [what, del] of [["one face", [5]], ["two faces side by side", [5, 6]], ["two faces corner to corner", [5, 10]]] as const) {
    const holed = deleteFaces(sheet, [...del]);
    const hole = boundaryEdges(holed).filter(([a, b]) => [a, b].every((i) => Math.abs(holed.verts[i][0]) < 29 && Math.abs(holed.verts[i][1]) < 29));
    const r = extendBorder(holed, [], hole)!;
    const rise = r.verts.map((i) => r.cage.verts[i][2] * up(sheet));
    const aside = r.edges.every(([a, b]) => Math.hypot(r.cage.verts[a][0] - r.cage.verts[b][0], r.cage.verts[a][1] - r.cage.verts[b][1]) > 1);
    check(`a hole in a flat surface (${what}), all its edges extended: every point up out of it by the same, none left behind`, rise.every((z) => z > 1 && Math.abs(z - rise[0]) < 1e-6) && aside && r.cage.faces.length === holed.faces.length + hole.length, rise);
  }
  const ball = shapeCage("sphere", [40, 40, 40], 2);
  const zTop = Math.max(...ball.verts.map((v) => v[2]));
  const cut = deleteFaces(ball, ball.faces.flatMap((f, i) => (f.some((v) => ball.verts[v][2] === zTop) ? [i] : [])));
  const rim = boundaryEdges(cut);
  const neck = extendBorder(cut, [], rim)!;
  const moved = neck.verts.map((i, k) => { const from = cut.verts[[...new Set(rim.flat())][k]]; return from ? 0 : 0; });
  const rimZ = Math.max(...cut.verts.map((v) => v[2]));
  const wide = (ids: number[], c: Cage) => Math.max(...ids.map((i) => Math.hypot(c.verts[i][0], c.verts[i][1])));
  check("a ball with its top faces off, the hole's edge extended: a neck straight up, as wide as the hole", moved.length > 0 && neck.verts.every((i) => neck.cage.verts[i][2] > rimZ + 1) && Math.abs(wide(neck.verts, neck.cage) - wide([...new Set(rim.flat())], cut)) < 1e-6, { rimZ, z: neck.verts.map((i) => neck.cage.verts[i][2]) });
  const outer = extendBorder(sheet, [], boundaryEdges(sheet))!;
  check("a surface's whole outer edge extended: wider, still flat (not a wall)", outer.verts.every((i) => Math.abs(outer.cage.verts[i][2]) < 1e-9 && Math.max(Math.abs(outer.cage.verts[i][0]), Math.abs(outer.cage.verts[i][1])) > 31));
}
{
  // Some of a hole's edges, and one edge after another.
  const sheet = planeCage([60, 60], 4);
  const up = (c: Cage) => { const [a, b, , d] = c.faces[0].map((i) => c.verts[i]); return Math.sign((b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0])); };
  const holed = deleteFaces(sheet, [5]);
  const hole = boundaryEdges(holed).filter(([a, b]) => [a, b].every((i) => Math.abs(holed.verts[i][0]) < 29 && Math.abs(holed.verts[i][1]) < 29));
  const three = extendBorder(holed, [], hole.slice(0, 3))!;
  const rise = three.verts.map((i) => three.cage.verts[i][2] * up(sheet));
  check("three of a hole's four edges extended: three walls straight up out of it, on four points, not through each other", three.cage.faces.length === holed.faces.length + 3 && three.verts.length === 4 && rise.every((z) => Math.abs(z - rise[0]) < 1e-6 && z > 1) && selfCrossings(three.cage, 2, 1).length === 0, rise);
  const built = await after(ff("H3", three.cage, { surface: true, thickness: 1, thickSide: "up", thickRound: false }), "H3");
  check("... and it builds with a thickness", !built.err && volume(built.body) > 0, built.err);
  for (let n = 1; n <= 2; n++) {
    const r = extendBorder(holed, [], hole.slice(0, n))!;
    const z = r.verts.map((i) => r.cage.verts[i][2] * up(sheet));
    check(`${n} of its edges: up out of the hole too`, z.every((v) => v > 1 && Math.abs(v - z[0]) < 1e-6) && selfCrossings(r.cage, 2, 1).length === 0, z);
  }
  // One edge, then the one next to it: the second face ends on the first one's side.
  const first = extendBorder(holed, [], [hole[0]])!;
  const nextTo = hole.find((e) => e !== hole[0] && e.some((v) => hole[0].includes(v)))!;
  const second = extendBorder(first.cage, [], [nextTo])!;
  check("a hole's edge extended, then the one next to it: one new point, the two walls share a side", second.cage.verts.length === first.cage.verts.length + 1 && second.cage.faces.length === first.cage.faces.length + 1 && second.verts.some((i) => first.verts.includes(i)), { was: first.cage.verts.length, now: second.cage.verts.length });
  const last2 = hole.filter((e) => e !== hole[0] && e !== nextTo);
  const third = extendBorder(second.cage, [], [last2[0]])!;
  const fourth = extendBorder(third.cage, [], [last2[1]])!;
  check("... and round the hole one at a time: a closed tube on four new points, no open edge left between the walls", fourth.cage.verts.length === holed.verts.length + 4 && fourth.cage.faces.length === holed.faces.length + 4 && boundaryEdges(fourth.cage).length === boundaryEdges(holed).length, { verts: fourth.cage.verts.length - holed.verts.length, open: boundaryEdges(fourth.cage).length });
  // Along a surface's straight outer edge, one after another: joined too. Round its corner: two flaps (a gap).
  const side = boundaryEdges(sheet).filter(([a, b]) => [a, b].every((i) => Math.abs(sheet.verts[i][1] + 30) < 1e-9));
  const s1 = extendBorder(sheet, [], [side[0]])!;
  const beside = side.find((e) => e !== side[0] && e.some((v) => side[0].includes(v)))!;
  const s2 = extendBorder(s1.cage, [], [beside])!;
  check("a surface's outer edge extended, then the next along it: joined, one new point", s2.cage.verts.length === s1.cage.verts.length + 1 && s2.verts.every((i) => Math.abs(s2.cage.verts[i][2]) < 1e-9));
}
{
  // Three sides of a hole made walls and pulled far out, then the last side: up beside them, closing the tube.
  const sheet = planeCage([60, 60], 4);
  const holed = deleteFaces(sheet, [5]);
  const hole = boundaryEdges(holed).filter(([a, b]) => [a, b].every((i) => Math.abs(holed.verts[i][0]) < 29 && Math.abs(holed.verts[i][1]) < 29));
  const three = extendBorder(holed, [], hole.slice(0, 3))!;
  const sign = Math.sign(three.cage.verts[three.verts[0]][2]);
  for (const tall of [1, 4, 12]) {
    const pulled: Cage = { ...three.cage, verts: three.cage.verts.map((v, i) => (three.verts.includes(i) ? ([v[0], v[1], v[2] * tall] as Vec3) : v)) };
    const last = extendBorder(pulled, [], [hole[3]])!;
    check(`three walls of a hole ${15 * tall} tall, then its last edge: the fourth wall, on the others' points - a closed tube`, last.cage.verts.length === pulled.verts.length && last.cage.faces.length === pulled.faces.length + 1 && boundaryEdges(last.cage).length === boundaryEdges(holed).length && selfCrossings(last.cage, 2, 1).length === 0 && sign !== 0, { newPoints: last.cage.verts.length - pulled.verts.length, open: boundaryEdges(last.cage).length });
  }
}
{
  // A bridge beside a bridge: one wider bridge.
  const slab = boxCage([60, 60, 20], 3);
  const at = (g: Cage, x: number, y: number, z: number) => g.faces.findIndex((f) => [x, y, z].every((w, k) => Math.abs(f.reduce((s, v) => s + g.verts[v][k], 0) / 4 - w) < 1));
  const hole = bridgeFaces(slab, at(slab, 0, 0, 20), at(slab, 0, 0, 0))!;
  const wide = bridgeFaces(hole, at(hole, 20, 0, 20), at(hole, 20, 0, 0));
  check("a tunnel beside a tunnel: one tunnel, the wall between them gone", !!wide && isClosed(wide) && windingAgrees(wide) && wide.faces.length === hole.faces.length && wide.verts.length === hole.verts.length, wide ? `${hole.faces.length} → ${wide.faces.length} faces` : "refused");
  const v1 = volume((await after(ff("H1", hole), "H1")).body);
  const r = wide && (await after(ff("H2", wide), "H2"));
  check("... a sound solid with more taken out of it", !!r && !r.err && !!r.body && subShapes(r.body, "SOLID").length === 1 && volume(r.body) < v1 * 0.97, r ? (r.err ?? { v: volume(r.body), v1 }) : "");
  const handle = archBridge(slab, at(slab, -20, -20, 20), at(slab, -20, 20, 20), { arch: 30, segments: 6 })!;
  const both = archBridge(handle, at(handle, 0, -20, 20), at(handle, 0, 20, 20), { arch: 30, segments: 6 });
  check("a handle beside a handle arched the same: one wider handle", !!both && isClosed(both) && windingAgrees(both) && both.faces.length === handle.faces.length + 10 && cageParts(both).length === 1, both ? `${handle.faces.length} → ${both.faces.length} faces` : "refused");
  const vh = volume((await after(ff("G1", handle), "G1")).body);
  const rh = both && (await after(ff("G2", both), "G2"));
  check("... a sound solid, more than one handle's", !!rh && !rh.err && !!rh.body && subShapes(rh.body, "SOLID").length === 1 && volume(rh.body) > vh * 1.01, rh ? (rh.err ?? { v: volume(rh.body), vh }) : "");
}
{
  // A surface bent into a channel and closed over with Connect: a tube with corners. Its open end extended goes on
  // along the tube, not in over the opening.
  const flat = planeCage([60, 60], 4);
  const xz: [number, number][] = [[-30, 35], [-15, 0], [0, 0], [15, 0], [30, 35]];
  const channel: Cage = { ...flat, verts: flat.verts.map((v, i) => [xz[i % 5][0], v[1], xz[i % 5][1]] as Vec3) };
  const sides = borderChains(channel, new Set(boundaryEdges(channel).filter(([a, b]) => a % 5 === b % 5).map(([a, b]) => cageEdgeKey(a, b))));
  const tube = bridgeChains(channel, sides[0], sides[1])!;
  const end = boundaryEdges(tube).filter(([a, b]) => tube.verts[a][1] > 29 && tube.verts[b][1] > 29);
  let cur = tube;
  let edges = end;
  let ok = end.length === 5;
  for (let k = 0; k < 2 && ok; k++) {
    const r = extendBorder(cur, [], edges)!;
    ok = !!r && r.verts.length === 5 && r.verts.every((i) => r.cage.verts[i][1] > 30 + 10 * (k + 1) && xz.some(([x, z]) => Math.abs(r.cage.verts[i][0] - x) < 1e-6 && Math.abs(r.cage.verts[i][2] - z) < 1e-6)) && !selfCrossings(r.cage).length;
    cur = r.cage;
    edges = r.edges;
  }
  check("a channel closed into a tube: its open end extended twice goes straight on along it", ok, cur.verts.slice(tube.verts.length).map((v) => v.map((x) => +x.toFixed(1)).join(" ")));
}
{
  // A neck from a hole whose edge is not flat (two faces next to each other off a ball, a box or a cylinder),
  // extended again: on along the neck, every point, not sideways through it.
  const dir = (a: Vec3, b: Vec3): Vec3 => { const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const l = Math.hypot(...d) || 1; return [d[0] / l, d[1] / l, d[2] / l]; };
  let pairs = 0;
  const bad: string[] = [];
  for (const kind of ["sphere", "box", "cylinder"] as const) {
    const ball = shapeCage(kind, [40, 40, 40], 2);
    for (let f = 0; f < ball.faces.length; f++) for (let g = f + 1; g < ball.faces.length; g++) {
      if (ball.faces[f].filter((v) => ball.faces[g].includes(v)).length !== 2) continue;
      pairs++;
      const holed = deleteFaces(ball, [f, g]);
      const hole = boundaryEdges(holed);
      const neck = extendBorder(holed, [], hole)!;
      for (const pull of [0, 15]) {
        // (Pulled further out first, as one would drag it.)
        const way = dir(holed.verts[hole[0][0]], neck.cage.verts[neck.edges[0][0]]);
        const from: Cage = { ...neck.cage, verts: neck.cage.verts.map((v, i) => (i >= holed.verts.length ? ([v[0] + way[0] * pull, v[1] + way[1] * pull, v[2] + way[2] * pull] as Vec3) : v)) };
        const again = extendBorder(from, [], neck.edges)!;
        const along = again.edges.every(([a, b], k) => [a, b].every((p, j) => { const d = dir(from.verts[neck.edges[k][j]], again.cage.verts[p]); return d[0] * way[0] + d[1] * way[1] + d[2] * way[2] > 0.8; }));
        if (hole.length !== 6 || !along || !sound(again.cage) || again.cage.verts.length !== from.verts.length + 6 || selfCrossings(again.cage, 2, 1).length) bad.push(`${kind} ${f},${g} pulled ${pull}`);
      }
    }
  }
  check("a neck from a hole two faces wide in a ball, a box, a cylinder, extended again (also pulled out first): on along the neck, not through itself", pairs > 100 && !bad.length, bad.length ? bad : pairs);
}
{
  // Two holes that meet at a point (two faces deleted corner to corner): each hole's walls stand on a copy of that
  // point of their own, so no edge has more than two faces and the walls all face one way.
  const sheet = planeCage([60, 60], 4);
  const holed = deleteFaces(sheet, [5, 10]);
  const outer = new Set(boundaryEdges(sheet).map(([a, b]) => cageEdgeKey(a, b)));
  const hole = boundaryEdges(holed).filter(([a, b]) => !outer.has(cageEdgeKey(a, b)));
  const shared = sheet.faces[5].find((v) => sheet.faces[10].includes(v))!;
  const all = extendBorder(holed, [], hole)!;
  check("two holes that meet at a point, all eight edges extended: two tubes, eight new points, a sound cage", hole.length === 8 && sound(all.cage) && all.cage.faces.length === holed.faces.length + 8 && all.cage.verts.length === holed.verts.length + 8 && boundaryEdges(all.cage).length === boundaryEdges(holed).length, { verts: all.cage.verts.length - holed.verts.length, sound: sound(all.cage) });
  for (const round of [false, true]) {
    const built = await after(ff(`C${+round}`, all.cage, { thickness: 2, thickSide: "up", thickRound: round }), `C${+round}`);
    check(`... and it builds with a thickness (${round ? "edge rolled" : "edge square"})`, !built.err && volume(built.body) > 60 * 60 * 2 * 0.8, built.err ?? volume(built.body));
  }
  const at = hole.filter((e) => e.includes(shared));
  const bad: string[] = [];
  for (const e1 of at) {
    for (const e2 of at) {
      if (e1 === e2) continue;
      const r1 = extendBorder(holed, [], [e1])!;
      const r2 = extendBorder(r1.cage, [], [e2]);
      if (!r2 || !sound(r2.cage) || r2.cage.faces.length !== holed.faces.length + 2) bad.push(`${e1} then ${e2}`);
    }
  }
  check("... its four edges at that point, any two of them one after the other: a sound cage each time", at.length === 4 && !bad.length, bad);
  const ring = shapeCage("torus", [40, 40, 12], 2);
  let pair: number[] | null = null;
  for (let i = 0; i < ring.faces.length && !pair; i++) for (let j = i + 1; j < ring.faces.length && !pair; j++) if (ring.faces[i].filter((v) => ring.faces[j].includes(v)).length === 1) pair = [i, j];
  const cut = deleteFaces(ring, pair!);
  const necks = extendBorder(cut, [], boundaryEdges(cut))!;
  check("... the same on a ring: a sound cage", sound(necks.cage) && necks.cage.faces.length === cut.faces.length + 8, necks.cage.faces.length - cut.faces.length);
}
{
  // A tunnel through the corner of a plate one face thick: two of its walls are the plate's own outer faces there,
  // and go with them. The corner's points, on no face any more, go too.
  const plate = (nx: number, ny: number): Cage => {
    const verts: Vec3[] = [];
    const ids = new Map<string, number>();
    const v = (x: number, y: number, z: number) => ids.get(`${x},${y},${z}`) ?? (ids.set(`${x},${y},${z}`, verts.push([x * 10, y * 10, z * 20]) - 1), verts.length - 1);
    const faces: Cage["faces"] = [];
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) faces.push([v(i, j, 1), v(i + 1, j, 1), v(i + 1, j + 1, 1), v(i, j + 1, 1)], [v(i, j, 0), v(i, j + 1, 0), v(i + 1, j + 1, 0), v(i + 1, j, 0)]);
    for (let i = 0; i < nx; i++) faces.push([v(i, 0, 0), v(i + 1, 0, 0), v(i + 1, 0, 1), v(i, 0, 1)], [v(i + 1, ny, 0), v(i, ny, 0), v(i, ny, 1), v(i + 1, ny, 1)]);
    for (let j = 0; j < ny; j++) faces.push([v(0, j + 1, 0), v(0, j, 0), v(0, j, 1), v(0, j + 1, 1)], [v(nx, j, 0), v(nx, j + 1, 0), v(nx, j + 1, 1), v(nx, j, 1)]);
    return { verts, faces };
  };
  for (const [nx, ny, left] of [[3, 3, 30], [2, 1, 8]] as const) {
    const flat = plate(nx, ny);
    for (const [how, r] of [["straight", bridgeFaces(flat, 0, 1)], ["as the tool makes it", archBridge(flat, 0, 1, { arch: 0, segments: 1 })]] as const) {
      check(`a tunnel through the corner cell of a plate ${nx} x ${ny}, one face thick (${how}): no point left on no face, one piece`, !!r && sound(r) && isClosed(r) && r.verts.length === left && new Set(vertPieces(r)).size === 1, r ? { points: r.verts.length, used: new Set(r.faces.flat()).size } : "refused");
    }
  }
  const cut = bridgeFaces(plate(3, 3), 0, 1)!;
  const built = await after(ff("PC", cut), "PC");
  check("... and it builds: one solid", !built.err && !!built.body && subShapes(built.body, "SOLID").length === 1, built.err);
}
{
  // Connect between two pieces of one freeform: a floor and a second surface beside it, lying or standing, its
  // front the same way as the floor's or the other way. Joined so the faces agree either way.
  const floor = planeCage([40, 40], 2);
  const join = (place: (v: Vec3) => Vec3, onFloor: (p: Vec3) => boolean, onOther: (p: Vec3) => boolean) => {
    const { cage } = addCage(floor, { ...floor, verts: floor.verts.map(place) });
    const o = floor.verts.length;
    const chosen = boundaryEdges(cage).filter(([p, q]) => (p < o && q < o ? [p, q].every((i) => onFloor(cage.verts[i])) : [p, q].every((i) => onOther(cage.verts[i]))));
    const runs = borderChains(cage, new Set(chosen.map(([p, q]) => cageEdgeKey(p, q))));
    return { cage, runs, next: connectChains(cage, runs[0], runs[1]), back: connectChains(cage, runs[1], runs[0]) };
  };
  const vols: Record<string, number[]> = {};
  for (const [name, like, place, onFloor, onOther] of [
    ["a wall behind the floor", "wall", (v: Vec3): Vec3 => [v[0], 30, v[1] + 30], (p: Vec3) => p[1] > 19.9, (p: Vec3) => p[2] < 10.1],
    ["a wall behind the floor, facing the other way", "wall", (v: Vec3): Vec3 => [v[0], 30, -v[1] + 30], (p: Vec3) => p[1] > 19.9, (p: Vec3) => p[2] < 10.1],
    ["a surface beside the floor", "flat", (v: Vec3): Vec3 => [v[0] + 50, v[1], v[2]], (p: Vec3) => p[0] > 19.9, (p: Vec3) => p[0] < 30.1],
    ["a surface beside the floor, turned over", "flat", (v: Vec3): Vec3 => [-v[0] + 50, v[1], -v[2]], (p: Vec3) => p[0] > 19.9, (p: Vec3) => p[0] < 30.1],
  ] as const) {
    const { cage, runs, next, back } = join(place, onFloor, onOther);
    const ok = runs.length === 2 && typeof next !== "string" && typeof back !== "string";
    check(`Connect, ${name}: one piece, a sound cage (picked in either order)`, ok && [next, back].every((c) => sound(c as Cage) && (c as Cage).faces.length === cage.faces.length + 2 && cageParts(c as Cage).length === 1), ok ? "" : [next, back].map((c) => (typeof c === "string" ? c : "made")));
    if (!ok) continue;
    for (const round of [true, false]) {
      const id = `K${Object.keys(vols).length}${+round}${vols[`${like}${+round}`]?.length ?? 0}`;
      const built = await after(ff(id, next as Cage, { surface: true, thickness: 2, thickSide: "up", thickRound: round }), id);
      (vols[`${like}${+round}`] ??= []).push(built.err ? 0 : volume(built.body));
      check(`... with a thickness of 2 (${round ? "edge rolled" : "edge square"}): builds, a wall of the whole surface`, !built.err && volume(built.body) > 40 * 90 * 2 * 0.8, built.err ?? volume(built.body));
    }
  }
  check("... facing the other way or not: as much material either way", Object.values(vols).every(([a, b]) => a > 0 && near(a, b, a * 0.02)), vols);
  // A shape with a hole in it and a surface with one, facing against it: the surface is the one turned over.
  const holedBox = deleteFaces(box, [box.faces.findIndex((f) => f.every((i) => box.verts[i][2] === 40 && box.verts[i][0] <= 0 && box.verts[i][1] <= 0))]);
  const lid = deleteFaces(planeCage([60, 60], 3), [4]);
  for (const over of [false, true]) {
    const placed: Cage = { ...lid, verts: lid.verts.map((v) => [(over ? -1 : 1) * v[0] * 2 - 10, v[1] * 2 - 10, 70] as Vec3) };
    const { cage } = addCage(holedBox, placed);
    const o = holedBox.verts.length;
    const outer = new Set(boundaryEdges(placed).filter(([p, q]) => [p, q].every((i) => Math.max(Math.abs(placed.verts[i][0] + 10), Math.abs(placed.verts[i][1] + 10)) > 59)).map(([p, q]) => cageEdgeKey(p + o, q + o)));
    const rims = borderChains(cage, new Set(boundaryEdges(cage).map(([p, q]) => cageEdgeKey(p, q)).filter((k) => !outer.has(k))));
    const r = rims.length === 2 ? connectChains(cage, rims[1], rims[0]) : "touch";
    const kept = typeof r !== "string" && holedBox.faces.every((f, i) => f.every((v, k) => r.faces[i][k] === v));
    check(`Connect, a box's hole to a hole in a surface above it${over ? " turned over" : ""}: joined, the box's faces left as they were`, typeof r !== "string" && sound(r) && kept, typeof r === "string" ? r : { kept });
  }
  // One piece joined to itself turned over: refused.
  const strip = planeCage([60, 20], 3);
  const twisted: Cage = { ...strip, verts: strip.verts.map((v) => { const t = (Math.PI * (v[0] + 30)) / 60; return [v[0], v[1] * Math.cos(t) - 20 * Math.sin(t), v[1] * Math.sin(t) + 20 * (1 - Math.cos(t))] as Vec3; }) };
  for (const [name, c, want] of [["a flat strip's two ends", strip, "made"], ["the two ends of a strip with a half twist in it", twisted, "twist"]] as const) {
    const ends = borderChains(c, new Set(boundaryEdges(c).filter(([p, q]) => Math.abs(strip.verts[p][0]) > 29.9 && Math.abs(strip.verts[q][0]) > 29.9).map(([p, q]) => cageEdgeKey(p, q))));
    const r = connectChains(c, ends[0], ends[1]);
    check(`Connect, ${name}: ${want === "made" ? "a band, a sound cage" : "refused (it would be joined to itself turned over)"}`, ends.length === 2 && (want === "made" ? typeof r !== "string" && sound(r) : r === "twist"), typeof r === "string" ? r : "made");
  }
}
{
  // Connect on the two sides of the same faces: refused, no face laid on a face.
  const one = planeCage([20, 20], 1);
  const es = boundaryEdges(one);
  const across = es.find(([a, b]) => !es[0].includes(a) && !es[0].includes(b))!;
  const sides = borderChains(one, new Set([es[0], across].map(([a, b]) => cageEdgeKey(a, b))));
  check("Connect, two opposite edges of a surface of one face: refused, the face is between them already", sides.length === 2 && connectChains(one, sides[0], sides[1]) === "over", sides.length === 2 ? String(typeof connectChains(one, sides[0], sides[1])) : sides.length);
  let long = extendBorder(one, [], [es[0]])!;
  long = extendBorder(long.cage, [], long.edges)!;
  const ends = new Set([cageEdgeKey(across[0], across[1]), cageEdgeKey(long.edges[0][0], long.edges[0][1])]);
  const rows = borderChains(long.cage, new Set(boundaryEdges(long.cage).map(([a, b]) => cageEdgeKey(a, b)).filter((k) => !ends.has(k))));
  const r = rows.length === 2 ? connectChains(long.cage, rows[0], rows[1]) : "touch";
  check("... the two long sides of a strip three faces long, one wide: refused too", long.cage.faces.length === 3 && rows.length === 2 && rows.every((c) => c.verts.length === 4) && r === "over", typeof r === "string" ? r : "made");
  const endRuns = borderChains(long.cage, ends);
  const band = connectChains(long.cage, endRuns[0], endRuns[1]);
  check("... its two ends: still joined (a band)", typeof band !== "string" && sound(band) && band.faces.length === 4, typeof band === "string" ? band : "");
}
// Shell on a freeform of several pieces, a face picked: all of it hollowed, open at the picked face. (Only the
// piece with the picked face was: a ball beside a box stayed solid, and one run into the box filled the box's
// hollow and lost all of itself that stood outside the box - with nothing said.)
{
  // Is the body solid at a point (a cube of 0.4 round it)?
  const solidAt = (b: Shape3D, p: Vec3) => volume((b.clone() as any).intersect(makeBaseBox(0.4, 0.4, 0.4).translate([p[0], p[1], p[2] - 0.2])) as Shape3D) > 0.03;
  const picks = (b: Shape3D, ok: (c: Vec3, n: Vec3) => boolean) => {
    let best: { c: Vec3; n: Vec3; p: Vec3 } | null = null;
    for (const f of b.faces) {
      const c = f.center.toTuple() as Vec3;
      const m = f.normalAt().toTuple() as Vec3;
      const n = m.map((x) => x / Math.hypot(...m)) as Vec3;
      if (ok(c, n) && (!best || c[2] > best.c[2])) best = { c, n, p: f.pointOnSurface(0.5, 0.5).toTuple() as Vec3 };
    }
    return best!;
  };
  // (A point 1 inside the face's middle: in its wall, if it has one.)
  const behind = (x: { p: Vec3; n: Vec3 }): Vec3 => [x.p[0] - x.n[0], x.p[1] - x.n[1], x.p[2] - x.n[2]];
  const shell = (faces: { c: Vec3; n: Vec3 }[]) => ({ id: "sh", name: "sh", type: "shell", body: "T", faces: faces.map((x) => ({ body: "T", center: x.c, normal: x.n, area: 0 })), thickness: 2 }) as unknown as Feature;
  const at = (b: Shape3D, ps: Vec3[]) => ps.map((q) => (solidAt(b, q) ? "#" : ".")).join("");
  for (const dx of [100, 25]) {
    // (The ball half a millimetre up: as tall as the box and its top and bottom level with the box's, the two run
    // into each other are refused by Shell.)
    const cage = addCage(box, moved(ball, [dx, 0, 0.5])).cage;
    const pre = (await after(ff("T", cage), "T")).body!;
    const v0 = volume(pre);
    const top = picks(pre, (c, n) => n[2] > 0.9 && Math.abs(c[0]) < 10);
    const r = await after([...ff("T", cage), shell([top])], "T");
    const b = r.body!;
    const h = !r.errors.length && b ? health(b) : null;
    const [lo, hi] = b.boundingBox.bounds;
    const name = dx === 100 ? "a box and a ball apart" : "a box and a ball run into each other";
    check(`${name}, shelled 2 with the box's top picked: sound, ${dx === 100 ? "two solids" : "one solid"}, as far out as it was`, !!h && h.healthy && h.solids === (dx === 100 ? 2 : 1) && volume(b) < 0.4 * v0 && near(lo[0], -20, 0.2) && near(hi[0], dx + 20, 0.2), { errors: r.errors, solids: h?.solids, v: volume(b), v0, x: [lo[0], hi[0]] });
    // The box: hollow, its walls 2 thick, open at the top. The ball: hollow, its wall 2 thick.
    check("... the box is hollow, its far wall and floor stand, its top is open", at(b, [[0, 0, 20], [-19, 0, 20], [-17, 0, 20], [0, 0, 1], [0, 0, 3], behind(top)]) === ".#.#..", at(b, [[0, 0, 20], [-19, 0, 20], [-17, 0, 20], [0, 0, 1], [0, 0, 3], behind(top)]));
    check("... the ball is hollow too, its far wall stands", at(b, [[dx, 0, 20], [dx + 19, 0, 20], [dx + 17, 0, 20], [dx, 0, 1], [dx, 0, 3]]) === ".#.#.", at(b, [[dx, 0, 20], [dx + 19, 0, 20], [dx + 17, 0, 20], [dx, 0, 1], [dx, 0, 3]]));
    // Run into each other: the hollows are one - no wall of the ball in the box's hollow, none of the box's in the ball's.
    if (dx === 25) check("... neither's wall stands in the other's hollow", at(b, [[6, 0, 20], [19, 0, 20], [12, 0, 20]]) === "...", at(b, [[6, 0, 20], [19, 0, 20], [12, 0, 20]]));
    if (dx === 100) {
      const cap = picks(pre, (c) => Math.abs(c[0] - dx) < 20);
      check("... the ball is closed where none of its faces was picked", solidAt(b, behind(cap)));
      const r2 = await after([...ff("T", cage), shell([top, cap])], "T");
      const b2 = r2.body!;
      check("a face of each picked: both open there, both hollow, sound", !r2.errors.length && health(b2).healthy && at(b2, [behind(top), behind(cap), [0, 0, 20], [dx, 0, 20], [0, 0, 1], [dx, 0, 1]]) === "....##", { errors: r2.errors, at: at(b2, [behind(top), behind(cap), [0, 0, 20], [dx, 0, 20], [0, 0, 1], [dx, 0, 1]]) });
    }
  }
  // One piece: as before (its picked face dropped, the rest thickened inward).
  const alone = (await after(ff("T", box), "T")).body!;
  const topA = picks(alone, (c, n) => n[2] > 0.9 && Math.abs(c[0]) < 10);
  const r1 = await after([...ff("T", box), shell([topA])], "T");
  check("a freeform of one piece shelled with its top picked: hollow, open at the top", !r1.errors.length && health(r1.body!).healthy && at(r1.body!, [[0, 0, 20], [-19, 0, 20], [0, 0, 1], behind(topA)]) === ".##.", { errors: r1.errors, at: at(r1.body!, [[0, 0, 20], [-19, 0, 20], [0, 0, 1], behind(topA)]) });
  // A copy in a pattern, shelled: as the freeform itself. (Taken for a plain body, it failed: "Shell didn't work on
  // this shape".)
  {
    const cage = addCage(box, moved(ball, [25, 0, 0.5])).cage;
    const row = { id: "row", name: "row", type: "transform", bodies: ["T"], copy: false, op: { kind: "linear", dir: [0, 1, 0], spacing: 80, count: 2 } } as unknown as Feature;
    const pre = (await after([...ff("T", cage), row], "row:T:0")).body!;
    const top = picks(pre, (c, n) => n[2] > 0.9 && Math.abs(c[0]) < 10);
    const sh = { ...shell([top]), body: "row:T:0", faces: [{ body: "row:T:0", center: top.c, normal: top.n, area: 0 }] } as unknown as Feature;
    const r = await after([...ff("T", cage), row, sh], "row:T:0");
    const ps: Vec3[] = [behind(top), [-19, 80, 20], [0, 80, 20], [0, 80, 1], [25, 80, 20], [44, 80, 20]];
    check("a box and a ball run into each other, in a row of two, the copy shelled: sound, hollow, open at the top", !r.errors.length && !!r.body && health(r.body).healthy && at(r.body, ps) === ".#.#.#", { errors: r.errors, at: r.body && at(r.body, ps) });
  }
}
done();
