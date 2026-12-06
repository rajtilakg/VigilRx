from __future__ import annotations

import json
import os
import re
import time
import uuid
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from typing import Literal, Optional

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel, Field

from app.config import settings

from app.core.clinical_triage import (
    classify_symptom_triage,
    detect_duplicate_ingredients,
    detect_emergency_in_pts,
    detect_emergency_in_text,
    overall_advice,
)
from app.core.risk_conditions import (
    CONDITION_LABELS,
    ConditionRiskHit,
    detect_condition_mentions,
    evaluate_condition_risks,
    indication_spans,
)
from app.core.drug_interactions import InteractionHit, evaluate_interactions
from app.core.hindi_text import (
    CONDITION_LABELS_HI,
    CONDITION_WHY_HI,
    INTERACTION_NOTE_HI,
    INTERACTION_WHY_HI,
    interaction_headline_hi,
    signs_hi,
)
from app.core.drug_resolver import resolve_drug_identity
from app.core.gemini_extractor import (
    ai_available,
    extract_structured_from_audio,
    extract_structured_from_text,
    map_symptoms_with_ai,
    read_medicine_strip,
)
from app.core.inn_usan import resolve_inn_usan
from app.core.knowledge_comparator import compare_salt_and_reaction, fetch_openfda_label_sections
from app.core.places import canonical_place, canonical_state, places_payload
from app.core.privacy import coarse_utc_date
from app.core.signal_engine import invalidate_analytics_cache
from app.core.symptom_normalizer import _load_meddra_catalog, limb_guard, normalize_symptom_phrase, search_meddra_terms
from app.db import ensure_vigilrx_schema, get_vigilrx_conn
from app.schemas import (
    DrugIdentityResult,
    DrugSymptomComparison,
    ExtractedMedicineInput,
    ExtractionResponse,
    FollowUpPrompt,
    ProvenanceItem,
    ConditionCode,
    ConditionRiskAlert,
    DrugInteractionAlert,
    ReportSubmitRequest,
    SafetyReceiptResponse,
    SaltComponent,
    StripScanItem,
    StripScanResponse,
    SymptomCandidate,
    UnmatchedSymptom,
)

router = APIRouter(prefix="/api/v1/intake", tags=["intake"])


MAX_AUDIO_BYTES = 10 * 1024 * 1024  # 10 MB
MAX_IMAGE_BYTES = 6 * 1024 * 1024  # 6 MB
SCAN_RATE_LIMIT_PER_MIN = 10  # photo reading is costlier than text, so it gets a tighter limit

# In-memory sliding-window per-IP rate limiter for intake & extraction endpoints
_RATE_BUCKETS: dict[str, deque[float]] = defaultdict(deque)


def _client_ip(request: Request) -> str:
    """Resolve caller IP safely; only trust proxy headers when explicitly configured (or on Render),
    and use the rightmost proxy-appended entry so clients cannot spoof X-Forwarded-For."""
    trust = bool(settings.trust_proxy_headers or os.environ.get("RENDER"))
    if trust:
        forwarded = request.headers.get("x-forwarded-for", "").strip()
        if forwarded:
            parts = [p.strip() for p in forwarded.split(",") if p.strip()]
            if parts:
                return parts[-1]
    return request.client.host if request.client else "local"


def _enforce_rate_limit(request: Request, bucket: str = "", limit: Optional[int] = None) -> None:
    limit = settings.rate_limit_per_min if limit is None else min(limit, settings.rate_limit_per_min)
    if limit <= 0:
        return
    ip = _client_ip(request)
    now = time.monotonic()
    q = _RATE_BUCKETS[f"{bucket}:{ip}" if bucket else ip]
    while q and (now - q[0]) > 60.0:
        q.popleft()
    if len(q) >= limit:
        raise HTTPException(
            status_code=429,
            detail=f"Rate limit exceeded ({limit} requests per minute). Please try again shortly.",
        )
    q.append(now)


REFERENCE_LOOKUP_WORKERS = 8


def _compare_all_pairs(
    salts: list[SaltComponent], meddra_pts: list[str]
) -> dict[tuple[str, str], DrugSymptomComparison]:
    """Run every (salt, PT) SIDER/openFDA comparison concurrently instead of sequentially.

    Each comparison may make live openFDA calls (label + FAERS pair count, up to 6 s each);
    sequentially a 5-salt x 6-symptom report took ~57 s on a cold cache. Labels are fetched
    once per salt first so concurrent pair lookups don't duplicate the same label request.
    """
    if not salts or not meddra_pts:
        return {}
    workers = min(REFERENCE_LOOKUP_WORKERS, len(salts) * len(meddra_pts))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        unique_usans = list(dict.fromkeys(s.usan_name for s in salts))
        list(pool.map(fetch_openfda_label_sections, unique_usans))
        futures = {
            (s.canonical_inn, pt): pool.submit(compare_salt_and_reaction, s, pt)
            for pt in meddra_pts
            for s in salts
        }
        return {key: fut.result() for key, fut in futures.items()}


class TextExtractRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


FIXED_FOLLOWUPS = [
    FollowUpPrompt(
        field_key="onset_timing",
        question="When did the symptoms begin relative to taking the medicine?",
        options=["within_hours", "1_to_7_days", "over_7_days", "before_drug", "unsure"],
    ),
    FollowUpPrompt(
        field_key="dechallenge",
        question="Did symptoms improve after stopping or reducing the medicine?",
        options=["improved_after_stopping", "no_change", "not_stopped", "unsure"],
    ),
    FollowUpPrompt(
        field_key="concurrent_meds_flag",
        question="Are you taking any other regular medicines or supplements not listed above?",
        options=["none", "other_meds", "unsure"],
    ),
    FollowUpPrompt(
        field_key="patient_intensity",
        question="How intense do these symptoms feel right now?",
        options=["mild", "moderate", "severe"],
    ),
]


def _resolve_with_ai_hint(name: str, ingredients: list[str]) -> DrugIdentityResult:
    """Resolve locally; if the name is unknown, try the active ingredients the AI read from it.

    A substitution is always marked for the person to confirm."""
    res = resolve_drug_identity(name, allow_rxnorm=True)
    if (res.identity_confidence != "unresolved" and res.salts) or not ingredients:
        return res
    alt = resolve_drug_identity(" + ".join(ingredients), allow_rxnorm=True)
    if alt.identity_confidence == "unresolved" or not alt.salts:
        alt = resolve_drug_identity(ingredients[0], allow_rxnorm=True)
    if alt.identity_confidence == "unresolved" or not alt.salts:
        return res
    return alt.model_copy(update={"query": name, "needs_confirmation": True})


def _name_with_strength(name: str, dose_text: object) -> str:
    """The AI often splits "Augmentin 625" into name "Augmentin" + dose "625". Many Indian brand
    names carry the strength (Dolo 650, Augmentin 625 Duo), so try the joined name, but keep it only
    when it is an exact catalogue match; otherwise the name as given is used."""
    dose = re.sub(r"\s*(mg|mcg|g|ml)\b", "", str(dose_text or ""), flags=re.I).strip()
    if not re.fullmatch(r"\d+(\.\d+)?", dose) or re.search(rf"\b{re.escape(dose)}\b", name):
        return name
    joined = f"{name} {dose}"
    res = resolve_drug_identity(joined, allow_rxnorm=False)
    if res.identity_confidence == "exact_catalogue" and res.salts and not res.needs_confirmation:
        return joined
    return name


def _build_extraction_response(
    raw_text_for_emergency: str, extracted: dict, is_audio: bool = False
) -> ExtractionResponse:
    meds_raw = extracted.get("medicines") or []
    syms_raw = extracted.get("symptoms") or []

    extracted_meds: list[ExtractedMedicineInput] = []
    med_jobs: list[tuple[str, list[str]]] = []
    for m in meds_raw:
        nm = str(m.get("brand_or_name") or "").strip()
        if not nm:
            continue
        nm = _name_with_strength(nm, m.get("dose_text"))
        extracted_meds.append(
            ExtractedMedicineInput(
                brand_or_name=nm, dose_text=m.get("dose_text"), role=m.get("role"), taken_for=m.get("taken_for")
            )
        )
        med_jobs.append((nm, list(m.get("active_ingredients") or [])))

    if len(med_jobs) > 1:
        with ThreadPoolExecutor(max_workers=min(4, len(med_jobs))) as pool:
            resolved_meds = list(pool.map(lambda job: _resolve_with_ai_hint(job[0], job[1]), med_jobs))
    else:
        resolved_meds = [_resolve_with_ai_hint(nm, ings) for nm, ings in med_jobs]

    # Past / long-standing illnesses ("ulcer 2 years ago", "pehle ulcer tha") become history hints,
    # and a symptom phrase that only ever appears inside such a mention is not a new symptom.
    history_hints, history_spans = detect_condition_mentions(raw_text_for_emergency)
    for code in extracted.get("medical_history") or []:
        if code not in history_hints:
            history_hints.append(code)
    text_l = (raw_text_for_emergency or "").lower()
    # Same for the reason the medicine was taken ("for back pain"): not a side effect.
    excluded_spans = history_spans + indication_spans(text_l)

    def _only_in_history(phrase: str) -> bool:
        hits = [i for i in range(len(text_l)) if text_l.startswith(phrase.lower(), i)]
        return bool(hits) and all(
            any(a <= i < b or a < i + len(phrase) <= b for a, b in excluded_spans) for i in hits
        )

    norm_symptoms: list[SymptomCandidate] = []
    unmatched: list[tuple[str, Optional[str], list[str]]] = []
    seen_pts: set[str] = set()

    def _keep(cand: SymptomCandidate) -> None:
        if cand.meddra_pt.lower() not in seen_pts:
            seen_pts.add(cand.meddra_pt.lower())
            norm_symptoms.append(cand)

    for s in syms_raw:
        phrase = str(s.get("raw_phrase") or "").strip()
        if not phrase or _only_in_history(phrase):
            continue
        suggested = s.get("suggested_clinical_term")
        cand = normalize_symptom_phrase(phrase, suggested)
        if cand.match_method == "fallback_unmapped":
            # Never pass a placeholder term on; collect local candidates for a constrained choice.
            options = list(
                dict.fromkeys(
                    [*(search_meddra_terms(suggested, limit=10) if suggested else []), *search_meddra_terms(phrase, limit=10)]
                )
            )[:15]
            unmatched.append((phrase, suggested, options))
        else:
            _keep(cand)

    # One extra AI call, only when needed: pick the closest term from the local candidates.
    still_unmatched: list[UnmatchedSymptom] = []
    if unmatched:
        choices = map_symptoms_with_ai([(f"{p} ({sg})" if sg else p, opts) for p, sg, opts in unmatched])
        for i, (phrase, _, options) in enumerate(unmatched):
            if i in choices:
                _keep(
                    SymptomCandidate(
                        raw_phrase=phrase,
                        meddra_pt=limb_guard(phrase, choices[i]),
                        confidence=0.8,
                        match_method="ai_choice_from_catalogue",
                        alternatives=[o for o in options if o != choices[i]][:3],
                    )
                )
            else:
                still_unmatched.append(UnmatchedSymptom(raw_phrase=phrase, suggestions=options[:5]))

    # Emergency rules always run on the person's own words (typed text, or the voice transcript),
    # plus the AI's danger signs and the matched terms. The AI can only add a warning, never remove one.
    transcript = extracted.get("transcript")
    emergency_source = " . ".join(
        x for x in [raw_text_for_emergency, transcript or "", " . ".join(extracted.get("danger_signs") or [])] if x
    )
    emg_text, emg_terms_1, emg_msg_1 = detect_emergency_in_text(emergency_source)
    emg_pts, emg_terms_2, emg_msg_2 = detect_emergency_in_pts([c.meddra_pt for c in norm_symptoms])
    emergency_triggered = emg_text or emg_pts
    emergency_terms = list(dict.fromkeys([*emg_terms_1, *emg_terms_2]))
    emergency_msg = emg_msg_1 or emg_msg_2

    active_resolved = [
        rm
        for m, rm in zip(extracted_meds, resolved_meds)
        if m.role != "previous"
    ]
    dup_alerts = detect_duplicate_ingredients(active_resolved)
    norm_pts = [c.meddra_pt for c in norm_symptoms]
    active_salts_pairs = [(s.canonical_inn, s.display_name) for r in active_resolved for s in r.salts]
    ext_cond_hits = evaluate_condition_risks(active_salts_pairs, list(history_hints), norm_pts)
    ext_ddi_hits = evaluate_interactions(_products(active_resolved), norm_pts)

    ai_used = bool(extracted.get("third_party_ai_used"))
    if is_audio and ai_used:
        disclosure = "Your recording was sent to Google Gemini to write it down and fill in the form. It was not saved."
    elif ai_used:
        disclosure = "Your text was sent to Google Gemini only to fill in the form. It was not saved."
    else:
        disclosure = "Read on our server without any outside service."

    place_hint = canonical_place(extracted.get("city_hint"), extracted.get("state_hint"))
    return ExtractionResponse(
        mode_used=str(extracted.get("mode_used") or "manual"),
        third_party_ai_used=ai_used,
        ai_disclosure=disclosure,
        medicines=extracted_meds,
        resolved_medicines=resolved_meds,
        symptoms=norm_symptoms,
        emergency_triggered=emergency_triggered,
        emergency_matched_terms=emergency_terms,
        emergency_message=emergency_msg,
        duplicate_alerts=dup_alerts,
        condition_alerts=_condition_alerts(ext_cond_hits),
        interaction_alerts=_interaction_alerts(ext_ddi_hits),
        onset_hint=extracted.get("onset_hint"),
        intensity_hint=extracted.get("intensity_hint"),
        follow_up_questions=FIXED_FOLLOWUPS,
        medical_history_hints=history_hints,  # type: ignore[arg-type]
        unmatched_symptoms=still_unmatched,
        transcript=transcript,
        dechallenge_hint=extracted.get("dechallenge_hint"),
        serious_outcome_hint=extracted.get("serious_outcome_hint"),
        concurrent_meds_hint=extracted.get("concurrent_meds_hint"),
        age_group_hint=extracted.get("age_group_hint"),
        sex_hint=extracted.get("sex_hint"),
        # Only names from the place list, so a heard "Bangalore" fills the Bengaluru option.
        city_hint=place_hint[0],
        state_hint=place_hint[1],
        ai_failed=bool(extracted.get("ai_failed")),
    )


def _condition_alerts(hits: list[ConditionRiskHit]) -> list[ConditionRiskAlert]:
    return [
        ConditionRiskAlert(
            rule_id=h.rule.rule_id,
            condition=h.rule.condition,  # type: ignore[arg-type]
            condition_label=CONDITION_LABELS[h.rule.condition],
            salts=h.salts,
            medicine_group=h.rule.group_label,
            why=h.rule.why,
            matched_pts=h.matched_pts,
            go_now_if=list(h.rule.go_now_if),
            condition_label_hi=CONDITION_LABELS_HI.get(h.rule.condition),
            why_hi=CONDITION_WHY_HI.get(h.rule.rule_id),
            go_now_if_hi=signs_hi(h.rule.go_now_if),
        )
        for h in hits
    ]


def _interaction_alerts(hits: list[InteractionHit]) -> list[DrugInteractionAlert]:
    return [
        DrugInteractionAlert(
            rule_id=h.rule.rule_id,
            severity=h.rule.severity,
            salts_a=h.salts_a,
            salts_b=h.salts_b,
            group_a=h.rule.label_a,
            group_b=h.rule.label_b,
            brands=h.brands,
            why=h.rule.why,
            clinical_note=h.rule.clinical_note,
            watch_for=list(h.rule.watch_for),
            matched_pts=h.matched_pts,
            why_hi=INTERACTION_WHY_HI.get(h.rule.rule_id),
            clinical_note_hi=INTERACTION_NOTE_HI.get(h.rule.rule_id),
            watch_for_hi=signs_hi(h.rule.watch_for),
        )
        for h in hits
    ]


def _products(resolved: list[DrugIdentityResult]) -> list[tuple[str, list[tuple[str, str]]]]:
    return [(r.resolved_brand, [(s.canonical_inn, s.display_name) for s in r.salts]) for r in resolved]


@router.get("/symptoms/search", response_model=list[str])
def search_symptoms(q: str = Query("", min_length=0), limit: int = Query(12, ge=1, le=30)) -> list[str]:
    return search_meddra_terms(q, limit=limit)


class PrecheckRequest(BaseModel):
    medicines: list[str] = Field(default_factory=list, max_length=12)
    meddra_pts: list[str] = Field(default_factory=list, max_length=16)
    medical_history: list[ConditionCode] = Field(default_factory=list, max_length=6)
    # Optional, one per medicine. Medicines stopped before the problem ("previous") are left out of
    # the together-checks (same ingredient twice, risky pairs). Without it every medicine counts as current.
    medicine_roles: list[Literal["suspected", "concomitant", "previous"]] = Field(default_factory=list, max_length=12)


@router.post("/check-safety-precheck")
def precheck_safety(body: PrecheckRequest, request: Request) -> dict:
    """Deterministic pre-submit check: duplicate ingredients, risky medicine pairs, past-illness cautions
    and emergency red flags."""
    _enforce_rate_limit(request)
    names = [m for m in body.medicines if m.strip()]
    roles = [r for m, r in zip(body.medicines, body.medicine_roles) if m.strip()] if body.medicine_roles else []
    if len(names) > 1:
        with ThreadPoolExecutor(max_workers=min(4, len(names))) as pool:
            resolved = list(pool.map(lambda m: resolve_drug_identity(m, allow_rxnorm=True), names))
    else:
        resolved = [resolve_drug_identity(m, allow_rxnorm=True) for m in names]
    current = [r for i, r in enumerate(resolved) if i >= len(roles) or roles[i] != "previous"]
    dup_alerts = [a.model_dump() for a in detect_duplicate_ingredients(current)]
    emg, terms, msg = detect_emergency_in_pts(body.meddra_pts)
    salts = [(s.canonical_inn, s.display_name) for r in current for s in r.salts]
    hits = evaluate_condition_risks(salts, list(body.medical_history), body.meddra_pts)
    ddi_hits = evaluate_interactions(_products(current), body.meddra_pts)
    return {
        "condition_alerts": [a.model_dump() for a in _condition_alerts(hits)],
        "interaction_alerts": [a.model_dump() for a in _interaction_alerts(ddi_hits)],
        "resolved_medicines": [r.model_dump() for r in resolved],
        "duplicate_alerts": dup_alerts,
        "emergency_triggered": emg,
        "emergency_matched_terms": terms,
        "emergency_message": msg,
    }


@router.get("/places")
def places() -> dict:
    """States and towns for the report form's drop-down lists (the only values accepted)."""
    return places_payload()


@router.get("/capabilities")
def capabilities() -> dict:
    """Lets the app say whether voice and smart reading are available."""
    return {"ai_reader": ai_available(), "voice_upload": ai_available(), "strip_scan": ai_available()}


@router.post("/extract", response_model=ExtractionResponse)
def extract_text_intake(body: TextExtractRequest, request: Request) -> ExtractionResponse:
    _enforce_rate_limit(request)
    extracted = extract_structured_from_text(body.text)
    return _build_extraction_response(body.text, extracted, is_audio=False)


@router.post("/extract-audio", response_model=ExtractionResponse)
async def extract_audio_intake(
    request: Request,
    audio: UploadFile = File(...),
    mime_type: Optional[str] = Form(None),
) -> ExtractionResponse:
    _enforce_rate_limit(request)
    raw_bytes = await audio.read(MAX_AUDIO_BYTES + 1)
    if len(raw_bytes) > MAX_AUDIO_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Audio upload exceeds maximum allowed size (10 MB).",
        )
    extracted = extract_structured_from_audio(raw_bytes, mime_type or audio.content_type or "audio/webm")
    del raw_bytes
    extracted_phrases = " . ".join(
        f"{s.get('raw_phrase', '')} {s.get('suggested_clinical_term', '')}"
        for s in (extracted.get("symptoms") or [])
    )
    # The transcript (when there is one) is the person's own words: run every text rule on it.
    source = extracted.get("transcript") or extracted_phrases
    return _build_extraction_response(source, extracted, is_audio=True)


# ---------------------------------------------------------------------------------------------
# Photo of a medicine strip / box
# ---------------------------------------------------------------------------------------------

_PHARMACOPOEIA_RE = re.compile(r"\b(?:i\.?\s?p|b\.?\s?p|u\.?\s?s\.?\s?p|ph\.?\s?eur)\b\.?", re.I)
_EACH_CONTAINS_RE = re.compile(r"\b(?:each|every)\b[^:]*?\bcontains?\b\s*:?", re.I)
_EQUIVALENT_RE = re.compile(r"\b(?:eq\.?|equivalent|equiv\.?)\s+to\b", re.I)
_NOT_AN_INGREDIENT_RE = re.compile(r"\b(?:colou?rs?|excipients?|q\.?\s?s|approved|flavou?r|base)\b", re.I)


def split_printed_composition(text: Optional[str]) -> list[str]:
    """'Each tablet contains: Ibuprofen IP 400 mg + Paracetamol IP 325 mg' -> ['Ibuprofen', 'Paracetamol'].

    Deterministic clean-up of what is printed on a pack: pharmacopoeia marks (IP/BP/USP), strengths,
    'equivalent to' clauses and colour/excipient lines are dropped."""
    t = _EACH_CONTAINS_RE.sub(" ", text or "")
    names: list[str] = []
    for part in re.split(r"\+|,|;|&|\n|\band\b", t, flags=re.I):
        part = _EQUIVALENT_RE.split(part)[0]
        if _NOT_AN_INGREDIENT_RE.search(part):
            continue
        part = _PHARMACOPOEIA_RE.sub(" ", part)
        name = re.split(r"[\d(\[]", part)[0]
        name = re.sub(r"[^A-Za-z\s\-]", " ", name)
        name = re.sub(r"\s+", " ", name).strip(" -")
        if len(name) >= 3 and name.lower() not in {"tablet", "tablets", "capsule", "capsules", "syrup", "injection"}:
            names.append(name)
    return list(dict.fromkeys(names))[:4]


def _resolve_ingredients(ingredients: list[str]) -> Optional[DrugIdentityResult]:
    for q in ([" + ".join(ingredients)] if len(ingredients) > 1 else []) + ingredients[:1]:
        res = resolve_drug_identity(q, allow_rxnorm=True)
        if res.identity_confidence != "unresolved" and res.salts:
            return res
    return None


def _identity_from_strip(brand: Optional[str], composition: Optional[str], strength: Optional[str]) -> DrugIdentityResult:
    """Catalogue identity for what was printed. Always marked for the person to confirm."""
    ingredients = split_printed_composition(composition)
    label = brand or composition or "Medicine from photo"
    res: Optional[DrugIdentityResult] = None
    if brand:
        res = _resolve_with_ai_hint(_name_with_strength(brand, strength), ingredients)
        if ingredients and res.salts:
            # If the brand matched a medicine with none of the printed ingredients (a misread brand
            # name), trust the printed composition instead.
            printed = {resolve_inn_usan(i)[0].lower() for i in ingredients}
            matched = {s.canonical_inn.lower() for s in res.salts}
            if printed and not (printed & matched):
                res = _resolve_ingredients(ingredients) or res
    elif ingredients:
        res = _resolve_ingredients(ingredients)
    if res is None:
        res = resolve_drug_identity(label, allow_rxnorm=False)
    return res.model_copy(update={"query": label[:80], "needs_confirmation": True})


def _sniff_image_mime(data: bytes) -> Optional[str]:
    """Decide the type from the bytes, never from what the browser claims."""
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[4:8] == b"ftyp" and data[8:12] in {b"heic", b"heix", b"hevc", b"heim", b"heis", b"mif1", b"msf1"}:
        return "image/heic" if data[8:12] != b"mif1" else "image/heif"
    return None


async def _read_body_capped(request: Request, limit: int) -> bytes:
    """Read the request body into memory only (never a temp file), refusing anything over the limit."""
    too_big = HTTPException(
        status_code=413,
        detail=f"The photo is too large (over {limit // (1024 * 1024)} MB). Please take a new photo or choose a smaller one.",
    )
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > limit:
        raise too_big
    buf = bytearray()
    async for chunk in request.stream():
        buf += chunk
        if len(buf) > limit:
            buf.clear()
            raise too_big
    return bytes(buf)


SCAN_MESSAGES = {
    "ok": "Please check each medicine below and add it only if it matches the strip.",
    "unreadable": "We could not read a medicine name in this photo. Try again in good light with the printed "
    "name in focus, or type the name instead.",
    "ai_unavailable": "Reading photos is not available right now. Please type the name printed on the strip instead.",
    "ai_failed": "We could not read the photo just now. Please try again in a moment, or type the name printed on "
    "the strip.",
}


@router.post("/scan-strip", response_model=StripScanResponse)
async def scan_strip(request: Request) -> StripScanResponse:
    """Read the printed name / composition / strength from a photo of a medicine strip or box.

    The photo is sent as the raw request body (Content-Type: image/*). It is held in memory only for this
    request, sent to Gemini to read the printing, and discarded: it is never written to disk, logged or
    stored. Every medicine found is re-resolved against the local catalogue and returned with
    needs_confirmation=True; nothing is added anywhere until the person confirms it."""
    _enforce_rate_limit(request, bucket="scan", limit=SCAN_RATE_LIMIT_PER_MIN)
    raw = await _read_body_capped(request, MAX_IMAGE_BYTES)
    mime = _sniff_image_mime(raw)
    if not raw or mime is None:
        del raw
        raise HTTPException(status_code=415, detail="Please choose a photo (JPG, PNG, WEBP or HEIC) of the medicine strip or box.")
    try:
        read = read_medicine_strip(raw, mime)
    finally:
        del raw

    status = read.get("status", "ai_failed")
    items: list[StripScanItem] = []
    seen: set[str] = set()
    for m in read.get("medicines") or []:
        identity = _identity_from_strip(m.get("brand_name"), m.get("composition"), m.get("strength"))
        key = identity.resolved_brand.lower() if identity.salts else f"?{identity.query.lower()}"
        if key in seen:
            continue
        seen.add(key)
        items.append(
            StripScanItem(
                printed_brand=m.get("brand_name"),
                printed_composition=m.get("composition"),
                printed_strength=m.get("strength"),
                identity=identity,
            )
        )
    ai_used = status in ("ok", "unreadable", "ai_failed") and ai_available()
    message = SCAN_MESSAGES.get(status, SCAN_MESSAGES["ai_failed"])
    if status == "ok" and not any(i.identity.salts for i in items):
        message = "We read the photo but could not match it to a medicine we know. Please type the name printed on the strip."
    return StripScanResponse(
        status=status,  # type: ignore[arg-type]
        message=message,
        third_party_ai_used=ai_used,
        ai_disclosure=(
            "Your photo was sent to Google Gemini only to read the printed medicine name. It was not saved."
            if ai_used
            else "Your photo was not sent anywhere and was not saved."
        ),
        items=items,
    )


@router.post("/reports", response_model=SafetyReceiptResponse)
def submit_report(body: ReportSubmitRequest, request: Request) -> SafetyReceiptResponse:
    _enforce_rate_limit(request)
    # 0. Place must come from the list, so every report spells it the same way.
    state = canonical_state(body.state)
    city = canonical_place(body.city, state)[0] if state else None
    if not state:
        raise HTTPException(status_code=422, detail="Please choose your state from the list.")
    if not city:
        raise HTTPException(status_code=422, detail="Please choose your town or district from the list, or pick Other.")
    # 1. Deterministically resolve & gate medicine identities
    resolved_meds: list[DrugIdentityResult] = []
    all_salts: dict[str, tuple[SaltComponent, str]] = {}
    role_priority = {"suspected": 0, "concomitant": 1, "previous": 2}
    for m in body.medicines:
        raw_res = resolve_drug_identity(m.brand_input, allow_rxnorm=True)
        if raw_res.needs_confirmation and not m.confirmed_by_user:
            raise HTTPException(
                status_code=422,
                detail=f"Fuzzy medicine match '{raw_res.resolved_brand}' requires explicit user confirmation before submission.",
            )
        lookup_term = m.confirmed_resolved_brand or m.brand_input
        res = raw_res if lookup_term == m.brand_input else resolve_drug_identity(lookup_term, allow_rxnorm=True)
        if res.identity_confidence == "unresolved" or not res.salts:
            raise HTTPException(
                status_code=422,
                detail=f"Medicine '{m.brand_input}' could not be resolved to an active ingredient. Please select a verified brand or enter a recognized generic name.",
            )
        if res.needs_confirmation and not m.confirmed_by_user:
            raise HTTPException(
                status_code=422,
                detail=f"Fuzzy medicine match '{res.resolved_brand}' requires explicit user confirmation before submission.",
            )
        resolved_meds.append(res)
        for s in res.salts:
            prev = all_salts.get(s.canonical_inn)
            if prev is None or role_priority[m.medicine_role] < role_priority[prev[1]]:
                all_salts[s.canonical_inn] = (s, m.medicine_role)

    # 2. Validate every submitted symptom strictly against closed SIDER MedDRA PT catalog
    _, pt_lower_map, _ = _load_meddra_catalog()
    meddra_pts: list[str] = []
    seen_pts: set[str] = set()
    for s in body.symptoms:
        pt_l = s.meddra_pt.strip().lower()
        if pt_l not in pt_lower_map and s.raw_phrase:
            rescued = normalize_symptom_phrase(s.raw_phrase)
            if rescued.match_method != "fallback_unmapped":
                pt_l = rescued.meddra_pt.lower()
        if pt_l not in pt_lower_map:
            raise HTTPException(
                status_code=422,
                detail=f"We could not recognise the symptom \"{s.raw_phrase or s.meddra_pt}\". "
                "Please remove it and pick the closest one from the list.",
            )
        canon_pt = pt_lower_map[pt_l]
        if canon_pt.lower() not in seen_pts:
            seen_pts.add(canon_pt.lower())
            meddra_pts.append(canon_pt)

    # 3. Duplicate active ingredient detection across currently active (non-'previous') products
    active_resolved_meds = [
        res for m, res in zip(body.medicines, resolved_meds) if m.medicine_role != "previous"
    ]
    dup_alerts = detect_duplicate_ingredients(active_resolved_meds)

    # 4. Emergency escalation check
    emg_triggered, _, emg_msg = detect_emergency_in_pts(meddra_pts)

    # 5. Cross-check active (non-'previous') salts against SIDER 4.1 + cached/live openFDA
    triage_items = []
    provenance_summary: list[ProvenanceItem] = []
    seen_prov: set[tuple[str, str]] = set()
    active_salts = [pair[0] for pair in all_salts.values() if pair[1] != "previous"]
    unique_salts_list = active_salts or [pair[0] for pair in all_salts.values()]

    comparisons_by_pair = _compare_all_pairs(unique_salts_list, meddra_pts)
    condition_hits = evaluate_condition_risks(
        [(s.canonical_inn, s.display_name) for s in active_salts], list(body.medical_history), meddra_pts
    )
    # Risky medicine pairs among the products being taken now ("previous" ones are left out).
    interaction_hits = evaluate_interactions(_products(active_resolved_meds), meddra_pts)
    for pt in meddra_pts:
        comparisons = [comparisons_by_pair[(s.canonical_inn, pt)] for s in unique_salts_list]
        triage = classify_symptom_triage(
            pt,
            comparisons,
            body.patient_intensity,
            serious_outcome_status=body.serious_outcome_status,
        )
        # A symptom that points at a known risk of these medicines for this person's past illness
        # (e.g. stomach burning on ibuprofen after an ulcer) needs a doctor, even if it is "expected".
        related = [h for h in condition_hits if pt in h.matched_pts]
        if related:
            triage.condition_risk_basis = " ".join(
                f"Has had {h.rule_label}; {', '.join(h.salts)} can {('worsen it' if h.rule.condition != 'pregnancy' else 'be unsafe')}."
                for h in related
            )
            triage.condition_risk_basis_hi = " ".join(
                f"पहले {CONDITION_LABELS_HI[h.rule.condition]} रहा है; {', '.join(h.salts)} "
                f"{'इसे बढ़ा सकती है' if h.rule.condition != 'pregnancy' else 'सुरक्षित नहीं हो सकती'}।"
                for h in related
            )
            if triage.urgency == "routine_monitoring":
                triage.urgency = "prompt_medical_review"
            if triage.patient_verdict != "emergency":
                triage.patient_verdict = "see_doctor"
        # Same for a warning sign of a risky pair (e.g. black stools on warfarin + ibuprofen).
        ddi_related = [h for h in interaction_hits if pt in h.matched_pts]
        if ddi_related:
            triage.interaction_risk_basis = " ".join(
                f"Taking {', '.join(h.salts_a)} with {', '.join(h.salts_b)}: {h.rule.clinical_note.split(':', 1)[0]}."
                for h in ddi_related
            )
            triage.interaction_risk_basis_hi = " ".join(
                f"{', '.join(h.salts_a)} और {', '.join(h.salts_b)} साथ में: {interaction_headline_hi(h.rule.rule_id)}।"
                for h in ddi_related
            )
            if triage.urgency == "routine_monitoring":
                triage.urgency = "prompt_medical_review"
            if triage.patient_verdict != "emergency":
                triage.patient_verdict = "see_doctor"
        triage_items.append(triage)
        for comp in comparisons:
            for p in comp.provenance:
                k = (p.source, p.status)
                if k not in seen_prov:
                    seen_prov.add(k)
                    provenance_summary.append(p)

    urgency_rank = {
        "immediate_emergency_care": 3,
        "prompt_medical_review": 2,
        "routine_monitoring": 1,
    }
    highest_urgency = max(
        (t.urgency for t in triage_items),
        key=lambda u: urgency_rank.get(u, 0),
        default="routine_monitoring",
    )

    advice_reasons_hi: list[str] = []
    advice, advice_reasons = overall_advice(
        triage_items,
        condition_hits,
        emg_triggered,
        body.serious_outcome_status,
        body.patient_intensity,
        duplicate_ingredients=[a.display_name for a in dup_alerts],
        interaction_hits=interaction_hits,
        hindi_out=advice_reasons_hi,
    )

    # 6. Persist ONLY structured de-identified fields (zero raw text, zero audio, coarse ISO week)
    report_id = f"VRX-{uuid.uuid4().hex[:10].upper()}"
    coarse_date = coarse_utc_date()

    with get_vigilrx_conn() as conn:
        ensure_vigilrx_schema(conn)
        conn.execute(
            """
            INSERT INTO adr_reports (
                report_id, coarse_date, age_group, sex, city, state,
                onset_timing, dechallenge, concurrent_meds_flag,
                patient_intensity, highest_urgency, serious_outcome_status,
                is_simulated, intake_mode, batch_tag
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL)
            """,
            (
                report_id,
                coarse_date,
                body.age_group,
                body.sex,
                city,
                state,
                body.onset_timing,
                body.dechallenge,
                body.concurrent_meds_flag,
                body.patient_intensity,
                highest_urgency,
                body.serious_outcome_status,
                body.intake_mode,
            ),
        )

        drug_insert_rows = [
            (
                report_id,
                resolved_meds[idx].resolved_brand[:80],
                resolved_meds[idx].resolved_brand[:100],
                resolved_meds[idx].identity_confidence,
                (m.dose_text or "")[:40],
                m.medicine_role,
                json.dumps([s.model_dump() for s in resolved_meds[idx].salts], ensure_ascii=False),
            )
            for idx, m in enumerate(body.medicines)
        ]
        if drug_insert_rows:
            conn.executemany(
                """
                INSERT INTO report_drugs (
                    report_id, brand_input, resolved_brand, identity_confidence, dose_text, medicine_role, salts_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                drug_insert_rows,
            )

        salt_insert_rows = [
            (report_id, s.canonical_inn, s.display_name, s.strength or "", role)
            for s, role in all_salts.values()
        ]
        if salt_insert_rows:
            conn.executemany(
                """
                INSERT INTO report_salts (report_id, canonical_salt, display_salt, strength_text, medicine_role)
                VALUES (?, ?, ?, ?, ?)
                """,
                salt_insert_rows,
            )

        rx_insert_rows = [
            (
                report_id,
                t.meddra_pt,
                t.expectedness,
                t.seriousness,
                t.patient_intensity,
                t.urgency,
            )
            for t in triage_items
        ]
        if rx_insert_rows:
            conn.executemany(
                """
                INSERT INTO report_reactions (
                    report_id, meddra_pt, expectedness, seriousness, patient_intensity, urgency
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                rx_insert_rows,
            )
        conn.commit()
    invalidate_analytics_cache()

    med_names = ", ".join(r.resolved_brand for r in resolved_meds)
    pt_names = ", ".join(t.meddra_pt for t in triage_items)
    sex_part = f"Sex: {body.sex.title()} | " if body.sex != "unknown" else ""
    summary_text = (
        f"VigilRx Doctor Summary ({report_id} • {coarse_date}) | "
        f"Age Group: {body.age_group} | {sex_part}Location: {city}, {state} | "
        f"Medicines: {med_names} | Standardized Reactions (MedDRA PT): {pt_names} | "
        f"Onset: {body.onset_timing} | Dechallenge: {body.dechallenge} | "
        + (f"Relevant history: {', '.join(CONDITION_LABELS[c] for c in body.medical_history)} | " if body.medical_history else "")
        + (
            "Interaction alerts: "
            + "; ".join(f"{'/'.join(h.salts_a)} + {'/'.join(h.salts_b)} ({h.rule.severity})" for h in interaction_hits)
            + " | "
            if interaction_hits
            else ""
        )
        + f"Highest Urgency: {highest_urgency.replace('_', ' ').title()}."
    )

    return SafetyReceiptResponse(
        report_id=report_id,
        coarse_date=coarse_date,
        privacy_notice=(
            "De-Identified Data Minimization Applied: No name, phone, email, raw narrative, or audio "
            "recording was stored. Only structured clinical fields and a coarse ISO week were recorded."
        ),
        emergency_triggered=emg_triggered,
        emergency_message=emg_msg,
        report_serious_outcome=body.serious_outcome_status,
        resolved_medicines=resolved_meds,
        duplicate_alerts=dup_alerts,
        symptom_triage=triage_items,
        provenance_summary=provenance_summary,
        clinical_summary_text=summary_text,
        medical_history=list(body.medical_history),
        condition_alerts=_condition_alerts(condition_hits),
        interaction_alerts=_interaction_alerts(interaction_hits),
        overall_advice=advice,  # type: ignore[arg-type]
        overall_advice_reasons=advice_reasons,
        overall_advice_reasons_hi=advice_reasons_hi,
    )
