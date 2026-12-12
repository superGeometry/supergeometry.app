// Run: npx tsx tests/exportname.test.ts
// An exported file is named after the body in it, where there is one.
import { exportBodies, exportName } from "../src/doc/exportName";
import { check, done } from "./kit";

const B = [{ id: "a", name: "Body 1" }, { id: "b", name: "Body 2" }];
check("no project name, one body picked of two, named Lid: Lid", exportName("Untitled", B, { a: "Lid" }, ["a"]) === "Lid");
check("...not named: Body 2", exportName("Untitled", B, {}, ["b"]) === "Body 2");
check("no project name, the only body: its name", exportName("Untitled", [B[0]], { a: "Bracket" }) === "Bracket");
check("no project name, both bodies in one file: Untitled", exportName("Untitled", B, { a: "Lid" }) === "Untitled");
check("a project called Box, one body picked of two: Box - Lid", exportName("Box", B, { a: "Lid" }, ["a"]) === "Box - Lid");
check("...its only body, never named: Box", exportName("Box", [B[0]], {}) === "Box");
check("...its only body, named: Box - Lid", exportName("Box", [B[0]], { a: "Lid" }) === "Box - Lid");
check("...both bodies: Box", exportName("Box", B, { a: "Lid" }) === "Box");
check("a name with signs a file cannot have: they are dashes", exportName("", [B[0]], { a: "Lid 1/2: top?" }) === "Lid 1-2- top-", exportName("", [B[0]], { a: "Lid 1/2: top?" }));
// (A backslash too, and the project's own name: they were kept as they were.)
check("a backslash in a body's name: a dash", exportName("", [B[0]], { a: "A\\B" }) === "A-B", exportName("", [B[0]], { a: "A\\B" }));
check("a project called Lid 1/2, both bodies: Lid 1-2", exportName("Lid 1/2", B, {}) === "Lid 1-2", exportName("Lid 1/2", B, {}));
check("...one body of it: Lid 1-2 - Top", exportName("Lid 1/2", B, { a: "Top" }, ["a"]) === "Lid 1-2 - Top");
check("the project's own file (no bodies given): Part A-B", exportName("Part A:B", [], {}) === "Part A-B");
check("no bodies at all: the project's name", exportName("Box", [], {}) === "Box" && exportName("", [], {}) === "Untitled");

// The bodies an export takes (STL and STEP took hidden bodies when none were picked; the other formats did not).
const hid = (id: string) => id === "b";
check("nothing picked: the bodies on show, the hidden one left out", exportBodies(B, [], hid).join() === "a");
check("a hidden body picked: it is exported", exportBodies(B, ["b"], hid).join() === "b");
check("every body hidden, nothing picked: nothing to export", exportBodies(B, [], () => true).length === 0);

// Each body in its own file, in a ZIP: names Windows keeps for itself, a dot or space at the end, and very long names
// went in as they were, and Windows could not unpack them.
{
  const { eachFileName } = await import("../src/doc/exportName");
  const used = new Set<string>();
  const got = ["CON", "nul", "Com1.lid", "Lid.", "Lid ", "Lid", "a/b", "x".repeat(300), "x".repeat(300), "", "Console"].map((n) => eachFileName(n, "stl", used));
  const want = ["CON_.stl", "nul_.stl", "Com1_.lid.stl", "Lid.stl", "Lid 2.stl", "Lid 3.stl", "a-b.stl", "x".repeat(100) + ".stl", "x".repeat(100) + " 2.stl", "Body.stl", "Console.stl"];
  check("each body's own file: reserved names get a _, ends and long names trimmed, all different", got.join() === want.join(), got.map((g) => (g.length > 30 ? g.length : g)).join(" | "));
}
// The other downloads (a sketch's DXF and SVG, the ZIP of each body, a drawing's SVG, the timelapse) take the same
// cleaner: a project called "Lid 1/2" went to the browser as it was. A project opened from a file called just ".super"
// is Untitled (it had no name).
{
  const { fileNameOf, projectNameOf } = await import("../src/doc/exportName");
  check("a download's name: / \\ : * ? \" < > | are dashes", fileNameOf('Lid 1/2 - A\\B: "x" <y> | z*?') === "Lid 1-2 - A-B- -x- -y- - z-", fileNameOf('Lid 1/2 - A\\B: "x" <y> | z*?'));
  check("...nothing left: the fallback", fileNameOf("  ") === "Untitled" && fileNameOf("", "Drawing") === "Drawing");
  // A name of signs alone ("???", "/", "...") left a dash or dots: a file called "-.super" or "....super".
  check("a name of signs or dots alone: the fallback; a name in another script kept", fileNameOf("???") === "Untitled" && fileNameOf("...") === "Untitled" && fileNameOf(" / ") === "Untitled" && fileNameOf("箱") === "箱" && fileNameOf("A-1") === "A-1", [fileNameOf("???"), fileNameOf("..."), fileNameOf(" / ")]);
  // A download named after the project and what it is: the name cleaned first (joined first, "???" gave "- timelapse").
  const { projectFileName } = await import("../src/doc/exportName");
  const got = [projectFileName("???", "timelapse"), projectFileName("Lid 1/2", "parts list"), projectFileName("...", "in AR", " "), projectFileName("Box", "3 bodies")];
  check("downloads of a project called ???: Untitled - timelapse; Lid 1/2: Lid 1-2 - parts list", JSON.stringify(got) === JSON.stringify(["Untitled - timelapse", "Lid 1-2 - parts list", "Untitled in AR", "Box - 3 bodies"]), got);
  check("a project opened from \".super\": Untitled; from \"Box.super\": Box", projectNameOf(".super") === "Untitled" && projectNameOf("Box.super") === "Box" && projectNameOf("Old.TESSEL") === "Old");
}

done();
