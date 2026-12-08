import nodemailer from 'nodemailer';
import { z } from 'zod';

export interface Delivery {
  to: string;
  subject: string;
  text: string;
  messageId?: string;
}

export interface Mailer {
  baseUrl: URL;
  send(message: Delivery): Promise<void>;
}

const mailSettings = z.object({
  host: z.string().trim().min(1),
  port: z.coerce.number().int().min(1).max(65535),
  from: z.email(),
  url: z.url({ protocol: /^https?$/ }),
});

export function smtpMailer(env: NodeJS.ProcessEnv = process.env): Mailer | undefined {
  if (!env.SMTP_HOST && !env.SMTP_FROM) return;
  const { host, port, from, url } = mailSettings.parse({
    host: env.SMTP_HOST, port: env.SMTP_PORT || 587, from: env.SMTP_FROM, url: env.APP_BASE_URL,
  });
  const user = env.SMTP_USER;
  const pass = env.SMTP_PASS;
  if (Boolean(user) !== Boolean(pass)) throw new Error('Set SMTP_USER and SMTP_PASS together.');

  const secure = port === 465;
  const local = ['localhost', '127.0.0.1', '::1'].includes(host);
  const transport = nodemailer.createTransport({
    host, port, secure, requireTLS: !secure && !local,
    auth: user && pass ? { user, pass } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  });
  return {
    baseUrl: new URL(url),
    async send(message) {
      const result = await transport.sendMail({ from, ...message });
      if (result.accepted.length === 0) throw new Error('The SMTP server rejected the recipient.');
    },
  };
}
