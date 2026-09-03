import React, { useMemo, useRef, useEffect, useState } from 'react'

function Bar({ value, max = 1, tone = 'neutral', gradientStyle }) {
  const pct = Math.max(0, Math.min(1, value / max)) * 100
  const cls = 'bar-fill' + (tone === 'neutral' ? ' neutral' : '')
  return (
    <div className="bar-wrap">
      <div className="bar-track">
        <div
          className={cls}
          style={{ width: `${pct}%`, ...(gradientStyle ? { background: gradientStyle } : {}) }}
        />
      </div>
    </div>
  )
}

export default function BranchBreakdown({ branches }) {
  const rootRef = useRef(null)
  const [mode, setMode] = useState('neutral') // 'danger' | 'warn' | 'neutral'

  useEffect(() => {
    if (!rootRef.current) return
    const rc = rootRef.current.closest('.result-card')
    if (!rc) return setMode('neutral')
    if (rc.classList.contains('flagged')) setMode('danger')
    else if (rc.classList.contains('borderline')) setMode('warn')
    else setMode('neutral')
  }, [branches])

  const entries = useMemo(() => {
    const a = [...branches]
    a.sort((x, y) => (Math.abs(y.score * y.fusion_weight) - Math.abs(x.score * x.fusion_weight)))
    return a
  }, [branches])

  const maxAbs = useMemo(() => {
    return entries.length ? Math.max(...entries.map(b => Math.abs(b.score * b.fusion_weight))) : 1
  }, [entries])

  return (
    <div className="branch-breakdown" ref={rootRef}>
      <h3>Branch contribution</h3>
      <div className="branch-list">
        {entries.map((b, idx) => {
          const contrib = b.score * b.fusion_weight
          // mark the first (largest) entry as dominant to avoid FP equality issues
          const isDominant = idx === 0
          const tone = isDominant ? (mode === 'danger' ? 'danger' : (mode === 'warn' ? 'warn' : 'neutral')) : 'neutral'
          // gradient for dominant branch: danger => amber->red, warn => amber, safe => light->green
          let gradient = null
          if (isDominant) {
            if (mode === 'danger') gradient = 'linear-gradient(90deg, var(--risk-warn) 0%, var(--risk-danger) 100%)'
            else if (mode === 'warn') gradient = 'linear-gradient(90deg, rgba(217,137,26,0.15) 0%, var(--risk-warn) 100%)'
            else gradient = 'linear-gradient(90deg, rgba(15,118,110,0.08) 0%, var(--risk-safe) 100%)'
          }

          return (
            <div className="branch-row" key={b.branch}>
              <div className="branch-name">{b.branch}</div>
              <div className="branch-score">{(b.score).toFixed(3)}</div>
              <Bar value={Math.abs(contrib)} max={Math.abs(maxAbs)} tone={tone} gradientStyle={gradient} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
