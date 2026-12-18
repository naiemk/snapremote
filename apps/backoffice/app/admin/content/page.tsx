import { Card, CardContent, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@snapremote/ui"
import type { AdminContentPage } from "@snapremote/schemas"
import { apiFetch } from "../../../lib/api"
import { can, requireScope } from "../../../lib/auth"
import { ActionForm } from "../../../components/action-form"
import { getT } from "../../../lib/locale"
type Translate = Awaited<ReturnType<typeof getT>>["t"]
import { deleteContentPage, saveContentPage } from "./actions"

export const dynamic = "force-dynamic"

const LOCALES = ["en", "sv", "fa", "tr"] as const
const local = (iso: string | null) => (iso ? iso.slice(0, 16) : "")
const inp = "rounded border border-line-200 px-2 py-1 text-sm"

function PageForm({ page, t }: { page?: AdminContentPage; t: Translate }) {
  return (
    <div className="grid w-full gap-2">
      {page && <input type="hidden" name="id" value={page.id} />}
      <div className="flex flex-wrap gap-2">
        {!page && (
          <label className="grid gap-1 text-xs">{t("bo.content.kind")}
            <select name="kind" className={inp}><option value="occasion">{t("bo.content.kind.occasion")}</option><option value="page">{t("bo.content.kind.page")}</option></select>
          </label>
        )}
        <label className="grid gap-1 text-xs">{t("bo.content.slug")}<input name="slug" required defaultValue={page?.slug} className={inp} dir="ltr" /></label>
        <label className="grid gap-1 text-xs">{t("bo.content.emoji")}<input name="heroEmoji" defaultValue={page?.heroEmoji ?? ""} className={`${inp} w-16`} /></label>
        <label className="grid gap-1 text-xs">{t("bo.content.status")}
          <select name="status" defaultValue={page?.status ?? "draft"} className={inp}><option value="draft">{t("bo.content.draft")}</option><option value="published">{t("bo.content.published")}</option></select>
        </label>
      </div>
      {(["title", "summary", "body"] as const).map((f) => (
        <fieldset key={f} className="grid gap-1 text-xs">
          <legend>{t(`bo.content.${f === "title" ? "titles" : f === "summary" ? "summaries" : "bodies"}`)}</legend>
          {LOCALES.map((l) =>
            f === "body" ? (
              <textarea key={l} name={`${f}_${l}`} placeholder={l} rows={3} defaultValue={page?.[f][l] ?? ""} className={inp} dir={l === "fa" ? "rtl" : "ltr"} />
            ) : (
              <input key={l} name={`${f}_${l}`} placeholder={l} required={f === "title" && l === "en"} defaultValue={page?.[f][l] ?? ""} className={inp} dir={l === "fa" ? "rtl" : "ltr"} />
            ),
          )}
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        <label className="grid gap-1 text-xs">{t("bo.content.publishAt")}<input type="datetime-local" name="publishAt" defaultValue={local(page?.publishAt ?? null)} className={inp} /></label>
        <label className="grid gap-1 text-xs">{t("bo.content.unpublishAt")}<input type="datetime-local" name="unpublishAt" defaultValue={local(page?.unpublishAt ?? null)} className={inp} /></label>
        <label className="grid gap-1 text-xs">{t("bo.content.deadlineAt")}<input type="datetime-local" name="deadlineAt" defaultValue={local(page?.deadlineAt ?? null)} className={inp} /></label>
      </div>
      <label className="grid gap-1 text-xs">{t("bo.content.countries")}<input name="countries" defaultValue={page?.countryCodes.join(", ")} className={inp} dir="ltr" /></label>
      <label className="grid gap-1 text-xs">{t("bo.content.products")}<input name="products" defaultValue={page?.productIds.join(", ")} className={inp} dir="ltr" /></label>
    </div>
  )
}

export default async function Page() {
  const staff = await requireScope("content:read")
  const write = can(staff, "content:write")
  const { t } = await getT()
  const { pages } = await apiFetch<{ pages: AdminContentPage[] }>("/v1/admin/content-pages")
  const state = (p: AdminContentPage) =>
    p.live ? t("bo.content.live") : p.status === "draft" ? t("bo.content.draft") : p.publishAt && new Date(p.publishAt) > new Date() ? t("bo.content.scheduled") : t("bo.content.ended")
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.content.title")}</h1>
      {!write && <p className="text-sm text-ink-600">{t("bo.readonly.note")}</p>}
      {write && (
        <Card>
          <CardContent className="py-3">
            <h2 className="mb-2 text-sm font-medium">{t("bo.content.new")}</h2>
            <ActionForm action={saveContentPage} submit={t("bo.content.create")}><PageForm t={t} /></ActionForm>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardContent className="overflow-x-auto py-2">
          {pages.length === 0 ? <p className="py-4 text-sm text-ink-600">{t("bo.content.empty")}</p> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("bo.content.slug")}</TableHead>
                  <TableHead>{t("bo.content.kind")}</TableHead>
                  <TableHead>{t("bo.content.status")}</TableHead>
                  {write && <TableHead>{t("bo.content.edit")}</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {pages.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium" dir="ltr">{p.heroEmoji} {p.slug}</TableCell>
                    <TableCell>{t(p.kind === "occasion" ? "bo.content.kind.occasion" : "bo.content.kind.page")}</TableCell>
                    <TableCell>{state(p)}</TableCell>
                    {write && (
                      <TableCell className="min-w-72 space-y-2">
                        <details>
                          <summary className="cursor-pointer text-sm">{t("bo.content.edit")}</summary>
                          <ActionForm action={saveContentPage} submit={t("bo.settings.save")} variant="outline"><PageForm page={p} t={t} /></ActionForm>
                        </details>
                        <ActionForm action={deleteContentPage} submit={t("bo.content.delete")} variant="destructive" confirm={t("bo.content.deleteConfirm")}>
                          <input type="hidden" name="id" value={p.id} />
                        </ActionForm>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
