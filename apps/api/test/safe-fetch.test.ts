import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isBlockedIp, safeFetchImage } from "../src/safe-fetch.js";

describe("isBlockedIp", () => {
  it.each([
    "0.0.0.0", "0.1.2.3", "10.0.0.1", "10.255.255.255", "100.64.0.1", "100.127.255.255", "127.0.0.1", "127.8.8.8",
    "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1", "224.0.0.1", "239.255.255.255", "255.255.255.255",
    "::", "::1", "fc00::1", "fd12:3456::1", "fe80::1", "febf::1", "ff02::1",
    "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:169.254.169.254", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "::ffff:c0a8:101", "::ffff:100.64.0.1",
    "0:0:0:0:0:ffff:192.168.0.1", "::ffff:0:8.8.8.8", "64:ff9b:1::1", "fec0::1", "2001::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "64:ff9b::7f00:1", "::127.0.0.1", "2002:7f00:1::1", "not-an-ip",
  ])("blocks %s", (ip) => expect(isBlockedIp(ip)).toBe(true));

  it.each(["8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1", "100.63.255.255", "100.128.0.1", "169.253.0.1", "93.184.216.34", "2606:4700:4700::1111", "::ffff:8.8.8.8", "2001:4860:4860::8888"])(
    "allows %s",
    (ip) => expect(isBlockedIp(ip)).toBe(false),
  );
});

describe("safeFetchImage", () => {
  let server: http.Server;
  let base: string;
  const PNG = Buffer.from("fake-bytes");
  const seen: { host?: string; cookie?: string; auth?: string }[] = [];
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      seen.push({ host: req.headers.host, cookie: req.headers.cookie, auth: req.headers.authorization });
      if (req.url === "/ok") return void res.end(PNG);
      if (req.url === "/r1") return void res.writeHead(302, { location: "/ok" }).end();
      if (req.url === "/loop") return void res.writeHead(302, { location: "/loop" }).end();
      if (req.url === "/to-meta") return void res.writeHead(302, { location: "http://meta.test/latest" }).end();
      if (req.url === "/big") {
        res.writeHead(200);
        const t = setInterval(() => res.write(Buffer.alloc(1024, 1)), 1);
        res.on("close", () => clearInterval(t));
        return;
      }
      if (req.url === "/slow") return; // never answers
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://img.test:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  const resolve = async (h: string) => (h === "meta.test" ? ["169.254.169.254"] : h === "octal.test" ? ["127.0.0.1"] : ["127.0.0.1"]);
  const opts = { allowHttp: true, allowAnyPort: true, allowIps: ["127.0.0.1"], resolve };

  it("fetches through the pinned address, keeping the Host header, sending no credentials", async () => {
    expect((await safeFetchImage(`${base}/ok`, opts)).equals(PNG)).toBe(true);
    expect(seen.at(-1)).toEqual({ host: base.replace("http://", ""), cookie: undefined, auth: undefined });
  });

  it("refuses http outside dev, and private addresses", async () => {
    await expect(safeFetchImage(`${base}/ok`, { ...opts, allowHttp: false })).rejects.toMatchObject({ code: "url_not_allowed" });
    await expect(safeFetchImage(`${base}/ok`, { allowHttp: true, resolve })).rejects.toMatchObject({ code: "url_not_allowed" });
    await expect(safeFetchImage("https://169.254.169.254/latest", { resolve })).rejects.toMatchObject({ code: "url_not_allowed" });
    await expect(safeFetchImage("https://[::ffff:127.0.0.1]/x", { resolve })).rejects.toMatchObject({ code: "url_not_allowed" });
    // Decimal, hex and octal-looking hosts: the URL parser canonicalises them, a resolver answer is judged as an IP.
    await expect(safeFetchImage("https://2130706433/x", { resolve })).rejects.toMatchObject({ code: "url_not_allowed" });
    await expect(safeFetchImage("https://0x7f.1/x", { resolve })).rejects.toMatchObject({ code: "url_not_allowed" });
    await expect(safeFetchImage("https://0177.0.0.1/x", { resolve })).rejects.toMatchObject({ code: "url_not_allowed" });
    await expect(safeFetchImage("https://octal.test/x", { resolve })).rejects.toMatchObject({ code: "url_not_allowed" });
    await expect(safeFetchImage("ftp://example.com/x", { resolve })).rejects.toMatchObject({ code: "url_not_allowed" });
    await expect(safeFetchImage("https://user:pw@example.com/x", { resolve: async () => ["8.8.8.8"] })).rejects.toMatchObject({ code: "url_not_allowed" });
  });

  it("refuses a mixed public/private DNS answer", async () => {
    await expect(safeFetchImage("https://rebind.test/x", { resolve: async () => ["8.8.8.8", "10.0.0.5"] })).rejects.toMatchObject({ code: "url_not_allowed" });
  });

  it("follows redirects up to 3 and re-validates every hop", async () => {
    expect((await safeFetchImage(`${base}/r1`, opts)).equals(PNG)).toBe(true);
    await expect(safeFetchImage(`${base}/loop`, opts)).rejects.toMatchObject({ code: "fetch_failed" });
    await expect(safeFetchImage(`${base}/to-meta`, opts)).rejects.toMatchObject({ code: "url_not_allowed" });
  });

  it("aborts past the byte cap and on timeout", async () => {
    await expect(safeFetchImage(`${base}/big`, { ...opts, maxBytes: 50_000 })).rejects.toMatchObject({ code: "file_too_large" });
    await expect(safeFetchImage(`${base}/slow`, { ...opts, timeoutMs: 200 })).rejects.toMatchObject({ code: "fetch_timeout" });
  });

  it("reports an unreachable or erroring host by name only", async () => {
    await expect(safeFetchImage(`${base}/nope?sig=secret`, opts)).rejects.toSatisfy((e: Error) => /answered 404/.test(e.message) && !e.message.includes("secret"));
  });

  it("allows only the standard ports", async () => {
    const pub = { resolve: async () => ["8.8.8.8"] };
    await expect(safeFetchImage("https://example.com:8443/x", pub)).rejects.toMatchObject({ code: "url_not_allowed" });
    await expect(safeFetchImage("https://example.com:80/x", pub)).rejects.toMatchObject({ code: "url_not_allowed" });
    await expect(safeFetchImage("http://example.com:8080/x", { ...pub, allowHttp: true })).rejects.toMatchObject({ code: "url_not_allowed" });
  });

  it("answers the same for an unresolvable host and a private address", async () => {
    const a = await safeFetchImage("https://gone.test/x", { resolve: async () => { throw new Error("ENOTFOUND"); } }).catch((e: Error) => e);
    const b = await safeFetchImage("https://gone.test/x", { resolve: async () => ["10.0.0.1"] }).catch((e: Error) => e);
    expect(a).toMatchObject({ code: "url_not_allowed" });
    expect((a as Error).message).toBe((b as Error).message);
  });
});
