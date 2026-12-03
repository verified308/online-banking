export interface VerificationEmailContent {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildVerificationCodeEmail(
  code: string,
  recipientName?: string
): VerificationEmailContent {
  const safeGreeting = recipientName?.trim()
    ? `Hello ${escapeHtml(recipientName.trim())},`
    : 'Hello,';
  const plainGreeting = recipientName?.trim() ? `Hello ${recipientName.trim()},` : 'Hello,';

  const subject = 'Chase Online Premium Banking — Your 6-Digit Verification Code';
  const text = [
    'Chase Online Premium Banking — Email Verification',
    '',
    plainGreeting,
    '',
    `Your 6-digit verification code is: ${code}`,
    '',
    'Enter this code on the Chase Online Premium Banking website to confirm your email address.',
    'This code expires in 10 minutes.',
    '',
    'If you did not request this verification code, you can safely ignore this message.',
  ].join('\n');

  const html = `
    <div style="font-family:'Segoe UI',Arial,Helvetica,sans-serif;max-width:540px;margin:0 auto;padding:28px 24px;border:1px solid #d4e2f7;border-radius:14px;background:#f5f9ff;color:#132544;">
      <div style="margin-bottom:18px;padding-bottom:14px;border-bottom:1px solid #d4e2f7;">
        <div style="font-size:20px;font-weight:800;color:#0a2458;letter-spacing:-0.02em;">Chase Online Premium Banking</div>
        <div style="font-size:13px;color:#52688c;margin-top:2px;">Direct Email Verification Service</div>
      </div>
      <p style="margin:0 0 12px;font-size:15px;line-height:1.6;">${safeGreeting}</p>
      <p style="margin:0 0 18px;font-size:15px;line-height:1.6;">
        Use the 6-digit verification code below to confirm your email address:
      </p>
      <div style="font-family:'JetBrains Mono',Consolas,monospace;font-size:34px;font-weight:800;letter-spacing:8px;padding:18px 20px;background:#0a2458;color:#ffffff;border-radius:12px;text-align:center;margin:0 0 20px;">
        ${escapeHtml(code)}
      </div>
      <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#52688c;">
        This code expires in <strong>10 minutes</strong> and can only be verified on Chase Online Premium Banking.
      </p>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#52688c;">
        If you did not request this verification code, you may ignore this email safely.
      </p>
    </div>
  `.trim();

  return { subject, text, html };
}

export function buildKycVerificationCodeEmail(params: {
  code: string;
  recipientName?: string;
  targetEmail: string;
  docType?: string;
  requestedBy?: 'customer' | 'owner';
}): VerificationEmailContent {
  const cleanName = params.recipientName?.trim() || '';
  const safeGreeting = cleanName ? `Hello ${escapeHtml(cleanName)},` : 'Hello,';
  const plainGreeting = cleanName ? `Hello ${cleanName},` : 'Hello,';
  const docLabel = params.docType?.trim() || 'Identity Verification (KYC)';
  const originText =
    params.requestedBy === 'owner'
      ? 'An account compliance specialist at Chase Online Premium Banking initiated a KYC verification email check for your profile.'
      : 'You requested a 6-digit KYC verification code for your identity verification on Chase Online Premium Banking.';

  const subject = 'Chase Online Premium Banking — Your 6-Digit KYC Verification Code';
  const text = [
    'Chase Online Premium Banking — KYC Identity Verification',
    '',
    plainGreeting,
    '',
    originText,
    `Target Email: ${params.targetEmail}`,
    `Verification Scope: ${docLabel}`,
    '',
    `Your 6-digit KYC verification code is: ${params.code}`,
    '',
    'Enter this code in the Identity Verification (KYC) section on Chase Online Premium Banking.',
    'This KYC code expires in 10 minutes.',
    '',
    'Security Notice: Never share this code with anyone outside the official Chase Online Premium Banking portal.',
  ].join('\n');

  const html = `
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>KYC Verification Code</title>
  </head>
  <body style="margin:0;padding:24px 12px;background-color:#edf4ff;font-family:'Segoe UI',Arial,Helvetica,sans-serif;color:#132544;">
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #d4e2f7;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="background:#0a2458;padding:22px 26px;color:#ffffff;">
          <div style="font-size:20px;font-weight:800;letter-spacing:-0.02em;">Chase Online Premium Banking</div>
          <div style="font-size:13px;color:#bfdbfe;margin-top:4px;">KYC Identity &amp; Client Email Verification</div>
        </td>
      </tr>
      <tr>
        <td style="padding:26px;">
          <p style="margin:0 0 12px;font-size:15px;line-height:1.6;">${safeGreeting}</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">
            ${escapeHtml(originText)}
          </p>
          <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 18px;background:#f5f9ff;border:1px solid #d4e2f7;border-radius:10px;">
            <tr>
              <td style="padding:12px 16px;font-size:13px;line-height:1.6;color:#132544;">
                <div><strong>Client Email:</strong> ${escapeHtml(params.targetEmail)}</div>
                <div><strong>KYC Scope:</strong> ${escapeHtml(docLabel)}</div>
              </td>
            </tr>
          </table>
          <div style="font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#52688c;margin-bottom:8px;text-align:center;">
            Your 6-Digit KYC Verification Code
          </div>
          <div style="font-family:'JetBrains Mono',Consolas,monospace;font-size:36px;font-weight:800;letter-spacing:8px;padding:18px 20px;background:#0a2458;color:#ffffff;border-radius:12px;text-align:center;margin:0 0 20px;">
            ${escapeHtml(params.code)}
          </div>
          <p style="margin:0 0 8px;font-size:13px;line-height:1.6;color:#52688c;">
            Enter this code on the <strong>Identity Verification (KYC)</strong> page. This code expires in <strong>10 minutes</strong>.
          </p>
          <p style="margin:0;font-size:13px;line-height:1.6;color:#52688c;">
            If you did not request KYC verification for this address, you can safely ignore this email.
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:14px 26px;background:#f5f9ff;border-top:1px solid #d4e2f7;font-size:12px;color:#52688c;text-align:center;">
          Chase Online Premium Banking · Automated KYC Verification Mailer
        </td>
      </tr>
    </table>
  </body>
</html>
  `.trim();

  return { subject, text, html };
}

export function buildConnectionTestEmail(providerLabel: string): VerificationEmailContent {
  const subject = 'Chase Online Premium Banking — Email Service Connection Test';
  const text = [
    'Chase Online Premium Banking — Email Service Test',
    '',
    `Your server email verification service is connected and active via ${providerLabel}.`,
    `Tested at: ${new Date().toISOString()}`,
  ].join('\n');

  const html = `
    <div style="font-family:'Segoe UI',Arial,Helvetica,sans-serif;max-width:540px;margin:0 auto;padding:24px;border:1px solid #d4e2f7;border-radius:14px;background:#f5f9ff;color:#132544;">
      <h2 style="margin:0 0 10px;color:#0a2458;">Chase Online Premium Banking</h2>
      <p style="margin:0 0 12px;font-size:15px;line-height:1.6;">
        Your email verification service is connected and working properly via <strong>${escapeHtml(providerLabel)}</strong>.
      </p>
      <p style="margin:0;font-size:13px;color:#52688c;">
        Timestamp: ${escapeHtml(new Date().toISOString())}
      </p>
    </div>
  `.trim();

  return { subject, text, html };
}
