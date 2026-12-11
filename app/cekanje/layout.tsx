import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Lista čekanja",
  robots: { index: false, follow: false },
};

export default function CekanjeLayout({ children }: { children: ReactNode }) {
  return children;
}
