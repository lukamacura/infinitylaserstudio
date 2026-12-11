/**
 * Tells the studio's Telegram group that someone joined the waitlist
 * (sql/waitlist_manual.sql) - through the SAME n8n workflow as bookings
 * (N8N_WEBHOOK_URL, bookingConfirm.ts), so n8n needs no change. The payload
 * has the booking's fields, filled so the booking message reads as a waitlist
 * sign-up ("LISTA ČEKANJA - nije zakazan termin"), plus `type: "waitlist"`
 * and the whole message as `text`, for n8n to tell them apart if it ever
 * wants to. Server-only.
 *
 * Each sign-up is posted once: the row is claimed (notify_claimed_at) before
 * the post, and only a fresh one (written in the last 15 minutes) can be
 * claimed - so calling the route again, or for an old row, sends nothing.
 *
 * Server-only env vars:
 *   N8N_WEBHOOK_URL            - the bookings' n8n webhook (posts to the Telegram group)
 *   N8N_WEBHOOK_SECRET (optional) - sent as X-Booking-Secret, as with bookings
 *   SUPABASE_SERVICE_ROLE_KEY  - to read the sign-up (the waitlist is admin-only)
 */
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { getLocation, isLocationId } from "@/lib/locations";
import { SITE_URL } from "@/lib/seo";
import {
  bookedSince, byPriority, daysLabel, hasDaysLeft, phoneKey, shortDay, windowLabel, type UpcomingTerm,
} from "@/lib/waitlist";

const ATTEMPTS = 3;
/** Only a sign-up this fresh is posted - the route answers right after the form. */
const FRESH_MS = 15 * 60_000;

export type WaitlistNotifyResult =
  | { ok: true; sent: boolean }
  | { ok: false; error: "config" | "lookup" | "send" };

type Joined = {
  id: string;
  location: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  customer_note: string | null;
  services: unknown;
  list_price: number | null;
  promo_code: string | null;
  dates: string[];
  from_min: number;
  to_min: number;
  returning_client: boolean;
  created_at: string;
};

/** "2026-12-12" in Belgrade. */
function belgradeToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

/** Telegram HTML: only these three must be escaped. */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function services(raw: unknown): { name: string; price: number }[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (s): s is { name: string; price: number } =>
      !!s && typeof s === "object" && typeof (s as { name?: unknown }).name === "string" &&
      typeof (s as { price?: unknown }).price === "number",
  );
}

/** The Telegram message (HTML). */
function messageText(r: Joined, place: { at: number; of: number } | null, booked: UpcomingTerm | null): string {
  const studio = isLocationId(r.location) ? getLocation(r.location).name : r.location;
  const when = windowLabel(r.from_min, r.to_min);
  const list = services(r.services);
  const lines = [
    `⏳ <b>Lista čekanja · ${esc(studio)}</b>`,
    "",
    `👤 <b>${esc(r.customer_name)}</b>`,
    r.returning_client ? "⭐ Već je bio/la na tretmanu (prioritet)" : "🆕 Prvi put dolazi",
    `📞 ${esc(r.customer_phone)}`,
    `✉️ ${esc(r.customer_email)}`,
    "",
    `📅 ${esc(daysLabel(r.dates))}`,
    `🕐 ${esc(when.charAt(0).toUpperCase() + when.slice(1))}`,
  ];
  if (list.length > 0) {
    const price = r.list_price != null ? ` (${r.list_price.toLocaleString("sr-RS")} RSD)` : "";
    lines.push(`💆 ${esc(list.map((s) => s.name).join(", "))}${price}`);
  }
  if (r.promo_code) lines.push(`🏷 Kod: ${esc(r.promo_code)}`);
  if (r.customer_note?.trim()) lines.push(`📝 ${esc(r.customer_note.trim())}`);
  if (booked) {
    lines.push(`⚠️ Već ima zakazan termin: ${esc(`${shortDay(booked.date)} u ${booked.start_time.slice(0, 5)}`)}`);
  }
  lines.push("");
  if (place) lines.push(`${place.at}. na listi (čeka ${place.of})`);
  lines.push(`${SITE_URL}/cekanje`);
  return lines.join("\n");
}

/**
 * The booking webhook's fields (bookingConfirm.ts notifyAdmins), filled for a
 * sign-up: every field a booking message shows says "lista čekanja", so it is
 * never taken for a booked term.
 */
function bookingShaped(r: Joined, place: { at: number; of: number } | null, booked: UpcomingTerm | null) {
  const studio = isLocationId(r.location) ? getLocation(r.location).name : r.location;
  const when = windowLabel(r.from_min, r.to_min);
  const list = services(r.services);
  const who = r.returning_client ? "⭐ već bio/la na tretmanu" : "🆕 prvi put";
  const note = [
    r.customer_note?.trim() || null,
    booked ? `⚠️ Već ima zakazan termin: ${shortDay(booked.date)} u ${booked.start_time.slice(0, 5)}` : null,
    place ? `${place.at}. na listi čekanja (čeka ${place.of})` : null,
    `${SITE_URL}/cekanje`,
  ].filter(Boolean).join(" · ");
  return {
    type: "waitlist",
    booking_ref:    "CEKANJE",
    location:       r.location,
    location_name:  studio,
    customer_name:  `⏳ LISTA ČEKANJA · ${r.customer_name} (${who})`,
    customer_phone: r.customer_phone,
    customer_email: r.customer_email,
    customer_note:  note,
    date:           [...r.dates].sort()[0] ?? "",
    date_label:     `⏳ LISTA ČEKANJA (nije zakazan termin) · može: ${daysLabel(r.dates)}`,
    start_time:     when.charAt(0).toUpperCase() + when.slice(1),
    end_time:       "",
    duration:       0,
    services:       list,
    list_price:     r.list_price ?? 0,
    final_price:    r.list_price ?? 0,
    discount:       "none",
    discount_label: "⏳ Lista čekanja - pozovite klijenta kad se oslobodi termin",
    promo_code:     r.promo_code ?? "",
    text:           messageText(r, place, booked),
  };
}

/** Posts to n8n; a blip is retried, a timeout is not (it may have posted already). */
async function post(hook: string, payload: string): Promise<string | null> {
  let last = "n8n nije odgovorio";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await fetch(hook, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Booking-Secret": process.env.N8N_WEBHOOK_SECRET ?? "" },
        body: payload,
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) return null;
      last = `n8n ${res.status}`;
      console.error(`[waitlist-notify] n8n responded with status ${res.status} (attempt ${attempt}/${ATTEMPTS})`);
      if (res.status < 500 && res.status !== 429) return last;
    } catch (err) {
      console.error(`[waitlist-notify] failed to reach n8n (attempt ${attempt}/${ATTEMPTS}):`, err);
      if (err instanceof Error && err.name === "TimeoutError") return "n8n timeout";
    }
    if (attempt < ATTEMPTS) await new Promise((r) => setTimeout(r, 1000 * attempt));
  }
  return last;
}

export async function notifyWaitlistJoin(id: string): Promise<WaitlistNotifyResult> {
  const hook = process.env.N8N_WEBHOOK_URL;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!hook || !url || !serviceKey) {
    console.error("[waitlist-notify] N8N_WEBHOOK_URL / SUPABASE_SERVICE_ROLE_KEY not set - Telegram NOT notified");
    return { ok: false, error: "config" };
  }
  const db = createClient<Database>(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  // Claim it: one post per sign-up, and only a fresh one.
  const { data: row, error } = await db
    .from("waitlist")
    .update({ notify_claimed_at: new Date().toISOString(), notify_attempts: 1 })
    .eq("id", id)
    .eq("status", "waiting")
    .is("notify_claimed_at", null)
    .gte("created_at", new Date(Date.now() - FRESH_MS).toISOString())
    .select(
      "id, location, customer_name, customer_email, customer_phone, customer_note, services, list_price, " +
      "promo_code, dates, from_min, to_min, returning_client, created_at",
    )
    .maybeSingle();
  if (error) {
    console.error("[waitlist-notify] claim failed:", error);
    return { ok: false, error: "lookup" };
  }
  if (!row) return { ok: true, sent: false };
  const r = row as unknown as Joined;
  const today = belgradeToday();

  // Where they stand, and whether they already have a term - only extras:
  // the message goes out without them.
  let place: { at: number; of: number } | null = null;
  let booked: UpcomingTerm | null = null;
  try {
    const [waiting, terms] = await Promise.all([
      db.from("waitlist")
        .select("id, returning_client, created_at, dates")
        .eq("location", r.location)
        .eq("status", "waiting")
        .limit(500),
      db.from("reservations")
        .select("date, start_time, customer_email, customer_phone")
        .eq("location", r.location)
        .in("status", ["pending", "confirmed"])
        .gte("date", today)
        .order("date", { ascending: true })
        .order("start_time", { ascending: true })
        .limit(2000),
    ]);
    if (waiting.data) {
      const order = waiting.data.filter((w) => hasDaysLeft(w.dates, today)).sort(byPriority);
      const at = order.findIndex((w) => w.id === r.id);
      if (at >= 0) place = { at: at + 1, of: order.length };
    }
    if (terms.data) {
      booked = bookedSince(r, terms.data.map((t) => ({
        date: t.date,
        start_time: t.start_time,
        email: (t.customer_email ?? "").trim().toLowerCase(),
        phone: phoneKey(t.customer_phone ?? ""),
      })));
    }
  } catch (err) {
    console.error("[waitlist-notify] extras failed:", err);
  }

  const failed = await post(hook, JSON.stringify(bookingShaped(r, place, booked)));

  await db.from("waitlist")
    .update(failed ? { notify_error: failed } : { notified_at: new Date().toISOString(), notify_error: null })
    .eq("id", r.id);
  if (failed) return { ok: false, error: "send" };
  return { ok: true, sent: true };
}
