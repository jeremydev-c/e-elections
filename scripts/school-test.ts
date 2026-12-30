/**
 * A school election with class lists, a desk and booths, end to end against a RUNNING server:
 *   1. MONGODB_DB=e_elections_test npx next start -p 3005
 *   2. npx tsx scripts/school-test.ts
 * It refuses to run unless the server reports the e_elections_test database, and deletes what it makes.
 */
import path from "node:path";
process.loadEnvFile(path.resolve(__dirname, "..", ".env.local"));
process.env.MONGODB_DB = "e_elections_test";

import mongoose from "mongoose";
import { connectDB } from "../src/lib/mongodb";
import { postsFor, type BoothState, type GroupPost } from "../src/lib/groups";
import { GroupBallot, GroupBooth, GroupElection, GroupVoter } from "../src/models/Group";

const BASE = process.env.E2E_BASE ?? "http://localhost:3005";
let passed = 0;
let failed = 0;
const check = (name: string, ok: boolean, extra: unknown = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || extra === "" ? "" : `  ${JSON.stringify(extra).slice(0, 400)}`}`);
  if (ok) passed++;
  else failed++;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Reply = { status: number; data: any; cookies: string[] };
async function call(url: string, body?: unknown, cookie = "", ip = "10.1.0.1"): Promise<Reply> {
  const res = await fetch(`${BASE}/api/groups${url}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": ip, ...(cookie && { cookie }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => ({})), cookies: res.headers.getSetCookie().map((c) => c.split(";")[0]) };
}

const CLASSES = ["Form 2", "Form 3", "Form 4"].flatMap((f) => ["East", "West", "North", "South"].map((s) => `${f} ${s}`));
const PER_CLASS = 50;
const BOOTHS = 8;
const students = CLASSES.flatMap((group, c) => Array.from({ length: PER_CLASS }, (_, i) => ({ name: `Student ${String.fromCharCode(65 + (i % 26))}${i}`, ref: String(5000 + c * PER_CLASS + i), group })));
const school = (over: Record<string, unknown> = {}) => ({
  kind: "school", mode: "booth", name: "School Test",
  posts: [
    { title: "President", candidates: ["Candidate A", "Candidate B", "Candidate C"] },
    { title: "Form 4 captain", candidates: ["Candidate D", "Candidate E"], classes: CLASSES.filter((c) => c.startsWith("Form 4")) },
    ...CLASSES.map((c) => ({ title: `Class rep, ${c}`, candidates: ["Rep One", "Rep Two"], classes: [c] })),
  ],
  voters: students, closesAt: new Date(Date.now() + 3_600_000).toISOString(), ...over,
});

async function main() {
  const health = await (await fetch(`${BASE}/api/health`)).json();
  if (health.database !== "e_elections_test") throw new Error(`Refusing to run: server database is "${health.database}", not e_elections_test.`);
  await connectDB();
  const refuse = async (name: string, over: Record<string, unknown>) => {
    const r = await call("", school(over), "", "10.1.0.2");
    check(`refused: ${name}`, r.status === 400 && !!r.data.error, r);
  };

  // ---- Class lists
  await refuse("two students with one admission number", { voters: [...students, { name: "Someone Else", ref: "5000", group: CLASSES[1] }] });
  await refuse("the same student twice", { voters: [...students, { name: "No Number", ref: "", group: CLASSES[0] }, { name: "no number", ref: "", group: CLASSES[0] }] });
  await refuse("a class with nothing to vote for", { posts: [{ title: "Rep", candidates: ["A", "B"], classes: [CLASSES[0]] }] });
  await refuse("a post for fewer than 5 voters", { voters: [...students, { name: "New One", ref: "9000", group: "Form 1 East" }], posts: [{ title: "President", candidates: ["A", "B"] }, { title: "Rep", candidates: ["A", "B"], classes: ["Form 1 East"] }] });
  await refuse("more than 3,000 voters", { voters: Array.from({ length: 3001 }, (_, i) => ({ name: `V ${i}`, ref: String(i), group: "" })) });

  let t = Date.now();
  const made = await call("", school({ voters: students.map((s) => ({ ...s, phone: "0700000000", marks: 350 })) }));
  check(`600 students in 12 classes created (${Date.now() - t} ms)`, made.status === 201, made);
  const { slug } = made.data;
  const boss = made.cookies.find((c) => c.startsWith("ee_org_"))!;
  const election = (await GroupElection.findOne({ slug }).lean())!;
  const stored = (await GroupVoter.findOne({ election: election._id }).lean())!;
  check("only the name, number and class of a student are kept", Object.keys(stored).sort().join() === "_id,codeHash,codeVersion,election,group,hasVoted,name,ref" && !Object.values(stored).some((v) => ["0700000000", "350"].includes(String(v))), Object.keys(stored));

  // ---- Keys
  const manage = (await call(`/${slug}/manage`, undefined, boss)).data;
  check("the organiser gets a separate key for the desk, and no voter codes", !!manage.desk && manage.desk !== manage.key && manage.voters.every((v: { code: string }) => !v.code));
  const opened = await call(`/${slug}/manage/session`, { key: manage.desk });
  const helper = opened.cookies[0];
  check("the desk key opens only the desk", opened.data.role === "desk" && (await call(`/${slug}/desk`, undefined, helper)).status === 200);
  check("a helper cannot see the organiser's page", (await call(`/${slug}/manage`, undefined, helper)).status === 401);
  check("a helper cannot end or delete the election", (await call(`/${slug}/manage`, { action: "end" }, helper)).status === 401 && (await call(`/${slug}/manage`, { action: "delete" }, helper)).status === 401);
  check("nobody else can see the list of students", (await call(`/${slug}/desk`)).status === 401 && (await call(`/${slug}/desk`, { action: "call" })).status === 401);
  check("the public page names no student", !JSON.stringify((await call(`/${slug}`)).data).includes("Student A0"));

  // ---- Booths
  type Screen = { cookie: string; code: string; id: string };
  const screens: Screen[] = [];
  for (let i = 0; i < BOOTHS; i++) {
    const r = await call("/booth", {}, "", "10.1.1.1");
    screens.push({ cookie: r.cookies[0], code: r.data.code, id: "" });
  }
  check("a new screen shows six digits", screens.every((s) => /^\d{6}$/.test(s.code)));
  check("a wrong number connects nothing", (await call(`/${slug}/desk`, { action: "connect", code: "12" }, helper)).status === 404);
  for (const s of screens) await call(`/${slug}/desk`, { action: "connect", code: s.code }, helper);
  const desk = (await call(`/${slug}/desk`, undefined, helper)).data;
  desk.booths.forEach((b: { id: string }, i: number) => { screens[i].id = b.id; });
  check("eight booths connected and numbered", desk.booths.map((b: { number: number }) => b.number).join() === "1,2,3,4,5,6,7,8", desk.booths);
  check("a used number cannot connect a second time", (await call(`/${slug}/desk`, { action: "connect", code: screens[0].code }, helper)).status === 404);

  const look = async (s: Screen) => (await call("/booth", undefined, s.cookie)).data as BoothState;
  const idle = await look(screens[0]);
  check("an empty booth shows the live count and no ballot", idle.state === "waiting" && idle.registered === 600 && !("posts" in idle), idle);
  check("an empty booth cannot vote", (await call("/booth/vote", { turn: undefined, selections: {} }, screens[0].cookie)).status === 409);
  check("a screen that is not a booth sees nothing", (await call("/booth")).status === 404 && (await call("/booth", undefined, "ee_booth=forged")).status === 404);

  // ---- One voter
  const voters: { id: string; name: string; group: string }[] = desk.voters;
  const one = voters.find((v) => v.group === "Form 4 North")!;
  const act = (body: Record<string, unknown>) => call(`/${slug}/desk`, body, helper);
  await act({ action: "call", voter: one.id, booth: screens[0].id });
  const mine = await look(screens[0]);
  if (mine.state !== "voting") throw new Error("the booth did not open");
  check("a Form 4 North ballot has the president, the Form 4 captain and their own class rep", mine.posts.map((p) => p.title).join() === "President,Form 4 captain,Class rep, Form 4 North", mine.posts.map((p) => p.title));
  check("the same student cannot stand at two booths", (await act({ action: "call", voter: one.id, booth: screens[1].id })).status === 409);
  check("a busy booth cannot be given to someone else", (await act({ action: "call", voter: voters[0].id, booth: screens[0].id })).status === 409);
  const pick = (posts: GroupPost[], n = 0) => Object.fromEntries(posts.map((p) => [p.id, p.candidates[n % p.candidates.length].id]));
  check("another booth cannot cast this ballot", (await call("/booth/vote", { turn: mine.turn, selections: pick(mine.posts) }, screens[1].cookie)).status === 409);
  const foreign = election.posts.find((p) => p.title === "Class rep, Form 2 East")!;
  const without = Object.fromEntries(Object.entries(pick(mine.posts)).filter(([id]) => id !== mine.posts[2].id));
  check("a vote for another class's rep does not count as an answer", (await call("/booth/vote", { turn: mine.turn, selections: { ...without, [foreign.id]: foreign.candidates[0].id } }, screens[0].cookie)).status === 400);
  await act({ action: "cancel", booth: screens[0].id });
  check("a cancelled ballot cannot be cast", (await look(screens[0])).state === "waiting" && (await call("/booth/vote", { turn: mine.turn, selections: pick(mine.posts) }, screens[0].cookie)).status === 409);
  await act({ action: "call", voter: one.id, booth: screens[0].id });
  const again = await look(screens[0]);
  if (again.state !== "voting") throw new Error("the booth did not open again");
  const burst = await Promise.all(Array.from({ length: 10 }, () => call("/booth/vote", { turn: again.turn, selections: { ...pick(again.posts), [foreign.id]: foreign.candidates[0].id } }, screens[0].cookie)));
  check("pressing the button ten times casts one vote", burst.filter((r) => r.status === 200).length === 1 && (await GroupBallot.countDocuments({ election: election._id })) === 1, burst.map((r) => r.status));
  check("the booth forgets the voter as soon as they vote", !JSON.stringify(await GroupBooth.find({ election: election._id }).lean()).includes(one.id) && (await look(screens[0])).state === "waiting");
  check("a student who voted cannot be called again", (await act({ action: "call", voter: one.id, booth: screens[1].id })).status === 409);
  const ballot = JSON.stringify(await GroupBallot.findOne({ election: election._id }).lean());
  check("the ballot does not say whose it is", !ballot.includes(one.id) && !ballot.includes(one.name) && !ballot.includes(foreign.id));

  // ---- The whole queue, as fast as eight booths can go, with 40 students absent
  const queue = voters.filter((v) => v.id !== one.id).slice(0, 559);
  const expected = new Map<string, number>();
  const count = (sel: Record<string, string>) => Object.entries(sel).forEach(([p, c]) => expected.set(`${p}:${c}`, (expected.get(`${p}:${c}`) ?? 0) + 1));
  count(pick(again.posts));
  const receipts: string[] = [];
  const wrong: unknown[] = [];
  const times: number[] = [];
  t = Date.now();
  let next = 0;
  await Promise.all(screens.map(async (s) => {
    while (next < queue.length) {
      const n = next++;
      const v = queue[n];
      const from = Date.now();
      const called = await act({ action: "call", voter: v.id, booth: s.id });
      const b = await look(s);
      if (b.state !== "voting" || b.voter !== v.name || b.group !== v.group || b.posts.length !== postsFor(election.posts as unknown as GroupPost[], v.group).length) { wrong.push([called.status, b]); continue; }
      const sel = pick(b.posts, n);
      let cast = await call("/booth/vote", { turn: b.turn, selections: sel }, s.cookie);
      if (cast.status === 503) cast = await call("/booth/vote", { turn: b.turn, selections: sel }, s.cookie);
      if (cast.status !== 200) wrong.push(cast);
      else { receipts.push(cast.data.receiptCode); count(sel); }
      times.push(Date.now() - from);
    }
  }));
  const seconds = (Date.now() - t) / 1000;
  times.sort((a, b) => a - b);
  check(`559 students through 8 booths in ${seconds.toFixed(0)} s, all votes in (middle ${times[times.length >> 1]} ms, slowest ${times.at(-1)} ms for call, ballot and vote)`, !wrong.length && receipts.length === 559, wrong.slice(0, 3));
  check("every receipt is different", new Set(receipts).size === 559);

  t = Date.now();
  const live = (await call(`/${slug}/desk?live=1&voted=3&registered=600`, undefined, helper)).data;
  check(`the desk is told who has voted (${Date.now() - t} ms)`, live.voted === 560 && live.votedIds.length === 560 && !live.changed);
  check("and only the booths when nothing changed", !(await call(`/${slug}/desk?live=1&voted=560&registered=600`, undefined, helper)).data.votedIds);
  check("no results before voting ends", !(await call(`/${slug}`)).data.results);

  // ---- Late additions, the end, and a change from outside
  const late = await call(`/${slug}/manage`, { action: "add", names: ["Late Student"], group: "Form 3 East" }, boss);
  const added = late.data.voters?.find((v: { name: string }) => v.name === "Late Student");
  check("a forgotten student joins their class, and everyone sees they were added late", added?.group === "Form 3 East" && late.data.election.addedLate === 1, late.status);
  await call(`/${slug}/manage`, { action: "end" }, boss);
  t = Date.now();
  const ended = (await call(`/${slug}`)).data;
  check(`the results are counted and every vote is checked (${Date.now() - t} ms)`, ended.results?.intact && ended.results.ballots === 560, ended.results);
  const totals = ended.results.posts.every((p: { id: string; blank: number; candidates: { id: string; votes: number }[] }) => p.blank === 0 && p.candidates.every((c) => c.votes === (expected.get(`${p.id}:${c.id}`) ?? 0)));
  check("every candidate in all 14 posts has exactly the votes that were cast", totals);
  const rep = ended.results.posts.find((p: { id: string }) => p.id === election.posts.find((q) => q.title === "Class rep, Form 3 East")!.id);
  check("a class rep is chosen by that class only", rep.candidates.reduce((n: number, c: { votes: number }) => n + c.votes, 0) === [one, ...queue].filter((v) => v.group === "Form 3 East").length, rep);
  check("booths close when voting ends", (await look(screens[2])).state === "ended" && (await act({ action: "call", voter: voters.at(-1)!.id, booth: screens[2].id })).status === 403);
  await GroupElection.collection.updateOne({ _id: election._id }, { $set: { "posts.1.classes": ["Form 2 East"] } });
  check("changing which class votes for a post is caught", (await call(`/${slug}`)).data.results.intact === false);

  const gone = await call(`/${slug}/manage`, { action: "delete" }, boss);
  check("deleting removes the students, votes and booths", gone.data.deleted && !(await GroupVoter.countDocuments({ election: election._id })) && !(await GroupBallot.countDocuments({ election: election._id })) && !(await GroupBooth.countDocuments({ election: election._id })));
  check("a booth whose election is gone starts again", (await call("/booth", undefined, screens[0].cookie)).status === 404);

  console.log(`\n${passed} passed, ${failed} failed`);
}
main().catch((e) => { console.error(e); failed++; }).finally(async () => {
  // Also when something stopped halfway: leave nothing behind.
  if (mongoose.connection.db?.databaseName === "e_elections_test") {
    const left = (await GroupElection.find({ name: "School Test" }, { _id: 1 }).lean()).map((e) => e._id);
    await Promise.all([GroupVoter, GroupBallot, GroupBooth].map((m) => m.collection.deleteMany({ election: { $in: left } })));
    await GroupElection.deleteMany({ _id: { $in: left } });
    await GroupBooth.deleteMany({ election: { $exists: false } });
  }
  await mongoose.disconnect();
  process.exit(failed ? 1 : 0);
});
