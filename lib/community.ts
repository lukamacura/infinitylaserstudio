/**
 * Admin strana Zajednice mobilne aplikacije (/zajednica): poruke studija koje
 * klijentkinje čitaju u aplikaciji i na koje reaguju. Client-only.
 * Baza: sql/app_community.sql. Obaveštenje uz poruku ide kroz /api/app/broadcast.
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

/** Naslov obaveštenja kad admin ne upiše svoj. */
export const NOTIFY_TITLE_DEFAULT = "Infinity Laser Studio";

/**
 * Obaveštenje na telefone uz već objavljenu poruku `post`: naslov (prazan =
 * "Infinity Laser Studio") + početak poruke u jednom redu; dodir otvara Zajednicu.
 */
export function notifyCommunity(post: string, title: string, body: string): Promise<BroadcastResult | null> {
  const flat = body.replace(/\s+/g, " ").trim();
  const text = flat.length > PUSH_BODY_MAX ? `${flat.slice(0, PUSH_BODY_MAX - 1).trimEnd()}…` : flat;
  return sendBroadcast({ title: title.trim() || NOTIFY_TITLE_DEFAULT, body: text, screen: "zajednica", post });
}
