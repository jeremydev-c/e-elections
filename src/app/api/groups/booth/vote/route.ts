import { NextResponse, type NextRequest } from "next/server";
import { groupRoute } from "@/lib/groupApi";
import { castAtBooth } from "@/lib/groupBooth";

/** POST { turn, selections }: casts the ballot of the voter this booth is open for. */
export async function POST(req: NextRequest) {
  return groupRoute(async () => {
    const body = await req.json().catch(() => ({}));
    const picks = body.selections && typeof body.selections === "object" ? body.selections : {};
    return NextResponse.json(await castAtBooth(req, body.turn, picks));
  });
}
