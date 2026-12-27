/** An API key (sr_...) anywhere in a URL: the MCP key-in-path form, a doubled slash, odd case or percent-encoding included. */
const KEY_IN_URL = /sr_[^/?#&\s]*/gi;

/** Hides any API key in a URL, for logs and error bodies. */
export function redactMcpUrl(url: string): string {
  return url.replace(KEY_IN_URL, "sr_[redacted]");
}
