import { loadGiftVoucher } from "@/lib/server/paketici";
import { hasPaketiciAccess } from "@/lib/server/paketiciAccess";
import { renderGiftCard } from "@/lib/server/giftCard";
import { giftContents, normalizeGiftCode, voucherImageName } from "@/lib/paketici";

/**
 * The gift card picture of a box (lib/server/giftCard.tsx) - what "Sačuvaj
 * sliku" saves and the voucher page shows. ?preuzmi=1 asks the browser to
 * download it. Only a real, valid box gets one.
 */
export const runtime = "nodejs"; // the fonts are read from disk

export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = normalizeGiftCode((await params).code);
  if (!code) return new Response("Not found", { status: 404 });
  // While paketići are being tested: to the voucher page, which asks for the password.
  if (!(await hasPaketiciAccess())) {
    return new Response(null, { status: 307, headers: { Location: `/poklon/${code}`, "Cache-Control": "no-store" } });
  }

  const v = await loadGiftVoucher(code);
  if (v === "error") return new Response("Try again", { status: 503, headers: { "Retry-After": "30" } });
  if (!v || v.cancelled) return new Response("Not found", { status: 404 });

  const download = new URL(req.url).searchParams.has("preuzmi");
  const { what, sub } = giftContents(v.mode, v.total, v.regions, v.sessions);
  try {
    return await renderGiftCard(
      { code, orderNo: v.orderNo, fromName: v.fromName, fromFemale: v.fromFemale, what, sub, bonus: v.bonus, dedication: v.dedication },
      {
        // The address is the box's key - kept out of shared caches and search.
        "Cache-Control": "private, max-age=600",
        "X-Robots-Tag": "noindex",
        ...(download ? { "Content-Disposition": `attachment; filename="${voucherImageName(code)}"` } : {}),
      },
    );
  } catch (err) {
    console.error("[poklon] gift card not drawn:", err);
    return new Response("Try again", { status: 503 });
  }
}
