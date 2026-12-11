import { NextResponse } from "next/server";
import { isPushKind, PUSH_KINDS, runPushTick } from "@/lib/server/push";

/**
 * Push poruke mobilne aplikacije koje su na redu (lib/server/push.ts):
 * podsetnik za sutrašnji termin, "uskoro" i "vreme je" za sledeći tretman,
 * drugarica je zakazala sa njenim kodom i poklon za preporuku. Zove ga baza:
 * pg_cron → app_push_kick (sql/mobile_app.sql) svaki dan u 16:00 UTC, sve
 * vrste; posle zakazivanja sa kodom drugarice app_push_kick_events
 * (sql/app_v2.sql) sa {"kinds": ["ref_booked"]}.
 *
 * Ne traži tajnu: šalje samo poruke koje su ionako na redu, svakoj osobi
 * jednom - baza ih upisuje kao poslate pre nego što ih vrati.
 */
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { kinds?: unknown } | null;
  const asked = Array.isArray(body?.kinds) ? body.kinds.filter(isPushKind) : [];
  const result = await runPushTick(asked.length > 0 ? asked : PUSH_KINDS);
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
