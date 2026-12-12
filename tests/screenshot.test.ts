// Run: npx tsx tests/screenshot.test.ts - the Screenshot picture carries the pinned measurements' values.
// (Their lines and arrows are drawn in the view; their values are page text over it, and the picture had none.)
const g0 = globalThis as any;
const tag = (text: string, left: number, top: number, hidden = false) => ({
  hidden,
  textContent: text,
  getBoundingClientRect: () => ({ left, top, width: 50, height: 20 }),
});
const tags = [tag("25 mm", 300, 200), tag("90°", 100, 100, true), tag("12 mm", 0, 0)];
g0.document ??= {};
g0.document.querySelectorAll = (q: string) => (q === "#pins .pin" ? tags : []);
g0.getComputedStyle = () => ({ backgroundColor: "rgb(31, 33, 37)", borderTopColor: "rgb(61, 139, 255)", color: "rgb(255, 255, 255)", fontWeight: "400", fontSize: "12px", fontFamily: "monospace" });
const { pinLabels } = await import("../src/view/viewport");

let failed = 0;
function check(what: string, ok: boolean, got?: unknown): void {
  if (!ok) failed++;
  console.log(ok ? "ok  " : "FAIL", what, got === undefined ? "" : JSON.stringify(got));
}

const texts: [string, number, number][] = [];
const boxes: number[][] = [];
const g: any = {
  beginPath() {},
  fill() {},
  stroke() {},
  roundRect: (...a: number[]) => boxes.push(a),
  fillText: (t: string, x: number, y: number) => texts.push([t, x, y]),
};
// The view 10 px from the page's left and 50 from its top, the picture at twice the page's pixels.
pinLabels(g, { left: 10, top: 50 }, 2);
check("each shown pin's value is drawn, the hidden one not", texts.map((t) => t[0]).join() === "25 mm,12 mm", texts);
check("...where it is over the view, in the picture's pixels", texts[0][1] === (300 - 10) * 2 + 50 && texts[0][2] === (200 - 50) * 2 + 20 && boxes[0].slice(0, 4).join() === `${(300 - 10) * 2},${(200 - 50) * 2},100,40`, { texts, boxes });
check("...in its own font, scaled", g.font === "400 24px monospace", g.font);

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
