-- ─────────────────────────────────────────────────────────────────────────────
-- Where a booking / gift box order came from (docs/utm.md, lib/attribution.ts).
--
--   reservations.attribution  — the client's first visit: utm_source, utm_medium,
--   gift_orders.attribution     utm_campaign, utm_content, utm_term, fbclid,
--                               gclid, referrer, landing, at (all strings)
--
-- Written only by the server with the service role: /api/booking-confirm
-- (right after the booking form saved the reservation, only while still empty)
-- and /api/paketici (right after the order). Read by the admin (RLS as before).
--
-- Additive: existing rows keep NULL, no function changes, no trigger fires on
-- it (the reservation triggers watch date / status / location / laser only).
-- The site works with and without it - until this runs, the source is only logged.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

alter table public.reservations
  add column if not exists attribution jsonb
    check (attribution is null or (jsonb_typeof(attribution) = 'object' and pg_column_size(attribution) <= 4096));

alter table public.gift_orders
  add column if not exists attribution jsonb
    check (attribution is null or (jsonb_typeof(attribution) = 'object' and pg_column_size(attribution) <= 4096));

comment on column public.reservations.attribution is
  'First visit of the client (utm_*, fbclid, gclid, referrer, landing, at) - lib/attribution.ts';
comment on column public.gift_orders.attribution is
  'First visit of the buyer (utm_*, fbclid, gclid, referrer, landing, at) - lib/attribution.ts';

commit;
