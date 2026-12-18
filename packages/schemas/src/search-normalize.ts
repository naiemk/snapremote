/**
 * Search/text normaliser shared by indexing (API) and querying (API, shop).
 * Folds Arabic letter variants to Persian, drops ZWNJ/diacritics/tatweel, maps Persian and Arabic-Indic digits to Latin,
 * strips Latin accents (Swedish/Turkish), lowercases and collapses punctuation and whitespace.
 */
const LETTER_MAP: Record<string, string> = {
  "ي": "ی", // Arabic ye -> Persian ye
  "ى": "ی", // alef maksura
  "ې": "ی",
  "ك": "ک", // Arabic kaf -> Persian kaf
  "ۀ": "ه", // heh with yeh above -> heh
  "ة": "ه", // teh marbuta -> heh
  "أ": "ا", // alef with hamza -> alef
  "إ": "ا",
  "ٱ": "ا",
  "آ": "ا", // alef madda -> alef
  "ؤ": "و", // waw with hamza
  "ı": "i", // Turkish dotless i
  "ß": "ss",
  "ø": "o",
  "æ": "ae",
  "ł": "l",
};

export function normalizeSearchText(input: string): string {
  let s = input.normalize("NFKC");
  // digits
  s = s.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  s = s.toLowerCase();
  // ZWNJ / ZWJ / tatweel / Arabic diacritics (tashkeel, dagger alef, Quranic marks)
  s = s.replace(/\u200c|\u200d|\u0640|\u0670|[\u064b-\u065f]|[\u06d6-\u06ed]/g, "");
  s = s.replace(/\u064a|\u0649|\u06d0|\u0643|\u06c0|\u0629|\u0623|\u0625|\u0671|\u0622|\u0624|\u0131|\u00df|\u00f8|\u00e6|\u0142/g, (c) => LETTER_MAP[c] ?? c);
  // Latin accents (å ä ö é ş ç ğ ...)
  s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  // punctuation (incl. Arabic comma/semicolon/question mark) -> space
  s = s.replace(/[^\p{L}\p{N}]+/gu, " ");
  return s.trim().replace(/\s+/g, " ");
}

export const searchTokens = (q: string): string[] => normalizeSearchText(q).split(" ").filter(Boolean);
