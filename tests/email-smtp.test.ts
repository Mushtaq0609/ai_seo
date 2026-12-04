import { afterEach, describe, expect, it, vi } from "vitest";

const sendMailSpy = vi.fn(async () => ({ messageId: "msg_test_123" }));
const createTransportSpy = vi.fn(() => ({
  sendMail: sendMailSpy,
}));

vi.mock("nodemailer", () => ({
  default: {
    createTransport: createTransportSpy,
  },
}));

describe("Transactional Email (nodemailer + fallback)", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("uses outbox fallback in test environment even when SMTP vars are set", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("SMTP_HOST", "smtp.hostinger.com");
    vi.stubEnv("SMTP_PORT", "465");
    vi.stubEnv("SMTP_USER", "noreply@example.com");
    vi.stubEnv("SMTP_PASS", "super-secret");

    const { clearTestEmailOutbox, getTestEmailOutbox, sendTransactionalEmail } =
      await import("@/lib/email");
    clearTestEmailOutbox();

    await sendTransactionalEmail({
      to: "user@example.com",
      subject: "Verify your account",
      text: "Click the link",
      actionUrl: "http://localhost:3000/verify-email?token=abc",
      kind: "verify_email",
    });

    expect(createTransportSpy).not.toHaveBeenCalled();
    expect(sendMailSpy).not.toHaveBeenCalled();
    expect(getTestEmailOutbox()).toHaveLength(1);
    expect(getTestEmailOutbox()[0]?.to).toBe("user@example.com");
  });

  it("sends via nodemailer SMTP with secure=true on port 465 when configured outside test", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SMTP_HOST", "smtp.hostinger.com");
    vi.stubEnv("SMTP_PORT", "465");
    vi.stubEnv("SMTP_USER", "noreply@example.com");
    vi.stubEnv("SMTP_PASS", "super-secret");
    vi.stubEnv("SMTP_FROM", "SearchLens <noreply@example.com>");

    const { sendTransactionalEmail } = await import("@/lib/email");
    await sendTransactionalEmail({
      to: "user@example.com",
      subject: "Reset your password",
      text: "Reset body",
      actionUrl: "https://example.com/reset-password?token=xyz",
      kind: "password_reset",
    });

    expect(createTransportSpy).toHaveBeenCalledWith({
      host: "smtp.hostinger.com",
      port: 465,
      secure: true,
      auth: {
        user: "noreply@example.com",
        pass: "super-secret",
      },
    });
    expect(sendMailSpy).toHaveBeenCalledWith({
      from: "SearchLens <noreply@example.com>",
      to: "user@example.com",
      subject: "Reset your password",
      text: "Reset body",
    });
  });

  it("sets secure=false when SMTP_PORT is 587", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("SMTP_HOST", "smtp.hostinger.com");
    vi.stubEnv("SMTP_PORT", "587");
    vi.stubEnv("SMTP_USER", "noreply@example.com");
    vi.stubEnv("SMTP_PASS", "super-secret");
    vi.stubEnv("SMTP_FROM", "");

    const { sendTransactionalEmail } = await import("@/lib/email");
    await sendTransactionalEmail({
      to: "user@example.com",
      subject: "Verify email",
      text: "Body",
      actionUrl: "http://localhost:3000/verify-email?token=123",
      kind: "verify_email",
    });

    expect(createTransportSpy).toHaveBeenCalledWith({
      host: "smtp.hostinger.com",
      port: 587,
      secure: false,
      auth: {
        user: "noreply@example.com",
        pass: "super-secret",
      },
    });
    expect(sendMailSpy).toHaveBeenCalledWith({
      from: "noreply@example.com",
      to: "user@example.com",
      subject: "Verify email",
      text: "Body",
    });
  });
});
