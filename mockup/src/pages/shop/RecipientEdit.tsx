import { useState } from "react"
import { useNavigate, useParams } from "react-router-dom"
import { toast } from "sonner"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { MapPlaceholder } from "@/components/commerce"
import { recipients } from "@/data/mock"
import { useApp } from "@/lib/store"
import { Back, Field, H1, Page } from "./_b/parts"

const districts: Record<string, string[]> = {
  Tehran: ["Saadat Abad", "Pasdaran", "Vanak", "Narmak", "Tajrish", "Shahrak Gharb"],
  Karaj: ["Gohardasht", "Mehrshahr", "Azimieh"],
}
const provinces = ["Tehran", "Alborz", "Isfahan", "Fars", "Khorasan Razavi", "East Azerbaijan"]
const provToCity: Record<string, string> = { Tehran: "Tehran", Alborz: "Karaj" }

export default function RecipientEdit() {
  const { id } = useParams()
  const { t } = useApp()
  const nav = useNavigate()
  const r = recipients.find((x) => x.id === id)
  const isNew = !r
  const [prov, setProv] = useState(r ? (r.city === "Karaj" ? "Alborz" : "Tehran") : "Tehran")
  const city = provToCity[prov]
  const [district, setDistrict] = useState(r?.district ?? "")
  const [sms, setSms] = useState(true)
  const served = !!city

  return (
    <Page>
      <Back to="/shop/recipients" label={t("Recipients", "گیرندگان")} />
      <H1>{isNew ? t("Add recipient", "افزودن گیرنده") : t("Edit recipient", "ویرایش گیرنده")}</H1>
      <Card className="gap-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("Name (English)", "نام (انگلیسی)")}><Input defaultValue={r?.name} placeholder="Maman (Parvin)" /></Field>
          <Field label={t("Name (Farsi)", "نام (فارسی)")}><Input dir="rtl" className="font-fa" defaultValue={r?.fa} placeholder="مامان پروین" /></Field>
          <Field label={t("Relation", "نسبت")}>
            <Select defaultValue={r?.relation ?? "Mother"}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{["Mother", "Father", "Grandmother", "Sister", "Brother", "Friend", "Other"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label={t("Phone", "تلفن")}>
            <div className="flex gap-2"><span className="flex items-center rounded-md border border-line-200 bg-surface-50 px-2 text-sm text-ink-600 tabular">+98</span><Input inputMode="tel" defaultValue={r?.phone} placeholder="912 123 4567" /></div>
          </Field>
        </div>
      </Card>

      <Card className="gap-4 p-4">
        <div className="font-semibold">{t("Delivery address", "نشانی تحویل")}</div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t("Province", "استان")}>
            <Select value={prov} onValueChange={(v) => { setProv(v); setDistrict("") }}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{provinces.map((x) => <SelectItem key={x} value={x}>{x}{provToCity[x] ? "" : " · " + t("not yet served", "هنوز پوشش داده نمی‌شود")}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label={t("City", "شهر")}>
            <Select value={city ?? "—"} disabled={!served}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{city && <SelectItem value={city}>{city}</SelectItem>}<SelectItem value="—">—</SelectItem></SelectContent>
            </Select>
          </Field>
          <Field label={t("District", "محله")}>
            <Select value={district} onValueChange={setDistrict} disabled={!served}>
              <SelectTrigger className="w-full"><SelectValue placeholder={t("Choose", "انتخاب")} /></SelectTrigger>
              <SelectContent>{(districts[city ?? ""] ?? []).map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
        </div>
        {!served && <Alert><AlertDescription>{t("We don't deliver to this province yet. Tehran and Karaj only for now.", "هنوز به این استان تحویل نداریم. فعلاً تهران و کرج.")}<button className="ms-1 underline" onClick={() => toast.success(t("We'll email you when we launch there", "هنگام راه‌اندازی خبرتان می‌کنیم"))}>{t("Notify me", "خبرم کن")}</button></AlertDescription></Alert>}
        <Field label={t("Address (Farsi)", "نشانی (فارسی)")}><Textarea dir="rtl" className="font-fa" rows={3} placeholder="تهران، سعادت‌آباد، خیابان سرو، کوچه ۱۲، پلاک ۸، واحد ۳" defaultValue={r ? "سعادت‌آباد، خیابان سرو، کوچه ۱۲، پلاک ۸، واحد ۳" : ""} /></Field>
        <MapPlaceholder className="h-36" label={t("Drag pin to the door", "پین را روی در بگذارید")} />
      </Card>

      <Card className="gap-4 p-4">
        <Field label={t("Delivery notes", "توضیحات تحویل")}><Textarea rows={2} defaultValue={r?.prefs.join(", ")} placeholder={t("Gate code, call first, leave with neighbour…", "کد در، تماس قبل از رسیدن…")} /></Field>
        <Field label={t("Preferred window", "بازه ترجیحی")}>
          <Select defaultValue="morning">
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="morning">{t("Morning 9–13", "صبح ۹ تا ۱۳")}</SelectItem>
              <SelectItem value="afternoon">{t("Afternoon 13–17", "ظهر ۱۳ تا ۱۷")}</SelectItem>
              <SelectItem value="evening">{t("Evening 17–21", "عصر ۱۷ تا ۲۱")}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <div className="flex items-center justify-between gap-3">
          <div><div className="text-sm font-medium">{t("Notify recipient by SMS", "اطلاع‌رسانی پیامکی به گیرنده")}</div><div className="text-xs text-ink-400">{t("Sends the tracking link and delivery window.", "لینک پیگیری و بازه تحویل ارسال می‌شود.")}</div></div>
          <Switch checked={sms} onCheckedChange={setSms} />
        </div>
      </Card>

      <div className="flex gap-2">
        <Button className="flex-1" disabled={!served} onClick={() => { toast.success(isNew ? t("Recipient added", "گیرنده اضافه شد") : t("Recipient saved", "ذخیره شد")); nav("/shop/recipients") }}>{t("Save", "ذخیره")}</Button>
        {!isNew && <Button variant="outline" className="text-pomegranate-600" onClick={() => { toast(t("Recipient removed", "گیرنده حذف شد")); nav("/shop/recipients") }}>{t("Remove", "حذف")}</Button>}
      </div>
    </Page>
  )
}
