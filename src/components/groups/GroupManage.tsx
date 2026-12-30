"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Check, Copy, Eye, EyeOff, Loader2, MessageCircle, Printer, RotateCw, X } from "lucide-react";
import { BeadCount, beadFill } from "@/components/groups/Beads";
import { KeyForm } from "@/components/groups/KeyForm";
import { callGroup, whenText } from "@/components/groups/api";
import { useToast } from "@/components/Toast";
import { useI18n } from "@/lib/i18n/I18n";
import { classesOf, parseNames, type GroupPublic, type GroupVoterRow } from "@/lib/groups";
import "@/components/groups/groups.css";

type Data = { election: GroupPublic; voters: GroupVoterRow[]; link: string; key: string; desk?: string };
/** A long list is slow to draw and slower to read: past this, search. */
const SHOWN = 100;

/** The organiser's page: hand out codes, watch the turnout (never the votes), end the election. */
export function GroupManage() {
  const { slug } = useParams<{ slug: string }>();
  const { t, list, serverText, locale } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [locked, setLocked] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [problem, setProblem] = useState("");
  const [showCodes, setShowCodes] = useState(false);
  const [search, setSearch] = useState("");
  const [more, setMore] = useState("");
  const [moreIn, setMoreIn] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [slips, setSlips] = useState<GroupVoterRow[] | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await callGroup<Data>(`/${slug}/manage`));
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
      // The whole private link works here too, not only the key at the end of it.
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
        // Take the key out of the address bar, where someone could read it over a shoulder.
        history.replaceState(null, "", window.location.pathname);
        unlock(key);
      } else load();
    }, 0);
    return () => clearTimeout(id);
  }, [load, unlock]);

  const live = !!data?.election.open && !deleted;
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => { if (!document.hidden) load(); }, 10_000);
    return () => clearInterval(id);
  }, [live, load]);

  // Print once the slips are on the page, then take them away again.
  useEffect(() => {
    if (!slips) return;
    const done = () => setSlips(null);
    window.addEventListener("afterprint", done);
    const id = setTimeout(() => window.print(), 100);
    return () => {
      clearTimeout(id);
      window.removeEventListener("afterprint", done);
    };
  }, [slips]);

  async function act(name: string, body: Record<string, unknown>) {
    setBusy(name);
    try {
      const r = await callGroup<Partial<Data> & { deleted?: boolean }>(`/${slug}/manage`, body);
      if (r.deleted) setDeleted(true);
      else setData((d) => d && { ...d, ...r });
      return true;
    } catch (err) {
      toast.error(serverText((err as Error).message));
      return false;
    } finally {
      setBusy("");
    }
  }

  async function print() {
    setBusy("print");
    try {
      setSlips((await callGroup<{ voters: GroupVoterRow[] }>(`/${slug}/manage?slips=1`)).voters);
    } catch (err) {
      toast.error(serverText((err as Error).message));
    } finally {
      setBusy("");
    }
  }

  if (deleted) {
    return (
      <main className="st st-black">
        <div className="mx-auto w-full max-w-6xl px-4 py-24">
          <h1 className="st-title">{t("groups.manage.deleted")}</h1>
          <Link href="/start" className="st-solid mt-10">{t("home.startCta")}</Link>
        </div>
      </main>
    );
  }
  if (!data) {
    return (
      <main className="st st-black">
        <div className="mx-auto w-full max-w-6xl px-4 py-24">
          {locked ? <KeyForm title={t("groups.manage.locked")} text={t("groups.manage.lockedText")} problem={serverText(problem)} onUnlock={unlock} /> : problem ? (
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

  const { election, voters, link, key, desk } = data;
  const booths = election.mode === "booth";
  const classes = classesOf(voters);
  const sorted = classes.length > 1;
  const when = whenText(election.closesAt, locale);
  const turnout = t("groups.vote.turnout", { voted: election.voted, total: election.registered });
  const onlyHere = ["localhost", "127.0.0.1"].includes(new URL(link).hostname);
  const shown = voters.filter((v) => [v.name, v.ref, v.group].some((s) => s.toLowerCase().includes(search.trim().toLowerCase())));
  const message = (v: GroupVoterRow) => t("groups.manage.message", { name: v.name, election: election.name, link: `${link}#${v.code}`, when });

  return (
    <main>
      <section className="st-black text-white">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:py-16">
          <p className="break-words text-lg font-semibold opacity-85">{election.name}</p>
          <h1 className="st-title mt-3">{election.open ? t("groups.manage.title") : t("groups.manage.titleEnded")}</h1>
          <div className="mt-10 max-w-4xl">
            <BeadCount total={election.registered} lit={election.voted} hue="y" label={turnout} />
            <p className="mt-4 font-display text-3xl" aria-live="polite">{turnout}</p>
            <p className="mt-1 text-lg opacity-85">{t(election.open ? "groups.vote.ends" : "groups.vote.ended", { when })}</p>
          </div>
          <div className="st-links mt-8 flex flex-wrap gap-3">
            <Link href={`/e/${slug}`} className="st-solid">{election.open ? t("groups.manage.openPage") : t("groups.manage.seeResults")}</Link>
            <CopyButton text={link} label={t("groups.manage.copyLink")} className="st-outline" />
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-6xl space-y-16 px-4 pt-12">
        <section className="grid items-center gap-5 bg-[#ffc02e] p-6 text-ink sm:grid-cols-[1fr_auto] sm:p-8">
          <div>
            <h2 className="font-display text-2xl sm:text-3xl">{t("groups.manage.keyTitle")}</h2>
            <p className="mt-2 max-w-xl text-lg leading-snug">{t("groups.manage.keyText")}</p>
          </div>
          <CopyButton text={`${link}/manage#key=${key}`} label={t("groups.manage.copyKey")} className="btn-ink justify-self-start" />
        </section>

        {onlyHere && election.open && (
          <p className="border-l-[6px] border-clay pl-5 text-lg leading-snug">
            <b>{t("groups.manage.localTitle")}</b> {t("groups.manage.localText")}
          </p>
        )}

        {booths && election.open && (
          <section>
            <h2 className="font-display text-3xl sm:text-5xl">{t("groups.manage.day")}</h2>
            <ol className="mt-6 grid gap-x-10 gap-y-6 lg:grid-cols-3">
              {list("groups.manage.daySteps").map((step, i) => (
                <li key={step} className="border-t-4 border-ink pt-4 text-lg leading-snug">
                  <b className="mr-2 font-display text-2xl">{i + 1}</b>{step.replace("{link}", `${new URL(link).host}/booth`)}
                </li>
              ))}
            </ol>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href={`/e/${slug}/desk`} className="btn-ink">{t("groups.manage.openDesk")}</Link>
              <CopyButton text={`${link}/desk#key=${desk}`} label={t("groups.manage.copyDesk")} className="btn-ghost" />
            </div>
            <p className="mt-3 max-w-2xl text-ink-soft">{t("groups.manage.deskText")}</p>
          </section>
        )}

        {sorted && (
          <section>
            <h2 className="font-display text-3xl sm:text-5xl">{t("groups.manage.byClass")}</h2>
            <ul className="mt-6 grid gap-x-10 sm:grid-cols-2">
              {classes.map((c) => (
                <li key={c.group} className="border-t border-line-strong py-3">
                  <p className="flex justify-between gap-4 text-lg font-semibold"><span className="min-w-0 break-words">{c.group || t("groups.lists.noClass")}</span><span className="tabular-nums">{c.voted} / {c.total}</span></p>
                  <div aria-hidden className="mt-2 h-2 bg-line"><div className="h-full bg-forest" style={{ width: `${(100 * c.voted) / c.total}%` }} /></div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <h2 className="font-display text-3xl sm:text-5xl">{t(!election.open ? "groups.manage.whoVoted" : booths ? "groups.manage.list" : "groups.manage.codes")}</h2>
          {election.open && !booths && (
            <>
              <p className="mt-3 max-w-2xl text-lg leading-relaxed text-ink-soft">{t("groups.manage.codesText")}</p>
              <div className="mt-6 flex flex-wrap gap-3">
                <button className="btn-ink" onClick={print} disabled={!!busy || voters.every((v) => v.hasVoted)}>
                  {busy === "print" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Printer className="size-4" aria-hidden />}
                  {busy === "print" ? t("groups.manage.preparing") : t("groups.manage.print")}
                </button>
                <button className="btn-ghost" onClick={() => setShowCodes((s) => !s)} aria-pressed={showCodes}>
                  {showCodes ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />} {t(showCodes ? "groups.manage.hide" : "groups.manage.show")}
                </button>
              </div>
            </>
          )}
          {voters.length > 8 && (
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t("groups.manage.search")} placeholder={t("groups.manage.search")} className="field mt-6 max-w-sm" />
          )}
          <ul className="mt-6 divide-y divide-line-strong border-y border-line-strong">
            {shown.slice(0, SHOWN).map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-x-5 gap-y-1 py-2.5">
                <span aria-hidden className="h-[19px] w-[16px] shrink-0 rounded-[7px]" style={v.hasVoted ? { background: beadFill("y") } : { boxShadow: "inset 0 0 0 1.5px #77776f" }} />
                <span className="min-w-0 flex-1 break-words text-lg font-semibold">
                  {v.name} {(v.ref || v.group) && <span className="text-[15px] font-medium text-ink-soft">{[v.group, v.ref].filter(Boolean).join(" · ")}</span>}
                </span>
                {v.hasVoted ? (
                  <span className="flex min-h-11 items-center font-semibold text-forest">{t("groups.manage.hasVoted")}</span>
                ) : election.open && (
                  <span className="flex flex-wrap items-center gap-x-5">
                    {!booths && <>
                    <span className="font-mono text-lg" aria-hidden={!showCodes}>{showCodes ? v.code : "••••-••••"}</span>
                    <a href={`https://wa.me/?text=${encodeURIComponent(message(v))}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-forest hover:underline">
                      <MessageCircle className="size-4" aria-hidden /> {t("groups.manage.send")}
                    </a>
                    <button
                      disabled={!!busy} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-ink-soft hover:text-ink hover:underline"
                      onClick={async () => { if (await act("code", { action: "code", voter: v.id })) toast.success(t("groups.manage.newCodeDone", { name: v.name })); }}
                    >
                      <RotateCw className="size-4" aria-hidden /> {t("groups.manage.newCode")}
                    </button>
                    </>}
                    {election.voted === 0 && (
                      <button disabled={!!busy} onClick={() => act("remove", { action: "remove", voter: v.id })} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-ink-soft hover:text-clay hover:underline">
                        <X className="size-4" aria-hidden /> {t("groups.manage.remove")}
                      </button>
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {shown.length > SHOWN && <p className="mt-4 text-lg font-semibold">{t("groups.desk.more", { n: shown.length - SHOWN })}</p>}
        </section>

        {election.open && (
          <section className="max-w-2xl">
            <h2 className="font-display text-2xl sm:text-3xl">{t("groups.manage.add")}</h2>
            <p className="mt-2 text-lg leading-snug text-ink-soft">{t("groups.manage.addText")}</p>
            <textarea rows={3} value={more} onChange={(e) => setMore(e.target.value)} aria-label={t("groups.manage.add")} spellCheck={false} className="field mt-4 text-lg" />
            {classes.some((c) => c.group) && (
              <label className="mt-3 block max-w-xs">
                <span className="text-sm text-ink-soft">{t("groups.manage.addClass")}</span>
                <select value={moreIn ?? classes[0].group} onChange={(e) => setMoreIn(e.target.value)} className="field py-2.5">
                  {classes.map((c) => <option key={c.group} value={c.group}>{c.group || t("groups.lists.noClass")}</option>)}
                </select>
              </label>
            )}
            <button className="btn-ink mt-3" disabled={!!busy || !parseNames(more).length} onClick={async () => { if (await act("add", { action: "add", names: parseNames(more), group: moreIn ?? classes[0]?.group ?? "" })) setMore(""); }}>
              {t("groups.manage.addButton")}
            </button>
          </section>
        )}

        <div className="grid gap-10 border-t border-line-strong pt-10 sm:grid-cols-2">
          {election.open && (
            <Danger title={t("groups.manage.endTitle")} text={t("groups.manage.endText")} button={t("groups.manage.end")} sure={t("groups.manage.endSure")} busy={!!busy} onSure={() => act("end", { action: "end" })} />
          )}
          <Danger title={t("groups.manage.deleteTitle")} text={t("groups.manage.deleteText")} button={t("groups.manage.delete")} sure={t("groups.manage.deleteSure")} busy={!!busy} onSure={() => act("delete", { action: "delete" })} />
        </div>
      </div>

      {slips && createPortal(
        <div className="slips-print">
          {slips.map((v) => v.qr && (
            <div className="slip" key={v.id}>
              <svg viewBox={`0 0 ${v.qr.size} ${v.qr.size}`} shapeRendering="crispEdges" style={{ width: "28mm", height: "28mm", flex: "none" }}>
                <path d={v.qr.path} stroke="#000" />
              </svg>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: "9pt" }}>{[election.name, v.group].filter(Boolean).join(" · ")}</div>
                <div style={{ fontSize: "13pt", fontWeight: 700, margin: "1mm 0" }}>{v.name}</div>
                <div className="font-mono" style={{ fontSize: "16pt", fontWeight: 700 }}>{v.code}</div>
                <div style={{ fontSize: "8pt", marginTop: "1.5mm", overflowWrap: "anywhere" }}>{t("groups.manage.slip", { link: link.replace(/^https?:\/\//, "") })}</div>
              </div>
            </div>
          ))}
        </div>,
        document.body
      )}
    </main>
  );
}

function CopyButton({ text, label, className }: { text: string; label: string; className: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button" className={className}
      onClick={() => navigator.clipboard.writeText(text).then(() => {
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 2500);
      }).catch(() => window.prompt(label, text))}
    >
      {copied ? <Check className="size-5" aria-hidden /> : <Copy className="size-5" aria-hidden />} {copied ? t("common.copied") : label}
    </button>
  );
}

/** Anything that cannot be undone asks twice. */
function Danger({ title, text, button, sure, busy, onSure }: { title: string; text: string; button: string; sure: string; busy: boolean; onSure: () => void }) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  return (
    <section>
      <h2 className="font-display text-2xl">{title}</h2>
      <p className="mt-2 max-w-md text-lg leading-snug text-ink-soft">{text}</p>
      <div className="mt-4 flex flex-wrap gap-3">
        {asking ? (
          <>
            <button className="btn-danger" disabled={busy} onClick={() => { setAsking(false); onSure(); }}>{sure}</button>
            <button className="btn-ghost" onClick={() => setAsking(false)}>{t("common.cancel")}</button>
          </>
        ) : (
          <button className="btn-ghost" onClick={() => setAsking(true)}>{button}</button>
        )}
      </div>
    </section>
  );
}
