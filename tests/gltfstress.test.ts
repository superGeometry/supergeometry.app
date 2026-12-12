// Run: npx tsx tests/gltfstress.test.ts
// glTF / GLB files of the kinds other programs write: a part mirrored by its node (left and right of a pair),
// small index types, interleaved data, strips and fans, deep and looping node trees, damaged and cut-short files,
// and one big mesh. Every file here is made by the test itself.
import type { Feature } from "../src/doc/types";
import { gltfTriangles, stlOfTriangles } from "../src/io/moreFormats";
import { after, check, done, volume } from "./kit";

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const text = (s: string) => new TextEncoder().encode(s);
/** A triangle soup's volume, signed: + when its triangles face out. */
const signed = (tris: number[][][]) =>
  tris.reduce((s, [a, b, c]) => s + (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6, 0);
const said = (f: () => unknown) => {
  try {
    f();
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};
// A pyramid 40 x 30 x 20 mm, as glTF has it: metres, Y up (its height along Y), faces out.
const P = [0, 0, 0, 0.04, 0, 0, 0, 0, -0.03, 0, 0.02, 0];
const I = [0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2];
const PYR = (40 * 30 * 20) / 6;
function gltf(nodes: unknown[], more: { positions?: number[]; indices?: number[]; indexType?: number; mode?: number; stride?: number; scenes?: unknown } = {}) {
  const positions = more.positions ?? P;
  const indices = more.indices ?? I;
  const it = more.indexType ?? 5125;
  const isz = it === 5121 ? 1 : it === 5123 ? 2 : 4;
  const stride = more.stride ?? 12;
  const n = positions.length / 3;
  const pbuf = new Uint8Array(n * stride);
  const pv = new DataView(pbuf.buffer);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) pv.setFloat32(i * stride + k * 4, positions[i * 3 + k], true);
  const ibuf = new Uint8Array(Math.ceil((indices.length * isz) / 4) * 4);
  const iv = new DataView(ibuf.buffer);
  indices.forEach((x, i) => (isz === 1 ? iv.setUint8(i, x) : isz === 2 ? iv.setUint16(i * 2, x, true) : iv.setUint32(i * 4, x, true)));
  const all = new Uint8Array(pbuf.length + ibuf.length);
  all.set(pbuf, 0);
  all.set(ibuf, pbuf.length);
  return {
    asset: { version: "2.0" },
    scene: 0,
    scenes: more.scenes ?? [{ nodes: [0] }],
    nodes,
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, ...(more.mode === undefined ? {} : { mode: more.mode }) }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: n, type: "VEC3" },
      { bufferView: 1, componentType: it, count: indices.length, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pbuf.length, ...(stride !== 12 ? { byteStride: stride } : {}) },
      { buffer: 0, byteOffset: pbuf.length, byteLength: indices.length * isz },
    ],
    buffers: [{ byteLength: all.length, uri: `data:application/octet-stream;base64,${b64(all)}` }],
  };
}
const read = (j: unknown) => gltfTriangles(text(JSON.stringify(j)));
async function solidOf(tris: number[][][], id = "g") {
  const f = { id, name: "g.glb", type: "import", format: "stl", fileName: "g.glb", data: b64(stlOfTriangles(tris)), apart: true, round: true } as unknown as Feature;
  return after([f], id);
}

{
  const t = read(gltf([{ mesh: 0 }]));
  check("the pyramid: four triangles facing out, its volume", t.length === 4 && Math.abs(signed(t) - PYR) < 1e-3, signed(t));
  const m = read(gltf([{ mesh: 0, scale: [-1, 1, 1] }]));
  check("the pyramid mirrored by its node (scale -1 in X, the other of a pair): its triangles still face out", Math.abs(signed(m) - PYR) < 1e-3, signed(m));
  const mm = read(gltf([{ scale: [1, -1, 1], children: [1] }, { mesh: 0, scale: [-1, 1, 1] }]));
  check("mirrored twice, by a node and its parent (no mirror at all): facing out", Math.abs(signed(mm) - PYR) < 1e-3, signed(mm));
  const mx = read(gltf([{ mesh: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1] }]));
  check("mirrored by a matrix: facing out", Math.abs(signed(mx) - PYR) < 1e-3, signed(mx));
  const s = await solidOf(m);
  check("... and the mirrored one comes in as a solid of its volume", !s.err && Math.abs(volume(s.body) - PYR) < 0.5, `${volume(s.body)} ${s.errors}`);
  const big = read(gltf([{ mesh: 0, scale: [1000, 1000, 1000] }]));
  check("scaled 1000 times by its node: 1000 x 1000 x 1000 the volume", Math.abs(signed(big) - PYR * 1e9) < PYR * 1e9 * 1e-6, signed(big));
}
{
  const u8 = read(gltf([{ mesh: 0 }], { indexType: 5121 }));
  const u16 = read(gltf([{ mesh: 0 }], { indexType: 5123 }));
  check("indices as bytes and as 16-bit numbers: the same pyramid", Math.abs(signed(u8) - PYR) < 1e-3 && Math.abs(signed(u16) - PYR) < 1e-3, [signed(u8), signed(u16)]);
  const il = read(gltf([{ mesh: 0 }], { stride: 24 }));
  check("positions interleaved with other data (a stride of 24): the same pyramid", Math.abs(signed(il) - PYR) < 1e-3, signed(il));
  // A square as a strip of two triangles, and as a fan: both face the same way (+Y, up in glTF).
  const sq = [0, 0, 0, 0, 0, -0.01, 0.01, 0, 0, 0.01, 0, -0.01];
  const strip = read(gltf([{ mesh: 0 }], { positions: sq, indices: [0, 2, 1, 3], mode: 5 }));
  const fan = read(gltf([{ mesh: 0 }], { positions: sq, indices: [0, 2, 3, 1], mode: 6 }));
  const up = (t: number[][]) => {
    const [a, b, c] = t;
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  };
  check("a strip of two triangles: both facing the same way", strip.length === 2 && Math.sign(up(strip[0])) === Math.sign(up(strip[1])), strip.map(up));
  check("a fan of two: both facing the same way, as the strip", fan.length === 2 && Math.sign(up(fan[0])) === Math.sign(up(fan[1])) && Math.sign(up(fan[0])) === Math.sign(up(strip[0])), fan.map(up));
}
{
  // Node trees: 70 deep, one that loops back on itself, none named by the scene.
  const deep: unknown[] = [];
  for (let i = 0; i < 70; i++) deep.push(i < 69 ? { translation: [0.001, 0, 0], children: [i + 1] } : { mesh: 0 });
  const d = said(() => read(gltf(deep)));
  const dt = d ? [] : read(gltf(deep));
  check("a mesh 70 nodes down: read, or said in words (not left out quietly)", (!d && dt.length === 4) || /deep|nested|levels/.test(d), d || `${dt.length} triangles`);
  const loop = said(() => read(gltf([{ children: [1] }, { mesh: 0, children: [0] }])));
  check("nodes that loop back on each other: read, or said - never hanging", typeof loop === "string", loop);
  const ns = gltf([{ mesh: 0 }]) as any;
  delete ns.scenes;
  delete ns.scene;
  check("no scene named: the nodes nothing holds are the scene", read(ns).length === 4);
}
{
  // Damaged files.
  const j: any = gltf([{ mesh: 0 }]);
  const short = { ...j, accessors: [{ ...j.accessors[0], count: 4000 }, j.accessors[1]] };
  const a = said(() => read(short));
  check("an accessor that says it has more than its data holds: said in words", a.length > 0 && !/Offset is outside|RangeError|bounds of the DataView/.test(a), a);
  const badIdx = said(() => read(gltf([{ mesh: 0 }], { indices: [0, 1, 99] })));
  check("an index past the last point: the triangle left out (or said), not a crash", typeof badIdx === "string" && !/undefined|reading/.test(badIdx), badIdx);
  const glbBytes = (json: unknown) => {
    const js = text(JSON.stringify(json));
    const pad = (4 - (js.length % 4)) % 4;
    const out = new Uint8Array(12 + 8 + js.length + pad);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546c67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, out.length, true);
    dv.setUint32(12, js.length + pad, true);
    dv.setUint32(16, 0x4e4f534a, true);
    out.set(js, 20);
    for (let i = 0; i < pad; i++) out[20 + js.length + i] = 0x20;
    return out;
  };
  const whole = glbBytes(j);
  check("a GLB made here: read", gltfTriangles(whole).length === 4);
  const cut = said(() => gltfTriangles(whole.subarray(0, Math.floor(whole.length / 2))));
  check("a GLB cut off half way: said in words", cut.length > 0 && !/Unexpected|JSON|position/.test(cut), cut);
  const junk = said(() => gltfTriangles(new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255])));
  check("a GLB header with a chunk length past its end: said in words", junk.length > 0 && !/Unexpected|JSON|RangeError/.test(junk), junk);
  const empty = said(() => gltfTriangles(new Uint8Array(0)));
  check("an empty file: said in words", /isn't a glTF|damaged/.test(empty), empty);
  // Parts that name parts not there, or not of their kind: said as damaged, not as the reader's own words.
  const broken: [string, unknown][] = [
    ["a view of a buffer not there", { ...j, bufferViews: j.bufferViews.map((v: object) => ({ ...v, buffer: 3 })) }],
    ["no buffer views at all", { ...j, bufferViews: undefined }],
    ["a scene whose nodes are not a list", { ...j, scenes: [{ nodes: 5 }] }],
    ["a primitive that is null", { ...j, meshes: [{ primitives: [null] }] }],
    ["data that is not base64", { ...j, buffers: [{ byteLength: 36, uri: "data:application/octet-stream;base64,@@@" }] }],
    ["an offset before the data", { ...j, accessors: [{ ...j.accessors[0], byteOffset: -12 }, j.accessors[1]] }],
  ];
  for (const [name, file] of broken) {
    const m = said(() => read(file));
    check(`${name}: said the file is damaged`, /damaged/.test(m) && !/undefined|iterable|null|Offset|character/i.test(m), m);
  }
  // A count of 100 million with no data behind it: the page ran out of memory making rows of zeros.
  const t0 = performance.now();
  const zeros = said(() => read({ ...j, accessors: [{ componentType: 5126, count: 1e8, type: "VEC3" }, j.accessors[1]] }));
  check("100 million points said, with no data behind them: no triangles, said at once", /no triangles/.test(zeros) && performance.now() - t0 < 1000, `${zeros} ${(performance.now() - t0).toFixed(0)} ms`);
}
{
  // One big mesh: a grid of 300 x 300 squares as one surface, 180 000 triangles.
  const N = 300;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= N; i++) for (let k = 0; k <= N; k++) pos.push(i * 0.001, Math.sin(i / 10) * 0.002, -k * 0.001);
  for (let i = 0; i < N; i++)
    for (let k = 0; k < N; k++) {
      const a = i * (N + 1) + k;
      idx.push(a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2);
    }
  const t0 = performance.now();
  const t = read(gltf([{ mesh: 0 }], { positions: pos, indices: idx }));
  const ms = performance.now() - t0;
  check("180 000 triangles: read in reasonable time", t.length === 2 * N * N && ms < 8000, `${t.length} in ${ms.toFixed(0)} ms`);
  check("…and with the most brought in at 250 000: still read", gltfTriangles(text(JSON.stringify(gltf([{ mesh: 0 }], { positions: pos, indices: idx }))), 250000).length === 2 * N * N);
  // More than can be brought in: refused with the number, from the file's own counts, before they are all made
  // (a 50 MB file of three million came to some 2 GB first).
  const t1 = performance.now();
  const many = said(() => gltfTriangles(text(JSON.stringify(gltf([{ mesh: 0 }, { mesh: 0, translation: [1, 0, 0] }], { positions: pos, indices: idx, scenes: [{ nodes: [0, 1] }] }))), 250000));
  check("the grid twice (360 000): refused with its number", /360,000 triangles, more than can be brought in \(up to 250,000\)/.test(many) && performance.now() - t1 < 8000, many);
}
done();
