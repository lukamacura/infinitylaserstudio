-- ════════════════════════════════════════════════════════════════════════════
-- Zajednica u mobilnoj aplikaciji (ILS/infinity-app, tab "Zajednica"): grupni
-- čet u kom piše samo studio (admin stranica /zajednica), a klijentkinje čitaju
-- i reaguju emotikonima.
--
--   • app_community_posts      - poruke studija
--   • app_community_reactions  - ko je na šta reagovao (jedna reakcija po
--                                poruci, sql/app_reakcija_jedna.sql)
--
-- Bezbednost: kao sql/mobile_app.sql - tabele nemaju nijedan policy, čitaju se
-- samo kroz funkcije. app_* gledaju auth.uid() (svako prijavljen u aplikaciji),
-- admin_* traže is_admin(). Ko je reagovao se nikome ne vraća, samo brojevi i
-- da li je to bila ona.
--
-- Čisto dodavanje: nijedna postojeća tabela ni funkcija se ne menja.
-- Zavisi od: sql/secure_booking_phase1.sql (is_admin), sql/mobile_app.sql (app_accounts).
-- ════════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.app_community_posts (
  id         uuid        primary key default gen_random_uuid(),
  body       text        not null check (length(trim(body)) between 1 and 2000),
  -- Admin koji je napisao (samo za evidenciju; aplikacija uvek piše "Infinity Laser Studio").
  author_id  uuid        references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists app_community_posts_created_idx on public.app_community_posts (created_at desc);

-- Isti skup kao COMMUNITY_EMOJI u aplikaciji (src/lib/api.ts) i na /zajednica.
create table if not exists public.app_community_reactions (
  post_id    uuid        not null references public.app_community_posts (id) on delete cascade,
  user_id    uuid        not null references auth.users (id) on delete cascade,
  emoji      text        not null check (emoji in ('❤️', '😍', '🔥', '👏', '😂')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id, emoji)
);
create index if not exists app_community_reactions_user_idx on public.app_community_reactions (user_id);
-- Jedna reakcija po osobi na poruku (sql/app_reakcija_jedna.sql).
create unique index if not exists app_community_reactions_one_idx on public.app_community_reactions (post_id, user_id);

alter table public.app_community_posts     enable row level security;
alter table public.app_community_reactions enable row level security;
revoke all on public.app_community_posts, public.app_community_reactions from anon, authenticated;


-- ── Interno ──────────────────────────────────────────────────────────────────

/** Reakcije na jednu poruku: [{ emoji, n, mine }], redom kojim su prvi put dodate. */
create or replace function public.app_community_reactions_of(p_post uuid, p_user uuid)
returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('emoji', x.emoji, 'n', x.n, 'mine', x.mine) order by x.first_at), '[]'::jsonb)
    from (select r.emoji, count(*)::integer as n, coalesce(bool_or(r.user_id = p_user), false) as mine,
                 min(r.created_at) as first_at
            from public.app_community_reactions r
           where r.post_id = p_post
           group by r.emoji) x;
$$;


-- ── Za aplikaciju (authenticated) ────────────────────────────────────────────

/**
 * Poruke, najnovije prve, po p_limit; p_before = created_at najstarije koju
 * aplikacija već ima (za starije). { status, posts: [{ id, body, created_at,
 * reactions }], more }.
 */
create or replace function public.app_community_feed(p_before timestamptz default null, p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  v_uid   uuid := auth.uid();
  v_limit integer := greatest(1, least(coalesce(p_limit, 30), 100));
begin
  if v_uid is null then
    return jsonb_build_object('status', 'forbidden');
  end if;
  return (
    with page as (
      select p.id, p.body, p.created_at
        from public.app_community_posts p
       where p_before is null or p.created_at < p_before
       order by p.created_at desc
       limit v_limit + 1
    ),
    shown as (
      select * from page order by created_at desc limit v_limit
    )
    select jsonb_build_object(
      'status', 'ok',
      'more', (select count(*) from page) > v_limit,
      'posts', coalesce((select jsonb_agg(jsonb_build_object(
                  'id', s.id, 'body', s.body, 'created_at', s.created_at,
                  'reactions', public.app_community_reactions_of(s.id, v_uid))
                  order by s.created_at desc)
                from shown s), '[]'::jsonb))
  );
end; $$;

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


-- ── Za admin panel (/zajednica) ──────────────────────────────────────────────

/** Poslednje poruke sa brojem reakcija, i koliko naloga ima aplikacija. */
create or replace function public.admin_community_posts(p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('status', 'forbidden');
  end if;
  return jsonb_build_object(
    'status', 'ok',
    'accounts', (select count(*) from public.app_accounts),
    'posts', coalesce((select jsonb_agg(jsonb_build_object(
                'id', p.id, 'body', p.body, 'created_at', p.created_at,
                'reactions', public.app_community_reactions_of(p.id, null),
                'people', (select count(distinct r.user_id) from public.app_community_reactions r where r.post_id = p.id))
                order by p.created_at desc)
              from (select * from public.app_community_posts
                     order by created_at desc
                     limit greatest(1, least(coalesce(p_limit, 50), 200))) p), '[]'::jsonb));
end; $$;

/** Nova poruka; vraća { status, id }. */
create or replace function public.admin_community_post(p_body text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_body text := trim(coalesce(p_body, ''));
  v_id   uuid;
begin
  if not public.is_admin() then
    return jsonb_build_object('status', 'forbidden');
  end if;
  if length(v_body) not between 1 and 2000 then
    return jsonb_build_object('status', 'invalid');
  end if;
  insert into public.app_community_posts (body, author_id) values (v_body, auth.uid())
  returning id into v_id;
  return jsonb_build_object('status', 'ok', 'id', v_id);
end; $$;

/** Briše poruku (i njene reakcije). */
create or replace function public.admin_community_delete(p_id uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('status', 'forbidden');
  end if;
  delete from public.app_community_posts where id = p_id;
  return jsonb_build_object('status', case when found then 'ok' else 'not_found' end);
end; $$;


-- ── Ko sme šta da pozove ─────────────────────────────────────────────────────

revoke all on function public.app_community_reactions_of(uuid, uuid)  from public, anon, authenticated;
revoke all on function public.app_community_feed(timestamptz, integer) from public, anon;
revoke all on function public.app_community_react(uuid, text)         from public, anon;
revoke all on function public.admin_community_posts(integer)          from public, anon;
revoke all on function public.admin_community_post(text)              from public, anon;
revoke all on function public.admin_community_delete(uuid)            from public, anon;

grant execute on function public.app_community_feed(timestamptz, integer) to authenticated;
grant execute on function public.app_community_react(uuid, text)         to authenticated;
grant execute on function public.admin_community_posts(integer)          to authenticated;
grant execute on function public.admin_community_post(text)              to authenticated;
grant execute on function public.admin_community_delete(uuid)            to authenticated;

commit;
