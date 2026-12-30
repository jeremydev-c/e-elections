import { NextResponse, type NextRequest } from "next/server";
import { groupRoute, type SlugContext } from "@/lib/groupApi";
import { findElection, publicView } from "@/lib/groupVote";

/** GET /api/groups/:slug: what anyone with the link may see. Results appear only after voting ends. */
export async function GET(_req: NextRequest, { params }: SlugContext) {
  return groupRoute(async () => NextResponse.json(await publicView(await findElection((await params).slug))));
}
