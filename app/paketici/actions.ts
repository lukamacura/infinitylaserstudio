"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  PAKETICI_COOKIE, PAKETICI_COOKIE_MAX_AGE, isPaketiciPassword, paketiciReturnPath, paketiciToken,
} from "@/lib/server/paketiciAccess";

/**
 * The password form on /paketici and on a voucher page (see
 * lib/server/paketiciAccess.ts) - back to the page it was shown on.
 */
export async function unlockPaketici(formData: FormData) {
  const back = paketiciReturnPath(formData.get("nazad"));
  const given = String(formData.get("lozinka") ?? "").trim();
  if (!given || !isPaketiciPassword(given)) redirect(`${back ?? "/paketici"}?greska=1`);

  (await cookies()).set(PAKETICI_COOKIE, paketiciToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    // "/" and not "/paketici": the order request goes to /api/paketici.
    path: "/",
    maxAge: PAKETICI_COOKIE_MAX_AGE,
  });
  redirect(back ?? "/paketici");
}
