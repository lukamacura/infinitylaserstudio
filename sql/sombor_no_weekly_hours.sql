-- ─────────────────────────────────────────────────────────────────────────────
-- Sombor bez podrazumevanog radnog vremena (2026-12-09).
--
-- The Sombor staff work shifts and learn next month's schedule at the end of
-- this one, so the studio has no fixed days: every day is closed until the
-- staff open it in the admin calendar (a row in availability_overrides). They
-- keep terms open at least two weeks ahead.
--
--   * weekly_schedule: Sombor rows may only be closed ('[]'). A check
--     constraint makes the database refuse anything else, so neither the site
--     nor the booking functions can ever open a Sombor day from the template.
--   * staff_weekly: Sombor's "who works" template is emptied - who works is
--     set per day, together with the day's hours.
--
-- Days already opened or closed by hand (availability_overrides,
-- staff_overrides) are not touched.
--
-- The admin reads the same rule from lib/locations.ts (weeklyHours: false).
-- To give Sombor default hours again: drop the constraint and set
-- weeklyHours: true there.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

update public.weekly_schedule
   set windows = '[]'::jsonb
 where location = 'sombor' and windows <> '[]'::jsonb;

alter table public.weekly_schedule drop constraint if exists weekly_schedule_sombor_closed;
alter table public.weekly_schedule
  add constraint weekly_schedule_sombor_closed
  check (location <> 'sombor' or windows = '[]'::jsonb);

update public.staff_weekly
   set staff_ids = '{}'
 where location = 'sombor' and cardinality(staff_ids) > 0;

commit;

-- Check:
--   select location, laser, weekday, windows from public.weekly_schedule where location = 'sombor';
--   select location, weekday, staff_ids from public.staff_weekly where location = 'sombor';
