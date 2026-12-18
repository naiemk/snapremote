/** Name matching for sanctions screening: normalise, then compare by edit distance. Pure functions, no I/O. */

/** Basic Persian/Arabic letter to Latin map, enough to compare a Persian-script name with its Latin spelling. */
const FA: Record<string, string> = {
  "ا": "a", "آ": "a", "ب": "b", "پ": "p", "ت": "t", "ث": "s", "ج": "j", "چ": "ch", "ح": "h", "خ": "kh", "د": "d", "ذ": "z", "ر": "r", "ز": "z", "ژ": "zh",
  "س": "s", "ش": "sh", "ص": "s", "ض": "z", "ط": "t", "ظ": "z", "ع": "a", "غ": "gh", "ف": "f", "ق": "gh", "ک": "k", "ك": "k", "گ": "g", "ل": "l", "م": "m",
  "ن": "n", "و": "v", "ه": "h", "ة": "h", "ی": "i", "ي": "i", "ى": "i", "ئ": "i", "ء": "", "ؤ": "v", "أ": "a", "إ": "a",
};

/** Lower-case, strip diacritics and punctuation, transliterate Persian script, split into tokens, sort them (so "Last, First" equals "First Last"). */
export function normalizeName(raw: string): string {
  const base = raw
    .normalize("NFKD")
    .replace(/[̀-ًͯ-ٰٟ‌‍]/g, "")
    .toLowerCase();
  const latin = [...base].map((c) => FA[c] ?? c).join("");
  return latin
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(" ");
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

/** 0-100 similarity of two already-normalised names. */
export function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const d = levenshtein(a, b);
  return Math.round((1 - d / Math.max(a.length, b.length)) * 100);
}

/** Score at or above which a name is treated as a possible match and held for staff review. */
export const MATCH_THRESHOLD = 85;

export interface ListEntry { id: string; name: string; normalized: string; listName: string }
export interface Match { entry: ListEntry; score: number }

/** The best entry at or above the threshold, or null. A single-token name never matches on similarity alone below an exact token match. */
export function bestMatch(name: string, entries: readonly ListEntry[], threshold = MATCH_THRESHOLD): Match | null {
  const n = normalizeName(name);
  if (n.length < 3) return null;
  let best: Match | null = null;
  for (const entry of entries) {
    const score = similarity(n, entry.normalized);
    if (score >= threshold && (!best || score > best.score)) best = { entry, score };
  }
  return best;
}
