import type { Metadata } from "next";
import { redirect } from "next/navigation";
import "../../paketici/paketici.css";
import Garland from "../../paketici/Garland";
import Snow from "../../paketici/Snow";
import GiftNotice from "../../poklon/GiftNotice";
import CardGate from "./CardGate";
import { findGiftByCard } from "@/lib/server/paketici";
import { normalizeGiftCode, voucherPath } from "@/lib/paketici";

/**
 * The printed card in a gift box (/k/<card>). Cards are printed ahead of time
 * (scripts/kartice-qr.mjs) and belong to no box until one is packed:
 *  - bound to a box → straight to that box's page (/poklon/<code>)
 *  - not bound, an admin → /admin/paketici?kartica=<card>, "Veži karticu" (CardGate)
 *  - not bound, anyone else → "not activated yet"
 * The bound check is on the server, so she never waits for the admin check.
 */
export const metadata: Metadata = {
  title: "Infinity paketić",
  robots: { index: false, follow: false },
  // The address carries the card's code - it never goes out as a Referer.
  referrer: "no-referrer",
};

export const dynamic = "force-dynamic";

export default async function CardPage({ params }: { params: Promise<{ code: string }> }) {
  const card = normalizeGiftCode((await params).code);
  const found = card ? await findGiftByCard(card) : null;
  if (found && found !== "error") redirect(voucherPath(found.code));

  return (
    <main className="pk relative flex min-h-svh flex-col items-center overflow-hidden px-5 pt-28 pb-12">
      <Snow />
      {/* Below the site's navbar */}
      <Garland className="top-[72px]!" />
      {found === "error" ? (
        <GiftNotice title="Paketić se trenutno ne učitava" text="Pokušaj ponovo za par minuta." />
      ) : !card ? (
        <GiftNotice title="Ovaj kod ne postoji" text="Proveri da li je skeniran ceo kod ili nas pozovi." />
      ) : (
        <CardGate
          card={card}
          notice={<GiftNotice title="Ovaj poklon još nije aktiviran" text="Javi nam se i odmah ćemo proveriti." />}
        />
      )}
    </main>
  );
}
