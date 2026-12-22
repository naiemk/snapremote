import { z } from "zod";

export const LOCALES = ["en", "sv", "fa", "tr"] as const;
export type EmailLocale = (typeof LOCALES)[number];
export const isRtl = (l: EmailLocale): boolean => l === "fa";

const url = z.string().url();

/** Data each template needs. The enqueue call validates against these, so a bad payload fails in the caller's transaction. */
export const EMAIL_DATA = {
  order_confirmed: z.object({ name: z.string(), orderRef: z.string(), total: z.string(), orderUrl: url }),
  /** Guest checkout: the receipt carries the public tracking link and an invitation to create an account. */
  order_confirmed_guest: z.object({ name: z.string(), orderRef: z.string(), total: z.string(), trackingUrl: url, signInUrl: url, claimUrl: url }),
  payment_failed: z.object({ name: z.string(), orderRef: z.string(), total: z.string(), retryUrl: url }),
  delivery_scheduled: z.object({ name: z.string(), orderRef: z.string(), recipientName: z.string(), deliveryDate: z.string(), orderUrl: url }),
  out_for_delivery: z.object({ name: z.string(), orderRef: z.string(), recipientName: z.string(), orderUrl: url }),
  delivered: z.object({ name: z.string(), orderRef: z.string(), recipientName: z.string(), podPhotoUrl: url, orderUrl: url }),
  refund_issued: z.object({ name: z.string(), orderRef: z.string(), amount: z.string(), orderUrl: url }),
  subscription_policies_required: z.object({ name: z.string(), acceptUrl: url }),
  recipient_confirm_address: z.object({ recipientName: z.string(), senderName: z.string(), confirmUrl: url }),
} as const;

export type EmailTemplate = keyof typeof EMAIL_DATA;
export const EMAIL_TEMPLATES = Object.keys(EMAIL_DATA) as EmailTemplate[];
export type EmailData<T extends EmailTemplate> = z.infer<(typeof EMAIL_DATA)[T]>;
export const isEmailTemplate = (s: string): s is EmailTemplate => s in EMAIL_DATA;

interface Copy {
  subject: string;
  heading: string;
  /** Paragraphs; {placeholders} are filled from the data and HTML-escaped. */
  body: string[];
  /** Call to action: button label and the data key that holds its URL. */
  cta?: { label: string; urlKey: string };
}

const BRAND = "SnapRemote";

export const COPY: { [T in EmailTemplate]: Record<EmailLocale, Copy> } = {
  order_confirmed: {
    en: { subject: "Order {orderRef} confirmed", heading: "Thank you, {name}", body: ["We received your payment of {total} for order {orderRef}.", "We will email you when the delivery is scheduled."], cta: { label: "View your order", urlKey: "orderUrl" } },
    sv: { subject: "Order {orderRef} bekräftad", heading: "Tack, {name}", body: ["Vi har tagit emot din betalning på {total} för order {orderRef}.", "Du får ett mejl när leveransen är bokad."], cta: { label: "Visa din order", urlKey: "orderUrl" } },
    fa: { subject: "سفارش {orderRef} تأیید شد", heading: "{name} عزیز، سپاس", body: ["پرداخت شما به مبلغ {total} برای سفارش {orderRef} دریافت شد.", "پس از زمان‌بندی تحویل برایتان ایمیل می‌فرستیم."], cta: { label: "مشاهده سفارش", urlKey: "orderUrl" } },
    tr: { subject: "{orderRef} siparişi onaylandı", heading: "Teşekkürler {name}", body: ["{orderRef} siparişi için {total} tutarındaki ödemenizi aldık.", "Teslimat planlandığında size e-posta göndereceğiz."], cta: { label: "Siparişi görüntüle", urlKey: "orderUrl" } },
  },
  order_confirmed_guest: {
    en: { subject: "Order {orderRef} confirmed", heading: "Thank you, {name}", body: ["We received your payment of {total} for order {orderRef}.", "Track your delivery with the button below. We will email you when the delivery is scheduled.", "Create an account to see all your orders: {signInUrl}", "Already have an account on another device? Sign in and add this order to it: {claimUrl}"], cta: { label: "Track your order", urlKey: "trackingUrl" } },
    sv: { subject: "Order {orderRef} bekräftad", heading: "Tack, {name}", body: ["Vi har tagit emot din betalning på {total} för order {orderRef}.", "Följ din leverans med knappen nedan. Du får ett mejl när leveransen är bokad.", "Skapa ett konto för att se alla dina beställningar: {signInUrl}", "Har du redan ett konto på en annan enhet? Logga in och lägg till ordern: {claimUrl}"], cta: { label: "Följ din order", urlKey: "trackingUrl" } },
    fa: { subject: "سفارش {orderRef} تأیید شد", heading: "{name} عزیز، سپاس", body: ["پرداخت شما به مبلغ {total} برای سفارش {orderRef} دریافت شد.", "با دکمه زیر تحویل سفارش را پیگیری کنید. پس از زمان‌بندی تحویل برایتان ایمیل می‌فرستیم.", "برای دیدن همه سفارش‌هایتان حساب کاربری بسازید: {signInUrl}", "در دستگاه دیگری حساب دارید؟ وارد شوید و این سفارش را به آن اضافه کنید: {claimUrl}"], cta: { label: "پیگیری سفارش", urlKey: "trackingUrl" } },
    tr: { subject: "{orderRef} siparişi onaylandı", heading: "Teşekkürler {name}", body: ["{orderRef} siparişi için {total} tutarındaki ödemenizi aldık.", "Teslimatı aşağıdaki düğmeyle takip edin. Teslimat planlandığında size e-posta göndereceğiz.", "Tüm siparişlerinizi görmek için hesap oluşturun: {signInUrl}", "Başka bir cihazda hesabınız var mı? Giriş yapıp bu siparişi ekleyin: {claimUrl}"], cta: { label: "Siparişi takip et", urlKey: "trackingUrl" } },
  },
  payment_failed: {
    en: { subject: "Payment failed for order {orderRef}", heading: "Your payment did not go through", body: ["Hi {name}, we could not take the payment of {total} for order {orderRef}.", "No money was taken. You can try again with the same or another payment method."], cta: { label: "Try again", urlKey: "retryUrl" } },
    sv: { subject: "Betalningen för order {orderRef} misslyckades", heading: "Din betalning gick inte igenom", body: ["Hej {name}, vi kunde inte dra betalningen på {total} för order {orderRef}.", "Inga pengar har dragits. Du kan försöka igen med samma eller en annan betalmetod."], cta: { label: "Försök igen", urlKey: "retryUrl" } },
    fa: { subject: "پرداخت سفارش {orderRef} ناموفق بود", heading: "پرداخت شما انجام نشد", body: ["{name} عزیز، پرداخت {total} برای سفارش {orderRef} انجام نشد.", "مبلغی از شما کسر نشده است. می‌توانید دوباره با همان روش یا روشی دیگر پرداخت کنید."], cta: { label: "تلاش دوباره", urlKey: "retryUrl" } },
    tr: { subject: "{orderRef} siparişi için ödeme başarısız", heading: "Ödemeniz tamamlanamadı", body: ["Merhaba {name}, {orderRef} siparişi için {total} tutarındaki ödeme alınamadı.", "Hesabınızdan para çekilmedi. Aynı veya başka bir yöntemle tekrar deneyebilirsiniz."], cta: { label: "Tekrar dene", urlKey: "retryUrl" } },
  },
  delivery_scheduled: {
    en: { subject: "Delivery scheduled for {deliveryDate}", heading: "Delivery scheduled", body: ["Hi {name}, the delivery to {recipientName} for order {orderRef} is scheduled for {deliveryDate}."], cta: { label: "View your order", urlKey: "orderUrl" } },
    sv: { subject: "Leverans bokad till {deliveryDate}", heading: "Leverans bokad", body: ["Hej {name}, leveransen till {recipientName} för order {orderRef} är bokad till {deliveryDate}."], cta: { label: "Visa din order", urlKey: "orderUrl" } },
    fa: { subject: "تحویل برای {deliveryDate} زمان‌بندی شد", heading: "تحویل زمان‌بندی شد", body: ["{name} عزیز، تحویل سفارش {orderRef} به {recipientName} برای {deliveryDate} زمان‌بندی شد."], cta: { label: "مشاهده سفارش", urlKey: "orderUrl" } },
    tr: { subject: "Teslimat {deliveryDate} için planlandı", heading: "Teslimat planlandı", body: ["Merhaba {name}, {orderRef} siparişinin {recipientName} adresine teslimatı {deliveryDate} tarihine planlandı."], cta: { label: "Siparişi görüntüle", urlKey: "orderUrl" } },
  },
  out_for_delivery: {
    en: { subject: "Your order {orderRef} is out for delivery", heading: "Out for delivery", body: ["Hi {name}, the delivery to {recipientName} for order {orderRef} is on its way today."], cta: { label: "View your order", urlKey: "orderUrl" } },
    sv: { subject: "Din order {orderRef} är ute för leverans", heading: "Ute för leverans", body: ["Hej {name}, leveransen till {recipientName} för order {orderRef} är på väg i dag."], cta: { label: "Visa din order", urlKey: "orderUrl" } },
    fa: { subject: "سفارش {orderRef} در مسیر تحویل است", heading: "در مسیر تحویل", body: ["{name} عزیز، سفارش {orderRef} امروز برای تحویل به {recipientName} در راه است."], cta: { label: "مشاهده سفارش", urlKey: "orderUrl" } },
    tr: { subject: "{orderRef} siparişiniz dağıtımda", heading: "Dağıtımda", body: ["Merhaba {name}, {orderRef} siparişi bugün {recipientName} adresine teslim edilmek üzere yolda."], cta: { label: "Siparişi görüntüle", urlKey: "orderUrl" } },
  },
  delivered: {
    en: { subject: "Order {orderRef} was delivered", heading: "Delivered", body: ["Hi {name}, the delivery to {recipientName} for order {orderRef} is complete.", "Photo proof of delivery: {podPhotoUrl}"], cta: { label: "View delivery photo", urlKey: "podPhotoUrl" } },
    sv: { subject: "Order {orderRef} har levererats", heading: "Levererad", body: ["Hej {name}, leveransen till {recipientName} för order {orderRef} är klar.", "Leveransbevis (foto): {podPhotoUrl}"], cta: { label: "Visa leveransfoto", urlKey: "podPhotoUrl" } },
    fa: { subject: "سفارش {orderRef} تحویل داده شد", heading: "تحویل داده شد", body: ["{name} عزیز، تحویل سفارش {orderRef} به {recipientName} انجام شد.", "عکس تحویل: {podPhotoUrl}"], cta: { label: "مشاهده عکس تحویل", urlKey: "podPhotoUrl" } },
    tr: { subject: "{orderRef} siparişi teslim edildi", heading: "Teslim edildi", body: ["Merhaba {name}, {orderRef} siparişinin {recipientName} adresine teslimatı tamamlandı.", "Teslimat fotoğrafı: {podPhotoUrl}"], cta: { label: "Teslimat fotoğrafını gör", urlKey: "podPhotoUrl" } },
  },
  refund_issued: {
    en: { subject: "Refund of {amount} for order {orderRef}", heading: "Refund issued", body: ["Hi {name}, we refunded {amount} for order {orderRef} to your original payment method.", "It can take a few days to show on your statement."], cta: { label: "View your order", urlKey: "orderUrl" } },
    sv: { subject: "Återbetalning på {amount} för order {orderRef}", heading: "Återbetalning gjord", body: ["Hej {name}, vi har återbetalat {amount} för order {orderRef} till din ursprungliga betalmetod.", "Det kan ta några dagar innan den syns på ditt kontoutdrag."], cta: { label: "Visa din order", urlKey: "orderUrl" } },
    fa: { subject: "بازپرداخت {amount} برای سفارش {orderRef}", heading: "بازپرداخت انجام شد", body: ["{name} عزیز، مبلغ {amount} برای سفارش {orderRef} به روش پرداخت اولیه شما بازگردانده شد.", "ممکن است چند روز طول بکشد تا در صورتحساب شما دیده شود."], cta: { label: "مشاهده سفارش", urlKey: "orderUrl" } },
    tr: { subject: "{orderRef} siparişi için {amount} iade", heading: "İade yapıldı", body: ["Merhaba {name}, {orderRef} siparişi için {amount} tutarı ilk ödeme yönteminize iade edildi.", "Ekstrenizde görünmesi birkaç gün sürebilir."], cta: { label: "Siparişi görüntüle", urlKey: "orderUrl" } },
  },
  subscription_policies_required: {
    en: { subject: "Your subscription is paused: please review our updated policies", heading: "Action needed, {name}", body: ["We updated our terms and policies, and we need you to accept them before we can place your next subscription delivery.", "Your subscription is paused. Accept the policies and resume it to continue."], cta: { label: "Review and accept", urlKey: "acceptUrl" } },
    sv: { subject: "Din prenumeration är pausad: granska våra uppdaterade villkor", heading: "Åtgärd krävs, {name}", body: ["Vi har uppdaterat våra villkor och policyer och du behöver godkänna dem innan vi kan lägga nästa leverans i din prenumeration.", "Din prenumeration är pausad. Godkänn villkoren och återuppta den för att fortsätta."], cta: { label: "Granska och godkänn", urlKey: "acceptUrl" } },
    fa: { subject: "اشتراک شما متوقف شد: لطفاً سیاست‌های به‌روز شده را مرور کنید", heading: "{name} عزیز، اقدام لازم است", body: ["شرایط و سیاست‌های ما به‌روز شده و پیش از ثبت تحویل بعدی اشتراک باید آن‌ها را بپذیرید.", "اشتراک شما متوقف شده است. پس از پذیرش، آن را از سر بگیرید."], cta: { label: "مرور و پذیرش", urlKey: "acceptUrl" } },
    tr: { subject: "Aboneliğiniz duraklatıldı: güncellenen politikaları inceleyin", heading: "İşlem gerekli, {name}", body: ["Şartlarımızı ve politikalarımızı güncelledik; bir sonraki abonelik teslimatını verebilmemiz için bunları kabul etmeniz gerekiyor.", "Aboneliğiniz duraklatıldı. Politikaları kabul edip yeniden başlatın."], cta: { label: "İncele ve kabul et", urlKey: "acceptUrl" } },
  },
  recipient_confirm_address: {
    en: { subject: "{senderName} is sending you a delivery: confirm your address", heading: "Hello {recipientName}", body: ["{senderName} ordered a delivery for you.", "Please confirm or correct your delivery address so it arrives smoothly."], cta: { label: "Confirm address", urlKey: "confirmUrl" } },
    sv: { subject: "{senderName} skickar en leverans till dig: bekräfta din adress", heading: "Hej {recipientName}", body: ["{senderName} har beställt en leverans till dig.", "Bekräfta eller rätta din leveransadress så att den når fram."], cta: { label: "Bekräfta adress", urlKey: "confirmUrl" } },
    fa: { subject: "{senderName} برای شما سفارش فرستاده است: آدرس خود را تأیید کنید", heading: "{recipientName} عزیز، سلام", body: ["{senderName} یک سفارش برای تحویل به شما ثبت کرده است.", "لطفاً آدرس تحویل را تأیید یا اصلاح کنید تا سفارش بدون مشکل برسد."], cta: { label: "تأیید آدرس", urlKey: "confirmUrl" } },
    tr: { subject: "{senderName} size bir teslimat gönderiyor: adresinizi onaylayın", heading: "Merhaba {recipientName}", body: ["{senderName} sizin için bir teslimat sipariş etti.", "Sorunsuz ulaşması için lütfen teslimat adresinizi onaylayın veya düzeltin."], cta: { label: "Adresi onayla", urlKey: "confirmUrl" } },
  },
};

export { BRAND };
