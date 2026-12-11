-- ════════════════════════════════════════════════════════════════════════════
-- Mobilna aplikacija v2 (ILS/infinity-app): karton u aplikaciji, preporuka
-- drugarici (−10% / −10%) i nove push poruke.
--
--   1. Nalog kao karton - app_accounts dobija telefon, studio, "nikad nije
--      bila", zdravstvenu napomenu i kod drugarice. Karton u admin panelu i
--      dalje nastaje tek pri prvom zakazivanju (kao na sajtu): aplikacija tada
--      šalje napomenu kao customer_note, isto kao polje "Zdravstvena napomena"
--      u formi za zakazivanje na sajtu.
--        app_me                 + phone, location, newcomer, health_note, invite
--        app_save_profile       ime, telefon, studio, zdravstvena napomena, kod drugarice
--        app_set_invite         "Promo kodovi" u aplikaciji: kod drugarice posle registracije
--        app_karton_candidates  "Već sam bila": kartoni sa njenim potvrđenim email-om
--        app_claim_karton       "To sam ja": nalog preuzima ime i telefon kartona
--
--   2. Preporuka - zamenjuje VIP klub (sql/app_referrals.sql). Svaki nalog ima
--      svoj stalni kod (ana-k7m2p, u aplikaciji ANA-K7M2P). Nova klijentkinja
--      ga upiše kao promo kod pri zakazivanju (sajt ili aplikacija) i ima −10%
--      na taj tretman. Kad tretman prođe, vlasnica koda dobija nagradu: svoj
--      kod nagrada-xxxxx za −10% na sledeći tretman, samo za njen email.
--        reservations.promo_code   ref-<kod>      (drugarica, −10%)
--                                  nagrada-xxxxx  (nagrada, −10%)
--        app_referral              njen kod, drugarice i nagrade
--        public_referral_check     polje "Promo kod" na sajtu i u aplikaciji
--        public_create_booking     + grane ref- i nagrada- (na licu mesta, kao
--                                  sql/bundle_capacity.sql: ostatak žive funkcije ostaje)
--      Iskorišćena nagrada se broji iz termina (kao bundle_sessions_left):
--      otkazan termin je vraća.
--
--   3. Push - nove vrste u app_push_claim:
--        soon        nedelju dana pre perioda (lice 3. nedelja, telo 5.)
--        due         sada po regiji: lice posle 4 nedelje, telo posle 6
--                    (isto kao alarm u aplikaciji, src/lib/progress.ts)
--        ref_booked  drugarica je zakazala sa njenim kodom (odmah, preko pg_net)
--        reward      drugarica je bila na tretmanu: nagrada je tu
--
-- Cene: sajt ih računa u lib/pricing.ts (ref- i nagrada- = −10% na
-- pojedinačan tretman). Popusti se ne sabiraju: jedan promo kod po terminu.
--
-- Zavisi od: sql/mobile_app.sql, sql/app_referrals.sql, sql/kartoni.sql,
-- sql/paketici_redeem.sql (živa public_create_booking). Primeniti PRE objave
-- sajta i aplikacije koji šalju nove kodove.
-- ════════════════════════════════════════════════════════════════════════════

begin;

-- ── 1. Nalog kao karton ──────────────────────────────────────────────────────

alter table public.app_accounts
  add column if not exists phone    text    check (phone is null or length(phone) <= 40),
  add column if not exists location text    check (location is null or location in ('novi_sad', 'sombor')),
  -- true: "Nisam nikad bila" pri registraciji; null: nalog iz v1
  add column if not exists newcomer boolean,
  -- "Zdravstvena napomena" (hronične bolesti, alergije, lekovi); ide uz svaki termin iz aplikacije
  add column if not exists health_note text   check (health_note is null or length(health_note) <= 500),
  -- kod drugarice upisan pri registraciji (bez "ref-"); nudi se pri prvom zakazivanju
  add column if not exists invite   text    check (invite is null or invite ~ '^[a-z]{1,12}-[2-9a-hjkmnp-z]{5}$');


-- ── 2. Preporuka: pomoćne funkcije ───────────────────────────────────────────

/** Kod drugarice bez ukrasa: " REF-Ana-K7M2P " → "ana-k7m2p"; null kad nije u tom obliku. */
create or replace function public.app_ref_norm(p text)
returns text language sql immutable set search_path to '' as $$
  select case when c ~ '^[a-z]{1,12}-[2-9a-hjkmnp-z]{5}$' and c !~ '^nagrada-' then c end
    from (select regexp_replace(regexp_replace(lower(trim(coalesce(p, ''))), '\s+', '', 'g'), '^ref-', '') as c) x;
$$;

/**
 * Nova klijentkinja: ni email ni telefon ne pripadaju kartonu sa ijednim
 * dolaskom, niti postoji njen potvrđen termin (prošao ili zakazan).
 * p_except: termin koji se upravo proverava (ponovljen poziv istog zakazivanja).
 */
create or replace function public.app_is_new_client(p_email text, p_phone text, p_except uuid default null)
returns boolean language sql stable security definer set search_path to '' as $$
  with k as (select public.karton_norm_email(p_email) as e, public.karton_norm_phone(p_phone) as p)
  select not exists (
           select 1
             from k, public.clients c
             join public.kartoni ka on ka.client_id = c.id
             join public.karton_rows kr on kr.karton_id = ka.id
            where (k.e is not null and c.email_norm = k.e) or (k.p is not null and c.phone_norm = k.p))
     and not exists (
           select 1
             from k, public.reservations r
            where r.status in ('confirmed', 'pending')
              and r.id is distinct from p_except
              and ((k.e is not null and public.karton_norm_email(r.customer_email) = k.e)
                   or (k.p is not null and public.karton_norm_phone(r.customer_phone) = k.p)));
$$;

/**
 * Da li kod drugarice važi za osobu sa ovim email-om i telefonom.
 * status: ok (code, from) · not_found · own (njen sopstveni) · not_new (već je dolazila)
 */
create or replace function public.app_ref_check(p_code text, p_email text, p_phone text, p_except uuid default null)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  v_code   text := public.app_ref_norm(p_code);
  v_user   uuid;
  v_name   text;
  v_phones text[];
  v_email  text;
  v_e      text := public.karton_norm_email(p_email);
  v_p      text := public.karton_norm_phone(p_phone);
begin
  if v_code is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select c.user_id, a.name,
         array_remove(array[public.karton_norm_phone(a.phone),
                            (select cl.phone_norm from public.clients cl where cl.id = a.client_id)], null)
    into v_user, v_name, v_phones
    from public.app_referral_codes c
    join public.app_accounts a on a.user_id = c.user_id
   where c.code = v_code;
  if v_user is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select public.karton_norm_email(u.email) into v_email from auth.users u where u.id = v_user;

  if (v_e is not null and v_e = v_email) or (v_p is not null and v_p = any (v_phones)) then
    return jsonb_build_object('status', 'own');
  end if;
  if not public.app_is_new_client(p_email, p_phone, p_except) then
    return jsonb_build_object('status', 'not_new');
  end if;
  return jsonb_build_object('status', 'ok', 'code', v_code, 'from', split_part(trim(v_name), ' ', 1));
end; $$;

create table if not exists public.app_referral_rewards (
  code           text        primary key check (code ~ '^nagrada-[2-9a-hjkmnp-z]{5}$'),
  user_id        uuid        not null references auth.users (id) on delete cascade,
  -- termin drugarice koji je doneo nagradu (jedna nagrada po terminu)
  reservation_id uuid        unique references public.reservations (id) on delete set null,
  friend         text,
  created_at     timestamptz not null default now()
);
create index if not exists app_referral_rewards_user_idx on public.app_referral_rewards (user_id, created_at desc);
alter table public.app_referral_rewards enable row level security;
revoke all on public.app_referral_rewards from anon, authenticated;

/** Termin (potvrđen ili stari "pending") koji koristi nagradu; null kad je slobodna. */
create or replace function public.app_reward_booking(p_code text, p_except uuid default null)
returns uuid language sql stable security definer set search_path to '' as $$
  select r.id from public.reservations r
   where lower(trim(r.promo_code)) = lower(trim(p_code))
     and r.status in ('confirmed', 'pending')
     and r.id is distinct from p_except
   order by r.date desc
   limit 1;
$$;

/** Da li nagrada važi za ovaj email. status: ok · not_found · not_yours · used */
create or replace function public.app_reward_check(p_code text, p_email text, p_except uuid default null)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  v_code  text := lower(regexp_replace(coalesce(p_code, ''), '\s+', '', 'g'));
  v_user  uuid;
  v_email text;
begin
  select w.user_id into v_user from public.app_referral_rewards w where w.code = v_code;
  if v_user is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select public.karton_norm_email(u.email) into v_email from auth.users u where u.id = v_user;
  if v_email is null or v_email is distinct from public.karton_norm_email(p_email) then
    return jsonb_build_object('status', 'not_yours');
  end if;
  if public.app_reward_booking(v_code, p_except) is not null then
    return jsonb_build_object('status', 'used');
  end if;
  return jsonb_build_object('status', 'ok', 'code', v_code);
end; $$;

/**
 * Nagrade za termine drugarica koji su prošli: potvrđen termin sa ref-<njen kod>,
 * od juče ili ranije (osoblje ima ceo dan da označi "nije došla"). p_user =
 * samo njene; null = svima (dnevni push). Vraća koliko je novih.
 */
create or replace function public.app_referral_issue(p_user uuid default null)
returns integer language plpgsql security definer set search_path to '' as $$
declare
  c_alphabet constant text := '23456789abcdefghjkmnpqrstuvwxyz';
  v_today date := (now() at time zone 'Europe/Belgrade')::date;
  r       record;
  v_code  text;
  v_try   integer;
  v_n     integer := 0;
begin
  for r in
    select c.user_id, x.id as reservation_id, split_part(trim(x.customer_name), ' ', 1) as friend
      from public.reservations x
      join public.app_referral_codes c on c.code = substr(lower(trim(x.promo_code)), 5)
     where lower(trim(x.promo_code)) like 'ref-%'
       and x.status = 'confirmed'
       and x.date < v_today
       and (p_user is null or c.user_id = p_user)
       and not exists (select 1 from public.app_referral_rewards w where w.reservation_id = x.id)
  loop
    v_try := 0;
    loop
      v_try := v_try + 1;
      v_code := 'nagrada-' || (
        select string_agg(substr(c_alphabet, 1 + floor(random() * length(c_alphabet))::integer, 1), '')
          from generate_series(1, 5));
      begin
        insert into public.app_referral_rewards (code, user_id, reservation_id, friend)
        values (v_code, r.user_id, r.reservation_id, left(r.friend, 40));
        v_n := v_n + 1;
        exit;
      exception when unique_violation then
        -- Drugi poziv ju je upravo upisao, ili se kod ponovio: proba ponovo.
        exit when exists (select 1 from public.app_referral_rewards w where w.reservation_id = r.reservation_id);
        if v_try >= 5 then raise; end if;
      end;
    end loop;
  end loop;
  return v_n;
end; $$;


-- ── 2. Preporuka: za aplikaciju (authenticated) ──────────────────────────────

/**
 * Njen kod i šta je doneo:
 *   { status, code, pct, friends: [{ name, state }], rewards: [{ code, friend, created_at, used }], available }
 * state: booked (zakazala) · came (bila na tretmanu). Kod se napravi prvi put.
 * Bez datuma i telefona drugarica - samo ime i da li je došla.
 */
create or replace function public.app_referral()
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  c_alphabet constant text := '23456789abcdefghjkmnpqrstuvwxyz';
  v_uid   uuid := auth.uid();
  v_today date := (now() at time zone 'Europe/Belgrade')::date;
  v_code  text;
  v_name  text;
  v_try   integer := 0;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'forbidden');
  end if;

  select c.code into v_code from public.app_referral_codes c where c.user_id = v_uid;
  if v_code is null then
    select regexp_replace(translate(lower(split_part(trim(a.name), ' ', 1)), 'čćšžđáàäéèëíìïóòöúùü', 'ccszdaaaeeeiiiooouuu'), '[^a-z]', '', 'g')
      into v_name
      from public.app_accounts a where a.user_id = v_uid;
    if v_name is null then
      -- Nalog još nema karton (ime): kod dobija posle registracije.
      return jsonb_build_object('status', 'ok', 'code', null, 'pct', 10, 'friends', '[]'::jsonb,
                                'rewards', '[]'::jsonb, 'available', 0);
    end if;
    v_name := left(coalesce(nullif(nullif(v_name, ''), 'nagrada'), 'infinity'), 12);
    loop
      v_try := v_try + 1;
      v_code := v_name || '-' || (
        select string_agg(substr(c_alphabet, 1 + floor(random() * length(c_alphabet))::integer, 1), '')
          from generate_series(1, 5));
      begin
        insert into public.app_referral_codes (code, user_id) values (v_code, v_uid);
        exit;
      exception when unique_violation then
        select c.code into v_code from public.app_referral_codes c where c.user_id = v_uid;
        exit when v_code is not null;
        if v_try >= 5 then raise; end if;
      end;
    end loop;
  end if;

  perform public.app_referral_issue(v_uid);

  return (
  with friends as (
    select split_part(trim(x.customer_name), ' ', 1) as name,
           case when x.date < v_today then 'came' else 'booked' end as state,
           x.date
      from public.reservations x
     where lower(trim(x.promo_code)) = 'ref-' || v_code
       and x.status in ('confirmed', 'pending')
     order by x.date desc
     limit 30
  ),
  rewards as (
    select w.code, w.friend, w.created_at, public.app_reward_booking(w.code) is not null as used
      from public.app_referral_rewards w
     where w.user_id = v_uid
     order by w.created_at desc
     limit 30
  )
  select jsonb_build_object(
    'status', 'ok',
    'code', v_code,
    'pct', 10,
    'friends', coalesce((select jsonb_agg(jsonb_build_object('name', f.name, 'state', f.state) order by f.date desc)
                           from friends f), '[]'::jsonb),
    'rewards', coalesce((select jsonb_agg(jsonb_build_object('code', r.code, 'friend', r.friend,
                                                             'created_at', r.created_at, 'used', r.used)
                                          order by r.used, r.created_at)
                           from rewards r), '[]'::jsonb),
    'available', (select count(*) from rewards r where not r.used))
  );
end; $$;


-- ── 2. Preporuka: polje "Promo kod" (anon, authenticated) ────────────────────

/**
 * Provera koda pre zakazivanja, na sajtu i u aplikaciji. Isto pravilo kao
 * public_create_booking, koja ga proverava još jednom.
 *   kind referral: status ok (code, from) · not_found · own · not_new
 *   kind reward:   status ok (code) · not_found · not_yours · used
 */
create or replace function public.public_referral_check(p_code text, p_email text, p_phone text default null)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if lower(trim(coalesce(p_code, ''))) ~ '^nagrada-' then
    return public.app_reward_check(p_code, p_email) || jsonb_build_object('kind', 'reward', 'pct', 10);
  end if;
  return public.app_ref_check(p_code, p_email, p_phone) || jsonb_build_object('kind', 'referral', 'pct', 10);
end; $$;


-- ── 1. Nalog kao karton: za aplikaciju (authenticated) ───────────────────────

/**
 * Ko je prijavljen: { status, email, name, phone, linked, gender, last_location,
 * newcomer, invite }. name = null → aplikacija traži karton (registraciju).
 * invite = { code, from } dok kod drugarice sa registracije još važi.
 */
create or replace function public.app_me()
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_uid    uuid := auth.uid();
  v_email  text;
  v_acc    public.app_accounts%rowtype;
  v_client uuid;
  v_gender text;
  v_loc    text;
  v_phone  text;
  v_invite jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'forbidden');
  end if;
  select u.email into v_email from auth.users u where u.id = v_uid;
  select * into v_acc from public.app_accounts a where a.user_id = v_uid;

  if v_acc.name is not null then
    v_client := public.app_link(v_uid);
  end if;
  v_phone := v_acc.phone;
  if v_client is not null then
    select c.gender, coalesce(v_phone, c.phone) into v_gender, v_phone from public.clients c where c.id = v_client;
    select kr.location into v_loc
      from public.kartoni k
      join public.karton_rows kr on kr.karton_id = k.id
     where k.client_id = v_client
     order by kr.date desc
     limit 1;
  end if;
  if v_acc.invite is not null then
    v_invite := public.app_ref_check(v_acc.invite, v_email, v_phone);
    v_invite := case when v_invite->>'status' = 'ok'
                     then jsonb_build_object('code', v_invite->>'code', 'from', v_invite->>'from') end;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'email', v_email,
    'name', v_acc.name,
    'phone', v_phone,
    'linked', v_client is not null,
    'gender', v_gender,
    'last_location', coalesce(v_loc, v_acc.location),
    'newcomer', coalesce(v_acc.newcomer, false),
    'health_note', v_acc.health_note,
    'invite', v_invite);
end; $$;

/**
 * Karton u aplikaciji: ime i prezime, telefon, studio, zdravstvena napomena i
 * (za novu klijentkinju) kod drugarice. p_invite i p_health_note: null = ne
 * menja se, '' = briše se.
 * status: ok (kao app_me) · invalid_name · invalid_phone · invalid_note ·
 * invite_not_found · invite_own · invite_not_new
 */
create or replace function public.app_save_profile(
  p_name text, p_phone text, p_location text default null, p_newcomer boolean default null, p_invite text default null,
  p_health_note text default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_uid    uuid := auth.uid();
  v_name   text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_phone  text := regexp_replace(trim(coalesce(p_phone, '')), '\s+', ' ', 'g');
  v_note   text := nullif(trim(coalesce(p_health_note, '')), '');
  v_email  text;
  v_invite text;
  v_check  jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'forbidden');
  end if;
  -- Isto pravilo kao app_save_name: bar dva slova, bez email-a.
  if length(v_name) not between 2 and 80
     or length(regexp_replace(v_name, '[[:space:][:digit:][:punct:]]', '', 'g')) < 2
     or position('@' in v_name) > 0 then
    return jsonb_build_object('status', 'invalid_name');
  end if;
  if length(v_phone) > 40 or length(regexp_replace(v_phone, '\D', '', 'g')) not between 8 and 15 then
    return jsonb_build_object('status', 'invalid_phone');
  end if;
  if length(coalesce(v_note, '')) > 500 then
    return jsonb_build_object('status', 'invalid_note');
  end if;

  if p_invite is not null and trim(p_invite) <> '' then
    select u.email into v_email from auth.users u where u.id = v_uid;
    v_check := public.app_ref_check(p_invite, v_email, v_phone);
    if v_check->>'status' <> 'ok' then
      return jsonb_build_object('status', 'invite_' || (v_check->>'status'));
    end if;
    v_invite := v_check->>'code';
  end if;

  insert into public.app_accounts (user_id, name, phone, location, newcomer, invite, health_note)
  values (v_uid, v_name, v_phone, case when p_location in ('novi_sad', 'sombor') then p_location end,
          p_newcomer, v_invite, v_note)
  on conflict (user_id) do update
    set name     = excluded.name,
        phone    = excluded.phone,
        location = coalesce(excluded.location, app_accounts.location),
        newcomer = coalesce(excluded.newcomer, app_accounts.newcomer),
        invite   = case when p_invite is null then app_accounts.invite else excluded.invite end,
        health_note = case when p_health_note is null then app_accounts.health_note else excluded.health_note end,
        updated_at = now();

  return public.app_me();
end; $$;

/**
 * "Promo kodovi" u aplikaciji: kod drugarice upisan posle registracije (pri
 * registraciji se više ne kuca). Isto pravilo kao pri zakazivanju
 * (app_ref_check); važi do prvog tretmana i nudi se pri zakazivanju.
 * p_code '' briše kod.
 * status: ok (kao app_me) · no_profile · invite_not_found · invite_own · invite_not_new
 */
create or replace function public.app_set_invite(p_code text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_uid   uuid := auth.uid();
  v_email text;
  v_phone text;
  v_check jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'forbidden');
  end if;
  select coalesce(a.phone, (select c.phone from public.clients c where c.id = a.client_id)) into v_phone
    from public.app_accounts a where a.user_id = v_uid and a.name is not null;
  if not found then
    return jsonb_build_object('status', 'no_profile');
  end if;

  if trim(coalesce(p_code, '')) = '' then
    update public.app_accounts set invite = null, updated_at = now() where user_id = v_uid;
    return public.app_me();
  end if;

  select u.email into v_email from auth.users u where u.id = v_uid;
  v_check := public.app_ref_check(p_code, v_email, v_phone);
  if v_check->>'status' <> 'ok' then
    return jsonb_build_object('status', 'invite_' || (v_check->>'status'));
  end if;
  update public.app_accounts set invite = v_check->>'code', updated_at = now() where user_id = v_uid;
  return public.app_me();
end; $$;

/**
 * "Već sam bila u studiju": kartoni na njen potvrđen email (mama često zakazuje
 * i za ćerku, pa ih može biti više). Samo ime, kraj broja i broj dolazaka.
 */
create or replace function public.app_karton_candidates()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  v_uid   uuid := auth.uid();
  v_email text;
  v_today date := (now() at time zone 'Europe/Belgrade')::date;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'forbidden');
  end if;
  select public.karton_norm_email(u.email) into v_email
    from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then
    return jsonb_build_object('status', 'ok', 'kartoni', '[]'::jsonb);
  end if;

  return jsonb_build_object('status', 'ok', 'kartoni', coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'phone_end', x.phone_end,
                                        'visits', x.visits, 'last_date', x.last_date)
                     order by x.last_date desc nulls last)
      from (select c.id, c.name,
                   nullif(right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 3), '') as phone_end,
                   (select count(*) from public.kartoni k join public.karton_rows kr on kr.karton_id = k.id
                     where k.client_id = c.id and kr.date <= v_today) as visits,
                   (select max(kr.date) from public.kartoni k join public.karton_rows kr on kr.karton_id = k.id
                     where k.client_id = c.id and kr.date <= v_today) as last_date
              from public.clients c
             where c.email_norm = v_email
             order by last_date desc nulls last
             limit 5) x), '[]'::jsonb));
end; $$;

/** "To sam ja": nalog uzima ime (i telefon) kartona sa njenim email-om. Vraća isto što i app_me. */
create or replace function public.app_claim_karton(p_client uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_uid   uuid := auth.uid();
  v_email text;
  v_name  text;
  v_phone text;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'forbidden');
  end if;
  select public.karton_norm_email(u.email) into v_email
    from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  select left(regexp_replace(trim(c.name), '\s+', ' ', 'g'), 80), c.phone into v_name, v_phone
    from public.clients c
   where c.id = p_client and v_email is not null and c.email_norm = v_email;
  if v_name is null or length(v_name) < 2 then
    return jsonb_build_object('status', 'forbidden');
  end if;

  insert into public.app_accounts (user_id, name, phone, newcomer)
  values (v_uid, v_name, v_phone, false)
  on conflict (user_id) do update
    set name = excluded.name,
        phone = coalesce(excluded.phone, app_accounts.phone),
        newcomer = false,
        updated_at = now();

  return public.app_me();
end; $$;


-- ── 2. public_create_booking: grane nagrada- i ref- ──────────────────────────
-- Samo se dodaju dve grane pre poslednjeg "else" (nepoznat kod) i obaveštenje
-- posle upisa; ostatak žive funkcije ostaje kakav jeste.
do $$
declare
  v_sig text := 'public.public_create_booking(uuid,text,text,text,text,date,time without time zone,uuid[],text,text,text)';
  v_def text := pg_get_functiondef(v_sig::regprocedure);
  v_old text := $q$    else
      return jsonb_build_object('status','invalid_promo');
    end if;
  end if;$q$;
  v_new text := $q$    -- ── nagrada- i ref- : preporuka drugarice (sql/app_v2.sql) ─────────────────
    elsif v_promo ~ '^nagrada-[2-9a-hjkmnp-z]{5}$' then
      -- Jedno zakazivanje po nagradi u isto vreme: ne mogu dva termina da je iskoriste.
      perform pg_advisory_xact_lock(hashtextextended('ils_reward:' || v_promo, 0));
      declare v_chk jsonb; begin
        v_chk := public.app_reward_check(v_promo, v_email, p_id);
        if v_chk->>'status' <> 'ok' then
          return jsonb_build_object('status','invalid_promo','reason','reward_' || (v_chk->>'status'));
        end if;
      end;
    elsif public.app_ref_norm(v_promo) is not null then
      declare v_chk jsonb; begin
        v_chk := public.app_ref_check(v_promo, v_email, v_phone, p_id);
        if v_chk->>'status' <> 'ok' then
          return jsonb_build_object('status','invalid_promo','reason','ref_' || (v_chk->>'status'));
        end if;
        v_promo := 'ref-' || (v_chk->>'code');
      end;
    else
      return jsonb_build_object('status','invalid_promo');
    end if;
  end if;$q$;
  v_old2 text := $q$  insert into public.reservation_services (reservation_id, service_id) select p_id, unnest(v_ids);$q$;
  v_new2 text := $q$  insert into public.reservation_services (reservation_id, service_id) select p_id, unnest(v_ids);
  -- Drugarica je zakazala sa kodom: vlasnica koda odmah dobija poruku (sql/app_v2.sql).
  if v_promo like 'ref-%' then perform public.app_push_kick_events(); end if;$q$;
  v_n integer;
begin
  if position('app_ref_check' in v_def) > 0 then
    raise notice 'public_create_booking already accepts ref-/nagrada- codes - skipped';
    return;
  end if;
  v_n := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  if v_n <> 1 then
    raise exception 'app_v2.sql: last promo else expected once in public_create_booking, found % - nothing changed', v_n;
  end if;
  v_n := (length(v_def) - length(replace(v_def, v_old2, ''))) / length(v_old2);
  if v_n <> 1 then
    raise exception 'app_v2.sql: reservation_services insert expected once in public_create_booking, found % - nothing changed', v_n;
  end if;
  execute replace(replace(v_def, v_old, v_new), v_old2, v_new2);  -- isti potpis: grant-ovi ostaju
end $$;


-- ── 3. Push ──────────────────────────────────────────────────────────────────

alter table public.app_push_log drop constraint if exists app_push_log_kind_check;
alter table public.app_push_log add constraint app_push_log_kind_check
  check (kind in ('reminder', 'due', 'soon', 'ref_booked', 'reward', 'broadcast'));

/**
 * 'face' kad je tog dana (poslednji dolazak) rađena i neka regija lica, inače
 * 'body' - isto pravilo kao nextVisitOf u aplikaciji (src/lib/progress.ts).
 */
create or replace function public.app_area_on(p_karton uuid, p_date date)
returns text language sql stable security definer set search_path to '' as $$
  select case when exists (
           select 1 from public.karton_rows kr
             join public.karton_entries e on e.row_id = kr.id
            where kr.karton_id = p_karton and kr.date = p_date
              and translate(lower(coalesce(e.region, '')), 'čćšžđ', 'ccszd') ~ '(lic|brad|nausnic)')
         then 'face' else 'body' end;
$$;

-- Novija verzija (tekst za "soon", muški rod) je u sql/app_push_texts.sql (primenjen 2026-12-11).
/**
 * Uzima poruke vrste p_kind koje su na redu i u istoj transakciji ih upisuje u
 * app_push_log, pa ih nijedan sledeći poziv ne vraća ponovo (vidi sql/mobile_app.sql).
 *   reminder   - potvrđen termin sutra                               (ref: reservation id)
 *   soon       - nedelju dana pre perioda: lice od 3. nedelje,
 *                telo od 5. posle poslednjeg dolaska                  (ref: id poslednjeg reda kartona)
 *   due        - u periodu: lice od 4. nedelje, telo od 6.            (ref: id poslednjeg reda kartona)
 *                (soon i due: ništa zakazano posle, nikad "nije došla", do 6 meseci)
 *   ref_booked - drugarica je zakazala sa njenim kodom                (ref: reservation id)
 *   reward     - drugarica je bila na tretmanu: nova nagrada          (ref: kod nagrade)
 */
create or replace function public.app_push_claim(p_kind text, p_limit integer default 500)
returns table (token text, user_id uuid, ref text, title text, body text, data jsonb)
language plpgsql security definer set search_path to '' as $$
declare
  v_today date := (now() at time zone 'Europe/Belgrade')::date;
  v_limit integer := greatest(1, least(coalesce(p_limit, 500), 500));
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
       limit v_limit
    ),
    logged as (
      insert into public.app_push_log (user_id, kind, ref)
      select d.user_id, 'reminder', d.ref from due d
      on conflict on constraint app_push_log_user_id_kind_ref_key do nothing
      returning app_push_log.user_id, app_push_log.ref
    )
    select t.token, d.user_id, d.ref,
           format('%s, sutra je tvoj termin ✨', d.first_name),
           format('Vidimo se u %s h, %s. Dan pre obrij regije, a na dan tretmana bez krema i dezodoransa.', d.at, d.studio),
           jsonb_build_object('screen', 'tretmani')
      from logged l
      join due d on d.user_id = l.user_id and d.ref = l.ref
      join public.app_push_tokens t on t.user_id = l.user_id;

  elsif p_kind in ('soon', 'due') then
    return query
    with last_visit as (
      select a.user_id, split_part(a.name, ' ', 1) as first_name, lr.id as row_id, lr.date,
             public.app_area_on(k.id, lr.date) as area,
             -- Regije tog dolaska: aplikacija ih odmah označi u zakazivanju ("zakaži iste").
             (select coalesce(jsonb_agg(distinct trim(e.region)) filter (where coalesce(trim(e.region), '') <> ''), '[]'::jsonb)
                from public.karton_rows kr2
                join public.karton_entries e on e.row_id = kr2.id
               where kr2.karton_id = k.id and kr2.date = lr.date) as regions
        from public.app_accounts a
        join public.kartoni k on k.client_id = a.client_id
        join lateral (
          select kr.id, kr.date from public.karton_rows kr
           where kr.karton_id = k.id and kr.date <= v_today
           order by kr.date desc, kr.created_at desc
           limit 1
        ) lr on true
       where lr.date between v_today - 183 and v_today - 21
         and not exists (select 1 from public.reservations x
                          where x.client_id = a.client_id and x.status = 'blacklisted')
         and not exists (select 1 from public.reservations x
                          where x.client_id = a.client_id and x.status in ('pending', 'confirmed')
                            and x.date >= v_today)
         and exists (select 1 from public.app_push_tokens t where t.user_id = a.user_id)
    ),
    due as (
      select v.user_id, v.row_id::text as ref, v.first_name, v.area, v.regions, v_today - v.date as days
        from last_visit v
       where case p_kind
               -- lice 4 do 6 nedelja, telo 6 do 8; podsetnik nedelju dana ranije
               when 'soon' then v_today - v.date >= case v.area when 'face' then 21 else 35 end
                            and v_today - v.date <  case v.area when 'face' then 28 else 42 end
               else v_today - v.date >= case v.area when 'face' then 28 else 42 end
             end
         and not exists (select 1 from public.app_push_log g
                          where g.user_id = v.user_id and g.kind = p_kind and g.ref = v.row_id::text)
       limit v_limit
    ),
    logged as (
      insert into public.app_push_log (user_id, kind, ref)
      select d.user_id, p_kind, d.ref from due d
      on conflict on constraint app_push_log_user_id_kind_ref_key do nothing
      returning app_push_log.user_id, app_push_log.ref
    )
    select t.token, d.user_id, d.ref,
           case p_kind
             when 'soon' then format('%s, za nedelju dana je vreme za tretman', d.first_name)
             else format('%s, vreme je za sledeći tretman', d.first_name)
           end,
           case p_kind
             when 'soon' then
               format('Tretmani %s se rade na %s nedelja. Zakaži sada da uhvatiš termin koji ti odgovara.',
                      case d.area when 'face' then 'lica' else 'tela' end,
                      case d.area when 'face' then '4 do 6' else '6 do 8' end)
             else
               format('Prošlo je %s %s od poslednjeg tretmana. Zakaži sada da rezultat ostane na putu ✨',
                      d.days / 7, case when (d.days / 7) % 10 between 2 and 4 and (d.days / 7) % 100 not between 12 and 14
                                       then 'nedelje' else 'nedelja' end)
           end,
           jsonb_build_object('screen', 'zakazi', 'regije', d.regions)
      from logged l
      join due d on d.user_id = l.user_id and d.ref = l.ref
      join public.app_push_tokens t on t.user_id = l.user_id;

  elsif p_kind = 'ref_booked' then
    return query
    with due as (
      select c.user_id, x.id::text as ref, split_part(trim(x.customer_name), ' ', 1) as friend
        from public.reservations x
        join public.app_referral_codes c on c.code = substr(lower(trim(x.promo_code)), 5)
       where lower(trim(x.promo_code)) like 'ref-%'
         and x.status in ('pending', 'confirmed') and x.date >= v_today
         and x.created_at > now() - interval '3 days'
         and exists (select 1 from public.app_push_tokens t where t.user_id = c.user_id)
         and not exists (select 1 from public.app_push_log g
                          where g.user_id = c.user_id and g.kind = 'ref_booked' and g.ref = x.id::text)
       limit v_limit
    ),
    logged as (
      insert into public.app_push_log (user_id, kind, ref)
      select d.user_id, 'ref_booked', d.ref from due d
      on conflict on constraint app_push_log_user_id_kind_ref_key do nothing
      returning app_push_log.user_id, app_push_log.ref
    )
    select t.token, d.user_id, d.ref,
           'Drugarica je zakazala sa tvojim kodom 🎉',
           format('%s dolazi na prvi tretman sa −10%%. Kad ga završi, i ti dobijaš −10%% na sledeći.', d.friend),
           jsonb_build_object('screen', 'pokloni')
      from logged l
      join due d on d.user_id = l.user_id and d.ref = l.ref
      join public.app_push_tokens t on t.user_id = l.user_id;

  elsif p_kind = 'reward' then
    perform public.app_referral_issue(null);
    return query
    with due as (
      select w.user_id, w.code as ref, coalesce(nullif(w.friend, ''), 'Drugarica') as friend
        from public.app_referral_rewards w
       where w.created_at > now() - interval '14 days'
         and exists (select 1 from public.app_push_tokens t where t.user_id = w.user_id)
         and not exists (select 1 from public.app_push_log g
                          where g.user_id = w.user_id and g.kind = 'reward' and g.ref = w.code)
       limit v_limit
    ),
    logged as (
      insert into public.app_push_log (user_id, kind, ref)
      select d.user_id, 'reward', d.ref from due d
      on conflict on constraint app_push_log_user_id_kind_ref_key do nothing
      returning app_push_log.user_id, app_push_log.ref
    )
    select t.token, d.user_id, d.ref,
           'Dobila si −10% na sledeći tretman ✨',
           format('%s je bila na tretmanu. Hvala što si je preporučila! Popust se sam uračuna kad zakažeš u aplikaciji.', d.friend),
           jsonb_build_object('screen', 'pokloni')
      from logged l
      join due d on d.user_id = l.user_id and d.ref = l.ref
      join public.app_push_tokens t on t.user_id = l.user_id;
  end if;
end; $$;

/** Odmah šalje poruke koje ne čekaju dnevni krug (ref_booked) - fire and forget, kao app_push_kick. */
create or replace function public.app_push_kick_events()
returns void language plpgsql security definer set search_path to '' as $$
begin
  perform net.http_post(
    url                  := 'https://www.infinitylaserstudio.com/api/app/push-tick',
    body                 := '{"kinds": ["ref_booked"]}'::jsonb,
    headers              := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 30000);
exception when others then
  raise warning 'app_push_kick_events: %', sqlerrm;
end; $$;


-- ── Stari VIP klub ───────────────────────────────────────────────────────────
-- referral_claim (prijava na /preporuka/<kod>) se ovde NE gasi: objavljen sajt
-- je još zove. Gasi se u sql/app_v2_posle_sajta.sql, kad je novi sajt objavljen.


-- ── Ko sme šta da pozove ─────────────────────────────────────────────────────

revoke all on function public.app_ref_norm(text)                                 from public, anon, authenticated;
revoke all on function public.app_is_new_client(text, text, uuid)                from public, anon, authenticated;
revoke all on function public.app_ref_check(text, text, text, uuid)              from public, anon, authenticated;
revoke all on function public.app_reward_booking(text, uuid)                     from public, anon, authenticated;
revoke all on function public.app_reward_check(text, text, uuid)                 from public, anon, authenticated;
revoke all on function public.app_referral_issue(uuid)                           from public, anon, authenticated;
revoke all on function public.app_area_on(uuid, date)                            from public, anon, authenticated;
revoke all on function public.app_push_kick_events()                             from public, anon, authenticated;
revoke all on function public.app_push_claim(text, integer)                      from public, anon, authenticated;
revoke all on function public.app_me()                                           from public, anon;
revoke all on function public.app_referral()                                     from public, anon;
revoke all on function public.app_save_profile(text, text, text, boolean, text, text) from public, anon;
revoke all on function public.app_set_invite(text)                               from public, anon;
revoke all on function public.app_karton_candidates()                            from public, anon;
revoke all on function public.app_claim_karton(uuid)                             from public, anon;
revoke all on function public.public_referral_check(text, text, text)            from public;

grant execute on function public.app_me()                                          to authenticated;
grant execute on function public.app_referral()                                    to authenticated;
grant execute on function public.app_save_profile(text, text, text, boolean, text, text) to authenticated;
grant execute on function public.app_set_invite(text)                              to authenticated;
grant execute on function public.app_karton_candidates()                           to authenticated;
grant execute on function public.app_claim_karton(uuid)                            to authenticated;
grant execute on function public.public_referral_check(text, text, text)           to anon, authenticated;
grant execute on function public.app_push_claim(text, integer)                     to service_role;

commit;


-- ── Provera posle primene (pokrenuti ručno) ──────────────────────────────────
--   select position('app_ref_check' in pg_get_functiondef(
--     'public.public_create_booking(uuid,text,text,text,text,date,time without time zone,uuid[],text,text,text)'::regprocedure)) > 0;
--     → true
--   select public.public_referral_check('nepostojeci-22222', 'neko@primer.com', '0601234567');
--     → {"status": "not_found", "kind": "referral", "pct": 10}
--   Prijavljen nalog (SQL editor: set request.jwt.claims): select public.app_referral();
