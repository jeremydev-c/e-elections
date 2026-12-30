import { NextResponse, type NextRequest } from "next/server";
import { groupRoute, limited, type SlugContext } from "@/lib/groupApi";
import { castWithCode, findElection } from "@/lib/groupVote";

/** POST { code, selections: { p1: "p1c2", p2: "blank" } }: casts one whole ballot. */
export async function POST(req: NextRequest, { params }: SlugContext) {
  return groupRoute(async () => {
    const body = await req.json().catch(() => ({}));
    const election = await findElection((await params).slug);
    const picks = body.selections && typeof body.selections === "object" ? body.selections : {};
    return NextResponse.json(await limited(req, `group-code:${election._id}`, 30, () => castWithCode(election, body.code, picks)));
  });
}
