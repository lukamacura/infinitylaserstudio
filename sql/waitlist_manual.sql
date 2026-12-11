-- ─────────────────────────────────────────────────────────────────────────────
-- Ručna lista čekanja (2026-12-11). Zamenjuje automatsku (sql/waitlist.sql,
-- ugašena sa sql/waitlist_off.sql): baza više ništa ne zakazuje sama.
--
-- Klijent kome nijedan termin ne odgovara upiše se iz forme za zakazivanje:
-- dane i vreme kada može da dođe, svoje podatke i da li je već bio/bila na
-- tretmanu ili dolazi prvi put. Osoblje u /cekanje vidi listu redom - prvo oni
-- koji su već bili na tretmanu (prioritet), pa oni koji dolaze prvi put, u
-- okviru svake grupe po vremenu upisa - zove ih i termin zakazuje samo.
--
--   waitlist.returning_client — šta je klijent izabrao: true = već je bio/bila
--   public_waitlist_join(…)   — upis iz forme (anon); samo upisuje, ne zakazuje
--
-- Ostaje iz sql/waitlist.sql: tabela waitlist (status waiting → booked | removed),
-- RLS "admin all" (admin čita i menja redove iz /cekanje). Funkcije automatske
-- liste ostaju u bazi, ali ih niko ne zove (cron i okidači su obrisani).
-- NE pokretati ponovo sql/waitlist.sql: vratio bi automatsko zakazivanje.
--
-- Pokreće se posle sql/waitlist.sql i sql/waitlist_off.sql. Može ponovo.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

alter table public.waitlist
  add column if not exists returning_client boolean not null default false;

-- Redosled liste: prvo oni koji su već bili, pa po vremenu upisa.
drop index if exists public.waitlist_waiting_idx;
create index if not exists waitlist_waiting_idx
  on public.waitlist (location, returning_client desc, created_at) where status = 'waiting';


/**
 * Forma za zakazivanje: upisuje klijenta na listu. Ne zakazuje ništa.
 * ok (id, already?) | invalid_input | too_many (već 3 upisa koja čekaju u ovom studiju)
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
--   select column_name from information_schema.columns
--    where table_name = 'waitlist' and column_name = 'returning_client';          → 1 red
--   select has_function_privilege('anon', 'public.public_waitlist_join(text, text, text, text, text, uuid[], text, text, jsonb, integer, date[], integer, integer, boolean)', 'execute');  → true
--   select has_function_privilege('anon', 'public.public_join_waitlist(text, text, text, text, text, uuid[], text, text, jsonb, integer, date[], integer, integer, boolean)', 'execute');  → false (automatska ostaje ugašena)
--   select count(*) from cron.job where jobname = 'waitlist-tick';                  → 0
--
-- Vraćanje: drop function public.public_waitlist_join(text, text, text, text, text, uuid[], text, text, jsonb, integer, date[], integer, integer, boolean);
--           (kolona returning_client može da ostane - objavljen sajt je ne čita)
