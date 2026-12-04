"use client";

import Image from "next/image";
import Script from "next/script";
import type { CSSProperties } from "react";
import { Play } from "lucide-react";
import { SPARKLE } from "./GiftBox";
import { VSL_ASPECT, VSL_WISTIA_ID } from "@/lib/paketici";

/** Gold sparkles twinkling at the frame's corners. */
const SPARKLES = [
  { pos: "-left-3 -top-3", size: 22, t: "2.4s", d: "0s" },
  { pos: "-right-2.5 -top-4", size: 16, t: "2.9s", d: "0.8s" },
  { pos: "-left-2 -bottom-3", size: 14, t: "3.2s", d: "1.5s" },
  { pos: "-right-3.5 -bottom-3.5", size: 24, t: "2.6s", d: "0.4s" },
];

/**
 * Branka's video. Full column width, but never taller than the screen leaves
 * it (`--vsl-h`, paketici.css), so the headline, the video and the button
 * are all in view at once. Wistia opens it as a popover (full screen on a
 * phone). Until the video exists (VSL_WISTIA_ID) the frame shows Branka with
 * "Video uskoro". A gold halo breathes around it (`glow-halo`, globals.css).
 */
export default function VslFrame() {
  return (
    <div
      className="pk-vsl glow-halo relative w-full rounded-[18px]"
      style={{ aspectRatio: `${VSL_ASPECT}`, maxWidth: `calc(var(--vsl-h) * ${VSL_ASPECT})`, "--glow": "var(--accent)" } as CSSProperties}
    >
      {SPARKLES.map((sp, i) => (
        <svg
          key={i}
          viewBox="-12 -12 24 24"
          width={sp.size}
          height={sp.size}
          className={`pk-twinkle pointer-events-none absolute z-10 ${sp.pos}`}
          style={{ "--t": sp.t, "--delay": sp.d, filter: "drop-shadow(0 0 6px rgba(241,220,174,0.9))" } as CSSProperties}
          aria-hidden="true"
        >
          <path d={SPARKLE} fill="#F6E3B4" />
        </svg>
      ))}
      <div className="absolute inset-0 overflow-hidden rounded-[18px] bg-[#1E1017] ring-1 ring-accent/45 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7)]">
        {VSL_WISTIA_ID ? (
          <>
            <style>{`
              wistia-player[media-id='${VSL_WISTIA_ID}']:not(:defined) {
                background: center / cover no-repeat url('https://fast.wistia.com/embed/medias/${VSL_WISTIA_ID}/swatch');
                display: block;
                width: 100%;
                height: 100%;
              }
            `}</style>
            {/* After the page has loaded: the player costs ~1.2s of main thread on a mid-range phone. */}
            <Script src="https://fast.wistia.com/player.js" strategy="lazyOnload" type="module" />
            <Script src={`https://fast.wistia.com/embed/${VSL_WISTIA_ID}.js`} strategy="lazyOnload" type="module" />
            {/* @ts-expect-error - wistia-player is a web component */}
            <wistia-player media-id={VSL_WISTIA_ID} wistia-popover="true" aspect={String(VSL_ASPECT)} style={{ width: "100%", height: "100%" }} />
          </>
        ) : (
          <>
            {/* Portrait photo in a wide frame: keep her face in the band that shows. */}
            <Image
              src="/team/branka.webp"
              alt="Branka iz Infinity Laser Studija"
              fill
              priority
              sizes="(max-width: 768px) 100vw, 768px"
              className="object-cover object-[50%_22%]"
            />
            <div className="absolute inset-0 bg-linear-to-t from-black/75 via-black/15 to-black/25" />
            <span className="absolute right-3 top-3 rounded-full bg-black/45 px-2.5 py-1 font-poppins text-[11px] font-semibold text-foreground/90 backdrop-blur-sm">
              Video uskoro
            </span>
            <span
              className="glow-halo absolute left-1/2 top-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full metal shadow-xl sm:h-16 sm:w-16"
              style={{ "--glow": "var(--accent)" } as CSSProperties}
              aria-hidden="true"
            >
              <Play size={24} className="ml-1" fill="currentColor" />
            </span>
            <span className="absolute inset-x-3 bottom-2.5 text-left sm:inset-x-4 sm:bottom-3.5">
              <span className="block font-playfair text-base leading-tight text-foreground sm:text-lg">Branka</span>
              <span className="block font-poppins text-[11px] text-foreground/70 sm:text-[12px]">Šta žene stvarno žele - i kada epilacija nije moguća</span>
            </span>
          </>
        )}
      </div>
    </div>
  );
}
