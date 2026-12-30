import { NextResponse, type NextRequest } from "next/server";
import { GroupError } from "@/lib/groupVote";
import { clientIp, lockedFor, recordFailure } from "@/lib/rateLimit";

/** Runs a group-election route: problems the person can fix are sent back, anything else is hidden. */
export async function groupRoute(run: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof GroupError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("group election failed:", err);
    return NextResponse.json({ error: "Something went wrong and nothing was saved. Please try again." }, { status: 500 });
  }
}

/** Slows down code guessing. A whole hall can share one address, so the limit is generous. */
export async function limited<T>(req: NextRequest, what: string, max: number, run: () => Promise<T>): Promise<T> {
  const key = `${what}:${clientIp(req)}`;
  if (lockedFor(key)) throw new GroupError("Too many wrong codes from here. Wait 5 minutes and try again.", 429);
  try {
    return await run();
  } catch (err) {
    if (err instanceof GroupError && err.status === 404) recordFailure(key, max, 5 * 60_000);
    throw err;
  }
}

export type SlugContext = { params: Promise<{ slug: string }> };
