"""
inference.py -- loads the 7-branch autoencoder checkpoint and preprocessing
artifacts, and scores a single incoming transaction the same way the
training pipeline (continuation_pipeline.py) scored the holdout set.

IMPORTANT: this module expects preprocessing.pkl to contain agg_maps and
freq_maps (added to continuation_pipeline.py's save step). If you are
loading an OLDER checkpoint saved before that fix, those two keys will be
missing -- this module falls back to global-mean/zero-frequency defaults in
that case, logs a loud warning on startup, and inference will still run,
but the Velocity and ID branches (ID is your strongest signal) will be
LESS ACCURATE than what the training run actually measured. Re-run training
with the updated save step and swap in the new preprocessing.pkl as soon as
convenient.
"""
import logging
import numpy as np
import pandas as pd
import pickle
from pathlib import Path
from tensorflow.keras.models import load_model

logger = logging.getLogger("fraud_inference")

BRANCH_ORDER = ["V", "D", "MC", "ID", "Velocity", "Other", "V_raw"]


class FraudDetector:
    """Loads all artifacts once at startup; call .score(transaction_dict)."""

    def __init__(self, artifacts_dir: str):
        self.artifacts_dir = Path(artifacts_dir)
        self._load_artifacts()

    def _load_artifacts(self):
        logger.info(f"Loading model artifacts from {self.artifacts_dir}")

        with open(self.artifacts_dir / "preprocessing.pkl", "rb") as f:
            self.preproc = pickle.load(f)

        missing = [k for k in ("agg_maps", "freq_maps", "score_scalers") if k not in self.preproc]
        if missing:
            logger.warning(
                f"preprocessing.pkl is missing {missing} -- this is an OLDER "
                f"checkpoint saved before these were added to the training "
                f"script's save step. Falling back to defaults for those "
                f"features/scores. Predictions will run, but will NOT exactly "
                f"reproduce the training run's measured 0.7443 holdout "
                f"ROC-AUC -- re-run training with the updated save cell and "
                f"reload this checkpoint when possible."
            )
        self._has_agg_maps = "agg_maps" not in missing
        self._has_freq_maps = "freq_maps" not in missing
        self._has_score_scalers = "score_scalers" not in missing

        self.models = {}
        for name in BRANCH_ORDER:
            path = self.artifacts_dir / f"autoencoder_{name}.keras"
            if path.exists():
                self.models[name] = load_model(path, compile=False)
            else:
                logger.warning(f"{path} not found -- branch '{name}' will score as 0")
                self.models[name] = None

        with open(self.artifacts_dir / "metrics_summary.json") as f:
            import json
            self.metrics_summary = json.load(f)

        self.fusion_weights = self.preproc["fusion_weights"]
        self.chosen_pct = self.metrics_summary.get("chosen_operating_point_pct", 10)
        self.chosen_threshold = self.metrics_summary["operating_points_holdout"][
            str(self.chosen_pct)
        ]["threshold"]

        logger.info(
            f"Loaded {sum(m is not None for m in self.models.values())}/"
            f"{len(BRANCH_ORDER)} branch models. "
            f"Operating threshold (top {self.chosen_pct}% flagged): "
            f"{self.chosen_threshold:.4f}"
        )

    # ------------------------------------------------------------------
    # Feature engineering -- mirrors continuation_pipeline.py Cell C/D/E
    # exactly, but for a single-row DataFrame instead of the full dataset.
    # ------------------------------------------------------------------
    def _engineer_features(self, row: pd.DataFrame) -> pd.DataFrame:
        df = row.copy()

        # Din/D3n/card_txn_count require a *history* of this card_uid's past
        # transactions to compute honestly (first-seen day, previous day,
        # running count). A single incoming transaction has no such history
        # available here -- if the caller has it (e.g. from a transaction
        # store keyed by card_uid), pass it in via known_card_history in
        # score(); otherwise these default to "first time seen" values,
        # which is a real approximation, not the training-time computation.
        df["TransactionDay"] = df["TransactionDT"] // (24 * 60 * 60)
        df["card_uid"] = (
            df["card1"].astype(str) + "_" + df["card2"].astype(str) + "_" + df["addr1"].astype(str)
        )
        df["Din"] = df.get("_Din_override", 0)
        df["D3n"] = df.get("_D3n_override", 0)
        df["card_txn_count"] = df.get("_card_txn_count_override", 0)
        df["P_emaildomain"] = df["P_emaildomain"].replace(["anonymous.com", "mail.com"], np.nan)
        df = df.drop(columns=["TransactionDT", "TransactionDay"], errors="ignore")

        df["uid"] = df["card1"].astype(str) + "_" + df["card2"].astype(str)
        df["uid2"] = df["uid"] + "_" + df["card3"].astype(str) + "_" + df["card5"].astype(str)
        df["uid3"] = df["uid2"] + "_" + df["addr1"].astype(str) + "_" + df["addr2"].astype(str)

        i_cols = ["card1", "card2", "card3", "card5", "uid", "uid2", "uid3"]
        global_mean = self.preproc.get("global_mean_txn_amt", df["TransactionAmt"].iloc[0])
        for col in i_cols:
            for agg_type in ["mean", "std"]:
                new_col = f"{col}_TransactionAmt_{agg_type}"
                fallback = 0.0 if agg_type == "std" else global_mean
                if self._has_agg_maps and (col, agg_type) in self.preproc["agg_maps"]:
                    lookup = self.preproc["agg_maps"][(col, agg_type)]
                    val = lookup.get(df[col].iloc[0], fallback)
                    df[new_col] = float(val) if pd.notna(val) else fallback
                else:
                    df[new_col] = fallback

        df = df.replace([np.inf, -np.inf], 999)
        df["TransactionAmt"] = np.log1p(df["TransactionAmt"])
        return df

    def _branch_input(self, df: pd.DataFrame, cols: list, scaler) -> np.ndarray:
        available = [c for c in cols if c in df.columns]
        missing = [c for c in cols if c not in df.columns]
        X = pd.DataFrame(0.0, index=df.index, columns=cols)
        if available:
            X[available] = df[available].fillna(0).astype(np.float32)
        if missing:
            logger.debug(f"{len(missing)} expected columns missing from input, filled with 0")
        # NOTE: whether to pass a DataFrame or a bare ndarray here depends on
        # whether the scaler was originally .fit() on a DataFrame (keeps
        # feature names) or on .values (does not) -- this varies by which
        # training run produced the checkpoint. .values avoids the mismatch
        # warning either way; it's cosmetic (sklearn warns, doesn't error),
        # so this is not worth chasing further per-checkpoint.
        return scaler.transform(X.values.astype(np.float32))

    def _score_branch(self, name: str, X: np.ndarray) -> float:
        model = self.models.get(name)
        if model is None or X.shape[1] == 0:
            return 0.0
        X_hat = model.predict(X, verbose=0)
        raw_mse = float(np.mean((X - X_hat) ** 2))
        # Training normalizes each branch's raw MSE with a StandardScaler
        # (fit on that branch's training-set scores) BEFORE applying
        # fusion_weights -- skipping this step is what caused the ID
        # branch's score to explode to ~1e11 in early testing: a 339-dim
        # raw MSE is on a completely different scale than what the fusion
        # weights were tuned against. Apply the same persisted scaler here.
        score_scalers = self.preproc.get("score_scalers", {})
        scaler = score_scalers.get(name)
        if scaler is None:
            if score_scalers:  # scalers exist for other branches, just not this one (zero-variance at train time)
                logger.warning(
                    f"Branch '{name}' has no score_scaler even though other "
                    f"branches do -- this branch had zero variance in its "
                    f"training scores (or was never fit). Returning 0.0 for "
                    f"this branch's contribution to the fused score, rather "
                    f"than a misleading raw MSE. Check continuation_pipeline.py's "
                    f"train_ae_block for branch '{name}' to confirm this is "
                    f"expected (e.g. truly zero-variance) and not a bug."
                )
                return 0.0
            logger.warning(
                f"No score_scaler found for branch '{name}' -- this checkpoint "
                f"predates the score_scalers fix. Returning raw (unnormalized) "
                f"MSE, which will NOT be on the same scale the fusion_weights "
                f"were tuned against. Re-run training with the updated save "
                f"step to fix this properly."
            )
            return raw_mse
        return float(scaler.transform([[raw_mse]])[0, 0])

    def score(self, transaction: dict, card_history: dict | None = None) -> dict:
        """
        transaction: dict of raw IEEE-CIS-style columns for ONE transaction
                     (TransactionID, TransactionDT, TransactionAmt, card1-6,
                     addr1-2, dist1-2, P_emaildomain, R_emaildomain, C1-14,
                     D1-15, M1-9, V1-339, id_01-38, DeviceType, DeviceInfo).
        card_history: optional dict with keys 'first_seen_day', 'last_seen_day',
                     'txn_count' for this card_uid, if the caller maintains
                     one -- improves Din/D3n/card_txn_count accuracy over the
                     zero-history default. Safe to omit for a first-time card.

        Returns a dict with the fused score, per-branch scores, whether it's
        flagged at the trained operating threshold, and enough detail for
        the explanation layer (explain.py) to build a human-readable reason.
        """
        row = pd.DataFrame([transaction])

        if card_history:
            day = int(transaction["TransactionDT"]) // (24 * 60 * 60)
            row["_Din_override"] = day - card_history.get("first_seen_day", day)
            row["_D3n_override"] = day - card_history.get("last_seen_day", day)
            row["_card_txn_count_override"] = card_history.get("txn_count", 0)

        df = self._engineer_features(row)

        branch_scores = {}
        branch_scores["V"] = self._score_branch(
            "V", self.preproc["pca_V"].transform(
                self._branch_input(df, self.preproc["V_keep"], self.preproc["scaler_V"])
            )
        )
        branch_scores["V_raw"] = self._score_branch(
            "V_raw", self._branch_input(df, self.preproc["V_keep"], self.preproc["scaler_V"])
        )
        d_input = self._branch_input(df, self.preproc["D_keep_num"], self.preproc["scaler_D"])
        if self.preproc.get("pca_D") is not None:
            d_input = self.preproc["pca_D"].transform(d_input)
        branch_scores["D"] = self._score_branch("D", d_input)

        mc_cols = self.preproc["MC_cols"]
        mc_raw = pd.DataFrame(0.0, index=df.index, columns=mc_cols)
        for c in mc_cols:
            if c in df.columns:
                v = df[c].iloc[0]
                mc_raw[c] = v if isinstance(v, (int, float)) and pd.notna(v) else -1
        branch_scores["MC"] = self._score_branch(
            "MC", self.preproc["scaler_MC"].transform(mc_raw.values.astype(np.float32))
        )

        id_freq_cols = self.preproc["ID_freq_cols"]
        id_cols_all = self.preproc.get("card_cols", []) + self.preproc.get("id_cols", [])
        id_raw = pd.DataFrame(0.0, index=df.index, columns=id_freq_cols)
        for base_col in id_cols_all:
            freq_col = f"{base_col}_freq"
            if freq_col in id_freq_cols and base_col in df.columns:
                if self._has_freq_maps and base_col in self.preproc["freq_maps"]:
                    lookup = self.preproc["freq_maps"][base_col]
                    val = df[base_col].iloc[0]
                    id_raw[freq_col] = float(lookup.get(val, 0))
                else:
                    id_raw[freq_col] = 0.0
        branch_scores["ID"] = self._score_branch(
            "ID", self.preproc["scaler_ID"].transform(id_raw.values.astype(np.float32))
        )

        branch_scores["Velocity"] = self._score_branch(
            "Velocity", self._branch_input(df, self.preproc["velocity_cols"], self.preproc["scaler_Vel"])
        )
        branch_scores["Other"] = self._score_branch(
            "Other", self._branch_input(df, self.preproc["other_cols"], self.preproc["scaler_O"])
        )

        fused = sum(self.fusion_weights[b] * branch_scores[b] for b in BRANCH_ORDER)
        flagged = fused >= self.chosen_threshold

        return {
            "transaction_id": transaction.get("TransactionID"),
            "fused_score": fused,
            "flagged": bool(flagged),
            "threshold": self.chosen_threshold,
            "flagged_at_top_pct": self.chosen_pct,
            "branch_scores": branch_scores,
            "fusion_weights": self.fusion_weights,
            "using_fallback_agg_maps": not self._has_agg_maps,
            "using_fallback_freq_maps": not self._has_freq_maps,
            "using_fallback_score_scalers": not self._has_score_scalers,
        }


if __name__ == "__main__":
    # Quick local smoke test: `python inference.py` from the backend/app/
    # directory (or adjust ARTIFACTS_DIR below). Confirms artifacts load and
    # a transaction scores end-to-end -- not a real fraud test, just a wiring
    # check. Look for "using_fallback_*: False" to confirm agg_maps/freq_maps/
    # score_scalers all loaded correctly from the re-run checkpoint.
    import sys

    logging.basicConfig(level=logging.INFO)

    ARTIFACTS_DIR = sys.argv[1] if len(sys.argv) > 1 else "../../model_artifacts"

    print(f"\nLoading artifacts from: {ARTIFACTS_DIR}\n")
    detector = FraudDetector(ARTIFACTS_DIR)

    sample_txn = {
        "TransactionID": 1, "TransactionDT": 15000000, "TransactionAmt": 125.50,
        "ProductCD": "W", "card1": 5000, "card2": 500.0, "card3": 150,
        "card4": "visa", "card5": 200, "card6": "debit",
        "addr1": 300.0, "addr2": 87.0,
        "P_emaildomain": "gmail.com", "R_emaildomain": "gmail.com",
        "dist1": 10.0, "dist2": None,
        "DeviceType": "mobile", "DeviceInfo": "iphone",
    }
    for i in range(1, 15):
        sample_txn[f"C{i}"] = 1.0
    for i in range(1, 16):
        sample_txn[f"D{i}"] = 5.0
    for i in range(1, 340):
        sample_txn[f"V{i}"] = 0.5
    for i in range(1, 10):
        sample_txn[f"M{i}"] = "T"
    for i in range(1, 39):
        sample_txn[f"id_{i:02d}"] = 1.0

    print("Scoring a sample transaction...\n")
    result = detector.score(sample_txn)

    print("--- RESULT ---")
    print(f"fused_score:               {result['fused_score']:.6f}")
    print(f"flagged:                   {result['flagged']}  "
          f"(threshold {result['threshold']:.6f}, top {result['flagged_at_top_pct']}%)")
    print(f"using_fallback_agg_maps:      {result['using_fallback_agg_maps']}  "
          f"<- should be False on the re-run checkpoint")
    print(f"using_fallback_freq_maps:     {result['using_fallback_freq_maps']}  "
          f"<- should be False on the re-run checkpoint")
    print(f"using_fallback_score_scalers: {result['using_fallback_score_scalers']}  "
          f"<- should be False on the re-run checkpoint")
    print("\nper-branch scores:")
    for name, score in result["branch_scores"].items():
        print(f"  {name:>10}: {score:.6f}  (fusion weight {result['fusion_weights'][name]:.4f})")