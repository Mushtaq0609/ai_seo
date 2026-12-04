import nodemailer, { type Transporter } from "nodemailer";
import { logger } from "@/lib/logger";

export interface OutboundEmail {
  to: string;
  subject: string;
  text: string;
  actionUrl: string;
  kind: "verify_email" | "password_reset";
  createdAt: string;
}

const devTestOutbox: OutboundEmail[] = [];

export function getTestEmailOutbox(): OutboundEmail[] {
  return devTestOutbox;
}

export function clearTestEmailOutbox(): void {
  devTestOutbox.length = 0;
}

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

let cachedTransporterKey: string | null = null;
let cachedTransporter: Transporter | null = null;

function resolveSmtpConfig(): SmtpConfig | null {
  if (process.env.NODE_ENV === "test") {
    return null;
  }

  const host = process.env.SMTP_HOST?.trim() || "";
  const user = process.env.SMTP_USER?.trim() || "";
  const pass = process.env.SMTP_PASS?.trim() || "";

  if (!host || !user || !pass) {
    return null;
  }

  const rawPort = Number(process.env.SMTP_PORT || "587");
  const port = Number.isFinite(rawPort) && rawPort > 0 ? Math.floor(rawPort) : 587;
  const secure = port === 465;
  const from = process.env.SMTP_FROM?.trim() || user;

  return { host, port, secure, user, pass, from };
}

function getTransporter(config: SmtpConfig): Transporter {
  const key = `${config.host}:${config.port}:${config.user}`;
  if (cachedTransporter && cachedTransporterKey === key) {
    return cachedTransporter;
  }
  cachedTransporterKey = key;
  cachedTransporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: {
      user: config.user,
      pass: config.pass,
    },
  });
  return cachedTransporter;
}

export async function sendTransactionalEmail(
  email: Omit<OutboundEmail, "createdAt">
): Promise<void> {
  const appUrl = process.env.APP_URL || "http://localhost:3000";
  const record: OutboundEmail = {
    ...email,
    createdAt: new Date().toISOString(),
  };

  if (process.env.NODE_ENV !== "production") {
    devTestOutbox.push(record);
  }

  const smtp = resolveSmtpConfig();

  if (smtp) {
    const transporter = getTransporter(smtp);
    await transporter.sendMail({
      from: smtp.from,
      to: email.to,
      subject: email.subject,
      text: email.text,
    });

    logger.info("transactional_email_dispatched", {
      kind: email.kind,
      appUrl,
      smtpConfigured: true,
      deliveredVia: "smtp",
      port: smtp.port,
      secure: smtp.secure,
    });
    return;
  }

  if (process.env.NODE_ENV === "development") {
    console.info(
      `\n[DEV EMAIL -> ${email.to}] ${email.subject}\nLink: ${email.actionUrl}\n`
    );
  }

  logger.info("transactional_email_dispatched", {
    kind: email.kind,
    appUrl,
    smtpConfigured: Boolean(process.env.SMTP_HOST?.trim()),
    deliveredVia: "console_outbox",
  });
}
