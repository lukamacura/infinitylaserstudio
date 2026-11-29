-- ─────────────────────────────────────────────────────────────────────────────
-- Kartoni: on Novi laser the frequency is typed in, not worked out (2026-11-29).
--
-- The rule "below 15 J 10 Hz, from 15 J up 7 Hz" belongs to the old laser. On
-- Novi the staff type both numbers, J and Hz, and nothing is calculated.
-- Rows still come from bookings by themselves, as on Stari.
--
--   1. lasers.auto_frequency - true: Hz follows the rule; false: Hz is typed.
--      Novi Sad's laser 2 (Novi) is false, every other laser stays true.
--   2. A typed Hz is a whole number from 1 to 99.
--   3. karton_entries_before applies the rule only on a laser that has it.
--   4. A row moved to another laser: its cells are re-checked, so a row moved
--      to Stari gets the rule's Hz; one moved to Novi keeps the Hz it had.
--   5. karton_today also returns the laser's number (for its colour).
--
-- The 48 cells already filled on Novi keep the Hz the rule gave them; staff can
-- type over them.
--
-- Run it right BEFORE deploying the code that types Hz: the live code shows a
-- calculated Hz for Novi that this file no longer saves. Running it twice
-- changes nothing.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

-- 1. Which lasers work the frequency out ───────────────────────────────────────
alter table public.lasers add column if not exists auto_frequency boolean not null default true;
update public.lasers set auto_frequency = false
 where location = 'novi_sad' and laser = 2 and auto_frequency;

-- 2. A typed Hz ─────────────────────────────────────────────────────────────────
alter table public.karton_entries drop constraint if exists karton_entries_frequency_check;
alter table public.karton_entries
  add constraint karton_entries_frequency_check check (frequency_hz is null or frequency_hz between 1 and 99);

-- 3. The rule only where the laser has it ───────────────────────────────────────
/** Mirrored in isManualHz (lib/kartoni.ts). A row whose laser can't be found keeps the rule. */
create or replace function public.karton_entries_before()
returns trigger language plpgsql set search_path to '' as $$
begin
  if coalesce((
       select l.auto_frequency
         from public.karton_rows kr
         join public.lasers l on l.location = kr.location and l.laser = kr.laser
        where kr.id = new.row_id), true) then
    new.frequency_hz := public.karton_frequency(new.energy_j);
  end if;
  new.updated_at := now();
  return new;
end; $$;

-- 4. Another laser: its cells are checked again ─────────────────────────────────
create or replace function public.karton_rows_refrequency()
returns trigger language plpgsql set search_path to '' as $$
begin
  update public.karton_entries set updated_at = now() where row_id = new.id;
  return null;
end; $$;

revoke all on function public.karton_rows_refrequency() from public, anon;
grant execute on function public.karton_rows_refrequency() to authenticated, service_role;

drop trigger if exists karton_rows_refrequency on public.karton_rows;
create trigger karton_rows_refrequency after update of laser, location on public.karton_rows
  for each row when (old.laser is distinct from new.laser or old.location is distinct from new.location)
  execute function public.karton_rows_refrequency();

-- 5. Today's list: the laser's number too ───────────────────────────────────────
drop function if exists public.karton_today(text);

/** Who comes to this studio today, in order, on which laser, and how much of their card is filled. */
create function public.karton_today(p_location text)
returns table (
  karton_id uuid, number integer, name text, start_time time, regions text[], filled integer,
  laser smallint, laser_name text
)
language sql stable set search_path to '' as $$
  select k.id, k.number, c.name, r.start_time,
         coalesce(array_agg(e.region order by e.region) filter (where e.region is not null), '{}'),
         count(e.energy_j)::integer,
         kr.laser,
         -- Only where there is something to tell apart.
         case when (select count(*) from public.lasers x where x.location = p_location) > 1 then l.name end
    from public.karton_rows kr
    join public.kartoni k on k.id = kr.karton_id
    join public.clients c on c.id = k.client_id
    left join public.lasers l on l.location = kr.location and l.laser = kr.laser
    left join public.reservations r on r.id = kr.reservation_id
    left join public.karton_entries e on e.row_id = kr.id
   where kr.date = (now() at time zone 'Europe/Belgrade')::date and kr.location = p_location
   group by k.id, k.number, c.name, r.start_time, kr.laser, l.name
   order by r.start_time nulls last, c.name;
$$;

revoke all on function public.karton_today(text) from public, anon;
grant execute on function public.karton_today(text) to authenticated, service_role;

commit;

-- The API picks up the new column and the changed function.
notify pgrst, 'reload schema';

-- ─────────────────────────────────────────────────────────────────────────────
-- Check after running (read-only):
--   select location, laser, name, auto_frequency from public.lasers order by 1, 2;
--     → novi_sad 1 Stari true / novi_sad 2 Novi false / sombor 1 Laser true
-- ─────────────────────────────────────────────────────────────────────────────
