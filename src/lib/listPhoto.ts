import { FileProblem, findStudents, type Student } from "@/lib/classList";

/**
 * Reads a photo of a printed class list with Tesseract, on this device: the photo is never
 * uploaded. Reading print is not perfect and handwriting mostly fails, so every name the reader
 * was not sure of is marked, and the organiser checks the list against the photo.
 */

export type Word = { text: string; confidence: number; x0: number; y0: number; x1: number; y1: number };
export type PhotoStudent = Student & { unsure?: boolean };
export type PhotoList = { students: PhotoStudent[]; skipped: number };
type Grey = { data: Uint8ClampedArray; width: number; height: number };

const LONG_SIDE = 2600;
/** Below this the reader is guessing often enough to need a second look. */
const SURE = 88;

export async function readPhoto(file: File, onProgress?: (part: number) => void): Promise<PhotoList> {
  const picture = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => {
    throw new FileProblem("photo");
  });
  const scale = Math.min(3, LONG_SIDE / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const draw = (turn: number) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(turn);
    ctx.drawImage(picture, -canvas.width / 2, -canvas.height / 2, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const clean = cleanPage(pixels.data, canvas.width, canvas.height);
    for (let i = 0; i < clean.data.length; i++) pixels.data.fill(clean.data[i], i * 4, i * 4 + 3);
    ctx.putImageData(pixels, 0, 0);
  };

  const { createWorker, PSM } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, {
    workerPath: "/ocr/worker.min.js", corePath: "/ocr", langPath: "/ocr", workerBlobURL: false,
    logger: (m) => { if (m.status === "recognizing text") onProgress?.((passes + m.progress) / 2); },
  });
  let passes = 0;
  const read = async (turn: number) => {
    draw(turn);
    const { data } = await worker.recognize(canvas, {}, { blocks: true });
    passes++;
    return wordsOf(data.blocks);
  };
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    let words = await read(0);
    // The first reading shows how crooked the photo is. Straightened, the second one is much better.
    const slope = slopeOf(words);
    if (Math.abs(slope) > 0.006 && Math.abs(slope) < 0.35) words = await read(-Math.atan(slope));
    return studentsFrom(words);
  } finally {
    picture.close();
    await worker.terminate();
  }
}

type Block = { paragraphs: { lines: { words: { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } }[] }[] }[] };
export const wordsOf = (blocks: Block[] | null): Word[] =>
  (blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words.map((w) => ({ text: w.text, confidence: w.confidence, ...w.bbox })))));

/* ---- The picture ---------------------------------------------------------------------------- */

/** Evens out shadows, then removes the ruled lines of the table, which the reader takes for letters. */
export function cleanPage(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Grey {
  const n = width * height;
  const grey = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) grey[i] = rgba[i * 4] * 0.3 + rgba[i * 4 + 1] * 0.59 + rgba[i * 4 + 2] * 0.11;

  // Each pixel against the average around it: a shadow darkens both, ink only one.
  const sums = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let line = 0;
    for (let x = 0; x < width; x++) {
      line += grey[y * width + x];
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1] + line;
    }
  }
  const reach = Math.round(Math.max(width, height) / 50);
  const out = new Uint8ClampedArray(n);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - reach), y1 = Math.min(height, y + reach + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - reach), x1 = Math.min(width, x + reach + 1);
      const sum = sums[y1 * (width + 1) + x1] - sums[y0 * (width + 1) + x1] - sums[y1 * (width + 1) + x0] + sums[y0 * (width + 1) + x0];
      const ratio = grey[y * width + x] / (sum / ((y1 - y0) * (x1 - x0)) + 1);
      out[y * width + x] = Math.max(0, Math.min(255, (ratio - 0.5) * 580));
    }
  }

  // A dark run much longer than any letter is a ruled line.
  const long = Math.round(Math.max(width, height) / 32);
  const line = new Uint8Array(n);
  const mark = (count: number, other: number, step: number, otherStep: number) => {
    for (let a = 0; a < other; a++) {
      let run = 0;
      for (let b = 0; b <= count; b++) {
        if (b < count && out[a * otherStep + b * step] < 150) run++;
        else {
          if (run >= long) for (let k = b - run; k < b; k++) line[a * otherStep + k * step] = 1;
          run = 0;
        }
      }
    }
  };
  mark(width, height, 1, width);
  mark(height, width, width, 1);
  for (let i = 0; i < n; i++) if (line[i]) for (const j of [i, i - 1, i + 1, i - width, i + width]) if (j >= 0 && j < n) out[j] = 255;
  return { data: out, width, height };
}

/* ---- Words on a page to students -------------------------------------------------------------- */

export function studentsFrom(words: Word[]): PhotoList {
  const list = findStudents([{ name: "", rows: rowsFrom(words) }]);
  if (!list.students.length) throw new FileProblem("photo");
  const unsure = new Set(words.filter((w) => w.confidence < SURE).flatMap((w) => bare(w.text).toLowerCase().split(/\s+/)));
  return {
    ...list,
    students: list.students.map((s) => {
      const doubt = [...s.name.split(" "), s.ref].some((part) => part && unsure.has(part.toLowerCase())) || /\d|[^\p{L}\s'’.-]/u.test(s.name) || !s.name.includes(" ") || /\p{L}{11}/u.test(s.name);
      return doubt ? { ...s, unsure: true } : s;
    }),
  };
}

/** Specks and the ends of ruled lines come out as these. */
const bare = (s: string) => s.replace(/^[|[\](){}_~=«»“”"'‘’.,:;—-]+|[|[\](){}_~=«»“”"'‘’,:;—-]+$/g, "");

/** How much the lines of text slope, from neighbours that are clearly on one line. 0.02 is about one degree. */
export function slopeOf(words: Word[]): number {
  if (words.length < 8) return 0;
  const high = middle(words.map((w) => w.y1 - w.y0));
  const slopes: number[] = [];
  for (const a of words) {
    const next = words.filter((b) => b.x0 > a.x1 && b.x0 - a.x1 < high * 12 && Math.abs(b.y1 - a.y1) < high * 0.7).sort((b, c) => b.x0 - c.x0)[0];
    if (next) slopes.push((next.y1 + next.y0 - a.y1 - a.y0) / (next.x1 + next.x0 - a.x1 - a.x0));
  }
  return slopes.length ? middle(slopes) : 0;
}
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

/** Puts words back into the rows and columns of the page, also when the photo is a little crooked. */
export function rowsFrom(raw: Word[]): string[][] {
  const words = raw.map((w) => ({ ...w, text: bare(w.text) })).filter((w) => /[\p{L}\d]/u.test(w.text) && w.confidence > 15);
  if (!words.length) return [];
  const high = middle(words.map((w) => w.y1 - w.y0));
  const slope = slopeOf(words);
  const level = words.map((w) => ({ ...w, y: (w.y0 + w.y1) / 2 - (slope * (w.x0 + w.x1)) / 2 })).sort((a, b) => a.y - b.y);

  const lines: (typeof level)[] = [];
  for (const w of level) {
    const last = lines.at(-1);
    if (last && w.y - last.reduce((sum, v) => sum + v.y, 0) / last.length < high * 0.6) last.push(w);
    else lines.push([w]);
  }
  for (const l of lines) l.sort((a, b) => a.x0 - b.x0);

  // Columns are the strips of the page that stay empty on nearly every row. Titles run across them.
  const isPhrase = (l: Word[]) => l.every((w, i) => !i || w.x0 - l[i - 1].x1 < high * 1.5);
  const table = lines.filter((l) => !isPhrase(l));
  const right = Math.ceil(Math.max(...words.map((w) => w.x1)));
  const filled = new Uint16Array(right + 2);
  for (const l of table) for (const w of l) for (let x = Math.floor(w.x0); x <= w.x1; x++) filled[Math.max(0, x)]++;
  const cuts: number[] = [];
  for (let x = 0, from = 0; x <= right + 1; x++) {
    if (x <= right && filled[x] <= table.length * 0.06) continue;
    if (x - from > high * 0.45 && from > 0 && x <= right) cuts.push((from + x) / 2);
    from = x + 1;
  }
  return lines.map((l) => {
    if (isPhrase(l) && !cuts.some((c) => l.some((w, i) => i && l[i - 1].x1 <= c && w.x0 >= c))) return cell([[l, (l[0].x0 + l[0].x1) / 2]], cuts);
    if (isPhrase(l) && l.some((w) => cuts.some((c) => w.x0 < c && w.x1 > c))) return [l.map((w) => w.text).join(" ")];
    return cell(l.map((w) => [[w], (w.x0 + w.x1) / 2]), cuts);
  });
}

function cell(parts: [Word[], number][], cuts: number[]): string[] {
  const row = Array.from({ length: cuts.length + 1 }, () => "");
  for (const [words, x] of parts) {
    const at = cuts.filter((c) => c < x).length;
    row[at] = [row[at], ...words.map((w) => w.text)].filter(Boolean).join(" ");
  }
  return row;
}
