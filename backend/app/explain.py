"""
explain.py -- LLM-based second-pass reviewer for borderline fraud scores.

Design: the autoencoder fusion score from inference.py is decisive at the
extremes (very low = confidently normal, very high = confidently anomalous)
but noisiest in the middle -- exactly where a human reviewer would also be
unsure. Rather than calling an LLM on every transaction (expensive, and
adds nothing where the model is already confident), this module only
engages the LLM for transactions whose fused_score falls in a "borderline
band" derived from the training run's own operating-point thresholds
(model_artifacts/metrics_summary.json) -- concretely, between the 5%-flagged
and 10%-flagged thresholds, where precision/recall are both weak and the
model itself is effectively guessing.

This makes the LLM a cheap, targeted SECOND OPINION on the cases the
autoencoder is least sure about, not a blanket explainer -- and keeps API
cost proportional to genuine ambiguity rather than transaction volume.

IMPORTANT (defense-only constraint): the LLM only ever explains a score
that inference.py already computed. It never re-derives a fraud decision
from raw transaction data, never sees full V/D column values (only branch-
level summary scores), and never generates content that could double as
guidance for evading detection (e.g. it is not told the exact threshold
values or fusion weights in its prompt -- only which branches were most
anomalous, in relative terms).
"""
import json
import logging
import os
from pathlib import Path
from typing import Optional

logger = logging.getLogger("fraud_explain")

BRANCH_DESCRIPTIONS = {
    "V": "engineered transaction-detail features (compressed via PCA)",
    "V_raw": "engineered transaction-detail features (uncompressed)",
    "D": "time-since-event features",
    "MC": "count and match-flag features",
    "ID": "identity and device features",
    "Velocity": "spending velocity/recency features",
    "Other": "other transaction-level features",
}
# NOTE: these are literal, factual names for feature GROUPS the autoencoder
# was trained on -- not claims about what specifically is wrong with a given
# transaction. "identity and device features" being unusual means: the
# columns in that group (card/id_* frequency encodings) produced high
# reconstruction error. It does NOT mean the system detected a location
# mismatch, a new merchant, a specific device swap, or any other concrete
# real-world fact -- the LLM must not invent those. The prompt below is
# written to enforce that distinction explicitly, since without it the LLM
# will plausibly guess specifics ("device fingerprint doesn't match",
# "unusual merchant location") that were never actually observed, only
# inferred from a broad, uninterpretable feature-group score.


class BorderlineExplainer:
    """
    Wraps a LangChain + Groq chat model. Call .maybe_explain(score_result)
    with the dict returned by inference.FraudDetector.score(). Returns None
    immediately (no API call) if the score isn't in the borderline band.
    """

    def __init__(self, artifacts_dir: str, model_name: str = "openai/gpt-oss-120b"):
        # llama-3.3-70b-versatile was deprecated by Groq on 2026-06-17 --
        # openai/gpt-oss-120b is their recommended replacement for
        # general-purpose workloads like this one. If you hit a 404
        # "model_not_found" again in the future, check
        # https://console.groq.com/docs/models for the current list --
        # Groq's free/developer-tier model lineup changes over time.
        self.artifacts_dir = Path(artifacts_dir)
        self._load_borderline_band()
        self._llm = None
        self._model_name = model_name
        # Lazy-init: don't require GROQ_API_KEY to be set just to import this
        # module or run inference without ever hitting the borderline band.

    def _load_borderline_band(self):
        with open(self.artifacts_dir / "metrics_summary.json") as f:
            metrics = json.load(f)
        op_points = metrics["operating_points_holdout"]
        # Borderline = between the 5%-flagged and 10%-flagged thresholds.
        # Below the 5% threshold: model is fairly confident it's normal.
        # Above the 10% threshold: model is fairly confident it's anomalous.
        # Between them: precision/recall are both weak (see metrics_summary
        # .json -- 5%: precision 0.108, 10%: precision 0.110, barely
        # different from each other) -- this band is where the fused score
        # carries the least information, and a second opinion is most useful.
        self.band_low = op_points["10"]["threshold"]
        self.band_high = op_points["5"]["threshold"]
        logger.info(
            f"Borderline band for LLM second-pass: [{self.band_low:.4f}, {self.band_high:.4f}]"
        )

    def _in_borderline_band(self, fused_score: float) -> bool:
        return self.band_low <= fused_score <= self.band_high

    def _get_llm(self):
        if self._llm is None:
            from langchain_groq import ChatGroq

            api_key = os.environ.get("GROQ_API_KEY")
            if not api_key:
                raise RuntimeError(
                    "GROQ_API_KEY not set. Create a .env file with "
                    "GROQ_API_KEY=your_key_here and load it (e.g. via "
                    "python-dotenv) before calling maybe_explain()."
                )
            self._llm = ChatGroq(
                model=self._model_name,
                temperature=0.2,   # low temperature -- this is a factual
                                   # summary task, not a creative one
                api_key=api_key,
            )
        return self._llm

    def _build_prompt(self, score_result: dict) -> str:
        branch_scores = score_result["branch_scores"]
        # Rank branches by absolute score magnitude, relatively -- the LLM
        # is told WHICH branches are most/least unusual, not the raw
        # threshold or fusion-weight values themselves (defense-only:
        # avoids handing out a tunable "how far under the threshold do I
        # need to stay" number).
        ranked = sorted(branch_scores.items(), key=lambda kv: abs(kv[1]), reverse=True)
        top_3 = ranked[:3]

        facts = []
        for name, val in top_3:
            direction = "higher than typical" if val > 0 else "lower than typical (near-normal)"
            facts.append(f"- {BRANCH_DESCRIPTIONS.get(name, name)}: {direction}")
        facts_block = "\n".join(facts)

        lines = [
            "A transaction anomaly-detection system flagged a transaction as "
            "BORDERLINE -- its overall anomaly score is neither clearly normal "
            "nor clearly fraudulent, so it needs a second, qualitative opinion "
            "for a human fraud reviewer.",
            "",
            "You are given ONLY the following facts. Nothing else about this "
            "transaction is known to you -- no location, no merchant name, no "
            "device details, no login history, no prior transaction history, "
            "nothing beyond what is listed below:",
            "",
            facts_block,
            "",
            "STRICT RULES -- read carefully:",
            "1. Do NOT invent, guess, or imply any specific real-world detail "
            "that is not explicitly listed above. For example, if 'identity "
            "and device features' is listed, you may say the identity/device "
            "feature group looked unusual -- you may NOT say the device "
            "fingerprint didn't match, that the location was unusual, that "
            "the login history was suspicious, or name any specific merchant, "
            "device, or location, because none of that information was given "
            "to you.",
            "2. Refer to each item above only by the feature-group name given "
            "(e.g. 'identity and device features', 'time-since-event "
            "features') -- do not translate it into a more specific-sounding "
            "claim.",
            "3. Do not state a final fraud/not-fraud verdict -- that decision "
            "belongs to the human analyst.",
            "4. Do not mention model internals, scores, thresholds, or "
            "percentages.",
            "5. If you are unsure whether something is safe to say, leave it "
            "out. An analyst can always ask a follow-up question; they "
            "cannot un-read a false specific.",
            "",
            "Using ONLY the facts listed above, write 2-3 short, plain-English "
            "sentences a fraud analyst could read in under 10 seconds: (1) "
            "which feature group(s) looked unusual, described at the same "
            "level of specificity as given above, and (2) one general "
            "follow-up step the analyst could take to investigate that "
            "feature group further (e.g. for identity/device features: "
            "'check this transaction's device and identity signals against "
            "the customer's known history' -- not a claim about what that "
            "check will find).",
        ]
        return "\n".join(lines)

    def maybe_explain(self, score_result: dict) -> Optional[dict]:
        """
        score_result: the dict returned by inference.FraudDetector.score().

        Returns None if the score is outside the borderline band (no LLM
        call made -- this is the common case and is free). Returns a dict
        with the explanation text and metadata if the LLM was called.
        """
        fused_score = score_result["fused_score"]
        if not self._in_borderline_band(fused_score):
            return None

        logger.info(
            f"Transaction {score_result.get('transaction_id')} is borderline "
            f"(score {fused_score:.4f} in [{self.band_low:.4f}, {self.band_high:.4f}]) "
            f"-- requesting LLM second opinion"
        )

        prompt = self._build_prompt(score_result)
        llm = self._get_llm()
        try:
            response = llm.invoke(prompt)
            explanation_text = response.content
        except Exception as e:
            logger.error(f"LLM explanation call failed: {e}")
            return {
                "transaction_id": score_result.get("transaction_id"),
                "borderline": True,
                "explanation": (
                    "Automated explanation unavailable (LLM call failed) -- "
                    "this transaction scored in the borderline range and "
                    "needs manual review."
                ),
                "llm_error": str(e),
            }

        return {
            "transaction_id": score_result.get("transaction_id"),
            "borderline": True,
            "explanation": explanation_text,
            "band": [self.band_low, self.band_high],
        }


if __name__ == "__main__":
    # Local smoke test. Requires:
    #   pip install langchain-groq python-dotenv
    #   a .env file with GROQ_API_KEY=your_key_here in this directory
    import sys

    logging.basicConfig(level=logging.INFO)

    try:
        from dotenv import load_dotenv
        load_dotenv()
    except ImportError:
        print("python-dotenv not installed -- relying on GROQ_API_KEY already "
              "being set in the environment.")

    ARTIFACTS_DIR = sys.argv[1] if len(sys.argv) > 1 else "model_artifacts"

    explainer = BorderlineExplainer(ARTIFACTS_DIR)

    # Three fake score_result dicts -- one clearly normal (below band), one
    # borderline (inside band), one clearly anomalous (above band) -- to
    # confirm the band logic only calls the LLM for the middle case.
    test_cases = [
        {"transaction_id": 1, "fused_score": -0.5,
         "branch_scores": {"V": -0.1, "D": -0.1, "MC": -0.1, "ID": -0.1, "Velocity": -0.1, "Other": -0.1, "V_raw": -0.1}},
        {"transaction_id": 2, "fused_score": (explainer.band_low + explainer.band_high) / 2,
         "branch_scores": {"V": -0.11, "D": 0.06, "MC": -0.04, "ID": 3.2, "Velocity": -0.02, "Other": 0.5, "V_raw": -0.12}},
        {"transaction_id": 3, "fused_score": 5.0,
         "branch_scores": {"V": 2.0, "D": 3.0, "MC": 1.0, "ID": 8.0, "Velocity": 0.5, "Other": 1.5, "V_raw": 1.8}},
    ]

    for tc in test_cases:
        result = explainer.maybe_explain(tc)
        print(f"\nTransaction {tc['transaction_id']} (fused_score={tc['fused_score']:.4f}):")
        if result is None:
            print("  -> outside borderline band, no LLM call made")
        else:
            print(f"  -> LLM explanation: {result['explanation']}")