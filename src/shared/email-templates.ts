/**
 * Transactional email templates.
 *
 * Email clients (Outlook, Gmail) do not support modern CSS reliably, so the
 * layout uses inline styles, nested tables and a fixed 600px shell. Every
 * value supplied by a tenant is HTML-escaped before it reaches a template.
 */

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

/**
 * Email clients cannot use the app's local assets. The symbol stays remote;
 * the wordmark is live HTML text so it remains sharp and legible even when
 * images are blocked.
 */
const MARKS_MINT_MARK_URL =
  'https://res.cloudinary.com/dhhzoshz7/image/upload/v1795708519/Glossy_Graduation_Checklist_M_Icon_tca5p7.png';

const paragraphStyle =
  'margin:0 0 14px;color:#475569;font-size:14px;line-height:1.7;';
const mutedStyle = 'margin:0;color:#64748B;font-size:12px;line-height:1.6;';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderLayout(input: {
  title: string;
  preheader: string;
  eyebrow: string;
  heading: string;
  /** May contain markup; callers must escape any tenant-supplied text. */
  introHtml: string;
  bodyHtml: string;
  footnote?: string;
}): string {
  const year = new Date().getUTCFullYear();

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light" />
<title>${escapeHtml(input.title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#EFF3F2;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#EFF3F2;">${escapeHtml(input.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#EFF3F2;padding:36px 12px;">
  <tr>
    <td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#FFFFFF;border:1px solid #E3EAE8;border-radius:18px;overflow:hidden;">
        <tr>
          <td style="height:4px;background-color:#0F766E;font-size:0;line-height:0;">&nbsp;</td>
        </tr>
        <tr>
          <td bgcolor="#FFFFFF" style="padding:26px 34px 22px;border-bottom:1px solid #EEF2F1;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td valign="middle">
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                    <tr>
                      <td valign="middle" style="padding:0 10px 0 0;">
                        <img src="${MARKS_MINT_MARK_URL}" width="42" alt="" aria-hidden="true" style="display:block;width:42px;max-width:100%;height:auto;border:0;" />
                      </td>
                      <td valign="middle" style="font-family:Arial,Helvetica,sans-serif;line-height:1;">
                        <div style="font-size:23px;line-height:1;font-weight:700;letter-spacing:-0.03em;color:#003873;white-space:nowrap;">Marks<span style="color:#01A29E">Mint</span></div>
                        <div style="padding-top:4px;font-size:7px;line-height:1;font-weight:700;letter-spacing:0.18em;color:#64748B;white-space:nowrap;">ACADEMIC RECORDS</div>
                      </td>
                    </tr>
                  </table>
                </td>
                <td valign="middle" align="right" style="color:#94A3B8;font-family:Arial,sans-serif;font-size:9px;font-weight:700;letter-spacing:0.16em;white-space:nowrap;">SECURE DELIVERY</td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:32px 34px 8px;font-family:Arial,sans-serif;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="width:20px;height:2px;background-color:#0F766E;font-size:0;line-height:0;">&nbsp;</td>
                <td style="padding-left:10px;color:#0F766E;font-size:10px;font-weight:700;letter-spacing:0.16em;">${escapeHtml(input.eyebrow)}</td>
              </tr>
            </table>
            <h1 style="margin:20px 0 12px;color:#0B2E2A;font-size:26px;line-height:1.25;letter-spacing:-0.02em;font-weight:700;">${escapeHtml(input.heading)}</h1>
            <p style="${paragraphStyle}">${input.introHtml}</p>
          </td>
        </tr>
        <tr>
          <td style="padding:16px 34px 30px;font-family:Arial,sans-serif;">${input.bodyHtml}</td>
        </tr>
        ${
          input.footnote
            ? `<tr>
          <td style="padding:0 34px 28px;font-family:Arial,sans-serif;">
            <div style="border-left:3px solid #0F766E;background-color:#F8FAFA;padding:12px 16px;color:#64748B;font-size:12px;line-height:1.6;">${escapeHtml(input.footnote)}</div>
          </td>
        </tr>`
            : ''
        }
        <tr>
          <td style="background-color:#FAFCFB;border-top:1px solid #EEF2F1;padding:18px 34px;font-family:Arial,sans-serif;color:#94A3B8;font-size:11px;line-height:1.6;">
            MarksMint — trustworthy academic records for schools.<br />© ${year} MarksMint. This is an automated message; please do not reply.
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

function otpBlock(code: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#0B2E2A;border-radius:14px;">
    <tr>
      <td align="center" style="padding:24px 16px;font-family:Arial,sans-serif;">
        <span style="display:inline-block;border:1px solid rgba(255,255,255,0.18);border-radius:999px;padding:4px 11px;color:#5EEAD4;font-size:9px;font-weight:700;letter-spacing:0.16em;">ONE-TIME CODE</span>
        <div title="Click once to select the code" style="margin:14px 0 8px;color:#FFFFFF;font-family:'Courier New',Courier,monospace;font-size:36px;font-weight:700;letter-spacing:10px;line-height:1.3;user-select:all;cursor:pointer;">${escapeHtml(code)}</div>
        <div style="color:#99F6E4;font-size:11px;line-height:1.5;">Tap the code once to select it, then copy it into MarksMint</div>
      </td>
    </tr>
  </table>`;
}

function primaryButton(href: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px;">
    <tr>
      <td align="center" bgcolor="#0F766E" style="background-color:#0F766E;border-radius:10px;font-family:Arial,sans-serif;">
        <a href="${escapeHtml(href)}" style="display:inline-block;padding:14px 26px;color:#FFFFFF;font-size:13px;font-weight:700;letter-spacing:0.01em;text-decoration:none;">${escapeHtml(label)}</a>
      </td>
    </tr>
  </table>`;
}

function openAppButton(appUrl: string | undefined, label: string): string {
  return appUrl ? primaryButton(appUrl, label) : '';
}

function stepsList(steps: string[]): string {
  return `<div style="border-top:1px solid #E2E8F0;padding-top:18px;font-family:Arial,sans-serif;">
    <div style="margin-bottom:6px;color:#0F172A;font-size:13px;font-weight:700;">Getting started</div>
    <ol style="margin:0;padding-left:20px;color:#475569;font-size:13px;line-height:1.9;">
      ${steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}
    </ol>
  </div>`;
}

export function verificationEmail(link: string): EmailContent {
  return {
    subject: 'Verify your Marksmint email address',
    text: `Confirm your email address to finish setting up your school.\n\n${link}\n\nThis link expires in 24 hours.`,
    html: renderLayout({
      title: 'Verify your email',
      preheader: 'Confirm your email address to finish setting up your school.',
      eyebrow: 'EMAIL VERIFICATION',
      heading: 'Verify your email address',
      introHtml: 'Confirm this address to finish setting up your school on MarksMint.',
      bodyHtml: [
        primaryButton(link, 'Verify my email'),
        `<p style="${mutedStyle}">The link is valid for <strong>24 hours</strong>. If you did not request it, you can ignore this email.</p>`,
      ].join(''),
      footnote: 'If the button does not work, paste the verification link into your browser.',
    }),
  };
}

export function registrationOtpEmail(code: string, appUrl?: string): EmailContent {
  return {
    subject: 'Verify your email to finish setting up MarksMint',
    text: `Welcome to MarksMint!\n\nUse this one-time code to verify your email and continue school registration:\n\n${code}\n\nThis code expires in 10 minutes. If you did not request it, ignore this email.`,
    html: renderLayout({
      title: 'Verify your email',
      preheader: 'Your school registration verification code is inside.',
      eyebrow: 'SCHOOL REGISTRATION',
      heading: 'Confirm your email address',
      introHtml:
        "You're one step away from setting up your school on MarksMint. Enter the code below to continue registration.",
      bodyHtml: [
        otpBlock(code),
        `<p style="${mutedStyle};margin-top:16px;">The code is valid for <strong>10 minutes</strong>. If you did not request it, you can safely ignore this email.</p>`,
        `<div style="margin-top:22px;">${openAppButton(appUrl, 'Open MarksMint to continue')}</div>`,
      ].join(''),
      footnote: 'Your school is created only after you complete the registration form.',
    }),
  };
}

export function loginOtpEmail(code: string, appUrl?: string): EmailContent {
  return {
    subject: 'Your MarksMint sign-in code',
    text: `Use this one-time code to sign in to your MarksMint staff account:\n\n${code}\n\nThis code expires in 10 minutes. If you did not request it, ignore this email.`,
    html: renderLayout({
      title: 'Your sign-in code',
      preheader: 'Use this one-time code to sign in to MarksMint.',
      eyebrow: 'SIGN-IN CODE',
      heading: 'Here is your sign-in code',
      introHtml: 'Use this one-time code to sign in to your MarksMint staff account.',
      bodyHtml: [
        otpBlock(code),
        `<p style="${mutedStyle};margin-top:16px;">Valid for <strong>10 minutes</strong>. For your security, never share this code — MarksMint staff will never ask for it.</p>`,
        `<div style="margin-top:22px;">${openAppButton(appUrl, 'Open MarksMint to sign in')}</div>`,
      ].join(''),
      footnote: 'This code was sent because a sign-in was requested for this email address.',
    }),
  };
}

export function schoolAdminWelcomeEmail(input: {
  adminName: string;
  schoolName: string;
  loginUrl: string;
  dashboardUrl: string;
}): EmailContent {
  const { adminName, schoolName, loginUrl, dashboardUrl } = input;

  return {
    subject: `Welcome to MarksMint — ${schoolName} is ready`,
    text: [
      `Hello ${adminName},`,
      '',
      `Congratulations — ${schoolName} is now registered on MarksMint.`,
      '',
      'As the school administrator, you can set up academic years, classes, subjects and teachers, then enter marks and publish results.',
      '',
      `Sign in: ${loginUrl}`,
      `Your dashboard: ${dashboardUrl}`,
      '',
      'Sign in with email OTP (enter this address and we will send a one-time code), or continue with Google if this address is a Gmail account.',
      '',
      'If you did not register this school, contact MarksMint support.',
    ].join('\n'),
    html: renderLayout({
      title: 'Welcome to MarksMint',
      preheader: `${schoolName} is registered. Your MarksMint administrator account is ready.`,
      eyebrow: 'WELCOME, SCHOOL ADMIN',
      heading: 'Welcome to MarksMint',
      introHtml: `Your school <strong style="color:#0F172A;">${escapeHtml(schoolName)}</strong> is registered. As the administrator, you manage academic records for the whole school from one place.`,
      bodyHtml: [
        primaryButton(dashboardUrl, 'Go to your dashboard'),
        stepsList([
          `Sign in as ${adminName} with email OTP or your Google account.`,
          'Set up the active academic year, classes and subjects.',
          'Add teachers and assign the subjects they will teach.',
          'Enter marks and publish results when examinations are complete.',
        ]),
      ].join(''),
      footnote: 'If you did not register this school, you can ignore this email.',
    }),
  };
}

export function teacherWelcomeEmail(input: {
  schoolName: string;
  teacherName: string;
  loginUrl: string;
}): EmailContent {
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
    html: renderLayout({
      title: 'Welcome to MarksMint',
      preheader: `You have been added as a teacher at ${schoolName}.`,
      eyebrow: 'WELCOME TO THE TEAM',
      heading: 'Welcome to MarksMint',
      introHtml: `Hello ${escapeHtml(teacherName)}, you have been added as a teacher at <strong style="color:#0F172A;">${escapeHtml(schoolName)}</strong>.`,
      bodyHtml: [
        primaryButton(loginUrl, 'Sign in to MarksMint'),
        stepsList([
          'Choose email OTP and enter this address; we will send a one-time code.',
          'If this is a Gmail account, you can also continue with Google.',
          'Your administrator will assign your subjects; you update marks for those examinations.',
        ]),
      ].join(''),
      footnote: 'If you were not expecting this email, contact your school administrator.',
    }),
  };
}
