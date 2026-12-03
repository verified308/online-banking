import React, { useEffect, useState } from 'react';
import { CustomerSessionPayload, PublicBankUser, kycLabel } from '../types';
import { apiRequestJson } from '../services/apiClient';
import {
  EmailServiceStatusResponse,
  requestKycEmailCode,
  verifyKycEmailCode,
} from '../services/emailVerificationClient';

interface KycSectionProps {
  me: PublicBankUser;
  userToken: string;
  emailServiceStatus: EmailServiceStatusResponse | null;
  onRefreshEmailStatus: () => void;
  onSessionUpdate: (payload: CustomerSessionPayload) => void;
  toast: (msg: string, type?: 'ok' | 'err' | 'warn', ms?: number) => void;
}

function generateTestIdCanvas(fullName: string, docType: string, docNumber: string, dob: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 400;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const grad = ctx.createLinearGradient(0, 0, 640, 400);
  grad.addColorStop(0, '#0a2458');
  grad.addColorStop(1, '#1664ff');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 640, 400);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(24, 24, 592, 352);

  ctx.fillStyle = '#0a2458';
  ctx.fillRect(24, 24, 592, 68);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText(`YOURNEXTDOOR ONLINE BANK · ${docType.toUpperCase()}`, 40, 65);

  ctx.fillStyle = '#dbeafe';
  ctx.fillRect(48, 120, 150, 190);
  ctx.fillStyle = '#1664ff';
  ctx.beginPath();
  ctx.arc(123, 185, 36, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(123, 285, 55, Math.PI, 0);
  ctx.fill();

  ctx.fillStyle = '#52688c';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('FULL NAME', 228, 138);
  ctx.fillText('DOCUMENT NUMBER', 228, 206);
  ctx.fillText('DATE OF BIRTH', 228, 274);
  ctx.fillText('SIMULATED TEST DOCUMENT ONLY', 228, 344);

  ctx.fillStyle = '#071a3e';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText(fullName.toUpperCase(), 228, 166);
  ctx.font = 'bold 19px monospace';
  ctx.fillText(docNumber, 228, 234);
  ctx.fillText(dob || '1995-04-15', 228, 302);

  return canvas.toDataURL('image/png');
}

function generateTestSelfieCanvas(fullName: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 400;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const grad = ctx.createLinearGradient(0, 0, 480, 400);
  grad.addColorStop(0, '#dbeafe');
  grad.addColorStop(1, '#eff6ff');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 480, 400);

  ctx.fillStyle = '#1664ff';
  ctx.beginPath();
  ctx.arc(240, 165, 68, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(240, 355, 115, Math.PI, 0);
  ctx.fill();

  ctx.fillStyle = '#0a2458';
  ctx.font = 'bold 16px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`TEST PORTRAIT: ${fullName.toUpperCase()}`, 240, 382);

  return canvas.toDataURL('image/png');
}

export const KycSection: React.FC<KycSectionProps> = ({
  me,
  userToken,
  emailServiceStatus,
  onRefreshEmailStatus,
  onSessionUpdate,
  toast,
}) => {
  const [docType, setDocType] = useState(me.kyc.docType || 'National ID');
  const [docNumber, setDocNumber] = useState(
    me.kyc.docNumber || `ID-${me.accounts[0]?.no.slice(-6) || '102938'}`
  );
  const [country, setCountry] = useState(me.kyc.country || 'United States');
  const [fullName, setFullName] = useState(me.kyc.fullName || `${me.first} ${me.last}`);
  const [dob, setDob] = useState(me.kyc.dob || me.dob || '1995-04-15');
  const [idPreview, setIdPreview] = useState(me.kyc.idImagePreview || '');
  const [selfiePreview, setSelfiePreview] = useState(me.kyc.selfiePreview || '');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [kycEmail, setKycEmail] = useState(me.kyc.verifiedEmail || me.email || '');
  const [kycEmailCode, setKycEmailCode] = useState('');
  const [kycCodeSentTo, setKycCodeSentTo] = useState('');
  const [kycEmailBusy, setKycEmailBusy] = useState(false);
  const [kycEmailCooldown, setKycEmailCooldown] = useState(0);
  const [kycEmailNotice, setKycEmailNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    setDocType(me.kyc.docType || 'National ID');
    setDocNumber(me.kyc.docNumber || `ID-${me.accounts[0]?.no.slice(-6) || '102938'}`);
    setCountry(me.kyc.country || 'United States');
    setFullName(me.kyc.fullName || `${me.first} ${me.last}`);
    setDob(me.kyc.dob || me.dob || '1995-04-15');
    setIdPreview(me.kyc.idImagePreview || '');
    setSelfiePreview(me.kyc.selfiePreview || '');
    setKycEmail(prev => prev || me.kyc.verifiedEmail || me.email || '');
  }, [me.id, me.first, me.last, me.email, me.dob, me.kyc, me.accounts]);

  useEffect(() => {
    if (kycEmailCooldown <= 0) return;
    const id = window.setInterval(() => {
      setKycEmailCooldown(prev => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [kycEmailCooldown]);

  const handleFileChange = (
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (dataUrl: string) => void
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast('Please select an image file (PNG or JPG).', 'err');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setter(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleLoadSample = () => {
    const nameToUse = fullName.trim() || `${me.first} ${me.last}`;
    const numToUse = docNumber.trim() || 'ID-492810';
    setIdPreview(generateTestIdCanvas(nameToUse, docType, numToUse, dob));
    setSelfiePreview(generateTestSelfieCanvas(nameToUse));
    setErrorMsg('');
    toast('Test document and portrait generated.');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!idPreview || !selfiePreview) {
      toast('Upload both an ID image and a selfie portrait, or generate test images.', 'err');
      return;
    }

    setSubmitting(true);
    try {
      const { ok, data: payload } = await apiRequestJson<
        CustomerSessionPayload & { error?: string }
      >(
        '/api/kyc/verify',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${userToken}`,
          },
          body: JSON.stringify({
            fullName: fullName.trim(),
            dob,
            docType,
            docNumber: docNumber.trim(),
            country: country.trim(),
            idImageBase64: idPreview,
            selfieImageBase64: selfiePreview,
          }),
        },
        45_000
      );

      if (!ok) {
        throw new Error(payload?.error || 'AI KYC verification request failed.');
      }

      const sessionPayload: CustomerSessionPayload = {
        user: payload.user,
        tx: payload.tx,
        reqs: payload.reqs,
        directory: payload.directory,
        settings: payload.settings,
      };
      onSessionUpdate(sessionPayload);

      const nextStatus = sessionPayload.user.kyc.status;
      if (nextStatus === 'verified') {
        toast('Identity verification approved by AI check.');
      } else if (nextStatus === 'rejected') {
        toast('Verification flagged for rejection. See AI report details.', 'err');
      } else {
        toast('Verification submitted and queued for Owner review.', 'warn');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete AI KYC check.';
      setErrorMsg(msg);
      toast(msg, 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendKycEmailCode = async () => {
    const cleanEmail = kycEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      toast('Enter a valid user or client email address first.', 'err');
      return;
    }

    setKycEmailBusy(true);
    setKycEmailNotice(null);
    try {
      const res = await requestKycEmailCode(
        {
          email: cleanEmail,
          recipientName: fullName.trim() || `${me.first} ${me.last}`,
          docType,
        },
        userToken
      );
      setKycCodeSentTo(cleanEmail);
      setKycEmailCooldown(45);
      onRefreshEmailStatus();
      const msg = res.message || `6-digit KYC verification code sent to ${cleanEmail}.`;
      setKycEmailNotice({ ok: true, message: msg });
      toast(msg, 'ok', 6500);
    } catch (err) {
      onRefreshEmailStatus();
      const typedErr = err as Error & { retryAfterSeconds?: number; configured?: boolean };
      if (typedErr.retryAfterSeconds && typedErr.retryAfterSeconds > 0) {
        setKycEmailCooldown(typedErr.retryAfterSeconds);
      }
      const msg = typedErr.message || 'Unable to send KYC verification email.';
      setKycEmailNotice({ ok: false, message: msg });
      toast(msg, typedErr.configured === false ? 'warn' : 'err', 7500);
    } finally {
      setKycEmailBusy(false);
    }
  };

  const handleVerifyKycEmailCode = async () => {
    const cleanEmail = kycEmail.trim().toLowerCase();
    const cleanCode = kycEmailCode.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      toast('Enter the 6-digit KYC verification code from your inbox.', 'err');
      return;
    }

    setKycEmailBusy(true);
    setKycEmailNotice(null);
    try {
      const res = await verifyKycEmailCode({ email: cleanEmail, code: cleanCode }, userToken);
      if (res.user) {
        onSessionUpdate({
          user: res.user,
          tx: res.tx || [],
          reqs: res.reqs || [],
          directory: res.directory || [],
          settings: res.settings || {
            bonus: 0,
            max: 10000,
            daily: 25000,
            reg: true,
            maint: false,
            freeze: false,
            autoApproveKyc: true,
          },
        });
      }
      setKycEmailCode('');
      const msg = `KYC email ${cleanEmail} verified successfully.`;
      setKycEmailNotice({ ok: true, message: msg });
      toast(msg, 'ok', 6000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to verify KYC email code.';
      setKycEmailNotice({ ok: false, message: msg });
      toast(msg, 'err');
    } finally {
      setKycEmailBusy(false);
    }
  };

  const statusTone =
    me.kyc.status === 'verified'
      ? 'status-ok'
      : me.kyc.status === 'pending_review'
      ? 'status-warn'
      : me.kyc.status === 'rejected'
      ? 'status-err'
      : 'status-muted';

  const serviceConnected = Boolean(emailServiceStatus?.configured);
  const cleanKycEmail = kycEmail.trim().toLowerCase();
  const isKycEmailVerified = Boolean(
    me.kyc.emailVerified &&
      (!cleanKycEmail || (me.kyc.verifiedEmail || me.email).toLowerCase() === cleanKycEmail)
  );
  const isCodeSentToCurrent = Boolean(kycCodeSentTo && kycCodeSentTo === cleanKycEmail);

  return (
    <section id="kyc" className="page-card">
      <h2>Identity Verification (KYC)</h2>

      <div className="meta-line">
        <span>Status:</span>
        <span className={`status-text ${statusTone}`}>{kycLabel(me.kyc.status)}</span>
        <span aria-hidden="true">·</span>
        <span>KYC Email:</span>
        <span className={`status-text ${me.kyc.emailVerified ? 'status-ok' : 'status-warn'}`}>
          {me.kyc.emailVerified ? 'Verified' : 'Unverified'}
        </span>
        <span aria-hidden="true">·</span>
        <span>Document: {me.kyc.docType || 'None'}</span>
        {me.kyc.submittedAt && (
          <>
            <span aria-hidden="true">·</span>
            <span>Updated: {me.kyc.submittedAt.slice(0, 10)}</span>
          </>
        )}
      </div>

      <div className="sub-panel" style={{ marginTop: '1.25rem' }}>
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
            <strong style={{ fontSize: '1rem' }}>
              Step 1: Direct KYC Email Code Verification
            </strong>
            <div style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
              {emailServiceStatus
                ? serviceConnected
                  ? `Email Mailer Online · Provider: ${emailServiceStatus.activeProviderLabel}`
                  : 'Server Endpoint Reachable · Configure an outbound mail provider in Settings → Secrets to deliver live emails'
                : 'Checking email delivery service...'}
            </div>
          </div>
          <span className={`status-text ${isKycEmailVerified ? 'status-ok' : 'status-warn'}`}>
            {isKycEmailVerified
              ? 'KYC Email Verified'
              : isCodeSentToCurrent
              ? 'Code Sent — Check Inbox'
              : 'Code Required'}
          </span>
        </div>

        {me.kyc.emailVerified && me.kyc.verifiedEmail && (
          <div className="notice-box" style={{ marginBottom: '1rem', borderColor: 'var(--green)' }}>
            <strong>Confirmed KYC Email:</strong> {me.kyc.verifiedEmail}
            {me.kyc.emailVerifiedAt ? ` · Verified ${me.kyc.emailVerifiedAt.slice(0, 10)}` : ''}
          </div>
        )}

        {!serviceConnected && (
          <div className="notice-box" style={{ marginBottom: '1rem' }}>
            <strong>Outbound mail setup required for live delivery:</strong> Add one provider in{' '}
            <strong>Settings &rarr; Secrets</strong> (<code>GMAIL_USER</code> +{' '}
            <code>GMAIL_APP_PASSWORD</code>, custom <code>SMTP_*</code>,{' '}
            <code>RESEND_API_KEY</code>, <code>SENDGRID_API_KEY</code>,{' '}
            <code>BREVO_API_KEY</code>, or <code>EMAIL_WEBHOOK_URL</code>).
            <div style={{ marginTop: '0.65rem' }}>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={onRefreshEmailStatus}
                disabled={kycEmailBusy}
              >
                Recheck Email Service Status
              </button>
            </div>
          </div>
        )}

        <div className="form-grid" style={{ marginBottom: 0 }}>
          <div className="form-row">
            <label htmlFor="kyc-verify-email">User or client email address</label>
            <div className="inline-action-row">
              <input
                id="kyc-verify-email"
                type="email"
                placeholder="user@example.com"
                value={kycEmail}
                onChange={e => {
                  setKycEmail(e.target.value);
                  setKycEmailNotice(null);
                }}
              />
              <button
                type="button"
                className="btn-secondary"
                disabled={kycEmailBusy || kycEmailCooldown > 0 || !cleanKycEmail}
                onClick={handleSendKycEmailCode}
              >
                {kycEmailBusy
                  ? 'Sending...'
                  : kycEmailCooldown > 0
                  ? `Resend in ${kycEmailCooldown}s`
                  : 'Send KYC Code'}
              </button>
            </div>
          </div>

          <div className="form-row">
            <label htmlFor="kyc-verify-code">6-digit KYC verification code from inbox</label>
            <div className="inline-action-row">
              <input
                id="kyc-verify-code"
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="Enter 6-digit code"
                value={kycEmailCode}
                onChange={e => setKycEmailCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                onKeyDown={e => {
                  if (e.key === 'Enter' && kycEmailCode.length === 6) {
                    e.preventDefault();
                    handleVerifyKycEmailCode();
                  }
                }}
              />
              <button
                type="button"
                className="btn-primary"
                disabled={kycEmailBusy || kycEmailCode.length !== 6}
                onClick={handleVerifyKycEmailCode}
              >
                Verify KYC Code
              </button>
            </div>
          </div>
        </div>

        {kycEmailNotice && (
          <div
            className="notice-box"
            role="status"
            style={{
              marginTop: '1rem',
              marginBottom: 0,
              borderColor: kycEmailNotice.ok ? 'var(--green)' : 'var(--amber)',
            }}
          >
            {kycEmailNotice.message}
          </div>
        )}
      </div>

      <div className="notice-box">
        <strong>Simulated verification notice:</strong> Step 2 runs a sandbox AI document and selfie
        check. Never upload real government IDs or sensitive personal photos — use sample test
        images instead.
      </div>

      {me.kyc.reviewNote && (
        <div className="notice-box">
          <strong>Latest review note:</strong> {me.kyc.reviewNote}
          {me.kyc.reviewedBy ? ` — ${me.kyc.reviewedBy}` : ''}
        </div>
      )}

      {errorMsg && (
        <div className="notice-box" role="alert">
          <strong className="status-err">Verification error:</strong> {errorMsg}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <fieldset>
          <legend>Applicant &amp; Document Details</legend>
          <div className="form-grid">
            <div className="form-row">
              <label htmlFor="kyc-doc-type">Document type</label>
              <select
                id="kyc-doc-type"
                value={docType}
                onChange={e => setDocType(e.target.value)}
                required
              >
                <option value="National ID">National ID</option>
                <option value="Passport">Passport</option>
                <option value="Driver License">Driver&apos;s License</option>
              </select>
            </div>
            <div className="form-row">
              <label htmlFor="kyc-doc-num">Document number</label>
              <input
                id="kyc-doc-num"
                type="text"
                value={docNumber}
                onChange={e => setDocNumber(e.target.value)}
                required
                placeholder="ID-123456"
              />
            </div>
            <div className="form-row">
              <label htmlFor="kyc-full-name">Full name on document</label>
              <input
                id="kyc-full-name"
                type="text"
                value={fullName}
                onChange={e => setFullName(e.target.value)}
                required
              />
            </div>
            <div className="form-row">
              <label htmlFor="kyc-dob">Date of birth</label>
              <input
                id="kyc-dob"
                type="date"
                value={dob}
                onChange={e => setDob(e.target.value)}
                required
              />
            </div>
            <div className="form-row">
              <label htmlFor="kyc-country">Issuing country</label>
              <input
                id="kyc-country"
                type="text"
                value={country}
                onChange={e => setCountry(e.target.value)}
                required
              />
            </div>
          </div>
        </fieldset>

        <fieldset>
          <legend>Document &amp; Portrait Upload</legend>
          <div style={{ marginBottom: '1.25rem' }}>
            <button type="button" className="btn-secondary" onClick={handleLoadSample}>
              Generate Sample Test Images
            </button>
          </div>

          <div className="form-grid">
            <div className="form-row">
              <label htmlFor="kyc-id-file">ID document front image</label>
              <input
                id="kyc-id-file"
                type="file"
                accept="image/*"
                onChange={e => handleFileChange(e, setIdPreview)}
              />
            </div>
            <div className="form-row">
              <label htmlFor="kyc-selfie-file">Selfie portrait</label>
              <input
                id="kyc-selfie-file"
                type="file"
                accept="image/*"
                onChange={e => handleFileChange(e, setSelfiePreview)}
              />
            </div>
          </div>

          {(idPreview || selfiePreview) && (
            <div className="kyc-preview-grid">
              <div className="kyc-preview-frame">
                {idPreview ? (
                  <img src={idPreview} alt="ID document preview" referrerPolicy="no-referrer" />
                ) : (
                  <div className="empty-cell">No ID image selected</div>
                )}
                <div className="kyc-preview-caption">ID Document Front</div>
              </div>
              <div className="kyc-preview-frame">
                {selfiePreview ? (
                  <img src={selfiePreview} alt="Selfie preview" referrerPolicy="no-referrer" />
                ) : (
                  <div className="empty-cell">No selfie image selected</div>
                )}
                <div className="kyc-preview-caption">Selfie Portrait</div>
              </div>
            </div>
          )}
        </fieldset>

        <button type="submit" disabled={submitting}>
          {submitting ? 'Running AI Verification...' : 'Submit for AI Verification'}
        </button>
      </form>

      {me.kyc.aiReport && (
        <div className="sub-panel">
          <h3>Latest AI KYC Assessment</h3>
          <div className="meta-line">
            <span>Analyzed: {me.kyc.aiReport.analyzedAt.slice(0, 16).replace('T', ' ')}</span>
            <span aria-hidden="true">·</span>
            <span>Recommendation: {me.kyc.aiReport.recommendedDecision}</span>
          </div>
          <div className="report-grid">
            <div className="report-item">
              <div className="report-item-label">Document Readable</div>
              <div className="report-item-value">
                {me.kyc.aiReport.documentReadable ? 'Yes' : 'No'}
              </div>
            </div>
            <div className="report-item">
              <div className="report-item-label">Extracted Name</div>
              <div className="report-item-value">{me.kyc.aiReport.extractedName}</div>
            </div>
            <div className="report-item">
              <div className="report-item-label">Name Match</div>
              <div className="report-item-value">
                {me.kyc.aiReport.nameMatchesProfile ? 'Matched' : 'Mismatch'}
              </div>
            </div>
            <div className="report-item">
              <div className="report-item-label">Face Match Confidence</div>
              <div className="report-item-value tabular-nums">
                {me.kyc.aiReport.faceMatchConfidence}%
              </div>
            </div>
            <div className="report-item">
              <div className="report-item-label">Liveness Check</div>
              <div className="report-item-value">
                {me.kyc.aiReport.livenessCheckPassed ? 'Passed' : 'Needs Review'}
              </div>
            </div>
            <div className="report-item">
              <div className="report-item-label">Detected Document</div>
              <div className="report-item-value">{me.kyc.aiReport.documentTypeDetected}</div>
            </div>
          </div>
          <p>{me.kyc.aiReport.summary}</p>
          {me.kyc.aiReport.riskFlags.length > 0 && (
            <p className="status-warn">
              <strong>Risk flags:</strong> {me.kyc.aiReport.riskFlags.join(' · ')}
            </p>
          )}
        </div>
      )}
    </section>
  );
};
