import { NextResponse } from "next/server";
import { runPushTick } from "@/lib/server/push";

/**
 * Dnevne push poruke mobilne aplikacije: podsetnik za sutrašnji termin i
 * "vreme je za sledeći tretman" (lib/server/push.ts). Zove ga baza (pg_cron →
 * app_push_kick u sql/mobile_app.sql) svaki dan u 16:00 UTC.
 *
 * Ne traži tajnu: šalje samo poruke koje su ionako na redu, svakoj osobi
 * jednom - baza ih upisuje kao poslate pre nego što ih vrati.
 */
export const dynamic = "force-dynamic";

export async function POST() {
  const result = await runPushTick();
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
