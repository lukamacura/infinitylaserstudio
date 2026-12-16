/**
 * Obaveštenja na telefone za mobilnu aplikaciju: koliko telefona ih prima i
 * slanje svima. Admin /zajednica. Client-only. Server: app/api/app/broadcast,
 * baza: sql/mobile_app.sql.
 */
import { supabase } from "@/lib/supabase";

/** iOS seče naslov posle ~60 znakova, a tekst na zaključanom ekranu posle ~200. */
export const PUSH_TITLE_MAX = 60;
export const PUSH_BODY_MAX = 200;

export type PushStats = {
  /** Telefoni koji primaju obaveštenja. */
  devices: number;
  accounts: number;
  /** Nalozi povezani sa kartonom. */
  linked: number;
};

export async function fetchPushStats(): Promise<PushStats> {
  const { data, error } = await supabase.rpc("app_push_stats");
  if (error) throw error;
  const d = data as ({ status: string } & Partial<PushStats>) | null;
  if (!d || d.status !== "ok") throw new Error(d?.status ?? "no data");
  return { devices: d.devices ?? 0, accounts: d.accounts ?? 0, linked: d.linked ?? 0 };
}

export type BroadcastResult = { sent: number; failed: number; removed: number };

/** Ekrani aplikacije na koje poruka vodi (SCREENS u infinity-app/src/lib/push.ts). */
export type PushScreen = "index" | "tretmani" | "zajednica" | "zakazi" | "pokloni";

/**
 * Obaveštenje svima. `post`: id poruke u Zajednici uz koju ide; bez njega
 * baza naslov i tekst objavi kao novu poruku u Zajednici.
 * null = nije poslato (nema sesije, nema interneta ili server odbio).
 */
export async function sendBroadcast(msg: {
  title: string;
  body: string;
  screen?: PushScreen;
  post?: string;
}): Promise<BroadcastResult | null> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return null;
  try {
    const res = await fetch("/api/app/broadcast", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ screen: "index", ...msg }),
      signal: AbortSignal.timeout(60_000),
    });
    const json = (await res.json().catch(() => null)) as ({ ok: boolean } & BroadcastResult) | null;
    if (!res.ok || !json?.ok) return null;
    return { sent: json.sent, failed: json.failed, removed: json.removed };
  } catch {
    return null;
  }
}
