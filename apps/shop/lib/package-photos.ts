import type { Locale } from "@snapremote/i18n"

/** Illustrative photos for the three weekly family baskets. Unknown plans keep the default artwork. */
const photos = new Map([
  ["weekly-family-basic", "/package-photos/weekly-family-basic.webp"],
  ["weekly-family-standard", "/package-photos/weekly-family-standard.webp"],
  ["weekly-family-premium", "/package-photos/weekly-family-premium.webp"],
])

export function packagePhoto(slug: string): string | undefined {
  return photos.get(slug)
}

/** Photos illustrate the basket; the contents list is the exact order. */
export function packagePhotoCaption(locale: Locale): string {
  return {
    en: "Illustrative photo — see the exact contents below.",
    fa: "تصویر نمونه؛ محتویات دقیق سبد در فهرست زیر آمده است.",
    sv: "Illustrationsbild – se det exakta innehållet nedan.",
    tr: "Temsili görsel — tam içerik aşağıdaki listede yer alır.",
  }[locale]
}
