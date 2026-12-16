import { useState } from "react"
import { Link } from "react-router-dom"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Pill, SlaTimer } from "@/components/commerce"
import { orders } from "@/data/mock"

export default function Queue() {
  const tasks = orders.filter((o) => ["paid", "arranging", "placed"].includes(o.status))
  const [mine, setMine] = useState<string[]>(["SR-10482"])
  return (
    <div className="space-y-3">
      <h1 className="text-lg font-semibold">Today's tasks ({tasks.length})</h1>
      {tasks.map((o) => (
        <Card key={o.id} className="gap-2 p-4">
          <div className="flex items-center justify-between"><span className="font-semibold tabular">{o.id}</span>{o.slaMins ? <SlaTimer mins={o.slaMins} /> : <Pill tone="info">In progress</Pill>}</div>
          <div className="text-sm text-ink-600">{o.city}<br />{o.deliveryDay} · {o.window} · {o.items} items</div>
          {mine.includes(o.id) ? (
            <Button asChild size="lg"><Link to={`/fulfiller/task/${o.id}`}>Open task</Link></Button>
          ) : (
            <Button size="lg" onClick={() => { setMine([...mine, o.id]); toast.success(`${o.id} claimed`) }}>Claim</Button>
          )}
        </Card>
      ))}
    </div>
  )
}
