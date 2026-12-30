"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n/I18n";
import { cleanCode, showCode } from "@/lib/groups";

/** Opens the organiser's page or the desk on a new device, with the private link or the key in it. */
export function KeyForm({ title, text, problem, onUnlock }: { title: string; text: string; problem: string; onUnlock: (key: string) => void }) {
  const { t } = useI18n();
  const [key, setKey] = useState("");
  return (
    <form onSubmit={(e) => { e.preventDefault(); onUnlock(key); }}>
      <h1 className="st-title">{title}</h1>
      <p className="mt-4 text-lg opacity-85">{text}</p>
      <input
        value={key} onChange={(e) => setKey(e.target.value.includes("key=") ? e.target.value : showCode(e.target.value))} aria-label={t("groups.manage.key")} placeholder={t("groups.manage.key")}
        autoComplete="off" spellCheck={false} className="field mt-8 block max-w-xl font-mono"
      />
      <p role="alert" className={problem ? "st-problem" : "sr-only"}>{problem}</p>
      <button className="st-solid mt-6" disabled={cleanCode(key).length < 16}>{t("groups.manage.unlock")}</button>
    </form>
  );
}
