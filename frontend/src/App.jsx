import React, { useEffect, useState } from 'react'
import VerdictHero from './components/VerdictHero'
import BranchBreakdown from './components/BranchBreakdown'
import { SAMPLE_TXN } from './sampleTransaction'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'

export default function App() {
  const [health, setHealth] = useState(null)
  const [loading, setLoading] = useState(false)
  const [reqJson, setReqJson] = useState(JSON.stringify(SAMPLE_TXN, null, 2))
  const [score, setScore] = useState(null)
  const [error, setError] = useState(null)
  const [selectedScenario, setSelectedScenario] = useState('sample')

  // small scenario list sourced from existing sample data in repo
  const SCENARIOS = [
    { id: 'sample', label: `Sample txn · ${SAMPLE_TXN.transaction_id}`, data: SAMPLE_TXN },
  ]

  useEffect(() => {
    fetch(`${API_BASE}/health`).then(r => r.json()).then(setHealth).catch(() => setHealth(null))
  }, [])

  async function sendScore() {
    setLoading(true)
    setError(null)
    setScore(null)
    try {
      const body = JSON.parse(reqJson)
      const res = await fetch(`${API_BASE}/score`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: res.statusText }))
        // FastAPI's `detail` is a plain string for most errors (e.g. our own
        // HTTPException calls), but for a 422 validation error it's an ARRAY
        // of {loc, msg, type} objects instead. `new Error(arrayOfObjects)`
        // stringifies each element via toString(), which for a plain object
        // is the literal text "[object Object]" -- that's exactly what was
        // showing up in the UI. Normalize both shapes into one readable
        // string before throwing.
        let message = res.statusText
        if (typeof err.detail === 'string') {
          message = err.detail
        } else if (Array.isArray(err.detail)) {
          message = err.detail
            .map((d) => {
              const field = Array.isArray(d.loc) ? d.loc.join('.') : d.loc
              return `${field}: ${d.msg}`
            })
            .join('; ')
        }
        throw new Error(message)
      }
      const data = await res.json()
      setScore(data)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="app-root">
      <header className="app-header">
        <h1>FraudEdge — Analyst Dashboard</h1>
        <div className="health-strip">
          <div className="health-item">
            <div className="label">ROC-AUC</div>
            <div className="value">{health ? (health.model_roc_auc_holdout ?? 'n/a') : 'n/a'}</div>
          </div>
          <div className="health-item">
            <div className="label">Precision @10%</div>
            <div className="value">{/* TODO: wire to /health once backend exposes these */}0.00</div>
          </div>
          <div className="health-item">
            <div className="label">Recall @10%</div>
            <div className="value">{/* TODO: wire to /health once backend exposes these */}0.00</div>
          </div>
        </div>
      </header>

      <main className="app-main">
        <section className="left">
          <div className="card">
            <h2>Score Request</h2>
            <div className="scenario-row">
              {SCENARIOS.map(s => (
                <button
                  key={s.id}
                  className={`scenario-pill ${selectedScenario === s.id ? 'active' : ''}`}
                  onClick={() => {
                    setReqJson(JSON.stringify(s.data, null, 2))
                    setSelectedScenario(s.id)
                  }}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <details>
              <summary>Edit raw JSON</summary>
              <textarea value={reqJson} onChange={e => setReqJson(e.target.value)} className="json-editor" />
            </details>

            <div className="row">
              <button className="ghost" onClick={() => { setReqJson(JSON.stringify(SAMPLE_TXN, null, 2)); setSelectedScenario('sample') }}>Load sample</button>
              <button className="primary" onClick={sendScore} disabled={loading}>{loading ? 'Scoring…' : 'Send'}</button>
            </div>
            {error && <div className="error">{error}</div>}
          </div>
        </section>

        <section className="right">
          <div className={`card result-card ${score ? (score.flagged ? 'flagged' : (score.explanation && score.explanation.borderline ? 'borderline' : '')) : ''}`}>
            <h2>Result</h2>
            {score ? (
              <>
                <VerdictHero score={score} />
                <BranchBreakdown branches={score.branch_scores} />
                <div className={`card explanation callout ${score.explanation && score.explanation.borderline ? 'borderline' : ''}`}>
                  <h3>AI second opinion</h3>
                  {score.explanation ? (
                    <>
                      {score.explanation.borderline && (
                        <div className="verdict-badge flagged" style={{ display: 'inline-flex', marginBottom: 8 }}>
                          <span style={{ fontWeight: 700 }}>Borderline — review recommended</span>
                        </div>
                      )}
                      <div className="explain-text">{score.explanation.explanation}</div>
                      {score.explanation.llm_error && (
                        <div className="muted" style={{ marginTop: '8px' }}>
                          LLM error: {score.explanation.llm_error}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="muted">
                      Not borderline — no second opinion requested for this transaction.
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="empty-state">
                <svg className="ghost-gauge" width="72" height="48" viewBox="0 0 180 120" xmlns="http://www.w3.org/2000/svg">
                  <path d="M10 90 A80 80 0 0 1 170 90" stroke="#cfcfcf" strokeWidth="8" fill="none" strokeLinecap="round"/>
                  <circle cx="90" cy="90" r="4" fill="#cfcfcf"/>
                </svg>
                <div>
                  <div style={{fontSize:14,color:'var(--text-muted)'}}>Pick a scenario and score it to see a live verdict.</div>
                </div>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  )
}