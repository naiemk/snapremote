// Regenerates docs/mcp-tools.md from the route registry. Run: npx -y pnpm@9.15.9 gen:mcp-tools
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToolCatalogue } from "../apps/api/src/mcp-catalogue.js";
import { routeImpls } from "../apps/api/src/routes/index.js";

const out = fileURLToPath(new URL("../docs/mcp-tools.md", import.meta.url));
writeFileSync(out, renderToolCatalogue(routeImpls));
console.log(`wrote ${out}`);
