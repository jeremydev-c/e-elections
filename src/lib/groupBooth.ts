import { randomBytes, randomInt } from "node:crypto";
import { Types } from "mongoose";
import type { NextRequest } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { signToken, verifyToken } from "@/lib/session";
import { GroupError, castGroupBallot, isOpen, publicPosts, type Doc } from "@/lib/groupVote";
import { LIMITS, postsFor, type BoothState, type DeskBooth } from "@/lib/groups";
import { GroupBooth, GroupElection, GroupVoter } from "@/models/Group";

/**
 * Voting booths. A screen opens /booth and shows six digits; the helper types them at the
 * desk, and from then on that screen (its cookie) belongs to one election. The desk calls a
 * voter to it by name, and it can cast that one voter's ballot and nothing else.
 */
export const BOOTH_COOKIE = "ee_booth";
export const BOOTH_TTL = 61 * 24 * 60 * 60;
export const boothToken = (id: string) => signToken({ role: "booth", bid: id }, BOOTH_TTL);

const PAIRING_MS = 15 * 60_000;
/** A booth that has not asked for this long is off or out of range. It asks every 1.5 seconds. */
const LOST_MS = 15_000;

type Booth = {
  _id: Types.ObjectId;
  election?: Types.ObjectId;
  number?: number;
  pairCode?: string;
  turn?: { id: string; voter: Types.ObjectId; name: string; group: string };
  seenAt: Date;
};
const duplicate = (err: unknown) => (err as { code?: number }).code === 11000;

async function boothOf(req: NextRequest): Promise<Booth> {
  const token = await verifyToken<{ role?: string; bid?: string }>(req.cookies.get(BOOTH_COOKIE)?.value);
  await connectDB();
  const booth = token?.role === "booth" ? await GroupBooth.findById(token.bid).lean() : null;
  if (!booth) throw new GroupError("This screen is not a booth yet.", 404);
  return booth as unknown as Booth;
}

/** A new screen, waiting to be connected. */
export async function newBooth(): Promise<{ id: string; state: BoothState }> {
  await connectDB();
  await GroupBooth.init();
  for (let i = 0; i < 20; i++) {
    const code = String(randomInt(1_000_000)).padStart(6, "0");
    try {
      const b = await GroupBooth.create({ pairCode: code, seenAt: new Date(), expiresAt: new Date(Date.now() + PAIRING_MS) });
      return { id: String(b._id), state: { state: "pairing", code } };
    } catch (err) {
      if (!duplicate(err)) throw err;
    }
  }
  throw new GroupError("Many people are voting right now. Please send your vote again.", 503);
}

/** What this screen should show now. Asked every moment or two, so it writes to the database only now and then. */
export async function boothState(req: NextRequest): Promise<BoothState> {
  const b = await boothOf(req);
  const now = Date.now();
  if (now - b.seenAt.getTime() > 5000) {
    await GroupBooth.updateOne({ _id: b._id }, { $set: { seenAt: new Date(now), ...(!b.election && { expiresAt: new Date(now + PAIRING_MS) }) } });
  }
  if (!b.election) return { state: "pairing", code: b.pairCode ?? "" };
  const e = (await GroupElection.findById(b.election).lean()) as unknown as Doc | null;
  if (!e) throw new GroupError("This screen is not a booth yet.", 404);
  if (b.turn && isOpen(e)) {
    return { state: "voting", number: b.number!, name: e.name, turn: b.turn.id, voter: b.turn.name, group: b.turn.group, posts: postsFor(publicPosts(e.posts), b.turn.group) };
  }
  const [registered, voted] = await Promise.all([GroupVoter.countDocuments({ election: e._id }), GroupVoter.countDocuments({ election: e._id, hasVoted: true })]);
  return { state: isOpen(e) ? "waiting" : "ended", number: b.number!, name: e.name, slug: e.slug, voted, registered };
}

/** Casts the ballot of the person the desk called to this booth, and closes the booth again. */
export async function castAtBooth(req: NextRequest, turn: unknown, picks: Record<string, unknown>) {
  const b = await boothOf(req);
  const e = b.election ? ((await GroupElection.findById(b.election).lean()) as unknown as Doc | null) : null;
  const gone = () => new GroupError("This ballot was closed at the desk. Ask them to open it again.", 409);
  if (!e || !b.turn || b.turn.id !== turn) throw gone();
  const { voter, name, group } = b.turn;
  return castGroupBallot(e, { _id: voter, name, group: group ?? "" }, picks, async (session) => {
    // In the same transaction as the ballot, so a turn can never be cancelled and counted.
    const closed = await GroupBooth.updateOne({ _id: b._id, "turn.id": b.turn!.id }, { $unset: { turn: 1 } }, { session });
    if (!closed.modifiedCount) throw gone();
  });
}

/* ---- The desk ------------------------------------------------------------------------------- */

export async function listBooths(e: Doc): Promise<DeskBooth[]> {
  const rows = (await GroupBooth.find({ election: e._id }).sort({ number: 1 }).lean()) as unknown as Booth[];
  return rows.map((b) => ({
    id: String(b._id),
    number: b.number!,
    ready: Date.now() - b.seenAt.getTime() < LOST_MS,
    voter: b.turn ? { id: String(b.turn.voter), name: b.turn.name } : null,
  }));
}

export async function connectBooth(e: Doc, rawCode: unknown) {
  if (!isOpen(e)) throw new GroupError("Voting has ended.", 403);
  const code = String(rawCode ?? "").replace(/\D/g, "");
  for (let i = 0; i < 5; i++) {
    const used = new Set((await GroupBooth.find({ election: e._id }, { number: 1 }).lean()).map((b) => b.number));
    if (used.size >= LIMITS.booths) throw new GroupError("One election can have up to 30 booths.");
    let number = 1;
    while (used.has(number)) number++;
    try {
      const done = code.length === 6 && (await GroupBooth.updateOne(
        { pairCode: code, election: { $exists: false }, expiresAt: { $gt: new Date() } },
        { $set: { election: e._id, number, expiresAt: new Date(e.closesAt.getTime() + 86_400_000) }, $unset: { pairCode: 1 } }
      ));
      if (!done || !done.modifiedCount) throw new GroupError("No booth is showing that number. Check the screen and try again.", 404);
      return;
    } catch (err) {
      if (!duplicate(err)) throw err; // two helpers took the same booth number: take the next one
    }
  }
}

export async function callVoter(e: Doc, voterId: string, boothId: string) {
  if (!isOpen(e)) throw new GroupError("Voting has ended.", 403);
  const voter = Types.ObjectId.isValid(voterId) ? await GroupVoter.findOne({ _id: voterId, election: e._id }).lean() : null;
  if (!voter) throw new GroupError("That voter was not found.", 404);
  if (voter.hasVoted) throw new GroupError("This person has already voted.", 409);
  try {
    const turn = { id: randomBytes(12).toString("hex"), voter: voter._id, name: voter.name, group: voter.group ?? "" };
    const done = Types.ObjectId.isValid(boothId) && (await GroupBooth.updateOne({ _id: boothId, election: e._id, turn: { $exists: false } }, { $set: { turn } }));
    if (!done || !done.modifiedCount) throw new GroupError("That booth is busy. Choose another one.", 409);
  } catch (err) {
    if (duplicate(err)) throw new GroupError("This person is already at a booth.", 409);
    throw err;
  }
}

export async function cancelTurn(e: Doc, boothId: string) {
  if (Types.ObjectId.isValid(boothId)) await GroupBooth.updateOne({ _id: boothId, election: e._id }, { $unset: { turn: 1 } });
}

export async function disconnectBooth(e: Doc, boothId: string) {
  if (Types.ObjectId.isValid(boothId)) await GroupBooth.deleteOne({ _id: boothId, election: e._id });
}
