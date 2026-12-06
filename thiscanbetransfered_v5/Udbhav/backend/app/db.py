from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from app.config import settings


def _connect(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


@contextmanager
def get_knowledge_conn() -> Iterator[sqlite3.Connection]:
    conn = _connect(settings.knowledge_db_path)
    try:
        yield conn
    finally:
        conn.close()


@contextmanager
def get_vigilrx_conn() -> Iterator[sqlite3.Connection]:
    conn = _connect(settings.vigilrx_db_path)
    try:
        yield conn
    finally:
        conn.close()


def ensure_vigilrx_schema(conn: sqlite3.Connection) -> None:
    """Create VigilRx operational tables with strict zero-raw-text/zero-PII design."""
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS adr_reports (
            report_id TEXT PRIMARY KEY,
            coarse_date TEXT NOT NULL,
            age_group TEXT NOT NULL,
            city TEXT NOT NULL,
            state TEXT NOT NULL,
            onset_timing TEXT NOT NULL,
            dechallenge TEXT NOT NULL,
            concurrent_meds_flag TEXT NOT NULL,
            patient_intensity TEXT NOT NULL,
            highest_urgency TEXT NOT NULL,
            serious_outcome_status TEXT NOT NULL DEFAULT 'unknown',
            is_simulated INTEGER NOT NULL DEFAULT 0,
            intake_mode TEXT NOT NULL DEFAULT 'manual',
            batch_tag TEXT
        );

        CREATE TABLE IF NOT EXISTS report_drugs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            report_id TEXT NOT NULL REFERENCES adr_reports(report_id) ON DELETE CASCADE,
            brand_input TEXT NOT NULL,
            resolved_brand TEXT NOT NULL,
            identity_confidence TEXT NOT NULL,
            dose_text TEXT,
            medicine_role TEXT NOT NULL DEFAULT 'suspected',
            salts_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS report_salts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            report_id TEXT NOT NULL REFERENCES adr_reports(report_id) ON DELETE CASCADE,
            canonical_salt TEXT NOT NULL,
            display_salt TEXT NOT NULL,
            strength_text TEXT,
            medicine_role TEXT NOT NULL DEFAULT 'suspected'
        );

        CREATE TABLE IF NOT EXISTS report_reactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            report_id TEXT NOT NULL REFERENCES adr_reports(report_id) ON DELETE CASCADE,
            meddra_pt TEXT NOT NULL,
            expectedness TEXT NOT NULL,
            seriousness TEXT NOT NULL,
            patient_intensity TEXT NOT NULL,
            urgency TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS benchmark_runs (
            run_key TEXT PRIMARY KEY,
            created_at TEXT NOT NULL,
            payload_json TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_reports_sim_date ON adr_reports(is_simulated, coarse_date);
        CREATE INDEX IF NOT EXISTS idx_reports_geo ON adr_reports(state, city);
        CREATE INDEX IF NOT EXISTS idx_reports_age ON adr_reports(age_group);
        CREATE INDEX IF NOT EXISTS idx_salts_pair ON report_salts(canonical_salt, report_id);
        CREATE INDEX IF NOT EXISTS idx_rx_pair ON report_reactions(meddra_pt, report_id);
        """
    )
    # Safe additive migration for pre-existing local SQLite databases
    rep_cols = {r["name"] for r in conn.execute("PRAGMA table_info(adr_reports)").fetchall()}
    if "serious_outcome_status" not in rep_cols:
        conn.execute(
            "ALTER TABLE adr_reports ADD COLUMN serious_outcome_status TEXT NOT NULL DEFAULT 'unknown'"
        )
    for tbl in ("report_drugs", "report_salts"):
        cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({tbl})").fetchall()}
        if "medicine_role" not in cols:
            conn.execute(f"ALTER TABLE {tbl} ADD COLUMN medicine_role TEXT NOT NULL DEFAULT 'suspected'")
    conn.commit()
