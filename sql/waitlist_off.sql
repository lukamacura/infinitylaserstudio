-- ─────────────────────────────────────────────────────────────────────────────
-- Automatska lista čekanja (sql/waitlist.sql) se gasi (2026-12-11): neće se
-- koristiti, kasnije dolazi ručna lista.
--
--   - cron 'waitlist-tick' (svakog minuta) se briše;
--   - okidači na reservations, availability_overrides i weekly_schedule se brišu,
--     pa otkazivanje i izmene radnog vremena više ništa ne upisuju u waitlist_queue;
--   - public_join_waitlist više ne sme da zove niko spolja (ni sajt ni aplikacija).
--
-- Tabele waitlist i waitlist_queue i funkcije ostaju (prazne su). Objavljen sajt
-- ih ne koristi. Vraća se ponovnim pokretanjem sql/waitlist.sql.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'waitlist-tick';

drop trigger if exists reservations_waitlist           on public.reservations;
drop trigger if exists availability_overrides_waitlist on public.availability_overrides;
drop trigger if exists weekly_schedule_waitlist        on public.weekly_schedule;

delete from public.waitlist_queue;

revoke execute on function public.public_join_waitlist(text, text, text, text, text, uuid[], text, text, jsonb, integer, date[], integer, integer, boolean)
  from public, anon, authenticated;

commit;

-- Provera posle primene:
--   select count(*) from cron.job where jobname = 'waitlist-tick';                → 0
--   select tgname from pg_trigger where tgname like '%waitlist%';                 → nema redova
--   select has_function_privilege('anon', 'public.public_join_waitlist(text, text, text, text, text, uuid[], text, text, jsonb, integer, date[], integer, integer, boolean)', 'execute');  → false
