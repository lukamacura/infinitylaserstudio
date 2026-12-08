import type { Metadata } from "next";
import { supabase } from "@/lib/supabase";
import { paperFontVars } from "@/lib/paperFonts";
import ReferralView from "./ReferralView";

/**
 * Link iz VIP kluba mobilne aplikacije (sql/app_referrals.sql): klijentkinja
 * sa bar 5 tretmana ga šalje drugarici, a drugarica dobija ceo prvi tretman
 * besplatno. Ovde ostavi ime i telefon; prijava ide na listu Upiti, pa je
 * studio zove i zakazuje. Zakazivanje na sajtu se ne menja.
 */
export const metadata: Metadata = {
  title: "Poklon: prvi tretman besplatno",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function PreporukaPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const clean = decodeURIComponent(code).trim().toLowerCase();

  let name: string | null = null;
  let failed = false;
  if (/^[a-z]{1,12}-[2-9a-hjkmnp-z]{5}$/.test(clean)) {
    const { data, error } = await supabase.rpc("referral_public", { p_code: clean });
    const d = data as { status?: string; name?: string } | null;
    if (error) failed = true;
    else if (d?.status === "ok" && d.name) name = d.name;
  }

  return (
    <div className={paperFontVars}>
      <ReferralView code={clean} from={name} failed={failed} />
    </div>
  );
}
