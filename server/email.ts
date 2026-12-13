import nodemailer from 'nodemailer';
import type { SmtpStatus } from '../src/types/erp.ts';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getSmtpStatus(): SmtpStatus {
  const host = (process.env.SMTP_HOST ?? '').trim();
  const user = (process.env.SMTP_USER ?? '').trim();
  const pass = (process.env.SMTP_PASS ?? '').trim();
  const from = (process.env.SMTP_FROM ?? '').trim() || 'TATA MM ERP <noreply@tata-mm.example>';
  return {
    configured: Boolean(host && user && pass),
    host: host || null,
    from,
  };
}

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export interface EmailActionLinkPayload {
  acceptUrl: string;
  rejectUrl: string;
  acceptLabel: string;
  rejectLabel: string;
}

function buildExecutiveHtml(
  subject: string,
  documentId: string,
  bodyText: string,
  actionLinks?: EmailActionLinkPayload | null
): string {
  const safeSubject = escapeHtml(subject);
  const safeDoc = escapeHtml(documentId);
  const paragraphs = bodyText
    .split('\n')
    .map((line) => line.trim())
    .map((line) =>
      line.length === 0
        ? '<div style="height:8px"></div>'
        : `<p style="margin:0 0 8px 0;font-size:13px;line-height:1.6;color:#334155;">${escapeHtml(line)}</p>`
    )
    .join('');

  let actionsHtml = '';
  if (
    actionLinks &&
    isSafeHttpUrl(actionLinks.acceptUrl) &&
    isSafeHttpUrl(actionLinks.rejectUrl)
  ) {
    const safeAcceptUrl = escapeHtml(actionLinks.acceptUrl);
    const safeRejectUrl = escapeHtml(actionLinks.rejectUrl);
    const safeAcceptLabel = escapeHtml(actionLinks.acceptLabel.slice(0, 60));
    const safeRejectLabel = escapeHtml(actionLinks.rejectLabel.slice(0, 60));
    actionsHtml = `
        <div style="margin-top:20px;padding-top:16px;border-top:1px solid #E2E8F0;">
          <div style="font-size:12px;font-weight:600;color:#0F172A;margin-bottom:10px;">
            System Admin Direct Email Actions
          </div>
          <a href="${safeAcceptUrl}" style="display:inline-block;padding:10px 18px;background:#059669;color:#FFFFFF;text-decoration:none;border-radius:6px;font-size:13px;font-weight:600;margin-right:10px;">
            ${safeAcceptLabel}
          </a>
          <a href="${safeRejectUrl}" style="display:inline-block;padding:10px 18px;background:#DC2626;color:#FFFFFF;text-decoration:none;border-radius:6px;font-size:13px;font-weight:600;">
            ${safeRejectLabel}
          </a>
        </div>`;
  }

  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#F5F7FA;font-family:Arial,Helvetica,sans-serif;">
    <div style="max-width:620px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:8px;overflow:hidden;">
      <div style="background:#0F172A;padding:20px 24px;color:#FFFFFF;">
        <div style="font-size:11px;letter-spacing:0.08em;color:#94A3B8;text-transform:uppercase;">TATA MM · Automated ERP Dispatch</div>
        <div style="font-size:17px;font-weight:700;margin-top:4px;">${safeSubject}</div>
      </div>
      <div style="padding:24px;">
        <div style="display:inline-block;padding:4px 10px;background:#F1F5F9;border:1px solid #E2E8F0;border-radius:4px;font-family:monospace;font-size:12px;color:#0F172A;margin-bottom:16px;">
          Document Ref: ${safeDoc}
        </div>
        ${paragraphs}
        ${actionsHtml}
      </div>
      <div style="padding:14px 24px;background:#F8FAFC;border-top:1px solid #E2E8F0;font-size:11px;color:#64748B;">
        Automated notification issued by TATA MM Procure-to-Pay ERP. Action links require authenticated System Admin sign-in to confirm.
      </div>
    </div>
  </body>
</html>`;
}

export async function deliverExecutiveEmail(params: {
  to: string;
  cc?: string | null;
  subject: string;
  documentId: string;
  bodyText: string;
  actionLinks?: EmailActionLinkPayload | null;
}): Promise<{
  status: 'Sent via SMTP' | 'Logged (SMTP Preview)' | 'Failed';
  messageId: string | null;
  errorMessage: string | null;
}> {
  const smtp = getSmtpStatus();
  if (!smtp.configured) {
    return {
      status: 'Logged (SMTP Preview)',
      messageId: null,
      errorMessage: null,
    };
  }

  try {
    const port = Number(process.env.SMTP_PORT || '587');
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number.isFinite(port) ? port : 587,
      secure: port === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });

    const html = buildExecutiveHtml(
      params.subject,
      params.documentId,
      params.bodyText,
      params.actionLinks
    );
    const info = await transporter.sendMail({
      from: smtp.from,
      to: params.to,
      cc: params.cc || undefined,
      subject: params.subject,
      text: params.bodyText,
      html,
    });

    return {
      status: 'Sent via SMTP',
      messageId: info.messageId || null,
      errorMessage: null,
    };
  } catch (err) {
    return {
      status: 'Failed',
      messageId: null,
      errorMessage: err instanceof Error ? err.message : 'SMTP delivery failed',
    };
  }
}
