import nodemailer from "nodemailer";

export type OtpType = "sign-in" | "email-verification" | "forget-password" | "change-email";

/** Outbound email port. Production adapter (SES/Postmark/...) lands with the notifications work. */
export interface EmailSender {
  sendOtp(email: string, otp: string, type: OtpType): Promise<void>;
}

export interface MailboxEntry {
  email: string;
  otp: string;
  type: OtpType;
  sentAt: string;
}

/** In-memory "last OTP per email" store, exposed at GET /v1/dev/mailbox only when DEV_MAILBOX=1. */
export class DevMailbox {
  private readonly last = new Map<string, MailboxEntry>();
  put(entry: MailboxEntry): void {
    this.last.set(entry.email.toLowerCase(), entry);
  }
  get(email: string): MailboxEntry | undefined {
    return this.last.get(email.toLowerCase());
  }
  all(): MailboxEntry[] {
    return [...this.last.values()];
  }
}

export class DevEmailSender implements EmailSender {
  constructor(
    readonly mailbox: DevMailbox,
    private readonly log: { info: (o: object, m: string) => void },
  ) {}
  async sendOtp(email: string, otp: string, type: OtpType): Promise<void> {
    this.mailbox.put({ email, otp, type, sentAt: new Date().toISOString() });
    this.log.info({ email, otp, type }, "dev email: OTP");
  }
}

/** Production sender: plain SMTP via nodemailer. The OTP is never logged. */
export class SmtpEmailSender implements EmailSender {
  private readonly transport;
  constructor(
    smtpUrl: string,
    private readonly from: string,
  ) {
    this.transport = nodemailer.createTransport(smtpUrl);
  }
  async sendOtp(email: string, otp: string, type: OtpType): Promise<void> {
    const subject = type === "sign-in" ? "Your SnapRemote sign-in code" : "Your SnapRemote verification code";
    await this.transport.sendMail({
      from: this.from,
      to: email,
      subject,
      text: `Your code is ${otp}. It expires in 5 minutes. If you did not request it, ignore this email.`,
    });
  }
}
