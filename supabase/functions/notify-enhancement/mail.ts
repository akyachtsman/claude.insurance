// The mailbox and the frame every email is sent in, for notify-enhancement and
// notify-renewal. Both functions are redeployed when this file changes.
import nodemailer from "npm:nodemailer@10.6.7";
import { isReservedAddress } from "./emails.ts";
import { esc } from "./escape.ts";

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

export async function sendEmail(to: string, subject: string, html: string) {
  if (!mailer) return { sent: false, reason: "no_provider_key" };
  if (!to) return { sent: false, reason: "no_recipient" };
  if (isReservedAddress(to)) return { sent: false, reason: "demo_address" };
  try {
    // `to` as an object is used as given, never parsed as an address list.
    await mailer.sendMail({ from: FROM_EMAIL, to: { name: "", address: to }, subject, html });
    return { sent: true };
  } catch (e) {
    // The code only: the caller reads this, and a server's text can name the mailbox.
    const { responseCode, code } = e as { responseCode?: number; code?: string };
    return { sent: false, reason: `provider_${responseCode ?? code ?? "error"}` };
  }
}

export function shell(title: string, lines: string[]): string {
  return `<div style="font-family:system-ui,Segoe UI,Helvetica,Arial,sans-serif;max-width:560px;margin:0 auto;color:#231d3a">
    <div style="background:#5b3ee6;color:#fff;padding:18px 22px;border-radius:14px 14px 0 0;font-weight:800;font-size:18px">Harborline · The Keep</div>
    <div style="border:1px solid #ece7fb;border-top:none;border-radius:0 0 14px 14px;padding:22px">
      <h2 style="margin:0 0 12px;font-size:18px">${esc(title)}</h2>
      ${lines.map((l) => `<p style="margin:0 0 10px;font-size:14px;line-height:1.5;color:#3a3357">${l}</p>`).join("")}
      <p style="margin:18px 0 0;font-size:12px;color:#8079a3">This is an automated notification from The Keep. Coverage changes are confirmed by your licensed broker.</p>
    </div>
  </div>`;
}
