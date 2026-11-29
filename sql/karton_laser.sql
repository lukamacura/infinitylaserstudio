-- ─────────────────────────────────────────────────────────────────────────────
-- Kartoni: the laser of every row (2026-11-29).
--
-- Energies only mean something on the machine they were set on, so each row of
-- a card now says which laser it was (Novi Sad: Stari | Novi; Sombor has one).
--
--   1. karton_rows.laser - a row from a booking takes the booking's laser and
--      follows it when the booking moves to the other laser; a row added by
--      hand takes the one picked on the card. Existing rows are filled in from
--      their bookings; rows added by hand get laser 1 (until 2026-11-13 Novi
--      Sad had no other).
--   2. A row can only be on a laser its studio has; a row moved to a studio
--      without that laser takes the studio's first one.
--   3. karton_sync_reservation writes the booking's laser to its row.
--   4. reservations_karton_update also fires on a laser change.
--   5. karton_today also returns the laser's name, where the studio has more
--      than one.
--
-- SAFE WHILE THE CURRENT SITE IS LIVE: the code that is live now never names
-- the column, so its rows simply get laser 1, as all rows have today. Run it
-- BEFORE deploying the code that reads karton_rows.laser.
-- The sync function is replaced only if its live text is the one in
-- sql/kartoni.sql; otherwise the whole file stops and nothing changes.
-- Running the file a second time changes nothing.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

-- 1. The column ────────────────────────────────────────────────────────────────
alter table public.karton_rows add column if not exists laser smallint not null default 1;

-- 2. Only a laser the row's studio has ──────────────────────────────────────────
create or replace function public.karton_rows_laser()
returns trigger language plpgsql set search_path to '' as $$
begin
  if not exists (select 1 from public.lasers l where l.location = new.location and l.laser = new.laser) then
    new.laser := coalesce((select min(l.laser) from public.lasers l where l.location = new.location), 1);
  end if;
  return new;
end; $$;

revoke all on function public.karton_rows_laser() from public, anon;
grant execute on function public.karton_rows_laser() to authenticated, service_role;

drop trigger if exists karton_rows_laser on public.karton_rows;
create trigger karton_rows_laser before insert or update of location, laser on public.karton_rows
  for each row execute function public.karton_rows_laser();

-- Rows from bookings take the booking's laser (where the row is still at the
-- booking's studio - a studio changed on the card keeps its first laser).
update public.karton_rows kr
   set laser = r.laser
  from public.reservations r
 where r.id = kr.reservation_id
   and r.location = kr.location
   and kr.laser is distinct from r.laser;

alter table public.karton_rows drop constraint if exists karton_rows_laser_fkey;
alter table public.karton_rows
  add constraint karton_rows_laser_fkey
  foreign key (location, laser) references public.lasers (location, laser);

-- 3. The booking's laser goes to its row ─────────────────────────────────────────
do $$
begin
  if position(
       'set karton_id = excluded.karton_id, date = excluded.date, location = excluded.location'
       in pg_get_functiondef('public.karton_sync_reservation(uuid)'::regprocedure)) = 0
     and position('laser = excluded.laser'
       in pg_get_functiondef('public.karton_sync_reservation(uuid)'::regprocedure)) = 0 then
    raise exception 'karton_sync_reservation is not the one in sql/kartoni.sql - nothing changed';
  end if;
end $$;

/**
 * Brings the card in line with one booking: its row, date, studio, laser and
 * regions. A cancelled booking takes its row away, unless energies were
 * already entered. Never touches a cell that has an energy in it.
 */
create or replace function public.karton_sync_reservation(p_id uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare
  r        public.reservations%rowtype;
  v_karton uuid;
  v_row    uuid;
  v_gender text;
  v_regions text[];
begin
  select * into r from public.reservations where id = p_id;
  if not found or r.client_id is null then return; end if;

  if r.status in ('cancelled', 'blacklisted') then
    delete from public.karton_rows kr
     where kr.reservation_id = p_id
       and not exists (select 1 from public.karton_entries e where e.row_id = kr.id and e.energy_j is not null);
    return;
  end if;

  insert into public.kartoni (client_id) values (r.client_id) on conflict (client_id) do nothing;
  select id into v_karton from public.kartoni where client_id = r.client_id;

  insert into public.karton_rows (karton_id, reservation_id, date, location, laser)
  values (v_karton, p_id, r.date, r.location, r.laser)
  on conflict (reservation_id) do update
    set karton_id = excluded.karton_id, date = excluded.date, location = excluded.location,
        laser = excluded.laser
  returning id into v_row;

  select coalesce(array_agg(distinct x), '{}'), min(s.gender) into v_regions, v_gender
    from public.reservation_services rs
    join public.services s on s.id = rs.service_id
    cross join lateral public.karton_service_regions(s.name, s.gender) x
   where rs.reservation_id = p_id;

  insert into public.karton_entries (row_id, region, planned)
  select v_row, x, true from unnest(v_regions) x
  on conflict (row_id, region) do update set planned = true;

  delete from public.karton_entries e
   where e.row_id = v_row and e.planned and e.energy_j is null and not (e.region = any (v_regions));

  if v_gender is not null then
    update public.clients set gender = v_gender where id = r.client_id and gender is null;
  end if;
end; $$;

revoke all on function public.karton_sync_reservation(uuid) from public, anon, authenticated;
grant execute on function public.karton_sync_reservation(uuid) to service_role;

-- 4. A booking put on the other laser moves its row with it ─────────────────────
drop trigger if exists reservations_karton_update on public.reservations;
create trigger reservations_karton_update after update of date, status, location, laser on public.reservations
  for each row
  when (old.date is distinct from new.date or old.status is distinct from new.status
     or old.location is distinct from new.location or old.laser is distinct from new.laser)
  execute function public.reservations_karton_sync();

-- 5. Today's list says which laser ──────────────────────────────────────────────
drop function if exists public.karton_today(text);

/** Who comes to this studio today, in order, on which laser, and how much of their card is filled. */
create function public.karton_today(p_location text)
returns table (karton_id uuid, number integer, name text, start_time time, regions text[], filled integer, laser_name text)
language sql stable set search_path to '' as $$
  select k.id, k.number, c.name, r.start_time,
         coalesce(array_agg(e.region order by e.region) filter (where e.region is not null), '{}'),
         count(e.energy_j)::integer,
         -- Only where there is something to tell apart.
         case when (select count(*) from public.lasers x where x.location = p_location) > 1 then l.name end
    from public.karton_rows kr
    join public.kartoni k on k.id = kr.karton_id
    join public.clients c on c.id = k.client_id
    left join public.lasers l on l.location = kr.location and l.laser = kr.laser
    left join public.reservations r on r.id = kr.reservation_id
    left join public.karton_entries e on e.row_id = kr.id
   where kr.date = (now() at time zone 'Europe/Belgrade')::date and kr.location = p_location
   group by k.id, k.number, c.name, r.start_time, l.name
   order by r.start_time nulls last, c.name;
$$;

revoke all on function public.karton_today(text) from public, anon;
grant execute on function public.karton_today(text) to authenticated, service_role;

commit;

-- The API picks up the new column and the changed function.
notify pgrst, 'reload schema';

-- ─────────────────────────────────────────────────────────────────────────────
-- Check after running (read-only):
--   select kr.location, kr.laser, count(*) from public.karton_rows kr group by 1, 2 order by 1, 2;
--     → novi_sad 1 / novi_sad 2 / sombor 1
--   select count(*) from public.karton_rows kr join public.reservations r on r.id = kr.reservation_id
--    where r.location = kr.location and r.laser <> kr.laser;                → 0
--   select * from public.karton_today('novi_sad');                          → laser_name filled
-- ─────────────────────────────────────────────────────────────────────────────
