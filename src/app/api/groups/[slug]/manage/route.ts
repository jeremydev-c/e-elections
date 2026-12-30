import { NextResponse, type NextRequest } from "next/server";
import QRCode from "qrcode";
import { groupRoute, type SlugContext } from "@/lib/groupApi";
import {
  GroupError, addVoters, deleteGroup, deskKey, endVoting, findElection, listVoters, organiserCookie, organiserKey, publicView, removeVoter, replaceCode, requireOrganiser,
} from "@/lib/groupVote";
import { cookieOptions } from "@/lib/session";
import { siteOrigin } from "@/lib/origin";

/** GET: everything on the organiser's page. ?slips=1 adds a QR code per voter, for printing. */
export async function GET(req: NextRequest, { params }: SlugContext) {
  return groupRoute(async () => {
    const election = await requireOrganiser(req, (await params).slug);
    const [view, voters] = await Promise.all([publicView(election), listVoters(election)]);
    const link = `${siteOrigin(req)}/e/${election.slug}`;
    if (!req.nextUrl.searchParams.has("slips")) {
      return NextResponse.json({ election: view, voters, link, key: organiserKey(String(election._id)), ...(election.mode === "booth" && { desk: deskKey(String(election._id)) }) });
    }
    const slips = await Promise.all(
      voters.filter((v) => v.code).map(async (v) => {
        const svg = await QRCode.toString(`${link}#${v.code}`, { type: "svg", errorCorrectionLevel: "M", margin: 0 });
        // The dark squares are the stroked path; the filled one is the background.
        return { ...v, qr: { size: Number(/viewBox="0 0 (\d+) /.exec(svg)?.[1] ?? 0), path: /stroke="[^"]+"\s+d="([^"]+)"/.exec(svg)?.[1] ?? "" } };
      })
    );
    return NextResponse.json({ voters: slips, link });
  });
}

/** POST { action, ... }: add voters, replace a code, remove a voter, end voting, delete everything. */
export async function POST(req: NextRequest, { params }: SlugContext) {
  return groupRoute(async () => {
    const { slug } = await params;
    const election = await requireOrganiser(req, slug);
    const body = await req.json().catch(() => ({}));
    switch (body.action) {
      case "add": await addVoters(election, body.names, body.group); break;
      case "code": await replaceCode(election, String(body.voter ?? "")); break;
      case "remove": await removeVoter(election, String(body.voter ?? "")); break;
      case "end": await endVoting(election); break;
      case "delete": {
        await deleteGroup(election);
        const res = NextResponse.json({ deleted: true });
        res.cookies.set(organiserCookie(String(election._id)), "", cookieOptions(0));
        return res;
      }
      default: throw new GroupError("Unknown action.");
    }
    const now = await findElection(slug);
    const [view, voters] = await Promise.all([publicView(now), listVoters(now)]);
    return NextResponse.json({ election: view, voters });
  });
}
