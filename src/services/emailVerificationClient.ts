import type { CustomerSessionPayload } from '../types';
import { apiRequestJson } from './apiClient';

export interface EmailProviderSummary {
  id: 'smtp' | 'gmail' | 'resend' | 'sendgrid' | 'brevo' | 'webhook';
  label: string;
  configured: boolean;
  requiredEnvVars: string[];
}

export interface EmailServiceStatusResponse {
  serviceReachable: boolean;
  configured: boolean;
  activeProvider: string;
  activeProviderLabel: string;
  senderAddress?: string | null;
  supportedProviders: EmailProviderSummary[];
  setupInstructions: string;
}

export interface SendVerificationCodeResponse {
  ok: boolean;
  delivered?: boolean;
  provider?: string;
  message?: string;
  configured?: boolean;
  retryAfterSeconds?: number;
  error?: string;
}

export interface VerifyEmailCodeResponse extends Partial<CustomerSessionPayload> {
  ok?: boolean;
  email?: string;
  emailVerificationToken?: string;
  error?: string;
}

export interface OwnerEmailTestResponse {
  ok: boolean;
  provider: string;
  providerLabel: string;
  message: string;
  error?: string;
}

const REQUEST_TIMEOUT_MS = 20_000;

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; data: T }> {
  return apiRequestJson<T>(url, init, REQUEST_TIMEOUT_MS);
}

export async function fetchEmailServiceStatus(): Promise<EmailServiceStatusResponse> {
  const { ok, data } = await requestJson<EmailServiceStatusResponse>('/api/auth/email-status', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!ok) {
    throw new Error('Unable to read email verification service status.');
  }
  return data;
}

export async function requestEmailVerificationCode(
  email: string,
  userToken?: string | null
): Promise<SendVerificationCodeResponse> {
  const { ok, data } = await requestJson<SendVerificationCodeResponse>(
    '/api/auth/send-verification',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
      },
      body: JSON.stringify({ email }),
    }
  );
  if (!ok || !data.ok) {
    const err = new Error(data.error || 'Unable to send verification code.') as Error & {
      retryAfterSeconds?: number;
      configured?: boolean;
    };
    err.retryAfterSeconds = data.retryAfterSeconds;
    err.configured = data.configured;
    throw err;
  }
  return data;
}

export async function submitEmailVerificationCode(
  email: string,
  code: string,
  userToken?: string | null
): Promise<VerifyEmailCodeResponse> {
  const { ok, data } = await requestJson<VerifyEmailCodeResponse>('/api/auth/verify-email', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
    },
    body: JSON.stringify({ email, code }),
  });
  if (!ok || !data.ok) {
    throw new Error(data.error || 'Email verification failed.');
  }
  return data;
}

export async function fetchOwnerEmailStatus(
  ownerToken: string
): Promise<EmailServiceStatusResponse> {
  const { ok, data } = await requestJson<EmailServiceStatusResponse & { error?: string }>(
    '/api/owner/email/status',
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
    }
  );
  if (!ok) {
    throw new Error(data.error || 'Unable to load email service status.');
  }
  return data;
}

export async function testOwnerEmailConnection(
  ownerToken: string,
  testEmail?: string
): Promise<OwnerEmailTestResponse> {
  const { ok, data } = await requestJson<OwnerEmailTestResponse>('/api/owner/email/test', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${ownerToken}`,
    },
    body: JSON.stringify({ test_email: testEmail || '' }),
  });
  if (!ok || !data.ok) {
    throw new Error(data.error || data.message || 'Email connection test failed.');
  }
  return data;
}

export async function requestKycEmailCode(
  params: { email: string; recipientName?: string; docType?: string },
  userToken: string
): Promise<SendVerificationCodeResponse & { email?: string }> {
  const { ok, data } = await requestJson<SendVerificationCodeResponse & { email?: string }>(
    '/api/kyc/send-code',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify(params),
    }
  );
  if (!ok || !data.ok) {
    const err = new Error(data.error || 'Unable to send KYC verification code.') as Error & {
      retryAfterSeconds?: number;
      configured?: boolean;
    };
    err.retryAfterSeconds = data.retryAfterSeconds;
    err.configured = data.configured;
    throw err;
  }
  return data;
}

export async function verifyKycEmailCode(
  params: { email: string; code: string },
  userToken: string
): Promise<VerifyEmailCodeResponse> {
  const { ok, data } = await requestJson<VerifyEmailCodeResponse>('/api/kyc/verify-code', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${userToken}`,
    },
    body: JSON.stringify(params),
  });
  if (!ok || !data.ok) {
    throw new Error(data.error || 'KYC email code verification failed.');
  }
  return data;
}

export async function ownerSendKycEmailCode(
  params: { userId?: string; email: string; recipientName?: string; docType?: string },
  ownerToken: string
): Promise<SendVerificationCodeResponse & { email?: string; ownerState?: unknown }> {
  const { ok, data } = await requestJson<
    SendVerificationCodeResponse & { email?: string; ownerState?: unknown }
  >('/api/owner/kyc/send-code', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${ownerToken}`,
    },
    body: JSON.stringify({
      user_id: params.userId || '',
      email: params.email,
      recipient_name: params.recipientName || '',
      doc_type: params.docType || '',
    }),
  });
  if (!ok || !data.ok) {
    const err = new Error(data.error || 'Unable to send client KYC verification code.') as Error & {
      retryAfterSeconds?: number;
      configured?: boolean;
    };
    err.retryAfterSeconds = data.retryAfterSeconds;
    err.configured = data.configured;
    throw err;
  }
  return data;
}

export async function ownerVerifyKycEmailCode(
  params: { userId?: string; email: string; code: string },
  ownerToken: string
): Promise<{ ok: boolean; email?: string; ownerState?: unknown; error?: string }> {
  const { ok, data } = await requestJson<{
    ok: boolean;
    email?: string;
    ownerState?: unknown;
    error?: string;
  }>('/api/owner/kyc/verify-code', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${ownerToken}`,
    },
    body: JSON.stringify({
      user_id: params.userId || '',
      email: params.email,
      code: params.code,
    }),
  });
  if (!ok || !data.ok) {
    throw new Error(data.error || 'Unable to verify client KYC code.');
  }
  return data;
}
