"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Ballot, Receipt } from "@/components/groups/Ballot";
import { BeadCount } from "@/components/groups/Beads";
import { GroupResultsView } from "@/components/groups/Results";
import { callGroup, whenText } from "@/components/groups/api";
import { useI18n } from "@/lib/i18n/I18n";
import { cleanCode, postsFor, showCode, type GroupPublic } from "@/lib/groups";
import "@/components/groups/groups.css";

type Stage = "code" | "ballot" | "done";

/** A voter's page: type the code, mark the ballot, check it, keep the receipt. The results take over when voting ends. */
export function GroupVote() {
  const { slug } = useParams<{ slug: string }>();
  const { t, serverText, locale } = useI18n();
  const [election, setElection] = useState<GroupPublic | null>(null);
  const [stage, setStage] = useState<Stage>("code");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [group, setGroup] = useState("");
  const [receipt, setReceipt] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    const e = await callGroup<GroupPublic>(`/${slug}`);
    setElection(e);
    return e;
  }, [slug]);

  const go = (to: Stage) => {
    setProblem("");
    setStage(to);
    window.scrollTo(0, 0);
    setTimeout(() => heading.current?.focus({ preventScroll: true }), 0);
  };

  const enter = useCallback(async (raw: string) => {
    setBusy(true);
    setProblem("");
    try {
      const voter = await callGroup<{ name: string; group: string }>(`/${slug}/enter`, { code: raw });
      setName(voter.name);
      setGroup(voter.group);
      setStage("ballot");
      window.scrollTo(0, 0);
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  }, [slug]);

  // A personal link carries the code after "#", which browsers never send to a server.
  useEffect(() => {
    const id = setTimeout(async () => {
      try {
        const e = await load();
        const fromLink = cleanCode(decodeURIComponent(window.location.hash.slice(1)));
        if (e.open && fromLink) {
          setCode(showCode(fromLink));
          await enter(fromLink);
        }
      } catch (err) {
        setProblem((err as Error).message);
      }
    }, 0);
    return () => clearTimeout(id);
  }, [load, enter]);

  // A second voter on the same phone: only the part after "#" changes, so open the page afresh for them.
  useEffect(() => {
    const fresh = () => window.location.reload();
    window.addEventListener("hashchange", fresh);
    return () => window.removeEventListener("hashchange", fresh);
  }, []);

  // Show the results by themselves the moment voting ends.
  const closesAt = election?.open ? election.closesAt : "";
  useEffect(() => {
    if (!closesAt) return;
    const wait = new Date(closesAt).getTime() - Date.now() + 1500;
    if (wait > 2 ** 31 - 1) return;
    const id = setTimeout(() => load().catch(() => {}), Math.max(wait, 1500));
    return () => clearTimeout(id);
  }, [closesAt, load]);

  async function cast(picks: Record<string, string>) {
    const done = await callGroup<{ receiptCode: string }>(`/${slug}/vote`, { code, selections: picks });
    setReceipt(done.receiptCode);
    history.replaceState(null, "", window.location.pathname);
    go("done");
    load().catch(() => {});
  }

  if (!election) {
    return (
      <main className="st st-black">
        <div className="mx-auto w-full max-w-6xl px-4 py-24">
          {problem ? (
            <>
              <h1 className="st-title">{t("groups.vote.notFound")}</h1>
              <p role="alert" className="mt-5 text-xl">{serverText(problem)}</p>
            </>
          ) : (
            <p className="flex items-center gap-3 text-xl" role="status"><Loader2 className="size-6 animate-spin" aria-hidden /> {t("groups.vote.loading")}</p>
          )}
        </div>
      </main>
    );
  }

  const when = whenText(election.closesAt, locale);
  const turnout = t("groups.vote.turnout", { voted: election.voted, total: election.registered });
  const booths = election.mode === "booth";
  const late = election.addedLate > 0 && <p className="mt-2 opacity-85">{t("groups.vote.late", { n: election.addedLate })}</p>;

  if (!election.open) {
    return (
      <main className="st st-white">
        <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-12 sm:py-16">
          <p className="text-lg font-semibold text-ink-soft">{t("groups.results.title")}</p>
          <h1 className="st-title mt-2 break-words">{election.name}</h1>
          <p className="mt-5 text-lg">{t("groups.vote.ended", { when })}. {turnout}.</p>
          {late}
          {receipt && <Receipt code={receipt} />}
          <div className="mt-14"><GroupResultsView election={election} /></div>
          <ReceiptCheck slug={slug} />
        </div>
      </main>
    );
  }

  if (stage === "ballot") return <Ballot election={election.name} name={name} group={group} posts={postsFor(election.posts, group)} cast={cast} />;

  return (
    <main className={`st st-${stage === "code" ? "black" : "green"}`}>
      <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-12 sm:py-16" key={stage}>
        <p className="mb-3 break-words text-lg font-semibold opacity-85">{election.name}</p>

        {stage === "code" && (
          <>
            <h1 ref={heading} tabIndex={-1} className="st-title">{t(booths ? "groups.vote.boothTitle" : "groups.vote.codeTitle")}</h1>
            <p className="mt-4 max-w-[34em] text-lg leading-relaxed opacity-85">{t(booths ? "groups.vote.boothText" : "groups.vote.codeText")}</p>
            {!booths && <form className="mt-10" onSubmit={(e) => { e.preventDefault(); enter(code); }}>
              <input
                aria-label={t("groups.vote.codeLabel")} value={code} onChange={(e) => { setCode(showCode(e.target.value).slice(0, 9)); setProblem(""); }}
                placeholder="XXXX-XXXX" autoComplete="off" autoCapitalize="characters" spellCheck={false} className="st-code"
              />
              <p role="alert" className={problem ? "st-problem" : "sr-only"}>{serverText(problem)}</p>
              <button className="st-solid mt-8" disabled={busy || cleanCode(code).length !== 8}>
                {busy && <Loader2 className="size-5 animate-spin" aria-hidden />} {t("groups.vote.open")}
              </button>
            </form>}
            <div className="mt-16 max-w-3xl">
              <BeadCount total={election.registered} lit={election.voted} hue="y" label={turnout} />
              <p className="mt-4 text-lg font-semibold">{turnout}</p>
              <p className="opacity-85">{t("groups.vote.ends", { when })}</p>
              {late}
            </div>
            <ReceiptCheck slug={slug} />
          </>
        )}

        {stage === "done" && (
          <>
            <h1 ref={heading} tabIndex={-1} className="st-title">{t("groups.vote.doneTitle")}</h1>
            <p className="mt-4 max-w-[36em] text-lg leading-relaxed">{t("groups.vote.doneText")}</p>
            <Receipt code={receipt} />
            <div className="mt-12 max-w-3xl">
              <BeadCount total={election.registered} lit={election.voted} hue="y" label={turnout} />
              <p className="mt-4 text-lg font-semibold">{turnout}</p>
              <p className="mt-1">{t("groups.vote.resultsAt", { when })}</p>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

function ReceiptCheck({ slug }: { slug: string }) {
  const { t, serverText } = useI18n();
  const [code, setCode] = useState("");
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function check(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await callGroup<{ verified: boolean }>(`/${slug}/receipt?code=${encodeURIComponent(code)}`);
      setAnswer({ ok: r.verified, text: r.verified ? "groups.vote.ok" : "groups.vote.bad" });
    } catch (err) {
      setAnswer({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mt-16 max-w-3xl border-t border-current/30 pt-8">
      <h2 className="font-display text-2xl">{t("groups.vote.checkTitle")}</h2>
      <p className="mt-1 opacity-85">{t("groups.vote.checkText")}</p>
      <form onSubmit={check} className="mt-4 flex flex-wrap gap-3">
        <input
          value={code} onChange={(e) => { setCode(e.target.value.toUpperCase()); setAnswer(null); }} aria-label={t("groups.vote.receipt")} placeholder="GE-XXXX-XXXX"
          autoComplete="off" spellCheck={false} maxLength={20} className="field max-w-64 font-mono"
        />
        <button className="st-outline" disabled={busy || cleanCode(code).length < 10}>{t("groups.vote.check")}</button>
      </form>
      <p role="status" className="mt-3 font-semibold">{answer && (answer.text.startsWith("groups.") ? t(answer.text) : serverText(answer.text))}</p>
    </section>
  );
}
