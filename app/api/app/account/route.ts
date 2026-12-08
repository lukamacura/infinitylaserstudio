import { NextRequest, NextResponse } from "next/server";
import { bearerToken } from "@/lib/server/adminDb";
import { serviceDb } from "@/lib/server/push";

/**
 * Brisanje naloga iz mobilne aplikacije (Profil → Obriši nalog). Apple i
 * Google to traže za objavu u prodavnici.
 *
 * Briše samo Auth korisnika; kaskada (sql/mobile_app.sql) nosi njen nalog,
 * tokene telefona i log poruka. Karton, klijent i termini ostaju - to su
 * evidencija studija, ne podaci naloga. Admin nalog se ovde nikad ne briše.
 *
 * DELETE, Authorization: Bearer <access token iz aplikacije>
 */
export const dynamic = "force-dynamic";

export async function DELETE(req: NextRequest) {
  const token = bearerToken(req);
  if (!token) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });

  const db = serviceDb();
  if (!db) return NextResponse.json({ ok: false, error: "config" }, { status: 500 });

  const { data, error } = await db.auth.getUser(token);
  const userId = data.user?.id;
  if (error || !userId) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });

  const { data: admin, error: adminError } = await db
    .from("admin_users")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (adminError) {
    console.error("[app-account] admin check failed:", adminError);
    return NextResponse.json({ ok: false, error: "db" }, { status: 500 });
  }
  if (admin) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });

  const { error: deleteError } = await db.auth.admin.deleteUser(userId);
  if (deleteError) {
    console.error("[app-account] delete failed:", deleteError);
    return NextResponse.json({ ok: false, error: "db" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
