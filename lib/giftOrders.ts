/**
 * The admin's view of Infinity paketići (/admin/paketici): every order with
 * what its box has been used for. Read and changed with the admin's session -
 * gift_orders lets admins select and update (sql/paketici.sql).
 *
 * Nothing is stored about usage: like the voucher page and the booking check
 * (gift_usage, sql/paketici_redeem.sql), it is counted from the bookings that
 * carry the box in their promo_code - so a cancelled booking gives its
 * treatment back by itself.
 */
import { supabase } from "./supabase";
import { parseGiftPromo } from "./giftPromo";
import type { Database } from "./database.types";

export type GiftOrderRow = Database["public"]["Tables"]["gift_orders"]["Row"];
/**
 * The admin only marks "otkazana" (and back to "nova"); a box is active once
 * it is paid. The other statuses of sql/paketici.sql are no longer used.
 */
export type GiftStatus = "nova" | "potvrdjena" | "poslata" | "preuzeta" | "otkazana";

/** One booking made with a box. */
export interface GiftBooking {
  date: string;
  /** "14:00" */
  time: string;
  /** Still ahead (Belgrade time) - booked, not done yet. */
  upcoming: boolean;
  session: boolean;
  bonus: boolean;
  /** RSD taken off an amount box. */
  drawn: number;
}

export interface GiftUsage {
  sessionsUsed: number;
  bonusUsed: boolean;
  amountUsed: number;
  bookings: GiftBooking[];
}

export interface GiftOrder extends GiftOrderRow {
  usage: GiftUsage;
}

const EMPTY_USAGE: GiftUsage = { sessionsUsed: 0, bonusUsed: false, amountUsed: 0, bookings: [] };

/** "2026-12-04 14:05" in Belgrade - compares with a booking's date + time. */
function belgradeNow(): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date()).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** Confirmed bookings whose promo_code matches `pattern` (poklon-…), oldest first. */
function giftBookings(pattern: string) {
  return supabase
    .from("reservations")
    .select("date, start_time, promo_code")
    .in("status", ["confirmed", "pending"])
    .ilike("promo_code", pattern)
    .order("date", { ascending: true })
    .order("start_time", { ascending: true });
}

/** Each box's usage from its bookings - counted like gift_usage in the database. */
function usageByCode(rows: { date: string; start_time: string; promo_code: string | null }[]): Map<string, GiftUsage> {
  const now = belgradeNow();
  const byCode = new Map<string, GiftUsage>();
  for (const r of rows) {
    const g = parseGiftPromo(r.promo_code);
    if (!g) continue;
    const u = byCode.get(g.code) ?? { sessionsUsed: 0, bonusUsed: false, amountUsed: 0, bookings: [] };
    if (g.session) u.sessionsUsed++;
    if (g.bonus) u.bonusUsed = true;
    u.amountUsed += g.drawn;
    const time = String(r.start_time).slice(0, 5);
    u.bookings.push({
      date: r.date, time, upcoming: `${r.date} ${time}` >= now, session: g.session, bonus: g.bonus, drawn: g.drawn,
    });
    byCode.set(g.code, u);
  }
  return byCode;
}

/** Every order, newest first, each with its usage. Throws when a read fails. */
export async function fetchGiftOrders(): Promise<GiftOrder[]> {
  const [orders, bookings] = await Promise.all([
    supabase.from("gift_orders").select("*").order("order_no", { ascending: false }),
    giftBookings("poklon-%"),
  ]);
  if (orders.error) throw orders.error;
  if (bookings.error) throw bookings.error;
  const usage = usageByCode(bookings.data ?? []);
  return (orders.data ?? []).map((o) => ({ ...o, usage: usage.get(o.code) ?? EMPTY_USAGE }));
}

/** One box by its code with its usage - for a booking in the calendar. null = no such box. Throws when a read fails. */
export async function fetchGiftBox(code: string): Promise<GiftOrder | null> {
  const [order, bookings] = await Promise.all([
    supabase.from("gift_orders").select("*").eq("code", code).maybeSingle(),
    giftBookings(`poklon-${code.toLowerCase()}-%`),
  ]);
  if (order.error) throw order.error;
  if (bookings.error) throw bookings.error;
  if (!order.data) return null;
  return { ...order.data, usage: usageByCode(bookings.data ?? []).get(code) ?? EMPTY_USAGE };
}

/** What an admin may change: cancel, paid, and taking the printed card off ("Odveži"). */
export type GiftOrderChange = { status?: GiftStatus; paid?: boolean; card_code?: null };

export async function updateGiftOrder(id: string, change: GiftOrderChange): Promise<void> {
  const { error } = await supabase.from("gift_orders").update(change).eq("id", id);
  if (error) throw error;
}

// ── The printed card in the box (/k/<card>, sql/paketici_kartice.sql) ─────────
// Printed ahead of time, bound while packing: the admin scans the card with
// the phone's camera and slides "Veži QR kod" on the page it opens (app/k).

/** A box without a card yet - what the card page offers. */
export type CardlessOrder = Pick<
  GiftOrderRow, "id" | "code" | "order_no" | "version" | "summary" | "bonus" | "total" | "customer_name" | "dedication" | "paid"
>;

/** Boxes not cancelled and without a card, oldest first. Throws when the read fails. */
export async function fetchCardlessOrders(): Promise<CardlessOrder[]> {
  const { data, error } = await supabase
    .from("gift_orders")
    .select("id, code, order_no, version, summary, bonus, total, customer_name, dedication, paid")
    .is("card_code", null)
    .neq("status", "otkazana")
    .order("order_no", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

/**
 * Puts the card on the box - only if the box has none yet.
 * "card_taken": the card is already on another box (unique);
 * "box_has_card": the box got a card in the meantime. Throws on anything else.
 */
export async function bindGiftCard(id: string, card: string): Promise<"ok" | "card_taken" | "box_has_card"> {
  const { data, error } = await supabase
    .from("gift_orders")
    .update({ card_code: card })
    .eq("id", id)
    .is("card_code", null)
    .select("id");
  if (error) {
    if (error.code === "23505") return "card_taken";
    throw error;
  }
  return data && data.length > 0 ? "ok" : "box_has_card";
}

/**
 * The box's code in whatever was typed or scanned: "NZ7RC-6LLZP", "nz7rc6llzp"
 * or a QR's whole address - the box's (/poklon/) or its printed card's (/k/).
 * null otherwise. The search matches it against both codes.
 */
export function codeInQuery(raw: string): string | null {
  const m = raw.toUpperCase().match(/(?:^|\/POKLON\/|\/K\/|\s)([2-9A-HJ-NP-Z]{5})-?([2-9A-HJ-NP-Z]{5})(?:$|[/?#\s])/);
  return m ? m[1] + m[2] : null;
}

/** What is left of a box, as the voucher page counts it. */
export function giftLeft(o: GiftOrder): { sessionsLeft: number; balance: number; bonusLeft: boolean } {
  const isAmount = o.mode === "iznos";
  return {
    sessionsLeft: isAmount || o.region_ids.length === 0 ? 0 : Math.max(0, (o.sessions ?? 0) - o.usage.sessionsUsed),
    balance: isAmount ? Math.max(0, o.total - o.usage.amountUsed) : 0,
    bonusLeft: o.bonus_ids.length > 0 && !o.usage.bonusUsed,
  };
}
