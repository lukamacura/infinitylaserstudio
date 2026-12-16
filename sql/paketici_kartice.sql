-- Infinity paketići: the printed card in the box (docs/paketici.md).
-- Additive: one nullable column on gift_orders; nothing existing changes.
--
-- The cards are printed ahead of time (scripts/kartice-qr.mjs), each with a
-- random code and a QR to /k/<card>. A card belongs to no box until an admin
-- scans it with a phone while packing and taps the box: that stores the code
-- here. /k/<card> then opens the box's own page (/poklon/<code>); a card that
-- is not bound shows "not activated yet".
--
-- Same alphabet as gift_code(). Unique: one card, one box. Admins already may
-- update gift_orders (gift_orders_admin_update), so nothing else is needed.

alter table public.gift_orders
  add column if not exists card_code text unique
  check (card_code ~ '^[2-9A-HJ-NP-Z]{10}$');
