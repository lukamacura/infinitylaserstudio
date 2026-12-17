/**
 * The email for a gift-box order (/paketici).
 *  - To the buyer: short - thanks, the ticket with the QR and one button to
 *    save it, three lines on what to do with it, and the order in four rows.
 *  - To the studio (toBuyer false): the whole order, to pack and deliver from.
 */
import { getLocation } from "@/lib/locations";
import {
  DELIVERY_LABEL, PAYMENT_LABEL, VERSION_LABEL, bonusName, formatGiftCode, formatRsd,
  voucherQrPath, voucherTicketPath,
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
  /** The free treatment repeats the box - the buyer reads "+ 1 tretman gratis" (bonusName). */
  bonusRepeat: boolean;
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

/** Every detail - the studio's copy. */
function studioRows(d: GiftOrderEmail): [string, string][] {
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
  if (d.deliveryNote) out.push(["Napomena", d.deliveryNote]);
  return out;
}

/** The order in a few rows - what the buyer wants to check. */
function buyerRows(d: GiftOrderEmail): [string, string][] {
  const pay = d.payment === "kartica" ? "karticom" : d.delivery === "studio" ? "plaćaš u studiju" : "pouzećem";
  return [
    ["Poklon", d.bonus ? `${d.summary} + ${bonusName({ label: d.bonus, repeat: d.bonusRepeat }).toLowerCase()} gratis` : d.summary],
    ["Ukupno", `${formatRsd(d.total)}, ${pay}`],
    [d.delivery === "studio" ? "Preuzimanje" : "Dostava", whereLine(d)],
  ];
}

/** What the buyer does with the ticket - the same three steps as the thank-you screen. */
function steps(d: GiftOrderEmail): string[] {
  const her = d.version === "zenska" ? "joj" : "mu";
  return [
    "U kutiji stiže kartica sa QR kodom - ova karta je tvoja kopija.",
    `Ne možeš da čekaš? Pošalji ${her} kartu porukom.`,
    "Kad skenira QR, otvara poklon i zakazuje termin.",
  ];
}

export function giftEmailSubject(d: GiftOrderEmail, toBuyer: boolean): string {
  return toBuyer
    ? `Tvoj Infinity paketić je ${d.delivery === "studio" ? "rezervisan" : "poručen"}`
    : `Nova porudžbina: paketić br. ${d.orderNo} - ${d.name}`;
}

export function giftEmailHtml(d: GiftOrderEmail, toBuyer: boolean): string {
  return emailDocument({
    title: giftEmailSubject(d, toBuyer),
    preheader: toBuyer ? "Tvoja karta sa QR kodom je u ovom mejlu." : `${d.summary} · ${formatRsd(d.total)}`,
    studio: studio(),
    body: toBuyer ? buyerBody(d) : studioBody(d),
  });
}

/** The ticket: in the email itself (attached, shown by content id) - or, if it could not be drawn, the QR from the site. */
function ticketHtml(d: GiftOrderEmail, width: number): string {
  if (!d.code) return "";
  return d.cardCid
    ? `<img src="cid:${d.cardCid}" width="${width}" alt="Karta za Infinity paketić sa QR kodom" style="display:block;width:${width}px;max-width:100%;height:auto;border:0;border-radius:14px;">`
    : `<img src="${SITE_URL}${voucherQrPath(d.code)}" width="200" height="200" alt="QR kod paketića" style="display:block;border:0;">`;
}

function buyerBody(d: GiftOrderEmail): string {
  const first = firstNameOf(d.name);
  const pickup = d.delivery === "studio";
  const table = buyerRows(d).map(([k, v]) => row(esc(k), esc(v))).join("");
  const stepRows = steps(d).map((t, i) => `<tr>
      <td style="${FONT}width:26px;padding:4px 0;font-size:15px;line-height:22px;font-weight:700;color:#9C7535;" valign="top">${i + 1}.</td>
      <td style="${FONT}padding:4px 0;font-size:15px;line-height:22px;color:${INK};" valign="top">${esc(t)}</td>
    </tr>`).join("");

  return `
  <tr><td style="padding:18px 28px 0;">
    <p style="${FONT}margin:0;font-size:22px;line-height:29px;color:${INK};font-weight:700;">${first ? `Hvala, ${esc(first)}!` : "Hvala!"}</p>
    <p style="${FONT}margin:8px 0 0;font-size:15px;line-height:23px;color:${MUTED};">Paketić je ${pickup ? "rezervisan" : "poručen"}. Javićemo ti se telefonom da potvrdimo ${pickup ? "kada možeš da ga preuzmeš" : "dostavu"}.</p>
  </td></tr>
  ${d.code ? `<tr><td style="padding:22px 28px 0;">
    ${ticketHtml(d, 360)}
    ${emailButton(`${SITE_URL}${voucherTicketPath(d.code)}`, "Sačuvaj kartu", { filled: true })}
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:22px;">${stepRows}</table>
  </td></tr>` : ""}
  <tr><td style="padding:26px 28px 0;">
    <p style="${LABEL}margin:0 0 4px;">Tvoja porudžbina</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${table}</table>
    ${d.dedication ? `<p style="${FONT}margin:12px 0 0;font-size:14px;line-height:21px;color:${MUTED};white-space:pre-line;">Posveta: „${esc(d.dedication)}“</p>` : ""}
    <p style="${FONT}margin:20px 0 0;font-size:13px;line-height:20px;color:${MUTED};">Pitanja? Pozovi nas: ${PHONE_DISPLAY}.</p>
  </td></tr>`;
}

function studioBody(d: GiftOrderEmail): string {
  const pickup = d.delivery === "studio";
  const table = studioRows(d).map(([k, v]) => row(esc(k), esc(v))).join("");
  const dedication = d.dedication
    ? `<p style="${LABEL}margin:22px 0 6px;">Posveta na kartončiću</p>
       <p style="${FONT}margin:0;padding:14px 16px;background:#FBF6EC;border:1px solid #EADBC0;border-radius:10px;font-size:15px;line-height:23px;color:${INK};white-space:pre-line;">${esc(d.dedication)}</p>`
    : `<p style="${FONT}margin:22px 0 0;font-size:13px;line-height:20px;color:${MUTED};">Bez posvete - ${pickup ? "kupac je piše sam pri preuzimanju" : "kartončić ostaje prazan"}.</p>`;
  return `
  <tr><td style="padding:18px 28px 0;">
    <p style="${FONT}margin:0;font-size:22px;line-height:29px;color:${INK};font-weight:700;">Paketić br. ${d.orderNo}</p>
    <p style="${FONT}margin:10px 0 0;font-size:15px;line-height:23px;color:${MUTED};">Nova porudžbina sa stranice /paketici. Pozvati kupca radi potvrde.</p>
  </td></tr>
  <tr><td style="padding:18px 28px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${LINE};">${table}</table>
    ${dedication}
    ${d.code ? `<p style="${LABEL}margin:22px 0 8px;">Karta sa QR kodom · ${formatGiftCode(d.code)}</p>
    <p style="${FONT}margin:0 0 10px;font-size:13px;line-height:19px;color:${MUTED};">Poslata kupcu. U kutiju ide odštampana QR kartica: skeniraj je telefonom i prevuci „Veži QR kod“. Paketić radi tek kad je u adminu označen kao plaćen.</p>
    ${ticketHtml(d, 200)}` : ""}
  </td></tr>`;
}

export function giftEmailText(d: GiftOrderEmail, toBuyer: boolean): string {
  if (!toBuyer) {
    return [
      `Paketić br. ${d.orderNo}`,
      "Nova porudžbina sa stranice /paketici.",
      "",
      ...studioRows(d).map(([k, v]) => `${k}: ${v}`),
      "",
      d.dedication ? `Posveta:\n${d.dedication}` : "Bez posvete.",
      ...(d.code ? ["", `Kod paketića: ${formatGiftCode(d.code)}`] : []),
      "",
      "U kutiju ide odštampana QR kartica: skeniraj je telefonom i prevuci „Veži QR kod“. Paketić radi tek kad je u adminu označen kao plaćen.",
    ].join("\n");
  }
  const first = firstNameOf(d.name);
  const pickup = d.delivery === "studio";
  return [
    first ? `Hvala, ${first}!` : "Hvala!",
    `Paketić je ${pickup ? "rezervisan" : "poručen"}. Javićemo ti se telefonom da potvrdimo ${pickup ? "kada možeš da ga preuzmeš" : "dostavu"}.`,
    ...(d.code
      ? ["", `Sačuvaj kartu sa QR kodom: ${SITE_URL}${voucherTicketPath(d.code)}`, ...steps(d).map((t, i) => `${i + 1}. ${t}`)]
      : []),
    "",
    ...buyerRows(d).map(([k, v]) => `${k}: ${v}`),
    ...(d.dedication ? [`Posveta: „${d.dedication}“`] : []),
    "",
    `Pitanja? ${PHONE_DISPLAY}`,
  ].join("\n");
}
