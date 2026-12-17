"use client";

import type { CSSProperties } from "react";
import { ArrowRight, Gift, Phone } from "lucide-react";
import { useStock, type Stock } from "./stock";
import { SPARKLE } from "./GiftBox";
import { openOrder } from "./order";

/** Sparkles that pop at the button's corners as the light sweeps past (`.pk-cta-star`). */
const CTA_SPARKLES = [
  { pos: "-left-1.5 -bottom-2", size: 15, d: "-0.62s" },
  { pos: "-right-1 -top-2.5", size: 20, d: "0s" },
];

/**
 * The landing's button and the box count under it; the button opens the
 * order sheet (OrderSheet). It shines on one beat (`.pk-cta`, paketici.css,
 * every 2.6 s): a light sweeps across it, the gold glow under it flares, a
 * ring spreads out, the gift icon wiggles and two sparkles pop at its corners.
 * `enter`: the first screen's rise-in (`.pk-in`); off further down the page,
 * where the section comes in as it is scrolled to.
 */
export default function LandingCta({ initialStock, enter = true, className = "" }: {
  initialStock: Stock; enter?: boolean; className?: string;
}) {
  const { total, remaining } = useStock(initialStock);
  const soldOut = remaining === 0;
  const rise = (s: number) => (enter ? { className: "pk-in", style: { "--in": `${s}s` } as CSSProperties } : { className: "", style: undefined });

  return (
    <div className={`flex w-full flex-col items-center ${className}`}>
      {soldOut ? (
        <a
          href="tel:+381653738991"
          style={rise(0.5).style}
          className={`${rise(0.5).className} metal inline-flex h-14 w-full max-w-sm items-center justify-center gap-2 rounded-full font-poppins text-[15px] font-bold tracking-[0.04em]`}
        >
          <Phone size={18} /> Rasprodato - pozovi za voucher
        </a>
      ) : (
        <span className={`pk-cta ${rise(0.5).className} relative inline-flex w-full max-w-sm rounded-full`} style={rise(0.5).style}>
          <span className="pk-cta-aura" aria-hidden="true" />
          <span className="pk-cta-ring" aria-hidden="true" />
          <button
            type="button"
            onClick={openOrder}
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

      <p className={`${rise(0.6).className} mt-3.5 inline-flex items-center gap-2 rounded-full border border-accent/20 bg-accent/[0.06] px-3.5 py-1 font-poppins text-[12px] text-foreground/65`} style={rise(0.6).style}>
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

    </div>
  );
}
