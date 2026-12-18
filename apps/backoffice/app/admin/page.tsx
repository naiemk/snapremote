import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle } from "@snapremote/ui"
import { AREAS } from "../../lib/areas"
import { can, requireStaff } from "../../lib/auth"
import { getT } from "../../lib/locale"

export default async function Dashboard() {
  const staff = await requireStaff()
  const { t } = await getT()
  const items = AREAS.admin.items.filter((i) => i.slug && (!i.scopes || can(staff, ...i.scopes)))
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.admin.dashboard")}</h1>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((i) => (
          <Link key={i.slug} href={`/admin/${i.slug}`}>
            <Card className="hover:bg-surface-100">
              <CardHeader><CardTitle>{t(i.label)}</CardTitle></CardHeader>
              <CardContent />
            </Card>
          </Link>
        ))}
      </div>
    </div>
  )
}
