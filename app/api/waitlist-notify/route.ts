import { NextResponse } from "next/server";
import { sendWaitlistEmails } from "@/lib/server/waitlistNotify";

/**
 * Sends the confirmation email for every term the waitlist booked and that
 * has not had one yet (lib/server/waitlistNotify.ts). Called by the database
 * (pg_net, from waitlist_tick in sql/waitlist.sql) right after it books
 * someone. Needs no secret: it can only send emails that are owed anyway, to
 * the reservation's own address, each once.
 */
export const dynamic = "force-dynamic";

export async function POST() {
  const result = await sendWaitlistEmails();
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
