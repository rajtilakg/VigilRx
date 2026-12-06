from __future__ import annotations

import atexit
import queue
import sqlite3
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterable, Iterator, Optional

from app.config import settings


class PgRow:
    """Drop-in sqlite3.Row compatible wrapper supporting both column-name and positional access."""

    def __init__(self, columns: list[str], values: tuple[Any, ...]) -> None:
        self._cols = columns
        self._vals = values
        self._map = dict(zip(columns, values))

    def __getitem__(self, key: str | int) -> Any:
        if isinstance(key, int):
            return self._vals[key]
        return self._map[key]

    def get(self, key: str, default: Any = None) -> Any:
        return self._map.get(key, default)

    def keys(self) -> list[str]:
        return list(self._cols)

    def __contains__(self, key: object) -> bool:
        return key in self._map

    def __iter__(self):
        return iter(self._vals)

    def __len__(self) -> int:
        return len(self._vals)


class PgCompatCursor:
    def __init__(self, cur: Any) -> None:
        self._cur = cur
        self.rowcount: int = getattr(cur, "rowcount", -1)
        self._cols: list[str] = [d.name for d in cur.description] if cur.description else []

    def fetchone(self) -> Optional[PgRow]:
        row = self._cur.fetchone()
        return PgRow(self._cols, tuple(row)) if row is not None else None

    def fetchall(self) -> list[PgRow]:
        rows = self._cur.fetchall()
        return [PgRow(self._cols, tuple(r)) for r in rows]


def _translate_sql(sql: str, has_params: bool) -> str:
    """Convert sqlite '?' placeholders into psycopg '%s' while preserving literal '%' when params are bound."""
    out: list[str] = []
    in_quote = False
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        if ch == "'":
            out.append(ch)
            if in_quote and i + 1 < n and sql[i + 1] == "'":
                out.append("'")
                i += 2
                continue
            in_quote = not in_quote
        elif ch == "?" and not in_quote and has_params:
            out.append("%s")
        elif ch == "%" and has_params:
            out.append("%%")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


_PG_POOL_LOCK = threading.Lock()
_PG_POOLS: dict[str, queue.LifoQueue[tuple[Any, float]]] = {}
_PG_MAX_POOL_SIZE = 6
_PG_IDLE_TTL_SECONDS = 240.0
_PG_PING_AFTER_SECONDS = 45.0

_SCHEMA_LOCK = threading.Lock()
_PG_SCHEMA_ENSURED_DSNS: set[str] = set()
_WAL_INITIALIZED_PATHS: set[str] = set()


def _get_pg_pool(dsn: str) -> queue.LifoQueue[tuple[Any, float]]:
    with _PG_POOL_LOCK:
        pool = _PG_POOLS.get(dsn)
        if pool is None:
            pool = queue.LifoQueue(maxsize=_PG_MAX_POOL_SIZE)
            _PG_POOLS[dsn] = pool
        return pool


def _acquire_pg_raw(dsn: str) -> Any:
    import psycopg

    pool = _get_pg_pool(dsn)
    now = time.monotonic()
    while True:
        try:
            raw_conn, last_used = pool.get_nowait()
        except queue.Empty:
            break
        if getattr(raw_conn, "closed", True) or getattr(raw_conn, "broken", False):
            continue
        if (now - last_used) > _PG_IDLE_TTL_SECONDS:
            try:
                raw_conn.close()
            except Exception:
                pass
            continue
        if (now - last_used) > _PG_PING_AFTER_SECONDS:
            try:
                raw_conn.execute("SELECT 1")
                raw_conn.rollback()
            except Exception:
                try:
                    raw_conn.close()
                except Exception:
                    pass
                continue
        return raw_conn
    return psycopg.connect(dsn, connect_timeout=15)


def _release_pg_raw(dsn: str, raw_conn: Any) -> None:
    if raw_conn is None or getattr(raw_conn, "closed", True) or getattr(raw_conn, "broken", False):
        return
    try:
        # Leave connection in clean IDLE state before returning to pool
        raw_conn.rollback()
    except Exception:
        try:
            raw_conn.close()
        except Exception:
            pass
        return
    pool = _get_pg_pool(dsn)
    try:
        pool.put_nowait((raw_conn, time.monotonic()))
    except queue.Full:
        try:
            raw_conn.close()
        except Exception:
            pass


def _close_all_pg_pools() -> None:
    with _PG_POOL_LOCK:
        pools = list(_PG_POOLS.values())
        _PG_POOLS.clear()
    for pool in pools:
        while True:
            try:
                raw_conn, _ = pool.get_nowait()
                raw_conn.close()
            except queue.Empty:
                break
            except Exception:
                pass


atexit.register(_close_all_pg_pools)


class PgCompatConn:
    """Thin compatibility wrapper around a pooled psycopg.Connection matching sqlite3.Connection calls."""

    is_postgres = True

    def __init__(self, dsn: str, pooled: bool = False) -> None:
        self._dsn = dsn
        self._pooled = pooled
        if pooled:
            self._conn = _acquire_pg_raw(dsn)
        else:
            import psycopg

            self._conn = psycopg.connect(dsn, connect_timeout=15)

    def execute(self, sql: str, params: Optional[Iterable[Any]] = None) -> PgCompatCursor:
        param_tuple = tuple(params) if params is not None else None
        pg_sql = _translate_sql(sql, has_params=param_tuple is not None)
        cur = self._conn.execute(pg_sql, param_tuple)
        return PgCompatCursor(cur)

    def executemany(self, sql: str, seq_of_params: Iterable[Iterable[Any]]) -> None:
        pg_sql = _translate_sql(sql, has_params=True)
        with self._conn.cursor() as cur:
            cur.executemany(pg_sql, [tuple(p) for p in seq_of_params])

    def executescript(self, sql: str) -> None:
        for stmt in sql.split(";"):
            cleaned = stmt.strip()
            if cleaned:
                self._conn.execute(cleaned)

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        if self._conn is None:
            return
        raw = self._conn
        self._conn = None
        if self._pooled:
            _release_pg_raw(self._dsn, raw)
        else:
            raw.close()


def _connect(db_path: Path, is_knowledge: bool = False) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    path_key = str(db_path.resolve())
    conn = sqlite3.connect(str(db_path), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    if path_key not in _WAL_INITIALIZED_PATHS:
        try:
            conn.execute("PRAGMA journal_mode=WAL;")
            _WAL_INITIALIZED_PATHS.add(path_key)
        except sqlite3.OperationalError:
            pass
    if is_knowledge:
        conn.execute("PRAGMA temp_store=MEMORY;")
        conn.execute("PRAGMA cache_size=-16000;")
    else:
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
    return conn


@contextmanager
def get_knowledge_conn() -> Iterator[sqlite3.Connection]:
    conn = _connect(settings.knowledge_db_path, is_knowledge=True)
    try:
        yield conn
    finally:
        conn.close()


@contextmanager
def get_vigilrx_conn() -> Iterator[sqlite3.Connection | PgCompatConn]:
    dsn = settings.database_url.strip()
    if dsn:
        conn: sqlite3.Connection | PgCompatConn = PgCompatConn(dsn, pooled=True)
    else:
        conn = _connect(settings.vigilrx_db_path, is_knowledge=False)
    try:
        yield conn
    finally:
        conn.close()


def ensure_vigilrx_schema(conn: sqlite3.Connection | PgCompatConn) -> None:
    """Create VigilRx operational tables with strict zero-raw-text/zero-PII design."""
    if getattr(conn, "is_postgres", False):
        dsn = getattr(conn, "_dsn", "")
        if dsn and dsn in _PG_SCHEMA_ENSURED_DSNS:
            return
        with _SCHEMA_LOCK:
            if dsn and dsn in _PG_SCHEMA_ENSURED_DSNS:
                return
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS adr_reports (
                    report_id TEXT PRIMARY KEY,
                    coarse_date TEXT NOT NULL,
                    age_group TEXT NOT NULL,
                    sex TEXT NOT NULL DEFAULT 'unknown',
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
                    id SERIAL PRIMARY KEY,
                    report_id TEXT NOT NULL REFERENCES adr_reports(report_id) ON DELETE CASCADE,
                    brand_input TEXT NOT NULL,
                    resolved_brand TEXT NOT NULL,
                    identity_confidence TEXT NOT NULL,
                    dose_text TEXT,
                    medicine_role TEXT NOT NULL DEFAULT 'suspected',
                    salts_json TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS report_salts (
                    id SERIAL PRIMARY KEY,
                    report_id TEXT NOT NULL REFERENCES adr_reports(report_id) ON DELETE CASCADE,
                    canonical_salt TEXT NOT NULL,
                    display_salt TEXT NOT NULL,
                    strength_text TEXT,
                    medicine_role TEXT NOT NULL DEFAULT 'suspected'
                );

                CREATE TABLE IF NOT EXISTS report_reactions (
                    id SERIAL PRIMARY KEY,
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
                ALTER TABLE adr_reports ADD COLUMN IF NOT EXISTS sex TEXT NOT NULL DEFAULT 'unknown';
                """
            )
            conn.commit()
            if dsn:
                _PG_SCHEMA_ENSURED_DSNS.add(dsn)
        return

    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS adr_reports (
            report_id TEXT PRIMARY KEY,
            coarse_date TEXT NOT NULL,
            age_group TEXT NOT NULL,
            sex TEXT NOT NULL DEFAULT 'unknown',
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
    if "sex" not in rep_cols:
        conn.execute(
            "ALTER TABLE adr_reports ADD COLUMN sex TEXT NOT NULL DEFAULT 'unknown'"
        )
    for tbl in ("report_drugs", "report_salts"):
        cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({tbl})").fetchall()}
        if "medicine_role" not in cols:
            conn.execute(f"ALTER TABLE {tbl} ADD COLUMN medicine_role TEXT NOT NULL DEFAULT 'suspected'")
    conn.commit()
