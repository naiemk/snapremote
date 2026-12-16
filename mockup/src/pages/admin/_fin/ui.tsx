import type { ReactNode } from "react"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"

export type Col<T> = { head: ReactNode; cell: (r: T) => ReactNode; className?: string }

export function DataTable<T>({ cols, rows, onRow, className }: { cols: Col<T>[]; rows: T[]; onRow?: (r: T) => void; className?: string }) {
  return (
    <Table className={className}>
      <TableHeader>
        <TableRow>
          {cols.map((c, i) => (
            <TableHead key={i} className={cn("text-xs text-ink-600", c.className)}>{c.head}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r, i) => (
          <TableRow key={i} className={onRow ? "cursor-pointer" : ""} onClick={() => onRow?.(r)}>
            {cols.map((c, j) => (
              <TableCell key={j} className={cn("py-2 text-sm", c.className)}>{c.cell(r)}</TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

export function Field({ label, children, hint, className }: { label: string; children: ReactNode; hint?: string; className?: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label className="text-xs text-ink-600">{label}</Label>
      {children}
      {hint && <p className="text-xs text-ink-400">{hint}</p>}
    </div>
  )
}

export const usd = (n: number) => (n < 0 ? "-" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const usd0 = (n: number) => (n < 0 ? "-" : "") + "$" + Math.abs(Math.round(n)).toLocaleString("en-US")
export const irr = (n: number) => n.toLocaleString("en-US")
