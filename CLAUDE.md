# Infinity Laser Studio – sajt

Next.js 16 (App Router) + Supabase. Komentari u kodu su na engleskom; sav tekst koji vide klijenti je na srpskom (latinica).

## Pre rada na nekoj oblasti pročitaj

- **Paketići** (`/paketici`, `/poklon/KOD`, `/admin/paketici`, `gift_orders`, `poklon-` promo kodovi): `docs/paketici.md`
- **Dva lasera / termini po laseru**: `docs/laser-2.md`
- **Meta piksel događaji**: `docs/meta_events.md`
- **Kratki linkovi (`/ig`, `/tt`…), GA4, izvor zakazivanja (`ils_attrib`, `attribution`)**: `docs/utm.md`

## Važno

- Repo je javan: lozinke i ključevi nikad u kodu, samo u env (Vercel).
- Supabase projekat je deljen sa Skeylo OS (šabloni mejlova, SMTP, Site URL su zajednički) – Site URL ne menjati.
- SQL u `sql/` se primenjuje ručno, posle pregleda – ne pokretati migracije automatski.
- `lib/database.types.ts` se održava ručno: nova tabela ili funkcija → dopisati tip.
