import qrcode from "qrcode-generator";
import { SITE_URL } from "@/lib/seo";
import { normalizeGiftCode, voucherPath } from "@/lib/paketici";

/**
 * The QR of a gift box: a GIF holding the voucher page's full address
 * (/poklon/<code>). GIF and not SVG so it also shows in emails (Gmail drops
 * SVG). Only the code's format is checked - the picture says nothing about
 * the order, the page it opens does that.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = normalizeGiftCode((await params).code);
  if (!code) return new Response("Not found", { status: 404 });

  const qr = qrcode(0, "M");
  qr.addData(`${SITE_URL}${voucherPath(code)}`);
  qr.make();
  // 8 px per module, 2 modules of quiet zone - ~300 px, sharp at 150 CSS px.
  const base64 = qr.createDataURL(8, 2).split(",")[1] ?? "";
  const gif = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));

  return new Response(gif, {
    headers: {
      "Content-Type": "image/gif",
      // A code's picture never changes.
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
