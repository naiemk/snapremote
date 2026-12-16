import { Link } from "react-router-dom"

export function MockBanner() {
  return (
    <div className="flex items-center justify-center gap-3 bg-ink-900 px-3 py-1 text-[11px] text-white/80" dir="ltr">
      <span>Clickable mockup · all data is fake · nothing is saved</span>
      <Link to="/" className="font-medium text-saffron-500 underline-offset-2 hover:underline">
        All screens ↗
      </Link>
    </div>
  )
}
