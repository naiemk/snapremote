import { useState } from "react"
import { toast } from "sonner"
import { Plus, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PageHeader, Pill } from "@/components/commerce"
import { DataTable, Field } from "./_fin/ui"

const roles = ["Owner", "Ops lead", "Fulfiller", "Care", "Finance", "Catalog", "Read-only"]
const perms = ["Orders", "Fulfillment", "Catalog & pricing", "Customers & care", "Finance & ledger", "Payouts & transfers", "Settings & kill switch", "Agents & tokens"]
const grid: Record<string, number[]> = {
  Owner: [1, 1, 1, 1, 1, 1, 1, 1], "Ops lead": [1, 1, 1, 1, 0, 0, 0, 1], Fulfiller: [0, 1, 0, 0, 0, 0, 0, 0], Care: [1, 0, 0, 1, 0, 0, 0, 0],
  Finance: [0, 0, 0, 0, 1, 1, 0, 0], Catalog: [0, 0, 1, 0, 0, 0, 0, 0], "Read-only": [1, 1, 1, 1, 1, 0, 0, 0],
}
const init = [
  { n: "Olivia K.", e: "olivia@snapremote.app", r: "Owner", tfa: true, seen: "now" },
  { n: "Peter R.", e: "peter@snapremote.app", r: "Ops lead", tfa: true, seen: "12 min ago" },
  { n: "Karen T.", e: "karen@snapremote.app", r: "Finance", tfa: true, seen: "2 h ago" },
  { n: "Jake M.", e: "jake@snapremote.app", r: "Fulfiller", tfa: true, seen: "5 min ago" },
  { n: "Nasim A.", e: "nasim@snapremote.app", r: "Care", tfa: false, seen: "yesterday" },
  { n: "Kian B.", e: "kian@snapremote.app", r: "Catalog", tfa: false, seen: "3 d ago" },
]

export default function Staff() {
  const [users, setUsers] = useState(init)
  const [m, setM] = useState(grid)
  const [dlg, setDlg] = useState(false)
  const [email, setEmail] = useState("")
  const [role, setRole] = useState("Care")
  return (
    <div className="p-6">
      <PageHeader title="Staff & roles" description="Everyone must use 2FA before touching money or settings"
        actions={<Button className="bg-brand-600 hover:bg-brand-700" onClick={() => setDlg(true)}><Plus className="size-4" /> Invite</Button>} />
      <Card className="mb-4 p-0">
        <DataTable rows={users} cols={[
          { head: "User", cell: (u) => <div className="flex items-center gap-2"><Avatar className="size-7"><AvatarFallback>{u.n[0]}</AvatarFallback></Avatar><div><div className="font-medium">{u.n}</div><div className="text-xs text-ink-400">{u.e}</div></div></div> },
          { head: "Role", cell: (u) => <Select value={u.r} onValueChange={(v) => { setUsers((x) => x.map((y) => (y === u ? { ...y, r: v } : y))); toast(`${u.n} is now ${v}`) }}><SelectTrigger className="h-7 w-32"><SelectValue /></SelectTrigger><SelectContent>{roles.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent></Select> },
          { head: "2FA", cell: (u) => u.tfa ? <Pill tone="good"><ShieldCheck className="size-3" /> On</Pill> : <Pill tone="bad">Off</Pill> },
          { head: "Last seen", cell: (u) => u.seen },
          { head: "", cell: (u) => <Button size="xs" variant="outline" onClick={() => toast(u.tfa ? "2FA reset link sent" : "2FA reminder sent")}>{u.tfa ? "Reset 2FA" : "Remind"}</Button> },
        ]} />
      </Card>
      <Card className="p-0">
        <div className="flex items-center justify-between p-4 pb-1"><h3 className="font-semibold">Permissions matrix</h3><Button size="sm" variant="outline" onClick={() => toast.success("Permissions saved")}>Save</Button></div>
        <DataTable rows={perms.map((p, i) => ({ p, i }))} cols={[
          { head: "Permission", cell: (r) => r.p },
          ...roles.map((role) => ({ head: role, className: "text-center", cell: (r: { p: string; i: number }) => <Checkbox checked={!!m[role][r.i]} disabled={role === "Owner"} onCheckedChange={(v) => setM({ ...m, [role]: m[role].map((x, k) => (k === r.i ? +!!v : x)) })} /> })),
        ]} />
      </Card>
      <Dialog open={dlg} onOpenChange={setDlg}><DialogContent>
        <DialogHeader><DialogTitle>Invite staff</DialogTitle><DialogDescription>They will be asked to set up 2FA on first sign-in.</DialogDescription></DialogHeader>
        <Field label="Email"><Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@snapremote.app" /></Field>
        <Field label="Role"><Select value={role} onValueChange={setRole}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{roles.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent></Select></Field>
        <DialogFooter><Button className="bg-brand-600" onClick={() => { setUsers([...users, { n: email.split("@")[0] || "New user", e: email || "new@snapremote.app", r: role, tfa: false, seen: "invited" }]); setDlg(false); setEmail(""); toast.success("Invite sent") }}>Send invite</Button></DialogFooter>
      </DialogContent></Dialog>
    </div>
  )
}
