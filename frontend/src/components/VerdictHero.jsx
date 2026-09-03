import React from 'react'
import ScoreDistanceChart from './ScoreDistanceChart'

export default function VerdictHero({ score }) {
  const over = score.fused_score - score.threshold
  return (
    <div className="verdict-hero">
      <div className={`verdict ${score.flagged ? 'flagged' : 'safe'}`}>
        <div className="verdict-text">{score.flagged ? 'FLAGGED' : 'NOT FLAGGED'}</div>
        <div className="meta">ID: {score.transaction_id}</div>
      </div>
      <div className="metrics">
        <div>Score: <strong>{score.fused_score.toFixed(4)}</strong></div>
        <div>Threshold: <strong>{score.threshold.toFixed(4)}</strong></div>
        <div>Top%: <strong>{score.flagged_at_top_pct}</strong></div>
      </div>
      <ScoreDistanceChart fused={score.fused_score} threshold={score.threshold} />
    </div>
  )
}
