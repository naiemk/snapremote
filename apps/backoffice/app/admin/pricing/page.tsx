import { Card, CardContent, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import { getT } from "../../../lib/locale"
import { can, requireScope } from "../../../lib/auth"
import { api } from "../../../lib/catalog-api"
import { ActionForm } from "../../../components/action-form"
import { createPriceList, publishPriceList } from "./actions"

export const dynamic = "force-dynamic"

export default async function Page() {
  const staff = await requireScope("catalog:read")
  const { t } = await getT()
  const lists = await api.listPriceLists()
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.admin.pricing")}</h1>
      <p className="text-sm text-ink-600">{t("bo.pricing.note")}</p>
      {can(staff, "pricing:propose") && (
        <Card>
          <CardContent className="py-4">
            <ActionForm action={createPriceList} submit={t("bo.pricing.create")}>
              <label className="grid gap-1 text-xs">{t("bo.catalog.name")}<Input name="name" required maxLength={100} className="h-8 w-48" /></label>
              <label className="grid gap-1 text-xs">{t("bo.pricing.currency")}<Input name="currency" required minLength={3} maxLength={3} className="h-8 w-20 uppercase" /></label>
              <label className="grid gap-1 text-xs">{t("bo.ops.country")}<Input name="countryCode" maxLength={2} className="h-8 w-16 uppercase" /></label>
            </ActionForm>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardContent className="overflow-x-auto py-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("bo.catalog.name")}</TableHead>
                <TableHead>{t("bo.pricing.currency")}</TableHead>
                <TableHead>{t("bo.ops.country")}</TableHead>
                <TableHead>{t("bo.pricing.status")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {lists.map((l) => (
                <TableRow key={l.id}>
                  <TableCell className="font-medium">{l.name}</TableCell>
                  <TableCell>{l.currency}</TableCell>
                  <TableCell>{l.countryCode ?? "-"}</TableCell>
                  <TableCell>{l.status}</TableCell>
                  <TableCell>
                    {can(staff, "pricing:publish") && l.status !== "published" && (
                      <ActionForm action={publishPriceList} submit={t("bo.pricing.publish")} confirm={t("bo.pricing.publishConfirm")}>
                        <input type="hidden" name="id" value={l.id} />
                      </ActionForm>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
