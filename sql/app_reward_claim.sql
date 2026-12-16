-- ════════════════════════════════════════════════════════════════════════════
-- Nagrada za preporuku se PREUZIMA u aplikaciji (2026-12-12).
--
-- Kad drugarica završi tretman sa njenim kodom, app_referral_issue upiše
-- nagradu (nagrada-xxxxx, −10% na sledeći tretman). Dok je ne preuzme,
-- aplikacija joj pri ulasku (i na dodir obaveštenja) pokaže ekran sa
-- trofejom (src/app/nagrada.tsx). Na kraju videa dodirne "Uzmi popust":
-- app_reward_claim upiše claimed_at i nagrada je u "Promo kodovi".
--
-- Popust važi i pre preuzimanja (provera koda na sajtu i u zakazivanju se ne
-- menja): claimed_at je samo trenutak kad je videla ekran, da joj se ne
-- pokazuje ponovo, ni na drugom telefonu.
--
-- Sajt ništa od ovoga ne koristi. Stara aplikacija polje "claimed" ne čita,
-- a nova bez ovog SQL-a smatra da je sve već preuzeto (claimed !== false).
-- ════════════════════════════════════════════════════════════════════════════

alter table public.app_referral_rewards add column if not exists claimed_at timestamptz;

/**
 * Njen kod i šta je doneo:
 *   { status, code, pct, friends: [{ name, state }],
 *     rewards: [{ code, friend, created_at, used, claimed }], available }
 * state: booked (zakazala) · came (bila na tretmanu). Kod se napravi prvi put.
 * claimed: dodirnula je "Uzmi popust" (sql/app_reward_claim.sql).
 * Bez datuma i telefona drugarica - samo ime i da li je došla.
 */
create or replace function public.app_referral()
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  c_alphabet constant text := '23456789abcdefghjkmnpqrstuvwxyz';
  v_uid   uuid := auth.uid();
  v_today date := (now() at time zone 'Europe/Belgrade')::date;
  v_code  text;
  v_name  text;
  v_try   integer := 0;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'forbidden');
  end if;

  select c.code into v_code from public.app_referral_codes c where c.user_id = v_uid;
  if v_code is null then
    select regexp_replace(translate(lower(split_part(trim(a.name), ' ', 1)), 'čćšžđáàäéèëíìïóòöúùü', 'ccszdaaaeeeiiiooouuu'), '[^a-z]', '', 'g')
      into v_name
      from public.app_accounts a where a.user_id = v_uid;
    if v_name is null then
      -- Nalog još nema karton (ime): kod dobija posle registracije.
      return jsonb_build_object('status', 'ok', 'code', null, 'pct', 10, 'friends', '[]'::jsonb,
                                'rewards', '[]'::jsonb, 'available', 0);
    end if;
    v_name := left(coalesce(nullif(nullif(v_name, ''), 'nagrada'), 'infinity'), 12);
    loop
      v_try := v_try + 1;
      v_code := v_name || '-' || (
        select string_agg(substr(c_alphabet, 1 + floor(random() * length(c_alphabet))::integer, 1), '')
          from generate_series(1, 5));
      begin
        insert into public.app_referral_codes (code, user_id) values (v_code, v_uid);
        exit;
      exception when unique_violation then
        select c.code into v_code from public.app_referral_codes c where c.user_id = v_uid;
        exit when v_code is not null;
        if v_try >= 5 then raise; end if;
      end;
    end loop;
  end if;

  perform public.app_referral_issue(v_uid);

  return (
  with friends as (
    select split_part(trim(x.customer_name), ' ', 1) as name,
           case when x.date < v_today then 'came' else 'booked' end as state,
           x.date
      from public.reservations x
     where lower(trim(x.promo_code)) = 'ref-' || v_code
       and x.status in ('confirmed', 'pending')
     order by x.date desc
     limit 30
  ),
  rewards as (
    select w.code, w.friend, w.created_at, public.app_reward_booking(w.code) is not null as used,
           w.claimed_at is not null as claimed
      from public.app_referral_rewards w
     where w.user_id = v_uid
     order by w.created_at desc
     limit 30
  )
  select jsonb_build_object(
    'status', 'ok',
    'code', v_code,
    'pct', 10,
    'friends', coalesce((select jsonb_agg(jsonb_build_object('name', f.name, 'state', f.state) order by f.date desc)
                           from friends f), '[]'::jsonb),
    'rewards', coalesce((select jsonb_agg(jsonb_build_object('code', r.code, 'friend', r.friend,
                                                             'created_at', r.created_at, 'used', r.used,
                                                             'claimed', r.claimed)
                                          order by r.used, r.created_at)
                           from rewards r), '[]'::jsonb),
    'available', (select count(*) from rewards r where not r.used))
  );
end; $$;

/**
 * "Uzmi popust": preuzima njene nagrade iz p_codes (samo one koje je videla na
 * ekranu - nova nagrada upisana u međuvremenu ostaje za sledeći put). Već
 * preuzete i tuđe se preskaču. Vraća isto što i app_referral().
 */
create or replace function public.app_reward_claim(p_codes text[])
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return jsonb_build_object('status', 'forbidden');
  end if;
  update public.app_referral_rewards w
     set claimed_at = now()
   where w.user_id = v_uid
     and w.claimed_at is null
     and w.code = any (select lower(trim(c)) from unnest(coalesce(p_codes, '{}'::text[])) c);
  return public.app_referral();
end; $$;

revoke all on function public.app_referral()             from public, anon;
revoke all on function public.app_reward_claim(text[])   from public, anon;
grant execute on function public.app_referral()           to authenticated;
grant execute on function public.app_reward_claim(text[]) to authenticated;
