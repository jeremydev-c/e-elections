/** Calls a group-election route. Problems come back as Error messages from the server (English). */
export async function callGroup<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/groups${path}`, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `Request failed (${res.status})`), { status: res.status });
  return data as T;
}

/** "Thursday 31 December, 6:00 pm" in the reader's language. */
export const whenText = (iso: string | Date, locale: string) =>
  new Date(iso).toLocaleString(locale, { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
