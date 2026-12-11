-- ─────────────────────────────────────────────────────────────────────────────
-- Packages switched off on the site (2026-12-04).
--
-- bundle_month_open now says every month is full, so:
--   - public_bundle_closed_months lists every month of the booking window and
--     the booking form hides packages (the plan step is skipped, no message);
--   - public_create_booking refuses a NEW package (paket-N-T): invalid_promo,
--     reason bundles_full.
-- Not affected: prepaid visits of packages already sold (paket-N-T-r), gift
-- boxes (poklon-), and the admin (admin_create_booking), which still books
-- packages.
--
-- To turn packages back on (30% rule again): run sql/bundle_capacity.sql
-- again - it restores bundle_month_open and leaves the rest as is.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.bundle_month_open(p_location text, p_day date)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  -- Packages off by hand (sql/bundles_off.sql); the 30% rule is in sql/bundle_capacity.sql.
  select false;
$$;

revoke all on function public.bundle_month_open(text, date) from public, anon, authenticated;

-- Check after applying:
--   select public.public_bundle_closed_months('novi_sad'), public.public_bundle_closed_months('sombor');
--     → {2026-12} (every month of the window) for both
