"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Loader2, Plus, X } from "lucide-react";
import { BeadDisc, StepThread } from "@/components/groups/Beads";
import { ClassLists, classesFor, levelsIn, type DraftPerson } from "@/components/groups/ClassLists";
import { callGroup, whenText } from "@/components/groups/api";
import { useI18n } from "@/lib/i18n/I18n";
import { GROUP_KINDS, LIMITS, classesOf, parseNames, repeatedNames, repeatedPeople, type GroupKind, type GroupMode, type Person } from "@/lib/groups";
import "@/components/groups/groups.css";

/** `who` is who votes for this post: see classesFor. */
type DraftPost = { key: number; title: string; candidates: string[]; question?: boolean; who?: string };
type End = "1h" | "1d" | "3d" | "7d" | "custom";
type Draft = { kind: GroupKind | null; mode: GroupMode; name: string; posts: DraftPost[]; people: DraftPerson[]; voters: string; end: End; custom: string };

const HOURS: Record<Exclude<End, "custom">, number> = { "1h": 1, "1d": 24, "3d": 72, "7d": 168 };
const ENDS: End[] = ["1h", "1d", "3d", "7d", "custom"];
/** One step per band of the flag. */
const BANDS = ["black", "white", "red", "white", "green"] as const;
const EMPTY: Draft = { kind: null, mode: "codes", name: "", posts: [], people: [], voters: "", end: "1d", custom: "" };
/** Kept only in this browser tab, so a refresh does not lose the list of names. */
const DRAFT = "ee_start";

const endDate = (d: Draft) => (d.end === "custom" ? new Date(d.custom) : new Date(Date.now() + HOURS[d.end] * 3_600_000));
function endsInRange(d: Draft) {
  const ahead = endDate(d).getTime() - Date.now();
  return ahead >= LIMITS.minMinutes * 60_000 && ahead <= LIMITS.maxDays * 86_400_000;
}
/** For the date box, which wants local time without a time zone. */
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export default function StartPage() {
  const { t, list, serverText, locale } = useI18n();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const nextKey = useRef(100);
  const set = (part: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...part }));
    setProblem("");
  };

  useEffect(() => {
    const id = setTimeout(() => {
      try {
        const saved = JSON.parse(sessionStorage.getItem(DRAFT) ?? "null");
        if (saved?.draft) {
          setDraft({ ...EMPTY, ...saved.draft });
          setStep(Math.min(saved.step ?? 0, 4));
          nextKey.current = Date.now();
        }
      } catch {
        // Nothing saved, or not readable: start fresh.
      }
      setLoaded(true);
    }, 0);
    return () => clearTimeout(id);
  }, []);
  useEffect(() => {
    if (loaded) sessionStorage.setItem(DRAFT, JSON.stringify({ step, draft }));
  }, [loaded, step, draft]);

  // Voters from uploaded lists, or else typed names.
  const listed = draft.people.length > 0;
  const people = listed ? draft.people.filter((p) => p.name.trim()).map((p) => ({ ...p, name: p.name.trim(), ref: p.ref.trim() })) : parseNames(draft.voters).map((name) => ({ name, ref: "", group: "" }));
  const groups = classesOf(people);
  const classes = groups.map((c) => c.group).filter(Boolean);
  const post = (key: number, change: (p: DraftPost) => DraftPost) => set({ posts: draft.posts.map((p) => (p.key === key ? change(p) : p)) });

  /** What is wrong with a step, in words the person can act on. Empty when it is fine. */
  function problemWith(s: number): string {
    if (s === 1 && draft.name.trim().length < 3) return t("groups.start.problems.name");
    if (s === 3) {
      if (!draft.posts.length) return t("groups.start.problems.posts");
      for (const p of draft.posts) {
        if (!p.title.trim()) return t("groups.start.problems.title");
        const filled = p.candidates.map((c) => c.trim()).filter(Boolean);
        if (filled.length < 2) return t("groups.start.problems.two", { post: p.title.trim() });
        const twice = repeatedNames(filled)[0];
        if (twice) return t("groups.start.problems.same", { name: twice, post: p.title.trim() });
        const voting = classesFor(p.who ?? "", classes);
        if (p.who && !voting.length) return t("groups.start.problems.who", { post: p.title.trim() });
        if (p.who && groups.filter((c) => voting.includes(c.group)).reduce((n, c) => n + c.total, 0) < LIMITS.minVoters) return t("groups.start.problems.smallClass", { post: p.title.trim() });
      }
      const left = groups.find((c) => !draft.posts.some((p) => !p.who || classesFor(p.who, classes).includes(c.group)));
      if (left) return t("groups.start.problems.nothing", { group: left.group || t("groups.lists.noClass") });
      const twice = repeatedNames(draft.posts.map((p) => p.title.trim()))[0];
      if (twice) return t("groups.start.problems.samePost", { post: twice });
    }
    if (s === 2) {
      const doubts = draft.people.filter((p) => p.unsure).length;
      if (doubts) return t("groups.start.problems.doubts", { n: doubts });
      if (people.length < LIMITS.minVoters) return t("groups.start.problems.voters");
      if (people.length > LIMITS.maxVoters) return t("groups.start.problems.many", { n: LIMITS.maxVoters });
      const twice = repeatedPeople(people);
      if (twice.length) return t(listed ? "groups.start.problems.repeatedPeople" : "groups.start.problems.repeated", { names: twice.slice(0, 5).join(", ") });
    }
    if (s === 4) {
      if (!endsInRange(draft)) return t("groups.start.problems.ends");
    }
    return "";
  }

  function go(to: number) {
    setProblem("");
    setStep(to);
    window.scrollTo(0, 0);
    setTimeout(() => heading.current?.focus({ preventScroll: true }), 0);
  }
  function next() {
    const wrong = problemWith(step);
    if (wrong) setProblem(wrong);
    else go(step + 1);
  }

  function choose(kind: GroupKind) {
    // Fresh posts for this kind of group, unless some have already been filled in.
    const touched = draft.posts.some((p) => p.candidates.some((c) => c.trim() && !p.question));
    set({
      kind,
      mode: kind === draft.kind ? draft.mode : kind === "school" ? "booth" : "codes",
      posts: touched ? draft.posts : list(`groups.start.templates.${kind}`).map((title, i) => ({ key: i + 1, title, candidates: ["", ""] })),
    });
    go(1);
  }

  async function create() {
    for (let s = 1; s < 5; s++) {
      const wrong = problemWith(s);
      if (wrong) {
        if (s !== step) go(s);
        setProblem(wrong);
        return;
      }
    }
    setBusy(true);
    setProblem("");
    try {
      const made = await callGroup<{ slug: string; key: string }>("", {
        kind: draft.kind,
        mode: draft.mode,
        name: draft.name,
        posts: draft.posts.map((p) => ({ title: p.title, candidates: p.candidates.filter((c) => c.trim()), classes: classesFor(p.who ?? "", classes) })),
        // Only these three things leave this device: not the files, the photos or anything else in them.
        voters: people.map(({ name, ref, group }) => ({ name, ref, group })),
        closesAt: endDate(draft).toISOString(),
      });
      sessionStorage.removeItem(DRAFT);
      setLoaded(false);
      router.push(`/e/${made.slug}/manage`);
    } catch (err) {
      setProblem(serverText((err as Error).message));
      setBusy(false);
    }
  }

  const repsMissing = classes.length > 1 ? classes.filter((c) => !draft.posts.some((p) => p.who === `class:${c}`)) : [];
  const changePeople = (change: (p: DraftPerson[]) => DraftPerson[]) => {
    setProblem("");
    setDraft((d) => ({
      ...d,
      // Names already typed join the uploaded ones.
      people: change(d.people.length ? d.people : parseNames(d.voters).map((name, i) => ({ key: i + 1, name, ref: "", group: "" }))),
      voters: "",
    }));
  };
  const renameClass = (from: string, to: string) =>
    setDraft((d) => ({
      ...d,
      people: d.people.map((p) => (p.group === from ? { ...p, group: to } : p)),
      posts: d.posts.map((p) => (p.who === `class:${from}` ? { ...p, who: `class:${to}`, title: from ? p.title.replace(from, to) : p.title } : p)),
    }));

  const band = BANDS[step];
  const titles = ["who", "name", "voters", "choices", "finish"];
  const nameLimit = `${draft.name.length} / ${LIMITS.name}`;

  return (
    <main className={`st st-${band}`}>
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-8 sm:py-10">
        <StepThread names={list("groups.start.steps")} at={step} onGo={go} label={t("groups.start.stepsLabel")} dark={band !== "white"} />

        <div key={step} className="st-in flex-1 py-10 sm:py-14">
          <h1 ref={heading} tabIndex={-1} className="st-title">{t(`groups.start.${titles[step]}`)}</h1>
          <p className="mt-4 max-w-[36em] text-lg leading-relaxed opacity-85">{t(`groups.start.${titles[step]}Text`)}</p>

          {step === 0 && (
            <ul className="mt-10 grid grid-cols-2 gap-x-4 gap-y-8 sm:mt-12 sm:grid-cols-3 lg:gap-x-8">
              {GROUP_KINDS.map((kind) => (
                <li key={kind}>
                  <button type="button" onClick={() => choose(kind)} aria-pressed={draft.kind === kind} className="st-kind group">
                    <BeadDisc kind={kind} className="st-disc" />
                    <span className="font-display text-[1.35rem] leading-none sm:text-3xl">{t(`groups.kinds.${kind}`)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {step === 1 && (
            <form className="mt-10 max-w-3xl" onSubmit={(e) => { e.preventDefault(); next(); }}>
              <label htmlFor="group-name" className="sr-only">{t("groups.start.nameLabel")}</label>
              <input
                id="group-name" autoFocus autoComplete="off" maxLength={LIMITS.name} value={draft.name} onChange={(e) => set({ name: e.target.value })}
                placeholder={t(`groups.start.nameExample.${draft.kind ?? "other"}`)}
                className="st-line font-display" aria-describedby="name-count"
              />
              <p id="name-count" className="mt-2 text-sm text-ink-faint">{nameLimit}</p>
            </form>
          )}

          {step === 3 && (
            <div className="mt-10 grid items-start gap-4 lg:grid-cols-2">
              {draft.posts.map((p) => (
                <PostCard key={p.key} post={p} classes={classes} voters={people} onChange={(change) => post(p.key, change)} onRemove={() => set({ posts: draft.posts.filter((q) => q.key !== p.key) })} />
              ))}
              {draft.posts.length < LIMITS.posts && (
                <div className="flex flex-wrap gap-3 lg:col-span-2">
                  <button type="button" className="st-outline" onClick={() => set({ posts: [...draft.posts, { key: nextKey.current++, title: "", candidates: ["", ""] }] })}>
                    <Plus className="size-5" aria-hidden /> {t("groups.start.addPost")}
                  </button>
                  <button
                    type="button" className="st-outline"
                    onClick={() => set({ posts: [...draft.posts, { key: nextKey.current++, title: "", candidates: [t("groups.start.yes"), t("groups.start.no")], question: true }] })}
                  >
                    <Plus className="size-5" aria-hidden /> {t("groups.start.addQuestion")}
                  </button>
                  {repsMissing.length > 0 && draft.posts.length + repsMissing.length <= LIMITS.posts && (
                    <button
                      type="button" className="st-outline"
                      onClick={() => set({ posts: [...draft.posts, ...repsMissing.map((c) => ({ key: nextKey.current++, title: t("groups.start.classRep", { group: c }), candidates: ["", ""], who: `class:${c}` }))] })}
                    >
                      <Plus className="size-5" aria-hidden /> {t("groups.start.addReps", { n: repsMissing.length })}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="mt-10">
              <ClassLists people={draft.people} onChange={changePeople} onRename={renameClass} />
              {!listed && (
                <div className="mt-10 max-w-3xl">
                  <label htmlFor="group-voters" className="text-lg font-semibold">{t("groups.start.votersLabel")}</label>
                  <textarea
                    id="group-voters" rows={8} spellCheck={false} autoComplete="off" value={draft.voters} onChange={(e) => set({ voters: e.target.value })}
                    placeholder={t("groups.start.votersExample")} className="field mt-3 text-lg leading-8"
                  />
                </div>
              )}
              <p className="mt-6 font-display text-3xl" aria-live="polite">{t("groups.start.votersCount", { n: people.length })}</p>

              <h2 id="how" className="mt-14 font-display text-3xl">{t("groups.start.how")}</h2>
              <div role="radiogroup" aria-labelledby="how" className="mt-5 grid max-w-4xl gap-3 sm:grid-cols-2">
                {(["booth", "codes"] as const).map((mode) => (
                  <button key={mode} type="button" role="radio" aria-checked={draft.mode === mode} onClick={() => set({ mode })} className="st-option">
                    <span className="block font-display text-2xl">{t(`groups.start.modes.${mode}`)}</span>
                    <span className="mt-1 block font-medium leading-snug">{t(`groups.start.modes.${mode}Text`)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="mt-10 grid gap-10 lg:grid-cols-[1.1fr_1fr]">
              <div>
                <div role="radiogroup" aria-label={t("groups.start.finish")} className="grid gap-2 sm:grid-cols-2">
                  {ENDS.map((end) => (
                    <button
                      key={end} type="button" role="radio" aria-checked={draft.end === end} className="st-option"
                      onClick={() => set({ end, custom: draft.custom || localInput(new Date(Date.now() + 2 * 86_400_000)) })}
                    >
                      {t(`groups.start.ends.${end}`)}
                    </button>
                  ))}
                </div>
                {draft.end === "custom" && (
                  <input
                    type="datetime-local" aria-label={t("groups.start.ends.custom")} className="field mt-3" value={draft.custom}
                    onChange={(e) => set({ custom: e.target.value })}
                  />
                )}
              </div>
              <div className="bg-white p-6 text-ink sm:p-7">
                <h2 className="font-display text-2xl">{t("groups.start.check")}</h2>
                <dl className="mt-4 divide-y divide-line border-y border-line">
                  <Row label={t("groups.start.steps.1")} onChange={() => go(1)}>{draft.name}</Row>
                  <Row label={t("groups.start.steps.2")} onChange={() => go(2)}>
                    {t("groups.start.votersCount", { n: people.length })}{classes.length > 0 && `, ${t("groups.start.classCount", { n: classes.length })}`}
                    <span className="block">{t(`groups.start.modes.${draft.mode}`)}</span>
                  </Row>
                  <Row label={t("groups.start.steps.3")} onChange={() => go(3)}>
                    {draft.posts.map((p) => (
                      <span key={p.key} className="block">
                        <b>{p.title}{p.title.trim().endsWith("?") ? "" : ":"}</b> {p.candidates.filter((c) => c.trim()).join(", ")}
                      </span>
                    ))}
                  </Row>
                  <Row label={t("groups.start.steps.4")}>{Number.isNaN(endDate(draft).getTime()) ? "" : t("groups.start.endsAt", { when: whenText(endDate(draft), locale) })}</Row>
                </dl>
                <p className="mt-4 text-[15px] leading-relaxed text-ink-soft">{t("groups.start.checkText")}</p>
              </div>
            </div>
          )}

          <p role="alert" className={problem ? "st-problem" : "sr-only"}>{problem}</p>

          {step > 0 && (
            <div className="mt-10 flex flex-wrap gap-3">
              <button type="button" onClick={() => go(step - 1)} disabled={busy} className="st-outline">
                <ArrowLeft className="size-5" aria-hidden /> {t("common.back")}
              </button>
              {step < 4 ? (
                <button type="button" onClick={next} className="st-solid">
                  {t("common.next")} <ArrowRight className="size-5" aria-hidden />
                </button>
              ) : (
                <button type="button" onClick={create} disabled={busy} className="st-solid">
                  {busy && <Loader2 className="size-5 animate-spin" aria-hidden />} {busy ? t("groups.start.creating") : t("groups.start.create")}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

function Row({ label, children, onChange }: { label: string; children: React.ReactNode; onChange?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0">
        <dt className="text-sm text-ink-faint">{label}</dt>
        <dd className="mt-0.5 break-words leading-relaxed">{children}</dd>
      </div>
      {onChange && (
        <button type="button" onClick={onChange} className="shrink-0 text-[15px] font-semibold text-forest underline underline-offset-4">
          {t("groups.start.change")}
        </button>
      )}
    </div>
  );
}

function PostCard({ post: p, classes, voters, onChange, onRemove }: { post: DraftPost; classes: string[]; voters: Person[]; onChange: (change: (p: DraftPost) => DraftPost) => void; onRemove: () => void }) {
  const { t } = useI18n();
  const rows = useRef<HTMLDivElement>(null);
  const id = useId();
  const levels = levelsIn(classes);
  // Candidates of one class or form can be picked from its own list.
  const known = p.who && !p.question ? voters.filter((v) => classesFor(p.who!, classes).includes(v.group)) : [];
  const label = p.question ? t("groups.start.question") : t("groups.start.post");
  const add = () => {
    if (p.candidates.length >= LIMITS.candidates) return;
    onChange((q) => ({ ...q, candidates: [...q.candidates, ""] }));
    setTimeout(() => [...(rows.current?.querySelectorAll("input") ?? [])].at(-1)?.focus(), 0);
  };
  return (
    <section className="bg-white p-5 text-ink shadow-[inset_0_0_0_1.5px_#b9b9b1] sm:p-6">
      <div className="flex items-end gap-3">
        <label className="min-w-0 flex-1">
          <span className="text-sm text-ink-faint">{label}</span>
          <input
            value={p.title} maxLength={LIMITS.title} autoComplete="off" onChange={(e) => onChange((q) => ({ ...q, title: e.target.value }))}
            placeholder={p.question ? t("groups.start.questionExample") : ""} className="st-line st-line-small font-display"
          />
        </label>
        <button type="button" onClick={onRemove} aria-label={t("groups.start.removePost", { name: p.title || label })} className="grid size-11 shrink-0 place-items-center text-ink-soft hover:text-clay">
          <X className="size-5" aria-hidden />
        </button>
      </div>
      {classes.length > 0 && (
        <label className="mt-4 block">
          <span className="text-sm text-ink-soft">{t("groups.start.whoVotes")}</span>
          <select value={p.who ?? ""} onChange={(e) => onChange((q) => ({ ...q, who: e.target.value }))} className="field py-2.5">
            <option value="">{t("groups.start.everyone")}</option>
            {levels.map((l) => <option key={l} value={`level:${l}`}>{t("groups.start.wholeLevel", { group: l })}</option>)}
            {classes.map((c) => <option key={c} value={`class:${c}`}>{c}</option>)}
            {p.who && !classesFor(p.who, classes).length && <option value={p.who}>?</option>}
          </select>
        </label>
      )}
      {known.length > 0 && <datalist id={id}>{[...new Set(known.map((v) => v.name))].map((n) => <option key={n} value={n} />)}</datalist>}
      <div ref={rows} className="mt-4 space-y-2">
        {p.candidates.map((c, i) => (
          <div key={i} className="flex items-center gap-1">
            <input
              value={c} maxLength={LIMITS.candidate} autoComplete="off" list={known.length ? id : undefined} aria-label={t("groups.start.candidate", { n: i + 1 })} placeholder={t("groups.start.candidate", { n: i + 1 })} className="field py-2.5"
              onChange={(e) => onChange((q) => ({ ...q, candidates: q.candidates.map((x, j) => (j === i ? e.target.value : x)) }))}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                const after = rows.current?.querySelectorAll("input")[i + 1];
                if (after) after.focus();
                else if (c.trim()) add();
              }}
            />
            {p.candidates.length > 2 && (
              <button
                type="button" aria-label={t("groups.start.removeCandidate", { n: i + 1 })} className="grid size-11 shrink-0 place-items-center text-ink-soft hover:text-clay"
                onClick={() => onChange((q) => ({ ...q, candidates: q.candidates.filter((_, j) => j !== i) }))}
              >
                <X className="size-4" aria-hidden />
              </button>
            )}
          </div>
        ))}
      </div>
      {p.candidates.length < LIMITS.candidates && (
        <button type="button" onClick={add} className="mt-3 inline-flex min-h-11 items-center gap-2 font-semibold text-forest hover:underline">
          <Plus className="size-4" aria-hidden /> {t("groups.start.addCandidate")}
        </button>
      )}
    </section>
  );
}
