# FraudEdge

An unsupervised fraud-spike detector built for the Razorpay AI Risk Manager Buildathon, adapted from ongoing IEEE-CIS autoencoder research. It scores transactions without ever training on labeled fraud examples, and pairs that with an LLM second-opinion layer that explains borderline scores in plain language — without inventing details the model never observed.

Full write-up of what it solves is in [docs/project-objectives.md](docs/project-objectives.md).

---

## What this is

Merchants can't review every transaction manually, and reviewing none is costly. FraudEdge learns what a "normal" transaction looks like from legitimate transactions only, then flags anomalies via reconstruction error across seven specialized autoencoder branches, fused into a single score. Rather than one accuracy number, it reports an honest operating table — precision and recall at several review-capacity levels — so a merchant can pick the tradeoff that fits their actual review capacity.

Measured result (real, time-based, leakage-checked holdout of IEEE-CIS transaction data): ROC-AUC 0.744, PR-AUC 0.089. At a 10%-of-transactions review budget: ~29% recall, ~11% precision.

---

## Architecture

```text
Raw IEEE-CIS data (transaction + identity tables)
        │
        ▼
Merge on TransactionID, split STRICTLY BY TIME
  (earlier 80% = train, later 20% = held-out test)
        │
        ▼
Leakage-free null handling + feature engineering
  (sparsity pruning, missingness flags, robust imputation,
   per-card spend aggregates, velocity/recency features,
   frequency-encoded identity fields — all fit on train only)
        │
        ▼
7-branch autoencoder ensemble, trained on NON-FRAUD-ONLY
  rows from the training window:
    V        — engineered transaction-detail features (PCA-compressed)
    V_raw    — same features, uncompressed
    D        — time-since-event patterns
    MC       — count / match-flag patterns
    ID       — identity + device fingerprint (frequency-encoded)
    Velocity — spend velocity / recency
    Other    — remaining transaction-level signals
        │
        ▼
Fusion: per-branch reconstruction error normalized (StandardScaler),
  combined via weights tuned on a VALIDATION slice carved from the
  held-out window — kept separate from the FINAL HOLDOUT slice used
  to report every headline metric
        │
        ▼
Trained models + preprocessing artifacts exported
        │
        ▼
FastAPI backend loads everything once, reproduces the exact
  training-time feature pipeline for a single incoming transaction
        │
        ├─► score outside the "borderline band" → done
        │
        └─► score inside the borderline band →
              LangChain + Groq LLM gives a strictly-scoped,
              feature-group-level second opinion
        │
        ▼
React dashboard: verdict, per-branch contribution breakdown,
  LLM explanation (when present) — human analyst makes the final call
```

### Why time-based splitting, specifically

Fraud patterns drift over time. A random train/test split would let the model implicitly see transactions from the same time period it's later evaluated on, overstating real-world performance. Splitting by TransactionDT makes the held-out set behave like genuinely unseen future data — the same standard the model would face in production.

### Why two holdout slices, not one

The autoencoders' fusion weights are chosen by grid-searching ROC-AUC — which means that search step uses labels, unlike the model training itself. Doing that search against the same set the final metrics are reported on would leak the search's own bias into the headline numbers. The held-out window is split into a validation slice (weights tuned here) and a final holdout slice (every reported metric comes from here, untouched by the search).

### Why the LLM is called selectively, not on every transaction

The fused score is most informative at the extremes and noisiest in the middle — exactly where a human reviewer would also be unsure. The "borderline band" is derived directly from the model's own operating-point thresholds (between the 5%-flagged and 10%-flagged cutoffs), so the LLM only runs where a second opinion genuinely earns its cost, not proportional to transaction volume.

---

## Project structure

```text
fraud-edge/
├── backend/
│   └── app/
│       ├── main.py          FastAPI app: GET /health, POST /score
│       ├── inference.py     FraudDetector — loads 7 models + preprocessing,
│       │                    reproduces training-time feature engineering
│       │                    for a single transaction
│       ├── explain.py       BorderlineExplainer — LangChain + Groq,
│       │                    only called for borderline scores
│       ├── schemas.py       Pydantic request/response models
│       └── config.py        Paths, model name, LLM enable/disable
│
├── model_artifacts/         Trained checkpoint (not committed — see below)
│   ├── autoencoder_{V,V_raw,D,MC,ID,Velocity,Other}.keras
│   ├── preprocessing.pkl    Scalers, PCA, per-card frequency/aggregation
│   │                        lookups, per-branch score normalizers
│   └── metrics_summary.json Real measured ROC-AUC/PR-AUC/operating points
│
├── frontend/                React + Vite analyst dashboard
│   └── src/
│       ├── App.jsx
│       └── components/
│           ├── VerdictHero.jsx       score-vs-threshold visualization
│           └── BranchBreakdown.jsx   per-branch contribution bars
│
├── notebooks/                Training/EDA notebooks (Kaggle)
├── data/                     train.csv / test.csv (pre-split, not committed)
├── docs/                     Project objectives, design notes, references
├── .env                      GROQ_API_KEY (not committed)
├── README.md                 Project overview
└── requirements.txt          Backend dependency manifest (if used in your environment)
```

---

## Setup

### 1. Backend

```bash
cd backend/app
python -m venv .venv && source .venv/bin/activate
pip install fastapi uvicorn tensorflow scikit-learn pandas numpy \
            langchain-groq python-dotenv pydantic
```

Create `.env` at the project root (two levels above `backend/app/`):

```bash
GROQ_API_KEY=your_key_here
```

Place the trained checkpoint at `model_artifacts/` (sibling of `backend/`) — see [Model artifacts](#model-artifacts) below if you need to train it yourself.

Run:

```bash
uvicorn main:app --reload
```

Verify:

```bash
curl http://localhost:8000/health
```

Expected shape:

```json
{
  "status": "ok",
  "branches_loaded": 7,
  "branches_expected": 7,
  "llm_configured": true,
  "model_roc_auc_holdout": 0.7443153314199873
}
```

If `llm_configured` is `false`, confirm `GROQ_API_KEY` is set and readable from wherever you launch `uvicorn` — `main.py` searches for `.env` in the app directory and one/two levels up.

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

Set the backend URL if it's not on the default port:

```bash
VITE_API_BASE_URL=http://localhost:8000
```

### 3. Score a transaction

Via Swagger UI at `http://localhost:8000/docs`, or:

```bash
curl -X POST http://localhost:8000/score \
  -H "Content-Type: application/json" \
  -d @path/to/transaction.json
```

A `TransactionIn` payload mirrors the raw IEEE-CIS column layout: standard top-level fields (`TransactionID`, `TransactionAmt`, `card1`-`card6`, `addr1`/`addr2`, email domains, device info) plus wide column groups keyed by original name — `C` (C1-C14), `D` (D1-D15), `V` (V1-V339), `M` (M1-M9), `id` (id_01-id_38). See `backend/app/schemas.py` for the exact shape.

---

## Model artifacts

The trained checkpoint (`model_artifacts/`) is not committed — it's ~600KB across 7 Keras files plus `preprocessing.pkl`, and needs to be reproduced by re-running the training pipeline (`notebooks/` or the equivalent continuation pipeline) against the real IEEE-CIS dataset:

1. Download `train_transaction.csv` + `train_identity.csv` from the [IEEE-CIS Fraud Detection](https://www.kaggle.com/competitions/ieee-fraud-detection) competition.

2. Run the null-handling notebook — produces leakage-free, time-split `train.csv` (non-fraud only) and `test.csv` (both classes, real labels).

3. Run the training pipeline — produces `model_artifacts/` with all 7 `.keras` files, `preprocessing.pkl`, and `metrics_summary.json`.

4. Point `backend/app/config.py`'s `MODEL_ARTIFACTS_DIR` (or the `MODEL_ARTIFACTS_DIR` env var) at the resulting folder.

A note on reproducibility: `preprocessing.pkl` must include `agg_maps`, `freq_maps`, and `score_scalers` — these are the per-card lookup tables and per-branch score normalizers computed during training that a live inference request needs to reproduce the exact training-time feature pipeline for a single new transaction. Older training runs may be missing these; `inference.py` detects this at startup, logs a loud warning, and falls back to approximate defaults rather than failing silently — check `GET /health` and the three `using_fallback_*` fields in a `/score` response to confirm a checkpoint is complete.

---

## Design decisions worth knowing about

- Unsupervised by design, not by necessity. The autoencoders never see fraud labels during training — only non-fraud transactions, so the model learns "normal" and flags deviations from it. This matches the buildathon's fraud-spike detector framing and prior research this project builds on.

- Reported metrics are honest about a modest ceiling. ~29% recall at a 10% review budget is a real, measured number, not a headline figure picked to look good — the full precision/recall table at every review-capacity level (0.5%–10%) is reported so the tradeoff stays visible rather than hidden behind one confident-looking cutoff.

- One branch (ID) does most of the work. The identity/device frequency-encoded branch shows the largest, most consistent fraud/non-fraud separation across every evaluation run; the other six branches individually show little standalone signal but were confirmed — via ablation, not assumption — to still improve the fused result over an ID-only baseline.

- The LLM never invents specifics. Its prompt is explicitly constrained to describe which feature groups looked unusual ("identity and device features"), never concrete real-world claims ("device fingerprint mismatch," "unusual location") that weren't actually part of its input — verified against the live API, not just written into the prompt and assumed to hold.

- Defense-only. Nothing in the model, the API, or the LLM layer is capable of generating fraud-evasion guidance, fabricated evidence, or attack content — the explanation layer only restates and rephrases facts the detector already computed.
