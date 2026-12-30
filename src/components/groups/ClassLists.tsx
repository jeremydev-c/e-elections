"use client";

import { useRef, useState } from "react";
import { ChevronDown, FileUp, Loader2, Plus, X } from "lucide-react";
import { FILE_TYPES, FileProblem, levelOf, readFile, studentKey } from "@/lib/classList";
import { readPhoto } from "@/lib/listPhoto";
import { LIMITS, classesOf, type Person } from "@/lib/groups";
import { useI18n } from "@/lib/i18n/I18n";

/** `unsure`: read from a photo and doubtful. `photo` is a picture held by this browser tab only. */
export type DraftPerson = Person & { key: number; unsure?: boolean; photo?: string };

const isPhoto = (f: File) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name);
const nextKey = (people: DraftPerson[]) => people.reduce((n, p) => Math.max(n, p.key), 0) + 1;

/** Upload class lists, then check every class before anybody becomes a voter. */
export function ClassLists({ people, onChange, onRename }: {
  people: DraftPerson[];
  onChange: (change: (p: DraftPerson[]) => DraftPerson[]) => void;
  onRename: (from: string, to: string) => void;
}) {
  const { t } = useI18n();
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState("");
  const [notes, setNotes] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  async function add(files: File[]) {
    if (busy || !files.length) return;
    const said: string[] = [];
    let known = new Set(people.map(studentKey));
    let first = people.length ? null : "";
    for (const file of files) {
      setBusy(t("groups.lists.reading", { file: file.name }));
      try {
        const photo = isPhoto(file);
        const list = photo ? await readPhoto(file, (part) => setBusy(t("groups.lists.readingPhoto", { n: Math.round(part * 100) }))) : await readFile(file);
        const fresh = list.students.filter((s) => !known.has(studentKey(s)));
        known = new Set([...known, ...fresh.map(studentKey)]);
        const url = photo ? URL.createObjectURL(file) : undefined;
        onChange((all) => {
          const from = nextKey(all);
          return [...all, ...fresh.map((s, i) => ({ ...s, key: from + i, photo: url }))];
        });
        if (first === "" || photo) first = fresh[0]?.group ?? first;
        said.push(t(photo ? "groups.lists.readPhoto" : "groups.lists.read", { n: fresh.length, file: file.name }));
      } catch (err) {
        said.push(`${file.name}: ${t(`groups.lists.problems.${err instanceof FileProblem ? err.reason : "unreadable"}`)}`);
      }
      setNotes([...said]);
    }
    setBusy("");
    // A photo always needs checking, so its class opens by itself.
    if (files.some(isPhoto)) setOpen(first);
  }

  const classes = classesOf(people);
  const inClass = (group: string) => people.filter((p) => p.group === group);
  return (
    <div>
      <input ref={picker} type="file" multiple accept={`${FILE_TYPES},image/*`} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ""; }} />
      <div
        className={`st-drop ${over ? "st-drop-over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); add([...e.dataTransfer.files]); }}
      >
        <button type="button" className="st-solid" disabled={!!busy} onClick={() => picker.current?.click()}>
          {busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <FileUp className="size-5" aria-hidden />}
          {busy || t(people.length ? "groups.lists.uploadMore" : "groups.lists.upload")}
        </button>
        <p className="max-w-[34em] leading-snug">{t("groups.lists.uploadText")}</p>
      </div>
      <ul role="status" className="mt-4 space-y-1 font-semibold">{notes.map((n, i) => <li key={i} className="break-words">{n}</li>)}</ul>

      {classes.length > 0 && (
        <section className="mt-10 bg-white p-5 text-ink sm:p-7">
          <h2 className="font-display text-3xl">{t("groups.lists.check")}</h2>
          <p className="mt-2 max-w-[40em] leading-relaxed text-ink-soft">{t("groups.lists.checkText")}</p>
          <ul className="mt-5 divide-y divide-line-strong border-y border-line-strong">
            {classes.map((c) => {
              const doubts = inClass(c.group).filter((p) => p.unsure).length;
              const shown = open === c.group;
              return (
                <li key={c.group}>
                  <button type="button" aria-expanded={shown} onClick={() => setOpen(shown ? null : c.group)} className="flex min-h-14 w-full flex-wrap items-center gap-x-5 gap-y-1 py-3 text-left hover:bg-paper-deep">
                    <ChevronDown className={`size-5 shrink-0 transition-transform ${shown ? "rotate-180" : ""}`} aria-hidden />
                    <span className="min-w-0 flex-1 break-words font-display text-2xl">{c.group || t("groups.lists.noClass")}</span>
                    {doubts > 0 && <span className="bg-[#ffc02e] px-2.5 py-1 text-[15px] font-bold">{t("groups.lists.doubts", { n: doubts })}</span>}
                    <span className="text-lg font-semibold">{t("groups.lists.people", { n: c.total })}</span>
                  </button>
                  {shown && <OneClass group={c.group} people={inClass(c.group)} onChange={onChange} onRename={(to) => { onRename(c.group, to); setOpen(to); }} />}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function OneClass({ group, people, onChange, onRename }: { group: string; people: DraftPerson[]; onChange: (change: (p: DraftPerson[]) => DraftPerson[]) => void; onRename: (to: string) => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(group);
  const [gone, setGone] = useState<string[]>([]);
  const photos = [...new Set(people.flatMap((p) => (p.photo ? [p.photo] : [])))].filter((url) => !gone.includes(url));
  const rename = () => { if (name.trim() !== group) onRename(name.trim()); };
  const edit = (key: number, part: Partial<DraftPerson>) => onChange((all) => all.map((p) => (p.key === key ? { ...p, ...part } : p)));
  return (
    <div className="pb-6">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <label className="w-full max-w-xs">
          <span className="text-sm text-ink-soft">{t("groups.lists.className")}</span>
          <input
            value={name} maxLength={LIMITS.group} autoComplete="off" placeholder={t("groups.lists.classExample")} className="field py-2.5"
            onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); rename(); } }}
          />
        </label>
        <button type="button" className="min-h-11 font-semibold text-clay underline underline-offset-4" onClick={() => onChange((all) => all.filter((p) => p.group !== group))}>
          {t("groups.lists.removeClass")}
        </button>
        {people.some((p) => p.unsure) && (
          <button type="button" className="min-h-11 font-semibold text-forest underline underline-offset-4" onClick={() => onChange((all) => all.map((p) => (p.group === group ? { ...p, unsure: false } : p)))}>
            {t("groups.lists.allRight")}
          </button>
        )}
      </div>
      <div className={photos.length ? "mt-5 grid items-start gap-6 lg:grid-cols-2" : "mt-5"}>
        {photos.length > 0 && (
          <div className="max-h-[80svh] overflow-auto border border-line-strong lg:sticky lg:top-24">
            {/* A picture from this device, shown beside the names so they can be compared. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {photos.map((url) => <img key={url} src={url} alt={t("groups.lists.photoAlt")} className="w-full" onError={() => setGone((g) => [...g, url])} />)}
          </div>
        )}
        <div>
          <ol className="space-y-1.5">
            {people.map((p, i) => (
              <li key={p.key} className="flex gap-1.5">
                <span className="w-6 shrink-0 pt-3 text-right text-sm tabular-nums text-ink-soft sm:w-8">{i + 1}</span>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                <input
                  value={p.name} maxLength={LIMITS.candidate} autoComplete="off" spellCheck={false} aria-label={t("groups.lists.studentName", { n: i + 1 })}
                  className={`field min-w-[13.5rem] flex-1 px-3 py-2 ${p.unsure ? "st-doubt" : ""}`} onChange={(e) => edit(p.key, { name: e.target.value, unsure: false })}
                />
                <input
                  value={p.ref} maxLength={LIMITS.ref} autoComplete="off" spellCheck={false} aria-label={t("groups.lists.studentRef", { n: i + 1 })} placeholder={t("groups.lists.ref")}
                  className={`field w-24 shrink-0 px-3 py-2 sm:w-28 ${p.unsure ? "st-doubt" : ""}`} onChange={(e) => edit(p.key, { ref: e.target.value, unsure: false })}
                />
                {p.unsure && <button type="button" className="min-h-11 shrink-0 px-1 text-[15px] font-bold text-forest underline underline-offset-4" onClick={() => edit(p.key, { unsure: false })}>{t("groups.lists.right")}</button>}
                <button type="button" aria-label={t("groups.start.removePost", { name: p.name })} className="grid size-11 shrink-0 place-items-center text-ink-soft hover:text-clay" onClick={() => onChange((all) => all.filter((q) => q.key !== p.key))}>
                  <X className="size-4" aria-hidden />
                </button>
                </div>
              </li>
            ))}
          </ol>
          <button type="button" className="mt-2 inline-flex min-h-11 items-center gap-2 font-semibold text-forest hover:underline" onClick={() => onChange((all) => [...all, { key: nextKey(all), name: "", ref: "", group }])}>
            <Plus className="size-4" aria-hidden /> {t("groups.lists.addStudent")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Who a post is for: "" is everyone, "level:Form 3" a whole form, "class:Form 3 East" one class. */
export function classesFor(who: string, all: string[]): string[] {
  if (who.startsWith("level:")) return all.filter((c) => levelOf(c) === who.slice(6));
  if (who.startsWith("class:")) return all.filter((c) => c === who.slice(6));
  return [];
}
/** Forms with more than one class, such as Form 3 for Form 3 East and Form 3 West. */
export const levelsIn = (all: string[]) => [...new Set(all.map(levelOf))].filter((l) => l && all.filter((c) => levelOf(c) === l).length > 1);
