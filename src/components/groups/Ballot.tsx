"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { beadFill } from "@/components/groups/Beads";
import { useI18n } from "@/lib/i18n/I18n";
import { BLANK, type GroupPost } from "@/lib/groups";

/** Marking the ballot and checking it, on a voter's own phone and at a booth. Give it a new key for each voter. */
export function Ballot({ election, name, group, posts, note, cast }: {
  election: string; name: string; group: string; posts: GroupPost[]; note?: string; cast: (picks: Record<string, string>) => Promise<void>;
}) {
  const { t, serverText } = useI18n();
  const [checking, setChecking] = useState(false);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [checking]);

  const go = (check: boolean) => {
    setProblem("");
    setChecking(check);
  };
  async function send() {
    setBusy(true);
    setProblem("");
    try {
      await cast(picks);
    } catch (err) {
      setProblem((err as Error).message);
      setBusy(false);
    }
  }

  const left = posts.filter((p) => !picks[p.id]).length;
  return (
    <main className={`st ${checking ? "st-red" : "st-white"}`}>
      <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-12 sm:py-16" key={String(checking)}>
        <p className="mb-3 break-words text-lg font-semibold opacity-85">{[election, group].filter(Boolean).join(" · ")}</p>
        {!checking ? (
          <>
            <h1 ref={heading} tabIndex={-1} className="st-title break-words">{t("groups.vote.hello", { name })}</h1>
            <p className="mt-4 text-lg opacity-85">{note} {t("groups.vote.pick")}</p>
            <div className="mt-10 grid items-start gap-x-8 gap-y-12 lg:grid-cols-2">
              {posts.map((p) => (
                <PostChoices key={p.id} post={p} value={picks[p.id]} onPick={(id) => setPicks((all) => ({ ...all, [p.id]: id }))} />
              ))}
            </div>
            <div className="mt-12 flex flex-wrap items-center gap-5">
              <button className="st-solid" disabled={left > 0} onClick={() => go(true)}>{t("groups.vote.review")}</button>
              <p aria-live="polite" className="font-semibold">{left > 0 ? t("groups.vote.left", { n: left }) : ""}</p>
            </div>
          </>
        ) : (
          <>
            <h1 ref={heading} tabIndex={-1} className="st-title">{t("groups.vote.reviewTitle")}</h1>
            <p className="mt-4 text-lg">{t("groups.vote.reviewText")}</p>
            <dl className="mt-10 max-w-3xl divide-y divide-white/40 border-y border-white/40">
              {posts.map((p) => (
                <div key={p.id} className="py-4">
                  <dt>{p.title}</dt>
                  <dd className="mt-1 break-words font-display text-3xl">{p.candidates.find((c) => c.id === picks[p.id])?.name ?? t("groups.vote.skipped")}</dd>
                </div>
              ))}
            </dl>
            <p role="alert" className={problem ? "st-problem" : "sr-only"}>{serverText(problem)}</p>
            <div className="mt-10 flex flex-wrap gap-3">
              <button className="st-solid" onClick={send} disabled={busy}>
                {busy && <Loader2 className="size-5 animate-spin" aria-hidden />} {busy ? t("groups.vote.casting") : t("groups.vote.cast")}
              </button>
              <button className="st-outline" onClick={() => go(false)} disabled={busy}>{t("groups.vote.back")}</button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

function PostChoices({ post, value, onPick }: { post: GroupPost; value?: string; onPick: (id: string) => void }) {
  const { t } = useI18n();
  const options = [...post.candidates, { id: BLANK, name: t("groups.vote.skip") }];
  const box = useRef<HTMLDivElement>(null);
  return (
    <section>
      <h2 id={`post-${post.id}`} className="break-words font-display text-3xl leading-tight">{post.title}</h2>
      <div
        ref={box} role="radiogroup" aria-labelledby={`post-${post.id}`} className="mt-4 space-y-2"
        onKeyDown={(e) => {
          const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const buttons = [...box.current!.querySelectorAll("button")];
          const to = (buttons.indexOf(document.activeElement as HTMLButtonElement) + step + options.length) % options.length;
          buttons[to].focus();
          onPick(options[to].id);
        }}
      >
        {options.map((o, i) => {
          const picked = value === o.id;
          return (
            <button
              key={o.id} type="button" role="radio" aria-checked={picked} tabIndex={picked || (!value && i === 0) ? 0 : -1} onClick={() => onPick(o.id)}
              className={`st-pick ${o.id === BLANK ? "text-ink-soft" : ""}`}
            >
              <i aria-hidden style={picked ? { background: beadFill(o.id === BLANK ? "k" : "g") } : undefined} />
              <span className="min-w-0 break-words">{o.name}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** `shared`: on a booth's screen there is no point in copying to the clipboard. */
export function Receipt({ code, shared }: { code: string; shared?: boolean }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-10">
      <p className="font-semibold">{t("groups.vote.receipt")}</p>
      <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-3">
        <span className="font-mono text-3xl font-bold sm:text-5xl">{code}</span>
        {!shared && <button className="st-outline" onClick={() => navigator.clipboard.writeText(code).then(() => setCopied(true)).catch(() => {})}>
          {copied ? <Check className="size-5" aria-hidden /> : <Copy className="size-5" aria-hidden />} {copied ? t("common.copied") : t("common.copy")}
        </button>}
      </div>
    </div>
  );
}
