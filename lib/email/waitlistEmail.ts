/**
 * The email a client gets when every day they waited for has passed and no
 * term freed up (sql/waitlist.sql closes the request at 9h the next morning;
 * lib/server/waitlistNotify.ts sends this). Short: it did not work out, here
 * is the way back - book, or write in again for other days.
 */
import type { LocationId } from "@/lib/locations";
import { getLocation } from "@/lib/locations";
import { daysLabel, windowLabel } from "@/lib/waitlist";
import {
  ACCENT, FONT, INK, MUTED, PHONE_DISPLAY, PHONE_LINK, SITE_URL,
  emailButton, emailDocument, esc, firstNameOf,
} from "./layout";

export interface WaitlistExpiredEmailData {
  customerName: string;
  location: LocationId;
  /** The days they waited for, "YYYY-MM-DD". */
  dates: string[];
  /** Their window, minutes from midnight. */
  fromMin: number;
  toMin: number;
}

/** The booking form, open, with their studio chosen (components/HomeClient.tsx). */
function rebookUrl(location: LocationId): string {
  return `${SITE_URL}/?book=1&lokacija=${location.replace("_", "-")}`;
}

function waited(d: WaitlistExpiredEmailData): string {
  return `${daysLabel(d.dates)} (${windowLabel(d.fromMin, d.toMin)})`;
}

export function waitlistExpiredSubject(): string {
  return "Termin se nije oslobodio - lista čekanja";
}

export function waitlistExpiredHtml(d: WaitlistExpiredEmailData): string {
  const studio = getLocation(d.location);
  const firstName = firstNameOf(d.customerName);
  return emailDocument({
    title: waitlistExpiredSubject(),
    preheader: "Novi termin zakazujete za minut - ili se ponovo upišite na listu čekanja.",
    studio,
    body: `
  <tr><td style="padding:20px 28px 0;">
    <h1 style="${FONT}margin:0;font-size:24px;line-height:30px;color:${INK};font-weight:700;">Termin se nije oslobodio</h1>
    <p style="${FONT}margin:10px 0 0;font-size:15px;line-height:23px;color:${MUTED};">${firstName ? `${esc(firstName)}, b` : "B"}ili ste na listi čekanja ${esc(studio.cityLocative)} za ${esc(waited(d))}. Nažalost, u tom vremenu se nijedan termin nije oslobodio, pa Vas više ne čekamo za te dane.</p>
  </td></tr>

  <tr><td style="padding:24px 28px 0;">
    <p style="${FONT}margin:0;font-size:14px;line-height:21px;color:${INK};">Pogledajte slobodne termine za naredne dane - ili se ponovo upišite na listu čekanja i izaberite nove dane. Za pitanja smo tu na <a href="tel:${PHONE_LINK}" style="color:${ACCENT};font-weight:600;white-space:nowrap;">${PHONE_DISPLAY}</a>.</p>
    ${emailButton(rebookUrl(d.location), "Zakaži termin", { filled: true })}
  </td></tr>
`,
  });
}

/** Same content without formatting - for email programs that show text only. */
export function waitlistExpiredText(d: WaitlistExpiredEmailData): string {
  const studio = getLocation(d.location);
  return [
    "TERMIN SE NIJE OSLOBODIO",
    "",
    `Bili ste na listi čekanja ${studio.cityLocative} za ${waited(d)}. Nažalost, u tom vremenu se nijedan termin nije oslobodio, pa Vas više ne čekamo za te dane.`,
    "",
    "Pogledajte slobodne termine za naredne dane - ili se ponovo upišite na listu čekanja i izaberite nove dane.",
    `Zakaži termin: ${rebookUrl(d.location)}`,
    `Telefon: ${PHONE_DISPLAY}`,
    "",
    SITE_URL,
  ].join("\n");
}
