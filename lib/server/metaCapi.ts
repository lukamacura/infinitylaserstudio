/**
 * Meta Conversions API - the server copy of a Pixel event, into the Infinity
 * Dataset. Used by /api/meta-capi (events the browser reports) and by
 * /api/paketici (the gift-box purchase, sent the moment the order is saved).
 * Server-only.
 *
 * Env: META_CAPI_ACCESS_TOKEN; META_TEST_EVENT_CODE only while testing in
 * Events Manager → Test events (every event then carries it - remove it after).
 */
import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { PAKETIC_DATA_KEYS } from "@/lib/metaPaketic";

export const META_PIXEL_ID = "924353527086297";
const API_VERSION = "v21.0";

export type CapiEvent = Record<string, unknown>;

/** Meta answered (`ok` = 2xx), or the request itself failed (`error`). */
export type CapiResult =
  | { ok: true; json: unknown }
  | { ok: false; json: unknown }
  | { ok: false; error: unknown };

/** Sends one event. Never throws. */
export async function sendCapiEvent(event: CapiEvent, opts: { timeoutMs?: number } = {}): Promise<CapiResult> {
  const accessToken = process.env.META_CAPI_ACCESS_TOKEN;
  if (!accessToken) return { ok: false, error: "META_CAPI_ACCESS_TOKEN not set" };
  const testCode = process.env.META_TEST_EVENT_CODE?.trim();
  try {
    const res = await fetch(
      `https://graph.facebook.com/${API_VERSION}/${META_PIXEL_ID}/events?access_token=${accessToken}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: [event], ...(testCode ? { test_event_code: testCode } : {}) }),
        ...(opts.timeoutMs ? { signal: AbortSignal.timeout(opts.timeoutMs) } : {}),
      },
    );
    const json: unknown = await res.json();
    return res.ok ? { ok: true, json } : { ok: false, json };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Meta's answer in one log line - counts and trace id, never the payload. */
export function describeCapiResult(r: CapiResult): string {
  if ("error" in r) return `not sent (${r.error instanceof Error ? r.error.name : String(r.error)})`;
  const j = (r.json ?? {}) as { events_received?: unknown; fbtrace_id?: unknown; error?: { code?: unknown; message?: unknown; fbtrace_id?: unknown } };
  if (r.ok) return `events_received=${String(j.events_received)} fbtrace_id=${String(j.fbtrace_id)}`;
  return `error code=${String(j.error?.code)} "${String(j.error?.message)}" fbtrace_id=${String(j.error?.fbtrace_id)}`;
}

// ── user_data ────────────────────────────────────────────────────────────────

export const sha256 = (v: string) => createHash("sha256").update(v, "utf8").digest("hex");

function getCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? match[1] : null;
}

/** An ad click's id as it comes in the address; anything else is dropped. */
export function cleanFbclid(v: unknown): string | null {
  return typeof v === "string" && /^[A-Za-z0-9_-]{1,500}$/.test(v) ? v : null;
}

/**
 * Who sent the request, unhashed as Meta wants it: IP, user agent, and the
 * Pixel's _fbp / _fbc cookies - fbc built from the ad click's id when the
 * Pixel has not set its cookie yet.
 */
export function capiClientData(req: NextRequest, fbclid: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip");
  const ua = req.headers.get("user-agent");
  const cookies = req.headers.get("cookie");
  const fbp = getCookie(cookies, "_fbp");
  const fbc = getCookie(cookies, "_fbc") || (fbclid ? `fb.1.${Date.now()}.${fbclid}` : null);
  if (ip) out.client_ip_address = ip;
  if (ua) out.client_user_agent = ua;
  if (fbp) out.fbp = fbp;
  if (fbc) out.fbc = fbc;
  return out;
}

/**
 * A phone as Meta matches it: digits with the country code.
 * "064 123 4567" → "381641234567"; "00381…" → "381…"; "+381 064…" → "38164…".
 */
export function normalizePhone(phone: string): string {
  let d = phone.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0")) d = "381" + d.slice(1);
  if (d.startsWith("3810")) d = "381" + d.slice(4);
  return d.length >= 8 ? d : "";
}

/** Lowercase letters (č, ć, š, ž, đ stay), no punctuation, single spaces. */
function cleanWords(s: string): string {
  return s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\s]/gu, "").replace(/\s+/g, " ").trim();
}

/** First word → fn, the rest → ln. */
export function splitName(full: string): { fn: string; ln: string } {
  const words = cleanWords(full).split(" ").filter(Boolean);
  return { fn: words[0] ?? "", ln: words.slice(1).join(" ") };
}

/** "Novi Sad" → "novisad". */
export const normalizeCity = (city: string) => cleanWords(city).replace(/\s/g, "");

/** The buyer, hashed (SHA-256, hex) - empty values are left out. */
export function hashedBuyer(b: { email: string; phone: string; name: string; city?: string }): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const put = (k: string, v: string) => { if (v) out[k] = [sha256(v)]; };
  const phone = normalizePhone(b.phone);
  const { fn, ln } = splitName(b.name);
  put("em", b.email.trim().toLowerCase());
  put("ph", phone);
  put("fn", fn);
  put("ln", ln);
  put("ct", b.city ? normalizeCity(b.city) : "");
  put("country", "rs");
  put("external_id", phone);
  return out;
}

// ── custom_data ──────────────────────────────────────────────────────────────

const shortText = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 100 ? v : undefined);

/** A Paketic event's custom_data from the browser: only the known fields, each checked. */
export function pickPaketicData(raw: unknown): Record<string, unknown> {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const key of PAKETIC_DATA_KEYS) {
    const v = src[key];
    let ok: unknown;
    if (key === "value") ok = typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
    else if (key === "num_items") ok = typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 100 ? v : undefined;
    else if (key === "currency") ok = typeof v === "string" && /^[A-Z]{3}$/.test(v) ? v : undefined;
    else if (key === "content_ids") {
      const ids = Array.isArray(v) ? v.map(shortText).filter((x): x is string => !!x).slice(0, 10) : [];
      ok = ids.length ? ids : undefined;
    } else ok = shortText(v);
    if (ok !== undefined) out[key] = ok;
  }
  return out;
}

/** Where a Paketic event happened: a /paketici address of this site, never a gift's own page. */
export function paketiciSourceUrl(raw: string | null | undefined): string {
  const fallback = "https://www.infinitylaserstudio.com/paketici";
  if (!raw) return fallback;
  try {
    const u = new URL(raw);
    const ours = u.hostname === "infinitylaserstudio.com" || u.hostname.endsWith(".infinitylaserstudio.com");
    return ours && /^\/paketici(\/|$)/.test(u.pathname) ? u.toString() : fallback;
  } catch {
    return fallback;
  }
}
