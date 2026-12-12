/**
 * Lista čekanja - shared by the booking modal (writing in) and /cekanje (the
 * admin's list). It is a MANUAL list (sql/waitlist_manual.sql): the client
 * writes down when they could come and whether they were here before; the
 * staff call them, returning clients first, and book the term themselves.
 */
import { calcBookingDuration, getAvailableSlots, supabase, timeToMinutes, type BusyRow } from "./supabase";
import type { LocationId } from "./locations";
import { fetchAvailability, laserDays, toDateStr, type AvailabilityData } from "./availability";
import { fetchAll } from "./fetchAll";

// ── The time window ───────────────────────────────────────────────────────────

/** Bounds of the start-time pickers, minutes from midnight. */
export const WAIT_MIN = 7 * 60;
export const WAIT_MAX = 22 * 60;
/** The pickers step by half an hour. */
export const WAIT_STEP = 30;

export type WaitWindow = { from: number; to: number };

/** Quick choices - the treatment starts between `from` and `to`. */
export const WAIT_PRESETS: readonly { key: string; label: string; window: WaitWindow }[] = [
  { key: "any",       label: "Bilo kada",   window: { from: WAIT_MIN, to: WAIT_MAX } },
  { key: "morning",   label: "Pre podne",   window: { from: WAIT_MIN, to: 12 * 60 } },
  { key: "afternoon", label: "Posle podne", window: { from: 12 * 60, to: 17 * 60 } },
  { key: "evening",   label: "Uveče",       window: { from: 17 * 60, to: WAIT_MAX } },
];

/** Every pickable time, "07:00" … "22:00". */
export function waitTimeOptions(): number[] {
  const out: number[] = [];
  for (let m = WAIT_MIN; m <= WAIT_MAX; m += WAIT_STEP) out.push(m);
  return out;
}

export function hhmm(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** "bilo kada" · "početak do 12:00" · "početak od 17:00" · "početak između 12:00 i 17:00" */
export function windowLabel(from: number, to: number): string {
  if (from <= WAIT_MIN && to >= WAIT_MAX) return "bilo kada";
  if (from <= WAIT_MIN) return `početak do ${hhmm(to)}`;
  if (to >= WAIT_MAX) return `početak od ${hhmm(from)}`;
  return `početak između ${hhmm(from)} i ${hhmm(to)}`;
}

// ── Days ──────────────────────────────────────────────────────────────────────

const DAYS_SHORT = ["pon", "uto", "sre", "čet", "pet", "sub", "ned"];

/** "pon 8.12." */
export function shortDay(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  return `${DAYS_SHORT[(d.getDay() + 6) % 7]} ${d.getDate()}.${d.getMonth() + 1}.`;
}

/** "pon 8.12., uto 9.12. i sre 10.12." */
export function daysLabel(dates: string[]): string {
  const parts = [...dates].sort().map(shortDay);
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} i ${parts[parts.length - 1]}`;
}

// ── The admin's list ──────────────────────────────────────────────────────────

/** waiting → booked (the staff booked them a term) | removed (taken off by the staff). */
export type WaitStatus = "waiting" | "booked" | "removed";

export type WaitEntry = {
  id: string;
  location: LocationId;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  customer_note: string | null;
  /** The treatments they want - their length decides which free times fit. */
  service_ids: string[];
  services: { name: string; price: number }[];
  list_price: number | null;
  promo_code: string | null;
  dates: string[];
  from_min: number;
  to_min: number;
  status: WaitStatus;
  /** The client said they were already at a treatment - they come first. */
  returning_client: boolean;
  /** When the staff marked them "Zakazan". */
  booked_at: string | null;
  /** Why they were taken off ("Uklonjeno iz admin panela."). */
  skip_reason: string | null;
  created_at: string;
};

const COLUMNS =
  "id, location, customer_name, customer_email, customer_phone, customer_note, service_ids, services, list_price, promo_code, " +
  "dates, from_min, to_min, status, returning_client, booked_at, skip_reason, created_at";

/** At least one of the days they chose is today or later ("YYYY-MM-DD"). */
export function hasDaysLeft(dates: string[], today: string): boolean {
  return dates.some((d) => d >= today);
}

/** Waiting, but every day they chose has passed - they no longer wait. */
export function isExpired(e: Pick<WaitEntry, "status" | "dates">, today: string): boolean {
  return e.status === "waiting" && !hasDaysLeft(e.dates, today);
}

/**
 * The order the staff call in: returning clients first, then first-timers,
 * each group by the time they wrote in.
 */
export function byPriority(
  a: Pick<WaitEntry, "returning_client" | "created_at">,
  b: Pick<WaitEntry, "returning_client" | "created_at">,
): number {
  if (a.returning_client !== b.returning_client) return a.returning_client ? -1 : 1;
  return a.created_at.localeCompare(b.created_at);
}

/**
 * One studio's list: everyone still waiting, plus the last 60 days of booked
 * and removed. Oldest first - sort the waiting with byPriority.
 */
export async function fetchWaitlist(location: LocationId): Promise<WaitEntry[]> {
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const { data, error } = await supabase
    .from("waitlist")
    .select(COLUMNS)
    .eq("location", location)
    .or(`status.eq.waiting,created_at.gte.${since}`)
    .order("created_at", { ascending: true })
    .limit(500);
  if (error) throw error;
  return (data ?? []) as unknown as WaitEntry[];
}

/** The staff booked them a term (by phone, in the admin) - off the list. */
export async function markWaitlistBooked(id: string): Promise<void> {
  const { error } = await supabase
    .from("waitlist")
    .update({ status: "booked", booked_at: new Date().toISOString(), skip_reason: null })
    .eq("id", id)
    .eq("status", "waiting");
  if (error) throw error;
}

/** Undoes "zakazan" or "ukloni" - back on the list in their old place. */
export async function restoreToWaitlist(id: string): Promise<void> {
  const { error } = await supabase
    .from("waitlist")
    .update({ status: "waiting", booked_at: null, skip_reason: null })
    .eq("id", id)
    .in("status", ["booked", "removed"]);
  if (error) throw error;
}

/** A term already booked at the studio - "you need not call, they booked on their own". */
export type UpcomingTerm = { date: string; start_time: string; email: string; phone: string };

/** The studio's terms from today on, to match against the list. */
export async function fetchUpcomingTerms(location: LocationId, today: string): Promise<UpcomingTerm[]> {
  const { data, error } = await supabase
    .from("reservations")
    .select("date, start_time, customer_email, customer_phone")
    .eq("location", location)
    .in("status", ["pending", "confirmed"])
    .gte("date", today)
    .order("date", { ascending: true })
    .order("start_time", { ascending: true })
    .limit(2000);
  if (error) throw error;
  return (data ?? []).map((r) => ({
    date: r.date,
    start_time: r.start_time,
    email: (r.customer_email ?? "").trim().toLowerCase(),
    phone: phoneKey(r.customer_phone ?? ""),
  }));
}

/** The last 8 digits - "065 123 4567" and "+381651234567" are the same phone. */
export function phoneKey(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 8 ? digits.slice(-8) : "";
}

/** Their next term at the studio (same email or phone), if they have one. */
export function bookedSince(
  e: Pick<WaitEntry, "customer_email" | "customer_phone">,
  terms: UpcomingTerm[],
): UpcomingTerm | null {
  const email = e.customer_email.trim().toLowerCase();
  const phone = phoneKey(e.customer_phone);
  return terms.find((t) => (email !== "" && t.email === email) || (phone !== "" && t.phone === phone)) ?? null;
}

// ── Free right now ────────────────────────────────────────────────────────────

/** A day of theirs with free start times inside their window. */
export type FreeDay = { date: string; times: string[] };

/** What the free-time check needs, read once per list. */
export type StudioSlots = {
  availability: AvailabilityData;
  /** The studio's reservations by date (cancelled ones do not block - getAvailableSlots). */
  busy: Map<string, BusyRow[]>;
  /** Service id → name and length. */
  services: Map<string, { name: string; service_duration: number }>;
};

/**
 * Days a client can pick reach today + 22 (public_waitlist_join), so the
 * reservations past that are never needed.
 */
const WAIT_DAYS_AHEAD = 22;

/** A free time today must leave room for the call and the trip - the site's 2-hour notice. */
const TODAY_NOTICE_MIN = 120;

/** The studio's hours, its reservations from today on and the treatments' lengths. */
export async function fetchStudioSlots(location: LocationId, today: string): Promise<StudioSlots> {
  const until = new Date(`${today}T00:00:00`);
  until.setDate(until.getDate() + WAIT_DAYS_AHEAD);
  const [availability, rows, services] = await Promise.all([
    fetchAvailability(location),
    fetchAll<BusyRow & { date: string }>((a, b) =>
      supabase
        .from("reservations")
        .select("date, start_time, end_time, status, laser")
        .eq("location", location)
        .gte("date", today)
        .lte("date", toDateStr(until))
        .order("id")
        .range(a, b),
    ),
    supabase.from("services").select("id, name, service_duration").then(({ data, error }) => {
      if (error) throw error;
      return data ?? [];
    }),
  ]);
  const busy = new Map<string, BusyRow[]>();
  for (const { date, ...r } of rows) {
    const list = busy.get(date);
    if (list) list.push(r);
    else busy.set(date, [r]);
  }
  return { availability, busy, services: new Map(services.map((s) => [s.id, s])) };
}

/**
 * The free times that suit them right now: on their days from today on, a
 * start inside their window, long enough for their treatments plus the
 * consultation (the length the admin's form books with), within a laser's
 * working hours. Empty when a treatment of theirs is unknown.
 */
export function freeDays(
  e: Pick<WaitEntry, "dates" | "from_min" | "to_min" | "service_ids">,
  slots: StudioSlots,
  now: Date = new Date(),
): FreeDay[] {
  const picked = e.service_ids.map((id) => slots.services.get(id));
  if (picked.length === 0 || picked.some((s) => s === undefined)) return [];
  const duration = calcBookingDuration(picked as { name: string; service_duration: number }[]);
  const today = toDateStr(now);
  const earliestToday = now.getHours() * 60 + now.getMinutes() + TODAY_NOTICE_MIN;
  return [...e.dates].filter((d) => d >= today).sort().flatMap((date) => {
    const lasers = laserDays(date, slots.availability);
    if (lasers.length === 0) return [];
    const times = getAvailableSlots(slots.busy.get(date) ?? [], duration, date === today ? earliestToday : undefined, lasers)
      .filter((t) => {
        const m = timeToMinutes(t);
        return m >= e.from_min && m <= e.to_min;
      });
    return times.length > 0 ? [{ date, times }] : [];
  });
}

/** "uto 15.12. u 10:00, 10:30, 11:00 +2 · sre 16.12. u 14:00 · još 2 dana" */
export function freeDaysLabel(days: FreeDay[], maxDays = 3, maxTimes = 4): string {
  const shown = days.slice(0, maxDays).map(({ date, times }) => {
    const more = times.length - maxTimes;
    return `${shortDay(date)} u ${times.slice(0, maxTimes).join(", ")}${more > 0 ? ` +${more}` : ""}`;
  });
  const moreDays = days.length - maxDays;
  if (moreDays > 0) shown.push(`još ${moreDays} ${moreDays === 1 ? "dan" : "dana"}`);
  return shown.join(" · ");
}

/** Takes someone off the list by hand. */
export async function removeFromWaitlist(id: string): Promise<void> {
  const { error } = await supabase
    .from("waitlist")
    .update({ status: "removed", skip_reason: "Uklonjeno iz admin panela." })
    .eq("id", id)
    .eq("status", "waiting");
  if (error) throw error;
}
