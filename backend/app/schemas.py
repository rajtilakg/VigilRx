from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


class SaltComponent(BaseModel):
    display_name: str
    canonical_inn: str
    usan_name: str
    strength: Optional[str] = None
    strength_mg: Optional[float] = None
    bridge_applied: bool = False
    bridge_source: Optional[str] = None


class DrugIdentityResult(BaseModel):
    query: str
    resolved_brand: str
    manufacturer: Optional[str] = None
    pack_size: Optional[str] = None
    is_discontinued: bool = False
    identity_confidence: Literal[
        "exact_catalogue",
        "prefix_catalogue",
        "legacy_supplement",
        "fuzzy_confirm_required",
        "rxnorm_match",
        "unresolved",
    ]
    confidence_score: float = Field(ge=0.0, le=1.0)
    needs_confirmation: bool = False
    resolution_source: str
    salts: list[SaltComponent] = Field(default_factory=list)


class DrugSearchCandidate(BaseModel):
    id: int
    name: str
    manufacturer: Optional[str] = None
    pack_size: Optional[str] = None
    is_discontinued: bool = False
    source: str
    salts: list[SaltComponent] = Field(default_factory=list)


class DuplicateIngredientAlert(BaseModel):
    canonical_salt: str
    display_name: str
    brands: list[str]
    combined_single_intake_mg: Optional[float] = None
    message: str


class ProvenanceItem(BaseModel):
    source: str
    evidence_type: str
    status: str
    detail: str
    retrieved_at: Optional[str] = None
    is_cached: bool = False


class DrugSymptomComparison(BaseModel):
    canonical_salt: str
    display_salt: str
    meddra_pt: str
    drug_in_sider: bool
    sider_matched: bool
    sider_frequency: Optional[str] = None
    # The label's own term when SIDER files it under this one ("Syncope" for Loss of consciousness).
    sider_label_term: Optional[str] = None
    openfda_label_status: Literal["matched", "not_found_by_matcher", "unavailable", "non_us_drug"]
    openfda_label_snippet: Optional[str] = None
    # The label says to stop the medicine / get medical help if this happens.
    openfda_label_warning: Optional[str] = None
    openfda_label_warning_urgent: bool = False
    openfda_faers_count: Optional[int] = None
    faers_retrieved_at: Optional[str] = None
    provenance: list[ProvenanceItem] = Field(default_factory=list)


class SymptomCandidate(BaseModel):
    raw_phrase: str
    meddra_pt: str
    confidence: float
    match_method: str
    alternatives: list[str] = Field(default_factory=list)


class ExtractedMedicineInput(BaseModel):
    brand_or_name: str
    dose_text: Optional[str] = None
    # Suggestions from the AI reader; the person can change them.
    role: Optional[Literal["suspected", "concomitant", "previous"]] = None
    taken_for: Optional[str] = None


class UnmatchedSymptom(BaseModel):
    """A problem the person described that could not be matched to a standard term."""
    raw_phrase: str
    suggestions: list[str] = Field(default_factory=list)


class FollowUpPrompt(BaseModel):
    field_key: str
    question: str
    options: list[str]


ConditionCode = Literal["stomach_ulcer", "kidney_disease", "liver_disease", "asthma", "heart_disease", "pregnancy"]


class ConditionRiskAlert(BaseModel):
    """A medicine being taken is risky for an illness the person has had (e.g. ibuprofen + ulcer)."""
    rule_id: str
    condition: ConditionCode
    condition_label: str
    salts: list[str]
    medicine_group: str
    why: str
    matched_pts: list[str] = Field(default_factory=list)
    go_now_if: list[str] = Field(default_factory=list)
    # Hindi versions of the fixed texts (medicine names stay as printed).
    condition_label_hi: Optional[str] = None
    why_hi: Optional[str] = None
    go_now_if_hi: list[str] = Field(default_factory=list)


class DrugInteractionAlert(BaseModel):
    """Two medicines being taken together are a known high-risk pair (curated rule table)."""
    rule_id: str
    severity: Literal["avoid_or_urgent_doctor", "use_with_doctor_guidance"]
    salts_a: list[str]
    salts_b: list[str]
    group_a: str
    group_b: str
    brands: list[str]
    why: str
    clinical_note: str
    watch_for: list[str] = Field(default_factory=list)
    matched_pts: list[str] = Field(default_factory=list)
    why_hi: Optional[str] = None
    clinical_note_hi: Optional[str] = None
    watch_for_hi: list[str] = Field(default_factory=list)


class ExtractionResponse(BaseModel):
    mode_used: str
    third_party_ai_used: bool
    ai_disclosure: str
    medicines: list[ExtractedMedicineInput] = Field(default_factory=list)
    resolved_medicines: list[DrugIdentityResult] = Field(default_factory=list)
    symptoms: list[SymptomCandidate] = Field(default_factory=list)
    emergency_triggered: bool = False
    emergency_matched_terms: list[str] = Field(default_factory=list)
    emergency_message: Optional[str] = None
    duplicate_alerts: list[DuplicateIngredientAlert] = Field(default_factory=list)
    condition_alerts: list[ConditionRiskAlert] = Field(default_factory=list)
    interaction_alerts: list[DrugInteractionAlert] = Field(default_factory=list)
    onset_hint: Optional[str] = None
    intensity_hint: Optional[str] = None
    follow_up_questions: list[FollowUpPrompt] = Field(default_factory=list)
    # Past / long-standing illnesses spotted in the text ("ulcer 2 years ago"); the user confirms them.
    medical_history_hints: list[ConditionCode] = Field(default_factory=list)
    # Phrases we could not match; never sent as symptoms until the person picks a term.
    unmatched_symptoms: list[UnmatchedSymptom] = Field(default_factory=list)
    # Voice: what we heard, so the person can check it.
    transcript: Optional[str] = None
    # Answers to the form questions when the person already said them (all optional).
    dechallenge_hint: Optional[str] = None
    serious_outcome_hint: Optional[str] = None
    concurrent_meds_hint: Optional[str] = None
    age_group_hint: Optional[str] = None
    sex_hint: Optional[str] = None
    city_hint: Optional[str] = None
    state_hint: Optional[str] = None
    ai_failed: bool = False


class SubmittedMedicine(BaseModel):
    brand_input: str
    dose_text: Optional[str] = None
    confirmed_resolved_brand: Optional[str] = None
    confirmed_by_user: bool = False
    medicine_role: Literal["suspected", "concomitant", "previous"] = "suspected"


class SubmittedSymptom(BaseModel):
    meddra_pt: str
    raw_phrase: Optional[str] = None


class ReportSubmitRequest(BaseModel):
    medicines: list[SubmittedMedicine] = Field(min_length=1, max_length=8)
    symptoms: list[SubmittedSymptom] = Field(min_length=1, max_length=12)
    age_group: Literal["0-12", "13-25", "26-45", "46-64", "65+"]
    sex: Literal["female", "male", "other", "unknown"] = "unknown"
    city: str = Field(min_length=2, max_length=60)
    state: str = Field(min_length=2, max_length=60)
    onset_timing: Literal["within_hours", "1_to_7_days", "over_7_days", "before_drug", "unsure"]
    dechallenge: Literal["improved_after_stopping", "no_change", "not_stopped", "unsure"]
    concurrent_meds_flag: Literal["none", "other_meds", "unsure"]
    patient_intensity: Literal["mild", "moderate", "severe"]
    serious_outcome_status: Literal["yes", "no", "unknown"] = "unknown"
    # Illnesses the person has had (fixed codes only); used for advice, never stored.
    medical_history: list[ConditionCode] = Field(default_factory=list, max_length=6)
    intake_mode: Literal["ai_text", "ai_voice", "manual"] = "manual"


class SymptomTriageItem(BaseModel):
    meddra_pt: str
    expectedness: Literal[
        "listed_on_checked_labels",
        "not_in_label_present_in_faers",
        "not_found_in_checked_sources",
        "limited_international_reference",
        "reference_unavailable",
    ]
    seriousness: Literal["serious_medical_event", "undetermined", "non_serious"]
    seriousness_basis: Optional[str] = None
    patient_intensity: Literal["mild", "moderate", "severe"]
    urgency: Literal["immediate_emergency_care", "prompt_medical_review", "routine_monitoring"]
    attributable_salts: list[str] = Field(default_factory=list)
    comparisons: list[DrugSymptomComparison] = Field(default_factory=list)
    # Plain-language comparison with what is expected for these medicines, for this person
    patient_verdict: Literal[
        "emergency", "see_doctor", "known", "known_uncommon", "known_unmeasured", "unexpected", "unknown"
    ] = "unknown"
    # "postmarketing": only reported after the medicine went on sale; "not measured": listed without a rate.
    how_common: Optional[Literal["very common", "common", "uncommon", "rare", "very rare", "postmarketing", "not measured"]] = None
    condition_risk_basis: Optional[str] = None
    condition_risk_basis_hi: Optional[str] = None
    # Set when this symptom is a warning sign of a risky medicine pair being taken together.
    interaction_risk_basis: Optional[str] = None
    interaction_risk_basis_hi: Optional[str] = None
    # "<salt>: <label text>" when the label says to stop / get help if this happens.
    label_warning: Optional[str] = None
    label_warning_urgent: bool = False
    # The label's own term when the match is only through a related term ("Syncope").
    listed_as: Optional[str] = None


class SafetyReceiptResponse(BaseModel):
    report_id: str
    coarse_date: str
    privacy_notice: str
    emergency_triggered: bool
    emergency_message: Optional[str] = None
    report_serious_outcome: Literal["yes", "no", "unknown"] = "unknown"
    resolved_medicines: list[DrugIdentityResult]
    duplicate_alerts: list[DuplicateIngredientAlert]
    symptom_triage: list[SymptomTriageItem]
    provenance_summary: list[ProvenanceItem]
    clinical_summary_text: str
    medical_history: list[ConditionCode] = Field(default_factory=list)
    condition_alerts: list[ConditionRiskAlert] = Field(default_factory=list)
    interaction_alerts: list[DrugInteractionAlert] = Field(default_factory=list)
    overall_advice: Literal["emergency", "see_doctor_today", "see_doctor_soon", "monitor"] = "monitor"
    overall_advice_reasons: list[str] = Field(default_factory=list)
    # Same reasons, same order, in Hindi (fixed templates in core/hindi_text.py; medicine names unchanged).
    overall_advice_reasons_hi: list[str] = Field(default_factory=list)


class ContingencyTable(BaseModel):
    a: int
    b: int
    c: int
    d: int
    n_total: int


class SignalRecord(BaseModel):
    signal_id: str
    canonical_salt: str
    display_salt: str
    meddra_pt: str
    cohort_label: str
    is_simulated_cohort: bool
    report_count: int
    expected_count: float = 0.0
    prr: float
    prr_ci_lower: float
    prr_ci_upper: float
    prr_ci_log_width: float = 0.0
    chi2_yates: float
    ror: float
    ror_ci_lower: float
    ror_ci_upper: float
    ic: float
    ic_025: float
    pair_p_value: Optional[float] = None
    fdr_q_value: Optional[float] = None
    pairs_tested: int = 0
    statistical_strength: Literal["strong", "moderate", "weak"]
    evidence_stability: Literal["stable", "moderate", "limited"] = "limited"
    clinical_completeness_pct: float
    onset_known_pct: float = 0.0
    dechallenge_known_pct: float = 0.0
    clinical_completeness_label: Literal["high", "moderate", "limited"]
    expectedness_status: str
    serious_count: int = 0
    non_serious_count: int = 0
    serious_known_count: int = 0
    undetermined_count: int = 0
    seriousness_share_pct: Optional[float] = None
    triage_priority: Literal["high", "medium", "low"]
    priority_rule_reason: str
    top_city: Optional[str] = None
    top_age_group: Optional[str] = None
    cities_tested: int = 0
    poisson_cluster_p: Optional[float] = None
    poisson_fdr_p: Optional[float] = None
    enrichment_ratio: Optional[float] = None
    contingency: ContingencyTable


class ComboSignalRecord(BaseModel):
    combo_id: str
    salt_a: str
    salt_b: str
    meddra_pt: str
    co_report_count: int
    prr_combo: float
    prr_a: float
    prr_b: float
    uplift_ratio: float
    ic_025_combo: float
    listed_on_a: bool
    listed_on_b: bool
    label: str = "Potential Multi-Drug Co-Reporting Signal"
    cohort_label: str


class HeatmapCell(BaseModel):
    canonical_salt: str
    meddra_pt: str
    status: Literal["signal", "suppressed", "zero"]
    report_count: Optional[int] = None
    prr: Optional[float] = None
    ic_025: Optional[float] = None
    fdr_q_value: Optional[float] = None
    triage_priority: Optional[Literal["high", "medium", "low"]] = None
    evidence_stability: Optional[Literal["stable", "moderate", "limited"]] = None
    signal_id: Optional[str] = None


class HeatmapMatrix(BaseModel):
    drugs: list[dict[str, str]] = Field(default_factory=list)
    symptoms: list[str] = Field(default_factory=list)
    cells: list[HeatmapCell] = Field(default_factory=list)


class ObservatoryResponse(BaseModel):
    is_simulated_cohort: bool
    cohort_banner: str
    counting_rule: str
    total_reports: int
    simulated_reports: int
    live_reports: int
    active_signals_count: int
    combo_signals_count: int
    geo_clusters_count: int
    signals: list[SignalRecord]
    combo_signals: list[ComboSignalRecord]
    geo_trends: list[dict[str, Any]]
    age_trends: list[dict[str, Any]]
    sex_trends: list[dict[str, Any]] = Field(default_factory=list)
    # Reports per ISO week (oldest first); weeks with 1-4 reports are suppressed (n < 5).
    weekly_trends: list[dict[str, Any]] = Field(default_factory=list)
    highlights: list[dict[str, str]] = Field(default_factory=list)
    heatmap: Optional[HeatmapMatrix] = None
    suppressed_cells_count: int


class StripScanItem(BaseModel):
    """One medicine read from a photo of a strip or box. Always needs the person to confirm it."""
    printed_brand: Optional[str] = None
    printed_composition: Optional[str] = None
    printed_strength: Optional[str] = None
    identity: DrugIdentityResult


class StripScanResponse(BaseModel):
    status: Literal["ok", "unreadable", "ai_unavailable", "ai_failed"]
    message: str
    third_party_ai_used: bool
    ai_disclosure: str
    items: list[StripScanItem] = Field(default_factory=list)
