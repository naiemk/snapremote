/** Name matching for sanctions screening: tokenise and transliterate, then score token by token on vowel-less skeletons. Pure functions, no I/O. */

/** Basic Persian/Arabic letter to Latin map, enough to compare a Persian-script name with its Latin spelling. */
const FA: Record<string, string> = {
  "ا": "a", "آ": "a", "ب": "b", "پ": "p", "ت": "t", "ث": "s", "ج": "j", "چ": "ch", "ح": "h", "خ": "kh", "د": "d", "ذ": "z", "ر": "r", "ز": "z", "ژ": "zh",
  "س": "s", "ش": "sh", "ص": "s", "ض": "z", "ط": "t", "ظ": "z", "ع": "a", "غ": "gh", "ف": "f", "ق": "gh", "ک": "k", "ك": "k", "گ": "g", "ل": "l", "م": "m",
  "ن": "n", "و": "v", "ه": "h", "ة": "h", "ی": "i", "ي": "i", "ى": "i", "ئ": "i", "ء": "", "ؤ": "v", "أ": "a", "إ": "a",
};

/** Titles that carry no identity. Compared after transliteration, so Persian forms (aqa, khanum, doktor) are listed in Latin. */
const HONORIFICS = new Set(["mr", "mrs", "ms", "miss", "mx", "dr", "doctor", "prof", "professor", "sir", "sayyid", "seyed", "seyyed", "sheikh", "sheykh", "haj", "haji", "hajj", "aqa", "agha", "khanum", "khanom", "eng", "engineer", "herr", "frau", "bey", "hanim", "sid", "aga"]);

/** Lower-case, strip diacritics and punctuation, transliterate Persian script; returns the name's tokens in order, honorifics removed. */
export function nameTokens(raw: string): string[] {
  const base = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036F\u064B-\u065F\u0670\u200C\u200D]/g, "")
    .toLowerCase();
  const latin = [...base].map((c) => FA[c] ?? c).join("");
  const all = latin
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const kept = all.filter((t) => !HONORIFICS.has(t));
  return kept.length ? kept : all;
}

/** Stored form: the tokens, honorifics removed, sorted (so "Last, First" equals "First Last"). */
export function normalizeName(raw: string): string {
  return nameTokens(raw).sort().join(" ");
}

/**
 * Vowel-less skeleton of one token. Persian script is written without short vowels, so "کاوه" becomes "kavh" while the Latin spelling is
 * "kaveh"; dropping vowels (and doubled letters) from both gives "kvh" and makes them comparable.
 */
export function skeleton(token: string): string {
  return token
    .replace(/w/g, "v")
    .replace(/[aeiouy]/g, "")
    .replace(/(.)\1+/g, "$1");
}

/** The skeletons of a name's tokens, sorted, space-joined: stored beside `normalized` and used to prefilter candidates in SQL. */
export function nameSkeleton(raw: string): string {
  return nameTokens(raw).map(skeleton).filter(Boolean).sort().join(" ");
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

/** 0-100 similarity of two strings. */
export function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const d = levenshtein(a, b);
  return Math.round((1 - d / Math.max(a.length, b.length)) * 100);
}

/** Score at or above which a name is treated as a possible match and held for staff review. */
export const MATCH_THRESHOLD = 85;
/** Score of an initial standing for a list token ("K." for "Kaveh"): enough to flag for review, never enough alone. */
const INITIAL_SCORE = 90;

/** 0-100 score of one subject token against one list token, or 0. */
function tokenScore(subj: string, list: string): number {
  if (subj === list) return 100;
  if (subj.length === 1) return list.startsWith(subj) ? INITIAL_SCORE : 0;
  const ss = skeleton(subj);
  const ls = skeleton(list);
  // Skeletons of one or two letters say too little: those tokens must be spelled the same.
  if (ss.length < 3 || ls.length < 3) return 0;
  if (ss === ls) return 98;
  const sim = similarity(ss, ls);
  return sim >= MATCH_THRESHOLD ? sim : 0;
}

export interface ListEntry { id: string; name: string; normalized: string; listName: string }
export interface Match { entry: ListEntry; score: number }

/**
 * Score of a subject name against a list entry, 0-100. Per token: every token of the list entry must match some token of the subject
 * (extra subject tokens such as a second surname are ignored), each subject token is used once, and an initial may stand for a list token
 * as long as at least one other token matches in full. The score is the mean of the token scores.
 */
export function scoreName(subjectTokens: readonly string[], entryTokens: readonly string[]): number {
  if (!entryTokens.length || !subjectTokens.length) return 0;
  const used = new Set<number>();
  let total = 0;
  let full = 0;
  // Longest list tokens first, so a specific token claims its subject token before a short one can.
  for (const lt of [...entryTokens].sort((a, b) => b.length - a.length)) {
    let bestI = -1;
    let best = 0;
    subjectTokens.forEach((st, i) => {
      if (used.has(i)) return;
      const sc = tokenScore(st, lt);
      if (sc > best) { best = sc; bestI = i; }
    });
    if (bestI < 0) return 0;
    used.add(bestI);
    total += best;
    if (best !== INITIAL_SCORE || subjectTokens[bestI]!.length > 1) full += 1;
  }
  if (!full) return 0;
  return Math.round(total / entryTokens.length);
}

/**
 * Both directions, max: "Mohammad Hossein Testzadeh" (list) must match "Mohammad Testzadeh" (subject) and vice versa. The reverse direction
 * (every subject token found in the list entry) needs at least two subject tokens, so a lone first name never matches a longer entry.
 */
export function scoreBoth(subjectTokens: readonly string[], entryTokens: readonly string[]): number {
  const fwd = scoreName(subjectTokens, entryTokens);
  // ...and must cover more than half of the entry's tokens ("Ali Mohammadi" is not a hit on a four-token entry that contains both).
  const rev = subjectTokens.length >= 2 && subjectTokens.length * 2 > entryTokens.length ? scoreName(entryTokens, subjectTokens) : 0;
  return Math.max(fwd, rev);
}

/** The best entry at or above the threshold (entry tokens are derived from `entry.name` here, not the stored `normalized`, which may predate tokenizer changes), or null. Run it on candidates only (see the SQL prefilter in the service). */
export function bestMatch(name: string, entries: readonly ListEntry[], threshold = MATCH_THRESHOLD): Match | null {
  const subject = nameTokens(name);
  if (subject.join("").length < 3) return null;
  let best: Match | null = null;
  for (const entry of entries) {
    const score = scoreBoth(subject, nameTokens(entry.name));
    if (score >= threshold && (!best || score > best.score)) best = { entry, score };
  }
  return best;
}
