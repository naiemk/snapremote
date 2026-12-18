// Loads every compiled module of the API in plain Node, the way the server does in production.
// Catches ESM/CJS interop errors (for example a default import from an ESM-only package) that
// vitest's module loader hides. Does not start the server: entrypoints that run on import are skipped.
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const skip = new Set(["main.js", "migrate.js", "seed-cli.js"]);
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith(".js") && !skip.has(relative(dist, p))) files.push(p);
  }
})(dist);

let failed = 0;
for (const f of files) {
  try {
    await import(pathToFileURL(f).href);
  } catch (err) {
    failed++;
    console.error(`FAIL ${relative(dist, f)}: ${err instanceof Error ? err.message : String(err)}`);
  }
}
console.log(`import smoke: ${files.length - failed}/${files.length} modules loaded`);
process.exit(failed ? 1 : 0);
