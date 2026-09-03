import React, { useMemo } from 'react'
import { contributionOf, dominantBranch, rankBranches } from '../lib/branches'

function safeNumber(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function formatSigned(value, digits = 4) {
  const n = safeNumber(value, 0)
  const sign = n < 0 ? '-' : '+'
  return `${sign}${Math.abs(n).toFixed(digits)}`
}

export default function BranchBreakdown({ branches = [], mode = 'neutral' }) {
  const entries = useMemo(() => rankBranches(branches), [branches])
  const topDriver = dominantBranch(entries)
  const maxAbs = useMemo(() => {
    if (!entries.length) return 1
    return Math.max(...entries.map((b) => Math.abs(contributionOf(b))))
  }, [entries])

  return (
    <div className="branch-breakdown">
      <h3>Branch contribution</h3>

      <div className="branch-list">
        {entries.map((b) => {
          const contribution = contributionOf(b)
          const ratio = maxAbs === 0 ? 0 : Math.abs(contribution) / maxAbs
          const isTop = topDriver && b.branch === topDriver.branch

          return (
            <div key={b.branch} className={`branch-row ${isTop ? 'dominant' : ''}`}>
              <div className="branch-name-cell">
                <span>{b.branch}</span>
                {isTop && <span className="top-driver-tag">Top driver</span>}
              </div>

              <div className="branch-stat mono">{safeNumber(b.score, 0).toFixed(4)}</div>
              <div className="branch-stat mono">{safeNumber(b.fusion_weight, 0).toFixed(4)}</div>
              <div className="branch-stat mono">{formatSigned(contribution)}</div>

              <div className="bar-wrap">
                <div
                  className={`bar-fill ${mode}`}
                  style={{
                    width: `${Math.max(0, Math.min(100, ratio * 100))}%`,
                    opacity: 0.35 + ratio * 0.65,
                  }}
                />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
