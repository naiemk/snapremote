import { describe, expect, it } from "vitest";
import { redactMcpUrl } from "../src/redact-url.js";

describe("redactMcpUrl", () => {
  it("hides sr_ keys in any path shape", () => {
    for (const url of ["/mcp/k/sr_abc-DEF_1", "//mcp/k/sr_abc", "/MCP/k/SR_abc", "/mcp/k/sr_abc/", "/mcp/k/sr_abc?x=1", "/%6Dcp/k/sr_abc"]) {
      expect(redactMcpUrl(url)).not.toMatch(/sr_abc/i);
    }
    expect(redactMcpUrl("/mcp/k/sr_abc?x=1")).toBe("/mcp/k/sr_[redacted]?x=1");
    expect(redactMcpUrl("/v1/products")).toBe("/v1/products");
  });
});
