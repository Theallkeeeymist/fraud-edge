"""
main.py -- FastAPI app exposing the fraud-detection pipeline.

Startup loads the 7-branch autoencoder checkpoint and (if GROQ_API_KEY is
set) the LLM explainer ONCE, not per-request -- loading Keras models is
slow and must not happen on every call.

Endpoints:
  GET  /health        -- confirms artifacts loaded, LLM configured or not
  POST /score         -- score a single transaction, with optional LLM
                          second-opinion for borderline scores
"""
import logging
import sys
from contextlib import asynccontextmanager
from pathlib import Path

# Ensure this file's own directory is importable regardless of HOW this app
# is launched. `python main.py` puts this directory on sys.path
# automatically; `uvicorn main:app` does NOT always do so (it depends on the
# reloader's working directory), which caused a real "ModuleNotFoundError:
# No module named 'config'" when running via uvicorn --reload. Adding it
# explicitly here makes `import config` / `import inference` etc. work the
# same way no matter which of the two launch methods is used.
sys.path.insert(0, str(Path(__file__).resolve().parent))

# Load .env BEFORE importing config, since config.py reads GROQ_API_KEY (via
# explain.py) and MODEL_ARTIFACTS_DIR from the environment at import time.
# python-dotenv's default load_dotenv() searches the current working
# directory upward, which works if you run uvicorn from backend/app/ and
# .env sits at the project root two levels up -- but relying on that search
# behavior is fragile, so this looks in a couple of likely spots explicitly.
try:
    from dotenv import load_dotenv
    _here = Path(__file__).resolve().parent
    for _candidate in [_here / ".env", _here.parent / ".env", _here.parent.parent / ".env"]:
        if _candidate.exists():
            load_dotenv(_candidate)
            break
    else:
        load_dotenv()  # fall back to python-dotenv's default search
except ImportError:
    pass  # python-dotenv not installed -- GROQ_API_KEY must be set some other way

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

import config
from inference import FraudDetector, BRANCH_ORDER
from schemas import TransactionIn, ScoreOut, BranchScore, ExplanationOut, HealthOut

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("fraud_api")

# Populated at startup, in the lifespan handler below.
detector: FraudDetector | None = None
explainer = None  # BorderlineExplainer, only if LLM_ENABLED


@asynccontextmanager
async def lifespan(app: FastAPI):
    global detector, explainer

    logger.info(f"Loading model artifacts from {config.ARTIFACTS_DIR}")
    detector = FraudDetector(str(config.ARTIFACTS_DIR))

    if config.LLM_ENABLED:
        from explain import BorderlineExplainer
        explainer = BorderlineExplainer(str(config.ARTIFACTS_DIR), model_name=config.GROQ_MODEL_NAME)
        logger.info("LLM second-pass explainer enabled (GROQ_API_KEY set)")
    else:
        logger.warning(
            "GROQ_API_KEY not set -- /score will still work, but every "
            "response's 'explanation' field will be null, even for "
            "borderline scores. Set GROQ_API_KEY in your .env to enable it."
        )

    yield  # app runs

    logger.info("Shutting down")


app = FastAPI(
    title="Fraud Detection API",
    description="7-branch autoencoder fraud scorer with an LLM second-opinion layer for borderline cases.",
    version="1.0.0",
    lifespan=lifespan,
)

# Permissive CORS for local frontend development. Tighten allow_origins to
# your actual frontend's origin before deploying anywhere real.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health", response_model=HealthOut)
def health():
    if detector is None:
        raise HTTPException(status_code=503, detail="Model not loaded yet")
    loaded = sum(m is not None for m in detector.models.values())
    return HealthOut(
        status="ok",
        branches_loaded=loaded,
        branches_expected=len(BRANCH_ORDER),
        llm_configured=config.LLM_ENABLED,
        model_roc_auc_holdout=detector.metrics_summary.get("roc_auc_holdout", -1.0),
    )


@app.post("/score", response_model=ScoreOut)
def score_transaction(txn: TransactionIn):
    if detector is None:
        raise HTTPException(status_code=503, detail="Model not loaded yet")

    flat_txn = txn.to_flat_dict()
    card_history = txn.card_history.model_dump() if txn.card_history else None

    try:
        result = detector.score(flat_txn, card_history=card_history)
    except Exception as e:
        logger.exception("Scoring failed")
        raise HTTPException(status_code=500, detail=f"Scoring failed: {e}")

    explanation = None
    if explainer is not None:
        try:
            exp = explainer.maybe_explain(result)
            if exp is not None:
                explanation = ExplanationOut(
                    borderline=exp["borderline"],
                    explanation=exp["explanation"],
                    llm_error=exp.get("llm_error"),
                )
        except Exception as e:
            # An LLM failure must never take down a scoring request -- the
            # fused_score/flagged decision is the load-bearing part of the
            # response; the explanation is a best-effort addition on top.
            logger.error(f"Explanation layer failed, continuing without it: {e}")
            explanation = ExplanationOut(
                borderline=True,
                explanation="Automated explanation unavailable due to an internal error.",
                llm_error=str(e),
            )

    return ScoreOut(
        transaction_id=result["transaction_id"],
        fused_score=result["fused_score"],
        flagged=result["flagged"],
        flagged_at_top_pct=result["flagged_at_top_pct"],
        threshold=result["threshold"],
        branch_scores=[
            BranchScore(
                branch=name,
                score=result["branch_scores"][name],
                fusion_weight=result["fusion_weights"][name],
            )
            for name in BRANCH_ORDER
        ],
        using_fallback_agg_maps=result["using_fallback_agg_maps"],
        using_fallback_freq_maps=result["using_fallback_freq_maps"],
        using_fallback_score_scalers=result["using_fallback_score_scalers"],
        explanation=explanation,
    )