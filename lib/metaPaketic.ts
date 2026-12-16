// ── Meta events for the gift boxes (/paketici) ───────────────────────────────
// The boxes send only their own custom events, all named "Paketic…", so they
// never mix with the booking's standard events (ViewContent, AddToCart,
// InitiateCheckout, Purchase - Purchase means a booked term, nothing else).
// Every event goes from the browser (Pixel) and from the server (Conversions
// API) under the same name and the same id, and Meta counts it once.
// docs/meta_events.md has the list.

import { isAdminPath } from "./adminRoutes";
import type { Delivery, GiftMode, GiftVersion, Payment } from "./paketici";

export const PAKETIC_EVENTS = [
  "PaketicView",
  "PaketicVslPlay",
  "PaketicVsl50",
  "PaketicStart",
  "PaketicCheckout",
  "PaketicPurchase",
] as const;
export type PaketicEvent = (typeof PAKETIC_EVENTS)[number];

/**
 * The ones /api/meta-capi passes on for the browser. The purchase is not among
 * them: /api/paketici sends it itself the moment the order is saved, so no
 * request from a browser can report one.
 */
export const PAKETIC_BROWSER_CAPI_EVENTS: readonly PaketicEvent[] =
  PAKETIC_EVENTS.filter((e) => e !== "PaketicPurchase");

/** On every Paketic event. */
export const PAKETIC_PARAMS = { content_name: "Infinity paketić", content_category: "paketic" } as const;

/** The only custom_data fields a Paketic event carries to Meta. */
export const PAKETIC_DATA_KEYS = [
  "value", "currency", "content_name", "content_category", "content_ids", "content_type",
  "num_items", "order_id", "gift_version", "gift_mode", "delivery", "payment",
] as const;

/** The purchase's event id - the browser's eventID and the server's event_id. */
export const paketicPurchaseEventId = (orderNo: number) => `paketic-${orderNo}`;

/** What the purchase carries - built once, so the browser and the server send the same. */
export function paketicPurchaseData(o: {
  orderNo: number;
  total: number;
  version: GiftVersion;
  mode: GiftMode;
  delivery: Delivery;
  payment: Payment;
}) {
  return {
    value: o.total,
    currency: "RSD",
    order_id: String(o.orderNo),
    content_ids: [`paketic-${o.version}-${o.mode}`],
    content_type: "product",
    num_items: 1,
    gift_version: o.version,
    gift_mode: o.mode,
    delivery: o.delivery,
    payment: o.payment,
  };
}

// ── Browser ──────────────────────────────────────────────────────────────────

type TrackWindow = Window & {
  fbq?: (...args: unknown[]) => void;
  clarity?: (...args: unknown[]) => void;
};

/** A gift's own pages (/poklon/<code>, /k/<code>): their address is the key to the box. */
const PRIVATE_PATH = /^\/(poklon|k)(\/|$)/;

/**
 * Same as the booking's (components/BookingModal.tsx): crypto.randomUUID is
 * missing on older iOS Safari (<15.4), so a v4 built by hand there.
 */
function safeUUID(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch { /* fall through */ }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Same as the booking's: a tap paints its new step before the Pixel's work. */
function afterPaint(fn: () => void) {
  requestAnimationFrame(() => setTimeout(fn, 0));
}

/** The ad click's id from the address, for the server copy's fbc before the Pixel sets _fbc. */
export function currentFbclid(): string | undefined {
  try {
    return new URLSearchParams(window.location.search).get("fbclid") || undefined;
  } catch {
    return undefined;
  }
}

/**
 * One Paketic event: Pixel (trackCustom) + Clarity + the server copy through
 * /api/meta-capi, under one id. `capi: false` for the purchase - /api/paketici
 * sends its server copy. Never throws: tracking must not break the order.
 */
export function trackPaketic(
  name: PaketicEvent,
  params: Record<string, unknown> = {},
  opts: { eventId?: string; capi?: boolean } = {},
) {
  if (typeof window === "undefined") return;
  const { eventId, capi = true } = opts;
  try {
    afterPaint(() => {
      try {
        const path = window.location.pathname;
        if (isAdminPath(path) || PRIVATE_PATH.test(path)) return;
        const id = eventId ?? safeUUID();
        const data: Record<string, unknown> = { ...PAKETIC_PARAMS };
        for (const [k, v] of Object.entries(params)) if (v !== undefined) data[k] = v;
        const w = window as TrackWindow;
        w.fbq?.("trackCustom", name, data, { eventID: id });
        w.clarity?.("event", name);
        if (!capi) return;
        fetch("/api/meta-capi", {
          method: "POST",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            event_name: name,
            event_id: id,
            event_source_url: window.location.href,
            custom_data: data,
            fbclid: currentFbclid(),
          }),
        }).catch(() => {});
      } catch { /* ignore */ }
    });
  } catch { /* ignore */ }
}
