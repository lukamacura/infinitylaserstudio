/**
 * The gift ticket: a minimal cinema-style ticket - "Infinity paketić" on the
 * top, a tear line with notches, and on the stub one large QR with one line:
 * "Skeniraj i otvori poklon". No number, no name, no contents: who it is from
 * and what is inside are revealed on the page the QR opens (/poklon/<code>).
 * One PNG (1080×1350, a phone's portrait) to save, send or print - the box
 * also holds a printed card that opens the same page (/k/<card>). Served at /poklon/<code>/slika and put into the
 * buyer's email, so the QR never depends on the email loading an image from
 * the site. Server-only.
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
import { voucherPath } from "@/lib/paketici";
import { SPARKLE } from "@/app/paketici/GiftBox";

export interface GiftCardData {
  code: string;
}

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

/** Behind the ticket - the notches are cut in this colour, so it stays flat where they are. */
const NIGHT = "#170E1B";
const PAPER = "#FBF6EC";
const INK = "#2A1D12";
const GOLD = "#9C7535";
const GOLD_LINE = "rgba(156,117,53,0.42)";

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
    `<rect width="${size}" height="${size}" fill="${PAPER}"/><path d="${d}" fill="#22150C"/></svg>`;
  return {
    src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`,
    px: Math.floor(max / size) * size,
  };
}

const sparkleSrc = `data:image/svg+xml;base64,${Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-12 -12 24 24"><path d="${SPARKLE}" fill="#F1DCAE"/></svg>`,
).toString("base64")}`;

/** Gold sparkles on the night around the ticket. */
const SPARKLES = [
  { left: 58, top: 96, size: 34, opacity: 0.9 },
  { left: 1000, top: 150, size: 22, opacity: 0.7 },
  { left: 40, top: 1180, size: 22, opacity: 0.6 },
  { left: 990, top: 1230, size: 36, opacity: 0.85 },
];

/** The picture as a response - pass headers to name the file or cache it. */
export async function renderGiftCard(d: GiftCardData, headers?: Record<string, string>): Promise<ImageResponse> {
  const fonts = await loadFonts();
  const qr = qrImage(d.code, 600);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: NIGHT,
          fontFamily: "Poppins",
        }}
      >
        {/* Warm light above the ticket */}
        <div
          style={{
            position: "absolute",
            top: -380,
            left: 140,
            width: 800,
            height: 800,
            borderRadius: 800,
            display: "flex",
            background: "radial-gradient(circle, rgba(217,180,111,0.24) 0%, rgba(217,180,111,0) 68%)",
          }}
        />
        {SPARKLES.map((s, i) => (
          // eslint-disable-next-line @next/next/no-img-element -- drawn by the image renderer, not a page
          <img key={i} src={sparkleSrc} width={s.size} height={s.size} alt="" style={{ position: "absolute", left: s.left, top: s.top, opacity: s.opacity }} />
        ))}

        {/* The ticket */}
        <div style={{ display: "flex", flexDirection: "column", width: 860, boxShadow: "0 40px 90px rgba(0,0,0,0.5)", borderRadius: 40 }}>
          {/* Top: the name of the gift */}
          <div style={{ display: "flex", padding: "26px 26px 0", background: PAPER, borderTopLeftRadius: 40, borderTopRightRadius: 40 }}>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                width: "100%",
                padding: "40px 40px 34px",
                border: `2px solid ${GOLD_LINE}`,
                borderBottomWidth: 0,
                borderTopLeftRadius: 24,
                borderTopRightRadius: 24,
              }}
            >
              <div style={{ display: "flex", fontSize: 17, fontWeight: 600, letterSpacing: 7, color: GOLD }}>INFINITY LASER STUDIO</div>
              <div style={{ display: "flex", marginTop: 14, fontFamily: "DM Serif", fontSize: 84, lineHeight: 1.05, color: INK }}>
                Infinity<span style={{ marginLeft: 22, color: "#A8792F" }}>paketić</span>
              </div>
            </div>
          </div>

          {/* The tear line: notches cut on both sides, dashes between */}
          <div style={{ display: "flex", position: "relative", height: 64, alignItems: "center", background: PAPER }}>
            <div style={{ position: "absolute", left: -32, top: 0, width: 64, height: 64, borderRadius: 64, background: NIGHT, display: "flex" }} />
            <div style={{ position: "absolute", right: -32, top: 0, width: 64, height: 64, borderRadius: 64, background: NIGHT, display: "flex" }} />
            <div style={{ display: "flex", flex: 1, marginLeft: 52, marginRight: 52, borderTop: `4px dashed ${GOLD_LINE}` }} />
          </div>

          {/* The stub: the QR, as large as it fits, and the one thing to do with it */}
          <div style={{ display: "flex", padding: "0 26px 26px", background: PAPER, borderBottomLeftRadius: 40, borderBottomRightRadius: 40 }}>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                width: "100%",
                padding: "30px 40px 34px",
                border: `2px solid ${GOLD_LINE}`,
                borderTopWidth: 0,
                borderBottomLeftRadius: 24,
                borderBottomRightRadius: 24,
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- drawn by the image renderer, not a page */}
              <img src={qr.src} width={qr.px} height={qr.px} alt="" />
              <div style={{ display: "flex", marginTop: 18, fontFamily: "DM Serif", fontSize: 50, lineHeight: 1.1, color: INK }}>
                Skeniraj i otvori poklon
              </div>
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
