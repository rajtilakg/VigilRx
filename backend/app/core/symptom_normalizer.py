from __future__ import annotations

import re
from functools import lru_cache
from typing import Optional

from rapidfuzz import fuzz, process

from app.db import get_knowledge_conn
from app.schemas import SymptomCandidate


# Comprehensive lay English, Hinglish, and Devanagari aliases merged into the catalog at load time
# (only entries whose target MedDRA PT exists in the active catalog are kept, so minimal test DBs stay clean).
EXTRA_SYMPTOM_ALIASES: dict[str, str] = {
    # Nasal / ENT / Respiratory
    "runny nose": "Rhinorrhoea",
    "running nose": "Rhinorrhoea",
    "watery nose": "Rhinorrhoea",
    "nasal discharge": "Rhinorrhoea",
    "rhinorrhea": "Rhinorrhoea",
    "naak behna": "Rhinorrhoea",
    "naak beh rahi": "Rhinorrhoea",
    "naak beh rahi hai": "Rhinorrhoea",
    "naak se paani": "Rhinorrhoea",
    "नाक बहना": "Rhinorrhoea",
    "नाक बह रही": "Rhinorrhoea",
    "stuffy nose": "Nasal congestion",
    "blocked nose": "Nasal congestion",
    "congested nose": "Nasal congestion",
    "naak band": "Nasal congestion",
    "नाक बंद": "Nasal congestion",
    "sneezing": "Sneezing",
    "chheenk": "Sneezing",
    "छींक": "Sneezing",
    "sore throat": "Oropharyngeal pain",
    "throat pain": "Oropharyngeal pain",
    "gala kharab": "Oropharyngeal pain",
    "गला खराब": "Oropharyngeal pain",
    "trouble breathing": "Dyspnoea",
    "difficulty breathing": "Dyspnoea",
    "saans lene mein takleef": "Dyspnoea",
    "सांस लेने में तकलीफ": "Dyspnoea",
    "fainting": "Syncope",
    "passed out": "Syncope",
    "vomiting blood": "Haematemesis",
    "black tarry stools": "Melaena",
    "black stools": "Melaena",
    "throat ache": "Oropharyngeal pain",
    "gale mein dard": "Oropharyngeal pain",
    "गले में दर्द": "Oropharyngeal pain",
    "gale mein kharash": "Throat irritation",
    "गले में खराश": "Throat irritation",
    "cold": "Nasopharyngitis",
    "common cold": "Nasopharyngitis",
    "jukham": "Nasopharyngitis",
    "zukaam": "Nasopharyngitis",
    "जुकाम": "Nasopharyngitis",
    "सर्दी": "Nasopharyngitis",
    "खांसी": "Cough",
    "खाँसी": "Cough",
    "सांस फूलना": "Dyspnoea",
    "साँस फूलना": "Dyspnoea",
    "साँस लेने में तकलीफ": "Dyspnoea",
    "सांस लेने में दिक्कत": "Dyspnoea",
    "ear pain": "Ear pain",
    "earache": "Ear pain",
    "kaan mein dard": "Ear pain",
    "कान में दर्द": "Ear pain",
    "nosebleed": "Epistaxis",
    "bleeding nose": "Epistaxis",
    "nakseer": "Epistaxis",
    # GI / Stomach
    "upset stomach": "Dyspepsia",
    "stomach upset": "Dyspepsia",
    "stomach acidity": "Dyspepsia",
    "acidity": "Dyspepsia",
    "heartburn": "Dyspepsia",
    "jalan": "Dyspepsia",
    "stomach burning": "Dyspepsia",
    "stomach is burning": "Dyspepsia",
    "stomach burns": "Dyspepsia",
    "burning stomach": "Dyspepsia",
    "pet mein jalan": "Dyspepsia",
    "pet me jalan": "Dyspepsia",
    "पेट में जलन": "Dyspepsia",
    "एसिडिटी": "Dyspepsia",
    "stomach ache": "Abdominal pain",
    "stomach pain": "Abdominal pain",
    "tummy pain": "Abdominal pain",
    "belly pain": "Abdominal pain",
    "pet dard": "Abdominal pain",
    "pet mein dard": "Abdominal pain",
    "पेट दर्द": "Abdominal pain",
    "पेट में दर्द": "Abdominal pain",
    "loose motion": "Diarrhoea",
    "loose motions": "Diarrhoea",
    "dast": "Diarrhoea",
    "दस्त": "Diarrhoea",
    "ulti": "Vomiting",
    "throwing up": "Vomiting",
    "puking": "Vomiting",
    "उल्टी": "Vomiting",
    "ji machlana": "Nausea",
    "जी मिचलाना": "Nausea",
    "constipation": "Constipation",
    "kabz": "Constipation",
    "कब्ज": "Constipation",
    "कब्ज़": "Constipation",
    "पेट फूलना": "Abdominal distension",
    "gas": "Flatulence",
    "गैस": "Flatulence",
    "मुंह में छाले": "Mouth ulceration",
    "मुँह में छाले": "Mouth ulceration",
    # Limb weakness & gait disturbance (never whole-body Asthenia)
    "limp": "Gait disturbance",
    "limping": "Gait disturbance",
    "limp on my leg": "Gait disturbance",
    "limp in my leg": "Gait disturbance",
    "trouble walking": "Gait disturbance",
    "langdana": "Gait disturbance",
    "leg weakness": "Muscular weakness",
    "pair mein kamzori": "Muscular weakness",
    "pairon mein kamzori": "Muscular weakness",
    "kamzori": "Asthenia",
    "weakness": "Asthenia",
    "कमजोरी": "Asthenia",
    "कमज़ोरी": "Asthenia",
    "thakan": "Fatigue",
    "tiredness": "Fatigue",
    "थकान": "Fatigue",
    # Eyes / Ears / Neuro
    "blurry eyesight": "Vision blurred",
    "blurred eyesight": "Vision blurred",
    "fuzzy vision": "Vision blurred",
    "poor vision": "Vision blurred",
    "धुंधला दिखना": "Vision blurred",
    "ringing in ear": "Tinnitus",
    "ringing in the ears": "Tinnitus",
    "ear ringing": "Tinnitus",
    "buzzing in ear": "Tinnitus",
    "buzzing in ears": "Tinnitus",
    "कान बजना": "Tinnitus",
    "sir dard": "Headache",
    "sir mein dard": "Headache",
    "सिर दर्द": "Headache",
    "सिरदर्द": "Headache",
    "चक्कर": "Dizziness",
    "चक्कर आना": "Dizziness",
    "बेहोशी": "Syncope",
    "नींद आना": "Somnolence",
    "नींद न आना": "Insomnia",
    "seizure": "Convulsion",
    "seizures": "Convulsion",
    "fits": "Convulsion",
    "convulsions": "Convulsion",
    "daura": "Convulsion",
    "दौरा": "Convulsion",
    # General / Skin / Musculoskeletal
    "fever": "Body temperature increased",
    "high fever": "Hyperpyrexia",
    "high temperature": "Hyperpyrexia",
    "bukhar": "Body temperature increased",
    "bukhaar": "Body temperature increased",
    "बुखार": "Body temperature increased",
    "chills": "Chills",
    "shivering": "Chills",
    "thand lagna": "Chills",
    "ठंड लगना": "Chills",
    "कमज़ोरी": "Asthenia",
    "thakan": "Fatigue",
    "थकान": "Fatigue",
    "body pain": "Myalgia",
    "बदन दर्द": "Myalgia",
    "kamar dard": "Back pain",
    "कमर दर्द": "Back pain",
    "जोड़ों में दर्द": "Arthralgia",
    "pair mein sujan": "Oedema peripheral",
    "पैरों में सूजन": "Oedema peripheral",
    "chehre par sujan": "Face oedema",
    "होंठ सूजना": "Lip swelling",
    "खुजली": "Pruritus",
    "दाने": "Rash",
    "चकत्ते": "Rash",
    "पित्ती": "Urticaria",
    "पसीना": "Hyperhidrosis",
    "सीने में दर्द": "Chest pain",
    "पीलिया": "Jaundice",
    "बाल झड़ना": "Alopecia",
    "red eyes": "Ocular hyperaemia",
    "watery eyes": "Lacrimation increased",
    "dard": "Pain",
    "दर्द": "Pain",
}

_SHORT_VALID_ALIASES = {"dard", "दर्द", "gas", "गैस"}


def _normalize_clinical_spelling(text: str) -> str:
    """Convert common US clinical spellings to SIDER/MedDRA British English stems."""
    s = (text or "").lower()
    s = re.sub(r"rrhea\b", "rrhoea", s)
    s = re.sub(r"(?<!angio)(?<!o)edema\b", "oedema", s)
    s = s.replace("hemorrhag", "haemorrhag").replace("hematemesis", "haematemesis")
    s = s.replace("hematuria", "haematuria").replace("hematochezia", "haematochezia")
    s = s.replace("hemoglobin", "haemoglobin").replace("hypoglycemia", "hypoglycaemia")
    s = s.replace("hyperglycemia", "hyperglycaemia").replace("hypokalemia", "hypokalaemia")
    s = s.replace("hyponatremia", "hyponatraemia").replace("dyspnea", "dyspnoea")
    s = s.replace("apnea", "apnoea").replace("orthopnea", "orthopnoea")
    s = s.replace("anemia", "anaemia").replace("leukemia", "leukaemia")
    s = s.replace("esophag", "oesophag").replace("pediatr", "paediatr")
    s = s.replace("gynec", "gynaec").replace("fetal", "foetal")
    return s


@lru_cache(maxsize=1)
def _load_meddra_catalog() -> tuple[list[str], dict[str, str], dict[str, str]]:
    """Load canonical SIDER MedDRA PTs and curated aliases from knowledge.db."""
    with get_knowledge_conn() as conn:
        pt_rows = conn.execute(
            "SELECT meddra_pt, meddra_pt_lower FROM meddra_terms ORDER BY sider_drug_count DESC"
        ).fetchall()
        alias_rows = conn.execute("SELECT alias_lower, meddra_pt FROM symptom_aliases").fetchall()

    pts = [str(r["meddra_pt"]) for r in pt_rows]
    pt_lower_map = {str(r["meddra_pt_lower"]): str(r["meddra_pt"]) for r in pt_rows}
    alias_map = {str(r["alias_lower"]): str(r["meddra_pt"]) for r in alias_rows}
    for k, target_pt in EXTRA_SYMPTOM_ALIASES.items():
        if k not in alias_map:
            canon = pt_lower_map.get(target_pt.lower())
            if canon:
                alias_map[k] = canon
    return pts, pt_lower_map, alias_map


def search_meddra_terms(query: str, limit: int = 12) -> list[str]:
    pts, pt_lower_map, alias_map = _load_meddra_catalog()
    q = re.sub(r"\s+", " ", (query or "").strip().lower())
    if not q:
        return pts[:limit]
    q_uk = _normalize_clinical_spelling(q)
    queries = [q] if q_uk == q else [q, q_uk]
    pt_rank = {pt: idx for idx, pt in enumerate(pts)}

    results: list[str] = []

    def _add(pt: str) -> None:
        if pt not in results:
            results.append(pt)

    # 1. Exact alias or MedDRA PT matches
    for variant in queries:
        if variant in alias_map:
            _add(alias_map[variant])
        if variant in pt_lower_map:
            _add(pt_lower_map[variant])
    if len(results) >= limit:
        return results[:limit]

    # 2. Prefix matches on curated aliases & canonical MedDRA PTs
    alias_prefix = sorted(
        (
            (pt, len(k), pt_rank.get(pt, 99999))
            for k, pt in alias_map.items()
            if any(k.startswith(v) for v in queries)
        ),
        key=lambda x: (x[1], x[2]),
    )
    for pt, _, _ in alias_prefix:
        _add(pt)
        if len(results) >= limit:
            return results[:limit]

    for pt in pts:
        pt_l = pt.lower()
        if any(pt_l.startswith(v) for v in queries):
            _add(pt)
            if len(results) >= limit:
                return results[:limit]

    # 3. Substring / multi-token containment across aliases & MedDRA PTs
    tokens = [t for t in q.split() if len(t) >= 2]
    tokens_uk = [t for t in q_uk.split() if len(t) >= 2]
    token_sets = [tokens] if tokens_uk == tokens else [tokens, tokens_uk]

    for k, pt in sorted(alias_map.items(), key=lambda kv: (len(kv[0]), pt_rank.get(kv[1], 99999))):
        if any(v in k for v in queries) or any(tset and all(t in k for t in tset) for tset in token_sets):
            _add(pt)
            if len(results) >= limit:
                return results[:limit]

    for pt in pts:
        pt_l = pt.lower()
        if any(v in pt_l for v in queries) or any(tset and all(t in pt_l for t in tset) for tset in token_sets):
            _add(pt)
            if len(results) >= limit:
                return results[:limit]

    # 4. Threshold-gated fuzzy matching across BOTH alias keys and MedDRA PTs
    scored: list[tuple[float, int, str]] = []
    alias_keys = list(alias_map.keys())
    for ak, score, _ in process.extract(q, alias_keys, scorer=fuzz.token_sort_ratio, limit=12):
        if float(score) >= 72.0:
            pt = alias_map[ak]
            scored.append((float(score), pt_rank.get(pt, 99999), pt))
    for m_pt, score, _ in process.extract(q_uk, pts, scorer=fuzz.token_sort_ratio, limit=limit * 2):
        if float(score) >= 72.0:
            scored.append((float(score), pt_rank.get(m_pt, 99999), m_pt))
    scored.sort(key=lambda x: (-round(x[0], 1), x[1]))
    for _, _, pt in scored:
        _add(pt)
        if len(results) >= limit:
            break
    return results[:limit]


# Weakness in one arm or leg is focal (a nerve, muscle or stroke problem), not whole-body weakness or
# tiredness, so it must never be matched to Asthenia/Fatigue and compared against those label rates.
_LIMB_RE = re.compile(
    r"\b(?:legs?|arms?|hands?|foot|feet|thighs?|knees?|ankles?|shoulders?|limbs?|pair|pairon|paon|paaon|taang\w*|haath|baazu|bazu)\b",
    re.I,
)
_WHOLE_BODY_WEAKNESS = {"asthenia", "fatigue", "malaise", "lethargy"}


def limb_guard(raw_phrase: str, meddra_pt: str) -> str:
    """'weakness in my leg' -> Muscular weakness, even if an alias or the AI said Asthenia/Fatigue."""
    if meddra_pt.lower() in _WHOLE_BODY_WEAKNESS and _LIMB_RE.search(raw_phrase or ""):
        return "Muscular weakness"
    return meddra_pt


def normalize_symptom_phrase(phrase: str, suggested_clinical_term: Optional[str] = None) -> SymptomCandidate:
    """Deterministically map a symptom phrase onto the closed SIDER MedDRA PT catalog."""
    cand = _normalize_symptom_phrase(phrase, suggested_clinical_term)
    guarded = limb_guard(cand.raw_phrase, cand.meddra_pt)
    if guarded != cand.meddra_pt:
        alts = [cand.meddra_pt, *[a for a in cand.alternatives if a not in (cand.meddra_pt, guarded)]][:3]
        return cand.model_copy(
            update={"meddra_pt": guarded, "confidence": 0.9, "match_method": "limb_weakness_rule", "alternatives": alts}
        )
    return cand


def _normalize_symptom_phrase(phrase: str, suggested_clinical_term: Optional[str] = None) -> SymptomCandidate:
    pts, pt_lower_map, alias_map = _load_meddra_catalog()
    raw_clean = re.sub(r"\s+", " ", (phrase or "").strip())
    q_lower = raw_clean.lower()

    # 1. Exact MedDRA PT match on raw phrase
    if q_lower in pt_lower_map:
        canonical = pt_lower_map[q_lower]
        return SymptomCandidate(
            raw_phrase=raw_clean,
            meddra_pt=canonical,
            confidence=1.0,
            match_method="exact_meddra_pt",
            alternatives=search_meddra_terms(raw_clean, limit=4)[1:4],
        )

    # 2. Exact or substring match against curated patient/Hinglish alias map
    if q_lower in alias_map:
        canonical = alias_map[q_lower]
        alts = [t for t in search_meddra_terms(canonical, limit=4) if t != canonical][:3]
        return SymptomCandidate(
            raw_phrase=raw_clean,
            meddra_pt=canonical,
            confidence=0.95,
            match_method="curated_clinical_alias",
            alternatives=alts,
        )

    for alias_k, alias_pt in sorted(alias_map.items(), key=lambda kv: len(kv[0]), reverse=True):
        if len(alias_k) >= 5 and re.search(rf"\b{re.escape(alias_k)}\b", q_lower):
            alts = [t for t in search_meddra_terms(alias_pt, limit=4) if t != alias_pt][:3]
            return SymptomCandidate(
                raw_phrase=raw_clean,
                meddra_pt=alias_pt,
                confidence=0.9,
                match_method="curated_alias_phrase",
                alternatives=alts,
            )

    # 3. If an upstream translator suggested a clinical term, validate it strictly against closed MedDRA catalog
    if suggested_clinical_term:
        sugg_l = suggested_clinical_term.strip().lower()
        if sugg_l in pt_lower_map:
            canonical = pt_lower_map[sugg_l]
            alts = [t for t in search_meddra_terms(canonical, limit=4) if t != canonical][:3]
            return SymptomCandidate(
                raw_phrase=raw_clean,
                meddra_pt=canonical,
                confidence=0.88,
                match_method="translator_plus_meddra_exact",
                alternatives=alts,
            )
        if sugg_l in alias_map:
            canonical = alias_map[sugg_l]
            alts = [t for t in search_meddra_terms(canonical, limit=4) if t != canonical][:3]
            return SymptomCandidate(
                raw_phrase=raw_clean,
                meddra_pt=canonical,
                confidence=0.84,
                match_method="translator_plus_alias",
                alternatives=alts,
            )

    # 4. Deterministic fuzzy + prevalence-weighted matching over closed MedDRA PTs & lay aliases
    probe = suggested_clinical_term.strip() if suggested_clinical_term else raw_clean
    probe_norm = _normalize_clinical_spelling(probe)
    probe_clean = re.sub(
        r"\b(feeling|very|severe|bad|mild|moderate|extreme|sudden|passing|getting|having|some|a|lot|of|in|on|the)\b",
        " ",
        probe_norm,
    )
    probe_clean = re.sub(r"\s+", " ", probe_clean).strip() or probe_norm

    if probe_clean in pt_lower_map:
        canonical = pt_lower_map[probe_clean]
        return SymptomCandidate(
            raw_phrase=raw_clean,
            meddra_pt=canonical,
            confidence=0.92,
            match_method="cleaned_meddra_exact",
            alternatives=[t for t in search_meddra_terms(canonical, limit=4) if t != canonical][:3],
        )

    if probe_clean in alias_map:
        canonical = alias_map[probe_clean]
        return SymptomCandidate(
            raw_phrase=raw_clean,
            meddra_pt=canonical,
            confidence=0.9,
            match_method="cleaned_alias_exact",
            alternatives=[t for t in search_meddra_terms(canonical, limit=4) if t != canonical][:3],
        )

    # Check if any single token in probe_clean is itself a direct high-prevalence MedDRA PT
    for tok in probe_clean.split():
        if len(tok) >= 4 and tok in pt_lower_map:
            canonical = pt_lower_map[tok]
            return SymptomCandidate(
                raw_phrase=raw_clean,
                meddra_pt=canonical,
                confidence=0.89,
                match_method="token_exact_meddra_pt",
                alternatives=[t for t in search_meddra_terms(canonical, limit=4) if t != canonical][:3],
            )

    # Fuzzy match against curated lay aliases before clinical PTs (so "ringing in ear" -> Tinnitus, "blurry eyesight" -> Vision blurred)
    alias_keys = list(alias_map.keys())
    alias_hits = [
        (ak, float(score))
        for ak, score, _ in process.extract(q_lower, alias_keys, scorer=fuzz.token_sort_ratio, limit=6)
        if float(score) >= 82.0
    ]
    if alias_hits:
        alias_hits.sort(key=lambda x: -x[1])
        canonical = alias_map[alias_hits[0][0]]
        alts = list(dict.fromkeys(alias_map[ak] for ak, _ in alias_hits if alias_map[ak] != canonical))[:3]
        return SymptomCandidate(
            raw_phrase=raw_clean,
            meddra_pt=canonical,
            confidence=round(min(0.88, alias_hits[0][1] / 100.0), 2),
            match_method="fuzzy_alias_match",
            alternatives=alts or [t for t in search_meddra_terms(canonical, limit=4) if t != canonical][:3],
        )

    # Prevalence index (pts is already ordered by sider_drug_count DESC)
    pt_rank = {pt: idx for idx, pt in enumerate(pts)}
    min_pt_len = max(4, int(len(probe_clean) * 0.45))
    matches = process.extract(probe_clean, pts, scorer=fuzz.token_sort_ratio, limit=25)
    filtered_matches = [
        m for m in matches if float(m[1]) >= 72.0 and len(m[0]) >= min_pt_len
    ]
    if filtered_matches:
        # Break near-ties by clinical prevalence in SIDER + shorter canonical term
        ranked = sorted(
            filtered_matches,
            key=lambda m: (-round(float(m[1]) / 3.0), pt_rank.get(m[0], 9999), len(m[0])),
        )
        best_pt, best_score, _ = ranked[0]
        alts = [m[0] for m in ranked[1:4]]
        return SymptomCandidate(
            raw_phrase=raw_clean,
            meddra_pt=best_pt,
            confidence=round(min(0.86, float(best_score) / 100.0), 2),
            match_method="fuzzy_meddra_prevalence",
            alternatives=alts,
        )

    fallback_alts = [m[0] for m in process.extract(probe_clean, pts, scorer=fuzz.token_set_ratio, limit=3)]
    return SymptomCandidate(
        raw_phrase=raw_clean,
        meddra_pt="Adverse event",
        confidence=0.3,
        match_method="fallback_unmapped",
        alternatives=fallback_alts or pts[:3],
    )
