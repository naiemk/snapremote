import path from "node:path"
import { fileURLToPath } from "node:url"

const here = path.dirname(fileURLToPath(import.meta.url))

/** @type {import('next').NextConfig} */
export default {
  output: "standalone",
  outputFileTracingRoot: path.join(here, "../../"),
  transpilePackages: ["@snapremote/ui", "@snapremote/i18n"],
  async rewrites() {
    const api = (process.env.API_URL ?? "http://localhost:3000").replace(/\/$/, "")
    return [{ source: "/v1/:path*", destination: `${api}/v1/:path*` }]
  },
  poweredByHeader: false,
}
