import { Card, CardContent } from "@snapremote/ui"

export function PlaceholderPage({ title, body }: { title: string; body: string }) {
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{title}</h1>
      <Card>
        <CardContent className="py-6 text-sm text-ink-600">{body}</CardContent>
      </Card>
    </div>
  )
}

