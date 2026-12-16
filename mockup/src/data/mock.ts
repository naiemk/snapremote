// All demo data is hard-coded. Nothing here talks to a backend.

export type Category = { id: string; name: string; fa: string; emoji: string; tint: string }
export const categories: Category[] = [
  { id: "fruit", name: "Fruit", fa: "میوه", emoji: "🍎", tint: "#FDECEC" },
  { id: "veg", name: "Vegetables & sabzi", fa: "سبزی و صیفی", emoji: "🥬", tint: "#E9F6EE" },
  { id: "meat", name: "Meat & poultry", fa: "گوشت و مرغ", emoji: "🍗", tint: "#FCEFE6" },
  { id: "dairy", name: "Dairy & eggs", fa: "لبنیات و تخم‌مرغ", emoji: "🥛", tint: "#EEF3FB" },
  { id: "bread", name: "Bread & bakery", fa: "نان", emoji: "🫓", tint: "#FFF6E5" },
  { id: "rice", name: "Rice & grains", fa: "برنج و حبوبات", emoji: "🍚", tint: "#F5F3EC" },
  { id: "pantry", name: "Pantry & oil", fa: "خواربار", emoji: "🫙", tint: "#F3EFE9" },
  { id: "tea", name: "Tea & coffee", fa: "چای و قهوه", emoji: "🍵", tint: "#EAF4EA" },
  { id: "nuts", name: "Nuts & dried fruit", fa: "آجیل و خشکبار", emoji: "🥜", tint: "#FBF0E1" },
  { id: "sweets", name: "Sweets & pastries", fa: "شیرینی", emoji: "🍰", tint: "#FCEAF1" },
  { id: "household", name: "Household", fa: "شوینده و بهداشتی", emoji: "🧴", tint: "#EDF1F5" },
  { id: "baby", name: "Baby & elderly care", fa: "کودک و سالمند", emoji: "🍼", tint: "#F0EEFB" },
]

export type Product = {
  id: string
  name: string
  fa: string
  cat: string
  emoji: string
  unit: string
  price: number // USD
  was?: number
  weighed?: boolean // variable weight, estimated
  badge?: string
  available?: "in" | "limited" | "out"
  rating?: number
}
export const products: Product[] = [
  { id: "p1", name: "Pomegranates (Saveh)", fa: "انار ساوه", cat: "fruit", emoji: "🍎", unit: "~1 kg", price: 3.4, weighed: true, badge: "Yalda pick", rating: 4.8 },
  { id: "p2", name: "Persian cucumbers", fa: "خیار", cat: "veg", emoji: "🥒", unit: "~1 kg", price: 1.2, weighed: true, rating: 4.7 },
  { id: "p3", name: "Tomatoes", fa: "گوجه‌فرنگی", cat: "veg", emoji: "🍅", unit: "~1 kg", price: 1.1, weighed: true, rating: 4.5 },
  { id: "p4", name: "Sabzi khordan bundle", fa: "سبزی خوردن", cat: "veg", emoji: "🌿", unit: "1 bundle", price: 1.5, rating: 4.9 },
  { id: "p5", name: "Ghormeh sabzi mix (chopped)", fa: "سبزی قورمه خرد شده", cat: "veg", emoji: "🥬", unit: "500 g", price: 2.2, rating: 4.6 },
  { id: "p6", name: "Whole chicken", fa: "مرغ کامل", cat: "meat", emoji: "🍗", unit: "~1.8 kg", price: 6.9, weighed: true, rating: 4.4 },
  { id: "p7", name: "Lamb shoulder", fa: "سردست گوسفندی", cat: "meat", emoji: "🍖", unit: "~1 kg", price: 14.5, weighed: true, available: "limited", rating: 4.6 },
  { id: "p8", name: "Minced beef", fa: "گوشت چرخ‌کرده", cat: "meat", emoji: "🥩", unit: "1 kg", price: 11.2, rating: 4.3 },
  { id: "p9", name: "Milk 1.5%", fa: "شیر کم‌چرب", cat: "dairy", emoji: "🥛", unit: "1 L", price: 0.9, rating: 4.5 },
  { id: "p10", name: "Doogh", fa: "دوغ", cat: "dairy", emoji: "🥛", unit: "1.5 L", price: 1.1, rating: 4.2 },
  { id: "p11", name: "Lighvan cheese", fa: "پنیر لیقوان", cat: "dairy", emoji: "🧀", unit: "400 g", price: 3.8, rating: 4.8 },
  { id: "p12", name: "Eggs (tray of 30)", fa: "تخم‌مرغ شانه‌ای", cat: "dairy", emoji: "🥚", unit: "30 pcs", price: 4.6, was: 5.2, rating: 4.6 },
  { id: "p13", name: "Barbari bread", fa: "نان بربری", cat: "bread", emoji: "🥖", unit: "2 pcs", price: 0.6, rating: 4.7 },
  { id: "p14", name: "Lavash bread", fa: "نان لواش", cat: "bread", emoji: "🫓", unit: "10 pcs", price: 0.5, rating: 4.4 },
  { id: "p15", name: "Tarom rice (Hashemi)", fa: "برنج طارم هاشمی", cat: "rice", emoji: "🍚", unit: "5 kg", price: 21.0, was: 23.5, badge: "Save 10%", rating: 4.9 },
  { id: "p16", name: "Red lentils", fa: "عدس", cat: "rice", emoji: "🫘", unit: "900 g", price: 1.9, rating: 4.3 },
  { id: "p17", name: "Sunflower oil", fa: "روغن آفتابگردان", cat: "pantry", emoji: "🫙", unit: "1.8 L", price: 4.2, available: "limited", rating: 4.2 },
  { id: "p18", name: "Saffron (Sargol)", fa: "زعفران سرگل", cat: "pantry", emoji: "🌼", unit: "4.6 g", price: 9.5, badge: "Gift favourite", rating: 4.9 },
  { id: "p19", name: "Ahmad tea (loose)", fa: "چای احمد", cat: "tea", emoji: "🍵", unit: "500 g", price: 6.2, rating: 4.7 },
  { id: "p20", name: "Pistachios (Akbari)", fa: "پسته اکبری", cat: "nuts", emoji: "🥜", unit: "500 g", price: 12.9, rating: 4.9 },
  { id: "p21", name: "Dates (Mazafati)", fa: "خرمای مضافتی", cat: "nuts", emoji: "🌰", unit: "1 kg", price: 3.9, rating: 4.6 },
  { id: "p22", name: "Gaz (Isfahan)", fa: "گز اصفهان", cat: "sweets", emoji: "🍬", unit: "450 g", price: 7.5, rating: 4.8 },
  { id: "p23", name: "Dish soap", fa: "مایع ظرفشویی", cat: "household", emoji: "🧴", unit: "1 L", price: 1.4, rating: 4.1 },
  { id: "p24", name: "Adult diapers (M)", fa: "پوشک بزرگسال", cat: "baby", emoji: "🧻", unit: "10 pcs", price: 8.9, available: "out", rating: 4.5 },
  { id: "p25", name: "Oranges (Thomson)", fa: "پرتقال تامسون", cat: "fruit", emoji: "🍊", unit: "~1 kg", price: 1.6, weighed: true, rating: 4.6 },
  { id: "p26", name: "Bananas", fa: "موز", cat: "fruit", emoji: "🍌", unit: "~1 kg", price: 2.4, weighed: true, rating: 4.3 },
  { id: "p27", name: "Watermelon", fa: "هندوانه", cat: "fruit", emoji: "🍉", unit: "~5 kg", price: 3.2, weighed: true, rating: 4.4 },
  { id: "p28", name: "Yogurt (Kalleh)", fa: "ماست کاله", cat: "dairy", emoji: "🥣", unit: "1.5 kg", price: 2.1, rating: 4.5 },
]
export const productById = (id: string) => products.find((p) => p.id === id) ?? products[0]

export type Recipient = {
  id: string
  name: string
  fa: string
  relation: string
  phone: string
  city: string
  district: string
  address: string
  avatar: string
  prefs: string[]
}
export const recipients: Recipient[] = [
  { id: "r1", name: "Maman (Parvin)", fa: "مامان پروین", relation: "Mother", phone: "0912 ••• 4471", city: "Tehran", district: "Saadat Abad", address: "Saadat Abad, Sarv St., Alley 12, No. 8, Unit 3", avatar: "👵", prefs: ["Call before arrival", "Mornings"] },
  { id: "r2", name: "Baba (Hossein)", fa: "بابا حسین", relation: "Father", phone: "0912 ••• 4472", city: "Tehran", district: "Saadat Abad", address: "Same as Maman", avatar: "👴", prefs: ["Diabetic: no sugary swaps"] },
  { id: "r3", name: "Grandma Mahin", fa: "مادربزرگ مهین", relation: "Grandmother", phone: "0935 ••• 1180", city: "Karaj", district: "Gohardasht", address: "Gohardasht, 3rd Golestan, No. 41", avatar: "🧓", prefs: ["Leave with neighbour OK", "Afternoons"] },
  { id: "r4", name: "Sara (sister)", fa: "سارا", relation: "Sister", phone: "0919 ••• 9023", city: "Tehran", district: "Pasdaran", address: "Pasdaran, Golnabi, No. 7, Unit 11", avatar: "👩", prefs: [] },
]

export const buyer = {
  name: "Ali Rezaei",
  email: "ali.r@example.com",
  country: "Canada",
  wallet: 18.4,
  cards: [{ brand: "Visa", last4: "4242", exp: "08/28", default: true }, { brand: "Mastercard", last4: "5100", exp: "02/27", default: false }],
}

export type Plan = { id: string; name: string; size: string; people: string; tier: string; price: number; weekly: boolean; items: number; emoji: string; tag?: string }
export const plans: Plan[] = [
  { id: "k1", name: "Essentials · Couple", size: "S", people: "1–2 people", tier: "Essentials", price: 39, weekly: true, items: 14, emoji: "🧺" },
  { id: "k2", name: "Family · Standard", size: "M", people: "3–4 people", tier: "Standard", price: 69, weekly: true, items: 24, emoji: "🛒", tag: "Most popular" },
  { id: "k3", name: "Family · Premium", size: "M", people: "3–4 people", tier: "Premium", price: 99, weekly: true, items: 28, emoji: "🎁" },
  { id: "k4", name: "Big family · Standard", size: "L", people: "5–7 people", tier: "Standard", price: 109, weekly: true, items: 34, emoji: "📦" },
  { id: "k5", name: "Monthly pantry", size: "M", people: "3–4 people", tier: "Standard", price: 149, weekly: false, items: 30, emoji: "🫙" },
  { id: "k6", name: "Yalda night box", size: "M", people: "Gift", tier: "Occasion", price: 59, weekly: false, items: 12, emoji: "🍉", tag: "Yalda · 21 Dec" },
]

export type OrderStatus = "paid" | "arranging" | "placed" | "out_for_delivery" | "delivered" | "issue" | "cancelled"
export const statusLabel: Record<OrderStatus, string> = {
  paid: "Paid",
  arranging: "Being arranged",
  placed: "Placed with vendor",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  issue: "Issue",
  cancelled: "Cancelled",
}

export type Order = {
  id: string
  date: string
  buyer: string
  country: string
  recipient: string
  city: string
  deliveryDay: string
  window: string
  status: OrderStatus
  total: number
  items: number
  rail: "card" | "crypto" | "wallet"
  vendor?: string
  fulfiller?: string
  slaMins?: number
  gift?: string
}
export const orders: Order[] = [
  { id: "SR-10482", date: "16 Dec", buyer: "Ali Rezaei", country: "🇨🇦", recipient: "Maman (Parvin)", city: "Tehran · Saadat Abad", deliveryDay: "Wed 17 Dec", window: "Morning", status: "arranging", total: 74.2, items: 18, rail: "card", fulfiller: "Reza M.", slaMins: 95, gift: "Happy Yalda Maman! ❤️" },
  { id: "SR-10481", date: "16 Dec", buyer: "Neda K.", country: "🇩🇪", recipient: "Baba Jafar", city: "Tehran · Tajrish", deliveryDay: "Wed 17 Dec", window: "Afternoon", status: "paid", total: 52.9, items: 11, rail: "card", slaMins: 210 },
  { id: "SR-10480", date: "16 Dec", buyer: "Kian S.", country: "🇺🇸", recipient: "Grandma Mahin", city: "Karaj · Gohardasht", deliveryDay: "Thu 18 Dec", window: "Afternoon", status: "paid", total: 69.0, items: 24, rail: "crypto", slaMins: 260 },
  { id: "SR-10479", date: "15 Dec", buyer: "Shirin A.", country: "🇬🇧", recipient: "Mitra (mother)", city: "Tehran · Pasdaran", deliveryDay: "Tue 16 Dec", window: "Evening", status: "out_for_delivery", total: 88.5, items: 21, rail: "card", vendor: "Hyperstar Pasdaran", fulfiller: "Reza M." },
  { id: "SR-10478", date: "15 Dec", buyer: "Ali Rezaei", country: "🇨🇦", recipient: "Grandma Mahin", city: "Karaj · Gohardasht", deliveryDay: "Tue 16 Dec", window: "Afternoon", status: "placed", total: 41.3, items: 9, rail: "wallet", vendor: "Refah Gohardasht", fulfiller: "Partner: Karaj Express" },
  { id: "SR-10477", date: "15 Dec", buyer: "Darius P.", country: "🇦🇺", recipient: "Parents", city: "Tehran · Vanak", deliveryDay: "Tue 16 Dec", window: "Morning", status: "delivered", total: 109.0, items: 34, rail: "card", vendor: "Snapp-style grocery app", fulfiller: "Leila H." },
  { id: "SR-10476", date: "14 Dec", buyer: "Maryam T.", country: "🇸🇪", recipient: "Amir (brother)", city: "Tehran · Narmak", deliveryDay: "Mon 15 Dec", window: "Evening", status: "issue", total: 33.4, items: 7, rail: "card", vendor: "Local shop: Sobhan", fulfiller: "Leila H." },
  { id: "SR-10475", date: "14 Dec", buyer: "Farhad N.", country: "🇨🇦", recipient: "Mother", city: "Karaj · Mehrshahr", deliveryDay: "Mon 15 Dec", window: "Morning", status: "delivered", total: 64.8, items: 16, rail: "crypto", vendor: "Refah Mehrshahr", fulfiller: "Partner: Karaj Express" },
  { id: "SR-10474", date: "14 Dec", buyer: "Ali Rezaei", country: "🇨🇦", recipient: "Maman (Parvin)", city: "Tehran · Saadat Abad", deliveryDay: "Sun 14 Dec", window: "Morning", status: "delivered", total: 69.0, items: 24, rail: "card", vendor: "Hyperstar Saadat Abad", fulfiller: "Reza M." },
  { id: "SR-10473", date: "13 Dec", buyer: "Leyla G.", country: "🇳🇱", recipient: "Aunt Zari", city: "Tehran · Shahrak Gharb", deliveryDay: "Sun 14 Dec", window: "Afternoon", status: "cancelled", total: 27.6, items: 5, rail: "card" },
]

export const vendors = [
  { id: "v1", name: "Hyperstar Saadat Abad", type: "Hypermarket", areas: ["Saadat Abad", "Shahrak Gharb"], channel: "Phone + WhatsApp", fee: 120000, reliability: 96, placed: 412, avgPlaceMins: 18 },
  { id: "v2", name: "Refah Gohardasht", type: "Supermarket", areas: ["Gohardasht", "Mehrshahr"], channel: "Phone", fee: 90000, reliability: 91, placed: 188, avgPlaceMins: 26 },
  { id: "v3", name: "Grocery app (generic)", type: "Grocery app", areas: ["Most of Tehran"], channel: "App account", fee: 150000, reliability: 94, placed: 530, avgPlaceMins: 9 },
  { id: "v4", name: "Local shop: Sobhan", type: "Local store", areas: ["Narmak"], channel: "Telegram", fee: 60000, reliability: 82, placed: 64, avgPlaceMins: 34 },
  { id: "v5", name: "Hyperstar Pasdaran", type: "Hypermarket", areas: ["Pasdaran", "Niavaran"], channel: "Phone + WhatsApp", fee: 120000, reliability: 95, placed: 233, avgPlaceMins: 21 },
  { id: "v6", name: "Tajrish butcher (Haj Akbar)", type: "Butcher", areas: ["Tajrish", "Niavaran"], channel: "Phone", fee: 80000, reliability: 89, placed: 97, avgPlaceMins: 30 },
]

export const fulfillers = [
  { id: "f1", name: "Reza M.", kind: "Staff", areas: ["Tehran north"], float: 182_500_000, daysCover: 3.1, today: 14, unreceipted: 0, online: true },
  { id: "f2", name: "Leila H.", kind: "Staff", areas: ["Tehran east"], float: 64_000_000, daysCover: 1.2, today: 9, unreceipted: 2, online: true },
  { id: "f3", name: "Karaj Express", kind: "Partner", areas: ["Karaj"], float: 240_000_000, daysCover: 5.4, today: 11, unreceipted: 1, online: false },
]

export const alerts = [
  { id: "a1", sev: "high", title: "Delivery not placed after 4h", detail: "SR-10481 · Tajrish · due Wed morning", when: "12 min ago", area: "Fulfillment" },
  { id: "a2", sev: "high", title: "Processor exposure above $5k", detail: "Stripe balance $6,240 · next payout tomorrow", when: "40 min ago", area: "Finance" },
  { id: "a3", sev: "med", title: "Cost overrun 9%", detail: "SR-10476 · Sobhan · lamb +18%", when: "1 h ago", area: "Fulfillment" },
  { id: "a4", sev: "med", title: "Float low: Leila H.", detail: "1.2 days of cover · top up 120M IRR", when: "2 h ago", area: "Finance" },
  { id: "a5", sev: "med", title: "Dispute opened", detail: "$69.00 · 'not received' · evidence due 26 Dec", when: "3 h ago", area: "Payments" },
  { id: "a6", sev: "low", title: "FX moved 2.4%", detail: "Pricing rate 1,018,000 → 1,042,500 IRR/USD", when: "5 h ago", area: "Pricing" },
  { id: "a7", sev: "low", title: "Screening hit to review", detail: "Recipient 'M. Hosseini' · fuzzy 0.82", when: "6 h ago", area: "Compliance" },
]

export const fx = { pricingRate: 1_042_500, marketRate: 1_031_000, updated: "16 Dec 09:40" }

export const revenueSeries = [
  { d: "1 Dec", revenue: 2140, gm: 610 }, { d: "2 Dec", revenue: 2310, gm: 680 }, { d: "3 Dec", revenue: 1980, gm: 540 },
  { d: "4 Dec", revenue: 2620, gm: 790 }, { d: "5 Dec", revenue: 2890, gm: 860 }, { d: "6 Dec", revenue: 3100, gm: 920 },
  { d: "7 Dec", revenue: 2750, gm: 800 }, { d: "8 Dec", revenue: 2980, gm: 870 }, { d: "9 Dec", revenue: 3240, gm: 960 },
  { d: "10 Dec", revenue: 3410, gm: 1010 }, { d: "11 Dec", revenue: 3180, gm: 930 }, { d: "12 Dec", revenue: 3560, gm: 1060 },
  { d: "13 Dec", revenue: 3890, gm: 1150 }, { d: "14 Dec", revenue: 4120, gm: 1230 }, { d: "15 Dec", revenue: 4380, gm: 1300 },
  { d: "16 Dec", revenue: 3020, gm: 900 },
]

export const fmtUsd = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const fmtIrr = (n: number) => n.toLocaleString("en-US") + " IRR"
export const faDigits = (s: string | number) => String(s).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[+d])
