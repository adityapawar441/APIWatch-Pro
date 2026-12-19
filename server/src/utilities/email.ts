import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../configuration/env.js';

let cachedTransporter: Transporter | null = null;

export function isSmtpConfigured(): boolean {
  return Boolean(env.smtpHost && env.smtpPort);
}

function getTransporter(): Transporter | null {
  if (!isSmtpConfigured()) {
    return null;
  }

  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: env.smtpHost,
      port: env.smtpPort,
      secure: env.smtpSecure,
      ...(env.smtpUser
        ? {
            auth: {
              user: env.smtpUser,
              pass: env.smtpPass,
            },
          }
        : {}),
    });
  }

  return cachedTransporter;
}

export interface SendPasswordResetEmailParams {
  to: string;
  name: string;
  resetUrl: string;
  expiresInMinutes: number;
}

export interface EmailSendResult {
  sent: boolean;
  reason?: 'smtp_not_configured' | 'delivery_failed';
}

export async function sendPasswordResetEmail(
  params: SendPasswordResetEmailParams,
): Promise<EmailSendResult> {
  const transporter = getTransporter();
  if (!transporter) {
    return { sent: false, reason: 'smtp_not_configured' };
  }

  const safeName = params.name.replace(/[<>&"']/g, '');

  try {
    await transporter.sendMail({
      from: env.emailFrom,
      to: params.to,
      subject: 'Reset your APIWatch Pro password',
      text: [
        `Hi ${safeName},`,
        '',
        'We received a request to reset your APIWatch Pro password.',
        `Use this link within ${params.expiresInMinutes} minutes to set a new password:`,
        params.resetUrl,
        '',
        'If you did not request this, you can safely ignore this email.',
      ].join('\n'),
      html: `
        <div style="font-family: Inter, Arial, sans-serif; color: #1e293b; max-width: 520px; margin: 0 auto;">
          <h2 style="color: #0f172a;">Reset your password</h2>
          <p>Hi ${safeName},</p>
          <p>We received a request to reset your APIWatch Pro password. This link expires in <strong>${params.expiresInMinutes} minutes</strong> and can only be used once.</p>
          <p style="margin: 24px 0;">
            <a href="${params.resetUrl}" style="background-color: #6366f1; color: #ffffff; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-weight: 600;">Reset Password</a>
          </p>
          <p style="font-size: 13px; color: #64748b;">If you did not request this change, you can safely ignore this email.</p>
        </div>
      `,
    });

    return { sent: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown SMTP error';
    console.error(`[email] Failed to send password reset email: ${message}`);
    return { sent: false, reason: 'delivery_failed' };
  }
}
