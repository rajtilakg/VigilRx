"""Reproducible 50-scenario end-to-end evaluation harness for VigilRx.

Runs every scenario in backend/evaluation/eval_50_scenarios.json through the REAL
FastAPI pipeline (/api/v1/intake/extract -> /api/v1/intake/reports) against an
isolated temporary SQLite database (never touching vigilrx.db or Neon Postgres),
records exact extracted medicines, resolved active ingredients (INN), normalized
MedDRA symptoms, emergency triage, duplicate/condition/interaction alerts, and
overall clinical receipt advice, and writes:
  - backend/evaluation/eval_50_results.json
  - EVALUATION_50_REPORT.md (at repo root)

Usage:
  cd backend
  python scripts/run_eval_50.py --mode offline
  python scripts/run_eval_50.py --mode live      # uses GEMINI_API_KEY if set
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
import time
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent
sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402

from app.config import settings  # noqa: E402
from app.main import app  # noqa: E402

# Clinically equivalent symptom clusters accepted during evaluation (e.g., ankle swelling -> Oedema or Oedema peripheral).
EQUIVALENT_PTS: dict[str, set[str]] = {
    "oedema": {"oedema", "oedema peripheral", "swelling"},
    "oedema peripheral": {"oedema peripheral", "oedema", "swelling"},
    "dyspepsia": {"dyspepsia", "gastrooesophageal reflux disease", "abdominal discomfort", "abdominal pain upper"},
    "abdominal pain": {"abdominal pain", "abdominal pain upper", "abdominal discomfort", "dyspepsia"},
    "abdominal distension": {"abdominal distension", "flatulence", "abdominal discomfort"},
    "asthenia": {"asthenia", "fatigue", "muscular weakness", "malaise"},
    "fatigue": {"fatigue", "asthenia", "malaise"},
    "muscular weakness": {"muscular weakness", "asthenia", "myalgia"},
    "body temperature increased": {"body temperature increased", "pyrexia", "hyperpyrexia"},
    "convulsion": {"convulsion", "seizure"},
    "pharyngeal swelling": {"pharyngeal swelling", "throat tightness", "swelling face", "angioedema", "lip swelling", "dyspnoea"},
    "blister": {"blister", "skin exfoliation", "rash", "stevens-johnson syndrome"},
    "cold sweat": {"cold sweat", "hyperhidrosis"},
    "syncope": {"syncope", "loss of consciousness", "presyncope"},
}

EQUIVALENT_SALTS: dict[str, set[str]] = {
    "paracetamol": {"paracetamol", "acetaminophen"},
    "amoxicillin": {"amoxicillin", "amoxycillin"},
    "aspirin": {"aspirin", "acetylsalicylic acid"},
    "colecalciferol": {"colecalciferol", "cholecalciferol", "vitamin d3"},
    "nitroglycerin": {"nitroglycerin", "glyceryl trinitrate"},
    "vitamin b complex": {"vitamin b complex", "thiamine", "riboflavin", "pyridoxine", "cyanocobalamin", "nicotinamide"},
    "clavulanic acid": {"clavulanic acid", "clavulanate"},
}


def _salt_present(expected: str, actual_salts: set[str]) -> bool:
    exp_l = expected.lower()
    accepted = EQUIVALENT_SALTS.get(exp_l, {exp_l})
    return any(a in accepted or any(acc in a for acc in accepted) for a in actual_salts)


def _symptom_present(expected: str, actual_pts: set[str]) -> bool:
    exp_l = expected.lower()
    accepted = EQUIVALENT_PTS.get(exp_l, {exp_l})
    return any(p in accepted for p in actual_pts)


def run_evaluation(mode: str, pause_seconds: float = 0.0) -> dict[str, Any]:
    scenarios_path = BACKEND_DIR / "evaluation" / "eval_50_scenarios.json"
    scenarios: list[dict[str, Any]] = json.loads(scenarios_path.read_text(encoding="utf-8"))

    orig_db_url = settings.database_url
    orig_gemini_key = settings.gemini_api_key
    orig_rate_limit = settings.rate_limit_per_min
    orig_global_limit = settings.gemini_global_limit_per_min

    import app.db as db_mod
    from contextlib import contextmanager
    orig_get_vigilrx_conn = db_mod.get_vigilrx_conn

    with tempfile.TemporaryDirectory(prefix="vigilrx_eval50_") as tmpdir:
        eval_db_path = Path(tmpdir) / "eval_vigilrx.db"

        @contextmanager
        def _temp_vigilrx_conn():
            conn = db_mod._connect(eval_db_path, is_knowledge=False)
            try:
                yield conn
            finally:
                conn.close()

        settings.database_url = ""
        settings.rate_limit_per_min = 10000
        settings.gemini_global_limit_per_min = 10000
        if mode == "offline":
            settings.gemini_api_key = ""

        # Route operational report writes to the isolated temp SQLite DB while keeping real knowledge.db
        db_mod.get_vigilrx_conn = _temp_vigilrx_conn  # type: ignore[assignment]
        from app.routers import intake as intake_router
        orig_router_conn = intake_router.get_vigilrx_conn
        intake_router.get_vigilrx_conn = _temp_vigilrx_conn  # type: ignore[assignment]
        for attr in ("_RATE_BUCKETS", "_GEMINI_GLOBAL_TIMESTAMPS", "_GEMINI_GLOBAL_BUCKET"):
            bucket = getattr(intake_router, attr, None)
            if hasattr(bucket, "clear"):
                bucket.clear()

        client = TestClient(app)
        results: list[dict[str, Any]] = []
        cat_stats: dict[str, dict[str, int]] = defaultdict(lambda: {"total": 0, "pass": 0})

        try:
            for idx, sc in enumerate(scenarios):
                if pause_seconds > 0 and idx > 0:
                    time.sleep(pause_seconds)

                # Step 1: /api/v1/intake/extract
                ext_res = client.post(
                    "/api/v1/intake/extract",
                    json={
                        "text": sc["description"],
                        "medical_history": sc.get("medical_history", []),
                    },
                )
                assert ext_res.status_code == 200, f"{sc['id']} extract HTTP {ext_res.status_code}: {ext_res.text}"
                ext = ext_res.json()

                resolved_meds = ext.get("resolved_medicines", [])
                actual_brands = [m["resolved_brand"] for m in resolved_meds]
                actual_salts = {
                    s["canonical_inn"].lower()
                    for m in resolved_meds
                    for s in m.get("salts", [])
                }
                actual_pts_list = [s["meddra_pt"] for s in ext.get("symptoms", [])]
                actual_pts = {p.lower() for p in actual_pts_list}

                # Evaluate medicine extraction & resolution
                med_pass = all(_salt_present(exp, actual_salts) for exp in sc["expected_salts"]) and not any(
                    _salt_present(forb, actual_salts) for forb in sc.get("forbidden_salts", [])
                )

                # Evaluate symptom normalization & negation safety
                sym_pass = all(_symptom_present(exp, actual_pts) for exp in sc["expected_symptoms"]) and not any(
                    _symptom_present(forb, actual_pts) for forb in sc.get("forbidden_symptoms", [])
                )

                # Step 2: Submit the extracted report to /api/v1/intake/reports to verify end-to-end receipt evaluation
                submitted_meds = [
                    {
                        "brand_input": m.get("query") or m.get("resolved_brand") or "Unknown",
                        "confirmed_resolved_brand": m.get("resolved_brand"),
                        "confirmed_by_user": True,
                        "medicine_role": "suspected",
                    }
                    for m in resolved_meds
                ]
                submitted_syms = [
                    {"meddra_pt": s["meddra_pt"], "raw_phrase": s.get("raw_phrase")}
                    for s in ext.get("symptoms", [])
                ]

                receipt_summary: dict[str, Any] = {"submitted": False}
                eval_pass = False
                if not sc["expected_salts"] and not actual_salts and submitted_syms:
                    # Unknown-drug guard scenario (e.g. Zyxqcal 500): passing requires NOT hijacking to a wrong brand
                    # and either returning no resolved salts or refusing submission with HTTP 422.
                    if submitted_meds:
                        rep_res = client.post(
                            "/api/v1/intake/reports",
                            json={
                                "medicines": submitted_meds,
                                "symptoms": submitted_syms,
                                "age_group": "26-45",
                                "city": "Mumbai",
                                "state": "Maharashtra",
                                "onset_timing": "within_hours",
                                "dechallenge": "not_stopped",
                                "concurrent_meds_flag": "none",
                                "patient_intensity": sc.get("patient_intensity", "mild"),
                                "serious_outcome_status": sc.get("serious_outcome_status", "no"),
                                "medical_history": sc.get("medical_history", []),
                                "intake_mode": "ai_text",
                            },
                        )
                        eval_pass = med_pass and sym_pass and rep_res.status_code == 422
                        receipt_summary = {
                            "submitted": False,
                            "guard_verified": rep_res.status_code == 422,
                            "http_status": rep_res.status_code,
                            "overall_advice": "unresolved_rejected_422" if rep_res.status_code == 422 else f"unexpected_{rep_res.status_code}",
                        }
                    else:
                        eval_pass = med_pass and sym_pass
                        receipt_summary = {"submitted": False, "guard_verified": True, "overall_advice": "unresolved_guard_ok"}
                elif submitted_meds and submitted_syms:
                    rep_res = client.post(
                        "/api/v1/intake/reports",
                        json={
                            "medicines": submitted_meds,
                            "symptoms": submitted_syms,
                            "age_group": "26-45",
                            "city": "Mumbai",
                            "state": "Maharashtra",
                            "onset_timing": "within_hours",
                            "dechallenge": "not_stopped",
                            "concurrent_meds_flag": "other_meds" if len(submitted_meds) > 1 else "none",
                            "patient_intensity": sc.get("patient_intensity", "mild"),
                            "serious_outcome_status": sc.get("serious_outcome_status", "no"),
                            "medical_history": sc.get("medical_history", []),
                            "intake_mode": "ai_text",
                        },
                    )
                    assert rep_res.status_code == 200, f"{sc['id']} report HTTP {rep_res.status_code}: {rep_res.text}"
                    rep = rep_res.json()

                    emergency_ok = bool(rep.get("emergency_triggered")) == bool(sc.get("expected_emergency")) or (
                        bool(sc.get("expected_emergency")) and rep.get("overall_advice") == "emergency"
                    )
                    advice_ok = rep.get("overall_advice") in sc.get("expected_advice_in", [])
                    dup_ok = (not sc.get("expect_duplicate_alert")) or len(rep.get("duplicate_alerts", [])) > 0
                    cond_ok = (not sc.get("expect_condition_alert")) or len(rep.get("condition_alerts", [])) > 0
                    inter_ok = (not sc.get("expect_interaction_alert")) or len(rep.get("interaction_alerts", [])) > 0
                    eval_pass = emergency_ok and advice_ok and dup_ok and cond_ok and inter_ok

                    receipt_summary = {
                        "submitted": True,
                        "report_id": rep.get("report_id"),
                        "overall_advice": rep.get("overall_advice"),
                        "emergency_triggered": bool(rep.get("emergency_triggered")),
                        "duplicate_alerts": [d["canonical_salt"] for d in rep.get("duplicate_alerts", [])],
                        "condition_alerts": [c["rule_id"] for c in rep.get("condition_alerts", [])],
                        "interaction_alerts": [i["rule_id"] for i in rep.get("interaction_alerts", [])],
                        "symptom_verdicts": [
                            {
                                "meddra_pt": t["meddra_pt"],
                                "patient_verdict": t.get("patient_verdict"),
                                "expectedness": t.get("expectedness"),
                                "urgency": t.get("urgency"),
                            }
                            for t in rep.get("symptom_triage", [])
                        ],
                    }

                overall_pass = med_pass and sym_pass and eval_pass
                cat_stats[sc["category"]]["total"] += 1
                if overall_pass:
                    cat_stats[sc["category"]]["pass"] += 1

                results.append(
                    {
                        "id": sc["id"],
                        "category": sc["category"],
                        "language": sc["language"],
                        "description": sc["description"],
                        "mode_used": ext.get("mode_used"),
                        "expected_salts": sc["expected_salts"],
                        "actual_brands": actual_brands,
                        "actual_salts": sorted(actual_salts),
                        "expected_symptoms": sc["expected_symptoms"],
                        "actual_symptoms": actual_pts_list,
                        "receipt": receipt_summary,
                        "checks": {
                            "medicine_pass": med_pass,
                            "symptom_pass": sym_pass,
                            "evaluation_pass": eval_pass,
                            "overall_pass": overall_pass,
                        },
                    }
                )
        finally:
            db_mod.get_vigilrx_conn = orig_get_vigilrx_conn
            intake_router.get_vigilrx_conn = orig_router_conn
            settings.database_url = orig_db_url
            settings.gemini_api_key = orig_gemini_key
            settings.rate_limit_per_min = orig_rate_limit
            settings.gemini_global_limit_per_min = orig_global_limit

    total = len(results)
    med_ok = sum(1 for r in results if r["checks"]["medicine_pass"])
    sym_ok = sum(1 for r in results if r["checks"]["symptom_pass"])
    eval_ok = sum(1 for r in results if r["checks"]["evaluation_pass"])
    all_ok = sum(1 for r in results if r["checks"]["overall_pass"])

    return {
        "generated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "mode": mode,
        "total_scenarios": total,
        "summary": {
            "medicine_resolution_pass": med_ok,
            "medicine_resolution_pct": round(med_ok * 100.0 / total, 1),
            "symptom_normalization_pass": sym_ok,
            "symptom_normalization_pct": round(sym_ok * 100.0 / total, 1),
            "report_evaluation_pass": eval_ok,
            "report_evaluation_pct": round(eval_ok * 100.0 / total, 1),
            "end_to_end_pass": all_ok,
            "end_to_end_pct": round(all_ok * 100.0 / total, 1),
        },
        "by_category": dict(cat_stats),
        "results": results,
    }


def write_markdown_report(offline_run: dict[str, Any], live_run: dict[str, Any] | None, out_path: Path) -> None:
    lines: list[str] = [
        "# VigilRx 50-Scenario End-to-End Evaluation Report",
        "",
        "This report documents a reproducible end-to-end test of 50 diverse patient descriptions run directly through VigilRx's real `/api/v1/intake/extract` and `/api/v1/intake/reports` pipeline against an isolated temporary SQLite database (no live or demo reports are modified).",
        "",
        "## How to reproduce",
        "",
        "```powershell",
        "cd backend",
        "python scripts/run_eval_50.py --mode offline",
        "# Or, with GEMINI_API_KEY configured:",
        "python scripts/run_eval_50.py --mode live",
        "```",
        "",
        "Full machine-readable inputs and outputs are stored in:",
        "- `backend/evaluation/eval_50_scenarios.json`",
        "- `backend/evaluation/eval_50_results.json`",
        "",
        "## Summary",
        "",
    ]

    def _summary_block(title: str, run: dict[str, Any]) -> None:
        s = run["summary"]
        lines.extend(
            [
                f"### {title} (`{run['generated_at_utc']}`)",
                "",
                "| Metric | Passed | Score |",
                "|---|---:|---:|",
                f"| Medicine extraction & active-ingredient resolution | {s['medicine_resolution_pass']} / {run['total_scenarios']} | {s['medicine_resolution_pct']}% |",
                f"| Symptom extraction & MedDRA normalization | {s['symptom_normalization_pass']} / {run['total_scenarios']} | {s['symptom_normalization_pct']}% |",
                f"| Report submission & clinical triage / alert evaluation | {s['report_evaluation_pass']} / {run['total_scenarios']} | {s['report_evaluation_pct']}% |",
                f"| **Full end-to-end pass (all 3 checks)** | **{s['end_to_end_pass']} / {run['total_scenarios']}** | **{s['end_to_end_pct']}%** |",
                "",
                "| Category | Passed | Total |",
                "|---|---:|---:|",
            ]
        )
        for cat, st in run["by_category"].items():
            lines.append(f"| `{cat}` | {st['pass']} | {st['total']} |")
        lines.append("")

    _summary_block("Offline Deterministic Mode (Zero AI / Zero External API Keys)", offline_run)
    if live_run:
        _summary_block("Live Gemini + Deterministic Hybrid Mode", live_run)

    primary = live_run or offline_run
    lines.extend(
        [
            f"## Full 50-Scenario Results ({'Live Hybrid' if live_run else 'Offline Deterministic'})",
            "",
            "| ID | Lang | Input description | Resolved salts | Normalized symptoms | Triage / Alerts | Result |",
            "|---|---|---|---|---|---|---|",
        ]
    )
    for r in primary["results"]:
        salts = ", ".join(r["actual_salts"]) or "*(none)*"
        syms = ", ".join(r["actual_symptoms"]) or "*(none)*"
        rec = r["receipt"]
        alerts = []
        if rec.get("emergency_triggered"):
            alerts.append("EMERGENCY")
        if rec.get("duplicate_alerts"):
            alerts.append("dup:" + ",".join(rec["duplicate_alerts"]))
        if rec.get("condition_alerts"):
            alerts.append("cond:" + ",".join(rec["condition_alerts"]))
        if rec.get("interaction_alerts"):
            alerts.append("int:" + ",".join(rec["interaction_alerts"]))
        triage_str = f"`{rec.get('overall_advice', 'n/a')}`" + (f" ({'; '.join(alerts)})" if alerts else "")
        c = r["checks"]
        status = "PASS" if c["overall_pass"] else f"FAIL (med={c['medicine_pass']}, sym={c['symptom_pass']}, eval={c['evaluation_pass']})"
        desc_clean = r["description"].replace("|", "\\|")
        lines.append(f"| {r['id']} | {r['language']} | {desc_clean} | {salts} | {syms} | {triage_str} | {status} |")

    lines.append("")
    out_path.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Run reproducible 50-scenario VigilRx evaluation.")
    parser.add_argument("--mode", choices=["offline", "live", "both"], default="offline")
    parser.add_argument("--pause", type=float, default=0.0, help="Seconds between live Gemini calls")
    args = parser.parse_args()

    offline_run = run_evaluation("offline") if args.mode in ("offline", "both") else None
    live_run = None
    if args.mode in ("live", "both"):
        if not settings.gemini_api_key.strip():
            print("GEMINI_API_KEY is not set; skipping live mode.", file=sys.stderr)
        else:
            live_run = run_evaluation("live", pause_seconds=args.pause)

    payload: dict[str, Any] = {}
    if offline_run:
        payload["offline"] = offline_run
    if live_run:
        payload["live"] = live_run

    results_path = BACKEND_DIR / "evaluation" / "eval_50_results.json"
    results_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")

    report_path = REPO_ROOT / "EVALUATION_50_REPORT.md"
    write_markdown_report(offline_run or live_run, live_run if offline_run else None, report_path)  # type: ignore[arg-type]

    for label, run in [("OFFLINE", offline_run), ("LIVE", live_run)]:
        if not run:
            continue
        s = run["summary"]
        print(
            f"[{label}] Meds: {s['medicine_resolution_pass']}/50 ({s['medicine_resolution_pct']}%) | "
            f"Symptoms: {s['symptom_normalization_pass']}/50 ({s['symptom_normalization_pct']}%) | "
            f"Eval: {s['report_evaluation_pass']}/50 ({s['report_evaluation_pct']}%) | "
            f"End-to-End: {s['end_to_end_pass']}/50 ({s['end_to_end_pct']}%)"
        )
        fails = [r for r in run["results"] if not r["checks"]["overall_pass"]]
        if fails:
            print(f"  Failures ({len(fails)}):")
            for f in fails:
                print(
                    f"   - {f['id']} ({f['category']}): med={f['checks']['medicine_pass']} "
                    f"(exp={f['expected_salts']} got={f['actual_salts']}), "
                    f"sym={f['checks']['symptom_pass']} (exp={f['expected_symptoms']} got={f['actual_symptoms']}), "
                    f"eval={f['checks']['evaluation_pass']} (advice={f['receipt'].get('overall_advice')})"
                )


if __name__ == "__main__":
    main()
