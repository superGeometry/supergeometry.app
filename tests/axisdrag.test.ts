// Run: npx tsx tests/axisdrag.test.ts - dragging an arrow (extrude, offset,
// fillet, gimbals…) always goes the way the finger goes: drag towards where the
// arrow points on screen and the value grows; drag away and it shrinks. At any
// zoom (it used to flip when zoomed far out) and from any side.
import { PerspectiveCamera, Raycaster, Vector2, Vector3 } from "three";
import { axisDrag, axisFactor, ringTurn } from "../src/tools/handles";
import type { Vec3 } from "../src/doc/types";

const W = 400;
const H = 800;

function fakeView(eye: Vec3, target: Vec3) {
  const camera = new PerspectiveCamera(45, W / H, 0.01, 1e7);
  camera.position.set(...eye);
  camera.lookAt(new Vector3(...target));
  camera.updateMatrixWorld();
  const ray = new Raycaster();
  const dist = new Vector3(...eye).distanceTo(new Vector3(...target));
  return {
    width: W,
    height: H,
    cam: { worldPerPixel: () => (2 * dist * Math.tan((45 * Math.PI) / 360)) / H },
    toScreen(p: Vector3): [number, number] | null {
      const v = p.clone().project(camera);
      if (v.z > 1) return null;
      return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H];
    },
    pointerRay(x: number, y: number) {
      ray.setFromCamera(new Vector2((x / W) * 2 - 1, -(y / H) * 2 + 1), camera);
      return { o: ray.ray.origin.toArray() as Vec3, d: ray.ray.direction.toArray() as Vec3 };
    },
  };
}

const ptr = (x: number, y: number) => ({ x, y, type: "touch" as const, shift: false, add: false, tol: 18 });
let failed = 0;
const dirs: Vec3[] = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0.6, 0.48, -0.64]];
// Close up, normal, and zoomed far out (1 mm well under a pixel).
for (const dist of [30, 300, 20000]) {
  for (const eye of [[1, -1.3, 0.9], [-0.7, 0.8, -1.1], [0.2, -1, 0.05]] as Vec3[]) {
    const e: Vec3 = [eye[0] * dist, eye[1] * dist, eye[2] * dist];
    const view = fakeView(e, [0, 0, 0]);
    for (const d of dirs) {
      const o: Vec3 = [0, 0, 0];
      const a = view.toScreen(new Vector3(...o))!;
      const tip = view.toScreen(new Vector3(...d).multiplyScalar(view.cam.worldPerPixel() * 60))!;
      const sx = tip[0] - a[0];
      const sy = tip[1] - a[1];
      const l = Math.hypot(sx, sy);
      if (l < 8) continue; // looking almost straight down this arrow
      const step = 40;
      const toward = axisDrag(view as never, o, d, ptr(a[0], a[1]), ptr(a[0] + (sx / l) * step, a[1] + (sy / l) * step));
      const away = axisDrag(view as never, o, d, ptr(a[0], a[1]), ptr(a[0] - (sx / l) * step, a[1] - (sy / l) * step));
      const ok = toward > 0 && away < 0;
      if (!ok) {
        failed++;
        console.log(`FAIL dist ${dist} eye ${eye} dir ${d}: toward ${toward.toFixed(4)}, away ${away.toFixed(4)}`);
      }
    }
  }
}
console.log(failed ? `${failed} wrong-way drags` : "ok   every arrow follows the finger, at every zoom");

// A turn ring (the gimbals of Move, Move Face, a plane, a picture, Edit Freeform) dragged along itself turns as far
// as the finger went round it, seen at a slant too: seen from 30 degrees above it turned half as far.
let ringBad = 0;
for (const [eye, axis] of [[[0, -1, 1], [0, 0, 1]], [[1, -1.7, 1], [0, 0, 1]], [[1, -1, -0.4], [0, 0, 1]], [[0.3, -1, 0.2], [0, -1, 0]], [[1, 0.5, 0.7], [1, 0, 0]]] as [Vec3, Vec3][]) {
  const view = fakeView([eye[0] * 300, eye[1] * 300, eye[2] * 300], [0, 0, 0]);
  const a = new Vector3(...axis);
  const u = new Vector3(1, 0, 0).cross(a).lengthSq() > 0.1 ? new Vector3(1, 0, 0).cross(a).normalize() : new Vector3(0, 1, 0).cross(a).normalize();
  const v = a.clone().cross(u);
  const r = view.cam.worldPerPixel() * 90;
  const at = (deg: number) => {
    const t = (deg * Math.PI) / 180;
    const s = view.toScreen(u.clone().multiplyScalar(r * Math.cos(t)).addScaledVector(v, r * Math.sin(t)))!;
    return ptr(s[0], s[1]);
  };
  for (const [from, by] of [[10, 20], [100, -35], [200, 60], [300, 170]]) {
    const got = ringTurn(view as never, [0, 0, 0], axis, at(from), at(from + by));
    if (Math.abs(got - by) > 1e-6) ringBad++, console.log(`FAIL ring about ${axis} seen from ${eye}: turned ${by} from ${from}, got ${got.toFixed(3)}`);
  }
}
// A ring seen 10 to 25 degrees from edge on, the finger going on straight up the screen from it, past the ring's
// horizon: the turn goes on smoothly (it jumped by 30 to 140 degrees within 5 px where it changed from the point met
// on the ring's plane to the angle on screen).
for (const el of [10, 12, 15, 20, 25]) for (const at of [30, 60, 90]) {
  const t = (el * Math.PI) / 180;
  const view = fakeView([300 * Math.cos(t), 0, 300 * Math.sin(t)], [0, 0, 0]);
  const r = view.cam.worldPerPixel() * 90;
  const s0 = view.toScreen(new Vector3(r * Math.cos((at * Math.PI) / 180), r * Math.sin((at * Math.PI) / 180), 0))!;
  let prev = 0;
  let worst = 0;
  for (let k = 1; k <= 160; k++) {
    const got = ringTurn(view as never, [0, 0, 0], [0, 0, 1], ptr(s0[0], s0[1]), ptr(s0[0], s0[1] - k * 5));
    worst = Math.max(worst, Math.abs(((got - prev + 540) % 360) - 180));
    prev = got;
  }
  if (!(worst < 20)) ringBad++, console.log(`FAIL ring seen ${el} degrees from edge on, taken at ${at}: jumped ${worst.toFixed(1)} degrees in 5 px`);
}
console.log(ringBad ? `${ringBad} rings off the finger` : "ok   a turn ring follows the finger round, seen at a slant");

// A scale handle (Scale, Scale Edge, Scale Face, Edit Freeform) pulled out along its axis: the point taken stays under
// the finger: pressed 50 px from the centre on screen and pulled to 75, the factor is how much further out along the
// axis the point under 75 px is than the one under 50 (x1.5 seen flat; seen 45 degrees round, it was x1.61 for x1.47).
let scaleBad = 0;
for (const eye of [[0, -1, 0.3], [1, -1, 0.3], [1.7, -1, 0.5], [0.4, -1, -0.8]] as Vec3[]) {
  const view = fakeView([eye[0] * 300, eye[1] * 300, eye[2] * 300], [0, 0, 0]);
  const c = view.toScreen(new Vector3())!;
  const tip = view.toScreen(new Vector3(view.cam.worldPerPixel() * 60, 0, 0))!;
  const l = Math.hypot(tip[0] - c[0], tip[1] - c[1]);
  const at = (px: number) => ptr(c[0] + ((tip[0] - c[0]) / l) * px, c[1] + ((tip[1] - c[1]) / l) * px);
  const f = axisFactor(view as never, [0, 0, 0], [1, 0, 0], at(50), at(75), 50);
  // (The point of the axis that many pixels out, found by halving.)
  const out = (px: number) => {
    let lo = 0;
    let hi = view.cam.worldPerPixel() * 1000;
    for (let i = 0; i < 80; i++) {
      const m = (lo + hi) / 2;
      const q = view.toScreen(new Vector3(m, 0, 0))!;
      if (Math.hypot(q[0] - c[0], q[1] - c[1]) < px) lo = m;
      else hi = m;
    }
    return lo;
  };
  if (Math.abs(f - out(75) / out(50)) > 1e-6) scaleBad++, console.log(`FAIL scale handle seen from ${eye}: x${f.toFixed(3)}`);
}
console.log(scaleBad ? `${scaleBad} scale handles off the finger` : "ok   a scale handle pulled out keeps the point taken under the finger");
if (failed || ringBad || scaleBad) process.exit(1);
