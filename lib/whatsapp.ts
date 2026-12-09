// Shared by the admin page (browser). No secrets here, only text helpers.
export function normalizePK(raw: string): string {
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0") && d.length === 11) d = "92" + d.slice(1);   // 03xx xxxxxxx -> 923xxxxxxxxx
  return d;
}
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { timeZone: "Asia/Karachi", day: "2-digit", month: "short", year: "numeric" });

export type Creds = { name: string; loginUrl: string; username: string; password: string; pkg: string; daily: number; total: number; expires: string };

export function waMessage(c: Creds): string {
  return [
    `Assalam o Alaikum ${c.name}!`,
    `Your OmniStudio account is ready.`,
    ``,
    `Login: ${c.loginUrl}`,
    `Username: ${c.username}`,
    `Password: ${c.password}`,
    ``,
    `Package: ${c.pkg}`,
    `Daily limit: ${c.daily} credits (resets every night at 12:00 AM Pakistan time)`,
    `Total credits: ${c.total}`,
    `Valid until: ${fmtDate(c.expires)}`,
    ``,
    `Please change your password after your first login and do not share these details.`,
  ].join("\n");
}
/** Opens WhatsApp with the message ready. With no number, WhatsApp shows its own contact picker (share). */
export const waLink = (phone: string | null | undefined, text: string) =>
  `https://wa.me/${phone ? normalizePK(phone) : ""}?text=${encodeURIComponent(text)}`;

/** Renewal reminder text for the alerts list. */
export const reminderMessage = (name: string, expiresIso: string, balance: number, expired: boolean) =>
  [`Assalam o Alaikum ${name}!`,
   expired ? `Your OmniStudio package expired on ${fmtDate(expiresIso)}.` : `Your OmniStudio package expires on ${fmtDate(expiresIso)}.`,
   `Credits left: ${balance}.`, ``, `Reply here to renew and keep your account active. Thank you!`].join("\n");
