# Infinity paketići – kako radi

Stanje: 16. 12. 2026.

## Ukratko

Novogodišnja kutija sa voucherom za lasersku epilaciju, ograničeno na 50 komada.

1. Kupac (najčešće muškarac) pogleda video na **/paketici** i poruči paketić.
2. Dobija **kartu sa QR kodom**: odmah na ekranu, u mejlu i kao sliku za čuvanje. To je njegova kopija – može da je pošalje porukom ako ne želi da čeka kutiju.
3. **U kutiji je odštampana kartica sa QR kodom** (vidi „Odštampane kartice“). Oba QR koda vode na isti poklon.
4. Studio u adminu označi **Plaćeno** – tek tada paketić radi (stranica poklona i zakazivanje).
5. Ona (primalac) skenira QR → **/poklon/KOD** → „Luka ti je poklonio Infinity paketić“ → otvori poklon → vidi šta je dobila → zakaže termin.
6. Svaki termin zakazan sa paketićem se **automatski obračunava**: koliko tretmana ili koliko novca je ostalo računa se iz rezervacija.

## Pravila (odluke vlasnika – ne vraćati)

- **Broj paketića** (`order_no`, „br. 5“) je samo interni: admin, mejl studiju, beleška na terminu. Nikad ga ne vide kupac ni primalac.
- **Karta** je minimalistička: „Infinity paketić“, isečci kao bioskopska ulaznica, veliki QR i „Skeniraj i otvori poklon“. Bez imena, broja, koda i sadržaja – iznenađenje se otkriva tek na stranici.
- **Nema stikera** na kutiji, samo posveta. Kolona `occasion` u bazi je obavezna, pa API uvek upisuje `'bez'`.
- **Nema evra** pored iznosa u dinarima.
- Na prvom koraku porudžbine piše samo **Za nju / Za njega** (bez opisa mašne).
- Prvi korak (18. 12. 2026): kartice **Za nju / Za njega** jedna pored druge, a **ispod njih snimak kutije** u zlatnom okviru (`BoxVideo`, isti kao na landingu) sa oznakom „Paketić za nju“ – njegova kutija je druga. Snimak uzima visinu koja ostane na ekranu i igra samo dok je porudžbina otvorena.
- Na delu za zakazivanje (stranica poklona) **nema broja telefona**. Telefon je samo na porukama o grešci (nepostojeći ili otkazan kod).
- Brojač „Samo 50 paketića · još X“ na /paketici ostaje (to je preostala zaliha, ne broj paketića).
- Koraci porudžbine bez sitnog ponavljanja (17. 12. 2026): gratis tretman se vidi samo na traci 3 · 6 · 8 i u podnožju (bez zlatnog čipa), zbir samo u podnožju, greške u formi kratke („Upiši broj telefona.“), promena dostave briše stare greške.
- Korak „Koliko tretmana?“: piše minimum, nikad raspon „od–do“ – **telo minimalno 6, lice minimalno 10** (odluka 18. 12. 2026). Samo deo koji važi za izabrane regije (`minimumLine` u `GiftFlow.tsx`); lice se prepoznaje po rečima lice / lica / nausnice / brada.
- Izbor regija u porudžbini: kartice sa slikama regija (iste kao u formi za zakazivanje), bez brzih predloga („Najčešće“) – izbačeni 17. 12. 2026.
- Kad je gratis isti tretman kao paketić (npr. Nausnice + brada × 6, Celo lice × 8, muški Pazuh × 6), kupcu i njoj piše **„+ 1 tretman gratis“** (6 + 1), ne dva puta isto ime (`bonusName`, `repeat`). Studio (admin, mejl studiju, Telegram, beleška na terminu) i dalje vidi pravo ime tretmana.

## Tok i fajlovi

| Korak | Gde |
|---|---|
| Landing sa videom | `app/paketici/page.tsx`, `VslFrame.tsx` (YouTube, id i trajanje u `lib/paketici.ts`: `VSL_YOUTUBE_ID`, `VSL_MINUTES`) |
| Kutija (drugi ekran, `#kutija`) | `page.tsx` + `BoxVideo.tsx`: snimak otvorene kutije `public/paketici/kutija.mp4` (720×1280 H.264, ide napred pa nazad da petlja nema skok, ~1,3 MB) i poster `kutija.webp` (prvi kadar). Učitava se tek kad se priđe ekranu, pauzira kad se ode. Ispod: „Ovo ona otvara“, šta je u kutiji, 3 koraka, isto dugme. Na prvom ekranu ispod dugmeta vodi dole pilula „Pogledaj paketić“ (sličica kutije + strelica), od 620 px visine ekrana; njeno mesto se oduzima od visine VSL-a (`.pk-vsl` u `paketici.css`). Izvor je bio GIF od 253 MB – na sajt nikad GIF, samo video |
| Dugmad → porudžbina | `LandingCta.tsx` (dugme + brojač, dva na strani) → `openOrder()` (`order.ts`) → `OrderSheet.tsx` (jedan `GiftFlow` za celu stranu, van centrirane kolone) |
| Porudžbina po koracima | `app/paketici/GiftFlow.tsx`: za → nacin → (iznos \| regije → broj) → dostava → podaci → posveta → pregled → hvala |
| Pregled („papir“) | `app/paketici/GiftSheet.tsx` |
| Snimanje porudžbine | `app/api/paketici/route.ts` – cena se **ponovo računa iz baze** (`quoteGift`), cena iz pregledača se ne uzima |
| Ekran „hvala“ | `StepDone` u `GiftFlow.tsx`: karta, 3 koraka, dugme SAČUVAJ KARTU |
| Mejl | `lib/email/paketiciEmail.ts` – kupcu kratko (karta, dugme, 3 koraka, porudžbina u 3 reda); studiju poseban mejl sa svim detaljima na `BOOKING_NOTIFY_EMAIL` (od 16. 12. 2026). Telegram grupi kroz isti n8n webhook kao zakazivanja (`N8N_WEBHOOK_URL`, `lib/server/giftNotify.ts`): poruka u obliku termina, označena „PAKETIĆ (nije zakazan termin)“, kao lista čekanja; `N8N_PAKETICI_WEBHOOK_URL` samo ako paketići ikad dobiju svoj tok. Ključ mejla je kod paketića, ne broj (brojevi kreću od 1 posle brisanja testova, a Resend pamti ključ 24 h) |
| Karta (slika) | `lib/server/giftCard.tsx` → `/poklon/KOD/slika` (PNG 1080×1350) |
| Stranica za čuvanje karte | `app/poklon/[code]/karta/page.tsx` – na nju vodi dugme iz mejla |
| Dugme „Sačuvaj kartu“ | `app/poklon/SaveGiftImage.tsx` – iPhone: meni za deljenje → „Sačuvaj sliku“; Android i računar: direktno preuzimanje |
| Stranica poklona | `app/poklon/[code]/page.tsx` + `GiftReveal.tsx` (zamotan poklon, otvaranje, konfete – zamotan pri svakom otvaranju dok se ne zakaže prvi termin, posle toga odmah pokazuje šta je ostalo) |
| Zakazivanje sa paketićem | `/?poklon=KOD` → `components/BookingModal.tsx` (`VoucherBanner`) |
| Admin | `app/admin/paketici/page.tsx` + `lib/giftOrders.ts` |
| Odštampana kartica | `/k/KOD` → `app/k/[code]/page.tsx` (vezana → `/poklon/KOD`; nevezana → `CardGate.tsx`: admin prijava ako treba, izbor kupovine, „Veži QR kod“ prevlačenjem – `SlideToBind.tsx`) |
| Paketić u kalendaru | `components/AdminGiftBox.tsx` u detaljima termina (`app/admin/page.tsx`): šta je paketić, kupac, plaćen, šta je ovaj termin uzeo, koliko je ostalo |
| QR kodovi za štampu | `scripts/kartice-qr.mjs` → `npm run kartice` → folder `kartice-qr/` |

Meta događaji: samo custom `Paketic…` (`PaketicView`, `PaketicVslPlay`, `PaketicVsl50`, `PaketicStart`, `PaketicCheckout`, `PaketicPurchase`), iz pregledača i sa servera sa istim ID-jem. Paketić **ne sme** da šalje standardni `Purchase` – on znači samo zakazan termin. Vidi `docs/meta_events.md`.

## Baza

SQL: `sql/paketici.sql` i `sql/paketici_redeem.sql` (oba primenjena u Supabase), `sql/paketici_kartice.sql` (kolona `card_code`) i `sql/paketici_placeno.sql` (paketić radi tek kad je plaćen) – oba primenjena 16. 12. 2026. Šema se menja ručno, posle pregleda.

### Tabela `gift_orders`

Jedan red po paketiću: tip (`mode`: `iznos` / `regije` / `paket`), `sessions`, `region_ids`, `bonus` + `bonus_ids` (gratis tretman), `total`, posveta i potpis (`from_name`, `from_female`), dostava, plaćanje, kupac, `code`, `card_code` (odštampana kartica u kutiji, prazno dok se ne veže).

- **Upis** samo preko `create_gift_order(p)` (security definer, samo service role). Advisory lock čini „prebroj pa upiši“ jednim korakom, pa dve porudžbine u istoj sekundi ne mogu obe da uzmu 50. paketić (`raise 'sold_out'`).
- **Čitanje i izmena**: admini (RLS `is_admin()`) – samo `paid`, `card_code` i otkazivanje (`status`).
- **Aktivan = plaćen** (`paid`). Neplaćen: stranica poklona kaže „još nije aktiviran“, `gift_voucher_state` vraća `inactive`, `public_create_booking` odbija (`sql/paketici_placeno.sql`).
- **Status**: admin koristi samo `otkazana` (i „Vrati“ → `nova`). Ostali statusi (`potvrdjena`, `poslata`, `preuzeta`) postoje u bazi, ali se više ne koriste. Otkazan paketić vraća mesto u zalihu i njegov QR prestaje da važi.
- **Kod** (`gift_code()`): 10 znakova bez slova i cifara koje se mešaju (nema 0/O, 1/I), oko 10¹⁵ kombinacija – ne može se pogoditi. Kod je ključ, zato stranica poklona ne pokazuje podatke kupca.

### Obračun – ništa se ne upisuje kao brojač

Svaki termin zakazan sa paketićem nosi oznaku u `reservations.promo_code`:

```
poklon-<kod>-<vrsta>-<pokriveno>-<skinuto>
poklon-nz7rc6llzp-ib-15000-12000
```

- `vrsta`: `t` jedan od tretmana paketića · `i` deo iznosa · `b` gratis tretman (može uz `t` ili `i`: `tb`, `ib`)
- `pokriveno`: koliko RSD paketić plaća na ovom terminu (ostatak klijentkinja doplaćuje u studiju)
- `skinuto`: koliko RSD je skinuto sa iznosa (0 osim za `i`)

`gift_usage(kod)` prebroji potvrđene termine (`confirmed`, `pending`) sa tom oznakom:

| Tip | Obračun |
|---|---|
| Iznos | Svaka poseta skida cenu sa iznosa; ako je ostalo manje od cene, razliku plaća u studiju |
| Regije / paket (2–8, paketi 3·6·8) | Svaki termin troši 1 tretman; termin mora da sadrži sve regije iz paketića |
| Gratis tretman | Jednom, uz bilo koji termin – osim kad pokriva istu kožu kao tretman iz paketića (isti tretman, ili ga već pokriva Celo telo / Celo lice, ili dva tretmana lica): tada ide na svoj termin, forma (`BookingModal`, `voucherClash`) ne pušta oba na isti termin, jer bi gratis propao |
| Otkazan termin | Sam vraća tretman ili iznos – nema ručne korekcije |

- `gift_voucher_state(kod)` – ono što forma za zakazivanje sme da zna (sadržaj i šta je ostalo, bez podataka kupca); anon može da je zove.
- `public_create_booking` – grana `poklon-` proverava paketić pod advisory lockom po kodu, pa dve osobe ne mogu istovremeno da uzmu poslednji tretman.

Zašto ovako: jedan izvor istine (rezervacije), nema brojača koji može da se raskorači sa stvarnim stanjem, a otkazivanje se samo vraća. Pretraga po `promo_code` je trivijalna na ~3.000 rezervacija; indeks treba tek kod stotina hiljada.

## Odštampane kartice (QR u kutiji)

Kartice se štampaju unapred i ne pripadaju nijednom paketiću dok se ne spakuju. Zato nema redosleda koji može da se pomeša.

1. **Jednom:** `npm run kartice` (ili `npm run kartice -- 20`) napravi `kartice-qr/` u root-u: `001.svg`… za dizajnera, `001.png`… (984 px) i `spisak.csv`. Svaki QR vodi na `https://www.infinitylaserstudio.com/k/KOD`, gde je KOD nasumičan (ista abeceda kao `gift_code()`). Skripta ne prepisuje postojeći folder.
2. **Pakovanje:** kamerom telefona skeniraš bilo koju karticu. Ako telefon nije prijavljen, odmah traži admin šifru. Zatim: velika QR ikonica, „Veži QR kod“ i kupovine bez QR koda (broj, kupac, cena, za nju/njega, sadržaj, posveta, plaćeno ili ne). Jedna kupovina je odmah izabrana, od više dodirneš pravu → **prevučeš udesno**. Posle toga „QR kod je vezan · Paketić br. N“, uz „Odveži“ za pogrešan paketić. Kratak potez ili dodir ne vezuje ništa.
3. **Ona skenira:** vezana i plaćena → `/poklon/KOD` („X ti je poklonio…“). Vezana a neplaćena, ili nevezana (rezervna, izgubljena) → „Ovaj poklon još nije aktiviran“ + telefon. Otkazan paketić → „više ne važi“, kao i digitalna karta.

- `kartice-qr/` je u `.gitignore` – repo je javan, a kod vezane kartice otvara poklon. Nevezani kodovi ne vrede ništa, pa folder ne treba čuvati: ako se izgubi, napravi se nov.
- U bazi se pamti samo vezana kartica (`card_code`, unique). Tabela kartica ne postoji – odštampan kod koji nikad nije vezan ne radi ništa.
- Nevezanu karticu skenira samo studio (u kutiju ide tek vezana), zato nevezana kartica odmah vodi na admin prijavu.
- Za štampu: QR najmanje 2,5–3 cm, taman na svetlom, beli rub oko koda ostaje, mat papir. Pre celog tiraža probni otisak skenirati iPhone-om i Android-om.

## Admin (/admin/paketici)

Namerno jednostavno (odluka vlasnika 16. 12. 2026):

- Vrh: prodato od 50 i naplaćeno. Pretraga po imenu, telefonu, broju ili kodu.
- Dve grupe: **Čeka uplatu** (paketić još ne radi) i **Plaćeni · aktivni**; otkazani su skriveni.
- Kartica porudžbine: ime, cena, za nju/njega + sadržaj, dostava, posveta, a kad se koristi jedan red „Korišćen · ostalo …“. Dva velika polja: **QR vezan / Bez QR koda** i dugme **Označi plaćeno / Plaćeno**. Dole sitno: telefon, „Odveži QR“, „Otkaži“ (dva dodira).
- U kalendaru (`app/admin/page.tsx`) termin sa paketićem ima ikonicu poklona. U detaljima termina (`AdminGiftBox`): br. i sadržaj paketića (iznos / regije / paket + gratis), kupac, za nju/njega, plaćen, šta je ovaj termin uzeo i **koliko je ostalo** (tretmani urađeno/zakazano ili RSD, gratis) – računa se iz rezervacija, isto kao što ona vidi na stranici poklona i u formi za zakazivanje.

## Stvari koje moraju da se poklapaju

Ako menjaš jedno, promeni i drugo:

- `GIFT_LIMIT` (`lib/paketici.ts`) ↔ `gift_orders_limit()` (SQL)
- Abeceda koda: `gift_code()` ↔ `GIFT_CODE_RE` ↔ `GIFT_PROMO_RE` (`lib/giftPromo.ts`) ↔ `ALPHABET` u `scripts/kartice-qr.mjs` ↔ check na `card_code`
- Adresa odštampane kartice: `SITE_URL` + `/k/` u `scripts/kartice-qr.mjs` ↔ ruta `app/k/[code]` – **kad su kartice odštampane, ruta `/k/` se ne sme menjati**
- Format `poklon-…`: `lib/giftPromo.ts` ↔ regex u `gift_usage` i `public_create_booking`
- Pravila regija (kombinacije, celo telo, celo lice): `lib/paketici.ts` ↔ `components/booking/shared.tsx`
- Fontovi karte: `lib/server/fonts/*.ttf` + `outputFileTracingIncludes` u `next.config.ts` (`/poklon/[code]/slika`, `/api/paketici`)
- `gift_orders` tip u `lib/database.types.ts` je pisan ručno
- Poster videa je YouTube thumbnail – `images.remotePatterns` za `i.ytimg.com` u `next.config.ts`

## Pre lansiranja (otvoreno 16. 12. 2026)

- Šifra je uklonjena 16. 12. 2026. Još stoji **`robots: noindex`** u `app/paketici/page.tsx` – skinuti kad treba da se vidi na Google-u.
- Test porudžbine su obrisane 16. 12. 2026 i brojanje vraćeno na 1. Nove test porudžbine otkazati u adminu (ili obrisati) – **brojanje više ne vraćati na 1**: ID Meta kupovine je `paketic-<broj>`, pa bi prava porudžbina sa istim brojem u roku od 48 h bila odbačena kao duplikat test porudžbine.
- Plaćanje karticom se pojavljuje tek sa `NEXT_PUBLIC_PAKETICI_KARTICA=1`.
- Pouzeće: označiti **Plaćeno** čim kurir potvrdi isporuku – ne čekati uplatu kurirske službe, inače ona skenira a poklon još „nije aktiviran“.

## Testiranje lokalno

- Porudžbina sa lokalnog servera upisuje se u **pravu bazu** i šalje pravi mejl. Za proveru izgleda, POST `/api/paketici` presresti (npr. Playwright `page.route`) i vratiti `{ ok: true, order_no, code, remaining, total }`.
- Kod testiranja blokirati Meta / Clarity zahteve da test ne uđe u statistiku.
- Karta se vidi direktno na `/poklon/KOD/slika`.
