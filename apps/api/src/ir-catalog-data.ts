// Iran-market catalog seed data (pure data, no imports).
export type Loc4 = { en: string; sv: string; fa: string; tr: string };
export interface IrCategory {
  slug: string;
  sort: number;
  name: Loc4;
}
export interface IrVariant {
  sku: string;
  fa: string;
  en: string;
  cents: number;
  weightG: number;
}
export interface IrProduct {
  art: string;
  slug: string;
  cat: string;
  unit: "kg" | "pcs";
  essential: boolean;
  perishable: boolean;
  fa: { name: string; description: string };
  en: { name: string; description: string };
  variants: IrVariant[];
}

export const IR_CATEGORIES: IrCategory[] = [
  { slug: "bread", sort: 1, name: { en: "Bread", sv: "Bröd", fa: "نان", tr: "Ekmek" } },
  { slug: "staples", sort: 2, name: { en: "Pantry essentials", sv: "Skafferibasvaror", fa: "خواربار", tr: "Temel gıda" } },
  { slug: "legumes", sort: 3, name: { en: "Legumes", sv: "Baljväxter", fa: "حبوبات", tr: "Bakliyat" } },
  { slug: "meat", sort: 4, name: { en: "Meat, chicken and eggs", sv: "Kött, kyckling och ägg", fa: "گوشت، مرغ و تخم‌مرغ", tr: "Et, tavuk ve yumurta" } },
  { slug: "dairy", sort: 5, name: { en: "Dairy", sv: "Mejeri", fa: "لبنیات", tr: "Süt ürünleri" } },
  { slug: "fruit", sort: 6, name: { en: "Fruit", sv: "Frukt", fa: "میوه", tr: "Meyve" } },
  { slug: "vegetables", sort: 7, name: { en: "Vegetables", sv: "Grönsaker", fa: "سبزیجات و صیفی‌جات", tr: "Sebze" } },
  { slug: "canned", sort: 8, name: { en: "Canned and ready meals", sv: "Konserver och färdigmat", fa: "کنسرو و غذای آماده", tr: "Konserve ve hazır yemek" } },
  { slug: "beverages", sort: 9, name: { en: "Beverages", sv: "Drycker", fa: "نوشیدنی‌ها", tr: "İçecekler" } },
  { slug: "nuts", sort: 10, name: { en: "Nuts and dried fruit", sv: "Nötter och torkad frukt", fa: "آجیل و خشکبار", tr: "Kuruyemiş ve kuru meyve" } },
  { slug: "spices", sort: 11, name: { en: "Spices and condiments", sv: "Kryddor och smaksättare", fa: "ادویه و چاشنی", tr: "Baharat ve çeşni" } },
  { slug: "household", sort: 12, name: { en: "Cleaning and household", sv: "Städ och hushåll", fa: "شوینده و نظافت منزل", tr: "Temizlik ve ev" } },
  { slug: "personal-care", sort: 13, name: { en: "Personal care", sv: "Personlig hygien", fa: "بهداشت شخصی", tr: "Kişisel bakım" } },
  { slug: "senior-care", sort: 14, name: { en: "Senior care", sv: "Äldreomsorg", fa: "نیازهای سالمندان", tr: "Yaşlı bakımı" } },
];

/** Old demo products re-homed into the new categories. */
export const IR_OLD_REHOME: Record<string, string> = {
  "saffron-1g": "spices",
  "basmati-rice-fa": "staples",
  "pistachio-roasted": "nuts",
  doogh: "dairy",
};

// Row: [art, slug|"", unit, faName, enName, faDesc, enDesc, variants]; variant: [fa, en, weightG, cents]
type V = [string, string, number, number];
type Row = [string, string, "kg" | "pcs", string, string, string, string, V[]];

const CAT3: Record<string, string> = {
  bread: "BRD", staples: "STP", legumes: "LEG", meat: "MET", dairy: "DAI", fruit: "FRU", vegetables: "VEG",
  canned: "CAN", beverages: "BEV", nuts: "NUT", spices: "SPC", household: "HOU", "personal-care": "PER", "senior-care": "SEN",
};
const ESSENTIAL = new Set(["staples", "bread", "legumes"]);
const PERISHABLE = new Set(["meat", "dairy", "fruit", "vegetables", "bread"]);

// EUR prices × 1.17 → USD cents (integer math: round half up of eurCents * 117 / 100)

const kg1 = (c: number): V[] => [["۱ کیلوگرم", "1 kg", 1000, c]];
const v = (fa: string, en: string, g: number, c: number): V => [fa, en, g, c];

// PLACEHOLDER prices: owner will replace. Real (EUR-converted) prices now: staples, legumes, meat, dairy. Other categories are still placeholders.
const DATA: Record<string, Row[]> = {
  bread: [
    ["sangak", "", "pcs", "نان سنگک", "Sangak bread", "نان سنتی پخته‌شده روی سنگ‌ریزه.", "Traditional stone-baked flatbread.", [v("یک عدد (حدود ۸۰۰ گرم)", "1 loaf (about 800 g)", 800, 199)]],
    ["barbari", "", "pcs", "نان بربری", "Barbari bread", "نان تازه و نرم با پوست ترد.", "Fresh, soft bread with a crisp crust.", [v("یک عدد (حدود ۵۰۰ گرم)", "1 loaf (about 500 g)", 500, 149)]],
    ["lavash", "", "pcs", "نان لواش", "Lavash bread", "نان نازک و سبک برای هر وعده.", "Thin, light flatbread for any meal.", [v("بسته ۵ عددی", "Pack of 5", 400, 129)]],
  ],
  staples: [
    ["rice-irani", "basmati-rice-fa", "pcs", "برنج ایرانی", "Iranian rice", "برنج هاشمی اعلا با دانه بلند و عطر خوب.", "Premium Hashemi rice with long grains and fine aroma.", [v("۵ کیلوگرم، هاشمی اعلا", "5 kg, premium Hashemi", 5000, 4388), v("۱۰ کیلوگرم، هاشمی اعلا", "10 kg, premium Hashemi", 10000, 8775)]], // EUR 37.5, 75
    ["rice-economy", "", "pcs", "برنج اقتصادی", "Economy rice", "برنج محسن اعلا با قیمت مناسب.", "Premium Mohsen rice at a friendly price.", [v("۵ کیلوگرم، محسن اعلا", "5 kg, premium Mohsen", 5000, 800), v("۱۰ کیلوگرم، محسن اعلا", "10 kg, premium Mohsen", 10000, 1500)]],
    ["oil-liquid", "", "pcs", "روغن مایع", "Liquid cooking oil", "روغن مایع خوراکی برای پخت‌وپز روزانه.", "Liquid cooking oil for everyday use.", [v("۹۰۰ میلی‌لیتر", "900 ml", 900, 293)]], // EUR 2.5
    ["oil-solid", "", "pcs", "روغن جامد", "Solid cooking fat", "روغن جامد نباتی برای پخت و پز سنتی.", "Solid vegetable fat for traditional cooking.", [v("۲٫۷ کیلوگرم", "2.7 kg", 2700, 644)]], // EUR 5.5
    ["oil-frying", "", "pcs", "روغن سرخ‌کردنی", "Frying oil", "روغن مناسب سرخ‌کردن و حرارت بالا.", "Oil suited to frying and high heat.", [v("۱٫۵ لیتر", "1.5 L", 1500, 702)]], // EUR 6
    ["olive-oil", "", "pcs", "روغن زیتون", "Olive oil", "روغن زیتون بکر مناسب سالاد و پخت.", "Virgin olive oil for salads and cooking.", [v("۶۰۰ میلی‌لیتر", "600 ml", 600, 702)]], // EUR 6
    ["spaghetti", "", "pcs", "ماکارونی رشته‌ای", "Spaghetti", "ماکارونی رشته‌ای که خوب جا می‌افتد.", "Long spaghetti that cooks evenly.", [v("۵۰۰ گرم", "500 g", 500, 117)]], // EUR 1
    ["macaroni", "", "pcs", "ماکارونی فرمی", "Short pasta", "ماکارونی فرمی مناسب انواع غذا.", "Short pasta for a variety of dishes.", [v("۵۰۰ گرم", "500 g", 500, 222)]], // EUR 1.9
    ["tomato-paste", "", "pcs", "رب گوجه‌فرنگی", "Tomato paste", "رب غلیظ گوجه‌فرنگی برای خورشت و غذا.", "Rich tomato paste for stews and sauces.", [v("۸۰۰ گرم", "800 g", 800, 199)]], // EUR 1.7
    ["sugar-cubes", "", "pcs", "قند", "Sugar cubes", "حبه قند مناسب چای.", "Sugar cubes for tea.", [v("۳ کیلوگرم", "3 kg", 3000, 410)]], // EUR 3.5
    ["sugar", "", "pcs", "شکر", "Granulated sugar", "شکر سفید برای آشپزی و شیرینی‌پزی.", "White sugar for cooking and baking.", [v("۱ کیلوگرم", "1 kg", 1000, 176)]], // EUR 1.5
    ["salt", "", "pcs", "نمک", "Salt", "نمک خوراکی ید‌دار.", "Iodized table salt.", [v("۸۰۰ گرم", "800 g", 800, 60)]],
    ["honey", "", "pcs", "عسل", "Honey", "عسل طبیعی با طعم دلپذیر.", "Natural honey with a pleasant taste.", [v("۵۰۰ گرم", "500 g", 500, 1200)]],
    ["jam", "", "pcs", "مربا", "Jam", "مربای میوه مناسب صبحانه.", "Fruit jam for breakfast.", [v("۳۰۰ گرم", "300 g", 300, 280)]],
  ],
  legumes: [
    ["lentils", "", "pcs", "عدس", "Lentils", "عدس پاک‌شده برای سوپ و عدس‌پلو.", "Cleaned lentils for soup and rice dishes.", [v("۹۰۰ گرم", "900 g", 900, 222)]], // EUR 1.9
    ["split-peas", "", "pcs", "لپه", "Split peas", "لپه برای خورشت قیمه و غذاهای سنتی.", "Split peas for stews and traditional dishes.", [v("۹۰۰ گرم", "900 g", 900, 222)]], // EUR 1.9
    ["chickpeas", "", "pcs", "نخود", "Chickpeas", "نخود درشت برای آبگوشت و سالاد.", "Large chickpeas for stews and salads.", [v("۹۰۰ گرم", "900 g", 900, 293)]], // EUR 2.5
    ["kidney-beans", "", "pcs", "لوبیا قرمز", "Red kidney beans", "لوبیا قرمز مناسب خورشت و سوپ.", "Red kidney beans for stews and soups.", [v("۷۵۰ گرم", "750 g", 750, 222)]], // EUR 1.9
    ["white-beans", "", "pcs", "لوبیا سفید", "White beans", "لوبیا سفید مناسب خوراک و آبگوشت.", "White beans for stews and braises.", [v("۹۰۰ گرم", "900 g", 900, 410)]], // EUR 3.5
    ["pinto-beans", "", "pcs", "لوبیا چیتی", "Pinto beans", "لوبیا چیتی برای خوراک و پلو.", "Pinto beans for stews and rice dishes.", [v("۹۰۰ گرم", "900 g", 900, 410)]], // EUR 3.5
    ["soy", "", "pcs", "سویا", "Soy", "دانه سویا پرپروتئین.", "High-protein soybeans.", [v("۴۸۰ گرم", "480 g", 480, 176)]], // EUR 1.5
  ],
  meat: [
    ["veal-stew", "", "kg", "گوشت گوساله خورشتی", "Veal stew meat", "گوشت گوساله تازه و خرد‌شده برای خورشت.", "Fresh diced veal for stews.", kg1(1170)], // EUR 10
    ["lamb", "", "kg", "ران گوسفندی با استخوان", "Lamb leg, bone-in", "گوشت تازه گوسفندی.", "Fresh lamb meat.", kg1(1404)], // EUR 12
    ["ground-meat", "", "kg", "گوشت چرخ‌کرده مخلوط", "Mixed ground meat", "گوشت چرخ‌کرده تازه.", "Freshly ground meat.", kg1(1041)], // EUR 8.9
    ["chicken-whole", "", "kg", "مرغ کامل", "Whole chicken", "مرغ کامل تازه و پاک‌شده.", "Fresh, cleaned whole chicken.", kg1(222)], // EUR 1.9
    ["chicken-breast", "", "kg", "سینه مرغ", "Chicken breast", "سینه مرغ بدون استخوان.", "Boneless chicken breast.", kg1(410)], // EUR 3.5
    ["chicken-thigh", "", "kg", "ران مرغ", "Chicken thigh", "ران مرغ تازه.", "Fresh chicken thighs.", kg1(222)], // EUR 1.9
    ["chicken-fillet", "", "kg", "فیله مرغ", "Chicken fillet", "فیله مرغ نرم و بدون چربی.", "Tender, lean chicken fillet.", kg1(468)], // EUR 4
    ["trout", "", "kg", "ماهی قزل‌آلا", "Trout", "ماهی قزل‌آلای تازه.", "Fresh trout.", kg1(761)], // EUR 6.5
    ["eggs", "", "pcs", "تخم‌مرغ", "Eggs", "تخم‌مرغ تازه بسته‌بندی‌شده.", "Fresh packed eggs.", [v("بسته ۶ عددی", "Pack of 6", 360, 222), v("بسته ۱۵ عددی", "Pack of 15", 900, 410)]], // EUR 1.9, 3.5
  ],
  dairy: [
    ["milk-low-fat", "", "pcs", "شیر کم‌چرب", "Low-fat milk", "شیر پاستوریزه کم‌چرب.", "Pasteurized low-fat milk.", [v("۱ لیتر", "1 L", 1030, 117)]], // EUR 1
    ["milk-full-fat", "", "pcs", "شیر پرچرب", "Full-fat milk", "شیر پاستوریزه پرچرب.", "Pasteurized full-fat milk.", [v("۱ لیتر", "1 L", 1030, 152)]], // EUR 1.3
    ["milk-lactose-free", "", "pcs", "شیر بدون لاکتوز", "Lactose-free milk", "شیر مناسب افراد حساس به لاکتوز.", "Milk for those sensitive to lactose.", [v("۱ لیتر", "1 L", 1030, 117)]], // EUR 1
    ["yogurt-low-fat", "", "pcs", "ماست کم‌چرب", "Low-fat yogurt", "ماست کم‌چرب و تازه.", "Fresh low-fat yogurt.", [v("۲٫۷ کیلوگرم", "2.7 kg", 2700, 351)]], // EUR 3
    ["yogurt-full-fat", "", "pcs", "ماست پرچرب", "Full-fat yogurt", "ماست پرچرب و غلیظ.", "Thick full-fat yogurt.", [v("۴۵۰ گرم", "450 g", 450, 117)]], // EUR 1
    ["feta", "", "pcs", "پنیر سفید", "White cheese (feta)", "پنیر سفید ایرانی برای صبحانه.", "Iranian white cheese for breakfast.", [v("۴۰۰ گرم", "400 g", 400, 176)]], // EUR 1.5
    ["butter", "", "pcs", "کره پاستوریزه", "Pasteurized butter", "کره پاستوریزه تازه.", "Fresh pasteurized butter.", [v("۱۰۰ گرم", "100 g", 100, 117)]], // EUR 1
    ["cream", "", "pcs", "خامه صبحانه", "Breakfast cream", "خامه تازه مناسب صبحانه.", "Fresh cream for breakfast.", [v("۲۰۰ گرم", "200 g", 200, 117)]], // EUR 1
    ["doogh", "doogh", "pcs", "دوغ", "Doogh", "نوشیدنی سنتی ماستی.", "Traditional yogurt drink.", []],
    ["kashk", "", "pcs", "کشک پاستوریزه", "Pasteurized kashk", "کشک پاستوریزه برای آش و کشک‌بادمجان.", "Pasteurized kashk for soups and dips.", [v("۶۵۰ گرم", "650 g", 650, 300)]],
  ],
  fruit: [
    ["apple", "", "kg", "سیب", "Apples", "سیب تازه و آبدار.", "Fresh, juicy apples.", kg1(250)],
    ["orange", "", "kg", "پرتقال", "Oranges", "پرتقال آبدار.", "Juicy oranges.", kg1(220)],
    ["banana", "", "kg", "موز", "Bananas", "موز رسیده و شیرین.", "Ripe, sweet bananas.", kg1(300)],
    ["tangerine", "", "kg", "نارنگی", "Tangerines", "نارنگی شیرین.", "Sweet tangerines.", kg1(240)],
    ["kiwi", "", "kg", "کیوی", "Kiwi", "کیوی تازه.", "Fresh kiwi.", kg1(350)],
    ["pear", "", "kg", "گلابی", "Pears", "گلابی رسیده.", "Ripe pears.", kg1(280)],
    ["pomegranate", "", "kg", "انار", "Pomegranates", "انار دانه‌درشت و ترش‌وشیرین.", "Large sweet-tart pomegranates.", kg1(300)],
    ["grapes", "", "kg", "انگور", "Grapes", "انگور تازه.", "Fresh grapes.", kg1(350)],
    ["watermelon", "", "kg", "هندوانه", "Watermelon", "هندوانه شیرین و خنک.", "Sweet watermelon.", kg1(100)],
    ["seasonal-fruit", "", "kg", "میوه فصل", "Seasonal fruit", "میوه تازه متناسب با فصل.", "Fresh fruit of the season.", kg1(280)],
  ],
  vegetables: [
    ["potato", "", "kg", "سیب‌زمینی", "Potatoes", "سیب‌زمینی تازه.", "Fresh potatoes.", kg1(120)],
    ["onion", "", "kg", "پیاز", "Onions", "پیاز خشک.", "Dry onions.", kg1(100)],
    ["tomato", "", "kg", "گوجه‌فرنگی", "Tomatoes", "گوجه‌فرنگی رسیده.", "Ripe tomatoes.", kg1(180)],
    ["cucumber", "", "kg", "خیار", "Cucumbers", "خیار تازه.", "Fresh cucumbers.", kg1(160)],
    ["carrot", "", "kg", "هویج", "Carrots", "هویج تازه.", "Fresh carrots.", kg1(130)],
    ["lettuce", "", "kg", "کاهو", "Lettuce", "کاهوی تازه و ترد.", "Fresh, crisp lettuce.", kg1(200)],
    ["eggplant", "", "kg", "بادمجان", "Eggplant", "بادمجان تازه.", "Fresh eggplant.", kg1(200)],
    ["garlic", "", "kg", "سیر", "Garlic", "سیر خشک.", "Dry garlic.", kg1(450)],
    ["lime", "", "kg", "لیموترش", "Limes", "لیموترش تازه.", "Fresh limes.", kg1(400)],
    ["herbs-fresh", "", "pcs", "سبزی خوردن", "Fresh herbs", "سبزی خوردن تازه برای کنار غذا.", "Fresh herbs to serve with meals.", [v("یک دسته", "1 bunch", 300, 120)]],
    ["herbs-stew", "", "pcs", "سبزی خورشتی", "Stew herbs", "سبزی خرد‌شده برای قورمه‌سبزی و قیمه.", "Chopped herbs for ghormeh sabzi and stews.", [v("بسته ۴۰۰ گرمی", "400 g pack", 400, 180)]],
  ],
  canned: [
    ["tuna", "", "pcs", "تن ماهی", "Canned tuna", "کنسرو تن ماهی در روغن.", "Canned tuna in oil.", [v("۱۸۰ گرم", "180 g", 180, 200)]],
    ["canned-pinto", "", "pcs", "کنسرو لوبیا چیتی", "Canned pinto beans", "لوبیا چیتی پخته در قوطی.", "Cooked pinto beans in a can.", [v("۴۲۰ گرم", "420 g", 420, 160)]],
    ["instant-soup", "", "pcs", "سوپ آماده", "Instant soup", "سوپ آماده و سریع.", "Quick instant soup.", [v("بسته ۷۰ گرمی", "70 g pack", 70, 80)]],
    ["pickles", "", "pcs", "خیارشور", "Pickled cucumbers", "خیارشور خانگی‌طعم.", "Home-style pickled cucumbers.", [v("۷۰۰ گرم", "700 g", 700, 220)]],
    ["olives", "", "pcs", "زیتون", "Olives", "زیتون شور بدون هسته.", "Brined pitted olives.", [v("۳۰۰ گرم", "300 g", 300, 250)]],
  ],
  beverages: [
    ["tea-irani", "", "pcs", "چای سیاه ایرانی", "Iranian black tea", "چای سیاه ایرانی خوش‌رنگ و خوش‌عطر.", "Iranian black tea with rich color and aroma.", [v("۴۵۰ گرم", "450 g", 450, 800)]],
    ["tea-foreign", "", "pcs", "چای سیاه خارجی", "Imported black tea", "چای سیاه وارداتی.", "Imported black tea.", [v("۵۰۰ گرم", "500 g", 500, 900)]],
    ["tea-green", "", "pcs", "چای سبز", "Green tea", "چای سبز سبک و معطر.", "Light, fragrant green tea.", [v("بسته ۱۰۰ گرمی", "100 g pack", 100, 350)]],
    ["herbal-tea", "", "pcs", "دمنوش", "Herbal tea", "دمنوش گیاهی آرامش‌بخش.", "Soothing herbal infusion.", [v("بسته ۲۰ عددی", "Pack of 20", 60, 300)]],
    ["coffee", "", "pcs", "قهوه", "Coffee", "قهوه آسیاب‌شده.", "Ground coffee.", [v("۲۵۰ گرم", "250 g", 250, 800)]],
    ["mineral-water", "", "pcs", "آب معدنی", "Mineral water", "آب معدنی طبیعی.", "Natural mineral water.", [v("۱٫۵ لیتر", "1.5 L", 1500, 50), v("بسته ۶ عددی ۱٫۵ لیتری", "6 x 1.5 L pack", 9000, 270)]],
    ["juice", "", "pcs", "آبمیوه", "Fruit juice", "آبمیوه طبیعی.", "Natural fruit juice.", [v("۱ لیتر", "1 L", 1050, 200)]],
  ],
  nuts: [
    ["walnut", "", "pcs", "گردو", "Walnuts", "مغز گردوی تازه.", "Fresh shelled walnuts.", [v("۲۵۰ گرم", "250 g", 250, 700)]],
    ["almond", "", "pcs", "بادام", "Almonds", "مغز بادام درختی.", "Shelled almonds.", [v("۲۵۰ گرم", "250 g", 250, 800)]],
    ["pistachio", "pistachio-roasted", "pcs", "پسته", "Pistachios", "پسته برشته و خوش‌طعم.", "Roasted, flavorful pistachios.", []],
    ["raisins", "", "pcs", "کشمش", "Raisins", "کشمش پلویی و شیرین.", "Sweet golden raisins.", [v("۲۵۰ گرم", "250 g", 250, 300)]],
    ["dried-figs", "", "pcs", "انجیر خشک", "Dried figs", "انجیر خشک نرم.", "Soft dried figs.", [v("۲۵۰ گرم", "250 g", 250, 500)]],
    ["dried-mulberry", "", "pcs", "توت خشک", "Dried mulberries", "توت خشک شیرین.", "Sweet dried mulberries.", [v("۲۵۰ گرم", "250 g", 250, 450)]],
    ["dried-apricot", "", "pcs", "برگه زردآلو", "Dried apricot", "برگه زردآلوی طبیعی.", "Natural dried apricot.", [v("۲۵۰ گرم", "250 g", 250, 400)]],
    ["cashew", "", "pcs", "بادام هندی", "Cashews", "بادام هندی خام.", "Raw cashews.", [v("۲۵۰ گرم", "250 g", 250, 900)]],
    ["hazelnut", "", "pcs", "فندق", "Hazelnuts", "مغز فندق.", "Shelled hazelnuts.", [v("۲۵۰ گرم", "250 g", 250, 750)]],
  ],
  spices: [
    ["turmeric", "", "pcs", "زردچوبه", "Turmeric", "زردچوبه آسیاب‌شده.", "Ground turmeric.", [v("۱۰۰ گرم", "100 g", 100, 150)]],
    ["black-pepper", "", "pcs", "فلفل سیاه", "Black pepper", "فلفل سیاه آسیاب‌شده.", "Ground black pepper.", [v("۱۰۰ گرم", "100 g", 100, 250)]],
    ["red-pepper", "", "pcs", "فلفل قرمز", "Red pepper", "فلفل قرمز پودری.", "Ground red pepper.", [v("۱۰۰ گرم", "100 g", 100, 200)]],
    ["cinnamon", "", "pcs", "دارچین", "Cinnamon", "پودر دارچین خوش‌عطر.", "Fragrant ground cinnamon.", [v("۱۰۰ گرم", "100 g", 100, 220)]],
    ["saffron", "saffron-1g", "pcs", "زعفران", "Saffron", "زعفران نگین اعلا.", "Premium saffron threads.", [v("۲ گرم", "2 g", 5, 1699)]],
    ["barberry", "", "pcs", "زرشک", "Barberries", "زرشک پاک‌شده برای زرشک‌پلو.", "Cleaned barberries for rice dishes.", [v("۱۰۰ گرم", "100 g", 100, 350)]],
    ["dried-lime", "", "pcs", "لیموعمانی", "Dried lime", "لیموعمانی خشک برای خورشت.", "Dried limes for stews.", [v("۱۰۰ گرم", "100 g", 100, 250)]],
    ["lemon-juice", "", "pcs", "آبلیمو", "Lemon juice", "آبلیموی طبیعی.", "Natural lemon juice.", [v("۱ لیتر", "1 L", 1100, 280)]],
    ["verjuice", "", "pcs", "آبغوره", "Verjuice", "آبغوره طبیعی از انگور کال.", "Natural verjuice from unripe grapes.", [v("۴۵۰ میلی‌لیتر", "450 ml", 500, 250)]],
    ["vinegar", "", "pcs", "سرکه", "Vinegar", "سرکه سفید.", "White vinegar.", [v("۱ لیتر", "1 L", 1050, 120)]],
  ],
  household: [
    ["dish-liquid", "", "pcs", "مایع ظرف‌شویی", "Dish soap", "مایع ظرف‌شویی کف‌ساز.", "Foaming dish soap.", [v("۱ لیتر", "1 L", 1100, 200)]],
    ["laundry-powder", "", "pcs", "پودر لباس‌شویی", "Laundry powder", "پودر لباس‌شویی برای ماشین و دست.", "Laundry powder for machine and hand wash.", [v("۳ کیلوگرم", "3 kg", 3000, 700)]],
    ["laundry-liquid", "", "pcs", "مایع لباس‌شویی", "Laundry liquid", "مایع لباس‌شویی ملایم.", "Gentle laundry liquid.", [v("۲ لیتر", "2 L", 2100, 600)]],
    ["hand-soap", "", "pcs", "مایع دست‌شویی", "Hand soap", "مایع دست‌شویی ملایم.", "Gentle liquid hand soap.", [v("۵۰۰ میلی‌لیتر", "500 ml", 550, 150)]],
    ["bleach", "", "pcs", "سفیدکننده", "Bleach", "سفیدکننده و ضدعفونی‌کننده.", "Bleach and disinfectant.", [v("۱ لیتر", "1 L", 1100, 100)]],
    ["multi-cleaner", "", "pcs", "پاک‌کننده چندمنظوره", "Multi-purpose cleaner", "پاک‌کننده سطوح خانه.", "Cleaner for all household surfaces.", [v("۱ لیتر", "1 L", 1100, 250)]],
    ["trash-bags", "", "pcs", "کیسه زباله", "Trash bags", "کیسه زباله مقاوم.", "Strong trash bags.", [v("بسته ۲۰ عددی", "Pack of 20", 300, 130)]],
    ["scourer", "", "pcs", "اسکاچ ظرف‌شویی", "Dish scourer", "اسکاچ ظرف‌شویی بادوام.", "Durable dish scourer.", [v("بسته ۳ عددی", "Pack of 3", 60, 100)]],
    ["tissues", "", "pcs", "دستمال کاغذی", "Facial tissues", "دستمال کاغذی نرم.", "Soft facial tissues.", [v("بسته ۲۰۰ برگی", "200 sheets", 300, 120)]],
    ["toilet-paper", "", "pcs", "دستمال توالت", "Toilet paper", "دستمال توالت نرم.", "Soft toilet paper.", [v("بسته ۱۲ رولی", "Pack of 12 rolls", 1200, 450)]],
    ["paper-towel", "", "pcs", "دستمال حوله‌ای", "Paper towels", "دستمال حوله‌ای جاذب.", "Absorbent paper towels.", [v("بسته ۴ رولی", "Pack of 4 rolls", 800, 300)]],
  ],
  "personal-care": [
    ["shampoo", "", "pcs", "شامپو", "Shampoo", "شامپوی ملایم برای مصرف روزانه.", "Gentle shampoo for daily use.", [v("۴۰۰ میلی‌لیتر", "400 ml", 450, 280)]],
    ["soap", "", "pcs", "صابون", "Soap", "صابون ملایم.", "Gentle bar soap.", [v("بسته ۴ عددی", "Pack of 4", 400, 200)]],
    ["toothpaste", "", "pcs", "خمیردندان", "Toothpaste", "خمیردندان فلوراید‌دار.", "Fluoride toothpaste.", [v("۱۰۰ میلی‌لیتر", "100 ml", 150, 150)]],
    ["toothbrush", "", "pcs", "مسواک", "Toothbrush", "مسواک با موی نرم.", "Soft-bristle toothbrush.", [v("یک عدد", "1 piece", 25, 100)]],
    ["pads", "", "pcs", "نوار بهداشتی", "Sanitary pads", "نوار بهداشتی نرم و جاذب.", "Soft, absorbent sanitary pads.", [v("بسته ۱۰ عددی", "Pack of 10", 150, 200)]],
    ["wet-wipes", "", "pcs", "دستمال مرطوب", "Wet wipes", "دستمال مرطوب ملایم.", "Gentle wet wipes.", [v("بسته ۷۰ عددی", "Pack of 70", 400, 180)]],
    ["razors", "", "pcs", "تیغ اصلاح", "Razors", "تیغ اصلاح یک‌بار مصرف.", "Disposable razors.", [v("بسته ۵ عددی", "Pack of 5", 80, 200)]],
  ],
  "senior-care": [
    ["adult-diapers", "", "pcs", "پوشک بزرگسال", "Adult diapers", "پوشک بزرگسال با جذب بالا.", "Highly absorbent adult diapers.", [v("بسته ۳۰ عددی", "Pack of 30", 2000, 1800)]],
    ["underpads", "", "pcs", "زیرانداز بهداشتی", "Underpads", "زیرانداز بهداشتی یک‌بار مصرف.", "Disposable hygienic underpads.", [v("بسته ۳۰ عددی", "Pack of 30", 2500, 1500)]],
    ["adult-wipes", "", "pcs", "دستمال مرطوب بزرگسال", "Adult wipes", "دستمال مرطوب بزرگ و ملایم.", "Large, gentle wipes for adults.", [v("بسته ۵۰ عددی", "Pack of 50", 500, 300)]],
    ["moisturizer", "", "pcs", "کرم مرطوب‌کننده", "Moisturizing cream", "کرم مرطوب‌کننده برای پوست حساس.", "Moisturizing cream for sensitive skin.", [v("۲۰۰ میلی‌لیتر", "200 ml", 250, 400)]],
  ],
};

export const IR_PRODUCTS: IrProduct[] = Object.entries(DATA).flatMap(([cat, rows]) => {
  let n = 0;
  return rows.map(([art, slug, unit, faName, enName, faDesc, enDesc, vars]): IrProduct => ({
    art,
    slug: slug || art,
    cat,
    unit,
    essential: ESSENTIAL.has(cat),
    perishable: PERISHABLE.has(cat),
    fa: { name: faName, description: faDesc },
    en: { name: enName, description: enDesc },
    variants: vars.map(([fa, en, weightG, cents]) => ({
      sku: `IR-${CAT3[cat]}-${String(++n).padStart(2, "0")}`,
      fa,
      en,
      cents,
      weightG,
    })),
  }));
});
