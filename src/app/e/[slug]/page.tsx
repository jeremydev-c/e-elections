import { Suspense } from "react";
import { GroupVote } from "@/components/groups/GroupVote";

export default function GroupVotePage() {
  return (
    <Suspense fallback={<main className="min-h-svh" />}>
      <GroupVote />
    </Suspense>
  );
}
