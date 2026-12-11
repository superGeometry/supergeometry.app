// Run: npx tsx tests/measure.test.ts
// Measure on real meshes: the nearest distance between two faces or two edges was only from corner to corner of
// their meshes (a plate's top and a cube's bottom 5 apart, over it: 63.8); an edge with a face gave the angle to the
// face's normal (an upright edge on a top face: 0 degrees); two circle edges' "centers" were points on their rims.
// The nearest distance, measured at last between nearest points, then went through every pair of pieces - a shaft in
// a hole 60 ms, two plates with many holes most of a second, two fine tube walls seconds - and did so again for a pin
// of any other measurement between two things, on every preview of a drag.
import { check, done, block, cylinder, sketch, circle, extrude, XY } from "./kit";
import { regenerate } from "../src/kernel/engine";

// (measure.ts reaches for the page at import: a do-nothing one is enough here.)
const any: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : any), apply: () => any, construct: () => any, set: () => true });
for (const k of ["document", "window", "localStorage", "navigator", "matchMedia", "requestAnimationFrame", "HTMLElement", "getComputedStyle"]) if (!(k in globalThis)) (globalThis as any)[k] = any;
const { measureRows, remeasured, treesMade } = await import("../src/tools/measure");

const viewOf = async (fs: any[]) => {
  const r: any = await regenerate(fs);
  const by = new Map<string, any>(r.bodies.map((b: any) => [b.id, b]));
  return { by, view: { body: (id: string) => by.get(id), vertexOf: () => null } as any };
};
const value = (rows: { name: string; value: string }[], name: RegExp) => parseFloat(rows.find((x) => name.test(x.name))?.value ?? "NaN");
const near = (a: number, b: number, tol = 1e-3) => Math.abs(a - b) < tol;

{
  // A plate 100 x 100 x 2 and a cube 10 standing 5 above it, over its middle.
  const { by, view } = await viewOf([...block("plate", 100, 100, 2), ...block("cube", 10, 10, 10, [45, 45, 7])]);
  const plate = by.get("plate");
  const cube = by.get("cube");
  const face = (b: any, z: number) => b.faces.findIndex((f: any) => f.plane && Math.abs(Math.abs(f.normal[2]) - 1) < 1e-6 && Math.abs(f.center[2] - z) < 1e-6);
  const rows = measureRows(view, [{ kind: "face", body: "plate", face: face(plate, 2) } as any, { kind: "face", body: "cube", face: face(cube, 7) } as any], false);
  check("a plate's top and a cube's bottom 5 over it: 5 apart at their nearest", near(value(rows, /^Minimum distance/), 5), rows.map((r) => `${r.name} ${r.value}`));
  const plateEdge = plate.edges.findIndex((e: any) => e.type === "LINE" && Math.abs(Math.abs(e.dir[0]) - 1) < 1e-6 && Math.abs(e.mid[1]) < 1e-6 && Math.abs(e.mid[2] - 2) < 1e-6);
  const cubeEdge = cube.edges.findIndex((e: any) => e.type === "LINE" && Math.abs(Math.abs(e.dir[2]) - 1) < 1e-6 && Math.abs(e.mid[0] - 45) < 1e-6 && Math.abs(e.mid[1] - 45) < 1e-6);
  const rows2 = measureRows(view, [{ kind: "edge", body: "plate", edge: plateEdge } as any, { kind: "edge", body: "cube", edge: cubeEdge } as any], false);
  check("two edges crossing at a slant, apart: their nearest points' distance", near(value(rows2, /^Minimum distance/), Math.hypot(45, 5)), rows2.map((r) => `${r.name} ${r.value}`));
  const top = face(cube, 17);
  const upright = cube.edges.findIndex((e: any) => e.type === "LINE" && Math.abs(Math.abs(e.dir[2]) - 1) < 1e-6);
  const flat = cube.edges.findIndex((e: any) => e.type === "LINE" && Math.abs(e.dir[2]) < 1e-6 && Math.abs(e.mid[2] - 17) < 1e-6);
  const a1 = value(measureRows(view, [{ kind: "edge", body: "cube", edge: upright } as any, { kind: "face", body: "cube", face: top } as any], false), /^Angle/);
  const a2 = value(measureRows(view, [{ kind: "edge", body: "cube", edge: flat } as any, { kind: "face", body: "cube", face: top } as any], false), /^Angle/);
  check("an upright edge with the top face: 90 degrees; an edge lying in it: 0", near(a1, 90) && near(a2, 0), { a1, a2 });
}
{
  // Two pins, r 5 and r 3, their axes 30 apart.
  const { by, view } = await viewOf([...cylinder("p1", 5, 10, 0, 0), ...cylinder("p2", 3, 10, 30, 0)]);
  const ring = (id: string) => by.get(id).edges.findIndex((e: any) => e.type === "CIRCLE" && Math.abs(e.mid[2] - 10) < 1e-6);
  const side = (id: string) => by.get(id).faces.findIndex((f: any) => !f.plane);
  const rows = measureRows(view, [{ kind: "edge", body: "p1", edge: ring("p1") } as any, { kind: "edge", body: "p2", edge: ring("p2") } as any], false);
  check("two pins' top circles: their centres 30 apart", near(value(rows, /^Distance \(centers\)/), 30), rows.map((r) => `${r.name} ${r.value}`));
  const rows2 = measureRows(view, [{ kind: "face", body: "p1", face: side("p1") } as any, { kind: "face", body: "p2", face: side("p2") } as any], false);
  check("two pins' sides: 22 apart at their nearest (to the mesh's fineness)", near(value(rows2, /^Minimum distance/), 22, 0.1), rows2.map((r) => `${r.name} ${r.value}`));
}
{
  // A pin of anything else between two things is measured again without the nearest distance worked out; a pin of the
  // nearest distance still has it. (The pieces it is worked out from are the only reason a flat face's or a body's
  // triangles are read.)
  const { by } = await viewOf([...block("plate", 100, 100, 2), ...block("cube", 10, 10, 10, [45, 45, 7])]);
  let reads = 0;
  const view = { body: (id: string) => by.get(id) && new Proxy(by.get(id), { get: (t, k) => (k === "indices" && reads++, t[k]) }), vertexOf: () => null } as any;
  const counted = <T>(f: () => T): [T, number] => {
    reads = 0;
    const out = f();
    return [out, reads];
  };
  const face = (b: any, f: (x: any) => boolean) => b.faces.findIndex((x: any) => x.plane && f(x));
  const top = face(by.get("plate"), (f) => f.normal[2] > 0.5 && Math.abs(f.center[2] - 2) < 1e-6);
  const side = face(by.get("cube"), (f) => f.normal[0] < -0.5 && Math.abs(f.center[0] - 45) < 1e-6);
  const of = [{ kind: "face", body: "plate", face: top }, { kind: "face", body: "cube", face: side }] as any;
  const pin = (name: string, o: any) => ({ name, of: o, nth: 0, text: "", at: [0, 0, 0] as [number, number, number] });
  const [centers, r1] = counted(() => remeasured(view, pin("Distance (centers)", of)));
  const [nearest, r2] = counted(() => remeasured(view, pin("Minimum distance", of)));
  check(
    "a pin of two faces' centres' distance: measured again without their triangles read; a pin of their nearest distance reads them",
    r1 === 0 && r2 > 0 && near(parseFloat(centers?.text ?? ""), Math.hypot(5, 10), 1e-3) && near(parseFloat(nearest?.text ?? ""), 5),
    { r1, r2, centers: centers?.text, nearest: nearest?.text },
  );
  const bodies = [{ kind: "body", body: "plate" }, { kind: "body", body: "cube" }] as any;
  const [, vPlate] = counted(() => remeasured(view, pin("Volume", [bodies[0]])));
  const [, vCube] = counted(() => remeasured(view, pin("Volume", [bodies[1]])));
  const [, both] = counted(() => remeasured(view, pin("Distance (centers)", bodies)));
  const [near2, nearestBoth] = counted(() => remeasured(view, pin("Minimum distance", bodies)));
  check(
    "a pin of two bodies' centres' distance reads no more of them than a pin of each one's volume; of their nearest distance, more",
    both <= vPlate + vCube && nearestBoth > both && near(parseFloat(near2?.text ?? ""), 5),
    { vPlate, vCube, both, nearestBoth, nearest: near2?.text },
  );
}
{
  // A shaft r 4.8 in a block's hole r 5: 0.2 apart all round (a little less between the meshes' flat sides).
  const hs = sketch("hs", XY(0), [circle("hc", 20, 20, 5)]);
  const { by, view } = await viewOf([...block("blk", 40, 40, 20), hs, extrude("cut", hs, 20, "cut"), ...cylinder("shaft", 4.8, 30, 20, 20, -5)]);
  const round = (id: string, hole: boolean) => by.get(id).faces.findIndex((f: any) => f.round && !!f.round.hole === hole);
  const gap = (items: any[]) => {
    const r = measureRows(view, items, false).find((x) => /^Minimum distance/.test(x.name))!;
    return Math.hypot(r.a![0] - r.b![0], r.a![1] - r.b![1], r.a![2] - r.b![2]);
  };
  const bodies = gap([{ kind: "body", body: "blk" }, { kind: "body", body: "shaft" }]);
  const faces = gap([{ kind: "face", body: "blk", face: round("blk", true) }, { kind: "face", body: "shaft", face: round("shaft", false) }]);
  check("a shaft in a hole: the bodies and the two round faces the same distance apart at their nearest, a little under 0.2", near(bodies, faces, 1e-9) && bodies > 0.15 && bodies <= 0.2 + 1e-6, { bodies, faces });
}
{
  // The same things measured again (the window on every model made, a pin of their nearest distance on every preview
  // of a drag): the trees of their triangles are not made again - they were most of the work, 10 ms for two bodies of
  // 30,000 triangles each, every time. A body moved or changed comes with a new mesh, and is measured from that.
  const fs = (cubeZ: number, plateH = 2) => [...block("plate", 100, 100, plateH), ...block("cube", 10, 10, 10, [45, 45, cubeZ])];
  const made = <T>(f: () => T): [T, number] => {
    const n = treesMade();
    const out = f();
    return [out, treesMade() - n];
  };
  const bodies = [{ kind: "body", body: "plate" }, { kind: "body", body: "cube" }] as any;
  const pin = { name: "Minimum distance", of: bodies, nth: 0, text: "", at: [0, 0, 0] as [number, number, number] };
  const { by, view } = await viewOf(fs(7));
  const [r1, m1] = made(() => measureRows(view, bodies, false));
  const [r2, m2] = made(() => measureRows(view, bodies, false));
  const [p1, m3] = made(() => remeasured(view, pin));
  // (A body a step did not change: another object, maybe under another name, with the very same mesh.)
  const copies = new Map([...by].map(([id, b]) => [id, { ...b, name: `${b.name} again` }]));
  const [r3, m4] = made(() => measureRows({ body: (id: string) => copies.get(id), vertexOf: () => null } as any, bodies, false));
  check(
    "two bodies measured again, as a pin of their nearest distance, and as the same meshes under other names: the same values, their trees made once",
    m1 === 2 && m2 === 0 && m3 === 0 && m4 === 0 && JSON.stringify(r2) === JSON.stringify(r1) && JSON.stringify(r3) === JSON.stringify(r1) && near(value(r1, /^Minimum distance/), 5) && near(parseFloat(p1?.text ?? ""), 5),
    { m1, m2, m3, m4, nearest: value(r1, /^Minimum distance/), pin: p1?.text },
  );
  // The cube moved 3 up: a new mesh for it (the plate's the same) - 8 apart, not the 5 kept from before.
  const moved = await viewOf(fs(10));
  const plateKept = moved.by.get("plate").positions === by.get("plate").positions && moved.by.get("cube").positions !== by.get("cube").positions;
  const [r5, m5] = made(() => measureRows(moved.view, bodies, false));
  const [p2, m6] = made(() => remeasured(moved.view, pin));
  check("the cube moved 3 up: 8 apart, its tree made anew and the plate's used again", plateKept && m5 === 1 && m6 === 0 && near(value(r5, /^Minimum distance/), 8) && near(parseFloat(p2?.text ?? ""), 8), { plateKept, m5, m6, nearest: value(r5, /^Minimum distance/), pin: p2?.text });
  // The plate made 4 thick: a new mesh for it - 6 apart; and its top face, measured to the cube's bottom, from it too.
  const thick = await viewOf(fs(10, 4));
  const [r6, m7] = made(() => measureRows(thick.view, bodies, false));
  const face = (b: any, z: number) => b.faces.findIndex((f: any) => f.plane && Math.abs(Math.abs(f.normal[2]) - 1) < 1e-6 && Math.abs(f.center[2] - z) < 1e-6);
  const faces = [{ kind: "face", body: "plate", face: face(thick.by.get("plate"), 4) }, { kind: "face", body: "cube", face: face(thick.by.get("cube"), 10) }] as any;
  const [r7, m8] = made(() => measureRows(thick.view, faces, false));
  const [r8, m9] = made(() => measureRows(thick.view, faces, false));
  check(
    "the plate made thicker: 6 apart, its tree made anew; two of their faces measured twice: their trees made once",
    m7 === 1 && near(value(r6, /^Minimum distance/), 6) && m8 === 2 && m9 === 0 && near(value(r7, /^Minimum distance/), 6) && JSON.stringify(r8) === JSON.stringify(r7),
    { m7, m8, m9, bodies: value(r6, /^Minimum distance/), faces: value(r7, /^Minimum distance/) },
  );
}
{
  // A body of more triangles than are kept in all (200,000), measured with a small one: its tree is made for the
  // call and not kept - it was kept as long as its mesh, 46 MB for 300,000 - and the small one's is not let go for it.
  const soup = (id: string, n: number, z: number) => {
    const positions = new Float32Array(9 * n);
    const side = Math.ceil(Math.sqrt(n));
    for (let i = 0; i < n; i++) {
      const [x, y] = [i % side, Math.floor(i / side)];
      positions.set([x, y, z, x + 0.5, y, z, x, y + 0.5, z], 9 * i);
    }
    const indices = new Uint32Array(3 * n).map((_, i) => i);
    return { id, name: id, positions, indices, faceGroups: [], edgePositions: new Float32Array(0), edgeGroups: [], faces: [], edges: [] };
  };
  const by = new Map<string, any>([["small", soup("small", 2000, -5)], ["big", soup("big", 210_000, 5)]]);
  const view = { body: (id: string) => by.get(id), vertexOf: () => null } as any;
  const bodies = [{ kind: "body", body: "small" }, { kind: "body", body: "big" }] as any;
  const made = <T>(f: () => T): [T, number] => {
    const n = treesMade();
    const out = f();
    return [out, treesMade() - n];
  };
  const [r1, m1] = made(() => measureRows(view, bodies, false));
  const [r2, m2] = made(() => measureRows(view, bodies, false));
  const [, m3] = made(() => measureRows(view, [bodies[0], bodies[0]], false));
  check(
    "a body over the limit measured with a small one, twice: its tree made each time, the small one's once; the same 10 apart",
    m1 === 2 && m2 === 1 && m3 === 0 && JSON.stringify(r2) === JSON.stringify(r1) && near(value(r1, /^Minimum distance/), 10),
    { m1, m2, m3, nearest: value(r1, /^Minimum distance/) },
  );
}
{
  // Tube walls of long thin triangles (as a cylinder's side is meshed): every pair of them went through - seconds.
  type V = [number, number, number];
  const tube = (id: string, r: number, h: number, at: V, round: number, tilt = 0) => {
    const pos: number[] = [];
    const idx: number[] = [];
    const [c, s] = [Math.cos(tilt), Math.sin(tilt)];
    for (const z of [0, h])
      for (let j = 0; j < round; j++) {
        const [x, y] = [r * Math.cos((2 * Math.PI * j) / round), r * Math.sin((2 * Math.PI * j) / round)];
        pos.push(at[0] + c * x + s * z, at[1] + y, at[2] - s * x + c * z);
      }
    for (let j = 0; j < round; j++) idx.push(j, (j + 1) % round, round + j, (j + 1) % round, round + ((j + 1) % round), round + j);
    return { id, positions: new Float32Array(pos), indices: new Uint32Array(idx), faceGroups: [{ start: 0, count: idx.length, face: 0 }], edgePositions: new Float32Array(0), edgeGroups: [], faces: [{ center: at, normal: [1, 0, 0], area: 2 * Math.PI * r * h, type: "CYLINDRE" }], edges: [] };
  };
  const measure = (A: any, B: any) => {
    const view = { body: (id: string) => (id === "A" ? A : B), vertexOf: () => null } as any;
    const t0 = performance.now();
    const r = measureRows(view, [{ kind: "face", body: "A", face: 0 }, { kind: "face", body: "B", face: 0 }] as any, false).find((x) => /^Minimum distance/.test(x.name))!;
    return { d: Math.hypot(r.a![0] - r.b![0], r.a![1] - r.b![1], r.a![2] - r.b![2]), ms: Math.round(performance.now() - t0) };
  };
  const upright = measure(tube("A", 20, 100, [0, 0, 0], 1000), tube("B", 20, 100, [45, 0, 0], 1000));
  check("two upright tube walls of 2000 triangles, 5 apart: 5, at once", near(upright.d, 5, 1e-5) && upright.ms < 250, upright);
  const t = Math.PI / 6;
  const slanted = measure(tube("A", 20, 100, [0, 0, 0], 1000, t), tube("B", 20, 100, [45 * Math.cos(t), 0, -45 * Math.sin(t)], 1000, t));
  check("two slanted tube walls side by side, 5 apart: 5, at once", near(slanted.d, 5, 1e-5) && slanted.ms < 1000, slanted);
  const inside = measure(tube("A", 20, 100, [0, 0, 0], 1000, Math.PI / 4), tube("B", 19.8, 100, [0, 0, 0], 1000, Math.PI / 4));
  // (Their corners at the same turns: from a corner of one square across to a flat side of the other, which meets it.)
  check("a slanted shaft's wall in a tube's, 0.2 apart: 0.2 to their meshes' flat sides, at once", near(inside.d, 0.2 * Math.cos(Math.PI / 1000), 2e-5) && inside.ms < 1000, inside);
  const same = measure(tube("A", 20, 100, [0, 0, 0], 1000, 1), tube("B", 20, 100, [0, 0, 0], 1000, 1));
  check("a tube wall and the same again: 0 apart", same.d === 0 && same.ms < 250, same);
  // (A face with no triangles: no nearest distance, and the rest still measured - it stopped Measure altogether.)
  const bare = { ...tube("A", 20, 100, [0, 0, 0], 10), faceGroups: [{ start: 0, count: 0, face: 0 }] };
  const view = { body: (id: string) => (id === "A" ? bare : tube("B", 20, 100, [45, 0, 0], 10)), vertexOf: () => null } as any;
  let rows: { name: string }[] = [];
  let thrown = "";
  try {
    rows = measureRows(view, [{ kind: "face", body: "A", face: 0 }, { kind: "face", body: "B", face: 0 }] as any, false);
  } catch (e) {
    thrown = String(e);
  }
  check("a face with no triangles and another: their centres' distance, no nearest one", !thrown && !rows.some((r) => /^Minimum/.test(r.name)) && rows.some((r) => /^Distance \(centers\)/.test(r.name)), { thrown, rows: rows.map((r) => r.name) });
}

// A small body in inches: its volume is not 0 (a 2 mm cube is 0.000488 cubic inches; it said 0 in³).
{
  const { setUnits } = await import("../src/units");
  const { by, view } = await viewOf(block("T", 2, 2, 2));
  setUnits("in");
  const rows = measureRows(view, [{ kind: "body", body: [...by.keys()][0] }] as any, false);
  setUnits("mm");
  const v = rows.find((r) => r.name === "Volume")?.value;
  const a = rows.find((r) => r.name === "Surface area")?.value;
  check("a 2 mm cube in inches: 0.000488 in³, 0.0372 in²", v === "0.000488 in³" && a === "0.0372 in²", { v, a });
}
// A whole body's volume and size: from its mesh they were a little short on a round one (a 20 mm round bar
// measured 19.988 x 19.994, its volume 0.16% less). Measured on the solid by the engine, they are exact; the
// mesh's figures stand until those come.
{
  const { bodySizes } = await import("../src/kernel/engine");
  const { setExactSizes, wantExactSizes } = await import("../src/tools/measure");
  const fs = cylinder("bar", 10, 30);
  const { by, view } = await viewOf(fs);
  const b = by.get("bar");
  const rows = () => measureRows(view, [{ kind: "body", body: "bar" }] as any, false);
  const before = rows();
  const asked = [wantExactSizes(b), wantExactSizes(b)];
  const got = await bodySizes(fs, "bar");
  const fresh = got ? setExactSizes(b, got) : false;
  const after = rows();
  const vol = after.find((r) => r.name === "Volume")?.value;
  const size = after.find((r) => /^Size/.test(r.name))?.value;
  check("a round bar's volume and size: asked of the engine once for its mesh", asked[0] && !asked[1] && fresh, { asked, fresh });
  check("a round bar 20 across, 30 tall: 9424.778 mm³, 20 × 20 × 30 mm", vol === "9424.778 mm³" && size === "20 × 20 × 30 mm", { before: before.map((r) => `${r.name} ${r.value}`), vol, size, got });
  check("no body by that name: nothing", (await bodySizes(fs, "nothing")) === null);
}
{
  // An ellipse 10 x 4 (its edge 46.026 round, not the kernel's whole-ellipse 46.156), a 50 x 2 one (200.657, not
  // 204.234), and the first made twice as big (92.052).
  const e1: any[] = [{ id: "e", kind: "ellipse", center: [0, 0], rx: 10, ry: 4, rotation: 0.3 }];
  const e2: any[] = [{ id: "f", kind: "ellipse", center: [0, 40], rx: 50, ry: 2, rotation: 0 }];
  const fs: any[] = [sketch("s1", XY(0), e1), extrude("E1", sketch("s1", XY(0), e1), 3), sketch("s2", XY(0), e2), extrude("E2", sketch("s2", XY(0), e2), 3)];
  const big = { id: "T", name: "T", type: "transform", bodies: ["E1"], copy: true, op: { kind: "scale", center: [0, 0, 0], factor: 2 } };
  const { by, view } = await viewOf([...fs, big]);
  const len = (id: string) => {
    const e = by.get(id).edges.findIndex((x: any) => x.type === "ELLIPSE");
    return value(measureRows(view, [{ kind: "edge", body: id, edge: e } as any], false), /^Length/);
  };
  const got = [len("E1"), len("E2"), len("T:E1:0")];
  check("ellipse edges: 46.026, 200.657, and twice the first 92.052 long", near(got[0], 46.026) && near(got[1], 200.657) && near(got[2], 92.052), got);
}
// A mesh with its top missing (an open box): no volume, said - not a figure that means nothing.
{
  const { stlOfTriangles } = await import("../src/io/moreFormats");
  const P = (x: number, y: number, z: number) => [x * 10, y * 10, z * 10];
  const q = [[P(0, 0, 0), P(0, 1, 0), P(1, 1, 0), P(1, 0, 0)], [P(0, 0, 0), P(1, 0, 0), P(1, 0, 1), P(0, 0, 1)], [P(0, 1, 0), P(0, 1, 1), P(1, 1, 1), P(1, 1, 0)], [P(0, 0, 0), P(0, 0, 1), P(0, 1, 1), P(0, 1, 0)], [P(1, 0, 0), P(1, 1, 0), P(1, 1, 1), P(1, 0, 1)]];
  const data = Buffer.from(stlOfTriangles(q.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]))).toString("base64");
  const { by, view } = await viewOf([{ id: "M", name: "M", type: "import", format: "stl", fileName: "box.stl", data, apart: true, round: true }]);
  const rows = measureRows(view, [{ kind: "body", body: [...by.keys()][0] }] as any, false);
  const v = rows.find((r) => r.name === "Volume")?.value;
  check("an open box mesh: its volume is none, it is not closed (it showed 667 or 800 mm³)", v === "none - it is not closed", v);
  const { view: v2, by: by2 } = await viewOf(block("C", 10, 10, 10));
  check("... a closed block still 1000 mm³", measureRows(v2, [{ kind: "body", body: [...by2.keys()][0] }] as any, false).find((r) => r.name === "Volume")?.value === "1000 mm³");
}
// A pin from a corner of one block to a corner of another: a round put on another edge of the first numbers its
// points anew. It measured from another corner (24.495 for 22.361).
{
  const { marked } = await import("../src/tools/measure");
  const { uniqueEnds } = await import("../src/view/corners");
  const viewWith = async (fs: any[]) => {
    const { by, view } = await viewOf(fs);
    view.vertexOf = (b: string, i: number) => (by.get(b) ? uniqueEnds(by.get(b).edges)[i]?.toArray() : undefined);
    return { by, view };
  };
  const base = [...block("A", 20, 20, 10), ...block("B", 10, 10, 10, [40, 0, 0])];
  const { view } = await viewWith(base);
  const corner = (b: string, p: number[]) => { for (let i = 0; ; i++) { const v = view.vertexOf(b, i); if (!v) return -1; if (v.every((x: number, k: number) => near(x, p[k]))) return i; } };
  const items: any[] = [{ kind: "vertex", body: "A", vertex: corner("A", [20, 20, 10]) }, { kind: "vertex", body: "B", vertex: corner("B", [40, 10, 10]) }];
  const rows = measureRows(view, items, false);
  const pin = { name: "Distance (centers)", of: items.map((o) => marked(view, o)), nth: 0, text: rows[0].value, at: rows[0].at };
  const { view: v2 } = await viewWith([...base, { id: "f", name: "f", type: "fillet", radius: 2, edges: [{ body: "A", mid: [0, 0, 5], dir: [0, 0, 1], length: 10 }] }]);
  const again = remeasured(v2, pin as any);
  check("a pin between two corners, another edge then rounded: still 22.361 between the same corners", again?.text === "22.361 mm", again?.text);
  const { view: v3 } = await viewWith([...block("A", 20, 20, 10), { id: "f", name: "f", type: "fillet", radius: 3, edges: [{ body: "A", mid: [20, 20, 5], dir: [0, 0, 1], length: 10 }, { body: "A", mid: [20, 10, 10], dir: [0, 1, 0], length: 20 }, { body: "A", mid: [10, 20, 10], dir: [1, 0, 0], length: 20 }] }, ...block("B", 10, 10, 10, [40, 0, 0])]);
  check("... its corner rounded away: the pin's pick is gone, not another corner", remeasured(v3, pin as any) === null, remeasured(v3, pin as any)?.text);
  // (Shown as it was pinned, as if still so: it now says it is gone, and stays pinned.)
  const { gonePin } = await import("../src/tools/measure");
  check("... shown as gone, with what it was", gonePin(pin as any).text === "Gone (was 22.361 mm)" && gonePin({ text: "5 mm", at: [0, 0, 0] } as any).text === "5 mm", gonePin(pin as any).text);
}
// Small lengths in a project in metres or feet: a 0.3 mm gap said 0 m. Three figures below 1, as areas and volumes.
{
  const { setUnits } = await import("../src/units");
  const { view } = await viewOf([...block("A", 10, 10, 10), ...block("B", 10, 10, 10, [10.3, 0, 0])]);
  const all = (u: any) => {
    setUnits(u);
    const r = measureRows(view, [{ kind: "body", body: "A" }, { kind: "body", body: "B" }] as any, false);
    setUnits("mm");
    return r.find((x) => x.name === "Minimum distance")?.value;
  };
  const got = [all("m"), all("ft"), all("in"), all("mm")];
  check("a 0.3 mm gap: 0.0003 m, 0.000984 ft, 0.0118 in, 0.3 mm (it said 0 m and 0.001 ft)", JSON.stringify(got) === JSON.stringify(["0.0003 m", "0.000984 ft", "0.0118 in", "0.3 mm"]), got);
  const { view: v2 } = await viewOf([...block("A", 10, 10, 10), ...block("B", 10, 10, 10, [10, 0, 0])]);
  check("... two blocks that touch: 0 mm", measureRows(v2, [{ kind: "body", body: "A" }, { kind: "body", body: "B" }] as any, false).find((x) => x.name === "Minimum distance")?.value === "0 mm");
}
done();
