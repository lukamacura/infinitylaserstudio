/**
 * The gift card picture: "Marko ti je poklonio Infinity paketić", what is in
 * the box, the dedication and a large QR - one PNG (1080×1350, a phone's
 * portrait) to save, send or print. Served at /poklon/<code>/slika and put
 * into the buyer's email, so the QR never depends on the email loading an
 * image from the site. Server-only.
 *
 * Fonts: Poppins and DM Serif Display as TTF in lib/server/fonts (OFL) - the
 * site's woff2 files can't be read by the image renderer. They are traced into
 * the server build by next.config.ts (outputFileTracingIncludes).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import qrcode from "qrcode-generator";
import { SITE_URL } from "@/lib/seo";
import { formatGiftCode, giftFromLine, voucherPath } from "@/lib/paketici";

export interface GiftCardData {
  code: string;
  orderNo: number;
  /** Who it is from - null: "Stigao ti je". */
  fromName: string | null;
  fromFemale: boolean;
  /** "Noge + Intima" / "50.000 RSD" */
  what: string;
  /** "6 tretmana laserske epilacije" */
  sub: string;
  /** The free treatment ("Nausnice"); null without one. */
  bonus: string | null;
  dedication: string;
}

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

type CardFont = { name: string; data: Buffer; weight: 400 | 600; style: "normal" };
let fontsPromise: Promise<CardFont[]> | null = null;

/** Read once per server instance; a failed read is tried again next time. */
function loadFonts(): Promise<CardFont[]> {
  const dir = join(process.cwd(), "lib/server/fonts");
  const font = (file: string, name: string, weight: 400 | 600) =>
    readFile(join(dir, file)).then((data): CardFont => ({ name, data, weight, style: "normal" }));
  fontsPromise ??= Promise.all([
    font("Poppins-Regular.ttf", "Poppins", 400),
    font("Poppins-SemiBold.ttf", "Poppins", 600),
    font("DMSerifDisplay-Regular.ttf", "DM Serif", 400),
  ]).catch((err) => {
    fontsPromise = null;
    throw err;
  });
  return fontsPromise;
}

/**
 * The voucher page's address as a QR - an SVG, and the largest size up to
 * `max` px where every module is a whole number of pixels (even modules scan
 * best).
 */
function qrImage(code: string, max: number): { src: string; px: number } {
  const qr = qrcode(0, "M");
  qr.addData(`${SITE_URL}${voucherPath(code)}`);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 2;
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
  }
  const size = n + quiet * 2;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">` +
    `<rect width="${size}" height="${size}" fill="#FFFFFF"/><path d="${d}" fill="#22150C"/></svg>`;
  return {
    src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`,
    px: Math.floor(max / size) * size,
  };
}

/** One line, at most `max` characters - the card has room for about three lines. */
function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** The picture as a response - pass headers to name the file or cache it. */
export async function renderGiftCard(d: GiftCardData, headers?: Record<string, string>): Promise<ImageResponse> {
  const fonts = await loadFonts();
  const dedication = clip(d.dedication, 140);
  const whatSize = d.what.length > 34 ? 42 : d.what.length > 22 ? 50 : 60;
  const qr = qrImage(d.code, 290);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "56px 70px",
          background: "linear-gradient(165deg, #2B1C31 0%, #180F1D 55%, #110A14 100%)",
          fontFamily: "Poppins",
        }}
      >
        {/* Warm light behind the greeting */}
        <div
          style={{
            position: "absolute",
            top: -260,
            left: 190,
            width: 700,
            height: 700,
            borderRadius: 700,
            display: "flex",
            background: "radial-gradient(circle, rgba(217,180,111,0.30) 0%, rgba(217,180,111,0) 70%)",
          }}
        />

        <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
          <div style={{ display: "flex", fontSize: 22, fontWeight: 600, letterSpacing: 8, color: "#D9B46F" }}>
            INFINITY LASER STUDIO
          </div>
          <div style={{ display: "flex", marginTop: 34, fontFamily: "DM Serif", fontSize: 60, color: "#F6EBDD", textAlign: "center" }}>
            {giftFromLine(d.fromName, d.fromFemale)}
          </div>
          <div style={{ display: "flex", fontFamily: "DM Serif", fontSize: 100, lineHeight: 1.05, color: "#E8C98A" }}>
            Infinity paketić
          </div>
        </div>

        {/* The voucher itself, on paper */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            marginTop: 64,
            width: 940,
            padding: "40px 56px 44px",
            borderRadius: 40,
            background: "#FBF6EC",
            boxShadow: "0 30px 80px rgba(0,0,0,0.45)",
          }}
        >
          <div style={{ display: "flex", fontSize: 20, fontWeight: 600, letterSpacing: 6, color: "#9C7535" }}>
            {`PAKETIĆ BR. ${d.orderNo}`}
          </div>
          <div style={{ display: "flex", marginTop: 16, fontFamily: "DM Serif", fontSize: whatSize, lineHeight: 1.1, color: "#2A1D12", textAlign: "center" }}>
            {d.what}
          </div>
          <div style={{ display: "flex", marginTop: 8, fontSize: 26, color: "#6F5A45" }}>{d.sub}</div>
          {d.bonus && (
            <div style={{ display: "flex", marginTop: 18, padding: "10px 26px", borderRadius: 999, background: "#EFE2C6", color: "#7A5A26", fontSize: 24, fontWeight: 600 }}>
              {`+ ${d.bonus.toLowerCase()} gratis`}
            </div>
          )}
          {dedication && (
            <div style={{ display: "flex", marginTop: 24, maxWidth: 780, fontFamily: "DM Serif", fontSize: 32, lineHeight: 1.25, color: "#3B2A1A", textAlign: "center" }}>
              {`„${dedication}“`}
            </div>
          )}

          <div style={{ display: "flex", width: "100%", marginTop: 30, borderTop: "3px dashed rgba(156,117,53,0.35)" }} />

          <div style={{ display: "flex", alignItems: "center", width: "100%", marginTop: 30 }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- drawn by the image renderer, not a page */}
            <img src={qr.src} width={qr.px} height={qr.px} alt="" style={{ borderRadius: 14 }} />
            <div style={{ display: "flex", flexDirection: "column", marginLeft: 40, flex: 1 }}>
              <div style={{ display: "flex", fontSize: 38, fontWeight: 600, letterSpacing: 4, color: "#22150C" }}>
                {formatGiftCode(d.code)}
              </div>
              <div style={{ display: "flex", marginTop: 12, fontSize: 26, lineHeight: 1.35, color: "#3B2A1A" }}>
                Skeniraj kod i zakaži termin - paketić je već uračunat.
              </div>
              <div style={{ display: "flex", marginTop: 14, fontSize: 22, color: "#9C7535" }}>infinitylaserstudio.com</div>
            </div>
          </div>
        </div>
      </div>
    ),
    { width: CARD_WIDTH, height: CARD_HEIGHT, fonts, headers },
  );
}

/** The picture as PNG bytes - for an email attachment. */
export async function giftCardPng(d: GiftCardData): Promise<Buffer> {
  const res = await renderGiftCard(d);
  if (!res.ok) throw new Error(`gift card: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
