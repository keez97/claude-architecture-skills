import { env } from "../env";
import { logger } from "../logger";

export interface MailAttachment {
  filename: string;
  contentType: string;
  /** Base64. */
  content: string;
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Groups messages in the Mailbarrow dashboard: "rota-published", "reminder". */
  tag?: string;
  replyTo?: string;
  attachments?: MailAttachment[];
}

export class MailError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "MailError";
  }
}

/**
 * Sends one message through Mailbarrow and returns the provider's id for it.
 * Without an API key (local development, preview deployments) the message is
 * logged instead.
 */
export async function sendMail(message: MailMessage): Promise<{ id: string }> {
  if (!env.MAILBARROW_API_KEY) {
    logger.info("mail.skipped", { to: message.to, subject: message.subject, tag: message.tag });
    return { id: "not-sent" };
  }

  const response = await fetch(`${env.MAILBARROW_API_URL}/messages`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.MAILBARROW_API_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: message.to,
      subject: message.subject,
      text_body: message.text,
      reply_to: message.replyTo,
      tag: message.tag,
      attachments: message.attachments?.map((attachment) => ({
        name: attachment.filename,
        content_type: attachment.contentType,
        content: attachment.content,
      })),
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new MailError(`Mailbarrow responded ${response.status}: ${detail.slice(0, 200)}`, response.status);
  }

  const body = (await response.json()) as { id: string };
  logger.info("mail.sent", { to: message.to, tag: message.tag, id: body.id });
  return { id: body.id };
}
