import type { Metadata } from "next";

// Group elections are private to their members: keep them out of search engines.
export const metadata: Metadata = { title: "Election", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function GroupLayout({ children }: { children: React.ReactNode }) {
  return children;
}
