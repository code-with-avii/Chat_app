import "server-only";
import { Resend } from "resend";
import { logger } from "@/lib/logger";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeHeaderText(value: string, maxLength = 80): string {
  return value
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export async function sendOtpEmail(email: string, code: string) {
  const apiKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.EMAIL_FROM || "Relay <onboarding@resend.dev>";
  const appName = process.env.APP_NAME || "Relay";

  // If no API key configured, in non-production we return simulated success
  if (!apiKey) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("RESEND_API_KEY is not defined in production environment");
    }
    logger.info({ simulated: true, kind: "email-otp" }, "Resend API key unset; skipping OTP email send");
    return { success: true, simulated: true };
  }

  const resend = new Resend(apiKey);
  const { data, error } = await resend.emails.send({
    from: fromEmail,
    to: email,
    subject: `Your ${appName} sign-in code: ${code}`,
    html: `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>${appName} Sign-In Code</title>
          <style>
            body {
              font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
              background-color: #F4F6FA;
              margin: 0;
              padding: 40px 20px;
              color: #0E1626;
            }
            .container {
              max-width: 480px;
              margin: 0 auto;
              background: #ffffff;
              border-radius: 16px;
              padding: 36px 32px;
              border: 1px solid #E2E8F0;
              box-shadow: 0 4px 12px rgba(14, 22, 38, 0.04);
            }
            .brand {
              font-size: 20px;
              font-weight: 700;
              color: #2B44FF;
              margin-bottom: 24px;
            }
            .title {
              font-size: 22px;
              font-weight: 700;
              color: #0E1626;
              margin: 0 0 12px 0;
              letter-spacing: -0.02em;
            }
            .subtitle {
              font-size: 14px;
              color: #556070;
              line-height: 1.5;
              margin: 0 0 28px 0;
            }
            .code-box {
              background: #F4F6FA;
              border: 1px solid #E2E8F0;
              border-radius: 12px;
              padding: 24px;
              text-align: center;
              margin-bottom: 28px;
            }
            .code {
              font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
              font-size: 38px;
              font-weight: 800;
              letter-spacing: 8px;
              color: #2B44FF;
              display: inline-block;
            }
            .footer {
              font-size: 12px;
              color: #8C96A5;
              line-height: 1.5;
              margin: 0;
              border-top: 1px solid #F1F5F9;
              padding-top: 20px;
            }
          </style>
        </head>
        <body>
          <div class="container">
            <div class="brand">${appName}</div>
            <h1 class="title">Your Sign-In Code</h1>
            <p class="subtitle">Enter the 6-digit verification code below to access your account. This code is valid for 10 minutes.</p>
            <div class="code-box">
              <span class="code">${code}</span>
            </div>
            <p class="footer">If you didn't request this code, you can safely ignore this email.</p>
          </div>
        </body>
      </html>
    `,
  });

  if (error) {
    logger.error({ error: error.message }, "Failed to send OTP email via Resend");
    throw new Error(error.message || "Failed to send verification email");
  }

  return { success: true, data };
}

export async function sendInviteEmail(
  email: string,
  inviterName: string,
  inviteLink: string
) {
  const apiKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.EMAIL_FROM || "Relay <onboarding@resend.dev>";
  const appName = sanitizeHeaderText(process.env.APP_NAME || "Relay", 40) || "Relay";
  const safeInviterName =
    sanitizeHeaderText(inviterName, 60) || "Someone";
  const escapedInviterName = escapeHtml(safeInviterName);
  const escapedAppName = escapeHtml(appName);
  const escapedInviteLink = escapeHtml(inviteLink);

  if (process.env.NODE_ENV !== "production") {
    logger.info(
      { simulated: !apiKey, channel: "email" },
      "Dispatching invitation email in non-production mode"
    );
  }

  if (!apiKey) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("RESEND_API_KEY is not defined in production environment");
    }
    return { success: true, simulated: true };
  }

  const resend = new Resend(apiKey);
  const { data, error } = await resend.emails.send({
    from: fromEmail,
    to: email,
    subject: `${safeInviterName} invited you to chat on ${appName}`,
    html: `
      <!DOCTYPE html>
      <html>
        <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #F8FAFC; padding: 40px 20px; margin: 0;">
          <div style="max-width: 480px; margin: 0 auto; background: #ffffff; border-radius: 16px; padding: 32px; border: 1px solid #E2E8F0;">
            <h2 style="font-size: 20px; font-weight: 700; margin-top: 0; margin-bottom: 12px; color: #0F172A;">${escapedInviterName} invited you to chat on ${escapedAppName}</h2>
            <p style="font-size: 14px; color: #475569; line-height: 1.6; margin-bottom: 24px;">
              Join ${escapedAppName} to start messaging with instant delivery, read receipts, and real-time presence.
            </p>
            <a href="${escapedInviteLink}" style="display: inline-block; background-color: #2563EB; color: #ffffff; padding: 12px 24px; border-radius: 10px; text-decoration: none; font-weight: 600; font-size: 14px;">
              Accept Invitation
            </a>
          </div>
        </body>
      </html>
    `,
  });

  if (error) {
    throw new Error(error.message);
  }

  return { success: true, data };
}

export async function sendPhoneVerificationEmail(
  email: string,
  phoneMasked: string,
  code: string
) {
  const apiKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.EMAIL_FROM || "Relay <onboarding@resend.dev>";
  const appName = sanitizeHeaderText(process.env.APP_NAME || "Relay", 40) || "Relay";
  const escapedAppName = escapeHtml(appName);
  const escapedPhone = escapeHtml(sanitizeHeaderText(phoneMasked, 24));
  const escapedCode = escapeHtml(code);

  if (!apiKey) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("RESEND_API_KEY is not defined in production environment");
    }
    logger.info(
      { simulated: true, kind: "phone-otp" },
      "Resend API key unset; skipping phone verification email send"
    );
    return { success: true, simulated: true };
  }

  const resend = new Resend(apiKey);
  const { data, error } = await resend.emails.send({
    from: fromEmail,
    to: email,
    subject: `Verify your mobile number on ${appName}: ${code}`,
    html: `
      <!DOCTYPE html>
      <html>
        <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #F4F6FA; padding: 40px 20px; margin: 0;">
          <div style="max-width: 480px; margin: 0 auto; background: #ffffff; border-radius: 16px; padding: 32px; border: 1px solid #E2E8F0;">
            <h2 style="font-size: 20px; font-weight: 700; margin: 0 0 12px 0; color: #0E1626;">Verify mobile number ${escapedPhone}</h2>
            <p style="font-size: 14px; color: #475569; line-height: 1.6; margin: 0 0 24px 0;">
              Enter this 6-digit code in ${escapedAppName} to link and verify your mobile number. It expires in 10 minutes.
            </p>
            <div style="background: #F4F6FA; border: 1px solid #E2E8F0; border-radius: 12px; padding: 20px; text-align: center;">
              <span style="font-family: monospace; font-size: 32px; font-weight: 700; letter-spacing: 6px; color: #2B44FF;">${escapedCode}</span>
            </div>
          </div>
        </body>
      </html>
    `,
  });

  if (error) {
    throw new Error(error.message);
  }

  return { success: true, data };
}
