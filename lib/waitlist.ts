/**
 * Lista čekanja - shared by the booking modal (writing in) and /cekanje (the
 * admin's list). It is a MANUAL list (sql/waitlist_manual.sql): the client
 * writes down when they could come and whether they were here before; the
 * staff call them, returning clients first, and book the term themselves.
 */
import { supabase } from "./supabase";
import type { LocationId } from "./locations";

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

export type WaitStatus = "waiting" | "booked" | "removed" | "expired";

export type WaitEntry = {
  id: string;
  location: LocationId;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  customer_note: string | null;
  services: { name: string; price: number }[];
  list_price: number | null;
  promo_code: string | null;
  dates: string[];
  from_min: number;
  to_min: number;
  status: WaitStatus;
  /** The client said they were already at a treatment - they come first. */
  returning_client: boolean;
  /** The term they already had, cancelled when this one is booked ("premesti"). */
  replace: { date: string; start_time: string; status: string } | null;
  reservation_id: string | null;
  booked_at: string | null;
  booked_date: string | null;
  booked_time: string | null;
  /** The term a move cancelled. */
  replaced_date: string | null;
  replaced_time: string | null;
  skip_reason: string | null;
  notified_at: string | null;
  notify_error: string | null;
  created_at: string;
};

const COLUMNS =
  "id, location, customer_name, customer_email, customer_phone, customer_note, services, list_price, promo_code, " +
  "dates, from_min, to_min, status, returning_client, reservation_id, booked_at, booked_date, booked_time, " +
  "replaced_date, replaced_time, skip_reason, notified_at, notify_error, created_at, " +
  // Two links to reservations - the hint says which one.
  "replace:reservations!waitlist_replace_reservation_id_fkey(date, start_time, status)";

/** Every day they asked for has passed - they no longer wait. */
export function isExpired(e: Pick<WaitEntry, "status" | "dates">, today: string): boolean {
  return e.status === "expired" || (e.status === "waiting" && e.dates.every((d) => d < today));
}

/**
 * The order the staff call in: returning clients first, then first-timers,
 * each group by the time they wrote in.
 */
export function byPriority(a: WaitEntry, b: WaitEntry): number {
  if (a.returning_client !== b.returning_client) return a.returning_client ? -1 : 1;
  return a.created_at.localeCompare(b.created_at);
}

/**
 * One studio's list: everyone still waiting, plus the last 60 days of booked,
 * removed and expired. Oldest first - sort the waiting with byPriority.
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
function phoneKey(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 8 ? digits.slice(-8) : "";
}

/** Their next term at the studio (same email or phone), if they have one. */
export function bookedSince(e: WaitEntry, terms: UpcomingTerm[]): UpcomingTerm | null {
  const email = e.customer_email.trim().toLowerCase();
  const phone = phoneKey(e.customer_phone);
  return terms.find((t) => (email !== "" && t.email === email) || (phone !== "" && t.phone === phone)) ?? null;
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
