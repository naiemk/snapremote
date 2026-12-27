import { MAX_UPLOAD_BYTES } from "@snapremote/schemas";
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { ApiError } from "./errors.js";

/**
 * Downloads an image URL on behalf of an agent without becoming an SSRF proxy:
 * https only, DNS resolved here and refused for internal ranges, the connection pinned to the vetted IP,
 * redirects re-validated, a hard timeout and byte cap. Callers still decode the bytes with processImage.
 * Never logs or echoes a full URL (signed query strings): only the host.
 */

// ---- IP block list ---------------------------------------------------------------------------------------
const V4_BLOCKS: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
];

const v4ToInt = (ip: string): number | null => {
  const p = ip.split(".");
  if (p.length !== 4) return null;
  let n = 0;
  for (const part of p) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null;
    n = n * 256 + Number(part);
  }
  return n;
};

const isBlockedV4 = (ip: string): boolean => {
  const n = v4ToInt(ip);
  if (n === null) return true; // unparseable: refuse
  return V4_BLOCKS.some(([base, bits]) => {
    const b = v4ToInt(base)!;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (n & mask) >>> 0 === (b & mask) >>> 0;
  });
};

/** Expands an IPv6 literal to eight 16-bit groups (handles `::` and a trailing dotted IPv4). */
function v6Groups(ip: string): number[] | null {
  let s = ip.split("%")[0]!.toLowerCase();
  const dotted = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const n = v4ToInt(dotted[1]!);
    if (n === null) return null;
    s = s.slice(0, -dotted[1]!.length) + ((n >>> 16) & 0xffff).toString(16) + ":" + (n & 0xffff).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = 8 - head.length - tail.length;
  if ((halves.length === 1 && fill !== 0) || fill < 0) return null;
  const all = [...head, ...Array(halves.length === 2 ? fill : 0).fill("0"), ...tail];
  const out = all.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return out.length === 8 && out.every((g) => !Number.isNaN(g)) ? out : null;
}

const v4FromGroups = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

const isBlockedV6 = (ip: string): boolean => {
  const g = v6Groups(ip);
  if (!g) return true;
  const [a, b, c, d, e, f, g6, g7] = g as [number, number, number, number, number, number, number, number];
  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g7 === 1) return true; // ::1
  // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d) and NAT64 (64:ff9b::/96): judge the embedded IPv4.
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && (f === 0xffff || f === 0)) return isBlockedV4(v4FromGroups(g6, g7));
  if (a === 0x64 && b === 0xff9b && c === 0 && d === 0 && e === 0 && f === 0) return isBlockedV4(v4FromGroups(g6, g7));
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0xffff && f === 0) return true; // ::ffff:0:0:0/96 (SIIT translated)
  if (a === 0x64 && b === 0xff9b && c === 1) return true; // 64:ff9b:1::/48 local-use NAT64
  if ((a & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
  if (a === 0x2001 && b === 0) return true; // 2001::/32 Teredo
  if (a === 0x2002) return isBlockedV4(v4FromGroups(b, c)); // 6to4 embeds an IPv4
  if ((a & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((a & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((a & 0xff00) === 0xff00) return true; // multicast
  return false;
};

/** True when connecting to this address could reach something internal. Unparseable input is blocked. */
export function isBlockedIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return isBlockedV4(ip);
  if (v === 6) return isBlockedV6(ip);
  return true;
}

// ---- fetch -----------------------------------------------------------------------------------------------
export interface SafeFetchOptions {
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  /** Name -> addresses. Defaults to the system resolver. */
  resolve?: (host: string) => Promise<string[]>;
  /** Plain http (default: only when DEV_MODE=1). */
  allowHttp?: boolean;
  /** Exact addresses exempt from the block list. Tests only: set through setSafeFetchTestOverrides, never from env. */
  allowIps?: string[];
  /** Tests only: accept any port (production allows 443, and 80 when plain http is allowed). */
  allowAnyPort?: boolean;
}

let testOverrides: SafeFetchOptions | undefined;
/** Test hook: lets integration tests reach a local server. Pass undefined to reset. */
export function setSafeFetchTestOverrides(o: SafeFetchOptions | undefined): void {
  testOverrides = o;
}

const defaultResolve = async (host: string) => (await dnsLookup(host, { all: true })).map((a) => a.address);
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

const fail = (status: number, code: string, message: string) => new ApiError(status, code, message);

/** One message for "does not resolve" and "private address", so the answer does not map the internal network. */
const unreachable = (host: string) => fail(400, "url_not_allowed", `Could not reach ${host}`);

interface Hop {
  url: URL;
  ip: string;
}

async function vet(raw: URL, o: Required<Pick<SafeFetchOptions, "resolve" | "allowHttp" | "allowIps" | "allowAnyPort">>): Promise<Hop> {
  const httpOk = raw.protocol === "http:" && o.allowHttp;
  if (raw.protocol !== "https:" && !httpOk) throw fail(400, "url_not_allowed", "Only https URLs are accepted");
  if (!o.allowAnyPort && raw.port !== "" && !(raw.port === "443" && raw.protocol === "https:") && !(raw.port === "80" && httpOk)) throw fail(400, "url_not_allowed", "Only the standard web port is accepted");
  if (raw.username || raw.password) throw fail(400, "url_not_allowed", "URLs with credentials are not accepted");
  const host = raw.hostname.replace(/^\[|\]$/g, "");
  let addrs: string[];
  if (isIP(host)) addrs = [host];
  else {
    try {
      addrs = await o.resolve(host);
    } catch {
      throw unreachable(host);
    }
  }
  if (addrs.length === 0) throw unreachable(host);
  // Every address must be public: a mixed answer is a rebinding attempt.
  if (addrs.some((a) => !o.allowIps.includes(a) && isBlockedIp(a))) throw unreachable(host);
  return { url: raw, ip: addrs[0]! };
}

function getOnce(hop: Hop, signal: AbortSignal, maxBytes: number): Promise<{ status: number; location?: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const { url, ip } = hop;
    const isHttps = url.protocol === "https:";
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const req = (isHttps ? https : http).request(
      {
        host, // SNI and certificate checks use the real name
        port: url.port || (isHttps ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: "GET",
        agent: false,
        signal,
        // Pinned: the socket connects to the address we vetted, no second DNS lookup.
        lookup: (_h: string, lopts: { all?: boolean }, cb: (...a: unknown[]) => void) => (lopts?.all ? cb(null, [{ address: ip, family: isIP(ip) }]) : cb(null, ip, isIP(ip))),
        headers: { host: url.host, accept: "image/*,*/*;q=0.5", "user-agent": "SnapRemote-media-import", "accept-encoding": "identity" },
      } as https.RequestOptions,
      (res) => {
        const status = res.statusCode ?? 0;
        if (REDIRECTS.has(status) || status < 200 || status >= 300) {
          // Never read an error or redirect body: destroy the socket.
          res.destroy();
          resolve({ status, location: res.headers.location, body: Buffer.alloc(0) });
          return;
        }
        const declared = Number(res.headers["content-length"]);
        if (Number.isFinite(declared) && declared > maxBytes) {
          res.destroy();
          reject(fail(413, "file_too_large", "Images are limited to 10 MB"));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            res.destroy();
            reject(fail(413, "file_too_large", "Images are limited to 10 MB"));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => resolve({ status, body: Buffer.concat(chunks) }));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** Downloads `rawUrl` (see the file header for the guarantees). Throws ApiError; messages carry the host only. */
export async function safeFetchImage(rawUrl: string, opts: SafeFetchOptions = {}): Promise<Buffer> {
  const o = { ...opts, ...testOverrides };
  const maxBytes = o.maxBytes ?? MAX_UPLOAD_BYTES;
  const maxRedirects = o.maxRedirects ?? 3;
  const vo = { resolve: o.resolve ?? defaultResolve, allowHttp: o.allowHttp ?? process.env.DEV_MODE === "1", allowIps: o.allowIps ?? [], allowAnyPort: o.allowAnyPort ?? false };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? 15_000);
  try {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw fail(400, "url_not_allowed", "Not a valid URL");
    }
    for (let hops = 0; ; hops++) {
      const hop = await vet(url, vo);
      let r: Awaited<ReturnType<typeof getOnce>>;
      try {
        r = await getOnce(hop, ctl.signal, maxBytes);
      } catch (err) {
        if (err instanceof ApiError) throw err;
        if (ctl.signal.aborted) throw fail(504, "fetch_timeout", `Timed out downloading from ${url.hostname}`);
        throw fail(502, "fetch_failed", `Could not download from ${url.hostname}`);
      }
      if (REDIRECTS.has(r.status)) {
        if (!r.location || hops >= maxRedirects) throw fail(400, "fetch_failed", `Too many redirects from ${url.hostname}`);
        try {
          url = new URL(r.location, url);
        } catch {
          throw fail(400, "fetch_failed", `Bad redirect from ${url.hostname}`);
        }
        continue;
      }
      if (r.status < 200 || r.status >= 300) throw fail(502, "fetch_failed", `${url.hostname} answered ${r.status}`);
      return r.body;
    }
  } finally {
    clearTimeout(timer);
  }
}
