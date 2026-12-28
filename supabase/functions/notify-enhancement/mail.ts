// The mailbox every email is sent from, for notify-enhancement and
// notify-renewal. Both functions are redeployed when this file changes.
import nodemailer from "npm:nodemailer@10.6.7";
import { isReservedAddress } from "./emails.ts";
import type { Body } from "./frame.ts";

const SMTP_HOST = Deno.env.get("SMTP_HOST") || "smtp.gmail.com";
const SMTP_USER = Deno.env.get("SMTP_USER") || "";
const SMTP_PASS = Deno.env.get("SMTP_PASS") || "";
const FROM_EMAIL = Deno.env.get("FROM_EMAIL") || `The Keep <${SMTP_USER}>`;
// Port 465 is fixed: Edge Functions cannot connect out on 25 or 587.
export const mailer = SMTP_USER && SMTP_PASS
  ? nodemailer.createTransport({
      host: SMTP_HOST, port: 465, secure: true,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
      connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
      disableFileAccess: true, disableUrlAccess: true,
    })
  : null;

export async function sendEmail(to: string, subject: string, body: Body) {
  if (!mailer) return { sent: false, reason: "no_provider_key" };
  if (!to) return { sent: false, reason: "no_recipient" };
  if (isReservedAddress(to)) return { sent: false, reason: "demo_address" };
  try {
    // `to` as an object is used as given, never parsed as an address list.
    await mailer.sendMail({ from: FROM_EMAIL, to: { name: "", address: to }, subject, html: body.html, text: body.text });
    return { sent: true };
  } catch (e) {
    // The code only: the caller reads this, and a server's text can name the mailbox.
    const { responseCode, code } = e as { responseCode?: number; code?: string };
    return { sent: false, reason: `provider_${responseCode ?? code ?? "error"}` };
  }
}
