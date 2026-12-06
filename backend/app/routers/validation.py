from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

from app.config import BACKEND_ROOT
from app.core.privacy import audit_vigilrx_schema
from app.core.signal_engine import COUNTING_RULE_DESCRIPTION
from app.db import ensure_vigilrx_schema, get_knowledge_conn, get_vigilrx_conn

router = APIRouter(prefix="/api/v1/validation", tags=["validation"])

EVAL_DIR = BACKEND_ROOT / "evaluation"
EVAL_SCENARIOS_PATH = EVAL_DIR / "eval_50_scenarios.json"
EVAL_RESULTS_PATH = EVAL_DIR / "eval_50_results.json"


@lru_cache(maxsize=2)
def _load_eval_json(path_str: str, mtime_ns: int) -> Optional[Any]:
    try:
        return json.loads(Path(path_str).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def _get_eval_50_payload() -> Optional[dict[str, Any]]:
    if not EVAL_RESULTS_PATH.is_file():
        return None
    stat = EVAL_RESULTS_PATH.stat()
    data = _load_eval_json(str(EVAL_RESULTS_PATH), stat.st_mtime_ns)
    return data if isinstance(data, dict) else None


@router.get("/overview")
def get_validation_overview() -> dict:
    with get_knowledge_conn() as kconn:
        audit_rows = kconn.execute("SELECT key, value FROM csv_audit").fetchall()
        csv_audit = {r["key"]: r["value"] for r in audit_rows}

        with get_vigilrx_conn() as vconn:
            ensure_vigilrx_schema(vconn)
            privacy_audit = audit_vigilrx_schema(vconn, kconn)
            bm_row = vconn.execute(
                "SELECT created_at, payload_json FROM benchmark_runs WHERE run_key = 'latest'"
            ).fetchone()

    benchmarks = json.loads(bm_row["payload_json"]) if bm_row else None
    benchmarks_created_at = bm_row["created_at"] if bm_row else None

    return {
        "csv_audit": csv_audit,
        "privacy_audit": privacy_audit,
        "counting_rule": COUNTING_RULE_DESCRIPTION,
        "benchmarks_created_at": benchmarks_created_at,
        "benchmarks": benchmarks,
        "eval_50": _get_eval_50_payload(),
    }


@router.get("/eval-50/scenarios")
def download_eval_50_scenarios() -> Response:
    if not EVAL_SCENARIOS_PATH.is_file():
        raise HTTPException(status_code=404, detail="50-scenario evaluation inputs not found.")
    return Response(
        content=EVAL_SCENARIOS_PATH.read_bytes(),
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="vigilrx_eval_50_scenarios.json"'},
    )


@router.get("/eval-50/results")
def download_eval_50_results() -> Response:
    if not EVAL_RESULTS_PATH.is_file():
        raise HTTPException(status_code=404, detail="50-scenario evaluation results not found.")
    return Response(
        content=EVAL_RESULTS_PATH.read_bytes(),
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="vigilrx_eval_50_results.json"'},
    )
