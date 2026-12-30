"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Loader2, X } from "lucide-react";
import { KeyForm } from "@/components/groups/KeyForm";
import { beadFill } from "@/components/groups/Beads";
import { callGroup } from "@/components/groups/api";
import { useToast } from "@/components/Toast";
import { useI18n } from "@/lib/i18n/I18n";
import { classesOf, type DeskBooth, type GroupPublic, type Person } from "@/lib/groups";
import "@/components/groups/groups.css";

type Row = Person & { id: string; hasVoted: boolean };
type Data = { election: GroupPublic; voters: Row[]; booths: DeskBooth[]; boothLink: string };
type Live = { booths: DeskBooth[]; voted: number; votedIds?: string[]; open: boolean; changed: boolean };
/** More names than this at once are slow to draw and slower to read: search instead. */
const SHOWN = 240;

/** The table by the door: check the person against the list, tap their name, and a free booth opens for them. */
export function Desk() {
  const { slug } = useParams<{ slug: string }>();
  const { t, serverText } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [locked, setLocked] = useState(false);
  const [problem, setProblem] = useState("");
  const [group, setGroup] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ name: string; number: number } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await callGroup<Data>(`/${slug}/desk`));
      setLocked(false);
      setProblem("");
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.status === 401) setLocked(true);
      else setProblem(e.message);
    }
  }, [slug]);

  const unlock = useCallback(async (raw: string) => {
    try {
      await callGroup(`/${slug}/manage/session`, { key: raw.split("key=").pop() });
      await load();
    } catch (err) {
      setLocked(true);
      setProblem((err as Error).message);
    }
  }, [slug, load]);

  useEffect(() => {
    const id = setTimeout(() => {
      const key = /key=([^&]+)/.exec(window.location.hash)?.[1];
      if (key) {
        history.replaceState(null, "", window.location.pathname);
        unlock(key);
      } else load();
    }, 0);
    return () => clearTimeout(id);
  }, [load, unlock]);

  // Follow the booths every two seconds. Names are sent again only when somebody was added.
  const known = data ? `voted=${data.election.voted}&registered=${data.election.registered}` : "";
  const open = !!data?.election.open;
  useEffect(() => {
    if (!known || !open) return;
    const id = setTimeout(async function again() {
      if (!document.hidden) {
        try {
          const live = await callGroup<Live>(`/${slug}/desk?live=1&${known}`);
          setProblem("");
          if (live.changed || !live.open) return load();
          const voted = live.votedIds && new Set(live.votedIds);
          setData((d) => d && {
            ...d,
            booths: live.booths,
            ...(voted && { election: { ...d.election, voted: live.voted }, voters: d.voters.map((v) => (v.hasVoted === voted.has(v.id) ? v : { ...v, hasVoted: true })) }),
          });
          if (voted) return;
        } catch (err) {
          setProblem((err as { status?: number }).status ? (err as Error).message : "offline");
        }
      }
      next = setTimeout(again, 2000);
    }, 2000);
    let next: ReturnType<typeof setTimeout> = id;
    return () => clearTimeout(next);
  }, [slug, known, open, load]);

  const classes = useMemo(() => classesOf(data?.voters ?? []), [data?.voters]);

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const { booths } = await callGroup<{ booths: DeskBooth[] }>(`/${slug}/desk`, body);
      setData((d) => d && { ...d, booths });
      return booths;
    } catch (err) {
      toast.error(serverText((err as Error).message));
      return null;
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return (
      <main className="st st-black">
        <div className="mx-auto w-full max-w-6xl px-4 py-24">
          {locked ? <KeyForm title={t("groups.desk.locked")} text={t("groups.desk.lockedText")} problem={serverText(problem)} onUnlock={unlock} /> : problem ? (
            <>
              <h1 className="st-title">{t("groups.vote.notFound")}</h1>
              <p role="alert" className="mt-5 text-xl">{problem === "offline" ? t("groups.booth.offline") : serverText(problem)}</p>
            </>
          ) : (
            <p className="flex items-center gap-3 text-xl" role="status"><Loader2 className="size-6 animate-spin" aria-hidden /> {t("groups.vote.loading")}</p>
          )}
        </div>
      </main>
    );
  }

  const { election, voters, booths, boothLink } = data;
  if (!election.open) {
    return (
      <main className="st st-green">
        <div className="mx-auto w-full max-w-6xl px-4 py-24">
          <h1 className="st-title">{t("groups.vote.closed")}</h1>
          <p className="mt-5 text-xl">{t("groups.vote.turnout", { voted: election.voted, total: election.registered })}</p>
          <Link href={`/e/${slug}`} className="st-solid mt-10">{t("groups.manage.seeResults")}</Link>
        </div>
      </main>
    );
  }

  const free = booths.find((b) => b.ready && !b.voter);
  const at = new Map(booths.flatMap((b) => (b.voter ? [[b.voter.id, b.number] as const] : [])));
  const chosen = group ?? classes[0]?.group ?? "";
  const wanted = search.trim().toLowerCase();
  // A search looks in every class, for the student who joined the wrong queue.
  const matches = voters.filter((v) => (wanted ? v.name.toLowerCase().includes(wanted) || v.ref.toLowerCase().startsWith(wanted) : v.group === chosen));

  async function call(v: Row) {
    if (!free) return;
    const done = await act({ action: "call", voter: v.id, booth: free.id });
    if (done) {
      setSent({ name: v.name, number: free.number });
      setSearch("");
    } else load();
  }

  return (
    <main>
      <section className="st-black text-white">
        <div className="mx-auto max-w-6xl px-4 py-10">
          <p className="break-words text-lg font-semibold opacity-85">{election.name}</p>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
            <h1 className="font-display text-4xl sm:text-6xl">{t("groups.desk.title")}</h1>
            <p className="font-display text-3xl tabular-nums" aria-live="polite">{t("groups.vote.turnout", { voted: election.voted, total: election.registered })}</p>
          </div>

          <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {booths.map((b) => (
              <li key={b.id} className={`flex min-h-24 items-start justify-between gap-2 p-4 ${b.voter ? "bg-[#ffc02e] text-ink" : b.ready ? "bg-white text-ink" : "border-2 border-dashed border-white/60"}`}>
                <div className="min-w-0">
                  <p className="font-display text-2xl">{t("groups.booth.number", { n: b.number })}</p>
                  <p className="mt-1 break-words font-semibold">{b.voter ? b.voter.name : ""} {!b.ready ? t("groups.desk.lost") : b.voter ? "" : t("groups.desk.free")}</p>
                </div>
                {b.voter ? (
                  <button disabled={busy} className="min-h-11 shrink-0 font-bold underline underline-offset-4" onClick={async () => { if (await act({ action: "cancel", booth: b.id })) setSent(null); }}>{t("common.cancel")}</button>
                ) : (
                  <button disabled={busy} aria-label={t("groups.desk.disconnect", { n: b.number })} className="-mr-2 -mt-2 grid size-11 shrink-0 place-items-center" onClick={() => act({ action: "disconnect", booth: b.id })}><X className="size-5" aria-hidden /></button>
                )}
              </li>
            ))}
          </ul>

          <form className="mt-8" onSubmit={async (e) => { e.preventDefault(); if (await act({ action: "connect", code })) setCode(""); }}>
            <label htmlFor="booth-code" className="block max-w-xl text-lg leading-snug">{t("groups.desk.connectText", { link: boothLink.replace(/^https?:\/\//, "") })}</label>
            <div className="mt-3 flex flex-wrap gap-3">
              <input
                id="booth-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="off" placeholder="000000"
                className="field max-w-48 font-mono text-2xl tracking-widest"
              />
              <button className="st-outline" disabled={busy || code.length !== 6}>{t("groups.desk.connect")}</button>
            </div>
          </form>
        </div>
      </section>

      <div className="sticky top-[70px] z-10 bg-paper">
        <p role="status" className={sent || !free ? "bg-[#ffc02e] px-4 py-3 text-center font-display text-2xl text-ink" : "sr-only"}>
          {problem ? t("groups.booth.offline") : sent && [...at.values()].includes(sent.number) ? t("groups.desk.goTo", { name: sent.name, n: sent.number }) : !booths.length ? t("groups.desk.noBooths") : !free ? t("groups.desk.busy") : sent ? t("groups.desk.done", { n: sent.number }) : ""}
        </p>
      </div>

      <div className="mx-auto max-w-6xl px-4 pt-8">
        <p className="max-w-2xl text-lg leading-snug text-ink-soft">{t("groups.desk.text")}</p>
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t("groups.desk.search")} placeholder={t("groups.desk.search")} className="field mt-5 max-w-md text-lg" />
        {classes.length > 1 && (
          <div role="radiogroup" aria-label={t("groups.desk.classes")} className="mt-5 flex flex-wrap gap-2">
            {classes.map((c) => {
              const on = !wanted && c.group === chosen;
              return (
                <button key={c.group} type="button" role="radio" aria-checked={on} onClick={() => { setGroup(c.group); setSearch(""); }} className={`min-h-12 px-4 text-left font-semibold ${on ? "bg-ink text-paper" : "bg-white shadow-[inset_0_0_0_1.5px_#b9b9b1] hover:shadow-[inset_0_0_0_2px_#0b0b0b]"}`}>
                  {c.group || t("groups.lists.noClass")} <span className="ml-1 tabular-nums opacity-75">{c.voted}/{c.total}</span>
                </button>
              );
            })}
          </div>
        )}
        <ul className="mt-6 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {matches.slice(0, SHOWN).map((v) => {
            const booth = at.get(v.id);
            return (
              <li key={v.id}>
                <button type="button" className="st-name h-full" disabled={v.hasVoted || !!booth || !free || busy} onClick={() => call(v)}>
                  <span aria-hidden className="h-[22px] w-[18px] shrink-0 rounded-[8px]" style={v.hasVoted ? { background: beadFill("y") } : { boxShadow: "inset 0 0 0 1.5px #77776f" }} />
                  <span className="min-w-0 flex-1 break-words">
                    {v.name}
                    <span className="block text-[15px] font-medium text-ink-soft">
                      {[v.ref, wanted && v.group, v.hasVoted ? t("groups.manage.hasVoted") : booth ? t("groups.booth.number", { n: booth }) : ""].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {!matches.length && <p className="mt-6 text-lg">{t("groups.desk.nobody")}</p>}
        {matches.length > SHOWN && <p className="mt-4 text-lg font-semibold">{t("groups.desk.more", { n: matches.length - SHOWN })}</p>}
      </div>
    </main>
  );
}
