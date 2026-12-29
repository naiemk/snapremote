"use client"
import { useRef, useState, type KeyboardEvent } from "react"

type Step = { t: string; d: string; title: string; rows: string[]; foot: string }
export function Steps({ steps, label }: { steps: Step[]; label: string }) {
  const [i, setI] = useState(0)
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const onKey = (e: KeyboardEvent) => {
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl"
    const fwd = e.key === (rtl ? "ArrowLeft" : "ArrowRight") || e.key === "ArrowDown"
    const back = e.key === (rtl ? "ArrowRight" : "ArrowLeft") || e.key === "ArrowUp"
    if (!fwd && !back) return
    e.preventDefault()
    const n = (i + (fwd ? 1 : -1) + steps.length) % steps.length
    setI(n)
    refs.current[n]?.focus()
  }
  const cur = steps[i]!
  return (
    <div className="lp-steps">
      <div className="lp-tabs" role="tablist" aria-label={label} onKeyDown={onKey}>
        {steps.map((s, n) => (
          <button
            key={n}
            ref={(el) => { refs.current[n] = el }}
            role="tab"
            id={`lp-tab-${n}`}
            aria-selected={i === n}
            aria-controls="lp-demo"
            tabIndex={i === n ? 0 : -1}
            className="lp-tab"
            data-track={`lp-step-${n + 1}`}
            onClick={() => setI(n)}
          >
            <span className="lp-num" aria-hidden="true">{n + 1}</span>
            <span>
              <strong>{s.t}</strong>
              <small>{s.d}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="lp-demo" id="lp-demo" role="tabpanel" aria-labelledby={`lp-tab-${i}`}>
        <div className="lp-mock" aria-hidden="true">
          <p className="lp-mock-title">{cur.title}</p>
          {cur.rows.map((r) => (
            <div key={r} className="lp-mock-row">{r}</div>
          ))}
          <div className="lp-mock-foot">{cur.foot}</div>
        </div>
      </div>
    </div>
  )
}
