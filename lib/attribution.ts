/**
 * Where a visitor first came from (docs/utm.md). GA4 shows totals; this says
 * where one particular booking or gift box order came from.
 *
 * - The browser keeps it 30 days in a first-party cookie (ils_attrib), written
 *   on the first visit and never overwritten (first touch) - FirstTouch.tsx.
 * - The booking form sends it with /api/booking-confirm, the gift box order with
 *   /api/paketici. They save it once: reservations.attribution /
 *   gift_orders.attribution (sql/attribution.sql).
 * - The admin shows it in a term's details, on the box's card and in the CSV on /fnl.
 *
 * Safari keeps a cookie written by a script for at most 7 days - an older first
 * visit simply counts as a new one there.
 */

export const ATTRIBUTION_COOKIE = "ils_attrib";
const MAX_AGE_S = 60 * 60 * 24 * 30;

/** Taken from the landing address as they are. */
export const ATTRIBUTION_PARAMS = [
  "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid", "gclid",
] as const;

/** referrer: another site's address (no query) · landing: first path segment · at: ISO time of the first visit. */
const KEYS = [...ATTRIBUTION_PARAMS, "referrer", "landing", "at"] as const;
type Key = (typeof KEYS)[number];

export type Attribution = Partial<Record<Key, string>>;

const MAX_LEN = 300;

/** Only the known keys, as short strings - anything else (from the browser) is dropped. */
export function cleanAttribution(raw: unknown): Attribution | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Attribution = {};
  for (const k of KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim().slice(0, MAX_LEN);
  }
  return Object.keys(out).length > 0 ? out : null;
}

// ── Browser ─────────────────────────────────────────────────────────────────

function cookieValue(): string | null {
  const m = document.cookie.match(/(?:^|;\s*)ils_attrib=([^;]*)/);
  return m ? m[1] : null;
}

/** Notes this visit, unless an earlier one is already noted. Never throws. */
export function rememberAttribution() {
  try {
    if (cookieValue() !== null) return;
    const params = new URLSearchParams(window.location.search);
    const a: Record<string, string> = {};
    for (const k of ATTRIBUTION_PARAMS) {
      const v = params.get(k);
      if (v) a[k] = v;
    }
    if (document.referrer) {
      const ref = new URL(document.referrer);
      // Our own pages are no source. The query is left out - it may hold anything.
      if (!ref.hostname.endsWith("infinitylaserstudio.com") && ref.host !== window.location.host) {
        a.referrer = ref.origin + ref.pathname;
      }
    }
    // Only the first segment: /poklon/<code> and /k/<code> are keys to a gift box.
    a.landing = `/${window.location.pathname.split("/")[1] ?? ""}`;
    a.at = new Date().toISOString();

    const host = window.location.hostname;
    const domain = host.endsWith("infinitylaserstudio.com") ? "; domain=.infinitylaserstudio.com" : "";
    const secure = window.location.protocol === "https:" ? "; secure" : "";
    const value = encodeURIComponent(JSON.stringify(cleanAttribution(a)));
    document.cookie = `${ATTRIBUTION_COOKIE}=${value}; max-age=${MAX_AGE_S}; path=/; samesite=lax${domain}${secure}`;
  } catch { /* cookies blocked - simply not recorded */ }
}

/** The noted first visit, or null. */
export function readAttribution(): Attribution | null {
  try {
    const raw = cookieValue();
    return raw ? cleanAttribution(JSON.parse(decodeURIComponent(raw))) : null;
  } catch {
    return null;
  }
}

// ── Admin ───────────────────────────────────────────────────────────────────

const SOURCE_NAMES: Record<string, string> = {
  instagram: "Instagram", ig: "Instagram", tiktok: "TikTok", youtube: "YouTube",
  facebook: "Facebook", fb: "Facebook", meta: "Meta", viber: "Viber",
  infinity_app: "Infinity aplikacija", google: "Google",
};

const MEDIUM_NAMES: Record<string, string> = {
  social: "organski", paid_social: "oglas", cpc: "oglas", paid: "oglas", push: "push", email: "mejl",
};

/** One line for the admin: "Instagram · organski · bio", "Google Ads (klik)", "Direktno"… */
export function describeAttribution(a: Attribution | null | undefined): { source: string; detail: string } | null {
  if (!a) return null;
  const first = a.at ? new Date(a.at) : null;
  const when = first && !Number.isNaN(first.getTime())
    ? `prvi dolazak ${first.getDate()}.${first.getMonth() + 1}.`
    : "";
  const landing = a.landing && a.landing !== "/" ? `na ${a.landing}` : "";
  const detail = [when, landing].filter(Boolean).join(" ");

  if (a.utm_source) {
    const src = a.utm_source.toLowerCase();
    const medium = a.utm_medium ? MEDIUM_NAMES[a.utm_medium.toLowerCase()] ?? a.utm_medium : "";
    const campaign = a.utm_campaign && a.utm_campaign !== "organic" ? a.utm_campaign : "";
    return {
      source: [SOURCE_NAMES[src] ?? a.utm_source, medium, campaign, a.utm_content].filter(Boolean).join(" · "),
      detail,
    };
  }
  if (a.gclid) return { source: "Google Ads (klik)", detail };
  if (a.fbclid) return { source: "Facebook / Instagram link (bez UTM)", detail };
  if (a.referrer) {
    let host = a.referrer;
    try { host = new URL(a.referrer).hostname.replace(/^www\./, ""); } catch { /* keep as is */ }
    return { source: host, detail };
  }
  return { source: "Direktno (bez izvora)", detail };
}
