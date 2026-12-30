/**
 * Reads class lists from Excel (.xlsx) and CSV files, in the browser: the file itself is
 * never uploaded, only the names, admission numbers and classes the organiser confirms.
 */

export type Student = { name: string; ref: string; group: string };
export type ClassList = { students: Student[]; skipped: number };
export type Sheet = { name: string; rows: string[][] };

export const FILE_TYPES = ".xlsx,.csv,.txt";
const MAX_FILE = 8_000_000;

/** What went wrong, as a key the page can translate. */
export class FileProblem extends Error {
  constructor(public reason: "old" | "big" | "unreadable" | "empty" | "photo") {
    super(reason);
  }
}

/* ---- Files to rows of text ------------------------------------------------------------------ */

export async function readFile(file: { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> }): Promise<ClassList> {
  if (file.size > MAX_FILE) throw new FileProblem("big");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let sheets: Sheet[];
  try {
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) sheets = await readXlsx(bytes);
    else if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new FileProblem("old"); // Excel 97-2003 .xls
    else sheets = [{ name: "", rows: readCsv(decode(bytes)) }];
  } catch (err) {
    throw err instanceof FileProblem ? err : new FileProblem("unreadable");
  }
  const list = findStudents(sheets, file.name);
  if (!list.students.length) throw new FileProblem("empty");
  return list;
}

/** Excel on Windows still writes CSV files in the old Windows alphabet. */
function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export function readCsv(text: string): string[][] {
  const sample = text.slice(0, 5000);
  const mark = ["\t", ";", ","].map((c) => ({ c, n: sample.split(c).length })).sort((a, b) => b.n - a.n)[0].c;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (ch === '"' && !cell.trim()) {
      quoted = true;
      cell = "";
    } else if (ch === mark) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      rows.push([...row, cell]);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.map((r) => r.map(tidy));
}

const tidy = (s: string) => s.replace(/[\s\u00a0\u200b\ufeff]+/g, " ").trim();

/** An .xlsx file is a zip of XML files. Only the sheet names and the cell values are read. */
async function readXlsx(bytes: Uint8Array): Promise<Sheet[]> {
  const files = await unzip(bytes);
  const xml = (path: string) => files.get(path)?.() ?? Promise.resolve("");
  // Files from some programs write <x:row> where Excel writes <row>.
  const bare = (s: string) => s.replace(/<(\/?)[a-z][a-z0-9]*:(?=[a-z])/gi, "<$1");

  const shared = [...bare(await xml("xl/sharedStrings.xml")).matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const targets = new Map(
    [...bare(await xml("xl/_rels/workbook.xml.rels")).matchAll(/<Relationship\s[^>]*>/g)].map((m) => [attr(m[0], "Id"), attr(m[0], "Target")])
  );
  const sheets: Sheet[] = [];
  for (const m of bare(await xml("xl/workbook.xml")).matchAll(/<sheet\s[^>]*>/g)) {
    if (attr(m[0], "state").toLowerCase().includes("hidden")) continue;
    const target = targets.get(attr(m[0], "r:id") || attr(m[0], "id")) ?? "";
    const body = bare(await xml(target.startsWith("/") ? target.slice(1) : `xl/${target}`));
    const rows: string[][] = [];
    for (const r of body.matchAll(/<row(?:\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const row: string[] = [];
      for (const c of (r[1] ?? "").matchAll(/<c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const at = columnOf(attr(c[1] ?? "", "r")) ?? row.length;
        if (at > 200) continue;
        const type = attr(c[1] ?? "", "t");
        const value = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(c[2] ?? "")?.[1] ?? "";
        const text = type === "s" ? (shared[Number(value)] ?? "") : type === "inlineStr" ? textOf(c[2] ?? "") : type === "e" ? "" : unescape(value);
        while (row.length < at) row.push("");
        row[at] = tidy(text);
      }
      rows.push(row);
    }
    sheets.push({ name: tidy(attr(m[0], "name")), rows });
  }
  return sheets;
}

const attr = (tag: string, name: string) => unescape(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)?.slice(1).find((v) => v !== undefined) ?? "");
/** The text of a cell: every <t>, without the reading hints Excel adds for Japanese. */
const textOf = (s: string) => [...s.replace(/<rPh[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescape(m[1])).join("");
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (s: string) =>
  s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (whole, hex, dec, name) => {
    if (name) return NAMED[name.toLowerCase()];
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
/** "C12" is column 2. */
function columnOf(ref: string): number | undefined {
  const letters = /^[A-Z]{1,3}/.exec(ref)?.[0];
  return letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : undefined;
}

/** Finds each file in the zip through its table of contents; unpacks one only when it is read. */
async function unzip(bytes: Uint8Array): Promise<Map<string, () => Promise<string>>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new FileProblem("unreadable");
  const files = new Map<string, () => Promise<string>>();
  let at = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0 && view.getUint32(at, true) === 0x02014b50; i--) {
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const [nameLen, extraLen, noteLen] = [28, 30, 32].map((o) => view.getUint16(at + o, true));
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
    files.set(name, async () => {
      const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const packed = bytes.slice(from, from + size);
      if (method === 0) return new TextDecoder().decode(packed);
      return inflate(packed);
    });
    at += 46 + nameLen + extraLen + noteLen;
  }
  return files;
}

async function inflate(packed: Uint8Array<ArrayBuffer>): Promise<string> {
  const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const text = new TextDecoder();
  let out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out + text.decode();
    out += text.decode(value, { stream: true });
    // No class list unpacks to this much: it is broken, or made to freeze the page.
    if (out.length > 60_000_000) throw new FileProblem("big");
  }
}

/* ---- Rows of text to students ---------------------------------------------------------------- */

const HEAD = {
  name: /^(?:(?:full|student'?s?|learner'?s?|pupil'?s?|candidate'?s?|member'?s?|voter'?s?)\s*)*names?(?:\s*(?:of|in)\b.*)?$|^names?\s*of\b|^(?:students?|learners?|members?)$|^(?:majina|jina)\b/i,
  part: /^(?:sur\s*name|last\s*name|family\s*name|first\s*name|middle\s*name|second\s*name|third\s*name|other\s*names?)s?$/i,
  ref: /^(?:adm|admission|admn|reg|registration|member(?:ship)?|student|learner|index|assessment|upi|staff|nambari)\b.*(?:no|num|number|id|#)?\.?$|^(?:upi|adm|id)\.?(?:\s*(?:no|number))?\.?$/i,
  level: /^(?:class|form|grade|year|darasa|kidato|level)(?:\s*(?:\/|&|and)?\s*stream)?(?:\s*name)?$/i,
  stream: /^(?:stream|section|mkondo)$/i,
};
/** Lines under a list that are not students. */
const NOT_A_PERSON = /^(?:total|sub\s*total|boys|girls|male|female|class\s*teacher|teacher|principal|signature|signed|date|prepared|approved|sign|jumla|mwalimu|n\/?a)\b/i;
/** "Form 3 East", "GRADE 10 B", "3E": a class, wherever it is written. */
const CLASS = /\b(form|grade|class|year|std|standard|darasa|kidato)\s*[-:.]?\s*(\d{1,2}|one|two|three|four)\b\s*[-:.]?\s*([a-z]+)?/i;
const NUMBERS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4" };
/** Words that follow a class in a title but are not a stream: "FORM 3 CLASS LIST 2027". */
const NOT_A_STREAM = /^(?:class|list|lists|students?|names?|register|term|stream|streams|year|and|of|the|orodha|all|nominal|roll|xlsx|csv)$/i;

const hasLetters = (s: string) => /\p{L}{2}/u.test(s);

export function findStudents(sheets: Sheet[], fileName = ""): ClassList {
  const students: Student[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  const fileClass = classIn(fileName.replace(/\.[a-z]+$/i, "").replace(/[_-]+/g, " "));

  // Guess at a sheet without headings only when no sheet has any: otherwise it is probably notes.
  const anyHeadings = sheets.some((s) => s.rows.some((r) => columnsOf(r)));

  for (const { name: sheetName, rows } of sheets) {
    const sheetClass = classIn(sheetName);
    let cols: Columns | null = null;
    let titleClass = "";
    if (!anyHeadings) cols = guessColumns(rows);
    for (const row of rows) {
      // One sheet can hold several lists, one under another, each with its own title and headings.
      const heading = columnsOf(row);
      if (heading) {
        cols = heading;
        // The heading of the numbers can be missing, or lost in a photo.
        cols.ref ??= numbersIn(rows, row.flatMap((c, i) => (c ? [] : [i])));
        continue;
      }
      const filled = row.filter(Boolean);
      if (!filled.length) continue;
      if (filled.length <= 2 && classIn(filled.join(" ")) && (!cols || !cols.level.length || filled.length === 1)) {
        titleClass = classIn(filled.join(" "));
        continue;
      }
      if (!cols) continue;
      const raw = tidy(cols.name.map((c) => row[c] ?? "").join(" "));
      if (!raw) continue; // an empty numbered line
      if (!hasLetters(raw) || NOT_A_PERSON.test(raw) || raw.length > 60) {
        skipped++;
        continue;
      }
      const student = {
        name: nameCase(raw.replace(/^\d+\s*[.)]\s*/, "").replace(/\s*,\s*/g, " ")),
        ref: (cols.ref === undefined ? "" : (row[cols.ref] ?? "")).replace(/^(\d+)\.0+$/, "$1").replace(/^\d{1,3}\s+(?=\S*\d)/, "").slice(0, 24),
        group: classFrom(cols, row) || titleClass || sheetClass || fileClass,
      };
      const key = studentKey(student);
      if (seen.has(key)) skipped++;
      else {
        seen.add(key);
        students.push(student);
      }
    }
  }
  return { students, skipped };
}

/** Two rows with the same key are the same person. */
export const studentKey = (s: { name: string; ref?: string; group?: string }) => `${s.name.toLowerCase()}|${(s.ref ?? "").toLowerCase()}|${(s.group ?? "").toLowerCase()}`;

type Columns = { name: number[]; ref?: number; level: number[]; levelWord: string };

/** The meaning of each column, if this row is a row of headings. */
function columnsOf(row: string[]): Columns | null {
  // A photo can run two narrow headings together: "No Adm No".
  const clean = row.map((c) => (c.length < 40 ? c.replace(/[.:*]+$/, "").replace(/^(?:s\s*\/?\s*)?no\.?\s+(?=adm|reg|name|member)/i, "").trim() : ""));
  const where = (re: RegExp) => clean.flatMap((c, i) => (re.test(c) ? [i] : []));
  const parts = where(HEAD.part);
  const whole = where(HEAD.name);
  if (!parts.length && !whole.length) return null;
  // A lone cell that says "Students" is a title, not a heading... unless it is the only column.
  const name = parts.length > 1 || !whole.length ? inNameOrder(parts, clean) : whole.slice(0, 1);
  const ref = where(HEAD.ref).filter((i) => !name.includes(i))
    // An admission number beats an index or UPI number when a list has both.
    .sort((a, b) => Number(/^adm/i.test(clean[b])) - Number(/^adm/i.test(clean[a])))[0];
  const level = where(HEAD.level).slice(0, 1);
  return { name, ref, level: [...level, ...where(HEAD.stream).slice(0, 1)], levelWord: level.length ? (/form|grade|year/i.exec(clean[level[0]])?.[0] ?? "") : "" };
}
/** Surname last, as people say their names. */
const inNameOrder = (cols: number[], heads: string[]) => {
  const rank = (i: number) => (/^first/i.test(heads[i]) ? 0 : /^(?:sur|last|family)/i.test(heads[i]) ? 2 : 1);
  return [...cols].sort((a, b) => rank(a) - rank(b) || a - b);
};

/** No headings: the names are in the column with the most letters and spaces. */
function guessColumns(rows: string[][]): Columns | null {
  const width = Math.max(0, ...rows.map((r) => r.length));
  const count = (col: number, ok: (s: string) => boolean) => rows.filter((r) => ok(r[col] ?? "")).length;
  const cols = Array.from({ length: width }, (_, i) => i);
  const best = cols.map((i) => ({ i, n: count(i, (s) => /^\p{L}[\p{L}'’.-]*(?:\s+\p{L}[\p{L}'’.-]*)+$/u.test(s) && !classIn(s)) })).sort((a, b) => b.n - a.n)[0];
  const name = best?.n ? best.i : width === 1 ? 0 : -1;
  if (name < 0) return null;
  const level = cols.filter((i) => i !== name && count(i, (s) => !!classIn(s)) > rows.length / 2).slice(0, 1);
  const ref = numbersIn(rows, cols.filter((i) => i !== name && !level.includes(i)));
  return { name: [name], ref, level, levelWord: "" };
}

/** The column of admission numbers: all different, and not just 1, 2, 3 down the page. Phone numbers are too long. */
function numbersIn(rows: string[][], cols: number[]): number | undefined {
  const found = cols.flatMap((i) => {
    const values = rows.map((r) => r[i] ?? "").filter((s) => /^(?=.*\d)[\w/-]{2,8}$/.test(s));
    const real = values.length > rows.length / 2 && new Set(values).size === values.length && values.some((v, k) => k > 0 && Number(v) !== Number(values[k - 1]) + 1);
    return real ? [{ i, length: values.join("").length / values.length }] : [];
  });
  return found.sort((a, b) => b.length - a.length)[0]?.i; // the longest: row numbers are short
}

function classFrom(cols: Columns, row: string[]): string {
  const said = tidy(cols.level.map((c) => row[c] ?? "").join(" ")).replace(/^(\d+)\.0+\b/, "$1");
  if (!said) return "";
  // A column headed "Form" that holds "3" or "3 East" means Form 3 or Form 3 East.
  return classIn(/^\d/.test(said) && cols.levelWord ? `${cols.levelWord} ${said}` : said) || nameCase(said).slice(0, 40);
}

/** "FORM THREE EAST CLASS LIST" becomes "Form 3 East". Empty when there is no class in the text. */
export function classIn(text: string): string {
  const m = CLASS.exec(text.replace(/\b(\d{1,2})([a-z])\b/gi, "$1 $2"));
  if (!m) return "";
  const stream = m[3] && !NOT_A_STREAM.test(m[3]) ? ` ${m[3].length === 1 ? m[3].toUpperCase() : nameCase(m[3])}` : "";
  return `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${NUMBERS[m[2].toLowerCase()] ?? Number(m[2])}${stream}`;
}

/** ACHIENG O'BRIEN and achieng o'brien become Achieng O'Brien; anything already mixed is left alone. */
export function nameCase(s: string): string {
  if (s !== s.toUpperCase() && s !== s.toLowerCase()) return s;
  return s.toLowerCase().replace(/(^|[\s'’.-])(\p{L})/gu, (_, before, letter) => before + letter.toUpperCase());
}

/** "Form 3" for "Form 3 East", so a post can be for one whole form. */
export const levelOf = (group: string) => /^(?:\p{L}+\s)?\d{1,2}(?=\s|$)/u.exec(group)?.[0] ?? "";
/** Form 2 before Form 10. */
export const byClass = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
