import { NextResponse, type NextRequest } from "next/server";
import { groupRoute, limited, type SlugContext } from "@/lib/groupApi";
import { GroupError, checkReceipt, findElection } from "@/lib/groupVote";

/** GET ?code=GE-XXXX-XXXX: is that ballot in the box, unchanged? Never says how it was marked. */
export async function GET(req: NextRequest, { params }: SlugContext) {
  return groupRoute(async () => {
    const election = await findElection((await params).slug);
    const found = await limited(req, `group-receipt:${election._id}`, 30, async () => {
      const r = await checkReceipt(election, req.nextUrl.searchParams.get("code") ?? "");
      if (!r.found) throw new GroupError("That receipt is not in this election. Check it and try again.", 404);
      return r;
    });
    return NextResponse.json(found);
  });
}
