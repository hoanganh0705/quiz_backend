import { renderBaseEmailLayout } from './base-layout.template';
import { escapeHtml, formatTtlDescription } from './escape';

export interface VerificationEmailTemplateInput {
  readonly fromName: string;
  readonly otp: string;
  readonly ttlSeconds: number;
}

export const renderVerificationEmail = ({
  fromName,
  otp,
  ttlSeconds,
}: VerificationEmailTemplateInput): { readonly subject: string; readonly html: string } => {
  const safeOtp = escapeHtml(otp);
  const ttlDescription = formatTtlDescription(ttlSeconds);

  const contentHtml = `                <p style="margin:0 0 8px 0;font-size:24px;font-weight:700;color:#1a1a2e;line-height:1.3;">
                  Your verification code
                </p>
                <p style="margin:0 0 24px 0;font-size:15px;color:#6b7280;line-height:1.6;">
                  Thanks for signing up! Enter the 6-digit verification code below to confirm your email address and activate your account.
                  This code expires in <strong>${escapeHtml(ttlDescription)}</strong>.
                </p>
                <table width="100%" cellpadding="0" cellspacing="0">
                  <tr>
                    <td align="center" style="padding:20px 16px 28px 16px;">
                      <div style="display:inline-block;background-color:#f3f4f6;border:1px solid #e5e7eb;border-radius:12px;
                                  padding:18px 36px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;
                                  font-size:34px;font-weight:700;letter-spacing:10px;color:#1a1a2e;">
                        ${safeOtp}
                      </div>
                    </td>
                  </tr>
                </table>
                <p style="margin:0 0 24px 0;font-size:13px;color:#6b7280;line-height:1.6;">
                  If you request a new code, any previous verification code will immediately become invalid.
                </p>
                <hr style="border:none;border-top:1px solid #e5e7eb;margin:0 0 24px 0;" />
                <p style="margin:0;font-size:13px;color:#9ca3af;line-height:1.6;">
                  If you didn't create an account, you can safely ignore this email — never share this code with anyone.
                </p>`;

  return {
    subject: 'Your verification code',
    html: renderBaseEmailLayout({
      title: 'Verify Your Email',
      fromName,
      contentHtml,
    }),
  };
};
