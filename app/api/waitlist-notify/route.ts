import { NextRequest, NextResponse } from "next/server";
import { notifyWaitlistJoin } from "@/lib/server/waitlistNotify";

/**
 * Posts a new waitlist sign-up to the studio's Telegram group (n8n) - the
 * booking modal calls this right after public_waitlist_join says ok. The
 * request only says *which* sign-up; the message is built from the row as
 * saved, and each fresh sign-up is posted once (lib/server/waitlistNotify.ts),
 * so nobody can make the studio post something else, or post it twice.
 */
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS = { config: 500, lookup: 502, send: 502 } as const;

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  if (!UUID_RE.test(id)) return NextResponse.json({ ok: false }, { status: 400 });

  const result = await notifyWaitlistJoin(id);
  if (!result.ok) return NextResponse.json({ ok: false }, { status: STATUS[result.error] });
  return NextResponse.json({ ok: true });
}
