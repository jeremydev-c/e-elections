"use client";

import { useId } from "react";
import type { GroupKind } from "@/lib/groups";

const HUES = { k: ["#55554f", "#0b0b0b"], w: ["#ffffff", "#cfcfc8"], r: ["#f2404e", "#a90b1a"], g: ["#22a56b", "#00522f"], y: ["#ffd873", "#e79a00"] } as const;
export type Hue = keyof typeof HUES;
export const beadFill = (h: Hue) => `radial-gradient(circle at 38% 26%, #fff 0 7%, ${HUES[h][0]} 24%, ${HUES[h][1]} 78%)`;

/** Each kind of group has its own beaded disc: points, main colour, second colour, edge. */
const DISCS: Record<GroupKind, [number, Hue, Hue, Hue]> = {
  school: [10, "g", "y", "w"],
  chama: [12, "r", "k", "w"],
  sacco: [8, "k", "w", "y"],
  club: [6, "g", "w", "r"],
  faith: [8, "w", "g", "y"],
  other: [5, "r", "y", "w"],
};

const RINGS = 6;
const INNER = 34;
const STEP = 11;

/** Drawn once from circles of beads, like a Maasai disc. */
export function BeadDisc({ kind, className }: { kind: GroupKind; className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [points, main, second, edge] = DISCS[kind];
  const beads: React.ReactNode[] = [];
  for (let ring = 0; ring < RINGS; ring++) {
    const r = INNER + ring * STEP;
    const n = Math.round((Math.PI * 2 * r) / 8);
    for (let i = 0; i < n; i++) {
      const turn = i / n;
      const u = Math.abs(((turn * points) % 1) - 0.5) * 2;
      const hue = ring === 0 || ring === RINGS - 1 ? edge : ring < 2 || u > (ring - 0.6) / 4 ? main : second;
      beads.push(
        <rect
          key={`${ring}-${i}`} x={-3.7} y={-r - 5} width={7.4} height={10} rx={3.4}
          fill={`url(#${id}${hue})`} transform={`rotate(${(turn * 360).toFixed(2)})`}
        />
      );
    }
  }
  return (
    <svg viewBox="-96 -96 192 192" className={className} aria-hidden>
      <defs>
        {(Object.keys(HUES) as Hue[]).map((h) => (
          <linearGradient key={h} id={`${id}${h}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0.1" stopColor={HUES[h][0]} />
            <stop offset="0.95" stopColor={HUES[h][1]} />
          </linearGradient>
        ))}
      </defs>
      {beads}
    </svg>
  );
}

/** The five steps as beads on one thread. The gold bead is where you are; earlier ones lead back. */
export function StepThread({ names, at, onGo, label, dark }: { names: readonly string[]; at: number; onGo: (i: number) => void; label: string; dark: boolean }) {
  const place = (i: number) => `${((i + 0.5) / names.length) * 100}%`;
  return (
    <nav aria-label={label} className={dark ? "text-white" : "text-ink"}>
      <div className="relative">
        <span aria-hidden className="absolute inset-x-0 top-[15px] h-[2px] bg-current opacity-40" />
        <ol className="grid" style={{ gridTemplateColumns: `repeat(${names.length}, minmax(0, 1fr))` }}>
          {names.map((name, i) => (
            <li key={name} className="flex justify-center">
              <button
                type="button" disabled={i >= at} onClick={() => onGo(i)} aria-current={i === at ? "step" : undefined}
                className="flex min-w-0 flex-col items-center gap-2 text-[13px] font-semibold focus-visible:outline-current enabled:hover:underline sm:text-[15px]"
              >
                <span className="grid h-8 place-items-center" aria-hidden>
                  <span className="relative h-[18px] w-[15px] rounded-[6px]" style={{ background: beadFill(i < at ? "y" : dark ? "w" : "k") }} />
                </span>
                <span className={i === at ? "" : "opacity-65"}>{name}</span>
              </button>
            </li>
          ))}
        </ol>
        <span
          aria-hidden className="absolute top-0 h-8 w-[27px] -translate-x-1/2 rounded-[11px] transition-[left] duration-700 ease-[cubic-bezier(0.16,1,0.3,1)]"
          style={{ left: place(at), background: beadFill("y") }}
        />
      </div>
    </nav>
  );
}

/** In a big election one bead stands for several votes, so the string still fits on the page. */
export const beadWorth = (among: number) => Math.max(1, Math.ceil(among / 600));

/** One bead per person or vote. `lit` of them are coloured. `among` keeps strings that are compared the same size. */
export function BeadCount({ total, lit, hue, label, among = total, className = "" }: { total: number; lit: number; hue: Hue; label: string; among?: number; className?: string }) {
  const worth = beadWorth(among);
  const beads = Math.ceil(total / worth);
  const coloured = lit >= total ? beads : lit && Math.max(1, Math.floor(lit / worth));
  const size = among > 220 ? 9 : among > 90 ? 13 : among > 40 ? 19 : 28;
  return (
    <div role="img" aria-label={label} className={`flex flex-wrap ${className}`} style={{ gap: `${size * 0.22}px 1px` }}>
      {Array.from({ length: beads }, (_, i) => (
        <span
          key={i}
          style={{ width: size * 0.84, height: size, borderRadius: size * 0.36, ...(i < coloured ? { background: beadFill(hue) } : { boxShadow: "inset 0 0 0 1.5px currentColor", opacity: 0.55 }) }}
        />
      ))}
    </div>
  );
}
