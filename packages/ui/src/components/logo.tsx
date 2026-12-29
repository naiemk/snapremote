import { cn } from "../lib/utils"

// Khonevadeh "K" mark. Keep K_PATH in sync with scripts/brand/build-icons.mjs.
const K_PATH = "M150 120H218V392H150ZM218 262L318 120H402L290 282ZM258 236L404 392H318L218 286Z"

export function LogoMark({ size = 28, className, title }: { size?: number; className?: string; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" className={cn("shrink-0", className)} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <rect width="512" height="512" rx="116" fill="#146347" />
      <path d={K_PATH} fill="#fff" stroke="#fff" strokeWidth="14" strokeLinejoin="round" />
    </svg>
  )
}

/** Mark plus wordmark. Pass the localised brand name (en "Khonevadeh", fa "خانواده"). */
export function Logo({ name, size = 28, className }: { name: string; size?: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-bold tracking-tight", className)}>
      <LogoMark size={size} />
      <span>{name}</span>
    </span>
  )
}
