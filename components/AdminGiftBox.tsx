"use client";

import { useEffect, useState } from "react";
import { Gift } from "lucide-react";
import { fetchGiftBox, giftLeft, type GiftOrder } from "@/lib/giftOrders";
import { parseGiftPromo } from "@/lib/giftPromo";
import { formatRsd, treatmentsWord } from "@/lib/paketici";

/**
 * A booking made with a gift box, in the calendar's appointment details: what
 * the box is and who bought it, what this visit takes from it, and what is
 * left - counted from its bookings (lib/giftOrders.ts), the same balance she
 * sees on her gift page and in the booking form.
 */
export default function AdminGiftBox({ promoCode }: { promoCode: string | null }) {
  const g = parseGiftPromo(promoCode);
  const code = g?.code ?? null;
  /** undefined while loading; null = no such box. */
  const [box, setBox] = useState<{ code: string; order: GiftOrder | null | "error" } | undefined>(undefined);

  useEffect(() => {
    if (!code) return;
    let live = true;
    fetchGiftBox(code).then(
      (order) => { if (live) setBox({ code, order }); },
      () => { if (live) setBox({ code, order: "error" }); },
    );
    return () => { live = false; };
  }, [code]);

  if (!g) return null;
  const order = box?.code === g.code ? box.order : undefined;

  const visit = [
    g.session ? "tretman iz paketića" : null,
    g.amount ? `${formatRsd(g.drawn)} sa iznosa` : null,
    g.bonus ? "gratis tretman" : null,
  ].filter(Boolean).join(" + ");

  return (
    <div className="basis-full rounded-2xl border border-accent/20 bg-accent/[0.06] px-3.5 py-3 font-poppins">
      <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-accent">
        <Gift size={12} strokeWidth={2.5} /> Paketić{order && order !== "error" ? ` br. ${order.order_no}` : ""}
      </p>
      {order === undefined ? (
        <p className="mt-1 text-[12px] text-foreground/50">Učitavam paketić…</p>
      ) : order === "error" ? (
        <p className="mt-1 text-[12px] text-foreground/50">Paketić se ne učitava. Ovaj termin: {visit}.</p>
      ) : order === null ? (
        <p className="mt-1 text-[12px] text-foreground/50">Paketić više ne postoji. Ovaj termin: {visit}.</p>
      ) : (
        <>
          <p className="mt-1 text-[14px] font-semibold leading-snug">
            {order.summary}{order.bonus && <span className="text-accent"> + {order.bonus.toLowerCase()} gratis</span>}
          </p>
          <p className="mt-0.5 text-[12px] text-foreground/60">
            Kupac: {order.customer_name} · {order.version === "zenska" ? "za nju" : "za njega"} ·{" "}
            {order.status === "otkazana" ? "otkazan" : order.paid ? "plaćen" : "nije plaćen"}
          </p>
          <p className="mt-1.5 text-[13px] leading-snug">
            <span className="text-foreground/60">Ovaj termin:</span> {visit}
          </p>
          <p className="text-[13px] leading-snug">
            <span className="text-foreground/60">Ostalo:</span> <span className="font-semibold">{balance(order)}</span>
          </p>
        </>
      )}
    </div>
  );
}

/** "4 od 6 tretmana · 1 urađen · 1 zakazan · gratis zakazan" or "38.000 od 50.000 RSD". */
function balance(o: GiftOrder): string {
  const { sessionsLeft, balance: rsd, bonusLeft } = giftLeft(o);
  const { bookings } = o.usage;
  const parts: string[] = [];
  if (o.mode === "iznos") {
    parts.push(`${formatRsd(rsd)} od ${formatRsd(o.total)}`);
  } else {
    const total = o.sessions ?? 0;
    const done = bookings.filter((b) => b.session && !b.upcoming).length;
    const booked = bookings.filter((b) => b.session && b.upcoming).length;
    parts.push(`${sessionsLeft} od ${total} ${treatmentsWord(total)}`);
    if (done > 0) parts.push(`${done} urađeno`);
    if (booked > 0) parts.push(`${booked} zakazano`);
  }
  if (o.bonus) {
    parts.push(`gratis ${bonusLeft ? "nije iskorišćen" : bookings.find((b) => b.bonus)?.upcoming ? "zakazan" : "iskorišćen"}`);
  }
  return parts.join(" · ");
}
