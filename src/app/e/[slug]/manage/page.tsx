import { Suspense } from "react";
import { GroupManage } from "@/components/groups/GroupManage";

export default function GroupManagePage() {
  return (
    <Suspense fallback={<main className="min-h-svh" />}>
      <GroupManage />
    </Suspense>
  );
}
