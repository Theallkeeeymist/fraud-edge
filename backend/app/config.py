"""
config.py -- central place for paths and settings the rest of the backend
reads from, so main.py/inference.py/explain.py don't each hardcode their
own copy of "where are the artifacts" / "which Groq model".
"""
import os
from pathlib import Path

# Resolve relative to this file, not the current working directory, so the
# API works the same whether it's started from backend/app/, backend/, or
# the project root.
_THIS_DIR = Path(__file__).resolve().parent

ARTIFACTS_DIR = Path(os.environ.get("MODEL_ARTIFACTS_DIR", _THIS_DIR / ".." / ".." / "ml" / "artifacts")).resolve()

GROQ_MODEL_NAME = os.environ.get("GROQ_MODEL_NAME", "openai/gpt-oss-120b")

# If GROQ_API_KEY isn't set, the API still serves /score -- it just never
# attempts the LLM second-pass and every response's "explanation" field is
# null. This is intentional: fraud scoring must not depend on an external
# API being reachable, per the earlier design discussion.
LLM_ENABLED = bool(os.environ.get("GROQ_API_KEY"))
