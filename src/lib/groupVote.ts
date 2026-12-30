import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { Types, type ClientSession } from "mongoose";
import type { NextRequest } from "next/server";
import { connectDB, withTransaction } from "@/lib/mongodb";
import { RECEIPT_ALPHABET, chainGenesis, computeBallotHash, generateReceiptCode, sealBallot, sealHead, sealMatches, verifyChain } from "@/lib/hashChain";
import { groupKey } from "@/lib/secrets";
import { signToken, verifyToken } from "@/lib/session";
import {
  BLANK, LIMITS, cleanCode, isGroupKind, postsFor, repeatedNames, repeatedPeople, showCode,
  type GroupKind, type GroupMode, type GroupPost, type GroupPublic, type GroupResults, type Person,
} from "@/lib/groups";
import { GroupBallot, GroupBooth, GroupElection, GroupVoter } from "@/models/Group";

/** A problem the person can fix; the message is shown to them (and translated in sw.ts). */
export class GroupError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export type Doc = {
  _id: Types.ObjectId;
  slug: string;
  kind: string;
  mode?: string;
  name: string;
  posts: GroupPost[];
  closesAt: Date;
  createdAt?: Date;
  addedLate?: number;
  head: { seq: number; lastHash: string; seal?: string | null };
};

/* ---- Codes and keys ------------------------------------------------------------------------ */

/** Letters and digits from a keyed hash: 5 bits each, no 0/O/1/I. */
function derive(label: string, length: number): string {
  const bytes = createHmac("sha256", groupKey()).update(label).digest();
  return Array.from({ length }, (_, i) => RECEIPT_ALPHABET[bytes[i] & 31]).join("");
}
/**
 * A voter's one-time code (40 bits). It is worked out from the server key whenever the
 * organiser needs it, so a stolen database contains no codes at all.
 */
const voterCode = (voterId: string, version: number) => derive(`voter|${voterId}|${version}`, 8);
const codeHash = (electionId: string, code: string) => createHmac("sha256", groupKey()).update(`code|${electionId}|${code}`).digest("hex");
/** The organiser's private key (80 bits), also never stored. */
export const organiserKey = (electionId: string) => derive(`organiser|${electionId}`, 16);

/** Opens only the desk: a helper can call voters to a booth, but not end or delete the election. */
export const deskKey = (electionId: string) => derive(`desk|${electionId}`, 16);

function sameText(a: string, b: string) {
  const [x, y] = [a, b].map((s) => createHash("sha256").update(s).digest());
  return timingSafeEqual(x, y);
}

/* ---- Organiser session ---------------------------------------------------------------------- */

export const ORGANISER_TTL = 60 * 24 * 60 * 60;
export const organiserCookie = (electionId: string) => `ee_org_${electionId}`;
export const organiserToken = (electionId: string) => signToken({ role: "organiser", gid: electionId }, ORGANISER_TTL);
export const deskCookie = (electionId: string) => `ee_desk_${electionId}`;
export const deskToken = (electionId: string) => signToken({ role: "desk", gid: electionId }, ORGANISER_TTL);
export function roleOfKey(electionId: string, key: string): "organiser" | "desk" | null {
  const k = cleanCode(key);
  return sameText(k, organiserKey(electionId)) ? "organiser" : sameText(k, deskKey(electionId)) ? "desk" : null;
}

async function holds(req: NextRequest, cookie: string, role: string, id: string) {
  const token = await verifyToken<{ role?: string; gid?: string }>(req.cookies.get(cookie)?.value);
  return token?.role === role && token.gid === id;
}

export async function requireOrganiser(req: NextRequest, slug: string): Promise<Doc> {
  const election = await findElection(slug);
  const id = String(election._id);
  if (!(await holds(req, organiserCookie(id), "organiser", id))) throw new GroupError("Open your private organiser link to manage this election.", 401);
  return election;
}

/** The desk is open to the organiser and to helpers with the desk link. */
export async function requireDesk(req: NextRequest, slug: string): Promise<Doc> {
  const election = await findElection(slug);
  const id = String(election._id);
  if (!(await holds(req, organiserCookie(id), "organiser", id)) && !(await holds(req, deskCookie(id), "desk", id))) {
    throw new GroupError("Open the desk link the organiser gave you.", 401);
  }
  if (election.mode !== "booth") throw new GroupError("This election has no booths.", 409);
  return election;
}

/* ---- Creating ------------------------------------------------------------------------------- */

const SAME_PERSON = "Someone is on the list twice, or two people share an admission number.";

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max + 1) : "");

export type NewGroup = { kind: GroupKind; mode: GroupMode; name: string; posts: { title: string; candidates: string[]; classes: string[] }[]; voters: Person[]; closesAt: Date };

/** Checks everything the start page sends. The page checks too, but only this counts. */
export function readNewGroup(body: Record<string, unknown>, now = new Date()): NewGroup {
  if (!isGroupKind(body.kind)) throw new GroupError("Choose who is voting.");
  const name = text(body.name, LIMITS.name);
  if (name.length < 3 || name.length > LIMITS.name) throw new GroupError("Give your election a name of 3 to 80 letters.");

  const rawPosts = Array.isArray(body.posts) ? body.posts : [];
  if (!rawPosts.length || rawPosts.length > LIMITS.posts) throw new GroupError("Add between 1 and 60 posts or questions.");
  const posts = rawPosts.map((p: { title?: unknown; candidates?: unknown; classes?: unknown }) => {
    const title = text(p?.title, LIMITS.title);
    const candidates = (Array.isArray(p?.candidates) ? p.candidates : []).map((c) => text(c, LIMITS.candidate)).filter(Boolean);
    if (!title || title.length > LIMITS.title) throw new GroupError("Every post needs a name of up to 120 letters.");
    if (candidates.length < 2 || candidates.length > LIMITS.candidates || candidates.some((c) => c.length > LIMITS.candidate)) {
      throw new GroupError("Every post needs between 2 and 15 candidates.");
    }
    if (repeatedNames(candidates).length) throw new GroupError("Two candidates for the same post have the same name.");
    const classes = [...new Set((Array.isArray(p?.classes) ? p.classes : []).map((c) => text(c, LIMITS.group)).filter(Boolean))];
    return { title, candidates, classes };
  });
  if (repeatedNames(posts.map((p) => p.title)).length) throw new GroupError("Two posts have the same name.");

  const voters = readPeople(body.voters);
  if (voters.length < LIMITS.minVoters) throw new GroupError("Add at least 5 voters, so nobody can work out who voted for whom.");

  for (const p of posts) {
    // A class rep elected by three people is not a secret ballot.
    if (p.classes.length && voters.filter((v) => p.classes.includes(v.group)).length < LIMITS.minVoters) {
      throw new GroupError("A post for one class needs at least 5 voters in that class.");
    }
  }
  if (voters.some((v) => !postsFor(posts, v.group).length)) throw new GroupError("Some classes have nothing to vote for. Add a post for everyone, or one for each class.");

  const closesAt = new Date(String(body.closesAt ?? ""));
  const ahead = closesAt.getTime() - now.getTime();
  if (!(ahead >= LIMITS.minMinutes * 60_000 && ahead <= LIMITS.maxDays * 86_400_000)) {
    throw new GroupError("Voting must end between 10 minutes and 60 days from now.");
  }
  return { kind: body.kind, mode: body.mode === "booth" ? "booth" : "codes", name, posts, voters, closesAt };
}

/** Voters arrive as plain names, or as { name, group, ref } from a class list. Anything else is dropped here. */
function readPeople(raw: unknown): Person[] {
  const voters = (Array.isArray(raw) ? raw : [])
    .map((v) => (v && typeof v === "object" ? { name: text(v.name, LIMITS.candidate), group: text(v.group, LIMITS.group), ref: text(v.ref, LIMITS.ref) } : { name: text(v, LIMITS.candidate), group: "", ref: "" }))
    .filter((v) => v.name);
  if (voters.length > LIMITS.maxVoters) throw new GroupError("One election can have up to 3,000 voters.");
  if (voters.some((v) => v.group.length > LIMITS.group || v.ref.length > LIMITS.ref)) throw new GroupError("A class name can be up to 40 letters, and an admission number up to 24.");
  if (voters.some((v) => v.name.length > LIMITS.candidate)) throw new GroupError("A voter's name can be up to 60 letters.");
  if (repeatedPeople(voters).length) throw new GroupError(SAME_PERSON);
  return voters;
}

/**
 * This election's chain. Its id includes a fingerprint of the name, posts, candidates and who votes for each,
 * and the genesis hash is made from it, so editing a candidate afterwards breaks every ballot.
 */
function chainOf(e: Pick<Doc, "_id" | "name" | "posts">): string {
  const definition = JSON.stringify([e.name, e.posts.map((p) => [p.id, p.title, p.candidates.map((c) => [c.id, c.name]), ...(p.classes?.length ? [p.classes] : [])])]);
  return `group:${e._id}:${createHash("sha256").update(definition).digest("hex")}`;
}

function voterDocs(electionId: Types.ObjectId, people: Person[]) {
  return people.map((person) => {
    const _id = new Types.ObjectId();
    return { _id, election: electionId, ...person, codeVersion: 1, codeHash: codeHash(String(electionId), voterCode(String(_id), 1)), hasVoted: false };
  });
}

function slugFor(name: string) {
  const words = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  const tail = Array.from({ length: 6 }, () => RECEIPT_ALPHABET[randomInt(32)]).join("").toLowerCase();
  return words ? `${words}-${tail}` : tail;
}

export async function createGroup(input: NewGroup): Promise<{ id: string; slug: string; key: string }> {
  await connectDB();
  // The unique indexes must exist before the first vote, not some time after it.
  await Promise.all([GroupElection.init(), GroupVoter.init(), GroupBallot.init(), GroupBooth.init()]);

  const _id = new Types.ObjectId();
  const posts: GroupPost[] = input.posts.map((p, i) => ({
    id: `p${i + 1}`,
    title: p.title,
    classes: p.classes,
    candidates: p.candidates.map((name, j) => ({ id: `p${i + 1}c${j + 1}`, name })),
  }));
  const slug = slugFor(input.name);
  const lastHash = chainGenesis(chainOf({ _id, name: input.name, posts }));
  await withTransaction(async (session) => {
    await GroupVoter.insertMany(voterDocs(_id, input.voters), { session });
    await GroupElection.create([{ _id, slug, kind: input.kind, mode: input.mode, name: input.name, posts, closesAt: input.closesAt, head: { seq: 0, lastHash } }], { session });
  });
  return { id: String(_id), slug, key: organiserKey(String(_id)) };
}

/* ---- Reading -------------------------------------------------------------------------------- */

export async function findElection(slug: string): Promise<Doc> {
  await connectDB();
  const e = /^[a-z0-9-]{4,60}$/.test(slug) ? await GroupElection.findOne({ slug }).lean() : null;
  if (!e) throw new GroupError("This election was not found. Check the link.", 404);
  return e as unknown as Doc;
}

export const isOpen = (e: Pick<Doc, "closesAt">) => e.closesAt.getTime() > Date.now();

export const publicPosts = (posts: GroupPost[]): GroupPost[] =>
  posts.map((p) => ({ id: p.id, title: p.title, candidates: p.candidates.map((c) => ({ id: c.id, name: c.name })), classes: [...(p.classes ?? [])] }));

export async function publicView(e: Doc): Promise<GroupPublic> {
  const open = isOpen(e);
  const [registered, voted] = await Promise.all([
    GroupVoter.countDocuments({ election: e._id }),
    GroupVoter.countDocuments({ election: e._id, hasVoted: true }),
  ]);
  return {
    slug: e.slug,
    name: e.name,
    kind: e.kind as GroupKind,
    mode: e.mode === "booth" ? "booth" : "codes",
    posts: publicPosts(e.posts),
    createdAt: (e.createdAt ?? e._id.getTimestamp()).toISOString(),
    closesAt: e.closesAt.toISOString(),
    open,
    registered,
    voted,
    addedLate: e.addedLate ?? 0,
    // Nobody, not even the organiser, can see a count while people are still voting.
    results: open ? null : await countVotes(e),
  };
}

type StoredBallot = { _id: string; seq: number; selections: Map<string, string> | Record<string, string>; timestamp: Date; previousHash: string; currentHash: string; seal: string };
const forHash = (b: StoredBallot, chain: string) => ({
  chain,
  seq: b.seq,
  receiptCode: b._id,
  selections: b.selections instanceof Map ? Object.fromEntries(b.selections) : { ...b.selections },
  timestamp: b.timestamp,
  previousHash: b.previousHash,
  currentHash: b.currentHash,
  seal: b.seal,
});

/** Recomputes the whole chain, then counts from it. Only called once voting has ended. */
async function countVotes(e: Doc): Promise<GroupResults> {
  const [docs, voted] = await Promise.all([
    GroupBallot.find({ election: e._id }).sort({ seq: 1 }).lean(),
    GroupVoter.countDocuments({ election: e._id, hasVoted: true }),
  ]);
  const chain = chainOf(e);
  const ballots = (docs as unknown as StoredBallot[]).map((b) => forHash(b, chain));
  const audit = verifyChain(ballots, e.head, voted, chain);
  return {
    posts: e.posts.map((p) => {
      const votes = new Map(p.candidates.map((c) => [c.id, 0]));
      let blank = 0;
      for (const b of ballots) {
        const pick = b.selections[p.id];
        if (votes.has(pick)) votes.set(pick, votes.get(pick)! + 1);
        else if (pick === BLANK) blank++; // otherwise this post was not on that class's ballot
      }
      const top = Math.max(...votes.values());
      return {
        id: p.id,
        blank,
        candidates: [...votes].map(([id, n]) => ({ id, votes: n })),
        winners: top > 0 ? [...votes].filter(([, n]) => n === top).map(([id]) => id) : [],
      };
    }),
    ballots: ballots.length,
    intact: audit.intact,
    problems: [...new Set(audit.issues.map((i) => i.problem))],
    fingerprint: e.head.lastHash,
  };
}

/* ---- Voting --------------------------------------------------------------------------------- */

const CLOSED = "Voting has ended.";
const USED = "This code has already been used to vote.";

type Voter = { _id: Types.ObjectId; name: string; group: string };

export async function voterForCode(e: Doc, rawCode: unknown): Promise<Voter> {
  if (!isOpen(e)) throw new GroupError(CLOSED, 403);
  if (e.mode === "booth") throw new GroupError("In this election you vote at a booth, not with a code.", 403);
  const code = cleanCode(String(rawCode ?? "")).slice(0, 20);
  const voter = code.length === 8 ? await GroupVoter.findOne({ election: e._id, codeHash: codeHash(String(e._id), code) }).lean() : null;
  if (!voter) throw new GroupError("That code is not right. Check it and try again.", 404);
  if (voter.hasVoted) throw new GroupError(USED, 409);
  return { _id: voter._id as Types.ObjectId, name: voter.name, group: voter.group ?? "" };
}

/** Votes are stored rounded to the hour: in a small group an exact time could name the voter. */
const hourFloor = (d: Date) => new Date(Math.floor(d.getTime() / 3_600_000) * 3_600_000);

export async function castWithCode(e: Doc, rawCode: unknown, raw: Record<string, unknown>) {
  return castGroupBallot(e, await voterForCode(e, rawCode), raw);
}

/**
 * All or nothing: marks the voter as voted and adds one anonymous sealed ballot to this
 * election's chain. `also` runs in the same transaction (a booth closes its turn there).
 */
export async function castGroupBallot(e: Doc, voter: Voter, raw: Record<string, unknown>, also?: (session?: ClientSession) => Promise<void>): Promise<{ receiptCode: string }> {
  const selections: Record<string, string> = {};
  for (const p of postsFor(publicPosts(e.posts), voter.group)) {
    const pick = raw?.[p.id];
    if (pick !== BLANK && !p.candidates.some((c) => c.id === pick)) throw new GroupError("Answer every question, or choose to skip it.");
    selections[p.id] = pick as string;
  }
  const chain = chainOf(e);

  return inTurn(String(e._id), () => withTransaction(async (session) => {
    const locked = await GroupVoter.findOneAndUpdate({ _id: voter._id, hasVoted: false }, { $set: { hasVoted: true } }, { session });
    if (!locked) throw new GroupError(e.mode === "booth" ? "This person has already voted." : USED, 409);
    try {
      await also?.(session);
      for (let attempt = 0; attempt < 15; attempt++) {
        const now = await GroupElection.findById(e._id, { head: 1, closesAt: 1 }).session(session ?? null).lean();
        if (!now || !isOpen(now)) throw new GroupError(CLOSED, 403);
        const { seq: prevSeq, lastHash: previousHash, seal: prevSeal } = now.head!;
        const seq = prevSeq + 1;
        const receiptCode = generateReceiptCode("GE");
        const timestamp = hourFloor(new Date());
        const currentHash = computeBallotHash({ chain, seq, receiptCode, selections, timestamp, previousHash });
        const advanced = await GroupElection.updateOne(
          { _id: e._id, "head.seq": prevSeq, "head.lastHash": previousHash, closesAt: { $gt: new Date() } },
          { $set: { head: { seq, lastHash: currentHash, seal: sealHead(seq, currentHash, chain) } } },
          { session }
        );
        if (!advanced.modifiedCount) continue;
        try {
          await GroupBallot.create([{ _id: receiptCode, election: e._id, seq, selections, timestamp, previousHash, currentHash, seal: sealBallot(currentHash) }], { session });
        } catch (err) {
          if (!session) {
            await GroupElection.updateOne({ _id: e._id, "head.lastHash": currentHash }, { $set: { head: { seq: prevSeq, lastHash: previousHash, seal: prevSeal ?? undefined } } });
          }
          throw err;
        }
        return { receiptCode };
      }
      throw new GroupError("Many people are voting right now. Please send your vote again.", 503);
    } catch (err) {
      if (!session) await GroupVoter.updateOne({ _id: voter._id }, { $set: { hasVoted: false } });
      throw err;
    }
  }));
}

/**
 * Every ballot links to the one before it, so two at the same moment make the database reject one
 * and try again, and an unlucky voter could wait half a minute. Here they queue instead, first come
 * first served. This only saves time: the transaction is still what keeps the count right, also
 * when several servers run at once.
 */
const queues = new Map<string, Promise<void>>();
function inTurn<T>(electionId: string, job: () => Promise<T>): Promise<T> {
  const mine = (queues.get(electionId) ?? Promise.resolve()).then(job);
  const done = mine.then(() => {}, () => {}).then(() => { if (queues.get(electionId) === done) queues.delete(electionId); });
  queues.set(electionId, done);
  return mine;
}

/** Is this receipt's ballot in the box, unchanged? Never says who it was for. */
export async function checkReceipt(e: Doc, rawCode: string): Promise<{ found: boolean; verified: boolean }> {
  const c = cleanCode(rawCode);
  const id = /^GE[A-Z0-9]{8}$/.test(c) ? `GE-${c.slice(2, 6)}-${c.slice(6)}` : "";
  const b = id ? ((await GroupBallot.findOne({ _id: id, election: e._id }).lean()) as unknown as StoredBallot | null) : null;
  if (!b) return { found: false, verified: false };
  const chain = chainOf(e);
  const [parent, child] = await Promise.all([
    b.seq === 1 ? null : GroupBallot.findOne({ election: e._id, seq: b.seq - 1 }, { currentHash: 1 }).lean(),
    GroupBallot.findOne({ election: e._id, seq: b.seq + 1 }, { previousHash: 1 }).lean(),
  ]);
  const verified =
    computeBallotHash(forHash(b, chain)) === b.currentHash &&
    sealMatches(sealBallot(b.currentHash), b.seal) &&
    b.previousHash === (b.seq === 1 ? chainGenesis(chain) : parent?.currentHash) &&
    (!child || child.previousHash === b.currentHash);
  return { found: true, verified };
}

/* ---- Organiser ------------------------------------------------------------------------------ */

export async function listVoters(e: Doc) {
  const rows = await GroupVoter.find({ election: e._id }).sort({ name: 1 }).collation({ locale: "en" }).lean();
  return rows.map((v) => ({
    id: String(v._id),
    name: v.name,
    group: v.group ?? "",
    ref: v.ref ?? "",
    hasVoted: !!v.hasVoted,
    // A used code is no use to anyone, so it is not shown again.
    code: v.hasVoted || e.mode === "booth" ? "" : showCode(voterCode(String(v._id), v.codeVersion ?? 1)),
  }));
}

export async function addVoters(e: Doc, rawNames: unknown, group: unknown = "") {
  if (!isOpen(e)) throw new GroupError(CLOSED, 403);
  const people = readPeople((Array.isArray(rawNames) ? rawNames : []).map((n) => (typeof n === "string" ? { name: n, group } : n)));
  if (!people.length) throw new GroupError("Type at least one name.");
  if (people.some((p) => !postsFor(publicPosts(e.posts), p.group).length)) throw new GroupError("Choose a class that is already in this election.");
  const existing = await GroupVoter.find({ election: e._id }, { name: 1, group: 1, ref: 1 }).lean();
  if (existing.length + people.length > LIMITS.maxVoters) throw new GroupError("One election can have up to 3,000 voters.");
  if (repeatedPeople([...existing.map((v) => ({ name: v.name, group: v.group ?? "", ref: v.ref ?? "" })), ...people]).length) throw new GroupError(SAME_PERSON);
  await withTransaction(async (session) => {
    const now = await GroupElection.findById(e._id, { "head.seq": 1 }).session(session ?? null).lean();
    await GroupVoter.insertMany(voterDocs(e._id, people), { session });
    if (now?.head?.seq) await GroupElection.updateOne({ _id: e._id }, { $inc: { addedLate: people.length } }, { session });
  });
}

/** For a lost or leaked code. The old one stops working at once. */
export async function replaceCode(e: Doc, voterId: string) {
  if (!Types.ObjectId.isValid(voterId)) throw new GroupError("That voter was not found.", 404);
  const v = await GroupVoter.findOne({ _id: voterId, election: e._id }).lean();
  if (!v) throw new GroupError("That voter was not found.", 404);
  const version = (v.codeVersion ?? 1) + 1;
  const done = await GroupVoter.updateOne(
    { _id: voterId, hasVoted: false, codeVersion: v.codeVersion },
    { $set: { codeVersion: version, codeHash: codeHash(String(e._id), voterCode(voterId, version)) } }
  );
  if (!done.modifiedCount) throw new GroupError("This person has already voted.", 409);
}

/** Only before anyone has voted: later it could be used to keep someone out. */
export async function removeVoter(e: Doc, voterId: string) {
  if (!Types.ObjectId.isValid(voterId)) throw new GroupError("That voter was not found.", 404);
  if (e.head.seq > 0) throw new GroupError("Voting has started, so nobody can be removed.", 409);
  if ((await GroupVoter.countDocuments({ election: e._id })) <= LIMITS.minVoters) {
    throw new GroupError("Add at least 5 voters, so nobody can work out who voted for whom.", 409);
  }
  await GroupVoter.deleteOne({ _id: voterId, election: e._id, hasVoted: false });
}

export async function endVoting(e: Doc) {
  await GroupElection.updateOne({ _id: e._id, closesAt: { $gt: new Date() } }, { $set: { closesAt: new Date() } });
  await GroupBooth.updateMany({ election: e._id }, { $unset: { turn: 1 } });
}

/** Removes the election, its voters' names and every ballot for good. */
export async function deleteGroup(e: Doc) {
  await withTransaction(async (session) => {
    await GroupElection.deleteOne({ _id: e._id }, { session });
    await GroupVoter.deleteMany({ election: e._id }, { session });
    await GroupBallot.deleteMany({ election: e._id }, { session });
    await GroupBooth.deleteMany({ election: e._id }, { session });
  });
}
