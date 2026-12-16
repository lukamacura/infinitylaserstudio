-- Infinity paketići - booking with a gift box's voucher (/poklon/<code>).
-- Run after sql/paketici.sql. Additive except public_create_booking, which
-- gets one more promo branch (everything else in it is unchanged).
--
-- A booking made with a voucher carries it in reservations.promo_code, the
-- same way packages do (lib/bundles.ts) - no new column on reservations, and
-- every price on the site (admin, finances, emails) reads it from there:
--
--   poklon-<code>-<kind>-<covered>-<drawn>        (lower case)
--     kind     t  one of the box's treatments      (regije / paket)
--              i  part of the box's amount         (iznos)
--              b  the box's free treatment, alone or with t / i: tb, ib
--     covered  RSD the box pays on this visit - the client pays the rest
--     drawn    RSD taken off the amount (0 unless i)
--
-- What is left of a box is counted from its confirmed bookings (gift_usage),
-- so a cancelled booking gives its treatment back. Mirrored in lib/giftPromo.ts.

-- The box's regions and its free treatment as service ids - what a booking
-- with it must contain. Names alone can't say which regions a combo was.
alter table public.gift_orders
  add column if not exists region_ids uuid[] not null default '{}',
  add column if not exists bonus_ids  uuid[] not null default '{}';

-- Who the box is from, as the recipient reads it: "Marko ti je poklonio" /
-- "Ana ti je poklonila" (the buyer picks the word - names don't tell).
alter table public.gift_orders
  add column if not exists from_name   text check (length(from_name) <= 40),
  add column if not exists from_female boolean not null default false;

create or replace function public.create_gift_order(p jsonb)
returns table (order_no integer, remaining integer, code text)
language plpgsql security definer set search_path = public as $$
declare
  v_taken integer;
  v_no    integer;
  v_code  text;
begin
  perform pg_advisory_xact_lock(hashtext('gift_orders_limit'));
  select count(*) into v_taken from public.gift_orders where status <> 'otkazana';
  if v_taken >= public.gift_orders_limit() then
    raise exception 'sold_out';
  end if;

  insert into public.gift_orders (
    version, mode, summary, sessions, regions, region_ids, bonus, bonus_ids, bonus_value, total,
    occasion, dedication, from_name, from_female, delivery, payment,
    customer_name, customer_phone, customer_email,
    address, city, postal_code, delivery_note
  ) values (
    p->>'version', p->>'mode', p->>'summary', (p->>'sessions')::integer,
    coalesce(array(select jsonb_array_elements_text(p->'regions')), '{}'),
    coalesce(array(select (jsonb_array_elements_text(p->'region_ids'))::uuid), '{}'),
    p->>'bonus',
    coalesce(array(select (jsonb_array_elements_text(p->'bonus_ids'))::uuid), '{}'),
    (p->>'bonus_value')::integer, (p->>'total')::integer,
    p->>'occasion', coalesce(p->>'dedication', ''),
    nullif(p->>'from_name', ''), coalesce((p->>'from_female')::boolean, false),
    p->>'delivery', p->>'payment',
    p->>'customer_name', p->>'customer_phone', nullif(p->>'customer_email', ''),
    nullif(p->>'address', ''), nullif(p->>'city', ''), nullif(p->>'postal_code', ''),
    nullif(p->>'delivery_note', '')
  )
  returning gift_orders.order_no, gift_orders.code into v_no, v_code;

  return query select v_no, (public.gift_orders_limit() - v_taken - 1)::integer, v_code;
end;
$$;

revoke all on function public.create_gift_order(jsonb) from public, anon, authenticated;
grant execute on function public.create_gift_order(jsonb) to service_role;

-- What a box has been used for so far: its booked treatments, whether its free
-- treatment is booked, and RSD taken off its amount. Confirmed (and the old
-- pending) bookings only - a cancelled one gives its share back.
create or replace function public.gift_usage(p_code text)
returns table (sessions_used integer, bonus_used boolean, amount_used integer)
language sql stable security definer set search_path = '' as $$
  select (count(*) filter (where x.m[2] like '%t%'))::integer,
         coalesce(bool_or(x.m[2] like '%b%'), false),
         coalesce(sum((x.m[4])::integer), 0)::integer
    from (select regexp_match(lower(trim(r.promo_code)),
                   '^poklon-([2-9a-hj-np-z]{10})-(t|b|tb|i|ib)-(\d{1,7})-(\d{1,7})$') as m
            from public.reservations r
           where r.status in ('confirmed', 'pending')
             and lower(trim(r.promo_code)) like 'poklon-' || lower(p_code) || '-%') x
   where x.m is not null;
$$;

revoke all on function public.gift_usage(text) from public, anon, authenticated;
grant execute on function public.gift_usage(text) to service_role;

-- The booking form's view of a box: what it holds and what is left. The code
-- is the key (10 characters, ~10^15 of them); nothing about the buyer.
create or replace function public.gift_voucher_state(p_code text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g'));
  g public.gift_orders%rowtype;
  v_s integer; v_b boolean; v_a integer;
begin
  if v_code !~ '^[2-9A-HJ-NP-Z]{10}$' then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into g from public.gift_orders where code = v_code;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if g.status = 'otkazana' then
    return jsonb_build_object('status', 'cancelled', 'order_no', g.order_no);
  end if;
  -- Unpaid: not active yet (sql/paketici_placeno.sql).
  if not g.paid then
    return jsonb_build_object('status', 'inactive');
  end if;
  select u.sessions_used, u.bonus_used, u.amount_used into v_s, v_b, v_a from public.gift_usage(v_code) u;
  return jsonb_build_object(
    'status', 'ok',
    'code', g.code,
    'order_no', g.order_no,
    'version', g.version,
    'mode', g.mode,
    'regions', to_jsonb(g.regions),
    'region_ids', to_jsonb(g.region_ids),
    'sessions', g.sessions,
    'sessions_left', case when g.mode = 'iznos' or cardinality(g.region_ids) = 0 then 0
                          else greatest(0, coalesce(g.sessions, 0) - v_s) end,
    'total', case when g.mode = 'iznos' then g.total end,
    'balance', case when g.mode = 'iznos' then greatest(0, g.total - v_a) else 0 end,
    'bonus', g.bonus,
    'bonus_ids', to_jsonb(g.bonus_ids),
    'bonus_left', cardinality(g.bonus_ids) > 0 and not v_b
  );
end; $$;

revoke all on function public.gift_voucher_state(text) from public;
grant execute on function public.gift_voucher_state(text) to anon, authenticated, service_role;

-- public_create_booking: as before, plus the poklon- branch (marked below).
create or replace function public.public_create_booking(p_id uuid, p_name text, p_email text, p_phone text, p_customer_note text, p_date date, p_start_time time without time zone, p_service_ids uuid[], p_promo_code text, p_notes text, p_location text default 'novi_sad'::text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_email text := trim(coalesce(p_email, ''));
  v_name text := trim(coalesce(p_name, ''));
  v_phone text := trim(coalesce(p_phone, ''));
  v_promo text := nullif(lower(trim(coalesce(p_promo_code, ''))), '');
  v_now timestamp := now() at time zone 'Europe/Belgrade';
  v_today date := (now() at time zone 'Europe/Belgrade')::date;
  v_existing public.reservations%rowtype;
  v_ids uuid[]; v_count integer; v_sum integer; v_returning boolean; v_regions integer; v_merge integer;
  v_duration integer; v_start integer; v_end integer; v_windows jsonb; v_fits boolean; v_m text[]; v_laser smallint;
  v_g public.gift_orders%rowtype; v_gm text[]; v_used_s integer; v_used_b boolean; v_used_a integer;
begin
  select * into v_existing from public.reservations where id = p_id;
  if found then
    if lower(trim(v_existing.customer_email)) = lower(v_email) then
      return jsonb_build_object('status','ok','id',v_existing.id,
        'end_time', to_char(v_existing.end_time,'HH24:MI'),
        'total_duration', v_existing.total_duration,
        'returning', exists (select 1 from public.reservations
           where lower(trim(customer_email)) = lower(v_email) and status = 'confirmed' and id <> p_id));
    end if;
    return jsonb_build_object('status','invalid_input');
  end if;

  if p_id is null or p_date is null or p_start_time is null
     or p_location is null or p_location not in ('novi_sad', 'sombor')
     or length(v_name) = 0 or length(v_name) > 120
     or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or length(v_email) > 200
     or length(regexp_replace(v_phone, '\D', '', 'g')) < 8 or length(v_phone) > 40
     or length(coalesce(p_customer_note, '')) > 1000
     or length(coalesce(p_notes, '')) > 500
     or extract(minute from p_start_time)::int % 10 <> 0
     or extract(second from p_start_time) <> 0 then
    return jsonb_build_object('status','invalid_input');
  end if;

  select array_agg(distinct x) into v_ids from unnest(p_service_ids) x;
  if v_ids is null or cardinality(v_ids) = 0 or cardinality(v_ids) > 20 then
    return jsonb_build_object('status','invalid_input');
  end if;
  select count(*), coalesce(sum(service_duration), 0) into v_count, v_sum from public.services where id = any (v_ids);
  if v_count <> cardinality(v_ids) then return jsonb_build_object('status','invalid_input'); end if;

  if p_date < v_today or p_date > v_today + 22 or (p_date + p_start_time) <= v_now then
    return jsonb_build_object('status','too_late');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('ils_booking:' || p_location || ':' || p_date::text, 0));

  v_returning := exists (select 1 from public.reservations
     where lower(trim(customer_email)) = lower(v_email) and status = 'confirmed');

  -- earrings + chin: one region, as long as the longer of the two
  v_regions := cardinality(v_ids);
  select least(e.service_duration, c.service_duration) into v_merge
    from public.services e, public.services c
   where e.id = any (v_ids) and c.id = any (v_ids)
     and lower(e.name) like '%nausnice%' and lower(e.name) not like '%brada%'
     and lower(c.name) like '%brada%' and lower(c.name) not like '%nausnice%'
   limit 1;
  if v_merge is not null then
    v_sum := v_sum - v_merge;
    v_regions := v_regions - 1;
  end if;

  v_sum := v_sum + case when v_regions >= 2 then 5 else 0 end + case when v_returning then 0 else 10 end;
  v_duration := ceil(v_sum / 10.0)::int * 10;
  v_start := extract(hour from p_start_time)::int * 60 + extract(minute from p_start_time)::int;
  v_end := v_start + v_duration;

  -- Working hours belong to each laser - free_laser() below checks them (sql/lasers_phase1.sql).

  -- A laser that works then and is free for the whole time: Stari first, then Novi.
  v_laser := public.free_laser(p_location, p_date, p_start_time, make_time(v_end / 60, v_end % 60, 0));
  if v_laser is null then
    return jsonb_build_object('status','slot_taken');
  end if;

  if v_promo is not null then
    if v_promo = 'student20' then
      if v_returning then return jsonb_build_object('status','invalid_promo','reason','student_not_first'); end if;
    elsif v_promo in ('popust20', 'nausnice') then
      null;  -- link offers, open to everyone
    elsif v_promo ~ '^paket-\d+-\d+$' then
      v_m := regexp_match(v_promo, '^paket-(\d+)-(\d+)$');
      if v_m[1]::int not in (3,6,8,10) or v_m[2]::int <= 0 then return jsonb_build_object('status','invalid_promo'); end if;
      -- Packages sell while they take at most 30% of the month's hours (sql/bundle_capacity.sql).
      -- One package sale per studio-month at a time, so the check below sees every earlier one.
      perform pg_advisory_xact_lock(hashtextextended('ils_bundle:' || p_location || ':' || to_char(p_date, 'YYYY-MM'), 0));
      if not public.bundle_month_open(p_location, p_date) then
        return jsonb_build_object('status','invalid_promo','reason','bundles_full');
      end if;
    elsif v_promo ~ '^paket-\d+-\d+-r$' then
      if public.bundle_sessions_left(v_email, left(v_promo, -2), p_location) <= 0 then
        return jsonb_build_object('status','invalid_promo','reason','bundle_used');
      end if;
    -- ── poklon- : a gift box's voucher (sql/paketici_redeem.sql) ──────────────
    elsif v_promo ~ '^poklon-[2-9a-hj-np-z]{10}-(t|b|tb|i|ib)-\d{1,7}-\d{1,7}$' then
      v_gm := regexp_match(v_promo, '^poklon-([2-9a-hj-np-z]{10})-(t|b|tb|i|ib)-(\d{1,7})-(\d{1,7})$');
      -- One booking per box at a time, so two can't both take its last treatment.
      perform pg_advisory_xact_lock(hashtextextended('ils_gift:' || v_gm[1], 0));
      select * into v_g from public.gift_orders where code = upper(v_gm[1]);
      -- Unpaid: not active yet (sql/paketici_placeno.sql).
      if not found or v_g.status = 'otkazana' or not v_g.paid then
        return jsonb_build_object('status','invalid_promo','reason','gift_invalid');
      end if;
      select u.sessions_used, u.bonus_used, u.amount_used into v_used_s, v_used_b, v_used_a
        from public.gift_usage(v_g.code) u;
      if (v_gm[2] like '%t%' and (v_g.mode = 'iznos' or cardinality(v_g.region_ids) = 0
            or v_used_s >= coalesce(v_g.sessions, 0) or not (v_g.region_ids <@ v_ids)))
         or (v_gm[2] like '%i%' and (v_g.mode <> 'iznos' or v_gm[4]::int <= 0
            or v_used_a + v_gm[4]::int > v_g.total))
         or (v_gm[2] not like '%i%' and v_gm[4]::int <> 0)
         or (v_gm[2] like '%b%' and (cardinality(v_g.bonus_ids) = 0 or v_used_b
            or not (v_g.bonus_ids <@ v_ids)))
         or v_gm[3]::int < v_gm[4]::int then
        return jsonb_build_object('status','invalid_promo','reason','gift_used');
      end if;
    else
      return jsonb_build_object('status','invalid_promo');
    end if;
  end if;

  insert into public.reservations (id, customer_name, customer_email, customer_phone, customer_note, notes,
    date, start_time, end_time, total_duration, status, promo_code, location, laser)
  values (p_id, v_name, v_email, v_phone, nullif(trim(coalesce(p_customer_note, '')), ''),
    nullif(trim(coalesce(p_notes, '')), ''), p_date, p_start_time, make_time(v_end / 60, v_end % 60, 0),
    v_duration, 'confirmed', v_promo, p_location, v_laser);
  insert into public.reservation_services (reservation_id, service_id) select p_id, unnest(v_ids);

  return jsonb_build_object('status','ok','id',p_id,
    'end_time', lpad((v_end / 60)::text, 2, '0') || ':' || lpad((v_end % 60)::text, 2, '0'),
    'total_duration', v_duration, 'returning', v_returning);
end; $function$;
