import { useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { toast } from "sonner"
import { Plus, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { categories, products, fx, fmtUsd } from "@/data/mock"
import { PageHeader, Pill, ProductImage } from "@/components/commerce"
import { DataTable } from "./_fin/ui"

const costOf = (price: number, i: number) => price * (0.68 + ((i * 7) % 9) / 100)
const irrOf = (usd: number) => Math.round((usd * fx.pricingRate) / 1000) * 1000

export default function Catalog() {
  const [q, setQ] = useState("")
  const [cat, setCat] = useState("all")
  const [avail, setAvail] = useState("all")
  const [sel, setSel] = useState<string[]>([])
  const [hidden, setHidden] = useState<string[]>(["p24"])
  const [pct, setPct] = useState("5")

  const rows = useMemo(
    () =>
      products
        .map((p, i) => ({ p, cost: costOf(p.price, i) }))
        .filter(({ p }) => (cat === "all" || p.cat === cat) && (avail === "all" || (p.available ?? "in") === avail) && (p.name + p.fa).toLowerCase().includes(q.toLowerCase())),
    [q, cat, avail],
  )
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))

  return (
    <div className="p-6">
      <PageHeader
        title="Catalog"
        description={`${products.length} products · prices in USD, cost estimated from last vendor receipts`}
        actions={
          <>
            <Button variant="outline" onClick={() => toast("Import started", { description: "catalog.csv · 0 rows" })}>Import CSV</Button>
            <Button asChild className="bg-brand-600 hover:bg-brand-700"><Link to="/admin/catalog/p1"><Plus className="size-4" /> New product</Link></Button>
          </>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-64"><Search className="absolute left-2.5 top-2.5 size-4 text-ink-400" /><Input className="pl-8" placeholder="Search EN or FA" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Select value={cat} onValueChange={setCat}>
          <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All categories</SelectItem>{categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={avail} onValueChange={setAvail}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Any availability</SelectItem><SelectItem value="in">In stock</SelectItem><SelectItem value="limited">Limited</SelectItem><SelectItem value="out">Out</SelectItem></SelectContent>
        </Select>
      </div>
      {sel.length > 0 && (
        <Card className="mb-3 flex-row flex-wrap items-center gap-3 border-brand-500 bg-brand-50 px-4 py-2.5">
          <span className="text-sm font-medium">{sel.length} selected</span>
          <div className="flex items-center gap-1.5">
            <Input className="h-8 w-16 bg-white" value={pct} onChange={(e) => setPct(e.target.value)} />
            <span className="text-sm">%</span>
            <Button size="sm" variant="outline" onClick={() => toast.success(`Price +${pct}% queued for ${sel.length} products`)}>Change price</Button>
          </div>
          <Button size="sm" variant="outline" onClick={() => { setHidden((h) => [...new Set([...h, ...sel])]); toast(`${sel.length} products hidden`) }}>Hide</Button>
          <Select onValueChange={(v) => toast.success(`Moved ${sel.length} products to ${categories.find((c) => c.id === v)?.name}`)}>
            <SelectTrigger className="h-8 w-44 bg-white"><SelectValue placeholder="Move to category" /></SelectTrigger>
            <SelectContent>{categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
          </Select>
          <Button size="sm" variant="ghost" onClick={() => setSel([])}>Clear</Button>
        </Card>
      )}
      <Card className="p-0">
        <DataTable
          rows={rows}
          cols={[
            { head: <Checkbox checked={sel.length === rows.length && rows.length > 0} onCheckedChange={(v) => setSel(v ? rows.map((r) => r.p.id) : [])} />, cell: (r) => <Checkbox checked={sel.includes(r.p.id)} onCheckedChange={() => toggle(r.p.id)} />, className: "w-10" },
            { head: "Product", cell: ({ p }) => (
              <Link to={`/admin/catalog/${p.id}`} className="flex items-center gap-3">
                <ProductImage p={p} size="sm" className="size-10" />
                <div><div className="font-medium">{p.name}</div><div className="text-xs text-ink-400" dir="rtl">{p.fa}</div></div>
              </Link>
            ) },
            { head: "Category", cell: ({ p }) => categories.find((c) => c.id === p.cat)?.name },
            { head: "Price", cell: ({ p }) => <span className="tabular">{fmtUsd(p.price)}</span>, className: "text-right" },
            { head: "Est. IRR cost", cell: ({ p, cost }) => <span className="tabular">{irrOf(cost).toLocaleString("en-US")}</span>, className: "text-right" },
            { head: "Margin", cell: ({ p, cost }) => { const m = ((p.price - cost) / p.price) * 100; return <Pill tone={m < 25 ? "warn" : "good"}>{m.toFixed(1)}%</Pill> }, className: "text-right" },
            { head: "Availability", cell: ({ p }) => { const a = p.available ?? "in"; return <Pill tone={a === "in" ? "good" : a === "limited" ? "warn" : "bad"}>{a === "in" ? "In stock" : a === "limited" ? "Limited" : "Out"}</Pill> } },
            { head: "Visible", cell: ({ p }) => <Switch checked={!hidden.includes(p.id)} onCheckedChange={(v) => { setHidden((h) => (v ? h.filter((x) => x !== p.id) : [...h, p.id])); toast(v ? "Visible in shop" : "Hidden from shop") }} /> },
          ]}
        />
      </Card>
    </div>
  )
}
