import Link from "next/link"
import type { ReactNode } from "react"
import { cn } from "@snapremote/ui"

/** Colored deal panel: title, "See all", and a horizontal snap row (~2.5 cards visible). */
export function Rail({ title, seeAll, href, tone, children, testId }: { title: string; seeAll: string; href: string; tone: string; children: ReactNode; testId?: string }) {
  return (
    <section data-testid={testId} className={cn("-mx-4 px-4 py-4 sm:mx-0 sm:rounded-3xl", tone)}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold text-white">{title}</h2>
        <Link href={href} className="shrink-0 rounded-full bg-white/20 px-3 py-1 text-xs font-semibold text-white">{seeAll}</Link>
      </div>
      <div className="no-scrollbar -mx-4 flex snap-x gap-2.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        {children}
      </div>
    </section>
  )
}
