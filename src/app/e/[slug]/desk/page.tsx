import { Suspense } from "react";
import { Desk } from "@/components/groups/Desk";

export default function DeskPage() {
  return (
    <Suspense fallback={<main className="min-h-svh" />}>
      <Desk />
    </Suspense>
  );
}
