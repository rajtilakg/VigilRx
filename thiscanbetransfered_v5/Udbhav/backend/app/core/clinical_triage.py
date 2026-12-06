from __future__ import annotations

import re
from typing import Literal

from app.schemas import (
    DrugIdentityResult,
    DrugSymptomComparison,
    DuplicateIngredientAlert,
    SymptomTriageItem,
)

# Deterministic Emergency Red-Flag Rules.
# Note: "saans nahi aa rahi" is an explicit positive airway emergency, whereas
# "saans nahi phool rahi", "seene mein dard nahi hai", "koi behoshi nahi hui" are negative.
EMERGENCY_TEXT_PATTERNS: list[tuple[str, str]] = [
    (
        r"(difficulty\s+breathing|can'?t\s+breathe|cannot\s+breathe|trouble\s+breathing|"
        r"short(?:ness)?\s+of\s+breath|breathless|saans\s+phool|saans\s+nahi\s+(?:aa|le\s+pa)|"
        r"saans\s+lene\s+mein\s+dikkat)",
        "Airway / Breathing Distress (Dyspnoea)",
    ),
    (
        r"(throat\s+(?:is\s+)?swelling|swollen\s+throat|throat\s+(?:is\s+)?closing|closing\s+up|"
        r"gala\s+suj|tongue\s+swelling|swollen\s+tongue|lip\s+swelling|lips\s+(?:are\s+)?swollen|"
        r"swollen\s+lips|face\s+swelling|swollen\s+face|"
        r"(?:hont|honth|chehr[ae]|muh|gala)[\w\s]{0,18}(?:sooj|suj))",
        "Possible Angioedema (Face / Lip / Throat Swelling)",
    ),
    (r"(anaphylax)", "Suspected Anaphylaxis"),
    (r"(chest\s+pain|chest\s+tightness|seene\s+mein[\w\s]{0,16}dard|crushing\s+chest)", "Chest Pain / Tightness"),
    (
        r"(fainted|fainting|feel(?:ing)?\s+faint|unconscious|loss\s+of\s+consciousness|"
        r"passed\s+out|blacked\s+out|behosh)",
        "Syncope / Loss of Consciousness",
    ),
    (
        r"(vomiting\s+blood|blood\s+in\s+(?:the\s+)?(?:stool|vomit|potty|motion)s?|black\s+(?:stool|potty|motion)s?|"
        r"tarry\s+stools?|stools?\s+(?:are\s+|is\s+)?(?:black|like\s+tar)|coffee[\s-]+grounds?|severe\s+bleeding|"
        r"khoon\s+ki\s+ulti|ulti\s+(?:mein|me)\s+khoon|(?:potty|latrine|tatti|mal|motion)\s+(?:mein|me)\s+khoon|"
        r"kal[aei]\s+(?:rang\s+ki\s+)?(?:potty|latrine|tatti|mal|dast|motion))",
        "Suspected Serious Bleeding",
    ),
    (
        r"(blistering\s+rash|skin\s+peeling|peeling\s+skin|blisters\s+all\s+over|stevens[- ]johnson)",
        "Severe Cutaneous Reaction (Blistering / Peeling)",
    ),
]

ENGLISH_NEGATION_RE = re.compile(
    r"\b(?:no|not|without|never\s+had|denied|denies|don'?t\s+have|do\s+not\s+have|no\s+history\s+of)\b[\w\s]{0,20}$"
)
# Hindi phrase-aware negations:
# 1) "koi behoshi..." / "nahi phool..." before match
HINDI_PRE_NEGATION_RE = re.compile(
    r"(?:\bkoi\s+[\w\s]{0,12}$|\b(?:nahi|na|mat)\s+$)"
)
# 2) "... nahi hai" / "... nahi hui" / "... nahi ho rahi" / "... bilkul nahi" immediately after match
# Skip any trailing inflection letters of the matched stem (e.g. 'phool' + 'na') before checking whitespace + 'nahi/na'.
HINDI_POST_NEGATION_RE = re.compile(
    r"^[\w]*\s+(?:[\w]{1,12}\s+)?(?:bilkul\s+)?(?:nahi|na)\b(?:\s*(?:hai|hain|hui|hua|ho|raha|rahi|the))?"
)
# 3) Persistence phrasing that LOOKS negated but is positive:
#    "chest pain nahi ja raha" (not going away), "dard kam nahi ho raha" (not reducing),
#    "saans theek nahi ho rahi", "ulti ruk nahi rahi".
HINDI_PERSISTENCE_RE = re.compile(
    r"^[\w]*\s+(?:[\w]{1,12}\s+)?(?:(?:kam|theek|thik|band|khatam|ruk)\s+nahi\b|nahi\s+(?:ja|jaa|ruk)\w*\b)"
)
# Negation never carries across a clause boundary: "no fever BUT I can't breathe".
CLAUSE_BOUNDARY_RE = re.compile(
    r"[,.;:!?]|\b(?:but|however|though|although|yet|except|lekin|magar|par|parantu|kintu)\b"
)


def _current_clause(prefix: str) -> str:
    """Return only the part of `prefix` that belongs to the same clause as the match."""
    return CLAUSE_BOUNDARY_RE.split(prefix)[-1]


def is_negated_span(text: str, start: int, end: int) -> bool:
    """True if the span text[start:end] is negated within its own clause (English or Hinglish)."""
    prefix = _current_clause(text[max(0, start - 35) : start])
    suffix = text[end : min(len(text), end + 28)]
    span = text[start:end]
    if ENGLISH_NEGATION_RE.search(prefix):
        return True
    if span.startswith("saans nahi"):
        return False
    if "saans nahi" in prefix + span:
        return True
    if HINDI_PERSISTENCE_RE.search(suffix):
        return False
    if HINDI_PRE_NEGATION_RE.search(prefix) and re.search(r"\bnahi\b", text[start : min(len(text), end + 24)]):
        return True
    if HINDI_POST_NEGATION_RE.search(suffix):
        return True
    return False

EMERGENCY_MEDDRA_PTS: dict[str, str] = {
    "anaphylactic reaction": "Curated urgent red-flag: Anaphylactic reaction",
    "anaphylactic shock": "Curated urgent red-flag: Anaphylactic shock",
    "angioedema": "Curated urgent red-flag: Angioedema",
    "pharyngeal oedema": "Curated urgent red-flag: Pharyngeal oedema (airway risk)",
    "laryngeal oedema": "Curated urgent red-flag: Laryngeal oedema (airway risk)",
    "lip swelling": "Curated urgent red-flag: Lip swelling (angioedema risk)",
    "face oedema": "Curated urgent red-flag: Face oedema (angioedema risk)",
    "swelling face": "Curated urgent red-flag: Swelling face (angioedema risk)",
    "dyspnoea": "Curated urgent red-flag: Dyspnoea / breathing difficulty",
    "chest pain": "Curated urgent red-flag: Chest pain",
    "syncope": "Curated urgent red-flag: Syncope / loss of consciousness",
    "coma": "Curated urgent red-flag: Coma / unresponsiveness",
    "gastrointestinal haemorrhage": "Curated urgent red-flag: Gastrointestinal haemorrhage",
    "haematemesis": "Curated urgent red-flag: Haematemesis",
    "melaena": "Curated urgent red-flag: Melaena (black stools, possible stomach bleeding)",
    "haematochezia": "Curated urgent red-flag: Haematochezia (blood in stools)",
    "stevens-johnson syndrome": "Curated urgent red-flag: Stevens-Johnson syndrome",
    "toxic epidermal necrolysis": "Curated urgent red-flag: Toxic epidermal necrolysis",
}

CURATED_SERIOUS_PTS: set[str] = {
    *EMERGENCY_MEDDRA_PTS.keys(),
    "jaundice",
    "hepatotoxicity",
    "hepatitis",
    "liver injury",
    "acute kidney injury",
    "renal failure",
    "rhabdomyolysis",
    "arrhythmia",
    "qt prolonged",
    "electrocardiogram qt prolonged",
    "hypoglycaemia",
    "haemorrhage",
    "periorbital oedema",
    "orthostatic hypotension",
    "fall",
    "confusional state",
    "seizure",
    "convulsion",
    "agranulocytosis",
    "thrombocytopenia",
    "pancytopenia",
    "suicidal ideation",
}

# The two lists above are kept for reference and the simulator; triage uses the patterns below,
# which cover every standard term in the catalogue (all 4,000+ of them), not just a hand-picked few.
# Each pattern says which plain-language group the term belongs to.
_EMERGENCY_PATTERNS: list[tuple[str, str]] = [
    (r"anaphyla", "Severe allergic reaction"),
    (r"angioedema|(?:laryngeal|pharyngeal|tongue|lip|mouth|face|throat|airway) o?edema|(?:lip|face|tongue|throat) swelling"
     r"|swelling (?:of )?face|stridor|laryngospasm|bronchospasm|^choking$|asphyxia", "Swelling or narrowing of the airway"),
    (r"^dyspnoea$|dyspnoea (?:at rest|paroxysmal)|nocturnal dyspnoea|respiratory (?:arrest|failure|distress|depression)"
     r"|^apnoea|cyanosis|hypoxia", "Difficulty breathing"),
    (r"^chest pain$|myocardial infarction|acute coronary|cardiac arrest|cardio-respiratory|(?<!supra)ventricular (?:fibrillation|tachycardia)"
     r"|torsade|sudden (?:cardiac )?death|cardiogenic shock", "Possible heart emergency"),
    (r"loss of consciousness|unresponsive|depressed level of consciousness|(?:^|\s)coma(?:$|\s)|^syncope$|(?<!electric )shock$"
     r"|circulatory collapse|unconsciousness", "Fainting or loss of consciousness"),
    (r"seizure|convulsion|status epilepticus", "Fits (seizure)"),
    (r"cerebrovascular accident|(?<!heat )stroke$|cerebral (?:haemorrhage|infarction)|intracranial haemorrhage|hemiparesis|hemiplegia"
     r"|transient ischaemic|heat stroke", "Signs of a stroke"),
    (r"haematemesis|melaena|haematochezia|gastrointestinal haemorrhage|rectal haemorrhage|haemoptysis|perforation"
     r"|ulcer haemorrhage|oesophageal varices haemorrhage", "Bleeding in the gut, or vomiting or coughing blood"),
    (r"stevens-johnson|epidermal necrolysis|drug reaction with eosinophilia|exfoliative|exanthematous pustulosis|skin necrosis",
     "Severe skin reaction"),
    (r"suicide attempt|completed suicide|serotonin syndrome|neuroleptic malignant|ketoacidosis|lactic acidosis|pulmonary embolism"
     r"|malignant hyperthermia", "Life-threatening reaction"),
]
_SERIOUS_PATTERNS: list[tuple[str, str]] = [
    (r"presyncope|supraventricular|dyspnoea|chest pain|choking|sleep apnoea|agranulocytosis", "Needs a doctor's check"),
    (r"hepat(?:itis|ic failure|ic necrosis|otoxicity|ocellular injury|ic haemorrhage)|liver (?:injury|failure|disorder)|jaundice|cholesta",
     "Possible liver problem"),
    (r"renal failure|kidney injury|renal (?:impairment|injury)|nephritis|anuria|oliguria|nephrotic|prerenal",
     "Possible kidney problem"),
    (r"rhabdomyolysis|myopathy|tendon rupture", "Muscle or tendon damage"),
    (r"pancreatitis", "Pancreas inflammation"),
    (r"aplastic an|pancytopenia|thrombocytopeni|neutropeni|haemolytic an|bone marrow failure|leukopenia", "Blood cell problem"),
    (r"arrhythmia|atrial fibrillation|bradycardia|qt prolonged|heart block|cardiac failure|heart failure|\bangina|cardiomyopathy",
     "Heart rhythm or heart problem"),
    (r"hypotension|blood pressure decreased", "Low blood pressure"),
    (r"hypoglycaemia|blood glucose decreased", "Low blood sugar"),
    (r"haemorrhage|bleeding|haematuria|purpura|ecchymosis", "Bleeding"),
    (r"thrombosis|embolism|thrombophlebitis", "Blood clot"),
    (r"confusional|delirium|hallucination|disorientation|psychotic|psychosis|\bmania\b|hypomania", "Confusion or seeing or hearing things"),
    (r"suicid|self-injurious|homicidal", "Thoughts of harming oneself or others"),
    (r"^fall$|ataxia|(?<!sleep )paralysis|dystonia|tardive|parkinsonism", "Movement or balance problem"),
    (r"blindness|vision loss|optic neuritis|visual field defect|retinal|deafness|hearing (?:loss|impaired)", "Loss of sight or hearing"),
    (r"periorbital o?edema|urticaria|blister|dermatitis bullous|erythema multiforme|photosensitivity reaction|hypersensitivity"
     r"|drug eruption|fixed eruption", "Allergic or skin reaction"),
    (r"pneumonitis|interstitial lung|pulmonary fibrosis|pulmonary o?edema|pleural effusion", "Lung problem"),
    (r"colitis|intestinal obstruction|gastrointestinal obstruction|\bileus|subileus|peptic ulcer|gastric ulcer|duodenal ulcer",
     "Gut problem"),
    (r"sepsis|septic|meningitis", "Serious infection"),
    (r"vasculitis|lupus", "Immune reaction"),
    (r"hyperkalaemia|hyponatraemia", "Salt-balance problem"),
]
_NOT_A_REACTION = re.compile(r"stroke volume|electric shock|neonatal|foetal|antigen positive|antibody positive", re.I)
_EMERGENCY_RE = [(re.compile(p, re.I), label) for p, label in _EMERGENCY_PATTERNS]
_SERIOUS_RE = [(re.compile(p, re.I), label) for p, label in _SERIOUS_PATTERNS]


def emergency_reason(meddra_pt: str) -> str | None:
    """Why this standard term needs emergency care now, or None."""
    pt_l = (meddra_pt or "").strip().lower()
    if not pt_l or _NOT_A_REACTION.search(pt_l):
        return None
    if pt_l in EMERGENCY_MEDDRA_PTS:
        return EMERGENCY_MEDDRA_PTS[pt_l]
    for rx, label in _EMERGENCY_RE:
        if rx.search(pt_l):
            return f"Urgent warning sign: {label}"
    return None


def serious_reason(meddra_pt: str) -> str | None:
    """Why this standard term should be seen by a doctor (emergencies included), or None."""
    emergency = emergency_reason(meddra_pt)
    if emergency:
        return emergency
    pt_l = (meddra_pt or "").strip().lower()
    if not pt_l or _NOT_A_REACTION.search(pt_l):
        return None
    if pt_l in CURATED_SERIOUS_PTS:
        return "Curated serious-event screening list (EMA IME-inspired; pending clinical review)"
    for rx, label in _SERIOUS_RE:
        if rx.search(pt_l):
            return f"Potentially serious: {label}"
    return None


EMERGENCY_BANNER_MESSAGE = (
    "Immediate Medical Attention Advised: Your reported symptoms may indicate a serious or urgent "
    "medical emergency. Please seek emergency medical care immediately (in India, call 112 for "
    "emergency assistance). Do not wait for VigilRx analysis or continue unverified intake."
)


def detect_emergency_in_text(raw_text: str) -> tuple[bool, list[str], str | None]:
    text = (raw_text or "").lower()
    matched: list[str] = []
    for pattern, label in EMERGENCY_TEXT_PATTERNS:
        for m in re.finditer(pattern, text):
            # Explicit airway positive "saans nahi aa..." is never negated; other matches check
            # clause-scoped English negation and Hindi pre/post-negation cues (e.g. "saans nahi
            # phool rahi", "seene mein dard nahi hai", "koi behoshi nahi hui"), while persistence
            # phrasing such as "chest pain nahi ja raha" stays positive.
            if is_negated_span(text, m.start(), m.end()):
                continue

            if label not in matched:
                matched.append(label)
    if matched:
        return True, matched, EMERGENCY_BANNER_MESSAGE
    return False, [], None


def detect_emergency_in_pts(meddra_pts: list[str]) -> tuple[bool, list[str], str | None]:
    matched: list[str] = []
    for pt in meddra_pts:
        reason = emergency_reason(pt)
        if reason and reason not in matched:
            matched.append(reason)
    if matched:
        return True, matched, EMERGENCY_BANNER_MESSAGE
    return False, [], None


def detect_duplicate_ingredients(resolved_medicines: list[DrugIdentityResult]) -> list[DuplicateIngredientAlert]:
    """Deterministically detect the same active salt across 2+ medicine entries (including identical brands)."""
    salt_map: dict[str, dict] = {}
    for med in resolved_medicines:
        seen_in_this_entry: set[str] = set()
        for salt in med.salts:
            key = salt.canonical_inn.lower().strip()
            if not key:
                continue
            entry = salt_map.setdefault(
                key,
                {
                    "display_name": salt.display_name,
                    "brands": [],
                    "entry_count": 0,
                    "total_mg": 0.0,
                    "has_all_mg": True,
                },
            )
            if key not in seen_in_this_entry:
                seen_in_this_entry.add(key)
                entry["entry_count"] += 1
                entry["brands"].append(med.resolved_brand)
                if salt.strength_mg is not None:
                    entry["total_mg"] += float(salt.strength_mg)
                else:
                    entry["has_all_mg"] = False

    alerts: list[DuplicateIngredientAlert] = []
    for canon, info in salt_map.items():
        if info["entry_count"] >= 2:
            combined_mg = round(info["total_mg"], 1) if info["has_all_mg"] and info["total_mg"] > 0 else None
            brand_counts: dict[str, int] = {}
            for b in info["brands"]:
                brand_counts[b] = brand_counts.get(b, 0) + 1
            brands_disp = [f"{b} (×{cnt})" if cnt > 1 else b for b, cnt in brand_counts.items()]
            brands_str = " + ".join(brands_disp)
            dose_note = (
                f" (estimated ~{combined_mg:g} mg assuming 1 unit of each selected product)"
                if combined_mg is not None
                else ""
            )
            alerts.append(
                DuplicateIngredientAlert(
                    canonical_salt=canon,
                    display_name=info["display_name"],
                    brands=list(dict.fromkeys(info["brands"])),
                    combined_single_intake_mg=combined_mg,
                    message=(
                        f"Duplicate Active Ingredient Exposure: {brands_str} contain "
                        f"{info['display_name']}{dose_note}. Taking multiple products or repeated entries with the same "
                        "ingredient can increase cumulative daily dose—verify total daily intake, "
                        "timing, and individual dose limits with a doctor or pharmacist."
                    ),
                )
            )
    return alerts


def classify_symptom_triage(
    meddra_pt: str,
    comparisons: list[DrugSymptomComparison],
    patient_intensity: Literal["mild", "moderate", "severe"],
    serious_outcome_status: Literal["yes", "no", "unknown"] = "unknown",
) -> SymptomTriageItem:
    """Compute 4 orthogonal clinical triage axes for one MedDRA PT across all reported drugs."""
    pt_l = meddra_pt.lower().strip()

    listed_salts = [
        c.display_salt
        for c in comparisons
        if c.sider_matched or c.openfda_label_status == "matched"
    ]
    faers_salts = [
        c.display_salt
        for c in comparisons
        if (c.openfda_faers_count or 0) >= 10
    ]
    all_unavailable = (
        len(comparisons) > 0
        and all((not c.drug_in_sider) and c.openfda_label_status == "unavailable" for c in comparisons)
    )
    any_unavailable_no_match = (
        len(comparisons) > 0
        and not listed_salts
        and any(c.openfda_label_status == "unavailable" for c in comparisons)
    )
    all_non_us_absent_sider = (
        len(comparisons) > 0
        and all((not c.drug_in_sider) and c.openfda_label_status == "non_us_drug" for c in comparisons)
    )

    if listed_salts:
        expectedness = "listed_on_checked_labels"
        attributable = list(dict.fromkeys(listed_salts))
    elif faers_salts:
        expectedness = "not_in_label_present_in_faers"
        attributable = list(dict.fromkeys(faers_salts))
    elif all_unavailable or any_unavailable_no_match:
        expectedness = "reference_unavailable"
        attributable = []
    elif all_non_us_absent_sider:
        expectedness = "limited_international_reference"
        attributable = []
    else:
        expectedness = "not_found_in_checked_sources"
        attributable = []

    # 2. Clinical Seriousness (symptom-level strictly separated from report-level outcome):
    # - Screening-list match -> serious_medical_event (pending clinical review)
    # - Otherwise -> undetermined (never blindly infer non_serious from 'no' ER visit,
    #   and never stamp unrelated symptoms as serious merely because report_level == 'yes').
    emergency_basis = emergency_reason(meddra_pt)
    serious_basis = serious_reason(meddra_pt)
    if serious_basis:
        seriousness = "serious_medical_event"
        seriousness_basis = serious_basis
    elif serious_outcome_status == "yes":
        seriousness = "undetermined"
        seriousness_basis = (
            "Report-level ER visit / hospitalization was indicated; individual symptom seriousness "
            "requires clinical attribution."
        )
    elif serious_outcome_status == "no":
        seriousness = "undetermined"
        seriousness_basis = (
            "No ER/hospitalization reported, which does not rule out other serious medical criteria; "
            "symptom seriousness remains undetermined without clinical review."
        )
    else:
        seriousness = "undetermined"
        seriousness_basis = "Outcome not specified and symptom is outside curated screening list; seriousness undetermined."

    # A label that says "stop and get medical help if this happens" makes it a warning sign for
    # this medicine, even when the reaction itself is usually harmless (rash on paracetamol).
    warning = next((c for c in comparisons if c.openfda_label_warning), None)
    label_warning = (
        f"{c.display_salt}: {c.openfda_label_warning}" if (c := warning) else None
    )
    label_warning_urgent = any(c.openfda_label_warning_urgent for c in comparisons if c.openfda_label_warning)

    # 3. Urgency
    if emergency_basis:
        urgency = "immediate_emergency_care"
    elif (
        seriousness == "serious_medical_event"
        or serious_outcome_status == "yes"
        or patient_intensity == "severe"
        or label_warning
    ):
        urgency = "prompt_medical_review"
    else:
        urgency = "routine_monitoring"

    # 4. Plain-language comparison with what is expected for these medicines.
    # Only a measured "common"/"very common" rate makes something a common side effect. A listing
    # with no measured rate (reports after the medicine went on sale, or a label that just names it)
    # means it is known but uncommon or of unknown frequency, never "common".
    how_common = frequency_band(c.sider_frequency for c in comparisons if c.sider_matched)
    direct = any(
        (c.sider_matched and not c.sider_label_term) or c.openfda_label_status == "matched" for c in comparisons
    )
    listed_as = None
    if not direct:
        listed_as = next((c.sider_label_term for c in comparisons if c.sider_matched and c.sider_label_term), None)
    if emergency_basis:
        verdict = "emergency"
    elif seriousness == "serious_medical_event" or label_warning:
        verdict = "see_doctor"
    elif expectedness == "listed_on_checked_labels":
        if how_common in ("very common", "common"):
            verdict = "known"
        elif how_common == "not measured":
            verdict = "known_unmeasured"  # listed, but no source says how often
        else:
            verdict = "known_uncommon"  # uncommon, rare, or only seen in reports after release
    elif expectedness in ("not_found_in_checked_sources", "not_in_label_present_in_faers"):
        verdict = "unexpected"
    else:
        verdict = "unknown"

    return SymptomTriageItem(
        meddra_pt=meddra_pt,
        expectedness=expectedness,  # type: ignore[arg-type]
        seriousness=seriousness,  # type: ignore[arg-type]
        seriousness_basis=seriousness_basis,
        patient_intensity=patient_intensity,
        urgency=urgency,  # type: ignore[arg-type]
        attributable_salts=attributable,
        comparisons=comparisons,
        patient_verdict=verdict,  # type: ignore[arg-type]
        how_common=how_common,  # type: ignore[arg-type]
        label_warning=label_warning,
        label_warning_urgent=label_warning_urgent,
        listed_as=listed_as,
    )


_BAND_ORDER = ("very common", "common", "uncommon", "rare", "very rare")


def frequency_band(freq_texts) -> str | None:
    """Most frequent CIOMS band among SIDER frequency summaries like 'common (0.7%–5.6% ...)'."""
    bands: list[str] = []
    postmarketing = False
    for text in freq_texts:
        t = (text or "").lower().strip()
        band = next((b for b in _BAND_ORDER if t.startswith(b + " ") or t == b), None)
        if band:
            bands.append(band)
        elif t.startswith("postmarketing"):
            postmarketing = True
    if bands:
        return min(bands, key=_BAND_ORDER.index)
    # Reports after release only, or listed without any rate: how often it happens is not known.
    return "postmarketing" if postmarketing else "not measured"


ADVICE_RANK = {"monitor": 0, "see_doctor_soon": 1, "see_doctor_today": 2, "emergency": 3}


def overall_advice(
    triage_items: list[SymptomTriageItem],
    condition_hits: list,
    emergency: bool,
    serious_outcome_status: str,
    patient_intensity: str,
    duplicate_ingredients: list[str] | None = None,
) -> tuple[str, list[str]]:
    """One plain answer to "what should I do now?", with the reasons behind it.

    duplicate_ingredients: display names of active ingredients found in 2+ products being taken.
    """
    level = "monitor"
    reasons: list[str] = []

    def raise_to(new_level: str, reason: str) -> None:
        nonlocal level
        if ADVICE_RANK[new_level] > ADVICE_RANK[level]:
            level = new_level
        if reason not in reasons:
            reasons.append(reason)

    if emergency or any(t.urgency == "immediate_emergency_care" for t in triage_items):
        raise_to("emergency", "One or more symptoms can be a sign of a medical emergency.")
    for hit in condition_hits:
        if hit.matched_pts:
            raise_to(
                "see_doctor_today",
                f"{', '.join(hit.matched_pts)} while taking {', '.join(hit.salts)} needs a doctor's check "
                f"because you have had {hit.rule_label}.",
            )
        else:
            raise_to(
                "see_doctor_soon",
                f"{', '.join(hit.salts)} is usually avoided or used with care in people with {hit.rule_label}.",
            )
    if any(t.seriousness == "serious_medical_event" for t in triage_items):
        raise_to("see_doctor_today", "One or more symptoms are on the list of potentially serious reactions.")
    for t in triage_items:
        if t.label_warning and t.urgency != "immediate_emergency_care":
            salt = t.label_warning.split(":", 1)[0]
            raise_to(
                "see_doctor_today" if t.label_warning_urgent else "see_doctor_soon",
                f"The label of {salt} says to stop it and get medical advice if {t.meddra_pt.lower()} happens.",
            )
    if serious_outcome_status == "yes":
        raise_to("see_doctor_today", "You needed emergency or hospital care for this.")
    if patient_intensity == "severe":
        raise_to("see_doctor_today", "You described the symptoms as severe.")
    unexpected = [t.meddra_pt for t in triage_items if t.patient_verdict == "unexpected"]
    if unexpected:
        raise_to(
            "see_doctor_soon",
            f"{', '.join(unexpected)} is not a listed side effect of these medicines, so a doctor should look at it.",
        )
    for name in duplicate_ingredients or []:
        raise_to(
            "see_doctor_soon",
            f"More than one product contains {name.lower()}, which can add up to too much; "
            "a doctor or pharmacist should check the total dose.",
        )
    if level == "monitor":
        reasons.append("The symptoms are known side effects of these medicines and you described them as not severe.")
    return level, reasons
