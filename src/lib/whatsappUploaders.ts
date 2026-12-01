/* Phone numbers approved to add vehicles and drivers by WhatsApp live in one Sanity document under this
   ID, edited in the admin → WhatsApp uploaders. A document whose ID contains a "." is only readable
   with a login or token, so the numbers stay private. No imports: the admin's schema uses this file too. */
export const WHATSAPP_UPLOADERS_ID = "settings.whatsappUploaders";

/** Digits only, so "+91 98765 43210", "09876543210" and Green API's "919876543210@c.us" compare equal.
 *  A 10-digit number is taken as Indian and given the 91 country code. */
export function normalizePhone(value?: string | null): string {
  const digits = String(value || "").split("@")[0].replace(/\D/g, "").replace(/^0+/, "");
  return digits.length === 10 ? `91${digits}` : digits;
}
