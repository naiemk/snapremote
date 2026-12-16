// Collect user-visible English strings from src/ for the fa dictionary.
// Numbers and ${expr} slots become {0}, {1} … so one entry covers "3 items" and "12 items".
import { createRequire } from "node:module"
const ts = createRequire(import.meta.url)(process.env.TS_PATH || "typescript")
import fs from "node:fs"
import path from "node:path"

const SKIP_ATTRS = new Set(["className", "to", "href", "key", "id", "variant", "size", "type", "side", "align", "src", "dir", "name", "htmlFor", "role", "value", "defaultValue", "data-slot", "orientation", "mode", "position", "dataKey", "stroke", "fill", "color", "inputMode", "autoComplete", "lang", "rel", "target", "method", "form", "tone", "status", "icon", "kind"])
const SKIP_CALLS = new Set(["cn", "clsx", "cva", "twMerge", "useNavigate", "navigate", "require", "import", "glob", "localStorage.getItem", "localStorage.setItem", "querySelector", "addEventListener", "getElementById", "split", "join", "replace", "includes", "startsWith", "endsWith", "toLocaleString", "Intl.NumberFormat", "format"])
const out = new Map()
const latin = /[A-Za-z]{2,}/
const isCode = (s) => /^[a-z0-9_\-./:#@?=&%[\]()*+,!|]+$/.test(s) || /^[A-Z0-9_]+$/.test(s) && s.length < 4 || /^(https?:|\/|#\/)/.test(s) || /\b(flex|grid|text-|bg-|px-|py-|rounded|border|hover:|w-|h-)\b/.test(s)
const norm = (s) => s.replace(/\s+/g, " ").trim()
const numToSlot = (s) => { let i = 0; return s.replace(/\{\d+\}|\d[\d,]*(\.\d+)?/g, () => `{${i++}}`) }
function add(s, file) {
  s = norm(s)
  if (!s || !latin.test(s) || isCode(s)) return
  const key = numToSlot(s)
  if (!out.has(key)) out.set(key, file)
}
function walk(dir) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f)
    if (fs.statSync(p).isDirectory()) { if (f !== "ui") walk(p); continue }
    if (!/\.(tsx?|ts)$/.test(f)) continue
    const sf = ts.createSourceFile(p, fs.readFileSync(p, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const rel = path.relative("src", p)
    const visit = (n) => {
      if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return
      if (ts.isJsxAttribute(n) && SKIP_ATTRS.has(n.name.getText())) return
      if (ts.isCallExpression(n) && SKIP_CALLS.has(n.expression.getText().split(".").slice(-2).join(".")) ) return
      if (ts.isCallExpression(n) && SKIP_CALLS.has(n.expression.getText().split(".").pop())) return
      if (ts.isElementAccessExpression(n)) { visit(n.expression); return }
      if (ts.isPropertyAssignment(n) && /^(className|to|href|id|icon|tone|variant|color|key|slug|path|route|status|kind|type|dataKey|fill|stroke)$/.test(n.name.getText())) return
      if (ts.isBinaryExpression(n) && /^(===|!==|==|!=)$/.test(n.operatorToken.getText())) return
      if (ts.isCaseClause(n)) { n.statements.forEach(visit); return }
      if (ts.isJsxText(n)) add(n.getText(), rel)
      else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) add(n.text, rel)
      else if (ts.isTemplateExpression(n)) {
        let s = n.head.text, i = 0
        for (const sp of n.templateSpans) s += `{${i++}}` + sp.literal.text
        add(s, rel)
        n.templateSpans.forEach((sp) => visit(sp.expression))
        return
      }
      ts.forEachChild(n, visit)
    }
    visit(sf)
  }
}
walk("src")
const obj = Object.fromEntries([...out.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([k]) => [k, ""]))
fs.writeFileSync(process.argv[2] || "strings.json", JSON.stringify(obj, null, 1))
console.log(out.size, "strings")
