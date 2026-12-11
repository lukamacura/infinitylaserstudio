-- ─────────────────────────────────────────────────────────────────────────────
-- Lista čekanja - ručna (2026-12-11).
--
-- Klijent kome nijedan termin ne odgovara prijavi se iz forme za zakazivanje:
-- dane i vreme kada može da dođe, svoje podatke i da li je već bio/bila na
-- tretmanu ili dolazi prvi put. Studio dobija poruku u Telegram grupi
-- (lib/server/waitlistNotify.ts, preko n8n). Osoblje u /cekanje vidi listu
-- redom - prvo oni koji su već bili na tretmanu, pa oni koji dolaze prvi put,
-- u okviru svake grupe po vremenu prijave - zove ih i termin zakazuje samo.
-- Baza ništa ne zakazuje sama.
--
--   waitlist                — jedna prijava po redu; status waiting → booked | removed
--   public_waitlist_join(…) — upis iz forme (anon); samo upisuje
--
-- Zamenjuje automatsku listu (stari sql/waitlist.sql, ugašen 2026-12-11): ovaj
-- fajl briše sve što je ona ostavila u bazi (cron, okidače, funkcije, red
-- waitlist_queue, kolone za automatsko zakazivanje). Pokreće se posle
-- sql/kartoni.sql (karton_touch). Može ponovo.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create table if not exists public.waitlist (
  id                uuid        primary key default gen_random_uuid(),
  location          text        not null check (location in ('novi_sad', 'sombor')),
  customer_name     text        not null check (length(trim(customer_name)) between 1 and 120),
  customer_email    text        not null check (length(customer_email) <= 200),
  customer_phone    text        not null check (length(customer_phone) <= 40),
  -- Zdravstvena napomena iz forme.
  customer_note     text        check (length(customer_note) <= 1000),
  -- Šta želi - tretmani i cena kako ih je video, kod i napomena za osoblje.
  service_ids       uuid[]      not null check (cardinality(service_ids) between 1 and 20),
  services          jsonb       not null default '[]'::jsonb,
  list_price        integer     check (list_price between 0 and 10000000),
  promo_code        text        check (length(promo_code) <= 60),
  notes             text        check (length(notes) <= 400),
  -- Kada može: ovi dani, početak između from_min i to_min (minuti od ponoći).
  dates             date[]      not null check (cardinality(dates) between 1 and 14),
  from_min          smallint    not null check (from_min between 0 and 1430 and from_min % 10 = 0),
  to_min            smallint    not null check (to_min between 10 and 1440 and to_min % 10 = 0),
  -- "Već sam bio/bila na tretmanu" - zovu se prvi.
  returning_client  boolean     not null default false,
  status            text        not null default 'waiting',
  booked_at         timestamptz,
  skip_reason       text,
  -- Poruka u Telegram grupi: preuzeta (jednom), poslata, ili zašto nije.
  notify_claimed_at timestamptz,
  notify_attempts   smallint    not null default 0,
  notified_at       timestamptz,
  notify_error      text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (to_min > from_min)
);

-- ── Ostaci automatske liste ──────────────────────────────────────────────────
select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'waitlist-tick';

drop trigger if exists reservations_waitlist           on public.reservations;
drop trigger if exists availability_overrides_waitlist on public.availability_overrides;
drop trigger if exists weekly_schedule_waitlist        on public.weekly_schedule;

drop function if exists public.public_join_waitlist(text, text, text, text, text, uuid[], text, text, jsonb, integer, date[], integer, integer, boolean);
drop function if exists public.public_join_waitlist(text, text, text, text, text, uuid[], text, text, jsonb, integer, date[], integer, integer);
drop function if exists public.waitlist_claim_notifications(integer);
drop function if exists public.waitlist_tick();
drop function if exists public.waitlist_kick();
drop function if exists public.waitlist_fill(text, date);
drop function if exists public.waitlist_queue_date(text, date);
drop function if exists public.waitlist_same_person(text, text, text, text, text, text);
drop function if exists public.waitlist_on_reservation();
drop function if exists public.waitlist_on_override();
drop function if exists public.waitlist_on_weekly();
drop table    if exists public.waitlist_queue;

drop index if exists public.waitlist_dates_idx;
drop index if exists public.waitlist_owed_idx;

alter table public.waitlist
  drop column if exists replace_reservation_id,
  drop column if exists reservation_id,
  drop column if exists booked_date,
  drop column if exists booked_time,
  drop column if exists booked_returning,
  drop column if exists replaced_date,
  drop column if exists replaced_time,
  add column if not exists returning_client boolean not null default false;

-- "expired" je postavljala automatika; prošli dani se sada samo prikazuju tako.
update public.waitlist set status = 'removed', skip_reason = coalesce(skip_reason, 'Prošli su svi dani.')
 where status = 'expired';
alter table public.waitlist drop constraint if exists waitlist_status_check;
alter table public.waitlist add constraint waitlist_status_check
  check (status in ('waiting', 'booked', 'removed'));

-- ── Pristup ──────────────────────────────────────────────────────────────────
-- Samo admin čita i menja (/cekanje); upis ide kroz public_waitlist_join, a
-- poruku u Telegram šalje sajt sa service role ključem.
alter table public.waitlist enable row level security;
drop policy if exists "admin all" on public.waitlist;
create policy "admin all" on public.waitlist for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.waitlist from anon;
grant select, update, delete on public.waitlist to authenticated;

drop trigger if exists waitlist_touch on public.waitlist;
create trigger waitlist_touch before update on public.waitlist
  for each row execute function public.karton_touch();

-- Redosled liste: prvo oni koji su već bili, pa po vremenu prijave.
drop index if exists public.waitlist_waiting_idx;
create index waitlist_waiting_idx
  on public.waitlist (location, returning_client desc, created_at) where status = 'waiting';


/**
 * Forma za zakazivanje: upisuje klijenta na listu. Ne zakazuje ništa.
 * ok (id, already?) | invalid_input | too_many (već 3 prijave koje čekaju u ovom studiju)
 */
create or replace function public.public_waitlist_join(
  p_location text, p_name text, p_email text, p_phone text, p_customer_note text,
  p_service_ids uuid[], p_promo_code text, p_notes text, p_services jsonb, p_list_price integer,
  p_dates date[], p_from_min integer, p_to_min integer, p_returning boolean
)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_email    text := trim(coalesce(p_email, ''));
  v_name     text := trim(coalesce(p_name, ''));
  v_phone    text := trim(coalesce(p_phone, ''));
  v_promo    text := nullif(lower(trim(coalesce(p_promo_code, ''))), '');
  v_today    date := (now() at time zone 'Europe/Belgrade')::date;
  v_ids      uuid[];
  v_dates    date[];
  v_count    integer;
  v_services jsonb;
  v_existing uuid;
  v_id       uuid;
begin
  if p_location is null or p_location not in ('novi_sad', 'sombor')
     or p_returning is null
     or length(v_name) = 0 or length(v_name) > 120
     or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or length(v_email) > 200
     or length(regexp_replace(v_phone, '\D', '', 'g')) < 8 or length(v_phone) > 40
     or length(coalesce(p_customer_note, '')) > 1000
     or length(coalesce(p_notes, '')) > 400
     or length(coalesce(v_promo, '')) > 60
     or p_from_min is null or p_to_min is null
     or p_from_min < 0 or p_to_min > 1440 or p_to_min <= p_from_min
     or p_from_min % 10 <> 0 or p_to_min % 10 <> 0
     or (p_list_price is not null and (p_list_price < 0 or p_list_price > 10000000)) then
    return jsonb_build_object('status', 'invalid_input');
  end if;

  select array_agg(distinct x) into v_ids from unnest(p_service_ids) x where x is not null;
  if v_ids is null or cardinality(v_ids) = 0 or cardinality(v_ids) > 20 then
    return jsonb_build_object('status', 'invalid_input');
  end if;
  select count(*) into v_count from public.services where id = any (v_ids) and active;
  if v_count <> cardinality(v_ids) then return jsonb_build_object('status', 'invalid_input'); end if;

  select array_agg(distinct x order by x) into v_dates from unnest(p_dates) x where x is not null;
  if v_dates is null or cardinality(v_dates) = 0 or cardinality(v_dates) > 14
     or v_dates[1] < v_today or v_dates[cardinality(v_dates)] > v_today + 22 then
    return jsonb_build_object('status', 'invalid_input');
  end if;

  -- Tretmani kako ih je klijent video: najviše 20 naziva sa cenama.
  select coalesce(jsonb_agg(jsonb_build_object('name', left(e->>'name', 120), 'price', (e->>'price')::numeric)), '[]'::jsonb)
    into v_services
    from (select e from jsonb_array_elements(
            case when jsonb_typeof(p_services) = 'array' then p_services else '[]'::jsonb end) e
           where jsonb_typeof(e->'name') = 'string' and jsonb_typeof(e->'price') = 'number'
             and (e->>'price')::numeric between 0 and 10000000
           limit 20) s;

  -- Isti upis dvaput (dvostruki klik, ponovno slanje) je isti red.
  select id into v_existing from public.waitlist
   where status = 'waiting' and location = p_location
     and lower(trim(customer_email)) = lower(v_email)
     and dates = v_dates and from_min = p_from_min and to_min = p_to_min
     and service_ids @> v_ids and service_ids <@ v_ids
   limit 1;
  if found then
    update public.waitlist set returning_client = p_returning where id = v_existing;
    return jsonb_build_object('status', 'ok', 'id', v_existing, 'already', true);
  end if;

  if (select count(*) from public.waitlist
       where status = 'waiting' and location = p_location
         and lower(trim(customer_email)) = lower(v_email)
         and (select max(x) from unnest(dates) x) >= v_today) >= 3 then
    return jsonb_build_object('status', 'too_many');
  end if;

  insert into public.waitlist (location, customer_name, customer_email, customer_phone, customer_note,
    service_ids, promo_code, notes, services, list_price, dates, from_min, to_min, returning_client)
  values (p_location, v_name, v_email, v_phone, nullif(trim(coalesce(p_customer_note, '')), ''),
    v_ids, v_promo, nullif(trim(coalesce(p_notes, '')), ''), v_services, p_list_price,
    v_dates, p_from_min, p_to_min, p_returning)
  returning id into v_id;

  return jsonb_build_object('status', 'ok', 'id', v_id);
end; $$;

revoke execute on function public.public_waitlist_join(text, text, text, text, text, uuid[], text, text, jsonb, integer, date[], integer, integer, boolean)
  from public;
grant  execute on function public.public_waitlist_join(text, text, text, text, text, uuid[], text, text, jsonb, integer, date[], integer, integer, boolean)
  to anon, authenticated;

commit;

-- Provera posle primene:
--   select has_function_privilege('anon', 'public.public_waitlist_join(text, text, text, text, text, uuid[], text, text, jsonb, integer, date[], integer, integer, boolean)', 'execute');  → true
--   select count(*) from pg_proc where proname like 'waitlist\_%' or proname = 'public_join_waitlist';  → 0
--   select to_regclass('public.waitlist_queue');                                    → null
--   select count(*) from cron.job where jobname = 'waitlist-tick';                  → 0
