-- Infinity paketići: a box works only once it is paid (docs/paketici.md).
-- The admin marks it paid in /admin/paketici; until then its page says "not
-- activated yet" (app/poklon) and booking with it is refused here.
--
-- 1) gift_voucher_state: an unpaid box answers 'inactive' (lib/giftPromo.ts).
-- 2) public_create_booking: the poklon- branch also refuses an unpaid box.
--    Patched in place - only that one line - so the rest of the live function
--    (laser-2 and later changes) stays exactly as it is. Safe to run twice.

create or replace function public.gift_voucher_state(p_code text)
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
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
end; $function$;

do $patch$
declare
  v_fn  constant regprocedure := 'public.public_create_booking(uuid,text,text,text,text,date,time without time zone,uuid[],text,text,text)'::regprocedure;
  v_old constant text := 'if not found or v_g.status = ''otkazana'' then';
  v_new constant text := 'if not found or v_g.status = ''otkazana'' or not v_g.paid then';
  v_def text := pg_get_functiondef(v_fn);
begin
  if position(v_new in v_def) > 0 then
    raise notice 'public_create_booking: already checks paid';
    return;
  end if;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'public_create_booking: the gift check was not found exactly once - patch by hand';
  end if;
  -- create or replace keeps the owner and the grants.
  execute replace(v_def, v_old, v_new);
end
$patch$;
