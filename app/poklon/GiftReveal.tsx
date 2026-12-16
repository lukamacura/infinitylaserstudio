"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import GiftBox from "../paketici/GiftBox";
import { CONFETTI } from "../paketici/confetti";

/**
 * The first look at a gift box's voucher: the wrapped box and "Marko ti je
 * poklonio Infinity paketić", opened with one tap - then the voucher itself
 * with a burst of confetti. Wrapped on every visit until the box is first
 * used (`startOpen`); from then on the page opens straight to what is left.
 */
export default function GiftReveal({ fromLine, ribbon, startOpen, children }: {
  /** "Marko ti je poklonio" */
  fromLine: string;
  ribbon: "gold" | "blue";
  startOpen: boolean;
  children: ReactNode;
}) {
  const [unwrapped, setUnwrapped] = useState(false);
  const unwrap = () => setUnwrapped(true);

  if (!startOpen && !unwrapped) {
    return (
      <div className="mt-4 flex w-full max-w-sm flex-col items-center text-center">
        <button type="button" onClick={unwrap} aria-label="Otvori poklon" className="pk-unwrap cursor-pointer">
          <GiftBox uid="reveal" ribbon={ribbon} className="h-56 w-56" />
        </button>
        <p className="mt-2 font-playfair text-[1.7rem] leading-tight text-foreground">{fromLine}</p>
        <p className="metal-text pk-glow-text font-playfair text-[2.5rem] leading-[1.1]">Infinity paketić</p>
        <button
          type="button"
          onClick={unwrap}
          className="glow-halo metal relative mt-7 inline-flex h-13 items-center justify-center rounded-full px-10 font-poppins text-[15px] font-semibold tracking-widest cursor-pointer"
          style={{ "--glow": "var(--accent)" } as CSSProperties}
        >
          OTVORI POKLON
        </button>
      </div>
    );
  }

  return (
    <div className={`relative flex w-full max-w-sm flex-col items-center ${unwrapped ? "pk-reveal" : ""}`}>
      {unwrapped && CONFETTI.map((style, i) => <span key={i} className="pk-confetti" style={style} aria-hidden="true" />)}
      {children}
    </div>
  );
}
