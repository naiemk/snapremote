import path from "node:path"
import { fileURLToPath } from "node:url"

const here = path.dirname(fileURLToPath(import.meta.url))

/** @type {import('next').NextConfig} */
export default {
  output: "standalone",
  outputFileTracingRoot: path.join(here, "../../"),
  transpilePackages: ["@snapremote/ui", "@snapremote/i18n"],
  poweredByHeader: false,
  // The bundled GeoIP database is read at runtime by lib/regions.ts.
  outputFileTracingIncludes: { "/**": ["./data/**"] },
}
