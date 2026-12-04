"use client";

import { useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import GiftBox from "../paketici/GiftBox";
import { CONFETTI } from "../paketici/confetti";

/**
 * The first look at a gift box's voucher: the wrapped box and "Marko ti je
 * poklonio Infinity paketić", opened with one tap - then the voucher itself
 * with a burst of confetti. Opened once, it stays open on that device
 * (localStorage); a box already in use (or seen in the studio) opens at once.
 */
const subscribe = (onChange: () => void) => {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
};

export default function GiftReveal({ code, fromLine, ribbon, startOpen, children }: {
  code: string;
  /** "Marko ti je poklonio" */
  fromLine: string;
  ribbon: "gold" | "blue";
  startOpen: boolean;
  children: ReactNode;
}) {
  const key = `pk-opened-${code}`;
  const openedBefore = useSyncExternalStore(
    subscribe,
    () => { try { return localStorage.getItem(key) === "1"; } catch { return false; } },
    () => false,
  );
  const [unwrapped, setUnwrapped] = useState(false);

  function unwrap() {
    setUnwrapped(true);
    try { localStorage.setItem(key, "1"); } catch { /* opens again next time */ }
  }

  if (!startOpen && !openedBefore && !unwrapped) {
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
