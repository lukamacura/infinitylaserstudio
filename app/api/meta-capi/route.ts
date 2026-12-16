import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { PAKETIC_BROWSER_CAPI_EVENTS, type PaketicEvent } from "@/lib/metaPaketic";
import {
  capiClientData, cleanFbclid, paketiciSourceUrl, pickPaketicData, sendCapiEvent, type CapiEvent,
} from "@/lib/server/metaCapi";

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function hashEmail(email: string): string {
  return sha256(email.trim().toLowerCase());
}

function hashPhone(phone: string): string {
  // Strip everything except digits
  const digits = phone.replace(/\D/g, "");
  return sha256(digits);
}

function getCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? match[1] : null;
}

export async function POST(req: NextRequest) {
  const accessToken = process.env.META_CAPI_ACCESS_TOKEN;
  if (!accessToken) {
    return NextResponse.json({ ok: false, error: "Missing access token" }, { status: 500 });
  }

  const body = await req.json() as {
    event_name: string;
    event_id: string;
    event_source_url: string;
    email?: string;
    phone?: string;
    value?: number;
    currency?: string;
    fbclid?: string;
    /** Paketic events only (lib/metaPaketic.ts). */
    custom_data?: unknown;
  };

  const { event_name, event_id, event_source_url, email, phone, value, currency, fbclid } = body;

  if (!event_name || !event_id) {
    return NextResponse.json({ ok: false, error: "Missing required fields" }, { status: 400 });
  }

  // Gift boxes (/paketici): only the known Paketic names, only their own
  // fields, and the visitor's data from this request - never from the body.
  if (/^paketic/i.test(event_name)) {
    if (!PAKETIC_BROWSER_CAPI_EVENTS.includes(event_name as PaketicEvent) || typeof event_id !== "string" || event_id.length > 100) {
      return NextResponse.json({ ok: false, error: "Unknown event" }, { status: 400 });
    }
    return send({
      event_name,
      event_time: Math.floor(Date.now() / 1000),
      action_source: "website",
      event_source_url: paketiciSourceUrl(event_source_url),
      event_id,
      user_data: capiClientData(req, cleanFbclid(fbclid)),
      custom_data: pickPaketicData(body.custom_data),
    });
  }

  // Read client info from incoming request headers
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("x-real-ip") ??
    null;
  const userAgent = req.headers.get("user-agent");
  const cookieHeader = req.headers.get("cookie");
  const fbp = getCookie(cookieHeader, "_fbp");

  // Prefer the _fbc cookie (set by the Pixel); fall back to constructing it
  // from the raw fbclid the client extracted from the URL.
  let fbc = getCookie(cookieHeader, "_fbc");
  if (!fbc && fbclid) {
    fbc = `fb.1.${Date.now()}.${fbclid}`;
  }

  // Build user_data — only include fields we actually have
  const userData: Record<string, string | string[]> = {};
  if (email) userData.em = [hashEmail(email)];
  if (phone) userData.ph = [hashPhone(phone)];
  if (ip) userData.client_ip_address = ip;
  if (userAgent) userData.client_user_agent = userAgent;
  if (fbc) userData.fbc = fbc;
  if (fbp) userData.fbp = fbp;

  const eventPayload = {
    event_name,
    event_time: Math.floor(Date.now() / 1000),
    action_source: "website",
    event_source_url: event_source_url ?? "https://www.infinitylaserstudio.com",
    event_id,
    user_data: userData,
    ...(value != null && currency
      ? { custom_data: { value: value.toFixed(2), currency } }
      : {}),
  };

  return send(eventPayload);
}

/** One event to Meta (lib/server/metaCapi.ts), answered the way this route always has. */
async function send(eventPayload: CapiEvent) {
  const r = await sendCapiEvent(eventPayload);
  if (r.ok) return NextResponse.json({ ok: true, result: r.json });
  if ("json" in r) {
    console.error("[meta-capi] Meta API error:", r.json);
    return NextResponse.json({ ok: false, error: r.json }, { status: 500 });
  }
  console.error("[meta-capi] fetch failed:", r.error);
  return NextResponse.json({ ok: false, error: String(r.error) }, { status: 500 });
}
