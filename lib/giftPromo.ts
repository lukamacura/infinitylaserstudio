// ── Booking with a gift box's voucher (/poklon/<code>) ─────────────────────────
// A booking made with a box carries it in reservations.promo_code, the way
// packages do (lib/bundles.ts), so every price on the site reads it from there:
//
//   poklon-<code>-<kind>-<covered>-<drawn>        (lower case)
//     kind     t  one of the box's treatments      (regije / paket)
//              i  part of the box's amount         (iznos)
//              b  the box's free treatment - alone, or with t / i: tb, ib
//     covered  RSD the box pays on this visit - the client pays the rest
//     drawn    RSD taken off the amount (0 unless i)
//
// The database checks every booking against what is left of the box
// (sql/paketici_redeem.sql, public_create_booking). No imports: pricing.ts
// reads this, and lib/paketici.ts imports pricing.ts.

export type GiftPromoKind = "t" | "b" | "tb" | "i" | "ib";

export interface ParsedGiftPromo {
  /** The box's code, upper case ("ABCDE7KM9Q"). */
  code: string;
  kind: GiftPromoKind;
  /** One of the box's treatments. */
  session: boolean;
  /** The box's free treatment. */
  bonus: boolean;
  /** Part of the box's amount. */
  amount: boolean;
  /** RSD the box pays on this visit. */
  covered: number;
  /** RSD taken off the box's amount. */
  drawn: number;
}

const GIFT_PROMO_RE = /^poklon-([2-9a-hj-np-z]{10})-(t|b|tb|i|ib)-(\d{1,7})-(\d{1,7})$/i;

export function parseGiftPromo(code: string | null | undefined): ParsedGiftPromo | null {
  if (!code) return null;
  const m = code.trim().match(GIFT_PROMO_RE);
  if (!m) return null;
  const kind = m[2].toLowerCase() as GiftPromoKind;
  return {
    code: m[1].toUpperCase(),
    kind,
    session: kind.includes("t"),
    bonus: kind.includes("b"),
    amount: kind.includes("i"),
    covered: Number(m[3]),
    drawn: Number(m[4]),
  };
}

/** The promo code for one booking; null when the box covers nothing on it. */
export function giftPromoCode(opts: {
  code: string;
  session: boolean;
  bonus: boolean;
  covered: number;
  drawn: number;
}): string | null {
  const drawn = Math.max(0, Math.round(opts.drawn));
  const kind = `${opts.session ? "t" : drawn > 0 ? "i" : ""}${opts.bonus ? "b" : ""}`;
  if (!kind) return null;
  const covered = Math.max(drawn, Math.round(opts.covered));
  return `poklon-${opts.code.toLowerCase()}-${kind}-${covered}-${drawn}`;
}

/** What the booking form knows about a box (gift_voucher_state). */
export interface GiftVoucherState {
  code: string;
  orderNo: number;
  version: "zenska" | "muska";
  mode: "iznos" | "regije" | "paket";
  /** The box's regions as named at the order ("Noge + Intima"). */
  regions: string[];
  regionIds: string[];
  sessions: number | null;
  sessionsLeft: number;
  /** RSD left on an amount box; 0 for the others. */
  balance: number;
  total: number | null;
  /** The free treatment's name ("Nausnice"); null when the box has none. */
  bonus: string | null;
  bonusIds: string[];
  bonusLeft: boolean;
}

export type GiftVoucherLookup =
  | { status: "ok"; voucher: GiftVoucherState }
  | { status: "not_found" | "cancelled" | "inactive" | "error" };

/** gift_voucher_state's answer, read defensively. */
export function readGiftVoucherState(raw: unknown): GiftVoucherLookup {
  if (!raw || typeof raw !== "object") return { status: "error" };
  const r = raw as Record<string, unknown>;
  if (r.status === "not_found" || r.status === "cancelled" || r.status === "inactive") return { status: r.status };
  if (r.status !== "ok" || typeof r.code !== "string") return { status: "error" };
  const strings = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    status: "ok",
    voucher: {
      code: r.code,
      orderNo: num(r.order_no),
      version: r.version === "muska" ? "muska" : "zenska",
      mode: r.mode === "iznos" ? "iznos" : r.mode === "regije" ? "regije" : "paket",
      regions: strings(r.regions),
      regionIds: strings(r.region_ids),
      sessions: typeof r.sessions === "number" ? r.sessions : null,
      sessionsLeft: num(r.sessions_left),
      balance: num(r.balance),
      total: typeof r.total === "number" ? r.total : null,
      bonus: typeof r.bonus === "string" && r.bonus ? r.bonus : null,
      bonusIds: strings(r.bonus_ids),
      bonusLeft: r.bonus_left === true,
    },
  };
}

/** Anything left to book with: a treatment, the amount or the free treatment. */
export function giftHasLeft(v: GiftVoucherState): boolean {
  return v.sessionsLeft > 0 || v.balance > 0 || v.bonusLeft;
}

// ── ?poklon=<code> - the voucher page's "Zakaži termin" ───────────────────────
// Remembered for the tab like ?promo= (lib/linkPromo.ts), so the box is still
// there when the form is closed and opened again from another button.

const KEY = "ils_gift_code";
const CODE_RE = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{10}$/;

function clean(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const c = raw.replace(/[\s-]/g, "").toUpperCase();
  return CODE_RE.test(c) ? c : null;
}

/** The box's code in this URL - null when there is none. */
export function urlGiftCode(): string | null {
  if (typeof window === "undefined") return null;
  return clean(new URLSearchParams(window.location.search).get("poklon"));
}

/** The box this tab arrived with, from the URL or earlier in the tab. */
export function readGiftCode(): string | null {
  if (typeof window === "undefined") return null;
  const fromUrl = urlGiftCode();
  try {
    if (fromUrl) {
      sessionStorage.setItem(KEY, fromUrl);
      return fromUrl;
    }
    return clean(sessionStorage.getItem(KEY));
  } catch {
    return fromUrl;
  }
}

/** "Bez paketića" - the tab forgets the box. */
export function forgetGiftCode(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* storage blocked */ }
}

/** The booking link on the voucher page and in the buyer's email. */
export const giftBookingPath = (code: string) => `/?poklon=${code}`;
