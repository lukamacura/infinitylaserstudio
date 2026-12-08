/**
 * Push poruke za mobilnu aplikaciju (ILS/infinity-app), preko Expo Push
 * servisa: jedan HTTP poziv za iOS i Android, bez direktnog APNs/FCM koda.
 * Tokene telefona i šta je kome poslato čuva baza (sql/mobile_app.sql).
 * Server-only.
 *
 * Server-only env vars:
 *   SUPABASE_SERVICE_ROLE_KEY  - čita tokene, briše mrtve, uzima dnevne poruke
 *   EXPO_ACCESS_TOKEN (opciono) - kad se na expo.dev uključi "Enhanced push security"
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { fetchAll } from "@/lib/fetchAll";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
/** Expo prima najviše 100 poruka po zahtevu. */
const CHUNK = 100;

export type ServiceDb = SupabaseClient<Database>;

export type PushMessage = {
  to: string;
  title: string;
  body: string;
  /** Ide u aplikaciju uz poruku; `screen` kaže koji ekran da otvori na dodir. */
  data?: Record<string, unknown>;
};

export type PushResult = { sent: number; failed: number; removed: number };

type ExpoTicket =
  | { status: "ok"; id: string }
  | { status: "error"; message?: string; details?: { error?: string } };

/** Klijent sa service role ključem, ili null kad server nije podešen. */
export function serviceDb(): ServiceDb | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error("[push] SUPABASE_SERVICE_ROLE_KEY not set - nothing sent");
    return null;
  }
  return createClient<Database>(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Šalje poruke i briše tokene telefona na kojima aplikacija više nije
 * instalirana (DeviceNotRegistered). Nikad ne baca grešku: vraća koliko je
 * prošlo, a neuspešne loguje.
 */
export async function sendPush(db: ServiceDb, messages: PushMessage[]): Promise<PushResult> {
  const result: PushResult = { sent: 0, failed: 0, removed: 0 };
  const dead: string[] = [];
  const accessToken = process.env.EXPO_ACCESS_TOKEN;

  for (let i = 0; i < messages.length; i += CHUNK) {
    const chunk = messages.slice(i, i + CHUNK);
    try {
      const res = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify(
          chunk.map((m) => ({
            to: m.to,
            title: m.title,
            body: m.body,
            data: m.data ?? {},
            sound: "default",
            channelId: "default",
          })),
        ),
        signal: AbortSignal.timeout(20_000),
      });
      const json = (await res.json().catch(() => null)) as { data?: ExpoTicket[] } | null;
      if (!res.ok || !Array.isArray(json?.data)) {
        console.error("[push] Expo refused a batch:", res.status, json);
        result.failed += chunk.length;
        continue;
      }
      // Odgovori dolaze istim redom kao poruke.
      json.data.forEach((ticket, j) => {
        if (ticket.status === "ok") {
          result.sent++;
          return;
        }
        result.failed++;
        if (ticket.details?.error === "DeviceNotRegistered") dead.push(chunk[j].to);
        else console.error("[push] message failed:", ticket.message ?? ticket.details?.error);
      });
    } catch (e) {
      console.error("[push] batch failed:", e);
      result.failed += chunk.length;
    }
  }

  if (dead.length > 0) {
    const { error } = await db.from("app_push_tokens").delete().in("token", dead);
    if (error) console.error("[push] could not remove dead tokens:", error);
    else result.removed = dead.length;
  }
  return result;
}

/** Svi tokeni (za poruku svima). */
export async function allTokens(db: ServiceDb): Promise<string[]> {
  const rows = await fetchAll<{ token: string }>((from, to) =>
    db.from("app_push_tokens").select("token").order("token").range(from, to),
  );
  return rows.map((r) => r.token);
}

export type PushTickResult =
  | { ok: true; reminder: PushResult; due: PushResult }
  | { ok: false };

/**
 * Dnevne poruke (pg_cron → /api/app/push-tick): podsetnik za sutrašnji termin
 * i "vreme je za sledeći tretman". Baza bira primaoce i odmah ih upisuje kao
 * poslate (app_push_claim), pa ponovljen poziv ne šalje ništa dvaput.
 */
export async function runPushTick(): Promise<PushTickResult> {
  const db = serviceDb();
  if (!db) return { ok: false };

  const out = { reminder: { sent: 0, failed: 0, removed: 0 }, due: { sent: 0, failed: 0, removed: 0 } };
  for (const kind of ["reminder", "due"] as const) {
    // Baza vraća do 500 osoba po pozivu; pita se dok ima novih.
    for (let round = 0; round < 20; round++) {
      const { data: rows, error } = await db.rpc("app_push_claim", { p_kind: kind, p_limit: 500 });
      if (error) {
        console.error(`[push] claim ${kind} failed:`, error);
        break;
      }
      if (!rows || rows.length === 0) break;
      const r = await sendPush(
        db,
        rows.map((row) => ({
          to: row.token,
          title: row.title,
          body: row.body,
          data: (row.data ?? {}) as Record<string, unknown>,
        })),
      );
      out[kind].sent += r.sent;
      out[kind].failed += r.failed;
      out[kind].removed += r.removed;
    }
  }
  return { ok: true, ...out };
}
