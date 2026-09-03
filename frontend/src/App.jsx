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
        <div className="health-pill">{health ? `OK • ROC ${health.model_roc_auc_holdout ?? 'n/a'}` : 'Health unknown'}</div>
      </header>

      <main className="app-main">
        <section className="left">
          <div className="card">
            <h2>Score Request</h2>
            <textarea value={reqJson} onChange={e => setReqJson(e.target.value)} className="json-editor" />
            <div className="row">
              <button onClick={() => setReqJson(JSON.stringify(SAMPLE_TXN, null, 2))}>Load sample</button>
              <button onClick={sendScore} disabled={loading}>{loading ? 'Scoring…' : 'Send'}</button>
            </div>
            {error && <div className="error">{error}</div>}
          </div>
        </section>

        <section className="right">
          <div className="card">
            <h2>Result</h2>
            {score ? (
              <>
                <VerdictHero score={score} />
                <BranchBreakdown branches={score.branch_scores} />
                <div className="card explanation">
                  <h3>AI second opinion</h3>
                  {score.explanation ? (
                    <>
                      {score.explanation.borderline && (
                        <div
                          style={{
                            display: 'inline-block',
                            marginBottom: '8px',
                            padding: '4px 8px',
                            borderRadius: '999px',
                            background: '#fff7e6',
                            color: '#9a5b00',
                            border: '1px solid #f4d39a',
                            fontSize: '11px',
                            fontWeight: 700,
                            letterSpacing: '0.05em',
                          }}
                        >
                          BORDERLINE — REVIEW RECOMMENDED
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
              <div className="muted">No score yet</div>
            )}
          </div>
        </section>
      </main>
    </div>
  )
}