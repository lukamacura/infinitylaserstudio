import type { Metadata } from "next";
import { supabase } from "@/lib/supabase";
import { paperFontVars } from "@/lib/paperFonts";
import ReferralView from "./ReferralView";

/**
 * Link sa kodom drugarice iz mobilne aplikacije (sql/app_v2.sql): nova
 * klijentkinja dobija −10% na prvi tretman. Stranica pokazuje kod i otvara
 * zakazivanje sa već upisanim kodom; zakazivanje ga proverava kao svaki kod.
 */
export const metadata: Metadata = {
  title: "Poklon: −10% na prvi tretman",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function PreporukaPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  // ANA-K7M2P iz poruke ili ana-k7m2p iz linka; "ref-" kako stoji na rezervaciji.
  const clean = decodeURIComponent(code).trim().toLowerCase().replace(/^ref-/, "");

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
