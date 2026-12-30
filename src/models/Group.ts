import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";

/**
 * Group elections (schools, chamas, SACCOs, clubs), kept apart from the national
 * election: their own collections, their own chain per election.
 */
const candidateSchema = new Schema({ id: { type: String, required: true }, name: { type: String, required: true } }, { _id: false });
const postSchema = new Schema(
  { id: { type: String, required: true }, title: { type: String, required: true }, candidates: { type: [candidateSchema], required: true }, classes: { type: [String], default: [] } },
  { _id: false }
);

const groupElectionSchema = new Schema(
  {
    slug: { type: String, required: true, unique: true },
    kind: { type: String, required: true },
    mode: { type: String, enum: ["codes", "booth"], default: "codes" },
    name: { type: String, required: true },
    // Fixed once created: they are part of the chain's genesis (lib/groupVote.ts).
    posts: { type: [postSchema], required: true },
    closesAt: { type: Date, required: true },
    addedLate: { type: Number, default: 0 },
    // Tip of this election's chain, advanced with a compare-and-swap.
    head: {
      seq: { type: Number, default: 0 },
      lastHash: { type: String, required: true },
      seal: { type: String },
    },
  },
  { versionKey: false, timestamps: { createdAt: true, updatedAt: false } }
);
export type GroupElectionDoc = InferSchemaType<typeof groupElectionSchema>;
export const GroupElection: Model<GroupElectionDoc> =
  (models.GroupElection as Model<GroupElectionDoc>) || model<GroupElectionDoc>("GroupElection", groupElectionSchema, "group_elections");

/**
 * SECRET BALLOT: a voter record says only THAT someone voted. It keeps no time and no
 * receipt, because in a group of forty either one could point at their ballot.
 */
const groupVoterSchema = new Schema(
  {
    election: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true },
    group: { type: String, default: "" }, // a class, such as Form 3 East
    ref: { type: String, default: "" }, // an admission or member number
    // The code itself is never stored, only a keyed hash of it to look it up by.
    codeHash: { type: String, required: true },
    codeVersion: { type: Number, default: 1 },
    hasVoted: { type: Boolean, default: false },
  },
  { versionKey: false }
);
groupVoterSchema.index({ election: 1, codeHash: 1 }, { unique: true });
export type GroupVoterDoc = InferSchemaType<typeof groupVoterSchema>;
export const GroupVoter: Model<GroupVoterDoc> =
  (models.GroupVoter as Model<GroupVoterDoc>) || model<GroupVoterDoc>("GroupVoter", groupVoterSchema, "group_voters");

/** Anonymous, hash-chained ballots. The _id is the receipt: an ObjectId would contain the exact second. */
const groupBallotSchema = new Schema(
  {
    _id: { type: String, required: true },
    election: { type: Schema.Types.ObjectId, required: true },
    seq: { type: Number, required: true },
    selections: { type: Map, of: String, required: true },
    timestamp: { type: Date, required: true }, // rounded down to the hour
    previousHash: { type: String, required: true },
    currentHash: { type: String, required: true },
    seal: { type: String, required: true },
  },
  { versionKey: false }
);
groupBallotSchema.index({ election: 1, seq: 1 }, { unique: true });
export type GroupBallotDoc = InferSchemaType<typeof groupBallotSchema>;
export const GroupBallot: Model<GroupBallotDoc> =
  (models.GroupBallot as Model<GroupBallotDoc>) || model<GroupBallotDoc>("GroupBallot", groupBallotSchema, "group_ballots");

/**
 * A booth screen. It holds the voter it is open for only until they vote: the turn is
 * removed in the same transaction that adds their anonymous ballot.
 */
const groupBoothSchema = new Schema(
  {
    election: { type: Schema.Types.ObjectId },
    number: { type: Number },
    pairCode: { type: String },
    turn: {
      type: new Schema({ id: { type: String, required: true }, voter: { type: Schema.Types.ObjectId, required: true }, name: String, group: String }, { _id: false }),
    },
    seenAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false }
);
groupBoothSchema.index({ pairCode: 1 }, { unique: true, sparse: true });
groupBoothSchema.index({ "turn.voter": 1 }, { unique: true, sparse: true }); // nobody stands at two booths
groupBoothSchema.index({ election: 1, number: 1 }, { unique: true, partialFilterExpression: { number: { $exists: true } } });
groupBoothSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export type GroupBoothDoc = InferSchemaType<typeof groupBoothSchema>;
export const GroupBooth: Model<GroupBoothDoc> =
  (models.GroupBooth as Model<GroupBoothDoc>) || model<GroupBoothDoc>("GroupBooth", groupBoothSchema, "group_booths");
