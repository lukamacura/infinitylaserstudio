import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { Gift } from "lucide-react";
import { PHONE_DISPLAY, PHONE_LINK } from "@/lib/email/layout";
import { REFERRAL_DISCOUNT_PCT } from "@/lib/referral";

const HAND = { fontFamily: "var(--font-hand), 'Segoe Script', cursive" } as const;

const phoneLink = (
  <a href={`tel:${PHONE_LINK}`} className="font-semibold text-accent underline underline-offset-2 whitespace-nowrap">
    {PHONE_DISPLAY}
  </a>
);

/**
 * Stranica koda drugarice (sql/app_v2.sql): "Ana ti poklanja −10%", kod, i
 * dugme koje otvara zakazivanje sa već upisanim kodom (?kod=, lib/referral.ts).
 * Popust proverava zakazivanje: samo prvi tretman nove klijentkinje.
 */
export default function ReferralView({ code, from, failed }: { code: string; from: string | null; failed: boolean }) {
  if (!from) {
    return (
      <Shell>
        <div className="text-center pt-6">
          <h1 className="text-3xl font-playfair font-bold">
            {failed ? "Stranica se nije učitala" : "Ovaj link ne radi"}
          </h1>
          <p className="mt-3 text-sm font-poppins text-foreground/65 leading-relaxed">
            {failed
              ? "Proverite internet i osvežite stranicu."
              : "Možda je pogrešno kopiran. Zamolite drugaricu da Vam pošalje kod ponovo, ili nas pozovite:"}{" "}
            {!failed && phoneLink}
          </p>
          <Link
            href="/"
            className="inline-flex items-center justify-center mt-8 h-12 px-6 rounded-2xl bg-foreground/5 text-sm font-semibold font-poppins"
          >
            Na početnu stranicu
          </Link>
        </div>
      </Shell>
    );
  }

  const shown = code.toUpperCase();

  return (
    <Shell>
      <Note>
        <p style={HAND} className="text-[1.6rem] leading-snug text-(--ink)/80">{from} Vam poklanja</p>
        <p style={HAND} className="mt-1 text-[3.4rem] leading-none font-bold text-(--pen)">−{REFERRAL_DISCOUNT_PCT}%</p>
        <p style={HAND} className="mt-3 text-[1.45rem] leading-snug text-(--ink)/80">
          na prvi tretman laserske epilacije u Infinity Laser Studiju.
        </p>
      </Note>

      <div className="mt-10 rounded-3xl border-2 border-dashed border-accent/60 bg-foreground/4 px-5 py-5 text-center">
        <p className="text-xs font-semibold tracking-widest text-foreground/45 font-poppins">VAŠ KOD</p>
        <p className="mt-1 text-3xl font-bold tracking-[0.18em] font-poppins select-all">{shown}</p>
      </div>

      <Link
        href={`/?book=1&kod=${encodeURIComponent(code)}`}
        className="mt-6 flex items-center justify-center gap-2 h-14 rounded-2xl bg-accent text-background text-base font-semibold font-poppins"
      >
        <Gift size={18} /> Zakaži sa popustom
      </Link>

      <p className="mt-6 text-sm font-poppins text-foreground/65 leading-relaxed text-center">
        Kod je već upisan kad zakažete preko ovog dugmeta. Važi za prvi tretman, za nove klijentkinje, i ne sabira se
        sa paketima i drugim popustima. Pitanja? {phoneLink}
      </p>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-dvh bg-background text-foreground">
      <div className="w-full max-w-md mx-auto px-5 pt-8 pb-[calc(3rem+env(safe-area-inset-bottom))]">
        <Link href="/" className="flex items-center justify-center gap-2.5 mb-10">
          <Image src="/brand/logo.webp" alt="" width={34} height={34} />
          <span className="text-[11px] font-bold font-poppins uppercase tracking-[0.22em] text-foreground/70">
            Infinity Laser Studio
          </span>
        </Link>
        {children}
      </div>
    </main>
  );
}

/** Roze beleška sa selotejpom, kao na sajtu (.notes-paper.notes-rose). */
function Note({ children }: { children: ReactNode }) {
  return (
    <div className="notes-paper notes-rose mx-1 px-7 pt-10 pb-8">
      <div className="notes-tape" />
      {children}
    </div>
  );
}
