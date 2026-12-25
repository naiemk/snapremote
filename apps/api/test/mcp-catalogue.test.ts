import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HUMAN_ONLY_SCOPES } from "@snapremote/schemas";
import { describe, expect, it } from "vitest";
import { renderToolCatalogue } from "../src/mcp-catalogue.js";
import { routeImpls } from "../src/routes/index.js";

describe("MCP tool catalogue (docs/mcp-tools.md)", () => {
  it("is up to date with the route registry (run `pnpm gen:mcp-tools` to refresh)", () => {
    const file = readFileSync(fileURLToPath(new URL("../../../docs/mcp-tools.md", import.meta.url)), "utf8");
    expect(file).toBe(renderToolCatalogue(routeImpls));
  });

  it("lists every MCP tool exactly once", () => {
    const md = renderToolCatalogue(routeImpls);
    for (const i of routeImpls.filter((r) => r.mcp)) expect(md.split(`- \`${i.name}\` `).length - 1).toBe(1);
  });

  it("keeps human-only actions out of MCP", () => {
    for (const name of ["publish_price_list", "set_country_enabled", "set_card_rail_kill_switch", "create_staff"]) {
      expect(routeImpls.find((r) => r.name === name)?.mcp).toBe(false);
    }
  });

  it("marks tools whose scope an API key can never hold", () => {
    const md = renderToolCatalogue(routeImpls);
    const humanScoped = routeImpls.filter((r) => r.mcp && (HUMAN_ONLY_SCOPES as readonly string[]).includes(r.def.scope));
    expect(humanScoped.length).toBeGreaterThan(0);
    for (const i of humanScoped) expect(md).toContain(`- \`${i.name}\` \`${i.def.method} ${i.def.path}\` scope \`${i.def.scope}\` (human only)`);
  });
});
