"use client"

import Link from "next/link"
import { useRef, useState } from "react"
import { cn } from "@snapremote/ui"

export type Banner = { href: string; title: string; sub: string; emoji: string; tone: string }

/** Full-width snap carousel; art is CSS gradients plus emoji, text comes from i18n. */
export function BannerCarousel({ banners }: { banners: Banner[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const [i, setI] = useState(0)
  const onScroll = () => {
    const el = ref.current
    if (!el) return
    const w = el.firstElementChild?.getBoundingClientRect().width ?? 1
    setI(Math.min(banners.length - 1, Math.round(Math.abs(el.scrollLeft) / w)))
  }
  return (
    <div>
      <div ref={ref} onScroll={onScroll} className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto" data-testid="home-banners">
        {banners.map((b) => (
          <Link key={b.title} href={b.href} className={cn("relative flex h-36 w-full shrink-0 snap-center items-center overflow-hidden rounded-3xl p-5 text-white", b.tone)}>
            <div className="relative z-10 max-w-[65%] space-y-1">
              <div className="text-xl leading-tight font-extrabold">{b.title}</div>
              <div className="text-xs text-white/90">{b.sub}</div>
            </div>
            <span aria-hidden className="absolute -end-2 -bottom-4 text-[7rem] leading-none opacity-90">{b.emoji}</span>
            <span aria-hidden className="absolute -start-10 -top-10 size-32 rounded-full bg-white/10" />
          </Link>
        ))}
      </div>
      <div className="mt-2 flex justify-center gap-1.5" aria-hidden>
        {banners.map((b, n) => <span key={b.title} className={cn("h-1.5 rounded-full transition-all", n === i ? "w-4 bg-brand-600" : "w-1.5 bg-line-200")} />)}
      </div>
    </div>
  )
}
