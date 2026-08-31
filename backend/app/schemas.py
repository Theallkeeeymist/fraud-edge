"""
schemas.py -- Pydantic models for the fraud-scoring API.

TransactionIn mirrors the raw IEEE-CIS column set that inference.py's
FraudDetector.score() expects. All the wide column groups (C1-14, D1-15,
V1-339, M1-9, id_01-38) are represented as dicts keyed by the original
column name rather than 339+ individual named fields -- this keeps the
schema maintainable and matches how a real caller (a payment gateway
event, or a CSV row) would naturally hand this data over.
"""
from typing import Optional
from pydantic import BaseModel, Field, field_validator


class CardHistory(BaseModel):
    """
    Optional caller-supplied history for this transaction's card_uid.
    Improves Din/D3n/card_txn_count accuracy over the zero-history default
    inference.py falls back to -- safe to omit entirely for a first-time
    card or a stateless demo.
    """
    first_seen_day: Optional[int] = None
    last_seen_day: Optional[int] = None
    txn_count: Optional[int] = None


class TransactionIn(BaseModel):
    TransactionID: int
    TransactionDT: int = Field(..., description="Seconds offset, IEEE-CIS style")
    TransactionAmt: float
    ProductCD: Optional[str] = None

    card1: Optional[float] = None
    card2: Optional[float] = None
    card3: Optional[float] = None
    card4: Optional[str] = None
    card5: Optional[float] = None
    card6: Optional[str] = None

    addr1: Optional[float] = None
    addr2: Optional[float] = None
    dist1: Optional[float] = None
    dist2: Optional[float] = None

    P_emaildomain: Optional[str] = None
    R_emaildomain: Optional[str] = None
    DeviceType: Optional[str] = None
    DeviceInfo: Optional[str] = None

    # Wide column groups -- keyed by original column name, e.g. {"C1": 1.0}.
    # Any column the caller omits is treated as missing (NaN/unknown) by
    # inference.py's feature-engineering step, same as a real held-out row
    # with sparse columns would be.
    C: dict[str, float] = Field(default_factory=dict, description="C1-C14")
    D: dict[str, float] = Field(default_factory=dict, description="D1-D15")
    V: dict[str, float] = Field(default_factory=dict, description="V1-V339")
    M: dict[str, str] = Field(default_factory=dict, description="M1-M9")
    id_fields: dict[str, str | float] = Field(
        default_factory=dict, alias="id", description="id_01-id_38"
    )

    card_history: Optional[CardHistory] = None

    @field_validator("TransactionAmt")
    @classmethod
    def amt_must_be_positive(cls, v):
        if v < 0:
            raise ValueError("TransactionAmt must be non-negative")
        return v

    def to_flat_dict(self) -> dict:
        """
        Flatten into the single-level dict shape inference.py's score()
        expects (e.g. {"C1": 1.0, "D3": 5.0, "V17": 0.5, ...} alongside the
        top-level fields), since FraudDetector was written against
        IEEE-CIS's native flat column layout, not a nested one.
        """
        flat = self.model_dump(
            exclude={"C", "D", "V", "M", "id_fields", "card_history"}, by_alias=False
        )
        flat.update(self.C)
        flat.update(self.D)
        flat.update(self.V)
        flat.update(self.M)
        flat.update(self.id_fields)
        return flat


class BranchScore(BaseModel):
    branch: str
    score: float
    fusion_weight: float


class ExplanationOut(BaseModel):
    borderline: bool
    explanation: str
    llm_error: Optional[str] = None


class ScoreOut(BaseModel):
    transaction_id: int
    fused_score: float
    flagged: bool
    flagged_at_top_pct: float
    threshold: float
    branch_scores: list[BranchScore]
    using_fallback_agg_maps: bool
    using_fallback_freq_maps: bool
    using_fallback_score_scalers: bool
    explanation: Optional[ExplanationOut] = None


class HealthOut(BaseModel):
    status: str
    branches_loaded: int
    branches_expected: int
    llm_configured: bool
    model_roc_auc_holdout: float
