from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, settings
from app.core.clinical_triage import (
    classify_symptom_triage,
    detect_duplicate_ingredients,
    detect_emergency_in_pts,
    detect_emergency_in_text,
)
from app.core.drug_resolver import resolve_drug_identity
from app.core.inn_usan import resolve_inn_usan
from app.core.knowledge_comparator import compare_salt_and_reaction
from app.core.privacy import audit_vigilrx_schema, coarse_utc_date
from app.core.signal_engine import build_observatory_snapshot, compute_disproportionality
from app.core.symptom_normalizer import _load_meddra_catalog
from app.db import ensure_vigilrx_schema, get_knowledge_conn, get_vigilrx_conn
from app.main import app
from app.schemas import SaltComponent


@pytest.fixture()
def isolated_dbs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Create minimal self-contained knowledge.db + vigilrx.db inside tmp_path (zero external files or network)."""
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(settings, "data_dir", str(data_dir))
    _load_meddra_catalog.cache_clear()

    kconn = sqlite3.connect(str(data_dir / "knowledge.db"))
    kconn.row_factory = sqlite3.Row
    kconn.executescript(
        """
        CREATE TABLE indian_drugs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            csv_id TEXT,
            name TEXT NOT NULL,
            name_lower TEXT NOT NULL,
            name_len INTEGER NOT NULL,
            manufacturer TEXT,
            pack_size TEXT,
            med_type TEXT,
            is_discontinued INTEGER NOT NULL DEFAULT 0,
            composition_raw TEXT NOT NULL,
            salts_json TEXT NOT NULL,
            salt_count INTEGER NOT NULL DEFAULT 0,
            source TEXT NOT NULL DEFAULT 'indian_csv'
        );
        CREATE VIRTUAL TABLE indian_drugs_fts USING fts5(
            name, composition_raw, content='indian_drugs', content_rowid='id', tokenize='unicode61'
        );
        CREATE TABLE sider_drugs (
            stitch_id_flat TEXT PRIMARY KEY,
            drug_name TEXT NOT NULL,
            canonical_name TEXT NOT NULL
        );
        CREATE TABLE sider_adrs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            canonical_drug TEXT NOT NULL,
            meddra_pt TEXT NOT NULL,
            meddra_pt_lower TEXT NOT NULL,
            umls_cui TEXT,
            freq_text TEXT,
            freq_lower REAL,
            freq_upper REAL,
            label_term TEXT
        );
        CREATE TABLE meddra_terms (
            meddra_pt TEXT PRIMARY KEY,
            meddra_pt_lower TEXT NOT NULL,
            sider_drug_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE symptom_aliases (
            alias_lower TEXT PRIMARY KEY,
            meddra_pt TEXT NOT NULL
        );
        CREATE TABLE meddra_llt_synonyms (
            pt_lower TEXT NOT NULL,
            llt_term TEXT NOT NULL,
            PRIMARY KEY (pt_lower, llt_term)
        );
        CREATE TABLE csv_audit (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE api_cache (
            cache_key TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            retrieved_at TEXT NOT NULL
        );
        """
    )

    drugs_seed = [
        (
            "Dolo 650 Tablet",
            "dolo 650 tablet",
            15,
            "Micro Labs Ltd",
            "Paracetamol (650mg)",
            [{"display_name": "Paracetamol", "canonical_inn": "paracetamol", "usan_name": "acetaminophen", "strength": "650mg", "strength_mg": 650.0, "bridge_applied": True, "bridge_source": "WHO INN / USAN"}],
        ),
        (
            "Combiflam Tablet",
            "combiflam tablet",
            16,
            "Sanofi India Ltd",
            "Ibuprofen (400mg) + Paracetamol (325mg)",
            [
                {"display_name": "Ibuprofen", "canonical_inn": "ibuprofen", "usan_name": "ibuprofen", "strength": "400mg", "strength_mg": 400.0, "bridge_applied": False, "bridge_source": None},
                {"display_name": "Paracetamol", "canonical_inn": "paracetamol", "usan_name": "acetaminophen", "strength": "325mg", "strength_mg": 325.0, "bridge_applied": True, "bridge_source": "WHO INN / USAN"},
            ],
        ),
        (
            "Pan-D Capsule PR",
            "pan-d capsule pr",
            16,
            "Alkem Laboratories",
            "Domperidone (30mg) + Pantoprazole (40mg)",
            [
                {"display_name": "Domperidone", "canonical_inn": "domperidone", "usan_name": "domperidone", "strength": "30mg", "strength_mg": 30.0, "bridge_applied": False, "bridge_source": None},
                {"display_name": "Pantoprazole", "canonical_inn": "pantoprazole", "usan_name": "pantoprazole", "strength": "40mg", "strength_mg": 40.0, "bridge_applied": False, "bridge_source": None},
            ],
        ),
        (
            "Pany Tablet",
            "pany tablet",
            11,
            "Demo Pharma",
            "Pantoprazole (40mg)",
            [{"display_name": "Pantoprazole", "canonical_inn": "pantoprazole", "usan_name": "pantoprazole", "strength": "40mg", "strength_mg": 40.0, "bridge_applied": False, "bridge_source": None}],
        ),
        (
            "Telma H Tablet",
            "telma h tablet",
            14,
            "Glenmark",
            "Telmisartan (40mg) + Hydrochlorothiazide (12.5mg)",
            [
                {"display_name": "Telmisartan", "canonical_inn": "telmisartan", "usan_name": "telmisartan", "strength": "40mg", "strength_mg": 40.0, "bridge_applied": False, "bridge_source": None},
                {"display_name": "Hydrochlorothiazide", "canonical_inn": "hydrochlorothiazide", "usan_name": "hydrochlorothiazide", "strength": "12.5mg", "strength_mg": 12.5, "bridge_applied": False, "bridge_source": None},
            ],
        ),
        (
            "Glycomet 500 SR Tablet",
            "glycomet 500 sr tablet",
            23,
            "USV Ltd",
            "Metformin (500mg)",
            [{"display_name": "Metformin", "canonical_inn": "metformin", "usan_name": "metformin", "strength": "500mg", "strength_mg": 500.0, "bridge_applied": False, "bridge_source": None}],
        ),
    ]
    for name, nl, nlen, mfr, comp, salts in drugs_seed:
        kconn.execute(
            "INSERT INTO indian_drugs (csv_id, name, name_lower, name_len, manufacturer, pack_size, med_type, is_discontinued, composition_raw, salts_json, salt_count, source) VALUES ('1', ?, ?, ?, ?, 'strip', 'allopathy', 0, ?, ?, ?, 'indian_csv')",
            (name, nl, nlen, mfr, comp, json.dumps(salts), len(salts)),
        )
    kconn.execute("INSERT INTO indian_drugs_fts(indian_drugs_fts) VALUES('rebuild');")

    for pt in [
        "Nausea", "Dyspepsia", "Dizziness", "Dysgeusia", "Hypoglycaemia", "Lip swelling", "Headache", "Photopsia",
        "Rhinorrhoea", "Nasal congestion", "Oropharyngeal pain", "Nasopharyngitis", "Vision blurred", "Tinnitus",
        "Gait disturbance", "Muscular weakness", "Asthenia", "Fatigue", "Rash", "Back pain", "Pain", "Vomiting",
        "Body temperature increased", "Abdominal pain", "Hyperpyrexia", "Throat irritation", "Rhinitis", "Dry throat",
    ]:
        kconn.execute("INSERT INTO meddra_terms VALUES (?, ?, 10)", (pt, pt.lower()))
    kconn.execute("INSERT INTO sider_drugs VALUES ('CID1', 'paracetamol', 'paracetamol')")
    kconn.execute("INSERT INTO sider_adrs (canonical_drug, meddra_pt, meddra_pt_lower, freq_text) VALUES ('paracetamol', 'Nausea', 'nausea', '2%')")
    kconn.commit()
    kconn.close()

    with get_vigilrx_conn() as vconn:
        ensure_vigilrx_schema(vconn)
        # Seed 30 synthetic fixture reports for isolated statistical & filter tests
        for i in range(30):
            rid = f"FIX-{i:03d}"
            city = "Guwahati" if i < 6 else ("Mumbai" if i < 18 else "Delhi")
            state = "Assam" if i < 6 else ("Maharashtra" if i < 18 else "Delhi")
            if i < 6:
                salts = [("metformin", "Metformin"), ("ciprofloxacin", "Ciprofloxacin")]
                pt, ser = "Hypoglycaemia", "serious_medical_event"
            elif i < 14:
                salts = [("paracetamol", "Paracetamol")]
                pt, ser = "Nausea", ("non_serious" if i % 2 == 0 else "undetermined")
            else:
                salts = [("atorvastatin", "Atorvastatin")]
                pt, ser = "Headache", "undetermined"
            vconn.execute(
                "INSERT INTO adr_reports (report_id, coarse_date, age_group, city, state, onset_timing, dechallenge, concurrent_meds_flag, patient_intensity, highest_urgency, is_simulated, intake_mode, batch_tag) VALUES (?, '2026-W49', '26-45', ?, ?, '1_to_7_days', 'improved_after_stopping', 'none', 'moderate', 'routine_monitoring', 1, 'simulated', 'fixture')",
                (rid, city, state),
            )
            for cs, ds in salts:
                vconn.execute(
                    "INSERT INTO report_salts (report_id, canonical_salt, display_salt, strength_text, medicine_role) VALUES (?, ?, ?, '500mg', 'suspected')",
                    (rid, cs, ds),
                )
            # Add a concomitant vitamin/salt on 4 reports to verify primary ('suspected') vs sensitivity ('all') role scoping
            if i < 4:
                vconn.execute(
                    "INSERT INTO report_salts (report_id, canonical_salt, display_salt, strength_text, medicine_role) VALUES (?, 'zinc sulfate', 'Zinc Sulfate', '50mg', 'concomitant')",
                    (rid,),
                )
            vconn.execute(
                "INSERT INTO report_reactions (report_id, meddra_pt, expectedness, seriousness, patient_intensity, urgency) VALUES (?, ?, 'listed_on_checked_labels', ?, 'moderate', 'routine_monitoring')",
                (rid, pt, ser),
            )
        vconn.commit()

    yield data_dir
    _load_meddra_catalog.cache_clear()


def test_security_defaults_and_demo_controls_disabled_by_default() -> None:
    default_settings = Settings(_env_file=None)
    assert default_settings.enable_demo_controls is False

    client = TestClient(app)
    with patch("app.routers.analytics.settings.enable_demo_controls", False):
        r_burst = client.post("/api/v1/analytics/simulate-burst")
        r_reset = client.post("/api/v1/analytics/reset-demo")
        assert r_burst.status_code == 403
        assert r_reset.status_code == 403

    # Input length cap on /extract
    r_long = client.post("/api/v1/intake/extract", json={"text": "a" * 2005})
    assert r_long.status_code == 422


def test_inn_usan_bridge_directions_and_mineral_preservation() -> None:
    _, usan_c, _, _ = resolve_inn_usan("Cefalexin")
    assert usan_c == "cephalexin"
    _, usan_d, _, _ = resolve_inn_usan("Dicycloverine")
    assert usan_d == "dicyclomine"
    inn_ca, _, _, _ = resolve_inn_usan("Calcium Citrate")
    assert inn_ca == "calcium citrate"
    inn_zn, _, _, _ = resolve_inn_usan("Zinc Sulfate")
    assert inn_zn == "zinc sulfate"


def test_prefix_resolution_ambiguous_gating_and_unresolved_safety(isolated_dbs) -> None:
    dolo = resolve_drug_identity("Dolo 650", allow_rxnorm=False)
    assert dolo.resolved_brand == "Dolo 650 Tablet"
    assert dolo.needs_confirmation is False
    assert dolo.salts[0].canonical_inn == "paracetamol"
    assert dolo.salts[0].usan_name == "acetaminophen"

    # Ambiguous short prefixes must require confirmation rather than silent match
    pan = resolve_drug_identity("Pan", allow_rxnorm=False)
    assert pan.resolved_brand == "Pany Tablet"
    assert pan.needs_confirmation is True
    assert pan.identity_confidence == "fuzzy_confirm_required"

    telma = resolve_drug_identity("Telma", allow_rxnorm=False)
    assert telma.resolved_brand == "Telma H Tablet"
    assert telma.needs_confirmation is True

    # Typo recovery with mandatory confirmation (Combiflm, dolo 65o, Glycomt 500)
    typo1 = resolve_drug_identity("Combiflm", allow_rxnorm=False)
    assert typo1.resolved_brand == "Combiflam Tablet"
    assert typo1.needs_confirmation is True
    assert typo1.identity_confidence == "fuzzy_confirm_required"

    typo2 = resolve_drug_identity("dolo 65o", allow_rxnorm=False)
    assert typo2.resolved_brand == "Dolo 650 Tablet"
    assert typo2.needs_confirmation is True

    typo3 = resolve_drug_identity("Glycomt 500", allow_rxnorm=False)
    assert typo3.resolved_brand == "Glycomet 500 SR Tablet"
    assert typo3.needs_confirmation is True

    # Uppercase FTS5 operator words (NOT, AND, OR, Dolo AND) must NEVER throw 500
    from app.core.drug_resolver import search_indian_drugs

    for op_q in ("NOT", "AND", "OR", "NEAR", "Dolo AND"):
        res_list = search_indian_drugs(op_q)
        assert isinstance(res_list, list)

    # Arbitrary junk & multi-word nonsense stay unresolved
    for bad_q in ("asdfgh", "my name is rahul"):
        junk = resolve_drug_identity(bad_q, allow_rxnorm=False)
        assert junk.identity_confidence == "unresolved"
        assert junk.salts == []


def test_duplicate_ingredient_including_identical_product_twice(isolated_dbs) -> None:
    dolo = resolve_drug_identity("Dolo 650", allow_rxnorm=False)
    combiflam = resolve_drug_identity("Combiflam", allow_rxnorm=False)

    alerts_combo = detect_duplicate_ingredients([dolo, combiflam])
    assert len(alerts_combo) == 1
    assert alerts_combo[0].combined_single_intake_mg == 975.0
    assert "assuming 1 unit" in alerts_combo[0].message

    # Regression: selecting Dolo 650 twice MUST still trigger duplicate ingredient warning
    alerts_same = detect_duplicate_ingredients([dolo, dolo])
    assert len(alerts_same) == 1
    assert alerts_same[0].canonical_salt == "paracetamol"
    assert alerts_same[0].combined_single_intake_mg == 1300.0

    # Regression: 'previous' medicine_role must NOT trigger concurrent duplicate alert with 'suspected' Dolo 650
    client = TestClient(app)
    r_prev = client.post(
        "/api/v1/intake/reports",
        json={
            "medicines": [
                {"brand_input": "Dolo 650", "confirmed_by_user": True, "medicine_role": "suspected"},
                {"brand_input": "Combiflam", "confirmed_by_user": True, "medicine_role": "previous"},
            ],
            "symptoms": [{"meddra_pt": "Nausea"}],
            "age_group": "26-45",
            "city": "Delhi",
            "state": "Delhi",
            "onset_timing": "1_to_7_days",
            "dechallenge": "not_stopped",
            "concurrent_meds_flag": "none",
            "patient_intensity": "mild",
            "serious_outcome_status": "no",
        },
    )
    assert r_prev.status_code == 200
    assert r_prev.json()["duplicate_alerts"] == []
    assert r_prev.json()["report_serious_outcome"] == "no"
    with get_vigilrx_conn() as vconn:
        row = vconn.execute(
            "SELECT serious_outcome_status FROM adr_reports WHERE report_id = ?",
            (r_prev.json()["report_id"],),
        ).fetchone()
        assert row is not None and row["serious_outcome_status"] == "no"


def test_emergency_detector_hindi_english_and_phrase_negations() -> None:
    positives = [
        "saans phoolna start ho gaya",
        "saans nahi aa rahi",
        "gala sujan gaya",
        "seene mein tez dard hai",
        "patient ko behoshi aa rahi hai",
        "my lips are swollen and I feel faint",
        "throat is closing up",
        "peeling skin after tablet",
        "hont aur chehra sooj gaya",
        "chehre par sujan aa gayi",
        "severe chest tightness",
    ]
    for phrase in positives:
        trig, terms, msg = detect_emergency_in_text(phrase)
        assert trig is True, f"Missed emergency phrase: {phrase}"
        assert len(terms) >= 1
        assert msg is not None and "112" in msg

    negatives = [
        "I have no chest pain at all",
        "I don't have any difficulty breathing",
        "without shortness of breath",
        "saans nahi phool rahi",
        "seene mein dard nahi hai",
        "koi behoshi nahi hui",
        "chest pain bilkul nahi hai",
    ]
    for phrase in negatives:
        trig, _, _ = detect_emergency_in_text(phrase)
        assert trig is False, f"False positive on negated phrase: {phrase}"

    pt_trig, _, _ = detect_emergency_in_pts(["Lip swelling"])
    assert pt_trig is True


def test_three_state_seriousness_and_offline_reference_unavailable(isolated_dbs) -> None:
    sem_salt = SaltComponent(display_name="Semaglutide", canonical_inn="semaglutide", usan_name="semaglutide")
    with patch(
        "app.core.knowledge_comparator.fetch_openfda_label_sections",
        return_value=({"found": False, "unavailable": True, "sections": []}, "Unavailable", False),
    ), patch(
        "app.core.knowledge_comparator.fetch_openfda_faers_pair_count",
        return_value=(None, "Unavailable", False, True),
    ):
        comp = compare_salt_and_reaction(sem_salt, "Dysgeusia")
        assert comp.drug_in_sider is False
        assert comp.openfda_label_status == "unavailable"

        # Seriousness is strictly symptom-level; report-level ER outcome must NOT turn unrelated
        # 'Dysgeusia' or 'Nausea' into serious_medical_event, and 'no' ER visit does NOT prove non_serious.
        t_unk = classify_symptom_triage("Dysgeusia", [comp], "mild", serious_outcome_status="unknown")
        assert t_unk.expectedness == "reference_unavailable"
        assert t_unk.seriousness == "undetermined"

        t_no = classify_symptom_triage("Dysgeusia", [comp], "mild", serious_outcome_status="no")
        assert t_no.seriousness == "undetermined"

        t_yes = classify_symptom_triage("Dysgeusia", [comp], "moderate", serious_outcome_status="yes")
        assert t_yes.seriousness == "undetermined"
        assert t_yes.urgency == "prompt_medical_review"

        t_ime = classify_symptom_triage("Angioedema", [comp], "mild", serious_outcome_status="no")
        assert t_ime.seriousness == "serious_medical_event"
        assert t_ime.urgency == "immediate_emergency_care"

        # Symptom normalizer must NOT false-match short emergency PTs like 'Coma' on 'upset stomach',
        # and genuine 'Coma' must be triaged as serious_medical_event + immediate_emergency_care.
        from app.core.symptom_normalizer import normalize_symptom_phrase

        upset = normalize_symptom_phrase("upset stomach")
        assert upset.meddra_pt != "Coma"
        t_coma = classify_symptom_triage("Coma", [comp], "moderate")
        assert t_coma.seriousness == "serious_medical_event"
        assert t_coma.urgency == "immediate_emergency_care"


def test_observatory_stats_seriousness_accounting_combo_uplift_and_fdr(isolated_dbs) -> None:
    unfiltered = build_observatory_snapshot(cohort_filter="all")
    # Check undetermined seriousness is NOT counted as non-serious
    par_nausea = next(s for s in unfiltered.signals if s.canonical_salt == "paracetamol" and s.meddra_pt == "Nausea")
    assert par_nausea.serious_known_count == 4
    assert par_nausea.undetermined_count == 4
    assert par_nausea.seriousness_share_pct == 0.0

    atorva_head = next(s for s in unfiltered.signals if s.canonical_salt == "atorvastatin" and s.meddra_pt == "Headache")
    assert atorva_head.serious_known_count == 0
    assert atorva_head.undetermined_count == 16
    assert atorva_head.seriousness_share_pct is None

    # Check full-family BH-FDR: cities_tested must include ALL 3 cities (Guwahati, Mumbai, Delhi)
    hypo = next(s for s in unfiltered.signals if s.canonical_salt == "metformin" and s.meddra_pt == "Hypoglycaemia")
    assert hypo.cities_tested == 3
    assert hypo.poisson_fdr_p is not None and hypo.poisson_cluster_p is not None
    assert hypo.poisson_fdr_p >= hypo.poisson_cluster_p

    # Check primary role_scope='suspected' excludes concomitant zinc sulfate, while 'all' includes it
    assert not any(s.canonical_salt == "zinc sulfate" for s in unfiltered.signals)
    all_roles = build_observatory_snapshot(cohort_filter="all", role_scope="all")
    assert any(s.canonical_salt == "zinc sulfate" for s in all_roles.signals)

    # Check drug_filter preserves BOTH single-signal 2x2 AND combo individual PRRs
    filtered = build_observatory_snapshot(cohort_filter="all", drug_filter="metformin")
    f_hypo = next(s for s in filtered.signals if s.signal_id == hypo.signal_id)
    assert f_hypo.prr == hypo.prr
    assert f_hypo.contingency == hypo.contingency
    if unfiltered.combo_signals and filtered.combo_signals:
        u_c = unfiltered.combo_signals[0]
        f_c = filtered.combo_signals[0]
        assert f_c.prr_a == u_c.prr_a
        assert f_c.prr_b == u_c.prr_b
        assert f_c.uplift_ratio == u_c.uplift_ratio

    # Regression: single-product FDC (1 row in report_drugs with 2 salts) must be excluded from combo_signals,
    # whereas 2 distinct products in report_drugs must be included.
    with get_vigilrx_conn() as vconn:
        for k in range(6):
            fdc_rid = f"FDC-TEST-{k}"
            vconn.execute(
                "INSERT INTO adr_reports (report_id, coarse_date, age_group, city, state, onset_timing, dechallenge, concurrent_meds_flag, patient_intensity, highest_urgency, is_simulated, intake_mode, batch_tag) VALUES (?, '2026-W49', '26-45', 'Mumbai', 'Maharashtra', '1_to_7_days', 'not_stopped', 'none', 'mild', 'routine_monitoring', 1, 'simulated', 'fixture_fdc')",
                (fdc_rid,),
            )
            vconn.execute(
                "INSERT INTO report_drugs (report_id, brand_input, resolved_brand, identity_confidence, dose_text, medicine_role, salts_json) VALUES (?, 'Combiflam', 'Combiflam Tablet', 'exact_catalogue', '400mg', 'suspected', '[]')",
                (fdc_rid,),
            )
            vconn.execute(
                "INSERT INTO report_salts (report_id, canonical_salt, display_salt, strength_text, medicine_role) VALUES (?, 'ibuprofen', 'Ibuprofen', '400mg', 'suspected')",
                (fdc_rid,),
            )
            vconn.execute(
                "INSERT INTO report_salts (report_id, canonical_salt, display_salt, strength_text, medicine_role) VALUES (?, 'paracetamol', 'Paracetamol', '325mg', 'suspected')",
                (fdc_rid,),
            )
            vconn.execute(
                "INSERT INTO report_reactions (report_id, meddra_pt, expectedness, seriousness, patient_intensity, urgency) VALUES (?, 'Dyspepsia', 'listed_on_checked_labels', 'non_serious', 'mild', 'routine_monitoring')",
                (fdc_rid,),
            )
        # Ensure existing 2-drug fixture reports also have 2 rows in report_drugs
        for k in range(6):
            r2_id = f"FIX-{k:03d}"
            vconn.execute(
                "INSERT INTO report_drugs (report_id, brand_input, resolved_brand, identity_confidence, dose_text, medicine_role, salts_json) VALUES (?, 'Glycomet 500', 'Glycomet 500 SR Tablet', 'exact_catalogue', '500mg', 'suspected', '[]')",
                (r2_id,),
            )
            vconn.execute(
                "INSERT INTO report_drugs (report_id, brand_input, resolved_brand, identity_confidence, dose_text, medicine_role, salts_json) VALUES (?, 'Ciplox 500', 'Ciplox 500 Tablet', 'exact_catalogue', '500mg', 'suspected', '[]')",
                (r2_id,),
            )
        vconn.commit()
    after_fdc = build_observatory_snapshot(cohort_filter="all")
    assert not any(
        {c.salt_a.lower(), c.salt_b.lower()} == {"ibuprofen", "paracetamol"}
        for c in after_fdc.combo_signals
    )
    assert any(
        {c.salt_a.lower(), c.salt_b.lower()} == {"ciprofloxacin", "metformin"}
        for c in after_fdc.combo_signals
    )


def test_fail_closed_privacy_audit_and_api_validation_gates(isolated_dbs) -> None:
    assert "-W" in coarse_utc_date()
    with get_vigilrx_conn() as vconn, get_knowledge_conn() as kconn:
        ok_audit = audit_vigilrx_schema(vconn, kconn)
        assert ok_audit["zero_raw_text_verified"] is True
        assert ok_audit["audit_incomplete"] is False

        # Fail-closed check: missing knowledge connection MUST return audit_incomplete=True & verified=False
        incomplete_audit = audit_vigilrx_schema(vconn, None)
        assert incomplete_audit["audit_incomplete"] is True
        assert incomplete_audit["zero_raw_text_verified"] is False

    client = TestClient(app)
    r_bad = client.post(
        "/api/v1/intake/reports",
        json={
            "medicines": [{"brand_input": "asdfgh", "confirmed_by_user": False}],
            "symptoms": [{"meddra_pt": "Nausea"}],
            "age_group": "26-45",
            "city": "Delhi",
            "state": "Delhi",
            "onset_timing": "1_to_7_days",
            "dechallenge": "not_stopped",
            "concurrent_meds_flag": "none",
            "patient_intensity": "mild",
        },
    )
    assert r_bad.status_code == 422

    r_bad_sym = client.post(
        "/api/v1/intake/reports",
        json={
            "medicines": [{"brand_input": "Dolo 650", "confirmed_by_user": True}],
            "symptoms": [{"meddra_pt": "not_a_real_meddra_term_xyz"}],
            "age_group": "26-45",
            "city": "Delhi",
            "state": "Delhi",
            "onset_timing": "1_to_7_days",
            "dechallenge": "not_stopped",
            "concurrent_meds_flag": "none",
            "patient_intensity": "mild",
        },
    )
    assert r_bad_sym.status_code == 422

    # Regression: supplying confirmed_resolved_brand while confirmed_by_user=False MUST still return 422
    r_bypass = client.post(
        "/api/v1/intake/reports",
        json={
            "medicines": [
                {
                    "brand_input": "Combiflm",
                    "confirmed_resolved_brand": "Combiflam Tablet",
                    "confirmed_by_user": False,
                }
            ],
            "symptoms": [{"meddra_pt": "Nausea"}],
            "age_group": "26-45",
            "city": "Delhi",
            "state": "Delhi",
            "onset_timing": "1_to_7_days",
            "dechallenge": "not_stopped",
            "concurrent_meds_flag": "none",
            "patient_intensity": "mild",
        },
    )
    assert r_bypass.status_code == 422

    # Rate limit check (HTTP 429 when rate_limit_per_min exceeded)
    from app.routers.intake import _RATE_BUCKETS

    _RATE_BUCKETS.clear()
    with patch("app.routers.intake.settings.rate_limit_per_min", 2):
        assert client.post("/api/v1/intake/extract", json={"text": "dolo 650 nausea"}).status_code == 200
        assert client.post("/api/v1/intake/extract", json={"text": "dolo 650 nausea"}).status_code == 200
        assert client.post("/api/v1/intake/extract", json={"text": "dolo 650 nausea"}).status_code == 429
    _RATE_BUCKETS.clear()


# ---------------------------------------------------------------------------
# Regression tests for audit fixes
# ---------------------------------------------------------------------------


def test_emergency_negation_is_clause_scoped_and_persistence_stays_positive() -> None:
    # Negation must not leak across "but"/commas, and Hinglish "not going away / not reducing"
    # phrasing is a POSITIVE persistent symptom, not a negation.
    positives = [
        "I have no fever but I can't breathe",
        "no rash but my throat is closing up",
        "not much nausea but chest pain since morning",
        "no fever, chest pain since morning",
        "chest pain nahi ja raha",
        "seene mein dard kam nahi ho raha",
    ]
    for phrase in positives:
        trig, _, _ = detect_emergency_in_text(phrase)
        assert trig is True, f"Missed emergency phrase: {phrase}"

    # Original negation guarantees still hold
    for phrase in ("I have no chest pain at all", "seene mein dard nahi hai", "koi behoshi nahi hui"):
        assert detect_emergency_in_text(phrase)[0] is False, f"False positive: {phrase}"


def test_offline_fallback_skips_negated_symptoms(isolated_dbs) -> None:
    from app.core.gemini_extractor import _deterministic_text_fallback

    out = _deterministic_text_fallback("took dolo 650, no dizziness but nausea since morning")
    pts = {s["suggested_clinical_term"] for s in out["symptoms"]}
    assert "Nausea" in pts
    assert "Dizziness" not in pts


def test_triage_priority_is_monotonic_in_statistical_strength() -> None:
    from app.core.signal_engine import _triage_priority

    m = {"prr": 5.0, "ic_025": 1.2}
    # Expected (listed), non-serious, no geo cluster: STRONG must not rank below MODERATE.
    strong, _ = _triage_priority(m, "strong", False, False, None, None, 0, 20)
    moderate, _ = _triage_priority(m, "moderate", False, False, None, None, 0, 20)
    weak, _ = _triage_priority(m, "weak", False, False, None, None, 0, 20)
    assert (strong, moderate, weak) == ("medium", "medium", "low")

    # High via geo cluster only: reason must not render "None% serious".
    prio, reason = _triage_priority(m, "strong", False, False, 1e-5, None, 0, 20)
    assert prio == "high" and "None" not in reason


def test_moiety_canonicalization_merges_salt_forms_and_synonyms() -> None:
    assert resolve_inn_usan("Paracetamol/Acetaminophen")[0] == "paracetamol"
    assert resolve_inn_usan("Methylcobalamin/Mecobalamin")[0] == "methylcobalamin"
    for v in ("Sodium Valproate", "Valproic Acid", "Divalproex Sodium"):
        assert resolve_inn_usan(v)[0] == "valproic acid", v
    assert resolve_inn_usan("Potassium Clavulanate")[0] == "clavulanic acid"
    assert resolve_inn_usan("Clavulanic Acid")[0] == "clavulanic acid"
    assert resolve_inn_usan("Aciclovir")[0] == resolve_inn_usan("Acyclovir")[0] == "acyclovir"


def test_reference_lookups_cover_every_pair_concurrently() -> None:
    from app.routers import intake

    salts = [
        SaltComponent(display_name="Ibuprofen", canonical_inn="ibuprofen", usan_name="ibuprofen"),
        SaltComponent(display_name="Paracetamol", canonical_inn="paracetamol", usan_name="acetaminophen"),
    ]
    pts = ["Nausea", "Dyspepsia", "Headache"]

    def fake_compare(salt, pt):
        return {"salt": salt.canonical_inn, "pt": pt}

    with patch.object(intake, "compare_salt_and_reaction", side_effect=fake_compare) as cmp_mock, patch.object(
        intake, "fetch_openfda_label_sections", return_value=({}, "", True)
    ) as label_mock:
        out = intake._compare_all_pairs(salts, pts)
    assert set(out) == {(s.canonical_inn, p) for s in salts for p in pts}
    assert out[("paracetamol", "Headache")] == {"salt": "paracetamol", "pt": "Headache"}
    assert cmp_mock.call_count == 6
    assert label_mock.call_count == 2  # one label prefetch per distinct salt
    assert intake._compare_all_pairs([], pts) == {}


# ---------------------------------------------------------------------------
# SIDER 4.1 bundle: real knowledge.db label cases + build safety
# ---------------------------------------------------------------------------

import importlib.util as _ilu

_BACKEND_ROOT = Path(__file__).resolve().parents[2]


def _load_build_script():
    spec = _ilu.spec_from_file_location("build_knowledge_db", _BACKEND_ROOT / "scripts" / "build_knowledge_db.py")
    mod = _ilu.module_from_spec(spec)
    spec.loader.exec_module(mod)  # type: ignore[union-attr]
    return mod


def _real_knowledge_db_or_skip() -> None:
    db = settings.knowledge_db_path
    if not db.exists():
        pytest.skip("knowledge.db not built (run scripts/build_knowledge_db.py)")
    try:
        with sqlite3.connect(str(db)) as c:
            n = c.execute("SELECT COUNT(DISTINCT stitch_id_flat) FROM sider_drugs").fetchone()[0]
    except sqlite3.OperationalError:
        pytest.skip("knowledge.db not initialized (run scripts/build_knowledge_db.py)")
    if n < 1400:
        pytest.skip(f"knowledge.db has {n} SIDER drugs; expected the full SIDER 4.1 build")


def test_real_sider_known_vs_new_labels() -> None:
    """Loads the real knowledge.db built from backend/data/raw and checks the label cases."""
    _real_knowledge_db_or_skip()
    from app.core.knowledge_comparator import check_sider_coverage_and_reaction
    from app.core.signal_engine import _check_expectedness_cached_only

    def is_new(status: str) -> bool:  # same rule build_observatory_snapshot uses
        return status.startswith("Not found") or status.startswith("Not listed")

    # 1) Known reactions -> listed in SIDER, with a frequency band from meddra_freq
    for salt, usan, pt in [("atorvastatin", "atorvastatin", "Myalgia"), ("metformin", "metformin", "Diarrhoea")]:
        in_sider, matched, freq = check_sider_coverage_and_reaction(salt, usan, pt)
        assert in_sider and matched, (salt, pt)
        status = _check_expectedness_cached_only(salt, pt)
        assert status.startswith("Listed in SIDER 4.1"), status
        assert freq and "common" in freq and "0%" not in freq.split("(")[0], freq
        assert not is_new(status)

    # 2) Planted signal: drug in SIDER, reaction NOT listed -> flagged as possible new reaction
    in_sider, matched, _ = check_sider_coverage_and_reaction("telmisartan", "telmisartan", "Photopsia")
    assert in_sider and not matched
    assert is_new(_check_expectedness_cached_only("telmisartan", "Photopsia"))

    # 3) Drug absent from SIDER -> "not in SIDER", never a new-reaction flag
    in_sider, _, _ = check_sider_coverage_and_reaction("levocetirizine", "levocetirizine", "Fall")
    assert not in_sider
    status = _check_expectedness_cached_only("levocetirizine", "Fall")
    assert status.startswith("Drug not in SIDER 4.1"), status
    assert not is_new(status)


def test_real_sider_name_matching_for_salts_and_synonyms() -> None:
    _real_knowledge_db_or_skip()
    from app.core.knowledge_comparator import check_sider_coverage_and_reaction

    for raw in ["Paracetamol", "Acetaminophen", "Paracetamol/Acetaminophen", "Valproate", "Sodium Valproate",
                "Valproic Acid", "Divalproex Sodium", "Amoxycillin", "Amoxicillin",
                # SIDER stores these truncated as "mefenamic" / "tranexamic"
                "Mefenamic Acid", "Tranexamic Acid"]:
        inn, usan, _, _ = resolve_inn_usan(raw)
        assert check_sider_coverage_and_reaction(inn, usan, "Nausea")[0], raw


def test_sider_frequency_summary_uses_all_rows() -> None:
    b = _load_build_script()
    # Atorvastatin + myalgia: first row in the file is a 0% arm; must not be reported as "0%"
    rows = [("0%", 0.0, 0.0), ("0.7%", 0.007, 0.007), ("5.6%", 0.056, 0.056), ("postmarketing", 0.0, 0.001)]
    text, lo, hi = b.summarize_frequencies(rows)
    assert text.startswith("common") and "0.7%" in text and "5.6%" in text
    assert (lo, hi) == (0.007, 0.056)
    assert b.summarize_frequencies([("postmarketing", 0.0, 0.001)])[0].startswith("postmarketing")
    assert b.summarize_frequencies([("12%", 0.12, 0.12)])[0] == "very common (~12% in label data)"
    # Word rows carry category bounds (common = 1%-100%); they set the band, never the range.
    text, lo, hi = b.summarize_frequencies([("very common", 0.1, 1.0), ("9.6%", 0.096, 0.096), ("22.6%", 0.226, 0.226)])
    assert text == "very common (9.6%–22.6% across 2 label entries)" and hi == 0.226
    assert b.summarize_frequencies([("frequent", 0.01, 1.0)]) == ("common (label wording)", None, None)
    text, lo, _ = b.summarize_frequencies([("rare", 0.0, 0.001), ("0 to 2", 0.0, 0.02), ("0.5%", 0.005, 0.005)])
    assert text.startswith("common (0.5%–2%") and lo == 0.005  # no "0%" lower bound


def test_sider_build_rejects_corrupt_file_without_network(tmp_path: Path) -> None:
    b = _load_build_script()
    shipped = b.SHIPPED_SIDER_DIR
    if not all((shipped / f).exists() for f in b.SIDER_FILES):
        pytest.skip("bundled SIDER files not present in backend/data/raw")
    raw = tmp_path / "raw"
    raw.mkdir()
    for f in b.SIDER_FILES:
        (raw / f).write_bytes((shipped / f).read_bytes())
    (raw / "meddra_freq.tsv.gz").write_bytes((shipped / "meddra_freq.tsv.gz").read_bytes()[:1000])

    b.SHIPPED_SIDER_DIR = tmp_path / "none"  # only the corrupt copy is available locally
    b.LEGACY_SIDER_DIR = tmp_path / "none"
    with patch.object(b.urllib.request, "urlopen", side_effect=OSError("network blocked in test")):
        with pytest.raises(b.SiderVerificationError, match="meddra_freq.tsv.gz"):
            b.download_sider_files(raw)
    # Verified files are accepted offline
    (raw / "meddra_freq.tsv.gz").write_bytes((shipped / "meddra_freq.tsv.gz").read_bytes())
    with patch.object(b.urllib.request, "urlopen", side_effect=AssertionError("must not hit the network")):
        paths = b.download_sider_files(raw)
    assert set(paths) == set(b.SIDER_FILES)


# ---------------------------------------------------------------------------
# Past illnesses: "had an ulcer before" + ibuprofen + stomach burning
# ---------------------------------------------------------------------------

from app.core.clinical_triage import overall_advice
from app.core.risk_conditions import detect_condition_mentions, evaluate_condition_risks, is_history_span
from app.schemas import DrugSymptomComparison


@pytest.mark.parametrize(
    "text, expected",
    [
        ("I had a stomach ulcer two years ago. I took Brufen and now have stomach burning", ["stomach_ulcer"]),
        ("pehle ulcer tha, brufen li aur ab pet mein jalan ho rahi hai", ["stomach_ulcer"]),
        ("I had an ulcer 2 years ago and now I have stomach burning", ["stomach_ulcer"]),
        ("k/c/o peptic ulcer, on aceclofenac", ["stomach_ulcer"]),
        ("mujhe dama hai, combiflam li", ["asthma"]),
        ("I have mouth ulcers after amoxicillin", []),  # a mouth ulcer is a symptom, not ulcer history
        ("I developed an ulcer after the tablets", []),  # new ulcer = possible reaction, not history
        ("no history of ulcer", []),
    ],
)
def test_past_illness_detected_as_history_not_symptom(text: str, expected: list[str]) -> None:
    assert detect_condition_mentions(text)[0] == expected


def test_recent_time_phrases_are_not_history() -> None:
    t = "headache started 2 days ago after brufen"
    i = t.index("headache")
    assert not is_history_span(t, i, i + 8)


def test_nsaid_ulcer_rule_matches_fdc_brands_and_related_symptoms() -> None:
    combiflam = [("ibuprofen", "Ibuprofen"), ("paracetamol", "Paracetamol")]
    hits = evaluate_condition_risks(combiflam, ["stomach_ulcer"], ["Dyspepsia", "Headache"])
    assert [(h.rule.rule_id, h.salts, h.matched_pts) for h in hits] == [("nsaid_ulcer", ["Ibuprofen"], ["Dyspepsia"])]
    assert evaluate_condition_risks(combiflam, [], ["Dyspepsia"]) == []  # no history, no alert
    assert evaluate_condition_risks([("paracetamol", "Paracetamol")], ["stomach_ulcer"], ["Dyspepsia"]) == []
    assert evaluate_condition_risks([("aspirin", "Aspirin")], ["stomach_ulcer"], [])[0].rule.rule_id == "nsaid_ulcer"


def _listed(pt: str, freq: str = "very common (~12%)") -> DrugSymptomComparison:
    return DrugSymptomComparison(
        canonical_salt="ibuprofen", display_salt="Ibuprofen", usan_name="ibuprofen", meddra_pt=pt,
        drug_in_sider=True, sider_matched=True, sider_frequency=freq,
        openfda_label_status="matched", openfda_faers_count=100, provenance=[],
    )


def test_expected_burning_becomes_see_doctor_today_with_ulcer_history() -> None:
    triage = classify_symptom_triage("Dyspepsia", [_listed("Dyspepsia")], "moderate")
    assert (triage.patient_verdict, triage.how_common, triage.urgency) == ("known", "very common", "routine_monitoring")

    advice, _ = overall_advice([triage], [], False, "unknown", "moderate")
    assert advice == "monitor"
    hits = evaluate_condition_risks([("ibuprofen", "Ibuprofen")], ["stomach_ulcer"], ["Dyspepsia"])
    advice, reasons = overall_advice([triage], hits, False, "unknown", "moderate")
    assert advice == "see_doctor_today" and "stomach ulcer" in reasons[0]


def test_ulcer_history_report_end_to_end(isolated_dbs) -> None:
    """POST /reports with medical_history: urgency rises, alert names only the NSAID, nothing stored."""
    from app.routers import intake

    def fake_pairs(salts, pts):
        return {(s.canonical_inn, p): _listed(p).model_copy(update={"canonical_salt": s.canonical_inn, "display_salt": s.display_name}) for s in salts for p in pts}

    body = {
        "medicines": [{"brand_input": "Combiflam", "confirmed_by_user": True}],  # ibuprofen + paracetamol FDC
        "symptoms": [{"meddra_pt": "Nausea"}],
        "age_group": "46-64", "city": "Pune", "state": "Maharashtra", "onset_timing": "1_to_7_days",
        "dechallenge": "not_stopped", "concurrent_meds_flag": "none", "patient_intensity": "mild",
        "medical_history": ["stomach_ulcer"],
    }
    with patch.object(intake, "_compare_all_pairs", side_effect=fake_pairs):
        r = TestClient(app).post("/api/v1/intake/reports", json=body)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["overall_advice"] == "see_doctor_today"
    assert out["symptom_triage"][0]["urgency"] == "prompt_medical_review"
    assert out["symptom_triage"][0]["patient_verdict"] == "see_doctor"
    assert out["condition_alerts"][0]["salts"] == ["Ibuprofen"]
    assert any("black" in s for s in out["condition_alerts"][0]["go_now_if"])
    # Hindi: every reason and the risk basis come with a Hindi version from fixed templates.
    hindi = lambda t: any("ऀ" <= ch <= "ॿ" for ch in t)  # noqa: E731
    assert len(out["overall_advice_reasons_hi"]) == len(out["overall_advice_reasons"]) > 0
    assert all(hindi(r) for r in out["overall_advice_reasons_hi"])
    assert hindi(out["symptom_triage"][0]["condition_risk_basis_hi"])
    assert "Ibuprofen" in out["symptom_triage"][0]["condition_risk_basis_hi"]  # medicine names stay as printed
    with get_vigilrx_conn() as conn:  # history is used for advice only, never stored
        cols = {row[1] for row in conn.execute("PRAGMA table_info(adr_reports)")}
    assert not any("history" in c or "condition" in c for c in cols)


@pytest.mark.parametrize("text", ["took brufen, stomach burning and kali potty", "stools are black since yesterday",
                                  "vomit looks like coffee grounds", "potty mein khoon aa raha hai"])
def test_stomach_bleeding_phrases_trigger_emergency(text: str) -> None:
    assert detect_emergency_in_text(text)[0]


@pytest.mark.parametrize(
    "text, inside, outside",
    [
        ("i took brufen 400 yesterday for back pain and now i have stomach burning", "back pain", "stomach burning"),
        ("took dolo and combiflam for fever and body pain, now having nausea", "body pain", "nausea"),
        ("bukhar ke liye dolo li, ab chakkar aa raha hai", "bukhar", "chakkar"),
        ("i have had headache for 2 days after taking brufen", None, "headache"),
    ],
)
def test_reason_for_taking_medicine_is_not_a_side_effect(text: str, inside: str | None, outside: str) -> None:
    from app.core.risk_conditions import indication_spans

    spans = indication_spans(text)
    covered = lambda word: any(a <= text.index(word) and text.index(word) + len(word) <= b for a, b in spans)
    if inside:
        assert covered(inside)
    assert not covered(outside)


def test_duplicate_ingredient_is_never_reported_as_just_monitor() -> None:
    triage = classify_symptom_triage("Dyspepsia", [_listed("Dyspepsia")], "moderate")
    advice, reasons = overall_advice([triage], [], False, "unknown", "moderate", duplicate_ingredients=["Paracetamol"])
    assert advice == "see_doctor_soon" and "paracetamol" in reasons[0]


def test_offline_reader_picks_up_severity_words() -> None:
    from app.core.gemini_extractor import _intensity_hint

    assert _intensity_hint("now having severe stomach acidity") == "severe"
    assert _intensity_hint("pet mein bahut zyada dard") == "severe"
    assert _intensity_hint("thoda chakkar aa raha hai") == "mild"
    assert _intensity_hint("stomach burning") is None


def test_way_back_is_history_and_burning_is_dyspepsia(isolated_dbs) -> None:
    from fastapi.testclient import TestClient
    from app.main import app

    t = "I had stomach ulcer way back. \n\nBut yesterday I took ibuprofen and today my stomach is burning"
    r = TestClient(app).post("/api/v1/intake/extract", json={"text": t}).json()
    assert r["medical_history_hints"] == ["stomach_ulcer"]
    assert [s["meddra_pt"] for s in r["symptoms"]] == ["Dyspepsia"]
    assert all(s["meddra_pt"] != "Adverse event" for s in r["symptoms"])


def test_unmatched_phrase_is_kept_apart_not_sent_as_placeholder(isolated_dbs, monkeypatch) -> None:
    from app.routers import intake

    extracted = {"medicines": [], "symptoms": [{"raw_phrase": "zzqx flurb", "suggested_clinical_term": None}]}
    res = intake._build_extraction_response("zzqx flurb", extracted)
    assert res.symptoms == [] and res.unmatched_symptoms[0].raw_phrase == "zzqx flurb"


def test_ai_choice_must_come_from_local_candidates(monkeypatch) -> None:
    from app.core import gemini_extractor as g

    monkeypatch.setattr(g, "_call_gemini", lambda *a, **k: ({"choices": [{"index": 0, "term": "Invented term"}, {"index": 1, "term": "nausea"}]}, "m"))
    monkeypatch.setattr(g, "ai_available", lambda: True)
    assert g.map_symptoms_with_ai([("x", ["Headache"]), ("y", ["Nausea", "Vomiting"])]) == {1: "Nausea"}


def test_ai_output_is_validated(monkeypatch) -> None:
    from app.core.gemini_extractor import _clean_ai_result

    r = _clean_ai_result(
        {
            "medicines": [{"name": "Brufen", "role": "boss", "active_ingredients": ["ibuprofen"]}],
            "symptoms": [{"phrase": "pet mein jalan", "meddra_term": "Dyspepsia"}],
            "past_conditions": ["stomach_ulcer", "diabetes"],
            "onset": "1_to_7_days", "intensity": "terrible", "age_group": "65+",
            "danger_signs": ["black stools"],
        },
        "gemini:test",
    )
    assert r["medicines"][0]["role"] is None and r["medical_history"] == ["stomach_ulcer"]
    assert r["intensity_hint"] is None and r["onset_hint"] == "1_to_7_days" and r["age_group_hint"] == "65+"


def test_ai_danger_sign_can_raise_emergency_but_not_clear_it() -> None:
    from app.routers import intake

    res = intake._build_extraction_response(
        "kal se potty ka rang badal gaya", {"medicines": [], "symptoms": [], "danger_signs": ["black stools"]}
    )
    assert res.emergency_triggered
    res2 = intake._build_extraction_response("I can't breathe", {"medicines": [], "symptoms": [], "danger_signs": []})
    assert res2.emergency_triggered


# --- Expectedness must follow the evidence, for every medicine and term (not hand-picked pairs) ---

def _evidence(pt: str, freq: str | None, label_term: str | None = None, warning: str | None = None,
              urgent: bool = False, label_status: str = "not_found_by_matcher") -> DrugSymptomComparison:
    return DrugSymptomComparison(
        canonical_salt="drugx", display_salt="Drugx", meddra_pt=pt, drug_in_sider=True,
        sider_matched=freq is not None, sider_frequency=freq, sider_label_term=label_term,
        openfda_label_status=label_status, openfda_label_warning=warning,
        openfda_label_warning_urgent=urgent, openfda_faers_count=5, provenance=[],
    )


@pytest.mark.parametrize(
    "freq, verdict",
    [
        ("very common (12% in label data)", "known"),
        ("common (label wording)", "known"),
        ("uncommon (label wording)", "known_uncommon"),
        ("rare (label wording)", "known_uncommon"),
        ("postmarketing reports (frequency not quantified)", "known_uncommon"),
        ("Listed (incidence not quantified)", "known_unmeasured"),
    ],
)
def test_only_a_measured_common_rate_is_called_common(freq: str, verdict: str) -> None:
    t = classify_symptom_triage("Headache", [_evidence("Headache", freq)], "moderate")
    assert t.patient_verdict == verdict


def test_label_that_says_stop_and_get_help_needs_a_doctor() -> None:
    w = "If a skin reaction occurs, stop use and seek medical help right away."
    t = classify_symptom_triage("Rash", [_evidence("Rash", "postmarketing reports (frequency not quantified)", warning=w, urgent=True)], "mild")
    assert (t.patient_verdict, t.urgency, t.label_warning_urgent) == ("see_doctor", "prompt_medical_review", True)
    advice, reasons = overall_advice([t], [], False, "unknown", "mild")
    assert advice == "see_doctor_today" and "label of Drugx" in reasons[0]


def test_indirect_listing_is_reported_with_the_labels_own_term() -> None:
    t = classify_symptom_triage("Hyperhidrosis", [_evidence("Hyperhidrosis", "common (label wording)", label_term="Sweating")], "mild")
    # v10: a rate measured for the label's own term is never borrowed; the related term is still named.
    assert (t.patient_verdict, t.how_common, t.listed_as) == ("known_unmeasured", "not measured", "Sweating")


@pytest.mark.parametrize(
    "pt", ["Loss of consciousness", "Syncope", "Coma", "Seizure", "Anaphylactic shock", "Tongue oedema", "Haematemesis",
           "Cerebrovascular accident", "Toxic epidermal necrolysis", "Ventricular fibrillation", "Respiratory depression"],
)
def test_emergency_terms_are_emergencies_even_when_listed(pt: str) -> None:
    from app.core.clinical_triage import emergency_reason
    assert emergency_reason(pt)
    t = classify_symptom_triage(pt, [_evidence(pt, "common (label wording)")], "mild")
    assert (t.patient_verdict, t.urgency) == ("emergency", "immediate_emergency_care")


@pytest.mark.parametrize(
    "pt, serious",
    [("Presyncope", True), ("Supraventricular tachycardia", True), ("Jaundice", True), ("Tendon rupture", True),
     ("Gingival bleeding", True), ("Urticaria", True), ("Nausea", False), ("Headache", False), ("Rash", False),
     ("Dizziness", False), ("Somnolence", False), ("Herpangina", False), ("Trichotillomania", False),
     ("Stroke volume increased", False), ("Sleep paralysis", False), ("Macular oedema", False)],
)
def test_serious_term_screen(pt: str, serious: bool) -> None:
    from app.core.clinical_triage import emergency_reason, serious_reason
    assert bool(serious_reason(pt)) is serious
    if pt in ("Presyncope", "Supraventricular tachycardia"):
        assert emergency_reason(pt) is None  # needs a doctor, not an ambulance


def test_everyday_side_effects_are_never_flagged_serious_across_catalogue() -> None:
    from app.core.clinical_triage import serious_reason
    everyday = ["Nausea", "Vomiting", "Diarrhoea", "Constipation", "Headache", "Dizziness", "Fatigue", "Asthenia",
                "Somnolence", "Insomnia", "Dry mouth", "Dyspepsia", "Abdominal pain", "Rash", "Pruritus", "Myalgia",
                "Arthralgia", "Cough", "Back pain", "Oedema peripheral", "Hyperhidrosis", "Dysgeusia", "Flatulence"]
    assert [pt for pt in everyday if serious_reason(pt)] == []


@pytest.mark.parametrize(
    "text, found, urgent",
    [
        ("Allergy alert: Symptoms may include: skin reddening blisters rash If a skin reaction occurs, stop use and seek medical help right away.", True, True),
        ("Discontinue the drug at the first appearance of a skin rash.", True, True),
        ("Stop use and ask a doctor if redness or rash is present.", True, False),
        # an unrelated instruction right after the term is not about it
        ("may cause drowsiness, be careful when driving. Stop use and ask a doctor if an allergic reaction occurs", False, False),
        ("drowsiness may occur; avoid alcohol. Stop use and ask a doctor if an allergic reaction occurs", False, False),
        # who should not take it, not what to do when it happens
        ("Ask a doctor before use if you have rash or stomach problems.", False, False),
        ("Rash was reported in 2% of patients.", False, False),
    ],
)
def test_label_warning_finder(text: str, found: bool, urgent: bool) -> None:
    from app.core.knowledge_comparator import find_label_warning
    term = "somnolence" if "drowsiness" in text else "Rash"
    snippet, is_urgent = find_label_warning([text], term)
    assert bool(snippet) is found and is_urgent is urgent


def test_broader_term_rate_only_drops_qualifiers() -> None:
    from scripts.build_knowledge_db import _broader_term_rate
    rates = {("S1", "oedema"): ("very common (14.6% in label data)", 0.14, 0.14),
             ("S1", "anaemia"): ("very common (16% in label data)", 0.16, 0.16),
             ("S1", "rash"): ("common (label wording)", None, None)}
    assert _broader_term_rate(rates, "S1", "Oedema peripheral")[0].endswith("[rate given for oedema]")
    assert _broader_term_rate(rates, "S1", "Rash maculo-papular") is not None
    assert _broader_term_rate(rates, "S1", "Aplastic anaemia") is None  # a different, serious disease
    assert _broader_term_rate(rates, "S1", "Macular oedema") is None  # an eye disease, not swelling


# --- Places come from one list, so the same town is never spelt two ways ---

@pytest.mark.parametrize(
    "city, state, expected",
    [
        ("bangalore", "", ("Bengaluru", "Karnataka")),
        ("Bombay", "maharashtra", ("Mumbai", "Maharashtra")),
        ("lucknow", "UP", ("Lucknow", "Uttar Pradesh")),
        ("Guwahati", "Assam", ("Guwahati", "Assam")),
        ("Aurangabad", "Bihar", ("Aurangabad (Bihar)", "Bihar")),
        ("Aurangabad", "", ("Chhatrapati Sambhajinagar", "Maharashtra")),
        ("Other", "Kerala", ("Other", "Kerala")),
        ("Pune", "Kerala", (None, "Kerala")),  # town not in that state
        ("Atlantis", "Goa", (None, "Goa")),
        ("Bilaspur", "", (None, None)),  # two states have one: ask
    ],
)
def test_canonical_place(city: str, state: str, expected: tuple) -> None:
    from app.core.places import canonical_place
    assert canonical_place(city, state) == expected


def test_every_place_in_the_list_maps_to_itself_and_sim_cities_are_listed() -> None:
    from app.core.places import INDIA_PLACES, canonical_place
    from scripts.seed_simulation import INDIAN_CITIES
    for state, towns in INDIA_PLACES.items():
        assert len(towns) == len(set(towns)), state
        for town in towns:
            assert canonical_place(town, state) == (town, state)
    for city, state, _ in INDIAN_CITIES:
        assert canonical_place(city, state) == (city, state)


def test_report_with_unlisted_place_is_refused(isolated_dbs) -> None:
    from fastapi.testclient import TestClient
    from app.main import app
    body = {
        "medicines": [{"brand_input": "Dolo 650", "confirmed_by_user": True}],
        "symptoms": [{"meddra_pt": "Nausea"}], "age_group": "26-45", "city": "Pune", "state": "Kerala",
        "onset_timing": "within_hours", "dechallenge": "unsure", "concurrent_meds_flag": "none",
        "patient_intensity": "mild",
    }
    r = TestClient(app).post("/api/v1/intake/reports", json=body)
    assert r.status_code == 422 and "town" in r.json()["detail"]
    body["state"] = "Maharash tra"
    assert "state" in TestClient(app).post("/api/v1/intake/reports", json=body).json()["detail"]


def test_demo_data_switch_endpoints(isolated_dbs) -> None:
    from fastapi.testclient import TestClient
    from app.main import app
    from app.routers import analytics
    client = TestClient(app)
    with patch.object(analytics.settings, "enable_demo_controls", False):
        assert client.post("/api/v1/analytics/demo-data/add").status_code == 403
    with patch.object(analytics.settings, "enable_demo_controls", True):
        before = client.get("/api/v1/analytics/demo-data").json()
        r = client.post("/api/v1/analytics/demo-data/add?n=7").json()
        assert r["added"] > 0 and r["practice_reports"] == before["practice_reports"] + r["added"]
        assert r["real_reports"] == before["real_reports"]
        cleared = client.post("/api/v1/analytics/demo-data/clear").json()
        assert cleared["practice_reports"] == 0 and cleared["real_reports"] == before["real_reports"]


def test_offline_reader_finds_short_terms_once_and_places(isolated_dbs) -> None:
    from app.core.gemini_extractor import _deterministic_text_fallback
    r = _deterministic_text_fallback("I took Dolo 650 for fever and now I have a rash on my forearm. I live in Bangalore.")
    assert [s["suggested_clinical_term"] for s in r["symptoms"]] == ["Rash"]
    assert (r["city_hint"], r["state_hint"]) == ("Bengaluru", "Karnataka")
    r = _deterministic_text_fallback("Took Combiflam, now back pain")
    assert [s["suggested_clinical_term"] for s in r["symptoms"]] == ["Back pain"]  # not also "Pain"


@pytest.mark.parametrize(
    "text, expected",
    [("main Lucknow se hoon", ("Lucknow", "Uttar Pradesh")), ("main mandir gaya tha", (None, None)),
     ("puri sabzi khayi", (None, None)), ("I live in Pune", ("Pune", "Maharashtra")),
     ("Pune, Maharashtra", ("Pune", "Maharashtra")), ("from kerala", (None, "Kerala"))],
)
def test_place_in_free_text(text: str, expected: tuple) -> None:
    from app.core.places import find_place_in_text
    assert find_place_in_text(text) == expected


def test_ai_split_strength_is_rejoined_only_on_exact_match() -> None:
    """Gemini returns "Augmentin" + dose "625"; the joined name must find Augmentin 625 Duo, not 375."""
    _real_knowledge_db_or_skip()
    from app.routers.intake import _name_with_strength

    assert _name_with_strength("Augmentin", "625") == "Augmentin 625"
    assert _name_with_strength("Augmentin", "625mg") == "Augmentin 625"
    assert resolve_drug_identity("Augmentin 625").resolved_brand.startswith("Augmentin 625")
    # Strength already in the name, no dose, a combination dose or no exact product: unchanged.
    assert _name_with_strength("Dolo 650", "650") == "Dolo 650"
    assert _name_with_strength("Augmentin", None) == "Augmentin"
    assert _name_with_strength("Combiflam", "400mg + 325mg") == "Combiflam"
    assert _name_with_strength("Augmentin", "999") == "Augmentin"


# ---------------------------------------------------------------------------------------------
# v7: high-risk drug-drug interaction guard
# ---------------------------------------------------------------------------------------------

from app.core.drug_interactions import RULES as DDI_RULES, evaluate_interactions  # noqa: E402

_COMBIFLAM = ("Combiflam Tablet", [("ibuprofen", "Ibuprofen"), ("paracetamol", "Paracetamol")])
_WARF = ("Warf 5 Tablet", [("warfarin", "Warfarin")])


@pytest.fixture()
def no_rxnorm(monkeypatch):
    """The resolver never reaches the RxNorm web service in these tests."""
    from app.core import drug_resolver

    monkeypatch.setattr(drug_resolver, "_rxnorm_cached_ingredients", lambda *a, **k: None)


def _add_catalogue_rows(rows: list[tuple[str, list[dict]]]) -> None:
    kconn = sqlite3.connect(str(settings.knowledge_db_path))
    for name, salts in rows:
        comp = " + ".join(f"{s['display_name']} ({s['strength']})" for s in salts)
        kconn.execute(
            "INSERT INTO indian_drugs (csv_id, name, name_lower, name_len, manufacturer, pack_size, med_type, is_discontinued, composition_raw, salts_json, salt_count, source) VALUES ('1', ?, ?, ?, 'Test', 'strip', 'allopathy', 0, ?, ?, ?, 'indian_csv')",
            (name, name.lower(), len(name), comp, json.dumps(salts), len(salts)),
        )
    kconn.execute("INSERT INTO indian_drugs_fts(indian_drugs_fts) VALUES('rebuild');")
    kconn.commit()
    kconn.close()


def _salt(name: str, strength: str, mg: float) -> dict:
    return {"display_name": name, "canonical_inn": name.lower(), "usan_name": name.lower(), "strength": strength,
            "strength_mg": mg, "bridge_applied": False, "bridge_source": None}


def test_interaction_rule_table_is_small_curated_and_complete() -> None:
    assert 15 <= len(DDI_RULES) <= 22
    assert len({r.rule_id for r in DDI_RULES}) == len(DDI_RULES)
    for r in DDI_RULES:
        assert r.severity in ("avoid_or_urgent_doctor", "use_with_doctor_guidance")
        assert r.why and r.clinical_note and r.watch_for and r.label_a and r.label_b
        assert all(s == s.lower() for s in r.group_a | r.group_b)


def test_interaction_fires_for_fdc_brand_across_products_but_not_inside_one_tablet() -> None:
    # Combiflam (ibuprofen + paracetamol FDC) with warfarin: bleeding risk, top severity.
    hits = evaluate_interactions([_COMBIFLAM, _WARF], ["Dyspepsia", "Headache"])
    assert [(h.rule.rule_id, h.rule.severity, h.salts_a, h.salts_b) for h in hits] == [
        ("anticoagulant_nsaid", "avoid_or_urgent_doctor", ["Warfarin"], ["Ibuprofen"])
    ]
    assert hits[0].brands == ["Combiflam Tablet", "Warf 5 Tablet"]
    assert hits[0].matched_pts == ["Dyspepsia"]  # stomach pain is a bleeding warning sign here

    # Two different NSAID products (Combiflam + Voveran) -> one symmetric alert naming both salts once.
    voveran = ("Voveran 50 Tablet", [("diclofenac", "Diclofenac")])
    nn = evaluate_interactions([_COMBIFLAM, voveran])
    assert [(h.rule.rule_id, h.salts_a, h.salts_b) for h in nn] == [("nsaid_nsaid", ["Ibuprofen"], ["Diclofenac"])]

    # Salts inside ONE combination product are never paired; the same salt twice is a duplicate, not a DDI.
    assert evaluate_interactions([("Clopilet A 75", [("aspirin", "Aspirin"), ("clopidogrel", "Clopidogrel")])]) == []
    assert evaluate_interactions([_COMBIFLAM, ("Brufen 400 Tablet", [("ibuprofen", "Ibuprofen")])]) == []
    # Paracetamol + warfarin is not on the list.
    assert evaluate_interactions([("Dolo 650 Tablet", [("paracetamol", "Paracetamol")]), _WARF]) == []
    # Classic pairs from the brief.
    pairs = {
        "nitrate_pde5": [("Sorbitrate 5", [("isosorbide dinitrate", "Isosorbide Dinitrate")]), ("Penegra 50", [("sildenafil", "Sildenafil")])],
        "fluoroquinolone_diabetes": [("Glycomet 500", [("metformin", "Metformin")]), ("Ciplox 500", [("ciprofloxacin", "Ciprofloxacin")])],
        "macrolide_simvastatin": [("Claribid 500", [("clarithromycin", "Clarithromycin")]), ("Simvotin 20", [("simvastatin", "Simvastatin")])],
        "aceiarb_nsaid": [("Telma 40", [("telmisartan", "Telmisartan")]), ("Brufen 400", [("ibuprofen", "Ibuprofen")])],
        "methotrexate_trimethoprim": [("Folitrax 7.5", [("methotrexate", "Methotrexate")]), ("Septran", [("co-trimoxazole", "Co-Trimoxazole")])],
        "ssri_tramadol": [("Nexito 10", [("escitalopram oxalate", "Escitalopram Oxalate")]), ("Ultracet", [("tramadol", "Tramadol"), ("paracetamol", "Paracetamol")])],
        "serotonergic_linezolid": [("Nexito 10", [("escitalopram oxalate", "Escitalopram Oxalate")]), ("Lizolid 600", [("linezolid", "Linezolid")])],
        "ciprofloxacin_theophylline": [("Ciplox 500", [("ciprofloxacin", "Ciprofloxacin")]), ("Deriphyllin", [("etofylline", "Etofylline"), ("theophylline", "Theophylline")])],
        "cyp1a2_tizanidine": [("Ciplox 500", [("ciprofloxacin", "Ciprofloxacin")]), ("Tizan 2", [("tizanidine", "Tizanidine")])],
        "aceiarb_potassium_sparing": [("Ramistar 5", [("ramipril", "Ramipril")]), ("Aldactone 25", [("spironolactone", "Spironolactone")])],
    }
    for rule_id, products in pairs.items():
        assert rule_id in [h.rule.rule_id for h in evaluate_interactions(products)], rule_id
    # Azithromycin + atorvastatin is deliberately NOT flagged (not a CYP3A4 inhibitor).
    assert evaluate_interactions([("Azithral 500", [("azithromycin", "Azithromycin")]), ("Atorva 10", [("atorvastatin", "Atorvastatin")])]) == []


def test_interaction_raises_advice_and_previous_role_is_excluded(isolated_dbs, no_rxnorm) -> None:
    from app.routers import intake

    _add_catalogue_rows([("Warf 5 Tablet", [_salt("Warfarin", "5mg", 5.0)])])
    client = TestClient(app)

    # Precheck (My medicines / report form): fires the moment the pair is on the active list...
    pre = client.post("/api/v1/intake/check-safety-precheck", json={"medicines": ["Combiflam", "Warf 5"]}).json()
    assert [a["rule_id"] for a in pre["interaction_alerts"]] == ["anticoagulant_nsaid"]
    assert pre["interaction_alerts"][0]["severity"] == "avoid_or_urgent_doctor"
    assert pre["interaction_alerts"][0]["watch_for"] and pre["interaction_alerts"][0]["clinical_note"]
    # ...but not when one of them was stopped before ("previous").
    pre_prev = client.post(
        "/api/v1/intake/check-safety-precheck",
        json={"medicines": ["Combiflam", "Warf 5"], "medicine_roles": ["suspected", "previous"]},
    ).json()
    assert pre_prev["interaction_alerts"] == []

    def fake_pairs(salts, pts):
        return {(s.canonical_inn, p): _listed(p).model_copy(update={"canonical_salt": s.canonical_inn, "display_salt": s.display_name}) for s in salts for p in pts}

    body = {
        "medicines": [
            {"brand_input": "Combiflam", "confirmed_by_user": True, "medicine_role": "suspected"},
            {"brand_input": "Warf 5", "confirmed_by_user": True, "medicine_role": "concomitant"},
        ],
        "symptoms": [{"meddra_pt": "Dyspepsia"}],
        "age_group": "65+", "city": "Pune", "state": "Maharashtra", "onset_timing": "1_to_7_days",
        "dechallenge": "not_stopped", "concurrent_meds_flag": "other_meds", "patient_intensity": "mild",
    }
    with patch.object(intake, "_compare_all_pairs", side_effect=fake_pairs):
        r = client.post("/api/v1/intake/reports", json=body)
        assert r.status_code == 200, r.text
        out = r.json()
        assert [a["rule_id"] for a in out["interaction_alerts"]] == ["anticoagulant_nsaid"]
        assert out["interaction_alerts"][0]["matched_pts"] == ["Dyspepsia"]
        tri = out["symptom_triage"][0]
        assert tri["interaction_risk_basis"] and tri["urgency"] == "prompt_medical_review"
        assert tri["patient_verdict"] == "see_doctor"
        assert out["overall_advice"] == "see_doctor_today"
        assert any("warning sign" in reason for reason in out["overall_advice_reasons"])
        assert "Interaction alerts" in out["clinical_summary_text"]

        # The same pair with warfarin stopped before the problem began: no interaction alert.
        body["medicines"][1]["medicine_role"] = "previous"
        r_prev = client.post("/api/v1/intake/reports", json=body).json()
        assert r_prev["interaction_alerts"] == []
        assert r_prev["symptom_triage"][0]["interaction_risk_basis"] is None

    # Nothing new is stored: still zero-PII, zero-raw-text.
    with get_vigilrx_conn() as vconn, get_knowledge_conn() as kconn:
        assert audit_vigilrx_schema(vconn, kconn)["zero_raw_text_verified"] is True


def test_interaction_without_symptom_match_still_needs_a_doctor() -> None:
    hits = evaluate_interactions([("Sorbitrate 5", [("isosorbide dinitrate", "Isosorbide Dinitrate")]), ("Penegra 50", [("sildenafil", "Sildenafil")])])
    triage = classify_symptom_triage("Dyspepsia", [_listed("Dyspepsia")], "mild")
    advice, reasons = overall_advice([triage], [], False, "unknown", "mild", interaction_hits=hits)
    assert advice == "see_doctor_today" and "risky combination" in reasons[0]
    care = evaluate_interactions([("Glycomet 500", [("metformin", "Metformin")]), ("Ciplox 500", [("ciprofloxacin", "Ciprofloxacin")])])
    advice, _ = overall_advice([triage], [], False, "unknown", "mild", interaction_hits=care)
    assert advice == "see_doctor_soon"
    # Existing callers that pass no hits are unchanged.
    assert overall_advice([triage], [], False, "unknown", "mild")[0] == "monitor"


# ---------------------------------------------------------------------------------------------
# v7: medicine strip / box photo scanner
# ---------------------------------------------------------------------------------------------

_JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64


def test_scan_strip_rejects_oversize_and_non_images() -> None:
    from app.routers.intake import MAX_IMAGE_BYTES

    client = TestClient(app)
    big = client.post("/api/v1/intake/scan-strip", content=_JPEG + b"\x00" * MAX_IMAGE_BYTES, headers={"Content-Type": "image/jpeg"})
    assert big.status_code == 413 and "too large" in big.json()["detail"]
    not_img = client.post("/api/v1/intake/scan-strip", content=b"%PDF-1.4 not a photo", headers={"Content-Type": "image/jpeg"})
    assert not_img.status_code == 415
    empty = client.post("/api/v1/intake/scan-strip", content=b"", headers={"Content-Type": "image/jpeg"})
    assert empty.status_code == 415


def test_scan_strip_offline_and_unreadable_fall_back_gracefully(monkeypatch) -> None:
    from app.core import gemini_extractor as g

    client = TestClient(app)
    # No Gemini key (conftest): plain-English fallback, never an error, nothing sent anywhere.
    r = client.post("/api/v1/intake/scan-strip", content=_JPEG, headers={"Content-Type": "image/jpeg"})
    assert r.status_code == 200
    out = r.json()
    assert out["status"] == "ai_unavailable" and out["items"] == [] and out["third_party_ai_used"] is False
    assert "type the name" in out["message"]

    monkeypatch.setattr(g, "ai_available", lambda: True)
    monkeypatch.setattr(g, "_call_gemini", lambda *a, **k: ({"is_medicine_pack": False, "medicines": []}, "m"))
    out = client.post("/api/v1/intake/scan-strip", content=_JPEG, headers={"Content-Type": "image/jpeg"}).json()
    assert out["status"] == "unreadable" and out["items"] == [] and "could not read" in out["message"]

    monkeypatch.setattr(g, "_call_gemini", lambda *a, **k: (None, None))  # quota / network failure
    out = client.post("/api/v1/intake/scan-strip", content=_JPEG, headers={"Content-Type": "image/jpeg"}).json()
    assert out["status"] == "ai_failed" and out["items"] == []


def test_scan_strip_routes_vision_output_through_catalogue_with_mandatory_confirmation(isolated_dbs, no_rxnorm, monkeypatch) -> None:
    from app.core import gemini_extractor as g
    from app.routers import intake

    seen: dict = {}

    def fake_vision(contents, system, schema):
        seen["parts"] = contents
        seen["system"] = system
        return (
            {
                "is_medicine_pack": True,
                "medicines": [
                    # Brand + printed composition -> catalogue product.
                    {"brand_name": "Combiflam", "composition": "Each tablet contains: Ibuprofen IP 400 mg + Paracetamol IP 325 mg"},
                    # Misread brand that matches nothing: the printed composition decides.
                    {"brand_name": "Dolq", "composition": "Paracetamol IP 650 mg", "strength": "650 mg"},
                    # Same product read twice -> listed once.
                    {"brand_name": "Combiflam"},
                ],
            },
            "gemini-test",
        )

    monkeypatch.setattr(g, "ai_available", lambda: True)
    monkeypatch.setattr(intake, "ai_available", lambda: True)
    monkeypatch.setattr(g, "_call_gemini", fake_vision)

    with get_vigilrx_conn() as vconn:
        before = vconn.execute("SELECT COUNT(*) FROM adr_reports").fetchone()[0]

    r = TestClient(app).post("/api/v1/intake/scan-strip", content=_JPEG, headers={"Content-Type": "image/jpeg"})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["status"] == "ok" and out["third_party_ai_used"] is True
    assert "not saved" in out["ai_disclosure"]
    assert "batch" in seen["system"].lower()  # the prompt tells the model to skip batch/expiry/personal details
    assert any(getattr(p, "inline_data", None) is not None for p in seen["parts"])  # the image itself was passed

    items = out["items"]
    assert len(items) == 2
    assert all(i["identity"]["needs_confirmation"] is True for i in items)  # never added without a tap
    assert items[0]["identity"]["resolved_brand"] == "Combiflam Tablet"
    assert {s["canonical_inn"] for s in items[0]["identity"]["salts"]} == {"ibuprofen", "paracetamol"}
    assert items[0]["printed_composition"].startswith("Each tablet contains")
    assert {s["canonical_inn"] for s in items[1]["identity"]["salts"]} == {"paracetamol"}

    # Transient: no report, no image, no extracted text was stored; the privacy audit stays green.
    with get_vigilrx_conn() as vconn, get_knowledge_conn() as kconn:
        assert vconn.execute("SELECT COUNT(*) FROM adr_reports").fetchone()[0] == before
        audit = audit_vigilrx_schema(vconn, kconn)
        assert audit["zero_raw_text_verified"] is True
        assert kconn.execute("SELECT COUNT(*) FROM api_cache WHERE payload_json LIKE '%Combiflam%'").fetchone()[0] == 0


def test_printed_composition_parser() -> None:
    from app.routers.intake import split_printed_composition

    assert split_printed_composition("Each film coated tablet contains: Ibuprofen IP 400 mg + Paracetamol IP 325 mg") == ["Ibuprofen", "Paracetamol"]
    assert split_printed_composition("Pantoprazole Sodium IP eq. to Pantoprazole 40 mg, Domperidone IP 30 mg (as SR)") == ["Pantoprazole Sodium", "Domperidone"]
    assert split_printed_composition("Telmisartan USP 40mg and Hydrochlorothiazide BP 12.5mg") == ["Telmisartan", "Hydrochlorothiazide"]
    assert split_printed_composition("Colour: Titanium Dioxide IP") == []
    assert split_printed_composition(None) == []


# ---------------------------------------------------------------------------------------------
# v7: weekly reporting trend on Safety trends
# ---------------------------------------------------------------------------------------------


def _insert_week_reports(week: str, n: int, prefix: str, serious: bool = False, state: tuple[str, str] = ("Pune", "Maharashtra")) -> None:
    with get_vigilrx_conn() as vconn:
        for k in range(n):
            rid = f"{prefix}-{k}"
            vconn.execute(
                "INSERT INTO adr_reports (report_id, coarse_date, age_group, city, state, onset_timing, dechallenge, concurrent_meds_flag, patient_intensity, highest_urgency, is_simulated, intake_mode, batch_tag) VALUES (?, ?, '46-64', ?, ?, '1_to_7_days', 'not_stopped', 'none', 'mild', 'routine_monitoring', 1, 'simulated', 'fixture_weeks')",
                (rid, week, state[0], state[1]),
            )
            vconn.execute(
                "INSERT INTO report_salts (report_id, canonical_salt, display_salt, strength_text, medicine_role) VALUES (?, 'paracetamol', 'Paracetamol', '650mg', 'suspected')",
                (rid,),
            )
            vconn.execute(
                "INSERT INTO report_reactions (report_id, meddra_pt, expectedness, seriousness, patient_intensity, urgency) VALUES (?, 'Nausea', 'listed_on_checked_labels', ?, 'mild', 'routine_monitoring')",
                (rid, "serious_medical_event" if serious else "non_serious"),
            )
        vconn.commit()


def test_weekly_trends_fill_gaps_suppress_small_weeks_and_follow_filters(isolated_dbs) -> None:
    base = build_observatory_snapshot(cohort_filter="all")
    assert [(w["week"], w["report_count"], w["serious_count"]) for w in base.weekly_trends] == [("2026-W49", 30, 6)]

    _insert_week_reports("2026-W45", 6, "WK45")
    _insert_week_reports("2026-W47", 3, "WK47")  # small week: must be suppressed
    snap = build_observatory_snapshot(cohort_filter="all")
    rows = {w["week"]: w for w in snap.weekly_trends}
    assert list(rows) == ["2026-W45", "2026-W46", "2026-W47", "2026-W48", "2026-W49"]  # continuous, oldest first
    assert rows["2026-W45"]["report_count"] == 6 and rows["2026-W45"]["week_start"] == "2026-11-02"
    assert rows["2026-W46"] == {"week": "2026-W46", "week_start": "2026-11-09", "suppressed": False, "report_count": 0, "serious_count": 0}
    assert rows["2026-W47"]["suppressed"] is True and rows["2026-W47"]["report_count"] is None
    assert rows["2026-W47"]["serious_count"] is None
    assert snap.suppressed_cells_count >= base.suppressed_cells_count + 1

    # Filters apply exactly as for the other charts.
    assam = build_observatory_snapshot(cohort_filter="all", state_filter="Assam")
    assert [(w["week"], w["report_count"], w["serious_count"]) for w in assam.weekly_trends] == [("2026-W49", 6, 6)]
    metformin = build_observatory_snapshot(cohort_filter="all", drug_filter="metformin")
    assert [w["report_count"] for w in metformin.weekly_trends] == [6]
    live_only = build_observatory_snapshot(cohort_filter="live")
    assert live_only.weekly_trends == []
    young = build_observatory_snapshot(cohort_filter="all", age_filter="46-64")
    assert [w["week"] for w in young.weekly_trends] == ["2026-W45", "2026-W46", "2026-W47"]
    # role_scope: the concomitant zinc salt only counts when every medicine is counted.
    zinc_suspected = build_observatory_snapshot(cohort_filter="all", drug_filter="zinc sulfate")
    zinc_all = build_observatory_snapshot(cohort_filter="all", drug_filter="zinc sulfate", role_scope="all")
    assert zinc_suspected.weekly_trends == [] or all(w["report_count"] in (0, None) for w in zinc_suspected.weekly_trends)
    assert any(w["suppressed"] for w in zinc_all.weekly_trends)  # 4 reports -> suppressed, never shown as 4


def test_weekly_trends_show_outbreak_spike_in_latest_week(isolated_dbs) -> None:
    client = TestClient(app)
    with patch("app.routers.analytics.settings.enable_demo_controls", True):
        assert client.post("/api/v1/analytics/simulate-burst").status_code == 200
    data = client.get("/api/v1/analytics/observatory?cohort=all&drug=cefixime").json()
    weekly = data["weekly_trends"]
    assert weekly[-1]["week"] == coarse_utc_date()  # the burst lands in the current week, the latest one
    assert weekly[-1]["report_count"] == 15 and weekly[-1]["serious_count"] == 15
    assert len(weekly) <= 12


def test_weekly_trend_window_is_capped_and_ignores_bad_labels() -> None:
    from app.core.signal_engine import build_weekly_trends

    counts = {f"2026-W{w:02d}": {"total": 5, "serious": 1} for w in range(1, 30)}
    counts["not-a-week"] = {"total": 99, "serious": 0}
    rows, suppressed = build_weekly_trends(counts)
    assert len(rows) == 12 and rows[0]["week"] == "2026-W18" and rows[-1]["week"] == "2026-W29"
    assert suppressed == 0
    # Across a year boundary (2026 has 53 ISO weeks).
    rows, _ = build_weekly_trends({"2026-W53": {"total": 7, "serious": 0}, "2027-W02": {"total": 9, "serious": 2}})
    assert [r["week"] for r in rows] == ["2026-W53", "2027-W01", "2027-W02"]
    assert build_weekly_trends({}) == ([], 0)


# ---------------------------------------------------------------------------
# v9: Safety trends totals follow the medicine filter; filter lists follow the cohort; Hindi rule texts
# ---------------------------------------------------------------------------


def test_reports_total_follows_medicine_filter_but_2x2_keeps_whole_cohort(isolated_dbs) -> None:
    everything = build_observatory_snapshot(cohort_filter="all")
    metformin = build_observatory_snapshot(cohort_filter="all", drug_filter="metformin")
    assert everything.total_reports == 30
    assert metformin.total_reports == 6  # was 30: the tile never moved when a medicine was picked
    assert metformin.simulated_reports + metformin.live_reports == metformin.total_reports
    assert build_observatory_snapshot(cohort_filter="all", drug_filter="METFORMIN").total_reports == 6
    # The 2x2 denominator stays the whole selected cohort, so PRR/ROR do not change with the filter.
    for s in metformin.signals:
        assert s.contingency.n_total == everything.total_reports
        same = next(x for x in everything.signals if x.signal_id == s.signal_id)
        assert (s.prr, s.ror, s.ic_025) == (same.prr, same.ror, same.ic_025)
    # A medicine with no reports in this cohort gives zero, not the cohort size.
    nothing = build_observatory_snapshot(cohort_filter="all", drug_filter="ranitidine")
    assert nothing.total_reports == 0 and nothing.signals == [] and nothing.weekly_trends == []
    # Age/state and medicine combine.
    both = build_observatory_snapshot(cohort_filter="all", drug_filter="metformin", state_filter="Assam")
    assert both.total_reports <= min(metformin.total_reports, 6)
    # Medicine roles: the concomitant zinc only counts when every medicine is counted.
    assert build_observatory_snapshot(cohort_filter="all", drug_filter="zinc sulfate").total_reports == 0
    assert build_observatory_snapshot(cohort_filter="all", drug_filter="zinc sulfate", role_scope="all").total_reports == 4


def test_filter_options_follow_cohort_and_roles(isolated_dbs) -> None:
    client = TestClient(app)
    with get_vigilrx_conn() as vconn:  # one real report with a medicine the practice data does not have
        vconn.execute(
            "INSERT INTO adr_reports (report_id, coarse_date, age_group, city, state, onset_timing, dechallenge, concurrent_meds_flag, patient_intensity, highest_urgency, is_simulated, intake_mode, batch_tag) VALUES ('LIVE-RAN', '2026-W49', '26-45', 'Pune', 'Maharashtra', 'within_hours', 'not_stopped', 'none', 'mild', 'routine_monitoring', 0, 'typed', NULL)"
        )
        vconn.execute(
            "INSERT INTO report_salts (report_id, canonical_salt, display_salt, strength_text, medicine_role) VALUES ('LIVE-RAN', 'ranitidine', 'Ranitidine', '150mg', 'suspected')"
        )
        vconn.commit()
    practice = client.get("/api/v1/analytics/filters?cohort=simulated").json()
    real = client.get("/api/v1/analytics/filters?cohort=live").json()
    assert "ranitidine" not in practice["drugs"] and "metformin" in practice["drugs"]
    assert real["drugs"] == ["ranitidine"]
    assert real["states"] == []  # 1 real report: below the 5-report rule for listing a state
    assert practice["drugs"] == sorted(practice["drugs"])
    assert "zinc sulfate" not in practice["drugs"]
    assert "zinc sulfate" in client.get("/api/v1/analytics/filters?cohort=simulated&role_scope=all").json()["drugs"]
    # Every listed medicine matches at least one report in that cohort.
    for d in practice["drugs"]:
        assert build_observatory_snapshot(cohort_filter="simulated", drug_filter=d).total_reports > 0


def test_every_rule_text_has_hindi() -> None:
    from app.core import drug_interactions, risk_conditions
    from app.core.hindi_text import (
        CONDITION_LABELS_HI,
        CONDITION_WHY_HI,
        INTERACTION_NOTE_HI,
        INTERACTION_WHY_HI,
        SIGNS_HI,
    )

    assert set(CONDITION_LABELS_HI) == set(risk_conditions.CONDITION_CODES)
    for rule in risk_conditions.RULES:
        assert CONDITION_WHY_HI.get(rule.rule_id), rule.rule_id
        assert all(sign in SIGNS_HI for sign in rule.go_now_if), rule.rule_id
    for rule in drug_interactions.RULES:
        assert INTERACTION_WHY_HI.get(rule.rule_id) and INTERACTION_NOTE_HI.get(rule.rule_id), rule.rule_id
        assert all(sign in SIGNS_HI for sign in rule.watch_for), rule.rule_id
    devanagari = lambda t: any("\u0900" <= ch <= "\u097f" for ch in t)  # noqa: E731
    for text in [*CONDITION_WHY_HI.values(), *INTERACTION_WHY_HI.values(), *INTERACTION_NOTE_HI.values(), *SIGNS_HI.values()]:
        assert devanagari(text), text


def test_alerts_carry_hindi_texts() -> None:
    from app.core.drug_interactions import evaluate_interactions
    from app.core.risk_conditions import evaluate_condition_risks
    from app.routers.intake import _condition_alerts, _interaction_alerts

    ddi = _interaction_alerts(
        evaluate_interactions([("Warf 5", [("warfarin", "Warfarin")]), ("Brufen", [("ibuprofen", "Ibuprofen")])])
    )
    assert ddi and ddi[0].why_hi and ddi[0].clinical_note_hi
    assert len(ddi[0].watch_for_hi) == len(ddi[0].watch_for)
    cond = _condition_alerts(evaluate_condition_risks([("ibuprofen", "Ibuprofen")], ["stomach_ulcer"], ["Dyspepsia"]))
    assert cond[0].condition_label_hi == "पेट का अल्सर या पेट से खून आना"
    assert cond[0].why_hi and len(cond[0].go_now_if_hi) == len(cond[0].go_now_if)


# --- v10: "limp in my leg" on Paracetamol must not come back as a common, harmless side effect ---------

def test_limb_weakness_and_limp_never_map_to_whole_body_weakness(isolated_dbs) -> None:
    from app.core.symptom_normalizer import limb_guard, normalize_symptom_phrase

    assert normalize_symptom_phrase("limp on my leg").meddra_pt == "Gait disturbance"
    assert normalize_symptom_phrase("I feel limp in my leg").meddra_pt == "Gait disturbance"
    assert normalize_symptom_phrase("limping").meddra_pt == "Gait disturbance"
    assert normalize_symptom_phrase("leg weakness").meddra_pt == "Muscular weakness"
    assert normalize_symptom_phrase("pair mein kamzori").meddra_pt == "Muscular weakness"
    # The AI suggesting Asthenia for a limb is overruled by the limb rule.
    cand = normalize_symptom_phrase("weakness in my left leg", "Asthenia")
    assert (cand.meddra_pt, cand.match_method) == ("Muscular weakness", "limb_weakness_rule")
    assert limb_guard("my arm feels tired", "Fatigue") == "Muscular weakness"
    # Whole-body weakness and tiredness keep their own terms.
    assert normalize_symptom_phrase("weakness").meddra_pt == "Asthenia"
    assert normalize_symptom_phrase("kamzori").meddra_pt == "Asthenia"
    assert normalize_symptom_phrase("tiredness").meddra_pt == "Fatigue"


def test_one_sided_or_sudden_limb_weakness_is_an_emergency() -> None:
    positives = [
        "weakness on one side of my body",
        "right side of my face is numb",
        "suddenly my left leg went weak",
        "my leg suddenly went numb",
        "my face is drooping",
        "slurred speech since morning",
        "mera ek taraf ka haath kamzor ho gaya",
    ]
    negatives = ["I feel limp in my leg", "I feel weak and tired", "no weakness on one side", "suddenly my leg was hurting"]
    for t in positives:
        assert detect_emergency_in_text(t)[0], t
    for t in negatives:
        assert not detect_emergency_in_text(t)[0], t
    assert detect_emergency_in_pts(["Monoparesis"])[0]


def test_limp_and_limb_weakness_need_a_doctor() -> None:
    for pt in ("Gait disturbance", "Muscular weakness"):
        tri = classify_symptom_triage(pt, [_listed(pt, "Listed (incidence not quantified)")], "mild")
        assert tri.patient_verdict == "see_doctor" and tri.urgency == "prompt_medical_review", pt


def test_related_term_listing_never_borrows_the_other_terms_rate() -> None:
    # SIDER files Paracetamol's label "Fatigue" (~1.6%) under Asthenia: weakness must not become "common".
    bridged = DrugSymptomComparison(
        canonical_salt="paracetamol", display_salt="Paracetamol", usan_name="acetaminophen", meddra_pt="Asthenia",
        drug_in_sider=True, sider_matched=True, sider_frequency="common (~1.6% in label data)", sider_label_term="Fatigue",
        openfda_label_status="not_found_by_matcher", openfda_faers_count=0, provenance=[],
    )
    tri = classify_symptom_triage("Asthenia", [bridged], "mild")
    assert tri.patient_verdict == "known_unmeasured" and tri.how_common == "not measured" and tri.listed_as == "Fatigue"
    direct = bridged.model_copy(update={"meddra_pt": "Fatigue", "sider_label_term": None})
    tri = classify_symptom_triage("Fatigue", [direct], "mild")
    assert tri.patient_verdict == "known" and tri.how_common == "common"


def test_symptom_search_handles_lay_us_spelling_and_synonyms(isolated_dbs) -> None:
    from app.core.symptom_normalizer import normalize_symptom_phrase, search_meddra_terms

    assert search_meddra_terms("runny nose", limit=3)[0] == "Rhinorrhoea"
    assert search_meddra_terms("rhinorrhea", limit=3)[0] == "Rhinorrhoea"
    assert normalize_symptom_phrase("runny nose").meddra_pt == "Rhinorrhoea"
    assert normalize_symptom_phrase("rhinorrhea").meddra_pt == "Rhinorrhoea"
    assert normalize_symptom_phrase("stuffy nose").meddra_pt == "Nasal congestion"
    assert normalize_symptom_phrase("upset stomach").meddra_pt == "Dyspepsia"
    assert normalize_symptom_phrase("blurry eyesight").meddra_pt == "Vision blurred"
    assert normalize_symptom_phrase("ringing in ear").meddra_pt == "Tinnitus"
    assert normalize_symptom_phrase("sore throat").meddra_pt == "Oropharyngeal pain"
    assert normalize_symptom_phrase("fever").meddra_pt == "Body temperature increased"


def test_offline_fallback_handles_hinglish_multi_symptom_and_devanagari(isolated_dbs) -> None:
    from app.core.gemini_extractor import _deterministic_text_fallback

    r1 = _deterministic_text_fallback("dard aur ulti")
    assert {s["suggested_clinical_term"] for s in r1["symptoms"]} == {"Pain", "Vomiting"}

    r2 = _deterministic_text_fallback("sir dard aur ulti")
    assert {s["suggested_clinical_term"] for s in r2["symptoms"]} == {"Headache", "Vomiting"}

    r3 = _deterministic_text_fallback("सिर दर्द और उल्टी")
    assert {s["suggested_clinical_term"] for s in r3["symptoms"]} == {"Headache", "Vomiting"}

    r4 = _deterministic_text_fallback("नाक बह रही है")
    assert [s["suggested_clinical_term"] for s in r4["symptoms"]] == ["Rhinorrhoea"]


def test_brand_resolver_guards_against_wrong_class_and_resolves_otc(isolated_dbs, no_rxnorm) -> None:
    from app.core.drug_resolver import search_indian_drugs

    _add_catalogue_rows([("SH Azi 500 Tablet", [_salt("Azithromycin", "500mg", 500.0)])])
    hits = search_indian_drugs("Shelcal 500", limit=5)
    assert hits and hits[0].name == "Shelcal 500 Tablet"

    shelcal = resolve_drug_identity("Shelcal 500", allow_rxnorm=False)
    assert {s.canonical_inn for s in shelcal.salts} == {"calcium carbonate", "colecalciferol"}
    assert "azithromycin" not in {s.canonical_inn for s in shelcal.salts}

    unknown = resolve_drug_identity("Zyxqcal 500", allow_rxnorm=False)
    assert unknown.identity_confidence == "unresolved"
    assert unknown.salts == []


def test_rate_limit_ignores_untrusted_x_forwarded_for(monkeypatch) -> None:
    from types import SimpleNamespace
    from app.routers import intake

    monkeypatch.setattr(intake.settings, "trust_proxy_headers", False)
    monkeypatch.delenv("RENDER", raising=False)
    req_a = SimpleNamespace(headers={"x-forwarded-for": "1.1.1.1"}, client=SimpleNamespace(host="10.0.0.5"))
    req_b = SimpleNamespace(headers={"x-forwarded-for": "2.2.2.2"}, client=SimpleNamespace(host="10.0.0.5"))
    assert intake._client_ip(req_a) == "10.0.0.5"
    assert intake._client_ip(req_b) == "10.0.0.5"

    monkeypatch.setattr(intake.settings, "trust_proxy_headers", True)
    req_proxied = SimpleNamespace(
        headers={"x-forwarded-for": "9.9.9.9, 203.0.113.42"}, client=SimpleNamespace(host="127.0.0.1")
    )
    assert intake._client_ip(req_proxied) == "203.0.113.42"


def test_disproportionality_reference_values_and_stability() -> None:
    import math
    from app.core.signal_engine import (
        _benjamini_hochberg,
        classify_evidence_stability,
        compute_disproportionality,
    )

    # Independent hand-checked 2x2 table: a=50, b=450, c=50, d=9450 (N=10000)
    # p_drug = 50/500 = 0.10, p_other = 50/9500 = 0.0052631579 => PRR = 19.0
    # ROR = (50*9450)/(450*50) = 21.0; expected = (500*100)/10000 = 5.0
    m = compute_disproportionality(50, 450, 50, 9450)
    assert m["prr"] == 19.0
    assert m["ror"] == 21.0
    assert m["expected_count"] == 5.0
    se_prr = math.sqrt(1 / 50 - 1 / 500 + 1 / 50 - 1 / 9500)
    assert abs(m["prr_ci_lower"] - round(math.exp(math.log(19.0) - 1.96 * se_prr), 2)) <= 0.02
    assert abs(m["prr_ci_upper"] - round(math.exp(math.log(19.0) + 1.96 * se_prr), 2)) <= 0.02
    expected_ic = math.log2(50.5 / 5.5)
    expected_ic025 = expected_ic - 3.3 * (50.5 ** -0.5) - 2.0 * (50.5 ** -1.5)
    assert abs(m["ic"] - round(expected_ic, 2)) <= 0.01
    assert abs(m["ic_025"] - round(expected_ic025, 2)) <= 0.01
    assert 0.0 <= m["pair_p_value"] < 1e-10

    # Stability classification: small wide CI -> limited; large tight CI -> stable
    stab_small, lw_small = classify_evidence_stability(5, 2.1, 74.8)
    assert stab_small == "limited"
    assert lw_small > 3.0

    stab_large, lw_large = classify_evidence_stability(120, 3.0, 4.8)
    assert stab_large == "stable"
    assert lw_large < 0.6

    # BH-FDR reference check
    q = _benjamini_hochberg([0.001, 0.02, 0.5])
    assert [round(x, 4) for x in q] == [0.003, 0.03, 0.5]


def test_observatory_pair_fdr_stability_and_heatmap(isolated_dbs) -> None:
    from app.core.signal_engine import build_observatory_snapshot
    from app.db import get_vigilrx_conn

    with get_vigilrx_conn() as conn:
        # Insert 30 reports: 10 DrugA+Rash (signal), 2 DrugA+Fever (suppressed), 18 DrugB+Headache
        for i in range(10):
            rid = f"r-a-rash-{i}"
            conn.execute(
                """INSERT INTO adr_reports (report_id, coarse_date, age_group, city, state,
                   onset_timing, dechallenge, concurrent_meds_flag, patient_intensity, highest_urgency, intake_mode, is_simulated)
                   VALUES (?, '2026-W48', '26-45', 'Mumbai', 'Maharashtra', 'within_hours',
                   'improved_after_stopping', 'none', 'mild', 'routine_monitoring', 'manual', 1)""",
                (rid,),
            )
            conn.execute(
                "INSERT INTO report_salts (report_id, canonical_salt, display_salt, medicine_role) VALUES (?, 'druga', 'DrugA', 'suspected')",
                (rid,),
            )
            conn.execute(
                "INSERT INTO report_reactions (report_id, meddra_pt, expectedness, seriousness, patient_intensity, urgency) VALUES (?, 'Rash', 'not_found_in_checked_sources', 'non_serious', 'mild', 'routine_monitoring')",
                (rid,),
            )
        for i in range(2):
            rid = f"r-a-fev-{i}"
            conn.execute(
                """INSERT INTO adr_reports (report_id, coarse_date, age_group, city, state,
                   onset_timing, dechallenge, concurrent_meds_flag, patient_intensity, highest_urgency, intake_mode, is_simulated)
                   VALUES (?, '2026-W48', '26-45', 'Mumbai', 'Maharashtra', 'unsure',
                   'unsure', 'none', 'mild', 'routine_monitoring', 'manual', 1)""",
                (rid,),
            )
            conn.execute(
                "INSERT INTO report_salts (report_id, canonical_salt, display_salt, medicine_role) VALUES (?, 'druga', 'DrugA', 'suspected')",
                (rid,),
            )
            conn.execute(
                "INSERT INTO report_reactions (report_id, meddra_pt, expectedness, seriousness, patient_intensity, urgency) VALUES (?, 'Headache', 'listed_on_checked_labels', 'undetermined', 'mild', 'routine_monitoring')",
                (rid,),
            )
        for i in range(18):
            rid = f"r-b-head-{i}"
            conn.execute(
                """INSERT INTO adr_reports (report_id, coarse_date, age_group, city, state,
                   onset_timing, dechallenge, concurrent_meds_flag, patient_intensity, highest_urgency, intake_mode, is_simulated)
                   VALUES (?, '2026-W48', '26-45', 'Delhi', 'Delhi', '1_to_7_days',
                   'improved_after_stopping', 'none', 'mild', 'routine_monitoring', 'manual', 1)""",
                (rid,),
            )
            conn.execute(
                "INSERT INTO report_salts (report_id, canonical_salt, display_salt, medicine_role) VALUES (?, 'drugb', 'DrugB', 'suspected')",
                (rid,),
            )
            conn.execute(
                "INSERT INTO report_reactions (report_id, meddra_pt, expectedness, seriousness, patient_intensity, urgency) VALUES (?, 'Headache', 'listed_on_checked_labels', 'non_serious', 'mild', 'routine_monitoring')",
                (rid,),
            )
        conn.commit()

    snap = build_observatory_snapshot(cohort_filter="simulated")
    by_id = {s.signal_id: s for s in snap.signals}
    assert "druga::Rash" in by_id
    sig = by_id["druga::Rash"]
    assert sig.fdr_q_value is not None and sig.fdr_q_value < 0.001
    assert sig.pairs_tested >= 2
    assert sig.onset_known_pct == 100.0
    assert sig.dechallenge_known_pct == 100.0
    assert sig.non_serious_count == 10 and sig.serious_count == 0
    assert snap.heatmap is not None
    cell_map = {(c.canonical_salt, c.meddra_pt): c for c in snap.heatmap.cells}
    assert cell_map[("druga", "Rash")].status == "signal"
    assert cell_map[("druga", "Headache")].status == "suppressed"
    assert cell_map[("drugb", "Rash")].status == "zero"
    assert len(snap.highlights) >= 2
    assert any(h["kind"] == "weekly" for h in snap.highlights)
    assert any(h["kind"] == "signal" for h in snap.highlights)


def test_report_submission_persists_sex_and_aggregates_sex_trends(isolated_dbs, no_rxnorm) -> None:
    from fastapi.testclient import TestClient
    from app.core.signal_engine import build_observatory_snapshot
    from app.main import app

    _add_catalogue_rows([("Dolo 650 Tablet", [_salt("Paracetamol", "650mg", 650.0)])])
    client = TestClient(app)

    for idx in range(6):
        res = client.post(
            "/api/v1/intake/reports",
            json={
                "medicines": [{"brand_input": "Dolo 650", "confirmed_resolved_brand": "Dolo 650 Tablet", "confirmed_by_user": True}],
                "symptoms": [{"meddra_pt": "Headache"}],
                "age_group": "26-45",
                "sex": "female",
                "city": "Mumbai",
                "state": "Maharashtra",
                "onset_timing": "within_hours",
                "dechallenge": "not_stopped",
                "concurrent_meds_flag": "none",
                "patient_intensity": "mild",
                "serious_outcome_status": "no",
            },
        )
        assert res.status_code == 200
        if idx == 0:
            assert "Sex: Female" in res.json()["clinical_summary_text"]

    # 2 male reports (< 5 -> suppressed in sex_trends)
    for _ in range(2):
        res = client.post(
            "/api/v1/intake/reports",
            json={
                "medicines": [{"brand_input": "Dolo 650", "confirmed_resolved_brand": "Dolo 650 Tablet", "confirmed_by_user": True}],
                "symptoms": [{"meddra_pt": "Headache"}],
                "age_group": "26-45",
                "sex": "male",
                "city": "Mumbai",
                "state": "Maharashtra",
                "onset_timing": "within_hours",
                "dechallenge": "not_stopped",
                "concurrent_meds_flag": "none",
                "patient_intensity": "mild",
                "serious_outcome_status": "no",
            },
        )
        assert res.status_code == 200

    snap = build_observatory_snapshot(cohort_filter="live")
    by_sex = {row["sex"]: row for row in snap.sex_trends}
    assert by_sex["female"]["suppressed"] is False
    assert by_sex["female"]["report_count"] == 6
    assert by_sex["male"]["suppressed"] is True
    assert by_sex["male"]["report_count"] is None


def test_validation_eval_50_endpoints(isolated_dbs) -> None:
    from fastapi.testclient import TestClient
    from app.main import app

    client = TestClient(app)
    ov = client.get("/api/v1/validation/overview")
    assert ov.status_code == 200
    body = ov.json()
    assert "eval_50" in body
    assert body["eval_50"] is not None
    assert body["eval_50"]["offline"]["total_scenarios"] == 50

    sc = client.get("/api/v1/validation/eval-50/scenarios")
    assert sc.status_code == 200
    assert len(sc.json()) == 50

    res = client.get("/api/v1/validation/eval-50/results")
    assert res.status_code == 200
    assert res.json()["offline"]["total_scenarios"] == 50
