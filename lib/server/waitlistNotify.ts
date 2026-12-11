/**
 * The emails the waitlist owes (sql/waitlist.sql). Server-only.
 *   booked  - the database booked the term; this sends the same email (and
 *             admin-group post) as a booking from the site, through
 *             confirmBooking - saying the term freed up, and which term it
 *             replaced when it was a move.
 *   expired - every day they waited for passed without a term: a short
 *             "no term freed up" with the way back (lib/email/waitlistEmail.ts).
 *
 * Safe to run any number of times, by anyone: it only ever sends an email that
 * is owed - a booked one at the reservation's own address, an expired one at
 * the address written in. Each row is taken by one run at a time
 * (waitlist_claim_notifications) and tried at most 5 times.
 *
 * Server-only env vars: as lib/server/bookingConfirm.ts (SUPABASE_SERVICE_ROLE_KEY, RESEND_*).
 */
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { isLocationId } from "@/lib/locations";
import { confirmBooking, isPrice, readServices } from "@/lib/server/bookingConfirm";
import { sendClientEmail } from "@/lib/email/send";
import { waitlistExpiredHtml, waitlistExpiredSubject, waitlistExpiredText } from "@/lib/email/waitlistEmail";

export type WaitlistNotifyResult = { ok: true; sent: number; failed: number } | { ok: false };

type Claimed = Database["public"]["Functions"]["waitlist_claim_notifications"]["Returns"][number];

/** The confirmation for a term the waitlist booked. */
async function sendBooked(row: Claimed): Promise<{ done: true; error: string | null } | { done: false; error: string }> {
  // Cancelled (or deleted) before the email went: nothing to confirm.
  if (!row.reservation_id || row.res_status !== "confirmed" || !row.res_date || !row.res_start) {
    return { done: true, error: "Termin otkazan pre slanja emaila." };
  }
  if (!row.customer_email?.trim()) return { done: true, error: "Nema email adrese." };

  const result = await confirmBooking({
    customerEmail:    row.customer_email,
    date:             row.res_date,
    startTime:        row.res_start.slice(0, 5),
    bookingRef:       row.reservation_id.slice(-8),
    services:         readServices(row.services),
    totalPrice:       isPrice(row.list_price) ? row.list_price : null,
    withConsultation: !row.booked_returning,
    fromWaitlist:     true,
    replaced:         row.replaced_date && row.replaced_time
      ? { date: row.replaced_date, startTime: row.replaced_time.slice(0, 5) }
      : null,
  });
  if (result.ok) return { done: true, error: null };
  if (result.error === "not_found") return { done: true, error: "Termin otkazan pre slanja emaila." };
  return { done: false, error: `Email nije poslat (${result.error}).` };
}

/** "No term freed up" - every day they waited for has passed. */
async function sendExpired(row: Claimed): Promise<{ done: true; error: string | null } | { done: false; error: string }> {
  const to = row.customer_email?.trim();
  if (!to) return { done: true, error: "Nema email adrese." };
  if (!isLocationId(row.location)) return { done: true, error: "Nepoznat studio." };
  const data = {
    customerName: row.customer_name,
    location:     row.location,
    dates:        row.dates,
    fromMin:      row.from_min,
    toMin:        row.to_min,
  };
  const ok = await sendClientEmail({
    to,
    subject: waitlistExpiredSubject(),
    html: waitlistExpiredHtml(data),
    text: waitlistExpiredText(data),
    idempotencyKey: `waitlist-expired-${row.id}`,
    tag: "[waitlist-notify]",
    // Nothing for the studio to act on.
    copyStudio: false,
  });
  return ok ? { done: true, error: null } : { done: false, error: "Email nije poslat (send)." };
}

export async function sendWaitlistEmails(): Promise<WaitlistNotifyResult> {
  const url        = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error("[waitlist-notify] SUPABASE_SERVICE_ROLE_KEY not set - nothing sent");
    return { ok: false };
  }
  const db = createClient<Database>(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: rows, error } = await db.rpc("waitlist_claim_notifications", { p_limit: 10 });
  if (error || !rows) {
    console.error("[waitlist-notify] claim failed:", error);
    return { ok: false };
  }

  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    const outcome = row.kind === "expired" ? await sendExpired(row) : await sendBooked(row);
    // Done: never again. Not done: the claim already counted this try; the
    // tick asks again in a few minutes, up to 5 tries in all. The admin sees
    // why meanwhile.
    const patch = outcome.done
      ? { notified_at: new Date().toISOString(), notify_error: outcome.error }
      : { notify_error: outcome.error };
    if (outcome.done && outcome.error === null) sent++;
    if (!outcome.done) failed++;
    const { error: e } = await db.from("waitlist").update(patch).eq("id", row.id);
    if (e) console.error("[waitlist-notify] could not mark", row.id, e);
  }
  return { ok: true, sent, failed };
}
