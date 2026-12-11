-- ════════════════════════════════════════════════════════════════════════════
-- Mobilna aplikacija (ILS/infinity-app): pol pri registraciji.
--
-- Registracija ("Nisam nikad bila") pita "Za koga su tretmani?", pa zakazivanje
-- u aplikaciji više ne pita pol. Do sada je pol dolazio samo iz kartona u
-- studiju (clients.gender, iz usluga sa ranijih dolazaka), pa ga nova
-- klijentkinja nije imala.
--
--   app_accounts.gender   'zene' | 'muskarci'; null kod naloga iz v1
--   app_save_profile      + p_gender (null = ne menja se)
--   app_me                gender = izbor iz naloga, inače pol iz kartona u
--                         studiju. Nalog ide prvi, da se pogrešan izbor
--                         ispravi u "Moj karton".
--
-- Zavisi od: sql/app_v2.sql (primenjen). Funkcije su prepisane iz žive baze;
-- menja se samo ono što je označeno sa "pol".
-- ════════════════════════════════════════════════════════════════════════════

begin;

alter table public.app_accounts
  add column if not exists gender text check (gender is null or gender in ('zene', 'muskarci'));


/**
 * Karton u aplikaciji: ime i prezime, telefon, studio, pol, zdravstvena
 * napomena i (za novu klijentkinju) kod drugarice. p_invite i p_health_note:
 * null = ne menja se, '' = briše se. p_gender: null = ne menja se.
 * status: ok (kao app_me) · invalid_name · invalid_phone · invalid_note ·
 * invite_not_found · invite_own · invite_not_new
 */
create or replace function public.app_save_profile(
  p_name text, p_phone text, p_location text default null, p_newcomer boolean default null, p_invite text default null,
  p_health_note text default null, p_gender text default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_uid    uuid := auth.uid();
  v_name   text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_phone  text := regexp_replace(trim(coalesce(p_phone, '')), '\s+', ' ', 'g');
  v_note   text := nullif(trim(coalesce(p_health_note, '')), '');
  v_gender text := case when p_gender in ('zene', 'muskarci') then p_gender end;  -- pol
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

  insert into public.app_accounts (user_id, name, phone, location, newcomer, invite, health_note, gender)
  values (v_uid, v_name, v_phone, case when p_location in ('novi_sad', 'sombor') then p_location end,
          p_newcomer, v_invite, v_note, v_gender)
  on conflict (user_id) do update
    set name     = excluded.name,
        phone    = excluded.phone,
        location = coalesce(excluded.location, app_accounts.location),
        newcomer = coalesce(excluded.newcomer, app_accounts.newcomer),
        invite   = case when p_invite is null then app_accounts.invite else excluded.invite end,
        health_note = case when p_health_note is null then app_accounts.health_note else excluded.health_note end,
        gender   = coalesce(excluded.gender, app_accounts.gender),  -- pol
        updated_at = now();

  return public.app_me();
end; $$;

-- Novi potpis (+ p_gender) je napravljen iznad; stari se briše tek sada, da
-- PostgREST ne bira između dva, a da funkcija ni u jednom trenutku ne nedostaje.
drop function if exists public.app_save_profile(text, text, text, boolean, text, text);

/**
 * Ko je prijavljen: { status, email, name, phone, linked, gender, last_location,
 * newcomer, health_note, invite }. name = null → aplikacija traži karton (registraciju).
 * gender: izbor iz naloga, inače pol iz kartona u studiju.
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
    'gender', coalesce(v_acc.gender, v_gender),  -- pol
    'last_location', coalesce(v_loc, v_acc.location),
    'newcomer', coalesce(v_acc.newcomer, false),
    'health_note', v_acc.health_note,
    'invite', v_invite);
end; $$;

revoke all on function public.app_save_profile(text, text, text, boolean, text, text, text) from public, anon;
grant execute on function public.app_save_profile(text, text, text, boolean, text, text, text) to authenticated;

notify pgrst, 'reload schema';

commit;


-- ── Provera posle primene (pokrenuti ručno) ──────────────────────────────────
--   select oid::regprocedure from pg_proc where proname = 'app_save_profile';
--     → app_save_profile(text,text,text,boolean,text,text,text)   (samo jedan red)
--   select column_name from information_schema.columns
--    where table_schema = 'public' and table_name = 'app_accounts' and column_name = 'gender';
--     → gender
--
-- ── Povratak (ako zatreba) ───────────────────────────────────────────────────
--   drop function public.app_save_profile(text, text, text, boolean, text, text, text);
--   pa iz sql/app_v2.sql ponovo app_me, app_save_profile i njihove revoke/grant
--   redove, i notify pgrst, 'reload schema'. Kolona gender može da ostane
--   (ništa drugo je ne čita). Aplikacija sa ovom izmenom tada ne može da
--   završi registraciju (šalje p_gender).
