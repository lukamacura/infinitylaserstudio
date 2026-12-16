/**
 * Tells the studio's Telegram group about a new gift-box order - through the
 * bookings' n8n workflow (N8N_WEBHOOK_URL, bookingConfirm.ts), the way the
 * waitlist does (waitlistNotify.ts), so n8n needs no change. The payload has
 * the booking's fields, filled so the booking message reads as a box order
 * ("PAKETIĆ - nije zakazan termin"), plus `type: "paketic"`, the order's
 * number and the whole message as `text`, for n8n to tell them apart if it
 * ever wants to. Server-only.
 *
 * Server-only env vars:
 *   N8N_PAKETICI_WEBHOOK_URL (optional) - a webhook of its own; else N8N_WEBHOOK_URL
 *   N8N_WEBHOOK_SECRET (optional)       - sent as X-Booking-Secret, as with bookings
 */
import { getLocation } from "@/lib/locations";
import { DELIVERY_LABEL, GIFT_LOCATION, PAYMENT_LABEL, formatRsd } from "@/lib/paketici";
import { SITE_URL } from "@/lib/seo";
import type { GiftOrderEmail } from "@/lib/email/paketiciEmail";

const ATTEMPTS = 3;

/** Telegram HTML: only these three must be escaped. */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** "2026-12-16" in Belgrade. */
function belgradeToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

function giftShaped(d: GiftOrderEmail) {
  const who = d.version === "zenska" ? "za nju" : "za njega";
  const what = d.bonus ? `${d.summary} + ${d.bonus.toLowerCase()} gratis` : d.summary;
  const place = [d.address, d.postalCode, d.city].filter(Boolean).join(", ");
  const where = place ? `${DELIVERY_LABEL[d.delivery]}: ${place}` : DELIVERY_LABEL[d.delivery];
  const pay = `${PAYMENT_LABEL[d.payment]} · čeka uplatu`;
  const admin = `${SITE_URL}/admin/paketici`;

  const text = [
    `🎁 <b>Paketić br. ${d.orderNo}</b> · ${who}`,
    "",
    `👤 <b>${esc(d.name)}</b>`,
    `📞 ${esc(d.phone)}`,
    d.email ? `✉️ ${esc(d.email)}` : null,
    "",
    `🎀 ${esc(what)}`,
    `🚚 ${esc(where)}`,
    d.deliveryNote ? `📝 ${esc(d.deliveryNote)}` : null,
    `💳 ${esc(pay)}`,
    `💰 <b>${formatRsd(d.total)}</b>`,
    "",
    admin,
  ].filter((l) => l !== null).join("\n");

  return {
    type: "paketic",
    order_no: d.orderNo,
    booking_ref:    `PAKETIC-${d.orderNo}`,
    location:       GIFT_LOCATION,
    location_name:  getLocation(GIFT_LOCATION).name,
    customer_name:  `🎁 PAKETIĆ br. ${d.orderNo} · ${d.name} (${who})`,
    customer_phone: d.phone,
    customer_email: d.email ?? "",
    customer_note:  [where, d.deliveryNote, admin].filter(Boolean).join(" · "),
    date:           belgradeToday(),
    date_label:     `🎁 PAKETIĆ (nije zakazan termin) · br. ${d.orderNo}`,
    start_time:     "Porudžbina paketića",
    end_time:       "",
    duration:       0,
    services:       [{ name: `Paketić: ${what}`, price: d.total }],
    list_price:     d.total,
    final_price:    d.total,
    discount:       "none",
    discount_label: `🎁 Paketić · ${pay}`,
    promo_code:     "",
    text,
  };
}

/**
 * Posts the order to the group. A blip at n8n is retried; a timeout is not (it
 * may have posted already). Never throws - the order is saved either way.
 */
export async function notifyGiftOrder(d: GiftOrderEmail): Promise<void> {
  const hook = process.env.N8N_PAKETICI_WEBHOOK_URL || process.env.N8N_WEBHOOK_URL;
  if (!hook) {
    console.error(`[paketici] N8N_WEBHOOK_URL not set - Telegram NOT notified about order ${d.orderNo}`);
    return;
  }
  const body = JSON.stringify(giftShaped(d));
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await fetch(hook, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Booking-Secret": process.env.N8N_WEBHOOK_SECRET ?? "" },
        body,
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) return;
      console.error(`[paketici] n8n responded with status ${res.status} for order ${d.orderNo} (attempt ${attempt}/${ATTEMPTS})`);
      if (res.status < 500 && res.status !== 429) break;
    } catch (err) {
      console.error(`[paketici] failed to reach n8n for order ${d.orderNo} (attempt ${attempt}/${ATTEMPTS}):`, err);
      if (err instanceof Error && err.name === "TimeoutError") return;
    }
    if (attempt < ATTEMPTS) await new Promise((r) => setTimeout(r, 1000 * attempt));
  }
  console.error(`[paketici] Telegram NOT notified about order ${d.orderNo}`);
}
