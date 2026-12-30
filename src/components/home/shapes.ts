/**
 * The places 1,500 beads can take on the home page: a collar, a fingerprint, a hanging curtain of
 * results and a map of Kenya. Every shape is a list of positions along a string, in its own units
 * (roughly -1 to 1), so the same beads can fly from one shape to the next.
 */

export const N = 1500;
/** Sample result shown on the home page. The real count lives on /results. */
export const SHARES = [0.41, 0.31, 0.19, 0.09];
/** Bead length along the string, as a share of the distance between two rows. */
const GAP = 0.7;

export type ColorKey = "k" | "w" | "r" | "g" | "y";
type Point = [number, number];

export type Shape = {
  x: Float32Array;
  y: Float32Array;
  /** Direction of the string at each bead. */
  a: Float32Array;
  color: ColorKey[];
  on: Uint8Array;
  /** Row pitch, which sets the bead size. */
  pitch: number;
};

const { PI, sin, cos, min, max, abs, sqrt, floor, round, ceil, hypot, atan2 } = Math;
const TAU = PI * 2;

export const clamp = (x: number, lo = 0, hi = 1) => min(hi, max(lo, x));
/** A triangle wave from 1 to 0 to 1: the zigzag of beadwork. */
const tri = (u: number) => abs((((u % 1) + 1) % 1) - 0.5) * 2;

function empty(): Shape {
  return {
    x: new Float32Array(N),
    y: new Float32Array(N),
    a: new Float32Array(N),
    color: new Array<ColorKey>(N).fill("k"),
    on: new Uint8Array(N).fill(1),
    pitch: 0.05,
  };
}

/* ---- Collar: one spiral string ------------------------------------------------------------- */

const INNER = 0.235;

export type Collar = Shape & { r: Float32Array; th: Float32Array };

export function makeCollar(): Collar {
  let p = 0.06;
  for (let k = 0; k < 30; k++) {
    let th = 0;
    let n = 0;
    for (;;) {
      const r = INNER + (p * th) / TAU;
      if (r > 1 - p / 2) break;
      th += (GAP * p) / r;
      n++;
    }
    p *= sqrt(n / N);
  }
  const s: Collar = { ...empty(), r: new Float32Array(N), th: new Float32Array(N), pitch: p * 1.0005 };
  let th = 0;
  for (let i = 0; i < N; i++) {
    const r = INNER + (s.pitch * th) / TAU;
    s.r[i] = r;
    s.th[i] = th;
    th += (GAP * s.pitch) / r;
  }
  return s;
}

/** Rings and triangles in three colours. */
export function collarColor(s: Collar, i: number, [a, b, c]: [ColorKey, ColorKey, ColorKey]): ColorKey {
  const ring = floor((s.r[i] - INNER) / s.pitch);
  const u = ((s.th[i] % TAU) / TAU) * 20;
  const t = tri(u);
  if (ring === 0 || ring === 3) return a;
  if (ring < 3) return b;
  if (ring < 8) return t < (ring - 3) / 5.2 ? b : a;
  if (ring === 8) return c;
  if (ring < 13) return t > (ring - 8) / 5 ? c : a;
  if (ring === 13) return b;
  return floor(u * 3) % 2 ? a : b;
}

/* ---- Fingerprint: evenly spaced ridges that follow a whorl's direction field ----------------- */

const CORES: Point[] = [[-0.015, 0.2], [0.04, -0.1]];
const DELTAS: Point[] = [[-0.63, -0.6], [0.67, -0.52]];
/** Beads are thinner than the ridge spacing, so the ridges stay readable. */
const RIDGE = 0.74;

function direction(x: number, y: number) {
  let t = 0;
  for (const [a, b] of CORES) t += atan2(y - b, x - a);
  for (const [a, b] of DELTAS) t -= atan2(y - b, x - a);
  return t / 2 + 0.12 * sin(x * 3.1 + y * 2.2);
}
const insidePrint = (x: number, y: number) => (x / 0.735) ** 2 + (y / 0.985) ** 2 + 0.035 * sin(atan2(y, x) * 5 + 1) < 1;

function ridges(d: number): [number, number, number][] {
  const grid = new Map<number, [number, number, number][]>();
  const near = (x: number, y: number, m: number, own: number) => {
    const a = floor(x / d);
    const b = floor(y / d);
    for (let i = -1; i < 2; i++)
      for (let j = -1; j < 2; j++)
        for (const q of grid.get((a + i) * 4096 + b + j) ?? []) if (q[2] !== own && hypot(q[0] - x, q[1] - y) < m) return true;
    return false;
  };
  const lines: Point[][] = [];
  const st = (d * GAP * RIDGE) / 4;
  let id = 0;

  const half = (x0: number, y0: number, sign: number) => {
    const pts: Point[] = [];
    let [x, y, px, py] = [x0, y0, 0, 0];
    for (let k = 0; k < 4000; k++) {
      const t = direction(x, y);
      let dx = cos(t);
      let dy = sin(t);
      if (k === 0 ? sign < 0 : dx * px + dy * py < 0) [dx, dy] = [-dx, -dy];
      const t2 = direction(x + (dx * st) / 2, y + (dy * st) / 2);
      let ex = cos(t2);
      let ey = sin(t2);
      if (ex * dx + ey * dy < 0) [ex, ey] = [-ex, -ey];
      x += ex * st;
      y += ey * st;
      px = ex;
      py = ey;
      if (!insidePrint(x, y) || near(x, y, d * RIDGE, id)) break;
      let loops = false;
      for (let q = 0; q < pts.length - 30 && !loops; q += 3) loops = hypot(pts[q][0] - x, pts[q][1] - y) < d * RIDGE;
      if (loops) break;
      pts.push([x, y]);
    }
    return pts;
  };
  const trace = (x0: number, y0: number) => {
    if (!insidePrint(x0, y0) || near(x0, y0, d * 0.9, -1)) return;
    id++;
    const forward = half(x0, y0, 1);
    const line: Point[] = [...half(x0, y0, -1).reverse(), [x0, y0], ...forward];
    if (line.length < 30) return;
    for (let q = 0; q < line.length; q += 2) {
      const [x, y] = line[q];
      const key = floor(x / d) * 4096 + floor(y / d);
      const cell = grid.get(key);
      if (cell) cell.push([x, y, id]);
      else grid.set(key, [[x, y, id]]);
    }
    lines.push(line);
  };

  trace(0.01, 0.05);
  for (let q = 0; q < lines.length; q++)
    for (let k = 0; k < lines[q].length; k += 5) {
      const [x, y] = lines[q][k];
      const t = direction(x, y);
      trace(x - sin(t) * d, y + cos(t) * d);
      trace(x + sin(t) * d, y - cos(t) * d);
    }
  for (let y = -1; y < 1; y += d) for (let x = -0.8; x < 0.8; x += d) trace(x, y);

  const beads: [number, number, number][] = [];
  for (const l of lines)
    for (let q = 2; q < l.length - 1; q += 4) {
      const a = l[max(0, q - 2)];
      const b = l[min(l.length - 1, q + 2)];
      beads.push([l[q][0], l[q][1], atan2(b[1] - a[1], b[0] - a[0])]);
    }
  return beads;
}

export function makePrint(): Shape {
  let d = 0.054;
  let beads = ridges(d);
  for (let k = 0; k < 7 && !(beads.length >= N && beads.length < N * 1.03); k++) {
    d *= sqrt(beads.length / (N * 1.012));
    beads = ridges(d);
  }
  const s = empty();
  s.pitch = d * RIDGE;
  for (let i = 0; i < N; i++) {
    const b = beads[i];
    if (b) [s.x[i], s.y[i], s.a[i]] = b;
    else {
      s.on[i] = 0;
      s.y[i] = -1;
    }
  }
  // A last ridge cut down to a few beads looks like a mistake, so it is hidden.
  for (let i = N - 1; i > N - 9; i--)
    if (hypot(s.x[i] - s.x[i - 1], s.y[i] - s.y[i - 1]) > d * 1.6) {
      s.on.fill(0, i);
      break;
    }
  return s;
}

/* ---- Kenya: an outline string, then rows inside it in the flag's bands ------------------------ */

const BORDER: Point[] = (
  [
    [34.07, -1.06], [33.9, -0.95], [33.89, 0.11], [34.18, 0.52], [34.67, 1.18], [35.04, 1.91], [34.6, 3.05], [34.48, 3.56],
    [34, 4.25], [34.62, 4.85], [35.3, 5.5], [35.82, 5.34], [35.82, 4.78], [36.16, 4.45], [36.86, 4.45], [38.12, 3.6],
    [38.67, 3.62], [39.56, 3.42], [39.85, 3.84], [40.77, 4.26], [41.17, 3.92], [41.86, 3.92], [40.98, 2.78], [40.99, -0.86],
    [41.58, -1.68], [40.88, -2.08], [40.64, -2.5], [40.26, -2.57], [40.12, -3.28], [39.8, -3.68], [39.6, -4.35], [39.2, -4.68],
    [37.77, -3.68], [37.7, -3.1],
  ] as Point[]
).map(([lon, lat]) => [(lon - 37.9) / 5.1, (lat - 0.42) / 5.1]);

function insideKenya(x: number, y: number) {
  let inside = false;
  for (let i = 0, j = BORDER.length - 1; i < BORDER.length; j = i++) {
    const [a, b] = BORDER[i];
    const [d, e] = BORDER[j];
    if (b > y !== e > y && x < ((d - a) * (y - b)) / (e - b) + a) inside = !inside;
  }
  return inside;
}
function toBorder(x: number, y: number) {
  let m = 9;
  for (let i = 0, j = BORDER.length - 1; i < BORDER.length; j = i++) {
    const [a, b] = BORDER[i];
    const [d, e] = BORDER[j];
    const t = clamp(((x - a) * (d - a) + (y - b) * (e - b)) / ((d - a) ** 2 + (e - b) ** 2));
    m = min(m, hypot(x - a - t * (d - a), y - b - t * (e - b)));
  }
  return m;
}

export type Kenya = Shape & { border: number };

export function makeKenya(): Kenya {
  type Bead = [number, number, number, ColorKey];
  let border = 0;
  const lay = (p: number) => {
    const beads: Bead[] = [];
    let carry = 0;
    BORDER.forEach(([a, b], i) => {
      const [d, e] = BORDER[(i + 1) % BORDER.length];
      const len = hypot(d - a, e - b);
      let q = carry;
      for (; q < len; q += GAP * p) beads.push([a + ((d - a) * q) / len, b + ((e - b) * q) / len, atan2(e - b, d - a), "w"]);
      carry = q - len;
    });
    border = beads.length;
    for (let y = 1, row = 0; y > -1.05; y -= p, row++) {
      const line: Bead[] = [];
      for (let x = -0.8 + ((row % 2) * GAP * p) / 2; x < 0.8; x += GAP * p) {
        if (!insideKenya(x, y) || toBorder(x, y) <= p * 0.92) continue;
        const v = (1 - y) / 2 + 0.028 * tri(x * 5.5);
        line.push([x, y, 0, v < 0.33 ? "k" : v < 0.385 ? "w" : v < 0.62 ? "r" : v < 0.675 ? "w" : "g"]);
      }
      if (row % 2) line.reverse();
      beads.push(...line);
    }
    return beads;
  };
  let p = 0.045;
  let beads = lay(p);
  for (let k = 0; k < 14 && abs(beads.length - N) >= 4; k++) {
    p *= sqrt(beads.length / N);
    beads = lay(p);
  }
  while (beads.length < N - 6) {
    p *= 0.9985;
    beads = lay(p);
  }
  const s: Kenya = { ...empty(), pitch: p, border };
  for (let i = 0; i < N; i++) {
    const b = beads[i];
    if (b) [s.x[i], s.y[i], s.a[i], s.color[i]] = b;
    else s.on[i] = 0;
  }
  return s;
}

/* ---- Results: a bead curtain. Average string length is the share of the vote ------------------ */

export type Curtain = Shape & { /** Middle and lowest point of each candidate's strings. */ ends: Point[] };

export const makeCurtain = (): Curtain => ({ ...empty(), ends: [[0, -1], [0, -1], [0, -1], [0, -1]] });

export function hangCurtain(s: Curtain, w: number, h: number) {
  const counts = SHARES.map((q) => round(N * q));
  counts[3] = N - counts[0] - counts[1] - counts[2];
  const colW = (w / 4) * 0.84;
  let best = { p: 0, n: 5, amp: 1 };
  for (let n = 5; n < 30; n++) {
    const amp = n * 0.32;
    const p = min(colW / n, h / ((counts[0] / n + amp * 0.5 + 1) * GAP));
    if (p > best.p) best = { p, n, amp };
  }
  const { p, n, amp } = best;
  s.pitch = p;
  let i = 0;
  s.ends = counts.map((count, k) => {
    const len = Array.from({ length: n }, (_, j) => floor(count / n + amp * (0.5 - abs((2 * (j + 0.5)) / n - 1))));
    let left = count - len.reduce((a, b) => a + b, 0);
    for (let e = 0; left > 0; left--, e++) len[(floor(n / 2) + (e % 2 ? 1 : -1) * ceil(e / 2) + n * 4) % n]++;
    const cx = -w / 2 + ((k + 0.5) * w) / 4;
    len.forEach((l, j) => {
      for (let c = 0; c < l; c++, i++) {
        const row = j % 2 ? l - 1 - c : c;
        s.x[i] = cx + (j - (n - 1) / 2) * p;
        s.y[i] = -(row + 0.5) * GAP * p;
        s.color[i] = (["r", "k", "g", "y"] as const)[k];
      }
    });
    return [cx, -max(...len) * GAP * p] as Point;
  });
}
