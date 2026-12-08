/**
 * Admin strana Zajednice mobilne aplikacije (/zajednica): poruke studija koje
 * klijentkinje čitaju u aplikaciji i na koje reaguju. Client-only.
 * Baza: sql/app_community.sql. Push uz poruku ide kroz /api/app/broadcast.
 */
import { supabase } from "@/lib/supabase";
import { sendBroadcast, PUSH_BODY_MAX, type BroadcastResult } from "@/lib/appPush";

export const COMMUNITY_BODY_MAX = 2000;

/** Isti skup kao u bazi (app_community_reactions) i u aplikaciji. */
export const COMMUNITY_EMOJI = ["❤️", "😍", "🔥", "👏", "😂"] as const;

export type CommunityReaction = { emoji: string; n: number };

export type CommunityPost = {
  id: string;
  body: string;
  created_at: string;
  reactions: CommunityReaction[];
  /** Koliko različitih osoba je reagovalo. */
  people: number;
};

export type CommunityState = { accounts: number; posts: CommunityPost[] };

export async function fetchCommunity(): Promise<CommunityState> {
  const { data, error } = await supabase.rpc("admin_community_posts", { p_limit: 100 });
  if (error) throw error;
  const d = data as ({ status: string } & Partial<CommunityState>) | null;
  if (!d || d.status !== "ok") throw new Error(d?.status ?? "no data");
  return { accounts: d.accounts ?? 0, posts: d.posts ?? [] };
}

/** id nove poruke, ili null kad nije sačuvana. */
export async function postCommunity(body: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("admin_community_post", { p_body: body });
  const d = data as { status?: string; id?: string } | null;
  if (error || d?.status !== "ok" || !d.id) return null;
  return d.id;
}

export async function deleteCommunity(id: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("admin_community_delete", { p_id: id });
  const d = data as { status?: string } | null;
  return !error && (d?.status === "ok" || d?.status === "not_found");
}

/** Obaveštenje na telefone: "Infinity Laser Studio" + početak poruke; dodir otvara Zajednicu. */
export function notifyCommunity(body: string): Promise<BroadcastResult | null> {
  const flat = body.replace(/\s+/g, " ").trim();
  const text = flat.length > PUSH_BODY_MAX ? `${flat.slice(0, PUSH_BODY_MAX - 1).trimEnd()}…` : flat;
  return sendBroadcast("Infinity Laser Studio", text, "zajednica");
}
