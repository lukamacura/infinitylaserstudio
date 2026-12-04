import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { Caveat } from "next/font/google";
import { CalendarDays, Gift, Phone } from "lucide-react";
import "../../paketici/paketici.css";
import Garland from "../../paketici/Garland";
import Snow from "../../paketici/Snow";
import GiftReveal from "../GiftReveal";
import SaveGiftImage from "../SaveGiftImage";
import { loadGiftVoucher, type GiftVoucher } from "@/lib/server/paketici";
import { formatGiftCode, formatRsd, giftFromLine, normalizeGiftCode, treatmentsWord, voucherQrPath } from "@/lib/paketici";
import { getLocation, isLocationId } from "@/lib/locations";
import { giftBookingPath } from "@/lib/giftPromo";
import { PHONE_DISPLAY, PHONE_LINK } from "@/lib/email/layout";

/**
 * A gift box's voucher - where its QR leads (/poklon/<code>). The one who got
 * the box sees what is in it and what is left, and books from here: "Zakaži
 * termin" opens the booking form with the box attached (?poklon=, see
 * lib/giftPromo.ts). In the studio the same scan tells the staff.
 * The code is the key, so: no buyer's phone or address here, and a package
 * shows its treatments, not its price.
 */
export const metadata: Metadata = {
  title: "Infinity paketić",
  robots: { index: false, follow: false },
  // The address carries the code - it never goes out as a Referer.
  referrer: "no-referrer",
};

export const dynamic = "force-dynamic";

const caveat = Caveat({ subsets: ["latin", "latin-ext"], variable: "--font-caveat", display: "swap" });

export default async function VoucherPage({ params }: { params: Promise<{ code: string }> }) {
  const code = normalizeGiftCode((await params).code);
  const voucher = code ? await loadGiftVoucher(code) : null;

  return (
    <main className={`pk ${caveat.variable} relative flex min-h-svh flex-col items-center overflow-hidden px-5 pt-28 pb-12`}>
      <Snow />
      {/* Below the site's navbar */}
      <Garland className="top-[72px]!" />
      {voucher === "error" ? (
        <Notice title="Paketić se trenutno ne učitava" text="Pokušaj ponovo za par minuta." />
      ) : voucher === null ? (
        <Notice title="Ovaj kod ne postoji" text="Proveri da li je skeniran ceo kod ili nas pozovi." />
      ) : (
        <Voucher v={voucher} />
      )}
    </main>
  );
}

function Voucher({ v }: { v: GiftVoucher }) {
  const studio = getLocation("novi_sad");
  const isAmount = v.mode === "iznos";
  const what = isAmount ? formatRsd(v.total) : v.regions.join(" + ");
  const sub = isAmount
    ? "za laserske tretmane po tvom izboru"
    : `${v.sessions ?? ""} ${treatmentsWord(v.sessions ?? 0)} laserske epilacije`;
  const left = isAmount ? v.balance > 0 : v.sessionsLeft > 0;
  const anyLeft = left || v.bonusLeft;
  const leftLine = isAmount
    ? `Ostalo ${formatRsd(v.balance)} od ${formatRsd(v.total)}`
    : `Ostalo ${v.sessionsLeft} od ${v.sessions ?? 0} ${treatmentsWord(v.sessions ?? 0)}`;

  return (
    <GiftReveal
      code={v.code}
      fromLine={giftFromLine(v.fromName, v.fromFemale)}
      ribbon={v.version === "muska" ? "blue" : "gold"}
      // Already in use, or no longer valid: straight to the facts.
      startOpen={v.visits.length > 0 || v.cancelled}
    >
      {/* Who it is from - above the voucher, the first thing read once opened */}
      <p className="mt-2 text-center font-playfair text-[1.45rem] leading-tight text-foreground">
        {giftFromLine(v.fromName, v.fromFemale)} <span className="metal-text pk-glow-text">Infinity paketić</span>
      </p>

      {/* The voucher itself */}
      <div
        className="pk-card-paper glow-halo relative mt-4 rounded-3xl px-6 pt-6 pb-7 text-center"
        style={{ "--glow": "var(--accent)" } as CSSProperties}
      >
        <p className="font-poppins text-[10px] font-semibold uppercase tracking-[0.3em] text-[#9C7535]">
          ∞ Infinity paketić · br. {v.orderNo}
        </p>

        {v.cancelled && (
          <p className="mt-4 rounded-xl bg-red-900/10 px-3 py-2 font-poppins text-[13px] font-semibold text-red-800">
            Ovaj paketić je otkazan i ne važi.
          </p>
        )}

        <p className={`mt-4 font-playfair text-[2rem] leading-[1.1] ${v.cancelled ? "line-through opacity-50" : ""}`}>{what}</p>
        <p className="mt-1 font-poppins text-[14px] text-[#3B2A1A]/70">{sub}</p>

        {v.bonus && (
          <p className={`mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#9C7535]/12 px-3.5 py-1.5 font-poppins text-[13px] font-semibold text-[#7A5A26] ${v.bonusLeft || v.cancelled ? "" : "line-through opacity-60"}`}>
            <Gift size={14} /> + {v.bonus.toLowerCase()} gratis
          </p>
        )}

        {/* What is left - every visit booked with the box takes its share */}
        {!v.cancelled && (
          <p className="mt-3 font-poppins text-[13px] font-semibold text-[#3B2A1A]/75">
            {left ? leftLine : isAmount ? "Iznos je iskorišćen" : "Svi tretmani su zakazani"}
          </p>
        )}

        {v.dedication && (
          <p className="pk-hand mt-5 whitespace-pre-line break-words text-[22px] leading-[1.15]">„{v.dedication}“</p>
        )}
        {v.fromName && <p className="pk-hand mt-1 text-[22px] leading-none text-[#3B2A1A]/80">- {v.fromName}</p>}

        {/* Tear line, then the code */}
        <div className="-mx-6 mt-6 border-t-2 border-dashed border-[#9C7535]/30" aria-hidden="true" />
        {/* eslint-disable-next-line @next/next/no-img-element -- a small generated GIF, nothing for next/image to do */}
        <img
          src={voucherQrPath(v.code)}
          alt={`QR kod paketića ${formatGiftCode(v.code)}`}
          width={160}
          height={160}
          className="mx-auto mt-6 h-40 w-40 rounded-lg [image-rendering:pixelated]"
        />
        <p className="mt-2 font-mono text-[15px] font-semibold tracking-[0.2em]">{formatGiftCode(v.code)}</p>
        <p className="mt-1 font-poppins text-[12px] text-[#3B2A1A]/55">Pokaži ovaj kod u studiju</p>
      </div>

      {/* The same voucher as a picture - for the phone's photos, to keep or send */}
      {!v.cancelled && <SaveGiftImage code={v.code} className="mt-4 w-full" />}

      {!v.cancelled && v.visits.length > 0 && (
        <div className="mt-6 rounded-2xl border border-foreground/10 bg-foreground/[0.03] px-4 py-3">
          <p className="font-poppins text-[11px] font-semibold uppercase tracking-[0.2em] text-foreground/45">Termini sa paketićem</p>
          <ul className="mt-2 space-y-1 font-poppins text-[14px] text-foreground/80">
            {v.visits.map((t, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span>{visitDate(t.date)} u {t.time}</span>
                <span className="text-foreground/45">{isLocationId(t.location) ? getLocation(t.location).name : ""}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!v.cancelled && anyLeft && (
        <>
          <ol className="mt-6 space-y-2 font-poppins text-[14px] text-foreground/75">
            <li className="flex gap-3"><Step n={1} /> Klikni „Zakaži termin“ - paketić je već uračunat.</li>
            <li className="flex gap-3"><Step n={2} /> Izaberi dan i vreme.</li>
            <li className="flex gap-3"><Step n={3} /> U studiju pokaži ovaj kod - i to je to.</li>
          </ol>

          <div className="mt-6 grid gap-2.5">
            <Link
              href={giftBookingPath(v.code)}
              className="glow-halo metal relative inline-flex h-13 items-center justify-center gap-2 rounded-full font-poppins text-[15px] font-semibold tracking-wide"
              style={{ "--glow": "var(--accent)" } as CSSProperties}
            >
              <CalendarDays size={18} /> Zakaži termin
            </Link>
            <a
              href={`tel:${PHONE_LINK}`}
              className="inline-flex h-13 items-center justify-center gap-2 rounded-full border border-foreground/15 font-poppins text-[15px] text-foreground/85"
            >
              <Phone size={17} /> {PHONE_DISPLAY}
            </a>
          </div>
        </>
      )}

      <p className="mt-6 text-center font-poppins text-[12px] text-foreground/45">
        Infinity Laser Studio · {studio.address}, {studio.name}
      </p>
    </GiftReveal>
  );
}

const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "avg", "sep", "okt", "nov", "dec"];
const DAYS = ["ned", "pon", "uto", "sre", "čet", "pet", "sub"];

/** "2026-01-12" → "pon, 12. jan" - the same in every timezone. */
function visitDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DAYS[day]}, ${d}. ${MONTHS[m - 1]}`;
}

function Step({ n }: { n: number }) {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent font-semibold text-[12px] text-on-accent">
      {n}
    </span>
  );
}

function Notice({ title, text }: { title: string; text: string }) {
  return (
    <div className="mt-10 w-full max-w-sm text-center">
      <span className="glow-halo relative mx-auto flex h-14 w-14 items-center justify-center rounded-full metal" style={{ "--glow": "var(--accent)" } as CSSProperties}>
        <Gift size={22} />
      </span>
      <h1 className="mt-4 font-playfair text-[1.75rem] leading-tight text-foreground">{title}</h1>
      <p className="mt-2 font-poppins text-[14px] text-foreground/60">{text}</p>
      <a href={`tel:${PHONE_LINK}`} className="mt-5 inline-flex items-center gap-2 font-poppins text-[15px] text-accent">
        <Phone size={16} /> {PHONE_DISPLAY}
      </a>
    </div>
  );
}
