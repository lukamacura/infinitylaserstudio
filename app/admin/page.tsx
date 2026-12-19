"use client";

import { useState, useEffect, useCallback, useMemo, useRef, useSyncExternalStore, type TouchEvent as ReactTouchEvent } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  ChevronLeft, ChevronRight, X,
  Clock, User, Mail, Phone, Calendar, CalendarPlus,
  PhoneCall, PhoneOff, AlertTriangle, StickyNote, HeartPulse, Tag, Package, Gift,
  Plus, RotateCcw, Ban, Search, Users, Pencil, NotebookPen, CalendarClock, CheckCircle2, Zap, Compass,
} from "lucide-react";
import { fetchAll, escapeLike } from "@/lib/fetchAll";
import {
  supabase, timeToMinutes, minutesToTime, calcTotalDuration, calcBookingDuration, SLOT_SIZE, type BusinessWindow,
} from "@/lib/supabase";
import type { MoveSubject, MovedTo, MoveEmail } from "@/components/AdminMoveDialog";
import { useCalendarDrag, type CalendarDrop } from "@/lib/useCalendarDrag";
import HoursEditor, { fmtMin } from "@/components/AdminHoursEditor";
import AdminLogin from "@/components/AdminLogin";
import AdminHeader from "@/components/AdminHeader";
import AdminLaserSwitch from "@/components/AdminLaserSwitch";
import { useAdminAuth } from "@/lib/adminAuth";
import { useAdminLaser, useAdminLocation } from "@/lib/adminLocation";
import { getLocation, locationTheme, type LocationId } from "@/lib/locations";
import { fetchPriceRows, PriceBook } from "@/lib/prices";
import type { ReservationStatus, Json } from "@/lib/database.types";
import {
  fetchAvailability, resolveWindows, laserHours, weekdayOf, EMPTY_AVAILABILITY, PUBLIC_HORIZON_DAYS,
  type AvailabilityData, type LaserHours,
} from "@/lib/availability";
import { SINGLE_LASER, laserLabel } from "@/lib/lasers";
import {
  fetchStaff, fetchStaffSchedule, resolveStaff, sameStaff, EMPTY_STAFF_SCHEDULE,
  type StaffMember, type StaffSchedule,
} from "@/lib/staff";
import { kartonForReservation } from "@/lib/kartoni";
import { DATA_CHANGED_EVENT } from "@/lib/infy/events";
import { applyComboRules, computeReservationPrice, isGiftPromoCode, isGiftService, lateCancelFee, type PriceResult } from "@/lib/pricing";
import { parseBundlePromo } from "@/lib/bundles";
import { parseGiftPromo } from "@/lib/giftPromo";
import AdminGiftBox from "@/components/AdminGiftBox";
import { cleanAttribution, describeAttribution } from "@/lib/attribution";
import { isComboService, isFullBody, isAllowedWithFullBody, EMAIL_REGEX } from "@/components/booking/shared";

// ── Constants ─────────────────────────────────────────────────────────────────
const SLOT_PX     = 16;
const PX_PER_MIN  = SLOT_PX / 10;
// The grid follows the week's working hours and appointments; this range is
// only the fallback while nothing has loaded yet.
const FALLBACK_START = 8 * 60;
const FALLBACK_END   = 22 * 60;
/** Shortest card the calendar draws, so even a 10-minute slot stays readable / tappable. */
const MIN_CARD_PX_DESKTOP = 26;
const MIN_CARD_PX_MOBILE  = 44;
/** A background refresh (tab refocus, timer) is skipped if one ran this recently. */
const REFRESH_THROTTLE_MS = 5_000;
const REFRESH_EVERY_MS    = 20_000;
/** Working hours and the staff schedule rarely change - the quiet refresh reads them this often. */
const SLOW_REFRESH_MS     = 2 * 60_000;
/** The whole confirmed history (to tell first-time clients) is read again at most this often. */
const EMAIL_COUNTS_FRESH_MS = 5 * 60_000;

// Opened on demand: their code is fetched once the calendar is up, not before it.
const AdminReservationModal = dynamic(() => import("@/components/AdminReservationModal"), { ssr: false });
const AdminMoveDialog       = dynamic(() => import("@/components/AdminMoveDialog"), { ssr: false });

/** Keeps the old value when a refresh brings the same data, so nothing on screen re-renders. */
function same<T>(prev: T, next: T): T {
  return prev === next || JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
}

// Tablet / desktop (Tailwind md): the calendar draws only the layout on screen -
// a phone gets one day column, not the hidden seven of the desktop as well.
const DESKTOP_QUERY = "(min-width: 768px)";
function subscribeDesktop(onChange: () => void) {
  const mq = window.matchMedia(DESKTOP_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
function useIsDesktop() {
  return useSyncExternalStore(subscribeDesktop, () => window.matchMedia(DESKTOP_QUERY).matches, () => true);
}

const SR_DAYS_LONG  = ["Ponedeljak", "Utorak", "Sreda", "Četvrtak", "Petak", "Subota", "Nedelja"];
const SR_DAYS_SHORT = ["Pon", "Uto", "Sre", "Čet", "Pet", "Sub", "Ned"];
const SR_MONTHS     = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "avg", "sep", "okt", "nov", "dec"];

const STATUS_STYLES: Record<ReservationStatus, { bg: string; text: string; border: string; label: string; dot: string }> = {
  pending:   { bg: "bg-amber-400/15",  text: "text-amber-300",  border: "border-amber-400/30", label: "Na čekanju",         dot: "bg-amber-400" },
  confirmed: { bg: "bg-green-400/15",  text: "text-green-400",  border: "border-green-400/30", label: "Potvrđeno",          dot: "bg-green-400" },
  cancelled: { bg: "bg-red-400/15",    text: "text-red-400",    border: "border-red-400/30",   label: "Otkazano",           dot: "bg-red-400"   },
  blacklisted: { bg: "bg-foreground/10", text: "text-foreground/80", border: "border-foreground/35", label: "Crna lista", dot: "bg-foreground/70" },
};

/** Fallback for rows whose status predates the current set (e.g. legacy "no_show"),
 *  so an unmigrated value renders greyed out instead of crashing the calendar. */
const UNKNOWN_STATUS_STYLE = {
  bg: "bg-foreground/5", text: "text-foreground/60", border: "border-foreground/10",
  label: "Nepoznat status", dot: "bg-foreground/30",
};

/** A confirmed appointment - a fresher, stronger green than the muted status green, so
 *  the cards stand out on the calendar (`admin-card-confirmed*` in globals.css). */
const CONFIRMED_CARD_STYLE = {
  box: "admin-card-confirmed", bar: "admin-card-confirmed-bar", sub: "admin-card-confirmed-sub", name: "text-foreground",
};

/** How a card looks when the appointment is not a normal confirmed one. */
const CARD_STATUS_STYLES: Partial<Record<ReservationStatus, { box: string; bar: string; sub: string; name: string }>> = {
  pending:     { box: "bg-amber-400/15 hover:bg-amber-400/25 border border-dashed border-amber-400/50", bar: "bg-amber-400", sub: "text-amber-200", name: "text-foreground" },
  cancelled:   { box: "bg-red-400/5 hover:bg-red-400/10 border border-dashed border-red-400/40",        bar: "bg-red-400/60", sub: "text-red-300/70", name: "text-red-300/80 line-through" },
  blacklisted: { box: "bg-foreground/8 hover:bg-foreground/12 border border-foreground/25",             bar: "bg-foreground/50", sub: "text-foreground/64", name: "text-foreground/76" },
};

const UNKNOWN_CARD_STYLE = {
  box: "bg-foreground/5 hover:bg-foreground/10 border border-foreground/10",
  bar: "bg-foreground/30", sub: "text-foreground/60", name: "text-foreground/68",
};

/** Appointments that take up the studio's time (not cancelled, not blacklisted). */
function isActive(r: { status: ReservationStatus }) {
  return r.status !== "cancelled" && r.status !== "blacklisted";
}

// ── Types ─────────────────────────────────────────────────────────────────────
type ServiceRef = { id: string; name: string; price: number };
/** A treatment with what the region editor needs: who it is for and how long it takes. */
type ServiceInfo = ServiceRef & {
  gender: string; active: boolean; service_duration: number; sort_order: number;
};
type Gender = "zene" | "muskarci";
type CallStatus = "none" | "no_answer" | "answered";
type ReservationFull = {
  id: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string | null;
  date: string;
  start_time: string;
  end_time: string;
  total_duration: number;
  status: ReservationStatus;
  notes: string | null;
  customer_note: string | null;
  created_at: string;
  promo_code: string | null;
  /** Price typed in by hand; null = computed from regions + promo code. */
  price_override: number | null;
  location: LocationId;
  /** Which of the studio's lasers it is on (sql/lasers_phase1.sql); 1 = Stari. */
  laser: number;
  call_status: CallStatus;
  call_attempted_at: string | null;
  /** Where the client first came from (lib/attribution.ts); missing before sql/attribution.sql. */
  attribution?: Json | null;
  reservation_services: { services: ServiceRef | null }[];
};

/** A bundle's code and how many of its treatments are still free to book. */
type BundleUsage = { code: string; total: number; left: number };

/**
 * A term the client cancelled with the email link less than 24 h before it
 * (reservations.late_cancel, sql/client_cancel.sql). The policy charges 50% of
 * that treatment at the next visit, unless the reason was health.
 * `fee` is null while the price list is missing.
 */
type LateCancel = { id: string; date: string; start: string; fee: number | null };

/** Serbian plural: 1 dolazak · 2–4 dolaska · 5+ dolazaka (11–14 take the last form). */
function srPlural(n: number, one: string, few: string, many: string) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/** One person's whole history, keyed by lower-cased email (or phone, for clients without one). */
type ClientGroup = {
  key: string;
  email: string;
  name: string;              // name from the most recent booking
  phone: string | null;
  reservations: ReservationFull[];  // newest first
  visits: number;            // confirmed appointments — times she actually came
  cancelled: number;
  blacklisted: boolean;
  lastVisit: string | null;  // date of the newest confirmed appointment
};

/** Who a booking belongs to: the email, or the phone number when it was booked without one. */
function clientKey(r: Pick<ReservationFull, "customer_email" | "customer_phone">) {
  const email = (r.customer_email ?? "").trim().toLowerCase();
  if (email) return email;
  const digits = (r.customer_phone ?? "").replace(/\D/g, "");
  return digits ? `tel:${digits}` : "";
}

/** Collapse a flat reservation list into one entry per person, newest first. */
function groupByClient(rows: ReservationFull[]): ClientGroup[] {
  const map = new Map<string, ReservationFull[]>();
  for (const r of rows) {
    const key = clientKey(r);
    if (!key) continue;
    const list = map.get(key);
    if (list) list.push(r); else map.set(key, [r]);
  }

  const groups: ClientGroup[] = [];
  for (const [key, list] of map) {
    const sorted = [...list].sort((a, b) =>
      a.date !== b.date ? b.date.localeCompare(a.date) : b.start_time.localeCompare(a.start_time));
    const confirmed = sorted.filter(r => r.status === "confirmed");
    groups.push({
      key,
      email: sorted.find(r => r.customer_email.trim())?.customer_email.trim() ?? "",
      name: sorted[0].customer_name,
      phone: sorted.find(r => r.customer_phone)?.customer_phone ?? null,
      reservations: sorted,
      visits: confirmed.length,
      cancelled: sorted.filter(r => r.status === "cancelled").length,
      blacklisted: sorted.some(r => r.status === "blacklisted"),
      lastVisit: confirmed[0]?.date ?? null,
    });
  }

  // Most recent activity first, so the person you just dealt with is on top.
  return groups.sort((a, b) => b.reservations[0].date.localeCompare(a.reservations[0].date));
}

// ── Date helpers ──────────────────────────────────────────────────────────────
function getMonday(d: Date) {
  const date = new Date(d);
  const day  = date.getDay();
  date.setDate(date.getDate() - (day === 0 ? 6 : day - 1));
  date.setHours(0, 0, 0, 0);
  return date;
}

function addDays(d: Date, n: number) {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

function toDateStr(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function fmtShort(d: Date) {
  return `${d.getDate()}. ${SR_MONTHS[d.getMonth()]}`;
}

function fmtFull(d: Date) {
  return `${SR_DAYS_LONG[d.getDay() === 0 ? 6 : d.getDay() - 1]}, ${d.getDate()}. ${SR_MONTHS[d.getMonth()]}. ${d.getFullYear()}`;
}

/** The last day from `fromStr` on that the studio works, by its date exceptions; null when none is open. */
function lastOpenDay(data: AvailabilityData, fromStr: string): string | null {
  let last: string | null = null;
  for (const h of Object.values(data.hours)) {
    for (const date of Object.keys(h.overrides)) {
      if (date >= fromStr && (!last || date > last) && resolveWindows(date, data)) last = date;
    }
  }
  return last;
}

// ── Positioning helpers ───────────────────────────────────────────────────────
function toHeight(minutes: number) {
  return minutes * PX_PER_MIN;
}

/** Diagonal hatch over the hours the studio is closed. */
const CLOSED_HATCH = {
  backgroundColor: "rgb(0 0 0 / 0.28)",
  backgroundImage:
    "repeating-linear-gradient(135deg, color-mix(in srgb, var(--foreground) 9%, transparent) 0 1px, transparent 1px 8px)",
};

/** The parts of [start, end] that fall outside every working window. */
function closedSegments(windows: BusinessWindow[] | null, start: number, end: number) {
  const segments: BusinessWindow[] = [];
  let cursor = start;
  for (const w of [...(windows ?? [])].sort((a, b) => a.start - b.start)) {
    const s = Math.max(w.start, start);
    const e = Math.min(w.end, end);
    if (e <= s) continue;
    if (s > cursor) segments.push({ start: cursor, end: s });
    cursor = Math.max(cursor, e);
  }
  if (cursor < end) segments.push({ start: cursor, end });
  return segments;
}

/** "14:00–20:00", several windows joined with " · ", or null when closed. */
function fmtWindows(windows: BusinessWindow[] | null) {
  if (!windows || windows.length === 0) return null;
  return windows.map(w => `${fmtMin(w.start)}–${fmtMin(w.end)}`).join(" · ");
}

/** Toggle chips: tap a name to put that person on (or take them off) the day. */
function StaffPicker({
  staff,
  selected,
  onChange,
}: {
  staff: StaffMember[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  // Someone removed from the team still shows here while they are on the day,
  // so they can be taken off it.
  const shown = staff.filter((m) => m.active || selected.includes(m.id));
  if (shown.length === 0) {
    return (
      <p className="text-xs font-poppins text-foreground/60 italic">
        Još nema zaposlenih. Dodaj ih u kartici Radno vreme.
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {shown.map((m) => {
        const on = selected.includes(m.id);
        return (
          <button
            key={m.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? selected.filter((id) => id !== m.id) : [...selected, m.id])}
            className={`px-3 py-1.5 rounded-lg border text-[11px] font-bold font-poppins transition-all cursor-pointer ${
              on
                ? "bg-accent text-on-accent border-accent"
                : "bg-foreground/4 border-foreground/8 text-foreground/76 hover:bg-accent/10 hover:border-accent/20 hover:text-accent"
            }`}
          >
            {m.name}
          </button>
        );
      })}
    </div>
  );
}

// ── Day layout ────────────────────────────────────────────────────────────────
// Layout reservations into columns so overlaps render side-by-side instead of stacked.
// Columns follow the real times only: back-to-back appointments (one ends at 16:40,
// the next starts at 16:40) share a column, and a second column always means a real
// overlap. Each card also gets:
//   _span  — how many columns it may stretch over to the right (free for its whole time),
//   _room  — minutes until the next card below it in those columns, so a short card
//            can be drawn taller for readability without covering its neighbour.
type LaidOut = ReservationFull & { _col: number; _cols: number; _span: number; _room: number };
function layoutDay(rs: ReservationFull[]): LaidOut[] {
  if (rs.length === 0) return [];
  const sorted = [...rs].sort((a, b) => {
    const sa = timeToMinutes(a.start_time);
    const sb = timeToMinutes(b.start_time);
    if (sa !== sb) return sa - sb;
    return timeToMinutes(a.end_time) - timeToMinutes(b.end_time);
  });

  type Placed = { item: ReservationFull; start: number; end: number; col: number };
  const placed: (Placed & { cols: number; span: number })[] = [];
  let cluster: Placed[] = [];
  let clusterEnd = -Infinity;

  const flush = () => {
    const cols = cluster.reduce((m, c) => Math.max(m, c.col + 1), 0);
    for (const c of cluster) {
      const overlapping = (o: Placed) => o !== c && o.start < c.end && o.end > c.start;
      let span = 1;
      while (c.col + span < cols && !cluster.some(o => o.col === c.col + span && overlapping(o))) span++;
      placed.push({ ...c, cols, span });
    }
    cluster = [];
    clusterEnd = -Infinity;
  };

  for (const r of sorted) {
    const start = timeToMinutes(r.start_time);
    const end   = Math.max(timeToMinutes(r.end_time), start + r.total_duration);
    if (start >= clusterEnd) flush();

    // pick lowest free column
    const used = new Set(
      cluster.filter(c => c.end > start).map(c => c.col)
    );
    let col = 0;
    while (used.has(col)) col++;

    cluster.push({ item: r, start, end, col });
    clusterEnd = Math.max(clusterEnd, end);
  }
  flush();

  // Nearest card below each one that it would run into on screen (horizontally
  // overlapping, starting at or after it ends) — also across clusters.
  return placed.map((c) => {
    const left = c.col / c.cols;
    const right = (c.col + c.span) / c.cols;
    const next = placed
      .filter(o => o !== c && o.start >= c.end && o.col / o.cols < right && (o.col + o.span) / o.cols > left)
      .reduce((m, o) => Math.min(m, o.start), Infinity);
    return { ...c.item, _col: c.col, _cols: c.cols, _span: c.span, _room: next - c.start };
  });
}

// ── Calendar skeleton ─────────────────────────────────────────────────────────
/** Placeholder appointments per day column: [start, length] in hours from the top. */
const SKELETON_CARDS: [number, number][][] = [
  [[0.5, 1], [2, 0.75], [4, 1.5]],
  [[1, 0.75], [3, 1], [5.5, 1]],
  [[0, 1.25], [2.5, 1], [6, 0.75]],
];
const SKELETON_HOURS = 8;

/**
 * Stands in for the calendar until the week, the working hours and the staff
 * have all loaded - the same frame as the real one, so it appears in place
 * instead of jumping (hours from 8-22 to the studio's, "Zatvoreno" to open).
 */
function CalendarSkeleton() {
  const hourPx = toHeight(60);
  return (
    <div className="flex-1 min-h-0 overflow-hidden" role="status" aria-label="Kalendar se učitava">
      <div className="max-w-400 mx-auto">
        <div className="bg-surface border-b border-foreground/8 shadow-md shadow-black/20">
          {/* Phone */}
          <div className="md:hidden">
            <div className="flex items-center gap-1.5 px-2 pt-2">
              <span className="w-9 h-9" />
              <span className="flex-1 flex justify-center"><span className="bm-skeleton h-4 w-32 rounded-md" /></span>
              <span className="w-9 h-9" />
              <span className="bm-skeleton h-8 w-16 rounded-lg" />
            </div>
            <div className="grid grid-cols-7 gap-1 px-2 pt-1.5">
              {Array.from({ length: 7 }, (_, i) => <span key={i} className="bm-skeleton h-14 rounded-xl" />)}
            </div>
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="bm-skeleton h-6 w-40 rounded-lg" />
              <span className="bm-skeleton h-8 w-20 rounded-lg" />
            </div>
          </div>
          {/* Tablet / desktop */}
          <div className="hidden md:grid grid-cols-[80px_repeat(7,1fr)]">
            <span className="border-r border-foreground/5" />
            {Array.from({ length: 7 }, (_, i) => (
              <span key={i} className="py-3 px-2 flex flex-col items-center gap-2 border-l border-foreground/5 first:border-l-0">
                <span className="bm-skeleton h-4 w-14 rounded-md" />
                <span className="bm-skeleton h-4 w-20 rounded-md" />
                <span className="bm-skeleton h-2.5 w-16 rounded" />
              </span>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-[52px_1fr] md:grid-cols-[80px_repeat(7,1fr)] py-3">
          <div className="relative border-r border-foreground/5" style={{ height: hourPx * SKELETON_HOURS }}>
            {Array.from({ length: SKELETON_HOURS + 1 }, (_, h) => (
              <span key={h} className="absolute right-2 md:right-3 -translate-y-1/2 bm-skeleton h-2.5 w-7 rounded" style={{ top: h * hourPx }} />
            ))}
          </div>
          {Array.from({ length: 7 }, (_, col) => (
            <div
              key={col}
              className={`relative border-l border-foreground/5 first:border-l-0 ${col === 0 ? "" : "hidden md:block"}`}
              style={{ height: hourPx * SKELETON_HOURS }}
            >
              {Array.from({ length: SKELETON_HOURS + 1 }, (_, h) => (
                <span key={h} className="absolute inset-x-0 border-t border-foreground/8" style={{ top: h * hourPx }} />
              ))}
              {SKELETON_CARDS[col % SKELETON_CARDS.length].map(([start, len]) => (
                <span
                  key={start}
                  className="absolute left-2 right-2 md:left-1.5 md:right-1.5 rounded-lg bm-skeleton"
                  style={{ top: start * hourPx + 1, height: len * hourPx - 2 }}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const TABS = [
  { key: "calendar", label: "Kalendar",    Icon: Calendar },
  { key: "calls",    label: "Pozivi",      Icon: Phone },
  { key: "clients",  label: "Klijenti",    Icon: Search },
  { key: "hours",    label: "Radno vreme", Icon: Clock },
] as const;
type AdminTab = (typeof TABS)[number]["key"];

// ── Countdown helper ──────────────────────────────────────────────────────────
function hoursUntilExpiry(attemptedAt: string): number {
  const diff = Date.now() - new Date(attemptedAt).getTime();
  return Math.max(0, 24 - diff / 3_600_000);
}

// ═══════════════════════════════════════════════════════════════════════════════
// Admin Page
// ═══════════════════════════════════════════════════════════════════════════════
export default function AdminPage() {
  const router = useRouter();
  const { authenticated: authState, signIn, signOut } = useAdminAuth();
  const authenticated = authState === true;
  /** Calendar, calls, clients and working hours all show this one studio. */
  const { location, setLocation } = useAdminLocation();
  /** The laser the calendar shows, in a studio with more than one (see viewLaser). */
  const { laser: savedLaser, setLaser } = useAdminLaser();

  const [activeTab, setActiveTab]         = useState<AdminTab>("calendar");
  const [expandedExpired, setExpandedExpired] = useState<string | null>(null);

  // Client search
  const [clientQuery, setClientQuery]     = useState("");
  const [clientGroups, setClientGroups]   = useState<ClientGroup[]>([]);
  const [clientsLoading, setClientsLoading] = useState(false);
  const [clientsSearched, setClientsSearched] = useState(false);
  const [expandedClient, setExpandedClient] = useState<string | null>(null);

  // Working hours - each laser's weekly template + per-date overrides
  const [availability, setAvailability]   = useState<AvailabilityData>(EMPTY_AVAILABILITY);
  const [overrideDate, setOverrideDate]   = useState<string | null>(null);
  const [overrideDraft, setOverrideDraft] = useState<BusinessWindow[]>([]);
  // ── Who works which day ──
  const [staff, setStaff]                 = useState<StaffMember[]>([]);
  const [staffSchedule, setStaffSchedule] = useState<StaffSchedule>(EMPTY_STAFF_SCHEDULE);
  const [overrideStaffDraft, setOverrideStaffDraft] = useState<string[]>([]);
  const [newStaffName, setNewStaffName]   = useState("");
  // ── Lasers (sql/lasers_phase1.sql) ──
  // A studio with more than one laser (Novi Sad: Stari | Novi) shows one at a
  // time in the calendar and in the working hours, like the studio switch. Each
  // laser has its own hours. With one laser - or while they are not known -
  // nothing is filtered, so no appointment can hide.
  const studioLasers = availability.lasers;
  const multiLaser   = studioLasers.length > 1;
  const viewLaser    = multiLaser
    ? (studioLasers.some(l => l.laser === savedLaser) ? savedLaser : studioLasers[0].laser)
    : null;
  const viewLaserInfo = studioLasers.find(l => l.laser === viewLaser);
  /** The laser whose working hours are shown and edited (Laser 1 in a one-laser studio). */
  const hoursLaser   = viewLaser ?? studioLasers[0]?.laser ?? 1;
  const hours        = laserHours(availability, hoursLaser);
  /**
   * False in a studio without default hours (Sombor): no weekly template -
   * every day is closed until it is opened in the calendar.
   */
  const weeklyHours  = getLocation(location).weeklyHours;

  /**
   * This laser's most common open hours - what a day switched on starts with.
   * Taken from the weekly template, or from the days opened by hand when the
   * template has none open (a studio without default hours).
   */
  const usualWindows = useMemo<BusinessWindow[]>(() => {
    const count = (list: BusinessWindow[][]) => {
      const seen = new Map<string, { windows: BusinessWindow[]; n: number }>();
      for (const w of list) {
        if (!w || w.length === 0) continue;
        const key = JSON.stringify(w);
        seen.set(key, { windows: w, n: (seen.get(key)?.n ?? 0) + 1 });
      }
      return [...seen.values()].sort((a, b) => b.n - a.n)[0]?.windows;
    };
    return count(hours.template) ?? count(Object.values(hours.overrides)) ?? [{ start: 14 * 60, end: 20 * 60 }];
  }, [hours.template, hours.overrides]);


  const [weekStart, setWeekStart]         = useState<Date>(() => getMonday(new Date()));
  const [selectedDate, setSelectedDate]   = useState<Date>(() => {
    const d = new Date();
    d.setHours(0,0,0,0);
    return d;
  });

  const [reservations, setReservations]   = useState<ReservationFull[]>([]);
  const [callReservations, setCallReservations] = useState<ReservationFull[]>([]);
  const [allServices, setAllServices]     = useState<ServiceInfo[]>([]);
  const [priceBook, setPriceBook]         = useState<PriceBook | null>(null);
  const [loading, setLoading]             = useState(false);
  /** What the calendar waits for before it is drawn the first time for a studio (a skeleton until then). */
  const [firstLoad, setFirstLoad]         = useState({ week: false, hours: false, staff: false });
  const calendarReady = firstLoad.week && firstLoad.hours && firstLoad.staff;
  const markLoaded = useCallback((part: keyof typeof firstLoad) => {
    setFirstLoad((s) => (s[part] ? s : { ...s, [part]: true }));
  }, []);
  const isDesktop = useIsDesktop();
  const [callsLoading, setCallsLoading]   = useState(false);
  const [selected, setSelected]           = useState<ReservationFull | null>(null);
  const [selectedIsReturning, setSelectedIsReturning] = useState<boolean | null>(null);
  const [selectedIsBlacklisted, setSelectedIsBlacklisted] = useState(false);
  const [selectedPrice, setSelectedPrice] = useState<PriceResult | null>(null);
  const [selectedIsFirst, setSelectedIsFirst] = useState(true);
  const [selectedBundle, setSelectedBundle] = useState<BundleUsage | null>(null);
  /** Late cancellations to charge at this visit - shown only on the client's next booking after them. */
  const [selectedLateCancels, setSelectedLateCancels] = useState<LateCancel[]>([]);
  /** Price correction: the typed amount, null while not editing. */
  const [priceDraft, setPriceDraft]       = useState<string | null>(null);
  /** Contact editor: the typed name / phone / email, null while not editing. */
  const [contactDraft, setContactDraft]   = useState<{ name: string; phone: string; email: string } | null>(null);
  /** Region editor: the draft list of service ids, null while not editing. */
  const [servicesDraft, setServicesDraft] = useState<string[] | null>(null);
  const [draftGender, setDraftGender]     = useState<Gender>("zene");
  /** Set when the longer appointment would run into another one - a second tap saves anyway. */
  const [servicesClash, setServicesClash] = useState(false);
  const [newStatus, setNewStatus]         = useState<ReservationStatus>("pending");
  const [newNotes, setNewNotes]           = useState<string>("");
  const [saving, setSaving]               = useState(false);
  const [reservationModalOpen, setReservationModalOpen] = useState(false);
  /** "Pomeri termin": the appointment and, after a drag, where it was dropped. */
  const [moveRequest, setMoveRequest] = useState<{ subject: MoveSubject; proposed: { date: string; time: string } | null } | null>(null);

  // Current time, for the "now" line and the open / closed indicator.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  // Error toast — a failed save must never pass silently.
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  // Success toast — a short confirmation that something went out (a moved appointment).
  const [success, setSuccess] = useState<string | null>(null);
  useEffect(() => {
    if (!success) return;
    const t = setTimeout(() => setSuccess(null), 4000);
    return () => clearTimeout(t);
  }, [success]);

  /** The treatment card of the person behind a booking (makes one if it is missing). */
  const [openingKarton, setOpeningKarton] = useState<string | null>(null);
  async function openKarton(reservationId: string) {
    setOpeningKarton(reservationId);
    try {
      const id = await kartonForReservation(reservationId);
      if (!id) throw new Error("no card");
      router.push(`/kartoni/${id}`);
    } catch {
      setNotice("Karton nije otvoren. Proverite internet i pokušajte ponovo.");
      setOpeningKarton(null);
    }
  }

  /** Weeks already loaded, keyed "location|monday" — revisiting one paints instantly. */
  const weekCache   = useRef(new Map<string, ReservationFull[]>());
  /** Only the latest request of each kind may write to the screen. */
  const rangeReq    = useRef(0);
  const callsReq    = useRef(0);
  const modalReq    = useRef(0);
  const lastRefresh = useRef(0);
  const lastSlowRefresh = useRef(0);
  /** Confirmed bookings per email, both studios - who is a first-time client (the call list). */
  const emailCounts = useRef<{ at: number; counts: Map<string, number> } | null>(null);

  /** Apply a change to one reservation on screen and in every cached week. */
  const patchReservation = useCallback((id: string, patch: Partial<ReservationFull>) => {
    const apply = (rows: ReservationFull[]) => rows.map(r => (r.id === id ? { ...r, ...patch } : r));
    setReservations(apply);
    for (const [key, rows] of weekCache.current) weekCache.current.set(key, apply(rows));
  }, []);

  const fetchRange = useCallback(async (monday: Date, silent = false) => {
    const req    = ++rangeReq.current;
    const cached = weekCache.current.get(`${location}|${toDateStr(monday)}`);
    if (cached) {
      setReservations((prev) => same(prev, cached));
      markLoaded("week");
    }
    if (!silent) setLoading(!cached);

    // One query covers the previous and the next week too, so stepping through
    // the calendar shows appointments immediately.
    const { data, error } = await supabase
      .from("reservations")
      .select(`*, reservation_services(services(id, name, price))`)
      .eq("location", location)
      .gte("date", toDateStr(addDays(monday, -7)))
      .lte("date", toDateStr(addDays(monday, 13)))
      .order("date")
      .order("start_time");

    if (error) {
      if (req === rangeReq.current) {
        setLoading(false);
        // The calendar itself still shows (with the notice) rather than a skeleton forever.
        markLoaded("week");
        setNotice("Termini nisu učitani. Proveri internet vezu.");
      }
      return;
    }

    const rows = (data as ReservationFull[]) ?? [];
    for (const offset of [-7, 0, 7]) {
      const from = toDateStr(addDays(monday, offset));
      const to   = toDateStr(addDays(monday, offset + 6));
      weekCache.current.set(`${location}|${from}`, rows.filter(r => r.date >= from && r.date <= to));
    }

    if (req !== rangeReq.current) return;
    // The quiet refresh every 20 s usually brings the same rows: then nothing re-renders.
    const week = weekCache.current.get(`${location}|${toDateStr(monday)}`) ?? [];
    setReservations((prev) => same(prev, week));
    setLoading(false);
    markLoaded("week");
  }, [location, markLoaded]);

  // All services (for combo-package pricing in the detail modal) and every
  // studio's price history - a reservation is priced as it was when booked.
  useEffect(() => {
    if (!authenticated) return;
    supabase.from("services").select("id, name, price, gender, active, service_duration, sort_order")
      .order("sort_order")
      .then(({ data }) => setAllServices((data as ServiceInfo[]) ?? []));
    void fetchPriceRows().then(rows => { if (rows) setPriceBook(new PriceBook(rows)); });
  }, [authenticated]);

  const fetchPendingCalls = useCallback(async (silent = false) => {
    const req = ++callsReq.current;
    if (!silent) setCallsLoading(true);
    const { data, error } = await supabase
      .from("reservations")
      .select(`*, reservation_services(services(id, name, price))`)
      .eq("location", location)
      .eq("status", "confirmed")
      .neq("call_status", "answered")
      .gte("date", toDateStr(new Date()))
      .order("date")
      .order("start_time");

    if (req !== callsReq.current) return;
    if (error) {
      // Keep the queue already on screen rather than showing "no calls".
      setCallsLoading(false);
      if (!silent) setNotice("Pozivi nisu učitani. Proveri internet vezu.");
      return;
    }

    const queue = (data as ReservationFull[]) ?? [];

    // Keep only first-time clients: email must appear exactly once across all
    // confirmed reservations - in either studio, a client is new to the brand,
    // not to the address. Cancelled and blacklisted bookings do not count —
    // the client never actually came. Compared case-insensitively because the
    // email column has mixed casing.
    if (queue.length === 0) {
      setCallReservations((prev) => (prev.length ? [] : prev));
      setCallsLoading(false);
      return;
    }

    const emailKey = (email: string | null) => (email ?? "").trim().toLowerCase();
    const inQueue = new Map<string, number>();
    for (const r of queue) {
      const key = emailKey(r.customer_email);
      if (key) inQueue.set(key, (inQueue.get(key) ?? 0) + 1);
    }

    // The history is every confirmed booking ever (thousands of rows), so the
    // quiet refresh reuses the last count - unless the queue holds a booking it
    // cannot know about yet (a new email, or more bookings than counted).
    const known = emailCounts.current;
    const stale = !silent || !known || Date.now() - known.at > EMAIL_COUNTS_FRESH_MS
      || [...inQueue].some(([key, n]) => (known.counts.get(key) ?? 0) < n);

    let counts: Map<string, number>;
    if (!stale && known) {
      counts = known.counts;
    } else {
      // Every page of it: cut off at 1000 rows, a new client could drop out of
      // the call list, or a regular could be shown as new.
      let history: { customer_email: string | null }[];
      try {
        history = await fetchAll<{ customer_email: string | null }>((from, to) =>
          supabase
            .from("reservations")
            .select("customer_email")
            .eq("status", "confirmed")
            .order("id")
            .range(from, to));
      } catch {
        if (req !== callsReq.current) return;
        setCallsLoading(false);
        if (!silent) setNotice("Pozivi nisu učitani. Proveri internet vezu.");
        return;
      }
      counts = new Map<string, number>();
      for (const row of history) {
        const key = emailKey(row.customer_email);
        if (!key) continue;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      emailCounts.current = { at: Date.now(), counts };
    }
    if (req !== callsReq.current) return;

    const firstTimers = queue.filter((r) => counts.get(emailKey(r.customer_email)) === 1);

    setCallReservations((prev) => same(prev, firstTimers));
    setCallsLoading(false);
  }, [location]);

  const searchReq = useRef(0);

  // ── Client search — debounced, matches name / email / phone ───────────────
  const searchClients = useCallback(async (raw: string) => {
    // Commas and parentheses are PostgREST `or=` syntax; strip them so a stray
    // character can't turn into a broken filter.
    const q = raw.trim().replace(/[,()]/g, "");
    if (q.length < 2) {
      setClientGroups([]);
      setClientsSearched(false);
      return;
    }
    setClientsLoading(true);
    const req = ++searchReq.current;
    const { data, error } = await supabase
      .from("reservations")
      .select(`*, reservation_services(services(id, name, price))`)
      .eq("location", location)
      .or(`customer_name.ilike.%${q}%,customer_email.ilike.%${q}%,customer_phone.ilike.%${q}%`)
      .order("date", { ascending: false })
      .limit(300);
    // A slower answer to an older query must not replace the newer one.
    if (req !== searchReq.current) return;
    if (error) {
      // Not "no results" - staff would conclude the client does not exist.
      setClientsLoading(false);
      setNotice("Pretraga nije uspela. Proveri internet vezu.");
      return;
    }
    setClientGroups(groupByClient((data as ReservationFull[]) ?? []));
    setClientsSearched(true);
    setClientsLoading(false);
  }, [location]);

  useEffect(() => {
    if (!authenticated || activeTab !== "clients") return;
    const t = setTimeout(() => { void searchClients(clientQuery); }, 300);
    return () => clearTimeout(t);
  }, [authenticated, activeTab, clientQuery, searchClients]);

  useEffect(() => {
    if (authenticated) fetchRange(weekStart);
  }, [authenticated, weekStart, fetchRange]);

  useEffect(() => {
    if (authenticated) fetchPendingCalls();
  }, [authenticated, fetchPendingCalls]);

  // ── Working hours: load + edit ─────────────────────────────────────────────
  const availReq = useRef(0);
  const fetchAvail = useCallback(async () => {
    const req = ++availReq.current;
    // On a failed load keep the schedule already on screen.
    try {
      const data = await fetchAvailability(location);
      // Lasers that could not be read this time (SINGLE_LASER fallback): keep
      // the ones on screen rather than flip the calendar to one laser.
      if (req === availReq.current) setAvailability((prev) => same(prev,
        data.lasers === SINGLE_LASER && prev.lasers !== SINGLE_LASER
          ? { ...data, lasers: prev.lasers }
          : data));
    } catch { /* keep current */ }
    if (req === availReq.current) markLoaded("hours");
  }, [location, markLoaded]);

  const staffReq = useRef(0);
  const fetchStaffAll = useCallback(async () => {
    const req = ++staffReq.current;
    // Same as hours: a failed load keeps what is on screen.
    try {
      const [people, schedule] = await Promise.all([fetchStaff(), fetchStaffSchedule(location)]);
      if (req !== staffReq.current) return;
      setStaff((prev) => same(prev, people));
      setStaffSchedule((prev) => same(prev, schedule));
    } catch { /* keep current */ }
    if (req === staffReq.current) markLoaded("staff");
  }, [location, markLoaded]);

  function handleLocationChange(next: typeof location) {
    if (next === location) return;
    // Nothing from the other studio may linger on screen while the new one loads.
    setReservations([]);
    setCallReservations([]);
    setClientGroups([]);
    setClientsSearched(false);
    setAvailability(EMPTY_AVAILABILITY);
    setStaffSchedule(EMPTY_STAFF_SCHEDULE);
    setSelected(null);
    setOverrideDate(null);
    // The other studio's calendar is drawn once its own week, hours and staff are in.
    setFirstLoad({ week: false, hours: false, staff: false });
    setLocation(next);
  }

  useEffect(() => {
    if (!authenticated) return;
    lastSlowRefresh.current = Date.now();
    void fetchAvail();
    void fetchStaffAll();
  }, [authenticated, fetchAvail, fetchStaffAll]);

  // The calendar is up: fetch the booking and move dialogs' code in the
  // background, so "Novi termin" and "Pomeri termin" open at once.
  useEffect(() => {
    if (!calendarReady) return;
    const t = setTimeout(() => {
      void import("@/components/AdminReservationModal");
      void import("@/components/AdminMoveDialog");
    }, 1200);
    return () => clearTimeout(t);
  }, [calendarReady]);

  // Keep the calendar current without a manual reload: new bookings come in
  // from the public site while the panel is open.
  useEffect(() => {
    if (!authenticated) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastRefresh.current < REFRESH_THROTTLE_MS) return;
      lastRefresh.current = Date.now();
      void fetchRange(weekStart, true);
      void fetchPendingCalls(true);
      if (Date.now() - lastSlowRefresh.current >= SLOW_REFRESH_MS) {
        lastSlowRefresh.current = Date.now();
        void fetchAvail();
        void fetchStaffAll();
      }
    };
    // Infy booked, moved or cancelled something: show it at once.
    const changed = () => {
      lastRefresh.current = Date.now();
      void fetchRange(weekStart, true);
      void fetchPendingCalls(true);
    };
    const timer = setInterval(refresh, REFRESH_EVERY_MS);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener(DATA_CHANGED_EVENT, changed);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener(DATA_CHANGED_EVENT, changed);
    };
  }, [authenticated, weekStart, fetchRange, fetchPendingCalls, fetchAvail, fetchStaffAll]);

  // Escape closes whichever dialog is on top (the move dialog handles its own).
  useEffect(() => {
    if (!selected && !overrideDate) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || moveRequest) return;
      setSelected(null);
      setOverrideDate(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, overrideDate, moveRequest]);

  /** A working-hours save failed: say so and put the real schedule back on screen. */
  function hoursSaveFailed() {
    setNotice("Radno vreme nije sačuvano. Pokušaj ponovo.");
    void fetchAvail();
  }

  /** Replaces one laser's hours in the state on screen. */
  function patchLaserHours(laser: number, change: (h: LaserHours) => LaserHours) {
    setAvailability((prev) => ({ ...prev, hours: { ...prev.hours, [laser]: change(laserHours(prev, laser)) } }));
  }

  /** The weekly hours of the laser on screen. */
  async function saveTemplateDay(weekday: number, windows: BusinessWindow[]) {
    const laser = hoursLaser;
    patchLaserHours(laser, (h) => ({ ...h, template: h.template.map((w, i) => (i === weekday ? windows : w)) }));
    const { error } = await supabase
      .from("weekly_schedule")
      .upsert({ location, laser, weekday, windows: windows as unknown as Json }, { onConflict: "location,laser,weekday" });
    if (error) hoursSaveFailed();
  }

  function openOverride(dateStr: string) {
    setOverrideDraft(resolveWindows(dateStr, availability, hoursLaser) ?? []);
    setOverrideStaffDraft(resolveStaff(dateStr, staffSchedule));
    setOverrideDate(dateStr);
  }

  function sameWindows(a: BusinessWindow[], b: BusinessWindow[]) {
    return a.length === b.length && a.every((w, i) => w.start === b[i].start && w.end === b[i].end);
  }

  /**
   * Saves the day's dialog. Hours and staff are separate exceptions: one that
   * still matches the weekly template (and was not an exception already) is
   * not written, so changing only who works does not freeze that day's hours.
   */
  async function saveOverride(dateStr: string, windows: BusinessWindow[], staffIds: string[]) {
    setOverrideDate(null);
    const tasks: Promise<void>[] = [];
    // The hours are the laser's on screen; who works is the studio's.
    const laser = hoursLaser;

    const hoursOverridden = dateStr in hours.overrides;
    const templateWindows = hours.template[weekdayOf(dateStr)] ?? [];
    if (hoursOverridden || !sameWindows(windows, templateWindows)) {
      patchLaserHours(laser, (h) => ({ ...h, overrides: { ...h.overrides, [dateStr]: windows } }));
      tasks.push((async () => {
        const { error } = await supabase.from("availability_overrides").upsert(
          { location, laser, date: dateStr, windows: windows as unknown as Json, updated_at: new Date().toISOString() },
          { onConflict: "location,laser,date" },
        );
        if (error) hoursSaveFailed();
      })());
    }

    const staffOverridden = dateStr in staffSchedule.overrides;
    const templateStaff = staffSchedule.template[weekdayOf(dateStr)] ?? [];
    if (staffOverridden || !sameStaff(staffIds, templateStaff)) {
      setStaffSchedule((prev) => ({
        ...prev,
        overrides: { ...prev.overrides, [dateStr]: staffIds },
      }));
      tasks.push((async () => {
        const { error } = await supabase.from("staff_overrides").upsert(
          { location, date: dateStr, staff_ids: staffIds, updated_at: new Date().toISOString() },
          { onConflict: "location,date" },
        );
        if (error) staffSaveFailed();
      })());
    }

    await Promise.all(tasks);
  }

  /** Back to the weekly template - the hours of the laser on screen, and who works. */
  async function clearOverride(dateStr: string) {
    const laser = hoursLaser;
    patchLaserHours(laser, (h) => {
      const overrides = { ...h.overrides };
      delete overrides[dateStr];
      return { ...h, overrides };
    });
    setStaffSchedule((prev) => {
      const overrides = { ...prev.overrides };
      delete overrides[dateStr];
      return { ...prev, overrides };
    });
    setOverrideDate(null);
    const [hoursRes, staffRes] = await Promise.all([
      supabase.from("availability_overrides").delete().eq("location", location).eq("laser", laser).eq("date", dateStr),
      supabase.from("staff_overrides").delete().eq("location", location).eq("date", dateStr),
    ]);
    if (hoursRes.error) hoursSaveFailed();
    if (staffRes.error) staffSaveFailed();
  }

  // ── Who works: team list + weekly template ─────────────────────────────────
  function staffSaveFailed() {
    setNotice("Raspored zaposlenih nije sačuvan. Pokušaj ponovo.");
    void fetchStaffAll();
  }

  async function saveTemplateStaff(weekday: number, staffIds: string[]) {
    setStaffSchedule((prev) => ({
      ...prev,
      template: prev.template.map((ids, i) => (i === weekday ? staffIds : ids)),
    }));
    const { error } = await supabase
      .from("staff_weekly")
      .upsert({ location, weekday, staff_ids: staffIds }, { onConflict: "location,weekday" });
    if (error) staffSaveFailed();
  }

  async function addStaffMember() {
    const name = newStaffName.trim();
    if (!name) return;
    setNewStaffName("");
    const { data, error } = await supabase.from("staff").insert({ name }).select("id, name, active").single();
    if (error || !data) { staffSaveFailed(); return; }
    setStaff((prev) => [...prev, data]);
  }

  async function renameStaffMember(id: string, name: string) {
    const trimmed = name.trim();
    const current = staff.find((m) => m.id === id);
    if (!trimmed || !current || current.name === trimmed) return;
    setStaff((prev) => prev.map((m) => (m.id === id ? { ...m, name: trimmed } : m)));
    const { error } = await supabase.from("staff").update({ name: trimmed }).eq("id", id);
    if (error) staffSaveFailed();
  }

  /**
   * Takes someone off the team. They are only hidden, never deleted, and are
   * taken off both studios' weekly templates so they stop showing up. Dates
   * already set as exceptions keep them until edited.
   */
  async function removeStaffMember(id: string) {
    setStaff((prev) => prev.map((m) => (m.id === id ? { ...m, active: false } : m)));
    setStaffSchedule((prev) => ({ ...prev, template: prev.template.map((ids) => ids.filter((x) => x !== id)) }));
    const { error } = await supabase.from("staff").update({ active: false }).eq("id", id);
    if (error) { staffSaveFailed(); return; }
    const { data: rows, error: readError } = await supabase
      .from("staff_weekly")
      .select("location, weekday, staff_ids")
      .contains("staff_ids", [id]);
    if (readError) { staffSaveFailed(); return; }
    const results = await Promise.all((rows ?? []).map((row) =>
      supabase
        .from("staff_weekly")
        .update({ staff_ids: row.staff_ids.filter((x) => x !== id) })
        .eq("location", row.location)
        .eq("weekday", row.weekday)));
    if (results.some((r) => r.error)) staffSaveFailed();
  }

  function handleLogout() {
    void signOut();
  }

  /** Phone calendar: move the shown day (a week = 7), loading its week if needed. */
  const shiftDay = (n: number) => {
    const next = addDays(selectedDate, n);
    setSelectedDate(next);
    setWeekStart(getMonday(next));
  };

  const goToday = () => {
    const d = new Date();
    d.setHours(0,0,0,0);
    setSelectedDate(d);
    setWeekStart(getMonday(d));
  };

  function priceFor(r: ReservationFull, isFirstTreatment: boolean): PriceResult | null {
    // Without the price list a wrong number would be worse than none.
    if (!priceBook) return null;
    const bookedAt = r.created_at;
    const base = priceBook.apply(
      r.reservation_services.map(rs => rs.services).filter((s): s is ServiceRef => s !== null),
      r.location, bookedAt);
    const all = priceBook.apply(allServices, r.location, bookedAt);
    const effective = applyComboRules(base, all);
    const listPrice = effective.reduce((sum, s) => sum + s.price, 0);
    return computeReservationPrice({
      listPrice,
      giftPrice: isGiftPromoCode(r.promo_code)
        ? applyComboRules(base.filter(s => !isGiftService(s.name)), all).reduce((sum, s) => sum + s.price, 0)
        : null,
      isFirstTreatment,
      createdAt: r.created_at,
      promoCode: r.promo_code,
      priceOverride: r.price_override,
    });
  }

  async function openModal(r: ReservationFull) {
    setSelected(r);
    setNewStatus(r.status);
    setNewNotes(r.notes ?? "");
    setSelectedIsReturning(null);
    setSelectedIsBlacklisted(false);
    // Show a price immediately (assume first treatment); refine once history loads.
    setSelectedPrice(priceFor(r, true));
    setSelectedIsFirst(true);
    setSelectedBundle(null);
    setSelectedLateCancels([]);
    setServicesDraft(null);
    setServicesClash(false);
    setPriceDraft(null);
    setContactDraft(null);
    const req = ++modalReq.current;
    if (r.customer_email) {
      // One round trip for the client's whole relevant history.
      const { data, error } = await supabase
        .from("reservations")
        .select("id, date, start_time, status, promo_code, location, late_cancel")
        .ilike("customer_email", escapeLike(r.customer_email))
        .or("status.in.(confirmed,pending,blacklisted),late_cancel.is.true");
      // Another reservation was opened meanwhile — this answer is not for it.
      if (req !== modalReq.current) return;
      // Without the history, leave the badges out rather than guess.
      if (error) return;

      const history = (data as {
        id: string; date: string; start_time: string; status: ReservationStatus;
        promo_code: string | null; location: LocationId; late_cancel: boolean;
      }[] | null) ?? [];

      // Bundle: same count as bundle_sessions_left in the database - confirmed
      // purchases of this code at this studio, minus booked follow-ups (-r).
      const bundle = parseBundlePromo(r.promo_code);
      if (bundle) {
        const code = `paket-${bundle.sessions}-${bundle.total}`;
        const atStudio = history.filter(h => h.location === r.location);
        const codeOf = (h: { promo_code: string | null }) => h.promo_code?.trim().toLowerCase();
        const purchases = atStudio.filter(h => h.status === "confirmed" && codeOf(h) === code).length;
        const redeemed  = atStudio.filter(h =>
          (h.status === "confirmed" || h.status === "pending") && codeOf(h) === `${code}-r`).length;
        const total = purchases * bundle.sessions;
        setSelectedBundle({ code, total, left: Math.max(0, total - purchases - redeemed) });
      }
      const rows = history.filter(h => h.status === "confirmed");
      const others = rows.filter(h => h.id !== r.id);
      setSelectedIsReturning(others.length > 0);
      // First treatment = this reservation is the client's earliest confirmed one.
      const sorted = [...rows].sort((a, b) =>
        a.date !== b.date ? a.date.localeCompare(b.date) : a.start_time.localeCompare(b.start_time));
      const isFirst = rows.length === 0 ? true : sorted[0]?.id === r.id;
      setSelectedPrice(priceFor(r, isFirst));
      setSelectedIsFirst(isFirst);

      // The blacklist marks a person, not a single booking: flag the client if
      // ANY of their other reservations was blacklisted.
      setSelectedIsBlacklisted(history.some(h => h.status === "blacklisted" && h.id !== r.id));

      // A late cancellation is charged at the next visit: this booking, when it
      // is the client's first active one after the cancelled term.
      const at = (h: { date: string; start_time: string }) => `${h.date} ${h.start_time}`;
      const active = history
        .filter(h => h.status === "confirmed" || h.status === "pending")
        .sort((a, b) => at(a).localeCompare(at(b)));
      const owed = history.filter(h =>
        h.status === "cancelled" && h.late_cancel &&
        active.find(a => at(a) > at(h))?.id === r.id);
      if (owed.length > 0) {
        // Priced like any booking: its regions at the studio's prices when it was booked.
        const { data: full } = await supabase
          .from("reservations")
          .select(`*, reservation_services(services(id, name, price))`)
          .in("id", owed.map(o => o.id));
        if (req !== modalReq.current) return;
        const rows = (full as ReservationFull[] | null) ?? [];
        setSelectedLateCancels(owed.map(o => {
          const row = rows.find(f => f.id === o.id);
          const price = row ? priceFor(row, false) : null;
          return { id: o.id, date: o.date, start: o.start_time.slice(0, 5), fee: price ? lateCancelFee(price) : null };
        }));
      }
    } else {
      setSelectedIsReturning(false);
    }
  }

  async function handleStatusSave() {
    if (!selected) return;
    setSaving(true);
    const trimmedNotes = newNotes.trim() || null;
    const { error } = await supabase
      .from("reservations")
      .update({ status: newStatus, notes: trimmedNotes })
      .eq("id", selected.id);
    if (error) {
      console.error("Status update failed:", error);
      setNotice("Izmene nisu sačuvane. Pokušaj ponovo.");
      setSaving(false);
      return;
    }
    patchReservation(selected.id, { status: newStatus, notes: trimmedNotes });
    // Only confirmed appointments are waiting for a call.
    if (newStatus !== "confirmed") {
      setCallReservations(prev => prev.filter(r => r.id !== selected.id));
    }
    // The client search holds its own copy of the same rows — re-group it so a
    // status changed from the search results is reflected there too (badges,
    // visit counts and the blacklist flag are all derived from status).
    setClientGroups((prev) => {
      if (prev.length === 0) return prev;
      const touched = prev.some(g => g.reservations.some(r => r.id === selected.id));
      if (!touched) return prev;
      return groupByClient(
        prev.flatMap(g => g.reservations).map(r =>
          r.id === selected.id ? { ...r, status: newStatus, notes: trimmedNotes } : r),
      );
    });
    setSaving(false);
    setSelected(null);
  }

  // ── Region editor ──────────────────────────────────────────────────────────
  // The price is never stored: every screen prices a reservation from its
  // regions and the studio's price list at booking time. Changing the regions
  // is therefore all it takes - the calendar and finances follow.
  // (The one exception is a hand-typed correction, price_override.)

  const serviceById = useMemo(() => new Map(allServices.map(s => [s.id, s])), [allServices]);

  function servicesOf(r: ReservationFull): ServiceRef[] {
    return r.reservation_services.map(rs => rs.services).filter((s): s is ServiceRef => s !== null);
  }

  /** Whether the booked length still includes the 10-min first-visit consultation (null = services not loaded). */
  function withConsultation(r: ReservationFull): boolean | null {
    const services = servicesOf(r).map(s => serviceById.get(s.id));
    if (services.some(s => !s)) return null;
    return services.length > 0 && r.total_duration >= calcBookingDuration(services as ServiceInfo[]);
  }

  /**
   * "Stari klijent" drops the 10-min consultation and shortens the appointment
   * to the bare treatment time; "Novi klijent" puts it back. The first-visit
   * check on the site goes by e-mail only, so a shared address can get it wrong.
   */
  async function handleConsultationToggle(on: boolean) {
    if (!selected || withConsultation(selected) === null || withConsultation(selected) === on) return;
    const services = servicesOf(selected).map(s => serviceById.get(s.id)) as ServiceInfo[];
    const duration = on ? calcBookingDuration(services) : calcTotalDuration(services);
    const startMin = timeToMinutes(selected.start_time);
    const endTime  = `${minutesToTime(startMin + duration)}:00`;

    // A longer appointment must not run into the next one.
    if (duration > selected.total_duration) {
      const { data: day, error } = await supabase
        .from("reservations")
        .select("id, start_time, end_time, status")
        .eq("date", selected.date)
        .eq("location", selected.location)
        .neq("id", selected.id);
      if (error || !day) {
        setNotice("Provera termina nije uspela. Proveri internet vezu.");
        return;
      }
      const clash = day.some(d =>
        isActive({ status: d.status as ReservationStatus }) &&
        startMin < timeToMinutes(d.end_time) && startMin + duration > timeToMinutes(d.start_time));
      if (clash) {
        setNotice("Konsultacije ne staju - sledeći termin počinje odmah posle ovog.");
        return;
      }
    }

    setSaving(true);
    const { error } = await supabase
      .from("reservations")
      .update({ total_duration: duration, end_time: endTime })
      .eq("id", selected.id);
    if (error) {
      console.error("Changing the consultation failed:", error);
      setNotice("Trajanje termina nije sačuvano. Pokušaj ponovo.");
      setSaving(false);
      return;
    }
    const patch = { total_duration: duration, end_time: endTime };
    patchReservation(selected.id, patch);
    setCallReservations(prev => prev.map(r => (r.id === selected.id ? { ...r, ...patch } : r)));
    setClientGroups(prev => prev.map(g => ({
      ...g, reservations: g.reservations.map(r => (r.id === selected.id ? { ...r, ...patch } : r)),
    })));
    setSelected({ ...selected, ...patch });
    setSaving(false);
  }

  /**
   * Length of the appointment with these regions. A first visit keeps its
   * consultation: if the current length already covered one, the new one does too.
   */
  function durationFor(r: ReservationFull, ids: string[]): number | null {
    const after = ids.map(id => serviceById.get(id));
    if (after.some(s => !s)) return null;
    const hadConsultation = withConsultation(r);
    if (hadConsultation === null) return null;
    return hadConsultation
      ? calcBookingDuration(after as ServiceInfo[])
      : calcTotalDuration(after as ServiceInfo[]);
  }

  /** The reservation as it would be with the draft regions (for the live price preview). */
  function withServices(r: ReservationFull, ids: string[]): ReservationFull {
    const duration = durationFor(r, ids) ?? r.total_duration;
    return {
      ...r,
      total_duration: duration,
      end_time: `${minutesToTime(timeToMinutes(r.start_time) + duration)}:00`,
      reservation_services: ids.map(id => {
        const s = serviceById.get(id);
        return { services: s ? { id: s.id, name: s.name, price: s.price } : null };
      }),
    };
  }

  function startServicesEdit() {
    if (!selected) return;
    const ids = servicesOf(selected).map(s => s.id);
    const gender = serviceById.get(ids[0] ?? "")?.gender;
    setDraftGender(gender === "muskarci" ? "muskarci" : "zene");
    setServicesDraft(ids);
    setServicesClash(false);
  }

  function toggleDraftService(id: string) {
    setServicesClash(false);
    setServicesDraft(prev => {
      if (!prev) return prev;
      if (prev.includes(id)) return prev.filter(x => x !== id);
      const picked = serviceById.get(id);
      // "Celo telo" already covers every region except face, chin and earrings.
      if (picked && isFullBody(picked.name)) {
        return [...prev.filter(x => isAllowedWithFullBody(serviceById.get(x)?.name ?? "")), id];
      }
      return [...prev, id];
    });
  }

  async function handleServicesSave() {
    if (!selected || !servicesDraft || servicesDraft.length === 0) return;
    const duration = durationFor(selected, servicesDraft);
    if (duration == null) {
      setNotice("Lista usluga nije učitana. Osveži stranicu i pokušaj ponovo.");
      return;
    }
    const startMin = timeToMinutes(selected.start_time);
    const endTime  = `${minutesToTime(startMin + duration)}:00`;
    setSaving(true);

    // A longer appointment may now run into the next one - say so once.
    if (!servicesClash && duration > selected.total_duration) {
      const { data: day, error } = await supabase
        .from("reservations")
        .select("id, start_time, end_time, status")
        .eq("date", selected.date)
        .eq("location", selected.location)
        .neq("id", selected.id);
      if (error || !day) {
        setNotice("Provera termina nije uspela. Proveri internet vezu.");
        setSaving(false);
        return;
      }
      const clash = day.some(d =>
        isActive({ status: d.status as ReservationStatus }) &&
        startMin < timeToMinutes(d.end_time) && startMin + duration > timeToMinutes(d.start_time));
      if (clash) {
        setServicesClash(true);
        setSaving(false);
        return;
      }
    }

    const current = servicesOf(selected).map(s => s.id);
    const added   = servicesDraft.filter(id => !current.includes(id));
    const removed = current.filter(id => !servicesDraft.includes(id));

    // Add first, then remove: if a step fails the reservation never ends up
    // without regions (it would count as 0 RSD).
    if (added.length > 0) {
      const { error } = await supabase.from("reservation_services")
        .insert(added.map(id => ({ reservation_id: selected.id, service_id: id })));
      if (error) {
        console.error("Adding regions failed:", error);
        setNotice("Regije nisu sačuvane. Pokušaj ponovo.");
        setSaving(false);
        return;
      }
    }
    if (removed.length > 0) {
      const { error } = await supabase.from("reservation_services")
        .delete().eq("reservation_id", selected.id).in("service_id", removed);
      if (error) {
        console.error("Removing regions failed:", error);
        setNotice("Regije nisu do kraja sačuvane. Otvori termin ponovo i proveri.");
        setSaving(false);
        void fetchRange(weekStart, true);
        return;
      }
    }
    // A hand-typed price was for the old regions - the new ones are priced afresh.
    const { error: timeError } = await supabase.from("reservations")
      .update({ total_duration: duration, end_time: endTime, price_override: null })
      .eq("id", selected.id);
    if (timeError) {
      console.error("Updating the duration failed:", timeError);
      setNotice("Regije su sačuvane, ali trajanje termina nije. Pokušaj ponovo.");
    }

    const next = withServices(selected, servicesDraft);
    const patch: Partial<ReservationFull> = timeError
      ? { reservation_services: next.reservation_services }
      : { reservation_services: next.reservation_services, total_duration: duration, end_time: endTime, price_override: null };
    patchReservation(selected.id, patch);
    setCallReservations(prev => prev.map(r => (r.id === selected.id ? { ...r, ...patch } : r)));
    setClientGroups(prev => prev.map(g => ({
      ...g, reservations: g.reservations.map(r => (r.id === selected.id ? { ...r, ...patch } : r)),
    })));
    const updated = { ...selected, ...patch };
    setSelected(updated);
    setSelectedPrice(priceFor(updated, selectedIsFirst));
    setServicesDraft(null);
    setServicesClash(false);
    setSaving(false);
  }

  /**
   * No student ID at the treatment - strip the code so every price in the app
   * (calendar, finances) recomputes at full price, and record why.
   */
  async function handleRevokeStudentDiscount() {
    if (!selected) return;
    setSaving(true);
    const stamp = new Date().toLocaleDateString("sr-RS");
    const revokedNote = [newNotes.trim(), `Studentski popust ukinut ${stamp} - bez indeksa.`]
      .filter(Boolean)
      .join(" · ");
    const { error } = await supabase
      .from("reservations")
      .update({ promo_code: null, notes: revokedNote })
      .eq("id", selected.id);
    if (error) {
      console.error("Revoking the student discount failed:", error);
      setNotice("Popust nije ukinut. Pokušaj ponovo.");
      setSaving(false);
      return;
    }
    patchReservation(selected.id, { promo_code: null, notes: revokedNote });
    setNewNotes(revokedNote);
    setSelectedPrice(priceFor({ ...selected, promo_code: null }, selectedIsFirst));
    setSaving(false);
  }

  /** Name, phone and email of this one reservation, as corrected by hand. */
  async function handleContactSave() {
    if (!selected || !contactDraft) return;
    const name  = contactDraft.name.trim();
    const email = contactDraft.email.trim();
    const phone = contactDraft.phone.trim() || null;
    if (!name || (email && !EMAIL_REGEX.test(email))) return;
    setSaving(true);
    const patch = { customer_name: name, customer_email: email, customer_phone: phone };
    const { error } = await supabase.from("reservations").update(patch).eq("id", selected.id);
    if (error) {
      console.error("Saving the contact failed:", error);
      setNotice("Kontakt nije sačuvan. Pokušaj ponovo.");
      setSaving(false);
      return;
    }
    patchReservation(selected.id, patch);
    setCallReservations(prev => prev.map(r => (r.id === selected.id ? { ...r, ...patch } : r)));
    setClientGroups(prev => prev.map(g => ({
      ...g, reservations: g.reservations.map(r => (r.id === selected.id ? { ...r, ...patch } : r)),
    })));
    setContactDraft(null);
    setSaving(false);
    const updated = { ...selected, ...patch };
    if (email.toLowerCase() === selected.customer_email.trim().toLowerCase()) {
      setSelected(updated);
      return;
    }
    // A different email is a different history: reload the badges and price,
    // keeping a status or note typed but not saved yet.
    const keepStatus = newStatus;
    const keepNotes  = newNotes;
    void openModal(updated);
    setNewStatus(keepStatus);
    setNewNotes(keepNotes);
  }

  /**
   * Price correction: the amount actually charged, typed in by hand. Stored on
   * the reservation, so the calendar and finances show it too. Empty = back to
   * the computed price.
   */
  async function handlePriceSave() {
    if (!selected || priceDraft === null) return;
    const digits = priceDraft.replace(/[^\d]/g, "");
    const override = digits === "" ? null : Number(digits);
    setSaving(true);
    const { error } = await supabase
      .from("reservations")
      .update({ price_override: override })
      .eq("id", selected.id);
    if (error) {
      console.error("Saving the price correction failed:", error);
      setNotice("Cena nije sačuvana. Pokušaj ponovo.");
      setSaving(false);
      return;
    }
    const updated = { ...selected, price_override: override };
    patchReservation(selected.id, { price_override: override });
    setCallReservations(prev => prev.map(r => (r.id === selected.id ? { ...r, price_override: override } : r)));
    setClientGroups(prev => prev.map(g => ({
      ...g, reservations: g.reservations.map(r => (r.id === selected.id ? { ...r, price_override: override } : r)),
    })));
    setSelected(updated);
    setSelectedPrice(priceFor(updated, selectedIsFirst));
    setPriceDraft(null);
    setSaving(false);
  }

  /**
   * Puts the open appointment on another laser at the same day and time
   * (admin_set_laser, sql/lasers_phase1.sql) - refused when that laser is taken then
   * or has not started yet. Like any admin booking it may fall outside that
   * laser's hours. The client is not told: their term is the same.
   */
  async function handleLaserChange(laser: number) {
    if (!selected || selected.laser === laser) return;
    const target = studioLasers.find(l => l.laser === laser);
    const name   = target ? laserLabel(target) : "Taj laser";
    setSaving(true);
    const { data, error } = await supabase.rpc("admin_set_laser", { p_id: selected.id, p_laser: laser });
    setSaving(false);
    const result = (error ? null : data) as unknown as
      | { status: "ok" | "unchanged"; laser: number }
      | { status: "slot_taken"; clash_name: string; clash_start: string; clash_end: string }
      | { status: "laser_off" | "inactive" | "not_found" | "forbidden" | "invalid_input" }
      | null;
    if (!result) {
      setNotice("Laser nije promenjen. Proveri internet vezu.");
      return;
    }
    switch (result.status) {
      case "ok":
      case "unchanged":
        patchReservation(selected.id, { laser });
        setSelected({ ...selected, laser });
        setSuccess(`Termin je prebačen na ${name}`);
        return;
      case "slot_taken":
        setNotice(`${name} je tada zauzet: ${result.clash_name}, ${result.clash_start}–${result.clash_end}.`);
        return;
      case "laser_off":
        setNotice(`${name} tog dana još ne prima termine.`);
        return;
      case "forbidden":
        setNotice("Prijava je istekla. Osveži stranicu i prijavi se ponovo.");
        return;
      default:
        setNotice("Laser nije promenjen. Kalendar je osvežen - pokušaj ponovo.");
        void fetchRange(weekStart, true);
    }
  }

  // ── Moving an appointment (drag on the calendar, or "Pomeri termin") ──────
  // The move is saved by /api/reservation-move (which also emails the client);
  // the screen follows only once the database accepted it.

  function toMoveSubject(r: ReservationFull): MoveSubject {
    return {
      id: r.id,
      customer_name: r.customer_name,
      customer_email: r.customer_email,
      date: r.date,
      start_time: r.start_time,
      end_time: r.end_time,
      total_duration: r.total_duration,
      location: r.location,
      laser: r.laser ?? 1,
      services: servicesOf(r).map(s => s.name),
    };
  }

  /** Put a moved appointment on its new day, time (and laser) everywhere it is shown. */
  function relocateReservation(id: string, patch: Pick<ReservationFull, "date" | "start_time" | "end_time" | "laser">) {
    const move   = (r: ReservationFull) => (r.id === id ? { ...r, ...patch } : r);
    const byTime = (a: ReservationFull, b: ReservationFull) =>
      a.date !== b.date ? a.date.localeCompare(b.date) : a.start_time.localeCompare(b.start_time);

    let moved: ReservationFull | null = null;
    for (const rows of weekCache.current.values()) {
      const hit = rows.find(r => r.id === id);
      if (hit) { moved = { ...hit, ...patch }; break; }
    }
    // Cached weeks are keyed "location|monday": the row leaves its old week and
    // joins the one that holds its new date (if that week was loaded).
    for (const [key, rows] of weekCache.current) {
      const [loc, monday] = key.split("|");
      const rest   = rows.filter(r => r.id !== id);
      const sunday = toDateStr(addDays(new Date(`${monday}T00:00:00`), 6));
      weekCache.current.set(key, moved && moved.location === loc && patch.date >= monday && patch.date <= sunday
        ? [...rest, moved].sort(byTime)
        : rest);
    }
    setReservations(weekCache.current.get(`${location}|${toDateStr(weekStart)}`) ?? []);
    // The call queue only holds appointments still ahead.
    setCallReservations(prev => prev.map(move).filter(r => r.date >= toDateStr(new Date())).sort(byTime));
    setClientGroups(prev => prev.length === 0 ? prev : groupByClient(prev.flatMap(g => g.reservations).map(move)));
    setSelected(prev => (prev && prev.id === id ? { ...prev, ...patch } : prev));
  }

  function handleMoved(subject: MoveSubject, moved: MovedTo, email: MoveEmail) {
    // The database may have put it on the other laser: its own was taken then, or only the other works then.
    const laser   = moved.laser ?? subject.laser;
    const onOther = multiLaser && laser !== subject.laser ? studioLasers.find(l => l.laser === laser) : undefined;
    const where   = onOther ? ` na ${laserLabel(onOther)}` : "";
    relocateReservation(subject.id, {
      date: moved.date, start_time: `${moved.start_time}:00`, end_time: `${moved.end_time}:00`, laser,
    });
    setMoveRequest(null);
    if (email === "failed") {
      setNotice(`Termin je pomeren${where}, ali mejl klijentu nije otišao. Javi mu se telefonom.`);
      return;
    }
    setNotice(null);
    setSuccess(email === "sent" ? `Termin je pomeren${where} · klijentu je poslat mejl` : `Termin je pomeren${where}`);
  }

  // ── Call action handlers ───────────────────────────────────────────────────
  // Each one touches the screen only after the database accepted the change.
  const CALL_SAVE_FAILED = "Poziv nije sačuvan. Pokušaj ponovo.";

  async function handleCallAnswered(reservationId: string) {
    const { error } = await supabase
      .from("reservations")
      .update({ call_status: "answered" })
      .eq("id", reservationId);
    if (error) { setNotice(CALL_SAVE_FAILED); return; }
    setCallReservations(prev => prev.filter(r => r.id !== reservationId));
    patchReservation(reservationId, { call_status: "answered" });
  }

  async function handleCallNoAnswer(reservationId: string) {
    const attemptedAt = new Date().toISOString();
    const { error } = await supabase
      .from("reservations")
      .update({ call_status: "no_answer", call_attempted_at: attemptedAt })
      .eq("id", reservationId);
    if (error) { setNotice(CALL_SAVE_FAILED); return; }
    setCallReservations(prev =>
      prev.map(r => r.id === reservationId ? { ...r, call_status: "no_answer", call_attempted_at: attemptedAt } : r)
    );
    patchReservation(reservationId, { call_status: "no_answer", call_attempted_at: attemptedAt });
  }

  async function handleExpiredCancel(reservationId: string) {
    const { error } = await supabase
      .from("reservations")
      .update({ status: "cancelled" })
      .eq("id", reservationId);
    if (error) { setNotice("Termin nije otkazan. Pokušaj ponovo."); return; }
    setCallReservations(prev => prev.filter(r => r.id !== reservationId));
    // The calendar holds the same appointment — it must show as cancelled too.
    patchReservation(reservationId, { status: "cancelled" });
    setExpandedExpired(null);
  }

  // ── Derived state — confirmed future reservations not yet answered ────────
  const callQueue = callReservations;
  const badgeCount = callQueue.length;

  const ds        = toDateStr(selectedDate);
  const todayStr  = toDateStr(now);
  const nowMin    = now.getHours() * 60 + now.getMinutes();
  const weekDates = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const weekEnd   = addDays(weekStart, 6);

  const staffById = useMemo(() => new Map(staff.map((m) => [m.id, m])), [staff]);

  /** Everything the calendar needs to know about each of the seven days (of the laser on screen). */
  const days = useMemo(() => weekDates.map((date) => {
    const dateStr = toDateStr(date);
    const rows    = reservations.filter(r => r.date === dateStr && (viewLaser === null || r.laser === viewLaser));
    return {
      date,
      dateStr,
      // The laser on screen works its own hours (none before it has started).
      windows: resolveWindows(dateStr, availability, hoursLaser),
      hasOverride: dateStr in hours.overrides || dateStr in staffSchedule.overrides,
      staffNames: resolveStaff(dateStr, staffSchedule)
        .map((id) => staffById.get(id)?.name)
        .filter((n): n is string => !!n),
      activeCount: rows.filter(isActive).length,
      cards:   layoutDay(rows),
    };
  }), [weekDates, reservations, availability, hours, hoursLaser, staffSchedule, staffById, viewLaser]);

  // The grid spans the week's working hours and appointments (plus a margin),
  // so the screen is not spent on hours when nobody is in the studio.
  const { gridStart, gridEnd } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const day of days) {
      for (const w of day.windows ?? []) { lo = Math.min(lo, w.start); hi = Math.max(hi, w.end); }
      for (const r of day.cards) {
        const start = timeToMinutes(r.start_time);
        lo = Math.min(lo, start);
        hi = Math.max(hi, start + r.total_duration, timeToMinutes(r.end_time));
      }
    }
    if (!Number.isFinite(lo)) return { gridStart: FALLBACK_START, gridEnd: FALLBACK_END };
    return {
      gridStart: Math.max(0, Math.floor((lo - 30) / 60) * 60),
      gridEnd:   Math.min(24 * 60, Math.ceil((hi + 30) / 60) * 60),
    };
  }, [days]);
  const gridHeight = toHeight(gridEnd - gridStart);
  const hourMarks  = useMemo(
    () => Array.from({ length: (gridEnd - gridStart) / 60 + 1 }, (_, i) => gridStart + i * 60),
    [gridStart, gridEnd],
  );

  const overrideIsException = !!overrideDate
    && (overrideDate in hours.overrides || overrideDate in staffSchedule.overrides);

  /** The day the phone layout shows (it has room for one). */
  const mobileDay = days.find(d => d.dateStr === ds) ?? days[0];

  // ── Drag to move ────────────────────────────────────────────────────────────
  // Desktop: drag a card to another time or day. Phone / tablet: hold, then drag.
  // A drop only proposes the new time - the move dialog confirms and saves it.
  const calendarDrag = useCalendarDrag({
    pxPerMin: PX_PER_MIN,
    snapMin:  SLOT_SIZE,
    minStart: gridStart,
    // An appointment must end before midnight (the database refuses anything later).
    maxEnd:   Math.min(gridEnd, 24 * 60 - SLOT_SIZE),
    // Within the laser on screen. The database keeps it there when that laser works then (or none
    // does); otherwise it goes on the laser that works - the toast says so.
    isFree: (id, date, start, end) => !reservations.some(r =>
      r.id !== id && r.date === date && isActive(r) && (viewLaser === null || r.laser === viewLaser) &&
      start < timeToMinutes(r.end_time) && end > timeToMinutes(r.start_time)),
    onDrop: (item, date, start) => {
      const r = reservations.find(x => x.id === item.id);
      if (r) setMoveRequest({ subject: toMoveSubject(r), proposed: { date, time: minutesToTime(start) } });
    },
    onBlocked: () => setNotice("Tu je već drugi termin - prevuci na slobodno mesto."),
  });

  // Swipe left / right on the phone calendar for the next / previous day.
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const onCalendarTouchStart = (e: ReactTouchEvent) => {
    const t = e.touches[0];
    swipe.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
  };
  const onCalendarTouchEnd = (e: ReactTouchEvent) => {
    const start = swipe.current;
    swipe.current = null;
    // A card was being dragged - that was not a swipe.
    if (!start || window.innerWidth >= 768 || calendarDrag.justDragged()) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    // Clearly sideways only, so scrolling through the hours never flips the day.
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    shiftDay(dx < 0 ? 1 : -1);
  };

  /** Today's working hours for the header — from the schedule, whichever week is on screen. */
  const todayWindows = resolveWindows(todayStr, availability);
  const openNow      = (todayWindows ?? []).find(w => nowMin >= w.start && nowMin < w.end) ?? null;
  const opensLater   = (todayWindows ?? []).find(w => w.start > nowMin) ?? null;

  // ── Password screen ─────────────────────────────────────────────────────────
  if (!authenticated) {
    return <AdminLogin icon={Calendar} location={location} onSignIn={signIn} checking={authState === null} />;
  }

  // ── Calendar screen ─────────────────────────────────────────────────────────
  return (
    <main className="h-dvh max-h-dvh flex flex-col bg-background overflow-hidden text-foreground admin-theme" style={locationTheme(location)}>
      <style jsx global>{` .animate-promo-in { display: none !important; } `}</style>

      <AdminHeader
        current="admin"
        location={location}
        onLocationChange={handleLocationChange}
        onLogout={handleLogout}
        laserSwitch={(activeTab === "calendar" || activeTab === "hours") && viewLaser !== null
          ? <AdminLaserSwitch lasers={studioLasers} value={viewLaser} onChange={setLaser} />
          : undefined}
      >
        {/* Is the studio working right now */}
        <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-foreground/3 border border-foreground/5">
          <span className="relative flex w-2.5 h-2.5 shrink-0">
            {openNow && <span className="absolute inset-0 rounded-full bg-green-400/60 animate-ping" />}
            <span className={`relative w-2.5 h-2.5 rounded-full ${openNow ? "bg-green-400" : "bg-foreground/25"}`} />
          </span>
          {firstLoad.hours ? (
            <div className="leading-tight admin-fade-in">
              <p className={`text-[11px] font-bold font-poppins uppercase tracking-wider ${openNow ? "text-green-400" : "text-foreground/68"}`}>
                {openNow ? `Otvoreno do ${fmtMin(openNow.end)}` : opensLater ? `Otvara se u ${fmtMin(opensLater.start)}` : "Zatvoreno"}
              </p>
              <p className="text-[10px] font-medium font-poppins text-foreground/55 tabular-nums">
                Danas: {fmtWindows(todayWindows) ?? "ne radi"}
              </p>
            </div>
          ) : (
            // Not "Zatvoreno" for a moment before the hours arrive.
            <div className="flex flex-col gap-1.5 py-0.5" aria-hidden>
              <span className="bm-skeleton h-2.5 w-24 rounded" />
              <span className="bm-skeleton h-2 w-16 rounded" />
            </div>
          )}
        </div>

        {/* Legend — what a card's look means */}
        <div className="hidden 2xl:flex items-center gap-4 text-[11px] font-bold font-poppins text-foreground/60 uppercase tracking-wider">
          <span className="flex items-center gap-2">
            <span className="w-4 h-3.5 rounded border-l-4 border-green-400 bg-green-400/20" />
            Potvrđeno
          </span>
          <span className="flex items-center gap-2">
            <span className="w-4 h-3.5 rounded border border-dashed border-red-400/60 bg-red-400/10" />
            Otkazano
          </span>
          <span className="flex items-center gap-2">
            <span className="w-4 h-3.5 rounded border border-foreground/30 bg-foreground/10" />
            Crna lista
          </span>
        </div>
      </AdminHeader>

      {/* Toolbar — tablet / desktop. On a phone the tabs live in the bottom bar
          and the week controls sit on top of the calendar itself. */}
      <div className="hidden md:block bg-surface border-b border-foreground/5 px-8 py-4 shrink-0 z-10 shadow-xs">
        <div className="max-w-400 mx-auto flex items-center justify-between gap-4">

          {/* Tab Switcher */}
          <div className="flex items-center bg-foreground/3 rounded-2xl p-1 shadow-inner">
            {TABS.map(({ key, label, Icon }) => (
              <button
                key={key}
                onClick={() => setActiveTab(key)}
                className={`h-9 px-5 flex items-center gap-2 rounded-xl text-xs font-bold font-poppins uppercase tracking-widest transition-all cursor-pointer ${
                  activeTab === key
                    ? "bg-accent/15 text-accent shadow-sm"
                    : "text-foreground/60 hover:text-foreground/76"
                }`}
              >
                <Icon size={14} />
                <span className="hidden lg:inline">{label}</span>
                {key === "calls" && badgeCount > 0 && (
                  <span className="min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-bold flex items-center justify-center bg-amber-400 text-[#241703]">
                    {badgeCount}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Calendar nav — only visible in calendar tab */}
          {activeTab === "calendar" && (
            <>
              <div className="flex items-center gap-4 flex-1">
                <div className="flex items-center bg-foreground/3 rounded-2xl p-1 shadow-inner">
                  <button onClick={() => setWeekStart(d => addDays(d, -7))} aria-label="Prethodna nedelja" className="w-9 h-9 flex items-center justify-center rounded-xl hover:bg-foreground/8 transition-all active:scale-90 cursor-pointer"><ChevronLeft size={20}/></button>
                  <div className="px-6 lg:px-8 text-center min-w-48 lg:min-w-55">
                    <p className="text-[10px] font-bold font-poppins uppercase tracking-[0.2em] text-foreground/50 leading-none mb-1">Pregled nedelje</p>
                    <p className="text-base font-bold font-poppins truncate">{fmtShort(weekStart)} – {fmtShort(weekEnd)}</p>
                  </div>
                  <button onClick={() => setWeekStart(d => addDays(d, 7))} aria-label="Sledeća nedelja" className="w-9 h-9 flex items-center justify-center rounded-xl hover:bg-foreground/8 transition-all active:scale-90 cursor-pointer"><ChevronRight size={20}/></button>
                </div>
                <button onClick={goToday} className="h-11 px-6 flex items-center justify-center rounded-2xl border-2 border-accent/30 text-accent text-xs font-bold font-poppins hover:bg-accent/10 transition-all shadow-sm cursor-pointer">DANAS</button>
              </div>

              <button
                onClick={() => setReservationModalOpen(true)}
                className="h-11 flex items-center justify-center gap-2 px-6 lg:px-10 rounded-2xl bg-accent text-on-accent text-xs font-bold font-poppins hover:shadow-lg hover:shadow-accent/20 transition-all active:scale-95 cursor-pointer"
              >
                <CalendarPlus size={18} />
                <span className="uppercase tracking-widest">Novi termin</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Mounted only while open: it starts fresh each time and costs nothing while closed */}
      {reservationModalOpen && (
        <AdminReservationModal
          isOpen
          location={location}
          laser={viewLaser}
          onClose={() => setReservationModalOpen(false)}
          onSuccess={() => fetchRange(weekStart)}
        />
      )}

      {/* ── Calls Tab ───────────────────────────────────────────────────────── */}
      {activeTab === "calls" && (
        <div className="flex-1 min-h-0 overflow-auto overscroll-y-contain custom-scrollbar">
          <div className="max-w-2xl mx-auto px-3 sm:px-4 py-4 sm:py-6 space-y-3">
            {callsLoading && (
              <div className="space-y-3" role="status" aria-label="Pozivi se učitavaju">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="rounded-2xl border border-foreground/8 bg-surface p-4 flex items-center gap-3">
                    <span className="bm-skeleton w-11 h-11 rounded-xl shrink-0" />
                    <span className="flex-1 space-y-2">
                      <span className="block bm-skeleton h-3.5 w-2/5 rounded" />
                      <span className="block bm-skeleton h-2.5 w-3/5 rounded" />
                    </span>
                    <span className="bm-skeleton w-24 h-9 rounded-xl shrink-0" />
                  </div>
                ))}
              </div>
            )}

            {!callsLoading && callQueue.length === 0 && (
              <div className="flex flex-col items-center justify-center py-20 gap-4">
                <div className="w-16 h-16 rounded-2xl bg-green-400/10 border border-green-400/30 flex items-center justify-center">
                  <PhoneCall size={28} className="text-green-400" />
                </div>
                <p className="text-sm font-bold font-poppins text-foreground/60 uppercase tracking-widest">Nema čekajućih poziva</p>
              </div>
            )}

            {!callsLoading && callQueue.map(r => {
              const isExpired = r.call_status === "no_answer" && r.call_attempted_at
                && (Date.now() - new Date(r.call_attempted_at).getTime()) >= 24 * 3_600_000;
              const isNoAnswerRecent = r.call_status === "no_answer" && !isExpired;
              const hoursLeft = (isNoAnswerRecent && r.call_attempted_at)
                ? hoursUntilExpiry(r.call_attempted_at)
                : null;
              const showConfirm = expandedExpired === r.id;

              return (
                <div
                  key={r.id}
                  className={`rounded-2xl border-2 bg-surface shadow-sm overflow-hidden transition-all ${
                    isExpired
                      ? "border-red-400/30"
                      : isNoAnswerRecent
                      ? "border-amber-400/30"
                      : "border-foreground/5"
                  }`}
                >
                  {/* Row */}
                  <div className="p-4 flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-4">
                    <div className="flex items-start gap-3 sm:gap-4 flex-1 min-w-0">
                    {/* Status icon */}
                    <div className={`shrink-0 w-10 h-10 rounded-xl flex items-center justify-center ${
                      isExpired ? "bg-red-400/10" : isNoAnswerRecent ? "bg-amber-400/10" : "bg-foreground/3"
                    }`}>
                      {isExpired
                        ? <AlertTriangle size={18} className="text-red-400" />
                        : isNoAnswerRecent
                        ? <PhoneOff size={18} className="text-amber-500" />
                        : <Phone size={18} className="text-foreground/50" />
                      }
                    </div>

                    {/* Info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-bold font-poppins text-foreground truncate">{r.customer_name}</p>
                        {r.call_status === "none" && (
                          <span className="text-[10px] font-bold font-poppins uppercase tracking-widest text-foreground/60 bg-foreground/5 px-2 py-0.5 rounded-lg border border-foreground/8">
                            Nije pozvan
                          </span>
                        )}
                        {isExpired && (
                          <span className="text-[10px] font-bold font-poppins uppercase tracking-widest text-red-400 bg-red-400/10 px-2 py-0.5 rounded-lg border border-red-400/30">
                            Rok istekao
                          </span>
                        )}
                        {isNoAnswerRecent && hoursLeft !== null && (
                          <span className="text-[10px] font-bold font-poppins text-amber-300 bg-amber-400/10 px-2 py-0.5 rounded-lg border border-amber-400/30">
                            Ponovi za {hoursLeft < 1 ? `${Math.ceil(hoursLeft * 60)} min` : `${Math.ceil(hoursLeft)}h`}
                          </span>
                        )}
                      </div>
                      {r.customer_phone ? (
                        <a href={`tel:${r.customer_phone.replace(/\s/g, "")}`} className="inline-block text-[13px] font-semibold font-poppins text-accent mt-0.5 tabular-nums underline-offset-2 hover:underline">
                          {r.customer_phone}
                        </a>
                      ) : (
                        <p className="text-[12px] font-medium font-poppins text-foreground/68 mt-0.5">—</p>
                      )}
                      <p className="text-[11px] font-poppins text-foreground/50 mt-1">
                        {fmtFull(new Date(`${r.date}T00:00:00`))} · {r.start_time.slice(0, 5)} – {r.end_time.slice(0, 5)}
                      </p>
                    </div>

                    </div>

                    {/* Actions */}
                    <div className="grid grid-cols-2 sm:flex sm:flex-col gap-2 sm:items-stretch sm:shrink-0">
                      {isExpired ? (
                        <>
                          <button
                            onClick={() => handleCallAnswered(r.id)}
                            className="h-11 sm:h-9 px-4 rounded-xl bg-green-400/10 text-green-400 text-[11px] font-bold font-poppins border border-green-400/30 hover:bg-green-400/20 transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <PhoneCall size={13} />
                            Javio se
                          </button>
                          <button
                            onClick={() => setExpandedExpired(showConfirm ? null : r.id)}
                            className="h-11 sm:h-9 px-4 rounded-xl bg-red-400/10 text-red-400 text-[11px] font-bold font-poppins border border-red-400/30 hover:bg-red-400/20 transition-all active:scale-95 cursor-pointer"
                          >
                            Otkaži?
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            onClick={() => handleCallAnswered(r.id)}
                            className="h-11 sm:h-9 px-4 rounded-xl bg-green-400/10 text-green-400 text-[11px] font-bold font-poppins border border-green-400/30 hover:bg-green-400/20 transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <PhoneCall size={13} />
                            Javio se
                          </button>
                          <button
                            onClick={() => handleCallNoAnswer(r.id)}
                            className="h-11 sm:h-9 px-4 rounded-xl bg-foreground/3 text-foreground/68 text-[11px] font-bold font-poppins border border-foreground/5 hover:bg-amber-400/10 hover:text-amber-300 hover:border-amber-400/30 transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <PhoneOff size={13} />
                            Nije se javio
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Inline confirm for expired */}
                  {showConfirm && (
                    <div className="px-4 pb-4 pt-0">
                      <div className="rounded-xl bg-red-400/10 border border-red-400/30 p-4 space-y-3">
                        <p className="text-[12px] font-poppins text-red-400 font-medium">
                          Rok od 24h je istekao. Otkazati ovaj termin?
                        </p>
                        <div className="flex gap-2">
                          <button
                            onClick={() => handleExpiredCancel(r.id)}
                            className="flex-1 h-10 rounded-xl bg-red-500 text-white text-[11px] font-bold font-poppins hover:bg-red-600 transition-all active:scale-95"
                          >
                            Otkaži termin
                          </button>
                          <button
                            onClick={() => setExpandedExpired(null)}
                            className="flex-1 h-10 rounded-xl bg-surface text-foreground/68 text-[11px] font-bold font-poppins border border-foreground/10 hover:bg-foreground/3 transition-all active:scale-95"
                          >
                            Ostavi na čekanju
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Clients Tab ─────────────────────────────────────────────────────── */}
      {activeTab === "clients" && (
        <div className="flex-1 min-h-0 overflow-auto overscroll-y-contain custom-scrollbar">
          <div className="max-w-3xl mx-auto px-3 sm:px-4 py-4 sm:py-6">

            {/* Search field */}
            <div className="relative mb-5">
              <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-foreground/42 pointer-events-none" />
              <input
                value={clientQuery}
                onChange={(e) => setClientQuery(e.target.value)}
                placeholder="Ime, email ili telefon…"
                autoFocus
                className="w-full h-13 pl-12 pr-11 rounded-2xl border-2 border-foreground/10 bg-surface font-poppins text-sm focus:outline-none focus:border-accent/40 transition-colors shadow-sm"
              />
              {clientQuery && (
                <button
                  type="button"
                  onClick={() => setClientQuery("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-lg text-foreground/50 hover:bg-foreground/5 hover:text-foreground/76 transition-colors cursor-pointer"
                  aria-label="Očisti pretragu"
                >
                  <X size={15} />
                </button>
              )}
            </div>

            {clientsLoading && (
              <div className="flex justify-center py-12">
                <div className="w-10 h-10 border-3 border-accent border-t-transparent rounded-full animate-spin shadow-lg" />
              </div>
            )}

            {!clientsLoading && clientQuery.trim().length < 2 && (
              <div className="flex flex-col items-center justify-center py-20 gap-4">
                <div className="w-16 h-16 rounded-2xl bg-foreground/3 border border-foreground/8 flex items-center justify-center">
                  <Search size={28} className="text-foreground/38" />
                </div>
                <p className="text-sm font-bold font-poppins text-foreground/60 uppercase tracking-widest">Unesite bar dva slova</p>
                <p className="text-xs font-poppins text-foreground/55 text-center max-w-xs leading-relaxed">
                  Pretražuje se cela istorija — ime, email i telefon, bez obzira na datum termina.
                </p>
              </div>
            )}

            {!clientsLoading && clientsSearched && clientGroups.length === 0 && (
              <div className="flex flex-col items-center justify-center py-20 gap-4">
                <div className="w-16 h-16 rounded-2xl bg-foreground/3 border border-foreground/8 flex items-center justify-center">
                  <User size={28} className="text-foreground/38" />
                </div>
                <p className="text-sm font-bold font-poppins text-foreground/60 uppercase tracking-widest">Nema rezultata</p>
              </div>
            )}

            {!clientsLoading && clientGroups.length > 0 && (
              <>
                <p className="text-[11px] font-bold font-poppins text-foreground/50 uppercase tracking-widest mb-3 px-1">
                  {clientGroups.length} {srPlural(clientGroups.length, "klijent", "klijenta", "klijenata")}
                </p>
                <div className="space-y-3">
                  {clientGroups.map((c) => {
                    const open = expandedClient === c.key;
                    return (
                      <div
                        key={c.key}
                        className={`rounded-2xl border-2 bg-surface shadow-sm overflow-hidden transition-all ${
                          c.blacklisted ? "border-red-400/30" : "border-foreground/5"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedClient(open ? null : c.key)}
                          className="w-full p-4 flex items-start gap-4 text-left cursor-pointer hover:bg-foreground/1 transition-colors"
                        >
                          <div className={`shrink-0 w-10 h-10 rounded-xl flex items-center justify-center ${
                            c.blacklisted ? "bg-red-400/10" : "bg-accent/8"
                          }`}>
                            {c.blacklisted
                              ? <Ban size={18} className="text-red-400" />
                              : <User size={18} className="text-accent" />}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-sm font-bold font-poppins text-foreground truncate">{c.name}</p>
                              {c.blacklisted && (
                                <span className="text-[10px] font-bold font-poppins uppercase tracking-widest text-red-400 bg-red-400/10 px-2 py-0.5 rounded-lg border border-red-400/30">
                                  Crna lista
                                </span>
                              )}
                            </div>
                            {c.email && <p className="text-[12px] font-medium font-poppins text-foreground/68 mt-0.5 truncate">{c.email}</p>}
                            <p className="text-[11px] font-poppins text-foreground/55 mt-0.5">{c.phone ?? "—"}</p>

                            <div className="flex items-center gap-3 mt-2 flex-wrap">
                              <span className="text-[11px] font-bold font-poppins text-accent bg-accent/8 px-2 py-0.5 rounded-lg">
                                {c.visits} {srPlural(c.visits, "dolazak", "dolaska", "dolazaka")}
                              </span>
                              {c.cancelled > 0 && (
                                <span className="text-[11px] font-poppins text-foreground/60">
                                  {c.cancelled} otkazano
                                </span>
                              )}
                              {c.lastVisit && (
                                <span className="text-[11px] font-poppins text-foreground/60">
                                  poslednji put {fmtShort(new Date(`${c.lastVisit}T00:00:00`))}
                                </span>
                              )}
                            </div>
                          </div>

                          <ChevronRight
                            size={18}
                            className={`shrink-0 text-foreground/38 mt-1 transition-transform ${open ? "rotate-90" : ""}`}
                          />
                        </button>

                        {open && (
                          <div className="px-4 pb-4 pt-0 space-y-2">
                            <button
                              type="button"
                              onClick={() => void openKarton(c.reservations[0].id)}
                              disabled={openingKarton !== null}
                              className="w-full min-h-11 px-3 flex items-center justify-center gap-2 rounded-xl border border-accent/30 bg-accent/10 hover:bg-accent/15 text-accent text-[13px] font-bold font-poppins transition-colors cursor-pointer disabled:opacity-60"
                            >
                              <NotebookPen size={15} className="shrink-0" />
                              <span className="truncate">Karton: {c.name}</span>
                            </button>
                            {c.reservations.map((r) => {
                              const st = STATUS_STYLES[r.status] ?? UNKNOWN_STATUS_STYLE;
                              const services = r.reservation_services
                                .map(rs => rs.services?.name).filter(Boolean).join(", ");
                              return (
                                <div key={r.id} className="flex items-stretch gap-2">
                                  <button
                                    type="button"
                                    onClick={() => openModal(r)}
                                    className="flex-1 min-w-0 flex items-center gap-3 p-3 rounded-xl border border-foreground/8 hover:border-accent/30 hover:bg-accent/10 transition-all text-left cursor-pointer"
                                  >
                                    <span className={`w-2 h-2 rounded-full shrink-0 ${st.dot}`} />
                                    <div className="flex-1 min-w-0">
                                      <p className="text-[12px] font-bold font-poppins text-foreground/82">
                                        {fmtFull(new Date(`${r.date}T00:00:00`))} · {r.start_time.slice(0, 5)}
                                      </p>
                                      {services && (
                                        <p className="text-[11px] font-poppins text-foreground/60 truncate mt-0.5">{services}</p>
                                      )}
                                    </div>
                                    <span className={`shrink-0 text-[10px] font-bold font-poppins uppercase tracking-wider px-2 py-1 rounded-lg ${st.bg} ${st.text}`}>
                                      {st.label}
                                    </span>
                                  </button>
                                  {/* One email can hide several people (a filler address), so each booking opens its own person's card. */}
                                  <button
                                    type="button"
                                    onClick={() => void openKarton(r.id)}
                                    disabled={openingKarton !== null}
                                    aria-label={`Karton: ${r.customer_name}`}
                                    title={`Karton: ${r.customer_name}`}
                                    className="shrink-0 w-11 flex items-center justify-center rounded-xl border border-foreground/8 text-foreground/60 hover:text-accent hover:border-accent/30 hover:bg-accent/10 transition-all cursor-pointer disabled:opacity-60"
                                  >
                                    <NotebookPen size={16} />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── Working Hours Tab ────────────────────────────────────────────────── */}
      {activeTab === "hours" && (
        <div className="flex-1 min-h-0 overflow-auto overscroll-y-contain custom-scrollbar">
          <div className="max-w-3xl mx-auto px-3 sm:px-4 py-4 sm:py-6">
            {/* Team */}
            <div className="mb-8">
              <h2 className="text-lg font-bold font-playfair">Zaposleni</h2>
              <p className="text-xs font-poppins text-foreground/64 mt-1 mb-4 leading-relaxed">
                Ista lista važi za oba studija. Ime možeš da izmeniš direktno u polju.
              </p>
              <div className="rounded-2xl border border-foreground/8 bg-surface p-4 shadow-sm space-y-2">
                {staff.filter((m) => m.active).map((m) => (
                  <div key={`${m.id}:${m.name}`} className="flex items-center gap-2">
                    <input
                      defaultValue={m.name}
                      onBlur={(e) => renameStaffMember(m.id, e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                      aria-label="Ime zaposlenog"
                      className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-foreground/10 bg-transparent font-poppins text-sm focus:outline-none focus:border-accent/40 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => removeStaffMember(m.id)}
                      className="shrink-0 h-9 px-3 rounded-lg bg-red-400/10 border border-red-400/30 text-[11px] font-bold font-poppins text-red-400 hover:bg-red-400/20 transition-all cursor-pointer"
                    >
                      Ukloni
                    </button>
                  </div>
                ))}
                <form
                  onSubmit={(e) => { e.preventDefault(); void addStaffMember(); }}
                  className="flex items-center gap-2 pt-1"
                >
                  <input
                    value={newStaffName}
                    onChange={(e) => setNewStaffName(e.target.value)}
                    placeholder="Ime novog zaposlenog"
                    className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-foreground/10 bg-transparent font-poppins text-sm focus:outline-none focus:border-accent/40 transition-colors"
                  />
                  <button
                    type="submit"
                    disabled={!newStaffName.trim()}
                    className="shrink-0 h-9 px-3 rounded-lg bg-accent/10 border border-accent/15 text-accent text-[11px] font-bold font-poppins hover:bg-accent/15 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-default flex items-center gap-1"
                  >
                    <Plus size={13} /> Dodaj
                  </button>
                </form>
              </div>
            </div>

            {weeklyHours ? (<>
            <div className="mb-5">
              <h2 className="text-lg font-bold font-playfair">
                Nedeljni šablon radnog vremena{viewLaserInfo ? ` · ${laserLabel(viewLaserInfo)}` : ""}
              </h2>
              <p className="text-xs font-poppins text-foreground/64 mt-1 leading-relaxed">
                {multiLaser
                  ? "Svaki laser ima svoje radno vreme - drugi laser biraš gore (Stari | Novi). Ko radi važi za ceo studio. "
                  : "Podrazumevano radno vreme i ko radi po danu. "}
                Izmene se čuvaju odmah. Za poseban raspored na pojedinačan datum, klikni na zaglavlje
                dana u kalendaru (izuzetak).
              </p>
              {viewLaserInfo?.active_from && viewLaserInfo.active_from > todayStr && (
                <p className="mt-2 flex items-start gap-1.5 text-[12px] font-semibold font-poppins text-amber-300 leading-snug">
                  <AlertTriangle size={14} className="shrink-0 mt-px" />
                  {laserLabel(viewLaserInfo)} prima termine od {fmtFull(new Date(`${viewLaserInfo.active_from}T00:00:00`))} -
                  radno vreme upisano ovde važi od tog dana.
                </p>
              )}
            </div>
            <div className="space-y-3">
              {SR_DAYS_LONG.map((dayName, idx) => {
                const dayWindows = hours.template[idx] ?? [];
                const dayStaff   = staffSchedule.template[idx] ?? [];
                // Who works belongs to the studio: shown while any laser works that weekday.
                const studioOpen = studioLasers.some(l => (laserHours(availability, l.laser).template[idx] ?? []).length > 0);
                return (
                  <div key={dayName} className="rounded-2xl border border-foreground/8 bg-surface p-4 shadow-sm">
                    <HoursEditor
                      title={dayName}
                      windows={dayWindows}
                      fallback={usualWindows}
                      onChange={(next) => saveTemplateDay(idx, next)}
                    />
                    {/* A closed day needs no one - unless someone is still on it. */}
                    {(studioOpen || dayStaff.length > 0) && (
                      <>
                        <p className="mt-4 mb-2 text-[10px] font-bold font-poppins uppercase tracking-widest text-foreground/55">Ko radi</p>
                        <StaffPicker
                          staff={staff}
                          selected={dayStaff}
                          onChange={(next) => saveTemplateStaff(idx, next)}
                        />
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            </>) : (() => {
              // No default hours (Sombor): the staff work shifts and open each day by hand.
              const lastOpen = lastOpenDay(availability, todayStr);
              const coveredTo = toDateStr(addDays(now, PUBLIC_HORIZON_DAYS - 1));
              return (
                <div>
                  <h2 className="text-lg font-bold font-playfair">Radno vreme</h2>
                  <div className="mt-3 rounded-2xl border border-foreground/8 bg-surface p-4 shadow-sm space-y-3">
                    <p className="text-sm font-poppins text-foreground/82 leading-relaxed">
                      {getLocation(location).name} nema podrazumevano radno vreme: svaki dan je zatvoren dok ga ne otvoriš.
                      Dan otvaraš klikom na njegovo zaglavlje u kalendaru - tu biraš radno vreme i ko radi.
                    </p>
                    <p className="text-xs font-poppins text-foreground/64 leading-relaxed">
                      Dogovor: termini su uvek otvoreni bar dve nedelje unapred.
                    </p>
                    <p className="text-[13px] font-bold font-poppins text-foreground">
                      {lastOpen
                        ? <>Otvoreno do: <span className="text-accent">{fmtFull(new Date(`${lastOpen}T00:00:00`))}</span></>
                        : "Nijedan dan još nije otvoren."}
                    </p>
                    {(!lastOpen || lastOpen < coveredTo) && (
                      <p className="flex items-start gap-1.5 text-[12px] font-semibold font-poppins text-amber-300 leading-snug">
                        <AlertTriangle size={14} className="shrink-0 mt-px" />
                        Otvori dane bar do {fmtFull(new Date(`${coveredTo}T00:00:00`))}.
                      </p>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ── Calendar Tab ─────────────────────────────────────────────────────── */}
      {activeTab === "calendar" && (
        <div className="flex-1 min-h-0 flex flex-col relative isolate bg-background">
          {/* Loading: a thin bar — the calendar underneath stays readable */}
          <div
            aria-hidden
            className={`absolute top-0 inset-x-0 h-0.5 z-30 overflow-hidden pointer-events-none transition-opacity duration-300 ${loading ? "opacity-100" : "opacity-0"}`}
          >
            {loading && calendarReady && <div className="admin-loading-bar h-full w-1/3 bg-accent" />}
          </div>

          {!calendarReady ? <CalendarSkeleton /> : (
          <div
            ref={calendarDrag.scrollerRef}
            className="flex-1 min-h-0 overflow-auto overscroll-y-contain custom-scrollbar admin-fade-in"
            onTouchStart={onCalendarTouchStart}
            onTouchEnd={onCalendarTouchEnd}
          >
            <div className="max-w-400 mx-auto min-w-full">

              {/* Day headers */}
              <div ref={calendarDrag.headerRef} className="sticky top-0 z-20 bg-surface border-b border-foreground/8 shadow-md shadow-black/20">

                {/* Phone — week controls, the week as a strip, then the chosen day */}
                <div className="md:hidden">
                  <div className="flex items-center gap-1.5 px-2 pt-2">
                    <button
                      type="button"
                      onClick={() => shiftDay(-7)}
                      aria-label="Prethodna nedelja"
                      className="w-9 h-9 flex items-center justify-center rounded-xl text-foreground/70 active:bg-foreground/8 transition-colors cursor-pointer"
                    >
                      <ChevronLeft size={20} />
                    </button>
                    <p className="flex-1 text-center text-[13px] font-bold font-poppins tabular-nums truncate">
                      {fmtShort(weekStart)} – {fmtShort(weekEnd)}
                    </p>
                    <button
                      type="button"
                      onClick={() => shiftDay(7)}
                      aria-label="Sledeća nedelja"
                      className="w-9 h-9 flex items-center justify-center rounded-xl text-foreground/70 active:bg-foreground/8 transition-colors cursor-pointer"
                    >
                      <ChevronRight size={20} />
                    </button>
                    <button
                      type="button"
                      onClick={goToday}
                      disabled={ds === todayStr}
                      className="h-8 px-3 rounded-lg border border-accent/40 text-accent text-[10px] font-bold font-poppins uppercase tracking-widest active:bg-accent/10 transition-colors cursor-pointer disabled:border-foreground/10 disabled:text-foreground/40 disabled:cursor-default"
                    >
                      Danas
                    </button>
                  </div>
                  <div className="grid grid-cols-7 gap-1 px-2 pt-1.5">
                    {days.map((day, i) => {
                      const isSelected = day.dateStr === mobileDay.dateStr;
                      const isDayToday = day.dateStr === todayStr;
                      return (
                        <button
                          key={day.dateStr}
                          type="button"
                          onClick={() => setSelectedDate(day.date)}
                          aria-pressed={isSelected}
                          className={`h-14 flex flex-col items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                            isSelected
                              ? "bg-accent border-accent text-on-accent shadow-md shadow-accent/20"
                              : isDayToday
                              ? "border-accent/50 text-accent"
                              : day.windows
                              ? "border-transparent text-foreground/82 active:bg-foreground/5"
                              : "border-transparent text-foreground/45 active:bg-foreground/5"
                          }`}
                        >
                          <span className="text-[9px] font-bold font-poppins uppercase tracking-wider opacity-70 leading-none">{SR_DAYS_SHORT[i]}</span>
                          <span className="text-base font-bold font-poppins leading-tight tabular-nums mt-0.5">{day.date.getDate()}</span>
                          {/* Appointments that day: a count, or a cross when closed */}
                          <span className="h-3 flex items-center justify-center">
                            {day.activeCount > 0 ? (
                              <span className={`min-w-4 px-1 rounded-full text-[9px] font-bold font-poppins leading-3 tabular-nums ${
                                isSelected ? "bg-on-accent/20" : "bg-accent/15 text-accent"
                              }`}>
                                {day.activeCount}
                              </span>
                            ) : !day.windows ? (
                              <X size={9} strokeWidth={3} className="opacity-60" />
                            ) : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`shrink-0 px-2 py-1 rounded-lg text-[11px] font-bold font-poppins tabular-nums ${
                        mobileDay.windows ? "bg-accent/15 text-accent" : "bg-foreground/5 text-foreground/60"
                      }`}>
                        {fmtWindows(mobileDay.windows) ?? "Zatvoreno"}
                      </span>
                      <span className="text-[11px] font-medium font-poppins text-foreground/60 truncate">
                        {mobileDay.activeCount} {srPlural(mobileDay.activeCount, "termin", "termina", "termina")}
                        {mobileDay.staffNames.length > 0 ? ` · ${mobileDay.staffNames.join(", ")}` : ""}
                        {weeklyHours && mobileDay.hasOverride && <span className="text-rose font-bold"> · izuzetak</span>}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openOverride(mobileDay.dateStr)}
                      className="shrink-0 h-8 px-2.5 rounded-lg border border-foreground/10 text-[10px] font-bold font-poppins uppercase tracking-wider text-foreground/68 active:bg-foreground/5 transition-colors cursor-pointer flex items-center gap-1.5"
                    >
                      <Clock size={12} /> Izmeni
                    </button>
                  </div>
                </div>

                {/* Desktop — click a day to edit its hours */}
                <div className="hidden md:grid grid-cols-[80px_repeat(7,1fr)]">
                  <div className="flex items-center justify-center border-r border-foreground/5"><Clock size={14} className="text-foreground/38" /></div>
                  {days.map((day, i) => {
                    const isDayToday = day.dateStr === todayStr;
                    return (
                      <button
                        key={day.dateStr}
                        type="button"
                        onClick={() => openOverride(day.dateStr)}
                        title="Izmeni radno vreme i ko radi ovaj dan"
                        className={`py-3 px-2 flex flex-col items-center gap-1.5 w-full border-l border-foreground/5 first:border-l-0 cursor-pointer transition-colors ${
                          isDayToday ? "bg-accent/10 hover:bg-accent/15" : "hover:bg-foreground/3"
                        }`}
                      >
                        <span className="flex items-baseline gap-2">
                          <span className={`text-[10px] font-bold font-poppins uppercase tracking-[0.2em] ${isDayToday ? "text-accent" : day.windows ? "text-foreground/64" : "text-foreground/42"}`}>
                            {SR_DAYS_SHORT[i]}
                          </span>
                          <span className={`text-lg font-bold font-poppins leading-none tabular-nums ${isDayToday ? "text-accent" : day.windows ? "text-foreground" : "text-foreground/55"}`}>
                            {day.date.getDate()}
                          </span>
                        </span>
                        <span className={`max-w-full truncate px-2 py-0.5 rounded-md text-[10px] font-bold font-poppins tabular-nums ${
                          day.windows ? "bg-accent/15 text-accent" : "bg-foreground/5 text-foreground/55 uppercase tracking-wider"
                        }`}>
                          {fmtWindows(day.windows) ?? "Zatvoreno"}
                        </span>
                        {day.staffNames.length > 0 && (
                          <span
                            className="max-w-full truncate flex items-center gap-1 text-[10px] font-bold font-poppins text-foreground/72 leading-none"
                            title={day.staffNames.join(", ")}
                          >
                            <Users size={11} className="shrink-0 text-foreground/50" />
                            <span className="truncate">{day.staffNames.join(", ")}</span>
                          </span>
                        )}
                        <span className="text-[10px] font-medium font-poppins text-foreground/55 leading-none">
                          {day.activeCount > 0
                            ? `${day.activeCount} ${srPlural(day.activeCount, "termin", "termina", "termina")}`
                            : "bez termina"}
                          {weeklyHours && day.hasOverride && <span className="text-rose font-bold"> · izuzetak</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Content Body */}
              <div className="grid grid-cols-[52px_1fr] md:grid-cols-[80px_repeat(7,1fr)] py-3">
                <div className="relative border-r border-foreground/5" style={{ height: gridHeight }}>
                  {hourMarks.map((m) => (
                    <div key={m} className="absolute right-0 left-0 flex items-center justify-end px-2 md:px-3 -translate-y-1/2" style={{ top: toHeight(m - gridStart) }}>
                      <span className="text-[10px] md:text-[11px] font-bold font-poppins text-foreground/55 tabular-nums">{fmtMin(m)}</span>
                    </div>
                  ))}
                  {nowMin >= gridStart && nowMin <= gridEnd && days.some(d => d.dateStr === todayStr) && (
                    <div
                      className={`absolute right-1 -translate-y-1/2 z-10 px-1.5 py-0.5 rounded-md bg-accent-soft text-on-accent text-[10px] font-bold font-poppins tabular-nums ${
                        mobileDay.dateStr === todayStr ? "" : "hidden md:block"
                      }`}
                      style={{ top: toHeight(nowMin - gridStart) }}
                    >
                      {fmtMin(nowMin)}
                    </div>
                  )}
                </div>

                {/* Mobile Col - only on a phone (the classes stay as a guard) */}
                {!isDesktop && (
                  <div
                    key={mobileDay.dateStr}
                    ref={calendarDrag.bindColumn(mobileDay.dateStr, true)}
                    className="md:hidden relative admin-fade-in"
                    style={{ height: gridHeight }}
                  >
                    {renderDayBody(mobileDay, true)}
                  </div>
                )}

                {/* Desktop Cols - only on a tablet / desktop */}
                {isDesktop && days.map((day) => (
                  <div
                    key={day.dateStr}
                    ref={calendarDrag.bindColumn(day.dateStr, false)}
                    className="hidden md:block relative border-l border-foreground/5 first:border-l-0"
                    style={{ height: gridHeight }}
                  >
                    {renderDayBody(day, false)}
                  </div>
                ))}
              </div>
            </div>
          </div>
          )}
        </div>
      )}

      {/* Bottom tab bar — phone */}
      <nav
        aria-label="Admin"
        className="md:hidden shrink-0 z-20 bg-surface border-t border-foreground/8 shadow-[0_-8px_24px_rgb(0_0_0/0.25)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 h-16">
          {TABS.map(({ key, label, Icon }, i) => {
            const active = activeTab === key;
            const tab = (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                aria-current={active ? "page" : undefined}
                className={`flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  active ? "text-accent" : "text-foreground/55 active:text-foreground/80"
                }`}
              >
                <span className={`relative h-7 w-12 flex items-center justify-center rounded-full transition-colors duration-200 ${active ? "bg-accent/15" : ""}`}>
                  <Icon size={19} strokeWidth={active ? 2.4 : 2} />
                  {key === "calls" && badgeCount > 0 && (
                    <span className="absolute -top-1 right-0.5 min-w-4.5 h-4.5 px-1 rounded-full text-[10px] font-bold font-poppins flex items-center justify-center bg-amber-400 text-[#241703] ring-2 ring-surface">
                      {badgeCount}
                    </span>
                  )}
                </span>
                <span className="text-[10px] font-semibold font-poppins leading-none whitespace-nowrap">{label}</span>
              </button>
            );
            // The new-reservation button sits in the middle, within thumb reach.
            return i === 2 ? [
              <div key="new" className="flex items-start justify-center">
                <button
                  type="button"
                  onClick={() => setReservationModalOpen(true)}
                  aria-label="Novi termin"
                  className="-mt-5 w-14 h-14 rounded-2xl bg-accent text-on-accent flex items-center justify-center shadow-lg shadow-accent/30 ring-4 ring-background active:scale-95 transition-transform cursor-pointer"
                >
                  <Plus size={26} strokeWidth={2.5} />
                </button>
              </div>,
              tab,
            ] : tab;
          })}
        </div>
      </nav>

      {/* Move an appointment: confirm a drop, or pick a new day and time */}
      {moveRequest && (
        <AdminMoveDialog
          key={moveRequest.subject.id}
          subject={moveRequest.subject}
          proposed={moveRequest.proposed}
          availability={availability}
          now={now}
          onClose={() => setMoveRequest(null)}
          onMoved={(moved, email) => handleMoved(moveRequest.subject, moved, email)}
          onStale={() => { void fetchRange(weekStart, true); }}
        />
      )}

      {/* Success toast */}
      {!notice && success && (
        <div className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] md:bottom-6 inset-x-0 z-[60] flex justify-center px-4 pointer-events-none">
          <button
            type="button"
            role="status"
            onClick={() => setSuccess(null)}
            className="admin-sheet-in pointer-events-auto flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-green-600 text-white text-xs font-bold font-poppins shadow-2xl shadow-black/50 cursor-pointer"
          >
            <CheckCircle2 size={16} className="shrink-0" />
            {success}
          </button>
        </div>
      )}

      {/* Error toast */}
      {notice && (
        <div className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] md:bottom-6 inset-x-0 z-[60] flex justify-center px-4 pointer-events-none">
          <button
            type="button"
            role="alert"
            onClick={() => setNotice(null)}
            className="admin-sheet-in pointer-events-auto flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-red-500 text-white text-xs font-bold font-poppins shadow-2xl shadow-black/50 cursor-pointer"
          >
            <AlertTriangle size={16} className="shrink-0" />
            {notice}
          </button>
        </div>
      )}

      {/* Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center p-0 sm:p-4">
          <div className="absolute inset-0 bg-black/75 admin-fade-in" onClick={() => setSelected(null)} />
          <div className="relative z-10 bg-surface border border-foreground/10 rounded-t-4xl sm:rounded-3xl shadow-2xl shadow-black/60 w-full max-w-xl max-h-[92dvh] overflow-hidden flex flex-col pb-[env(safe-area-inset-bottom)] admin-sheet-in">
            <div className="sm:hidden w-10 h-1.5 bg-foreground/15 rounded-full mx-auto mt-3" />

            <div className="flex items-center justify-between px-5 sm:px-8 py-4 sm:py-6 border-b border-foreground/5">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-xl sm:text-2xl font-bold font-playfair">Rezervacija</h2>
                  {selectedIsReturning === true && (
                    <span className="text-[10px] font-bold font-poppins uppercase tracking-widest text-accent bg-accent/10 px-2.5 py-1 rounded-lg border border-accent/15">
                      Postojeći klijent
                    </span>
                  )}
                  {selectedIsReturning === false && (
                    <span className="text-[10px] font-bold font-poppins uppercase tracking-widest text-rose bg-rose/10 px-2.5 py-1 rounded-lg border border-rose/15">
                      Prvi tretman
                    </span>
                  )}
                  {selectedIsBlacklisted && (
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-bold font-poppins uppercase tracking-widest text-red-400 bg-red-400/10 px-2.5 py-1 rounded-lg border border-red-400/30">
                      <Ban size={11} strokeWidth={2.5} />
                      Crna lista
                    </span>
                  )}
                </div>
                <p className="text-[11px] font-bold font-poppins text-foreground/50 uppercase tracking-widest mt-1">Detaljni pregled klijenta</p>
              </div>
              <button onClick={() => setSelected(null)} aria-label="Zatvori" className="w-10 h-10 sm:w-12 sm:h-12 flex items-center justify-center rounded-xl sm:rounded-2xl bg-foreground/3 text-foreground/60 hover:bg-red-400/10 hover:text-red-400 transition-all cursor-pointer shrink-0 ml-3"><X size={24}/></button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain px-5 sm:px-8 py-5 sm:py-8 space-y-5 sm:space-y-8 custom-scrollbar">
              <button
                type="button"
                onClick={() => void openKarton(selected.id)}
                disabled={openingKarton !== null}
                className="w-full min-h-12 px-4 flex items-center justify-center gap-2 rounded-2xl border-2 border-accent/30 bg-accent/10 hover:bg-accent/15 text-accent text-sm font-bold font-poppins transition-colors cursor-pointer disabled:opacity-60"
              >
                <NotebookPen size={17} />
                {openingKarton === selected.id ? "Otvaram karton…" : "Otvori karton"}
              </button>

              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3 px-1">
                  <p className="text-[10px] font-bold font-poppins text-foreground/50 uppercase tracking-widest">Kontakt</p>
                  {contactDraft === null && (
                    <button
                      onClick={() => setContactDraft({
                        name:  selected.customer_name,
                        phone: selected.customer_phone ?? "",
                        email: selected.customer_email.trim(),
                      })}
                      className="inline-flex items-center gap-1.5 text-[10px] font-bold font-poppins uppercase tracking-widest text-accent hover:opacity-80 transition-opacity cursor-pointer"
                    >
                      <Pencil size={12} />
                      Izmeni kontakt
                    </button>
                  )}
                </div>
                {contactDraft === null ? (
                  <div className="grid grid-cols-2 gap-2.5 sm:gap-4">
                    {[
                      { icon: User,     label: "Klijent", value: selected.customer_name },
                      { icon: Clock,    label: "Vreme",   value: `${selected.start_time.slice(0, 5)} – ${selected.end_time.slice(0, 5)}` },
                      { icon: Phone,    label: "Telefon", value: selected.customer_phone ?? "—",
                        href: selected.customer_phone ? `tel:${selected.customer_phone.replace(/\s/g, "")}` : undefined },
                      { icon: Mail,     label: "E-mail",  value: selected.customer_email.trim() || "—",
                        href: selected.customer_email.trim() ? `mailto:${selected.customer_email.trim()}` : undefined },
                    ].map(({ icon: Icon, label, value, href }) => (
                      <div key={label} className="min-w-0 p-3 sm:p-4 rounded-2xl bg-foreground/2 border border-foreground/3">
                        <div className="flex items-center gap-2 sm:gap-3 mb-1">
                          <Icon size={14} className="text-foreground/38" />
                          <span className="text-[10px] font-bold font-poppins text-foreground/50 uppercase tracking-wider">{label}</span>
                        </div>
                        {href ? (
                          <a href={href} className="block text-sm font-semibold font-poppins text-accent truncate px-0.5 underline-offset-2 hover:underline">{value}</a>
                        ) : (
                          <p className="text-sm font-semibold font-poppins text-foreground/80 truncate px-0.5">{value}</p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (() => {
                  const emailTyped = contactDraft.email.trim();
                  const emailBad   = emailTyped !== "" && !EMAIL_REGEX.test(emailTyped);
                  const nameBad    = !contactDraft.name.trim();
                  const field = "w-full px-3.5 py-2.5 rounded-xl bg-foreground/5 border-2 border-foreground/10 text-base font-semibold font-poppins text-foreground focus:outline-none focus:border-accent";
                  const label = "block text-[10px] font-bold font-poppins text-foreground/50 uppercase tracking-wider mb-1.5 px-0.5";
                  return (
                    <form
                      onSubmit={(e) => { e.preventDefault(); void handleContactSave(); }}
                      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setContactDraft(null); } }}
                      className="rounded-2xl border border-accent/20 bg-accent/3 p-3 sm:p-4 space-y-3"
                    >
                      <div>
                        <label htmlFor="contact-name" className={label}>Ime i prezime</label>
                        <input
                          id="contact-name"
                          type="text"
                          autoComplete="off"
                          enterKeyHint="next"
                          value={contactDraft.name}
                          onChange={(e) => setContactDraft(d => d && { ...d, name: e.target.value })}
                          className={`${field} ${nameBad ? "border-red-400/70" : ""}`}
                        />
                      </div>
                      <div>
                        <label htmlFor="contact-phone" className={label}>Telefon</label>
                        <input
                          id="contact-phone"
                          type="tel"
                          inputMode="tel"
                          autoComplete="off"
                          enterKeyHint="next"
                          placeholder="065 373 8991"
                          value={contactDraft.phone}
                          onChange={(e) => setContactDraft(d => d && { ...d, phone: e.target.value })}
                          className={`${field} tabular-nums`}
                        />
                      </div>
                      <div>
                        <label htmlFor="contact-email" className={label}>E-mail</label>
                        <input
                          id="contact-email"
                          type="email"
                          inputMode="email"
                          autoComplete="off"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          enterKeyHint="done"
                          placeholder="Prazno ako nema email"
                          value={contactDraft.email}
                          onChange={(e) => setContactDraft(d => d && { ...d, email: e.target.value })}
                          className={`${field} ${emailBad ? "border-red-400/70" : ""}`}
                        />
                        {emailBad && (
                          <p className="text-xs text-red-400 font-poppins mt-1 px-0.5">Email nije ispravan - ispravi ga ili ostavi prazno.</p>
                        )}
                      </div>
                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setContactDraft(null)}
                          disabled={saving}
                          className="h-11 px-4 rounded-xl bg-foreground/4 border border-foreground/10 text-foreground/76 text-[11px] font-bold tracking-widest font-poppins uppercase hover:bg-foreground/8 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Odustani
                        </button>
                        <button
                          type="submit"
                          disabled={saving || nameBad || emailBad}
                          className="h-11 px-5 rounded-xl bg-accent text-on-accent text-[11px] font-bold tracking-widest font-poppins uppercase disabled:opacity-40 transition-all active:scale-95 cursor-pointer"
                        >
                          {saving ? "Čuvam…" : "Sačuvaj kontakt"}
                        </button>
                      </div>
                    </form>
                  );
                })()}
              </div>

              <div className="p-4 rounded-2xl bg-foreground/2 border border-foreground/3">
                <div className="flex items-center justify-between gap-3 mb-2">
                  <div className="flex items-center gap-3">
                    <Calendar size={14} className="text-foreground/38" />
                    <span className="text-[10px] font-bold font-poppins text-foreground/50 uppercase tracking-wider">Datum tretmana</span>
                  </div>
                  {isActive(selected) && (
                    <button
                      type="button"
                      onClick={() => setMoveRequest({ subject: toMoveSubject(selected), proposed: null })}
                      className="inline-flex items-center gap-1.5 text-[10px] font-bold font-poppins uppercase tracking-widest text-accent hover:opacity-80 transition-opacity cursor-pointer"
                    >
                      <CalendarClock size={13} />
                      Pomeri termin
                    </button>
                  )}
                </div>
                <p className="text-sm font-semibold font-poppins text-foreground/80">{fmtFull(new Date(`${selected.date}T00:00:00`))}</p>
                <div className="mt-3 text-[11px] font-bold font-poppins text-accent bg-accent/5 inline-flex px-3 py-1.5 rounded-xl border border-accent/10">Trajanje: {selected.total_duration} min</div>
                {/* Which laser - tap the other one to move it there, same day and time */}
                {multiLaser && (
                  <div className="mt-3 flex items-center gap-2.5 flex-wrap">
                    <span className="flex items-center gap-1.5 text-[10px] font-bold font-poppins text-foreground/50 uppercase tracking-wider">
                      <Zap size={13} className="text-foreground/38" /> Laser
                    </span>
                    <div className="flex items-center gap-1 bg-foreground/3 rounded-xl p-1" role="group" aria-label="Laser termina">
                      {studioLasers.map(l => {
                        const on = selected.laser === l.laser;
                        return (
                          <button
                            key={l.laser}
                            type="button"
                            aria-pressed={on}
                            disabled={on || saving || !isActive(selected)}
                            onClick={() => void handleLaserChange(l.laser)}
                            title={on ? undefined : `Prebaci na ${laserLabel(l)}`}
                            className={`h-8 px-3 rounded-lg text-[11px] font-bold font-poppins transition-colors ${
                              on
                                ? "bg-accent text-on-accent cursor-default"
                                : "text-foreground/68 hover:bg-accent/10 hover:text-accent cursor-pointer disabled:opacity-40 disabled:cursor-default"
                            }`}
                          >
                            {laserLabel(l)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3 px-1">
                  <p className="text-[10px] font-bold font-poppins text-foreground/50 uppercase tracking-widest">Usluge</p>
                  {servicesDraft === null && priceBook && allServices.length > 0 && (
                    <button
                      onClick={startServicesEdit}
                      className="inline-flex items-center gap-1.5 text-[10px] font-bold font-poppins uppercase tracking-widest text-accent hover:opacity-80 transition-opacity cursor-pointer"
                    >
                      <Pencil size={12} />
                      Izmeni regije
                    </button>
                  )}
                </div>
                {servicesDraft === null ? (
                  <div className="flex flex-wrap gap-2">
                    {selected.reservation_services.map(rs => rs.services && (
                      <span key={rs.services.id} className="px-3.5 sm:px-5 py-2 sm:py-2.5 bg-surface border border-foreground/5 rounded-xl sm:rounded-2xl text-[13px] font-bold font-poppins text-foreground/82 shadow-sm">
                        {rs.services.name}
                      </span>
                    ))}
                    {withConsultation(selected) === true && (
                      <span className="inline-flex items-center gap-2 pl-3.5 sm:pl-5 pr-2 py-2 sm:py-2.5 bg-rose/5 border border-rose/15 rounded-xl sm:rounded-2xl text-[13px] font-bold font-poppins text-rose shadow-sm">
                        Konsultacija (10 min)
                        <button
                          type="button"
                          onClick={() => handleConsultationToggle(false)}
                          disabled={saving}
                          aria-label="Izbaci konsultaciju"
                          title="Stari klijent - izbaci konsultaciju i skrati termin za 10 min"
                          className="w-5 h-5 flex items-center justify-center rounded-md hover:bg-rose/15 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <X size={13} strokeWidth={2.5} />
                        </button>
                      </span>
                    )}
                    {withConsultation(selected) === false && (
                      <button
                        type="button"
                        onClick={() => handleConsultationToggle(true)}
                        disabled={saving}
                        title="Novi klijent - vrati konsultaciju i produži termin za 10 min"
                        className="inline-flex items-center gap-2 px-3.5 sm:px-5 py-2 sm:py-2.5 border border-dashed border-foreground/15 rounded-xl sm:rounded-2xl text-[13px] font-bold font-poppins text-foreground/35 hover:text-foreground/60 hover:border-foreground/30 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <span className="line-through">Konsultacija (10 min)</span>
                        <Plus size={13} strokeWidth={2.5} />
                      </button>
                    )}
                  </div>
                ) : (() => {
                  const draft      = withServices(selected, servicesDraft);
                  const draftPrice = servicesDraft.length > 0 ? priceFor(draft, selectedIsFirst) : null;
                  const fullBody   = servicesDraft.some(id => isFullBody(serviceById.get(id)?.name ?? ""));
                  // Only regions that had a price in this studio when the
                  // appointment was booked - anything else would count as 0 RSD.
                  const pickable = allServices.filter(s =>
                    s.gender === draftGender && s.active && !isComboService(s.name) &&
                    priceBook?.priceAt(s.id, selected.location, selected.created_at) != null);
                  const changed =
                    servicesDraft.length !== selected.reservation_services.length ||
                    servicesDraft.some(id => !selected.reservation_services.some(rs => rs.services?.id === id));
                  return (
                    <div className="rounded-2xl border border-accent/20 bg-accent/3 p-3 sm:p-4 space-y-4">
                      <div className="flex gap-1.5 p-1 rounded-xl bg-foreground/4 w-fit">
                        {([["zene", "Žene"], ["muskarci", "Muškarci"]] as const).map(([g, label]) => (
                          <button
                            key={g}
                            onClick={() => setDraftGender(g)}
                            className={`px-3 py-1.5 rounded-lg text-[10px] font-bold font-poppins uppercase tracking-widest transition-colors cursor-pointer ${
                              draftGender === g ? "bg-accent text-on-accent" : "text-foreground/60 hover:text-foreground/80"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {pickable.map(s => {
                          const on = servicesDraft.includes(s.id);
                          const blocked = !on && fullBody && !isAllowedWithFullBody(s.name);
                          return (
                            <button
                              key={s.id}
                              onClick={() => toggleDraftService(s.id)}
                              disabled={blocked}
                              aria-pressed={on}
                              className={`px-3 py-2 rounded-xl border text-[12px] font-bold font-poppins transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                                on
                                  ? "bg-accent/15 border-accent/50 text-accent"
                                  : "bg-surface border-foreground/8 text-foreground/70 hover:border-foreground/20"
                              }`}
                            >
                              {on ? "✓ " : "+ "}{s.name}
                            </button>
                          );
                        })}
                        {/* Regions of the other gender stay visible so they can be taken off. */}
                        {servicesDraft
                          .map(id => serviceById.get(id))
                          .filter((s): s is ServiceInfo => !!s && !pickable.includes(s))
                          .map(s => (
                            <button
                              key={s.id}
                              onClick={() => toggleDraftService(s.id)}
                              className="px-3 py-2 rounded-xl border bg-accent/15 border-accent/50 text-accent text-[12px] font-bold font-poppins cursor-pointer"
                            >
                              ✓ {s.name}
                            </button>
                          ))}
                      </div>

                      <div className="flex items-end justify-between gap-3 pt-3 border-t border-foreground/8">
                        <p className="text-[11px] font-poppins text-foreground/64 leading-relaxed">
                          {servicesDraft.length === 0
                            ? "Izaberi bar jednu regiju."
                            : <>Novo vreme: <span className="font-bold text-foreground/82">{draft.start_time.slice(0, 5)} – {draft.end_time.slice(0, 5)}</span> ({draft.total_duration} min)</>}
                        </p>
                        {draftPrice && (
                          <div className="text-right shrink-0">
                            {selectedPrice && selectedPrice.finalPrice !== draftPrice.finalPrice && (
                              <p className="text-[11px] font-medium font-poppins text-foreground/50 line-through leading-none">{selectedPrice.finalPrice.toLocaleString("sr-RS")} RSD</p>
                            )}
                            <p className="text-lg font-bold font-poppins text-accent leading-tight mt-0.5">{draftPrice.finalPrice.toLocaleString("sr-RS")} RSD</p>
                          </div>
                        )}
                      </div>

                      {servicesClash && (
                        <p className="flex items-start gap-2 text-[11px] font-poppins text-amber-300 bg-amber-400/10 border border-amber-400/30 rounded-xl px-3 py-2 leading-relaxed">
                          <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                          Duži termin se preklapa sa drugim terminom tog dana. Klikni ponovo da ipak sačuvaš.
                        </p>
                      )}

                      <div className="flex gap-2">
                        <button
                          onClick={() => { setServicesDraft(null); setServicesClash(false); }}
                          disabled={saving}
                          className="h-11 px-4 rounded-xl bg-foreground/4 border border-foreground/10 text-foreground/76 text-[11px] font-bold tracking-widest font-poppins uppercase hover:bg-foreground/8 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Odustani
                        </button>
                        <button
                          onClick={handleServicesSave}
                          disabled={saving || servicesDraft.length === 0 || !changed}
                          className="flex-1 h-11 rounded-xl bg-accent text-on-accent text-[11px] font-bold tracking-widest font-poppins uppercase disabled:opacity-40 transition-all active:scale-95 cursor-pointer"
                        >
                          {saving ? "Čuvam…" : servicesClash ? "Sačuvaj ipak" : "Sačuvaj regije"}
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Cena i popust */}
              {selectedPrice && (
                <div className="p-4 rounded-2xl bg-foreground/2 border border-foreground/3">
                  <div className="flex items-center gap-3 mb-3">
                    <Tag size={14} className="text-foreground/38" />
                    <span className="text-[10px] font-bold font-poppins text-foreground/50 uppercase tracking-wider">Cena i popust</span>
                  </div>
                  <div className="flex items-end justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedPrice.fiftyOff && (
                        <span className="text-[10px] font-bold font-poppins uppercase tracking-widest text-rose bg-rose/10 px-2.5 py-1 rounded-lg border border-rose/15">−50% prvi tretman</span>
                      )}
                      {selectedPrice.promoOff && (
                        <span className="text-[10px] font-bold font-poppins uppercase tracking-widest text-green-400 bg-green-400/10 px-2.5 py-1 rounded-lg border border-green-400/30">
                          −10% promo{selectedPrice.promoCode ? ` · ${selectedPrice.promoCode}` : ""}
                        </span>
                      )}
                      {selectedPrice.kind === "bundle" && (
                        <span className="text-[10px] font-bold font-poppins uppercase tracking-widest text-accent bg-accent/10 px-2.5 py-1 rounded-lg border border-accent/15">
                          Paket{selectedPrice.bundleSessions ? ` ${selectedPrice.bundleSessions}×` : ""} · pun iznos
                        </span>
                      )}
                      {selectedPrice.kind === "bundle_redeem" && (
                        <span className="text-[10px] font-bold font-poppins uppercase tracking-widest text-foreground/68 bg-foreground/5 px-2.5 py-1 rounded-lg border border-foreground/8">
                          Paket{selectedPrice.bundleSessions ? ` ${selectedPrice.bundleSessions}×` : ""} · iskorišćen tretman
                        </span>
                      )}
                      {selectedPrice.kind === "poklon" && <AdminGiftBox promoCode={selectedPrice.promoCode} />}
                      {selectedPrice.studentOff && (
                        <span className="text-[10px] font-bold font-poppins uppercase tracking-widest text-amber-300 bg-amber-400/10 px-2.5 py-1 rounded-lg border border-amber-400/30">
                          −20% student · uz indeks
                        </span>
                      )}
                      {selectedPrice.linkOff && (
                        <span className="text-[10px] font-bold font-poppins uppercase tracking-widest text-green-400 bg-green-400/10 px-2.5 py-1 rounded-lg border border-green-400/20">
                          −20% link · {selectedPrice.promoCode}
                        </span>
                      )}
                      {selectedPrice.giftOff && (
                        <span className="text-[10px] font-bold font-poppins uppercase tracking-widest text-green-400 bg-green-400/10 px-2.5 py-1 rounded-lg border border-green-400/20">
                          Nausnice gratis · link
                        </span>
                      )}
                      {selectedPrice.kind === "none" && !selectedPrice.overridden && (
                        <span className="text-[10px] font-bold font-poppins uppercase tracking-widest text-foreground/60 bg-foreground/5 px-2.5 py-1 rounded-lg border border-foreground/8">Bez popusta</span>
                      )}
                      {selectedPrice.overridden && (
                        <span className="text-[10px] font-bold font-poppins uppercase tracking-widest text-sky-300 bg-sky-400/10 px-2.5 py-1 rounded-lg border border-sky-400/30">Korigovana cena</span>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      {priceDraft === null && (() => {
                        const crossed =
                          selectedPrice.bundleSessions != null
                            ? selectedPrice.listPrice * selectedPrice.bundleSessions
                            : selectedPrice.listPrice;
                        return selectedPrice.finalPrice !== crossed ? (
                          <p className="text-[11px] font-medium font-poppins text-foreground/50 line-through leading-none">{crossed.toLocaleString("sr-RS")} RSD</p>
                        ) : null;
                      })()}
                      {priceDraft === null ? (
                        <button
                          onClick={() => setPriceDraft(String(selectedPrice.finalPrice))}
                          title="Koriguj cenu"
                          className="inline-flex items-center gap-1.5 text-lg font-bold font-poppins text-accent leading-tight mt-0.5 cursor-pointer hover:opacity-80 transition-opacity"
                        >
                          {selectedPrice.finalPrice.toLocaleString("sr-RS")} RSD
                          <Pencil size={13} className="text-foreground/38" />
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            inputMode="numeric"
                            autoFocus
                            value={priceDraft}
                            onChange={(e) => setPriceDraft(e.target.value.replace(/[^\d]/g, ""))}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void handlePriceSave();
                              if (e.key === "Escape") { e.stopPropagation(); setPriceDraft(null); }
                            }}
                            className="w-28 px-3 py-1.5 rounded-xl bg-foreground/5 border-2 border-accent/40 text-right text-base font-bold font-poppins text-foreground tabular-nums focus:outline-none focus:border-accent"
                            aria-label="Korigovana cena u RSD"
                          />
                          <span className="text-xs font-bold font-poppins text-foreground/50">RSD</span>
                        </div>
                      )}
                    </div>
                  </div>
                  {priceDraft !== null && (
                    <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                      {selected.price_override != null && (
                        <button
                          onClick={() => setPriceDraft("")}
                          disabled={saving}
                          className="mr-auto text-[11px] font-bold font-poppins uppercase tracking-wider text-foreground/50 hover:text-foreground transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Vrati obračunatu cenu
                        </button>
                      )}
                      <button
                        onClick={() => setPriceDraft(null)}
                        disabled={saving}
                        className="h-11 px-4 rounded-xl bg-foreground/4 border border-foreground/10 text-foreground/76 text-[11px] font-bold tracking-widest font-poppins uppercase hover:bg-foreground/8 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        Odustani
                      </button>
                      <button
                        onClick={() => void handlePriceSave()}
                        disabled={saving}
                        className="h-11 px-5 rounded-xl bg-accent text-on-accent text-[11px] font-bold tracking-widest font-poppins uppercase disabled:opacity-40 transition-all active:scale-95 cursor-pointer"
                      >
                        {saving ? "Čuvam…" : priceDraft === "" ? "Vrati obračunatu" : "Sačuvaj cenu"}
                      </button>
                    </div>
                  )}
                  {/* Bundle: the code to type for the next treatment + what's left of it. */}
                  {selectedBundle && (
                    <div className="mt-3 pt-3 border-t border-foreground/5 grid grid-cols-2 gap-3">
                      <div className="min-w-0">
                        <p className="text-[10px] font-bold font-poppins text-foreground/50 uppercase tracking-wider">Kod paketa</p>
                        <p className="text-sm font-bold font-poppins text-foreground select-all break-all mt-0.5">{selectedBundle.code}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-[10px] font-bold font-poppins text-foreground/50 uppercase tracking-wider">Preostalo</p>
                        {selectedBundle.total > 0 ? (
                          <p className={`text-sm font-bold font-poppins mt-0.5 ${selectedBundle.left > 0 ? "text-accent" : "text-foreground/60"}`}>
                            {selectedBundle.left} od {selectedBundle.total} tretmana
                          </p>
                        ) : (
                          <p className="text-sm font-bold font-poppins text-red-400 mt-0.5">Kupovina nije pronađena</p>
                        )}
                      </div>
                    </div>
                  )}
                  {/* The student discount is the one code nobody could verify while
                      booking - this is where it gets settled against a real index. */}
                  {selectedPrice.studentOff && (
                    <button
                      onClick={handleRevokeStudentDiscount}
                      disabled={saving}
                      className="w-full mt-3 py-2.5 rounded-xl border-2 border-amber-400/30 bg-amber-400/10 text-[11px] font-bold font-poppins uppercase tracking-wider text-amber-300 hover:bg-amber-400/20 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {saving ? "Čuvam…" : "Nije donela indeks — naplati punu cenu"}
                    </button>
                  )}
                </div>
              )}

              {selectedLateCancels.length > 0 && (
                <div className="rounded-2xl bg-red-400/10 border-2 border-red-400/30 p-4">
                  <div className="flex items-center gap-2 mb-2">
                    <AlertTriangle size={16} className="text-red-300 shrink-0" />
                    <span className="text-[10px] font-bold font-poppins text-red-300 uppercase tracking-widest">
                      Kasno otkazivanje — naplatiti 50%
                    </span>
                  </div>
                  {selectedLateCancels.map(c => (
                    <p key={c.id} className="text-sm font-poppins text-red-200 leading-relaxed">
                      Termin {Number(c.date.slice(8, 10))}.{Number(c.date.slice(5, 7))}. u {c.start} otkazan je preko linka manje od 24 h ranije.
                      Uz ovaj tretman naplatiti{" "}
                      <strong className="text-red-100">{c.fee != null ? `${c.fee.toLocaleString("sr-RS")} RSD` : "50% cene tog tretmana"}</strong>.
                    </p>
                  ))}
                  <p className="mt-1.5 text-xs font-poppins text-red-200/70 leading-relaxed">
                    Ne naplaćuje se ako je razlog bio zdravstveni (bolest, povreda) ili hitan slučaj.
                  </p>
                </div>
              )}

              {selected.customer_note && selected.customer_note.trim() && (
                <div className="rounded-2xl bg-amber-400/10 border-2 border-amber-400/30 p-4">
                  <div className="flex items-center gap-2 mb-2">
                    <HeartPulse size={16} className="text-amber-300 shrink-0" />
                    <span className="text-[10px] font-bold font-poppins text-amber-300 uppercase tracking-widest">
                      Zdravstvena napomena klijenta
                    </span>
                  </div>
                  <p className="text-sm font-poppins text-amber-300 leading-relaxed whitespace-pre-wrap break-words">
                    {selected.customer_note}
                  </p>
                </div>
              )}

              {/* Where the client came from - only bookings made on the site carry it. */}
              {(() => {
                const source = describeAttribution(cleanAttribution(selected.attribution));
                if (!source) return null;
                return (
                  <div className="flex items-start gap-2.5 px-1 font-poppins">
                    <Compass size={14} className="text-foreground/45 shrink-0 mt-0.5" />
                    <p className="text-xs text-foreground/60 leading-relaxed min-w-0 break-words">
                      <span className="font-bold uppercase tracking-widest text-[10px] text-foreground/50 mr-1.5">Izvor</span>
                      <span className="text-foreground/80 font-semibold">{source.source}</span>
                      {source.detail && <span className="text-foreground/50"> · {source.detail}</span>}
                    </p>
                  </div>
                );
              })()}

              <div className="space-y-3">
                <label className="flex items-center gap-2 text-[10px] font-bold font-poppins text-foreground/50 uppercase tracking-widest px-1">
                  <StickyNote size={12} className="text-foreground/50" />
                  Napomena
                </label>
                <textarea
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Interna napomena (vidi samo admin)…"
                  rows={3}
                  className="w-full px-4 py-3 rounded-2xl bg-foreground/2 border border-foreground/5 font-poppins text-sm text-foreground/80 placeholder:text-foreground/42 focus:outline-none focus:border-accent/40 focus:bg-foreground/4 transition-all resize-none"
                />
              </div>
            </div>

            {/* Status + save stay pinned below the scroll area so they are
                always reachable, however long the details get. */}
            <div className="shrink-0 border-t border-foreground/8 bg-surface px-5 sm:px-8 pt-3 sm:pt-4 pb-4 sm:pb-5 space-y-3">
              <div className="grid grid-cols-3 gap-2 sm:gap-3">
                {(Object.entries(STATUS_STYLES) as [ReservationStatus, typeof STATUS_STYLES[ReservationStatus]][]).filter(([key]) => key !== "pending").map(([key, s]) => (
                  <button
                    key={key}
                    onClick={() => setNewStatus(key)}
                    className={`h-13 sm:h-14 rounded-2xl border-2 font-bold font-poppins transition-all flex flex-col items-center justify-center gap-1 cursor-pointer ${
                      newStatus === key ? `${s.bg} ${s.border} ${s.text} shadow-md` : "bg-surface border-foreground/5 text-foreground/38 grayscale hover:grayscale-0 hover:border-foreground/10"
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${s.dot}`} />
                    <span className="text-[10px] uppercase tracking-wider sm:tracking-widest">{s.label}</span>
                  </button>
                ))}
              </div>

              <button
                onClick={handleStatusSave}
                disabled={saving || (newStatus === selected.status && (newNotes.trim() || "") === (selected.notes ?? ""))}
                className="w-full h-13 sm:h-14 rounded-2xl bg-accent text-on-accent text-sm font-bold tracking-[0.2em] font-poppins shadow-xl shadow-accent/20 disabled:opacity-40 transition-all active:scale-95 cursor-pointer uppercase"
              >
                {saving ? "..." : "Sačuvaj izmene"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Per-date override editor */}
      {overrideDate && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center p-0 sm:p-4">
          <div className="absolute inset-0 bg-black/75 admin-fade-in" onClick={() => setOverrideDate(null)} />
          <div className="relative z-10 bg-surface border border-foreground/10 rounded-t-4xl sm:rounded-3xl shadow-2xl shadow-black/60 w-full max-w-md max-h-[92dvh] overflow-y-auto overscroll-contain flex flex-col pb-[env(safe-area-inset-bottom)] admin-sheet-in">
            <div className="sm:hidden w-10 h-1.5 bg-foreground/15 rounded-full mx-auto mt-3" />
            <div className="flex items-center justify-between px-6 py-5 border-b border-foreground/5">
              <div className="min-w-0">
                <h2 className="text-lg font-bold font-playfair">Raspored za dan</h2>
                <p className="text-[11px] font-bold font-poppins text-foreground/50 uppercase tracking-widest mt-0.5 truncate">
                  {fmtFull(new Date(`${overrideDate}T00:00:00`))}
                </p>
              </div>
              <button onClick={() => setOverrideDate(null)} className="w-11 h-11 flex items-center justify-center rounded-2xl bg-foreground/3 text-foreground/60 hover:bg-red-400/10 hover:text-red-400 transition-all cursor-pointer shrink-0 ml-3"><X size={22} /></button>
            </div>

            <div className="px-5 sm:px-6 py-5 sm:py-6 space-y-4">
              <p className="text-[11px] font-poppins text-foreground/64 leading-relaxed">
                {!weeklyHours
                  ? overrideIsException
                    ? "Ovaj dan je podešen ručno. Izmeni ga ili ga zatvori."
                    : `${getLocation(location).name} nema podrazumevano radno vreme - dan je zatvoren dok ga ovde ne otvoriš.`
                  : overrideIsException
                  ? "Ovaj dan ima poseban raspored (izuzetak). Izmeni ga ili ga vrati na nedeljni šablon."
                  : "Ovaj dan prati nedeljni šablon. Sve što ovde promeniš postaje izuzetak samo za ovaj datum."}
              </p>

              <HoursEditor
                title={viewLaserInfo ? `Radno vreme · ${laserLabel(viewLaserInfo)}` : "Radno vreme"}
                windows={overrideDraft}
                fallback={hours.template[weekdayOf(overrideDate)]?.length
                  ? hours.template[weekdayOf(overrideDate)]
                  : usualWindows}
                onChange={setOverrideDraft}
              />
              {viewLaserInfo && viewLaserInfo.active_from && viewLaserInfo.active_from > overrideDate && (
                <p className="flex items-start gap-1.5 text-[11px] font-semibold font-poppins text-amber-300 leading-snug">
                  <AlertTriangle size={13} className="shrink-0 mt-px" />
                  {laserLabel(viewLaserInfo)} prima termine tek od {fmtFull(new Date(`${viewLaserInfo.active_from}T00:00:00`))}.
                </p>
              )}

              <p className="pt-2 text-[10px] font-bold font-poppins uppercase tracking-widest text-foreground/55">
                {multiLaser ? "Ko radi (ceo studio)" : "Ko radi"}
              </p>
              <StaffPicker staff={staff} selected={overrideStaffDraft} onChange={setOverrideStaffDraft} />

              <div className="flex gap-2 pt-2">
                <button
                  onClick={() => saveOverride(overrideDate, overrideDraft, overrideStaffDraft)}
                  className="flex-1 h-12 rounded-2xl bg-accent text-on-accent text-xs font-bold tracking-[0.2em] font-poppins uppercase hover:opacity-90 transition-all active:scale-95 cursor-pointer"
                >
                  Sačuvaj
                </button>
                {overrideIsException && (
                  <button
                    onClick={() => clearOverride(overrideDate)}
                    className="h-12 px-4 rounded-2xl bg-foreground/4 border border-foreground/10 text-foreground/76 text-[11px] font-bold tracking-widest font-poppins uppercase hover:bg-foreground/8 transition-all active:scale-95 cursor-pointer flex items-center gap-1.5"
                  >
                    {weeklyHours ? <><RotateCcw size={14} /> Default</> : <><X size={14} /> Zatvori</>}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );

  // One day's column: closed hours hatched, open hours framed, then the cards.
  function renderDayBody(day: (typeof days)[number], isMobile: boolean) {
    const isDayToday = day.dateStr === todayStr;
    const cards = day.cards;
    return (
      <>
        {isDayToday && <div className="absolute inset-0 bg-accent/[0.06] pointer-events-none" />}

        {/* Closed — hatched, so working hours read as the clear part of the day */}
        {closedSegments(day.windows, gridStart, gridEnd).map((seg) => (
          <div
            key={`closed-${seg.start}`}
            className="absolute left-0 right-0 pointer-events-none"
            style={{ top: toHeight(seg.start - gridStart), height: toHeight(seg.end - seg.start), ...CLOSED_HATCH }}
          />
        ))}
        {!day.windows && cards.length === 0 && (
          <p className="absolute top-4 inset-x-0 text-center text-[10px] font-bold font-poppins uppercase tracking-widest text-foreground/50 pointer-events-none">
            Zatvoreno
          </p>
        )}

        {/* Hour and half-hour lines */}
        {hourMarks.map((m) => (
          <div key={m} className="absolute left-0 right-0 border-t border-foreground/8 pointer-events-none" style={{ top: toHeight(m - gridStart) }} />
        ))}
        {hourMarks.slice(0, -1).map((m) => (
          <div key={`half-${m}`} className="absolute left-0 right-0 border-t border-dashed border-foreground/4 pointer-events-none" style={{ top: toHeight(m + 30 - gridStart) }} />
        ))}

        {/* Open — framed by the studio's colour at opening and closing time */}
        {(day.windows ?? []).map((w) => (
          <div
            key={`open-${w.start}`}
            className="absolute left-0 right-0 border-y-2 border-accent/45 pointer-events-none"
            style={{ top: toHeight(w.start - gridStart), height: toHeight(w.end - w.start) }}
          />
        ))}

        {cards.map(r => renderReservation(r, isMobile))}

        {/* Now */}
        {isDayToday && nowMin >= gridStart && nowMin <= gridEnd && (
          <div
            className="absolute left-0 right-0 z-10 flex items-center -translate-y-1/2 pointer-events-none"
            style={{ top: toHeight(nowMin - gridStart) }}
          >
            <span className="w-2 h-2 -ml-1 rounded-full bg-accent-soft" />
            <span className="flex-1 h-0.5 bg-accent-soft" />
          </div>
        )}

        {calendarDrag.drop?.date === day.dateStr && renderDropPreview(calendarDrag.drop, isMobile)}
      </>
    );
  }

  /** Where a dragged card would land: its new time, red when another appointment is in the way. */
  function renderDropPreview(drop: CalendarDrop, isMobile: boolean) {
    const r = reservations.find(x => x.id === drop.id);
    if (!r) return null;
    const heightPx = Math.max(toHeight(r.total_duration), isMobile ? MIN_CARD_PX_MOBILE : MIN_CARD_PX_DESKTOP) - 2;
    const padPx    = isMobile ? 8 : 6;
    const time     = `${minutesToTime(drop.start)}–${minutesToTime(drop.start + r.total_duration)}`;
    const label    = drop.free ? r.customer_name : "Zauzeto";
    return (
      <div
        aria-hidden
        className={`absolute z-10 rounded-lg border-2 bg-surface pl-2.5 pr-1.5 overflow-hidden pointer-events-none shadow-xl shadow-black/50 ${
          drop.free ? "border-accent text-accent" : "border-red-400 text-red-300"
        }`}
        style={{ top: toHeight(drop.start - gridStart), height: heightPx, left: padPx, right: padPx }}
      >
        {heightPx < 40 ? (
          <span className="flex items-center gap-1.5 h-full text-[11px] font-bold font-poppins leading-none whitespace-nowrap">
            <span className="tabular-nums">{time}</span>
            <span className="truncate opacity-80">{label}</span>
          </span>
        ) : (
          <span className="flex flex-col justify-center h-full gap-0.5">
            <span className="text-[13px] md:text-xs font-bold font-poppins tabular-nums leading-tight">{time}</span>
            <span className="text-[11px] md:text-[10px] font-bold font-poppins leading-tight truncate opacity-80">{label}</span>
          </span>
        )}
      </div>
    );
  }

  function renderReservation(r: LaidOut, isMobile: boolean) {
    const topPx    = toHeight(timeToMinutes(r.start_time) - gridStart);
    const minPx    = isMobile ? MIN_CARD_PX_MOBILE : MIN_CARD_PX_DESKTOP;
    // A short appointment is drawn taller so it stays readable, but never past the
    // start of the next card below it. 2px short, so back-to-back cards read as separate.
    const heightPx = Math.max(toHeight(r.total_duration), Math.min(minPx, toHeight(r._room))) - 2;
    const services = r.reservation_services.map(rs => rs.services?.name).filter(Boolean).join(", ");
    const bundle   = parseBundlePromo(r.promo_code);
    /** Booked with a gift box (lib/giftPromo.ts) - paid, in part or whole, by the box. */
    const giftBox  = parseGiftPromo(r.promo_code);
    const hasHealthNote = !!r.customer_note?.trim();

    const special = r.status === "confirmed" ? null : (CARD_STATUS_STYLES[r.status] ?? UNKNOWN_CARD_STYLE);
    const look    = special ?? CONFIRMED_CARD_STYLE;
    const label   = (STATUS_STYLES[r.status] ?? UNKNOWN_STATUS_STYLE).label;

    const cols = Math.max(1, r._cols);
    const col  = r._col;
    const span = Math.max(1, r._span);
    const last = col + span - 1;
    const gapPx = isMobile ? 4 : 3;
    const padPx = isMobile ? 8 : 6;

    const time     = `${r.start_time.slice(0, 5)}–${r.end_time.slice(0, 5)}`;
    const oneLine  = heightPx < 40;
    // Cancelled and blacklisted appointments hold no time - nothing to move.
    const movable  = isActive(r);
    const lifted   = calendarDrag.drop?.id === r.id;
    const narrow   = !isMobile && cols / span >= 3;
    const showServices = heightPx >= 58 && !!services;

    const icons = (
      <>
        {r.status === "blacklisted" && <Ban size={11} strokeWidth={2.5} className="shrink-0 text-foreground/68" />}
        {hasHealthNote && <HeartPulse size={12} strokeWidth={2.5} className="shrink-0 text-amber-300" />}
        {bundle && (
          <span
            className={`inline-flex items-center justify-center rounded-md shrink-0 ${bundle.redeem ? "text-accent/60 bg-accent/10" : "text-on-accent bg-accent"}`}
            style={{ width: 16, height: 16 }}
          >
            <Package size={11} strokeWidth={2.5} />
          </span>
        )}
        {giftBox && (
          <span
            className="inline-flex items-center justify-center rounded-md shrink-0 text-on-accent bg-accent"
            style={{ width: 16, height: 16 }}
            title="Paketić"
          >
            <Gift size={11} strokeWidth={2.5} />
          </span>
        )}
      </>
    );

    return (
      <button
        key={r.id}
        onClick={() => { if (!calendarDrag.justDragged()) void openModal(r); }}
        onPointerDown={movable ? (e) => calendarDrag.start(e, {
          id: r.id, date: r.date, start: timeToMinutes(r.start_time), duration: r.total_duration,
        }, isMobile) : undefined}
        onContextMenu={movable ? (e) => e.preventDefault() : undefined}
        title={[
          r.customer_name, time, services, label, hasHealthNote ? "Zdravstvena napomena" : "",
          movable && !isMobile ? "Prevuci da pomeriš" : "",
        ].filter(Boolean).join(" · ")}
        className={`absolute rounded-lg ${look.box} pl-2.5 pr-1.5 text-left overflow-hidden cursor-pointer transition-[background-color,box-shadow,transform] duration-150 active:scale-[0.98] hover:shadow-lg hover:shadow-black/40 hover:z-10 focus-visible:outline-2 focus-visible:outline-accent focus-visible:z-10 ${
          movable ? "admin-card-movable" : ""
        } ${lifted ? "opacity-35" : ""}`}
        style={{
          top: topPx,
          height: heightPx,
          left:  `calc(${(col / cols) * 100}% + ${col === 0 ? padPx : gapPx / 2}px)`,
          width: `calc(${(span / cols) * 100}% - ${(col === 0 ? padPx : gapPx / 2) + (last === cols - 1 && col > 0 ? padPx : gapPx / 2)}px)`,
        }}
      >
        <span className={`absolute left-0 inset-y-0 w-1 ${look.bar}`} />
        {oneLine ? (
          <span className="flex items-center gap-1.5 h-full">
            {!narrow && (
              <span className={`shrink-0 text-[10px] font-bold font-poppins tabular-nums ${look.sub}`}>{r.start_time.slice(0, 5)}</span>
            )}
            {icons}
            <span className={`text-[11px] md:text-[11px] font-bold font-poppins leading-none truncate ${look.name}`}>{r.customer_name}</span>
          </span>
        ) : (
          <span className="flex flex-col justify-center h-full gap-0.5">
            <span className="flex items-center gap-1.5">
              {icons}
              <span className={`text-[13px] md:text-xs font-bold font-poppins leading-tight truncate ${look.name}`}>{r.customer_name}</span>
            </span>
            <span className={`text-[11px] md:text-[10px] font-bold font-poppins leading-none tabular-nums truncate ${look.sub}`}>
              {narrow ? r.start_time.slice(0, 5) : time}
            </span>
            {showServices && (
              <span className="text-[11px] md:text-[10px] font-medium font-poppins leading-tight text-foreground/76 truncate">{services}</span>
            )}
          </span>
        )}
      </button>
    );
  }
}
