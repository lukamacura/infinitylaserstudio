-- ─────────────────────────────────────────────────────────────────────────────
-- Lista čekanja (waitlist). A client who finds no time that suits them writes
-- down when it would: one or more days and the window the treatment may start
-- in. When a term in that window frees up, the first one written in gets it -
-- booked automatically, exactly like a booking from the site, and the usual
-- confirmation email goes out.
--
--   waitlist                 — one row per request (written by the booking modal)
--   public_join_waitlist(…)  — the modal's call: checks and saves a request
--   waitlist_queue           — days where a term may have freed up, waiting for the tick
--   waitlist_fill(loc, day)  — gives that day's free terms to the waiting, first come first served
--   waitlist_tick()          — pg_cron, every minute: fills the queued days, closes
--                              the requests whose days have all passed, then asks
--                              the site to email them (POST /api/waitlist-notify,
--                              through pg_net)
--   waitlist_claim_notifications(n) — the site's route takes the ones owed an email
--   waitlist_same_person(…)  — one client: same email or phone, under a name that fits
--
-- What frees a term: a reservation cancelled, blacklisted, deleted, moved or
-- shortened (trigger on reservations), or working hours added (triggers on
-- weekly_schedule and availability_overrides). The trigger only notes the day;
-- the tick fills it a minute or more later, so a cancellation undone at once
-- (wrong click in the admin) never hands the term away.
--
-- The booking itself is public_create_booking - the same checks as the site
-- (working hours per laser, free laser, promo codes, package capacity), the
-- same duration, the same row. When a term is handed out:
--   * it starts at least 3 hours from now, so the client has time to see the email;
--   * at night (21h–7h) nothing before 10h the next morning - nobody reads email
--     at midnight for an 8 o'clock treatment;
--   * cancelling it follows the usual rule (sql/client_cancel.sql): free until
--     24 h before, 50% after that - the client chose those days themselves.
--
-- A client who already has a term at the studio when writing in chooses: the
-- freed term replaces it (moved - the old one is cancelled in the same step,
-- and its promo code carries over when the request has none), or both are kept.
--
-- One client, one term from the list: whoever books anything after writing in
-- (here or in the other studio) no longer waits, and a term from the list
-- closes their other requests. "One client" is the same email or phone, under
-- a name that fits - mothers book for daughters from their own email.
--
-- Requests whose days have all passed close the next morning (9h) with a short
-- email: no term freed up, book or write in again.
--
-- Run after sql/kartoni.sql (karton_norm_*, karton_same_person). Safe to run again.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create table if not exists public.waitlist (
  id                uuid        primary key default gen_random_uuid(),
  location          text        not null check (location in ('novi_sad', 'sombor')),
  customer_name     text        not null check (length(trim(customer_name)) between 1 and 120),
  customer_email    text        not null check (length(customer_email) <= 200),
  customer_phone    text        not null check (length(customer_phone) <= 40),
  customer_note     text        check (length(customer_note) <= 1000),
  -- What to book - exactly what public_create_booking takes.
  service_ids       uuid[]      not null check (cardinality(service_ids) between 1 and 20),
  promo_code        text        check (length(promo_code) <= 60),
  notes             text        check (length(notes) <= 400),
  -- The treatments and the regular price as the client saw them - for the email.
  services          jsonb       not null default '[]'::jsonb,
  list_price        integer     check (list_price between 0 and 10000000),
  -- When it suits them: these days, a start between from_min and to_min (minutes from midnight).
  dates             date[]      not null check (cardinality(dates) between 1 and 14),
  from_min          smallint    not null check (from_min between 0 and 1430 and from_min % 10 = 0),
  to_min            smallint    not null check (to_min between 10 and 1440 and to_min % 10 = 0),
  -- waiting → booked (got a term) | removed (by the admin, or booked on their own) | expired (every day passed)
  status            text        not null default 'waiting',
  -- The term they already had, to be cancelled when this one is booked (they chose "move").
  replace_reservation_id uuid   references public.reservations (id) on delete set null,
  reservation_id    uuid        references public.reservations (id) on delete set null,
  booked_at         timestamptz,
  booked_date       date,
  booked_time       time,
  booked_returning  boolean,
  -- The term cancelled for this one (a move) - for the email and the admin.
  replaced_date     date,
  replaced_time     time,
  -- Why a free term was not given to them (a full package month, a used-up package...),
  -- or why they were taken off. For the admin.
  skip_reason       text,
  -- The email (booked: the confirmation; expired: "no term freed up"): claimed by
  -- the route, then sent (or given up after 5 tries).
  notify_claimed_at timestamptz,
  notify_attempts   smallint    not null default 0,
  notified_at       timestamptz,
  notify_error      text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (to_min > from_min)
);

-- A database that ran the first version of this file: what came since.
alter table public.waitlist
  add column if not exists replace_reservation_id uuid references public.reservations (id) on delete set null,
  add column if not exists replaced_date date,
  add column if not exists replaced_time time;
alter table public.waitlist drop constraint if exists waitlist_status_check;
alter table public.waitlist add constraint waitlist_status_check
  check (status in ('waiting', 'booked', 'removed', 'expired'));

create index if not exists waitlist_waiting_idx on public.waitlist (location, created_at) where status = 'waiting';
create index if not exists waitlist_dates_idx   on public.waitlist using gin (dates);
drop index if exists public.waitlist_notify_idx;
create index if not exists waitlist_owed_idx    on public.waitlist (updated_at)
  where status in ('booked', 'expired') and notified_at is null;

alter table public.waitlist enable row level security;
drop policy if exists "admin all" on public.waitlist;
create policy "admin all" on public.waitlist for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.waitlist from anon;
grant select, update, delete on public.waitlist to authenticated;

drop trigger if exists waitlist_touch on public.waitlist;
create trigger waitlist_touch before update on public.waitlist
  for each row execute function public.karton_touch();

-- Days to look at again. One row per studio-day; noted again = the wait starts over.
create table if not exists public.waitlist_queue (
  location  text        not null,
  date      date        not null,
  queued_at timestamptz not null default now(),
  primary key (location, date)
);
alter table public.waitlist_queue enable row level security;
revoke all on public.waitlist_queue from anon, authenticated;


/**
 * One client: the same email or the same phone, under a name that fits
 * (the kartoni rules - placeholder emails like the studio's own never match).
 * The name matters: a mother books her daughter from her own email.
 */
create or replace function public.waitlist_same_person(
  a_email text, a_phone text, a_name text, b_email text, b_phone text, b_name text
)
returns boolean language sql stable set search_path to '' as $$
  select coalesce(
    (public.karton_norm_email(a_email) = public.karton_norm_email(b_email)
       or public.karton_norm_phone(a_phone) = public.karton_norm_phone(b_phone))
    and public.karton_same_person(public.karton_norm_name(a_name), public.karton_norm_name(b_name)),
    false);
$$;


/** Note a studio-day for the next tick - only when someone waits for it. */
create or replace function public.waitlist_queue_date(p_location text, p_date date)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if p_location is null or p_date is null
     or p_date < (now() at time zone 'Europe/Belgrade')::date then
    return;
  end if;
  if exists (select 1 from public.waitlist w
              where w.status = 'waiting' and w.location = p_location and p_date = any (w.dates)) then
    insert into public.waitlist_queue (location, date) values (p_location, p_date)
    on conflict (location, date) do update set queued_at = excluded.queued_at;
  end if;
end; $$;


/**
 * Gives a studio-day's free terms to the waiting, in the order they wrote in.
 * Each one gets the earliest start in their window that public_create_booking
 * accepts. Returns how many were booked.
 */
create or replace function public.waitlist_fill(p_location text, p_date date)
returns integer language plpgsql security definer set search_path to '' as $$
declare
  -- Minutes between now and the earliest term handed out - time to read the email.
  c_lead       constant integer := 180;
  -- At night the earliest term is the next morning's c_morning.
  c_night_from constant time    := '21:00';
  c_night_to   constant time    := '07:00';
  c_morning    constant time    := '10:00';
  -- A move must change the start by at least this many minutes on the same day.
  c_apart      constant integer := 60;
  v_now     timestamp := now() at time zone 'Europe/Belgrade';
  v_today   date      := (now() at time zone 'Europe/Belgrade')::date;
  v_first   timestamp := (now() at time zone 'Europe/Belgrade') + make_interval(mins => c_lead);
  v_booked  integer := 0;
  w         public.waitlist%rowtype;
  v_old     public.reservations%rowtype;
  v_old_min integer;
  v_from    integer;
  v_m       integer;
  v_start   time;
  v_id      uuid;
  v_res     jsonb;
  v_status  text;
  v_promo   text;
  v_note    text;
begin
  if v_now::time >= c_night_from then
    v_first := greatest(v_first, (v_today + 1) + c_morning);
  elsif v_now::time < c_night_to then
    v_first := greatest(v_first, v_today + c_morning);
  end if;

  if p_location is null or p_date is null or p_date < v_today then return 0; end if;
  if p_date < v_first::date then return 0; end if;

  -- The same per-day lock as a booking from the site: nobody books this day meanwhile.
  perform pg_advisory_xact_lock(hashtextextended('ils_booking:' || p_location || ':' || p_date::text, 0));

  for w in
    select * from public.waitlist
     where status = 'waiting' and location = p_location and p_date = any (dates)
     order by created_at, id
  loop
    -- Closed meanwhile - by a term handed to the same client a moment ago.
    if not exists (select 1 from public.waitlist where id = w.id and status = 'waiting') then
      continue;
    end if;

    -- Booked something since writing in (here or in the other studio): they no longer wait.
    if exists (select 1 from public.reservations r
                where r.status in ('pending', 'confirmed')
                  and r.created_at > w.created_at
                  and r.date >= v_today
                  and public.waitlist_same_person(w.customer_email, w.customer_phone, w.customer_name,
                                                  r.customer_email, r.customer_phone, r.customer_name)) then
      update public.waitlist
         set status = 'removed', skip_reason = 'Zakazao/la drugi termin posle upisa na listu.'
       where id = w.id;
      continue;
    end if;

    -- The term this one replaces, while it is still on and still ahead.
    v_old := null;
    v_old_min := null;
    if w.replace_reservation_id is not null then
      select * into v_old from public.reservations r
       where r.id = w.replace_reservation_id
         and r.status in ('pending', 'confirmed')
         and (r.date + r.start_time) > v_now;
      if v_old.id is not null then
        v_old_min := extract(hour from v_old.start_time)::int * 60 + extract(minute from v_old.start_time)::int;
      end if;
    end if;

    v_from := w.from_min;
    if p_date = v_first::date then
      v_from := greatest(v_from,
        (ceil((extract(hour from v_first)::int * 60 + extract(minute from v_first)::int
               + case when extract(second from v_first) > 0 then 1 else 0 end) / 10.0) * 10)::int);
    end if;

    v_id := gen_random_uuid();
    v_m := v_from;
    while v_m <= least(w.to_min, 1420) loop
      v_start := make_time(v_m / 60, v_m % 60, 0);
      if v_old.id is not null and v_old.date = p_date and abs(v_m - v_old_min) < c_apart then
        null;  -- (nearly) the time they already have - no move
      -- Cheap first look: some laser free (and working) for those ten minutes at all -
      -- their own old term counts as free, it goes when this one is booked.
      elsif public.free_laser(p_location, p_date, v_start, v_start + interval '10 minutes', v_old.id) is not null then
        v_promo := coalesce(w.promo_code, v_old.promo_code);
        v_note := left('Lista čekanja: zakazano automatski kad se termin oslobodio'
                       || case when v_old.id is not null
                            then ' · zamenio termin ' || to_char(v_old.date, 'FMDD.FMMM.') || ' u ' || to_char(v_old.start_time, 'HH24:MI')
                                 || case when w.promo_code is null and v_old.promo_code is not null
                                      then ' (preuzet kod ' || v_old.promo_code || ')' else '' end
                            else '' end
                       || coalesce(' · ' || nullif(trim(w.notes), ''), ''), 500);
        v_status := null;
        begin
          -- A move: the old term goes first, so its package session, gift box or
          -- first-visit status is free for the new one. Undone below if the new
          -- one is refused.
          if v_old.id is not null then
            update public.reservations
               set status = 'cancelled',
                   notes  = concat_ws(' · ', nullif(trim(coalesce(notes, '')), ''),
                              'Otkazano ' || to_char(v_now, 'FMDD.FMMM. HH24:MI')
                              || ': klijent je sa liste čekanja dobio termin '
                              || to_char(p_date, 'FMDD.FMMM.') || ' u ' || to_char(v_start, 'HH24:MI'))
             where id = v_old.id;
          end if;
          v_res := public.public_create_booking(
            v_id, w.customer_name, w.customer_email, w.customer_phone, w.customer_note,
            p_date, v_start, w.service_ids, v_promo, v_note, w.location);
          v_status := v_res->>'status';
          if v_status is distinct from 'ok' then
            raise exception using errcode = 'WL001', message = 'waitlist: not booked';
          end if;
        exception when sqlstate 'WL001' then
          null;  -- the old term stays as it was
        end;

        if v_status = 'ok' then
          update public.waitlist
             set status = 'booked', reservation_id = v_id, booked_at = now(),
                 booked_date = p_date, booked_time = v_start,
                 booked_returning = coalesce((v_res->>'returning')::boolean, false),
                 replaced_date = v_old.date, replaced_time = v_old.start_time,
                 skip_reason = null
           where id = w.id;
          -- One term from the list per client: their other requests are done.
          update public.waitlist o
             set status = 'removed',
                 skip_reason = 'Dobio/la termin sa liste čekanja: '
                   || to_char(p_date, 'FMDD.FMMM.') || ' u ' || to_char(v_start, 'HH24:MI') || '.'
           where o.status = 'waiting' and o.id <> w.id
             and public.waitlist_same_person(w.customer_email, w.customer_phone, w.customer_name,
                                             o.customer_email, o.customer_phone, o.customer_name);
          v_booked := v_booked + 1;
          exit;
        elsif v_status in ('slot_taken', 'too_late') then
          null;  -- not here - the next start
        else
          -- The term is free but their booking would be refused (a full package
          -- month, a used-up package, a student code after a first visit...).
          -- They keep waiting; the admin sees why.
          update public.waitlist
             set skip_reason = case v_res->>'reason'
                   when 'bundles_full'      then 'Oslobodio se termin, ali su paketi za taj mesec popunjeni.'
                   when 'bundle_used'       then 'Oslobodio se termin, ali su svi tretmani iz paketa već zakazani.'
                   when 'student_not_first' then 'Oslobodio se termin, ali studentski popust važi samo za prvi tretman.'
                   when 'gift_invalid'      then 'Oslobodio se termin, ali poklon paketić više ne važi.'
                   when 'gift_used'         then 'Oslobodio se termin, ali je poklon paketić već iskorišćen.'
                   else 'Oslobodio se termin, ali zakazivanje nije prošlo (' || coalesce(v_status, '?') || ').'
                 end
           where id = w.id;
          exit;
        end if;
      end if;
      v_m := v_m + 10;
    end loop;
  end loop;

  return v_booked;
end; $$;


/** Asks the site to send the emails owed (fire and forget, after commit). */
create or replace function public.waitlist_kick()
returns void language plpgsql security definer set search_path to '' as $$
begin
  perform net.http_post(
    url                  := 'https://www.infinitylaserstudio.com/api/waitlist-notify',
    body                 := '{}'::jsonb,
    headers              := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 15000);
exception when others then
  raise warning 'waitlist_kick: %', sqlerrm;
end; $$;


/**
 * pg_cron, every minute. Fills the days noted at least a minute ago; from 9h
 * closes the requests whose days have all passed; then - when someone is
 * still owed an email - asks the site to send it.
 */
create or replace function public.waitlist_tick()
returns void language plpgsql security definer set search_path to '' as $$
declare
  q record;
  v_now timestamp := now() at time zone 'Europe/Belgrade';
begin
  for q in
    delete from public.waitlist_queue
     where queued_at <= now() - interval '1 minute'
    returning location, date
  loop
    begin
      perform public.waitlist_fill(q.location, q.date);
    exception when others then
      raise warning 'waitlist_fill(%, %) failed: %', q.location, q.date, sqlerrm;
    end;
  end loop;

  -- In the morning, so the "no term freed up" email is read.
  if v_now::time >= '09:00' then
    update public.waitlist
       set status = 'expired', skip_reason = 'Prošli su svi dani - termin se nije oslobodio.'
     where status = 'waiting'
       and (select max(x) from unnest(dates) x) < v_now::date;
  end if;

  if exists (select 1 from public.waitlist
              where status in ('booked', 'expired') and notified_at is null and notify_attempts < 5
                and updated_at > now() - interval '2 days'
                and (notify_claimed_at is null or notify_claimed_at < now() - interval '2 minutes')) then
    perform public.waitlist_kick();
  end if;
end; $$;


/**
 * For /api/waitlist-notify (service role only): the requests still owed an
 * email, each taken by one caller at a time.
 *   kind 'booked'  - the confirmation, sent to the reservation's own address;
 *   kind 'expired' - "no term freed up", to the address written in.
 */
drop function if exists public.waitlist_claim_notifications(integer);
create function public.waitlist_claim_notifications(p_limit integer default 10)
returns table (
  id uuid, kind text, reservation_id uuid, customer_email text, customer_name text, location text,
  res_date date, res_start time, res_status text, services jsonb, list_price integer,
  booked_returning boolean, replaced_date date, replaced_time time,
  dates date[], from_min smallint, to_min smallint
)
language sql security definer set search_path to '' as $$
  with picked as (
    select w.id
      from public.waitlist w
     where w.status in ('booked', 'expired') and w.notified_at is null and w.notify_attempts < 5
       and (w.notify_claimed_at is null or w.notify_claimed_at < now() - interval '2 minutes')
     order by w.updated_at
     limit least(greatest(coalesce(p_limit, 10), 1), 50)
       for update skip locked
  ), claimed as (
    update public.waitlist w
       set notify_claimed_at = now(), notify_attempts = w.notify_attempts + 1
      from picked
     where w.id = picked.id
    returning w.id, w.status, w.reservation_id, w.customer_email, w.customer_name, w.location,
              w.services, w.list_price, w.booked_returning, w.replaced_date, w.replaced_time,
              w.dates, w.from_min, w.to_min
  )
  select c.id, c.status, c.reservation_id,
         case when c.status = 'booked' then r.customer_email else c.customer_email end,
         c.customer_name, c.location,
         r.date, r.start_time, r.status,
         c.services, c.list_price, coalesce(c.booked_returning, false),
         c.replaced_date, c.replaced_time, c.dates, c.from_min, c.to_min
    from claimed c
    left join public.reservations r on r.id = c.reservation_id;
$$;


/**
 * The booking modal: write a client onto the list. Same checks as a booking.
 * ok (id) | invalid_input | too_many (already 3 waiting at this studio)
 * | has_booking (they already have a term here: ask again with p_replace -
 *   true: the freed term replaces it, false: both are kept).
 * The days are looked at by the next tick, so a term that is free right now
 * is booked within a couple of minutes.
 */
drop function if exists public.public_join_waitlist(text, text, text, text, text, uuid[], text, text, jsonb, integer, date[], integer, integer);
create or replace function public.public_join_waitlist(
  p_location text, p_name text, p_email text, p_phone text, p_customer_note text,
  p_service_ids uuid[], p_promo_code text, p_notes text, p_services jsonb, p_list_price integer,
  p_dates date[], p_from_min integer, p_to_min integer, p_replace boolean default null
)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_email   text := trim(coalesce(p_email, ''));
  v_name    text := trim(coalesce(p_name, ''));
  v_phone   text := trim(coalesce(p_phone, ''));
  v_promo   text := nullif(lower(trim(coalesce(p_promo_code, ''))), '');
  v_now     timestamp := now() at time zone 'Europe/Belgrade';
  v_today   date := (now() at time zone 'Europe/Belgrade')::date;
  v_ids     uuid[];
  v_dates   date[];
  v_count   integer;
  v_services jsonb;
  v_existing uuid;
  v_upcoming uuid;
  v_id      uuid;
  d         date;
begin
  if p_location is null or p_location not in ('novi_sad', 'sombor')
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

  -- The treatments as shown, cleaned: at most 20 names with prices.
  select coalesce(jsonb_agg(jsonb_build_object('name', left(e->>'name', 120), 'price', (e->>'price')::numeric)), '[]'::jsonb)
    into v_services
    from (select e from jsonb_array_elements(
            case when jsonb_typeof(p_services) = 'array' then p_services else '[]'::jsonb end) e
           where jsonb_typeof(e->'name') = 'string' and jsonb_typeof(e->'price') = 'number'
             and (e->>'price')::numeric between 0 and 10000000
           limit 20) s;

  -- One client, one studio: the same request twice is the same row.
  select id into v_existing from public.waitlist
   where status = 'waiting' and location = p_location
     and lower(trim(customer_email)) = lower(v_email)
     and dates = v_dates and from_min = p_from_min and to_min = p_to_min
     and service_ids @> v_ids and service_ids <@ v_ids
   limit 1;
  if found then
    return jsonb_build_object('status', 'ok', 'id', v_existing, 'already', true);
  end if;

  if (select count(*) from public.waitlist
       where status = 'waiting' and location = p_location
         and lower(trim(customer_email)) = lower(v_email)
         and (select max(x) from unnest(dates) x) >= v_today) >= 3 then
    return jsonb_build_object('status', 'too_many');
  end if;

  -- Their next term at this studio, if they have one: the client says whether
  -- the freed term replaces it or comes on top of it.
  select r.id into v_upcoming
    from public.reservations r
   where r.location = p_location and r.status in ('pending', 'confirmed')
     and (r.date + r.start_time) > v_now
     and public.waitlist_same_person(v_email, v_phone, v_name, r.customer_email, r.customer_phone, r.customer_name)
   order by r.date, r.start_time
   limit 1;
  if v_upcoming is not null and p_replace is null then
    return jsonb_build_object('status', 'has_booking');
  end if;

  insert into public.waitlist (location, customer_name, customer_email, customer_phone, customer_note,
    service_ids, promo_code, notes, services, list_price, dates, from_min, to_min, replace_reservation_id)
  values (p_location, v_name, v_email, v_phone, nullif(trim(coalesce(p_customer_note, '')), ''),
    v_ids, v_promo, nullif(trim(coalesce(p_notes, '')), ''), v_services, p_list_price,
    v_dates, p_from_min, p_to_min, case when p_replace then v_upcoming end)
  returning id into v_id;

  foreach d in array v_dates loop
    perform public.waitlist_queue_date(p_location, d);
  end loop;

  return jsonb_build_object('status', 'ok', 'id', v_id,
    'replaces', v_upcoming is not null and coalesce(p_replace, false));
end; $$;


-- ── What frees a term ────────────────────────────────────────────────────────
-- Never fails the change itself: a problem here only costs the waitlist a look.

create or replace function public.waitlist_on_reservation()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  begin
    if tg_op = 'DELETE' then
      if old.status not in ('cancelled', 'blacklisted') then
        perform public.waitlist_queue_date(old.location, old.date);
      end if;
    elsif old.status not in ('cancelled', 'blacklisted') and (
            new.status in ('cancelled', 'blacklisted')
         or new.date       is distinct from old.date
         or new.start_time is distinct from old.start_time
         or new.end_time   is distinct from old.end_time
         or new.laser      is distinct from old.laser
         or new.location   is distinct from old.location) then
      perform public.waitlist_queue_date(old.location, old.date);
    end if;
  exception when others then
    raise warning 'waitlist_on_reservation: %', sqlerrm;
  end;
  return null;
end; $$;

drop trigger if exists reservations_waitlist on public.reservations;
create trigger reservations_waitlist after update or delete on public.reservations
  for each row execute function public.waitlist_on_reservation();

create or replace function public.waitlist_on_override()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  begin
    if tg_op in ('UPDATE', 'DELETE') then perform public.waitlist_queue_date(old.location, old.date); end if;
    if tg_op in ('INSERT', 'UPDATE') then perform public.waitlist_queue_date(new.location, new.date); end if;
  exception when others then
    raise warning 'waitlist_on_override: %', sqlerrm;
  end;
  return null;
end; $$;

drop trigger if exists availability_overrides_waitlist on public.availability_overrides;
create trigger availability_overrides_waitlist after insert or update or delete on public.availability_overrides
  for each row execute function public.waitlist_on_override();

create or replace function public.waitlist_on_weekly()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  v_today date := (now() at time zone 'Europe/Belgrade')::date;
  d date;
begin
  begin
    for i in 0..22 loop
      d := v_today + i;
      if extract(isodow from d)::int - 1 = new.weekday then
        perform public.waitlist_queue_date(new.location, d);
      end if;
    end loop;
  exception when others then
    raise warning 'waitlist_on_weekly: %', sqlerrm;
  end;
  return null;
end; $$;

drop trigger if exists weekly_schedule_waitlist on public.weekly_schedule;
create trigger weekly_schedule_waitlist after insert or update on public.weekly_schedule
  for each row execute function public.waitlist_on_weekly();


-- ── Who may call what ────────────────────────────────────────────────────────
revoke execute on function public.waitlist_same_person(text, text, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.waitlist_queue_date(text, date)        from public, anon, authenticated;
revoke execute on function public.waitlist_fill(text, date)              from public, anon, authenticated;
revoke execute on function public.waitlist_kick()                        from public, anon, authenticated;
revoke execute on function public.waitlist_tick()                        from public, anon, authenticated;
revoke execute on function public.waitlist_claim_notifications(integer)  from public, anon, authenticated;
revoke execute on function public.waitlist_on_reservation()              from public, anon, authenticated;
revoke execute on function public.waitlist_on_override()                 from public, anon, authenticated;
revoke execute on function public.waitlist_on_weekly()                   from public, anon, authenticated;
grant  execute on function public.waitlist_claim_notifications(integer)  to service_role;
grant  execute on function public.public_join_waitlist(text, text, text, text, text, uuid[], text, text, jsonb, integer, date[], integer, integer, boolean)
  to anon, authenticated;

commit;

-- Every minute: fill the noted days, close the passed ones, send the emails owed.
select cron.schedule('waitlist-tick', '* * * * *', 'select public.waitlist_tick()');
