-- ════════════════════════════════════════════════════════════════════════════
-- VIP klub u mobilnoj aplikaciji: preporuka drugarici.
--
-- Klijentkinja sa bar 5 završenih tretmana (redovi kartona do danas - isto
-- brojanje kao app_treatments) dobija svoj link /preporuka/<kod>. Drugarica
-- na toj stranici ostavi ime i telefon i dobija ceo prvi tretman besplatno.
-- Prijava ide na listu Upiti (izvor "Drugo", beleška počinje sa "🎁 Preporuka"),
-- pa je studio zove i zakazuje - zakazivanje na sajtu se ne menja.
--
--   • app_referral_codes   - jedan kod po nalogu, pravi se kad postane VIP
--   • app_referral_claims  - prijave drugarica (jedan besplatan tretman po telefonu)
--
-- Besplatan je samo za novu klijentkinju: telefon (ili email) ne sme pripadati
-- kartonu sa ijednim dolaskom, niti potvrđenom terminu koji je već prošao.
--
-- Čisto dodavanje: nijedna postojeća tabela ni funkcija se ne menja (upiti
-- dobija samo nove redove, kao kad ih osoblje upiše ručno).
-- Zavisi od: sql/mobile_app.sql (app_accounts, app_link), sql/upiti.sql,
-- sql/kartoni.sql (karton_norm_phone, karton_norm_email).
-- ════════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.app_referral_codes (
  -- "ana-k7m2p": ime (bez kvačica) + 5 znakova bez 0/O/1/l/i
  code       text        primary key check (code ~ '^[a-z]{1,12}-[2-9a-hjkmnp-z]{5}$'),
  user_id    uuid        not null unique references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.app_referral_claims (
  id         uuid        primary key default gen_random_uuid(),
  code       text        not null references public.app_referral_codes (code) on delete cascade,
  name       text        not null check (length(trim(name)) between 2 and 120),
  phone      text        not null check (length(phone) <= 40),
  phone_norm text        generated always as (public.karton_norm_phone(phone)) stored,
  email      text        check (length(email) <= 200),
  location   text        check (location in ('novi_sad', 'sombor')),
  upit_id    uuid        references public.upiti (id) on delete set null,
  created_at timestamptz not null default now()
);
-- Jedan besplatan prvi tretman po telefonu, bez obzira na to čiji je link.
create unique index if not exists app_referral_claims_phone_idx on public.app_referral_claims (phone_norm);
create index if not exists app_referral_claims_code_idx on public.app_referral_claims (code, created_at);

alter table public.app_referral_codes  enable row level security;
alter table public.app_referral_claims enable row level security;
revoke all on public.app_referral_codes, public.app_referral_claims from anon, authenticated;


-- ── Interno ──────────────────────────────────────────────────────────────────

/** Završeni dolasci klijenta: redovi kartona do danas (današnji tek kad se termin završi). */
create or replace function public.app_visits(p_client uuid)
returns integer language sql stable security definer set search_path to '' as $$
  select count(*)::integer
    from public.kartoni k
    join public.karton_rows kr on kr.karton_id = k.id
    left join public.reservations r on r.id = kr.reservation_id
   where k.client_id = p_client
     and (kr.date < (now() at time zone 'Europe/Belgrade')::date
          or (kr.date = (now() at time zone 'Europe/Belgrade')::date
              and (r.id is null or r.end_time <= (now() at time zone 'Europe/Belgrade')::time)));
$$;

/** Koliko završenih tretmana treba za VIP klub. */
create or replace function public.app_referral_min_visits()
returns integer language sql immutable set search_path to '' as $$ select 5 $$;


-- ── Za aplikaciju (authenticated) ────────────────────────────────────────────

/**
 * Njen VIP status: { status, linked, visits, needed, eligible, code, claims, came }.
 * code se napravi prvi put kad je eligible; claims = koliko drugarica se
 * prijavilo, came = koliko ih je posle prijave i došlo (red u kartonu).
 */
create or replace function public.app_referral()
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  c_alphabet constant text := '23456789abcdefghjkmnpqrstuvwxyz';
  v_uid    uuid := auth.uid();
  v_client uuid;
  v_visits integer := 0;
  v_code   text;
  v_name   text;
  v_try    integer := 0;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'forbidden');
  end if;
  v_client := public.app_link(v_uid);
  if v_client is not null then
    v_visits := public.app_visits(v_client);
  end if;

  select c.code into v_code from public.app_referral_codes c where c.user_id = v_uid;

  if v_code is null and v_visits >= public.app_referral_min_visits() then
    select regexp_replace(translate(lower(split_part(trim(a.name), ' ', 1)), 'čćšžđáàäéèëíìïóòöúùü', 'ccszdaaaeeeiiiooouuu'), '[^a-z]', '', 'g')
      into v_name
      from public.app_accounts a where a.user_id = v_uid;
    v_name := left(coalesce(nullif(v_name, ''), 'infinity'), 12);
    loop
      v_try := v_try + 1;
      v_code := v_name || '-' || (
        select string_agg(substr(c_alphabet, 1 + floor(random() * length(c_alphabet))::integer, 1), '')
          from generate_series(1, 5));
      begin
        insert into public.app_referral_codes (code, user_id) values (v_code, v_uid);
        exit;
      exception when unique_violation then
        -- Isti kod već postoji (ili je drugi poziv upravo napravio njen): proba ponovo.
        select c.code into v_code from public.app_referral_codes c where c.user_id = v_uid;
        exit when v_code is not null;
        if v_try >= 5 then raise; end if;
      end;
    end loop;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'linked', v_client is not null,
    'visits', v_visits,
    'needed', public.app_referral_min_visits(),
    'eligible', v_code is not null,
    'code', v_code,
    'claims', (select count(*) from public.app_referral_claims x where x.code = v_code),
    'came', (select count(*) from public.app_referral_claims x
              where x.code = v_code
                and exists (select 1 from public.clients c
                              join public.kartoni k on k.client_id = c.id
                              join public.karton_rows kr on kr.karton_id = k.id
                             where c.phone_norm = x.phone_norm and kr.date >= (x.created_at at time zone 'Europe/Belgrade')::date)));
end; $$;


-- ── Za stranicu /preporuka/<kod> (anon) ──────────────────────────────────────

/** Da li link radi i čije je ime na njemu (samo ime, ništa drugo). */
create or replace function public.referral_public(p_code text)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  v_name text;
begin
  select split_part(trim(a.name), ' ', 1) into v_name
    from public.app_referral_codes c
    join public.app_accounts a on a.user_id = c.user_id
   where c.code = lower(trim(coalesce(p_code, '')));
  if v_name is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok', 'name', v_name);
end; $$;

/**
 * Drugarica se prijavljuje za besplatan prvi tretman. Upisuje prijavu i red na
 * listi Upiti. Status: ok · not_found · invalid · existing_client (već je
 * dolazila) · already_claimed (taj telefon je već iskoristio poklon) · busy.
 */
create or replace function public.referral_claim(p_code text, p_name text, p_phone text, p_email text default null, p_location text default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_code     text := lower(trim(coalesce(p_code, '')));
  v_name     text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_phone    text := trim(coalesce(p_phone, ''));
  v_email    text := nullif(lower(trim(coalesce(p_email, ''))), '');
  v_loc      text := case when p_location in ('novi_sad', 'sombor') then p_location end;
  v_today    date := (now() at time zone 'Europe/Belgrade')::date;
  v_pnorm    text;
  v_enorm    text;
  v_referrer text;
  v_upit     uuid;
begin
  select a.name into v_referrer
    from public.app_referral_codes c
    join public.app_accounts a on a.user_id = c.user_id
   where c.code = v_code;
  if v_referrer is null then
    return jsonb_build_object('status', 'not_found');
  end if;

  v_pnorm := public.karton_norm_phone(v_phone);
  v_enorm := public.karton_norm_email(v_email);
  if length(v_name) not between 2 and 120 or length(v_phone) > 40 or v_pnorm is null
     or length(regexp_replace(v_phone, '\D', '', 'g')) < 8
     or (v_email is not null and (length(v_email) > 200 or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')) then
    return jsonb_build_object('status', 'invalid');
  end if;

  -- Zaštita od zatrpavanja: najviše 10 prijava po linku i 100 ukupno u 24 h.
  if (select count(*) from public.app_referral_claims where code = v_code and created_at > now() - interval '24 hours') >= 10
     or (select count(*) from public.app_referral_claims where created_at > now() - interval '24 hours') >= 100 then
    return jsonb_build_object('status', 'busy');
  end if;

  if exists (select 1 from public.app_referral_claims where phone_norm = v_pnorm) then
    return jsonb_build_object('status', 'already_claimed');
  end if;

  -- Nova klijentkinja: nijedan dolazak u kartonu, nijedan potvrđen termin koji je prošao.
  if exists (select 1 from public.clients c
               join public.kartoni k on k.client_id = c.id
               join public.karton_rows kr on kr.karton_id = k.id
              where c.phone_norm = v_pnorm or (v_enorm is not null and c.email_norm = v_enorm))
     or exists (select 1 from public.reservations r
                 where r.status = 'confirmed' and r.date < v_today
                   and (public.karton_norm_phone(r.customer_phone) = v_pnorm
                        or (v_enorm is not null and public.karton_norm_email(r.customer_email) = v_enorm))) then
    return jsonb_build_object('status', 'existing_client');
  end if;

  insert into public.upiti (name, phone, source, note, location)
  values (v_name, v_phone, 'drugo',
          left(format('🎁 Preporuka iz aplikacije: prvi tretman BESPLATNO (ceo prvi dolazak). Poklon od: %s (kod %s).%s',
                      v_referrer, v_code,
                      case when v_email is not null then ' Email: ' || v_email else '' end), 1000),
          v_loc)
  returning id into v_upit;

  insert into public.app_referral_claims (code, name, phone, email, location, upit_id)
  values (v_code, v_name, v_phone, v_email, v_loc, v_upit);

  return jsonb_build_object('status', 'ok');
exception when unique_violation then
  return jsonb_build_object('status', 'already_claimed');
end; $$;


-- ── Ko sme šta da pozove ─────────────────────────────────────────────────────

revoke all on function public.app_visits(uuid)                               from public, anon, authenticated;
revoke all on function public.app_referral_min_visits()                     from public, anon, authenticated;
revoke all on function public.app_referral()                                from public, anon;
revoke all on function public.referral_public(text)                         from public;
revoke all on function public.referral_claim(text, text, text, text, text)  from public;

grant execute on function public.app_referral()                               to authenticated;
grant execute on function public.referral_public(text)                        to anon, authenticated;
grant execute on function public.referral_claim(text, text, text, text, text) to anon, authenticated;

commit;
