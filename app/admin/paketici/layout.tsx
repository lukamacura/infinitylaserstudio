import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Paketići",
  robots: { index: false, follow: false },
};

export default function PaketiciAdminLayout({ children }: { children: ReactNode }) {
  return children;
}
