-- ════════════════════════════════════════════════════════════════════════════
-- Mobilna aplikacija (ILS/infinity-app): poruka svima ↔ poruka u Zajednici.
--
-- 1) Bez duplikata. Admin /zajednica sa "Pošalji i obaveštenje na telefone"
--    prvo objavi poruku (admin_community_post), pa pošalje push kroz
--    /api/app/broadcast: naslov "Infinity Laser Studio", tekst = početak
--    poruke u jednom redu (do 200 znakova, sa … kad je duža). Okidač iz
--    sql/app_broadcast_zajednica.sql bi tu poruku objavio još jednom. Sada
--    prepozna da je već objavljena (ista poruka, u poslednjih 15 minuta) i
--    samo je poveže.
-- 2) Veza. app_push_log.ref poruke svima je id njene poruke u Zajednici
--    (ranije nasumičan UUID sa sajta, koji ništa nije značio).
-- 3) app_push_stats (admin /obavestenja) uz svaku poruku svima vraća i
--    post_id, reakcije i broj osoba koje su reagovale. Objavljeni sajt nova
--    polja ne čita, pa radi kao i do sad.
--
-- U bazi, a ne na sajtu: radi odmah, bez objave sajta.
-- Zavisi od: sql/app_broadcast_zajednica.sql, sql/app_community.sql,
-- sql/mobile_app.sql (app_push_stats).
-- ════════════════════════════════════════════════════════════════════════════

begin;

create or replace function public.app_push_log_broadcast()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  v_text text := trim(regexp_replace(coalesce(new.note, ''), ' — ', E'\n'));  -- samo prva em crta
  v_head text := E'Infinity Laser Studio\n';
  v_rest text;
  v_post uuid;
begin
  new.note := v_text;

  -- Push iz /zajednica: poruka je već objavljena, samo se poveže.
  if left(v_text, length(v_head)) = v_head then
    v_rest := regexp_replace(substr(v_text, length(v_head) + 1), '…$', '');
    if length(v_rest) > 0 then
      select p.id into v_post
        from public.app_community_posts p
       where p.created_at > now() - interval '15 minutes'
         and left(trim(regexp_replace(p.body, '\s+', ' ', 'g')), length(v_rest)) = v_rest
       order by p.created_at desc
       limit 1;
    end if;
  end if;

  if v_post is null and length(v_text) between 1 and 2000 then
    insert into public.app_community_posts (body) values (v_text) returning id into v_post;
  end if;
  if v_post is not null then
    new.ref := v_post::text;
  end if;
  return new;
end; $$;

revoke all on function public.app_push_log_broadcast() from public, anon, authenticated;

-- Poruke svima koje su već u Zajednici (ista sekunda i isti tekst): poveži ih.
update public.app_push_log l
   set ref = p.id::text
  from public.app_community_posts p
 where l.kind = 'broadcast'
   and p.created_at = l.sent_at
   and p.body = l.note
   and l.ref is distinct from p.id::text;

create or replace function public.app_push_stats()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('status', 'forbidden');
  end if;
  return jsonb_build_object(
    'status', 'ok',
    'devices', (select count(*) from public.app_push_tokens),
    'accounts', (select count(*) from public.app_accounts),
    'linked', (select count(*) from public.app_accounts where client_id is not null),
    'broadcasts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'note', l.note,
               'sent_at', l.sent_at,
               -- null: nije u Zajednici (poslato pre okidača ili obrisano u /zajednica)
               'post_id', p.id,
               'reactions', case when p.id is null then '[]'::jsonb
                                 else public.app_community_reactions_of(p.id, null) end,
               'people', (select count(distinct r.user_id) from public.app_community_reactions r
                           where r.post_id = p.id))
             order by l.sent_at desc)
        from (select * from public.app_push_log
               where kind = 'broadcast' order by sent_at desc limit 10) l
        left join public.app_community_posts p on p.id::text = l.ref), '[]'::jsonb));
end; $$;

revoke all on function public.app_push_stats() from public, anon;
grant execute on function public.app_push_stats() to authenticated;

commit;
