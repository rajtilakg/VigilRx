from __future__ import annotations

import json
from fastapi import APIRouter

from app.core.privacy import audit_vigilrx_schema
from app.core.signal_engine import COUNTING_RULE_DESCRIPTION
from app.db import ensure_vigilrx_schema, get_knowledge_conn, get_vigilrx_conn

router = APIRouter(prefix="/api/v1/validation", tags=["validation"])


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
    }
