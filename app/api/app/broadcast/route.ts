import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/server/adminDb";
import { PUSH_BODY_MAX, PUSH_TITLE_MAX } from "@/lib/appPush";
import { allTokens, sendPush, serviceDb } from "@/lib/server/push";

/**
 * Poruka svima koji imaju aplikaciju (admin stranica /obavestenja).
 * Samo za prijavljenog admina (Authorization: Bearer <token>); šalje se sa
 * service role ključem, jer tokeni nisu vidljivi nikome drugom.
 *
 * Body: { title: string (do 60), body: string (do 200), screen?: "index" | "tretmani" | "zajednica" | "zakazi" | "pokloni" }
 * screen: koji ekran aplikacija otvori na dodir (podrazumevano početna).
 */
export const dynamic = "force-dynamic";

const SCREENS = new Set(["index", "tretmani", "zajednica", "zakazi", "pokloni"]);

export async function POST(req: NextRequest) {
  const auth = await adminDb(req);
  if ("error" in auth) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.error === "config" ? 500 : 403 });
  }

  let title = "";
  let body = "";
  let screen = "index";
  try {
    const json = (await req.json()) as { title?: unknown; body?: unknown; screen?: unknown };
    title = typeof json.title === "string" ? json.title.trim() : "";
    body = typeof json.body === "string" ? json.body.trim() : "";
    if (typeof json.screen === "string" && SCREENS.has(json.screen)) screen = json.screen;
  } catch { /* prazno telo → odbija se ispod */ }
  if (!title || !body || title.length > PUSH_TITLE_MAX || body.length > PUSH_BODY_MAX) {
    return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  }

  const db = serviceDb();
  if (!db) return NextResponse.json({ ok: false, error: "config" }, { status: 500 });

  let tokens: string[];
  try {
    tokens = await allTokens(db);
  } catch (e) {
    console.error("[broadcast] could not read tokens:", e);
    return NextResponse.json({ ok: false, error: "db" }, { status: 500 });
  }

  // community: ista poruka je i u Zajednici (okidač ispod), pa aplikacija ne
  // prikazuje baner dok je Zajednica otvorena, nego poruku odmah ubaci u čet.
  const result = await sendPush(
    db,
    tokens.map((to) => ({ to, title, body, data: { screen, community: true } })),
  );

  const { error } = await db.from("app_push_log").insert({
    user_id: null,
    kind: "broadcast",
    ref: randomUUID(),
    // Baza istu poruku objavi i u Zajednici (okidač u sql/app_broadcast_zajednica.sql).
    note: `${title}\n${body}`,
  });
  if (error) console.error("[broadcast] could not log:", error);

  return NextResponse.json({ ok: true, ...result });
}
