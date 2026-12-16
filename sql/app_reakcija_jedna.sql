-- ════════════════════════════════════════════════════════════════════════════
-- Zajednica (mobilna aplikacija): jedna reakcija po osobi na jednu poruku,
-- kao u WhatsApp-u.
--
--   • Isti emotikon ponovo: skida njenu reakciju (kao i do sad).
--   • Drugi emotikon: zameni njenu reakciju (ranije bi dodao još jednu).
--
-- 1) Ko već ima više reakcija na istu poruku, ostaje joj poslednja.
-- 2) Jedinstveni indeks (post_id, user_id): baza ne prima drugu.
-- 3) app_community_react menja emotikon umesto da doda novi. Potpis je isti,
--    pa dozvole ostaju; aplikacija ne mora da se menja da bi ovo radilo.
--
-- Sajt ovu funkciju ne zove, a brojevi na /zajednica i /obavestenja (people,
-- reakcije) rade isto. Zavisi od: sql/app_community.sql.
-- ════════════════════════════════════════════════════════════════════════════

begin;

delete from public.app_community_reactions r
 using public.app_community_reactions newer
 where newer.post_id = r.post_id
   and newer.user_id = r.user_id
   and (newer.created_at, newer.emoji) > (r.created_at, r.emoji);

create unique index if not exists app_community_reactions_one_idx
  on public.app_community_reactions (post_id, user_id);

/** Isti emotikon skida njenu reakciju, drugi je menja; vraća { status, reactions } te poruke. */
create or replace function public.app_community_react(p_post uuid, p_emoji text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return jsonb_build_object('status', 'forbidden');
  end if;
  if p_emoji is null or p_emoji not in ('❤️', '😍', '🔥', '👏', '😂') then
    return jsonb_build_object('status', 'invalid');
  end if;
  if not exists (select 1 from public.app_community_posts where id = p_post) then
    return jsonb_build_object('status', 'not_found');
  end if;

  delete from public.app_community_reactions
   where post_id = p_post and user_id = v_uid and emoji = p_emoji;
  if not found then
    insert into public.app_community_reactions (post_id, user_id, emoji)
    values (p_post, v_uid, p_emoji)
    on conflict (post_id, user_id) do update
      set emoji = excluded.emoji, created_at = excluded.created_at;
  end if;

  return jsonb_build_object('status', 'ok', 'reactions', public.app_community_reactions_of(p_post, v_uid));
end; $$;

revoke all on function public.app_community_react(uuid, text) from public, anon;
grant execute on function public.app_community_react(uuid, text) to authenticated;

commit;
