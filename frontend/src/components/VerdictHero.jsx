import React from 'react'
import { BRANCH_INFO, dominantBranch } from '../lib/branches'

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function safeNumber(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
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
  const fused = safeNumber(score?.fused_score, 0)
  const threshold = safeNumber(score?.threshold, 0)
  const distance = fused - threshold

  const halfWindow = Math.max(0.5, Math.abs(fused - threshold) * 2)
  const domainMin = threshold - halfWindow
  const domainMax = threshold + halfWindow
  const pct = clamp((fused - domainMin) / (domainMax - domainMin), 0, 1)

  const startAngle = -120
  const endAngle = 120
  const sweep = endAngle - startAngle
  const needleAngle = startAngle + pct * sweep

  const cx = 90
  const cy = 90
  const r = 70

  const thresholdPct = 0.5
  const thresholdAngle = startAngle + thresholdPct * sweep

  const branches = Array.isArray(score?.branch_scores) ? score.branch_scores : []
  const dominant = dominantBranch(branches)
  const dominantLabel = dominant ? dominant.branch : '—'
  const dominantInfo = dominant ? BRANCH_INFO[dominant.branch] : null

  const needleStroke =
    score?.flagged
      ? 'var(--risk-danger)'
      : score?.explanation && score.explanation.borderline
        ? 'var(--risk-warn)'
        : 'var(--risk-safe)'

  const needlePoint = polarToCartesian(cx, cy, r - 8, needleAngle)
  const pivot = { x: cx, y: cy }
  const valueClass = score?.flagged ? 'danger' : score?.explanation?.borderline ? 'warn' : 'safe'

  return (
    <div className="verdict-hero">
      <div className="hero-head">
        <div className={`verdict-badge ${score.flagged ? 'flagged' : 'safe'}`}>
          <span className="icon" aria-hidden>
            {score.flagged ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M12 2L3 5v6c0 5 3.8 9.74 9 11 5.2-1.26 9-6 9-11V5l-9-3z" stroke="currentColor" strokeWidth="1.2" fill="none" />
                <path d="M9.5 11.5l1.8 1.8L14.5 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M12 2L3 5v6c0 5 3.8 9.74 9 11 5.2-1.26 9-6 9-11V5l-9-3z" stroke="currentColor" strokeWidth="1.2" fill="none" />
                <path d="M9 12l2 2 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </span>
          <span>{score.flagged ? 'Flagged' : 'Not flagged'}</span>
          <span className="transaction-id">ID: {score.transaction_id}</span>
        </div>

        <div className="hero-stat-row">
          <span className="stat-label">Top percentile</span>
          <span className="mono">{score.flagged_at_top_pct ?? '—'}</span>
        </div>
      </div>

      <div className="gauge-wrap">
        <svg viewBox="0 0 180 120" width="220" height="150" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="gaugeGrad" x1="0%" x2="100%">
              <stop offset="0%" stopColor="var(--risk-warn)" />
              <stop offset="100%" stopColor="var(--risk-danger)" />
            </linearGradient>
          </defs>

          <path
            d={describeArc(cx, cy, r, startAngle, thresholdAngle)}
            stroke="var(--bg-track)"
            strokeWidth="10"
            fill="none"
            strokeLinecap="round"
          />

          <path
            d={describeArc(cx, cy, r, thresholdAngle, endAngle)}
            stroke="url(#gaugeGrad)"
            strokeWidth="10"
            fill="none"
            strokeLinecap="round"
          />

          <line
            x1={pivot.x}
            y1={pivot.y}
            x2={needlePoint.x}
            y2={needlePoint.y}
            stroke={needleStroke}
            strokeWidth={3}
            strokeLinecap="round"
          />
          <circle cx={pivot.x} cy={pivot.y} r={5} fill={needleStroke} />

          {(() => {
            const tpos = polarToCartesian(cx, cy, r + 4, thresholdAngle)
            return <circle cx={tpos.x} cy={tpos.y} r={3} fill="var(--text-secondary)" />
          })()}

          <text x="14" y="108" className="gauge-label">{domainMin.toFixed(2)}</text>
          <text x="152" y="108" className="gauge-label">{domainMax.toFixed(2)}</text>
        </svg>

        <div className={`gauge-value ${valueClass}`}>{fused.toFixed(4)}</div>

        <div className="gauge-meta">
          <div>
            Distance:
            <span className="mono">{distance.toFixed(4)}</span>
          </div>
          <div>
            Dominant signal:
            <span
              className="mono"
              title={dominantInfo?.description ? `${dominantLabel}: ${dominantInfo.description}` : dominantLabel}
            >
              {dominantLabel}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
