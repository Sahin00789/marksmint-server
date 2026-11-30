import { createTransport, type Transporter } from 'nodemailer';
import { env, isProduction, isTest } from '../config/env.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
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

export function verificationEmail(link: string): Pick<MailMessage, 'subject' | 'text'> {
  return {
    subject: 'Verify your Marksmint email address',
    text: `Confirm your email address to finish setting up your school.\n\n${link}\n\nThis link expires in 24 hours.`,
  };
}

export function registrationOtpEmail(code: string): Pick<MailMessage, 'subject' | 'text'> {
  return {
    subject: 'Your Marksmint verification code',
    text: `Use this one-time code to verify your email and continue school registration:\n\n${code}\n\nThis code expires in 10 minutes. If you did not request it, ignore this email.`,
  };
}

export function loginOtpEmail(code: string): Pick<MailMessage, 'subject' | 'text'> {
  return {
    subject: 'Your MarksMint sign-in code',
    text: `Use this one-time code to sign in to your MarksMint staff account:\n\n${code}\n\nThis code expires in 10 minutes. If you did not request it, ignore this email.`,
  };
}

export function teacherWelcomeEmail(input: {
  schoolName: string;
  teacherName: string;
  loginUrl: string;
}): Pick<MailMessage, 'subject' | 'text'> {
  const { schoolName, teacherName, loginUrl } = input;
  return {
    subject: `Welcome to ${schoolName} on MarksMint`,
    text: [
      `Hello ${teacherName},`,
      '',
      `You have been added as a teacher at ${schoolName} on MarksMint.`,
      '',
      `Sign in here: ${loginUrl}`,
      '',
      'How to sign in:',
      '- Choose email OTP and enter this address; we will send a one-time code.',
      '- If this address is a Gmail account, you can also continue with Google.',
      '',
      'Your purpose on MarksMint is to update marks in the subjects assigned to you for examinations.',
      '',
      'If you were not expecting this email, contact your school administrator.',
    ].join('\n'),
  };
}
