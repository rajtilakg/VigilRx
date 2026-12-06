from __future__ import annotations

import math
import re
import threading
import time
from datetime import date, timedelta
from functools import lru_cache
from typing import Any, Literal, Optional

from scipy.stats import hypergeom

from app.config import settings
from app.core.inn_usan import resolve_inn_usan
from app.core.knowledge_comparator import (
    _match_reaction_in_label_sections,
    check_sider_coverage_and_reaction,
    fetch_openfda_label_sections,
)
from app.db import ensure_vigilrx_schema, get_vigilrx_conn
from app.schemas import (
    ComboSignalRecord,
    ContingencyTable,
    HeatmapCell,
    HeatmapMatrix,
    ObservatoryResponse,
    SignalRecord,
)

MIN_CELL_SUPPRESSION = 5

_ANALYTICS_CACHE_LOCK = threading.Lock()
_ANALYTICS_CACHE_VERSION = 0
_OBSERVATORY_CACHE: dict[tuple[Any, ...], tuple[float, ObservatoryResponse]] = {}
_AUX_ANALYTICS_CACHE: dict[tuple[Any, ...], tuple[float, Any]] = {}
_ANALYTICS_CACHE_TTL_SECONDS = 120.0
_ANALYTICS_CACHE_MAX_ENTRIES = 64


def invalidate_analytics_cache() -> None:
    """Call after any write/delete to adr_reports so Trends & Filters reflect new data immediately."""
    global _ANALYTICS_CACHE_VERSION
    with _ANALYTICS_CACHE_LOCK:
        _ANALYTICS_CACHE_VERSION += 1
        _OBSERVATORY_CACHE.clear()
        _AUX_ANALYTICS_CACHE.clear()


def analytics_db_token() -> tuple[Any, ...]:
    """Identify current DB state: version counter + DSN (Postgres) or file+WAL mtime (SQLite)."""
    dsn = settings.database_url.strip()
    if dsn:
        return ("pg", dsn, _ANALYTICS_CACHE_VERSION)
    db_path = settings.vigilrx_db_path
    wal_path = db_path.parent / f"{db_path.name}-wal"
    try:
        db_mt = db_path.stat().st_mtime_ns
    except OSError:
        db_mt = 0
    try:
        wal_mt = wal_path.stat().st_mtime_ns
    except OSError:
        wal_mt = 0
    return ("sqlite", str(db_path), db_mt, wal_mt, _ANALYTICS_CACHE_VERSION)


def get_aux_analytics_cached(key: tuple[Any, ...]) -> tuple[bool, Any]:
    now = time.monotonic()
    full_key = (analytics_db_token(), *key)
    with _ANALYTICS_CACHE_LOCK:
        hit = _AUX_ANALYTICS_CACHE.get(full_key)
        if hit and (now - hit[0]) < _ANALYTICS_CACHE_TTL_SECONDS:
            return True, hit[1]
    return False, None


def set_aux_analytics_cached(key: tuple[Any, ...], value: Any) -> None:
    full_key = (analytics_db_token(), *key)
    with _ANALYTICS_CACHE_LOCK:
        if len(_AUX_ANALYTICS_CACHE) >= _ANALYTICS_CACHE_MAX_ENTRIES:
            _AUX_ANALYTICS_CACHE.clear()
        _AUX_ANALYTICS_CACHE[full_key] = (time.monotonic(), value)

COUNTING_RULE_DESCRIPTION = (
    "FAERS Report-Level Co-Occurrence Convention: Each unique VigilRx submission (report_id) is counted "
    "once toward Drug Salt D if D appears among its resolved active ingredients (single or multi-drug), "
    "and once toward Reaction R if MedDRA PT R is reported. Denominators (N) are always computed over the "
    "entire active cohort before applying ingredient display filters. IC/IC₀₂₅ uses the published Norén "
    "Bayesian shrinkage approximation; pair-level screening and city enrichment use exact hypergeometric "
    "tests with Benjamini-Hochberg FDR correction; demographic and matrix cells with n < 5 reports are suppressed."
)


def _benjamini_hochberg(p_values: list[float]) -> list[float]:
    """Return Benjamini-Hochberg FDR q-values aligned to the input order."""
    m = len(p_values)
    if m == 0:
        return []
    indexed = sorted(enumerate(p_values), key=lambda t: t[1])
    q_values = [1.0] * m
    running_min = 1.0
    for rank_idx in range(m - 1, -1, -1):
        orig_idx, raw_p = indexed[rank_idx]
        rank = rank_idx + 1
        adj = min(running_min, raw_p * m / float(rank))
        running_min = adj
        q_values[orig_idx] = min(1.0, max(0.0, adj))
    return q_values


def classify_evidence_stability(report_count: int, prr_ci_lower: float, prr_ci_upper: float) -> tuple[str, float]:
    """Classify statistical stability using report count and scale-free log-CI width."""
    log_width = round(math.log(max(prr_ci_upper, 1e-9) / max(prr_ci_lower, 1e-9)), 2)
    if report_count < 10 or log_width > 2.2:
        return "limited", log_width
    if report_count < 25 or log_width > 1.3:
        return "moderate", log_width
    return "stable", log_width


def compute_disproportionality(a: int, b: int, c: int, d: int) -> dict[str, float]:
    """Compute PRR (95% CI), Yates chi-squared, ROR (95% CI), WHO Bayesian IC/IC_025, and exact hypergeometric p."""
    n = a + b + c + d
    if n <= 0 or (a + b) == 0 or (a + c) == 0:
        return {
            "expected_count": 0.0,
            "prr": 0.0,
            "prr_ci_lower": 0.0,
            "prr_ci_upper": 0.0,
            "prr_ci_log_width": 0.0,
            "chi2_yates": 0.0,
            "ror": 0.0,
            "ror_ci_lower": 0.0,
            "ror_ci_upper": 0.0,
            "ic": 0.0,
            "ic_025": -1.0,
            "pair_p_value": 1.0,
        }

    # Haldane-Anscombe 0.5 continuity correction for zero-cell stability
    a_c = a if a > 0 else 0.5
    b_c = b if b > 0 else 0.5
    c_c = c if c > 0 else 0.5
    d_c = d if d > 0 else 0.5

    p_drug = a_c / (a_c + b_c)
    p_other = c_c / (c_c + d_c)
    prr = p_drug / p_other if p_other > 0 else 0.0
    se_ln_prr = math.sqrt((1.0 / a_c) - (1.0 / (a_c + b_c)) + (1.0 / c_c) - (1.0 / (c_c + d_c)))
    prr_low = math.exp(math.log(max(prr, 1e-9)) - 1.96 * se_ln_prr)
    prr_high = math.exp(math.log(max(prr, 1e-9)) + 1.96 * se_ln_prr)
    prr_ci_log_width = math.log(max(prr_high, 1e-9) / max(prr_low, 1e-9))

    denom_chi = (a + b) * (c + d) * (a + c) * (b + d)
    if denom_chi > 0:
        diff = abs(a * d - b * c) - (n / 2.0)
        chi2 = (n * (max(0.0, diff) ** 2)) / denom_chi
    else:
        chi2 = 0.0

    ror = (a_c * d_c) / (b_c * c_c)
    se_ln_ror = math.sqrt((1.0 / a_c) + (1.0 / b_c) + (1.0 / c_c) + (1.0 / d_c))
    ror_low = math.exp(math.log(max(ror, 1e-9)) - 1.96 * se_ln_ror)
    ror_high = math.exp(math.log(max(ror, 1e-9)) + 1.96 * se_ln_ror)

    # WHO-UMC BCPNN shrinkage Information Component (IC & Norén IC_025 lower bound)
    expected = ((a + b) * (a + c)) / float(n)
    ic = math.log2((a + 0.5) / (expected + 0.5))
    ic_025 = ic - 3.3 * ((a + 0.5) ** -0.5) - 2.0 * ((a + 0.5) ** -1.5)

    # Exact one-sided right-tail Fisher/hypergeometric p-value for over-reporting
    pair_p = float(hypergeom.sf(a - 1, n, a + c, a + b)) if a > 0 else 1.0

    return {
        "expected_count": round(expected, 2),
        "prr": round(prr, 2),
        "prr_ci_lower": round(prr_low, 2),
        "prr_ci_upper": round(prr_high, 2),
        "prr_ci_log_width": round(prr_ci_log_width, 2),
        "chi2_yates": round(chi2, 2),
        "ror": round(ror, 2),
        "ror_ci_lower": round(ror_low, 2),
        "ror_ci_upper": round(ror_high, 2),
        "ic": round(ic, 2),
        "ic_025": round(ic_025, 2),
        "pair_p_value": pair_p,
    }


def _triage_priority(
    metrics: dict[str, float],
    stat_strength: str,
    is_confirmed_unlisted: bool,
    high_ser: bool,
    best_fdr_p: Optional[float],
    ser_pct: Optional[float],
    ser_known: int,
    report_count: int,
) -> tuple[str, str]:
    """Rule-based triage priority. Monotonic in statistical strength: a STRONG signal never
    ranks below a MODERATE one with otherwise identical clinical context."""
    geo_hit = best_fdr_p is not None and best_fdr_p < 0.001
    is_disproportionate = stat_strength in ("strong", "moderate")

    if is_disproportionate and (is_confirmed_unlisted or high_ser or geo_hit):
        drivers: list[str] = []
        if is_confirmed_unlisted:
            drivers.append("not listed in checked references")
        if high_ser and ser_pct is not None:
            drivers.append(f"{ser_pct}% serious (known n={ser_known})")
        if geo_hit:
            drivers.append(f"exploratory geo FDR p={best_fdr_p:.1e}")
        reason = (
            f"IC_025≈{metrics['ic_025']} (>0), PRR={metrics['prr']} (>=2), " + ", ".join(drivers)
        )
        return "high", reason
    if is_disproportionate or (is_confirmed_unlisted and report_count >= 5):
        label = "Strong" if stat_strength == "strong" else "Moderate"
        return (
            "medium",
            f"{label} disproportionality (PRR={metrics['prr']}, IC_025≈{metrics['ic_025']}); monitor pattern.",
        )
    return "low", "Expected reaction, reference unavailable, or below disproportionality threshold."


@lru_cache(maxsize=2048)
def _check_expectedness_cached_impl(db_key: str, canonical_salt: str, meddra_pt: str) -> str:
    """Strict offline/cache-only expectedness check (zero live HTTP calls during Observatory load)."""
    _, usan, _, _ = resolve_inn_usan(canonical_salt)
    drug_in_sider, sider_matched, sider_freq = check_sider_coverage_and_reaction(canonical_salt, usan, meddra_pt)
    if sider_matched:
        return f"Listed in SIDER 4.1: {sider_freq}" if sider_freq else "Listed in SIDER 4.1"

    label_payload, _, _ = fetch_openfda_label_sections(usan, cache_only=True)
    label_lists_it = bool(
        label_payload.get("found")
        and _match_reaction_in_label_sections(label_payload.get("sections", []), meddra_pt)
    )
    if label_lists_it:
        return "Listed on openFDA Label"

    if not drug_in_sider:
        # SIDER cannot say anything about this drug, so absence there is NOT evidence of a new
        # reaction. These labels deliberately do not start with "Not found"/"Not listed", which
        # is what marks a signal as a confirmed unlisted (possible new) reaction.
        if label_payload.get("unavailable"):
            return "Drug not in SIDER 4.1; openFDA label not cached"
        if label_payload.get("non_us_drug"):
            return "Drug not in SIDER 4.1; no US FDA label"
        if label_payload.get("found"):
            return "Drug not in SIDER 4.1; not on openFDA label"
        return "Drug not in SIDER 4.1; reference unavailable"

    if label_payload.get("unavailable"):
        return "Not listed in SIDER 4.1 (openFDA label uncached)"
    if label_payload.get("non_us_drug"):
        return "Not listed in SIDER 4.1 (no US FDA label)"
    if label_payload.get("found"):
        return "Not found in checked SIDER + openFDA labels"
    return "Not listed in SIDER 4.1 (openFDA label unavailable)"


def _check_expectedness_cached_only(canonical_salt: str, meddra_pt: str) -> str:
    return _check_expectedness_cached_impl(str(settings.knowledge_db_path), canonical_salt, meddra_pt)


WEEKS_SHOWN = 12
_ISO_WEEK_RE = re.compile(r"^(\d{4})-W(\d{2})$")


def _iso_week_start(label: str) -> Optional[date]:
    """'2026-W49' -> Monday of that ISO week; None for anything else."""
    m = _ISO_WEEK_RE.match(label or "")
    if not m:
        return None
    try:
        return date.fromisocalendar(int(m.group(1)), int(m.group(2)), 1)
    except ValueError:
        return None


def build_weekly_trends(week_counts: dict[str, dict[str, int]], weeks: int = WEEKS_SHOWN) -> tuple[list[dict[str, Any]], int]:
    """Continuous run of ISO weeks (oldest first) ending at the latest week that has reports.

    week_counts: {"2026-W49": {"total": n, "serious": k}}. Weeks with no reports are shown as 0 (no one
    can be singled out by an empty week); weeks with 1-4 reports are suppressed (n < 5).
    Returns (rows, number of suppressed weeks)."""
    starts = {wk: _iso_week_start(wk) for wk in week_counts}
    starts = {wk: d for wk, d in starts.items() if d is not None}
    if not starts:
        return [], 0
    latest = max(starts.values())
    first = max(min(starts.values()), latest - timedelta(weeks=weeks - 1))
    by_start = {d: week_counts[wk] for wk, d in starts.items()}
    rows: list[dict[str, Any]] = []
    suppressed = 0
    d = first
    while d <= latest:
        iso_y, iso_w, _ = d.isocalendar()
        counts = by_start.get(d, {"total": 0, "serious": 0})
        row: dict[str, Any] = {"week": f"{iso_y}-W{iso_w:02d}", "week_start": d.isoformat()}
        if 0 < counts["total"] < MIN_CELL_SUPPRESSION:
            suppressed += 1
            row.update({"suppressed": True, "report_count": None, "serious_count": None})
        else:
            row.update({"suppressed": False, "report_count": counts["total"], "serious_count": counts["serious"]})
        rows.append(row)
        d += timedelta(weeks=1)
    return rows, suppressed


def build_observatory_snapshot(
    cohort_filter: Literal["all", "simulated", "live"] = "all",
    drug_filter: Optional[str] = None,
    age_filter: Optional[str] = None,
    state_filter: Optional[str] = None,
    role_scope: Literal["suspected", "all"] = "suspected",
) -> ObservatoryResponse:
    drug_filter_norm = drug_filter.strip().lower() if drug_filter and drug_filter != "all" else None
    cache_key = (
        analytics_db_token(),
        cohort_filter,
        drug_filter_norm,
        age_filter if age_filter and age_filter != "all" else None,
        state_filter if state_filter and state_filter != "all" else None,
        role_scope,
    )
    now = time.monotonic()
    with _ANALYTICS_CACHE_LOCK:
        cached = _OBSERVATORY_CACHE.get(cache_key)
        if cached and (now - cached[0]) < _ANALYTICS_CACHE_TTL_SECONDS:
            return cached[1]

    with get_vigilrx_conn() as conn:
        ensure_vigilrx_schema(conn)

        where_clauses = ["1=1"]
        params: list[Any] = []
        if cohort_filter == "simulated":
            where_clauses.append("r.is_simulated = 1")
        elif cohort_filter == "live":
            where_clauses.append("r.is_simulated = 0")
        if age_filter and age_filter != "all":
            where_clauses.append("r.age_group = ?")
            params.append(age_filter)
        if state_filter and state_filter != "all":
            where_clauses.append("r.state = ?")
            params.append(state_filter)

        where_sql = " AND ".join(where_clauses)

        report_rows = conn.execute(
            f"""
            SELECT r.report_id, r.age_group, COALESCE(r.sex, 'unknown') AS sex, r.city, r.state, r.onset_timing,
                   r.dechallenge, r.concurrent_meds_flag, r.is_simulated, r.coarse_date
            FROM adr_reports r
            WHERE {where_sql}
            """,
            params,
        ).fetchall()

        report_meta = {str(r["report_id"]): dict(r) for r in report_rows}
        n_total = len(report_meta)
        sim_cnt = sum(1 for m in report_meta.values() if m["is_simulated"])
        live_cnt = n_total - sim_cnt

        if n_total == 0:
            empty_resp = ObservatoryResponse(
                is_simulated_cohort=False,
                cohort_banner="No reports match the current filters.",
                counting_rule=COUNTING_RULE_DESCRIPTION,
                total_reports=0,
                simulated_reports=0,
                live_reports=0,
                active_signals_count=0,
                combo_signals_count=0,
                geo_clusters_count=0,
                signals=[],
                combo_signals=[],
                geo_trends=[],
                age_trends=[],
                suppressed_cells_count=0,
            )
            with _ANALYTICS_CACHE_LOCK:
                if len(_OBSERVATORY_CACHE) >= _ANALYTICS_CACHE_MAX_ENTRIES:
                    _OBSERVATORY_CACHE.clear()
                _OBSERVATORY_CACHE[cache_key] = (time.monotonic(), empty_resp)
            return empty_resp

        if role_scope == "suspected":
            salt_rows = conn.execute(
                f"""
                SELECT s.report_id, s.canonical_salt, s.display_salt
                FROM report_salts s
                JOIN adr_reports r ON r.report_id = s.report_id
                WHERE s.medicine_role = 'suspected' AND {where_sql}
                """,
                params,
            ).fetchall()
            drug_cnt_rows = conn.execute(
                f"""
                SELECT d.report_id, COUNT(*) AS cnt
                FROM report_drugs d
                JOIN adr_reports r ON r.report_id = d.report_id
                WHERE d.medicine_role = 'suspected' AND {where_sql}
                GROUP BY d.report_id
                """,
                params,
            ).fetchall()
        else:
            salt_rows = conn.execute(
                f"""
                SELECT s.report_id, s.canonical_salt, s.display_salt
                FROM report_salts s
                JOIN adr_reports r ON r.report_id = s.report_id
                WHERE s.medicine_role IN ('suspected', 'concomitant') AND {where_sql}
                """,
                params,
            ).fetchall()
            drug_cnt_rows = conn.execute(
                f"""
                SELECT d.report_id, COUNT(*) AS cnt
                FROM report_drugs d
                JOIN adr_reports r ON r.report_id = d.report_id
                WHERE d.medicine_role IN ('suspected', 'concomitant') AND {where_sql}
                GROUP BY d.report_id
                """,
                params,
            ).fetchall()
        rx_rows = conn.execute(
            f"""
            SELECT rx.report_id, rx.meddra_pt, rx.expectedness, rx.seriousness
            FROM report_reactions rx
            JOIN adr_reports r ON r.report_id = rx.report_id
            WHERE {where_sql}
            """,
            params,
        ).fetchall()

    report_drug_counts = {str(r["report_id"]): int(r["cnt"]) for r in drug_cnt_rows}

    def _lower_salts(rid: str) -> set[str]:
        return {s.lower() for s in report_salts.get(rid, set())}

    report_salts: dict[str, set[str]] = {}
    salt_display: dict[str, str] = {}
    for s in salt_rows:
        rid = str(s["report_id"])
        if rid not in report_meta:
            continue
        cs = str(s["canonical_salt"])
        report_salts.setdefault(rid, set()).add(cs)
        salt_display.setdefault(cs, str(s["display_salt"]))

    report_pts: dict[str, set[str]] = {}
    serious_report_ids: set[str] = set()
    pair_serious_states: dict[tuple[str, str], dict[str, int]] = {}
    for rx in rx_rows:
        rid = str(rx["report_id"])
        if rid not in report_meta:
            continue
        pt = str(rx["meddra_pt"])
        report_pts.setdefault(rid, set()).add(pt)
        ser_val = str(rx["seriousness"])
        if ser_val == "serious_medical_event":
            serious_report_ids.add(rid)
        for cs in report_salts.get(rid, set()):
            st = pair_serious_states.setdefault(
                (cs, pt), {"serious": 0, "non_serious": 0, "undetermined": 0}
            )
            if ser_val == "serious_medical_event":
                st["serious"] += 1
            elif ser_val == "non_serious":
                st["non_serious"] += 1
            else:
                st["undetermined"] += 1

    # IMPORTANT: Compute ALL marginals over the COMPLETE selected cohort (including reports
    # with unresolved salts in pt_reports) BEFORE applying drug_filter to displayed output!
    drug_reports: dict[str, set[str]] = {}
    pt_reports: dict[str, set[str]] = {}
    pair_reports: dict[tuple[str, str], set[str]] = {}

    for rid in report_meta:
        salts = report_salts.get(rid, set())
        pts = report_pts.get(rid, set())
        for cs in salts:
            drug_reports.setdefault(cs, set()).add(rid)
        for pt in pts:
            pt_reports.setdefault(pt, set()).add(rid)
            for cs in salts:
                pair_reports.setdefault((cs, pt), set()).add(rid)

    # Geo & Age baselines across the active cohort
    city_total: dict[tuple[str, str], int] = {}
    for meta in report_meta.values():
        ck = (str(meta["city"]), str(meta["state"]))
        city_total[ck] = city_total.get(ck, 0) + 1

    signals: list[SignalRecord] = []
    all_single_prrs: dict[tuple[str, str], float] = {}
    geo_clusters_count = 0
    expectedness_cache: dict[tuple[str, str], str] = {}

    # Pass 1: Compute disproportionality across ALL eligible drug-reaction pairs (a >= 3)
    # in the active cohort so pair-level BH-FDR q-values reflect the full screened family.
    eligible_pairs: list[tuple[str, str, set[str], int, int, int, int, dict[str, float]]] = []
    for (cs, pt), rids in pair_reports.items():
        a = len(rids)
        if a < 3:
            continue
        b = len(drug_reports[cs]) - a
        c = len(pt_reports[pt]) - a
        d = max(0, n_total - (a + b + c))
        metrics = compute_disproportionality(a, b, c, d)
        all_single_prrs[(cs, pt)] = metrics["prr"]
        eligible_pairs.append((cs, pt, rids, a, b, c, d, metrics))

    pairs_tested = len(eligible_pairs)
    pair_q_values = _benjamini_hochberg([item[7]["pair_p_value"] for item in eligible_pairs])

    for idx_pair, (cs, pt, rids, a, b, c, d, metrics) in enumerate(eligible_pairs):
        if drug_filter_norm and cs.lower() != drug_filter_norm:
            continue

        complete_hits = 0
        onset_known_hits = 0
        dechallenge_known_hits = 0
        sim_in_pair = 0
        city_counts: dict[str, int] = {}
        age_counts: dict[str, int] = {}
        for rid in rids:
            meta = report_meta[rid]
            if meta["is_simulated"]:
                sim_in_pair += 1
            has_onset = meta["onset_timing"] != "unsure"
            has_dech = meta["dechallenge"] != "unsure"
            if has_onset:
                onset_known_hits += 1
            if has_dech:
                dechallenge_known_hits += 1
            if has_onset and has_dech:
                complete_hits += 1
            ck = f"{meta['city']}, {meta['state']}"
            city_counts[ck] = city_counts.get(ck, 0) + 1
            ag = str(meta["age_group"])
            age_counts[ag] = age_counts.get(ag, 0) + 1

        completeness_pct = round(complete_hits * 100.0 / a, 1)
        onset_known_pct = round(onset_known_hits * 100.0 / a, 1)
        dechallenge_known_pct = round(dechallenge_known_hits * 100.0 / a, 1)
        completeness_label = (
            "high" if completeness_pct >= 70 else ("moderate" if completeness_pct >= 40 else "limited")
        )

        # Full-family exact hypergeometric test + Benjamini-Hochberg FDR across ALL eligible cities,
        # applying privacy suppression (obs >= MIN_CELL_SUPPRESSION) strictly at display time.
        full_city_pvals: list[tuple[str, int, float, float]] = []
        for (city_n, state_n), c_tot in city_total.items():
            ck = f"{city_n}, {state_n}"
            obs = city_counts.get(ck, 0)
            expected_city = a * (c_tot / float(n_total))
            if expected_city > 0:
                p_val = float(hypergeom.sf(obs - 1, n_total, c_tot, a)) if obs > 0 else 1.0
                enrich = obs / expected_city
                full_city_pvals.append((ck, obs, p_val, enrich))

        best_city = None
        best_p = None
        best_fdr_p = None
        best_enrich = None
        cities_tested = len(full_city_pvals)
        if full_city_pvals:
            q_cities = _benjamini_hochberg([row[2] for row in full_city_pvals])
            bh_adjusted = [
                (ck, obs, raw_p, fdr_p, enrich)
                for (ck, obs, raw_p, enrich), fdr_p in zip(full_city_pvals, q_cities)
            ]
            bh_adjusted.sort(key=lambda t: (t[3], t[2]))
            displayable = [row for row in bh_adjusted if row[1] >= MIN_CELL_SUPPRESSION]
            if displayable:
                best_city, _, best_p, best_fdr_p, best_enrich = displayable[0]
                best_enrich = round(best_enrich, 2)

        top_age = max(age_counts.items(), key=lambda kv: kv[1])[0] if age_counts else None
        if best_fdr_p is not None and best_fdr_p < 0.001 and (best_enrich or 0) >= 2.5:
            geo_clusters_count += 1

        ser_counts = pair_serious_states.get((cs, pt), {"serious": 0, "non_serious": 0, "undetermined": 0})
        ser_known = ser_counts["serious"] + ser_counts["non_serious"]
        undet_cnt = ser_counts["undetermined"]
        ser_pct: Optional[float] = (
            round(ser_counts["serious"] * 100.0 / ser_known, 1) if ser_known > 0 else None
        )
        # Only count symptom-level serious alerts toward High Priority when seriousness is actually known
        high_ser = ser_pct is not None and ser_pct >= 50.0

        if (cs, pt) not in expectedness_cache:
            expectedness_cache[(cs, pt)] = _check_expectedness_cached_only(cs, pt)
        exp_status = expectedness_cache[(cs, pt)]
        is_confirmed_unlisted = exp_status.startswith("Not found") or exp_status.startswith("Not listed")

        if metrics["ic_025"] > 0.5 and metrics["prr"] >= 3.0 and metrics["chi2_yates"] >= 10.0:
            stat_strength = "strong"
        elif metrics["ic_025"] > 0.0 and metrics["prr"] >= 2.0 and metrics["chi2_yates"] >= 4.0:
            stat_strength = "moderate"
        else:
            stat_strength = "weak"

        stability_lbl, log_width = classify_evidence_stability(
            a, metrics["prr_ci_lower"], metrics["prr_ci_upper"]
        )
        pair_p_rounded = round(metrics["pair_p_value"], 8)
        pair_q_rounded = round(pair_q_values[idx_pair], 8)

        priority, reason = _triage_priority(
            metrics, stat_strength, is_confirmed_unlisted, high_ser, best_fdr_p, ser_pct, ser_known, a
        )

        cohort_lbl = (
            "Simulated Demo Cohort"
            if sim_in_pair == a
            else ("Live User Cohort" if sim_in_pair == 0 else "Mixed (Simulated + Live)")
        )

        signals.append(
            SignalRecord(
                signal_id=f"{cs}::{pt}",
                canonical_salt=cs,
                display_salt=salt_display.get(cs, cs.title()),
                meddra_pt=pt,
                cohort_label=cohort_lbl,
                is_simulated_cohort=sim_in_pair > 0,
                report_count=a,
                expected_count=metrics["expected_count"],
                prr=metrics["prr"],
                prr_ci_lower=metrics["prr_ci_lower"],
                prr_ci_upper=metrics["prr_ci_upper"],
                prr_ci_log_width=log_width,
                chi2_yates=metrics["chi2_yates"],
                ror=metrics["ror"],
                ror_ci_lower=metrics["ror_ci_lower"],
                ror_ci_upper=metrics["ror_ci_upper"],
                ic=metrics["ic"],
                ic_025=metrics["ic_025"],
                pair_p_value=pair_p_rounded,
                fdr_q_value=pair_q_rounded,
                pairs_tested=pairs_tested,
                statistical_strength=stat_strength,  # type: ignore[arg-type]
                evidence_stability=stability_lbl,  # type: ignore[arg-type]
                clinical_completeness_pct=completeness_pct,
                onset_known_pct=onset_known_pct,
                dechallenge_known_pct=dechallenge_known_pct,
                clinical_completeness_label=completeness_label,  # type: ignore[arg-type]
                expectedness_status=exp_status,
                serious_count=ser_counts["serious"],
                non_serious_count=ser_counts["non_serious"],
                serious_known_count=ser_known,
                undetermined_count=undet_cnt,
                seriousness_share_pct=ser_pct,
                triage_priority=priority,  # type: ignore[arg-type]
                priority_rule_reason=reason,
                top_city=best_city,
                top_age_group=top_age if age_counts.get(top_age or "", 0) >= MIN_CELL_SUPPRESSION else "Suppressed (n<5)",
                cities_tested=cities_tested,
                poisson_cluster_p=round(best_p, 8) if best_p is not None else None,
                poisson_fdr_p=round(best_fdr_p, 8) if best_fdr_p is not None else None,
                enrichment_ratio=best_enrich,
                contingency=ContingencyTable(a=a, b=b, c=c, d=d, n_total=n_total),
            )
        )

    signals.sort(
        key=lambda s: (
            0 if s.triage_priority == "high" else (1 if s.triage_priority == "medium" else 2),
            -s.ic_025,
            -s.report_count,
        )
    )

    # Multi-drug co-reporting analysis over full cohort, then filtered by drug_filter_norm
    combo_pair_reports: dict[tuple[str, str], set[str]] = {}
    combo_pt_reports: dict[tuple[str, str, str], set[str]] = {}
    for rid, salts in report_salts.items():
        if len(salts) < 2:
            continue
        # Exclude single-product FDC tablets (only 1 entry in report_drugs)
        if rid in report_drug_counts and report_drug_counts[rid] < 2:
            continue
        sorted_s = sorted(salts)
        for i in range(len(sorted_s)):
            for j in range(i + 1, len(sorted_s)):
                sa, sb = sorted_s[i], sorted_s[j]
                combo_pair_reports.setdefault((sa, sb), set()).add(rid)
                for pt in report_pts.get(rid, set()):
                    combo_pt_reports.setdefault((sa, sb, pt), set()).add(rid)

    combo_signals: list[ComboSignalRecord] = []
    for (sa, sb, pt), rids in combo_pt_reports.items():
        if drug_filter_norm and drug_filter_norm not in (sa.lower(), sb.lower()):
            continue
        a_c = len(rids)
        if a_c < 5:
            continue
        tot_pair = len(combo_pair_reports[(sa, sb)])
        b_c = tot_pair - a_c
        c_c = len(pt_reports.get(pt, set())) - a_c
        d_c = max(0, n_total - (a_c + b_c + c_c))
        m_c = compute_disproportionality(a_c, b_c, c_c, d_c)
        prr_a = all_single_prrs.get((sa, pt), 1.0)
        prr_b = all_single_prrs.get((sb, pt), 1.0)
        max_single = max(prr_a, prr_b, 0.5)
        uplift = round(m_c["prr"] / max_single, 2)
        if m_c["ic_025"] > 0 and m_c["prr"] >= 2.0:
            _, usan_a, _, _ = resolve_inn_usan(sa)
            _, usan_b, _, _ = resolve_inn_usan(sb)
            _, listed_a, _ = check_sider_coverage_and_reaction(sa, usan_a, pt)
            _, listed_b, _ = check_sider_coverage_and_reaction(sb, usan_b, pt)
            sim_pair = sum(1 for rid in rids if report_meta[rid]["is_simulated"])
            pair_cohort_lbl = (
                "Simulated Demo Cohort"
                if sim_pair == a_c
                else ("Live User Cohort" if sim_pair == 0 else "Mixed (Simulated + Live)")
            )
            combo_signals.append(
                ComboSignalRecord(
                    combo_id=f"{sa}+{sb}::{pt}",
                    salt_a=salt_display.get(sa, sa.title()),
                    salt_b=salt_display.get(sb, sb.title()),
                    meddra_pt=pt,
                    co_report_count=a_c,
                    prr_combo=m_c["prr"],
                    prr_a=prr_a,
                    prr_b=prr_b,
                    uplift_ratio=uplift,
                    ic_025_combo=m_c["ic_025"],
                    listed_on_a=listed_a,
                    listed_on_b=listed_b,
                    cohort_label=pair_cohort_lbl,
                )
            )
    combo_signals.sort(key=lambda x: (-x.ic_025_combo, -x.co_report_count))

    # Geographic exploratory reporting concentration (with n < 5 suppression)
    suppressed_cells = 0
    geo_agg: dict[tuple[str, str], dict[str, int]] = {}
    for rid, meta in report_meta.items():
        if drug_filter_norm and drug_filter_norm not in _lower_salts(rid):
            continue
        gk = (str(meta["city"]), str(meta["state"]))
        g = geo_agg.setdefault(gk, {"total": 0, "serious": 0})
        g["total"] += 1
        if rid in serious_report_ids:
            g["serious"] += 1

    geo_trends = []
    tot_geo = sum(v["total"] for v in geo_agg.values())
    overall_ser_rate = sum(v["serious"] for v in geo_agg.values()) / max(tot_geo, 1)
    for (city_n, state_n), g in sorted(geo_agg.items(), key=lambda kv: kv[1]["total"], reverse=True):
        if g["total"] < MIN_CELL_SUPPRESSION:
            suppressed_cells += 1
            continue
        ser_rate = g["serious"] / float(g["total"])
        enrichment = round(ser_rate / max(overall_ser_rate, 0.05), 2)
        geo_trends.append(
            {
                "city": city_n,
                "state": state_n,
                "report_count": g["total"],
                "serious_count": g["serious"],
                "serious_rate_pct": round(ser_rate * 100.0, 1),
                "serious_enrichment_vs_baseline": enrichment,
            }
        )

    # Age-group trends with n < 5 suppression
    age_order = ["0-12", "13-25", "26-45", "46-64", "65+"]
    age_agg: dict[str, dict[str, int]] = {ag: {"total": 0, "serious": 0} for ag in age_order}
    for rid, meta in report_meta.items():
        if drug_filter_norm and drug_filter_norm not in _lower_salts(rid):
            continue
        ag = str(meta["age_group"])
        if ag not in age_agg:
            age_agg[ag] = {"total": 0, "serious": 0}
        age_agg[ag]["total"] += 1
        if rid in serious_report_ids:
            age_agg[ag]["serious"] += 1

    age_trends = []
    for ag in age_order:
        v = age_agg[ag]
        if v["total"] == 0:
            continue
        if v["total"] < MIN_CELL_SUPPRESSION:
            suppressed_cells += 1
            age_trends.append(
                {
                    "age_group": ag,
                    "suppressed": True,
                    "report_count": None,
                    "serious_rate_pct": None,
                }
            )
        else:
            age_trends.append(
                {
                    "age_group": ag,
                    "suppressed": False,
                    "report_count": v["total"],
                    "serious_count": v["serious"],
                    "serious_rate_pct": round(v["serious"] * 100.0 / v["total"], 1),
                }
            )

    # Sex-group trends with n < 5 suppression
    sex_order = ["female", "male", "other", "unknown"]
    sex_agg: dict[str, dict[str, int]] = {sx: {"total": 0, "serious": 0} for sx in sex_order}
    for rid, meta in report_meta.items():
        if drug_filter_norm and drug_filter_norm not in _lower_salts(rid):
            continue
        sx = str(meta.get("sex") or "unknown").lower()
        if sx not in sex_agg:
            sx = "unknown"
        sex_agg[sx]["total"] += 1
        if rid in serious_report_ids:
            sex_agg[sx]["serious"] += 1

    sex_trends = []
    for sx in sex_order:
        v = sex_agg[sx]
        if v["total"] == 0:
            continue
        if v["total"] < MIN_CELL_SUPPRESSION:
            suppressed_cells += 1
            sex_trends.append(
                {
                    "sex": sx,
                    "suppressed": True,
                    "report_count": None,
                    "serious_rate_pct": None,
                }
            )
        else:
            sex_trends.append(
                {
                    "sex": sx,
                    "suppressed": False,
                    "report_count": v["total"],
                    "serious_count": v["serious"],
                    "serious_rate_pct": round(v["serious"] * 100.0 / v["total"], 1),
                }
            )

    # Weekly reporting trend over the same filtered cohort (coarse ISO weeks only, n < 5 suppressed)
    week_agg: dict[str, dict[str, int]] = {}
    week_drug_counts: dict[str, dict[str, int]] = {}
    for rid, meta in report_meta.items():
        if drug_filter_norm and drug_filter_norm not in _lower_salts(rid):
            continue
        wk = str(meta["coarse_date"])
        w = week_agg.setdefault(wk, {"total": 0, "serious": 0})
        w["total"] += 1
        if rid in serious_report_ids:
            w["serious"] += 1
        wd = week_drug_counts.setdefault(wk, {})
        for cs in report_salts.get(rid, set()):
            wd[cs] = wd.get(cs, 0) + 1
    weekly_trends, suppressed_weeks = build_weekly_trends(week_agg)
    suppressed_cells += suppressed_weeks

    # Plain-English + Hindi highlights computed deterministically from the exact filtered cohort
    highlights: list[dict[str, str]] = []
    unsuppressed_weeks = [row for row in weekly_trends if not row["suppressed"] and (row["report_count"] or 0) > 0]
    if unsuppressed_weeks:
        latest_wk = unsuppressed_weeks[-1]
        latest_n = int(latest_wk["report_count"] or 0)
        latest_wk_key = str(latest_wk["week"])
        prior_wks = unsuppressed_weeks[:-1][-4:]
        top_wk_drugs = sorted(
            week_drug_counts.get(latest_wk_key, {}).items(),
            key=lambda kv: kv[1],
            reverse=True,
        )
        lead_en = ""
        lead_hi = ""
        if top_wk_drugs and top_wk_drugs[0][1] >= MIN_CELL_SUPPRESSION:
            top_cs, top_cnt = top_wk_drugs[0]
            top_disp = salt_display.get(top_cs, top_cs.title())
            lead_en = f", led by {top_disp} ({top_cnt} reports)"
            lead_hi = f", जिसमें सबसे ज़्यादा {top_disp} ({top_cnt} रिपोर्टें) रहीं"
        if prior_wks:
            prior_avg = sum(int(r["report_count"] or 0) for r in prior_wks) / float(len(prior_wks))
            if prior_avg > 0:
                pct = round((latest_n - prior_avg) * 100.0 / prior_avg)
                if pct >= 20:
                    highlights.append(
                        {
                            "kind": "weekly",
                            "en": f"Past week ({latest_wk_key}): {latest_n} reports (+{pct}% above the recent weekly average){lead_en}.",
                            "hi": f"पिछला हफ़्ता ({latest_wk_key}): {latest_n} रिपोर्टें (हाल के साप्ताहिक औसत से +{pct}% ज़्यादा){lead_hi}।",
                        }
                    )
                elif pct <= -20:
                    highlights.append(
                        {
                            "kind": "weekly",
                            "en": f"Past week ({latest_wk_key}): {latest_n} reports ({abs(pct)}% below the recent weekly average){lead_en}.",
                            "hi": f"पिछला हफ़्ता ({latest_wk_key}): {latest_n} रिपोर्टें (हाल के साप्ताहिक औसत से {abs(pct)}% कम){lead_hi}।",
                        }
                    )
                else:
                    highlights.append(
                        {
                            "kind": "weekly",
                            "en": f"Past week ({latest_wk_key}): {latest_n} reports (steady vs. recent weeks){lead_en}.",
                            "hi": f"पिछला हफ़्ता ({latest_wk_key}): {latest_n} रिपोर्टें (हाल के हफ़्तों जैसी ही){lead_hi}।",
                        }
                    )
        else:
            highlights.append(
                {
                    "kind": "weekly",
                    "en": f"Latest week ({latest_wk_key}): {latest_n} reports{lead_en}.",
                    "hi": f"सबसे नया हफ़्ता ({latest_wk_key}): {latest_n} रिपोर्टें{lead_hi}।",
                }
            )

    if signals:
        top_sig = signals[0]
        unlisted_en = (
            "not listed on checked labels"
            if top_sig.expectedness_status.startswith(("Not found", "Not listed"))
            else "already listed on checked labels"
        )
        unlisted_hi = (
            "जाँचे गए लेबल पर दर्ज नहीं"
            if top_sig.expectedness_status.startswith(("Not found", "Not listed"))
            else "लेबल पर पहले से दर्ज"
        )
        highlights.append(
            {
                "kind": "signal",
                "en": f"Top signal to review: {top_sig.meddra_pt} with {top_sig.display_salt} ({top_sig.report_count} reports, PRR {top_sig.prr}× — {unlisted_en}).",
                "hi": f"सबसे प्रमुख संकेत: {top_sig.display_salt} के साथ {top_sig.meddra_pt} ({top_sig.report_count} रिपोर्टें, PRR {top_sig.prr}× — {unlisted_hi})।",
            }
        )

    geo_sig = next(
        (s for s in signals if s.top_city and s.poisson_fdr_p is not None and s.poisson_fdr_p < 0.001 and (s.enrichment_ratio or 0) >= 2.5),
        None,
    )
    if geo_sig:
        highlights.append(
            {
                "kind": "pattern",
                "en": f"Regional concentration: {geo_sig.display_salt} + {geo_sig.meddra_pt} appears {geo_sig.enrichment_ratio}× more often than expected in {geo_sig.top_city}.",
                "hi": f"क्षेत्रीय सघनता: {geo_sig.top_city} में {geo_sig.display_salt} + {geo_sig.meddra_pt} उम्मीद से {geo_sig.enrichment_ratio}× ज़्यादा रिपोर्ट हुआ है।",
            }
        )
    elif combo_signals:
        top_c = combo_signals[0]
        highlights.append(
            {
                "kind": "pattern",
                "en": f"Notable medicine pair: {top_c.salt_a} + {top_c.salt_b} co-reported with {top_c.meddra_pt} in {top_c.co_report_count} reports.",
                "hi": f"प्रमुख दवा जोड़ी: {top_c.salt_a} + {top_c.salt_b} के साथ {top_c.meddra_pt} की {top_c.co_report_count} रिपोर्टें।",
            }
        )
    else:
        known_sex = [r for r in sex_trends if not r["suppressed"] and r["sex"] in ("female", "male")]
        if known_sex:
            lead_sex = max(known_sex, key=lambda r: int(r["report_count"] or 0))
            tot_known_sex = sum(int(r["report_count"] or 0) for r in known_sex)
            share = round(int(lead_sex["report_count"] or 0) * 100.0 / max(tot_known_sex, 1))
            lbl_en = "female" if lead_sex["sex"] == "female" else "male"
            lbl_hi = "महिला" if lead_sex["sex"] == "female" else "पुरुष"
            highlights.append(
                {
                    "kind": "pattern",
                    "en": f"Reporting split: {share}% of reports with known sex are from {lbl_en} patients.",
                    "hi": f"रिपोर्टिंग विभाजन: ज्ञात लिंग वाली रिपोर्टों में {share}% {lbl_hi} मरीज़ों से हैं।",
                }
            )

    # Displayed totals follow every filter, including the medicine. The 2x2 tables above keep n_total
    # (the whole selected cohort) as their denominator, which disproportionality needs.
    if drug_filter_norm:
        shown_ids = [rid for rid in report_meta if drug_filter_norm in _lower_salts(rid)]
    else:
        shown_ids = list(report_meta)
    shown_total = len(shown_ids)
    shown_sim = sum(1 for rid in shown_ids if report_meta[rid]["is_simulated"])
    shown_live = shown_total - shown_sim

    banner = (
        f"SIMULATED DEMONSTRATION COHORT ({shown_sim:,} synthetic reports + {shown_live:,} live submissions in active view): "
        "Statistical ratios below demonstrate disproportionality and exploratory reporting concentration over simulated data "
        "and do NOT represent confirmed real-world clinical causality."
        if shown_sim > 0
        else f"LIVE SUBMISSIONS ONLY ({shown_live:,} reports in active view): Statistical signals require clinical review."
    )

    active_sig_cnt = sum(1 for s in signals if s.triage_priority in ("high", "medium") and s.ic_025 > 0)

    # Compact Medicine x Symptom heatmap matrix (top 9 medicines x top 9 symptoms)
    # Distinguishes 0 reports ("zero") from 1-4 reports ("suppressed") and >=5 reports ("signal").
    signal_lookup: dict[tuple[str, str], SignalRecord] = {(s.canonical_salt, s.meddra_pt): s for s in signals}
    heatmap_matrix: Optional[HeatmapMatrix] = None
    if signals:
        salt_scores: dict[str, tuple[int, int]] = {}
        pt_scores: dict[str, tuple[int, int]] = {}
        for s in signals[:40]:
            w = 3 if s.triage_priority == "high" else (2 if s.triage_priority == "medium" else 1)
            prev_s = salt_scores.get(s.canonical_salt, (0, 0))
            salt_scores[s.canonical_salt] = (prev_s[0] + w, prev_s[1] + s.report_count)
            prev_p = pt_scores.get(s.meddra_pt, (0, 0))
            pt_scores[s.meddra_pt] = (prev_p[0] + w, prev_p[1] + s.report_count)

        top_salts = [
            cs
            for cs, _ in sorted(salt_scores.items(), key=lambda kv: (-kv[1][0], -kv[1][1]))[:9]
        ]
        top_pts = [
            pt
            for pt, _ in sorted(pt_scores.items(), key=lambda kv: (-kv[1][0], -kv[1][1]))[:9]
        ]
        hm_cells: list[HeatmapCell] = []
        for cs in top_salts:
            for pt in top_pts:
                cnt = len(pair_reports.get((cs, pt), set()))
                if cnt == 0:
                    hm_cells.append(HeatmapCell(canonical_salt=cs, meddra_pt=pt, status="zero", report_count=0))
                elif cnt < MIN_CELL_SUPPRESSION:
                    hm_cells.append(HeatmapCell(canonical_salt=cs, meddra_pt=pt, status="suppressed"))
                else:
                    sig = signal_lookup.get((cs, pt))
                    hm_cells.append(
                        HeatmapCell(
                            canonical_salt=cs,
                            meddra_pt=pt,
                            status="signal",
                            report_count=cnt,
                            prr=sig.prr if sig else None,
                            ic_025=sig.ic_025 if sig else None,
                            fdr_q_value=sig.fdr_q_value if sig else None,
                            triage_priority=sig.triage_priority if sig else None,
                            evidence_stability=sig.evidence_stability if sig else None,
                            signal_id=sig.signal_id if sig else None,
                        )
                    )
        heatmap_matrix = HeatmapMatrix(
            drugs=[{"canonical_salt": cs, "display_salt": salt_display.get(cs, cs.title())} for cs in top_salts],
            symptoms=top_pts,
            cells=hm_cells,
        )

    result = ObservatoryResponse(
        is_simulated_cohort=shown_sim > 0,
        cohort_banner=banner,
        counting_rule=COUNTING_RULE_DESCRIPTION,
        total_reports=shown_total,
        simulated_reports=shown_sim,
        live_reports=shown_live,
        active_signals_count=active_sig_cnt,
        combo_signals_count=len(combo_signals),
        geo_clusters_count=geo_clusters_count,
        signals=signals[:40],
        combo_signals=combo_signals[:15],
        geo_trends=geo_trends[:15],
        age_trends=age_trends,
        sex_trends=sex_trends,
        weekly_trends=weekly_trends,
        highlights=highlights,
        heatmap=heatmap_matrix,
        suppressed_cells_count=suppressed_cells,
    )
    with _ANALYTICS_CACHE_LOCK:
        if len(_OBSERVATORY_CACHE) >= _ANALYTICS_CACHE_MAX_ENTRIES:
            _OBSERVATORY_CACHE.clear()
        _OBSERVATORY_CACHE[cache_key] = (time.monotonic(), result)
    return result
