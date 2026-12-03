import crypto from 'crypto';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import {
  buildConnectionTestEmail,
  buildKycVerificationCodeEmail,
  buildVerificationCodeEmail,
} from './emailTemplates.ts';
import type { VerificationEmailContent } from './emailTemplates.ts';

export type EmailProviderId =
  | 'smtp'
  | 'gmail'
  | 'resend'
  | 'sendgrid'
  | 'brevo'
  | 'webhook'
  | 'unconfigured';

export interface EmailVerificationEntry {
  codeHash: string;
  salt: string;
  expiresAt: number;
  attempts: number;
  sentAt: number;
}

export interface EmailServiceStatus {
  serviceReachable: true;
  configured: boolean;
  activeProvider: EmailProviderId;
  activeProviderLabel: string;
  senderAddress: string | null;
  supportedProviders: Array<{
    id: Exclude<EmailProviderId, 'unconfigured'>;
    label: string;
    configured: boolean;
    requiredEnvVars: string[];
  }>;
  setupInstructions: string;
}

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 45 * 1000;
const MAX_VERIFY_ATTEMPTS = 5;
const TRANSPORT_TIMEOUT_MS = 15_000;

function env(name: string): string {
  return (process.env[name] || '').trim();
}

function hashVerificationCode(code: string, salt: string): string {
  return crypto.scryptSync(code, salt, 64).toString('hex');
}

function verifyHashedCode(code: string, salt: string, expectedHex: string): boolean {
  try {
    const derived = crypto.scryptSync(code, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function getDefaultFromAddress(): string | null {
  const explicitFrom = env('SMTP_FROM') || env('EMAIL_FROM');
  if (explicitFrom) return explicitFrom;
  if (env('SMTP_USER') && env('SMTP_USER').includes('@')) {
    return `Chase Online Premium Banking <${env('SMTP_USER')}>`;
  }
  if (env('GMAIL_USER')) {
    return `Chase Online Premium Banking <${env('GMAIL_USER')}>`;
  }
  if (env('RESEND_API_KEY')) {
    return 'Chase Online Premium Banking <onboarding@resend.dev>';
  }
  return null;
}

function createSmtpTransporter(): { transporter: Transporter; label: string; provider: 'smtp' | 'gmail' } | null {
  if (env('SMTP_HOST') && env('SMTP_USER') && env('SMTP_PASS')) {
    const port = Number(env('SMTP_PORT')) || 587;
    const secureFlag = env('SMTP_SECURE').toLowerCase();
    const secure = secureFlag ? secureFlag === 'true' : port === 465;
    const transporter = nodemailer.createTransport({
      host: env('SMTP_HOST'),
      port,
      secure,
      connectionTimeout: TRANSPORT_TIMEOUT_MS,
      greetingTimeout: TRANSPORT_TIMEOUT_MS,
      socketTimeout: TRANSPORT_TIMEOUT_MS,
      auth: {
        user: env('SMTP_USER'),
        pass: env('SMTP_PASS'),
      },
    });
    return { transporter, label: `SMTP (${env('SMTP_HOST')})`, provider: 'smtp' };
  }

  if (env('GMAIL_USER') && env('GMAIL_APP_PASSWORD')) {
    const transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      connectionTimeout: TRANSPORT_TIMEOUT_MS,
      greetingTimeout: TRANSPORT_TIMEOUT_MS,
      socketTimeout: TRANSPORT_TIMEOUT_MS,
      auth: {
        user: env('GMAIL_USER'),
        pass: env('GMAIL_APP_PASSWORD'),
      },
    });
    return { transporter, label: 'Gmail SMTP', provider: 'gmail' };
  }

  return null;
}

export function getEmailServiceStatus(): EmailServiceStatus {
  const hasSmtp = Boolean(env('SMTP_HOST') && env('SMTP_USER') && env('SMTP_PASS'));
  const hasGmail = Boolean(env('GMAIL_USER') && env('GMAIL_APP_PASSWORD'));
  const hasResend = Boolean(env('RESEND_API_KEY'));
  const hasSendGrid = Boolean(env('SENDGRID_API_KEY') && getDefaultFromAddress());
  const hasBrevo = Boolean(env('BREVO_API_KEY') && getDefaultFromAddress());
  const hasWebhook = Boolean(env('EMAIL_WEBHOOK_URL'));

  let activeProvider: EmailProviderId = 'unconfigured';
  let activeProviderLabel = 'Not Configured';

  if (hasSmtp) {
    activeProvider = 'smtp';
    activeProviderLabel = `SMTP (${env('SMTP_HOST')})`;
  } else if (hasGmail) {
    activeProvider = 'gmail';
    activeProviderLabel = 'Gmail SMTP';
  } else if (hasResend) {
    activeProvider = 'resend';
    activeProviderLabel = 'Resend API';
  } else if (hasSendGrid) {
    activeProvider = 'sendgrid';
    activeProviderLabel = 'SendGrid API';
  } else if (hasBrevo) {
    activeProvider = 'brevo';
    activeProviderLabel = 'Brevo API';
  } else if (hasWebhook) {
    activeProvider = 'webhook';
    activeProviderLabel = 'Custom Email Webhook';
  }

  return {
    serviceReachable: true,
    configured: activeProvider !== 'unconfigured',
    activeProvider,
    activeProviderLabel,
    senderAddress: getDefaultFromAddress(),
    supportedProviders: [
      {
        id: 'smtp',
        label: 'Custom SMTP Server',
        configured: hasSmtp,
        requiredEnvVars: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'],
      },
      {
        id: 'gmail',
        label: 'Gmail App Password SMTP',
        configured: hasGmail,
        requiredEnvVars: ['GMAIL_USER', 'GMAIL_APP_PASSWORD'],
      },
      {
        id: 'resend',
        label: 'Resend Transactional Email',
        configured: hasResend,
        requiredEnvVars: ['RESEND_API_KEY', 'EMAIL_FROM'],
      },
      {
        id: 'sendgrid',
        label: 'SendGrid Email API',
        configured: hasSendGrid,
        requiredEnvVars: ['SENDGRID_API_KEY', 'EMAIL_FROM'],
      },
      {
        id: 'brevo',
        label: 'Brevo Email API',
        configured: hasBrevo,
        requiredEnvVars: ['BREVO_API_KEY', 'EMAIL_FROM'],
      },
      {
        id: 'webhook',
        label: 'Custom Email Webhook',
        configured: hasWebhook,
        requiredEnvVars: ['EMAIL_WEBHOOK_URL', 'EMAIL_WEBHOOK_SECRET'],
      },
    ],
    setupInstructions:
      'Add one provider in Settings -> Secrets: either SMTP_HOST + SMTP_USER + SMTP_PASS + SMTP_FROM, GMAIL_USER + GMAIL_APP_PASSWORD, RESEND_API_KEY, SENDGRID_API_KEY + EMAIL_FROM, BREVO_API_KEY + EMAIL_FROM, or EMAIL_WEBHOOK_URL.',
  };
}

function parseFromHeader(fromAddr: string): { name: string; email: string } {
  const match = /^(.*)<([^>]+)>$/.exec(fromAddr.trim());
  if (match) {
    return {
      name: match[1].trim().replace(/^"|"$/g, '') || 'Chase Online Premium Banking',
      email: match[2].trim(),
    };
  }
  return { name: 'Chase Online Premium Banking', email: fromAddr.trim() };
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRANSPORT_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function deliverEmailMessage(
  toEmail: string,
  content: VerificationEmailContent
): Promise<Exclude<EmailProviderId, 'unconfigured'>> {
  const smtp = createSmtpTransporter();
  if (smtp) {
    const fromAddr = getDefaultFromAddress();
    if (!fromAddr) {
      throw new Error('Set SMTP_FROM or EMAIL_FROM in Secrets for the sender email address.');
    }
    await smtp.transporter.sendMail({
      from: fromAddr,
      to: toEmail,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
    return smtp.provider;
  }

  const resendKey = env('RESEND_API_KEY');
  if (resendKey) {
    const fromAddr = getDefaultFromAddress() || 'Chase Online Premium Banking <onboarding@resend.dev>';
    const res = await fetchWithTimeout('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddr,
        to: [toEmail],
        subject: content.subject,
        text: content.text,
        html: content.html,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Resend returned HTTP ${res.status}: ${errBody || 'delivery failed'}`);
    }
    return 'resend';
  }

  const sendGridKey = env('SENDGRID_API_KEY');
  if (sendGridKey) {
    const fromAddr = getDefaultFromAddress();
    if (!fromAddr) {
      throw new Error('Set EMAIL_FROM in Secrets to send emails through SendGrid.');
    }
    const parsedFrom = parseFromHeader(fromAddr);
    const res = await fetchWithTimeout('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sendGridKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: toEmail }] }],
        from: parsedFrom,
        subject: content.subject,
        content: [
          { type: 'text/plain', value: content.text },
          { type: 'text/html', value: content.html },
        ],
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`SendGrid returned HTTP ${res.status}: ${errBody || 'delivery failed'}`);
    }
    return 'sendgrid';
  }

  const brevoKey = env('BREVO_API_KEY');
  if (brevoKey) {
    const fromAddr = getDefaultFromAddress();
    if (!fromAddr) {
      throw new Error('Set EMAIL_FROM in Secrets to send emails through Brevo.');
    }
    const parsedFrom = parseFromHeader(fromAddr);
    const res = await fetchWithTimeout('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': brevoKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: parsedFrom,
        to: [{ email: toEmail }],
        subject: content.subject,
        textContent: content.text,
        htmlContent: content.html,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Brevo returned HTTP ${res.status}: ${errBody || 'delivery failed'}`);
    }
    return 'brevo';
  }

  const webhookUrl = env('EMAIL_WEBHOOK_URL');
  if (webhookUrl) {
    const parsed = new URL(webhookUrl);
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      throw new Error('EMAIL_WEBHOOK_URL must use HTTPS.');
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const webhookSecret = env('EMAIL_WEBHOOK_SECRET');
    if (webhookSecret) {
      headers['X-Webhook-Secret'] = webhookSecret;
    }
    const res = await fetchWithTimeout(webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        to: toEmail,
        from: getDefaultFromAddress() || 'noreply@yournextdoorbank.local',
        subject: content.subject,
        text: content.text,
        html: content.html,
        timestamp: new Date().toISOString(),
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Email webhook returned HTTP ${res.status}: ${errBody || 'delivery failed'}`);
    }
    return 'webhook';
  }

  throw new Error('No email delivery provider is configured.');
}

export async function testEmailServiceConnection(testRecipient?: string): Promise<{
  ok: boolean;
  provider: EmailProviderId;
  providerLabel: string;
  message: string;
}> {
  const status = getEmailServiceStatus();
  if (!status.configured) {
    return {
      ok: false,
      provider: 'unconfigured',
      providerLabel: status.activeProviderLabel,
      message: status.setupInstructions,
    };
  }

  const smtp = createSmtpTransporter();
  if (smtp && !testRecipient) {
    await smtp.transporter.verify();
    return {
      ok: true,
      provider: smtp.provider,
      providerLabel: smtp.label,
      message: `Connected and authenticated with ${smtp.label} successfully.`,
    };
  }

  if (testRecipient) {
    const provider = await deliverEmailMessage(
      testRecipient,
      buildConnectionTestEmail(status.activeProviderLabel)
    );
    return {
      ok: true,
      provider,
      providerLabel: status.activeProviderLabel,
      message: `Test email sent directly to ${testRecipient} via ${status.activeProviderLabel}.`,
    };
  }

  return {
    ok: true,
    provider: status.activeProvider,
    providerLabel: status.activeProviderLabel,
    message: `${status.activeProviderLabel} is configured and ready. Enter a recipient email to send a live test email.`,
  };
}

function pruneExpiredEntries(store: Record<string, EmailVerificationEntry>): void {
  const nowMs = Date.now();
  for (const [key, entry] of Object.entries(store)) {
    if (!entry || typeof entry.expiresAt !== 'number' || nowMs > entry.expiresAt) {
      delete store[key];
    }
  }
}

async function issueScopedVerificationCode(params: {
  storeKey: string;
  cleanEmail: string;
  store: Record<string, EmailVerificationEntry>;
  buildContent: (code: string) => VerificationEmailContent;
  successMessage: string;
}): Promise<{
  ok: boolean;
  statusCode: number;
  provider?: Exclude<EmailProviderId, 'unconfigured'>;
  message?: string;
  error?: string;
  configured?: boolean;
  retryAfterSeconds?: number;
}> {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(params.cleanEmail)) {
    return { ok: false, statusCode: 400, error: 'Enter a valid email address first.' };
  }

  pruneExpiredEntries(params.store);

  const serviceStatus = getEmailServiceStatus();
  if (!serviceStatus.configured) {
    return {
      ok: false,
      statusCode: 200,
      configured: false,
      error: `Email verification service reached, but no outbound mail provider is configured in Secrets yet. ${serviceStatus.setupInstructions}`,
    };
  }

  const existing = params.store[params.storeKey];
  if (existing && Date.now() - existing.sentAt < RESEND_COOLDOWN_MS) {
    const waitSec = Math.ceil((RESEND_COOLDOWN_MS - (Date.now() - existing.sentAt)) / 1000);
    return {
      ok: false,
      statusCode: 429,
      retryAfterSeconds: waitSec,
      error: `Please wait ${waitSec}s before requesting another verification code.`,
    };
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');
  const codeHash = hashVerificationCode(code, salt);

  try {
    const content = params.buildContent(code);
    const provider = await deliverEmailMessage(params.cleanEmail, content);
    params.store[params.storeKey] = {
      codeHash,
      salt,
      expiresAt: Date.now() + CODE_TTL_MS,
      attempts: 0,
      sentAt: Date.now(),
    };
    return {
      ok: true,
      statusCode: 200,
      provider,
      message: params.successMessage,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Unable to deliver verification email.';
    return {
      ok: false,
      statusCode: 502,
      configured: true,
      error: `Email delivery failed: ${rawMsg}`,
    };
  }
}

function verifyScopedCode(params: {
  storeKey: string;
  cleanEmail: string;
  code: string;
  store: Record<string, EmailVerificationEntry>;
  codeLabel: string;
}): { ok: boolean; statusCode: number; error?: string } {
  const cleanCode = params.code.trim();

  if (!params.cleanEmail || !/^\d{6}$/.test(cleanCode)) {
    return {
      ok: false,
      statusCode: 400,
      error: `Enter the 6-digit ${params.codeLabel} sent to your email.`,
    };
  }

  const entry = params.store[params.storeKey];
  if (!entry) {
    return {
      ok: false,
      statusCode: 400,
      error: `No active ${params.codeLabel} found for this email. Request a new code.`,
    };
  }

  if (Date.now() > entry.expiresAt) {
    delete params.store[params.storeKey];
    return {
      ok: false,
      statusCode: 400,
      error: 'Verification code expired (10-minute limit). Request a new code.',
    };
  }

  if (entry.attempts >= MAX_VERIFY_ATTEMPTS) {
    delete params.store[params.storeKey];
    return {
      ok: false,
      statusCode: 429,
      error: 'Too many invalid attempts. Please request a fresh verification code.',
    };
  }

  entry.attempts += 1;
  if (!verifyHashedCode(cleanCode, entry.salt, entry.codeHash)) {
    return {
      ok: false,
      statusCode: 400,
      error: `Incorrect verification code (${MAX_VERIFY_ATTEMPTS - entry.attempts} attempts left).`,
    };
  }

  delete params.store[params.storeKey];
  return { ok: true, statusCode: 200 };
}

export async function issueAndSendVerificationCode(params: {
  email: string;
  recipientName?: string;
  store: Record<string, EmailVerificationEntry>;
}): Promise<{
  ok: boolean;
  statusCode: number;
  provider?: Exclude<EmailProviderId, 'unconfigured'>;
  message?: string;
  error?: string;
  configured?: boolean;
  retryAfterSeconds?: number;
}> {
  const cleanEmail = params.email.trim().toLowerCase();
  return issueScopedVerificationCode({
    storeKey: cleanEmail,
    cleanEmail,
    store: params.store,
    buildContent: code => buildVerificationCodeEmail(code, params.recipientName),
    successMessage: `A 6-digit verification code was sent directly to ${cleanEmail}.`,
  });
}

export function verifyEmailVerificationCode(params: {
  email: string;
  code: string;
  store: Record<string, EmailVerificationEntry>;
}): { ok: boolean; statusCode: number; error?: string } {
  const cleanEmail = params.email.trim().toLowerCase();
  return verifyScopedCode({
    storeKey: cleanEmail,
    cleanEmail,
    code: params.code,
    store: params.store,
    codeLabel: 'verification code',
  });
}

export async function issueAndSendKycVerificationCode(params: {
  email: string;
  recipientName?: string;
  docType?: string;
  requestedBy?: 'customer' | 'owner';
  store: Record<string, EmailVerificationEntry>;
}): Promise<{
  ok: boolean;
  statusCode: number;
  provider?: Exclude<EmailProviderId, 'unconfigured'>;
  message?: string;
  error?: string;
  configured?: boolean;
  retryAfterSeconds?: number;
}> {
  const cleanEmail = params.email.trim().toLowerCase();
  return issueScopedVerificationCode({
    storeKey: `kyc:${cleanEmail}`,
    cleanEmail,
    store: params.store,
    buildContent: code =>
      buildKycVerificationCodeEmail({
        code,
        recipientName: params.recipientName,
        targetEmail: cleanEmail,
        docType: params.docType,
        requestedBy: params.requestedBy,
      }),
    successMessage: `A 6-digit KYC verification code was sent directly to ${cleanEmail}.`,
  });
}

export function verifyKycVerificationCode(params: {
  email: string;
  code: string;
  store: Record<string, EmailVerificationEntry>;
}): { ok: boolean; statusCode: number; error?: string } {
  const cleanEmail = params.email.trim().toLowerCase();
  return verifyScopedCode({
    storeKey: `kyc:${cleanEmail}`,
    cleanEmail,
    code: params.code,
    store: params.store,
    codeLabel: 'KYC verification code',
  });
}
