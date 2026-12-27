/** Key-in-URL form for MCP clients that cannot send headers (ChatGPT connectors): /mcp/k/sr_... */
const MCP_KEY_PATH = /^\/mcp\/k\/[^/?#]*/;

/** Hides the key in a /mcp/k/<key> URL, for logs and error bodies. */
export function redactMcpUrl(url: string): string {
  return url.replace(MCP_KEY_PATH, "/mcp/k/[redacted]");
}
