import { NextResponse, type NextRequest } from "next/server";
import { groupRoute, limited, type SlugContext } from "@/lib/groupApi";
import { findElection, voterForCode } from "@/lib/groupVote";

/** POST { code }: is this code good, and whose is it? Nothing is recorded. */
export async function POST(req: NextRequest, { params }: SlugContext) {
  return groupRoute(async () => {
    const body = await req.json().catch(() => ({}));
    const election = await findElection((await params).slug);
    const voter = await limited(req, `group-code:${election._id}`, 30, () => voterForCode(election, body.code));
    return NextResponse.json({ name: voter.name, group: voter.group });
  });
}
