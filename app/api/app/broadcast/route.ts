import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/server/adminDb";
import { PUSH_BODY_MAX, PUSH_TITLE_MAX } from "@/lib/appPush";
import { allTokens, sendPush, serviceDb } from "@/lib/server/push";

/**
 * Obaveštenje svima koji imaju aplikaciju (admin stranica /zajednica, uz
 * poruku u Zajednici). Samo za prijavljenog admina (Authorization: Bearer
 * <token>); šalje se sa service role ključem, jer tokeni nisu vidljivi nikome drugom.
 *
 * Body: { title: string (do 60), body: string (do 200), screen?: "index" | "tretmani" | "zajednica" | "zakazi" | "pokloni", post?: uuid }
 * screen: koji ekran aplikacija otvori na dodir (podrazumevano početna).
 * post: id poruke u Zajednici uz koju ide obaveštenje. Bez njega baza
 *       objavi naslov i tekst kao novu poruku u Zajednici (sql/app_broadcast_zajednica.sql).
 */
export const dynamic = "force-dynamic";

const SCREENS = new Set(["index", "tretmani", "zajednica", "zakazi", "pokloni"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  const auth = await adminDb(req);
  if ("error" in auth) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.error === "config" ? 500 : 403 });
  }

  let title = "";
  let body = "";
  let screen = "index";
  let post: string | null = null;
  try {
    const json = (await req.json()) as { title?: unknown; body?: unknown; screen?: unknown; post?: unknown };
    title = typeof json.title === "string" ? json.title.trim() : "";
    body = typeof json.body === "string" ? json.body.trim() : "";
    if (typeof json.screen === "string" && SCREENS.has(json.screen)) screen = json.screen;
    if (json.post !== undefined && json.post !== null) {
      if (typeof json.post !== "string" || !UUID.test(json.post)) throw new Error("post");
      post = json.post;
    }
  } catch {
    // prazno telo ili loš post → odbija se ispod
    title = "";
  }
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

  // community: ista poruka je i u Zajednici, pa aplikacija ne prikazuje baner
  // dok je Zajednica otvorena, nego poruku odmah ubaci u čet.
  const result = await sendPush(
    db,
    tokens.map((to) => ({ to, title, body, data: { screen, community: true } })),
  );

  const note = `${title}\n${body}`;
  if (post) {
    // Poruka je već u Zajednici. Okidač u bazi (sql/app_broadcast_reakcije.sql)
    // objavi svaki red sa tekstom kao novu poruku, a red bez teksta preskoči:
    // zato prvo red bez teksta, vezan za poruku (ref), pa tekst naknadno.
    const { data: row, error } = await db
      .from("app_push_log")
      .insert({ user_id: null, kind: "broadcast", ref: post, note: null })
      .select("id")
      .single();
    if (error || !row) console.error("[broadcast] could not log:", error);
    else {
      const { error: noteError } = await db.from("app_push_log").update({ note }).eq("id", row.id);
      if (noteError) console.error("[broadcast] could not save note:", noteError);
    }
  } else {
    const { error } = await db.from("app_push_log").insert({
      user_id: null,
      kind: "broadcast",
      ref: randomUUID(),
      // Baza istu poruku objavi i u Zajednici (okidač u sql/app_broadcast_zajednica.sql).
      note,
    });
    if (error) console.error("[broadcast] could not log:", error);
  }

  return NextResponse.json({ ok: true, ...result });
}
