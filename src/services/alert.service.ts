import { Resend } from "resend";
import { env } from "../env.js";
import { logger } from "../lib/logger.js";
import { User, Workspace } from "../models/index.js";

let client: Resend | null = null;
if (env.RESEND_API_KEY) client = new Resend(env.RESEND_API_KEY);

export async function sendEmail(input: {
  to: string;
  subject: string;
  text: string;
  html?: string;
}) {
  if (!client) {
    logger.info(
      { to: input.to, subject: input.subject },
      "Email skipped — set RESEND_API_KEY to deliver mail"
    );
    return;
  }

  try {
    await client.emails.send({
      from: env.EMAIL_FROM,
      to: input.to,
      subject: input.subject,
      text: input.text,
      html: input.html
    });
    logger.info({ to: input.to }, "Email sent");
  } catch (error) {
    logger.error({ error, to: input.to }, "Email failed");
  }
}

export async function sendAlertEmail(input: {
  workspaceId: string;
  subject: string;
  text: string;
}) {
  if (!client) {
    logger.info(
      { subject: input.subject },
      "Email skipped — set RESEND_API_KEY to deliver alerts"
    );
    return;
  }

  try {
    const workspace = await Workspace.findById(input.workspaceId).lean();
    if (!workspace) return;
    const owner = await User.findById(workspace.ownerId).lean();
    if (!owner) return;

    await sendEmail({
      to: owner.email,
      subject: input.subject,
      text: input.text
    });
  } catch (error) {
    logger.error({ error }, "Alert email failed");
  }
}
