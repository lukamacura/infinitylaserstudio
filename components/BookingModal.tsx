"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import type { CSSProperties, ReactNode } from "react";
import Image from "next/image";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  X, ArrowLeft, Loader2, AlertCircle, Info, MapPin, ChevronRight, CalendarCheck,
  Clock, Wallet, RotateCcw, CalendarClock, Gift, Check,
} from "lucide-react";
import {
  supabase, calcBookingDuration, calcTotalDuration, getAvailableSlots,
  minutesToTime, timeToMinutes,
} from "@/lib/supabase";
import {
  fetchAvailability, laserDays, buildCandidateDates,
  PUBLIC_HORIZON_DAYS, EMPTY_AVAILABILITY, type AvailabilityData,
} from "@/lib/availability";
import type { Service } from "@/lib/database.types";
import {
  eligibleBundleSizes, computeBundle, parseBundlePromo,
  bundlePurchaseCode, bundleRedeemCode, type BundleResult,
} from "@/lib/bundles";
import {
  STUDENT_PROMO_CODE, isStudentPromoCode, LINK_PROMO_CODE, LINK_DISCOUNT_PCT,
  isLinkPromoCode, linkSinglePrice, linkBundleTotal, referralPrice,
  GIFT_PROMO_CODE, isGiftPromoCode, isGiftService,
  LOCAL_OFFER_STUDIO, LOCAL_OFFER_GENDER, isLocalOfferCode, isIlsPromoCode,
} from "@/lib/pricing";
import { readLinkPromo } from "@/lib/linkPromo";
import {
  looksLikeReferralCode, readReferralParam, referralRejectMessage, REFERRAL_DISCOUNT_PCT, type ReferralCheck,
} from "@/lib/referral";
import { isAdminPath } from "@/lib/adminRoutes";
import {
  forgetGiftCode, giftHasLeft, giftPromoCode, readGiftCode, readGiftVoucherState, type GiftVoucherLookup,
} from "@/lib/giftPromo";
import { fetchPriceRows, PriceBook } from "@/lib/prices";
import { trackFunnel, type FunnelStage, type FunnelSource } from "@/lib/funnel";
import { trackGoogleAdsBooking } from "@/lib/googleAds";
import { trackGa4 } from "@/lib/ga4";
import { readAttribution } from "@/lib/attribution";
import { JOURNEY_STEPS } from "@/lib/journey";
import { fetchPublicStaffDays, staffPhoto } from "@/lib/staff";
import {
  LOCATIONS, DEFAULT_LOCATION, getLocation, fullAddress, type LocationId,
} from "@/lib/locations";
import {
  type Gender, type DayOption,
  getIcon, getRegionArt, preloadRegionArt, RegionThumb, CARD_IN_MS, THUMB_SIZES, HERO_THUMB_SIZES,
  SR_DAYS_FULL, SR_MONTHS, SR_MONTHS_SHORT, monIdx, toDateStr, formatDateFull, formatPrice, EMAIL_REGEX,
  lockBodyScroll, unlockBodyScroll,
  isComboService, isFullBody, isAllowedWithFullBody, isFullFace, isCoveredByFullFace, applyComboRules,
  ACCENTS, GENDER_OPTIONS, COL_W, cascade, Skeleton, PREPARATION_STEPS, StaffAvatars, freeSlotsLabel,
} from "@/components/booking/shared";
import BookingSuccess from "@/components/booking/BookingSuccess";
import { WaitDays, WaitTime } from "@/components/booking/WaitlistStep";
import { WAIT_PRESETS, daysLabel, windowLabel, type WaitWindow } from "@/lib/waitlist";

/** The waitlist's screens: days → time → contact (components/booking/WaitlistStep.tsx). */
const WAIT_STEPS = ["waitDays", "waitTime", "waitForm"] as const;

interface BookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  preselectedNames?: string[];
  /** Pre-select a bundle size when the modal opens (used by landing-page examples). */
  preselectedBundle?: number;
  /** Skip the gender step and open straight into this gender's treatment list. */
  preselectedGender?: "zene" | "muskarci";
  /** Skip the studio step and open with this studio chosen. */
  preselectedStudio?: LocationId;
  /** What opened the modal, recorded with the funnel's first stage (/fnl). */
  source?: FunnelSource;
  /** A gift box's code from ?poklon= (lib/giftPromo.ts) - the visit is paid by the box. */
  preselectedGiftCode?: string;
}

type Step =
  | "location" | 1 | 2 | "plan" | 3 | 4 | 5 | "success" | "preparation"
  | (typeof WAIT_STEPS)[number] | "waitlisted";
type BookingMode = "single" | "bundle";

/** "Utorak, 7. okt" */
function formatDateShort(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  return `${SR_DAYS_FULL[monIdx(d)]}, ${d.getDate()}. ${SR_MONTHS_SHORT[d.getMonth()]}`;
}

/**
 * Candidate days within the rolling public horizon where the booking duration fits
 * the effective business windows (ignores existing reservations - use after a
 * reservations query to hide fully booked days).
 */
function buildDayOptions(totalDuration: number, availability: AvailabilityData): DayOption[] {
  if (totalDuration <= 0) return [];

  const now = new Date();
  const todayStr = toDateStr(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const minStartToday = nowMinutes + 120; // 2-hour notice

  const days: DayOption[] = [];

  for (const dateStr of buildCandidateDates(PUBLIC_HORIZON_DAYS, availability, now)) {
    // Each laser within its own hours (sql/lasers_phase1.sql).
    const lasers = laserDays(dateStr, availability);
    if (lasers.length === 0) continue;

    const isToday = dateStr === todayStr;
    const minStart = isToday ? minStartToday : undefined;
    if (getAvailableSlots([], totalDuration, minStart, lasers).length === 0) {
      continue;
    }

    const d = new Date(`${dateStr}T00:00:00`);
    const idx = monIdx(d);

    days.push({
      date: dateStr,
      label: SR_DAYS_FULL[idx],
      shortDate: `${d.getDate()}. ${SR_MONTHS_SHORT[d.getMonth()]}`,
      isToday,
    });
  }

  return days;
}

/** Every calendar day of the public booking window, today first. */
function windowDates(): string[] {
  const out: string[] = [];
  const d = new Date();
  for (let i = 0; i < PUBLIC_HORIZON_DAYS; i++) {
    out.push(toDateStr(d));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/* `ils-` promo codes (−10%) are deliberately NOT honoured here. They are an
   admin-only discount, applied from the admin panel when creating/editing a
   reservation - see AdminReservationModal. The public form accepts bundle
   codes only. */

/** A reachable phone number has at least 8 digits (e.g. 065 373 8991, +381…). */
function isValidPhone(phone: string): boolean {
  return phone.replace(/\D/g, "").length >= 8;
}

/**
 * crypto.randomUUID is missing on older iOS Safari (<15.4) - a throw there
 * would block the whole booking flow, so fall back to a v4 built by hand.
 */
function safeUUID(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch { /* fall through */ }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/**
 * Runs `fn` once the next frame is on screen. The Pixel does real main-thread
 * work inside `fbq()`, and a tap must paint its new step before paying for it.
 */
function afterPaint(fn: () => void) {
  requestAnimationFrame(() => setTimeout(fn, 0));
}

/** Meta Pixel + CAPI + Clarity. Tracking must never be able to break the booking flow. */
function trackEvent(eventName: string, extra: Record<string, unknown> = {}, pixelParams: Record<string, unknown> = {}) {
  afterPaint(() => {
    try {
      // The staff use this form too (/cekanje) - never as a visit from an ad.
      if (isAdminPath(window.location.pathname)) return;
      const eventId = safeUUID();
      const w = window as Window & { fbq?: (...args: unknown[]) => void; clarity?: (...args: unknown[]) => void };
      w.fbq?.("track", eventName, pixelParams, { eventID: eventId });
      // Clarity custom event - lets recordings be filtered by funnel step. No-op until Clarity loads.
      w.clarity?.("event", eventName);
      fetch("/api/meta-capi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        body: JSON.stringify({
          event_name: eventName,
          event_id: eventId,
          event_source_url: window.location.href,
          ...extra,
        }),
      }).catch(() => {});
    } catch { /* ignore */ }
  });
}

/** A booking in the way; `laser` decides whether another laser is still free then (sql/lasers_phase1.sql). */
type SlotRow = { start_time: string; end_time: string; status: string; laser?: number | null };

// ── Services cache ────────────────────────────────────────────────────────────
// The treatment list barely changes and every price is re-checked by the
// database on booking, so a per-gender copy is kept for the page session:
// reopening the modal, or going back and picking the same gender again, shows
// the list instantly instead of a spinner. Prices differ per studio, so the
// cache keeps the bare treatments plus every studio's prices, and the chosen
// studio's prices are applied on the way out.
const SERVICES_TTL_MS = 5 * 60 * 1000;
const servicesCache = new Map<Gender, { at: number; data: Service[] }>();
let priceBook: PriceBook | null = null;
let servicesRequest: Promise<void> | null = null;
/** Service id → popularity rank (1 = most booked), from the last 90 days. */
let popularRanks = new Map<string, number>();

/** How many most-picked regions are lifted to the top of the list. */
const POPULAR_SHOWN = 3;

function freshServices(gender: Gender, location: LocationId): Service[] | null {
  const cached = servicesCache.get(gender);
  if (!cached || !priceBook || Date.now() - cached.at >= SERVICES_TTL_MS) return null;
  return priceBook.apply(cached.data, location);
}

/**
 * Both genders in one request, shared by every caller while it is in flight.
 * Started the moment the modal opens, so the list is usually already there
 * when a gender is picked. Never rejects - a failure just leaves the cache cold.
 */
function loadAllServices(): Promise<void> {
  if (servicesRequest) return servicesRequest;
  const request: Promise<void> = Promise.all([
    supabase.from("services").select("*").eq("active", true).order("sort_order"),
    fetchPriceRows(),
    // Only reorders the list - a failure (or the SQL not applied yet) keeps the usual order.
    Promise.resolve(supabase.rpc("public_popular_services")).then(({ data }) => data ?? [], () => []),
  ]).then(
    ([{ data, error }, prices, popular]) => {
      if (error || !data || !prices) return;
      popularRanks = new Map(popular.map((p) => [p.service_id, p.rank]));
      priceBook = new PriceBook(prices);
      const at = Date.now();
      for (const g of ["zene", "muskarci"] as const) {
        const list = data.filter((s) => s.gender === g);
        if (list.length > 0) servicesCache.set(g, { at, data: list });
      }
    },
    () => {},
  ).then(() => { servicesRequest = null; });
  servicesRequest = request;
  return request;
}

// ── Busy-slots cache ──────────────────────────────────────────────────────────
// One request covers the whole public horizon of one studio. It starts on the plan step, so
// the date step has its answer on arrival, and the time step paints from the
// same rows while it re-checks the chosen day. Short-lived on purpose: it only
// decides what is *offered* - the database re-checks the slot on booking.
const BUSY_TTL_MS = 30 * 1000;
type BusyByDate = Map<string, SlotRow[]>;
let busyRequest: { at: number; location: LocationId; promise: Promise<BusyByDate | null> } | null = null;
let busySnapshot: { at: number; location: LocationId; byDate: BusyByDate } | null = null;

/** Resolves to null when the reservations could not be loaded. */
function loadBusyHorizon(location: LocationId): Promise<BusyByDate | null> {
  if (busyRequest && busyRequest.location === location && Date.now() - busyRequest.at < BUSY_TTL_MS) {
    return busyRequest.promise;
  }
  const from = new Date();
  const to = new Date(from);
  to.setDate(to.getDate() + PUBLIC_HORIZON_DAYS - 1);
  const at = Date.now();
  const promise: Promise<BusyByDate | null> = Promise.resolve(
    supabase.rpc("public_busy_slots", { p_from: toDateStr(from), p_to: toDateStr(to), p_location: location }),
  ).then(
    ({ data, error }) => {
      if (error) return null;
      const byDate: BusyByDate = new Map();
      for (const row of data ?? []) {
        const list = byDate.get(row.date) ?? [];
        list.push({ start_time: row.start_time, end_time: row.end_time, status: row.status, laser: row.laser });
        byDate.set(row.date, list);
      }
      busySnapshot = { at, location, byDate };
      return byDate;
    },
    () => null,
  ).then((result) => {
    // A failed load must not be served again from the cache.
    if (!result && busyRequest?.promise === promise) busyRequest = null;
    return result;
  });
  busyRequest = { at, location, promise };
  return promise;
}

/** Reservations for one day from the last horizon load, or null when stale. */
function busySeed(location: LocationId, date: string): SlotRow[] | null {
  if (!busySnapshot || busySnapshot.location !== location) return null;
  if (Date.now() - busySnapshot.at >= BUSY_TTL_MS) return null;
  return busySnapshot.byDate.get(date) ?? [];
}

function invalidateBusy() {
  busyRequest = null;
  busySnapshot = null;
}

/** A day still has a free time for this duration (2-hour notice today). */
function dayHasFreeSlot(date: string, busy: SlotRow[], duration: number, availability: AvailabilityData): boolean {
  const lasers = laserDays(date, availability);
  if (lasers.length === 0) return false;
  const now = new Date();
  const minStart = date === toDateStr(now) ? now.getHours() * 60 + now.getMinutes() + 120 : undefined;
  return getAvailableSlots(busy, duration, minStart, lasers).length > 0;
}

/** Per-gender social proof - shown on the services step and the date step. */
const SOCIAL_PROOF: Record<Gender, { mark: string; line: string }> = {
  zene: { mark: "♥", line: "Preko 2000 žena se uspešno rešilo dlačica" },
  muskarci: { mark: "◆", line: "Preko 2000 ljudi se uspešno rešilo dlačica" },
};

/** Location cards glow in the colour of their photo: Novi Sad's sunset
    coral, Sombor's terracotta-gold roofs. */
const STUDIO_GLOW: Record<LocationId, string> = {
  novi_sad: "#E8876A",
  sombor: "#D9A35E",
};

/** One client's words on the paket step, for the gender just picked:
    men hear "it is for men too", women hear "it does not hurt". */
const TESTIMONIALS: Record<Gender, { name: string; role: string; photo: string; quote: ReactNode }> = {
  muskarci: {
    name: "Filip",
    role: "klijent",
    photo: "/ugc/filip.webp",
    quote: <>„Muškarci, verujte mi, <b className="text-foreground">ISPLATI SE</b>. Ja sam bio jako skeptičan u vezi epilacije. Svi su mi govorili <b className="text-foreground">&quot;to nije za muškarce&quot;</b>, ali već nakon 1. tretmana sam shvatio da sam samo gubio vreme.“</>,
  },
  zene: {
    name: "Sara",
    role: "klijentkinja",
    photo: "/ugc/sara.webp",
    quote: <>„Ja sam čula priče kako epilacija strašno boli, ali me je drugarica ubedila da to <b className="text-foreground">ništa ne boli</b> i uradila mi epilaciju. <b className="text-foreground">Bila je u pravu.</b> Imaju neki sistem hlađenja koji to omogućava.“</>,
  },
};

function Testimonial({ gender }: { gender: Gender }) {
  const t = TESTIMONIALS[gender];
  const hex = ACCENTS[gender].hex;
  return (
    <figure
      className="flex items-start gap-3 sm:gap-4 px-4 py-4 sm:px-5 rounded-2xl border bg-foreground/[0.03]"
      style={{ borderColor: `${hex}33` }}
    >
      <div className="relative w-12 h-12 sm:w-14 sm:h-14 rounded-full overflow-hidden border shrink-0" style={{ borderColor: `${hex}55` }}>
        <Image src={t.photo} alt={t.name} fill sizes="56px" className="object-cover" />
      </div>
      <div className="min-w-0">
        <blockquote className="text-sm sm:text-base font-poppins text-foreground/80 leading-snug italic">{t.quote}</blockquote>
        <figcaption className="mt-1.5 text-xs sm:text-sm font-semibold font-poppins" style={{ color: hex }}>
          {t.name}, {t.role}
        </figcaption>
      </div>
    </figure>
  );
}

const STEP_LABELS: Record<Step, string> = {
  location: "Koji grad ti je najbliži?",
  1: "Za koga je tretman?",
  2: "Odaberi regije za tretman",
  plan: "Da li želiš da uštediš?",
  3: "Izaberi datum",
  4: "Izaberi vreme",
  5: "Vaši podaci",
  success: "Termin je uspešno zakazan",
  preparation: "Šta treba da uradiš?",
  waitDays: "Lista čekanja: koji dani ti odgovaraju?",
  waitTime: "U koje vreme ti odgovara?",
  waitForm: "Kako da te kontaktiramo?",
  waitlisted: "Prijava je sačuvana",
};

/** The flow in order - the progress line fills one share per screen. */
const STEP_ORDER: Step[] = ["location", 1, 2, "plan", 3, 4, 5];

const PAYMENT_TERMS =
  "Ceo paket plaćaš na prvom tretmanu - svi preostali termini su ti zagarantovani.";

/**
 * iOS-style banners "from Ana", each tied to the step it argues for.
 * One per step, shown once per modal session.
 */
type NoticeKey = "guarantee" | "plan" | "safety" | "reassure" | "student";
/**
 * `step: null` = never auto-fires on a step; raised by hand from the flow.
 * `more` = tapping the banner opens Ana's longer answer (SafetyInfo).
 */
const NOTICES: Record<NoticeKey, { step: Step | null; message: string; more?: boolean }> = {
  guarantee: {
    step: 2,
    message: "Ako se ne rešiš 70 do 90% dlačica, vraćamo ti novac.",
  },
  plan: {
    step: "plan",
    message:
      "Za potpune rezultate telu treba 6 do 8, a licu 10 tretmana. Uzmi paket i uštedi. Plaćaš jednom, a dolaziš koliko ti treba.",
  },
  safety: {
    step: 3,
    message:
      "Laser deluje samo na folikul dlake, par milimetara u koži. Ne dopire do organa i ne utiče na plodnost.",
    more: true,
  },
  reassure: {
    step: 4,
    message: "Ništa se ne brini. Na prvom tretmanu se sve dogovaramo.",
  },
  student: {
    step: null,
    message:
      "Ponesi indeks na tretman. Bez njega studentski popust ne važi i plaćaš punu cenu.",
  },
};
const NOTICE_ORDER = Object.keys(NOTICES) as NoticeKey[];

/** Bundle-size illustrations (gift-box stacks matching the tier size). */
const BUNDLE_IMAGES: Record<number, string> = {
  3: "/paketi/3.webp",
  6: "/paketi/6.webp",
  8: "/paketi/8.webp",
  10: "/paketi/10.webp",
};

/** Ana's full answer to "is it safe?" - the long form of NOTICES.safety. */
function SafetyInfo({ onClose, accentHex }: { onClose: () => void; accentHex: string }) {
  return (
    <motion.div
      className="absolute inset-0 z-[75] flex items-end sm:items-center justify-center sm:p-6"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bm-safety-title"
        className="relative w-full sm:max-w-md max-h-[88dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-foreground/10 bg-[var(--bm-surface)] shadow-2xl p-5 sm:p-6"
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 40, opacity: 0 }}
        transition={{ type: "spring", stiffness: 380, damping: 34 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 mb-3">
          <div className="relative w-10 h-10 rounded-[13px] overflow-hidden shrink-0 ring-1 ring-white/10">
            <Image src="/team/ana.webp" alt="Ana" fill sizes="40px" className="object-cover" />
          </div>
          <p className="flex-1 text-sm font-bold font-poppins text-foreground">
            Ana <span className="font-medium text-foreground/50">(Vlasnik, doktor medicine)</span>
          </p>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 shrink-0 flex items-center justify-center rounded-full hover:bg-foreground/5 transition-colors cursor-pointer"
            aria-label="Zatvori"
          >
            <X size={18} />
          </button>
        </div>

        <h3 id="bm-safety-title" className="text-xl font-bold font-playfair mb-2">
          Da li je laserska epilacija bezbedna?
        </h3>
        <p className="text-sm font-poppins text-foreground/75 leading-snug">
          <span className="font-semibold text-foreground">Da.</span> Uz pravilan laser i parametre prilagođene
          tvojoj koži - veoma bezbedna.
        </p>

        <ul className="flex flex-col gap-2 mt-3">
          {[
            "Najčešće samo crvenilo i blagi otok, koji brzo prođu.",
            "Deluje samo na folikul, par milimetara u koži. Ne dopire do organa i ne utiče na plodnost.",
            "Većina komplikacija se sprečava pravilnom procenom kože i obukom (pregled 104 studije, 2023).",
          ].map((t) => (
            <li key={t} className="flex gap-2.5 text-sm font-poppins text-foreground/75 leading-snug">
              <span className="mt-[7px] w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: accentHex }} />
              {t}
            </li>
          ))}
        </ul>

        <p className="mt-4 pl-3 border-l-[3px] font-playfair italic text-base text-foreground/85 leading-snug" style={{ borderColor: accentHex }}>
          Bezbednost zavisi od toga ko radi tretman. Tvoja koža zaslužuje medicinski pristup. 🤍
        </p>
        <p className="mt-3 text-[11px] font-poppins text-foreground/40">Izvori: Mallat et al., 2023; Lim &amp; Lanigan, 2006.</p>

        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full py-3 rounded-2xl font-semibold font-poppins text-sm bg-foreground/10 hover:bg-foreground/15 transition-colors cursor-pointer"
        >
          Razumem
        </button>
      </motion.div>
    </motion.div>
  );
}

/**
 * Two regions treat (some of) the same skin: the same region, one "Celo telo"
 * or "Celo lice" already covers, or two face regions ("Lice" and "1/2 lica").
 */
function regionsOverlap(a: string, b: string): boolean {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  const face = (n: string) => /\blic[ea]\b/.test(n);
  return x === y
    || (isFullBody(a) && !isAllowedWithFullBody(b)) || (isFullBody(b) && !isAllowedWithFullBody(a))
    || (isFullFace(a) && isCoveredByFullFace(b)) || (isFullFace(b) && isCoveredByFullFace(a))
    || (face(x) && face(y));
}

/**
 * The gift box at the top of the form (?poklon=, lib/giftPromo.ts): which box,
 * what is left, and - while regions are picked - switches for its treatment
 * and its free treatment. A box that can't be used says why and steps aside.
 */
function VoucherBanner({ lookup, accentHex, editable, sessionOn, bonusOn, price, onToggleSession, onToggleBonus, onDrop }: {
  lookup: GiftVoucherLookup | null;
  accentHex: string;
  editable: boolean;
  sessionOn: boolean;
  bonusOn: boolean;
  /** What the client pays in the studio; null before any region is picked. */
  price: number | null;
  onToggleSession: () => void;
  onToggleBonus: () => void;
  onDrop: () => void;
}) {
  if (!lookup) {
    return (
      <p className="inline-flex items-center gap-1.5 mt-3 text-[11px] sm:text-xs font-semibold font-poppins text-foreground/50">
        <Loader2 size={13} className="animate-spin" /> Učitavam paketić…
      </p>
    );
  }
  const v = lookup.status === "ok" ? lookup.voucher : null;
  if (!v || !giftHasLeft(v)) {
    const why = lookup.status === "cancelled" ? "Ovaj paketić ne važi."
      : lookup.status === "inactive" ? "Paketić još nije aktiviran."
      : lookup.status === "not_found" ? "Kod paketića nije pronađen."
      : lookup.status === "error" ? "Paketić se trenutno ne učitava."
      : "Paketić je već iskorišćen.";
    return (
      <div className="flex items-center justify-between gap-3 mt-3 px-3 py-2 rounded-xl bg-foreground/5 border border-foreground/10 font-poppins">
        <span className="text-[11px] sm:text-xs text-foreground/65">{why} Zakazuješ po redovnoj ceni.</span>
        <button type="button" onClick={onDrop} className="shrink-0 text-[11px] sm:text-xs font-semibold text-foreground/55 hover:text-foreground cursor-pointer">U redu</button>
      </div>
    );
  }

  const isAmount = v.mode === "iznos";
  // Untouched box: just what is in it - "6 od 6" says nothing yet.
  const left = isAmount
    ? `na raspolaganju ${formatPrice(v.balance)} RSD`
    : v.sessionsLeft > 0
      ? v.sessionsLeft === v.sessions
        ? `${v.sessions} tretmana`
        : `ostalo ${v.sessionsLeft} od ${v.sessions ?? 0} tretmana`
      : "ostao je gratis tretman";
  const chip = (on: boolean, label: string, onClick: () => void) => (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs sm:text-sm font-semibold border transition-colors cursor-pointer ${
        on ? "text-foreground" : "text-foreground/55 border-foreground/15 hover:text-foreground/80"
      }`}
      style={on ? { borderColor: accentHex, backgroundColor: `${accentHex}22` } : undefined}
    >
      {on ? <Check size={13} strokeWidth={3} /> : <span aria-hidden="true">+</span>}
      {label}
    </button>
  );

  return (
    <div className="mt-3 rounded-2xl px-3 py-2.5 border font-poppins" style={{ borderColor: `${accentHex}55`, backgroundColor: `${accentHex}10` }}>
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-1.5 min-w-0 text-xs sm:text-sm font-semibold" style={{ color: accentHex }}>
          <Gift size={14} className="shrink-0" />
          <span className="truncate">Tvoj paketić · {left}</span>
        </p>
        {editable && (
          <button type="button" onClick={onDrop} className="shrink-0 text-[11px] sm:text-xs text-foreground/45 hover:text-foreground/75 underline underline-offset-2 cursor-pointer">
            Bez paketića
          </button>
        )}
      </div>
      {editable && (!isAmount && v.sessionsLeft > 0 || v.bonusLeft) && (
        <div className="flex flex-wrap gap-2 mt-2">
          {!isAmount && v.sessionsLeft > 0 && chip(sessionOn, `${v.regions.join(" + ")} iz paketića`, onToggleSession)}
          {v.bonusLeft && v.bonus && chip(bonusOn, `${v.bonus} gratis`, onToggleBonus)}
        </div>
      )}
      {price !== null && (
        <p className="mt-1.5 text-[11px] sm:text-xs text-foreground/60">
          {price > 0 ? `Plaća paketić, doplaćuješ ${formatPrice(price)} RSD u studiju.` : "Plaća paketić - u studiju ne plaćaš ništa."}
        </p>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
export default function BookingModal({ isOpen, onClose, preselectedNames, preselectedBundle, preselectedGender, preselectedStudio, source, preselectedGiftCode }: BookingModalProps) {
  const fbclidRef = useRef(
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("fbclid")
      : null,
  );
  const [isAnimating, setIsAnimating] = useState(false);
  const [step, setStep]               = useState<Step>("location");
  /** The studio being booked - chosen on the first step, before anything else. */
  const [studioId, setStudioId]       = useState<LocationId | null>(null);
  const [gender, setGender]           = useState<Gender | null>(null);
  const [services, setServices]       = useState<Service[]>([]);
  const [loadingServices, setLoadingServices] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  /** Regions a link preselected - listed first so they are in view on arrival. */
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);

  // Step 3 state
  const [selectedDate, setSelectedDate]   = useState("");
  const [selectedTime, setSelectedTime]   = useState("");
  const [daySlots, setDaySlots]           = useState<SlotRow[]>([]);
  /** Which studio + day `daySlots` was loaded for. Until it matches the day on
      screen no time is offered - otherwise every time, taken ones included,
      shows as free for a moment when the time step opens. */
  const [daySlotsFor, setDaySlotsFor]     = useState<string | null>(null);
  const [loadingSlots, setLoadingSlots]   = useState(false);
  /** Reservations for the day failed to load - never show slots as free then. */
  const [slotsError, setSlotsError]       = useState(false);
  /** Bump to force a fresh reservations fetch for the selected day. */
  const [slotsReloadKey, setSlotsReloadKey] = useState(0);
  const [servicesError, setServicesError] = useState(false);
  /** The picked time got booked by someone else while the form was open. */
  const [slotTaken, setSlotTaken]         = useState(false);
  const [servicesReloadKey, setServicesReloadKey] = useState(0);
  /** Synchronous double-submit guard (state updates land a render too late). */
  const submitLockRef = useRef(false);
  /**
   * Client-generated reservation id, reused while the booking details stay the
   * same: if an insert succeeded but its response was lost, the retry hits the
   * primary key instead of creating a duplicate booking.
   */
  const pendingBookingRef = useRef<{ key: string; id: string } | null>(null);
  const [form, setForm]                   = useState({ name: "", email: "", phone: "" });
  const [customerNote, setCustomerNote]   = useState("");
  const [fieldErrors, setFieldErrors]     = useState({ name: false, email: false, phone: false, policy: false });
  const [acceptedPolicy, setAcceptedPolicy] = useState(true);
  const [showPolicyInfo, setShowPolicyInfo] = useState(false);
  /** The code field stays behind a link until asked for - an open field sends people off hunting for a coupon. */
  const [submitting, setSubmitting]       = useState(false);
  const [submitError, setSubmitError]     = useState<string | null>(null);
  /** ?kod= from /preporuka/<kod> fills the field in; it is checked like any code. */
  const [promoCode, setPromoCode]               = useState(() => readReferralParam() ?? "");
  const [promoStatus, setPromoStatus]           = useState<"idle" | "valid" | "invalid">("idle");
  const [appliedPromoCode, setAppliedPromoCode] = useState<string | null>(null);
  /**
   * "bundle_redeem" = pre-paid bundle session (price 0), "student" = −20%,
   * "referral" = a friend's code, "reward" = a referral reward (both −10%, lib/referral.ts).
   */
  const [promoKind, setPromoKind]               = useState<"none" | "bundle_redeem" | "student" | "referral" | "reward">("none");
  /** First name of the friend whose code it is (promoKind "referral"). */
  const [referralFrom, setReferralFrom]         = useState<string | null>(null);
  const [checkingPromo, setCheckingPromo]       = useState(false);
  /** Why a code was refused - a plain "invalid" reads as wrong for a real code. */
  const [promoErrorMsg, setPromoErrorMsg]       = useState<string | null>(null);
  /** Arrived on a ?promo= link - a −20% code or the free earrings (lib/linkPromo.ts). */
  const [arrivedPromo] = useState(readLinkPromo);
  /** The offer in force: a local offer counts only at its studio, for its gender. */
  const linkPromo =
    isLocalOfferCode(arrivedPromo) &&
    ((studioId && studioId !== LOCAL_OFFER_STUDIO) || (gender && gender !== LOCAL_OFFER_GENDER))
      ? null
      : arrivedPromo;
  /** On the gift link: the free earrings, until swapped for the −20%. */
  const [giftChosen, setGiftChosen] = useState(isGiftPromoCode(arrivedPromo));

  // ── Paketić: a gift box's voucher (?poklon=, lib/giftPromo.ts) ────────────
  // The box pays for this visit - one of its treatments, part of its amount
  // and/or its free treatment. The database checks what is left on booking
  // (sql/paketici_redeem.sql). Called "voucher" here: "gift" is the earrings link.
  const [voucherCode, setVoucherCode] = useState<string | null>(() => preselectedGiftCode ?? readGiftCode());
  /** The box as the database sees it; null while it loads. */
  const [voucherLookup, setVoucherLookup] = useState<GiftVoucherLookup | null>(null);
  const [voucherReloadKey, setVoucherReloadKey] = useState(0);
  /** Use one of the box's treatments on this visit. */
  const [voucherSessionWanted, setVoucherSessionWanted] = useState(true);
  /** Use the box's free treatment on this visit. */
  const [voucherBonusWanted, setVoucherBonusWanted] = useState(false);
  /** The box's regions were put in the basket for this gender already. */
  const appliedVoucher = useRef<string | null>(null);

  // Step "plan" state
  const [bookingMode, setBookingMode] = useState<BookingMode>("single");
  const [bundleSize, setBundleSize]   = useState<number | null>(null);
  /**
   * Months ("YYYY-MM") at the chosen studio where packages already take over
   * 30% of the working time, so no new package is sold for a day in them
   * (sql/bundle_capacity.sql). null = not loaded yet.
   */
  const [closedBundleMonths, setClosedBundleMonths] = useState<string[] | null>(null);
  const [bundleMonthsReloadKey, setBundleMonthsReloadKey] = useState(0);
  /** The window's reservations, read while some month is full (byDate null = could not be read). */
  const [bundleBusy, setBundleBusy] = useState<{ location: LocationId; byDate: BusyByDate | null } | null>(null);
  const appliedPreselect = useRef(false);
  /** A landing-page package example waits here until we know packages are open. */
  const pendingBundleRef = useRef<number | null>(null);
  /** Scrollable step body - reset to top on every step change */
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  /** The dialog sheet - receives focus on open so keyboard handling works. */
  const sheetRef = useRef<HTMLDivElement>(null);

  // iOS-style notifications from Ana - each fires once per modal session.
  // "Already shown" lives in a ref, not state: as a dependency of the scheduling
  // effect below it would re-run that effect the moment a notice fires and
  // immediately dismiss it again.
  const shownNoticesRef = useRef<NoticeKey[]>([]);
  const [activeNotice, setActiveNotice] = useState<NoticeKey | null>(null);
  /** Ana's longer safety answer, opened by tapping the "safety" banner. */
  const [showSafetyInfo, setShowSafetyInfo] = useState(false);
  /** A swipe-to-dismiss must not also count as a tap on the banner. */
  const noticeDraggedRef = useRef(false);
  const emailCheckSeqRef = useRef(0);

  /** null = not checked yet for current email; true = exists in reservations */
  const [isReturningCustomer, setIsReturningCustomer] = useState<boolean | null>(null);
  const [checkingReturningEmail, setCheckingReturningEmail] = useState(false);

  /** Step 3: dates that still have ≥1 free slot for the current treatment duration */
  const [bookableDayOptions, setBookableDayOptions] = useState<DayOption[]>([]);
  const [loadingBookableDays, setLoadingBookableDays] = useState(false);
  const bookableDaysFetchIdRef = useRef(0);

  /** Working-hours schedule (weekly template + overrides) loaded from the DB. */
  const [availability, setAvailability] = useState<AvailabilityData | null>(null);
  /** Schedule failed to load - say so, instead of claiming there are no free days. */
  const [availabilityError, setAvailabilityError] = useState(false);
  const [availabilityReloadKey, setAvailabilityReloadKey] = useState(0);
  /** "YYYY-MM-DD" → who works that day at the chosen studio (absent = not set in admin, show nothing). */
  const [staffByDate, setStaffByDate] = useState<Record<string, string[]>>({});

  // Lista čekanja (sql/waitlist_manual.sql) - no time suits: write down when it
  // would. The staff call, returning clients first, and book the term by hand.
  /** Where "back" leads from the waitlist: the date or the time step. */
  const [waitBack, setWaitBack] = useState<3 | 4>(3);
  const [waitDays, setWaitDays] = useState<string[]>([]);
  const [waitWindow, setWaitWindow] = useState<WaitWindow>(WAIT_PRESETS[0].window);
  /** The window's reservations, to point at terms already free (null = not read). */
  const [waitBusy, setWaitBusy] = useState<BusyByDate | null>(null);
  /** "Već sam bio/bila na tretmanu" (true) or "Prvi put dolazim" (false) - required; null = not chosen. */
  const [waitReturning, setWaitReturning] = useState<boolean | null>(null);
  const [waitReturningError, setWaitReturningError] = useState(false);
  const [waitSubmitting, setWaitSubmitting] = useState(false);
  const [waitError, setWaitError] = useState<string | null>(null);

  // ── Derived ───────────────────────────────────────────────────────────────
  const selectedServices = services.filter((s) => selectedIds.includes(s.id));
  /** Whole body is selected - lock out every region except earrings, chin & whole face. */
  const fullBodySelected = selectedServices.some((s) => isFullBody(s.name));
  /** Whole face is selected - earrings & chin are already covered by it. */
  const fullFaceSelected = selectedServices.some((s) => isFullFace(s.name));
  const { effective: effectiveServices } = applyComboRules(selectedServices, services);
  const giftOn = giftChosen && linkPromo !== null;
  const giftInBasket = giftOn && selectedServices.some((s) => isGiftService(s.name));
  const giftSwitchable = isGiftPromoCode(linkPromo) &&
    (step === "location" || step === 1 || step === 2 || step === "plan");
  /** −20% on everything, single sessions and bundles. */
  const linkDiscount = linkPromo !== null && !giftOn;
  /** Recorded on the booking: the gift link swapped to −20% counts as the plain code. */
  const linkCode = isLinkPromoCode(linkPromo) ? linkPromo! : LINK_PROMO_CODE;
  /** What gets charged for: with the gift on, everything but the earrings (so no combo with them). */
  const { effective: paidServices, appliedCombos } = applyComboRules(
    giftOn ? selectedServices.filter((s) => !isGiftService(s.name)) : selectedServices,
    services,
  );
  /** With 10 min consultation - used for day/slot picking so first-time bookings always fit. */
  const slotDuration =
    selectedServices.length > 0 ? calcBookingDuration(selectedServices) : 0;
  /** Stored end time & UI after email check: returning clients skip consultation block. */
  const reservationDuration =
    selectedServices.length === 0
      ? 0
      : isReturningCustomer === true
        ? calcTotalDuration(selectedServices)
        : calcBookingDuration(selectedServices);
  const totalPrice       = effectiveServices.reduce((sum, s) => sum + s.price, 0);
  const paidTotal        = paidServices.reduce((sum, s) => sum + s.price, 0);

  // ── Paketić on this visit ─────────────────────────────────────────────────
  /** The box, while it has something left to book; null otherwise. */
  const voucher =
    voucherLookup?.status === "ok" && giftHasLeft(voucherLookup.voucher) ? voucherLookup.voucher : null;
  const voucherGender: Gender | null = voucher ? (voucher.version === "muska" ? "muskarci" : "zene") : null;
  /** Every id is in this list (right gender) and in the basket. */
  const voucherHolds = (ids: string[]) =>
    ids.length > 0 && ids.every((id) => selectedIds.includes(id) && services.some((s) => s.id === id));
  /** What some regions cost together at this studio, combos applied. */
  const priceOfIds = (ids: string[]) =>
    applyComboRules(services.filter((s) => ids.includes(s.id)), services).effective.reduce((sum, s) => sum + s.price, 0);
  const voucherSessionOn = !!voucher && voucher.mode !== "iznos" && voucher.sessionsLeft > 0 &&
    voucherSessionWanted && voucherHolds(voucher.regionIds);
  /**
   * The free treatment covers skin the box's treatment already does (Nausnice +
   * brada × 6 with Nausnice + brada free, Celo telo with Pazuh free): on one
   * visit it would be used up for nothing, so it gets a visit of its own - the
   * two never share one, and turning one on turns the other off.
   */
  const voucherClash = !!voucher && voucher.mode !== "iznos" && voucher.bonusIds.some((b) => {
    const bonusName = services.find((s) => s.id === b)?.name;
    return !!bonusName && voucher.regionIds.some((r) => {
      const regionName = services.find((s) => s.id === r)?.name;
      return !!regionName && regionsOverlap(bonusName, regionName);
    });
  });
  const voucherBonusOn = !!voucher && voucher.bonusLeft && voucherBonusWanted && voucherHolds(voucher.bonusIds) &&
    !(voucherClash && voucherSessionOn);
  /** Regions the box pays for on this visit - they stay in the basket. */
  const voucherLocked = [
    ...(voucherSessionOn ? voucher!.regionIds : []),
    ...(voucherBonusOn ? voucher!.bonusIds : []),
  ];
  const voucherBonusValue = voucherBonusOn ? priceOfIds(voucher!.bonusIds) : 0;
  /** RSD taken off an amount box: the visit, less its free treatment. */
  const voucherDrawn = voucher?.mode === "iznos" && selectedServices.length > 0
    ? Math.min(voucher.balance, Math.max(0, totalPrice - voucherBonusValue))
    : 0;
  /** RSD the box pays on this visit. */
  const voucherCovered = Math.min(
    totalPrice,
    (voucherSessionOn ? priceOfIds(voucher!.regionIds) : 0) + voucherBonusValue + voucherDrawn,
  );
  /** Recorded on the booking (lib/giftPromo.ts); null when the box pays nothing on it. */
  const voucherPromo = voucher && selectedServices.length > 0
    ? giftPromoCode({ code: voucher.code, session: voucherSessionOn, bonus: voucherBonusOn, covered: voucherCovered, drawn: voucherDrawn })
    : null;
  const voucherActive = voucherPromo !== null;
  /** What the client still pays in the studio. */
  const voucherPrice = Math.max(0, totalPrice - voucherCovered);

  /** One session after the link's offer, before any code typed in later. */
  const singlePrice      = voucherActive ? voucherPrice : linkDiscount ? linkSinglePrice(totalPrice) : paidTotal;
  const accent           = ACCENTS[gender ?? "zene"];
  const reduceMotion     = useReducedMotion();
  const proof            = SOCIAL_PROOF[gender ?? "zene"];
  const studio           = getLocation(studioId ?? DEFAULT_LOCATION);
  /** A ?pol= link names the gender; preselected treatments without one are
      women's regions. Either way the gender step is skipped once the studio is chosen. */
  const presetGender: Gender | null =
    voucherGender ?? preselectedGender ?? (preselectedNames && preselectedNames.length > 0 ? "zene" : null);
  /** Step 2 list - "Celo telo" leads, it is the offer we most want booked. */
  const { pickableServices, popularIds } = useMemo(() => {
    const visible = services.filter((s) => !isComboService(s.name));
    const pinned = visible.filter((s) => pinnedIds.includes(s.id));
    const rest = visible.filter((s) => !pinnedIds.includes(s.id));
    // The most booked regions come right after "Celo telo" (which already leads)
    // and are marked "Najčešće"; every other region stays below as before.
    const popular = rest
      .filter((s) => !isFullBody(s.name) && popularRanks.has(s.id))
      .sort((a, b) => popularRanks.get(a.id)! - popularRanks.get(b.id)!)
      .slice(0, POPULAR_SHOWN);
    return {
      pickableServices: [
        ...pinned,
        ...rest.filter((s) => isFullBody(s.name)),
        ...popular,
        ...rest.filter((s) => !isFullBody(s.name) && !popular.includes(s)),
      ],
      popularIds: new Set(popular.map((s) => s.id)),
    };
  }, [services, pinnedIds]);

  // ── Bundle ("Napravi svoj paket") ───────────────────────────────────────────
  const eligibleSizes = eligibleBundleSizes(paidServices);
  const bundleResult: BundleResult | null =
    bundleSize != null && eligibleSizes.includes(bundleSize) && paidServices.length > 0
      ? computeBundle(paidServices, bundleSize)
      : null;

  // Package capacity: a new package starts only on a day whose month is not
  // full of packages (sql/bundle_capacity.sql - the database decides again on booking).
  /** Days in the window a package could start on; null = no month is full, every day can. */
  const bundleStartDays = useMemo(() => {
    if (!closedBundleMonths || closedBundleMonths.length === 0) return null;
    const inOpenMonth = (date: string) => !closedBundleMonths.includes(date.slice(0, 7));
    // Until the hours load, every day of the window.
    if (!availability || availabilityError || slotDuration <= 0) return windowDates().filter(inOpenMonth);
    // The days the treatment fits in the hours…
    const days = buildDayOptions(slotDuration, availability).map((d) => d.date).filter(inOpenMonth);
    // …and, once the reservations are read, that still have a free time.
    const busy = bundleBusy?.location === studioId ? bundleBusy.byDate : null;
    if (!busy) return days;
    return days.filter((date) => dayHasFreeSlot(date, busy.get(date) ?? [], slotDuration, availability));
  }, [closedBundleMonths, availability, availabilityError, slotDuration, bundleBusy, studioId]);
  /** No day left to start a package on: the packages are hidden and the plan step skipped - no message. */
  const bundlesOffered = bundleStartDays === null || bundleStartDays.length > 0;
  /** Everything that decides `bundlesOffered` has loaded. */
  const bundleCheckReady =
    closedBundleMonths !== null &&
    (closedBundleMonths.length === 0 || (availability !== null && bundleBusy?.location === studioId));
  /** No packages on a visit paid by a gift box - the plan step is skipped. */
  const bundleActive = bookingMode === "bundle" && bundleResult != null && !voucher;
  const plansOffered = bundlesOffered && !voucher;
  /** Only the plain popust20 rides on a bundle; local offers are for single sessions. */
  const linkOnBundle = linkDiscount && !isLocalOfferCode(linkPromo);
  /** A bundle booked on a local offer: no offer in force, so no badge either. */
  const offerLeftOut = bundleActive && isLocalOfferCode(linkPromo) && (step === 3 || step === 4 || step === 5);
  /** A bundle's price card - popust20 comes on top of the bundle's own discount. */
  function bundleOffer(b: BundleResult) {
    const finalTotal = linkOnBundle ? linkBundleTotal(b.finalTotal) : b.finalTotal;
    return {
      finalTotal,
      savings: b.originalTotal - finalTotal,
      pct: Math.round((1 - finalTotal / b.originalTotal) * 100),
    };
  }
  const bundleDeal = bundleResult ? bundleOffer(bundleResult) : null;

  // ── Discounts (mutually exclusive: bundle > redeem > student > link) ────────
  // popust20 also rides on a bundle (see bundleOffer); the student code is
  // refused while a link offer is on - discounts never stack.
  // A gift box's visit takes none of them - discounts never stack.
  const redeemActive =
    !voucherActive && !bundleActive && promoKind === "bundle_redeem" && promoStatus === "valid" &&
    appliedPromoCode != null;
  const studentActive =
    !voucherActive && !bundleActive && !redeemActive && promoKind === "student" && promoStatus === "valid";
  /** A friend's code or a referral reward: −10% on a single session. */
  const referralActive =
    !voucherActive && !bundleActive && !redeemActive && !studentActive &&
    (promoKind === "referral" || promoKind === "reward") && promoStatus === "valid" && appliedPromoCode != null;
  /** Link discount on a single session. */
  const linkActive = !voucherActive && linkDiscount && !bundleActive && !redeemActive && !studentActive && !referralActive;
  /** Free earrings on a single session. */
  const giftActive = !voucherActive && giftInBasket && !bundleActive && !redeemActive && !studentActive && !referralActive;

  const listTotal = bundleActive ? bundleResult!.originalTotal : totalPrice;
  const finalPrice = voucherActive
    ? voucherPrice
    : bundleActive
    ? bundleDeal!.finalTotal
    : redeemActive
      ? 0
      : studentActive
        ? Math.round(totalPrice * 0.8)
        : referralActive
        ? referralPrice(totalPrice)
        : linkActive
          ? linkSinglePrice(totalPrice)
          : giftActive
            ? paidTotal
            : totalPrice;
  const savingsVsList = listTotal - finalPrice;

  // For today: slots must start ≥ now+120min. Read the clock on every render -
  // the modal stays mounted between opens, so a memoised value would be the
  // page-load time and offer same-day slots that are already too close.
  const nowDate = new Date();
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();

  const isToday = selectedDate !== "" && selectedDate === toDateStr(nowDate);
  const minStart = isToday ? nowMinutes + 120 : undefined;

  const slotsKey = studioId && selectedDate ? `${studioId}:${selectedDate}` : null;
  const slotsReady = slotsKey !== null && daySlotsFor === slotsKey;
  const dayLasers = selectedDate && availability ? laserDays(selectedDate, availability) : [];
  const availableSlots = slotsReady && dayLasers.length
    ? getAvailableSlots(daySlots, slotDuration, minStart, dayLasers)
    : [];

  // ── Lista čekanja ─────────────────────────────────────────────────────────
  /** Days the studio works and the treatment fits its hours - offered full or not. */
  const waitDayOptions = useMemo(
    () => (step === "waitDays" && availability && slotDuration > 0
      ? buildDayOptions(slotDuration, availability)
          .filter((day) => !bundleActive || !(closedBundleMonths ?? []).includes(day.date.slice(0, 7)))
      : []),
    [step, availability, slotDuration, bundleActive, closedBundleMonths],
  );
  /** Terms free right now in the chosen days and window - better booked than waited for. */
  const waitFreeNow = useMemo(() => {
    if (step !== "waitTime" || !waitBusy || !availability || slotDuration <= 0) return [];
    const now = new Date();
    const todayStr = toDateStr(now);
    return [...waitDays].sort().flatMap((date) => {
      const lasers = laserDays(date, availability);
      if (lasers.length === 0) return [];
      const min = date === todayStr ? now.getHours() * 60 + now.getMinutes() + 120 : undefined;
      const times = getAvailableSlots(waitBusy.get(date) ?? [], slotDuration, min, lasers)
        .filter((t) => {
          const m = timeToMinutes(t);
          return m >= waitWindow.from && m <= waitWindow.to;
        });
      return times.length ? [{ date, times }] : [];
    });
  }, [step, waitBusy, availability, waitDays, waitWindow, slotDuration]);

  // ── Side-effects ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!isOpen) {
      setIsAnimating(false);
      unlockBodyScroll();
      return;
    }
    lockBodyScroll();
    const raf = requestAnimationFrame(() => {
      setIsAnimating(true);
      // Focus moves into the dialog so Escape and Tab work from the start.
      sheetRef.current?.focus({ preventScroll: true });
    });
    return () => { cancelAnimationFrame(raf); unlockBodyScroll(); };
  }, [isOpen]);

  // Treatments for both genders load the moment the modal opens, so step 2
  // opens without a wait.
  useEffect(() => {
    if (isOpen) void loadAllServices();
  }, [isOpen]);

  // Load the chosen studio's working hours - one query for the whole horizon.
  useEffect(() => {
    if (!isOpen || !studioId) return;
    let cancelled = false;
    setAvailabilityError(false);
    fetchAvailability(studioId)
      .then((data) => { if (!cancelled) setAvailability(data); })
      .catch(() => {
        if (cancelled) return;
        setAvailability(EMPTY_AVAILABILITY);
        setAvailabilityError(true);
      });
    return () => { cancelled = true; };
  }, [isOpen, studioId, availabilityReloadKey]);

  // Months whose packages are full at the chosen studio. A failed read (or the
  // SQL not applied yet) counts as none full - the database still refuses a
  // package in a full month, so nothing wrong can be booked.
  useEffect(() => {
    if (!isOpen || !studioId) return;
    let cancelled = false;
    Promise.resolve(supabase.rpc("public_bundle_closed_months", { p_location: studioId })).then(
      ({ data, error }) => { if (!cancelled) setClosedBundleMonths(error ? [] : data ?? []); },
      () => { if (!cancelled) setClosedBundleMonths([]); },
    );
    return () => { cancelled = true; };
  }, [isOpen, studioId, bundleMonthsReloadKey]);

  // While some month is full, the window's reservations decide whether a
  // package can still start on a free day - read from step 2, so the plan
  // step knows on arrival. Not on the date step: a choice made stays made.
  useEffect(() => {
    if (!isOpen || !studioId || !closedBundleMonths?.length) return;
    if (step !== 2 && step !== "plan") return;
    let cancelled = false;
    void loadBusyHorizon(studioId).then((byDate) => {
      if (!cancelled) setBundleBusy({ location: studioId, byDate });
    });
    return () => { cancelled = true; };
  }, [isOpen, studioId, closedBundleMonths, step]);

  // Packages ran out while on the plan step: nothing left to choose, on to the date.
  useEffect(() => {
    if (step !== "plan" || bundlesOffered) return;
    setBookingMode("single");
    setBundleSize(null);
    setStep(3);
  }, [step, bundlesOffered]);

  // The waitlist points at terms already free in the chosen window - it reads
  // the same reservations as the date step (cached for 30 s).
  useEffect(() => {
    // Asked for from the days screen, so the time screen has it on arrival.
    if (!isOpen || !studioId || (step !== "waitDays" && step !== "waitTime")) return;
    let cancelled = false;
    void loadBusyHorizon(studioId).then((byDate) => { if (!cancelled) setWaitBusy(byDate); });
    return () => { cancelled = true; };
  }, [isOpen, studioId, step]);

  // Who works which day at the chosen studio - purely decorative, so failures show nothing.
  useEffect(() => {
    if (!isOpen || !studioId) return;
    let cancelled = false;
    setStaffByDate({});
    const from = new Date();
    const to = new Date(from);
    to.setDate(to.getDate() + PUBLIC_HORIZON_DAYS);
    void fetchPublicStaffDays(studioId, toDateStr(from), toDateStr(to))
      .then((byDate) => { if (!cancelled) setStaffByDate(byDate); });
    return () => { cancelled = true; };
  }, [isOpen, studioId]);

  useEffect(() => {
    if (!gender) return;
    preloadRegionArt(gender);
    const location = studioId ?? DEFAULT_LOCATION;
    // A fresh copy from this page session skips the request entirely. A manual
    // retry (servicesReloadKey) only ever follows a failure, so it never hits this.
    const cached = freshServices(gender, location);
    if (cached) {
      setServices(cached);
      setServicesError(false);
      setLoadingServices(false);
      return;
    }
    // Ignore a late response for the other gender (quick back + switch).
    let cancelled = false;
    setLoadingServices(true);
    setServicesError(false);
    void loadAllServices().then(() => {
      if (cancelled) return;
      const data = freshServices(gender, location) ?? [];
      setServicesError(data.length === 0);
      setServices(data);
      setLoadingServices(false);
    });
    return () => { cancelled = true; };
  }, [gender, studioId, servicesReloadKey]);

  // Reservations for the chosen day - refetched every time the time step opens,
  // so coming back to a day never shows slots that were booked in the meantime.
  useEffect(() => {
    if (!studioId || !selectedDate || step !== 4) return;
    let cancelled = false;
    // The date step already loaded this day - paint from it, then re-check.
    const key = `${studioId}:${selectedDate}`;
    const seed = busySeed(studioId, selectedDate);
    setLoadingSlots(seed === null);
    setSlotsError(false);
    if (seed !== null) {
      setDaySlots(seed);
      setDaySlotsFor(key);
    }
    supabase
      .rpc("public_busy_slots", { p_from: selectedDate, p_to: selectedDate, p_location: studioId })
      .then(
        ({ data, error }) => {
          if (cancelled) return;
          // On error show nothing as free - an empty list would mark the whole day open.
          if (error) setSlotsError(true);
          else {
            setDaySlots(data ?? []);
            setDaySlotsFor(key);
          }
          setLoadingSlots(false);
        },
        () => {
          if (cancelled) return;
          setSlotsError(true);
          setLoadingSlots(false);
        },
      );
    return () => { cancelled = true; };
  }, [studioId, selectedDate, step, slotsReloadKey]);

  // Step 3: load reservations for all candidate days, hide dates with no free slot
  useEffect(() => {
    if (!isOpen || !studioId || step !== 3 || slotDuration <= 0) {
      setLoadingBookableDays(false);
      return;
    }
    if (!availability) {
      // Schedule still loading - keep the spinner until it arrives.
      setLoadingBookableDays(true);
      return;
    }

    const fetchId = ++bookableDaysFetchIdRef.current;
    // A package starts only in a month that is not full of packages.
    const candidates = buildDayOptions(slotDuration, availability)
      .filter((day) => !bundleActive || !(closedBundleMonths ?? []).includes(day.date.slice(0, 7)));
    setLoadingBookableDays(true);
    setBookableDayOptions([]);

    if (candidates.length === 0) {
      if (bookableDaysFetchIdRef.current === fetchId) {
        setBookableDayOptions([]);
        setLoadingBookableDays(false);
      }
      return;
    }

    void loadBusyHorizon(studioId).then((byDate) => {
      if (bookableDaysFetchIdRef.current !== fetchId) return;

      const now = new Date();
      const todayStr = toDateStr(now);
      const minStartToday = now.getHours() * 60 + now.getMinutes() + 120;

      // Reservations unavailable: offer every open day, the time step re-checks.
      const filtered = !byDate
        ? candidates
        : candidates.flatMap((day) => {
            const lasers = laserDays(day.date, availability);
            if (lasers.length === 0) return [];
            const minStart = day.date === todayStr ? minStartToday : undefined;
            const res = byDate.get(day.date) ?? [];
            const freeSlots = getAvailableSlots(res, slotDuration, minStart, lasers).length;
            return freeSlots > 0 ? [{ ...day, freeSlots }] : [];
          });

      setBookableDayOptions(filtered);
      setLoadingBookableDays(false);
    });

    return () => {
      bookableDaysFetchIdRef.current += 1;
    };
  }, [isOpen, studioId, step, slotDuration, availability, bundleActive, closedBundleMonths]);

  // Reservations are requested while the plan is being chosen, so the date
  // step usually has them on arrival.
  useEffect(() => {
    if (isOpen && studioId && step === "plan") void loadBusyHorizon(studioId);
  }, [isOpen, studioId, step]);

  useEffect(() => {
    if (!selectedDate || bookableDayOptions.length === 0) return;
    if (!bookableDayOptions.some((d) => d.date === selectedDate)) {
      setSelectedDate("");
      setSelectedTime("");
    }
  }, [bookableDayOptions, selectedDate]);

  // ── Paketić: read the box on every open (what is left changes with bookings) ─
  useEffect(() => {
    if (!isOpen || !voucherCode) return;
    let cancelled = false;
    supabase.rpc("gift_voucher_state", { p_code: voucherCode }).then(
      ({ data, error }) => {
        if (!cancelled) setVoucherLookup(error ? { status: "error" } : readGiftVoucherState(data));
      },
      () => { if (!cancelled) setVoucherLookup({ status: "error" }); },
    );
    return () => { cancelled = true; };
  }, [isOpen, voucherCode, voucherReloadKey]);

  // The box names the gender: arriving on the gender step, it is chosen.
  useEffect(() => {
    if (step !== 1 || !voucherGender) return;
    handleGenderSelect(voucherGender);
  }, [step, voucherGender]);

  // The box's regions go in the basket, pinned on top, once its list is loaded.
  // With only its free treatment left, that is the visit.
  useEffect(() => {
    if (!isOpen) { appliedVoucher.current = null; return; }
    if (!voucher || !gender || gender !== voucherGender || services.length === 0) return;
    const key = `${voucher.code}:${gender}`;
    if (appliedVoucher.current === key) return;
    appliedVoucher.current = key;
    const known = (ids: string[]) => ids.length > 0 && ids.every((id) => services.some((s) => s.id === id));
    const session = voucher.mode !== "iznos" && voucher.sessionsLeft > 0 && known(voucher.regionIds);
    const bonusOnly = !session && voucher.balance === 0 && voucher.bonusLeft && known(voucher.bonusIds);
    const ids = session ? voucher.regionIds : bonusOnly ? voucher.bonusIds : [];
    if (bonusOnly) setVoucherBonusWanted(true);
    if (ids.length === 0) return;
    setSelectedIds((prev) => [...new Set([...ids, ...prev])]);
    setPinnedIds((prev) => [...new Set([...ids, ...prev])]);
  }, [isOpen, voucher, gender, voucherGender, services]);

  // ── A ?lokacija= link skips the studio step ───────────────────────────────
  const appliedStudio = useRef(false);
  useEffect(() => {
    if (!isOpen) {
      appliedStudio.current = false;
      return;
    }
    if (appliedStudio.current) return;
    appliedStudio.current = true;
    if (preselectedStudio) handleLocationSelect(preselectedStudio);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, preselectedStudio]);

  // ── The gift link keeps the free earrings in the basket, pinned on top ────
  const giftServiceId = giftOn && gender ? services.find((s) => isGiftService(s.name))?.id : undefined;
  useEffect(() => {
    if (!giftServiceId || selectedIds.includes(giftServiceId)) return;
    setSelectedIds((prev) => prev.includes(giftServiceId) ? prev : [...prev, giftServiceId]);
    setPinnedIds((prev) => prev.includes(giftServiceId) ? prev : [giftServiceId, ...prev]);
  }, [giftServiceId, selectedIds]);

  // ── Auto-select preselected services when modal opens ─────────────────────
  useEffect(() => {
    if (!isOpen) {
      appliedPreselect.current = false;
      pendingBundleRef.current = null;
      return;
    }
    if (appliedPreselect.current) return;
    if (!preselectedNames || preselectedNames.length === 0) {
      appliedPreselect.current = true;
      return;
    }
    // Nothing is preselected before the studio is chosen - that step comes first.
    if (!studioId || !gender) return;
    if (services.length === 0) return; // wait for services to load
    // An exact name wins, so "leđa" picks Leđa and not 1/2 Leđa as well.
    const pickable = services.filter((s) => !isComboService(s.name));
    const matchedIds = [...new Set(preselectedNames.flatMap((kw) => {
      const exact = pickable.filter((s) => s.name.toLowerCase() === kw);
      return (exact.length > 0 ? exact : pickable.filter((s) => s.name.toLowerCase().includes(kw)))
        .map((s) => s.id);
    }))];
    if (matchedIds.length > 0) {
      setSelectedIds(matchedIds);
      setPinnedIds(matchedIds);
      // Landing-page examples jump straight into the bundle on the plan step -
      // once we know packages are open (the effect below).
      if (preselectedBundle != null) pendingBundleRef.current = preselectedBundle;
    }
    appliedPreselect.current = true;

  }, [isOpen, studioId, gender, preselectedNames, preselectedBundle, services]);

  // The landing-page package, when packages are open. Full: the regions stay
  // picked on step 2 and the visit goes on as a single session.
  useEffect(() => {
    const size = pendingBundleRef.current;
    if (size == null || !bundleCheckReady || selectedIds.length === 0) return;
    pendingBundleRef.current = null;
    // Already moved on (or back) by hand meanwhile - no jump.
    if (!bundlesOffered || step !== 2) return;
    setBookingMode("bundle");
    setBundleSize(size);
    setStep("plan");
  }, [bundleCheckReady, bundlesOffered, selectedIds, step]);

  // ── Funnel (/fnl): reaching a step means the one before it was done ───────
  useEffect(() => {
    if (!isOpen) return;
    const reached: Partial<Record<Step, FunnelStage[]>> = {
      location: ["open"],
      1: ["studio"],
      2: ["studio", "gender"],
      plan: ["services"],
      // "services" again: with packages full the plan step is skipped. Each stage
      // is sent once per tab, so the usual way through counts nothing twice.
      3: ["services", "plan"],
      4: ["day"],
      5: ["time"],
      success: ["booked"],
    };
    for (const stage of reached[step] ?? []) trackFunnel(stage, studioId, source);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, step]);

  // Every step starts at the top - otherwise a long previous step (services)
  // leaves the next one scrolled past its opening.
  useEffect(() => {
    scrollBodyRef.current?.scrollTo({ top: 0 });
  }, [step]);

  // ── Notifications: slide in shortly after their step opens ──────────────────
  useEffect(() => {
    if (!isOpen) {
      shownNoticesRef.current = [];
      setActiveNotice(null);
      setShowSafetyInfo(false);
      return;
    }
    // A notice belongs to its step - leaving the step takes it with you.
    // Safe only because this effect runs on step changes alone.
    setActiveNotice(null);
    const key = NOTICE_ORDER.find((k) => NOTICES[k].step === step);
    if (!key || shownNoticesRef.current.includes(key)) return;
    const t = setTimeout(() => {
      shownNoticesRef.current = [...shownNoticesRef.current, key];
      setActiveNotice(key);
    }, 2000);
    return () => clearTimeout(t);
  }, [isOpen, step]);

  // The student-ID warning only makes sense while the student code is applied.
  useEffect(() => {
    if (promoKind !== "student") setActiveNotice((n) => (n === "student" ? null : n));
  }, [promoKind]);

  // Auto-dismiss the banner like a real notification (X dismisses it instantly).
  useEffect(() => {
    if (!activeNotice) return;
    const t = setTimeout(() => setActiveNotice(null), 7000);
    return () => clearTimeout(t);
  }, [activeNotice]);

  // Note: if the region selection changes so the chosen bundle size is no longer
  // eligible (e.g. an all-face basket gains a body region, dropping the 10-pack),
  // `bundleResult` becomes null and `bundleActive` is false - the flow falls back
  // to single-session pricing automatically, no state reset needed.

  // ── Handlers ──────────────────────────────────────────────────────────────
  function resetAll() {
    bookableDaysFetchIdRef.current += 1;
    setBookableDayOptions([]);
    setLoadingBookableDays(false);
    setStep("location"); setStudioId(null); setGender(null); setSelectedIds([]); setPinnedIds([]);
    setAvailability(null); setAvailabilityError(false);
    setSelectedDate(""); setSelectedTime(""); setDaySlots([]); setDaySlotsFor(null);
    setSlotsError(false); setServicesError(false); setSlotTaken(false);
    submitLockRef.current = false;
    pendingBookingRef.current = null;
    setSubmitting(false);
    setForm({ name: "", email: "", phone: "" });
    setCustomerNote("");
    setFieldErrors({ name: false, email: false, phone: false, policy: false });
    setAcceptedPolicy(true);
    setShowPolicyInfo(false);
    setSubmitError(null);
    setPromoCode(readReferralParam() ?? ""); setPromoStatus("idle"); setAppliedPromoCode(null);
    setPromoKind("none"); setCheckingPromo(false); setPromoErrorMsg(null);
    setBookingMode("single"); setBundleSize(null); setClosedBundleMonths(null); setBundleBusy(null);
    emailCheckSeqRef.current += 1;
    setIsReturningCustomer(null);
    setCheckingReturningEmail(false);
    setWaitBack(3); setWaitDays([]); setWaitWindow(WAIT_PRESETS[0].window); setWaitBusy(null);
    setWaitReturning(null); setWaitReturningError(false);
    setWaitSubmitting(false); setWaitError(null);
    // The box is read again on the next open - a booking may have used it.
    setVoucherLookup(null); setVoucherSessionWanted(true); setVoucherBonusWanted(false);
  }


  function handleClose() {
    // A booking is on its way to the database - closing now would wipe the
    // form and the client would never see whether the term was booked.
    if (submitLockRef.current) return;
    setIsAnimating(false);
    setTimeout(() => { onClose(); resetAll(); }, 300);
  }

  function handleBack() {
    if (step === "location") { handleClose(); }
    else if (step === 1) { setStep("location"); }
    else if (step === 2) {
      setStep(presetGender ? "location" : 1); setGender(null); setSelectedIds([]);
      appliedVoucher.current = null; // the box's regions come back with the list
    }
    else if (step === "plan") { setStep(2); }
    else if (step === 3) { setStep(plansOffered ? "plan" : 2); setSelectedDate(""); setSelectedTime(""); }
    else if (step === 4) { setStep(3); setSelectedTime(""); }
    else if (step === 5) { setStep(4); }
    else if (step === "preparation") { setStep("success"); }
    else if (step === "waitDays") { setStep(waitBack); }
    else if (step === "waitTime") { setStep("waitDays"); }
    else if (step === "waitForm") { setStep("waitTime"); }
  }

  function handleLocationSelect(id: LocationId) {
    if (id !== studioId) {
      // Another studio, another calendar - nothing picked so far carries over.
      setStudioId(id);
      setAvailability(null);
      setClosedBundleMonths(null);
      setSelectedDate(""); setSelectedTime(""); setDaySlots([]); setDaySlotsFor(null);
      setBookableDayOptions([]);
    }
    if (presetGender) {
      setGender(presetGender);
      setStep(2);
    } else {
      setStep(1);
    }
  }

  function handleGenderSelect(g: Gender) {
    setGender(g);
    setSelectedIds([]);
    setSelectedDate(""); setSelectedTime("");
    setStep(2);
    afterPaint(() => {
      try {
        if (isAdminPath(window.location.pathname)) return;
        (window as Window & { fbq?: (...args: unknown[]) => void }).fbq?.("track", "ViewContent");
      } catch { /* ignore */ }
    });
  }

  function toggleService(id: string) {
    const svc = services.find((s) => s.id === id);
    if (!svc) return;
    const isSelected = selectedIds.includes(id);
    // The regions the box pays for stay in the basket - its banner switches them off.
    if (isSelected && voucherLocked.includes(id)) return;
    // Nor can "Celo telo" / "Celo lice" push them out.
    if (!isSelected && voucherLocked.length > 0) {
      const locked = voucherLocked.map((l) => services.find((x) => x.id === l)?.name ?? "");
      if (isFullBody(svc.name) && locked.some((n) => !isAllowedWithFullBody(n))) return;
      if (isFullFace(svc.name) && locked.some((n) => isCoveredByFullFace(n))) return;
    }
    // Block adding regions that are already covered by a selected "Celo telo".
    if (fullBodySelected && !isSelected && !isAllowedWithFullBody(svc.name)) {
      return;
    }
    // Same for earrings & chin once "Celo lice" is selected.
    if (fullFaceSelected && !isSelected && isCoveredByFullFace(svc.name)) {
      return;
    }
    // Without the earrings the gift link's offer is the −20%; "Celo lice" drops them too.
    if (giftOn && (isSelected ? isGiftService(svc.name) : isFullFace(svc.name))) setGiftChosen(false);
    // Selecting "Celo lice" drops already-selected earrings & chin.
    if (!isSelected && isFullFace(svc.name)) {
      setSelectedIds((prev) => [
        ...prev.filter((pid) => {
          const s = services.find((x) => x.id === pid);
          return s ? !isCoveredByFullFace(s.name) : false;
        }),
        id,
      ]);
      return;
    }
    // Selecting "Celo telo" itself drops any already-selected regions it now covers.
    if (!isSelected && isFullBody(svc.name)) {
      setSelectedIds((prev) => [
        ...prev.filter((pid) => {
          const s = services.find((x) => x.id === pid);
          return s ? isAllowedWithFullBody(s.name) : false;
        }),
        id,
      ]);
      return;
    }
    setSelectedIds((prev) => prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]);
  }

  /** The gift link's switch: free earrings, or −20% without them. */
  function chooseGift(on: boolean) {
    const nameOf = (id: string) => services.find((s) => s.id === id)?.name ?? "";
    setGiftChosen(on);
    // The earrings effect above adds them back; "Celo lice" can't sit next to them.
    const rest = selectedIds.filter((id) => !(on ? isFullFace(nameOf(id)) : isGiftService(nameOf(id))));
    setSelectedIds(rest);
    if (!on && rest.length === 0 && step === "plan") setStep(2);
  }

  /** The box's treatment on this visit, on or off - its regions come and go with it. */
  function toggleVoucherSession() {
    if (!voucher) return;
    const on = !voucherSessionOn;
    setVoucherSessionWanted(on);
    // The free treatment on the same skin waits for a visit of its own.
    const dropBonus = on && voucherClash;
    if (dropBonus) setVoucherBonusWanted(false);
    const keep = voucherBonusOn && !dropBonus ? voucher.bonusIds : [];
    setSelectedIds((prev) => on
      ? [...new Set([
        ...voucher.regionIds,
        ...(dropBonus && voucherBonusOn ? prev.filter((id) => !voucher.bonusIds.includes(id)) : prev),
      ])]
      : prev.filter((id) => !voucher.regionIds.includes(id) || keep.includes(id)));
    if (on) setPinnedIds((prev) => [...new Set([...voucher.regionIds, ...prev])]);
  }

  /** The box's free treatment on this visit, on or off. */
  function toggleVoucherBonus() {
    if (!voucher) return;
    const on = !voucherBonusOn;
    setVoucherBonusWanted(on);
    // On the same skin as the box's treatment it takes this visit instead of it.
    const dropSession = on && voucherClash;
    if (dropSession) setVoucherSessionWanted(false);
    const keep = voucherSessionOn && !dropSession ? voucher.regionIds : [];
    setSelectedIds((prev) => {
      if (!on) return prev.filter((id) => !voucher.bonusIds.includes(id) || keep.includes(id));
      const base = dropSession && voucherSessionOn ? prev.filter((id) => !voucher.regionIds.includes(id)) : prev;
      // "Celo lice" as the gift takes the place of earrings and chin, like a tap on it would.
      const nameOf = (id: string) => services.find((x) => x.id === id)?.name ?? "";
      const full = voucher.bonusIds.some((id) => isFullFace(nameOf(id)));
      const rest = full ? base.filter((id) => !isCoveredByFullFace(nameOf(id)) || keep.includes(id)) : base;
      return [...new Set([...voucher.bonusIds, ...rest])];
    });
    if (on) setPinnedIds((prev) => [...new Set([...voucher.bonusIds, ...prev])]);
  }

  /** "Bez paketića" - a regular booking from here on. */
  function dropVoucher() {
    forgetGiftCode();
    setVoucherCode(null);
    setVoucherLookup(null);
    setVoucherSessionWanted(true);
    setVoucherBonusWanted(false);
  }

  function handleDaySelect(date: string) {
    if (date !== selectedDate) {
      setSelectedDate(date);
      setSelectedTime("");
      setSlotTaken(false);
    }
    setStep(4);
  }

  async function runReturningEmailCheck(email: string) {
    const trimmed = email.trim();
    if (!EMAIL_REGEX.test(trimmed)) {
      setIsReturningCustomer(null);
      setCheckingReturningEmail(false);
      return;
    }
    const seq = ++emailCheckSeqRef.current;
    setCheckingReturningEmail(true);
    const { data, error } = await supabase.rpc("public_is_returning", { p_email: trimmed });
    if (emailCheckSeqRef.current !== seq) return;
    setCheckingReturningEmail(false);
    if (error) {
      setIsReturningCustomer(false);
      return;
    }
    setIsReturningCustomer(data === true);
  }

  /** Shared exit for a refused code - `msg` explains why, when a reason helps. */
  function rejectPromo(msg: string) {
    setPromoStatus("invalid");
    setAppliedPromoCode(null);
    setPromoKind("none");
    setPromoErrorMsg(msg);
  }

  async function handleApplyPromo() {
    const raw = promoCode.trim();
    setPromoErrorMsg(null);
    if (!raw) {
      setPromoStatus("idle");
      setAppliedPromoCode(null);
      setPromoKind("none");
      return;
    }

    // Student code - −20%, first treatment only. The student ID itself is checked
    // at the studio; all we can verify here is that this email has never booked.
    if (isStudentPromoCode(raw)) {
      if (linkPromo) {
        rejectPromo(`${giftOn ? "Već imaš nausnice gratis" : `Već imaš popust −${LINK_DISCOUNT_PCT}%`}. Popusti se ne sabiraju.`);
        return;
      }
      const email = form.email.trim();
      if (!EMAIL_REGEX.test(email)) {
        rejectPromo("Unesi svoj email pa primeni kod.");
        return;
      }
      setCheckingPromo(true);
      const { data, error } = await supabase.rpc("public_is_returning", { p_email: email });
      setCheckingPromo(false);
      if (error) {
        rejectPromo("Provera koda nije uspela. Pokušaj ponovo.");
        return;
      }
      if (data === true) {
        rejectPromo("Studentski popust važi samo za prvi tretman.");
        return;
      }
      setPromoStatus("valid");
      setAppliedPromoCode(STUDENT_PROMO_CODE);
      setPromoKind("student");
      // Raised by hand - the index-card warning matters more than any step notice.
      setActiveNotice("student");
      return;
    }

    // Bundle code - redeeming a pre-paid follow-up session (price 0).
    // `ils-` promo codes are rejected here on purpose (admin-only, see above).
    const bundle = parseBundlePromo(raw);
    if (bundle && !bundle.redeem) {
      const email = form.email.trim();
      if (!EMAIL_REGEX.test(email)) {
        rejectPromo("Nevažeći promo kod.");
        return;
      }
      setCheckingPromo(true);
      // Pre-paid sessions still free for this email + code (0 = no such
      // purchase, or every session of the bundle is already booked).
      const { data: left, error } = await supabase.rpc("bundle_sessions_left", {
        p_email: email, p_code: raw, p_location: studio.id,
      });
      setCheckingPromo(false);
      if (error) {
        rejectPromo("Provera koda nije uspela. Pokušaj ponovo.");
        return;
      }
      if (!left || left <= 0) {
        rejectPromo("Nevažeći kod ili su svi tretmani iz paketa već zakazani.");
        return;
      }
      setPromoStatus("valid");
      setAppliedPromoCode(raw.toLowerCase());
      setPromoKind("bundle_redeem");
      return;
    }

    // A friend's code (−10% on a new client's first treatment) or a referral
    // reward (−10%, only for the email it was issued to) - lib/referral.ts.
    if (!isIlsPromoCode(raw) && looksLikeReferralCode(raw)) {
      if (linkPromo) {
        rejectPromo(`${giftOn ? "Već imaš nausnice gratis" : `Već imaš popust −${LINK_DISCOUNT_PCT}%`}. Popusti se ne sabiraju.`);
        return;
      }
      const email = form.email.trim();
      if (!EMAIL_REGEX.test(email)) {
        rejectPromo("Unesi svoj email pa primeni kod.");
        return;
      }
      setCheckingPromo(true);
      const { data, error } = await supabase.rpc("public_referral_check", {
        p_code: raw, p_email: email, p_phone: form.phone.trim() || null,
      });
      setCheckingPromo(false);
      const r = data as ReferralCheck | null;
      if (error || !r) {
        rejectPromo("Provera koda nije uspela. Pokušaj ponovo.");
        return;
      }
      if (r.status !== "ok") {
        rejectPromo(referralRejectMessage(r.status));
        return;
      }
      setPromoStatus("valid");
      setAppliedPromoCode(r.kind === "referral" ? `ref-${r.code}` : r.code);
      setPromoKind(r.kind);
      setReferralFrom(r.kind === "referral" ? r.from : null);
      return;
    }

    rejectPromo("Nevažeći promo kod.");
  }

  async function handleSubmit() {
    if (submitLockRef.current) return;
    // Validate – highlight empty required fields instead of blocking silently
    const errors = {
      name: !form.name.trim(),
      email: !EMAIL_REGEX.test(form.email.trim()),
      phone: !isValidPhone(form.phone),
      policy: !acceptedPolicy,
    };
    setFieldErrors(errors);
    if (errors.name || errors.email || errors.phone || errors.policy) {
      // On a phone the field at fault is often under the keyboard or the
      // sticky button - bring it into view so the tap visibly does something.
      const first = (["name", "email", "phone", "policy"] as const).find((k) => errors[k]);
      const el = document.getElementById(`bm-${first}`);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    if (!selectedDate || !selectedTime) {
      setStep(selectedDate ? 4 : 3);
      return;
    }

    trackFunnel("submit", studioId);
    submitLockRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    try {
      if (!studioId) { setStep("location"); return; }
      await submitBooking(studioId);
    } catch (err) {
      console.error("[booking] submit failed:", err);
      setSubmitError("Greška pri zakazivanju. Proverite internet konekciju i pokušajte ponovo.");
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  }

  /** The promo code and admin note recorded with a booking - or a waitlist request, for the staff. */
  function bookingRecord(): { promo: string | null; notes: string | null } {
    if (voucherActive && voucher) {
      const used = [
        voucherSessionOn ? `${(voucher.sessions ?? 0) - voucher.sessionsLeft + 1}. tretman od ${voucher.sessions} (${voucher.regions.join(" + ")})` : null,
        voucherDrawn > 0 ? `${formatPrice(voucherDrawn)} RSD sa iznosa (ostaje ${formatPrice(voucher.balance - voucherDrawn)})` : null,
        voucherBonusOn && voucher.bonus ? `gratis ${voucher.bonus}` : null,
      ].filter(Boolean).join(" + ");
      return {
        promo: voucherPromo,
        notes: `🎁 Paketić br. ${voucher.orderNo}: ${used} · ` +
          (voucherPrice > 0 ? `doplata ${formatPrice(voucherPrice)} RSD` : "ne naplaćuje se"),
      };
    }
    if (bundleActive) {
      return {
        promo: bundlePurchaseCode(bundleSize!, bundleDeal!.finalTotal),
        notes:
          `Paket ${bundleSize}× - ukupno ${formatPrice(bundleDeal!.finalTotal)} RSD ` +
          `(ušteda ${formatPrice(bundleDeal!.savings)} RSD)` +
          (linkOnBundle ? ` · uračunat popust −${LINK_DISCOUNT_PCT}% (${linkCode})` : ""),
      };
    }
    if (redeemActive) {
      return { promo: bundleRedeemCode(appliedPromoCode!), notes: `Iskorišćen tretman iz paketa ${appliedPromoCode}` };
    }
    if (studentActive) {
      return { promo: STUDENT_PROMO_CODE, notes: "STUDENTSKI POPUST −20% - proveri indeks pri dolasku!" };
    }
    if (referralActive) {
      return {
        promo: appliedPromoCode,
        notes: promoKind === "referral"
          ? `Preporuka: −${REFERRAL_DISCOUNT_PCT}% (kod drugarice ${referralFrom ?? ""})`.trim()
          : `Nagrada za preporuku: −${REFERRAL_DISCOUNT_PCT}%`,
      };
    }
    if (linkActive) return { promo: linkCode, notes: null };
    if (giftActive) return { promo: GIFT_PROMO_CODE, notes: null };
    return { promo: null, notes: null };
  }

  /** The treatments as the confirmation email lists them - names and single-session prices. */
  function emailServices(): { name: string; price: number }[] {
    return [
      ...paidServices.map((s) => ({ name: s.name, price: s.price })),
      ...(giftInBasket ? [{ name: "Nausnice (gratis)", price: 0 }] : []),
    ];
  }

  async function submitBooking(locationId: LocationId) {
    const nameTrim  = form.name.trim();
    const emailTrim = form.email.trim();
    const phoneTrim = form.phone.trim();

    // Resolve the recorded promo code, prices and admin note for this booking.
    const { promo: promoForRecord, notes: notesForRecord } = bookingRecord();
    const listForSubmit  = listTotal;
    const finalForSubmit = finalPrice;

    // Same details as a previous (possibly lost) attempt → same id, so a retry
    // can never create a second reservation.
    const bookingKey = JSON.stringify([
      locationId, selectedDate, selectedTime, emailTrim.toLowerCase(), nameTrim, phoneTrim,
      [...selectedIds].sort(), promoForRecord,
    ]);
    if (pendingBookingRef.current?.key !== bookingKey) {
      pendingBookingRef.current = { key: bookingKey, id: safeUUID() };
    }
    const reservationId = pendingBookingRef.current.id;

    // The database does every check under a per-day lock - free slot, working
    // hours, promo validity, first-visit consultation - then saves the booking
    // and its regions together. Two clients can never get the same time.
    const { data, error } = await supabase.rpc("public_create_booking", {
      p_id:            reservationId,
      p_name:          nameTrim,
      p_email:         emailTrim,
      p_phone:         phoneTrim,
      p_customer_note: customerNote.trim() || null,
      p_date:          selectedDate,
      p_start_time:    `${selectedTime}:00`,
      p_service_ids:   selectedIds,
      p_promo_code:    promoForRecord,
      p_notes:         notesForRecord,
      p_location:      locationId,
    });

    if (error || !data) {
      console.error("[booking] create failed:", error);
      setSubmitError("Greška pri zakazivanju. Proverite internet konekciju i pokušajte ponovo.");
      return;
    }

    const result = data as {
      status: "ok" | "slot_taken" | "too_late" | "invalid_promo" | "invalid_input";
      reason?: string;
      end_time?: string;
      total_duration?: number;
      returning?: boolean;
    };

    if (result.status === "slot_taken" || result.status === "too_late") {
      sendBackToTimes();
      return;
    }
    if (result.status === "invalid_promo" && result.reason === "bundles_full") {
      // That month's packages filled up while the form was open. Nothing was
      // saved: the same day and time stay, now as a single session, and the
      // client sees the new price and confirms once more.
      const month = selectedDate.slice(0, 7);
      setClosedBundleMonths((prev) => (prev?.includes(month) ? prev : [...(prev ?? []), month]));
      setBundleMonthsReloadKey((k) => k + 1);
      setBookingMode("single");
      setBundleSize(null);
      setSubmitError(
        `Paketi za ${SR_MONTHS[Number(month.slice(5, 7)) - 1]} su se upravo popunili. ` +
        "Termin je sada pojedinačan tretman - proveri cenu i potvrdi ponovo.",
      );
      return;
    }
    if (result.status === "invalid_promo" && (result.reason === "gift_used" || result.reason === "gift_invalid")) {
      // Used (or cancelled) meanwhile - read it again; the price on screen follows.
      setVoucherReloadKey((k) => k + 1);
      setSubmitError("Paketić ne pokriva ovaj termin - možda je u međuvremenu iskorišćen. Proveri cenu i potvrdi ponovo.");
      return;
    }
    if (result.status === "invalid_promo") {
      rejectPromo(
        result.reason === "student_not_first"
          ? "Studentski popust važi samo za prvi tretman."
          : result.reason === "bundle_used"
            ? "Svi tretmani iz ovog paketa su već zakazani."
            : /^(ref|reward)_/.test(result.reason ?? "")
              ? referralRejectMessage(result.reason)
              : "Nevažeći promo kod.",
      );
      setSubmitError("Promo kod nije prihvaćen - ukloni ga ili unesi drugi.");
      return;
    }
    if (result.status !== "ok") {
      setSubmitError("Proverite unete podatke i pokušajte ponovo.");
      return;
    }

    const returningSubmit        = result.returning === true;
    const durationForReservation = result.total_duration ?? reservationDuration;
    const endTime = result.end_time ?? minutesToTime(timeToMinutes(selectedTime) + durationForReservation);

    pendingBookingRef.current = null;
    invalidateBusy(); // this booking just changed the calendar
    // Tells the email route which reservation this is (checked against the database).
    const bookingRefValue = reservationId.slice(-8).toUpperCase();
    // The staff writing a caller in (/cekanje) are no visitors - no source, no analytics.
    const byStaff = isAdminPath(window.location.pathname);

    fetch("/api/booking-confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // keepalive: the confirmation still goes out if the client closes the tab right away.
      keepalive: true,
      body: JSON.stringify({
        customer_name:    nameTrim,
        customer_email:   emailTrim,
        customer_phone:   phoneTrim || null,
        date:             selectedDate,
        start_time:       selectedTime,
        end_time:         endTime,
        services:         emailServices(),
        total_duration:   durationForReservation,
        with_consultation: !returningSubmit,
        total_price:      listForSubmit,
        discounted_price: finalForSubmit,
        promo_code:       promoForRecord ?? "redovna cena",
        bundle_sessions:  bundleActive ? bundleSize : null,
        bundle_code:      bundleActive ? promoForRecord : null,
        booking_ref:      bookingRefValue,
        /* Where the client first came from (lib/attribution.ts) - saved with the reservation. */
        attribution:      byStaff ? undefined : readAttribution() ?? undefined,
        /* The email takes the studio from the saved reservation - these are informational. */
        location:         locationId,
        location_name:    studio.name,
        location_address: fullAddress(studio),
      }),
    }).catch(() => {});

    setIsReturningCustomer(returningSubmit);

    const usdValue = +(finalForSubmit / 102).toFixed(2);
    // Browser Pixel + server-side CAPI share one eventID for deduplication.
    trackEvent(
      "Purchase",
      {
        email: emailTrim,
        phone: phoneTrim || undefined,
        value: usdValue,
        currency: "USD",
        fbclid: fbclidRef.current || undefined,
      },
      { value: usdValue, currency: "USD" },
    );
    // GA4's key event for a booked term, at the same moment (lib/ga4.ts).
    if (!byStaff) {
      trackGa4("purchase", {
        transaction_id: reservationId,
        value: finalForSubmit,
        currency: "RSD",
        studio: locationId,
        new_customer: !returningSubmit,
      });
    }
    // A session from an already-paid bundle is no new sale - the bundle
    // booking was the conversion. Same for a gift box: its order was the sale.
    if (!redeemActive && !voucherActive) {
      afterPaint(() => trackGoogleAdsBooking({
        reservationId,
        value: finalForSubmit,
        email: emailTrim,
        phone: phoneTrim || undefined,
        newCustomer: !returningSubmit,
      }));
    }

    setStep("success");
  }

  /** The picked time was taken (or passed) while the form was open. */
  function sendBackToTimes() {
    invalidateBusy();
    setSelectedTime("");
    setSlotTaken(true);
    setSlotsReloadKey((k) => k + 1);
    setStep(4);
  }

  function handleAddToCart() {
    trackEvent("AddToCart", { fbclid: fbclidRef.current || undefined });
    // Packages full for every day in the window: nothing to choose, straight to the date.
    // Packages full for every day, or a gift box's visit: straight to the date.
    if (!plansOffered) { handleSelectSingle(); return; }
    setStep("plan");
  }

  function handleSelectSingle() {
    setBookingMode("single");
    setBundleSize(null);
    setStep(3);
  }

  function handleSelectBundle(size: number) {
    setBookingMode("bundle");
    setBundleSize(size);
    // The free earrings are single-session too: the card was priced without them, so they leave.
    if (giftOn) chooseGift(false);
    // A bundle is paid in full upfront - drop any single-session promo.
    setPromoCode(""); setPromoStatus("idle"); setAppliedPromoCode(null); setPromoKind("none"); setPromoErrorMsg(null);
    setStep(3);
  }

  function handleInitiateCheckout() {
    trackEvent("InitiateCheckout", { fbclid: fbclidRef.current || undefined });
    setStep(5);
  }

  function handleTimeSelect(slot: string) {
    setSelectedTime(slot);
    setSlotTaken(false);
    handleInitiateCheckout();
  }

  // ── Lista čekanja ─────────────────────────────────────────────────────────
  function openWaitlist(from: 3 | 4) {
    setWaitBack(from);
    setWaitDays(from === 4 && selectedDate ? [selectedDate] : []);
    setWaitWindow(WAIT_PRESETS[0].window);
    setFieldErrors({ name: false, email: false, phone: false, policy: false });
    setWaitReturningError(false);
    setWaitError(null);
    setWaitBusy(null);
    setStep("waitDays");
  }

  function toggleWaitDay(date: string) {
    setWaitDays((d) => (d.includes(date) ? d.filter((x) => x !== date) : [...d, date]));
  }

  /** A term already free in the window: book it the usual way. */
  function pickFreeFromWaitlist(date: string, time: string) {
    setSelectedDate(date);
    setSelectedTime(time);
    setSlotTaken(false);
    handleInitiateCheckout();
  }

  /**
   * Writes the request down - nothing is booked: the staff see it in /cekanje,
   * returning clients first, and call.
   */
  async function handleWaitlistSubmit() {
    if (submitLockRef.current || !studioId) return;
    if (waitDays.length === 0) { setStep("waitDays"); return; }
    // The same checks as a booking (handleSubmit), plus "were you here before".
    const errors = {
      name: !form.name.trim(),
      email: !EMAIL_REGEX.test(form.email.trim()),
      phone: !isValidPhone(form.phone),
      policy: !acceptedPolicy,
    };
    setFieldErrors(errors);
    setWaitReturningError(waitReturning === null);
    // In the order of the form.
    const first = (["name", "email", "phone", "returning", "policy"] as const)
      .find((k) => (k === "returning" ? waitReturning === null : errors[k]));
    if (first) {
      const el = document.getElementById(`bm-${first}`);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }

    // Shared with the booking: the modal will not close while the request is on its way.
    submitLockRef.current = true;
    setWaitSubmitting(true);
    setWaitError(null);
    const { promo, notes } = bookingRecord();
    try {
      const { data, error } = await supabase.rpc("public_waitlist_join", {
        p_location:      studioId,
        p_name:          form.name.trim(),
        p_email:         form.email.trim(),
        p_phone:         form.phone.trim(),
        p_customer_note: customerNote.trim() || null,
        p_service_ids:   selectedIds,
        p_promo_code:    promo,
        p_notes:         notes,
        p_services:      emailServices(),
        p_list_price:    Math.round(listTotal),
        p_dates:         [...waitDays].sort(),
        p_from_min:      waitWindow.from,
        p_to_min:        waitWindow.to,
        p_returning:     waitReturning!,
      });
      const status = (data as { status?: string } | null)?.status;
      if (error || !status) {
        console.error("[waitlist] join failed:", error);
        setWaitError("Prijava nije uspela. Proveri internet i pokušaj ponovo.");
      } else if (status === "too_many") {
        setWaitError("Već imaš tri prijave na listi čekanja za ovaj studio - javićemo ti se čim se oslobodi termin.");
      } else if (status !== "ok") {
        setWaitError("Proveri unete podatke i pokušaj ponovo.");
      } else {
        setStep("waitlisted");
        // The studio's Telegram group hears about it (n8n). Never holds up or
        // fails the sign-up; keepalive lets it finish if the tab closes.
        const id = (data as { id?: string }).id;
        if (id) {
          void fetch("/api/waitlist-notify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id }),
            keepalive: true,
          }).catch(() => {});
        }
      }
    } catch (err) {
      console.error("[waitlist] join failed:", err);
      setWaitError("Prijava nije uspela. Proveri internet i pokušaj ponovo.");
    } finally {
      submitLockRef.current = false;
      setWaitSubmitting(false);
    }
  }

  /** The way onto the waitlist, under the days and under the times. `full`: nothing left to pick. */
  function waitlistEntry(from: 3 | 4, full: boolean) {
    return (
      <button
        type="button"
        onClick={() => openWaitlist(from)}
        className="flex items-center gap-3 w-full p-3.5 sm:p-5 rounded-xl sm:rounded-2xl border-2 border-dashed text-left cursor-pointer transition-colors hover:bg-foreground/3"
        style={{ borderColor: `${accent.hex}55` }}
      >
        <CalendarClock size={20} className="shrink-0" style={{ color: accent.hex }} />
        <span className="flex-1 min-w-0">
          <span className="block text-sm sm:text-base font-semibold font-poppins text-foreground">Prijavi se na listu čekanja</span>
          <span className="block text-xs sm:text-sm font-poppins text-foreground/55 mt-0.5 leading-snug">
            {full
              ? "Svi termini su popunjeni - javićemo ti se kad se oslobodi termin koji ti odgovara."
              : "Ukoliko ti ne odgovara nijedan termin - javićemo ti se kad se oslobodi."}
          </span>
        </span>
        <ChevronRight size={18} className="shrink-0 text-foreground/35" aria-hidden="true" />
      </button>
    );
  }

  if (!isOpen) return null;

  // The gender screen is skipped when the gender is preset, and the plan screen
  // when packages are full, so a skipped screen takes no share.
  const flow = STEP_ORDER.filter((s) => !(s === 1 && presetGender) && !(s === "plan" && !plansOffered));
  // The waitlist's screens fill the line like the day, time and details steps.
  const flowIdx = flow.indexOf(step === "waitDays" ? 3 : step === "waitTime" ? 4 : step === "waitForm" ? 5 : step);
  const progress = flowIdx === -1 ? 1 : (flowIdx + 1) / (flow.length + 1);

  /**
   * The details screen - one for a booking (step 5) and for the waitlist
   * ("waitForm"): name, email, phone, health note, promo or package code, the
   * price and the terms. The waitlist asks "were you here before" instead of
   * the code and the price - the staff settle those when they call.
   */
  function contactForm(mode: "book" | "wait") {
    const wait = mode === "wait";
    /** Less than 24 h to the term: free cancellation is already past (sql/client_cancel.sql). */
    const shortNotice = !wait && !!selectedDate && !!selectedTime &&
      new Date(`${selectedDate}T${selectedTime}:00`).getTime() - Date.now() < 24 * 60 * 60 * 1000;
    return (
        // Personal + health data: always masked in Clarity recordings.
        <div className="flex flex-col gap-4 sm:gap-6" data-clarity-mask="true">
          {/* What is being booked (or waited for) - the last screen shows it's nearly done. */}
          {(wait ? waitDays.length > 0 : selectedDate && selectedTime) && (
            <div className="flex items-center gap-3 px-3.5 sm:px-5 py-2.5 sm:py-3.5 rounded-xl sm:rounded-2xl border" style={{ borderColor: `${accent.hex}33`, backgroundColor: `${accent.hex}0D` }}>
              {wait
                ? <CalendarClock size={18} className="shrink-0" style={{ color: accent.hex }} />
                : <CalendarCheck size={18} className="shrink-0" style={{ color: accent.hex }} />}
              <p className="text-xs sm:text-sm font-poppins text-foreground/80 leading-snug">
                <span className="font-semibold text-foreground">
                  {wait ? daysLabel(waitDays) : `${formatDateShort(selectedDate)} u ${selectedTime}`}
                </span>
                <span className="text-foreground/50">
                  {" · "}{wait ? `${windowLabel(waitWindow.from, waitWindow.to)} · ` : ""}{studio.name}
                </span>
              </p>
            </div>
          )}

          <div>
            <label htmlFor="bm-name" className="block text-xs sm:text-sm text-foreground/50 font-poppins mb-1 sm:mb-1.5">Ime i prezime *</label>
            <input
              id="bm-name"
              name="name"
              type="text"
              autoComplete="name"
              autoCapitalize="words"
              enterKeyHint="next"
              placeholder="Ana Marković"
              value={form.name}
              onChange={(e) => { setForm((p) => ({ ...p, name: e.target.value })); setFieldErrors((p) => ({ ...p, name: false })); }}
              className={`w-full px-4 sm:px-5 py-3 sm:py-3.5 rounded-xl sm:rounded-2xl border-2 focus:outline-none font-poppins text-sm sm:text-base transition-colors ${fieldErrors.name ? "border-red-400/70 bg-red-500/10" : "border-foreground/10"}`}
              onFocus={(e) => { if (!fieldErrors.name) e.target.style.borderColor = accent.hex; }}
              onBlur={(e) => { e.target.style.borderColor = ""; }}
            />
            {fieldErrors.name && <p className="text-xs text-red-400 font-poppins mt-1">Unesite ime i prezime.</p>}
          </div>

          <div>
            <label htmlFor="bm-email" className="block text-xs sm:text-sm text-foreground/50 font-poppins mb-1 sm:mb-1.5">Email *</label>
            <input
              id="bm-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              placeholder="ana@primer.rs"
              value={form.email}
              onChange={(e) => {
                emailCheckSeqRef.current += 1;
                setForm((p) => ({ ...p, email: e.target.value }));
                setFieldErrors((p) => ({ ...p, email: false }));
                setIsReturningCustomer(null);
                // Student & bundle codes were verified against the old email.
                if (promoKind !== "none" || promoStatus === "invalid") {
                  setPromoStatus("idle");
                  setAppliedPromoCode(null);
                  setPromoKind("none");
                  setPromoErrorMsg(null);
                }
              }}
              className={`w-full px-4 sm:px-5 py-3 sm:py-3.5 rounded-xl sm:rounded-2xl border-2 focus:outline-none font-poppins text-sm sm:text-base transition-colors ${fieldErrors.email ? "border-red-400/70 bg-red-500/10" : "border-foreground/10"}`}
              onFocus={(e) => { if (!fieldErrors.email) e.target.style.borderColor = accent.hex; }}
              onBlur={(e) => {
                e.target.style.borderColor = "";
                void runReturningEmailCheck(e.target.value);
              }}
            />
            {fieldErrors.email && <p className="text-xs text-red-400 font-poppins mt-1">Unesite ispravnu email adresu.</p>}
            {checkingReturningEmail && (
              <p className="text-xs text-foreground/45 font-poppins mt-1.5">Proveravamo istoriju zakazivanja…</p>
            )}
            {!checkingReturningEmail && isReturningCustomer === true && (
              <p className="text-xs text-foreground/55 font-poppins mt-1.5">
                😊 Drago nam je što ste opet kod nas.
              </p>
            )}
          </div>

          <div>
            <label htmlFor="bm-phone" className="block text-xs sm:text-sm text-foreground/50 font-poppins mb-1 sm:mb-1.5">Telefon *</label>
            <input
              id="bm-phone"
              name="tel"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              enterKeyHint="next"
              placeholder="065 373 8991"
              value={form.phone}
              onChange={(e) => {
                setForm((p) => ({ ...p, phone: e.target.value }));
                setFieldErrors((p) => ({ ...p, phone: false }));
              }}
              className={`w-full px-4 sm:px-5 py-3 sm:py-3.5 rounded-xl sm:rounded-2xl border-2 focus:outline-none font-poppins text-sm sm:text-base transition-colors ${fieldErrors.phone ? "border-red-400/70 bg-red-500/10" : "border-foreground/10"}`}
              onFocus={(e) => { if (!fieldErrors.phone) e.target.style.borderColor = accent.hex; }}
              onBlur={(e) => { e.target.style.borderColor = ""; }}
            />
            {fieldErrors.phone && <p className="text-xs text-red-400 font-poppins mt-1">Unesite ispravan broj telefona.</p>}
          </div>

          {/* Waitlist: were they here before? Returning clients are called first (/cekanje). */}
          {wait && (
            <div>
              <p className="text-xs sm:text-sm text-foreground/50 font-poppins mb-1 sm:mb-1.5">Da li si već bio/bila kod nas? *</p>
              <div
                id="bm-returning"
                tabIndex={-1}
                role="radiogroup"
                aria-label="Da li si već bio/bila kod nas?"
                className="grid grid-cols-2 gap-2 sm:gap-3 focus:outline-none"
              >
                {([
                  {
                    value: true,
                    title: gender === "muskarci" ? "Već sam bio na tretmanu"
                      : gender === "zene" ? "Već sam bila na tretmanu"
                      : "Već sam bio/bila na tretmanu",
                  },
                  { value: false, title: "Prvi put dolazim" },
                ] as const).map((o) => {
                  const on = waitReturning === o.value;
                  return (
                    <button
                      key={o.title}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => { setWaitReturning(o.value); setWaitReturningError(false); }}
                      className={`flex items-center gap-2.5 text-left p-3 sm:p-4 rounded-xl sm:rounded-2xl border-2 cursor-pointer transition-colors ${
                        on ? "" : waitReturningError ? "border-red-400/70 bg-red-500/10" : "border-foreground/10 hover:border-foreground/25"
                      }`}
                      style={on ? { borderColor: accent.hex, backgroundColor: `${accent.hex}1A` } : undefined}
                    >
                      <span
                        className={`shrink-0 w-5 h-5 rounded-full border-2 flex items-center justify-center ${on ? "" : "border-foreground/25"}`}
                        style={on ? { borderColor: accent.hex } : undefined}
                        aria-hidden="true"
                      >
                        {on && <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: accent.hex }} />}
                      </span>
                      <span className="text-sm sm:text-base font-semibold font-poppins leading-snug" style={on ? { color: accent.hex } : undefined}>
                        {o.title}
                      </span>
                    </button>
                  );
                })}
              </div>
              {waitReturningError && <p className="text-xs text-red-400 font-poppins mt-1">Izaberi jednu od dve opcije.</p>}
            </div>
          )}

          <div>
            <label htmlFor="bm-note" className="block text-xs sm:text-sm text-foreground/50 font-poppins mb-1 sm:mb-1.5">Zdravstvena napomena <span className="text-foreground/35">(opcionalno)</span></label>
            <textarea
              id="bm-note"
              name="note"
              autoComplete="off"
              value={customerNote}
              onChange={(e) => setCustomerNote(e.target.value)}
              placeholder="Hronične bolesti, alergije ili lekovi"
              rows={2}
              maxLength={500}
              className="w-full px-4 sm:px-5 py-2.5 sm:py-3.5 rounded-xl sm:rounded-2xl border-2 border-foreground/10 focus:outline-none font-poppins text-sm sm:text-base transition-colors resize-none"
              onFocus={(e) => (e.target.style.borderColor = accent.hex)}
              onBlur={(e) => (e.target.style.borderColor = "")}
            />
          </div>

          {/* Promo / bundle code - hidden while buying a bundle (mutually exclusive), and on the waitlist */}
          {!wait && !bundleActive && !voucherActive && (
            <div>
              <p className="text-xs sm:text-sm font-semibold tracking-widest text-foreground/40 font-poppins mb-2">PROMO ILI KOD PAKETA</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  name="promo"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="done"
                  placeholder="Unesi kod"
                  aria-label="Promo ili kod paketa"
                  value={promoCode}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    if (promoCode.trim() && !checkingReturningEmail && !checkingPromo) void handleApplyPromo();
                  }}
                  onChange={(e) => {
                    setPromoCode(e.target.value);
                    setPromoStatus("idle");
                    setAppliedPromoCode(null);
                    setPromoKind("none");
                    setPromoErrorMsg(null);
                  }}
                  disabled={checkingReturningEmail || checkingPromo}
                  className="flex-1 min-w-0 px-4 sm:px-5 py-3 sm:py-3.5 rounded-xl sm:rounded-2xl border-2 border-foreground/10 focus:outline-none font-poppins text-sm sm:text-base transition-colors disabled:opacity-60"
                  onFocus={(e) => (e.target.style.borderColor = accent.hex)}
                  onBlur={(e) => (e.target.style.borderColor = "")}
                />
                <button
                  type="button"
                  onClick={handleApplyPromo}
                  disabled={!promoCode.trim() || checkingReturningEmail || checkingPromo}
                  className="shrink-0 px-4 sm:px-7 py-3 sm:py-3.5 rounded-xl sm:rounded-2xl text-sm sm:text-base font-semibold tracking-wide font-poppins bm-metal transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  style={{ backgroundColor: accent.hex }}
                >
                  {checkingPromo ? "…" : "Primeni"}
                </button>
              </div>
              {!promoCode && promoKind === "none" && isReturningCustomer !== true && !linkPromo && (
                <button
                  type="button"
                  onClick={() => { setPromoCode(STUDENT_PROMO_CODE); setPromoStatus("idle"); setPromoErrorMsg(null); }}
                  className="mt-2 text-xs sm:text-sm font-poppins text-foreground/45 hover:text-foreground/70 underline underline-offset-2 cursor-pointer transition-colors"
                >
                  Student? −20% na prvi tretman
                </button>
              )}
              {referralActive && (
                <p className="text-xs sm:text-sm text-emerald-400 font-poppins mt-2">
                  {promoKind === "referral"
                    ? `Kod drugarice${referralFrom ? ` ${referralFrom}` : ""} - −${REFERRAL_DISCOUNT_PCT}% na prvi tretman.`
                    : `Poklon za preporuku - −${REFERRAL_DISCOUNT_PCT}% na ovaj tretman.`}
                </p>
              )}
              {promoStatus === "valid" && redeemActive && (
                <p className="text-xs text-emerald-400 font-poppins mt-2">
                  Paket potvrđen - ovaj tretman je već plaćen. Cena: 0 RSD.
                </p>
              )}
              {/* Deliberately amber, not green: the discount is conditional and
                  the condition is the whole point of the message. */}
              {studentActive && (
                <div className="flex items-start gap-2.5 mt-2 p-3 sm:p-3.5 rounded-xl bg-amber-400/10 border-2 border-amber-400/50">
                  <AlertCircle size={18} className="text-amber-400 shrink-0 mt-px" />
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-bold font-poppins text-amber-200">
                      Studentski popust −20% primenjen
                    </p>
                    <p className="text-[11px] sm:text-xs font-poppins text-amber-300 leading-snug mt-0.5">
                      Obavezno ponesi indeks na tretman. Bez indeksa popust ne važi i plaćaš punu cenu.
                    </p>
                  </div>
                </div>
              )}
              {promoStatus === "invalid" && (
                <p className="text-xs text-red-400 font-poppins mt-2">
                  {promoErrorMsg ?? "Nevažeći promo kod."}
                </p>
              )}
            </div>
          )}

          {/* Price summary with savings */}
          {!wait && selectedIds.length > 0 && (
            <div className="rounded-2xl sm:rounded-3xl bg-foreground/4 p-4 sm:p-6">
              <p className="text-[10px] sm:text-xs font-semibold tracking-widest text-foreground/40 font-poppins mb-2 sm:mb-3">PREGLED CENE</p>
              {/* Selected regions */}
              <div className="mb-3">
                {paidServices.map((s) => (
                  <div key={s.id} className="flex justify-between items-center py-0.5">
                    <span className="text-xs sm:text-sm font-poppins text-foreground/60">{s.name}</span>
                    <span className="text-xs sm:text-sm font-poppins text-foreground/40">{formatPrice(s.price)} RSD</span>
                  </div>
                ))}
                {giftInBasket && (
                  <div className="flex justify-between items-center py-0.5">
                    <span className="text-xs sm:text-sm font-poppins text-foreground/60">Nausnice</span>
                    <span className="text-xs sm:text-sm font-poppins font-semibold text-emerald-300">Gratis</span>
                  </div>
                )}
                {bundleActive && (
                  <div className="flex justify-between items-center py-0.5 mt-1">
                    <span className="text-xs sm:text-sm font-poppins text-foreground/60 font-semibold">Paket - {bundleSize} tretmana</span>
                    <span className="text-xs sm:text-sm font-poppins text-foreground/40">× {bundleSize}</span>
                  </div>
                )}
              </div>
              <div className="border-t border-foreground/10 pt-2.5">
                <div className="flex justify-between items-center">
                  <span className="text-sm sm:text-base font-poppins text-foreground/50">
                    {bundleActive ? `Redovna cena (${bundleSize}×)` : "Redovna cena"}
                  </span>
                  <span className={`text-sm sm:text-base font-poppins font-semibold ${voucherActive || bundleActive || redeemActive || studentActive || referralActive || linkActive || giftActive ? "text-foreground/40 line-through" : "font-bold text-foreground"}`}>
                    {formatPrice(listTotal)} RSD
                  </span>
                </div>
                {studentActive && (
                  <div className="flex justify-between items-center mt-1.5">
                    <span className="flex items-center gap-2 text-sm sm:text-base font-poppins text-foreground/85 font-semibold">Studentska cena<span className="text-[10px] sm:text-xs font-poppins font-semibold text-emerald-300 bg-emerald-400/15 rounded-full px-2 py-0.5">−20%</span></span>
                    <span className="text-base sm:text-lg font-poppins font-bold text-foreground">{formatPrice(finalPrice)} RSD</span>
                  </div>
                )}
                {referralActive && (
                  <div className="flex justify-between items-center mt-1.5">
                    <span className="flex items-center gap-2 text-sm sm:text-base font-poppins text-foreground/85 font-semibold">{promoKind === "referral" ? "Poklon drugarice" : "Tvoj poklon"}<span className="text-[10px] sm:text-xs font-poppins font-semibold text-emerald-300 bg-emerald-400/15 rounded-full px-2 py-0.5">−{REFERRAL_DISCOUNT_PCT}%</span></span>
                    <span className="text-base sm:text-lg font-poppins font-bold text-foreground">{formatPrice(finalPrice)} RSD</span>
                  </div>
                )}
                {giftActive && (
                  <div className="flex justify-between items-center mt-1.5">
                    <span className="flex items-center gap-2 text-sm sm:text-base font-poppins text-foreground/85 font-semibold">Cena<span className="text-[10px] sm:text-xs font-poppins font-semibold text-emerald-300 bg-emerald-400/15 rounded-full px-2 py-0.5">Nausnice gratis</span></span>
                    <span className="text-base sm:text-lg font-poppins font-bold text-foreground">{formatPrice(finalPrice)} RSD</span>
                  </div>
                )}
                {linkActive && (
                  <div className="flex justify-between items-center mt-1.5">
                    <span className="flex items-center gap-2 text-sm sm:text-base font-poppins text-foreground/85 font-semibold">Cena sa popustom<span className="text-[10px] sm:text-xs font-poppins font-semibold text-emerald-300 bg-emerald-400/15 rounded-full px-2 py-0.5">−{LINK_DISCOUNT_PCT}%</span></span>
                    <span className="text-base sm:text-lg font-poppins font-bold text-foreground">{formatPrice(finalPrice)} RSD</span>
                  </div>
                )}
                {bundleActive && (
                  <div className="flex justify-between items-center mt-1.5">
                    <span className="flex items-center gap-2 text-sm sm:text-base font-poppins text-foreground/85 font-semibold">Cena paketa<span className="text-[10px] sm:text-xs font-poppins font-semibold text-emerald-300 bg-emerald-400/15 rounded-full px-2 py-0.5">−{bundleDeal!.pct}%</span></span>
                    <span className="text-base sm:text-lg font-poppins font-bold text-foreground">{formatPrice(finalPrice)} RSD</span>
                  </div>
                )}
                {voucherActive && voucher && (
                  <>
                    <div className="flex justify-between items-center mt-1.5">
                      <span className="flex items-center gap-2 text-sm sm:text-base font-poppins text-foreground/85 font-semibold">
                        <Gift size={15} className="text-emerald-300" /> Plaća paketić
                      </span>
                      <span className="text-sm sm:text-base font-poppins font-semibold text-emerald-300">−{formatPrice(voucherCovered)} RSD</span>
                    </div>
                    <div className="flex justify-between items-center mt-1.5">
                      <span className="text-sm sm:text-base font-poppins text-foreground/85 font-semibold">
                        {voucherPrice > 0 ? "Doplaćuješ u studiju" : "Plaćaš u studiju"}
                      </span>
                      <span className="text-base sm:text-lg font-poppins font-bold text-foreground">{formatPrice(voucherPrice)} RSD</span>
                    </div>
                  </>
                )}
                {redeemActive && (
                  <div className="flex justify-between items-center mt-1.5">
                    <span className="flex items-center gap-2 text-sm sm:text-base font-poppins text-foreground/85 font-semibold">Plaćeno u paketu</span>
                    <span className="text-base sm:text-lg font-poppins font-bold text-foreground">0 RSD</span>
                  </div>
                )}
                {savingsVsList > 0 && !voucherActive && (
                  <div className="flex justify-between items-center mt-2.5 px-3 py-2 rounded-xl bg-emerald-400/10 border border-emerald-400/20">
                    <span className="text-xs sm:text-sm font-poppins font-semibold text-emerald-300">Ušteda</span>
                    <span className="text-sm sm:text-base font-poppins font-bold text-emerald-300">{formatPrice(savingsVsList)} RSD</span>
                  </div>
                )}
                {studentActive && (
                  <p className="text-[11px] sm:text-[13px] font-poppins text-amber-300 font-semibold leading-snug mt-2.5 pt-2.5 border-t border-foreground/8">
                    Ova cena važi uz indeks. Bez njega se naplaćuje {formatPrice(listTotal)} RSD.
                  </p>
                )}
                {bundleActive && (
                  <p className="text-[11px] sm:text-[13px] font-poppins text-foreground/45 leading-snug mt-2.5 pt-2.5 border-t border-foreground/8">
                    {PAYMENT_TERMS}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Booked for less than 24 h ahead - said before the button, not found out later. */}
          {shortNotice && (
            <div className="flex items-start gap-2.5 p-3 sm:p-3.5 rounded-xl bg-amber-400/10 border-2 border-amber-400/50">
              <AlertCircle size={18} className="text-amber-400 shrink-0 mt-px" />
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold font-poppins text-amber-200">Termin je za manje od 24 sata</p>
                <p className="text-[11px] sm:text-xs font-poppins text-amber-300 leading-snug mt-0.5">
                  Za njega besplatno otkazivanje više ne važi: ako ga otkažeš ili ne dođeš, pri sledećem dolasku
                  plaćaš 50% cene tretmana - osim ako je razlog zdravstveni ili hitan slučaj.
                </p>
              </div>
            </div>
          )}

          {/* Terms + privacy policy - explicit consent, required before booking */}
          <div>
            <label
              className={`flex gap-3 sm:gap-4 p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border-2 cursor-pointer transition-colors ${
                fieldErrors.policy ? "border-red-400/70 bg-red-500/10" : "border-foreground/10"
              }`}
            >
              <input
                id="bm-policy"
                type="checkbox"
                checked={acceptedPolicy}
                onChange={(e) => {
                  setAcceptedPolicy(e.target.checked);
                  setFieldErrors((p) => ({ ...p, policy: false }));
                }}
                className="mt-0.5 w-4 h-4 sm:w-5 sm:h-5 shrink-0 cursor-pointer"
                style={{ accentColor: accent.hex }}
              />
              <span className="flex-1 text-xs sm:text-sm md:text-base font-semibold text-foreground/80 font-poppins leading-relaxed">
                Prihvatam uslove korišćenja i politiku privatnosti.
                <span className="block text-[11px] sm:text-xs font-normal text-foreground/50 mt-0.5">
                  {wait
                    ? "Tvoje podatke koristimo samo da te pozovemo kad se oslobodi termin."
                    : shortNotice
                      ? "Do termina je manje od 24h - otkazivanje ili nedolazak se naplaćuju 50%."
                      : "Besplatno otkazivanje ili pomeranje najkasnije 24h pre termina."}
                </span>
              </span>
              <button
                type="button"
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setShowPolicyInfo(true); }}
                className="shrink-0 mt-0.5 text-foreground/35 hover:text-foreground/60 transition-colors cursor-pointer"
                aria-label="Prikaži uslove korišćenja i politiku privatnosti"
              >
                <Info size={16} className="sm:w-5 sm:h-5" />
              </button>
            </label>
            {fieldErrors.policy && (
              <p className="text-xs text-red-400 font-poppins mt-1">Potrebno je prihvatiti uslove korišćenja i politiku privatnosti.</p>
            )}
          </div>

          {/* Terms + privacy summary - large-text modal, opened via the info icon above */}
          {showPolicyInfo && (
            <div
              className="fixed inset-0 z-[60] flex items-center justify-center p-6"
              onClick={() => setShowPolicyInfo(false)}
            >
              <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
              <div
                className="relative bg-[var(--bm-surface)] border border-foreground/10 rounded-2xl shadow-2xl max-w-md w-full p-6"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-4 mb-4">
                  <h3 className="text-xl font-bold font-playfair">Uslovi i privatnost</h3>
                  <button
                    type="button"
                    onClick={() => setShowPolicyInfo(false)}
                    className="w-8 h-8 shrink-0 flex items-center justify-center rounded-full hover:bg-foreground/5 transition-colors cursor-pointer"
                    aria-label="Zatvori"
                  >
                    <X size={18} />
                  </button>
                </div>
                <p className="text-base font-poppins text-foreground/75 leading-relaxed">
                  Termin mogu besplatno da otkažem ili pomerim najkasnije 24 sata pre tretmana.
                  Ako otkažem u poslednja 24 sata <span className="font-semibold text-foreground/90">bez opravdanog razloga</span> ili
                  se ne pojavim, naplaćuje se 50% cene tretmana pri sledećem dolasku. To važi i za termin
                  zakazan manje od 24 sata unapred.
                </p>
                {wait && (
                  <p className="text-base font-poppins text-foreground/75 leading-relaxed mt-4">
                    Prijava na listu čekanja ne zakazuje termin. Kad se oslobodi termin koji mi odgovara, studio
                    me zove, a termin važi tek kad ga potvrdim.
                  </p>
                )}
                <p className="text-sm font-poppins text-foreground/50 leading-snug mt-4">
                  Bolest, povreda ili hitan slučaj se ne naplaćuju - samo nas obavestite i naći ćemo novi termin.
                </p>
                <p className="text-base font-poppins text-foreground/75 leading-relaxed mt-4">
                  Vaše ime, telefon i email koristimo za zakazivanje i komunikaciju u vezi sa
                  terminom. Vaše podatke ne prodajemo.
                </p>
                <div className="flex flex-wrap gap-x-5 gap-y-2 mt-5 text-sm font-poppins font-semibold">
                  <a
                    href="/uslovi-koriscenja#uslovi"
                    target="_blank"
                    rel="noopener"
                    className="underline underline-offset-4 decoration-foreground/25 hover:decoration-foreground/60 transition-colors"
                    style={{ color: accent.hex }}
                  >
                    Uslovi korišćenja
                  </a>
                  <a
                    href="/uslovi-koriscenja#privatnost"
                    target="_blank"
                    rel="noopener"
                    className="underline underline-offset-4 decoration-foreground/25 hover:decoration-foreground/60 transition-colors"
                    style={{ color: accent.hex }}
                  >
                    Politika privatnosti
                  </a>
                </div>
              </div>
            </div>
          )}

          {wait && (
            <p className="text-[11px] sm:text-xs font-poppins text-foreground/45 leading-snug">
              Prijava ne zakazuje termin: kad se oslobodi, zovemo te na broj koji si uneo/la.
            </p>
          )}

          {(wait ? waitError : submitError) && (
            <div className="flex items-center gap-2 sm:gap-3 p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-red-500/10 text-red-300 text-sm sm:text-base font-poppins">
              <AlertCircle size={15} className="shrink-0" />
              {wait ? waitError : submitError}
            </div>
          )}
        </div>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────
  // z-80: iznad SocialProofToast (z-60), da guarantee banner nikad ne ostane ispod njega
  return (
    <div
      className={`bm-theme ${gender ? `bm-theme-${gender}` : ""} fixed inset-0 z-80 flex items-center justify-center`}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        if (showSafetyInfo) { setShowSafetyInfo(false); return; }
        if (showPolicyInfo) { setShowPolicyInfo(false); return; }
        if (!submitting) handleClose();
      }}
    >
      {/* Backdrop */}
      <div
        className={`absolute inset-0 bg-black/60 transition-opacity duration-300 ${isAnimating ? "opacity-100" : "opacity-0"}`}
        onClick={handleClose}
      />

      {/* iOS-style notification from Ana (guarantee on services, paket on plan) */}
      <AnimatePresence>
        {activeNotice && (
          <motion.div
            key={`notice-${activeNotice}`}
            className="absolute top-0 left-0 right-0 z-[70] flex justify-center px-3 pt-3 pointer-events-none"
            initial={{ y: -170, opacity: 0, scale: 0.9, filter: "blur(10px)" }}
            animate={{ y: 0, opacity: 1, scale: 1, filter: "blur(0px)" }}
            exit={{
              y: -140, opacity: 0, scale: 0.94, filter: "blur(8px)",
              transition: { duration: 0.32, ease: [0.36, 0, 0.66, -0.06] },
            }}
            transition={{ type: "spring", stiffness: 420, damping: 34, mass: 0.9 }}
          >
            <motion.div
              drag="y"
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={{ top: 0.5, bottom: 0 }}
              onPointerDown={() => { noticeDraggedRef.current = false; }}
              onDragStart={() => { noticeDraggedRef.current = true; }}
              onDragEnd={(_, info) => {
                if (info.offset.y < -32 || info.velocity.y < -450) setActiveNotice(null);
              }}
              onClick={() => {
                if (!NOTICES[activeNotice].more || noticeDraggedRef.current) return;
                setActiveNotice(null);
                setShowSafetyInfo(true);
              }}
              className="pointer-events-auto relative w-full max-w-[430px] sm:max-w-[520px] rounded-[24px] sm:rounded-[28px] border border-foreground/10 bg-[var(--bm-surface)] p-3.5 sm:p-5 pr-9 sm:pr-11 shadow-[0_16px_44px_-10px_rgba(0,0,0,0.7)] cursor-grab active:cursor-grabbing"
            >
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setActiveNotice(null); }}
                className="absolute top-2.5 right-2.5 w-6 h-6 flex items-center justify-center rounded-full bg-foreground/10 hover:bg-foreground/20 active:scale-90 transition-all cursor-pointer"
                aria-label="Zatvori obaveštenje"
              >
                <X size={13} strokeWidth={2.6} className="text-foreground/60" />
              </button>

              <div className="flex items-start gap-3">
                <div className="relative w-11 h-11 sm:w-14 sm:h-14 rounded-[14px] sm:rounded-[18px] overflow-hidden shrink-0 ring-1 ring-white/10 shadow-sm">
                  <Image src="/team/ana.webp" alt="Ana" fill sizes="(max-width: 640px) 44px, 56px" className="object-cover" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2">
                    <p className="text-[13px] sm:text-[15px] font-bold font-poppins text-foreground tracking-tight truncate">
                      Ana <span className="font-medium text-foreground/50">(Vlasnik)</span>
                    </p>
                    <span className="text-[10px] sm:text-xs font-poppins text-foreground/40 shrink-0 ml-auto mr-1">sada</span>
                  </div>
                  <p className="mt-0.5 sm:mt-1 text-[13px] sm:text-[15px] leading-snug font-poppins text-foreground/80">
                    {NOTICES[activeNotice].message}
                  </p>
                  {NOTICES[activeNotice].more && (
                    <p className="mt-1.5 text-[12px] sm:text-[13px] font-semibold font-poppins" style={{ color: accent.hex }}>
                      Dodirni za više →
                    </p>
                  )}
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Ana's longer safety answer - opened from the "safety" banner */}
      <AnimatePresence>
        {showSafetyInfo && <SafetyInfo onClose={() => setShowSafetyInfo(false)} accentHex={accent.hex} />}
      </AnimatePresence>

      {/* Modal shell */}
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bm-title"
        tabIndex={-1}
        /* The open/close transition lives in `.bm-sheet` (globals.css). */
        className={`bm-sheet relative shadow-2xl w-full h-full flex flex-col overflow-hidden outline-none ${isAnimating ? "opacity-100 scale-100 translate-y-0" : "opacity-0 scale-95 translate-y-4"}`}
      >
        {/* Header - from sm up, content lives in the centered COL_W column */}
        <div className={`flex items-center justify-between px-4 sm:px-6 pt-4 sm:pt-6 pb-2 sm:pb-4 shrink-0 ${COL_W}`}>
          <div className="flex items-center gap-3">
            {(step === "location" || step === 1 || step === 2 || step === "plan" || step === 3 || step === 4 || step === 5 || step === "preparation" || (WAIT_STEPS as readonly Step[]).includes(step)) && (
              <button onClick={handleBack} className="w-9 h-9 sm:w-11 sm:h-11 flex items-center justify-center rounded-full hover:bg-foreground/5 transition-colors cursor-pointer" aria-label="Nazad">
                <ArrowLeft size={18} className="sm:w-[22px] sm:h-[22px]" />
              </button>
            )}
            <h2 id="bm-title" className={`text-2xl sm:text-3xl md:text-4xl font-bold font-playfair ${gender ? "bm-metal-text" : ""}`}>Zakaži tretman</h2>
          </div>
          <button onClick={handleClose} className="w-10 h-10 sm:w-12 sm:h-12 flex items-center justify-center rounded-full hover:bg-foreground/5 transition-colors cursor-pointer" aria-label="Zatvori">
            <X size={20} className="sm:w-6 sm:h-6" />
          </button>
        </div>

        {/* Step indicator */}
        <div className={`px-4 sm:px-6 pb-3 sm:pb-6 shrink-0 ${COL_W}`}>
          <div
            className="h-1 rounded-full bg-foreground/10 overflow-hidden"
            role="progressbar"
            aria-label="Napredak zakazivanja"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <div
              className="h-full rounded-full bg-foreground/50 transition-[width] duration-500 ease-out motion-reduce:transition-none"
              style={{ width: `${progress * 100}%`, ...(gender ? { backgroundColor: accent.hex } : {}) }}
            />
          </div>
          {voucherCode && step !== "success" && step !== "preparation" && (
            <VoucherBanner
              lookup={voucherLookup}
              accentHex={accent.hex}
              editable={step === "location" || step === 1 || step === 2}
              sessionOn={voucherSessionOn}
              bonusOn={voucherBonusOn}
              price={voucherActive ? voucherPrice : null}
              onToggleSession={toggleVoucherSession}
              onToggleBonus={toggleVoucherBonus}
              onDrop={dropVoucher}
            />
          )}
          {linkPromo && !voucherCode && !offerLeftOut && step !== "success" && step !== "preparation" && (
            giftSwitchable ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 mt-3 font-poppins">
                <span className="text-[11px] sm:text-xs font-semibold text-foreground/60">Tvoj poklon · Novi Sad</span>
                <div role="radiogroup" aria-label="Tvoj poklon" className="inline-flex p-0.5 rounded-full bg-emerald-400/10 border border-emerald-400/25">
                  {([[true, "Nausnice gratis"], [false, `Popust −${LINK_DISCOUNT_PCT}%`]] as const).map(([on, label]) => (
                    <button
                      key={label}
                      type="button"
                      role="radio"
                      aria-checked={giftOn === on}
                      onClick={() => { if (giftOn !== on) chooseGift(on); }}
                      className={`px-3 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                        giftOn === on ? "bg-emerald-400/25 text-emerald-200" : "text-foreground/55 hover:text-foreground/80"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <p className="inline-flex items-center gap-1.5 mt-3 px-2.5 py-1 rounded-full bg-emerald-400/10 border border-emerald-400/25 text-[11px] sm:text-xs font-semibold font-poppins text-emerald-300">
                {giftOn
                  ? "Nausnice gratis · uračunato u cenu"
                  : isLocalOfferCode(linkPromo)
                    ? `Popust −${LINK_DISCOUNT_PCT}% · Novi Sad · pojedinačan tretman`
                    : `Popust −${LINK_DISCOUNT_PCT}% aktiviran · važi na sve tretmane i pakete`}
              </p>
            )
          )}
          {step === 4 && selectedDate ? (
            <div className="mt-4">
              <p className="text-lg sm:text-xl font-medium leading-snug text-foreground/90 font-poppins">
                Odaberi vreme za {(() => { const d = new Date(`${selectedDate}T00:00:00`); return `${d.getDate()}. ${SR_MONTHS[d.getMonth()]}`; })()}
              </p>
              {(staffByDate[selectedDate]?.length ?? 0) > 0 && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5 text-sm sm:text-base text-foreground/60 font-poppins">
                  <span>tretman će raditi</span>
                  {staffByDate[selectedDate].map((name) => {
                    const src = staffPhoto(name);
                    return (
                      <span key={name} className="inline-flex items-center gap-1.5">
                        <span className="relative w-7 h-7 sm:w-8 sm:h-8 rounded-full overflow-hidden ring-2 ring-background bg-foreground/15 flex items-center justify-center shrink-0">
                          {src ? (
                            <Image src={src} alt="" fill sizes="32px" className="object-cover object-top" />
                          ) : (
                            <span className="text-xs font-bold text-foreground/70">{name.charAt(0).toUpperCase()}</span>
                          )}
                        </span>
                        <span className="font-semibold text-foreground">{name}</span>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Meta ads open the modal straight away, so the first screen
                  carries the hero's offer - the visitor never saw the landing. */}
              {step === "location" && (
                <p className="mt-4 font-playfair font-bold text-foreground text-[1.75rem] leading-[1.12] sm:text-4xl">
                  Reši se{" "}
                  <span className="marker">
                    70–90%
                    <span className="marker-ink" aria-hidden="true">
                      <span className="marker-stroke" />
                      <span className="relative">70–90%</span>
                    </span>
                  </span>{" "}
                  dlačica{" "}
                  <span className="block">
                    ili <span className="text-accent">vraćamo novac</span>
                  </span>
                </p>
              )}
              <p className="text-lg sm:text-xl font-medium leading-snug text-foreground/90 font-poppins mt-4">{STEP_LABELS[step]}</p>
            </>
          )}
        </div>

        <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
          {/* Scrollable content - primary actions live in sticky footer below */}
          {/* overscroll-contain: reaching the end of the list never scrolls or
              rubber-bands the page underneath. */}
          <div ref={scrollBodyRef} className={`flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-4 sm:px-6 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pb-2 ${COL_W}`}>


          {/* ══ STEP "location": Studio ═════════════════════════════════════ */}
          {step === "location" && (
            <div className="flex flex-col gap-8 pt-7 pb-2">
            {/* The halo reaches ~30px past each card - the top padding and the
                gaps leave it room so the scroll area never cuts it off. */}
            <div className="flex flex-col gap-8 sm:grid sm:grid-cols-2">
              {LOCATIONS.map((loc, index) => {
                const isSelected = studioId === loc.id;
                return (
                  /* Same treatment as "Celo telo": the halo sits on the wrapper,
                     the button clips the light sweep. */
                  <div
                    key={loc.id}
                    className="bm-card-in glow-halo relative rounded-2xl sm:rounded-3xl"
                    style={{ ...cascade(index, 60, 4), "--glow": STUDIO_GLOW[loc.id] } as CSSProperties}
                  >
                  <button
                    type="button"
                    onClick={() => handleLocationSelect(loc.id)}
                    style={{ borderColor: STUDIO_GLOW[loc.id] }}
                    className={`glow-card relative overflow-hidden flex flex-row sm:flex-col items-center text-left sm:text-center gap-4 w-full px-4 sm:px-3 py-3.5 sm:py-8 rounded-2xl sm:rounded-3xl border-2 hover:bg-foreground/5 active:scale-[0.98] transition-[transform,background-color] cursor-pointer ${
                      isSelected ? "bg-foreground/5" : ""
                    }`}
                  >
                    {/* Waits until the cards have landed, then staggers so the two
                        don't flash in unison; `backwards` keeps it off-card meanwhile. */}
                    <span
                      className="shimmer-sweep"
                      style={{ animationDelay: `${0.9 + index * 1.2}s`, animationFillMode: "backwards" }}
                      aria-hidden="true"
                    />
                    <div
                      className="relative w-20 h-20 sm:w-32 sm:h-32 rounded-full overflow-hidden border-2 bg-foreground/5 flex items-center justify-center shrink-0"
                      style={{ borderColor: `${STUDIO_GLOW[loc.id]}99` }}
                    >
                      {loc.image ? (
                        <Image
                          src={loc.image}
                          alt={`Infinity Laser Studio ${loc.name}`}
                          fill
                          sizes="(max-width: 640px) 80px, 128px"
                          className="object-cover"
                        />
                      ) : (
                        <MapPin size={32} className="text-foreground/35 sm:w-10 sm:h-10" />
                      )}
                    </div>
                    <div className="relative min-w-0 flex-1 sm:flex-none">
                      <p className="text-xl font-bold font-playfair tracking-wide">{loc.name}</p>
                      {loc.address && (
                        <p className="text-sm text-foreground/50 font-poppins mt-0.5">{loc.address}</p>
                      )}
                    </div>
                    <ChevronRight size={20} className="relative sm:hidden shrink-0 text-foreground/30" aria-hidden="true" />
                  </button>
                  </div>
                );
              })}
            </div>

            {/* Most who open the form leave here without picking a city - not
                lost, just not committed yet. Say it is quick and free to undo. */}
            <ul className="flex flex-col gap-2 px-1 text-xs sm:text-sm font-poppins text-foreground/65">
              {([
                [Clock,     "Zakazivanje traje 1 minut"],
                [Wallet,    "Plaćanje u studiju po završetku tretmana"],
                [RotateCcw, "Besplatno otkazivanje do 24h pre termina"],
              ] as const).map(([Icon, text]) => (
                <li key={text} className="flex items-center gap-2.5">
                  <Icon size={15} className="shrink-0 text-accent" aria-hidden="true" />
                  {text}
                </li>
              ))}
            </ul>

            {/* The same road as the hero: a light travels Danas → Zauvek (CSS, see `.journey`). */}
            <div className="rounded-2xl sm:rounded-3xl border border-accent/20 bg-surface/60 px-4 sm:px-6 py-5 sm:py-6">
              <ol className="journey journey-row relative grid grid-cols-3">
                <li className="journey-track" aria-hidden="true">
                  <span className="journey-fill" />
                  <span className="journey-head" />
                </li>
                {JOURNEY_STEPS.map((s, i) => (
                  <li key={s.phase} className="journey-step relative flex flex-col gap-3 pr-2">
                    <span className="journey-dot">
                      <span className="journey-dot-on" />
                      {i === JOURNEY_STEPS.length - 1 && <span className="journey-dot-pulse" />}
                    </span>
                    <div className="journey-text">
                      <p className="text-[9px] sm:text-[11px] font-semibold text-accent tracking-[0.16em] uppercase leading-none font-poppins">{s.phase}</p>
                      <p className="mt-1.5 text-[13px] sm:text-base font-semibold text-foreground leading-tight font-poppins">{s.label}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            </div>
          )}

          {/* ══ STEP 1: Gender ══════════════════════════════════════════════ */}
          {step === 1 && (
            <div className="flex flex-col gap-4 sm:grid sm:grid-cols-2 py-2">
              {GENDER_OPTIONS.map((opt, index) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => handleGenderSelect(opt.key)}
                  onPointerEnter={() => preloadRegionArt(opt.key)}
                  onFocus={() => preloadRegionArt(opt.key)}
                  style={{ ...cascade(index, 60, 4), backgroundImage: opt.surface, borderColor: `${opt.hex}40` }}
                  className="bm-card-in flex flex-row sm:flex-col items-center text-left sm:text-center gap-4 w-full px-4 sm:px-3 py-5 sm:py-8 rounded-2xl sm:rounded-3xl border-2 hover:brightness-125 active:scale-[0.98] transition-all cursor-pointer"
                >
                  <div
                    className="relative w-24 h-24 sm:w-32 sm:h-32 rounded-full overflow-hidden border-2 shrink-0"
                    style={{ backgroundColor: `${opt.hex}1A`, borderColor: `${opt.hex}55` }}
                  >
                    <Image
                      src={opt.image}
                      alt={opt.sub}
                      fill
                      sizes="(max-width: 640px) 96px, 128px"
                      className="object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1 sm:flex-none">
                    <p className="text-xl font-bold font-playfair tracking-wide" style={{ color: opt.hex }}>{opt.label}</p>
                    <p className="text-sm text-foreground/50 font-poppins mt-0.5">{opt.sub}</p>
                  </div>
                  <ChevronRight size={20} className="sm:hidden shrink-0" style={{ color: `${opt.hex}80` }} aria-hidden="true" />
                </button>
              ))}
            </div>
          )}

          {/* ══ STEP 2: Services ════════════════════════════════════════════ */}
          {step === 2 && (
            <div className="flex flex-col gap-2">
              {/* Social proof signals */}
              <div className="flex flex-col gap-2 mb-3 sm:mb-4">
                <div
                  className="flex items-center gap-2.5 sm:gap-3 px-3 sm:px-5 py-2.5 sm:py-3.5 rounded-xl sm:rounded-2xl border"
                  style={{
                    borderColor: `${accent.hex}33`,
                    backgroundImage: `linear-gradient(100deg, ${accent.hex}1F 0%, ${accent.hex}08 70%)`,
                  }}
                >
                  <span className="text-base sm:text-xl leading-none shrink-0" style={{ color: accent.hex }}>{proof.mark}</span>
                  <p className="text-xs sm:text-sm md:text-base font-poppins text-foreground/80 font-medium leading-snug">{proof.line}</p>
                </div>
              </div>
              {loadingServices ? (
                /* Same grid as the real list: one full-width hero card, then
                   thumbnail + two lines per region. */
                <div className="flex flex-col gap-2 sm:grid sm:grid-cols-2 sm:gap-3" role="status" aria-label="Učitavanje tretmana">
                  <Skeleton className="sm:col-span-2 mt-2 sm:mt-2.5 h-[104px] sm:h-[124px] rounded-2xl" />
                  {Array.from({ length: 8 }, (_, i) => (
                    <div key={i} className="flex items-center gap-3 sm:gap-4 p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border-2 border-foreground/8">
                      <Skeleton className="w-16 h-16 sm:w-20 sm:h-20 rounded-full shrink-0" />
                      <div className="flex-1 flex flex-col gap-2">
                        <Skeleton className="h-3.5 sm:h-4 w-2/3 rounded" />
                        <Skeleton className="h-3 w-1/3 rounded" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : servicesError ? (
                <div className="flex flex-col items-center gap-3 p-5 rounded-xl sm:rounded-2xl bg-foreground/5 text-foreground/60 text-sm sm:text-base font-poppins text-center">
                  <span className="flex items-center gap-2"><AlertCircle size={16} />Tretmani trenutno ne mogu da se učitaju.</span>
                  <button
                    type="button"
                    onClick={() => setServicesReloadKey((k) => k + 1)}
                    className="px-5 py-2 rounded-full text-sm font-semibold font-poppins bm-metal cursor-pointer"
                    style={{ backgroundColor: accent.hex }}
                  >
                    Pokušaj ponovo
                  </button>
                </div>
              ) : (
              /* Two columns from sm - the list is long enough that one column
                 wastes the horizontal room a desktop viewport gives us. */
              <div className="flex flex-col gap-2 sm:grid sm:grid-cols-2 sm:gap-3">
              {pickableServices.map((service, index) => {
                // Cascade: each card lands 45ms after the previous, capped so a
                // long list never keeps the user waiting.
                const enterDelay = Math.min(index, 9) * 45;
                const enterStyle = { animationDelay: `${enterDelay}ms` } as CSSProperties;
                const isSelected = selectedIds.includes(service.id);
                const isBlocked = !isSelected && (
                  (fullBodySelected && !isAllowedWithFullBody(service.name)) ||
                  (fullFaceSelected && isCoveredByFullFace(service.name))
                );
                const Icon = getIcon(service.name);
                const art = gender ? getRegionArt(service.name, gender) : null;

                /* "Celo telo" gets the hero treatment: full width, always in the
                   accent colour and softly glowing so it reads as the best deal. */
                if (isFullBody(service.name)) {
                  return (
                    <div
                      key={service.id}
                      className="bm-card-in glow-halo relative sm:col-span-2 mt-2 sm:mt-2.5 rounded-2xl"
                      style={{ "--glow": accent.hex, ...enterStyle } as CSSProperties}
                    >
                      <span
                        className="absolute -top-2 sm:-top-2.5 left-4 sm:left-5 z-10 px-2 sm:px-3 py-0.5 sm:py-1 rounded-full text-[9px] sm:text-[11px] font-bold font-poppins tracking-widest bm-metal"
                        style={{ backgroundColor: accent.hex }}
                      >
                        NAJISPLATIVIJE
                      </span>
                      <button
                        onClick={() => toggleService(service.id)}
                        className={`group glow-card relative overflow-hidden flex items-center gap-3 sm:gap-4 w-full p-4 sm:p-5 rounded-2xl border-2 ${accent.border} ${isSelected ? accent.bgLight : "bg-transparent"} transition-all text-left cursor-pointer`}
                      >
                        <span className="shimmer-sweep" aria-hidden="true" />
                        {art ? (
                          <RegionThumb
                            art={art}
                            selected={isSelected}
                            sizes={HERO_THUMB_SIZES}
                            revealDelay={enterDelay + CARD_IN_MS}
                            className="w-24 h-24 sm:w-28 sm:h-28 -my-2 -ml-1"
                          />
                        ) : (
                          <div className={`relative w-12 h-12 sm:w-14 sm:h-14 rounded-xl flex items-center justify-center shrink-0 ${accent.bgMed}`}>
                            <Icon size={24} style={{ color: accent.hex }} className="sm:w-7 sm:h-7" />
                          </div>
                        )}
                        <div className="relative flex-1 min-w-0">
                          <p className="text-base sm:text-lg font-bold font-poppins">{service.name}</p>
                          <span className="block text-[11px] sm:text-[13px] text-foreground/50 font-poppins leading-snug mt-0.5">
                            Sve regije u jednom tretmanu - najbolji odnos cene i rezultata
                          </span>
                          <span className="block text-sm sm:text-base font-bold font-poppins mt-1" style={{ color: accent.hex }}>
                            {formatPrice(service.price)} RSD
                          </span>
                        </div>
                        <div className={`relative w-5 h-5 sm:w-6 sm:h-6 rounded-md sm:rounded-lg border-2 flex items-center justify-center transition-all shrink-0 ${isSelected ? `${accent.border} ${accent.bg}` : "border-foreground/20"}`}>
                          {isSelected && (
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={accent.onHex} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="sm:w-3.5 sm:h-3.5">
                              <path d="M20 6L9 17l-5-5" />
                            </svg>
                          )}
                        </div>
                      </button>
                    </div>
                  );
                }

                return (
                  <button
                    key={service.id}
                    onClick={() => toggleService(service.id)}
                    disabled={isBlocked}
                    style={enterStyle}
                    className={`bm-card-in group flex items-center gap-3 sm:gap-4 w-full ${art ? "p-2.5 sm:p-3" : "p-3.5 sm:p-4"} rounded-xl sm:rounded-2xl border-2 transition-all text-left ${
                      isBlocked
                        ? "border-foreground/8 opacity-40 cursor-not-allowed"
                        : isSelected
                          ? `${accent.border} ${accent.bgLight} cursor-pointer`
                          : "border-foreground/8 hover:border-foreground/20 cursor-pointer"
                    }`}
                  >
                    {art ? (
                      <RegionThumb
                        art={art}
                        selected={isSelected}
                        sizes={THUMB_SIZES}
                        revealDelay={enterDelay + CARD_IN_MS}
                        className="w-20 h-20 sm:w-24 sm:h-24 -my-2 -ml-1"
                      />
                    ) : (
                      <div className={`w-10 h-10 sm:w-12 sm:h-12 rounded-lg sm:rounded-xl flex items-center justify-center shrink-0 transition-colors ${isSelected ? accent.bgMed : "bg-foreground/5"}`}>
                        <Icon size={20} style={{ color: isSelected ? accent.hex : undefined }} className={`sm:w-6 sm:h-6 ${isSelected ? "" : "text-foreground/40"}`} />
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm sm:text-base font-semibold font-poppins">
                        {service.name}
                        {popularIds.has(service.id) && (
                          <span
                            className="px-1.5 sm:px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] font-bold tracking-widest border"
                            style={{ color: accent.hex, borderColor: `${accent.hex}66`, backgroundColor: `${accent.hex}14` }}
                          >
                            NAJČEŠĆE
                          </span>
                        )}
                      </p>
                      <span className="text-xs sm:text-sm text-foreground/40 font-poppins mt-0.5">
                        {giftOn && isGiftService(service.name) && (
                          <span className="mr-1.5 font-semibold text-emerald-300">Gratis</span>
                        )}
                        <span className={giftOn && isGiftService(service.name) ? "line-through" : undefined}>
                          {formatPrice(service.price)} RSD
                        </span>
                      </span>
                    </div>
                    <div className={`w-5 h-5 sm:w-6 sm:h-6 rounded-md sm:rounded-lg border-2 flex items-center justify-center transition-all shrink-0 ${isSelected ? `${accent.border} ${accent.bg}` : "border-foreground/20"}`}>
                      {isSelected && (
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={accent.onHex} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="sm:w-3.5 sm:h-3.5">
                          <path d="M20 6L9 17l-5-5" />
                        </svg>
                      )}
                    </div>
                  </button>
                );
              })}
              </div>
              )}
            </div>
          )}

          {/* ══ STEP "plan": Single vs Bundle ═══════════════════════════════ */}
          {step === "plan" && (
            <div className="flex flex-col gap-3 sm:gap-4 py-1 sm:py-2">
              {/* The "treba ti serija tretmana" argument now arrives as the
                  Ana notification (NOTICES.plan) instead of an inline banner. */}

              {/* Single session - first option, kept visually light so bundles still win */}
              <button
                type="button"
                onClick={handleSelectSingle}
                className="flex items-center justify-between gap-3 sm:gap-4 w-full px-3.5 py-3 sm:p-5 rounded-2xl sm:rounded-3xl border-2 border-foreground/8 hover:border-foreground/20 text-left cursor-pointer transition-all"
              >
                <div className="flex flex-col gap-0.5 sm:gap-1 min-w-0">
                  <p className="text-sm sm:text-base md:text-lg font-bold font-poppins">Pojedinačan tretman</p>
                  {linkDiscount || giftInBasket ? (
                    <span className="text-[11px] sm:text-[13px] font-poppins font-semibold text-emerald-300 leading-snug">
                      {giftInBasket ? "Nausnice gratis" : `Popust −${LINK_DISCOUNT_PCT}%`}
                    </span>
                  ) : (
                    <span className="text-[11px] sm:text-[13px] font-poppins text-foreground/45 leading-snug">
                      Bez popusta
                    </span>
                  )}
                </div>
                <div className="flex flex-col items-end shrink-0">
                  <p className="text-base sm:text-xl font-bold font-poppins leading-tight tabular-nums">
                    {formatPrice(singlePrice)}<span className="ml-1 text-[10px] sm:text-sm font-semibold">RSD</span>
                  </p>
                  {singlePrice !== totalPrice && (
                    <p className="text-[11px] sm:text-[13px] text-foreground/35 font-poppins line-through tabular-nums">{formatPrice(totalPrice)}</p>
                  )}
                </div>
              </button>

              {/* Bundle options - none while packages are full for the whole window */}
              {bundlesOffered && eligibleSizes.map((size, idx) => {
                const b = computeBundle(paidServices, size);
                const deal = bundleOffer(b);
                const isSelected = bundleActive && bundleSize === size;
                const isBest = idx === eligibleSizes.length - 1;
                return (
                  <motion.button
                    key={size}
                    type="button"
                    onClick={() => handleSelectBundle(size)}
                    whileTap="tap"
                    variants={{ tap: { scale: reduceMotion ? 1 : 0.985 } }}
                    /* transition-colors, not transition-all: a CSS transform
                       transition would fight framer's inline transforms. */
                    className={`relative flex items-center gap-2.5 sm:gap-4 w-full p-3 sm:p-4 rounded-2xl sm:rounded-3xl border-2 text-left cursor-pointer transition-colors ${
                      isSelected
                        ? `${accent.border} ${accent.bgLight}`
                        : "border-foreground/8 hover:border-foreground/20"
                    }`}
                  >
                    {isBest && (
                      <span
                        className="absolute -top-2.5 sm:-top-3 left-4 sm:left-5 px-2 sm:px-3 py-0.5 sm:py-1 rounded-full text-[9px] sm:text-[11px] font-bold font-poppins tracking-widest bm-metal"
                        style={{ backgroundColor: accent.hex }}
                      >
                        NAJVEĆA UŠTEDA
                      </span>
                    )}
                    {BUNDLE_IMAGES[size] && (
                      /* Tilt-in, dealt one by one; the best-value package lands
                         last with extra overshoot so the eye ends on it. */
                      <motion.div
                        className="relative shrink-0 w-14 h-14 sm:w-[104px] sm:h-[104px]"
                        style={{ transformPerspective: 600 }}
                        initial={reduceMotion ? { opacity: 0 } : { opacity: 0, rotateY: -28, rotateX: 10, scale: 0.85 }}
                        animate={{ opacity: 1, rotateY: 0, rotateX: 0, scale: 1 }}
                        transition={
                          reduceMotion
                            ? { duration: 0.25 }
                            : {
                                type: "spring",
                                stiffness: isBest ? 240 : 300,
                                damping: isBest ? 13 : 22,
                                delay: 0.1 + idx * 0.08,
                                opacity: { duration: 0.2, delay: 0.1 + idx * 0.08 },
                              }
                        }
                      >
                        {/* Pops on press - inherits "tap" from the card. */}
                        <motion.div
                          className="relative w-full h-full"
                          variants={{ tap: { scale: reduceMotion ? 1 : 1.1 } }}
                          transition={{ type: "spring", stiffness: 500, damping: 15 }}
                        >
                          {/* scale-110 trims the whitespace baked into the source art */}
                          <div className="relative w-full h-full scale-110">
                            <Image
                              src={BUNDLE_IMAGES[size]}
                              alt={`Paket ${size} tretmana`}
                              fill
                              sizes="(max-width: 640px) 56px, 104px"
                              className="rounded-xl object-contain"
                            />
                            {isBest && (
                              <span
                                className="bm-shine"
                                aria-hidden="true"
                                style={{
                                  "--shine-mask": `url(${BUNDLE_IMAGES[size]})`,
                                  "--shine-delay": `${0.5 + idx * 0.08}s`,
                                } as CSSProperties}
                              />
                            )}
                          </div>
                        </motion.div>
                      </motion.div>
                    )}
                    {/* Two aligned rows (name | price, savings | list price) so
                        nothing wraps on a 360px screen. */}
                    <div className="flex flex-col gap-1 sm:gap-2 flex-1 min-w-0">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-sm sm:text-base md:text-lg font-bold font-poppins truncate">Paket {size} tretmana</p>
                        <p className="text-base sm:text-xl font-bold font-poppins leading-tight shrink-0 tabular-nums" style={{ color: accent.hex }}>
                          {formatPrice(deal.finalTotal)}<span className="ml-1 text-[10px] sm:text-sm font-semibold">RSD</span>
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                          <span
                            className="px-1.5 sm:px-2 py-0.5 rounded-md text-[10px] sm:text-xs font-bold font-poppins bm-metal shrink-0"
                            style={{ backgroundColor: accent.hex }}
                          >
                            −{deal.pct}%
                          </span>
                          <span className="text-[11px] sm:text-sm font-semibold font-poppins text-emerald-300 truncate">
                            Ušteda {formatPrice(deal.savings)}
                          </span>
                        </div>
                        <p className="text-[11px] sm:text-[13px] text-foreground/35 font-poppins line-through shrink-0 tabular-nums">
                          {formatPrice(b.originalTotal)}
                        </p>
                      </div>
                    </div>
                  </motion.button>
                );
              })}

              {bundleActive && (
                <p className="text-xs sm:text-sm font-poppins text-foreground/50 leading-snug px-1 mt-1 sm:mt-2">
                  {PAYMENT_TERMS}
                </p>
              )}

              <div className="mt-2 sm:mt-3">
                <Testimonial gender={gender ?? "zene"} />
              </div>
            </div>
          )}

          {/* ══ STEP 3: Date only ══════════════════════════════════════════════ */}
          {step === 3 && (
            <div className="flex flex-col gap-4">
              {loadingBookableDays ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3" role="status" aria-label="Učitavanje slobodnih dana">
                  {Array.from({ length: 6 }, (_, i) => (
                    <div key={i} className="flex flex-col items-start gap-2 p-4 sm:p-5 rounded-2xl sm:rounded-3xl border-2 border-foreground/8">
                      <Skeleton className="h-4 sm:h-5 w-3/5 rounded" />
                      <Skeleton className="h-3 sm:h-3.5 w-2/5 rounded" />
                    </div>
                  ))}
                </div>
              ) : availabilityError ? (
                <div className="flex flex-col items-center gap-3 p-5 rounded-xl sm:rounded-2xl bg-foreground/5 text-foreground/60 text-sm sm:text-base font-poppins text-center">
                  <span className="flex items-center gap-2"><AlertCircle size={16} />Kalendar trenutno ne može da se učita.</span>
                  <button
                    type="button"
                    onClick={() => { setAvailability(null); setAvailabilityReloadKey((k) => k + 1); }}
                    className="px-5 py-2 rounded-full text-sm font-semibold font-poppins bm-metal cursor-pointer"
                    style={{ backgroundColor: accent.hex }}
                  >
                    Pokušaj ponovo
                  </button>
                </div>
              ) : bookableDayOptions.length === 0 ? (
                <div className="flex items-center gap-2 sm:gap-3 p-4 sm:p-5 rounded-xl sm:rounded-2xl bg-foreground/5 text-foreground/50 text-sm sm:text-base font-poppins">
                  <AlertCircle size={16} />
                  Nema dana u kalendaru kada se izabrani tretman uklapa.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
                  {bookableDayOptions.map((day, index) => {
                    const isSelected = selectedDate === day.date;
                    return (
                      <button
                        key={day.date}
                        onClick={() => handleDaySelect(day.date)}
                        style={cascade(index, 45, 8)}
                        className={`bm-card-in relative flex flex-col items-start p-4 sm:p-5 rounded-2xl sm:rounded-3xl border-2 text-left cursor-pointer transition-all ${
                          isSelected
                            ? `${accent.border} ${accent.bgLight}`
                            : "border-foreground/8 hover:border-foreground/20"
                        }`}
                      >
                        {day.isToday && (
                          <span
                            className="absolute top-2 right-2 sm:top-3 sm:right-3 px-1.5 sm:px-2 py-0.5 rounded-md text-[10px] sm:text-xs font-bold font-poppins bm-metal"
                            style={{ backgroundColor: accent.hex }}
                          >
                            DANAS
                          </span>
                        )}
                        <p
                          className="text-sm sm:text-base md:text-lg font-bold font-poppins leading-tight"
                          style={isSelected ? { color: accent.hex } : undefined}
                        >
                          {day.label}
                        </p>
                        <p className="text-xs sm:text-sm text-foreground/50 font-poppins mt-0.5">{day.shortDate}</p>
                        {day.freeSlots != null && (
                          <p className="text-[10px] sm:text-xs text-foreground/40 font-poppins mt-1">
                            {freeSlotsLabel(day.freeSlots)}
                          </p>
                        )}
                        {staffByDate[day.date] && <StaffAvatars names={staffByDate[day.date]} />}
                      </button>
                    );
                  })}
                </div>
              )}
              {!loadingBookableDays && !availabilityError && availability &&
                waitlistEntry(3, bookableDayOptions.length === 0)}
            </div>
          )}

          {/* ══ STEP 4: Time only ══════════════════════════════════════════════ */}
          {step === 4 && (
            <div className="flex flex-col gap-4">
              {slotTaken && (
                <div className="flex items-start gap-2 sm:gap-3 p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-amber-400/10 border border-amber-400/40 text-amber-200 text-sm sm:text-base font-poppins">
                  <AlertCircle size={16} className="shrink-0 mt-0.5" />
                  Izabrani termin je upravo zauzet. Izaberi drugo vreme - tvoji podaci su sačuvani.
                </div>
              )}
              {loadingSlots || (!slotsError && !slotsReady) ? (
                <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6 gap-1.5 sm:gap-2.5" role="status" aria-label="Učitavanje termina">
                  {Array.from({ length: 12 }, (_, i) => (
                    <Skeleton key={i} className="h-[42px] sm:h-[52px] rounded-lg sm:rounded-xl" />
                  ))}
                </div>
              ) : slotsError ? (
                <div className="flex flex-col items-center gap-3 p-5 rounded-xl sm:rounded-2xl bg-foreground/5 text-foreground/60 text-sm sm:text-base font-poppins text-center">
                  <span className="flex items-center gap-2"><AlertCircle size={16} />Termini trenutno ne mogu da se učitaju.</span>
                  <button
                    type="button"
                    onClick={() => setSlotsReloadKey((k) => k + 1)}
                    className="px-5 py-2 rounded-full text-sm font-semibold font-poppins bm-metal cursor-pointer"
                    style={{ backgroundColor: accent.hex }}
                  >
                    Pokušaj ponovo
                  </button>
                </div>
              ) : availableSlots.length === 0 ? (
                <div className="flex items-center gap-2 sm:gap-3 p-4 sm:p-5 rounded-xl sm:rounded-2xl bg-foreground/5 text-foreground/50 text-sm sm:text-base font-poppins">
                  <AlertCircle size={16} />
                  Nema slobodnih termina za ovaj datum.
                </div>
              ) : (
                <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6 gap-1.5 sm:gap-2.5">
                  {availableSlots.map((slot, index) => (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => handleTimeSelect(slot)}
                      className="bm-card-in py-2.5 sm:py-3.5 rounded-lg sm:rounded-xl text-sm sm:text-base font-semibold font-poppins transition-colors cursor-pointer"
                      style={{
                        ...cascade(index, 25, 17),
                        ...(selectedTime === slot
                          ? { backgroundColor: accent.hex, color: accent.onHex }
                          : { backgroundColor: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.75)" }),
                      }}
                    >
                      {slot}
                    </button>
                  ))}
                </div>
              )}
              {slotsReady && !loadingSlots && !slotsError &&
                waitlistEntry(4, availableSlots.length === 0)}
            </div>
          )}

          {/* ══ STEP 5: Vaši podaci only ══════════════════════════════════════════════ */}
          {(step === 5 || step === "waitForm") && contactForm(step === 5 ? "book" : "wait")}

          {/* ══ SUCCESS ════════════════════════════════════════════════════ */}
          {step === "success" && (
            <BookingSuccess
              headline={studio.address
                ? `Termin zakazan! Čekamo Vas u ${studio.address} ${studio.cityLocative}`
                : `Termin zakazan! Čekamo Vas ${studio.cityLocative}`}
              email={form.email}
              date={selectedDate ? formatDateFull(selectedDate) : ""}
              timeRange={`${selectedTime} – ${minutesToTime(timeToMinutes(selectedTime) + reservationDuration)}`}
              duration={reservationDuration}
              withConsultation={!isReturningCustomer}
              services={effectiveServices.map((s) => s.name)}
              listTotal={listTotal}
              finalPrice={finalPrice}
              discount={
                voucherActive ? { kind: "poklon" }
                : bundleActive ? { kind: "bundle", size: bundleSize!, pct: bundleDeal!.pct }
                : redeemActive ? { kind: "redeem" }
                : studentActive ? { kind: "student" }
                : referralActive ? { kind: "promo" }
                : linkActive ? { kind: "link" }
                : giftActive ? { kind: "gift" }
                : null
              }
              accentHex={accent.hex}
            />
          )}

          {/* ══ LISTA ČEKANJA ═════════════════════════════════════════════ */}
          {step === "waitDays" && (
            <WaitDays
              accentHex={accent.hex}
              dayOptions={waitDayOptions}
              days={waitDays}
              onToggleDay={toggleWaitDay}
            />
          )}

          {step === "waitTime" && (
            <WaitTime
              accentHex={accent.hex}
              accentOnHex={accent.onHex}
              window={waitWindow}
              onWindowChange={setWaitWindow}
              freeNow={waitFreeNow}
              onPickFree={pickFreeFromWaitlist}
            />
          )}

          {step === "waitlisted" && (
            <div className="flex flex-col items-center text-center gap-4 pt-4 pb-6 sm:pt-8">
              <span className="w-16 h-16 sm:w-20 sm:h-20 rounded-full flex items-center justify-center" style={{ backgroundColor: `${accent.hex}1A` }}>
                <CalendarClock size={32} style={{ color: accent.hex }} />
              </span>
              <h3 className="text-2xl sm:text-3xl md:text-4xl font-bold font-playfair">Na listi čekanja si</h3>
              <p className="max-w-md text-sm sm:text-base font-poppins text-foreground/70 leading-relaxed">
                Kad se oslobodi termin <span className="font-semibold text-foreground">{daysLabel(waitDays)}</span>{" "}
                ({windowLabel(waitWindow.from, waitWindow.to)}), zovemo te na{" "}
                <span className="font-semibold text-foreground whitespace-nowrap">{form.phone.trim()}</span>.
              </p>
              <p className="max-w-md text-xs sm:text-sm font-poppins text-foreground/50 leading-relaxed">
                Prijava ne zakazuje termin - termin je tvoj kad ga potvrdiš sa nama. Ako u međuvremenu sam/a
                zakažeš termin preko sajta, ne moraš ništa da javljaš.
              </p>
            </div>
          )}

          {/* ══ PREPARATION ═══════════════════════════════════════════════ */}
          {step === "preparation" && (
            <div className="flex flex-col gap-6 sm:gap-8 py-2 sm:py-4">
              {PREPARATION_STEPS.map((step) => (
                <div key={step.num} className="flex items-start gap-5 sm:gap-7">
                  <span className="font-playfair text-3xl sm:text-5xl leading-none shrink-0 w-10 sm:w-16 text-right" style={{ color: `${accent.hex}99` }}>
                    {step.num}
                  </span>
                  <div className="border-l-2 pl-5 sm:pl-7 py-0.5 sm:py-1" style={{ borderColor: `${accent.hex}4D` }}>
                    <p className="font-poppins text-sm sm:text-base md:text-lg text-foreground/60 leading-relaxed">{step.text}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
          </div>

          {/* ── Sticky footer: primary CTA always visible while scrolling ───────── */}
          {(step === 2 || step === 3 || step === 5 || step === "success" || step === "preparation" || (WAIT_STEPS as readonly Step[]).includes(step) || step === "waitlisted") && (
            <div className="shrink-0 sm:border-t sm:border-foreground/10 bg-[var(--bm-bg)] px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pt-5 sm:pb-5 shadow-[0_-12px_24px_-12px_rgba(0,0,0,0.6)]">
              <div className={COL_W}>
              {step === 2 && (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-col items-center text-center">
                    {selectedIds.length > 0 ? (
                      <>
                        <div className="flex items-center justify-center gap-2 flex-wrap">
                          {singlePrice !== totalPrice && (
                            <span className="text-xs sm:text-sm font-poppins text-foreground/40 line-through tabular-nums">{formatPrice(totalPrice)}</span>
                          )}
                          <span className="text-base sm:text-xl font-bold font-poppins leading-none" style={{ color: accent.hex }}>{formatPrice(singlePrice)} RSD</span>
                          <span className="text-[10px] sm:text-xs text-foreground/40 font-poppins">· {slotDuration} min</span>
                        </div>
                        {appliedCombos.length > 0 && (
                          <div className="flex items-center justify-center gap-1 mt-1">
                            <span className="px-1.5 sm:px-2 py-0.5 rounded text-[9px] sm:text-[11px] font-bold font-poppins bm-metal" style={{ backgroundColor: accent.hex }}>COMBO</span>
                            <span className="text-[10px] sm:text-xs font-poppins text-foreground/40">paket popust uračunat</span>
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-xs sm:text-sm text-foreground/45 font-poppins">Odaberite bar jednu uslugu za nastavak.</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleAddToCart}
                    disabled={selectedIds.length === 0}
                    className={`${selectedIds.length > 0 ? "glow-halo" : ""} relative w-full py-3.5 sm:py-4.5 rounded-full text-sm sm:text-base font-semibold tracking-widest font-poppins bm-metal active:scale-95 transition-transform cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed`}
                    style={{ backgroundColor: accent.hex, "--glow": accent.hex } as CSSProperties}
                  >
                    NASTAVI
                  </button>
                </div>
              )}

              {step === 3 && (
                <p className="text-center text-[10px] sm:text-sm font-poppins text-foreground/45">
                  <span className="mr-1.5" style={{ color: accent.hex }}>{proof.mark}</span>{proof.line}
                </p>
              )}

              {step === 5 && (
                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={submitting}
                  className="w-full py-3.5 sm:py-4.5 rounded-full text-sm sm:text-base font-semibold tracking-widest font-poppins bm-metal transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  style={{ backgroundColor: accent.hex }}
                >
                  {submitting ? (
                    <span className="flex items-center justify-center gap-2">
                      <Loader2 size={16} className="animate-spin sm:w-5 sm:h-5" />
                      Zakazivanje...
                    </span>
                  ) : "POTVRDI TERMIN"}
                </button>
              )}
              {step === 5 && (
                <p className="text-center text-[10px] sm:text-xs font-poppins text-foreground/50 mt-2 sm:mt-2.5">
                  <span className="mr-1" style={{ color: accent.hex }}>✓</span>
                  Vraćamo novac ako se ne rešiš 70–90% dlačica
                </p>
              )}

              {step === "success" && (
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setStep("preparation")}
                    className="w-full py-3 sm:py-4 rounded-full text-sm sm:text-base font-semibold tracking-widest font-poppins border-2 cursor-pointer transition-all hover:opacity-80"
                    style={{ borderColor: accent.hex, color: accent.hex }}
                  >
                    ŠTA TREBA DA URADIM PRE TERMINA
                  </button>
                  <button
                    type="button"
                    onClick={handleClose}
                    className="w-full py-3 sm:py-4 rounded-full text-sm sm:text-base font-semibold tracking-widest font-poppins bm-metal cursor-pointer transition-opacity hover:opacity-90"
                    style={{ backgroundColor: accent.hex }}
                  >
                    ZATVORI
                  </button>
                </div>
              )}

              {step === "waitDays" && (
                <div className="flex flex-col gap-2">
                  {waitDays.length === 0 && (
                    <p className="text-center text-xs sm:text-sm text-foreground/45 font-poppins">Izaberi bar jedan dan za nastavak.</p>
                  )}
                  <button
                    type="button"
                    onClick={() => setStep("waitTime")}
                    disabled={waitDays.length === 0}
                    className="w-full py-3.5 sm:py-4.5 rounded-full text-sm sm:text-base font-semibold tracking-widest font-poppins bm-metal active:scale-95 transition-transform cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                    style={{ backgroundColor: accent.hex }}
                  >
                    NASTAVI
                  </button>
                </div>
              )}

              {step === "waitTime" && (
                waitFreeNow.length > 0 ? (
                  <p className="text-center text-xs sm:text-sm font-poppins text-foreground/55 py-1">
                    Izaberi jedan od slobodnih termina iznad - ili promeni vreme.
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={() => { setWaitError(null); setStep("waitForm"); }}
                    className="w-full py-3.5 sm:py-4.5 rounded-full text-sm sm:text-base font-semibold tracking-widest font-poppins bm-metal active:scale-95 transition-transform cursor-pointer"
                    style={{ backgroundColor: accent.hex }}
                  >
                    NASTAVI
                  </button>
                )
              )}

              {step === "waitForm" && (
                <button
                  type="button"
                  onClick={() => void handleWaitlistSubmit()}
                  disabled={waitSubmitting}
                  className="w-full py-3.5 sm:py-4.5 rounded-full text-sm sm:text-base font-semibold tracking-widest font-poppins bm-metal transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  style={{ backgroundColor: accent.hex }}
                >
                  {waitSubmitting ? (
                    <span className="flex items-center justify-center gap-2">
                      <Loader2 size={16} className="animate-spin sm:w-5 sm:h-5" />
                      Prijavljivanje...
                    </span>
                  ) : "PRIJAVI ME NA LISTU ČEKANJA"}
                </button>
              )}

              {step === "waitlisted" && (
                <button
                  type="button"
                  onClick={handleClose}
                  className="w-full py-3.5 sm:py-4.5 rounded-full text-sm sm:text-base font-semibold tracking-widest font-poppins bm-metal cursor-pointer transition-opacity hover:opacity-90"
                  style={{ backgroundColor: accent.hex }}
                >
                  ZATVORI
                </button>
              )}

              {step === "preparation" && (
                <button
                  type="button"
                  onClick={handleClose}
                  className="w-full py-3.5 sm:py-4.5 rounded-full text-sm sm:text-base font-semibold tracking-widest font-poppins bm-metal cursor-pointer transition-opacity hover:opacity-90"
                  style={{ backgroundColor: accent.hex }}
                >
                  ZATVORI
                </button>
              )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
