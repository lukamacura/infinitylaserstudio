/**
 * The QR codes for the printed gift-box cards (docs/paketici.md).
 *
 *   npm run kartice          → 60 cards
 *   npm run kartice -- 20    → 20 cards
 *
 * Writes kartice-qr/ in the project root: 001.svg … (vector, for the
 * designer), 001.png … (the same, 1000+ px) and spisak.csv. Each QR holds
 * https://www.infinitylaserstudio.com/k/<card> - a random code that belongs
 * to no box until an admin scans the card while packing (app/k/[code]).
 * So the files can be made any time, and a lost one is worth nothing.
 *
 * kartice-qr/ is in .gitignore: the repo is public, and a bound card's code
 * opens that box. Refuses to overwrite an existing folder - the designer may
 * already have those files; delete it by hand for a fresh set.
 *
 * Must match: the alphabet with gift_code() (sql/paketici.sql) and
 * GIFT_CODE_RE (lib/paketici.ts); the address with SITE_URL (lib/seo.ts) and
 * the route app/k/[code].
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { randomInt } from "node:crypto";
import { deflateSync, crc32 } from "node:zlib";
import { join } from "node:path";
import qrcode from "qrcode-generator";

const SITE_URL = "https://www.infinitylaserstudio.com";
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const OUT = join(process.cwd(), "kartice-qr");
/** White border around the code, in modules - 4 is what the QR standard asks for print. */
const QUIET = 4;
/** PNG pixels per module: ~1000 px, sharp at 3 cm even at 800 dpi. */
const PNG_SCALE = 24;

const count = Number(process.argv[2] ?? 60);
if (!Number.isInteger(count) || count < 1 || count > 500) {
  console.error("Broj kartica: ceo broj od 1 do 500, npr. npm run kartice -- 60");
  process.exit(1);
}
if (existsSync(OUT)) {
  console.error(`Folder ${OUT} već postoji - obriši ga ručno ako želiš nove kodove.`);
  process.exit(1);
}

/** 10 characters, no look-alikes (no 0/O, 1/I) - like gift_code(). */
function cardCode() {
  let c = "";
  for (let i = 0; i < 10; i++) c += ALPHABET[randomInt(ALPHABET.length)];
  return c;
}

/** One path of 1×1 squares, black on a white square - a designer can recolour the path. */
function svg(qr) {
  const n = qr.getModuleCount();
  const size = n + QUIET * 2;
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + QUIET} ${r + QUIET}h1v1h-1z`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size * 10}" height="${size * 10}" shape-rendering="crispEdges">`
    + `<rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>\n`;
}

/** The same code as a greyscale PNG - Node's zlib is all a PNG needs. */
function png(qr) {
  const n = qr.getModuleCount();
  const size = (n + QUIET * 2) * PNG_SCALE;
  const stride = size + 1; // each row starts with its filter byte (0 = none)
  const raw = Buffer.alloc(stride * size, 255);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0;
    const r = Math.floor(y / PNG_SCALE) - QUIET;
    if (r < 0 || r >= n) continue;
    for (let x = 0; x < size; x++) {
      const c = Math.floor(x / PNG_SCALE) - QUIET;
      if (c >= 0 && c < n && qr.isDark(r, c)) raw[y * stride + 1 + x] = 0;
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth; colour type 0 (grey), the rest 0
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT);
const codes = new Set();
while (codes.size < count) codes.add(cardCode());

const rows = ["broj,kod,adresa"];
let i = 0;
for (const code of codes) {
  const name = String(++i).padStart(3, "0");
  const url = `${SITE_URL}/k/${code}`;
  // "M" like the digital ticket - with a short address the code stays coarse and easy to scan.
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  writeFileSync(join(OUT, `${name}.svg`), svg(qr));
  writeFileSync(join(OUT, `${name}.png`), png(qr));
  rows.push(`${name},${code},${url}`);
}
writeFileSync(join(OUT, "spisak.csv"), rows.join("\n") + "\n");

console.log(`Gotovo: ${count} kartica u ${OUT}`);
