import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Start your own election",
  description: "A free, secret election for your school, chama, SACCO or club. Every member votes once with their own code.",
};

export default function StartLayout({ children }: { children: React.ReactNode }) {
  return children;
}
