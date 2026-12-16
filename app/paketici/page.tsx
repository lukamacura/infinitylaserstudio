import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Image from "next/image";
import Link from "next/link";
import { Caveat } from "next/font/google";
import { Snowflake } from "lucide-react";
import "./paketici.css";
import Snow from "./Snow";
import Garland from "./Garland";
import Ornaments from "./Ornaments";
import VslFrame from "./VslFrame";
import LandingCta from "./LandingCta";
import PasswordGate from "./PasswordGate";
import Lights from "./Lights";
import { SPARKLE } from "./GiftBox";
import { loadGiftCatalog, loadGiftStock } from "@/lib/server/paketici";
import { hasPaketiciAccess } from "@/lib/server/paketiciAccess";
import { GIFT_LIMIT, VSL_MINUTES } from "@/lib/paketici";
import { OG_BASE } from "@/lib/seo";

// While the page sits behind a password (lib/server/paketiciAccess.ts) it reads
// a cookie, so it renders on every request - no ISR until the password goes.

// Handwriting for the dedication card inside the order steps - not preloaded
// against the first screen.
const caveat = Caveat({
  subsets: ["latin", "latin-ext"],
  variable: "--font-caveat",
  display: "swap",
  preload: false,
});

const TITLE = "Infinity paketić - novogodišnji poklon";
const DESCRIPTION =
  "Premium novogodišnja kutija sa voucherom za lasersku epilaciju, slatkišima i posvetom. Dostava u Novom Sadu, poštom ili lično preuzimanje u studiju. Samo 50 paketića.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "https://www.infinitylaserstudio.com/paketici" },
  // Behind a password for now - drop this together with the password.
  robots: { index: false, follow: false },
  openGraph: {
    ...OG_BASE,
    title: `${TITLE} | Infinity Laser Studio`,
    description: DESCRIPTION,
    url: "https://www.infinitylaserstudio.com/paketici",
  },
};

/** Days left to New Year in December (Belgrade time) - "29 dana"; null otherwise. */
function newYearCountdown(now = new Date()): string | null {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(now)
    .split("-")
    .map(Number);
  const [y, m, d] = parts;
  if (m !== 12) return null;
  const days = Math.round((Date.UTC(y + 1, 0, 1) - Date.UTC(y, m - 1, d)) / 86_400_000);
  const word = days % 10 === 1 && days % 100 !== 11 ? "dan" : "dana";
  return `${days} ${word}`;
}

/** Entrance delay for one piece of the first screen (`.pk-in*`, paketici.css). */
const enter = (s: number) => ({ "--in": `${s}s` }) as CSSProperties;

/**
 * One screen: headline, Branka's video (16:9), one button. The button opens
 * the order as steps (GiftFlow). The video is as wide as the column but never
 * taller than the screen leaves it, so everything is in view without scrolling.
 * Built for phones first: the headline breaks into a plain line and a big gold
 * line, and the pieces rise in one after another on load.
 */
export default async function PaketiciPage({ searchParams }: { searchParams: Promise<{ greska?: string }> }) {
  if (!(await hasPaketiciAccess())) {
    const { greska } = await searchParams;
    return <PasswordGate wrong={greska === "1"} />;
  }

  const [catalog, stock] = await Promise.all([loadGiftCatalog(), loadGiftStock()]);
  // A failed price read must not be cached as an empty shop - throwing keeps
  // the last good version of the page online (same as /cenovnik).
  if (!catalog || catalog.zenska.length === 0) throw new Error("paketici: prices could not be loaded");
  const initialStock = { total: stock?.total ?? GIFT_LIMIT, remaining: stock?.remaining ?? null };
  // Computed per request - fine while the password keeps this page dynamic;
  // give the page a daily revalidate once it is cached.
  const countdown = newYearCountdown();

  return (
    <main className={`pk ${caveat.variable} relative`}>
      <Snow />

      <section className="pk-screen relative flex flex-col overflow-hidden px-4 pt-[calc(env(safe-area-inset-top)+2.6rem)] pb-[max(1rem,env(safe-area-inset-bottom))] min-[380px]:px-5">
        <div className="pk-spot" aria-hidden="true" />
        <Lights />
        <Garland />
        <Ornaments />

        {/* Logo + the occasion */}
        <header className="pk-in relative mx-auto flex w-full max-w-6xl shrink-0 items-center justify-between" style={enter(0)}>
          <Link href="/" aria-label="Infinity Laser Studio" className="flex items-center gap-2">
            <Image src="/brand/logo.webp" alt="" width={32} height={32} className="h-8 w-auto" priority />
            <span className="font-playfair text-[15px] tracking-[0.18em] text-accent">INFINITY</span>
          </Link>
          <span className="pk-glow inline-flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-3 py-1 font-poppins text-[11px] font-semibold text-accent">
            <Snowflake size={12} className="pk-spin" />
            {countdown
              ? <span><span className="hidden min-[400px]:inline">Još </span>{countdown} do Nove godine</span>
              : "Srećna Nova godina"}
          </span>
        </header>

        {/* One centred column on every screen - headline, the wide video,
            the button - spread over the height that is left. */}
        <div className="relative mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center gap-5 py-4 text-center [@media(min-height:780px)]:gap-7 lg:gap-7">
          <div>
            {/* Names the offer on phones with room for it; short screens keep the height for the video. */}
            <p
              className="pk-in mb-2.5 inline-flex items-center gap-2 font-poppins text-[10.5px] font-semibold tracking-[0.28em] text-accent/80 [@media(max-height:700px)]:hidden lg:mb-3 lg:text-[12px]"
              style={enter(0.05)}
            >
              <span className="h-px w-6 bg-gradient-to-r from-transparent to-accent/70" />
              NOVOGODIŠNJI POKLON
              <span className="h-px w-6 bg-gradient-to-l from-transparent to-accent/70" />
            </p>
            <h1 className="font-playfair leading-[1.05] text-foreground">
              <span className="pk-in block text-[1.9rem] min-[380px]:text-[2.05rem] sm:text-[2.6rem] lg:inline lg:text-[3.4rem]" style={enter(0.1)}>
                Ne znaš šta da{" "}
              </span>
              <span className="pk-in-pop relative inline-block" style={enter(0.22)}>
                <span className="metal-text pk-shine-text pk-glow-text inline-block pb-1 text-[2.55rem] leading-[1.05] min-[380px]:text-[2.75rem] sm:text-[3.2rem] lg:pb-0 lg:text-[3.4rem]">
                  joj kupiš?
                </span>
                <svg viewBox="-12 -12 24 24" width={18} height={18} className="pk-twinkle pointer-events-none absolute -right-4 -top-1" style={{ "--t": "2.6s", "--delay": "0.3s" } as CSSProperties} aria-hidden="true">
                  <path d={SPARKLE} fill="#F6E3B4" />
                </svg>
                <svg viewBox="-12 -12 24 24" width={11} height={11} className="pk-twinkle pointer-events-none absolute -left-3.5 bottom-2 lg:hidden" style={{ "--t": "3.1s", "--delay": "1.4s" } as CSSProperties} aria-hidden="true">
                  <path d={SPARKLE} fill="#F6E3B4" />
                </svg>
              </span>
            </h1>
            <p
              className="pk-in mx-auto mt-2 max-w-[20rem] text-balance font-poppins text-[14.5px] leading-snug text-foreground/70 sm:max-w-lg sm:text-base lg:mt-3 lg:text-lg"
              style={enter(0.34)}
            >
              Za {VSL_MINUTES} minuta ćeš znati da li je ovo pravi poklon za nju.
            </p>
          </div>
          <VslFrame />
          <LandingCta catalog={catalog} initialStock={initialStock} />
        </div>
      </section>
    </main>
  );
}
