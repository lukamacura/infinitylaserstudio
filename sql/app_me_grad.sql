-- ════════════════════════════════════════════════════════════════════════════
-- Mobilna aplikacija (ILS/infinity-app): grad i za karton bez dolazaka.
--
-- app_me je grad (last_location) uzimao samo iz dolazaka (karton_rows), pa
-- klijentkinja koja ima karton i termin, ali još nije bila (296 kartona,
-- 2026-12-11), nije imala grad. Zakazivanje u aplikaciji ju je zato pitalo
-- za studio.
--
--   last_location = studio poslednjeg dolaska
--                 → inače grad iz naloga (registracija, "Moj karton")
--                 → inače studio njenog poslednjeg termina (i otkazanog:
--                   to je studio koji je ona izabrala)
--
-- Zavisi od: sql/app_gender.sql (primenjen). Funkcija je prepisana iz žive
-- baze; menja se samo ono što je označeno sa "grad". Sajt ne koristi app_me.
-- ════════════════════════════════════════════════════════════════════════════

begin;

/**
 * Ko je prijavljen: { status, email, name, phone, linked, gender, last_location,
 * newcomer, health_note, invite }. name = null → aplikacija traži karton (registraciju).
 * gender: izbor iz naloga, inače pol iz kartona u studiju.
 * last_location: poslednji dolazak, inače grad iz naloga, inače poslednji termin.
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
  v_res_loc text;  -- grad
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
    -- grad: karton bez dolazaka → studio poslednjeg termina
    if v_loc is null and v_acc.location is null then
      select r.location into v_res_loc
        from public.reservations r
       where r.client_id = v_client and r.location in ('novi_sad', 'sombor')
       order by r.date desc, r.created_at desc
       limit 1;
    end if;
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
    'gender', coalesce(v_acc.gender, v_gender),
    'last_location', coalesce(v_loc, v_acc.location, v_res_loc),  -- grad
    'newcomer', coalesce(v_acc.newcomer, false),
    'health_note', v_acc.health_note,
    'invite', v_invite);
end; $$;

commit;


-- ── Provera posle primene (pokrenuti ručno) ──────────────────────────────────
--   select position('v_res_loc' in pg_get_functiondef('public.app_me()'::regprocedure)) > 0;
--     → true
--
-- ── Povratak (ako zatreba) ───────────────────────────────────────────────────
--   Ponovo pokrenuti app_me iz sql/app_gender.sql. create or replace čuva
--   dozvole, pa grant/revoke nije potreban.
