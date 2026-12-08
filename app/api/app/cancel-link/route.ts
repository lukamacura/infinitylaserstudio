import { NextRequest, NextResponse } from "next/server";
import { cancelUrl } from "@/lib/cancelLink";
import { bearerToken } from "@/lib/server/adminDb";
import { serviceDb } from "@/lib/server/push";

/**
 * "Otkaži termin" u mobilnoj aplikaciji: vraća isti potpisani link kao u
 * mejlu (lib/cancelLink.ts), pa aplikacija otvara /otkazivanje - istu stranicu,
 * ista pravila (24 h, 50% pri sledećem dolasku), isti mejl posle otkazivanja.
 *
 * Link se daje samo za njen termin: termin mora pripadati klijentu sa kojim je
 * nalog povezan (app_accounts.client_id, sql/mobile_app.sql), biti zakazan ili
 * potvrđen i još ne početi. Sam link ništa ne otkazuje - to radi dugme na stranici.
 *
 * POST { r: reservation id }, Authorization: Bearer <access token iz aplikacije>
 * → { ok: true, url } | { ok: false, error }
 */
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  const token = bearerToken(req);
  if (!token) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });

  let r: unknown;
  try {
    r = ((await req.json()) as { r?: unknown } | null)?.r;
  } catch {
    r = null;
  }
  if (typeof r !== "string" || !UUID_RE.test(r)) {
    return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  }

  const db = serviceDb();
  if (!db) return NextResponse.json({ ok: false, error: "config" }, { status: 500 });

  const { data: auth, error: authError } = await db.auth.getUser(token);
  const userId = auth.user?.id;
  if (authError || !userId) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });

  const [{ data: account, error: accountError }, { data: booking, error: bookingError }] = await Promise.all([
    db.from("app_accounts").select("client_id").eq("user_id", userId).maybeSingle(),
    db.from("reservations").select("id, client_id, status").eq("id", r.toLowerCase()).maybeSingle(),
  ]);
  if (accountError || bookingError) {
    console.error("[app-cancel-link] lookup failed:", accountError ?? bookingError);
    return NextResponse.json({ ok: false, error: "db" }, { status: 502 });
  }

  // Tuđ termin i nepostojeći izgledaju isto: ne otkriva se koji id postoji.
  if (!account?.client_id || !booking || booking.client_id !== account.client_id) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  if (booking.status !== "pending" && booking.status !== "confirmed") {
    return NextResponse.json({ ok: false, error: "inactive" }, { status: 409 });
  }

  // Da li je termin već počeo, stranica sama kaže ("past") - isto kao za link iz mejla.
  const url = cancelUrl(booking.id);
  if (!url) return NextResponse.json({ ok: false, error: "config" }, { status: 500 });
  return NextResponse.json({ ok: true, url });
}
