import { Resend } from "resend";

let resend: Resend | null = null;

function getResend(): Resend {
  if (!resend) {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      throw new Error("RESEND_API_KEY not configured");
    }
    resend = new Resend(apiKey);
  }
  return resend;
}

function getFromEmail(): string {
  return process.env.FROM_EMAIL || "Reminisce <noreply@reminisce.gatheryearbook.com>";
}

function getAppUrl(): string {
  return process.env.APP_URL || "http://localhost:3001";
}

export async function sendMagicLink(email: string, token: string): Promise<void> {
  const link = `${getAppUrl()}/api/auth/verify?token=${token}`;
  const from = getFromEmail();
  console.log(`Sending magic link email to ${email} from ${from}`);

  const result = await getResend().emails.send({
    from,
    to: email,
    subject: "Sign in to Reminisce",
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;">
        <h1 style="font-size: 24px; font-weight: 600; color: #1a1a1a; margin-bottom: 24px;">Sign in to Reminisce</h1>
        <p style="font-size: 16px; color: #444; line-height: 1.5; margin-bottom: 24px;">
          Click the button below to sign in to your account. This link will expire in 15 minutes.
        </p>
        <a href="${link}" style="display: inline-block; background: #272DCE; color: white; text-decoration: none; padding: 12px 24px; border-radius: 6px; font-size: 16px; font-weight: 500;">
          Sign in to Reminisce
        </a>
        <p style="font-size: 14px; color: #888; margin-top: 32px;">
          If you didn't request this email, you can safely ignore it.
        </p>
      </div>
    `,
  });
  console.log("Resend response:", result);
}

export async function sendInviteEmail(
  email: string,
  token: string,
  invitedBy: string
): Promise<void> {
  const link = `${getAppUrl()}/api/auth/verify?token=${token}`;

  await getResend().emails.send({
    from: getFromEmail(),
    to: email,
    subject: "You've been invited to Reminisce",
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;">
        <h1 style="font-size: 24px; font-weight: 600; color: #1a1a1a; margin-bottom: 24px;">You're invited!</h1>
        <p style="font-size: 16px; color: #444; line-height: 1.5; margin-bottom: 24px;">
          ${invitedBy} has invited you to Reminisce. Click the button below to accept your invitation and create your account.
        </p>
        <a href="${link}" style="display: inline-block; background: #272DCE; color: white; text-decoration: none; padding: 12px 24px; border-radius: 6px; font-size: 16px; font-weight: 500;">
          Accept invitation
        </a>
        <p style="font-size: 14px; color: #888; margin-top: 32px;">
          This link will expire in 15 minutes.
        </p>
      </div>
    `,
  });
}
