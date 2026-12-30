import { NextResponse, type NextRequest } from "next/server";
import { groupRoute } from "@/lib/groupApi";
import { GroupError, ORGANISER_TTL, createGroup, organiserCookie, organiserToken, readNewGroup } from "@/lib/groupVote";
import { clientIp, lockedFor, recordFailure } from "@/lib/rateLimit";
import { cookieOptions } from "@/lib/session";

/** POST /api/groups: start an election. Returns its address and the organiser's private key. */
export async function POST(req: NextRequest) {
  return groupRoute(async () => {
    const input = readNewGroup(await req.json().catch(() => ({})));
    const limit = `group-create:${clientIp(req)}`;
    if (lockedFor(limit)) throw new GroupError("Too many new elections from here. Wait 10 minutes.", 429);
    recordFailure(limit, 20, 10 * 60_000);

    const { id, slug, key } = await createGroup(input);
    const res = NextResponse.json({ slug, key }, { status: 201 });
    res.cookies.set(organiserCookie(id), await organiserToken(id), cookieOptions(ORGANISER_TTL));
    return res;
  });
}
