"use client";

import { useEffect, useState, type CSSProperties } from "react";
import dynamic from "next/dynamic";
import { ArrowRight, Gift, Phone } from "lucide-react";
import { useStock, type Stock } from "./stock";
import { SPARKLE } from "./GiftBox";
import type { GiftCatalog } from "@/lib/paketici";

// The steps load on the first tap (warmed in the background before that).
const GiftFlow = dynamic(() => import("./GiftFlow"), { ssr: false });

/** Sparkles that pop at the button's corners as the light sweeps past (`.pk-cta-star`). */
const CTA_SPARKLES = [
  { pos: "-left-1.5 -bottom-2", size: 15, d: "-0.62s" },
  { pos: "-right-1 -top-2.5", size: 20, d: "0s" },
];

/**
 * The landing's one button, the box count under it, and the order sheet it
 * opens. The button shines on one beat (`.pk-cta`, paketici.css, every
 * 2.6 s): a light sweeps across it, the gold glow under it flares, a ring
 * spreads out, the gift icon wiggles and two sparkles pop at its corners.
 */
export default function LandingCta({ catalog, initialStock }: { catalog: GiftCatalog; initialStock: Stock }) {
  const { total, remaining } = useStock(initialStock);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  if (open && !mounted) setMounted(true);

  // Warm the steps' code once the page has settled, so the first tap opens at once.
  useEffect(() => {
    let idle: number | undefined;
    const warm = () => { void import("./GiftFlow"); };
    const t = setTimeout(() => {
      if ("requestIdleCallback" in window) idle = window.requestIdleCallback(warm, { timeout: 3000 });
      else warm();
    }, 2500);
    return () => {
      clearTimeout(t);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
  }, []);

  const soldOut = remaining === 0;

  return (
    // The rise-in (`pk-in`) sits on the button and the count, not on this
    // wrapper: a transformed ancestor would trap the fixed order sheet below.
    <div className="flex w-full flex-col items-center">
      {soldOut ? (
        <a
          href="tel:+381653738991"
          style={{ "--in": "0.5s" } as CSSProperties}
          className="pk-in metal inline-flex h-14 w-full max-w-sm items-center justify-center gap-2 rounded-full font-poppins text-[15px] font-bold tracking-[0.04em]"
        >
          <Phone size={18} /> Rasprodato - pozovi za voucher
        </a>
      ) : (
        <span className="pk-cta pk-in relative inline-flex w-full max-w-sm rounded-full" style={{ "--in": "0.5s" } as CSSProperties}>
          <span className="pk-cta-aura" aria-hidden="true" />
          <span className="pk-cta-ring" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="pk-cta-btn group metal relative inline-flex h-[3.75rem] w-full cursor-pointer items-center justify-between gap-4 overflow-hidden rounded-full pl-7 pr-2.5 font-poppins text-[15.5px] font-bold tracking-[0.06em] transition-transform duration-300 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] min-[380px]:pl-8 min-[380px]:text-base"
          >
            <span className="pk-cta-shine" aria-hidden="true" />
            <span className="relative flex items-center gap-2.5">
              <Gift size={19} strokeWidth={2.2} className="pk-cta-gift" /> IZABERI PAKETIĆ
            </span>
            <span className="relative flex h-10 w-10 items-center justify-center rounded-full bg-on-accent text-accent shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] transition-transform duration-300 group-hover:translate-x-1">
              <ArrowRight size={19} strokeWidth={2.2} className="pk-cta-arrow" />
            </span>
          </button>
          {CTA_SPARKLES.map((sp, i) => (
            <svg
              key={i}
              viewBox="-12 -12 24 24"
              width={sp.size}
              height={sp.size}
              className={`pk-cta-star pointer-events-none absolute ${sp.pos}`}
              style={{ "--delay": sp.d } as CSSProperties}
              aria-hidden="true"
            >
              <path d={SPARKLE} fill="#FFF4DA" />
            </svg>
          ))}
        </span>
      )}

      <p className="pk-in mt-3.5 inline-flex items-center gap-2 rounded-full border border-accent/20 bg-accent/[0.06] px-3.5 py-1 font-poppins text-[12px] text-foreground/65" style={{ "--in": "0.6s" } as CSSProperties}>
        {remaining != null && !soldOut && (
          <span className="relative flex h-2 w-2" aria-hidden="true">
            <span className="pk-live absolute inset-0 rounded-full bg-accent" />
            <span className="relative h-2 w-2 rounded-full bg-accent" />
          </span>
        )}
        <span>
          Samo {total} paketića
          {remaining != null && !soldOut && <> · <span className="font-semibold text-accent">još {remaining}</span></>}
        </span>
      </p>

      {mounted && <GiftFlow open={open} onClose={() => setOpen(false)} catalog={catalog} />}
    </div>
  );
}
