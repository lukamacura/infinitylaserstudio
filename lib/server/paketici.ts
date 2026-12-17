/**
 * Server reads for /paketici: today's Novi Sad prices per version, how many
 * boxes are left, and one box by its code (/poklon/<code>). Server-only.
 */
import { createClient } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { fetchPriceRows, PriceBook } from "@/lib/prices";
import { parseGiftPromo } from "@/lib/giftPromo";
import {
  GIFT_LOCATION, VERSION_GENDER, bonusRepeatsBox, displayName, firstWord, type GiftCatalog, type GiftMode, type GiftService, type GiftVersion,
} from "@/lib/paketici";

/** Every active treatment of both lists at today's Novi Sad price; null if the read failed. */
export async function loadGiftCatalog(): Promise<GiftCatalog | null> {
  const [{ data, error }, priceRows] = await Promise.all([
    supabase
      .from("services")
      .select("id, name, gender")
      .eq("active", true)
      .order("sort_order", { ascending: true }),
    fetchPriceRows(),
  ]);
  if (error || !data || data.length === 0 || !priceRows) return null;

  const book = new PriceBook(priceRows);
  const list = (gender: string): GiftService[] =>
    data.flatMap((s) => {
      if (s.gender !== gender) return [];
      const price = book.priceAt(s.id, GIFT_LOCATION);
      return price == null ? [] : [{ id: s.id, name: s.name, price }];
    });
  return { zenska: list(VERSION_GENDER.zenska), muska: list(VERSION_GENDER.muska) };
}

/** What the voucher page (/poklon/<code>) shows - no address, phone or price of a package. */
export interface GiftVoucher {
  orderNo: number;
  code: string;
  version: GiftVersion;
  mode: GiftMode;
  sessions: number | null;
  regions: string[];
  bonus: string | null;
  total: number;
  dedication: string;
  cancelled: boolean;
  /** Paid - only then the box works (its page, booking with it). */
  paid: boolean;
  /** Who it is from, as the buyer signed it (or their first name). */
  fromName: string;
  /** "poklonila" rather than "poklonio". */
  fromFemale: boolean;
  /** Treatments not booked yet (0 for an amount). */
  sessionsLeft: number;
  /** RSD not booked yet (0 unless an amount). */
  balance: number;
  /** The free treatment is not booked yet. */
  bonusLeft: boolean;
  /** The free treatment is the box's own treatment once more - named "1 tretman" (bonusName). */
  bonusRepeat: boolean;
  /** Visits booked with the box (confirmed), oldest first. */
  visits: GiftVisit[];
}

export interface GiftVisit {
  date: string;
  /** "14:00" */
  time: string;
  location: string;
  /** Still ahead (Belgrade time) - a booked appointment, not a done one. */
  upcoming: boolean;
  /** One of the box's treatments. */
  session: boolean;
  /** The box's free treatment. */
  bonus: boolean;
}

/** "2026-12-04 14:05" in Belgrade - sorts like the visits' date + time. */
function belgradeNow(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

/** Service role: gift_orders is admin-only, a code is the key. null without the env. */
function serviceDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/**
 * The box a printed card (/k/<card>) was bound to while packing - its code.
 * null = the card is not bound to any box; "error" = the read failed.
 */
export async function findGiftByCard(card: string): Promise<{ code: string } | null | "error"> {
  const db = serviceDb();
  if (!db) return "error";
  const { data, error } = await db.from("gift_orders").select("code").eq("card_code", card).maybeSingle();
  if (error) {
    console.error("[kartica] card not read:", error.message);
    return "error";
  }
  return data ? { code: String(data.code) } : null;
}

/**
 * One box by its code. null = no such box; "error" = the read failed.
 */
export async function loadGiftVoucher(code: string): Promise<GiftVoucher | null | "error"> {
  const db = serviceDb();
  if (!db) return "error";
  const { data, error } = await db
    .from("gift_orders")
    .select("order_no, code, version, mode, sessions, regions, region_ids, bonus, bonus_ids, total, dedication, status, paid, customer_name, from_name, from_female")
    .eq("code", code)
    .maybeSingle();
  if (error) {
    console.error("[poklon] voucher not read:", error.message);
    return "error";
  }
  if (!data) return null;
  // Untyped client (gift_orders is not in lib/database.types.ts) - read each field defensively.
  const r = data as unknown as Record<string, unknown>;

  // What it was used for - counted like the database does (gift_usage,
  // sql/paketici_redeem.sql): its confirmed bookings.
  const { data: rows, error: usageError } = await db
    .from("reservations")
    .select("date, start_time, location, promo_code")
    .in("status", ["confirmed", "pending"])
    .ilike("promo_code", `poklon-${code.toLowerCase()}-%`)
    .order("date", { ascending: true })
    .order("start_time", { ascending: true });
  if (usageError) {
    console.error("[poklon] usage not read:", usageError.message);
    return "error";
  }
  let sessionsUsed = 0, amountUsed = 0, bonusUsed = false;
  const visits: GiftVisit[] = [];
  const now = belgradeNow();
  for (const row of (rows ?? []) as { date: string; start_time: string; location: string; promo_code: string | null }[]) {
    const g = parseGiftPromo(row.promo_code);
    if (!g || g.code !== code) continue;
    if (g.session) sessionsUsed++;
    if (g.bonus) bonusUsed = true;
    amountUsed += g.drawn;
    const time = String(row.start_time).slice(0, 5);
    visits.push({
      date: row.date, time, location: row.location,
      upcoming: `${row.date} ${time}` >= now,
      session: g.session, bonus: g.bonus,
    });
  }
  const isAmount = r.mode === "iznos";
  const regionIds = Array.isArray(r.region_ids) ? r.region_ids : [];
  const bonusIds = Array.isArray(r.bonus_ids) ? r.bonus_ids : [];
  const sessions = r.sessions == null ? null : Number(r.sessions);

  return {
    orderNo: Number(r.order_no),
    code: String(r.code),
    version: r.version === "muska" ? "muska" : "zenska",
    mode: r.mode === "iznos" ? "iznos" : r.mode === "regije" ? "regije" : "paket",
    sessions: r.sessions == null ? null : Number(r.sessions),
    regions: Array.isArray(r.regions) ? r.regions.map(String) : [],
    bonus: r.bonus ? String(r.bonus) : null,
    total: Number(r.total),
    dedication: String(r.dedication ?? ""),
    cancelled: r.status === "otkazana",
    paid: r.paid === true,
    fromName: displayName((typeof r.from_name === "string" && r.from_name.trim()) || firstWord(String(r.customer_name ?? ""))),
    fromFemale: r.from_female === true,
    sessionsLeft: isAmount || regionIds.length === 0 ? 0 : Math.max(0, (sessions ?? 0) - sessionsUsed),
    balance: isAmount ? Math.max(0, Number(r.total) - amountUsed) : 0,
    bonusLeft: bonusIds.length > 0 && !bonusUsed,
    bonusRepeat: bonusRepeatsBox(bonusIds.map(String), regionIds.map(String)),
    visits,
  };
}

export interface GiftStock {
  total: number;
  remaining: number;
}

/** Boxes left; null when the count can't be read (e.g. sql/paketici.sql not applied yet). */
export async function loadGiftStock(): Promise<GiftStock | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  // Untyped client: the gift functions are not in lib/database.types.ts.
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.rpc("gift_orders_stock");
  const r = Array.isArray(data) ? data[0] : null;
  if (error || !r) return null;
  return { total: Number(r.total), remaining: Number(r.remaining) };
}
