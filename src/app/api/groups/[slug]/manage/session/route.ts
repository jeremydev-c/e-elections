import { NextResponse, type NextRequest } from "next/server";
import { groupRoute, limited, type SlugContext } from "@/lib/groupApi";
import { GroupError, ORGANISER_TTL, deskCookie, deskToken, findElection, organiserCookie, organiserToken, roleOfKey } from "@/lib/groupVote";
import { cookieOptions } from "@/lib/session";

/** POST { key }: a private link opens the organiser's page, or only the desk, on this device. */
export async function POST(req: NextRequest, { params }: SlugContext) {
  return groupRoute(async () => {
    const body = await req.json().catch(() => ({}));
    const election = await findElection((await params).slug);
    const id = String(election._id);
    const role = await limited(req, `group-key:${id}`, 10, async () => {
      const found = roleOfKey(id, String(body.key ?? "").slice(0, 60));
      if (!found) throw new GroupError("That organiser key is not right.", 404);
      return found;
    });
    const res = NextResponse.json({ role });
    if (role === "organiser") res.cookies.set(organiserCookie(id), await organiserToken(id), cookieOptions(ORGANISER_TTL));
    else res.cookies.set(deskCookie(id), await deskToken(id), cookieOptions(ORGANISER_TTL));
    return res;
  });
}
