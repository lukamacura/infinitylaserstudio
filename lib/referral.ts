// ── Kod drugarice i poklon za preporuku (sql/app_v2.sql) ────────────────────────
// Klijentkinja iz mobilne aplikacije šalje svoj kod (ana-k7m2p) drugarici: nova
// klijentkinja ga upiše kao promo kod i dobija −10% na prvi tretman. Kad dođe,
// vlasnica koda dobija poklon nagrada-xxxxx: −10% na jedan svoj tretman.
// Baza proverava oba (public_referral_check) i još jednom pri upisu termina.

/** ana-k7m2p, sa ili bez "ref-" (tako stoji na rezervaciji). */
const REFERRAL_RE = /^(?:ref-)?[a-z]{1,12}-[2-9a-hjkmnp-z]{5}$/i;
const REWARD_RE = /^nagrada-[2-9a-hjkmnp-z]{5}$/i;

export const REFERRAL_DISCOUNT_PCT = 10;

/** Liči na kod drugarice ili poklon - proveri ga u bazi. */
export function looksLikeReferralCode(raw: string | null | undefined): boolean {
  const code = raw?.trim() ?? "";
  return REFERRAL_RE.test(code) || REWARD_RE.test(code);
}

export type ReferralCheck =
  | { status: "ok"; kind: "referral"; code: string; from: string; pct: number }
  | { status: "ok"; kind: "reward"; code: string; pct: number }
  | { status: "not_found" | "own" | "not_new" | "not_yours" | "used"; kind: "referral" | "reward" };

/** Zašto kod nije prihvaćen - i za proveru u polju i za reason iz public_create_booking (ref_*, reward_*). */
export function referralRejectMessage(status: string | null | undefined): string {
  switch (status?.replace(/^(ref|reward)_/, "")) {
    case "own":
      return "To je tvoj kod. Pošalji ga drugarici - kad ona dođe, i ti dobijaš −10%.";
    case "not_new":
      return "Kod drugarice važi samo za prvi tretman, a ti si već bila kod nas.";
    case "not_yours":
      return "Ovaj poklon pripada drugom nalogu - upiši email na koji je stigao.";
    case "used":
      return "Ovaj poklon je već iskorišćen.";
    default:
      return "Ovaj kod ne postoji. Proveri da li je dobro prepisan.";
  }
}

const KEY = "ils_ref_code";

/** ?kod= sa stranice /preporuka/<kod> - zapamćen za tab, kao ?promo= linkovi. */
export function readReferralParam(): string | null {
  if (typeof window === "undefined") return null;
  const fromUrl = new URLSearchParams(window.location.search).get("kod")?.trim() ?? null;
  const ok = (c: string | null) => !!c && looksLikeReferralCode(c);
  try {
    if (ok(fromUrl)) {
      sessionStorage.setItem(KEY, fromUrl!);
      return fromUrl!.toUpperCase();
    }
    const stored = sessionStorage.getItem(KEY);
    return ok(stored) ? stored!.toUpperCase() : null;
  } catch {
    return ok(fromUrl) ? fromUrl!.toUpperCase() : null;
  }
}
