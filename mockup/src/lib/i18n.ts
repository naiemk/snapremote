// Farsi for the whole mockup without touching every page: when lang is "fa", a
// MutationObserver swaps English text nodes and a few attributes for entries in
// src/i18n/fa.json, and turns ASCII digits into Persian ones. Originals are kept,
// so switching back to English restores them.
//
// Dictionary keys come from scripts/extract-strings.mjs. A `{0}` slot stands for
// a number or a ${…} value, so "{0} items" covers "3 items" and "12 items".
// Mark a subtree with translate="no" to keep it as it is.
import fa from "@/i18n/fa.json"
import sv from "@/i18n/sv.json"

export type TLang = "en" | "fa" | "sv"
const DICTS: Record<string, Record<string, string>> = { fa: fa as Record<string, string>, sv: sv as Record<string, string> }
let cur: "fa" | "sv" = "fa"
let dict: Record<string, string> = DICTS.fa
const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹"
const ATTRS = ["placeholder", "title", "aria-label", "alt"] as const
const NUM = /\d[\d,]*(?:\.\d+)?/g

const norm = (s: string) => s.replace(/\s+/g, " ").trim()
const faDigits = (s: string) => (cur === "fa" ? s.replace(/\d/g, (d) => FA_DIGITS[+d]) : s)

// Keys with slots, as regexes, for values that are not plain numbers.
let patterns: { re: RegExp; fa: string }[] = []
const buildPatterns = () => (patterns = Object.entries(dict)
  .filter(([k, v]) => v && /\{\d+\}/.test(k) && k.replace(/\{\d+\}/g, "").trim().length > 1)
  .map(([k, v]) => ({
    re: new RegExp("^" + k.split(/\{\d+\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(.+?)") + "$"),
    fa: v,
  })))
buildPatterns()

const cache = new Map<string, string | null>()

const DATE_WORDS: Record<string, string> = {
  Mon: "دوشنبه", Tue: "سه‌شنبه", Wed: "چهارشنبه", Thu: "پنج‌شنبه", Fri: "جمعه", Sat: "شنبه", Sun: "یکشنبه",
  Jan: "ژانویه", Feb: "فوریه", Mar: "مارس", Apr: "آوریل", May: "مه", Jun: "ژوئن", Jul: "ژوئیه", Aug: "اوت", Sep: "سپتامبر", Oct: "اکتبر", Nov: "نوامبر", Dec: "دسامبر",
  Morning: "صبح", Afternoon: "بعدازظهر", Evening: "عصر", Night: "شب", Today: "امروز", Tomorrow: "فردا",
}
const LEAD_EMOJI = /^((?:\p{Extended_Pictographic}|\p{Regional_Indicator})[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D]*)\s*/u
const SEPARATORS = [" · ", " → ", ", "]

// Composite text the dictionary has no entry for: a leading emoji, dates such as
// "Wed 17 Dec Morning", or pieces joined by " · ", " → " or ", ".
function fallback(text: string): string | null {
  const e = text.match(LEAD_EMOJI)
  if (e && e[0].length < text.length) {
    const rest = translate(text.slice(e[0].length))
    return rest ? `${e[1]} ${rest}` : null
  }
  const words = text.split(" ")
  if (cur === "fa" && words.some((w) => DATE_WORDS[w]) && words.every((w) => DATE_WORDS[w] || /^\d+$/.test(w))) {
    return words.map((w) => DATE_WORDS[w] ?? w).join(" ")
  }
  for (const sep of SEPARATORS) {
    if (!text.includes(sep)) continue
    const parts = text.split(sep).map((p) => p.trim())
    const done = parts.map((p) => translate(p))
    if (done.every((d, i) => d || !/[A-Za-z]{2,}/.test(parts[i]) || /^[A-Z]{2,}-\d+$/.test(parts[i]))) {
      return done.map((d, i) => d ?? parts[i]).join(sep === ", " && cur === "fa" ? "، " : sep)
    }
  }
  return null
}

/** Persian for one trimmed English string, or null when there is no entry. */
export function translate(text: string): string | null {
  if (cache.has(text)) return cache.get(text)!
  let out: string | null = null
  if (dict[text]) out = dict[text]
  if (!out) {
    const nums: string[] = []
    let i = 0
    const key = text.replace(NUM, (m) => (nums.push(m), `{${i++}}`))
    if (nums.length && dict[key]) out = dict[key].replace(/\{(\d+)\}/g, (_, n) => nums[+n] ?? "")
  }
  if (!out) {
    for (const p of patterns) {
      const m = text.match(p.re)
      if (!m) continue
      const vals = m.slice(1).map((v) => translate(norm(v)) ?? v)
      out = p.fa.replace(/\{(\d+)\}/g, (_, n) => vals[+n] ?? "")
      break
    }
  }
  if (!out) out = fallback(text)
  if (out) out = faDigits(out)
  cache.set(text, out)
  return out
}

// What we wrote into each node, and what was there before.
const textState = new WeakMap<Text, { orig: string; applied: string }>()
const attrState = new WeakMap<Element, Record<string, { orig: string; applied: string }>>()

const skip = (el: Element | null) =>
  !el || !!el.closest('script,style,textarea,[translate="no"],[contenteditable="true"]')

function doText(node: Text) {
  if (skip(node.parentElement)) return
  const st = textState.get(node)
  if (st && node.data === st.applied) return
  const orig = node.data
  const core = norm(orig)
  if (!core) return
  let next = translate(core)
  // Bare numbers, prices and dates: Persian digits. Leave IDs like SR-1042 alone.
  if (!next && /\d/.test(core) && !/[A-Za-z]/.test(core)) next = faDigits(core)
  if (!next || next === core) return
  const applied = orig.match(/^\s*/)![0] + next + orig.match(/\s*$/)![0]
  textState.set(node, { orig, applied })
  node.data = applied
}

function doAttrs(el: Element) {
  if (skip(el)) return
  for (const a of ATTRS) {
    const v = el.getAttribute(a)
    if (!v) continue
    const rec = attrState.get(el) ?? {}
    if (rec[a] && rec[a].applied === v) continue
    const next = translate(norm(v))
    if (!next) continue
    rec[a] = { orig: v, applied: next }
    attrState.set(el, rec)
    el.setAttribute(a, next)
  }
}

function walk(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) return doText(root as Text)
  if (root.nodeType !== Node.ELEMENT_NODE) return
  doAttrs(root as Element)
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) doText(n as Text)
    else doAttrs(n as Element)
  }
}

function restore(root: Node) {
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) {
      const st = textState.get(n as Text)
      if (st && (n as Text).data === st.applied) (n as Text).data = st.orig
      textState.delete(n as Text)
    } else {
      const rec = attrState.get(n as Element)
      if (!rec) continue
      for (const [a, s] of Object.entries(rec)) if ((n as Element).getAttribute(a) === s.applied) (n as Element).setAttribute(a, s.orig)
      attrState.delete(n as Element)
    }
  }
}

let observer: MutationObserver | null = null

export function startTranslating(lang: "fa" | "sv" = "fa") {
  if (observer && cur === lang) return
  if (observer) stopTranslating()
  cur = lang
  dict = DICTS[lang]
  cache.clear()
  buildPatterns()
  walk(document.body)
  observer = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === "characterData") doText(m.target as Text)
      else if (m.type === "attributes") doAttrs(m.target as Element)
      else m.addedNodes.forEach(walk)
    }
  })
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS] })
}

export function stopTranslating() {
  observer?.disconnect()
  observer = null
  restore(document.body)
}

const KEY = "sr-lang"
/** Language at load: ?lang=fa in the URL (before or inside the #hash) wins, then the last choice. */
export function initialLang(): TLang {
  const q = new URLSearchParams(location.search).get("lang") ?? new URLSearchParams(location.hash.split("?")[1] ?? "").get("lang")
  const v = q ?? localStorage.getItem(KEY)
  return v === "fa" || v === "sv" ? v : "en"
}
export const rememberLang = (l: string) => localStorage.setItem(KEY, l)
