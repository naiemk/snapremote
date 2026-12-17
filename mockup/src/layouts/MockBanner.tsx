import { Link } from "react-router-dom"
import { Languages } from "lucide-react"
import { useApp, type Lang } from "@/lib/store"
import { cn } from "@/lib/utils"

const LANGS: { key: Lang; label: string }[] = [
  { key: "en", label: "English" },
  { key: "fa", label: "فارسی" },
  { key: "sv", label: "Svenska" },
]

export function MockBanner() {
  const { lang, setLang } = useApp()
  return (
    <div className="flex items-center justify-between gap-3 bg-ink-900 px-3 py-1 text-[11px] text-white/80">
      <div className="flex min-w-0 items-center gap-3">
        <span className="truncate">Clickable mockup · all data is fake · nothing is saved</span>
        <Link to="/" className="shrink-0 font-medium text-saffron-500 underline-offset-2 hover:underline">
          All screens ↗
        </Link>
      </div>
      <div translate="no" className="flex shrink-0 items-center gap-1" role="group" aria-label="Language">
        <Languages className="size-3.5 text-white/60" aria-hidden />
        {LANGS.map((l) => (
          <button
            key={l.key}
            type="button"
            onClick={() => setLang(l.key)}
            aria-pressed={lang === l.key}
            className={cn(
              "rounded-full px-2 py-0.5 transition-colors",
              l.key === "fa" && "font-fa",
              lang === l.key ? "bg-white text-ink-900" : "text-white/80 hover:bg-white/10",
            )}
          >
            {l.label}
          </button>
        ))}
      </div>
    </div>
  )
}
