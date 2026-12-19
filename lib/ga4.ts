// ── Google Analytics 4 ────────────────────────────────────────────────────────
// The tag is set up in app/layout.tsx together with the Google Ads one (one
// gtag.js, deferred like the Meta Pixel). On only in production.
// Web stream "Sajt" (https://www.infinitylaserstudio.com) - not the app's
// Firebase property infinity-c465d. Its own tag - not joined to the Google Ads tag
// GT-NGBP7VTG, so the Ads config never sends a second page view to GA4.
// NEXT_PUBLIC_GA4_ID in Vercel overrides the id (e.g. a test property).
//
// Events (GA4 Admin → Events → mark both as key events), docs/utm.md:
//   purchase          - a booked term, the same moment as Meta's Purchase
//   paketic_purchase  - a gift box order (never "purchase": that is a term)

/** Not a secret: it is in every page's source, like the Google Ads id. */
const MEASUREMENT_ID = "G-09SFHXD13L";

const RAW_ID = process.env.NEXT_PUBLIC_GA4_ID?.trim() || MEASUREMENT_ID;

/** Goes into an inline script, so only a well-formed id is taken. */
export const GA4_ID =
  process.env.NODE_ENV === "production" && /^G-[A-Z0-9]{4,20}$/.test(RAW_ID) ? RAW_ID : undefined;

/** Pages GA4 never sees: the admin (lib/adminRoutes.ts) and the gift box keys (/poklon/<code>, /k/<code>). */
export const GA4_SKIP_PATHS = "^/(admin|kartoni|upiti|cekanje|finances|fnl|zajednica|poklon|k)(/|$)";

type Gtag = (...args: unknown[]) => void;

/** Fire-and-forget; tracking must never break a booking or an order. */
export function trackGa4(event: string, params: Record<string, unknown>) {
  if (!GA4_ID) return;
  try {
    const gtag = (window as Window & { gtag?: Gtag }).gtag;
    gtag?.("event", event, { ...params, send_to: GA4_ID });
  } catch { /* ignore */ }
}
