"use client";

import { useEffect, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAdminAuth } from "@/lib/adminAuth";
import { adminCardPath } from "@/lib/paketici";

/**
 * A printed card no box has yet (/k/<card>). Scanned while packing, so an
 * admin goes straight to /admin/paketici?kartica=<card> and taps "Veži
 * karticu" on the box. Anyone else sees `notice` - and a quiet "Prijava za
 * studio" for an admin whose phone is not signed in (or whose camera opened
 * another browser): the admin page asks for the password and keeps the card.
 */
export default function CardGate({ card, notice }: { card: string; notice: ReactNode }) {
  const { authenticated } = useAdminAuth();
  const router = useRouter();

  useEffect(() => {
    if (authenticated) router.replace(adminCardPath(card));
  }, [authenticated, card, router]);

  // Still checking, or on the way to the admin page.
  if (authenticated !== false) return null;
  return (
    <>
      {notice}
      <Link href={adminCardPath(card)} className="mt-12 font-poppins text-[12px] text-foreground/35 hover:text-foreground/70">
        Prijava za studio
      </Link>
    </>
  );
}
