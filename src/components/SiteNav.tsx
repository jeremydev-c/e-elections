"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, Menu, X } from "lucide-react";
import { Brand } from "@/components/Brand";
import { useI18n, type Lang } from "@/lib/i18n/I18n";

const LINKS = [
  // Schools, chamas, SACCOs and clubs run their own elections here.
  { href: "/start", key: "nav.start", match: ["/start"] },
  { href: "/results", key: "nav.results", match: ["/results"] },
  { href: "/verify", key: "nav.verify", match: ["/verify"] },
  // Voter registration is for officials only: reached from the Officials page after signing in.
  { href: "/setup", key: "nav.officials", match: ["/setup", "/register"] },
];

/** EN | SW: the language of the whole site, remembered for a year. */
export function LanguageSwitch({ className = "inline-flex" }: { className?: string }) {
  const { lang, setLang, t } = useI18n();
  const options: { value: Lang; label: string; name: string }[] = [
    { value: "en", label: "EN", name: "English" },
    { value: "sw", label: "SW", name: "Kiswahili" },
  ];
  return (
    <div role="radiogroup" aria-label={t("common.language")} className={`border border-line-strong p-0.5 ${className}`}>
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={lang === o.value}
          title={o.name}
          onClick={() => setLang(o.value)}
          className={`px-2.5 py-1 text-[13px] font-semibold transition ${
            lang === o.value ? "bg-ink text-paper" : "text-ink-soft hover:text-ink"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SiteNav() {
  const pathname = usePathname() ?? "/";
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  // On the home page the header floats over the flag and takes its colour (home.css).
  const home = pathname === "/";
  // A group's own election: the national ballot, results and receipts would only confuse its members.
  const group = pathname.startsWith("/e/");
  const links = group ? LINKS.slice(0, 1) : LINKS;
  // A booth screen shows the ballot and nothing else.
  const booth = pathname === "/booth";
  const voting = pathname.startsWith("/login") || pathname.startsWith("/ballot");

  // Close the phone menu when the page changes.
  useEffect(() => {
    const id = setTimeout(() => setOpen(false), 0);
    return () => clearTimeout(id);
  }, [pathname]);
  if (booth) return null;

  return (
    <header className={home ? "nav-home fixed inset-x-0 top-0 z-40 transition-colors print:hidden" : "sticky top-0 z-40 border-b border-line bg-paper print:hidden"}>
      {!home && <div className="flag-bar h-1.5 w-full" aria-hidden />}
      <nav
        className={`mx-auto flex items-center justify-between gap-3 py-3 ${home ? "px-5 sm:px-[clamp(20px,5vw,88px)]" : "max-w-6xl px-4"}`}
        aria-label={t("nav.main")}
      >
        <Brand subtitle={t(home ? "nav.demo" : group || pathname === "/start" ? "nav.group" : "nav.republic")} />
        <div className="flex items-center gap-2">
          <ul className="hidden items-center gap-1 lg:flex">
            {links.map(({ href, key, match }) => {
              const active = match.some((m) => pathname.startsWith(m));
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={`px-3 py-1.5 text-[15px] font-medium transition ${
                      active ? "text-ink underline decoration-2 underline-offset-8" : "text-ink-soft hover:text-ink"
                    }`}
                  >
                    {t(key)}
                  </Link>
                </li>
              );
            })}
          </ul>
          <LanguageSwitch className="hidden sm:inline-flex" />
          {!group && <Link
            href="/login"
            className={`${home ? "btn-ink hover:opacity-85" : "btn-primary"} whitespace-nowrap px-4 py-2 text-[15px] ${voting ? "pointer-events-none opacity-50" : ""}`}
            aria-current={voting ? "page" : undefined}
          >
            {t("nav.vote")} <ArrowRight className="size-4" aria-hidden />
          </Link>}
          <button
            className="grid size-9 place-items-center border border-line-strong text-ink lg:hidden"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label={open ? t("nav.close") : t("nav.menu")}
          >
            {open ? <X className="size-4" /> : <Menu className="size-4" />}
          </button>
        </div>
      </nav>
      {open && (
        <div id="mobile-menu" className="border-t border-line bg-paper px-4 pb-5 pt-2 lg:hidden">
          <ul className="divide-y divide-line">
            {links.map(({ href, key, match }) => (
              <li key={href}>
                <Link
                  href={href}
                  className={`flex items-center justify-between py-3.5 text-base ${
                    match.some((m) => pathname.startsWith(m)) ? "font-semibold text-ink" : "text-ink-soft"
                  }`}
                >
                  {t(key)} <ArrowRight className="size-4" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-center justify-between">
            <span className="eyebrow">{t("common.language")}</span>
            <LanguageSwitch />
          </div>
        </div>
      )}
    </header>
  );
}
