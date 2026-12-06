from __future__ import annotations

import json
import uuid
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Query

from app.config import settings
from app.core.signal_engine import build_observatory_snapshot
from app.db import ensure_vigilrx_schema, get_vigilrx_conn
from app.schemas import ObservatoryResponse

router = APIRouter(prefix="/api/v1/analytics", tags=["analytics"])


@router.get("/observatory", response_model=ObservatoryResponse)
def get_observatory(
    cohort: Literal["all", "simulated", "live"] = Query("all"),
    drug: Optional[str] = Query(None),
    age_group: Optional[str] = Query(None),
    state: Optional[str] = Query(None),
    role_scope: Literal["suspected", "all"] = Query("suspected"),
) -> ObservatoryResponse:
    return build_observatory_snapshot(
        cohort_filter=cohort,
        drug_filter=drug,
        age_filter=age_group,
        state_filter=state,
        role_scope=role_scope,
    )


@router.get("/filters")
def get_filter_options() -> dict:
    with get_vigilrx_conn() as conn:
        ensure_vigilrx_schema(conn)
        salts = [
            r["canonical_salt"]
            for r in conn.execute(
                "SELECT canonical_salt, COUNT(*) AS cnt FROM report_salts GROUP BY canonical_salt ORDER BY cnt DESC LIMIT 25"
            ).fetchall()
        ]
        states = [
            r["state"]
            for r in conn.execute(
                "SELECT state, COUNT(*) AS cnt FROM adr_reports GROUP BY state HAVING cnt >= 5 ORDER BY cnt DESC"
            ).fetchall()
        ]
    return {
        "drugs": salts,
        "states": states,
        "age_groups": ["0-12", "13-25", "26-45", "46-64", "65+"],
    }


@router.post("/simulate-burst")
def simulate_outbreak_burst() -> dict:
    """Inject 15 simulated fictional DemoCef-500 Lot #SIM-26G reports in Guwahati for live demo."""
    if not settings.enable_demo_controls:
        raise HTTPException(status_code=403, detail="Demo mutation endpoints are disabled in this environment.")
    from datetime import datetime, timezone

    iso_year, iso_week, _ = datetime.now(timezone.utc).isocalendar()
    coarse_date = f"{iso_year}-W{iso_week:02d}"
    salts_payload = json.dumps(
        [
            {
                "display_name": "Cefixime (Fictional Lot #SIM-26G)",
                "canonical_inn": "cefixime",
                "usan_name": "cefixime",
                "strength": "500mg",
                "strength_mg": 500.0,
                "bridge_applied": False,
                "bridge_source": None,
            }
        ]
    )

    inserted = 0
    with get_vigilrx_conn() as conn:
        ensure_vigilrx_schema(conn)
        for idx in range(15):
            rid = f"SIM-BURST-{uuid.uuid4().hex[:8].upper()}"
            age = "26-45" if idx % 2 == 0 else "46-64"
            conn.execute(
                """
                INSERT INTO adr_reports (
                    report_id, coarse_date, age_group, city, state,
                    onset_timing, dechallenge, concurrent_meds_flag,
                    patient_intensity, highest_urgency, is_simulated, intake_mode, batch_tag
                ) VALUES (?, ?, ?, 'Guwahati', 'Assam', 'within_hours', 'improved_after_stopping', 'none', 'severe', 'prompt_medical_review', 1, 'simulated', 'burst_demo')
                """,
                (rid, coarse_date, age),
            )
            conn.execute(
                """
                INSERT INTO report_drugs (report_id, brand_input, resolved_brand, identity_confidence, dose_text, salts_json)
                VALUES (?, 'DemoCef-500 (Fictional)', 'DemoCef-500 Lot #SIM-26G (Fictional)', 'exact_catalogue', '500mg', ?)
                """,
                (rid, salts_payload),
            )
            conn.execute(
                """
                INSERT INTO report_salts (report_id, canonical_salt, display_salt, strength_text)
                VALUES (?, 'cefixime', 'Cefixime', '500mg')
                """,
                (rid,),
            )
            conn.execute(
                """
                INSERT INTO report_reactions (report_id, meddra_pt, expectedness, seriousness, patient_intensity, urgency)
                VALUES (?, 'Periorbital oedema', 'not_found_in_checked_sources', 'serious_medical_event', 'severe', 'prompt_medical_review')
                """,
                (rid,),
            )
            inserted += 1
        conn.commit()

    return {"inserted": inserted, "brand": "DemoCef-500 Lot #SIM-26G (Fictional)", "location": "Guwahati, Assam"}


@router.post("/reset-demo")
def reset_demo_burst() -> dict:
    if not settings.enable_demo_controls:
        raise HTTPException(status_code=403, detail="Demo mutation endpoints are disabled in this environment.")
    with get_vigilrx_conn() as conn:
        ensure_vigilrx_schema(conn)
        cur = conn.execute("DELETE FROM adr_reports WHERE batch_tag = 'burst_demo'")
        conn.commit()
    return {"removed_burst_reports": cur.rowcount}


def _demo_counts() -> dict:
    with get_vigilrx_conn() as conn:
        ensure_vigilrx_schema(conn)
        row = conn.execute(
            "SELECT SUM(is_simulated = 1) AS practice, SUM(is_simulated = 0) AS real FROM adr_reports"
        ).fetchone()
    return {
        "practice_reports": int(row["practice"] or 0),
        "real_reports": int(row["real"] or 0),
        "controls_enabled": bool(settings.enable_demo_controls),
    }


def _require_demo_controls() -> None:
    if not settings.enable_demo_controls:
        raise HTTPException(status_code=403, detail="Demo mutation endpoints are disabled in this environment.")


@router.get("/demo-data")
def demo_data_status() -> dict:
    """How many practice and real reports there are, for the demo switch on Safety trends."""
    return _demo_counts()


@router.post("/demo-data/load")
def load_demo_data() -> dict:
    """Create the standard practice data set if there is none. Real reports are never touched."""
    _require_demo_controls()
    if _demo_counts()["practice_reports"] == 0:
        from scripts.seed_simulation import seed_simulation

        seed_simulation()
    return _demo_counts()


@router.post("/demo-data/add")
def add_demo_data(n: int = Query(50, ge=1, le=500)) -> dict:
    """Add n more made-up everyday reports."""
    _require_demo_controls()
    from scripts.seed_simulation import add_practice_reports

    added = add_practice_reports(n)
    return {**_demo_counts(), "added": added}


@router.post("/demo-data/clear")
def clear_demo_data() -> dict:
    """Remove all practice reports. Real reports are kept."""
    _require_demo_controls()
    with get_vigilrx_conn() as conn:
        ensure_vigilrx_schema(conn)
        cur = conn.execute("DELETE FROM adr_reports WHERE is_simulated = 1")
        conn.commit()
    return {**_demo_counts(), "removed": cur.rowcount}
