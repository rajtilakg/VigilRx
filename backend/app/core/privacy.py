from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Optional

FORBIDDEN_PII_COLUMNS = {
    "raw_text",
    "raw_narrative",
    "narrative",
    "raw_phrase",
    "audio_bytes",
    "audio_path",
    "patient_name",
    "name",
    "phone",
    "email",
    "religion",
    "aadhaar",
    "address",
    "dob",
}


def coarse_utc_date() -> str:
    """Return coarse ISO week reporting period (YYYY-Www) instead of exact daily calendar timestamps."""
    iso_year, iso_week, _ = datetime.now(timezone.utc).isocalendar()
    return f"{iso_year}-W{iso_week:02d}"


def sanitize_geo_label(value: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z\s\-]", "", (value or "").strip())
    return re.sub(r"\s+", " ", cleaned).strip().title()[:60] or "Unspecified"


def audit_vigilrx_schema(vconn, kconn: Optional[object] = None) -> dict:
    """Fail-closed audit of both operational vigilrx store and knowledge.db api_cache."""
    schema_report: dict[str, list[str]] = {}
    violations: list[str] = []
    if getattr(vconn, "is_postgres", False):
        tables = [
            r["table_name"]
            for r in vconn.execute(
                "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name"
            ).fetchall()
        ]
        for tbl in tables:
            cols = [
                r["column_name"]
                for r in vconn.execute(
                    "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ? ORDER BY ordinal_position",
                    (tbl,),
                ).fetchall()
            ]
            schema_report[tbl] = cols
            for col in cols:
                if col.lower() in FORBIDDEN_PII_COLUMNS:
                    violations.append(f"{tbl}.{col}")
    else:
        tables = [
            r["name"]
            for r in vconn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
            ).fetchall()
        ]
        for tbl in tables:
            cols = [r["name"] for r in vconn.execute(f"PRAGMA table_info({tbl})").fetchall()]
            schema_report[tbl] = cols
            for col in cols:
                if col.lower() in FORBIDDEN_PII_COLUMNS:
                    violations.append(f"{tbl}.{col}")

    cached_patient_rows: Optional[int] = None
    audit_incomplete = False
    if kconn is None:
        audit_incomplete = True
        violations.append("knowledge.api_cache could not be audited (knowledge connection missing)")
    else:
        try:
            row = kconn.execute(
                "SELECT COUNT(*) AS cnt FROM api_cache WHERE provider = 'gemini_intake_cache' OR payload_json LIKE '%raw_phrase%'"
            ).fetchone()
            cached_patient_rows = int(row["cnt"] or 0) if row else 0
            if cached_patient_rows > 0:
                violations.append(f"knowledge.api_cache ({cached_patient_rows} patient extraction rows)")
        except Exception as exc:
            audit_incomplete = True
            violations.append(f"knowledge.api_cache could not be audited ({type(exc).__name__})")

    return {
        "zero_raw_text_verified": (not audit_incomplete) and (len(violations) == 0),
        "audit_incomplete": audit_incomplete,
        "forbidden_columns_found": violations,
        "knowledge_cache_patient_rows": cached_patient_rows,
        "tables": schema_report,
        "safeguards": [
            "De-identified data minimization: raw patient narratives and voice audio are processed transiently in memory and never stored in vigilrx.db or knowledge.db.",
            "No patient name, phone, email, religion, Aadhaar, exact DOB, or street address fields exist in the schema.",
            "Coarse reporting periods (ISO week YYYY-Www) are stored instead of exact daily or second-level timestamps.",
            "Observatory demographic cells with fewer than 5 reports (n < 5) are automatically suppressed.",
        ],
    }
