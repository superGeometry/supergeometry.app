// Run: npx tsx tests/webwindow.test.ts
// The Browser window (ui/webWindow.ts): what it does with what is typed into its address box, and where it opens
// again from what this device kept.
import { check, done } from "./kit";

const g = globalThis as any;
const kept = new Map<string, string>();
Object.defineProperty(g, "localStorage", { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) } });
g.window ??= { addEventListener() {} };
g.innerWidth = 1400;
g.innerHeight = 900;
const { WebWindow, pageFor } = await import("../src/ui/webWindow");

const ID = "dQw4w9WgXcQ";
const startOf = (text: string) => {
  const p = pageFor(text);
  return "src" in p ? new URL(p.src).searchParams.get("start") : "refused";
};
// A video link with a start time, written any of the ways YouTube writes them.
for (const [text, want] of [
  [`https://youtu.be/${ID}?t=90`, "90"],
  [`https://www.youtube.com/watch?v=${ID}&t=90s`, "90"],
  [`https://www.youtube.com/watch?v=${ID}&t=1m30s`, "90"],
  [`https://www.youtube.com/watch?v=${ID}&t=1h2m3s`, "3723"],
  [`https://youtu.be/${ID}#t=45`, "45"],
  [`https://www.youtube.com/watch?v=${ID}`, null],
] as const)
  check(`${text}: starts at ${want ?? "the beginning"}`, startOf(text) === want, startOf(text));

{
  const p = pageFor(`https://notyoutube.com/watch?v=${ID}`);
  check("another site whose name ends in youtube.com is shown as itself, not as a YouTube video", "src" in p && p.src.startsWith("https://notyoutube.com/"), p);
  const q = pageFor("example.com:8080/parts");
  check("an address with a port and no https:// opens", "src" in q && q.src === "https://example.com:8080/parts", q);
  for (const bad of ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,<b>x</b>", "java\tscript:alert(1)", "file:///C:/a.html"]) {
    const r = pageFor(bad);
    check(`${JSON.stringify(bad)} is refused and offers nothing to open`, "refuse" in r && !r.open, r);
  }
}

// Kept places that are not numbers (a damaged or hand-edited record): the window opens where a new one does.
for (const raw of ['{"x":"a","y":0.1,"w":300,"h":200}', '{"open":false}', '{"x":0.1,"y":0.1,"w":"big","h":null}', "5", '{"url":5,"x":0.1,"y":0.1,"w":300,"h":200}']) {
  kept.set("sg-browser", raw);
  const s = (new WebWindow() as any).s;
  const fresh = s.w === 0;
  const sound = [s.x, s.y, s.w, s.h].every(Number.isFinite) && typeof s.url === "string";
  check(`kept as ${raw}: a place it can be drawn and dragged at`, sound && (fresh || (s.w === 300 && s.x === 140)), s);
}
{
  kept.set("sg-browser", '{"url":"https://example.com/","x":0.25,"y":0.5,"w":500,"h":300,"min":true,"open":false}');
  const s = (new WebWindow() as any).s;
  check("a sound kept place is taken as it was", s.x === 350 && s.y === 450 && s.w === 500 && s.h === 300 && s.min === true && s.url === "https://example.com/", s);
}
done();
