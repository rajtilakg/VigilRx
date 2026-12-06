from __future__ import annotations

import json
import random
import sys
from datetime import datetime, timezone
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.drug_resolver import _rxnorm_cached_ingredients, resolve_drug_identity
from app.core.gemini_extractor import extract_structured_from_text
from app.core.signal_engine import compute_disproportionality
from app.core.symptom_normalizer import normalize_symptom_phrase
from app.db import ensure_vigilrx_schema, get_knowledge_conn, get_vigilrx_conn

HELD_OUT_BRAND_QUERIES: list[tuple[str, set[str], str]] = [
    ("Dolo 650", {"paracetamol"}, "indian_mono"),
    ("dolo650", {"paracetamol"}, "noisy_indian_mono"),
    ("Crocin Advance", {"paracetamol"}, "indian_mono"),
    ("Pan-D", {"domperidone", "pantoprazole"}, "indian_fdc"),
    ("Pan D capsule", {"domperidone", "pantoprazole"}, "noisy_indian_fdc"),
    ("Augmentin 625", {"amoxicillin", "clavulanate"}, "indian_fdc"),
    ("Combiflam", {"ibuprofen", "paracetamol"}, "indian_fdc"),
    ("Montair LC", {"levocetirizine", "montelukast"}, "indian_fdc"),
    ("Telma 40", {"telmisartan"}, "indian_mono"),
    ("Atorva 20", {"atorvastatin"}, "indian_mono"),
    ("Glycomet 500", {"metformin"}, "indian_mono"),
    ("Azithral 500", {"azithromycin"}, "indian_mono"),
    ("Ecosprin 75", {"aspirin"}, "indian_mono"),
    ("Incidal", {"mebhydrolin"}, "legacy_absent_from_csv"),
    ("Disprin", {"aspirin"}, "legacy_absent_from_csv"),
    ("Saridon", {"paracetamol", "propyphenazone", "caffeine"}, "legacy_absent_from_csv"),
    ("Avil 25", {"pheniramine"}, "legacy_absent_from_csv"),
    ("Meftal-Spas", {"mefenamic acid", "dicyclomine"}, "legacy_absent_from_csv"),
    ("Sinarest", {"paracetamol", "phenylephrine", "chlorpheniramine"}, "legacy_absent_from_csv"),
    ("Ozempic", {"semaglutide"}, "global_us_brand"),
    ("Lipitor", {"atorvastatin"}, "global_us_brand"),
    ("Eliquis", {"apixaban"}, "global_us_brand"),
    ("Jardiance", {"empagliflozin"}, "global_us_brand"),
    ("Zoloft", {"sertraline"}, "global_us_brand"),
    ("lipitorr 10 mg", {"atorvastatin"}, "typo_global_brand"),
]

# Track A: Held-out colloquial English phrases strictly EXCLUDED from CURATED_SYMPTOM_ALIASES
HELD_OUT_ENGLISH_PHRASES: list[tuple[str, str]] = [
    ("feeling dizzy", "Dizziness"),
    ("severe nausea", "Nausea"),
    ("bad headache", "Headache"),
    ("skin itching", "Pruritus"),
    ("upset stomach", "Dyspepsia"),
    ("swelling in feet", "Oedema peripheral"),
    ("blurry eyesight", "Vision blurred"),
    ("ringing noise in ear", "Tinnitus"),
    ("short breath on walking", "Dyspnoea"),
    ("feeling very drowsy", "Somnolence"),
    ("muscle soreness", "Myalgia"),
    ("aching joints", "Arthralgia"),
    ("cannot sleep at night", "Insomnia"),
    ("hands shaking uncontrollably", "Tremor"),
    ("heart beating too fast", "Palpitations"),
    ("dryness of mouth", "Dry mouth"),
    ("yellowish eyes", "Jaundice"),
    ("passing loose watery motions", "Diarrhoea"),
    ("red skin rash on arms", "Rash"),
    ("felt faint after standing", "Orthostatic hypotension"),
]

# Track B: Non-alias Hinglish phrases (avoiding exact alias keys like 'chakkar'/'khujli'/'jalan'/'neend')
# so this genuinely measures Gemini translation + MedDRA matching rather than alias table hits.
HELD_OUT_HINGLISH_REPORTS: list[tuple[str, str]] = [
    ("dawai ke baad poora kamra ghoomta hua lag raha hai", "Vertigo"),
    ("khana khane par muh mein kadwa swad aa raha hai", "Dysgeusia"),
    ("subah se kuch bhi khaya hua bahar nikal raha hai", "Vomiting"),
    ("chamdi par lal nishan aur chhilke nikal aaye hain", "Rash"),
    ("khade hote hi aankhon ke samne dhundhla ho jata hai", "Presyncope"),
    ("raat bhar bilkul aankh nahi lag rahi hai", "Insomnia"),
    ("pairon ke takhne bahut bhari aur suj gaye lagte hain", "Oedema peripheral"),
    ("dil bahut tez dhadak raha hai aur bechaini hai", "Palpitations"),
    ("haath ki ungliyan apne aap kaamp rahi hain", "Tremor"),
    ("kaan mein lagatar seeti bajne jaisi awaz aa rahi hai", "Tinnitus"),
]


def run_brand_benchmark() -> dict:
    exact_hits = 0
    rxnorm_hits = 0
    vigilrx_hits = 0
    category_stats: dict[str, dict[str, int]] = {}
    sample_failures: list[dict] = []

    with get_knowledge_conn() as kconn:
        for query, expected_salts, cat in HELD_OUT_BRAND_QUERIES:
            cat_rec = category_stats.setdefault(cat, {"total": 0, "vigilrx": 0, "rxnorm": 0})
            cat_rec["total"] += 1

            # Baseline 1: Fair exact brand-name lookup inside CSV (without prefix/FDC/legacy/RxNorm)
            exact_row = kconn.execute(
                "SELECT salts_json FROM indian_drugs WHERE source = 'indian_csv' AND name_lower = ? LIMIT 1",
                (query.lower(),),
            ).fetchone()
            if exact_row:
                row_salts = set()
                for s in json.loads(exact_row["salts_json"]):
                    row_salts.add(s["canonical_inn"])
                    row_salts.add(s["usan_name"])
                if expected_salts.issubset(row_salts):
                    exact_hits += 1

            # Baseline 2: Real live NIH RxNorm-only lookup (given identical INN + USAN credit!)
            rx = _rxnorm_cached_ingredients(query)
            rx_salts = set()
            if rx:
                for s in rx[1]:
                    rx_salts.add(s.canonical_inn)
                    rx_salts.add(s.usan_name)
            if expected_salts.issubset(rx_salts):
                rxnorm_hits += 1
                cat_rec["rxnorm"] += 1

            # System: VigilRx 3-tier waterfall resolver (identical INN + USAN credit)
            vres = resolve_drug_identity(query, allow_rxnorm=True)
            v_salts = set()
            for s in vres.salts:
                v_salts.add(s.canonical_inn)
                v_salts.add(s.usan_name)
            if expected_salts.issubset(v_salts):
                vigilrx_hits += 1
                cat_rec["vigilrx"] += 1
            else:
                sample_failures.append(
                    {
                        "query": query,
                        "expected": sorted(expected_salts),
                        "got": sorted(v_salts),
                        "confidence": vres.identity_confidence,
                    }
                )

    n = len(HELD_OUT_BRAND_QUERIES)
    return {
        "total_queries": n,
        "exact_baseline_pct": round(exact_hits * 100.0 / n, 1),
        "rxnorm_only_pct": round(rxnorm_hits * 100.0 / n, 1),
        "vigilrx_resolver_pct": round(vigilrx_hits * 100.0 / n, 1),
        "by_category": category_stats,
        "failures": sample_failures,
    }


def run_symptom_benchmark() -> dict:
    det_r1 = 0
    det_r3 = 0
    det_errors: list[dict] = []
    for phrase, expected_pt in HELD_OUT_ENGLISH_PHRASES:
        cand = normalize_symptom_phrase(phrase)
        top3 = [cand.meddra_pt, *cand.alternatives]
        if cand.meddra_pt.lower() == expected_pt.lower():
            det_r1 += 1
        if any(t.lower() == expected_pt.lower() for t in top3):
            det_r3 += 1
        else:
            det_errors.append(
                {
                    "phrase": phrase,
                    "expected_pt": expected_pt,
                    "predicted_pt": cand.meddra_pt,
                    "top3": top3,
                }
            )

    gem_r1 = 0
    gem_r3 = 0
    gem_errors: list[dict] = []
    modes_seen: dict[str, int] = {}
    for phrase, expected_pt in HELD_OUT_HINGLISH_REPORTS:
        ext = extract_structured_from_text(phrase)
        mode = str(ext.get("mode_used") or "unknown")
        modes_seen[mode] = modes_seen.get(mode, 0) + 1
        syms = ext.get("symptoms") or [{"raw_phrase": phrase, "suggested_clinical_term": None}]
        cands = [
            normalize_symptom_phrase(s.get("raw_phrase", phrase), s.get("suggested_clinical_term"))
            for s in syms
        ]
        all_top1 = [c.meddra_pt.lower() for c in cands]
        all_top3 = [t.lower() for c in cands for t in [c.meddra_pt, *c.alternatives]]
        if expected_pt.lower() in all_top1:
            gem_r1 += 1
        if expected_pt.lower() in all_top3:
            gem_r3 += 1
        else:
            gem_errors.append(
                {
                    "phrase": phrase,
                    "expected_pt": expected_pt,
                    "predicted": [c.meddra_pt for c in cands],
                    "mode": mode,
                }
            )

    n_det = len(HELD_OUT_ENGLISH_PHRASES)
    n_gem = len(HELD_OUT_HINGLISH_REPORTS)
    return {
        "note": (
            "Two-track non-leaking evaluation: Track A tests deterministic normalizer on English phrases "
            "excluded from alias map; Track B tests translation -> MedDRA on Hinglish phrases avoiding alias shortcuts "
            "(ground truth flagged for MBBS advisor review)."
        ),
        "track_a_deterministic": {
            "total": n_det,
            "recall_at_1_pct": round(det_r1 * 100.0 / n_det, 1),
            "recall_at_3_pct": round(det_r3 * 100.0 / n_det, 1),
            "error_cases": det_errors[:4],
        },
        "track_b_gemini_pipeline": {
            "total": n_gem,
            "modes_executed": modes_seen,
            "recall_at_1_pct": round(gem_r1 * 100.0 / n_gem, 1),
            "recall_at_3_pct": round(gem_r3 * 100.0 / n_gem, 1),
            "error_cases": gem_errors[:4],
        },
    }


def run_signal_spike_benchmark() -> dict:
    """Illustrative synthetic algorithm sanity check comparing count vs raw PRR vs Evans+IC_025."""
    rng = random.Random(42)
    n_bg = 1500
    cases: list[tuple[int, int, int, int, bool]] = []
    for _ in range(20):
        drug_tot = rng.randint(15, 60)
        a = rng.randint(4, min(14, drug_tot))
        b = drug_tot - a
        c = rng.randint(2, 15)
        d = n_bg - (a + b + c)
        cases.append((a, b, c, d, True))

    for idx in range(40):
        if idx < 20:
            drug_tot = rng.randint(180, 260)
            a = rng.randint(6, 12)
            b = drug_tot - a
            c = rng.randint(90, 140)
        else:
            drug_tot = rng.randint(4, 8)
            a = rng.randint(1, 2)
            b = drug_tot - a
            c = rng.randint(5, 10)
        d = n_bg - (a + b + c)
        cases.append((a, b, c, d, False))

    methods = {
        "naive_count_ge_5": {"tp": 0, "fp": 0, "fn": 0, "tn": 0},
        "raw_prr_ge_2": {"tp": 0, "fp": 0, "fn": 0, "tn": 0},
        "evans_plus_ic025": {"tp": 0, "fp": 0, "fn": 0, "tn": 0},
    }

    for a, b, c, d, is_true in cases:
        m = compute_disproportionality(a, b, c, d)
        preds = {
            "naive_count_ge_5": a >= 5,
            "raw_prr_ge_2": m["prr"] >= 2.0,
            "evans_plus_ic025": (a >= 3 and m["prr"] >= 2.0 and m["ic_025"] > 0.0),
        }
        for name, pred in preds.items():
            if pred and is_true:
                methods[name]["tp"] += 1
            elif pred and not is_true:
                methods[name]["fp"] += 1
            elif (not pred) and is_true:
                methods[name]["fn"] += 1
            else:
                methods[name]["tn"] += 1

    summary = []
    for name, cdict in methods.items():
        tp, fp, fn = cdict["tp"], cdict["fp"], cdict["fn"]
        prec = round(tp * 100.0 / max(tp + fp, 1), 1)
        rec = round(tp * 100.0 / max(tp + fn, 1), 1)
        fdr = round(fp * 100.0 / max(tp + fp, 1), 1)
        summary.append(
            {
                "method": name,
                "precision_pct": prec,
                "recall_pct": rec,
                "false_discovery_pct": fdr,
                "tp": tp,
                "fp": fp,
                "fn": fn,
            }
        )
    return {
        "note": "Illustrative synthetic algorithm sanity check (not real-world clinical validation).",
        "total_scenarios": len(cases),
        "methods": summary,
    }


def run_all_benchmarks() -> dict:
    print("[BENCHMARK 1] Running held-out messy brand resolution (fair INN/USAN parity) ...")
    b1 = run_brand_benchmark()
    print("[BENCHMARK 2] Running two-track non-leaking symptom normalization ...")
    b2 = run_symptom_benchmark()
    print("[BENCHMARK 3] Running illustrative synthetic spike vs noise signal check ...")
    b3 = run_signal_spike_benchmark()

    payload = {
        "brand_resolution": b1,
        "symptom_normalization": b2,
        "signal_detection": b3,
    }
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    with get_vigilrx_conn() as conn:
        ensure_vigilrx_schema(conn)
        conn.execute(
            """
            INSERT INTO benchmark_runs (run_key, created_at, payload_json)
            VALUES ('latest', ?, ?)
            ON CONFLICT (run_key) DO UPDATE SET created_at = EXCLUDED.created_at, payload_json = EXCLUDED.payload_json
            """,
            (now, json.dumps(payload, ensure_ascii=False)),
        )
        conn.commit()
    print("[DONE] Benchmarks saved to vigilrx.db:")
    print(json.dumps(payload, indent=2))
    return payload


if __name__ == "__main__":
    run_all_benchmarks()
