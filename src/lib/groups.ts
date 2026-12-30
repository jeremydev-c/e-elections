/**
 * Group elections: a school, chama, SACCO or club runs its own vote at /start.
 * This file is shared by the pages and the server, so it holds no secrets.
 */

export const GROUP_KINDS = ["school", "chama", "sacco", "club", "faith", "other"] as const;
export type GroupKind = (typeof GROUP_KINDS)[number];
export const isGroupKind = (v: unknown): v is GroupKind => GROUP_KINDS.includes(v as GroupKind);

export const LIMITS = {
  name: 80,
  title: 120,
  candidate: 60,
  posts: 60,
  candidates: 15,
  /** Fewer voters than this and a result could reveal how someone voted. */
  minVoters: 5,
  maxVoters: 3000,
  group: 40,
  ref: 24,
  booths: 30,
  minMinutes: 10,
  maxDays: 60,
} as const;

/** What a voter sends for a question they do not want to answer. */
export const BLANK = "blank";

/**
 * How people vote. "codes": each voter has a one-time code, for their own phone or a slip.
 * "booth": a helper at the desk taps the voter's name and a connected booth screen opens for them.
 */
export type GroupMode = "codes" | "booth";

/** `classes`: only voters in these classes get this post. Empty means everyone. */
export type GroupPost = { id: string; title: string; candidates: { id: string; name: string }[]; classes: string[] };

/** A voter on the list. `group` is a class ("Form 3 East"), `ref` an admission or member number. */
export type Person = { name: string; group: string; ref: string };
export const postsFor = <P extends { classes: string[] }>(posts: P[], group: string) => posts.filter((p) => !p.classes.length || p.classes.includes(group));

export type DeskBooth = { id: string; number: number; ready: boolean; voter: { id: string; name: string } | null };
/** What a booth screen shows. */
export type BoothState =
  | { state: "pairing"; code: string }
  | { state: "waiting" | "ended"; number: number; name: string; slug: string; voted: number; registered: number }
  | { state: "voting"; number: number; name: string; turn: string; voter: string; group: string; posts: GroupPost[] };

export type GroupResults = {
  posts: { id: string; blank: number; candidates: { id: string; votes: number }[]; winners: string[] }[];
  ballots: number;
  /** Every ballot, link, seal and the turnout were recomputed and match. */
  intact: boolean;
  problems: string[];
  fingerprint: string;
};

export type GroupPublic = {
  slug: string;
  name: string;
  kind: GroupKind;
  mode: GroupMode;
  posts: GroupPost[];
  createdAt: string;
  closesAt: string;
  open: boolean;
  registered: number;
  voted: number;
  /** Voters added after the first ballot was cast: shown to everyone. */
  addedLate: number;
  results: GroupResults | null;
};

export type GroupVoterRow = Person & { id: string; code: string; hasVoted: boolean; qr?: { size: number; path: string } };

/** One tidy name per line: trims, drops numbering like "3." and empty lines. */
export function parseNames(text: string): string[] {
  return text
    .split(/[\n\r;]+/)
    .map((l) => l.replace(/^\s*(?:\d{1,4}\s*[.):-]|[-*•])\s*/, "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/** Names that appear more than once, ignoring capitals. */
export function repeatedNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  for (const n of names) seen.set(n.toLowerCase(), (seen.get(n.toLowerCase()) ?? 0) + 1);
  return names.filter((n, i) => seen.get(n.toLowerCase())! > 1 && names.findIndex((m) => m.toLowerCase() === n.toLowerCase()) === i);
}

/** The classes on a voter list, Form 2 before Form 10, with how many are in each and how many have voted. */
export function classesOf(voters: { group: string; hasVoted?: boolean }[]) {
  const found = new Map<string, { group: string; total: number; voted: number }>();
  for (const v of voters) {
    const c = found.get(v.group) ?? { group: v.group, total: 0, voted: 0 };
    c.total++;
    if (v.hasVoted) c.voted++;
    found.set(v.group, c);
  }
  return [...found.values()].sort((a, b) => a.group.localeCompare(b.group, "en", { numeric: true }));
}

/** People who are on the list twice: the same person, or two people sharing an admission number. */
export function repeatedPeople(people: Person[]): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const p of people) {
    const keys = [`p|${p.name}|${p.ref}|${p.group}`.toLowerCase(), ...(p.ref ? [`r|${p.ref}`.toLowerCase()] : [])];
    if (keys.some((k) => seen.has(k))) twice.add(p.ref ? `${p.name} (${p.ref})` : p.name);
    keys.forEach((k) => seen.add(k));
  }
  return [...twice];
}

/** "k7qx 8f92" and "K7QX-8F92" are the same code. */
export const cleanCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const showCode = (code: string) => cleanCode(code).replace(/(.{4})(?=.)/g, "$1-");
