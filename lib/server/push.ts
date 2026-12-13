/**
 * Push poruke za mobilnu aplikaciju (ILS/infinity-app), preko Expo Push
 * servisa: jedan HTTP poziv za iOS i Android, bez direktnog APNs/FCM koda.
 * Tokene telefona i šta je kome poslato čuva baza (sql/mobile_app.sql,
 * vrste poruka sql/app_v2.sql).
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
            // Android podrazumeva "normal": telefon u mirovanju poruku odloži. iOS je već "high".
            priority: "high",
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

/**
 * Vrste poruka koje baza bira (app_push_claim, sql/app_v2.sql):
 *   reminder   - podsetnik za sutrašnji termin
 *   soon       - nedelju dana pre perioda za sledeći tretman (lice 3. nedelja, telo 5.)
 *   due        - vreme je za sledeći tretman (lice od 4. nedelje, telo od 6.)
 *   ref_booked - drugarica je zakazala sa njenim kodom (šalje se odmah, app_push_kick_events)
 *   reward     - drugarica je bila na tretmanu: poklon −10%
 */
export const PUSH_KINDS = ["reminder", "soon", "due", "ref_booked", "reward"] as const;
export type PushKind = (typeof PUSH_KINDS)[number];

export type PushTickResult =
  | { ok: true; results: Partial<Record<PushKind, PushResult>> }
  | { ok: false };

export function isPushKind(v: unknown): v is PushKind {
  return typeof v === "string" && (PUSH_KINDS as readonly string[]).includes(v);
}

/**
 * Poruke koje su na redu (pg_cron → /api/app/push-tick jednom dnevno, a posle
 * zakazivanja sa kodom drugarice baza odmah traži samo ref_booked). Baza bira
 * primaoce i odmah ih upisuje kao poslate (app_push_claim), pa ponovljen poziv
 * ne šalje ništa dvaput.
 */
export async function runPushTick(kinds: readonly PushKind[] = PUSH_KINDS): Promise<PushTickResult> {
  const db = serviceDb();
  if (!db) return { ok: false };

  const results: Partial<Record<PushKind, PushResult>> = {};
  for (const kind of kinds) {
    const out: PushResult = { sent: 0, failed: 0, removed: 0 };
    results[kind] = out;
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
      out.sent += r.sent;
      out.failed += r.failed;
      out.removed += r.removed;
    }
  }
  return { ok: true, results };
}
