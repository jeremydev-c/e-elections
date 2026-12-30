import { NextResponse, type NextRequest } from "next/server";
import { groupRoute, limited, type SlugContext } from "@/lib/groupApi";
import { callVoter, cancelTurn, connectBooth, disconnectBooth, listBooths } from "@/lib/groupBooth";
import { GroupError, isOpen, listVoters, publicView, requireDesk } from "@/lib/groupVote";
import { siteOrigin } from "@/lib/origin";
import { GroupVoter } from "@/models/Group";

/**
 * GET: the voter list and the booths. ?live=1&voted=12&registered=300 is the quick question the
 * desk asks every two seconds: it returns who has voted only when that number has changed.
 */
export async function GET(req: NextRequest, { params }: SlugContext) {
  return groupRoute(async () => {
    const election = await requireDesk(req, (await params).slug);
    const q = req.nextUrl.searchParams;
    if (q.has("live")) {
      const [booths, registered, voted] = await Promise.all([
        listBooths(election),
        GroupVoter.countDocuments({ election: election._id }),
        GroupVoter.countDocuments({ election: election._id, hasVoted: true }),
      ]);
      const votedIds = String(voted) === q.get("voted") ? undefined : (await GroupVoter.find({ election: election._id, hasVoted: true }, { _id: 1 }).sort({ _id: 1 }).lean()).map((v) => String(v._id));
      return NextResponse.json({ booths, voted, votedIds, open: isOpen(election), changed: String(registered) !== q.get("registered") });
    }
    const [view, voters, booths] = await Promise.all([publicView(election), listVoters(election), listBooths(election)]);
    return NextResponse.json({
      election: view,
      voters: voters.map(({ id, name, group, ref, hasVoted }) => ({ id, name, group, ref, hasVoted })),
      booths,
      boothLink: `${siteOrigin(req)}/booth`,
    });
  });
}

/** POST { action, ... }: connect a booth, call a voter to one, cancel a turn, disconnect a booth. */
export async function POST(req: NextRequest, { params }: SlugContext) {
  return groupRoute(async () => {
    const election = await requireDesk(req, (await params).slug);
    const body = await req.json().catch(() => ({}));
    const booth = String(body.booth ?? "");
    switch (body.action) {
      case "connect": await limited(req, `booth-connect:${election._id}`, 20, () => connectBooth(election, body.code)); break;
      case "call": await callVoter(election, String(body.voter ?? ""), booth); break;
      case "cancel": await cancelTurn(election, booth); break;
      case "disconnect": await disconnectBooth(election, booth); break;
      default: throw new GroupError("Unknown action.");
    }
    return NextResponse.json({ booths: await listBooths(election) });
  });
}
