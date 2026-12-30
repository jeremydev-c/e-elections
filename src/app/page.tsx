"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18n";
import { BeadDisc } from "@/components/groups/Beads";
import { GROUP_KINDS } from "@/lib/groups";
import type { BeadStage, ScanState } from "@/components/home/beads";
import "@/components/home/home.css";

type Item = { title: string; text: string };
type Stat = { n: string; label: string };

/** Sample result for the bead curtain, the same shares as SHARES in components/home/shapes.ts. */
const SAMPLE = ["41%", "31%", "19%", "9%"];
/** Header colour over each band: black, white, red, white, green, then the ordinary page. */
const TONES = ["dark", "light", "dark", "light", "dark", "page"];

/** A headline in blocks of words, so wide screens can place each block on its own. */
function Headline({ blocks, as: Tag = "h2", lang }: { blocks: string[][]; as?: "h1" | "h2"; lang?: string }) {
  return (
    <Tag lang={lang}>
      {blocks.map((words, i) => (
        <span className="fl-block" key={i}>
          {words.map((w, j) => (
            <span className="fl-word" key={j}>
              {j ? ` ${w}` : w}
            </span>
          ))}{" "}
        </span>
      ))}
    </Tag>
  );
}

export default function Home() {
  const { t, list, lang } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const stage = useRef<BeadStage | null>(null);
  const [chapter, setChapter] = useState(-1);
  const [scan, setScan] = useState<ScanState>("idle");
  const [broken, setBroken] = useState(false);

  // The 3D code is loaded only here, so the voting pages stay light.
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add("fl-home");
    let left = false;
    import("@/components/home/beads").then(({ createBeadStage }) => {
      if (left || !root.current || !holder.current) return;
      stage.current = createBeadStage(root.current, holder.current, { onChapter: setChapter, onScan: setScan, onBroken: setBroken });
    });
    return () => {
      left = true;
      html.classList.remove("fl-home");
      delete html.dataset.tone;
      stage.current?.destroy();
      stage.current = null;
    };
  }, []);
  useEffect(() => {
    if (chapter >= 0) document.documentElement.dataset.tone = TONES[chapter];
  }, [chapter]);
  // New words need new sizes.
  useEffect(() => stage.current?.layout(), [lang]);

  const on = (k: number) => (chapter === k || (k === 4 && chapter === 5) ? " fl-on" : "");

  return (
    <main>
      <div className="fl" ref={root}>
        <div className="fl-beads" ref={holder} aria-hidden />

        <section className={`fl-black fl-c1${on(0)}`}>
          <div className="fl-text">
            <Headline as="h1" blocks={list<string[]>("home.thread.title")} />
            <div className="fl-more">
              <p>{t("home.thread.text")}</p>
              <div className="fl-buttons">
                <Link href="/login" className="fl-btn">{t("home.ctaVote")}</Link>
                <button className="fl-btn fl-line" onClick={() => stage.current?.goTo(1)}>{t("home.thread.how")}</button>
              </div>
            </div>
          </div>
        </section>

        <section className={`fl-white fl-c2${on(1)}`}>
          <div className="fl-text">
            <Headline blocks={list<string[]>("home.print.title")} />
            <div className="fl-more">
              <p>{t("home.print.text")}</p>
              <div className="fl-buttons">
                <button className="fl-btn" onClick={() => stage.current?.scan()}>{t("home.print.scan")}</button>
              </div>
              <p className="fl-say" aria-live="polite">{scan === "idle" ? "" : t(`home.print.${scan}`)}</p>
            </div>
          </div>
        </section>

        <section className={`fl-red fl-c3${on(2)}`}>
          <div className="fl-text">
            <Headline blocks={list<string[]>("home.pull.title")} />
            <div className="fl-more">
              <p aria-live="polite">{broken ? t("home.pull.broken") : t("home.pull.text")}</p>
              <div className="fl-buttons">
                <button className="fl-btn" onClick={() => stage.current?.pull()}>{broken ? t("home.pull.again") : t("home.pull.pull")}</button>
                <Link href="/results#audit" className="fl-btn fl-line">{t("home.pull.test")}</Link>
              </div>
            </div>
          </div>
        </section>

        <section className={`fl-white fl-c4${on(3)}`}>
          <div className="fl-rod" aria-hidden />
          <div className="fl-text">
            <Headline blocks={list<string[]>("home.count.title")} />
            <div className="fl-more">
              <p>{t("home.count.text")}</p>
              <div className="fl-buttons">
                <Link href="/results" className="fl-btn">{t("home.ctaResults")}</Link>
              </div>
            </div>
          </div>
          {SAMPLE.map((share, i) => (
            <div className="fl-label" key={i}>
              <b>{share}</b>
              {t("home.count.candidate", { letter: "ABCD"[i] })}
            </div>
          ))}
        </section>

        <section className={`fl-green fl-c5${on(4)}`}>
          <div className="fl-text">
            <Headline lang="sw" blocks={list<string[]>("home.kenya.title")} />
            <div className="fl-more">
              <p>{t("home.kenya.text")}</p>
              <div className="fl-buttons">
                <Link href="/login" className="fl-btn">{t("home.ctaVote")}</Link>
                <Link href="/start" className="fl-btn fl-line">{t("nav.start")}</Link>
              </div>
            </div>
          </div>
        </section>

        <div className={`fl-dots${chapter === 5 ? " pointer-events-none opacity-0" : ""}`} style={{ color: chapter === 1 || chapter === 3 ? "#0b0b0b" : "#fff" }}>
          {list("home.dots").map((name, k) => (
            <button key={k} aria-label={name} aria-current={chapter === k} tabIndex={chapter === 5 ? -1 : 0} onClick={() => stage.current?.goTo(k)} />
          ))}
        </div>
      </div>

      {/* ---------------- The facts, for anyone who wants to check ---------------- */}
      <div className="min-h-svh snap-start px-[clamp(20px,5vw,88px)] pb-20 pt-28 lg:pt-32">
        <h2 className="max-w-[17em] font-display text-[2.1rem] leading-[1.02] text-ink sm:text-6xl">{t("home.howTitle")}</h2>
        <ol className="mt-12 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
          {list<Item>("home.steps").map(({ title, text }, i) => (
            <li key={title} className="border-t-[3px] border-ink pt-5">
              <span className="font-display text-5xl leading-none text-ink" aria-hidden>{i + 1}</span>
              <h3 className="mt-6 text-xl font-bold leading-snug text-ink">{title}</h3>
              <p className="mt-2 text-[17px] leading-relaxed text-ink-soft">{text}</p>
            </li>
          ))}
        </ol>

        <h2 className="mt-24 font-display text-[2.1rem] leading-[1.02] text-ink sm:text-6xl">{t("home.numbersTitle")}</h2>
        <dl className="mt-12 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
          {list<Stat>("home.numbers").map(({ n, label }) => (
            <div key={label} className="flex flex-col-reverse justify-end border-t-[3px] border-forest pt-5">
              <dt className="mt-3 max-w-[18em] text-[17px] leading-snug text-ink-soft">{label}</dt>
              <dd className="whitespace-nowrap font-display text-4xl leading-none text-forest xl:text-5xl">{n}</dd>
            </div>
          ))}
        </dl>

        <section className="mt-24 bg-[radial-gradient(75%_60%_at_50%_88%,#3a332c_0,#161412_48%,#070707_100%)] px-6 py-12 text-white sm:px-12 sm:py-16">
          <h2 className="max-w-[15em] font-display text-[2.1rem] leading-[1.02] sm:text-6xl">{t("home.startTitle")}</h2>
          <p className="mt-5 max-w-[34em] text-lg leading-relaxed text-white/85">{t("home.startText")}</p>
          <ul className="mt-10 grid grid-cols-3 gap-x-4 gap-y-8 lg:grid-cols-6">
            {GROUP_KINDS.map((kind) => (
              <li key={kind} className="flex flex-col items-center gap-3 text-center font-semibold">
                <BeadDisc kind={kind} className="w-full max-w-32" />
                {t(`groups.kinds.${kind}`)}
              </li>
            ))}
          </ul>
          <Link href="/start" className="mt-10 inline-flex min-h-14 items-center gap-2 bg-white px-7 font-bold text-ink transition hover:bg-[#ffc02e]">
            {t("home.startCta")} <ArrowRight className="size-5" aria-hidden />
          </Link>
        </section>

        <div className="mt-24 flex flex-col gap-6 border-t border-line-strong pt-8 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-3xl text-ink">{t("home.officialsTitle")}</h2>
            <p className="mt-2 max-w-xl text-[17px] text-ink-soft">{t("home.officialsText")}</p>
          </div>
          <Link href="/setup" className="btn-ghost shrink-0">
            {t("home.officialsCta")} <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      </div>
    </main>
  );
}
