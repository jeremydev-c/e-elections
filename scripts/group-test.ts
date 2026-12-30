/**
 * Group elections (/start), tested end to end against a RUNNING server:
 *   1. MONGODB_DB=e_elections_test npx next start -p 3005
 *   2. npx tsx scripts/group-test.ts
 * It refuses to run unless the server reports the e_elections_test database. Every
 * election it makes is deleted at the end.
 */
import path from "node:path";
process.loadEnvFile(path.resolve(__dirname, "..", ".env.local"));
process.env.MONGODB_DB = "e_elections_test";

import mongoose from "mongoose";
import { connectDB } from "../src/lib/mongodb";
import { parseNames, repeatedNames, showCode } from "../src/lib/groups";
import { GroupBallot, GroupElection, GroupVoter } from "../src/models/Group";

const BASE = process.env.E2E_BASE ?? "http://localhost:3005";
let passed = 0;
let failed = 0;
const check = (name: string, ok: boolean, extra: unknown = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !extra ? "" : `  ${JSON.stringify(extra)}`}`);
  if (ok) passed++;
  else failed++;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Reply = { status: number; data: any; cookie?: string };
/** Every test uses its own address, so limits set off by one do not stop another. */
async function call(method: string, url: string, body?: unknown, { cookie, ip = "10.0.0.1", headers = {} }: { cookie?: string; ip?: string; headers?: Record<string, string> } = {}): Promise<Reply> {
  const res = await fetch(`${BASE}/api/groups${url}`, {
    method,
    headers: { "Content-Type": "application/json", "x-forwarded-for": ip, ...(cookie && { cookie }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => ({})), cookie: res.headers.getSetCookie()[0]?.split(";")[0] };
}

const names = Array.from({ length: 30 }, (_, i) => `Test Member ${i + 1}`);
const definition = (over: Record<string, unknown> = {}) => ({
  kind: "chama",
  name: "Group Test Chama",
  posts: [
    { title: "Chairperson", candidates: ["Candidate A", "Candidate B"] },
    { title: "Treasurer", candidates: ["Candidate C", "Candidate D", "Candidate E"] },
    { title: "Should we buy the land?", candidates: ["Yes", "No"] },
  ],
  voters: names,
  closesAt: new Date(Date.now() + 3_600_000).toISOString(),
  ...over,
});

async function main() {
  const health = await (await fetch(`${BASE}/api/health`)).json();
  if (health.database !== "e_elections_test") throw new Error(`Refusing to run: server database is "${health.database}", not e_elections_test.`);
  await connectDB();

  // ---- Names
  check("numbered and messy name lists are tidied", JSON.stringify(parseNames(" 1. Achieng  Otieno\n\n2) Brian\r\n- Fatuma ; Njeri")) === JSON.stringify(["Achieng Otieno", "Brian", "Fatuma", "Njeri"]));
  check("repeated names are found whatever the capitals", repeatedNames(["Ali", "Njeri", "ALI", "ali"]).join() === "Ali");
  check("codes are shown in two halves", showCode("k7qx8f92") === "K7QX-8F92" && showCode("k7qx") === "K7QX");

  // ---- What the start page may not create
  const refuse = async (name: string, over: Record<string, unknown>) => {
    const r = await call("POST", "", definition(over), { ip: "10.0.0.2" });
    check(`refused: ${name}`, r.status === 400 && !!r.data.error, r);
  };
  await refuse("an unknown kind of group", { kind: "country" });
  await refuse("no name", { name: " " });
  await refuse("no posts", { posts: [] });
  await refuse("a post with one candidate", { posts: [{ title: "Chair", candidates: ["Only one"] }] });
  await refuse("the same candidate twice", { posts: [{ title: "Chair", candidates: ["Ali", "ali"] }] });
  await refuse("four voters", { voters: names.slice(0, 4) });
  await refuse("3,001 voters", { voters: Array.from({ length: 3001 }, (_, i) => `V ${i}`) });
  await refuse("two voters with one name", { voters: [...names, names[0]] });
  await refuse("an end time in the past", { closesAt: new Date(Date.now() - 1000).toISOString() });
  await refuse("an end time a year away", { closesAt: new Date(Date.now() + 365 * 86_400_000).toISOString() });
  await refuse("database operators in place of text", { name: { $gt: "" } });
  const forged = await call("POST", "", definition(), { headers: { origin: "https://evil.example" } });
  check("refused: a request from another website", forged.status === 403, forged);

  // ---- Create
  const made = await call("POST", "", definition());
  check("an election is created", made.status === 201 && /^group-test-chama-[a-z0-9]{6}$/.test(made.data.slug) && made.data.key?.length === 16, made);
  const { slug, key } = made.data;
  const organiser = { cookie: made.cookie };
  const manage = await call("GET", `/${slug}/manage`, undefined, organiser);
  const voters: { id: string; name: string; code: string }[] = manage.data.voters ?? [];
  const byName = (n: number) => voters.find((v) => v.name === `Test Member ${n}`)!;
  check("the organiser gets one different code per voter", voters.length === 30 && new Set(voters.map((v) => v.code)).size === 30 && voters.every((v) => /^[2-9A-Z]{4}-[2-9A-Z]{4}$/.test(v.code)));

  const election = (await GroupElection.findOne({ slug }).lean())!;
  const stored = JSON.stringify([election, await GroupVoter.find({ election: election._id }).lean()]);
  check("no code or organiser key is stored in the database", !stored.includes(key) && voters.every((v) => !stored.includes(v.code) && !stored.includes(v.code.replace("-", ""))));

  // ---- Organiser page
  check("the organiser page is closed to everyone else", (await call("GET", `/${slug}/manage`)).status === 401);
  check("nobody else can end the election", (await call("POST", `/${slug}/manage`, { action: "end" })).status === 401);
  check("a wrong organiser key is refused", (await call("POST", `/${slug}/manage/session`, { key: "AAAABBBBCCCCDDDD" }, { ip: "10.0.0.3" })).status === 404);
  const again = await call("POST", `/${slug}/manage/session`, { key: key.toLowerCase() }, { ip: "10.0.0.3" });
  check("the private organiser key opens it on another device", again.status === 200 && (await call("GET", `/${slug}/manage`, undefined, { cookie: again.cookie })).status === 200);
  const other = await call("POST", "", definition({ name: "Another Test Club", kind: "club" }));
  check("one organiser cannot open another's election", (await call("GET", `/${other.data.slug}/manage`, undefined, organiser)).status === 401);
  const slips = await call("GET", `/${slug}/manage?slips=1`, undefined, organiser);
  check("every slip has a QR code", slips.data.voters?.length === 30 && slips.data.voters.every((v: { qr: { size: number; path: string } }) => v.qr.size > 20 && v.qr.path.length > 200));

  // ---- Before voting
  const removed = await call("POST", `/${slug}/manage`, { action: "remove", voter: byName(30).id }, organiser);
  check("a voter can be removed before voting starts", removed.data.voters?.length === 29);
  const swapped = await call("POST", `/${slug}/manage`, { action: "code", voter: byName(29).id }, organiser);
  const fresh = swapped.data.voters?.find((v: { name: string }) => v.name === "Test Member 29")?.code;
  check("a replaced code stops working and the new one works",
    fresh !== byName(29).code &&
    (await call("POST", `/${slug}/enter`, { code: byName(29).code }, { ip: "10.0.0.4" })).status === 404 &&
    (await call("POST", `/${slug}/enter`, { code: fresh }, { ip: "10.0.0.4" })).data.name === "Test Member 29");

  // ---- Voting
  const vote = (code: string, chair: string, treasurer: string, land: string, ip = "10.0.0.5") => call("POST", `/${slug}/vote`, { code, selections: { p1: chair, p2: treasurer, p3: land } }, { ip });
  check("a code from one election is no use in another", (await call("POST", `/${other.data.slug}/enter`, { code: byName(1).code }, { ip: "10.0.0.6" })).status === 404);
  check("an unfinished ballot is refused", (await call("POST", `/${slug}/vote`, { code: byName(1).code, selections: { p1: "p1c1" } })).status === 400);
  check("a candidate who is not standing is refused", (await vote(byName(1).code, "p1c9", "p2c1", "p3c1")).status === 400);
  const first = await vote(byName(1).code.toLowerCase().replace("-", " "), "p1c1", "p2c1", "p3c1");
  check("a vote is accepted and gives a receipt", first.status === 200 && /^GE-[2-9A-Z]{4}-[2-9A-Z]{4}$/.test(first.data.receiptCode), first);
  check("the same code cannot vote twice", (await vote(byName(1).code, "p1c2", "p2c2", "p3c2")).status === 409);

  const race = await Promise.all(Array.from({ length: 5 }, () => vote(byName(2).code, "p1c1", "p2c2", "p3c2")));
  check("five votes at once on one code: only one counts", race.filter((r) => r.status === 200).length === 1, race.map((r) => r.status));
  // Members 3 to 20 together: chair A for even numbers, B for odd; everyone picks treasurer E; every third skips the land.
  const crowd = await Promise.all(Array.from({ length: 18 }, (_, i) => i + 3).map((n) => vote(byName(n).code, n % 2 ? "p1c2" : "p1c1", "p2c3", n % 3 ? "p3c1" : "blank")));
  check("18 people voting at the same moment all count", crowd.every((r) => r.status === 200), crowd.map((r) => r.status));

  // ---- Secrecy
  const during = await call("GET", `/${slug}`);
  check("while voting is open, everyone sees turnout but no results", during.data.voted === 20 && during.data.results === null && !JSON.stringify(during.data).includes("votes"), during.data);
  const peek = await call("GET", `/${slug}/manage`, undefined, organiser);
  check("the organiser cannot see results early either", peek.data.election?.results === null);
  check("a used code is no longer shown to the organiser", peek.data.voters.filter((v: { hasVoted: boolean; code: string }) => v.hasVoted && v.code === "").length === 20);
  const rawVoters = await GroupVoter.find({ election: election._id, hasVoted: true }).lean();
  const rawBallots = await GroupBallot.find({ election: election._id }).lean();
  check("the database has no link from a voter to a ballot",
    rawVoters.every((v) => Object.keys(v).sort().join() === "_id,codeHash,codeVersion,election,group,hasVoted,name,ref") &&
    rawBallots.every((b) => !Object.keys(b).some((k) => /voter|name|code/i.test(k))));
  check("ballots carry only the hour, not the minute", rawBallots.every((b) => b.timestamp.getTime() % 3_600_000 === 0));
  check("nobody can be removed once voting has started", (await call("POST", `/${slug}/manage`, { action: "remove", voter: byName(25).id }, organiser)).status === 409);
  check("someone who has voted cannot get a new code", (await call("POST", `/${slug}/manage`, { action: "code", voter: byName(1).id }, organiser)).status === 409);
  const late = await call("POST", `/${slug}/manage`, { action: "add", names: ["Late Member"] }, organiser);
  check("late additions work and are counted in public", late.data.election?.addedLate === 1 && late.data.voters.length === 30);

  // ---- Guessing
  let stopped = 0;
  for (let i = 0; i < 32; i++) if ((await call("POST", `/${slug}/enter`, { code: "ZZZZ-ZZZZ" }, { ip: "10.0.0.7" })).status === 429) stopped++;
  check("guessing codes is stopped after 30 tries", stopped === 2, stopped);

  // ---- Closing
  const ended = await call("POST", `/${slug}/manage`, { action: "end" }, organiser);
  check("the organiser can end voting", ended.data.election?.open === false);
  check("no vote is accepted after the end", (await vote(byName(25).code, "p1c1", "p2c1", "p3c1")).status === 403);
  const done = (await call("GET", `/${slug}`)).data.results;
  const tally = (p: number) => done.posts[p].candidates.map((c: { votes: number }) => c.votes).join();
  // Chair: 1, 2 and nine even numbers for A; nine odd for B. Land: 1 and twelve for Yes, 2 for No, six skipped.
  check("the count is exactly right", done.ballots === 20 && tally(0) === "11,9" && tally(1) === "1,1,18" && tally(2) === "13,1" && done.posts[2].blank === 6, done);
  check("the winners are right", done.posts[0].winners.join() === "p1c1" && done.posts[1].winners.join() === "p2c3");
  check("the whole chain is checked and intact", done.intact === true && !done.problems.length);
  const receipt = await call("GET", `/${slug}/receipt?code=${first.data.receiptCode}`);
  check("a receipt proves its vote is in the box, without showing it", receipt.data.verified === true && Object.keys(receipt.data).sort().join() === "found,verified");
  check("a made-up receipt is not found", (await call("GET", `/${slug}/receipt?code=GE-AAAA-AAAA`)).status === 404);

  // ---- Tampering straight in the database, then putting it back
  const intact = async () => (await call("GET", `/${slug}`)).data.results.intact as boolean;
  const one = (await GroupBallot.findOne({ election: election._id, seq: 5 }).lean())!;
  const flipped = (one.selections as unknown as Record<string, string>).p1 === "p1c1" ? "p1c2" : "p1c1";
  await GroupBallot.collection.updateOne({ _id: one._id as never }, { $set: { "selections.p1": flipped } });
  check("caught: a vote changed in the database", !(await intact()));
  await GroupBallot.collection.updateOne({ _id: one._id as never }, { $set: { "selections.p1": (one.selections as unknown as Record<string, string>).p1 } });
  await GroupBallot.collection.deleteOne({ _id: one._id as never });
  check("caught: a vote deleted", !(await intact()));
  await GroupBallot.collection.insertOne(one as never);
  await GroupElection.collection.updateOne({ _id: election._id }, { $set: { "posts.0.candidates.0.name": "Someone Else" } });
  check("caught: a candidate renamed after the vote", !(await intact()));
  await GroupElection.collection.updateOne({ _id: election._id }, { $set: { "posts.0.candidates.0.name": "Candidate A" } });
  const lateMember = { election: election._id, name: "Late Member" };
  await GroupVoter.collection.updateOne(lateMember, { $set: { hasVoted: true } });
  check("caught: a voter marked as voted without a vote", !(await intact()));
  await GroupVoter.collection.updateOne(lateMember, { $set: { hasVoted: false } });
  check("put back as it was, everything checks out again", await intact());

  // ---- Delete
  const otherOrganiser = { cookie: other.cookie };
  await call("POST", `/${slug}/manage`, { action: "delete" }, organiser);
  await call("POST", `/${other.data.slug}/manage`, { action: "delete" }, otherOrganiser);
  const leftOver = (await GroupVoter.countDocuments({ election: election._id })) + (await GroupBallot.countDocuments({ election: election._id }));
  check("deleting removes the names and the votes too", (await call("GET", `/${slug}`)).status === 404 && leftOver === 0);

  console.log(`\n${passed} passed, ${failed} failed`);
}

main()
  .catch((e) => {
    console.error(e);
    failed++;
  })
  .finally(async () => {
    await mongoose.disconnect();
    process.exit(failed ? 1 : 0);
  });
