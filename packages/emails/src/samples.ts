import type { EmailData, EmailLocale, EmailTemplate } from "./templates.js";

const NAMES: Record<EmailLocale, { buyer: string; recipient: string; date: string; total: string }> = {
  en: { buyer: "Alex Morgan", recipient: "Jamie Carter", date: "Friday, March 6", total: "$48.00" },
  sv: { buyer: "Erik Lindqvist", recipient: "Anna Svensson", date: "fredag 6 mars", total: "480 kr" },
  fa: { buyer: "سارا احمدی", recipient: "مریم رضایی", date: "جمعه ۱۵ اسفند", total: "۲٬۴۰۰٬۰۰۰ ریال" },
  tr: { buyer: "Elif Yılmaz", recipient: "Ayşe Demir", date: "6 Mart Cuma", total: "₺850,00" },
};

/** Sample data per template and locale, for ops preview and snapshot tests. */
export function sampleData<T extends EmailTemplate>(template: T, locale: EmailLocale): EmailData<T> {
  const n = NAMES[locale];
  const orderRef = "SR-1042";
  const orderUrl = "https://shop.example.com/orders/SR-1042";
  const all: { [K in EmailTemplate]: EmailData<K> } = {
    order_confirmed: { name: n.buyer, orderRef, total: n.total, orderUrl },
    order_confirmed_guest: { name: n.buyer, orderRef, total: n.total, trackingUrl: "https://shop.example.com/t/abc123", signInUrl: "https://shop.example.com/account", claimUrl: "https://shop.example.com/claim/abc123" },
    payment_failed: { name: n.buyer, orderRef, total: n.total, retryUrl: "https://shop.example.com/orders/SR-1042/pay" },
    delivery_scheduled: { name: n.buyer, orderRef, recipientName: n.recipient, deliveryDate: n.date, orderUrl },
    out_for_delivery: { name: n.buyer, orderRef, recipientName: n.recipient, orderUrl },
    delivered: { name: n.buyer, orderRef, recipientName: n.recipient, podPhotoUrl: "https://shop.example.com/pod/SR-1042.jpg", orderUrl },
    refund_issued: { name: n.buyer, orderRef, amount: n.total, orderUrl },
    subscription_policies_required: { name: n.buyer, acceptUrl: "https://shop.example.com/account/subscriptions" },
    recipient_confirm_address: { recipientName: n.recipient, senderName: n.buyer, confirmUrl: "https://shop.example.com/confirm/abc123" },
  };
  return all[template] as EmailData<T>;
}
