/**
 * The email for a gift-box order (/paketici). It goes to the buyer with a
 * hidden copy to the studio, or - when the buyer left no address - to the
 * studio alone. Either way it carries the whole order, so the studio can pack
 * and deliver from it.
 */
import { getLocation } from "@/lib/locations";
import {
  DELIVERY_LABEL, OCCASION_LABEL, PAYMENT_LABEL, VERSION_LABEL, formatGiftCode, formatRsd, giftFromLine,
  voucherImagePath, voucherPath, voucherQrPath,
  type Delivery, type Occasion, type Payment, type GiftVersion,
} from "@/lib/paketici";
import {
  FONT, INK, MUTED, LINE, LABEL, PHONE_DISPLAY, SITE_URL, emailButton, emailDocument, esc, firstNameOf, row,
} from "./layout";

export interface GiftOrderEmail {
  orderNo: number;
  /** The box's QR code (/poklon/<code>); null leaves the QR out. */
  code: string | null;
  /** Who it is from, as the recipient reads it ("Marko ti je poklonio"). */
  fromName: string | null;
  fromFemale: boolean;
  /**
   * The gift card picture attached to this email (lib/server/giftCard.tsx) -
   * shown in place by its content id. null: the QR is loaded from the site.
   */
  cardCid: string | null;
  version: GiftVersion;
  summary: string;
  bonus: string | null;
  total: number;
  occasion: Occasion;
  dedication: string;
  delivery: Delivery;
  payment: Payment;
  name: string;
  phone: string;
  email: string | null;
  address: string | null;
  city: string | null;
  postalCode: string | null;
  deliveryNote: string | null;
}

const studio = () => getLocation("novi_sad");

function whereLine(d: GiftOrderEmail): string {
  if (d.delivery === "studio") return `Lično preuzimanje - ${studio().address}, ${studio().name}`;
  const place = d.delivery === "novi_sad" ? "Novi Sad" : [d.postalCode, d.city].filter(Boolean).join(" ");
  return [d.address, place].filter(Boolean).join(", ");
}

function rows(d: GiftOrderEmail): [string, string][] {
  const out: [string, string][] = [
    ["Paketić", VERSION_LABEL[d.version]],
    ["Voucher", d.summary],
  ];
  if (d.bonus) out.push(["Gratis", `${d.bonus} (1 tretman)`]);
  out.push(
    ["Ukupno", formatRsd(d.total)],
    ["Plaćanje", PAYMENT_LABEL[d.payment]],
    ["Preuzimanje", DELIVERY_LABEL[d.delivery]],
    ["Adresa", whereLine(d)],
    ["Ime", d.name],
    ["Telefon", d.phone],
  );
  if (d.email) out.push(["Email", d.email]);
  out.push(["Stiker", OCCASION_LABEL[d.occasion]]);
  if (d.deliveryNote) out.push(["Napomena", d.deliveryNote]);
  return out;
}

export function giftEmailSubject(d: GiftOrderEmail, toBuyer: boolean): string {
  return toBuyer
    ? `Tvoj Infinity paketić br. ${d.orderNo} je ${d.delivery === "studio" ? "rezervisan" : "poručen"}`
    : `Nova porudžbina: paketić br. ${d.orderNo} - ${d.name}`;
}

export function giftEmailHtml(d: GiftOrderEmail, toBuyer: boolean): string {
  const first = firstNameOf(d.name);
  const pickup = d.delivery === "studio";
  const lead = toBuyer
    ? `${first ? `${esc(first)}, h` : "H"}vala! Tvoj paketić je ${pickup ? "rezervisan" : "poručen"}. Javićemo ti se telefonom da potvrdimo ${pickup ? "kada možeš da ga preuzmeš" : "dostavu"}.`
    : `Nova porudžbina sa stranice /paketici. Pozvati kupca radi potvrde.`;

  const table = rows(d).map(([k, v]) => row(esc(k), esc(v))).join("");
  const dedication = d.dedication
    ? `<p style="${LABEL}margin:22px 0 6px;">Posveta na kartončiću</p>
       <p style="${FONT}margin:0;padding:14px 16px;background:#FBF6EC;border:1px solid #EADBC0;border-radius:10px;font-size:15px;line-height:23px;color:${INK};white-space:pre-line;">${esc(d.dedication)}</p>`
    : `<p style="${FONT}margin:22px 0 0;font-size:13px;line-height:20px;color:${MUTED};">Bez posvete - ${pickup ? "kupac je piše sam pri preuzimanju" : "kartončić ostaje prazan"}.</p>`;

  // The gift card: the picture sits in the email itself (attached, shown by
  // content id), so it shows without loading anything - and saves as a file.
  const her = d.version === "zenska" ? "nju" : "njega";
  const herDat = d.version === "zenska" ? "joj" : "mu";
  const card = d.code && d.cardCid
    ? `<p style="${LABEL}margin:6px 0 10px;">${toBuyer ? `Poklon za ${her}` : "Slika poklona"}</p>
       <p style="${FONT}margin:0 0 12px;font-size:15px;line-height:23px;color:${INK};">${toBuyer
         ? `${esc(giftFromLine(d.fromName, d.fromFemale))} Infinity paketić - ovako izgleda ${her === "nju" ? "njen" : "njegov"} poklon. Sa QR kodom zakazuje termin online, a paketić je već uračunat. Sačuvaj sliku ili ${herDat} je pošalji - u prilogu je i kao fajl.`
         : "Odštampati na kartici u kutiji."}</p>
       <img src="cid:${d.cardCid}" width="300" alt="Infinity paketić - QR kod ${formatGiftCode(d.code)}" style="display:block;width:300px;max-width:100%;height:auto;border:0;border-radius:12px;">
       <p style="${FONT}margin:10px 0 0;font-size:15px;line-height:22px;font-weight:700;letter-spacing:2px;color:${INK};">${formatGiftCode(d.code)}</p>
       ${emailButton(`${SITE_URL}${voucherImagePath(d.code, true)}`, "Sačuvaj sliku", { filled: true })}
       <p style="${FONT}margin:10px 0 0;font-size:13px;line-height:20px;"><a href="${SITE_URL}${voucherPath(d.code)}" style="color:${MUTED};">Otvori poklon na sajtu</a></p>`
    : "";

  // Without the picture: the QR from the site.
  const qr = d.code && !d.cardCid
    ? `<p style="${LABEL}margin:26px 0 8px;">Kod paketića</p>
       <table role="presentation" cellpadding="0" cellspacing="0"><tr>
         <td style="padding-right:16px;vertical-align:middle;">
           <img src="${SITE_URL}${voucherQrPath(d.code)}" width="120" height="120" alt="QR kod paketića" style="display:block;border:0;">
         </td>
         <td style="vertical-align:middle;">
           <p style="${FONT}margin:0;font-size:17px;line-height:22px;font-weight:700;letter-spacing:2px;color:${INK};">${formatGiftCode(d.code)}</p>
           <p style="${FONT}margin:6px 0 0;font-size:13px;line-height:19px;color:${MUTED};">${toBuyer ? "Njime se zakazuje termin online - paketić je već uračunat. Važi i za skeniranje u studiju." : "Odštampati na kartici u kutiji."}</p>
         </td>
       </tr></table>
       ${emailButton(`${SITE_URL}${voucherPath(d.code)}`, "Otvori voucher")}`
    : "";

  const body = `
  <tr><td style="padding:18px 28px 0;">
    <p style="${FONT}margin:0;font-size:22px;line-height:29px;color:${INK};font-weight:700;">Paketić br. ${d.orderNo}</p>
    <p style="${FONT}margin:10px 0 0;font-size:15px;line-height:23px;color:${MUTED};">${lead}</p>
  </td></tr>
  <tr><td style="padding:18px 28px 0;">
    ${card}
    ${card ? `<div style="height:26px;line-height:26px;">&nbsp;</div>` : ""}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${LINE};">${table}</table>
    ${dedication}
    ${qr}
    ${toBuyer ? `<p style="${FONT}margin:22px 0 0;font-size:13px;line-height:20px;color:${MUTED};">Pitanja? Pozovi nas: ${PHONE_DISPLAY}.</p>` : ""}
  </td></tr>`;

  return emailDocument({
    title: giftEmailSubject(d, toBuyer),
    preheader: `${d.summary} · ${formatRsd(d.total)}`,
    studio: studio(),
    body,
  });
}

export function giftEmailText(d: GiftOrderEmail, toBuyer: boolean): string {
  const lines = [
    `Paketić br. ${d.orderNo}`,
    toBuyer ? "Hvala! Javićemo ti se telefonom da potvrdimo porudžbinu." : "Nova porudžbina sa stranice /paketici.",
    "",
    ...rows(d).map(([k, v]) => `${k}: ${v}`),
    "",
    d.dedication ? `Posveta:\n${d.dedication}` : "Bez posvete.",
    ...(d.code
      ? [
          "",
          `Kod paketića: ${formatGiftCode(d.code)}`,
          `Poklon (stranica): ${SITE_URL}${voucherPath(d.code)}`,
          `Slika poklona sa QR kodom: ${SITE_URL}${voucherImagePath(d.code, true)}`,
        ]
      : []),
  ];
  if (toBuyer) lines.push("", `Pitanja? ${PHONE_DISPLAY}`);
  return lines.join("\n");
}
