import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MapPlaceholder, PageHeader } from "@/components/commerce"
import { Section } from "./_ops/shared"

const init = [
  { id: "a1", name: "Austin, TX · Downtown", days: "Daily", windows: "Morning, Afternoon", cutoff: "20:00", fee: 4, cap: 40, on: true },
  { id: "a2", name: "Austin, TX · Zilker", days: "Daily", windows: "Morning, Afternoon, Evening", cutoff: "20:00", fee: 4, cap: 35, on: true },
  { id: "a3", name: "Austin, TX · Hyde Park", days: "Daily", windows: "Afternoon", cutoff: "18:00", fee: 4.5, cap: 25, on: true },
  { id: "a4", name: "Austin, TX · South Congress", days: "Mon, Wed, Sat", windows: "Evening", cutoff: "17:00", fee: 4.5, cap: 20, on: true },
  { id: "a5", name: "Austin, TX · Mueller", days: "Daily", windows: "Morning, Afternoon", cutoff: "20:00", fee: 4, cap: 30, on: true },
  { id: "a6", name: "Dallas, TX · Uptown", days: "Tue, Thu, Sat", windows: "Afternoon", cutoff: "16:00", fee: 5, cap: 18, on: true },
  { id: "a7", name: "Dallas, TX · Deep Ellum", days: "Tue, Thu, Sat", windows: "Morning", cutoff: "16:00", fee: 5, cap: 15, on: false },
]
export default function Areas() {
  const [rows, setRows] = useState(init)
  return (
    <div className="p-6">
      <PageHeader title="Service areas & cutoffs" actions={<Button onClick={() => toast.success("Area changes saved")}>Save changes</Button>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Areas" className="lg:col-span-2">
          <Table>
            <TableHeader><TableRow><TableHead>Area</TableHead><TableHead>Days</TableHead><TableHead>Windows</TableHead><TableHead>Cutoff</TableHead><TableHead>Fee $</TableHead><TableHead>Cap/day</TableHead><TableHead>On</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">{r.name}</TableCell><TableCell>{r.days}</TableCell><TableCell className="text-xs">{r.windows}</TableCell>
                  <TableCell><Input className="h-8 w-20" defaultValue={r.cutoff} /></TableCell>
                  <TableCell><Input className="h-8 w-16" defaultValue={r.fee} /></TableCell>
                  <TableCell><Input className="h-8 w-16" defaultValue={r.cap} /></TableCell>
                  <TableCell><Switch checked={r.on} onCheckedChange={(v) => { setRows(rows.map((x) => (x.id === r.id ? { ...x, on: v } : x))); toast(`${r.name} ${v ? "enabled" : "disabled"}`) }} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
        <Section title="Coverage"><MapPlaceholder className="h-80" label="Zone coverage" /></Section>
      </div>
    </div>
  )
}
