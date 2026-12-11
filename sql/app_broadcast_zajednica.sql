-- ════════════════════════════════════════════════════════════════════════════
-- Mobilna aplikacija (ILS/infinity-app): poruka svima ide i u Zajednicu.
--
-- Admin /obavestenja šalje push svima (app/api/app/broadcast) i upisuje red u
-- app_push_log (kind 'broadcast', note). Ovaj okidač tada istu poruku objavi
-- i u Zajednici (app_community_posts), kao poruku studija: naslov u prvom
-- redu, tekst ispod. Briše se kao svaka poruka u Zajednici (admin /zajednica).
--
-- Objavljen sajt upisuje note kao "naslov — tekst"; okidač prvu em crtu menja
-- novim redom, i u note (lista "Poslednje poruke svima") i u Zajednici. Noviji
-- sajt upisuje "naslov\ntekst", pa nema šta da se menja.
--
-- U bazi, a ne na sajtu: radi odmah, bez objave sajta (sajt ostaje kakav je).
-- Zavisi od: sql/mobile_app.sql (app_push_log), sql/app_community.sql.
-- ════════════════════════════════════════════════════════════════════════════

begin;

create or replace function public.app_push_log_broadcast()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  v_text text := trim(regexp_replace(coalesce(new.note, ''), ' — ', E'\n'));  -- samo prva em crta
begin
  new.note := v_text;
  if length(v_text) between 1 and 2000 then
    insert into public.app_community_posts (body) values (v_text);
  end if;
  return new;
end; $$;

revoke all on function public.app_push_log_broadcast() from public, anon, authenticated;

drop trigger if exists app_push_log_broadcast on public.app_push_log;
create trigger app_push_log_broadcast
  before insert on public.app_push_log
  for each row when (new.kind = 'broadcast')
  execute function public.app_push_log_broadcast();

-- Ranije poruke svima: bez em crte i u listi na /obavestenja.
update public.app_push_log
   set note = regexp_replace(note, ' — ', E'\n')
 where kind = 'broadcast' and note like '% — %';

commit;
