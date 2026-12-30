import type { NextRequest } from "next/server";

/** The address links and QR codes should open: the pinned public one, else this request's own. */
export function siteOrigin(req: NextRequest): string {
  const pinned = process.env.APP_ORIGIN;
  if (pinned) return new URL(pinned).origin;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "localhost:3000";
  const proto = req.headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
