import type { Metadata } from "next";
import { Booth } from "@/components/groups/Booth";

export const metadata: Metadata = { title: "Voting booth", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function BoothPage() {
  return <Booth />;
}
