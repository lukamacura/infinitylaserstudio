-- ════════════════════════════════════════════════════════════════════════════
-- Mobilna aplikacija (ILS/infinity-app): tekstovi push poruka.
--
--   Bez imena (ni njenog ni drugaričinog) i bez em crte, odluka 2026-12-11.
--   soon       - "Za nedelju dana te čeka tretman" / "Moraš da dođeš na vreme,
--                zato zakaži termin već sada." (lice od 3. nedelje, telo od 5.)
--   due        - "…Zakaži sada da ne prekineš ritam tretmana ✨"
--   ref_booked - "Drugarica je zakazala 🎉" / "Drug je zakazao 🎉"
--   reward     - "Dobio si… / preporučio" za muškarce, "Drug koga si… bio je"
--                kad je drug muškarac
--
-- Pol primaoca: izbor iz naloga (app_accounts.gender), inače pol iz kartona
-- (clients.gender); nepoznat = ženski rod (95% klijentkinja). Pol drugarice/
-- druga: clients.gender iz njegove rezervacije.
--
-- Zavisi od: sql/app_v2.sql i sql/app_gender.sql (primenjeni). Funkcija je
-- prepisana iz žive baze; menja se samo ono što je označeno sa "pol", "soon" i "ime".
-- ════════════════════════════════════════════════════════════════════════════

begin;

/**
 * Uzima poruke vrste p_kind koje su na redu i u istoj transakciji ih upisuje u
 * app_push_log, pa ih nijedan sledeći poziv ne vraća ponovo (vidi sql/mobile_app.sql).
 *   reminder   - potvrđen termin sutra                               (ref: reservation id)
 *   soon       - nedelju dana pre perioda: lice od 3. nedelje,
 *                telo od 5. posle poslednjeg dolaska                  (ref: id poslednjeg reda kartona)
 *   due        - u periodu: lice od 4. nedelje, telo od 6.            (ref: id poslednjeg reda kartona)
 *                (soon i due: ništa zakazano posle, nikad "nije došla", do 6 meseci)
 *   ref_booked - drugarica je zakazala sa njenim kodom                (ref: reservation id)
 *   reward     - drugarica je bila na tretmanu: nova nagrada          (ref: kod nagrade)
 */
create or replace function public.app_push_claim(p_kind text, p_limit integer default 500)
returns table (token text, user_id uuid, ref text, title text, body text, data jsonb)
language plpgsql security definer set search_path to '' as $$
declare
  v_today date := (now() at time zone 'Europe/Belgrade')::date;
  v_limit integer := greatest(1, least(coalesce(p_limit, 500), 500));
begin
  if p_kind = 'reminder' then
    return query
    with due as (
      select a.user_id, r.id::text as ref, split_part(a.name, ' ', 1) as first_name,
             to_char(r.start_time, 'HH24:MI') as at,
             case r.location when 'sombor' then 'Sombor' else 'Novi Sad' end as studio
        from public.reservations r
        join public.app_accounts a on a.client_id = r.client_id
       where r.status = 'confirmed' and r.date = v_today + 1
         and exists (select 1 from public.app_push_tokens t where t.user_id = a.user_id)
         and not exists (select 1 from public.app_push_log g
                          where g.user_id = a.user_id and g.kind = 'reminder' and g.ref = r.id::text)
       limit v_limit
    ),
    logged as (
      insert into public.app_push_log (user_id, kind, ref)
      select d.user_id, 'reminder', d.ref from due d
      on conflict on constraint app_push_log_user_id_kind_ref_key do nothing
      returning app_push_log.user_id, app_push_log.ref
    )
    select t.token, d.user_id, d.ref,
           'Sutra je tvoj termin ✨',  -- ime
           format('Vidimo se u %s h, %s. Dan pre obrij regije, a na dan tretmana bez krema i dezodoransa.', d.at, d.studio),
           jsonb_build_object('screen', 'tretmani')
      from logged l
      join due d on d.user_id = l.user_id and d.ref = l.ref
      join public.app_push_tokens t on t.user_id = l.user_id;

  elsif p_kind in ('soon', 'due') then
    return query
    with last_visit as (
      select a.user_id, split_part(a.name, ' ', 1) as first_name, lr.id as row_id, lr.date,
             public.app_area_on(k.id, lr.date) as area,
             -- Regije tog dolaska: aplikacija ih odmah označi u zakazivanju ("zakaži iste").
             (select coalesce(jsonb_agg(distinct trim(e.region)) filter (where coalesce(trim(e.region), '') <> ''), '[]'::jsonb)
                from public.karton_rows kr2
                join public.karton_entries e on e.row_id = kr2.id
               where kr2.karton_id = k.id and kr2.date = lr.date) as regions
        from public.app_accounts a
        join public.kartoni k on k.client_id = a.client_id
        join lateral (
          select kr.id, kr.date from public.karton_rows kr
           where kr.karton_id = k.id and kr.date <= v_today
           order by kr.date desc, kr.created_at desc
           limit 1
        ) lr on true
       where lr.date between v_today - 183 and v_today - 21
         and not exists (select 1 from public.reservations x
                          where x.client_id = a.client_id and x.status = 'blacklisted')
         and not exists (select 1 from public.reservations x
                          where x.client_id = a.client_id and x.status in ('pending', 'confirmed')
                            and x.date >= v_today)
         and exists (select 1 from public.app_push_tokens t where t.user_id = a.user_id)
    ),
    due as (
      select v.user_id, v.row_id::text as ref, v.first_name, v.area, v.regions, v_today - v.date as days
        from last_visit v
       where case p_kind
               -- lice 4 do 6 nedelja, telo 6 do 8; podsetnik nedelju dana ranije
               when 'soon' then v_today - v.date >= case v.area when 'face' then 21 else 35 end
                            and v_today - v.date <  case v.area when 'face' then 28 else 42 end
               else v_today - v.date >= case v.area when 'face' then 28 else 42 end
             end
         and not exists (select 1 from public.app_push_log g
                          where g.user_id = v.user_id and g.kind = p_kind and g.ref = v.row_id::text)
       limit v_limit
    ),
    logged as (
      insert into public.app_push_log (user_id, kind, ref)
      select d.user_id, p_kind, d.ref from due d
      on conflict on constraint app_push_log_user_id_kind_ref_key do nothing
      returning app_push_log.user_id, app_push_log.ref
    )
    select t.token, d.user_id, d.ref,
           case p_kind
             when 'soon' then 'Za nedelju dana te čeka tretman'  -- soon, ime (kratko: ceo naslov staje u baner)
             else 'Vreme je za sledeći tretman'  -- ime
           end,
           case p_kind
             when 'soon' then 'Moraš da dođeš na vreme, zato zakaži termin već sada.'  -- soon
             else
               format('Prošlo je %s %s od poslednjeg tretmana. Zakaži sada da ne prekineš ritam tretmana ✨',
                      d.days / 7, case when (d.days / 7) % 10 between 2 and 4 and (d.days / 7) % 100 not between 12 and 14
                                       then 'nedelje' else 'nedelja' end)
           end,
           jsonb_build_object('screen', 'zakazi', 'regije', d.regions)
      from logged l
      join due d on d.user_id = l.user_id and d.ref = l.ref
      join public.app_push_tokens t on t.user_id = l.user_id;

  elsif p_kind = 'ref_booked' then
    return query
    with due as (
      select c.user_id, x.id::text as ref,
             coalesce(fc.gender, 'zene') as friend_gender  -- pol
        from public.reservations x
        join public.app_referral_codes c on c.code = substr(lower(trim(x.promo_code)), 5)
        left join public.clients fc on fc.id = x.client_id  -- pol
       where lower(trim(x.promo_code)) like 'ref-%'
         and x.status in ('pending', 'confirmed') and x.date >= v_today
         and x.created_at > now() - interval '3 days'
         and exists (select 1 from public.app_push_tokens t where t.user_id = c.user_id)
         and not exists (select 1 from public.app_push_log g
                          where g.user_id = c.user_id and g.kind = 'ref_booked' and g.ref = x.id::text)
       limit v_limit
    ),
    logged as (
      insert into public.app_push_log (user_id, kind, ref)
      select d.user_id, 'ref_booked', d.ref from due d
      on conflict on constraint app_push_log_user_id_kind_ref_key do nothing
      returning app_push_log.user_id, app_push_log.ref
    )
    select t.token, d.user_id, d.ref,
           case d.friend_gender  -- pol (kratko: ceo naslov staje u baner)
             when 'muskarci' then 'Drug je zakazao 🎉'
             else 'Drugarica je zakazala 🎉'
           end,
           case d.friend_gender  -- pol, ime
             when 'muskarci' then 'Iskoristio je tvoj kod i dolazi na prvi tretman sa −10%. Kad ga završi, i ti dobijaš −10% na sledeći.'
             else 'Iskoristila je tvoj kod i dolazi na prvi tretman sa −10%. Kad ga završi, i ti dobijaš −10% na sledeći.'
           end,
           jsonb_build_object('screen', 'pokloni')
      from logged l
      join due d on d.user_id = l.user_id and d.ref = l.ref
      join public.app_push_tokens t on t.user_id = l.user_id;

  elsif p_kind = 'reward' then
    perform public.app_referral_issue(null);
    return query
    with due as (
      select w.user_id, w.code as ref,
             coalesce(fc.gender, 'zene') as friend_gender,           -- pol
             coalesce(a.gender, me.gender, 'zene') as gender         -- pol
        from public.app_referral_rewards w
        left join public.reservations x on x.id = w.reservation_id   -- pol
        left join public.clients fc on fc.id = x.client_id           -- pol
        left join public.app_accounts a on a.user_id = w.user_id     -- pol
        left join public.clients me on me.id = a.client_id          -- pol
       where w.created_at > now() - interval '14 days'
         and exists (select 1 from public.app_push_tokens t where t.user_id = w.user_id)
         and not exists (select 1 from public.app_push_log g
                          where g.user_id = w.user_id and g.kind = 'reward' and g.ref = w.code)
       limit v_limit
    ),
    logged as (
      insert into public.app_push_log (user_id, kind, ref)
      select d.user_id, 'reward', d.ref from due d
      on conflict on constraint app_push_log_user_id_kind_ref_key do nothing
      returning app_push_log.user_id, app_push_log.ref
    )
    select t.token, d.user_id, d.ref,
           case d.gender  -- pol
             when 'muskarci' then 'Dobio si −10% na sledeći tretman ✨'
             else 'Dobila si −10% na sledeći tretman ✨'
           end,
           -- "Drugarica koju si preporučila bila je na tretmanu." (pol, ime)
           format('%s %s %s je na tretmanu. Hvala! Popust se sam uračuna kad zakažeš u aplikaciji.',
                  case d.friend_gender when 'muskarci' then 'Drug koga si' else 'Drugarica koju si' end,
                  case d.gender when 'muskarci' then 'preporučio' else 'preporučila' end,
                  case d.friend_gender when 'muskarci' then 'bio' else 'bila' end),
           jsonb_build_object('screen', 'pokloni')
      from logged l
      join due d on d.user_id = l.user_id and d.ref = l.ref
      join public.app_push_tokens t on t.user_id = l.user_id;
  end if;
end; $$;

-- Isti potpis: grant-ovi iz sql/app_v2.sql ostaju (samo service_role).

commit;
