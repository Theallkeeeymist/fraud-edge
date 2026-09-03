import React, { useEffect, useRef, useState } from 'react'
import VerdictHero from './components/VerdictHero'
import BranchBreakdown from './components/BranchBreakdown'
import { SAMPLE_TXN } from './sampleTransaction'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'

function parseJsonStatus(raw) {
  try {
    JSON.parse(raw)
    return { valid: true, message: 'Valid JSON — ready to score' }
  } catch (error) {
    return { valid: false, message: `Invalid JSON: ${error.message}` }
  }
}

export default function App() {
  const [health, setHealth] = useState(null)
  const [healthState, setHealthState] = useState('checking')
  const [loading, setLoading] = useState(false)
  const [reqJson, setReqJson] = useState(JSON.stringify(SAMPLE_TXN, null, 2))
  const [score, setScore] = useState(null)
  const [error, setError] = useState(null)
  const [selectedScenario, setSelectedScenario] = useState('sample')

  const healthControllerRef = useRef(null)
  const scoreControllerRef = useRef(null)
  const jsonStatus = parseJsonStatus(reqJson)

  const SCENARIOS = [
    { id: 'sample', label: `Sample txn · ${SAMPLE_TXN.transaction_id}`, data: SAMPLE_TXN },
  ]

  async function checkHealth() {
    if (healthControllerRef.current) {
      healthControllerRef.current.abort()
    }

    const controller = new AbortController()
    healthControllerRef.current = controller
    setHealthState('checking')

    try {
      const response = await fetch(`${API_BASE}/health`, { signal: controller.signal })
      if (!response.ok) {
        throw new Error(response.statusText || 'Health check failed')
      }
      const data = await response.json()
      setHealth(data)
      setHealthState('online')
    } catch (e) {
      if (e.name === 'AbortError') return
      setHealth(null)
      setHealthState('unreachable')
    }
  }

  useEffect(() => {
    checkHealth()
    return () => {
      if (healthControllerRef.current) {
        healthControllerRef.current.abort()
      }
      if (scoreControllerRef.current) {
        scoreControllerRef.current.abort()
      }
    }
  }, [])

  async function sendScore() {
    if (!jsonStatus.valid) return

    if (scoreControllerRef.current) {
      scoreControllerRef.current.abort()
    }

    const controller = new AbortController()
    scoreControllerRef.current = controller

    setLoading(true)
    setError(null)

    try {
      const body = JSON.parse(reqJson)
      const res = await fetch(`${API_BASE}/score`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      })

      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: res.statusText }))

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
      if (e.name === 'AbortError') return
      setError(e.message)
    } finally {
      if (scoreControllerRef.current?.signal === controller.signal) {
        scoreControllerRef.current = null
      }
      setLoading(false)
    }
  }

  const verdictMode = score
    ? score.flagged
      ? 'danger'
      : score.explanation && score.explanation.borderline
        ? 'warn'
        : 'neutral'
    : 'neutral'

  const statusText =
    healthState === 'checking'
      ? 'Checking…'
      : healthState === 'online'
        ? 'Online'
        : 'Unreachable'

  return (
    <div className="app-root">
      <header className="app-header">
        <h1>FraudEdge — Analyst Dashboard</h1>

        <button
          type="button"
          className={`health-strip ${healthState}`}
          onClick={checkHealth}
          aria-label="Re-check model health"
        >
          <span className="health-item">
            <span className="label">ROC-AUC</span>
            <span className="value">{health ? (health.model_roc_auc_holdout ?? 'n/a') : 'n/a'}</span>
          </span>
          <span className={`health-status ${healthState}`}>{statusText}</span>
        </button>
      </header>

      <main className="app-main">
        <div className="card request-card">
          <div className="panel-header">
            <h2>Score request</h2>
            <code>POST {API_BASE}/score</code>
          </div>

          {SCENARIOS.length > 1 && (
            <div className="scenario-row">
              {SCENARIOS.map((s) => (
                <button
                  key={s.id}
                  type="button"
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
          )}

          <textarea
            value={reqJson}
            onChange={(e) => setReqJson(e.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault()
                sendScore()
              }
            }}
            className="json-editor"
            spellCheck={false}
          />

          <div className={`validation-row ${jsonStatus.valid ? 'valid' : 'invalid'}`}>
            {jsonStatus.message}
          </div>

          <div className="row">
            <button
              type="button"
              className="ghost"
              onClick={() => {
                setReqJson(JSON.stringify(SAMPLE_TXN, null, 2))
                setSelectedScenario('sample')
              }}
            >
              Load sample
            </button>

            <button
              type="button"
              className="primary"
              onClick={sendScore}
              disabled={loading || !jsonStatus.valid}
            >
              {loading ? 'Scoring…' : 'Score transaction'}
            </button>
          </div>

          {error && <div className="error">{error}</div>}
        </div>

        <div
          className={`card result-card ${
            score
              ? score.flagged
                ? 'flagged'
                : score.explanation && score.explanation.borderline
                  ? 'borderline'
                  : ''
              : ''
          }`}
        >
          <h2>Result</h2>

          {score ? (
            <>
              <VerdictHero score={score} />
              <BranchBreakdown branches={score.branch_scores} mode={verdictMode} />

              {score.explanation === null && (
                <div className="muted inline-note">
                  Not borderline — no second opinion was requested.
                </div>
              )}

              {score.explanation && (
                <div className={`card explanation callout ${score.explanation.borderline ? 'borderline' : ''}`}>
                  {score.explanation.borderline && (
                    <div className="verdict-badge flagged inline-badge">
                      <span>Borderline — review recommended</span>
                    </div>
                  )}

                  {score.explanation.explanation && (
                    <div className="explain-text">{score.explanation.explanation}</div>
                  )}

                  {score.explanation.llm_error && (
                    <div className="muted error-inline">
                      LLM error: {score.explanation.llm_error}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="empty-state">
              <svg className="ghost-gauge" width="72" height="48" viewBox="0 0 180 120" xmlns="http://www.w3.org/2000/svg">
                <path d="M10 90 A80 80 0 0 1 170 90" stroke="var(--text-muted)" strokeWidth="8" fill="none" strokeLinecap="round" />
                <circle cx="90" cy="90" r="4" fill="var(--text-muted)" />
              </svg>
              <div className="empty-copy">Pick a scenario and score it to see a live verdict.</div>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}