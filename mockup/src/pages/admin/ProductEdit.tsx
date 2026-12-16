import { useState } from "react"
import { Link, useParams } from "react-router-dom"
import { toast } from "sonner"
import { ArrowLeft, GripVertical, Sparkles, Star, Trash2, Upload } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Slider } from "@/components/ui/slider"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { categories, fx, productById, fmtUsd } from "@/data/mock"
import { PageHeader, Pill, ProductImage } from "@/components/commerce"
import { DataTable, Field } from "./_fin/ui"

const areas = ["Saadat Abad", "Pasdaran", "Narmak", "Gohardasht", "Karaj", "Tajrish"]

export default function ProductEdit() {
  const { id } = useParams()
  const p = productById(id ?? "p1")
  const [en, setEn] = useState(p.name)
  const [fa, setFa] = useState(p.fa)
  const [cat, setCat] = useState(p.cat)
  const [unit, setUnit] = useState(p.unit)
  const [weighed, setWeighed] = useState(!!p.weighed)
  const [tol, setTol] = useState([10])
  const [costIrr, setCostIrr] = useState(Math.round((p.price * 0.74 * fx.pricingRate) / 1000) * 1000)
  const [margin, setMargin] = useState([26])
  const [rounding, setRounding] = useState("0.05")
  const [images, setImages] = useState(["a", "b", "c"])
  const [primary, setPrimary] = useState("a")
  const [tags, setTags] = useState(["yalda", "seasonal"])
  const [avail, setAvail] = useState<string[]>(["Saadat Abad", "Pasdaran", "Tajrish"])

  const costUsd = costIrr / fx.pricingRate
  const raw = costUsd / (1 - margin[0] / 100)
  const step = +rounding
  const final = Math.ceil(raw / step) * step

  return (
    <div className="p-6">
      <Link to="/admin/catalog" className="mb-2 inline-flex items-center gap-1 text-sm text-ink-600"><ArrowLeft className="size-4" /> Catalog</Link>
      <PageHeader
        title={en}
        description={`Product ${p.id} · last edited today by Ops lead`}
        actions={<>
          <Button variant="outline" onClick={() => toast("Draft saved")}>Save draft</Button>
          <Button className="bg-brand-600 hover:bg-brand-700" onClick={() => toast.success("Published to shop")}>Publish</Button>
        </>}
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card className="grid gap-4 p-5 sm:grid-cols-2">
            <Field label="Name (EN)"><Input value={en} onChange={(e) => setEn(e.target.value)} /></Field>
            <Field label="Name (FA)"><Input dir="rtl" value={fa} onChange={(e) => setFa(e.target.value)} /></Field>
            <Field label="Category">
              <Select value={cat} onValueChange={setCat}><SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select>
            </Field>
            <Field label="Unit"><Input value={unit} onChange={(e) => setUnit(e.target.value)} /></Field>
            <div className="flex items-center justify-between rounded-lg border border-line-200 p-3">
              <div><div className="text-sm font-medium">Sold by weight</div><div className="text-xs text-ink-400">Final price adjusts at the receipt</div></div>
              <Switch checked={weighed} onCheckedChange={setWeighed} />
            </div>
            <Field label={`Estimate tolerance: ±${tol[0]}%`}><Slider value={tol} onValueChange={setTol} min={0} max={25} disabled={!weighed} className="mt-3" /></Field>
          </Card>

          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-semibold">Images</h3>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => { setImages((i) => [...i, "n" + i.length]); toast("Image uploaded") }}><Upload className="size-4" /> Upload</Button>
                <Button size="sm" variant="outline" onClick={() => { setImages((i) => [...i, "ai" + i.length]); toast.success("AI image generated, pending review") }}><Sparkles className="size-4" /> Generate with AI</Button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {images.map((k) => (
                <div key={k} className="group relative rounded-lg border border-line-200 p-2">
                  <ProductImage p={p} size="md" className="aspect-square w-full" />
                  <GripVertical className="absolute left-1 top-1 size-4 text-ink-400" />
                  {primary === k && <Badge className="absolute right-1 top-1 bg-brand-600">Primary</Badge>}
                  <div className="mt-2 flex justify-between">
                    <Button size="xs" variant="ghost" onClick={() => { setPrimary(k); toast("Primary image set") }}><Star className="size-3" /> Primary</Button>
                    <Button size="icon-xs" variant="ghost" onClick={() => setImages((i) => i.filter((x) => x !== k))}><Trash2 className="size-3" /></Button>
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-ink-400">Drag tiles to reorder. First image is the shop thumbnail.</p>
          </Card>

          <Card className="p-5">
            <h3 className="mb-3 font-semibold">Vendor availability by area</h3>
            <div className="flex flex-wrap gap-2">
              {areas.map((a) => (
                <Button key={a} size="sm" variant={avail.includes(a) ? "default" : "outline"} className={avail.includes(a) ? "bg-brand-600" : ""}
                  onClick={() => setAvail((v) => (v.includes(a) ? v.filter((x) => x !== a) : [...v, a]))}>{a}</Button>
              ))}
            </div>
          </Card>

          <Card className="p-0">
            <h3 className="px-5 pt-4 font-semibold">History</h3>
            <DataTable rows={[
              { w: "Today 08:10", who: "Agent: pricing-bot", what: "Price $3.20 → $3.40 (approved by Maryam)" },
              { w: "12 Dec", who: "Ops lead", what: "FA name corrected" },
              { w: "3 Dec", who: "Catalog", what: "Created" },
            ]} cols={[{ head: "When", cell: (r) => r.w }, { head: "Who", cell: (r) => r.who }, { head: "Change", cell: (r) => r.what }]} />
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="space-y-4 p-5">
            <h3 className="font-semibold">Pricing</h3>
            <Field label="Cost basis (IRR, last receipt avg)"><Input className="tabular" value={costIrr.toLocaleString("en-US")} onChange={(e) => setCostIrr(+e.target.value.replace(/\D/g, "") || 0)} /></Field>
            <div className="flex justify-between text-sm"><span className="text-ink-600">FX pricing rate</span><span className="tabular">{fx.pricingRate.toLocaleString("en-US")}</span></div>
            <div className="flex justify-between text-sm"><span className="text-ink-600">Cost in USD</span><span className="tabular">{fmtUsd(costUsd)}</span></div>
            <Field label={`Target margin: ${margin[0]}%`}><Slider value={margin} onValueChange={setMargin} min={10} max={50} /></Field>
            <Field label="Rounding">
              <Select value={rounding} onValueChange={setRounding}><SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="0.01">Nearest cent</SelectItem><SelectItem value="0.05">Up to $0.05</SelectItem><SelectItem value="0.1">Up to $0.10</SelectItem></SelectContent></Select>
            </Field>
            <div className="rounded-lg bg-brand-50 p-3 text-center">
              <div className="text-xs text-ink-600">Final price</div>
              <div className="text-2xl font-semibold tabular text-brand-700">{fmtUsd(final)}</div>
              <div className="text-xs text-ink-600">current {fmtUsd(p.price)}</div>
            </div>
          </Card>
          <Card className="space-y-3 p-5">
            <Field label="Substitution group"><Select defaultValue="g1"><SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="g1">Fruit: seasonal red</SelectItem><SelectItem value="g2">Fruit: citrus</SelectItem><SelectItem value="none">None</SelectItem></SelectContent></Select></Field>
            <Field label="Tags">
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => <Badge key={t} variant="secondary" className="cursor-pointer" onClick={() => setTags(tags.filter((x) => x !== t))}>{t} ×</Badge>)}
                <Button size="xs" variant="outline" onClick={() => { setTags([...tags, "new-tag" + tags.length]); toast("Tag added") }}>+ add</Button>
              </div>
            </Field>
            <Pill tone="info">Visible in shop</Pill>
          </Card>
        </div>
      </div>
    </div>
  )
}
