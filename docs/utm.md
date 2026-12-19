# UTM kratki linkovi, GA4 i izvor zakazivanja

Stanje: 19. 12. 2026. Traži: Filip (Skeylo).

## Kratki linkovi (`/ig`, `/tt`…)

Organski kanali dobijaju kratak link na našem domenu, a server ga preusmerava na početnu sa punim UTM oznakama. Meta oglasi nose `utm_medium=paid_social`, organski `social` (push iz aplikacije: `push`), pa se u GA4 ne mešaju.

| Link | Gde stoji | utm_source / utm_medium / utm_content |
| --- | --- | --- |
| `/ig` | Instagram bio | instagram / social / bio |
| `/tt` | TikTok bio | tiktok / social / bio |
| `/yt` | YouTube opis kanala | youtube / social / channel |
| `/ytv` | YouTube opis videa | youtube / social / video |
| `/story` | Instagram Story sticker | instagram / social / story |
| `/igdm` | Instagram poruke (radnice) | instagram / social / dm |
| `/fb` | Facebook stranica | facebook / social / page |
| `/viber` | Infinity Community Viber | viber / social / community |
| `/app` | Push iz Infinity aplikacije | infinity_app / push / push |

- `utm_campaign=organic`, osim kad link ima `?c=<slug>` (`[a-z0-9-]{1,60}`): `/ytv?c=rano-otvaranje-poklona` → `utm_campaign=rano-otvaranje-poklona`. Neispravan `c` daje `organic`.
- Ostali parametri (`fbclid`, `igshid`) idu dalje bez izmene. Prosleđuje se i sam `c`. To ne smeta: početna ga ne čita, a GA4 ga ignoriše.
- Kod: `lib/shortLinks.ts` (jedna mapa, **novi kanal = jedan red**) → `redirects()` u `next.config.ts`. Na Vercelu se izvršava u rutiranju, pre strane i bez funkcije.
- **302, nikad 301**: pretraživač trajno pamti 301, pa promena oznake ne bi stigla do onih koji su već kliknuli.
- `/IG` = `/ig` (Vercel ne razlikuje velika i mala slova). `/ig/` prvo gubi kosu crtu (308, Next), pa 302. Host bez `www` Vercel prvo prebaci na `www` (307, podešavanje domena).
- Putanja kratkog linka ne sme da bude strana (`app/<putanja>`). U sitemap-u ih nema (`app/sitemap.ts` navodi samo strane).

## GA4

- Web stream **Sajt** (`https://www.infinitylaserstudio.com`), Measurement ID **`G-09SFHXD13L`**, upisan u kod (`lib/ga4.ts`). Property `infinity-c465d` pripada mobilnoj aplikaciji (Firebase), sajt ne ide tamo. `NEXT_PUBLIC_GA4_ID` u Vercelu može da ga zameni, npr. za probni property.
- Tag je u `app/layout.tsx`, zajedno sa Google Ads tagom: jedan `gtag.js`, odložen kao Meta piksel. Radi samo u produkciji.
- GA4 ima svoj tag i **nije spojen** sa Google Ads tagom (`GT-NGBP7VTG`, on šalje samo na `AW-18503108271`). Da su spojeni, Ads config bi slao i drugi GA4 page view, bez UTM oznaka.
- U streamu je „Redact data → URL query parameter keys“ isključen, pa se UTM ne seče.
- Prvi `page_view` ulazi u red odmah, sa adresom kakva je u tom trenutku. `gtag.js` stiže kasnije, a posetilac je možda već prešao na drugu stranu, pa bi UTM inače nestao. `?poklon=` se pre toga skida.
- GA4 ne vidi admin strane, `/poklon/<kod>` i `/k/<kod>` (kod je ključ poklona).
- Događaji (u GA4 Admin → Events označiti oba kao **key event**):

| Događaj | Gde | Kada | Parametri |
| --- | --- | --- | --- |
| `purchase` | `components/BookingModal.tsx` | termin sačuvan, isti trenutak kad i Meta `Purchase` (i za termin iz paketa ili paketića) | `transaction_id` (id rezervacije), `value` (RSD, ono što klijentkinja plaća), `currency: RSD`, `studio`, `new_customer` |
| `paketic_purchase` | `app/paketici/GiftFlow.tsx` | porudžbina paketića sačuvana | `transaction_id` (`paketic-<br>`), `value`, `currency: RSD`, `gift_version`, `gift_mode` |

- Ne šalju ga zakazivanja koja osoblje unosi (`/cekanje`, admin).
- Ceo tok zakazivanja i porudžbine paketića ostaje na `infinitylaserstudio.com`, pa cross-domain podešavanje ne treba.
- **Nema cookie banera ni Consent Mode-a**: GA4 (kao i Meta i Clarity) radi bez pitanja, pa sve sesije imaju izvor.

## Izvor uz svaki termin i paketić (`ils_attrib`)

- Prvi dolazak na sajt (bilo koja javna strana) zapisuje cookie **`ils_attrib`**: `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `fbclid`, `gclid`, `referrer` (drugi sajt, bez query-ja), `landing` (samo prvi deo putanje) i `at` (vreme). Cookie važi 30 dana, first-touch (posle se ne prepisuje). Kod: `lib/attribution.ts`, `components/FirstTouch.tsx`.
- Safari cookie koji upiše skripta čuva najviše 7 dana. Kasniji povratak tamo izgleda kao prvi dolazak.
- Forma za zakazivanje ga šalje uz `/api/booking-confirm`, a server ga upisuje u **`reservations.attribution`** samo ako je prazno (rezervaciju pravi `public_create_booking`, koji se ne menja). Porudžbina paketića ga šalje uz `/api/paketici` → **`gift_orders.attribution`**.
- Prikaz: detalji termina u kalendaru (red „Izvor“), kartica paketića u `/admin/paketici` i **CSV na `/fnl`** (dugme CSV: termini zakazani u izabranom periodu i studiju, sa svim kolonama izvora, bez podataka klijenta).
- SQL: `sql/attribution.sql` (dve `jsonb` kolone, ništa drugo). Dok nije primenjen, sajt radi normalno, izvor se samo loguje, a CSV javlja da kolona ne postoji.

## /fnl „Odakle dolaze“

Poseta sa organskog medija (`social`, `social-network`, `social-media`, `sm`, `push`) beleži se kao `org-<source>` (`lib/funnel.ts`) i prikazuje kao **„Organske objave (bez reklame)“**. Bez toga bi `utm_source=instagram` ili `facebook` upao u „Reklama (Instagram / Facebook)“.

## Test (bez probnog zakazivanja i porudžbine)

```sh
for p in ig tt yt ytv story igdm fb viber app; do curl -s -o /dev/null -w "/$p %{http_code} %{redirect_url}\n" https://www.infinitylaserstudio.com/$p; done
curl -sI "https://www.infinitylaserstudio.com/ytv?c=rano-otvaranje-poklona" | grep -i location
curl -sIL https://infinitylaserstudio.com/IG/ | grep -i "^location"
```

Cookie: DevTools → Application → Cookies → `ils_attrib` (prvo obrisati postojeći). GA4: Realtime ili DebugView posle otvaranja `/ig`.
