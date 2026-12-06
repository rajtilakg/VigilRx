from __future__ import annotations

import json
import random
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.clinical_triage import emergency_reason, serious_reason
from app.core.drug_resolver import resolve_drug_identity
from app.core.knowledge_comparator import compare_salt_and_reaction
from app.db import ensure_vigilrx_schema, get_vigilrx_conn
from app.schemas import DrugIdentityResult

SEED = 2026

INDIAN_CITIES: list[tuple[str, str, float]] = [
    ("Mumbai", "Maharashtra", 0.14),
    ("Bengaluru", "Karnataka", 0.12),
    ("Delhi", "Delhi", 0.12),
    ("Hyderabad", "Telangana", 0.09),
    ("Chennai", "Tamil Nadu", 0.08),
    ("Kolkata", "West Bengal", 0.07),
    ("Pune", "Maharashtra", 0.06),
    ("Ahmedabad", "Gujarat", 0.06),
    ("Jaipur", "Rajasthan", 0.05),
    ("Lucknow", "Uttar Pradesh", 0.04),
    ("Kochi", "Kerala", 0.04),
    ("Chandigarh", "Chandigarh", 0.03),
    ("Bhopal", "Madhya Pradesh", 0.03),
    ("Indore", "Madhya Pradesh", 0.03),
    ("Patna", "Bihar", 0.02),
    ("Guwahati", "Assam", 0.02),
]

AGE_GROUPS = ["0-12", "13-25", "26-45", "46-64", "65+"]
AGE_WEIGHTS = [0.04, 0.16, 0.38, 0.27, 0.15]

# Realistic SIDER-aligned baseline profiles across popular Indian & global brands,
# including shared background reactions across drugs so baseline PRRs stay realistic (~1-15).
BASELINE_PROFILES: list[dict] = [
    {"brand": "Dolo 650", "dose": "650mg", "weight": 18, "pts": [("Nausea", 0.28), ("Dyspepsia", 0.22), ("Headache", 0.20), ("Fatigue", 0.15), ("Dizziness", 0.15)]},
    {"brand": "Glycomet 500", "dose": "500mg", "weight": 14, "pts": [("Diarrhoea", 0.32), ("Nausea", 0.24), ("Abdominal pain", 0.16), ("Fatigue", 0.14), ("Headache", 0.14)]},
    {"brand": "Atorva 20", "dose": "20mg", "weight": 12, "pts": [("Myalgia", 0.30), ("Headache", 0.20), ("Fatigue", 0.18), ("Dyspepsia", 0.16), ("Nausea", 0.16)]},
    {"brand": "Telma 40", "dose": "40mg", "weight": 11, "pts": [("Dizziness", 0.30), ("Headache", 0.24), ("Fatigue", 0.20), ("Nausea", 0.14), ("Back pain", 0.12)]},
    {"brand": "Augmentin 625", "dose": "625mg", "weight": 13, "pts": [("Diarrhoea", 0.32), ("Nausea", 0.24), ("Rash", 0.16), ("Fatigue", 0.14), ("Headache", 0.14)]},
    {"brand": "Pan-D", "dose": "40mg", "weight": 12, "pts": [("Dry mouth", 0.24), ("Headache", 0.24), ("Diarrhoea", 0.18), ("Dizziness", 0.18), ("Nausea", 0.16)]},
    {"brand": "Azithral 500", "dose": "500mg", "weight": 9, "pts": [("Diarrhoea", 0.30), ("Nausea", 0.25), ("Abdominal pain", 0.18), ("Headache", 0.14), ("Fatigue", 0.13)]},
    {"brand": "Ciplox 500", "dose": "500mg", "weight": 8, "pts": [("Nausea", 0.30), ("Diarrhoea", 0.28), ("Headache", 0.20), ("Dizziness", 0.14), ("Dyspepsia", 0.08)]},
    {"brand": "Montair LC", "dose": "10mg", "weight": 9, "pts": [("Somnolence", 0.34), ("Dry mouth", 0.20), ("Fatigue", 0.20), ("Headache", 0.14), ("Dizziness", 0.12)]},
    {"brand": "Ecosprin 75", "dose": "75mg", "weight": 8, "pts": [("Dyspepsia", 0.36), ("Nausea", 0.22), ("Abdominal pain", 0.16), ("Headache", 0.14), ("Fatigue", 0.12)]},
    {"brand": "Incidal", "dose": "50mg", "weight": 5, "pts": [("Somnolence", 0.42), ("Dry mouth", 0.26), ("Dizziness", 0.18), ("Fatigue", 0.14)]},
    {"brand": "Combiflam", "dose": "400mg+325mg", "weight": 9, "pts": [("Dyspepsia", 0.30), ("Nausea", 0.24), ("Abdominal pain", 0.18), ("Headache", 0.16), ("Dizziness", 0.12)]},
]


def _pick_weighted(rng: random.Random, items: list, weights: list[float]):
    return rng.choices(items, weights=weights, k=1)[0]


def _verify_golden_unlisted_candidate() -> tuple[str, DrugIdentityResult, str, bool]:
    """Programmatically verify drug is in SIDER AND reaction is absent from SIDER + openFDA label."""
    candidates = [
        ("Telma 40", "Photopsia"),
        ("Pantoprazole 40", "Parosmia"),
        ("Atorva 20", "Photopsia"),
    ]
    for brand, pt in candidates:
        res = resolve_drug_identity(brand, allow_rxnorm=False)
        if not res.salts:
            continue
        comp = compare_salt_and_reaction(res.salts[0], pt)
        print(
            f"[VERIFY GOLDEN] {brand} ({res.salts[0].canonical_inn}) + {pt}: "
            f"in_sider={comp.drug_in_sider}, sider_matched={comp.sider_matched}, "
            f"openfda_label={comp.openfda_label_status}, faers={comp.openfda_faers_count}"
        )
        if comp.drug_in_sider and not comp.sider_matched and comp.openfda_label_status == "not_found_by_matcher":
            return brand, res, pt, True
    res = resolve_drug_identity("Telma 40", allow_rxnorm=False)
    print("[VERIFY GOLDEN] WARNING: openFDA unreachable during seeding; using fallback with reference_unavailable tagging.")
    return "Telma 40", res, "Photopsia", False


def _build_report_rows(
    today,
    days_ago: int,
    age_group: str,
    city: str,
    state: str,
    onset: str,
    dechallenge: str,
    concurrent: str,
    intensity: str,
    drugs_list: list[tuple[str, str, str, str, list[dict]]],
    pts_list: list[tuple[str, str]],
    batch_tag: str = "baseline",
    serious_outcome_status: str = "unknown",
    sex: str | None = None,
) -> tuple[tuple, list[tuple], list[tuple], list[tuple]]:
    rid = f"SIM-{uuid.uuid4().hex[:10].upper()}"
    if sex is None:
        sex_rng = random.Random(rid)
        sex = sex_rng.choices(["female", "male", "other", "unknown"], weights=[0.52, 0.45, 0.01, 0.02], k=1)[0]
    dt = today - timedelta(days=days_ago)
    iso_y, iso_w, _ = dt.isocalendar()
    c_date = f"{iso_y}-W{iso_w:02d}"

    highest_urg = "routine_monitoring"
    rx_rows = []
    for pt, exp in pts_list:
        is_ser = serious_reason(pt) is not None or serious_outcome_status == "yes"
        if is_ser:
            ser_lbl = "serious_medical_event"
        elif batch_tag == "baseline" and intensity == "mild":
            ser_lbl = "non_serious"
        else:
            ser_lbl = "undetermined"
        if emergency_reason(pt):
            urg = "immediate_emergency_care"
            highest_urg = "immediate_emergency_care"
        elif is_ser or intensity == "severe":
            urg = "prompt_medical_review"
            if highest_urg != "immediate_emergency_care":
                highest_urg = "prompt_medical_review"
        else:
            urg = "routine_monitoring"
        rx_rows.append((rid, pt, exp, ser_lbl, intensity, urg))

    rep_row = (
        rid,
        c_date,
        age_group,
        sex,
        city,
        state,
        onset,
        dechallenge,
        concurrent,
        intensity,
        highest_urg,
        serious_outcome_status,
        batch_tag,
    )
    drug_rows = []
    salt_rows = []
    seen_salts: set[str] = set()
    for b_inp, res_b, conf, dose_t, salts_dicts in drugs_list:
        drug_rows.append((rid, b_inp, res_b, conf, dose_t, json.dumps(salts_dicts, ensure_ascii=False)))
        for sd in salts_dicts:
            cs = sd["canonical_inn"]
            if cs not in seen_salts:
                seen_salts.add(cs)
                salt_rows.append((rid, cs, sd["display_name"], dose_t or sd.get("strength") or ""))
    return rep_row, drug_rows, salt_rows, rx_rows


def _flush_batch(conn, all_rep: list[tuple], all_drug: list[tuple], all_salt: list[tuple], all_rx: list[tuple]) -> None:
    if not all_rep:
        return
    conn.executemany(
        """
        INSERT INTO adr_reports (
            report_id, coarse_date, age_group, sex, city, state,
            onset_timing, dechallenge, concurrent_meds_flag,
            patient_intensity, highest_urgency, serious_outcome_status,
            is_simulated, intake_mode, batch_tag
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'simulated', ?)
        """,
        all_rep,
    )
    if all_drug:
        conn.executemany(
            """
            INSERT INTO report_drugs (report_id, brand_input, resolved_brand, identity_confidence, dose_text, medicine_role, salts_json)
            VALUES (?, ?, ?, ?, ?, 'suspected', ?)
            """,
            all_drug,
        )
    if all_salt:
        conn.executemany(
            "INSERT INTO report_salts (report_id, canonical_salt, display_salt, strength_text, medicine_role) VALUES (?, ?, ?, ?, 'suspected')",
            all_salt,
        )
    if all_rx:
        conn.executemany(
            """
            INSERT INTO report_reactions (report_id, meddra_pt, expectedness, seriousness, patient_intensity, urgency)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            all_rx,
        )


def seed_simulation() -> None:
    rng = random.Random(SEED)
    today = datetime.now(timezone.utc).date()

    # Pre-resolve all baseline brands once
    resolved_cache: dict[str, DrugIdentityResult] = {}
    for prof in BASELINE_PROFILES:
        b = prof["brand"]
        resolved_cache[b] = resolve_drug_identity(b, allow_rxnorm=False)

    # Pre-verify Golden Story #1 against SIDER + openFDA
    g1_brand, g1_res, g1_pt, g1_verified = _verify_golden_unlisted_candidate()

    g2_salts_dict = [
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
    g3_res = resolved_cache["Montair LC"]
    g4_med_a = resolve_drug_identity("Glycomet 500", allow_rxnorm=False)
    g4_med_b = resolve_drug_identity("Ciplox 500", allow_rxnorm=False)

    all_rep: list[tuple] = []
    all_drug: list[tuple] = []
    all_salt: list[tuple] = []
    all_rx: list[tuple] = []

    def _add(**kwargs) -> None:
        r, d, s, x = _build_report_rows(**kwargs)
        all_rep.append(r)
        all_drug.extend(d)
        all_salt.extend(s)
        all_rx.extend(x)

    # 1. Seed 1,500 realistic SIDER-proportional baseline reports across 16 Indian cities
    prof_weights = [p["weight"] for p in BASELINE_PROFILES]
    city_weights = [c[2] for c in INDIAN_CITIES]
    onsets = ["within_hours", "1_to_7_days", "over_7_days", "unsure"]
    dechal = ["improved_after_stopping", "no_change", "not_stopped", "unsure"]

    for _ in range(1500):
        prof = _pick_weighted(rng, BASELINE_PROFILES, prof_weights)
        res = resolved_cache[prof["brand"]]
        city_n, state_n, _ = _pick_weighted(rng, INDIAN_CITIES, city_weights)
        age_g = _pick_weighted(rng, AGE_GROUPS, AGE_WEIGHTS)
        pt_name, _ = _pick_weighted(rng, prof["pts"], [x[1] for x in prof["pts"]])
        intensity = rng.choices(["mild", "moderate", "severe"], weights=[0.62, 0.30, 0.08], k=1)[0]
        base_serious = "yes" if (intensity == "severe" and rng.random() < 0.65) else "no"
        salts_d = [s.model_dump() for s in res.salts]
        _add(
            today=today,
            days_ago=rng.randint(1, 60),
            age_group=age_g,
            city=city_n,
            state=state_n,
            onset=rng.choices(onsets, weights=[0.35, 0.45, 0.12, 0.08], k=1)[0],
            dechallenge=rng.choices(dechal, weights=[0.35, 0.20, 0.30, 0.15], k=1)[0],
            concurrent=rng.choices(["none", "other_meds", "unsure"], weights=[0.65, 0.25, 0.10], k=1)[0],
            intensity=intensity,
            drugs_list=[(prof["brand"], res.resolved_brand, res.identity_confidence, prof["dose"], salts_d)],
            pts_list=[(pt_name, "listed_on_checked_labels")],
            batch_tag="baseline",
            serious_outcome_status=base_serious,
        )

    # 2. Golden Story #1: Verified Unlisted Signal (e.g., Telmisartan + Photopsia)
    g1_salts = [s.model_dump() for s in g1_res.salts]
    for _ in range(28):
        city_n, state_n, _ = _pick_weighted(rng, INDIAN_CITIES, city_weights)
        age_g = rng.choices(["26-45", "46-64", "65+"], weights=[0.3, 0.45, 0.25], k=1)[0]
        _add(
            today=today,
            days_ago=rng.randint(1, 20),
            age_group=age_g,
            city=city_n,
            state=state_n,
            onset="1_to_7_days",
            dechallenge="improved_after_stopping",
            concurrent="none",
            intensity=rng.choice(["moderate", "severe"]),
            drugs_list=[(g1_brand, g1_res.resolved_brand, g1_res.identity_confidence, "40mg", g1_salts)],
            pts_list=[(g1_pt, "not_found_in_checked_sources" if g1_verified else "reference_unavailable")],
            batch_tag="golden_unlisted",
            serious_outcome_status="unknown",
        )

    # 3. Golden Story #2: Fictional Brand Guwahati Cluster (DemoCef-500 Lot #SIM-26G)
    for _ in range(18):
        age_g = rng.choices(["26-45", "46-64"], weights=[0.6, 0.4], k=1)[0]
        _add(
            today=today,
            days_ago=rng.randint(0, 5),
            age_group=age_g,
            city="Guwahati",
            state="Assam",
            onset="within_hours",
            dechallenge="improved_after_stopping",
            concurrent="none",
            intensity="severe",
            drugs_list=[("DemoCef-500 (Fictional)", "DemoCef-500 Lot #SIM-26G (Fictional)", "exact_catalogue", "500mg", g2_salts_dict)],
            pts_list=[("Periorbital oedema", "not_found_in_checked_sources"), ("Urticaria", "listed_on_checked_labels")],
            batch_tag="golden_guwahati_fictional",
            serious_outcome_status="yes",
        )

    # 4. Golden Story #3: Elderly 65+ Vulnerability (Montair LC -> Orthostatic hypotension / Fall)
    g3_salts = [s.model_dump() for s in g3_res.salts]
    for _ in range(26):
        city_n, state_n, _ = _pick_weighted(rng, INDIAN_CITIES, city_weights)
        _add(
            today=today,
            days_ago=rng.randint(1, 30),
            age_group="65+",
            city=city_n,
            state=state_n,
            onset="1_to_7_days",
            dechallenge="improved_after_stopping",
            concurrent="other_meds",
            intensity="severe",
            drugs_list=[("Montair LC", g3_res.resolved_brand, g3_res.identity_confidence, "10mg", g3_salts)],
            pts_list=[("Orthostatic hypotension", "not_in_label_present_in_faers"), ("Fall", "not_found_in_checked_sources")],
            batch_tag="golden_elderly",
            serious_outcome_status="yes",
        )

    # 5. Golden Story #4: Multi-Drug Co-Reporting Signal (Metformin + Ciprofloxacin -> Hypoglycaemia)
    g4a_salts = [s.model_dump() for s in g4_med_a.salts]
    g4b_salts = [s.model_dump() for s in g4_med_b.salts]
    for _ in range(24):
        city_n, state_n, _ = _pick_weighted(rng, INDIAN_CITIES, city_weights)
        age_g = rng.choices(["46-64", "65+"], weights=[0.5, 0.5], k=1)[0]
        _add(
            today=today,
            days_ago=rng.randint(1, 25),
            age_group=age_g,
            city=city_n,
            state=state_n,
            onset="1_to_7_days",
            dechallenge="improved_after_stopping",
            concurrent="none",
            intensity="severe",
            drugs_list=[
                ("Glycomet 500", g4_med_a.resolved_brand, g4_med_a.identity_confidence, "500mg", g4a_salts),
                ("Ciplox 500", g4_med_b.resolved_brand, g4_med_b.identity_confidence, "500mg", g4b_salts),
            ],
            pts_list=[("Hypoglycaemia", "listed_on_checked_labels")],
            batch_tag="golden_multidrug",
            serious_outcome_status="yes",
        )

    # 6. High-dose supra-therapeutic baseline slice for Dose-Tier breakdown
    dolo_res = resolved_cache["Dolo 650"]
    dolo_salts = [s.model_dump() for s in dolo_res.salts]
    for _ in range(22):
        city_n, state_n, _ = _pick_weighted(rng, INDIAN_CITIES, city_weights)
        _add(
            today=today,
            days_ago=rng.randint(1, 30),
            age_group=rng.choice(["26-45", "46-64"]),
            city=city_n,
            state=state_n,
            onset="1_to_7_days",
            dechallenge="improved_after_stopping",
            concurrent="none",
            intensity="moderate",
            drugs_list=[("Dolo 650", dolo_res.resolved_brand, dolo_res.identity_confidence, "High / Supra (4x daily)", dolo_salts)],
            pts_list=[("Abdominal pain", "listed_on_checked_labels"), ("Jaundice", "listed_on_checked_labels")],
            batch_tag="golden_dose",
            serious_outcome_status="yes",
        )

    with get_vigilrx_conn() as conn:
        ensure_vigilrx_schema(conn)
        conn.execute("DELETE FROM adr_reports WHERE is_simulated = 1")
        _flush_batch(conn, all_rep, all_drug, all_salt, all_rx)
        conn.commit()
        tot = conn.execute("SELECT COUNT(*) FROM adr_reports WHERE is_simulated = 1").fetchone()[0]
        dest = "Neon Postgres" if getattr(conn, "is_postgres", False) else conn.execute("PRAGMA database_list").fetchone()[2]
        print(f"[SEEDED] {tot} simulated anonymized reports into {dest}")


# Drug + symptom pairs used by the intake page's quick-demo buttons (on top of the baseline profiles).
DEMO_WARM_PAIRS: list[tuple[str, list[str]]] = [
    ("Dolo 650", ["Dyspepsia", "Nausea"]),
    ("Combiflam", ["Dyspepsia", "Nausea"]),
    ("Pan-D", ["Dysgeusia", "Dizziness"]),
    ("Azithral 500", ["Dysgeusia", "Dizziness"]),
    ("Augmentin 625", ["Lip swelling", "Dyspnoea"]),
]


def add_practice_reports(n: int = 50) -> int:
    """Add n more made-up everyday reports (same mix as the baseline, spread over the last 4 weeks)."""
    rng = random.Random()
    today = datetime.now(timezone.utc).date()
    resolved = {p["brand"]: resolve_drug_identity(p["brand"], allow_rxnorm=False) for p in BASELINE_PROFILES}
    prof_weights = [p["weight"] for p in BASELINE_PROFILES]
    city_weights = [c[2] for c in INDIAN_CITIES]
    all_rep: list[tuple] = []
    all_drug: list[tuple] = []
    all_salt: list[tuple] = []
    all_rx: list[tuple] = []
    for _ in range(n):
        prof = _pick_weighted(rng, BASELINE_PROFILES, prof_weights)
        res = resolved[prof["brand"]]
        if not res.salts:
            continue
        city_n, state_n, _ = _pick_weighted(rng, INDIAN_CITIES, city_weights)
        pt_name, _ = _pick_weighted(rng, prof["pts"], [x[1] for x in prof["pts"]])
        r, d, s, x = _build_report_rows(
            today=today,
            days_ago=rng.randint(0, 27),
            age_group=_pick_weighted(rng, AGE_GROUPS, AGE_WEIGHTS),
            city=city_n,
            state=state_n,
            onset=rng.choices(["within_hours", "1_to_7_days", "over_7_days", "unsure"], weights=[35, 45, 12, 8])[0],
            dechallenge=rng.choices(
                ["improved_after_stopping", "no_change", "not_stopped", "unsure"], weights=[35, 20, 30, 15]
            )[0],
            concurrent=rng.choices(["none", "other_meds", "unsure"], weights=[65, 25, 10])[0],
            intensity=rng.choices(["mild", "moderate", "severe"], weights=[62, 30, 8])[0],
            drugs_list=[(prof["brand"], res.resolved_brand, res.identity_confidence, prof["dose"],
                         [s.model_dump() for s in res.salts])],
            pts_list=[(pt_name, "listed_on_checked_labels")],
            batch_tag="added_demo",
            serious_outcome_status="no",
        )
        all_rep.append(r)
        all_drug.extend(d)
        all_salt.extend(s)
        all_rx.extend(x)
    with get_vigilrx_conn() as conn:
        ensure_vigilrx_schema(conn)
        _flush_batch(conn, all_rep, all_drug, all_salt, all_rx)
        conn.commit()
    return len(all_rep)


def warm_reference_cache() -> None:
    """Pre-fetch openFDA label + FAERS pair results for every demo drug/symptom pair so the
    first live submission during a demo answers from cache instead of ~1 min of live calls."""
    from concurrent.futures import ThreadPoolExecutor

    pairs: dict[tuple[str, str], object] = {}
    targets = [(p["brand"], [pt for pt, _ in p["pts"]]) for p in BASELINE_PROFILES] + DEMO_WARM_PAIRS
    for brand, pts in targets:
        res = resolve_drug_identity(brand, allow_rxnorm=False)
        for salt in res.salts:
            for pt in pts:
                pairs.setdefault((salt.canonical_inn, pt), salt)

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda kv: compare_salt_and_reaction(kv[1], kv[0][1]), pairs.items()))
    unavailable = sum(
        1 for c in results if c.openfda_label_status == "unavailable" or c.openfda_faers_count is None
    )
    print(f"[WARM CACHE] {len(results)} drug/symptom reference lookups cached ({unavailable} unavailable).")


if __name__ == "__main__":
    seed_simulation()
    warm_reference_cache()
