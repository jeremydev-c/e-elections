"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Emblem } from "@/components/Brand";
import { LanguageSwitch } from "@/components/SiteNav";
import { useI18n } from "@/lib/i18n/I18n";

export function SiteFooter() {
  const { t } = useI18n();
  const path = usePathname() ?? "/";
  // Real groups with real candidates: the national demo's links and its "all fictional" note are not about them.
  const group = path.startsWith("/e/");
  if (path === "/booth") return null; // a voting booth shows the ballot and nothing else
  const links: [string, string][] = [
    ["/login", t("footer.vote")],
    ["/results", t("footer.results")],
    ["/verify", t("footer.verify")],
    ["/start", t("footer.start")],
    ["/setup", t("footer.officials")],
  ];
  return (
    <footer className="site-footer mt-24 bg-night text-paper print:hidden">
      <div className="flag-bar h-1.5" aria-hidden />
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 md:grid-cols-[1.4fr_1fr]">
        <div>
          <div className="flex items-center gap-3">
            <Emblem className="size-10" />
            <span className="font-display text-3xl text-paper">E-Elections</span>
          </div>
          <p className="mt-5 max-w-sm text-xl font-medium leading-snug text-paper/85">{t("footer.tagline")}</p>
        </div>
        <div className="grid gap-8 sm:grid-cols-2">
          <ul className="space-y-2.5 text-[15px]">
            {(group ? links.filter(([href]) => href === "/start") : links).map(([href, label]) => (
              <li key={href}>
                <Link href={href} className="text-paper/70 transition hover:text-paper">
                  {label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="space-y-3">
            <LanguageSwitch className="inline-flex border-white/40 [&_button[aria-checked=false]]:text-paper/70 [&_button[aria-checked=true]]:bg-paper [&_button[aria-checked=true]]:text-ink" />
            <a href="https://github.com/jeremydev-c/e-elections" className="block text-sm text-paper/70 transition hover:text-paper">
              {t("footer.source")} ↗
            </a>
          </div>
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 py-5 text-[13px] text-paper/70 sm:flex-row sm:justify-between">
          <p>{t("footer.fair")}</p>
          {!group && path !== "/start" && <p>{t("footer.demo")}</p>}
        </div>
      </div>
    </footer>
  );
}
