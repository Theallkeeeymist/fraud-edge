import React from 'react'

export default function ScoreDistanceChart({ fused, threshold, width = 300 }) {
  const distance = fused - threshold
  const max = Math.max(Math.abs(distance), 0.1) * 1.5
  const pct = (distance / max) * 50 + 50 // center at 50
  const color = distance >= 0 ? '#d64545' : '#2e8b57'
  return (
    <div className="distance-chart" style={{ width }}>
      <div className="scale">
        <div className="tick left">{(threshold - max).toFixed(3)}</div>
        <div className="tick mid">{threshold.toFixed(3)}</div>
        <div className="tick right">{(threshold + max).toFixed(3)}</div>
      </div>
      <div className="track">
        <div className="zero-line" style={{ left: '50%' }} />
        <div className="marker" style={{ left: `${pct}%`, background: color }} />
      </div>
      <div className="legend">Distance: <strong style={{ color }}>{distance.toFixed(4)}</strong></div>
    </div>
  )
}
