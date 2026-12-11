import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { Caveat } from "next/font/google";
import { CalendarDays, Check, Gift, Phone } from "lucide-react";
import "../../paketici/paketici.css";
import Garland from "../../paketici/Garland";
import Snow from "../../paketici/Snow";
import GiftReveal from "../GiftReveal";
import PasswordGate from "../../paketici/PasswordGate";
import { hasPaketiciAccess } from "@/lib/server/paketiciAccess";
import SaveGiftImage from "../SaveGiftImage";
import { loadGiftVoucher, type GiftVoucher } from "@/lib/server/paketici";
import { formatGiftCode, formatRsd, giftFromLine, normalizeGiftCode, treatmentsWord } from "@/lib/paketici";
import { getLocation, isLocationId } from "@/lib/locations";
import { giftBookingPath } from "@/lib/giftPromo";
import { PHONE_DISPLAY, PHONE_LINK } from "@/lib/email/layout";

/**
 * A gift box's voucher - where its QR leads (/poklon/<code>). The one who got
 * the box unwraps it, sees what is in it and books from here: "Zakaži" opens
 * the booking form with the box attached (?poklon=, see lib/giftPromo.ts).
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

export default async function VoucherPage({ params, searchParams }: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ greska?: string }>;
}) {
  const code = normalizeGiftCode((await params).code);

  // While paketići are being tested: the same password as /paketici, asked
  // right here, so the code stays in this address (no trackers, no Referer).
  if (!(await hasPaketiciAccess())) {
    const { greska } = await searchParams;
    return <PasswordGate wrong={greska === "1"} back={code ? `/poklon/${code}` : null} />;
  }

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

/**
 * What she sees depends on where the box is:
 *  - new: what is in it, who it is from, "Zakaži svoj prvi tretman"
 *  - in use: her next appointment first, then what is left and what is still free
 *  - all booked: her appointment, nothing to book
 *  - used up: a thank-you and a plain "Zakaži novi termin"
 * What is left only shows once something was used - before, it is just the box.
 */
function Voucher({ v }: { v: GiftVoucher }) {
  if (v.cancelled) return <Notice title="Ovaj paketić više ne važi" text="Za sva pitanja tu smo na telefonu." />;

  const forHer = v.version === "zenska";
  const isAmount = v.mode === "iznos";
  const fromLine = giftFromLine(v.fromName, v.fromFemale);
  const what = isAmount ? formatRsd(v.total) : v.regions.join(" + ");
  const sub = isAmount
    ? "za laserske tretmane po tvom izboru"
    : `${v.sessions ?? 0} ${treatmentsWord(v.sessions ?? 0)} laserske epilacije`;

  const upcoming = v.visits.filter((t) => t.upcoming);
  const started = v.visits.length > 0;
  const mainLeft = isAmount ? v.balance > 0 : v.sessionsLeft > 0;
  const anyLeft = mainLeft || v.bonusLeft;
  const bonusName = v.bonus?.toLowerCase() ?? "";
  const bonusVisit = v.visits.find((t) => t.bonus);

  return (
    <GiftReveal
      code={v.code}
      fromLine={fromLine}
      ribbon={forHer ? "gold" : "blue"}
      // In use: straight to the facts - the unwrapping was the first time.
      startOpen={started}
    >
      <h1 className="mt-2 text-center font-playfair text-[1.6rem] leading-tight text-foreground">
        {fromLine} <span className="metal-text pk-glow-text">Infinity paketić</span>
      </h1>

      {/* Her next appointment - the first thing she needs once one is booked */}
      {upcoming.length > 0 && (
        <div className="mt-5 flex w-full items-center gap-3 rounded-2xl border border-accent/35 bg-accent/10 px-4 py-3 font-poppins">
          <CalendarDays size={22} className="shrink-0 text-accent" />
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-accent">
              {upcoming.length > 1 ? "Tvoji termini" : "Tvoj termin"}
            </p>
            {upcoming.map((t, i) => (
              <p key={i} className="text-[15px] font-semibold text-foreground">
                {visitDate(t.date)} u {t.time}
                {isLocationId(t.location) && <span className="font-normal text-foreground/55"> · {getLocation(t.location).name}</span>}
              </p>
            ))}
          </div>
        </div>
      )}

      {/* The voucher: what she got */}
      <div
        className="pk-card-paper glow-halo relative mt-5 w-full rounded-3xl px-6 pt-6 pb-7 text-center"
        style={{ "--glow": "var(--accent)" } as CSSProperties}
      >
        <p className="font-poppins text-[10px] font-semibold uppercase tracking-[0.3em] text-[#9C7535]">Šta dobijaš</p>
        <p className="mt-3 font-playfair text-[2rem] leading-[1.1]">{what}</p>
        <p className="mt-1 font-poppins text-[14px] text-[#3B2A1A]/70">{sub}</p>

        {v.bonus && (v.bonusLeft ? (
          <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#9C7535]/15 px-3.5 py-1.5 font-poppins text-[13px] font-semibold text-[#7A5A26]">
            <Gift size={14} /> + {bonusName} gratis
          </p>
        ) : (
          <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#3B2A1A]/[0.06] px-3.5 py-1.5 font-poppins text-[13px] text-[#3B2A1A]/55">
            <Check size={14} /> {bonusName} gratis · {bonusVisit?.upcoming ? "zakazano" : "iskorišćeno"}
          </p>
        ))}

        {/* What is left - only once something was used */}
        {started && <Left v={v} />}

        {v.dedication && (
          <p className="pk-hand mt-6 whitespace-pre-line break-words text-[22px] leading-[1.15]">„{v.dedication}“</p>
        )}
        {v.fromName && <p className={`pk-hand text-[22px] leading-none text-[#3B2A1A]/80 ${v.dedication ? "mt-1" : "mt-6"}`}>- {v.fromName}</p>}
      </div>

      {/* What to do now */}
      {anyLeft ? (
        <>
          <Link
            href={giftBookingPath(v.code)}
            className="glow-halo metal relative mt-6 inline-flex h-14 w-full items-center justify-center gap-2 rounded-full font-poppins text-[16px] font-semibold tracking-wide"
            style={{ "--glow": "var(--accent)" } as CSSProperties}
          >
            <CalendarDays size={19} />
            {mainLeft ? (started ? "Zakaži sledeći tretman" : "Zakaži svoj prvi tretman") : `Zakaži gratis ${bonusName}`}
          </Link>
          <p className="mt-2 text-center font-poppins text-[13px] text-foreground/60">
            {!mainLeft ? "Gratis - u studiju ne plaćaš ništa."
              : isAmount ? "Cena tretmana se skida sa paketića."
              : "Tretman je već plaćen - izaberi samo dan i vreme."}
          </p>
        </>
      ) : upcoming.length > 0 ? (
        <p className="mt-6 text-center font-poppins text-[14px] text-foreground/70">Sve iz paketića je zakazano - vidimo se!</p>
      ) : (
        <>
          <p className="mt-6 text-center font-poppins text-[14px] text-foreground/70">
            Paketić je iskorišćen. Hvala ti što si {forHer ? "bila" : "bio"} kod nas!
          </p>
          <Link
            href="/"
            className="mt-4 inline-flex h-13 w-full items-center justify-center gap-2 rounded-full border border-foreground/15 font-poppins text-[15px] text-foreground/85"
          >
            <CalendarDays size={18} /> Zakaži novi termin
          </Link>
        </>
      )}

      {/* Quieter: the picture to keep, and booking by phone */}
      {anyLeft && <SaveGiftImage code={v.code} quiet className="mt-5" />}
      <p className="mt-5 text-center font-poppins text-[13px] leading-relaxed text-foreground/50">
        {anyLeft ? "Radije telefonom? Pozovi " : "Pitanja? "}
        <a href={`tel:${PHONE_LINK}`} className="inline-flex items-center gap-1 font-semibold text-foreground/75 underline underline-offset-2">
          <Phone size={13} /> {PHONE_DISPLAY}
        </a>
        {anyLeft && (
          <>
            <br />
            i reci kod <span data-clarity-mask="true" className="font-mono font-semibold tracking-[0.12em] text-foreground/75">{formatGiftCode(v.code)}</span>
          </>
        )}
      </p>
    </GiftReveal>
  );
}

/** What is left of the box: treatments as dots (done / booked / free), or the amount as a bar. */
function Left({ v }: { v: GiftVoucher }) {
  const box = "-mx-6 mt-5 border-t border-dashed border-[#9C7535]/30 px-6 pt-4";
  const label = <p className="font-poppins text-[10px] font-semibold uppercase tracking-[0.3em] text-[#9C7535]">Ostalo ti je</p>;

  if (v.mode === "iznos") {
    const share = v.total > 0 ? Math.max(0, Math.min(1, v.balance / v.total)) : 0;
    return (
      <div className={box}>
        {v.balance > 0 ? (
          <>
            {label}
            <p className="mt-1 font-poppins text-[17px] font-semibold text-[#2A1D12]">
              {formatRsd(v.balance)} <span className="font-normal text-[#3B2A1A]/55">od {formatRsd(v.total)}</span>
            </p>
            <div className="mx-auto mt-2 h-2 w-full max-w-[16rem] overflow-hidden rounded-full bg-[#3B2A1A]/10">
              <div className="h-full rounded-full bg-[#9C7535]" style={{ width: `${Math.round(share * 100)}%` }} />
            </div>
          </>
        ) : (
          <p className="font-poppins text-[14px] font-semibold text-[#3B2A1A]/70">Iznos je iskorišćen</p>
        )}
      </div>
    );
  }

  const total = v.sessions ?? 0;
  const done = v.visits.filter((t) => t.session && !t.upcoming).length;
  const booked = v.visits.filter((t) => t.session && t.upcoming).length;
  const counts = [
    done > 0 ? `${done} ${plural(done, "urađen", "urađena", "urađenih")}` : null,
    booked > 0 ? `${booked} ${plural(booked, "zakazan", "zakazana", "zakazanih")}` : null,
  ].filter(Boolean).join(" · ");
  return (
    <div className={box}>
      {v.sessionsLeft > 0 ? (
        <>
          {label}
          <p className="mt-1 font-poppins text-[17px] font-semibold text-[#2A1D12]">
            {v.sessionsLeft} <span className="font-normal text-[#3B2A1A]/55">od {total} {treatmentsWord(total)}</span>
          </p>
        </>
      ) : (
        <p className="font-poppins text-[14px] font-semibold text-[#3B2A1A]/70">
          {booked > 0 ? "Svi tretmani su zakazani" : "Svi tretmani su iskorišćeni"}
        </p>
      )}
      <div className="mt-2 flex justify-center gap-1.5" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <span
            key={i}
            className={`h-3 w-3 rounded-full ${
              i < done ? "bg-[#9C7535]" : i < done + booked ? "border-2 border-[#9C7535]" : "bg-[#3B2A1A]/12"
            }`}
          />
        ))}
      </div>
      {counts && <p className="mt-1.5 font-poppins text-[12px] text-[#3B2A1A]/55">{counts}</p>}
    </div>
  );
}

/** 1 urađen · 2 urađena · 5 urađenih */
function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10, h = n % 100;
  if (d === 1 && h !== 11) return one;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return few;
  return many;
}

const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "avg", "sep", "okt", "nov", "dec"];
const DAYS = ["ned", "pon", "uto", "sre", "čet", "pet", "sub"];

/** "2026-01-12" → "pon, 12. jan" - the same in every timezone. */
function visitDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DAYS[day]}, ${d}. ${MONTHS[m - 1]}`;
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
