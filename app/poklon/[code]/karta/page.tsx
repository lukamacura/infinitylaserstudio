import type { Metadata } from "next";
import { notFound } from "next/navigation";
import "../../../paketici/paketici.css";
import Snow from "../../../paketici/Snow";
import PasswordGate from "../../../paketici/PasswordGate";
import SaveGiftImage from "../../SaveGiftImage";
import { hasPaketiciAccess } from "@/lib/server/paketiciAccess";
import { loadGiftVoucher } from "@/lib/server/paketici";
import { normalizeGiftCode, voucherImagePath, voucherTicketPath } from "@/lib/paketici";

/**
 * The box's ticket, to save - where "Sačuvaj kartu" in the buyer's email
 * leads. Just the picture and one button: the buyer is not the one who opens
 * the gift, so this is not the voucher page (/poklon/<code>).
 */
export const metadata: Metadata = {
  title: "Karta za Infinity paketić",
  robots: { index: false, follow: false },
  // The address carries the code - it never goes out as a Referer.
  referrer: "no-referrer",
};

export const dynamic = "force-dynamic";

export default async function TicketPage({ params, searchParams }: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ greska?: string }>;
}) {
  const code = normalizeGiftCode((await params).code);
  if (!code) notFound();

  // While paketići are being tested: the same password as /paketici.
  if (!(await hasPaketiciAccess())) {
    const { greska } = await searchParams;
    return <PasswordGate wrong={greska === "1"} back={voucherTicketPath(code)} />;
  }

  const v = await loadGiftVoucher(code);
  if (v === null || (v !== "error" && v.cancelled)) notFound();

  return (
    <main className="pk relative flex min-h-svh flex-col items-center justify-center overflow-hidden px-5 pt-24 pb-10">
      <Snow />
      {v === "error" ? (
        <p className="relative text-center font-poppins text-[15px] text-foreground/70">Karta se trenutno ne učitava. Pokušaj ponovo za par minuta.</p>
      ) : (
        <div className="relative flex w-full max-w-sm flex-col items-center" data-clarity-mask="true">
          {/* eslint-disable-next-line @next/next/no-img-element -- drawn on the server (lib/server/giftCard.tsx) */}
          <img
            src={voucherImagePath(code)}
            alt="Karta za Infinity paketić sa QR kodom"
            width={1080}
            height={1350}
            className="h-auto w-full rounded-2xl ring-1 ring-accent/25 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.8)]"
          />
          <SaveGiftImage code={code} className="mt-5 w-full" />
          <p className="mt-3 text-center font-poppins text-[13px] text-foreground/50">Ili drži prst na slici i izaberi „Sačuvaj“.</p>
        </div>
      )}
    </main>
  );
}
