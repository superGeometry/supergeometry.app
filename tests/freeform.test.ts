// Run: npx tsx tests/freeform.test.ts - cages, subdivision and the cage → solid conversion.
import assert from "node:assert/strict";
import opencascade from "replicad-opencascadejs";
import { measureVolume, setOC, type Shape3D } from "replicad";
import { fillHole, refineCage, boundaryEdges, boxCage, bridgeLoops, cageEdgeKey, cageEdges, cylinderCage, deleteFaces, fillLoop, holeLoops, isClosed, planeCage, sphereCage, subdivide } from "../src/freeform/cage";
import { cageToShape } from "../src/kernel/freeform";
import { evalSurface, interpolateGrid } from "../src/freeform/bspline";
import { detachFreeformCopy, freeformBodies } from "../src/doc/freeformCopies";
import { connectEdges } from "../src/doc/freeformConnect";
import { applyFreeformEdits, cageKey } from "../src/doc/freeformEdits";
import { borderEdgeMids, shapeCage } from "../src/freeform/cage";
import type { Vec3 } from "../src/doc/types";
import { emptyDoc, type Feature } from "../src/doc/types";

setOC(await (opencascade as unknown as () => Promise<any>)());

const checks: [string, () => string][] = [
  ["cages are closed (box, cylinder, sphere) / open (plane)", () => {
    assert.ok(isClosed(boxCage()));
    assert.ok(isClosed(cylinderCage()));
    assert.ok(isClosed(sphereCage()));
    assert.ok(!isClosed(planeCage()));
    return `box ${boxCage().verts.length} pts, cylinder ${cylinderCage().faces.length} faces`;
  }],
  ["subdivision: every face becomes a 9×9 grid sharing its borders", () => {
    const s = subdivide(boxCage(), 3);
    assert.equal(s.n, 8);
    assert.equal(s.grids.length, 24);
    // Euler characteristic of a closed surface: V − E + F = 2.
    const F = s.grids.length * 64;
    const E = (F * 4) / 2;
    assert.equal(s.points.length - E + F, 2);
    return `${s.points.length} points`;
  }],
  ["patch surfaces pass through their grid points", () => {
    const s = subdivide(sphereCage(40), 3);
    const g = s.grids[5].map((row) => row.map((i) => s.points[i]));
    const poles = interpolateGrid(g);
    let worst = 0;
    for (let i = 0; i <= 8; i++)
      for (let j = 0; j <= 8; j++) {
        const q = evalSurface(poles, i / 8, j / 8);
        worst = Math.max(worst, Math.hypot(q[0] - g[i][j][0], q[1] - g[i][j][1], q[2] - g[i][j][2]));
      }
    assert.ok(worst < 1e-9, `off by ${worst}`);
    return `max error ${worst.toExponential(1)}`;
  }],
  ["sphere cage → near-spherical solid of ~diameter 40", () => {
    const solid = cageToShape(sphereCage(40));
    const v = measureVolume(solid);
    const ideal = (4 / 3) * Math.PI * 20 ** 3;
    const bb = solid.boundingBox;
    assert.ok(Math.abs(v - ideal) / ideal < 0.12, `volume ${v} vs ${ideal}`);
    return `vol ${v.toFixed(0)} (sphere ${ideal.toFixed(0)}), ${solid.faces.length} faces, size ${bb.width.toFixed(1)}`;
  }],
  ["box cage → closed solid", () => {
    const solid = cageToShape(boxCage([40, 40, 40], 2));
    const v = measureVolume(solid);
    assert.ok(v > 20000 && v < 64000, `volume ${v}`);
    return `vol ${v.toFixed(0)}, ${solid.faces.length} faces`;
  }],
  ["cylinder cage → closed solid", () => {
    const solid = cageToShape(cylinderCage(40, 40));
    const v = measureVolume(solid);
    assert.ok(v > 20000, `volume ${v}`);
    return `vol ${v.toFixed(0)}`;
  }],
  ["moving a cage point bulges the shape", () => {
    const c = sphereCage(40);
    const top = c.verts.reduce((best, p, i) => (p[2] > c.verts[best][2] ? i : best), 0);
    const before = cageToShape(c).boundingBox.depth;
    c.verts[top] = [c.verts[top][0], c.verts[top][1], c.verts[top][2] + 20];
    const after = cageToShape(c).boundingBox.depth;
    assert.ok(after > before + 5, `${before} → ${after}`);
    return `height ${before.toFixed(1)} → ${after.toFixed(1)}`;
  }],
  ["plane surface thickened up / down / both → solids of the same volume", () => {
    const vols = (["up", "down", "both"] as const).map((side) => {
      const s = cageToShape(planeCage([60, 60], 4), 3, { thickness: 2, side });
      const bb = s.boundingBox;
      return { v: measureVolume(s), zmin: bb.bounds[0][2], zmax: bb.bounds[1][2] };
    });
    for (const x of vols) assert.ok(Math.abs(x.v - vols[0].v) / vols[0].v < 0.02 && x.v > 1000, JSON.stringify(vols));
    assert.ok(vols[0].zmin > -0.01 && vols[1].zmax < 0.01 && vols[2].zmin < -0.9 && vols[2].zmax > 0.9, JSON.stringify(vols));
    return vols.map((x) => `${x.v.toFixed(0)} [${x.zmin.toFixed(1)}…${x.zmax.toFixed(1)}]`).join(", ");
  }],
  ["delete a face, then fill the hole again → closed solid", () => {
    const box = boxCage([40, 40, 40], 2);
    const holed = deleteFaces(box, [0]);
    assert.ok(!isClosed(holed));
    const rim = new Set(boundaryEdges(holed).map(([a, b]) => cageEdgeKey(a, b)));
    const loops = holeLoops(holed, rim);
    assert.equal(loops.length, 1);
    const filled = fillLoop(holed, loops[0])!;
    assert.ok(isClosed(filled));
    const v = measureVolume(cageToShape(filled));
    assert.ok(v > 0, `volume ${v}`);
    return `hole of ${loops[0].length} edges filled, vol ${v.toFixed(0)}`;
  }],
  ["two facing holes bridged → closed (tunnel)", () => {
    // Box, 3 per side: remove the middle top and middle bottom quads → a hole through.
    const box = boxCage([40, 40, 40], 3);
    const holed = deleteFaces(box, [4, 13]);
    const loops = holeLoops(holed, new Set(boundaryEdges(holed).map(([a, b]) => cageEdgeKey(a, b))));
    assert.equal(loops.length, 2);
    const tube = bridgeLoops(holed, loops[0], loops[1])!;
    assert.ok(isClosed(tube));
    const solid = cageToShape(tube);
    const full = measureVolume(cageToShape(box));
    // A real hole through: less than the full box, but most of it is still there.
    assert.ok(measureVolume(solid) > full * 0.5 && measureVolume(solid) < full * 0.97, `volume ${measureVolume(solid)} vs box ${full}`);
    return `${tube.faces.length} faces, vol ${measureVolume(solid).toFixed(0)}`;
  }],
  ["plane cage → open surface (a shell, no volume)", () => {
    const sheet = cageToShape(planeCage([60, 60], 4)) as Shape3D;
    assert.equal(sheet.faces.length, 16);
    return `${sheet.faces.length} faces, ${cageEdges(planeCage()).length} cage edges`;
  }],
  ["a copy of a freeform becomes its own freeform (and a copy of that copy follows)", () => {
    const cage = planeCage([60, 60], 4);
    const doc = {
      ...emptyDoc(),
      features: [
        { id: "ff", name: "Freeform", type: "freeform", cage, surface: true },
        { id: "c1", name: "Copy 01", type: "transform", bodies: ["ff"], copy: true, op: { kind: "move", translate: [0, 0, 40], rotate: { origin: [0, 0, 0], axis: [0, 0, 1], angle: 90 } } },
        { id: "c2", name: "Copy 02", type: "transform", bodies: ["c1:ff:0"], copy: true, op: { kind: "move", translate: [0, 0, 50] } },
      ] as Feature[],
      names: { "c1:ff:0": "Lid", "c2:c1:ff:0:0": "Top" },
    };
    const before = freeformBodies(doc.features);
    const out = detachFreeformCopy(doc, "c1:ff:0", "ff2")!;
    assert.ok(out);
    const f = out.doc.features;
    assert.deepEqual(f.map((x) => x.id), ["ff", "ff2", "c2"]);
    const own = f[1] as Extract<Feature, { type: "freeform" }>;
    // The new cage sits where the copy was (turned 90° about z, 40 up).
    const p = own.cage.verts[0];
    const q = cage.verts[0];
    assert.ok(Math.hypot(p[0] + q[1], p[1] - q[0], p[2] - 40) < 1e-9, JSON.stringify([p, q]));
    // The original is untouched; the second copy now copies the new freeform.
    assert.deepEqual((f[0] as typeof own).cage.verts, cage.verts);
    assert.deepEqual((f[2] as Extract<Feature, { type: "transform" }>).bodies, ["ff2"]);
    assert.equal(out.doc.names["ff2"], "Lid");
    assert.equal(out.doc.names["c2:ff2:0"], "Top");
    // Same shapes as before: the top copy lands where it did.
    const after = freeformBodies(f);
    const top0 = before.get("c2:c1:ff:0:0")!;
    const top1 = after.get("c2:ff2:0")!;
    const at = (t: typeof top0, v: number[]) => [0, 1, 2].map((r) => t.m[r * 4] * v[0] + t.m[r * 4 + 1] * v[1] + t.m[r * 4 + 2] * v[2] + t.m[r * 4 + 3]);
    const a = at(top0, top0.feature.cage.verts[5]);
    const b = at(top1, top1.feature.cage.verts[5]);
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-9);
    // Linked copies stay copies.
    const linked = { ...doc, features: doc.features.map((x) => (x.id === "c1" ? { ...x, link: true } : x)) as Feature[] };
    assert.equal(detachFreeformCopy(linked, "c1:ff:0", "ff3"), null);
    return `${f.length} steps, copy cage ${own.cage.verts.length} pts`;
  }],
  ["a copy made its own freeform stays see-through, in its Items folder and in its History group", () => {
    const doc = {
      ...emptyDoc(),
      features: [
        { id: "ff", name: "Freeform", type: "freeform", cage: planeCage([60, 60], 4), surface: true },
        { id: "c1", name: "Copy 01", type: "transform", bodies: ["ff"], copy: true, op: { kind: "move", translate: [0, 0, 40] } },
      ] as Feature[],
      colors: { "c1:ff:0": "#ff0000" },
      opacity: { "c1:ff:0": 0.4 },
      folders: [{ id: "fo", name: "Lids", items: ["c1:ff:0"] }],
      historyGroups: [{ id: "g", name: "Shape", steps: ["ff", "c1"] }],
    };
    const out = detachFreeformCopy(doc, "c1:ff:0", "ff2")!.doc;
    assert.equal(out.colors?.["ff2"], "#ff0000");
    assert.equal(out.opacity?.["ff2"], 0.4);
    assert.deepEqual(out.folders?.[0].items, ["ff2"]);
    assert.deepEqual(out.historyGroups?.[0].steps, ["ff", "ff2"]);
    // A copy step of two bodies stays, the new freeform just after it: in the group too.
    const two = { ...doc, features: [doc.features[0], { ...doc.features[0], id: "ff9" }, { ...doc.features[1], bodies: ["ff", "ff9"] }] as Feature[], historyGroups: [{ id: "g", name: "Shape", steps: ["ff", "ff9", "c1"] }] };
    const out2 = detachFreeformCopy(two, "c1:ff:0", "ff2")!.doc;
    assert.deepEqual(out2.features.map((x) => x.id), ["ff", "ff9", "c1", "ff2"]);
    assert.deepEqual(out2.historyGroups?.[0].steps, ["ff", "ff9", "c1", "ff2"]);
    return "kept";
  }],
  ["refining a cage keeps the shape; an odd hole is filled after refining", () => {
    const box = boxCage([40, 40, 40], 2);
    const fine = refineCage(box);
    assert.equal(fine.faces.length, box.faces.length * 4);
    const v0 = measureVolume(cageToShape(box));
    const v1 = measureVolume(cageToShape(fine));
    assert.ok(Math.abs(v1 - v0) / v0 < 0.01, `volume ${v0} → ${v1}`);
    // A 3-edge hole (a corner of a box-like cage cut by hand): faces around a corner gone,
    // rim walked as 3 cage points (the even-hole rule refuses it).
    const holed = deleteFaces(box, [0]);
    const loop = holeLoops(holed, new Set(boundaryEdges(holed).map(([a, b]) => cageEdgeKey(a, b))))[0];
    const tri = [loop[0], loop[1], loop[2]];
    assert.equal(fillLoop(holed, tri), null);
    const even = fillHole(holed, loop)!;
    assert.ok(isClosed(even.cage) && !even.refined);
    return `${fine.faces.length} faces, volume ${v0.toFixed(0)} → ${v1.toFixed(0)}`;
  }],
  ["connect: two stacked surfaces with a hole each → one surface with a tube between", () => {
    const sheet = (z: number) => {
      const c = planeCage([60, 60], 3);
      return deleteFaces({ faces: c.faces, verts: c.verts.map((v) => [v[0], v[1], z] as [number, number, number]) }, [4]);
    };
    const lo = sheet(0);
    const hi = sheet(30);
    const doc = {
      ...emptyDoc(),
      features: [
        { id: "lo", name: "Lower", type: "freeform", cage: lo, surface: true },
        { id: "hi", name: "Upper", type: "freeform", cage: hi, surface: true },
        { id: "mv", name: "Move", type: "transform", bodies: ["hi"], copy: false, op: { kind: "move", translate: [0, 0, 10] } },
      ] as Feature[],
    };
    // Pick the hole rims as a user would: the middle of each rim edge on the surface.
    const rim = (c: typeof lo, dz: number, body: string) => borderEdgeMids(c).filter((m) => Math.hypot(m.at[0], m.at[1]) < 15).map((m) => ({ body, mid: [m.at[0], m.at[1], m.at[2] + dz] as [number, number, number] }));
    const picks = [...rim(lo, 0, "lo"), ...rim(hi, 10, "hi")];
    assert.equal(picks.length, 8);
    const out = connectEdges(doc, picks);
    assert.ok("doc" in out, "error" in out ? out.error : "");
    const f = out.doc.features;
    assert.deepEqual(f.map((x) => x.id), ["hi", "mv"]);
    const merged = f[0] as Extract<Feature, { type: "freeform" }>;
    assert.equal(merged.cage.faces.length, 8 + 8 + 4);
    // The lower sheet kept its place: stored so that after the move it is back at z = 0.
    assert.ok(merged.cage.verts.some((v) => Math.abs(v[2] + 10) < 1e-9) && merged.cage.verts.some((v) => Math.abs(v[2] - 30) < 1e-9));
    const shape = cageToShape(merged.cage) as Shape3D;
    assert.equal(shape.faces.length, 20);
    return `${merged.cage.faces.length} cage faces`;
  }],
  ["connect: two edges of one surface → a new quad between them", () => {
    const c = planeCage([40, 40], 2);
    const bent = { faces: c.faces, verts: c.verts.map((v) => [v[0], v[1], v[1] > 0 ? 0 : 0] as [number, number, number]) };
    // A strip with a gap: drop the middle row's faces? Use two opposite borders of one sheet folded up.
    const doc = { ...emptyDoc(), features: [{ id: "s", name: "S", type: "freeform", cage: bent, surface: true }] as Feature[] };
    const mids = borderEdgeMids(bent);
    const left = mids.find((m) => m.at[0] < -19 && m.at[1] > 0)!;
    const right = mids.find((m) => m.at[0] > 19 && m.at[1] > 0)!;
    const out = connectEdges(doc, [{ body: "s", mid: left.at }, { body: "s", mid: right.at }]);
    assert.ok("doc" in out, "error" in out ? out.error : "");
    const ff = out.doc.features[0] as Extract<Feature, { type: "freeform" }>;
    assert.equal(ff.cage.faces.length, 5);
    // Different counts are refused with a reason.
    const bad = connectEdges(doc, [{ body: "s", mid: left.at }, { body: "s", mid: right.at }, { body: "s", mid: mids.find((m) => m.at[0] > 19 && m.at[1] < 0)!.at }]);
    assert.ok("error" in bad);
    return `${ff.cage.faces.length} faces; uneven: ${"error" in bad ? bad.error : ""}`;
  }],
  ["connect: the sharp edges of both surfaces stay sharp", () => {
    const sheet = (x: number) => {
      const c = planeCage([40, 40], 2, [x, 0, 0]);
      // The middle line across, sharp.
      return { ...c, creases: [[3, 4], [4, 5]] as [number, number][] };
    };
    const a = sheet(0);
    const b = sheet(60);
    const doc = { ...emptyDoc(), features: [{ id: "a", name: "A", type: "freeform", cage: a, surface: true }, { id: "b", name: "B", type: "freeform", cage: b, surface: true }] as Feature[] };
    const at = (c: typeof a, body: string, x: number) => borderEdgeMids(c).filter((m) => Math.abs(m.at[0] - x) < 1e-6).map((m) => ({ body, mid: m.at }));
    const out = connectEdges(doc, [...at(a, "a", 20), ...at(b, "b", 40)]);
    assert.ok("doc" in out, "error" in out ? out.error : "");
    const merged = out.doc.features.find((f) => f.id === out.body) as Extract<Feature, { type: "freeform" }>;
    assert.equal(merged.cage.creases?.length, 4, "sharp edges of the two surfaces joined");
    const one = connectEdges({ ...doc, features: [doc.features[0]] }, [...at(a, "a", 20), ...at(a, "a", -20)]);
    assert.ok("doc" in one, "error" in one ? one.error : "");
    assert.equal((one.doc.features[0] as Extract<Feature, { type: "freeform" }>).cage.creases?.length, 2, "sharp edges of one surface made a tube");
    return `${merged.cage.creases?.length} sharp edges kept`;
  }],
  ["connect: a surface with a thickness joined to a later one without keeps its thickness, on its side", () => {
    const out: string[] = [];
    for (const mirrored of [false, true]) {
      const a = planeCage([40, 40], 2, mirrored ? [60, 0, 0] : [0, 0, 0]);
      const b = planeCage([40, 40], 2, [60, 0, 0]);
      const features = [
        { id: "a", name: "A", type: "freeform", cage: a, surface: true, thickness: 2, thickSide: "down" },
        // (Mirrored across x = 30: from 40..80 to -20..20, its faces then run the other way round.)
        ...(mirrored ? [{ id: "m", name: "Mirror", type: "transform", bodies: ["a"], copy: false, op: { kind: "mirror", plane: { origin: [30, 0, 0], normal: [1, 0, 0], xDir: [0, 1, 0] } } }] : []),
        { id: "b", name: "B", type: "freeform", cage: b, surface: true },
      ] as Feature[];
      const doc = { ...emptyDoc(), features };
      const mids = (c: typeof a, body: string, x: number, flip: boolean) => borderEdgeMids(c).map((m) => [flip ? 60 - m.at[0] : m.at[0], m.at[1], m.at[2]] as [number, number, number]).filter((p) => Math.abs(p[0] - x) < 1e-6).map((mid) => ({ body, mid }));
      const r = connectEdges(doc, [...mids(a, "a", 20, mirrored), ...mids(b, "b", 40, false)]);
      assert.ok("doc" in r, "error" in r ? r.error : "");
      const merged = r.doc.features.find((f) => f.id === r.body) as Extract<Feature, { type: "freeform" }>;
      assert.equal(merged.thickness, 2, "thickness of the earlier surface");
      // Down on the earlier one as it was built: on the joined one, the same side.
      assert.equal(merged.thickSide, "down", "its side");
      out.push(`${mirrored ? "mirrored" : "plain"}: ${merged.thickness} ${merged.thickSide}`);
    }
    return out.join(", ");
  }],
  ["connect: the later surface's wall stays on its side when its faces are turned round to join up (or the other is mirrored)", () => {
    const out: string[] = [];
    for (const [what, mirrored, down] of [["wound the other way", false, true], ["beside a mirrored one", true, false], ["both", true, true]] as const) {
      const a = planeCage([40, 40], 2, mirrored ? [60, 0, 0] : [0, 0, 0]);
      const b = planeCage([40, 40], 2, [60, 0, 0]);
      // (Its faces wound looking down: Up puts its wall under it.)
      if (down) b.faces = b.faces.map((f) => [f[0], f[3], f[2], f[1]]);
      const features = [
        { id: "a", name: "A", type: "freeform", cage: a, surface: true },
        ...(mirrored ? [{ id: "m", name: "Mirror", type: "transform", bodies: ["a"], copy: false, op: { kind: "mirror", plane: { origin: [30, 0, 0], normal: [1, 0, 0], xDir: [0, 1, 0] } } }] : []),
        { id: "b", name: "B", type: "freeform", cage: b, surface: true, thickness: 2, thickSide: "up" },
      ] as Feature[];
      const mids = (c: typeof a, body: string, x: number, flip: boolean) => borderEdgeMids(c).map((m) => [flip ? 60 - m.at[0] : m.at[0], m.at[1], m.at[2]] as [number, number, number]).filter((p) => Math.abs(p[0] - x) < 1e-6).map((mid) => ({ body, mid }));
      const r = connectEdges({ ...emptyDoc(), features }, [...mids(a, "a", 20, mirrored), ...mids(b, "b", 40, false)]);
      assert.ok("doc" in r, "error" in r ? r.error : "");
      const merged = r.doc.features.find((f) => f.id === r.body) as Extract<Feature, { type: "freeform" }>;
      // Which way its faces look now, at one of its own (the first face of B, after A's 4 faces and 9 points).
      const f = merged.cage.faces.find((q) => q.every((v) => v >= 9))!;
      const [p, q, w, t] = f.map((v) => merged.cage.verts[v]);
      const nz = (w[0] - p[0]) * (t[1] - q[1]) - (w[1] - p[1]) * (t[0] - q[0]);
      const below = (nz > 0) === (merged.thickSide === "down");
      assert.equal(below, down, `${what}: the wall ${down ? "under" : "over"} it as before`);
      out.push(`${what}: ${merged.thickSide}`);
    }
    return out.join(", ");
  }],
  ["connect: a point moved by a variable stays where the variable put it", () => {
    const c = planeCage([40, 40], 2);
    // The middle point up by a variable: 10 now, 0 when the cage was kept.
    const f = { id: "s", name: "S", type: "freeform", cage: c, surface: true, follow: [{ moves: [[4, 0, 0, 1]], distance: 10, at: 0, key: cageKey(c), id: "m1" }] };
    const doc = { ...emptyDoc(), features: [f] as Feature[] };
    const mids = borderEdgeMids(c).filter((m) => Math.abs(Math.abs(m.at[0]) - 20) < 1e-6).map((m) => ({ body: "s", mid: m.at }));
    const out = connectEdges(doc, mids);
    assert.ok("doc" in out, "error" in out ? out.error : "");
    const merged = applyFreeformEdits(out.doc.features)[0] as Extract<Feature, { type: "freeform" }>;
    assert.equal(merged.cage.verts[4][2], 10, "the middle point's height after Connect");
    return `middle point at z = ${merged.cage.verts[4][2]}`;
  }],
  ["a new box, ring, cylinder or sphere is the size typed, standing on the floor", () => {
    // (The smooth shape lies inside its cage: a box with one face a side typed 40 came out 33.6 wide and 3 above the
    // floor, a ring 40 by 12 came out 34.6 by 10.4.)
    const out: string[] = [];
    for (const prim of ["box", "torus", "cylinder", "sphere"] as const)
      for (const size of [[40, 40, prim === "torus" ? 12 : 40], [100, 100, 5], [1, 1, 1]] as Vec3[])
        for (const rows of [1, 2, 4]) {
          const b = cageToShape(shapeCage(prim, size, rows)).boundingBox.bounds;
          const got = [0, 1, 2].map((k) => b[1][k] - b[0][k]);
          assert.ok(got.every((g, k) => Math.abs(g / size[k] - 1) < 0.005) && Math.abs(b[0][2]) < 0.005 * size[2], `${prim} ${size.join(" x ")}, ${rows} rows: ${got.map((g) => g.toFixed(2)).join(" x ")}, bottom ${b[0][2].toFixed(2)}`);
          if (prim === "torus" && rows === 2 && size[0] === 40) out.push(`ring ${got.map((g) => g.toFixed(2)).join(" x ")}`);
        }
    return out.join();
  }],
];

let failed = 0;
for (const [name, fn] of checks) {
  try {
    console.log("ok  ", name, "-", fn());
  } catch (e) {
    failed++;
    console.log("FAIL", name, "-", e instanceof Error ? e.message : e);
  }
}
process.exit(failed ? 1 : 0);
