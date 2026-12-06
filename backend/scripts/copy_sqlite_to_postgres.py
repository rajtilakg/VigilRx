"""Idempotent copy of local vigilrx.db into Neon Postgres (never modifies or deletes local SQLite)."""
from __future__ import annotations

import os
import sqlite3
import sys
from pathlib import Path

from dotenv import dotenv_values

BACKEND_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import settings
from app.db import PgCompatConn, ensure_vigilrx_schema


def _resolve_dsn() -> str:
    # Prefer direct/unpooled connection for bulk copy if available in .env.local or env.
    for key in ("DATABASE_URL_UNPOOLED", "DATABASE_URL"):
        if os.environ.get(key, "").strip():
            return os.environ[key].strip()
    env_local = REPO_ROOT / ".env.local"
    if env_local.exists():
        vals = dotenv_values(env_local)
        for key in ("DATABASE_URL_UNPOOLED", "DATABASE_URL"):
            v = (vals.get(key) or "").strip()
            if v:
                return v
    if settings.database_url.strip():
        return settings.database_url.strip()
    raise RuntimeError("No DATABASE_URL_UNPOOLED or DATABASE_URL found in environment or .env.local.")


def main() -> None:
    sqlite_path = settings.vigilrx_db_path
    if not sqlite_path.exists():
        raise FileNotFoundError(f"Local SQLite database not found: {sqlite_path}")

    dsn = _resolve_dsn()
    sconn = sqlite3.connect(str(sqlite_path))
    sconn.row_factory = sqlite3.Row

    pg = PgCompatConn(dsn)
    try:
        ensure_vigilrx_schema(pg)

        existing_ids = {
            r["report_id"] for r in pg.execute("SELECT report_id FROM adr_reports").fetchall()
        }

        reports = sconn.execute(
            """
            SELECT report_id, coarse_date, age_group, city, state,
                   onset_timing, dechallenge, concurrent_meds_flag,
                   patient_intensity, highest_urgency, serious_outcome_status,
                   is_simulated, intake_mode, batch_tag
            FROM adr_reports
            """
        ).fetchall()

        new_reports = [r for r in reports if r["report_id"] not in existing_ids]
        new_ids = {r["report_id"] for r in new_reports}

        if new_reports:
            pg.executemany(
                """
                INSERT INTO adr_reports (
                    report_id, coarse_date, age_group, city, state,
                    onset_timing, dechallenge, concurrent_meds_flag,
                    patient_intensity, highest_urgency, serious_outcome_status,
                    is_simulated, intake_mode, batch_tag
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (report_id) DO NOTHING
                """,
                [tuple(r) for r in new_reports],
            )

            drugs = [
                tuple(r)
                for r in sconn.execute(
                    """
                    SELECT report_id, brand_input, resolved_brand, identity_confidence,
                           dose_text, medicine_role, salts_json
                    FROM report_drugs
                    """
                ).fetchall()
                if r["report_id"] in new_ids
            ]
            if drugs:
                pg.executemany(
                    """
                    INSERT INTO report_drugs (
                        report_id, brand_input, resolved_brand, identity_confidence,
                        dose_text, medicine_role, salts_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    drugs,
                )

            salts = [
                tuple(r)
                for r in sconn.execute(
                    """
                    SELECT report_id, canonical_salt, display_salt, strength_text, medicine_role
                    FROM report_salts
                    """
                ).fetchall()
                if r["report_id"] in new_ids
            ]
            if salts:
                pg.executemany(
                    """
                    INSERT INTO report_salts (
                        report_id, canonical_salt, display_salt, strength_text, medicine_role
                    ) VALUES (?, ?, ?, ?, ?)
                    """,
                    salts,
                )

            reactions = [
                tuple(r)
                for r in sconn.execute(
                    """
                    SELECT report_id, meddra_pt, expectedness, seriousness, patient_intensity, urgency
                    FROM report_reactions
                    """
                ).fetchall()
                if r["report_id"] in new_ids
            ]
            if reactions:
                pg.executemany(
                    """
                    INSERT INTO report_reactions (
                        report_id, meddra_pt, expectedness, seriousness, patient_intensity, urgency
                    ) VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    reactions,
                )

        bm_rows = sconn.execute("SELECT run_key, created_at, payload_json FROM benchmark_runs").fetchall()
        for b in bm_rows:
            pg.execute(
                """
                INSERT INTO benchmark_runs (run_key, created_at, payload_json)
                VALUES (?, ?, ?)
                ON CONFLICT (run_key) DO UPDATE
                SET created_at = EXCLUDED.created_at, payload_json = EXCLUDED.payload_json
                """,
                tuple(b),
            )

        pg.commit()

        pg_tot = pg.execute("SELECT COUNT(*) FROM adr_reports").fetchone()[0]
        pg_sim = pg.execute("SELECT COUNT(*) FROM adr_reports WHERE is_simulated = 1").fetchone()[0]
        pg_live = pg.execute("SELECT COUNT(*) FROM adr_reports WHERE is_simulated = 0").fetchone()[0]
        print(f"[COPIED] newly_inserted={len(new_reports)} | neon_total={pg_tot} (simulated={pg_sim}, live={pg_live})")
    finally:
        sconn.close()
        pg.close()


if __name__ == "__main__":
    main()
