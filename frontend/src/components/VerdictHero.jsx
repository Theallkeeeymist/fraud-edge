import React from 'react'

const BRANCH_LABELS = {
  ID: 'Identity & device',
  D: 'Demographics',
  MC: 'Merchant & card',
  V: 'Velocity features',
  V_raw: 'Raw velocity',
  Velocity: 'Velocity',
  Other: 'Other signals',
}

function polarToCartesian(cx, cy, r, angleDeg) {
  const a = (angleDeg - 90) * (Math.PI / 180.0)
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }
}

function describeArc(cx, cy, r, startAngle, endAngle) {
  const start = polarToCartesian(cx, cy, r, endAngle)
  const end = polarToCartesian(cx, cy, r, startAngle)
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1'
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x} ${end.y}`
}

export default function VerdictHero({ score }) {
  const fused = score.fused_score
  const threshold = score.threshold
  const distance = fused - threshold

  const max = Math.max(Math.abs(distance), 0.1) * 1.5
  const minVal = threshold - max
  const maxVal = threshold + max

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
  const pct = clamp((fused - minVal) / (maxVal - minVal), 0, 1)

  const startAngle = -120
  const endAngle = 120
  const sweep = endAngle - startAngle
  const needleAngle = startAngle + pct * sweep

  const cx = 90
  const cy = 90
  const r = 70

  // compute threshold angle for split
  const thresholdPct = clamp((threshold - minVal) / (maxVal - minVal), 0, 1)
  const thresholdAngle = startAngle + thresholdPct * sweep

  // dominant branch
  let dominant = null
  if (Array.isArray(score.branch_scores)) {
    dominant = score.branch_scores.reduce((best, b) => {
      const contrib = Math.abs(b.score * b.fusion_weight)
      if (!best || contrib > best.contrib) return { name: b.branch, contrib }
      return best
    }, null)
  }

  const dominantLabel = dominant ? (BRANCH_LABELS[dominant.name] || dominant.name) : '—'

  const verdictClass = score.flagged ? 'flagged' : (score.explanation && score.explanation.borderline ? 'borderline' : 'safe')

  const needlePoint = polarToCartesian(cx, cy, r - 8, needleAngle)
  const pivot = { x: cx, y: cy + 10 }

  return (
    <div className="verdict-hero">
      <div style={{display:'flex',flexDirection:'column',gap:8}}>
        <div className={`verdict-badge ${score.flagged ? 'flagged' : 'safe'}`}>
          <span className="icon" aria-hidden>
            {score.flagged ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 2L3 5v6c0 5 3.8 9.74 9 11 5.2-1.26 9-6 9-11V5l-9-3z" stroke="currentColor" strokeWidth="1.2" fill="none"/><path d="M9.5 11.5l1.8 1.8L14.5 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 2L3 5v6c0 5 3.8 9.74 9 11 5.2-1.26 9-6 9-11V5l-9-3z" stroke="currentColor" strokeWidth="1.2" fill="none"/><path d="M9 12l2 2 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>
            )}
          </span>
          <span>{score.flagged ? 'Flagged' : 'Not flagged'}</span>
          <span style={{opacity:0.6,marginLeft:8,fontSize:13}}>ID: {score.transaction_id}</span>
        </div>

        <div style={{fontSize:13,color:'var(--text-muted)'}}>Top percentile: <span style={{fontFamily:'var(--font-mono)',marginLeft:6}}>{score.flagged_at_top_pct ?? '—'}</span></div>
      </div>

      <div className="gauge-wrap">
        <svg viewBox="0 0 180 120" width="220" height="150" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="gaugeGrad" x1="0%" x2="100%">
              <stop offset="0%" stopColor="var(--risk-warn)" />
              <stop offset="100%" stopColor="var(--risk-danger)" />
            </linearGradient>
          </defs>
          {/* neutral arc (start -> threshold) */}
          <path d={describeArc(cx, cy, r, startAngle, thresholdAngle)} stroke="#e6e6e6" strokeWidth="10" fill="none" strokeLinecap="round" />
          {/* danger/warn arc (threshold -> end) */}
          <path d={describeArc(cx, cy, r, thresholdAngle, endAngle)} stroke="url(#gaugeGrad)" strokeWidth="10" fill="none" strokeLinecap="round" />

          {/* needle */}
          <line x1={pivot.x} y1={pivot.y} x2={needlePoint.x} y2={needlePoint.y} stroke={score.flagged ? 'var(--risk-danger)' : (score.explanation && score.explanation.borderline ? 'var(--risk-warn)' : 'var(--risk-safe)')} strokeWidth={3} strokeLinecap="round" />
          <circle cx={pivot.x} cy={pivot.y} r={5} fill={score.flagged ? 'var(--risk-danger)' : (score.explanation && score.explanation.borderline ? 'var(--risk-warn)' : 'var(--risk-safe)')} />

          {/* threshold marker */}
          {(() => {
            const tpos = polarToCartesian(cx, cy, r + 4, thresholdAngle)
            return <circle cx={tpos.x} cy={tpos.y} r={3} fill="var(--text-secondary)" />
          })()}
        </svg>

        <div className={`gauge-value ${distance > 0 ? (score.flagged ? 'danger' : (score.explanation && score.explanation.borderline ? 'warn' : 'danger')) : 'safe'}`}>{fused.toFixed(4)}</div>
        <div style={{fontSize:12,color:'var(--text-muted)',marginTop:6}}>
          <div>Distance: <span style={{fontFamily:'var(--font-mono)'}}>{distance.toFixed(4)}</span></div>
          <div style={{marginTop:4}}>Dominant signal: <span style={{fontFamily:'var(--font-mono)',marginLeft:6}}>{dominantLabel}</span></div>
        </div>
      </div>
    </div>
  )
}
