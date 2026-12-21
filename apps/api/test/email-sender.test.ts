import { describe, expect, it } from "vitest";
import { DevEmailSender, DevMailbox, DIRECT_SMTP_URL, isReservedEmailDomain, SinkingEmailSender, SmtpEmailSender } from "../src/auth/email.js";

type Sent = { host: string; to: string };

class RecordingSender extends SmtpEmailSender {
  sent: Sent[] = [];
  failHosts = new Map<string, number>();
  protected override transportFor(host: string) {
    return {
      sendMail: async (m: Record<string, unknown>) => {
        const code = this.failHosts.get(host);
        if (code !== undefined) throw Object.assign(new Error(`fail ${host}`), { responseCode: code || undefined });
        this.sent.push({ host, to: String(m.to) });
      },
    };
  }
}

const mx = async (domain: string) =>
  [
    { exchange: `mx2.${domain}`, priority: 20 },
    { exchange: `mx1.${domain}`, priority: 10 },
  ];

describe("direct:// SMTP delivery", () => {
  it("delivers to the lowest-priority MX first", async () => {
    const s = new RecordingSender(DIRECT_SMTP_URL, "x@y.z", { resolveMx: mx });
    await s.sendOtp("a@mail.org", "123456", "sign-in");
    expect(s.sent).toEqual([{ host: "mx1.mail.org", to: "a@mail.org" }]);
  });

  it("falls back to the next MX on a connection failure", async () => {
    const s = new RecordingSender(DIRECT_SMTP_URL, "x@y.z", { resolveMx: mx });
    s.failHosts.set("mx1.mail.org", 0);
    await s.sendMail({ to: "a@mail.org", subject: "s", html: "<p>h</p>", text: "h" });
    expect(s.sent).toEqual([{ host: "mx2.mail.org", to: "a@mail.org" }]);
  });

  it("does not retry another MX after a permanent 5xx refusal", async () => {
    const s = new RecordingSender(DIRECT_SMTP_URL, "x@y.z", { resolveMx: mx });
    s.failHosts.set("mx1.mail.org", 550);
    await expect(s.sendOtp("a@mail.org", "1", "sign-in")).rejects.toThrow("fail mx1.mail.org");
    expect(s.sent).toEqual([]);
  });

  it("uses the domain itself when there is no MX record", async () => {
    const s = new RecordingSender(DIRECT_SMTP_URL, "x@y.z", { resolveMx: async () => [] });
    await s.sendOtp("a@host.org", "1", "sign-in");
    expect(s.sent).toEqual([{ host: "host.org", to: "a@host.org" }]);
  });
});

describe("reserved test domains", () => {
  it("recognises RFC 2606 / 6761 names only", () => {
    for (const e of ["u@example.com", "u@e2e.example.com", "u@x.test", "u@a.invalid", "u@localhost", "u@example.org"]) expect(isReservedEmailDomain(e), e).toBe(true);
    for (const e of ["u@gmail.com", "u@notexample.com", "u@example.com.evil.io", "u@testing.se"]) expect(isReservedEmailDomain(e), e).toBe(false);
  });

  it("routes test addresses to the dev mailbox and real ones to SMTP", async () => {
    const real = new RecordingSender(DIRECT_SMTP_URL, "x@y.z", { resolveMx: mx });
    const mailbox = new DevMailbox();
    const s = new SinkingEmailSender(real, new DevEmailSender(mailbox, { info: () => {} }));
    await s.sendOtp("buyer@e2e.example.com", "654321", "sign-in");
    await s.sendOtp("buyer@mail.org", "111111", "sign-in");
    expect(mailbox.get("buyer@e2e.example.com")?.otp).toBe("654321");
    expect(mailbox.get("buyer@mail.org")).toBeUndefined();
    expect(real.sent).toEqual([{ host: "mx1.mail.org", to: "buyer@mail.org" }]);
  });
});
