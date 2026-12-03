import React, { useEffect, useState } from 'react';
import type { EmailServiceStatusResponse } from '../services/emailVerificationClient';

interface EmailVerificationBoxProps {
  mode: 'register' | 'profile';
  email: string;
  verified: boolean;
  verifiedAt?: string;
  emailServiceStatus: EmailServiceStatusResponse | null;
  code: string;
  onCodeChange: (nextCode: string) => void;
  codeSentTo: string;
  busy: boolean;
  onSendCode: () => void;
  onVerifyCode: () => void;
  onRefreshStatus: () => void;
}

export const EmailVerificationBox: React.FC<EmailVerificationBoxProps> = ({
  mode,
  email,
  verified,
  verifiedAt,
  emailServiceStatus,
  code,
  onCodeChange,
  codeSentTo,
  busy,
  onSendCode,
  onVerifyCode,
  onRefreshStatus,
}) => {
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (codeSentTo && codeSentTo === email.trim().toLowerCase()) {
      setCooldown(45);
    }
  }, [codeSentTo, email]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setInterval(() => {
      setCooldown(prev => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldown]);

  const cleanEmail = email.trim().toLowerCase();
  const isCodeSentForCurrent = Boolean(codeSentTo && codeSentTo === cleanEmail);
  const serviceConnected = Boolean(emailServiceStatus?.configured);

  return (
    <div className="sub-panel" style={{ marginTop: 0 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '0.75rem',
          flexWrap: 'wrap',
          marginBottom: '0.75rem',
        }}
      >
        <div>
          <strong style={{ fontSize: '0.98rem' }}>Direct Email Verification Service</strong>
          <div style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
            {emailServiceStatus
              ? serviceConnected
                ? `Service Online · Active Provider: ${emailServiceStatus.activeProviderLabel}`
                : 'Server Endpoint Reachable · Outbound Mail Provider Not Configured Yet'
              : 'Checking email verification service...'}
          </div>
        </div>
        <span className={`status-text ${verified ? 'status-ok' : 'status-warn'}`}>
          {verified
            ? 'Verified'
            : isCodeSentForCurrent
            ? 'Code Sent — Check Inbox'
            : mode === 'register'
            ? 'Optional Before Signup'
            : 'Unverified'}
        </span>
      </div>

      {mode === 'profile' && (
        <p style={{ margin: '0 0 0.85rem', color: 'var(--muted)', fontSize: '0.92rem' }}>
          Email on file: <strong>{email}</strong>
          {verified && verifiedAt ? ` · Verified ${verifiedAt.slice(0, 10)}` : ''}
        </p>
      )}

      {!verified && !serviceConnected && (
        <div className="notice-box" style={{ marginBottom: '1rem' }}>
          <strong>Setup needed to send live emails:</strong> Add one provider in{' '}
          <strong>Settings &rarr; Secrets</strong>:
          <div style={{ marginTop: '0.45rem', fontSize: '0.86rem' }}>
            • <strong>Gmail App Password:</strong> <code>GMAIL_USER</code> +{' '}
            <code>GMAIL_APP_PASSWORD</code>
            <br />• <strong>Custom SMTP:</strong> <code>SMTP_HOST</code>, <code>SMTP_PORT</code>,{' '}
            <code>SMTP_USER</code>, <code>SMTP_PASS</code>, <code>SMTP_FROM</code>
            <br />• <strong>Email APIs / Webhook:</strong> <code>RESEND_API_KEY</code>,{' '}
            <code>SENDGRID_API_KEY</code>, <code>BREVO_API_KEY</code> (with{' '}
            <code>EMAIL_FROM</code>), or <code>EMAIL_WEBHOOK_URL</code>
          </div>
          <div style={{ marginTop: '0.65rem' }}>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={onRefreshStatus}
              disabled={busy}
            >
              Recheck Email Service Status
            </button>
          </div>
        </div>
      )}

      {!verified && (
        <div className="form-grid" style={{ marginBottom: 0 }}>
          {mode === 'profile' && (
            <div className="form-row">
              <button
                type="button"
                className="btn-secondary"
                disabled={busy || cooldown > 0 || !cleanEmail}
                onClick={onSendCode}
              >
                {busy
                  ? 'Sending Verification Email...'
                  : cooldown > 0
                  ? `Resend Code in ${cooldown}s`
                  : `Send Verification Code to ${email}`}
              </button>
            </div>
          )}

          <div className="form-row">
            <label htmlFor={`email-verify-code-${mode}`}>
              6-digit verification code from your inbox
            </label>
            <div className="inline-action-row">
              <input
                id={`email-verify-code-${mode}`}
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="Enter 6-digit code"
                value={code}
                onChange={e => onCodeChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
              <button
                type="button"
                className={mode === 'profile' ? 'btn-primary' : 'btn-secondary'}
                disabled={busy || code.length !== 6}
                onClick={onVerifyCode}
              >
                Verify Code
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
