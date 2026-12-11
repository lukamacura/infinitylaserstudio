-- ════════════════════════════════════════════════════════════════════════════
-- Mobilna aplikacija (ILS/infinity-app): nalog za Apple / Google recenziju.
--
-- Prijava u aplikaciji ide kodom na mejl, a recenzent ne može da primi naš
-- mejl. Za ovaj jedan mejl aplikacija ne šalje kod, nego 6 cifara sa ekrana
-- "Proveri mejl" koristi kao lozinku (REVIEW_EMAIL u src/lib/config.ts).
-- Kod se upisuje samo u napomene za recenziju u App Store Connect / Play
-- Console, NE u ovaj fajl: pre pokretanja zameni <KOD> sa 6 cifara.
--
-- Nalog već ima karton (ime, telefon, grad, pol), pa recenzent posle prijave
-- odmah vidi aplikaciju. Termin koji zakaže je pravi zahtev u adminu, pod
-- imenom "Apple Review": osoblje ga samo otkaže.
--
-- Primenjeno 2026-12-11 (execute_sql, ne kao migracija: kod ne ostaje u istoriji).
-- Promena koda: update auth.users set encrypted_password = extensions.crypt('<KOD>', extensions.gen_salt('bf'))
--               where email = 'review@infinitylaserstudio.com';
-- ════════════════════════════════════════════════════════════════════════════

begin;

with u as (
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change, email_change_token_new,
                          email_change_token_current, phone_change, phone_change_token, reauthentication_token,
                          is_sso_user, is_anonymous)
  values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
          'review@infinitylaserstudio.com', extensions.crypt('<KOD>', extensions.gen_salt('bf')), now(),
          '{"provider": "email", "providers": ["email"]}', '{"email_verified": true}', now(), now(),
          '', '', '', '', '', '', '', '', false, false)
  returning id, email
),
i as (
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  select gen_random_uuid(), u.id, u.id::text, 'email',
         jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true, 'phone_verified', false),
         now(), now(), now()
    from u
  returning user_id
)
insert into public.app_accounts (user_id, name, phone, location, newcomer, gender)
select user_id, 'Apple Review', '0601234567', 'novi_sad', true, 'zene' from i;

commit;
