import { NextRequest, NextResponse, after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  CARD_PAYMENTS_ON, FROM_NAME_MAX, describeGift, displayName, firstWord, normalizeGiftCode, quoteGift,
  voucherImageName,
  type Delivery, type GiftMode, type GiftVersion, type Occasion, type Payment,
} from "@/lib/paketici";
import { loadGiftCatalog, loadGiftStock } from "@/lib/server/paketici";
import { sendClientEmail } from "@/lib/email/send";
import { giftEmailHtml, giftEmailSubject, giftEmailText, type GiftOrderEmail } from "@/lib/email/paketiciEmail";
import { giftCardPng } from "@/lib/server/giftCard";
import { notifyGiftOrder } from "@/lib/server/giftNotify";
import { cleanAttribution } from "@/lib/attribution";
import { PAKETIC_PARAMS, paketicPurchaseData, paketicPurchaseEventId } from "@/lib/metaPaketic";
import {
  capiClientData, cleanFbclid, describeCapiResult, hashedBuyer, paketiciSourceUrl, sendCapiEvent,
} from "@/lib/server/metaCapi";

/**
 * Gift-box orders from /paketici.
 *   GET  → how many boxes are left.
 *   POST → saves one order. The price is recomputed here from today's Novi Sad
 *          prices; if it differs from what the buyer saw, nothing is saved and
 *          the new total is returned. The 50-box limit is enforced in the
 *          database (sql/paketici.sql, create_gift_order).
 *
 * Server-only env vars: SUPABASE_SERVICE_ROLE_KEY (to save), RESEND_API_KEY +
 * RESEND_FROM (the emails), BOOKING_NOTIFY_EMAIL (the studio's own email with
 * the whole order), N8N_WEBHOOK_URL (the bookings' n8n webhook - posts the
 * order to the Telegram group, lib/server/giftNotify.ts). META_CAPI_ACCESS_TOKEN: the PaketicPurchase server event
 * (lib/server/metaCapi.ts, docs/meta_events.md).
 */

export async function GET() {
  const stock = await loadGiftStock();
  return NextResponse.json(stock ?? { total: null, remaining: null }, {
    headers: { "Cache-Control": "no-store" },
  });
}

const VERSIONS: GiftVersion[] = ["zenska", "muska"];
const MODES: GiftMode[] = ["iznos", "regije", "paket"];
const DELIVERIES: Delivery[] = ["novi_sad", "posta", "studio"];
const PAYMENTS: Payment[] = ["pouzece", "kartica"];

function oneOf<T extends string>(v: unknown, list: T[]): T | null {
  return typeof v === "string" && (list as string[]).includes(v) ? (v as T) : null;
}

/** Trimmed text, "" when missing; null when too long. */
function text(v: unknown, max: number): string | null {
  if (v == null) return "";
  if (typeof v !== "string") return null;
  const t = v.trim().replace(/\r\n/g, "\n");
  return t.length > max ? null : t;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^[+0-9 ()/.-]{6,30}$/;


function bad(field: string) {
  return NextResponse.json({ ok: false, error: "invalid", field }, { status: 400 });
}

export async function POST(req: NextRequest) {
  let b: Record<string, unknown>;
  try {
    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
    b = body as Record<string, unknown>;
  } catch {
    return bad("body");
  }

  // Bots fill every field; people never see this one.
  if (typeof b.website === "string" && b.website.trim() !== "") return bad("body");

  const version = oneOf(b.version, VERSIONS);
  const mode = oneOf(b.mode, MODES);
  const delivery = oneOf(b.delivery, DELIVERIES);
  // The box has no sticker any more (user, 2026-12-16) - only the dedication.
  // The column stays required in gift_orders, so every order says "bez".
  const occasion: Occasion = "bez";
  const payment = oneOf(b.payment, PAYMENTS);
  if (!version) return bad("version");
  if (!mode) return bad("mode");
  if (!delivery) return bad("delivery");
  if (!payment || (payment === "kartica" && !CARD_PAYMENTS_ON)) return bad("payment");

  const name = text(b.name, 120);
  const phone = text(b.phone, 30);
  const email = text(b.email, 200);
  const address = text(b.address, 200);
  const city = text(b.city, 100);
  const postal = text(b.postal_code, 12);
  const note = text(b.delivery_note, 300);
  const dedication = text(b.dedication, 300);
  // Who it is from, as the recipient reads it - the buyer's first name when left empty.
  const fromName = text(b.from_name, FROM_NAME_MAX);
  const fromFemale = b.from_female === true;

  if (!name || name.length < 2) return bad("name");
  if (!phone || !PHONE_RE.test(phone) || phone.replace(/\D/g, "").length < 6) return bad("phone");
  // Required: the QR code and the order reach the buyer only by email.
  if (!email || !EMAIL_RE.test(email)) return bad("email");
  if (address === null || city === null || postal === null || note === null || dedication === null || fromName === null) return bad("body");
  const signedBy = displayName(fromName || firstWord(name));
  if (delivery !== "studio" && address.length < 3) return bad("address");
  if (delivery === "posta" && (city.length < 2 || postal.length < 4)) return bad(city.length < 2 ? "city" : "postal_code");

  // ── Price, from the database ───────────────────────────────────────────────
  const catalog = await loadGiftCatalog();
  if (!catalog) return NextResponse.json({ ok: false, error: "prices" }, { status: 502 });

  const regionIds = Array.isArray(b.region_ids)
    ? b.region_ids.filter((x): x is string => typeof x === "string").slice(0, 20)
    : [];
  const quote = quoteGift(
    { version, mode, amount: Number(b.amount), regionIds, sessions: Number(b.sessions) },
    catalog[version],
  );
  if (!quote.ok) return bad(quote.reason);
  if (Number(b.expected_total) !== quote.total) {
    return NextResponse.json({ ok: false, error: "price", total: quote.total }, { status: 409 });
  }

  // ── Save ───────────────────────────────────────────────────────────────────
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error("[paketici] SUPABASE_SERVICE_ROLE_KEY not set - order NOT saved");
    return NextResponse.json({ ok: false, error: "config" }, { status: 500 });
  }
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const summary = describeGift(mode, quote);
  const pickup = delivery === "studio";
  const { data, error } = await db.rpc("create_gift_order", {
    p: {
      version, mode, summary,
      sessions: quote.sessions,
      regions: quote.regions,
      // What a booking with the box must hold (sql/paketici_redeem.sql).
      region_ids: quote.regionIds,
      bonus: quote.bonus?.label ?? null,
      bonus_ids: quote.bonus?.ids ?? [],
      bonus_value: quote.bonus?.value ?? null,
      total: quote.total,
      occasion, dedication, delivery, payment,
      from_name: signedBy,
      from_female: fromFemale,
      customer_name: name,
      customer_phone: phone,
      customer_email: email,
      address: pickup ? "" : address,
      city: delivery === "posta" ? city : delivery === "novi_sad" ? "Novi Sad" : "",
      postal_code: delivery === "posta" ? postal : "",
      delivery_note: pickup ? "" : note,
    },
  });
  if (error) {
    if (/sold_out/.test(error.message)) {
      return NextResponse.json({ ok: false, error: "sold_out" }, { status: 409 });
    }
    console.error("[paketici] order NOT saved:", error.message);
    return NextResponse.json({ ok: false, error: "save" }, { status: 500 });
  }
  const saved = Array.isArray(data) ? data[0] : null;
  const orderNo = Number(saved?.order_no);
  const remaining = Number(saved?.remaining);
  // The box's QR code (/poklon/<code>); null if the database is older than the code column.
  const code = typeof saved?.code === "string" ? normalizeGiftCode(saved.code) : null;

  // ── Tell the buyer and the studio ──────────────────────────────────────────
  // After the answer, so "Hvala" shows at once: drawing the gift card and
  // sending take a second or two, and the order is already saved - a failed
  // email must not hold up the order or look like it failed.
  after(async () => {
    // Where the buyer first came from (lib/attribution.ts). Without the column
    // (sql/attribution.sql not run yet) it is only logged.
    const attribution = cleanAttribution(b.attribution);
    if (attribution && code) {
      try {
        const { error: attributionError } = await db.from("gift_orders").update({ attribution }).eq("code", code);
        if (attributionError) console.error(`[paketici] attribution not saved for order ${orderNo}:`, attributionError.message);
      } catch (err) {
        console.error(`[paketici] attribution not saved for order ${orderNo}:`, err);
      }
    }

    // The gift ticket goes into the email itself, so its QR shows without
    // loading anything from the site. If it can't be drawn, the email still goes
    // out - with the QR from the site instead.
    const CARD_CID = "infinity-paketic";
    let card: Buffer | null = null;
    if (code) {
      try {
        card = await giftCardPng({ code });
      } catch (err) {
        console.error(`[paketici] gift card not drawn for order ${orderNo}:`, err);
      }
    }

    const mail: GiftOrderEmail = {
      orderNo, code, version, summary,
      fromName: signedBy, fromFemale,
      cardCid: card ? CARD_CID : null,
      bonus: quote.bonus?.label ?? null,
      bonusRepeat: quote.bonus?.repeat ?? false,
      total: quote.total,
      occasion, dedication, delivery, payment,
      name, phone,
      email,
      address: pickup ? null : address,
      city: delivery === "posta" ? city : null,
      postalCode: delivery === "posta" ? postal : null,
      deliveryNote: pickup ? null : note || null,
    };
    // The ticket shown inside the email (cid), and for the buyer once more as a file to save.
    const inline = (png: Buffer) => ({ filename: "paketic.png", content: png, contentType: "image/png", contentId: CARD_CID });
    // Keyed by the box's code, not its number: numbers start again at 1 after
    // test orders are deleted, and Resend keeps a key for 24 hours.
    const key = `paketic-${code ?? orderNo}`;
    const tasks: Promise<unknown>[] = [
      sendClientEmail({
        to: email,
        subject: giftEmailSubject(mail, true),
        html: giftEmailHtml(mail, true),
        text: giftEmailText(mail, true),
        idempotencyKey: key,
        tag: "[paketici]",
        copyStudio: false,
        attachments: card && code
          ? [inline(card), { filename: voucherImageName(code), content: card, contentType: "image/png" }]
          : undefined,
      }),
    ];
    // The studio gets its own email: the whole order, to pack and deliver from.
    const studio = process.env.BOOKING_NOTIFY_EMAIL;
    if (studio) {
      tasks.push(sendClientEmail({
        to: studio,
        subject: giftEmailSubject(mail, false),
        html: giftEmailHtml(mail, false),
        text: giftEmailText(mail, false),
        idempotencyKey: `${key}-studio`,
        tag: "[paketici]",
        copyStudio: false,
        attachments: card ? [inline(card)] : undefined,
      }));
    } else {
      console.error(`[paketici] BOOKING_NOTIFY_EMAIL not set - the studio is not told about order ${orderNo}`);
    }
    // The studio's Telegram group, through the bookings' n8n workflow.
    tasks.push(notifyGiftOrder(mail));
    await Promise.allSettled(tasks);
  });

  // ── Tell Meta ──────────────────────────────────────────────────────────────
  // The purchase's server copy, under the browser's id (GiftFlow), so it counts
  // once - and still arrives when he closes the phone right after PORUČI.
  // After the answer: Meta must never slow down or fail an order.
  if (Number.isFinite(orderNo)) {
    const event = {
      event_name: "PaketicPurchase",
      event_time: Math.floor(Date.now() / 1000),
      event_source_url: paketiciSourceUrl(req.headers.get("referer")),
      action_source: "website",
      event_id: paketicPurchaseEventId(orderNo),
      user_data: {
        ...hashedBuyer({
          email, phone, name,
          // The buyer's city as far as we know: where it goes by post; delivery and pickup are in Novi Sad.
          city: delivery === "posta" ? city : "Novi Sad",
        }),
        ...capiClientData(req, cleanFbclid(b.fbclid)),
      },
      custom_data: {
        ...PAKETIC_PARAMS,
        ...paketicPurchaseData({ orderNo, total: quote.total, version, mode, delivery, payment }),
      },
    };
    after(async () => {
      const r = await sendCapiEvent(event, { timeoutMs: 8000 });
      const line = `[paketici] Meta PaketicPurchase for order ${orderNo}: ${describeCapiResult(r)}`;
      if (r.ok) console.log(line);
      else console.error(line);
    });
  }

  return NextResponse.json({ ok: true, order_no: orderNo, remaining, total: quote.total, code });
}
