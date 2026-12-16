import { useMemo, useState } from "react"
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"

export type Col<T> = {
  key: string
  header: string
  cell: (r: T) => React.ReactNode
  sort?: (r: T) => string | number
  className?: string
}
export type Chip<T> = { label: string; test: (r: T) => boolean }

export function BulkEditBar({ count, onClear, children }: { count: number; onClear: () => void; children: React.ReactNode }) {
  if (!count) return null
  return (
    <div className="flex items-center gap-2 rounded-lg border border-brand-600/30 bg-brand-50 px-3 py-2 text-sm">
      <span className="font-medium text-brand-700">{count} selected</span>
      <div className="flex flex-1 flex-wrap items-center gap-2">{children}</div>
      <Button size="icon-sm" variant="ghost" aria-label="Clear selection" onClick={onClear}><X /></Button>
    </div>
  )
}

export function DataTable<T>({
  rows, cols, rowId, searchText, chips, onRowClick, bulk, pageSize = 8, toolbar, selectable = true,
}: {
  rows: T[]
  cols: Col<T>[]
  rowId: (r: T) => string
  searchText?: (r: T) => string
  chips?: Chip<T>[]
  onRowClick?: (r: T) => void
  bulk?: (ids: string[], clear: () => void) => React.ReactNode
  pageSize?: number
  toolbar?: React.ReactNode
  selectable?: boolean
}) {
  const [q, setQ] = useState("")
  const [chip, setChip] = useState(0)
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null)
  const [page, setPage] = useState(0)
  const [sel, setSel] = useState<string[]>([])

  const data = useMemo(() => {
    let r = rows
    if (chips && chip > 0) r = r.filter(chips[chip - 1].test)
    if (q && searchText) r = r.filter((x) => searchText(x).toLowerCase().includes(q.toLowerCase()))
    if (sort) {
      const c = cols.find((c) => c.key === sort.key)
      if (c?.sort) r = [...r].sort((a, b) => (c.sort!(a) > c.sort!(b) ? 1 : -1) * sort.dir)
    }
    return r
  }, [rows, chips, chip, q, sort, cols, searchText])

  const pages = Math.max(1, Math.ceil(data.length / pageSize))
  const cur = Math.min(page, pages - 1)
  const view = data.slice(cur * pageSize, cur * pageSize + pageSize)
  const allOn = view.length > 0 && view.every((r) => sel.includes(rowId(r)))
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {searchText && (
          <div className="relative w-64">
            <Search className="absolute start-2.5 top-2.5 size-4 text-ink-400" />
            <Input className="ps-8" placeholder="Search…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} />
          </div>
        )}
        {chips && (
          <div className="flex flex-wrap gap-1.5">
            {["All", ...chips.map((c) => c.label)].map((l, i) => (
              <button key={l} onClick={() => { setChip(i); setPage(0) }}
                className={cn("rounded-full border px-3 py-1 text-xs", chip === i ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line-200 bg-white text-ink-600")}>
                {l}
              </button>
            ))}
          </div>
        )}
        <div className="ms-auto flex gap-2">{toolbar}</div>
      </div>
      {bulk && <BulkEditBar count={sel.length} onClear={() => setSel([])}>{bulk(sel, () => setSel([]))}</BulkEditBar>}
      <div className="overflow-hidden rounded-xl border border-line-200 bg-white">
        <Table>
          <TableHeader>
            <TableRow className="bg-surface-50">
              {selectable && bulk && (
                <TableHead className="w-8"><Checkbox checked={allOn} onCheckedChange={(v) => setSel(v ? Array.from(new Set([...sel, ...view.map(rowId)])) : sel.filter((id) => !view.some((r) => rowId(r) === id)))} /></TableHead>
              )}
              {cols.map((c) => (
                <TableHead key={c.key} className={c.className}>
                  {c.sort ? (
                    <button className="inline-flex items-center gap-1" onClick={() => setSort(sort?.key === c.key ? { key: c.key, dir: (sort.dir * -1) as 1 | -1 } : { key: c.key, dir: 1 })}>
                      {c.header}
                      {sort?.key === c.key && (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                    </button>
                  ) : c.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.map((r) => (
              <TableRow key={rowId(r)} className={cn(onRowClick && "cursor-pointer")} onClick={() => onRowClick?.(r)}>
                {selectable && bulk && (
                  <TableCell onClick={(e) => e.stopPropagation()}><Checkbox checked={sel.includes(rowId(r))} onCheckedChange={() => toggle(rowId(r))} /></TableCell>
                )}
                {cols.map((c) => <TableCell key={c.key} className={c.className}>{c.cell(r)}</TableCell>)}
              </TableRow>
            ))}
            {!view.length && <TableRow><TableCell colSpan={cols.length + 1} className="py-10 text-center text-ink-400">No results</TableCell></TableRow>}
          </TableBody>
        </Table>
        <div className="flex items-center justify-between border-t border-line-200 px-3 py-2 text-xs text-ink-600">
          <span>{data.length} rows</span>
          <div className="flex items-center gap-1">
            <Button size="icon-sm" variant="ghost" disabled={cur === 0} onClick={() => setPage(cur - 1)}><ChevronLeft /></Button>
            <span className="tabular">Page {cur + 1} / {pages}</span>
            <Button size="icon-sm" variant="ghost" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}><ChevronRight /></Button>
          </div>
        </div>
      </div>
    </div>
  )
}
