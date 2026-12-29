import { normalizeDigits } from "@snapremote/i18n"

/** Rules-based FAQ matcher. No network, no LLM. Persian and English keywords. */
export type Intent = "how" | "delivery" | "pay" | "refund" | "fresh" | "notfound" | "human" | "hello" | "thanks"

export function norm(s: string): string {
  return normalizeDigits(s.toLowerCase())
    .replace(/[يى]/g, "ی") // Arabic ye -> Persian ye
    .replace(/ك/g, "ک") // Arabic kaf -> Persian kaf
    .replace(/ة/g, "ه")
    .replace(/[ً-ٰٟ]/g, "") // diacritics
    .replace(/\u200c|\u200d|\u0640/g, " ") // ZWNJ, ZWJ, tatweel
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
}

const RAW: Record<Intent, string[]> = {
  how: ["how it works", "how does it work", "how to order", "how do i order", "how to buy", "steps", "process", "start", "چطور", "چگونه", "نحوه", "روش سفارش", "مراحل", "سفارش بدم", "خرید کنم", "کار میکنه"],
  delivery: ["deliver", "delivery", "shipping", "ship", "how long", "when", "arrive", "area", "areas", "city", "cities", "where", "time", "تحویل", "ارسال", "زمان", "کی میرسه", "چند روز", "شهر", "شهرها", "منطقه", "مناطق", "رسیدن", "پیک"],
  pay: ["pay", "payment", "card", "paypal", "price", "cost", "currency", "fee", "total", "پرداخت", "کارت", "قیمت", "هزینه", "ارز", "یورو", "پی پال", "پیپال", "چطور بپردازم"],
  refund: ["refund", "return", "cancel", "money back", "missing", "damaged", "wrong", "بازپرداخت", "مرجوع", "مرجوعی", "لغو", "کنسل", "پس گرفتن", "پولم", "خراب", "ناقص", "برگشت"],
  fresh: ["fresh", "produce", "fruit", "vegetable", "vegetables", "quality", "perishable", "meat", "تازه", "میوه", "سبزی", "کیفیت", "فاسد", "گوشت", "لبنیات", "تره بار"],
  notfound: ["not found", "cant find", "can't find", "cannot find", "missing product", "request", "do you have", "looking for", "out of stock", "پیدا نکردم", "پیدا نمیکنم", "نیست", "درخواست", "موجود نیست", "ندارید", "دنبال", "میخوام", "محصول"],
  human: ["human", "person", "agent", "support", "contact", "talk", "whatsapp", "email", "phone", "call", "پشتیبانی", "اپراتور", "انسان", "تماس", "واتساپ", "واتس اپ", "ایمیل", "صحبت", "ارتباط"],
  hello: ["hello", "hi", "hey", "good morning", "سلام", "درود", "وقت بخیر"],
  thanks: ["thanks", "thank you", "thx", "مرسی", "ممنون", "سپاس", "دمت گرم"],
}

const KEYS: [Intent, string[]][] = (Object.keys(RAW) as Intent[]).map((i) => [i, RAW[i].map(norm)])

/** Returns the best intent or null. Multiword keys score 3, single-word prefix matches 1; keys of 2 chars or fewer match whole tokens only. */
export function matchIntent(input: string): Intent | null {
  const text = norm(input)
  if (!text) return null
  const tokens = text.split(" ")
  const padded = ` ${text} `
  let best: Intent | null = null
  let bestScore = 0
  for (const [intent, keys] of KEYS) {
    let score = 0
    for (const k of keys) {
      if (k.includes(" ")) {
        if (padded.includes(` ${k}`)) score += 3
      } else if (k.length <= 2) {
        if (tokens.includes(k)) score += 1
      } else if (tokens.some((t) => t.startsWith(k))) score += 1
    }
    if (score > bestScore) {
      bestScore = score
      best = intent
    }
  }
  return best
}
