-- ════════════════════════════════════════════════════════════════════════════
-- Mobilna aplikacija (ILS/infinity-app): nalozi klijentkinja i push poruke.
--
--   • app_accounts     - Supabase Auth korisnik (email + 6-cifreni kod) → njeno
--                        ime i, kad se poklopi, njen klijent (clients.id)
--   • app_push_tokens  - Expo push tokeni njenih telefona
--   • app_push_log     - šta je kome poslato (jednom, nikad dvaput)
--
-- Povezivanje sa kartonom: potvrđen email (clients.email_norm) I ime koje se
-- slaže (karton_same_person) - isto pravilo kao kod kartona. Sam email nije
-- dovoljan: mame zakazuju za ćerke sa svog email-a. Kad se ništa ne poklopi,
-- nalog je "gost"; čim osoblje upiše njen email u karton, sledeće otvaranje
-- aplikacije (app_me) ga poveže samo.
--
-- Bezbednost: od sada svako može da napravi Auth nalog. Tabele ovde nemaju
-- nijedan policy - klijentkinja ih čita samo kroz app_* funkcije, koje uvek
-- gledaju auth.uid() i vraćaju isključivo njene podatke. Interne beleške
-- (reservations.notes, kartoni.note) i J/Hz se nikad ne vraćaju.
--
-- Cron: svaki dan u 16:00 UTC (17h zimi, 18h leti) baza pita sajt
-- (/api/app/push-tick) da pošalje podsetnike za sutra i "vreme je za sledeći
-- tretman". Šta se šalje i kome odlučuje baza (app_push_claim), pa je poziv
-- rute bez tajne bezopasan - kao /api/waitlist-notify.
--
-- Zavisi od: sql/kartoni.sql (clients, kartoni, karton_rows, karton_entries,
-- karton_norm_*, karton_same_person), sql/secure_booking_phase1.sql (is_admin),
-- pg_cron i pg_net (već uključeni za sql/waitlist.sql).
-- ════════════════════════════════════════════════════════════════════════════

begin;

-- ── Tabele ───────────────────────────────────────────────────────────────────

create table if not exists public.app_accounts (
  user_id    uuid        primary key references auth.users (id) on delete cascade,
  name       text        not null check (length(trim(name)) between 2 and 80),
  -- set null: karton_merge / karton_delete brišu klijenta; app_me ponovo poveže.
  client_id  uuid        references public.clients (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists app_accounts_client_idx on public.app_accounts (client_id);

create table if not exists public.app_push_tokens (
  token        text        primary key check (token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$'),
  user_id      uuid        not null references auth.users (id) on delete cascade,
  platform     text        not null default 'unknown' check (platform in ('ios', 'android', 'unknown')),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists app_push_tokens_user_idx on public.app_push_tokens (user_id);

create table if not exists public.app_push_log (
  id      bigint      generated always as identity primary key,
  -- null za poruku svima (broadcast)
  user_id uuid        references auth.users (id) on delete cascade,
  kind    text        not null check (kind in ('reminder', 'due', 'broadcast')),
  ref     text        not null,
  note    text,
  sent_at timestamptz not null default now(),
  unique (user_id, kind, ref)
);
create index if not exists app_push_log_kind_idx on public.app_push_log (kind, sent_at desc);

alter table public.app_accounts    enable row level security;
alter table public.app_push_tokens enable row level security;
alter table public.app_push_log    enable row level security;
revoke all on public.app_accounts, public.app_push_tokens, public.app_push_log from anon, authenticated;


-- ── Interno: povezivanje naloga sa klijentom ─────────────────────────────────

/**
 * Njen klijent: isti (potvrđen) email i ime koje može biti njeno. Više
 * poklapanja (retko) - onaj sa najskorijim terminom. Upisuje rezultat u
 * app_accounts, i kad se veza izgubi (osoblje promenilo email).
 */
create or replace function public.app_link(p_user uuid)
returns uuid language plpgsql security definer set search_path to '' as $$
declare
  v_email  text;
  v_name   text;
  v_client uuid;
begin
  select public.karton_norm_email(u.email) into v_email
    from auth.users u
   where u.id = p_user and u.email_confirmed_at is not null;
  select public.karton_norm_name(a.name) into v_name
    from public.app_accounts a where a.user_id = p_user;

  if v_email is not null and coalesce(v_name, '') <> '' then
    select c.id into v_client
      from public.clients c
     where c.email_norm = v_email
       and public.karton_same_person(c.name_norm, v_name)
     order by (select max(r.date) from public.reservations r where r.client_id = c.id) desc nulls last,
              c.created_at desc
     limit 1;
  end if;

  update public.app_accounts
     set client_id = v_client, updated_at = now()
   where user_id = p_user and client_id is distinct from v_client;
  return v_client;
end; $$;


-- ── Za aplikaciju (authenticated) ────────────────────────────────────────────

/**
 * Ko je prijavljen: { status, email, name, linked, gender, last_location }.
 * name = null znači da aplikacija treba da pita "Kako se zoveš?".
 */
create or replace function public.app_me()
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_uid    uuid := auth.uid();
  v_email  text;
  v_name   text;
  v_client uuid;
  v_gender text;
  v_loc    text;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'forbidden');
  end if;
  select u.email into v_email from auth.users u where u.id = v_uid;
  select a.name into v_name from public.app_accounts a where a.user_id = v_uid;

  if v_name is not null then
    v_client := public.app_link(v_uid);
  end if;
  if v_client is not null then
    select c.gender into v_gender from public.clients c where c.id = v_client;
    select kr.location into v_loc
      from public.kartoni k
      join public.karton_rows kr on kr.karton_id = k.id
     where k.client_id = v_client
     order by kr.date desc
     limit 1;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'email', v_email,
    'name', v_name,
    'linked', v_client is not null,
    'gender', v_gender,
    'last_location', v_loc);
end; $$;

/** Prvi put (ili izmena): njeno ime. Vraća isto što i app_me. */
create or replace function public.app_save_name(p_name text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_uid  uuid := auth.uid();
  v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
begin
  if v_uid is null then
    return jsonb_build_object('status', 'forbidden');
  end if;
  -- Bar dva slova, bez email-a: karton_same_person prihvata svako ime sa "@".
  if length(v_name) not between 2 and 80
     or length(regexp_replace(v_name, '[[:space:][:digit:][:punct:]]', '', 'g')) < 2
     or position('@' in v_name) > 0 then
    return jsonb_build_object('status', 'invalid_name');
  end if;

  insert into public.app_accounts (user_id, name) values (v_uid, v_name)
  on conflict (user_id) do update set name = excluded.name, updated_at = now();

  return public.app_me();
end; $$;

/**
 * Njeni tretmani:
 *   upcoming       - termini koji još nisu prošli (s uslugama)
 *   past           - redovi kartona do sada (datum, studio, regije)
 *   region_counts  - koliko tretmana po regiji
 *   next_from/to   - kada joj je sledeći (poslednji + 6 do 8 nedelja), samo
 *                    kad nema zakazan termin
 * Bez J/Hz i bez internih beleški. Pre čitanja ponovo poveže nalog (app_link),
 * pa povlačenje na dole u aplikaciji odmah pokaže karton koji je osoblje povezalo.
 */
create or replace function public.app_treatments()
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  c_next_from constant integer := 42;  -- 6 nedelja (FAQ: "tretmani se rade na 6-8 nedelja")
  c_next_to   constant integer := 56;  -- 8 nedelja (RETURN_WEEKS u lib/infy/brief.ts)
  v_uid    uuid := auth.uid();
  v_now    timestamp := now() at time zone 'Europe/Belgrade';
  v_today  date := (now() at time zone 'Europe/Belgrade')::date;
  v_client uuid;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'forbidden');
  end if;
  -- Ponovo poveže: osoblje je možda upravo upisalo njen email u karton.
  v_client := public.app_link(v_uid);
  if v_client is null then
    return jsonb_build_object(
      'status', 'ok', 'linked', false,
      'upcoming', '[]'::jsonb, 'past', '[]'::jsonb, 'region_counts', '[]'::jsonb,
      'visits', 0, 'last_date', null, 'next_from', null, 'next_to', null);
  end if;

  return (
  with
  up as (
    select r.id, r.date, to_char(r.start_time, 'HH24:MI') as start_time,
           to_char(r.end_time, 'HH24:MI') as end_time, r.location,
           coalesce((select array_agg(s.name order by s.sort_order, s.name)
                       from public.reservation_services rs
                       join public.services s on s.id = rs.service_id
                      where rs.reservation_id = r.id), '{}') as services
      from public.reservations r
     where r.client_id = v_client
       and r.status in ('pending', 'confirmed')
       and r.date + r.end_time > v_now
     order by r.date, r.start_time
     limit 20
  ),
  -- Otkazani i "nije došla" termini nemaju red (karton_sync_reservation ih briše),
  -- pa je svaki red do sada jedan dolazak. Današnji tek kad se termin završi.
  past as (
    select kr.id, kr.date, kr.location,
           coalesce(array_agg(e.region order by e.region) filter (where e.region is not null), '{}') as regions
      from public.kartoni k
      join public.karton_rows kr on kr.karton_id = k.id
      left join public.reservations r on r.id = kr.reservation_id
      left join public.karton_entries e on e.row_id = kr.id
     where k.client_id = v_client
       and (kr.date < v_today or (kr.date = v_today and (r.id is null or r.end_time <= v_now::time)))
     group by kr.id, kr.date, kr.location
  ),
  regions as (
    select x.region, count(*)::integer as n
      from past p cross join lateral unnest(p.regions) as x(region)
     group by x.region
  ),
  latest as (
    select max(p.date) as d from past p
  )
  select jsonb_build_object(
    'status', 'ok',
    'linked', true,
    'upcoming', coalesce((select jsonb_agg(jsonb_build_object(
                  'id', u.id, 'date', u.date, 'start_time', u.start_time, 'end_time', u.end_time,
                  'location', u.location, 'services', to_jsonb(u.services)) order by u.date, u.start_time)
                from up u), '[]'::jsonb),
    'past', coalesce((select jsonb_agg(jsonb_build_object(
              'id', p.id, 'date', p.date, 'location', p.location, 'regions', to_jsonb(p.regions))
              order by p.date desc)
            from (select * from past order by date desc limit 200) p), '[]'::jsonb),
    'region_counts', coalesce((select jsonb_agg(jsonb_build_object('region', g.region, 'n', g.n)
                       order by g.n desc, g.region)
                     from regions g), '[]'::jsonb),
    'visits', (select count(*) from past),
    'last_date', (select d from latest),
    'next_from', case when exists (select 1 from up) then null else (select d + c_next_from from latest) end,
    'next_to',   case when exists (select 1 from up) then null else (select d + c_next_to from latest) end)
  );
end; $$;

/** Telefon javlja svoj Expo push token (pri svakom pokretanju). */
create or replace function public.app_register_push(p_token text, p_platform text default 'unknown')
returns boolean language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or coalesce(p_token, '') !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$' then
    return false;
  end if;
  -- Isti telefon, druga osoba se prijavila: token prelazi na nju.
  insert into public.app_push_tokens (token, user_id, platform)
  values (p_token, v_uid, case when p_platform in ('ios', 'android') then p_platform else 'unknown' end)
  on conflict (token) do update
    set user_id = excluded.user_id, platform = excluded.platform, last_seen_at = now();
  return true;
end; $$;

/** Odjava: ovaj telefon više ne dobija njene poruke. */
create or replace function public.app_unregister_push(p_token text)
returns void language sql security definer set search_path to '' as $$
  delete from public.app_push_tokens where token = p_token and user_id = auth.uid();
$$;


-- ── Za admin panel (/obavestenja) ────────────────────────────────────────────

/** Koliko telefona i naloga ima aplikacija, i poslednje poruke svima. */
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
    'broadcasts', coalesce((select jsonb_agg(jsonb_build_object('note', l.note, 'sent_at', l.sent_at)
                                             order by l.sent_at desc)
                              from (select * from public.app_push_log
                                     where kind = 'broadcast' order by sent_at desc limit 10) l), '[]'::jsonb));
end; $$;


-- ── Za server (service role): ko danas dobija poruku ─────────────────────────

/**
 * Uzima poruke vrste p_kind koje su na redu i u istoj transakciji ih upisuje u
 * app_push_log, pa ih nijedan sledeći poziv ne vraća ponovo. Jedan red po
 * telefonu; najviše p_limit osoba po pozivu (PostgREST vraća do 1000 redova),
 * server zove ponovo dok ne dobije manje od toga.
 *   reminder - potvrđen termin sutra                           (ref: reservation id)
 *   due      - poslednji tretman pre 6 nedelja do 6 meseci, ništa
 *              zakazano posle, nikad "nije došla"                 (ref: id poslednjeg reda kartona)
 */
create or replace function public.app_push_claim(p_kind text, p_limit integer default 500)
returns table (token text, user_id uuid, ref text, title text, body text, data jsonb)
language plpgsql security definer set search_path to '' as $$
declare
  v_today date := (now() at time zone 'Europe/Belgrade')::date;
begin
  if p_kind = 'reminder' then
    return query
    with due as (
      select a.user_id, r.id::text as ref, split_part(a.name, ' ', 1) as first_name,
             to_char(r.start_time, 'HH24:MI') as at,
             case r.location when 'sombor' then 'Sombor' else 'Novi Sad' end as studio
        from public.reservations r
        join public.app_accounts a on a.client_id = r.client_id
       where r.status = 'confirmed' and r.date = v_today + 1
         and exists (select 1 from public.app_push_tokens t where t.user_id = a.user_id)
         and not exists (select 1 from public.app_push_log g
                          where g.user_id = a.user_id and g.kind = 'reminder' and g.ref = r.id::text)
       limit greatest(1, least(coalesce(p_limit, 500), 500))
    ),
    logged as (
      insert into public.app_push_log (user_id, kind, ref)
      select d.user_id, 'reminder', d.ref from due d
      on conflict on constraint app_push_log_user_id_kind_ref_key do nothing
      returning app_push_log.user_id, app_push_log.ref
    )
    select t.token, d.user_id, d.ref,
           format('%s, sutra je tvoj termin ✨', d.first_name),
           format('Vidimo se u %s h, %s.', d.at, d.studio),
           jsonb_build_object('screen', 'tretmani')
      from logged l
      join due d on d.user_id = l.user_id and d.ref = l.ref
      join public.app_push_tokens t on t.user_id = l.user_id;

  elsif p_kind = 'due' then
    return query
    with due as (
      select a.user_id, lr.id::text as ref, split_part(a.name, ' ', 1) as first_name
        from public.app_accounts a
        join public.kartoni k on k.client_id = a.client_id
        join lateral (
          select kr.id, kr.date from public.karton_rows kr
           where kr.karton_id = k.id
           order by kr.date desc, kr.created_at desc
           limit 1
        ) lr on true
       where lr.date between v_today - 183 and v_today - 42
         and not exists (select 1 from public.reservations x
                          where x.client_id = a.client_id and x.status = 'blacklisted')
         and not exists (select 1 from public.reservations x
                          where x.client_id = a.client_id and x.status in ('pending', 'confirmed')
                            and x.date >= v_today)
         and exists (select 1 from public.app_push_tokens t where t.user_id = a.user_id)
         and not exists (select 1 from public.app_push_log g
                          where g.user_id = a.user_id and g.kind = 'due' and g.ref = lr.id::text)
       limit greatest(1, least(coalesce(p_limit, 500), 500))
    ),
    logged as (
      insert into public.app_push_log (user_id, kind, ref)
      select d.user_id, 'due', d.ref from due d
      on conflict on constraint app_push_log_user_id_kind_ref_key do nothing
      returning app_push_log.user_id, app_push_log.ref
    )
    select t.token, d.user_id, d.ref,
           format('%s, vreme je za sledeći tretman', d.first_name),
           'Prošlo je 6 nedelja od poslednjeg. Zakaži sada da rezultat ostane na putu ✨',
           jsonb_build_object('screen', 'index')
      from logged l
      join due d on d.user_id = l.user_id and d.ref = l.ref
      join public.app_push_tokens t on t.user_id = l.user_id;
  end if;
end; $$;

/** pg_cron: pita sajt da pošalje današnje poruke (fire and forget). */
create or replace function public.app_push_kick()
returns void language plpgsql security definer set search_path to '' as $$
begin
  perform net.http_post(
    url                  := 'https://www.infinitylaserstudio.com/api/app/push-tick',
    body                 := '{}'::jsonb,
    headers              := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 30000);
exception when others then
  raise warning 'app_push_kick: %', sqlerrm;
end; $$;


-- ── Ko sme šta da pozove ─────────────────────────────────────────────────────

revoke all on function public.app_link(uuid)                from public, anon, authenticated;
revoke all on function public.app_push_claim(text, integer) from public, anon, authenticated;
revoke all on function public.app_push_kick()               from public, anon, authenticated;
revoke all on function public.app_me()                      from public, anon;
revoke all on function public.app_save_name(text)           from public, anon;
revoke all on function public.app_treatments()              from public, anon;
revoke all on function public.app_register_push(text, text) from public, anon;
revoke all on function public.app_unregister_push(text)     from public, anon;
revoke all on function public.app_push_stats()              from public, anon;

grant execute on function public.app_me()                      to authenticated;
grant execute on function public.app_save_name(text)           to authenticated;
grant execute on function public.app_treatments()              to authenticated;
grant execute on function public.app_register_push(text, text) to authenticated;
grant execute on function public.app_unregister_push(text)     to authenticated;
grant execute on function public.app_push_stats()              to authenticated;
grant execute on function public.app_push_claim(text, integer) to service_role;

commit;

-- Svaki dan u 16:00 UTC: podsetnici za sutra i "vreme je za sledeći tretman".
-- Pokrenuti tek kad je sajt sa /api/app/push-tick objavljen (sve iznad je
-- primenjeno na produkciju 2026-12-04, ovaj red još nije).
select cron.schedule('app-push', '0 16 * * *', 'select public.app_push_kick()');


-- ── Provera posle primene (pokrenuti ručno) ──────────────────────────────────
-- Sada svako može da napravi Auth nalog, pa sve security definer funkcije koje
-- `authenticated` sme da pozove moraju same da proveravaju ko zove. Ovaj upit
-- ih izlistava; svaka admin_* / karton_* / infy_* treba da ima is_admin().
--
-- select p.proname, pg_get_function_identity_arguments(p.oid) as args,
--        position('is_admin' in p.prosrc) > 0 as checks_admin,
--        position('auth.uid' in p.prosrc) > 0 as uses_uid
--   from pg_proc p
--   join pg_namespace n on n.oid = p.pronamespace
--  where n.nspname = 'public' and p.prosecdef
--    and has_function_privilege('authenticated', p.oid, 'execute')
--  order by checks_admin, p.proname;
