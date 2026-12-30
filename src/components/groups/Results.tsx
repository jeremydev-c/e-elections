"use client";

import { ShieldAlert, ShieldCheck } from "lucide-react";
import { BeadCount, beadWorth, type Hue } from "@/components/groups/Beads";
import { useI18n } from "@/lib/i18n/I18n";
import type { GroupPublic } from "@/lib/groups";

const COLOURS: Hue[] = ["g", "r", "k", "y"];

/** The count after voting ends: one bead per vote, threaded beside each name. */
export function GroupResultsView({ election }: { election: GroupPublic }) {
  const { t } = useI18n();
  const r = election.results;
  if (!r) return null;
  const votes = (n: number) => (n === 1 ? t("groups.results.vote") : t("groups.results.votes", { n }));
  return (
    <div>
      {!r.intact && (
        <p role="alert" className="mb-10 flex items-start gap-3 bg-clay p-5 text-lg font-semibold text-white">
          <ShieldAlert className="mt-0.5 size-6 shrink-0" aria-hidden /> {t("groups.results.broken")}
        </p>
      )}
      <div className="space-y-16">
        {election.posts.map((post) => {
          const tally = r.posts.find((p) => p.id === post.id)!;
          const count = new Map(tally.candidates.map((c) => [c.id, c.votes]));
          const ranked = post.candidates.map((c, i) => ({ ...c, hue: COLOURS[i % COLOURS.length], votes: count.get(c.id) ?? 0 })).sort((a, b) => b.votes - a.votes);
          const winner = tally.winners.length === 1 ? ranked[0].name : "";
          return (
            <section key={post.id}>
              <h2 className="text-lg font-semibold text-ink-soft">{post.title}{post.classes.length > 0 && !post.classes.some((c) => post.title.includes(c)) && ` (${post.classes.join(", ")})`}</h2>
              <p className="mt-1 break-words font-display text-4xl leading-[1.02] sm:text-6xl">
                {winner ? t("groups.results.wins", { name: winner }) : tally.winners.length ? t("groups.results.tie") : t("groups.results.none")}
              </p>
              <ul className="mt-6 divide-y divide-line-strong border-y border-line-strong">
                {ranked.map((c) => (
                  <li key={c.id} className="grid gap-x-8 gap-y-2 py-4 sm:grid-cols-[minmax(9rem,15rem)_1fr_auto] sm:items-center">
                    <span className="min-w-0 break-words text-lg font-semibold">{c.name}</span>
                    <BeadCount total={c.votes} lit={c.votes} among={r.ballots} hue={c.hue} label={votes(c.votes)} />
                    <span className="font-display text-2xl">{votes(c.votes)}</span>
                  </li>
                ))}
              </ul>
              {tally.blank > 0 && <p className="mt-3 text-ink-soft">{t("groups.results.blank", { n: tally.blank })}</p>}
            </section>
          );
        })}
      </div>
      <p className="mt-8 text-ink-soft">{beadWorth(r.ballots) > 1 ? t("groups.results.beads", { n: beadWorth(r.ballots) }) : t("groups.results.bead")}</p>
      {r.intact && (
        <p className="mt-10 flex max-w-3xl items-start gap-3 text-lg font-semibold text-forest">
          <ShieldCheck className="mt-0.5 size-6 shrink-0" aria-hidden /> {t("groups.results.intact")}
        </p>
      )}
      <p className="mt-3 break-all text-sm text-ink-faint">
        {t("groups.results.seal")}: <span className="font-mono">{r.fingerprint}</span>
      </p>
    </div>
  );
}
