import { NextResponse, type NextRequest } from "next/server";
import { groupRoute } from "@/lib/groupApi";
import { BOOTH_COOKIE, BOOTH_TTL, boothState, boothToken, newBooth } from "@/lib/groupBooth";
import { GroupError } from "@/lib/groupVote";
import { clientIp, lockedFor, recordFailure } from "@/lib/rateLimit";
import { cookieOptions } from "@/lib/session";

/** GET: what this booth screen should show now. */
export async function GET(req: NextRequest) {
  return groupRoute(async () => NextResponse.json(await boothState(req)));
}

/** POST: turn this screen into a booth. It shows six digits until a desk connects it. */
export async function POST(req: NextRequest) {
  return groupRoute(async () => {
    const limit = `booth-new:${clientIp(req)}`;
    if (lockedFor(limit)) throw new GroupError("Too many new booths from here. Wait 10 minutes.", 429);
    recordFailure(limit, 100, 10 * 60_000);
    const { id, state } = await newBooth();
    const res = NextResponse.json(state, { status: 201 });
    res.cookies.set(BOOTH_COOKIE, await boothToken(id), cookieOptions(BOOTH_TTL));
    return res;
  });
}
