import { createTransport, type Transporter } from 'nodemailer';
import { env, isProduction, isTest } from '../config/env.js';

export {
  loginOtpEmail,
  registrationOtpEmail,
  schoolAdminWelcomeEmail,
  teacherWelcomeEmail,
  verificationEmail,
} from './email-templates.js';
export type { EmailContent } from './email-templates.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Branded HTML alternative; plain text remains the accessible fallback. */
  html?: string;
  /** Token link is only logged outside production. */
  sensitiveLink?: string;
}

let smtpTransport: Transporter | null = null;

function getSmtpTransport(): Transporter {
  if (!smtpTransport) {
    smtpTransport = createTransport({
      host: env.SMTP_HOST!,
      port: env.SMTP_PORT!,
      secure: env.SMTP_SECURE,
      auth: { user: env.SMTP_USER!, pass: env.SMTP_PASS! },
    });
  }
  return smtpTransport;
}

/**
 * Mail delivery is pluggable: "smtp" sends through the configured relay,
 * "console" logs the message for development, and "none" suppresses it.
 * Tests always use console output so integration runs never send real mail.
 */
export async function sendMail(message: MailMessage): Promise<void> {
  if (env.MAIL_DRIVER === 'smtp' && !isTest) {
    await getSmtpTransport().sendMail({
      from: env.SMTP_FROM!,
      to: message.to,
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
    });
    return;
  }

  if (env.MAIL_DRIVER === 'none') {
    // eslint-disable-next-line no-console
    console.warn(`[mail:disabled] ${message.subject} -> ${message.to}`);
    return;
  }

  // eslint-disable-next-line no-console
  console.info(
    `[mail] to=${message.to} subject=${JSON.stringify(message.subject)}` +
      (isProduction || !message.sensitiveLink
        ? ''
        : `\n  link: ${message.sensitiveLink}`),
  );
  if (env.LOG_LEVEL === 'debug') {
    // eslint-disable-next-line no-console
    console.debug(message.text);
  }
}

/**
 * Fire-and-forget delivery for signup/sign-in flows: a relay outage must not
 * fail an otherwise valid registration or leave an unhandled rejection.
 */
export function queueMail(message: MailMessage): void {
  void sendMail(message).catch((error: unknown) => {
    // eslint-disable-next-line no-console
    console.error('[mail] delivery failed:', error);
  });
}
