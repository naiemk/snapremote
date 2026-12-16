import { useState } from "react"
import { Mail, MessageCircle, MessagesSquare } from "lucide-react"
import { toast } from "sonner"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useApp } from "@/lib/store"
import { Field, H1, Page } from "./_b/parts"

const faqs = [
  ["How does delivery work?", "تحویل چگونه انجام می‌شود؟", "You order and pay in USD. Our local team buys the items from nearby shops in Iran and delivers them to your family, with a receipt photo and a photo at the door.", "شما به دلار سفارش و پرداخت می‌کنید. تیم محلی ما اقلام را از فروشگاه‌های نزدیک می‌خرد و با عکس رسید و عکس تحویل به خانواده می‌رساند."],
  ["Why are some prices estimates?", "چرا بعضی قیمت‌ها برآوردی است؟", "Fruit, vegetables and meat are weighed at the shop. If the final weight costs less or more, the difference is settled to your wallet after delivery.", "میوه، سبزی و گوشت در فروشگاه وزن می‌شوند. اختلاف قیمت پس از تحویل به کیف پول شما تسویه می‌شود."],
  ["How is my payment handled?", "پرداخت چگونه انجام می‌شود؟", "You pay by card (or crypto as a fallback) in your own currency. We are a grocery delivery service for families; payments follow the rules of the country where you live.", "پرداخت با کارت (یا رمزارز) به ارز شما انجام می‌شود. ما یک سرویس تحویل خواربار برای خانواده‌ها هستیم."],
  ["What if something is missing or damaged?", "اگر قلمی نباشد یا خراب باشد؟", "Report it from the order page with a photo. We refund to your wallet or original card, usually within 24 hours.", "از صفحه سفارش با عکس گزارش دهید. معمولاً ظرف ۲۴ ساعت به کیف پول یا کارت برمی‌گردد."],
  ["Can I change or cancel an order?", "آیا می‌توانم سفارش را تغییر دهم؟", "Until the items are bought (usually the evening before), yes. After that we can only cancel what hasn't been purchased.", "تا قبل از خرید اقلام (معمولاً عصر روز قبل) بله."],
]

export default function Help() {
  const { t } = useApp()
  const [sent, setSent] = useState(false)
  return (
    <Page>
      <H1 sub={t("We usually reply within 2 hours", "معمولاً ظرف ۲ ساعت پاسخ می‌دهیم")}>{t("Help & support", "راهنما و پشتیبانی")}</H1>
      <div className="grid grid-cols-3 gap-2">
        {[[MessagesSquare, "Chat", "گفتگو"], [MessageCircle, "WhatsApp", "واتس‌اپ"], [Mail, "Email", "ایمیل"]].map(([I, en, fa]) => {
          const Icon = I as typeof Mail
          return <Card key={en as string} role="button" onClick={() => toast(t(`Opening ${en}…`, `باز کردن ${fa}…`))} className="cursor-pointer items-center gap-1 p-3 text-center text-sm"><Icon className="size-5 text-brand-600" />{t(en as string, fa as string)}</Card>
        })}
      </div>
      <Card className="p-2 px-4">
        <Accordion type="single" collapsible>
          {faqs.map(([qe, qf, ae, af], i) => (
            <AccordionItem key={i} value={String(i)}><AccordionTrigger>{t(qe, qf)}</AccordionTrigger><AccordionContent className="text-ink-600">{t(ae, af)}</AccordionContent></AccordionItem>
          ))}
        </Accordion>
      </Card>
      <Card className="gap-3 p-4">
        <div className="font-semibold">{t("Open a ticket", "ثبت درخواست")}</div>
        {sent ? <p className="text-sm text-brand-700">{t("Ticket #4821 opened. We'll email you soon.", "درخواست ۴۸۲۱ ثبت شد. به‌زودی ایمیل می‌کنیم.")}</p> : <>
          <Field label={t("Topic", "موضوع")}><Select defaultValue="order"><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="order">{t("An order", "سفارش")}</SelectItem><SelectItem value="pay">{t("Payment or refund", "پرداخت یا بازپرداخت")}</SelectItem><SelectItem value="sub">{t("Subscription", "اشتراک")}</SelectItem></SelectContent></Select></Field>
          <Field label={t("Order number (optional)", "شماره سفارش (اختیاری)")}><Input placeholder="SR-10474" /></Field>
          <Field label={t("Message", "پیام")}><Textarea rows={4} /></Field>
          <Button onClick={() => { setSent(true); toast.success(t("Ticket sent", "ارسال شد")) }}>{t("Send", "ارسال")}</Button>
        </>}
      </Card>
    </Page>
  )
}
