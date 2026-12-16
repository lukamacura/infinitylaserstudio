/**
 * The password in front of /paketici while it is being tested. Server-only:
 * the password never reaches the browser. A correct password sets an
 * httpOnly cookie holding a token derived from it (not the password itself),
 * checked by the page, by POST /api/paketici and by a gift's voucher
 * (/poklon/<code>, its ticket page and its picture). Remove this file and
 * its callers (app/paketici page.tsx + actions.ts, the api route,
 * app/poklon/[code] page.tsx + karta + slika) to open everything to everyone.
 *
 * The repo is public, so the password is not written here - only its SHA-256.
 * PAKETICI_PASSWORD (Vercel env) replaces it; changing it logs everyone out.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

export const PAKETICI_COOKIE = "pk_access";
/** 30 days - testers don't have to type it again every visit. */
export const PAKETICI_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

/** SHA-256 of the password given on 2026-12-16 - a simple one, it only keeps the page private while testing. */
const DEFAULT_PASSWORD_SHA256 = "74553904e3430b8a15ae70e1fee64d52595c02aa09c243a9e15b3e037c62902f";

const sha256 = (s: string) => createHash("sha256").update(s).digest();

function passwordHash(): Buffer {
  const env = process.env.PAKETICI_PASSWORD;
  return env ? sha256(env) : Buffer.from(DEFAULT_PASSWORD_SHA256, "hex");
}

export function isPaketiciPassword(given: string): boolean {
  return timingSafeEqual(sha256(given), passwordHash());
}

/** What the cookie holds: derived from the password, so a new password ends old cookies. */
export function paketiciToken(): string {
  return createHash("sha256").update("paketici-access:").update(passwordHash()).digest("hex");
}

/**
 * Where the password form may send you back to: only a voucher page
 * (/poklon/<code>) or its ticket (/poklon/<code>/karta) - anything else is
 * ignored, so the form can't be made to redirect elsewhere.
 */
export function paketiciReturnPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  return /^\/poklon\/[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{10}(\/karta)?$/.test(raw) ? raw : null;
}

export async function hasPaketiciAccess(): Promise<boolean> {
  const got = (await cookies()).get(PAKETICI_COOKIE)?.value;
  if (!got) return false;
  const want = paketiciToken();
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
