// Run: npx tsx tests/threemf.test.ts [out.3mf] - 3MF export: a valid zip with the model and the STEP inside.
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { writeFileSync } from "node:fs";
import type { Feature } from "../src/doc/types";
import { exportBodies, regenerate } from "../src/kernel/engine";
import { exportThreeMF } from "../src/io/threemf";
import { arrangement, regionRef } from "../src/sketch/regions";

setOC(await (opencascade as unknown as () => Promise<any>)());
const rect = [{ id: "r", kind: "rect", center: [0, 0], w: 40, h: 20, rotation: 0 }];
const feats: Feature[] = [
  { id: "s", name: "s", type: "sketch", plane: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, entities: rect as any },
  { id: "b", name: "b", type: "extrude", source: { kind: "profile", sketch: "s", regions: arrangement(rect as any).regions.map(regionRef) }, distance: 10, mode: "new" },
];
const r = await regenerate(feats);
const step = await exportBodies(feats, "step");
const blob = await exportThreeMF(r.bodies.map((b) => ({ name: "Box", positions: b.positions, indices: b.indices, color: "#3d8bff" })), "Test", step);
const buf = Buffer.from(await blob.arrayBuffer());
if (process.argv[2]) writeFileSync(process.argv[2], buf);
const ok = buf.readUInt32LE(0) === 0x04034b50 && buf.length > 1000;
console.log(ok ? "ok  " : "FAIL", "3mf export", buf.length, "bytes");
// A file in a ZIP named beyond plain ASCII (each body in a file of its own, named after it) is marked as UTF-8, in its
// own header and in the list at the end; a plain name is left as it was. (Unmarked, unzip programs garbled the name.)
const { zip } = await import("../src/io/threemf");
const { unzip } = await import("../src/io/formats");
const z = Buffer.from(await (await zip([{ name: "Halter für Lampe.stl", data: new Uint8Array([1, 2, 3]) }, { name: "Plain.stl", data: new Uint8Array([4]) }])).arrayBuffer());
const cen = z.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
const cen2 = z.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), cen + 4);
const back = [...(await unzip(new Uint8Array(z))).keys()].join();
const marked = z.readUInt16LE(6) === 0x0800 && z.readUInt16LE(cen + 8) === 0x0800 && z.readUInt16LE(cen2 + 8) === 0 && back === "Halter für Lampe.stl,Plain.stl";
console.log(marked ? "ok  " : "FAIL", "a name beyond ASCII marked UTF-8 in the ZIP", z.readUInt16LE(6), z.readUInt16LE(cen + 8), back);
// A body or project name with a control character in it (pasted from somewhere): left out of the model's text, as in
// the drawing's SVG. (Written as it was, the file was not XML a slicer reads.)
const odd = await exportThreeMF([{ name: "Box\u0001 A\u001F", positions: r.bodies[0].positions, indices: r.bodies[0].indices }], "Test\u0007 x", step);
const model = new TextDecoder().decode([...(await unzip(new Uint8Array(await odd.arrayBuffer()))).entries()].find(([n]) => n.endsWith(".model"))![1]);
const clean = !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(model) && model.includes('name="Box A"') && model.includes(">Test x</metadata>");
console.log(clean ? "ok  " : "FAIL", "control characters in a name are left out of the 3MF's text", JSON.stringify(model.slice(0, 400)));
process.exit(ok && marked && clean ? 0 : 1);
