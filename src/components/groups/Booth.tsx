"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Maximize } from "lucide-react";
import { Ballot, Receipt } from "@/components/groups/Ballot";
import { callGroup } from "@/components/groups/api";
import { LanguageSwitch } from "@/components/SiteNav";
import { useI18n } from "@/lib/i18n/I18n";
import type { BoothState } from "@/lib/groups";
import "@/components/groups/groups.css";

const ASK_EVERY = 1500;
/** How long a receipt stays up before the screen clears itself. The bar in groups.css runs as long. */
const RECEIPT_MS = 15_000;

/** A shared voting screen. The desk opens it for one voter at a time, and it clears itself after each one. */
export function Booth() {
  const { t, serverText } = useI18n();
  const [booth, setBooth] = useState<BoothState | null>(null);
  const [receipt, setReceipt] = useState("");
  const [problem, setProblem] = useState("");
  const [full, setFull] = useState(false);
  const starting = useRef(false);

  const ask = useCallback(async () => {
    try {
      setBooth(await callGroup<BoothState>("/booth"));
      setProblem("");
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.status !== 404) setProblem(e.status ? e.message : "offline");
      else if (!starting.current) {
        // A new screen, or one the desk has disconnected: ask for a number to connect it with.
        starting.current = true;
        try {
          setBooth(await callGroup<BoothState>("/booth", {}));
          setProblem("");
        } catch (fail) {
          setProblem((fail as Error).message);
        } finally {
          starting.current = false;
        }
      }
    }
  }, []);

  // One question at a time, so a slow connection never piles them up.
  useEffect(() => {
    let id: ReturnType<typeof setTimeout>;
    let stopped = false;
    const loop = async () => {
      await ask();
      if (!stopped) id = setTimeout(loop, ASK_EVERY);
    };
    id = setTimeout(loop, 0);
    return () => {
      stopped = true;
      clearTimeout(id);
    };
  }, [ask]);

  useEffect(() => {
    if (!receipt) return;
    const id = setTimeout(() => setReceipt(""), RECEIPT_MS);
    return () => clearTimeout(id);
  }, [receipt]);

  // Keep the screen awake between voters, where the browser allows it.
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    const hold = () => { if (!document.hidden) navigator.wakeLock?.request("screen").then((l) => { lock = l; }).catch(() => {}); };
    const sized = () => setFull(!!document.fullscreenElement);
    hold();
    document.addEventListener("visibilitychange", hold);
    document.addEventListener("fullscreenchange", sized);
    return () => {
      document.removeEventListener("visibilitychange", hold);
      document.removeEventListener("fullscreenchange", sized);
      lock?.release().catch(() => {});
    };
  }, []);

  const warning = problem && (
    <p role="alert" className="fixed inset-x-0 bottom-0 z-10 bg-[#ffc02e] px-4 py-3 text-center text-lg font-bold text-ink">
      {problem === "offline" ? t("groups.booth.offline") : serverText(problem)}
    </p>
  );

  if (receipt) {
    return (
      <main className="st st-green st-full">
        <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-12 sm:py-16">
          <h1 className="st-title" role="status">{t("groups.vote.doneTitle")}</h1>
          <p className="mt-4 max-w-[36em] text-xl leading-relaxed">{t("groups.booth.receiptText")}</p>
          <Receipt code={receipt} shared />
          <button className="st-solid mt-12" onClick={() => setReceipt("")}>{t("groups.booth.finish")}</button>
          <div aria-hidden className="mt-10 max-w-3xl"><div className="st-timer" /></div>
        </div>
      </main>
    );
  }

  if (booth?.state === "voting") {
    const { turn } = booth;
    return (
      <>
        <Ballot
          key={turn} election={booth.name} name={booth.voter} group={booth.group} posts={booth.posts} note={t("groups.booth.notYou")}
          cast={async (selections) => {
            const done = await callGroup<{ receiptCode: string }>("/booth/vote", { turn, selections });
            setBooth(null);
            setReceipt(done.receiptCode);
          }}
        />
        {warning}
      </>
    );
  }

  return (
    <main className="st st-black st-full">
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-8 sm:py-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="min-w-0 break-words text-xl font-semibold">{booth && booth.state !== "pairing" ? booth.name : "E-Elections"}</p>
          <div className="flex items-center gap-3">
            <LanguageSwitch className="inline-flex bg-white text-ink" />
            {!full && (
              <button className="inline-flex min-h-11 items-center gap-2 font-semibold hover:underline" onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})}>
                <Maximize className="size-5" aria-hidden /> {t("groups.booth.full")}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-1 flex-col justify-center py-10" aria-live="polite">
          {!booth ? (
            <p className="flex items-center gap-3 text-xl"><Loader2 className="size-6 animate-spin" aria-hidden /> {t("groups.vote.loading")}</p>
          ) : booth.state === "pairing" ? (
            <>
              <h1 className="font-display text-4xl sm:text-6xl">{t("groups.booth.pair")}</h1>
              <p className="st-digits mt-6">{booth.code}</p>
              <p className="mt-6 max-w-[36em] text-xl leading-relaxed opacity-85">{t("groups.booth.pairText")}</p>
            </>
          ) : (
            <>
              <p className="font-display text-3xl text-[#ffc02e]">{t("groups.booth.number", { n: booth.number })}</p>
              <h1 className="st-title mt-3">{t(booth.state === "waiting" ? "groups.booth.next" : "groups.vote.closed")}</h1>
              <p className="mt-5 max-w-[32em] text-xl leading-relaxed opacity-85">{t(booth.state === "waiting" ? "groups.booth.nextText" : "groups.booth.endedText")}</p>
              <p className="mt-14 font-display text-7xl tabular-nums sm:text-9xl">{booth.voted}</p>
              <p className="mt-2 text-xl font-semibold">{t("groups.booth.count", { total: booth.registered })}</p>
            </>
          )}
        </div>
      </div>
      {warning}
    </main>
  );
}
