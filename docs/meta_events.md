# META Events in this web application

## Pixel ID: 924353527086297

## Standard Meta Events
### Event: PageView
 Where: layout.tsx
 Trigger: Fires on every page load
 ────────────────────────────────────────
### Event: AddToCart
 Where: BookingModal.tsx
 Trigger: User clicks NASTAVI after service selection (Step 2 → Step 3)
 ────────────────────────────────────────
### Event: InitiateCheckout
 Where: BookingModal.tsx
 Trigger: User clicks NASTAVI after date selection (Step 3 → Step 4)
 ────────────────────────────────────────
### Event: Schedule
 Where: BookingModal.tsx
 Trigger: User completes a booking
 ────────────────────────────────────────
### Event: Contact
 Where: Footer.tsx
 Trigger: User clicks the contact button
 ────────────────────────────────────────
### Event: Lead
 Where: PromoPopup.tsx
 Trigger: User submits the promo popup form
 ────────────────────────────────────────
### Event: InitiateCheckout
 Where: PromoPopup.tsx
 Trigger: User clicks "book now" inside the promo popup (after email submit)

## Custom Events

### Event: PromoPopupView
 Where: PromoPopup.tsx
 Trigger: Promo popup becomes visible
 ────────────────────────────────────────
### Event: ScrollDepth50
 Where: page.tsx
 Trigger: User scrolls past 50% of the homepage
 ────────────────────────────────────────

## Gift boxes (/paketici) – custom events only

Since 2026-12-16 the gift boxes send no standard event at all: **Purchase means a booked term, nothing else**
(the women's campaigns optimise on it). Every box event is a custom `Paketic…` event, sent from the browser
(`fbq('trackCustom', …)`) and from the server (Conversions API) under the same name and the same id, so Meta
counts it once. In Ads Manager they become custom conversions (Paketić - Kupovina / Checkout / Start / Landing).

- Browser helper: `trackPaketic()` in `lib/metaPaketic.ts` (Pixel + Clarity + `/api/meta-capi`; skips admin pages and `/poklon/`, `/k/`)
- Server: `lib/server/metaCapi.ts` (`sendCapiEvent`), used by `/api/meta-capi` and `/api/paketici`
- `/api/meta-capi` passes on only the five browser Paketic names below, only the fields in `PAKETIC_DATA_KEYS`,
  and fills `user_data` itself (IP, user agent, `_fbp`, `_fbc` or one built from `fbclid`). It refuses `PaketicPurchase`:
  that one comes only from `/api/paketici`.
- Every event: `content_name: 'Infinity paketić'`, `content_category: 'paketic'`

| Event | Where | Trigger | Extra params |
|---|---|---|---|
| `PaketicView` | `app/paketici/TrackView.tsx` | /paketici opened, once per page load | – |
| `PaketicVslPlay` | `app/paketici/VslFrame.tsx` | first tap on the video (replaced `VslPlay`) | – |
| `PaketicVsl50` | `app/paketici/VslFrame.tsx` | half the video watched (checked every 2.5 s while playing), once | – |
| `PaketicStart` | `app/paketici/GiftFlow.tsx` | the order sheet opened (IZABERI PAKETIĆ), once per page load | – |
| `PaketicCheckout` | `app/paketici/GiftFlow.tsx` | the details step (`podaci`) reached, once per page load | `value` (the offer shown), `currency: RSD`, `gift_version`, `gift_mode` |
| `PaketicPurchase` | browser: `GiftFlow.tsx` after `POST /api/paketici` ok · server: `app/api/paketici/route.ts` | the order saved | `value`, `currency: RSD`, `order_id`, `content_ids: ['paketic-<version>-<mode>']`, `content_type: product`, `num_items: 1`, `gift_version`, `gift_mode`, `delivery`, `payment` |

- Event id: `PaketicPurchase` = `paketic-<order no>` on both sides; the others a random UUID shared by the Pixel and the CAPI call.
  Meta drops a second event with the same name + id within 48 h, so **after test orders do not restart the order
  numbering** (cancel them in the admin instead - the stock counts only orders that are not cancelled).
- The server purchase carries the buyer hashed (SHA-256): `em`, `ph` (+381…, `064 123 4567` → `381641234567`),
  `fn` / `ln` (first word / the rest of the name), `ct` (post: the typed city; delivery and pickup: `novisad`),
  `country` (`rs`), `external_id` (the phone) - plus IP, user agent, `fbp`, `fbc` unhashed. Logged: only Meta's
  `events_received` / `fbtrace_id`.
- Testing in Events Manager → Test events: put the code in the env as `META_TEST_EVENT_CODE` (every server event,
  booking included, then carries it) and remove it after the test.
