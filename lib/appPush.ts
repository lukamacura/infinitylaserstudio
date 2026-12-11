/**
 * Admin strana push poruka mobilne aplikacije (/obavestenja): koliko telefona
 * ima aplikaciju i slanje poruke svima. Client-only. Server: app/api/app/broadcast,
 * baza: sql/mobile_app.sql.
 */
import { supabase } from "@/lib/supabase";
import type { CommunityReaction } from "@/lib/community";

/** iOS seče naslov posle ~60 znakova, a tekst na zaključanom ekranu posle ~200. */
export const PUSH_TITLE_MAX = 60;
export const PUSH_BODY_MAX = 200;

/**
 * Poruka svima. Ista poruka je i u Zajednici aplikacije (okidač u bazi), pa
 * nosi i njene reakcije (sql/app_broadcast_reakcije.sql). Dok taj SQL nije
 * primenjen, post_id/reactions/people ne stižu (undefined).
 */
export type Broadcast = {
  note: string;
  sent_at: string;
  /** null: nije u Zajednici (poslata pre povezivanja ili obrisana u /zajednica). */
  post_id?: string | null;
  reactions?: CommunityReaction[];
  people?: number;
};

export type PushStats = {
  devices: number;
  accounts: number;
  linked: number;
  broadcasts: Broadcast[];
};

export async function fetchPushStats(): Promise<PushStats> {
  const { data, error } = await supabase.rpc("app_push_stats");
  if (error) throw error;
  const d = data as ({ status: string } & Partial<PushStats>) | null;
  if (!d || d.status !== "ok") throw new Error(d?.status ?? "no data");
  return {
    devices: d.devices ?? 0,
    accounts: d.accounts ?? 0,
    linked: d.linked ?? 0,
    broadcasts: d.broadcasts ?? [],
  };
}

export type BroadcastResult = { sent: number; failed: number; removed: number };

/** Ekran koji aplikacija otvori na dodir poruke (src/lib/push.ts u aplikaciji). */
/** Ekrani aplikacije na koje poruka vodi (SCREENS u infinity-app/src/lib/push.ts). */
export type PushScreen = "index" | "tretmani" | "zajednica" | "zakazi" | "pokloni";

/** null = nije poslato (nema sesije, nema interneta ili server odbio). */
export async function sendBroadcast(title: string, body: string, screen: PushScreen = "index"): Promise<BroadcastResult | null> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return null;
  try {
    const res = await fetch("/api/app/broadcast", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ title, body, screen }),
      signal: AbortSignal.timeout(60_000),
    });
    const json = (await res.json().catch(() => null)) as ({ ok: boolean } & BroadcastResult) | null;
    if (!res.ok || !json?.ok) return null;
    return { sent: json.sent, failed: json.failed, removed: json.removed };
  } catch {
    return null;
  }
}
