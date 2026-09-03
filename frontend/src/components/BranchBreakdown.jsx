import React from 'react'

function Bar({ value, max = 1, color = '#0b74de' }) {
  const pct = Math.max(0, Math.min(1, value / max)) * 100
  return (
    <div className="bar-wrap">
      <div className="bar-bg"><div className="bar-fill" style={{ width: `${pct}%`, background: color }} /></div>
    </div>
  )
}

export default function BranchBreakdown({ branches }) {
  const sorted = [...branches].sort((a, b) => (b.score * b.fusion_weight) - (a.score * a.fusion_weight))
  return (
    <div className="branch-breakdown">
      <h3>Branch Contribution</h3>
      <div className="branch-list">
        {sorted.map(b => (
          <div className="branch-row" key={b.branch}>
            <div className="branch-name">{b.branch}</div>
            <div className="branch-meta">w={b.fusion_weight.toFixed(2)} s={b.score.toFixed(3)}</div>
            <Bar value={b.score * b.fusion_weight} max={1} color="#0b74de" />
          </div>
        ))}
      </div>
    </div>
  )
}
