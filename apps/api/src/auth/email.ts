import nodemailer from "nodemailer";

export type OtpType = "sign-in" | "email-verification" | "forget-password" | "change-email";

/** Outbound email port. Production adapter (SES/Postmark/...) lands with the notifications work. */
export interface EmailSender {
  sendOtp(email: string, otp: string, type: OtpType): Promise<void>;
}

/** Outbound transactional mail (rendered templates). Implemented by the same senders as OTP. */
export interface OutboundMail {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** "rtl" for Persian; adapters may use it for headers. */
  dir?: "ltr" | "rtl";
}
export interface MailSender {
  sendMail(mail: OutboundMail): Promise<void>;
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
  private readonly mails: (OutboundMail & { sentAt: string })[] = [];
  putMail(mail: OutboundMail): void {
    this.mails.unshift({ ...mail, sentAt: new Date().toISOString() });
    this.mails.length = Math.min(this.mails.length, 50);
  }
  /** Latest transactional emails, newest first (max 50). */
  allMail(): (OutboundMail & { sentAt: string })[] {
    return [...this.mails];
  }
}

export class DevEmailSender implements EmailSender, MailSender {
  constructor(
    readonly mailbox: DevMailbox,
    private readonly log: { info: (o: object, m: string) => void },
  ) {}
  async sendOtp(email: string, otp: string, type: OtpType): Promise<void> {
    this.mailbox.put({ email, otp, type, sentAt: new Date().toISOString() });
    this.log.info({ email, otp, type }, "dev email: OTP");
  }
  async sendMail(mail: OutboundMail): Promise<void> {
    this.mailbox.putMail(mail);
    this.log.info({ to: mail.to, subject: mail.subject }, "dev email");
  }
}

/** DKIM signing for outbound mail. */
export interface DkimOptions {
  domainName: string;
  keySelector: string;
  privateKey: string;
}

export interface SmtpOptions {
  /** EHLO name for direct delivery; should match the sending IP's PTR. */
  helo?: string;
  dkim?: DkimOptions;
  /** MX lookup, injectable for tests. */
  resolveMx?: (domain: string) => Promise<{ exchange: string; priority: number }[]>;
}

/** `direct://` sends straight to the recipient domain's MX on port 25 (no relay). */
export const DIRECT_SMTP_URL = "direct://";

type Transport = { sendMail(m: Record<string, unknown>): Promise<unknown> };

/**
 * Production sender via nodemailer. SMTP_URL is a relay URL (smtps://user:pass@host:465) or `direct://`,
 * which delivers to the recipient's MX itself (opportunistic STARTTLS), DKIM-signed when configured.
 * The OTP is never logged.
 */
export class SmtpEmailSender implements EmailSender, MailSender {
  private readonly relay?: Transport;
  private readonly resolveMx: NonNullable<SmtpOptions["resolveMx"]>;
  constructor(
    smtpUrl: string,
    private readonly from: string,
    private readonly opts: SmtpOptions = {},
  ) {
    this.resolveMx = opts.resolveMx ?? resolveMxDns;
    if (smtpUrl !== DIRECT_SMTP_URL) {
      this.relay = opts.dkim ? nodemailer.createTransport(smtpUrl, { dkim: opts.dkim }) : nodemailer.createTransport(smtpUrl);
    }
  }
  /** The transport for one recipient: the relay, or nodemailer pointed at each MX in priority order. */
  protected async deliver(message: Record<string, unknown> & { to: string }): Promise<void> {
    if (this.relay) {
      await this.relay.sendMail(message);
      return;
    }
    const domain = message.to.slice(message.to.lastIndexOf("@") + 1).toLowerCase();
    if (!domain) throw new Error("recipient has no domain");
    const mx = (await this.resolveMx(domain).catch(() => [])).sort((a, b) => a.priority - b.priority).map((r) => r.exchange);
    const hosts = mx.length ? mx : [domain];
    let lastErr: unknown;
    for (const host of hosts) {
      try {
        await this.transportFor(host).sendMail(message);
        return;
      } catch (err) {
        lastErr = err;
        // A 5xx is the recipient refusing the message; another MX will say the same.
        if (typeof (err as { responseCode?: number }).responseCode === "number" && (err as { responseCode: number }).responseCode >= 500) break;
      }
    }
    throw lastErr;
  }
  protected transportFor(host: string): Transport {
    return nodemailer.createTransport({
      host,
      port: 25,
      secure: false,
      name: this.opts.helo,
      // MX-to-MX TLS is opportunistic: many MX certs don't match their hostname.
      tls: { rejectUnauthorized: false },
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
      ...(this.opts.dkim ? { dkim: this.opts.dkim } : {}),
    });
  }
  async sendOtp(email: string, otp: string, type: OtpType): Promise<void> {
    const subject = type === "sign-in" ? "Your SnapRemote sign-in code" : "Your SnapRemote verification code";
    await this.deliver({
      from: this.from,
      to: email,
      subject,
      text: `Your code is ${otp}. It expires in 5 minutes. If you did not request it, ignore this email.`,
    });
  }
  async sendMail(mail: OutboundMail): Promise<void> {
    await this.deliver({ from: this.from, to: mail.to, subject: mail.subject, html: mail.html, text: mail.text });
  }
}

async function resolveMxDns(domain: string) {
  const { resolveMx } = await import("node:dns/promises");
  return resolveMx(domain);
}

/** RFC 2606/6761 names that can never receive mail. */
export function isReservedEmailDomain(email: string): boolean {
  const d = email.slice(email.lastIndexOf("@") + 1).toLowerCase();
  return /(^|\.)(example\.(com|net|org)|test|invalid|localhost|example)$/.test(d);
}

/**
 * Real SMTP for real addresses; reserved test domains (e2e users at *.example.com) go to the dev mailbox
 * instead, so tests keep working on a box with SMTP and never send mail that would bounce.
 */
export class SinkingEmailSender implements EmailSender, MailSender {
  constructor(
    private readonly real: EmailSender & MailSender,
    private readonly sink: EmailSender & MailSender,
  ) {}
  sendOtp(email: string, otp: string, type: OtpType): Promise<void> {
    return (isReservedEmailDomain(email) ? this.sink : this.real).sendOtp(email, otp, type);
  }
  sendMail(mail: OutboundMail): Promise<void> {
    return (isReservedEmailDomain(mail.to) ? this.sink : this.real).sendMail(mail);
  }
}
