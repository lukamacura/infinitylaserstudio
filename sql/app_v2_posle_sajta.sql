-- ════════════════════════════════════════════════════════════════════════════
-- Mobilna aplikacija v2: ostatak sql/app_v2.sql koji čeka novi sajt.
-- Pokrenuti TEK kad je objavljen sajt sa:
--   - app/preporuka/[code] koji samo vodi na zakazivanje (bez prijave u VIP klub)
--   - app/api/app/push-tick koji prima {"kinds": [...]} (lib/server/push.ts)
-- Do tada objavljen sajt i dalje zove referral_claim, a dnevni push nije uključen.
-- ════════════════════════════════════════════════════════════════════════════

-- Stari VIP klub: prijave preko /preporuka više ne idu. Stare prijave ostaju u tabeli.
revoke all on function public.referral_claim(text, text, text, text, text) from anon, authenticated;

-- Dnevne push poruke (podsetnik za sutra, "za nedelju dana", "vreme je", nagrada):
-- svaki dan u 16:00 UTC (17h zimi, 18h leti). Iz sql/mobile_app.sql, nikad nije pokrenuto.
select cron.schedule('app-push', '0 16 * * *', 'select public.app_push_kick()');
