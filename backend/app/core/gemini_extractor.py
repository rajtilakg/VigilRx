from __future__ import annotations

import json
import logging
import re
import threading
import time
from collections import deque
from functools import lru_cache
from typing import Optional

from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from app.config import settings
from app.core.clinical_triage import is_negated_span
from app.core.risk_conditions import detect_condition_mentions, indication_spans
from app.core.inn_usan import LEGACY_INDIAN_BRANDS
from app.core.places import find_place_in_text
from app.core.symptom_normalizer import _load_meddra_catalog, _normalize_clinical_spelling, normalize_symptom_phrase

logger = logging.getLogger(__name__)

# In-memory cache ONLY for public preset demo examples (never persisted to SQLite;
# real patient narratives/phrases are NEVER cached on disk).
_PUBLIC_DEMO_TEXTS = {
    "i took dolo 650 and combiflam together yesterday for fever and body pain, now having severe stomach acidity and nausea.",
    "i had a stomach ulcer two years ago. i took brufen 400 yesterday for back pain and now i have stomach burning.",
    "maine pan-d aur azithral 500 liya tha, ab muh mein ajeeb metallic taste aur chakkar aa raha hai.",
    "took augmentin 625 two hours ago, now having lip swelling and difficulty breathing.",
}
_DEMO_MEM_CACHE: dict[str, dict] = {}


# --------------------------------------------------------------------------------------------
# Gemini does the reading; every decision stays deterministic.
#
# One call per narrative (text or audio) returns everything the form needs. The results are only
# suggestions: medicines are re-resolved against the local catalogue, symptoms are mapped onto the
# closed MedDRA catalogue, enum answers are validated, and triage/advice rules never use the model.
# Danger signs from the model can only ADD an emergency warning, never remove one.
# --------------------------------------------------------------------------------------------

ONSET_VALUES = {"within_hours", "1_to_7_days", "over_7_days", "before_drug", "unsure"}
INTENSITY_VALUES = {"mild", "moderate", "severe"}
DECHALLENGE_VALUES = {"improved_after_stopping", "no_change", "not_stopped", "unsure"}
SERIOUS_VALUES = {"yes", "no"}
AGE_VALUES = {"0-12", "13-25", "26-45", "46-64", "65+"}
SEX_VALUES = {"female", "male", "other"}
ROLE_VALUES = {"suspected", "concomitant", "previous"}
CONCURRENT_VALUES = {"none", "other_meds"}
CONDITION_VALUES = {"stomach_ulcer", "kidney_disease", "liver_disease", "asthma", "heart_disease", "pregnancy"}


class _AiMedicine(BaseModel):
    name: str = Field(description="Brand or generic name exactly as the person said it, spelling corrected only if obvious")
    dose_text: Optional[str] = Field(default=None, description="Strength or dose if said, e.g. '400 mg', '650'")
    active_ingredients: list[str] = Field(
        default_factory=list,
        description="International generic (INN) names of the active ingredients if you know them, e.g. Brufen -> ['ibuprofen'], Combiflam -> ['ibuprofen','paracetamol']. Empty if unsure.",
    )
    role: Optional[str] = Field(
        default=None,
        description="'suspected' if it may have caused the problem, 'concomitant' if also being taken, 'previous' if stopped before the problem began",
    )
    taken_for: Optional[str] = Field(default=None, description="Why it was taken, e.g. 'back pain', 'fever'")


class _AiSymptom(BaseModel):
    phrase: str = Field(description="The person's own words for ONE new problem, as said (any language)")
    meddra_term: str = Field(
        description="The single best MedDRA Preferred Term in British English, e.g. 'Dyspepsia', 'Nausea', 'Dizziness', 'Diarrhoea', 'Rash', 'Lip swelling', 'Dysgeusia', 'Abdominal pain upper', 'Melaena'"
    )


class _AiIntake(BaseModel):
    transcript: Optional[str] = Field(
        default=None,
        description="AUDIO ONLY: word-for-word transcript of what was said. Hindi/Hinglish in Roman script, English as English. Leave out names and phone numbers.",
    )
    medicines: list[_AiMedicine] = Field(default_factory=list)
    symptoms: list[_AiSymptom] = Field(default_factory=list)
    past_conditions: list[str] = Field(
        default_factory=list,
        description="Codes for illnesses the person has or had before this problem, ONLY from: stomach_ulcer, kidney_disease, liver_disease, asthma, heart_disease, pregnancy",
    )
    onset: Optional[str] = Field(default=None, description="within_hours | 1_to_7_days | over_7_days | before_drug | unsure")
    intensity: Optional[str] = Field(default=None, description="mild | moderate | severe, only if the person indicates it")
    dechallenge: Optional[str] = Field(
        default=None,
        description="improved_after_stopping | no_change (stopped but no better) | not_stopped (still taking) | unsure",
    )
    hospital_visit: Optional[str] = Field(default=None, description="yes | no, only if the person says whether they went to hospital/emergency")
    other_medicines: Optional[str] = Field(default=None, description="none | other_meds, only if stated")
    age_group: Optional[str] = Field(default=None, description="0-12 | 13-25 | 26-45 | 46-64 | 65+, only if age is stated")
    sex: Optional[str] = Field(default=None, description="female | male | other, only if sex/gender is clearly stated (e.g. 'my mother', '28yo man', 'pregnant')")
    city: Optional[str] = Field(default=None, description="Town or city if stated")
    state: Optional[str] = Field(default=None, description="Indian state if stated or obvious from the city")
    danger_signs: list[str] = Field(
        default_factory=list,
        description="Plain-English descriptions of any warning signs that need urgent care, e.g. 'difficulty breathing', 'swelling of lips or throat', 'black stools', 'vomiting blood', 'fainting', 'chest pain', 'seizure', 'skin peeling or blisters', 'yellow eyes'. Empty if none.",
    )


SYSTEM_PROMPT = """You fill in a medicine side-effect report form for people in India from what they type or say.
People write in English, Hindi, Hinglish (Hindi in Roman script) or mixed regional phrasing, often with spelling mistakes,
and may not know medical words. Read the whole story and extract only what is actually stated.

Medicines
- List every medicine mentioned (Indian brands like Dolo 650, Combiflam, Pan-D, Brufen, Augmentin, or generics).
- Fix obvious misspellings of well-known brands ("brufin" -> "Brufen", "dollo" -> "Dolo 650" only if 650 is said).
- Give active ingredients only when you are confident.
- role: 'suspected' for a medicine taken shortly before the problem; 'previous' only if clearly stopped before it began.

New problems (symptoms)
- Only problems that started or got worse around/after taking the medicine.
- NOT the reason the medicine was taken ("took Brufen for back pain" -> back pain is NOT a symptom).
- NOT past illnesses ("I had an ulcer years ago" -> NOT a symptom; put it in past_conditions).
- NOT things the person says they do NOT have ("no fever").
- One entry per distinct problem. Map everyday words to the precise MedDRA Preferred Term:
  stomach burning / pet mein jalan / acidity -> Dyspepsia; ulti / vomiting -> Vomiting; ji machalna / feeling like vomiting -> Nausea;
  chakkar -> Dizziness; loose motions / dast -> Diarrhoea; kali potty / black stools -> Melaena; khoon ki ulti -> Haematemesis;
  khujli -> Pruritus; daane / rash -> Rash; pitti / hives -> Urticaria; honth sujna -> Lip swelling; aankh sujna -> Periorbital oedema;
  saans phoolna / saans lene mein dikkat -> Dyspnoea; muh ka swaad kharab / metallic taste -> Dysgeusia; neend aana -> Somnolence;
  sir dard -> Headache; pet dard (upper) -> Abdominal pain upper; kamzori -> Asthenia; dil ki dhadkan tez -> Palpitations;
  limp / limping / trouble walking / langdana -> Gait disturbance; weakness or a limp feeling in one arm or leg -> Muscular weakness
  (never Asthenia or Fatigue, which mean whole-body weakness or tiredness). Sudden weakness or numbness on one side, a drooping face
  or slurred speech also goes in danger_signs.

Past illnesses (past_conditions)
- Include an illness whether it is current or past, however it is phrased ("way back", "long ago", "pehle", "kabhi", "years ago", "I am a kidney patient").
- Mouth ulcers are NOT stomach_ulcer. Use only the listed codes; ignore other illnesses.

Answers to form questions: fill onset, intensity, dechallenge, hospital_visit, other_medicines, age_group, city, state ONLY when the person says
something that answers them. 'yesterday took it, today burning' -> onset 1_to_7_days. 'still taking' -> dechallenge not_stopped.
Words like severe / bahut / unbearable -> severe; thoda / halka / slight -> mild.

danger_signs: list any warning signs that need urgent medical care. Do not invent any.

Never diagnose, never say whether a reaction is expected, never add anything that was not said. Return JSON only."""


MAP_PROMPT = """You match patients' descriptions of symptoms to medical terms.
For each item, choose the ONE candidate term that best means the same as the patient's words, or "none" if no candidate fits.
Choose only from that item's candidate list, copying the term exactly. Return JSON only."""


class _MapChoice(BaseModel):
    index: int
    term: str


class _MapResult(BaseModel):
    choices: list[_MapChoice] = Field(default_factory=list)


def _term_pattern(term: str) -> re.Pattern[str]:
    """Word-boundary regex that also works cleanly for Devanagari/non-ASCII phrases."""
    esc = re.escape(term)
    if term.isascii():
        return re.compile(rf"\b{esc}\b")
    return re.compile(rf"(?:^|(?<=[\s,;:.!?()\"'-])){esc}(?:$|(?=[\s,;:.!?()\"'-]))")


_CLAUSE_SPLIT_RE = re.compile(r"(?:[,;.\n]+|\b(?:and|aur|or|but|however|with|plus)\b|और|तथा|या|पर|लेकिन)", re.I)


@lru_cache(maxsize=2)
def _known_generic_salts(db_key: str) -> tuple[str, ...]:
    """Load indexed generic drug names (>=5 chars, non-generic English words) from knowledge.db for offline detection."""
    import sqlite3
    from app.db import get_knowledge_conn

    skip = {"water", "oxygen", "alcohol", "glucose", "iron", "zinc", "gold", "silver", "copper", "sulfur", "nitrogen"}
    try:
        with get_knowledge_conn() as conn:
            rows = conn.execute("SELECT canonical_name FROM sider_drugs").fetchall()
        out = [
            str(r["canonical_name"]).strip().lower()
            for r in rows
            if r["canonical_name"]
            and len(str(r["canonical_name"]).strip()) >= 5
            and str(r["canonical_name"]).strip().lower() not in skip
            and " " not in str(r["canonical_name"]).strip()
        ]
        return tuple(sorted(set(out), key=len, reverse=True))
    except (sqlite3.OperationalError, Exception):
        return ()


_BRAND_STRENGTH_RE = re.compile(r"\b([A-Za-z][A-Za-z-]{2,20}\s+\d{1,4}(?:\.\d+)?(?:\s*(?:mg|mcg|ml))?)\b")


def _deterministic_text_fallback(text: str) -> dict:
    """Zero-LLM fallback extraction if Gemini is disabled or unreachable."""
    t_lower = text.lower()
    t_norm = _normalize_clinical_spelling(t_lower)
    meds: list[dict[str, Optional[str]]] = []

    known_common = [
        "dolo 650", "dolo", "combiflam", "pan-d", "pan d", "augmentin 625", "augmentin",
        "incidal", "telma 40", "telma", "glycomet", "montair lc", "azithral 500",
        "crocin", "ecosprin", "atorva", "metformin", "ciprofloxacin", "ozempic", "rybelsus",
        "paracetamol", "ibuprofen", "amoxicillin", "pantoprazole", "domperidone",
        "brufen", "voveran", "zerodol", "diclofenac", "aceclofenac", "nimesulide", "disprin", "aspirin",
    ]
    for leg in LEGACY_INDIAN_BRANDS:
        for al in leg["aliases"]:  # type: ignore[attr-defined]
            if al not in known_common:
                known_common.append(str(al))

    for k in sorted(known_common, key=len, reverse=True):
        if re.search(rf"\b{re.escape(k)}\b", t_lower):
            if not any(k in (m["brand_or_name"] or "").lower() for m in meds):
                meds.append({"brand_or_name": k.title(), "dose_text": None})

    # Also detect any indexed generic ingredient (e.g., cetirizine, warfarin, amlodipine, sildenafil)
    # directly from sider_drugs, plus exact/legacy '<Brand> <strength>' mentions (e.g., Pan 40, Stamlo 5, Allegra 120).
    t_words = set(re.findall(r"[a-z]{5,}", t_lower))
    if t_words:
        for salt_nm in _known_generic_salts(str(settings.knowledge_db_path)):
            if salt_nm in t_words and not any(salt_nm in (m["brand_or_name"] or "").lower() for m in meds):
                meds.append({"brand_or_name": salt_nm.title(), "dose_text": None})

    from app.core.drug_resolver import resolve_drug_identity

    for m_bs in _BRAND_STRENGTH_RE.finditer(text):
        cand_name = re.sub(r"\s+", " ", m_bs.group(1)).strip()
        cand_l = cand_name.lower()
        if any(cand_l in (m["brand_or_name"] or "").lower() or (m["brand_or_name"] or "").lower() in cand_l for m in meds):
            continue
        # Only accept exact/legacy catalogue matches here so unknown names (e.g. Zyxqcal 500) never hijack.
        res = resolve_drug_identity(cand_name, allow_rxnorm=False)
        if res.identity_confidence in ("exact_catalogue", "legacy_supplement") and res.salts:
            meds.append({"brand_or_name": cand_name, "dose_text": None})

    # Only extract symptom clauses that genuinely match known aliases or MedDRA PTs
    # so drug-taking phrases ("Maine Pan-D liya") are never falsely emitted as symptoms.
    _, pt_lower_map, alias_map = _load_meddra_catalog()
    symptoms: list[dict[str, Optional[str]]] = []
    seen_pts: set[str] = set()
    negated_pts: set[str] = set()

    # Mentions that are not new symptoms: the reason the medicine was taken ("for back pain") and
    # past illnesses ("ulcer two years ago").
    not_symptom_spans = indication_spans(t_lower) + detect_condition_mentions(t_lower)[1]

    def _find_positive_spans(term: str, haystack: str, pt_l: str) -> list[tuple[int, int]]:
        pat = _term_pattern(term)
        hits: list[tuple[int, int]] = []
        for m in pat.finditer(haystack):
            s_i, e_i = m.start(), m.end()
            if any(a <= s_i and e_i <= b for a, b in not_symptom_spans):
                continue
            if is_negated_span(haystack, s_i, e_i):
                negated_pts.add(pt_l)
                continue
            hits.append((s_i, e_i))
        return hits

    # Longest phrases first; a shorter term inside an already matched phrase ("pain" in "sir dard" or "back pain")
    # is not a second symptom. Short Hinglish/Hindi symptom roots ("dard", "दर्द", "gas", "गैस") also qualify.
    taken: list[tuple[int, int]] = []

    def _new_mention(term: str, pt_l: str) -> bool:
        for haystack in (t_lower, t_norm) if t_norm != t_lower else (t_lower,):
            pos_hits = [
                (s_i, e_i)
                for s_i, e_i in _find_positive_spans(term, haystack, pt_l)
                if not any(a <= s_i and e_i <= b for a, b in taken)
            ]
            if pos_hits:
                taken.extend(pos_hits)
                return True
        return False

    short_ok = {"dard", "दर्द", "gas", "गैस"}
    terms = [(k, pt, True) for k, pt in alias_map.items()] + [(k, pt, False) for k, pt in pt_lower_map.items()]
    for term, pt, is_alias in sorted(terms, key=lambda x: (len(x[0]), x[2]), reverse=True):
        pt_l = pt.lower()
        if (len(term) >= 4 or (is_alias and term in short_ok)) and pt_l not in seen_pts and _new_mention(term, pt_l):
            seen_pts.add(pt_l)
            symptoms.append({"raw_phrase": term, "suggested_clinical_term": pt})

    # Clause-level rescue for slight variants ("ringing in ear", "upset stomach") when split cleanly on "aur"/"and"/","
    if len(symptoms) < 6:
        med_names_l = [str(m["brand_or_name"] or "").lower() for m in meds]
        for clause in _CLAUSE_SPLIT_RE.split(text):
            c_clean = re.sub(r"\s+", " ", clause).strip()
            if len(c_clean) < 4 or len(c_clean) > 60:
                continue
            c_l = c_clean.lower()
            if any(mn and mn in c_l for mn in med_names_l):
                continue
            if re.search(r"^(?:no|not|without|never|nahi|nahin)\b|\b(?:nahi|nahin)\b", c_l):
                continue
            pos = t_lower.find(c_l)
            if pos != -1:
                c_end = pos + len(c_l)
                if (
                    any(max(a, pos) < min(b, c_end) for a, b in not_symptom_spans)
                    or any(max(a, pos) < min(b, c_end) for a, b in taken)
                    or is_negated_span(t_lower, pos, c_end)
                ):
                    continue
            cand = normalize_symptom_phrase(c_clean)
            pt_l = cand.meddra_pt.lower()
            if (
                cand.match_method != "fallback_unmapped"
                and cand.confidence >= 0.82
                and pt_l not in seen_pts
                and pt_l not in negated_pts
            ):
                seen_pts.add(pt_l)
                symptoms.append({"raw_phrase": c_clean, "suggested_clinical_term": cand.meddra_pt})
                if len(symptoms) >= 6:
                    break

    city, state = find_place_in_text(text)
    return {
        "city_hint": city,
        "state_hint": state,
        "mode_used": "deterministic_fallback",
        "third_party_ai_used": False,
        "medicines": meds[:5],
        "symptoms": symptoms[:6],
        "onset_hint": None,
        "intensity_hint": _intensity_hint(t_lower),
        "sex_hint": _sex_hint(t_lower),
    }


_FEMALE_RE = re.compile(r"\b(?:my\s+(?:mother|mom|wife|daughter|sister|grandmother)|pregnant|pregnancy|woman|female|girl|lady)\b")
_MALE_RE = re.compile(r"\b(?:my\s+(?:father|dad|husband|son|brother|grandfather)|male|man|boy)\b")


def _sex_hint(t_lower: str) -> Optional[str]:
    f = bool(_FEMALE_RE.search(t_lower))
    m = bool(_MALE_RE.search(t_lower))
    if f and not m:
        return "female"
    if m and not f:
        return "male"
    return None


_SEVERE_RE = re.compile(
    r"\b(?:severe|severely|unbearable|terrible|very\s+bad|bahut\s+(?:zyada|tez|jyada)|bahut\b|tez\s+dard|asahniya)\b"
)
_MILD_RE = re.compile(r"\b(?:mild|slight|slightly|a\s+little|thoda|thodi|halka|halki)\b")


def _intensity_hint(t_lower: str) -> Optional[str]:
    """'severe acidity' -> severe, 'thoda chakkar' -> mild; the user can still change the answer."""
    if _SEVERE_RE.search(t_lower):
        return "severe"
    if _MILD_RE.search(t_lower):
        return "mild"
    return None


_EMPTY_RESULT = {
    "third_party_ai_used": False,
    "medicines": [],
    "symptoms": [],
    "onset_hint": None,
    "intensity_hint": None,
}
_AI_TIMEOUT_MS = 30_000


def ai_available() -> bool:
    return bool(settings.gemini_api_key)


@lru_cache(maxsize=1)
def _client() -> "genai.Client":
    return genai.Client(api_key=settings.gemini_api_key, http_options=types.HttpOptions(timeout=_AI_TIMEOUT_MS))


def _models() -> list[str]:
    return [m for m in dict.fromkeys([settings.gemini_primary_model, settings.gemini_fallback_model]) if m]


_GEMINI_LOCK = threading.Lock()
_GEMINI_GLOBAL_CALLS: deque[float] = deque()


def _consume_gemini_budget() -> bool:
    """Sliding-window global cap across all visitors so public demos never exhaust API quota."""
    limit = settings.gemini_global_limit_per_min
    if limit <= 0:
        return True
    now = time.monotonic()
    with _GEMINI_LOCK:
        while _GEMINI_GLOBAL_CALLS and (now - _GEMINI_GLOBAL_CALLS[0]) > 60.0:
            _GEMINI_GLOBAL_CALLS.popleft()
        if len(_GEMINI_GLOBAL_CALLS) >= limit:
            return False
        _GEMINI_GLOBAL_CALLS.append(now)
        return True


def _call_gemini(contents: object, system: str, schema: type[BaseModel]) -> tuple[Optional[dict], Optional[str]]:
    """Try the primary model, then the fallback. Returns (parsed JSON, model name) or (None, None)."""
    if not ai_available():
        return None, None
    if not _consume_gemini_budget():
        logger.warning("Global Gemini rate budget (%s/min) reached; falling back offline.", settings.gemini_global_limit_per_min)
        return None, None
    for model_name in _models():
        try:
            resp = _client().models.generate_content(
                model=model_name,
                contents=contents,
                config=types.GenerateContentConfig(
                    system_instruction=system,
                    response_mime_type="application/json",
                    response_schema=schema,
                    temperature=0.0,
                ),
            )
            parsed = json.loads(resp.text or "{}")
            if isinstance(parsed, dict):
                return parsed, model_name
        except Exception as exc:  # network, quota, bad JSON: try the next model, then go offline
            logger.warning("Gemini call failed on %s: %s", model_name, str(exc)[:300])
    return None, None


def _pick(value: object, allowed: set[str]) -> Optional[str]:
    v = str(value).strip().lower() if value is not None else ""
    for a in allowed:
        if v == a.lower():
            return a
    return None


def _short(value: object, limit: int = 60) -> Optional[str]:
    v = re.sub(r"\s+", " ", str(value or "")).strip()
    return v[:limit] if len(v) >= 2 else None


def _clean_ai_result(parsed: dict, mode: str) -> dict:
    """Validate every field the model returned; anything outside the allowed values is dropped."""
    meds = []
    for m in (parsed.get("medicines") or [])[:8]:
        name = _short(m.get("name"), 80) if isinstance(m, dict) else None
        if not name:
            continue
        meds.append(
            {
                "brand_or_name": name,
                "dose_text": _short(m.get("dose_text"), 40),
                "active_ingredients": [
                    i for i in (_short(x, 60) for x in (m.get("active_ingredients") or [])[:4]) if i
                ],
                "role": _pick(m.get("role"), ROLE_VALUES),
                "taken_for": _short(m.get("taken_for"), 60),
            }
        )
    symptoms = []
    for s in (parsed.get("symptoms") or [])[:10]:
        phrase = _short(s.get("phrase"), 120) if isinstance(s, dict) else None
        if phrase:
            symptoms.append({"raw_phrase": phrase, "suggested_clinical_term": _short(s.get("meddra_term"), 80)})
    return {
        "mode_used": mode,
        "third_party_ai_used": True,
        "transcript": _short(parsed.get("transcript"), 4000),
        "medicines": meds,
        "symptoms": symptoms,
        "medical_history": sorted({c for c in (_pick(x, CONDITION_VALUES) for x in parsed.get("past_conditions") or []) if c}),
        "onset_hint": _pick(parsed.get("onset"), ONSET_VALUES),
        "intensity_hint": _pick(parsed.get("intensity"), INTENSITY_VALUES),
        "dechallenge_hint": _pick(parsed.get("dechallenge"), DECHALLENGE_VALUES),
        "serious_outcome_hint": _pick(parsed.get("hospital_visit"), SERIOUS_VALUES),
        "concurrent_meds_hint": _pick(parsed.get("other_medicines"), CONCURRENT_VALUES),
        "age_group_hint": _pick(parsed.get("age_group"), AGE_VALUES),
        "sex_hint": _pick(parsed.get("sex"), SEX_VALUES),
        "city_hint": _short(parsed.get("city")),
        "state_hint": _short(parsed.get("state")),
        "danger_signs": [d for d in (_short(x, 80) for x in (parsed.get("danger_signs") or [])[:6]) if d],
    }


def extract_structured_from_text(text: str) -> dict:
    clean = re.sub(r"[ \t]+", " ", (text or "").strip())
    if not clean:
        return {"mode_used": "empty", **_EMPTY_RESULT}

    c_lower = re.sub(r"\s+", " ", clean.lower())
    if c_lower in _DEMO_MEM_CACHE:
        return _DEMO_MEM_CACHE[c_lower]

    parsed, model = _call_gemini(clean, SYSTEM_PROMPT, _AiIntake)
    if parsed is None:
        result = _deterministic_text_fallback(clean)
        result["ai_failed"] = ai_available()
        return result
    result = _clean_ai_result(parsed, f"gemini:{model}")
    result["transcript"] = None  # text input: the person's own text is the transcript
    if c_lower in _PUBLIC_DEMO_TEXTS:
        _DEMO_MEM_CACHE[c_lower] = result
    return result


def extract_structured_from_audio(audio_bytes: bytes, mime_type: str) -> dict:
    """Transcribe and extract in one call. Audio is processed in memory and never stored."""
    if not ai_available() or not audio_bytes:
        return {"mode_used": "audio_unavailable_use_manual", **_EMPTY_RESULT}
    part = types.Part.from_bytes(data=audio_bytes, mime_type=(mime_type or "audio/webm").split(";")[0])
    parsed, model = _call_gemini(
        [
            "This is a recording of a person describing a problem after taking medicine. "
            "First write the transcript, then fill in the form fields from it.",
            part,
        ],
        SYSTEM_PROMPT,
        _AiIntake,
    )
    if parsed is None:
        return {"mode_used": "audio_failed_use_manual", **_EMPTY_RESULT}
    return _clean_ai_result(parsed, f"gemini_audio:{model}")


def map_symptoms_with_ai(items: list[tuple[str, list[str]]]) -> dict[int, str]:
    """For phrases the local matcher could not place, let Gemini choose from local candidates.

    items: (patient phrase, candidate MedDRA terms). Returns {item index: chosen term}; a choice
    outside that item's candidates is ignored, so the model can never invent a term.
    """
    if not items or not ai_available():
        return {}
    prompt = "\n".join(
        f"{i}. Patient said: \"{phrase}\"\n   Candidates: {json.dumps(cands)}" for i, (phrase, cands) in enumerate(items)
    )
    parsed, _ = _call_gemini(prompt, MAP_PROMPT, _MapResult)
    out: dict[int, str] = {}
    for ch in (parsed or {}).get("choices") or []:
        try:
            idx, term = int(ch.get("index")), str(ch.get("term") or "").strip()
        except (TypeError, ValueError, AttributeError):
            continue
        if 0 <= idx < len(items):
            match = next((c for c in items[idx][1] if c.lower() == term.lower()), None)
            if match:
                out[idx] = match
    return out


class _MedicineGuess(BaseModel):
    corrected_name: Optional[str] = Field(default=None, description="The medicine name as normally spelled, if you recognise it")
    active_ingredients: list[str] = Field(default_factory=list, description="Generic (INN) names of its active ingredients")


def guess_medicine(name: str) -> Optional[dict]:
    """For a medicine name the local catalogue does not know (often a misspelling), ask Gemini what
    it is. The answer is only used if it then resolves in the local catalogue."""
    clean = _short(name, 80)
    if not clean or not ai_available():
        return None
    parsed, _ = _call_gemini(
        f"Medicine name typed by a person in India: \"{clean}\"",
        "Identify the medicine (Indian or international brand, or generic). Correct obvious misspellings. "
        "If you do not recognise it, return nulls and an empty list. Never guess wildly. Return JSON only.",
        _MedicineGuess,
    )
    if not parsed:
        return None
    ingredients = [i for i in (_short(x, 60) for x in (parsed.get("active_ingredients") or [])[:4]) if i]
    corrected = _short(parsed.get("corrected_name"), 80)
    if not corrected and not ingredients:
        return None
    return {"corrected_name": corrected, "active_ingredients": ingredients}


# --------------------------------------------------------------------------------------------
# Photo of a medicine strip or box: read ONLY the printed medicine name, composition and strength.
# The image is passed to Gemini in memory and never stored; what comes back is only a suggestion
# that is re-resolved against the local catalogue and always confirmed by the person.
# --------------------------------------------------------------------------------------------

STRIP_IMAGE_MIME_TYPES = {"image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"}


class _StripItem(BaseModel):
    brand_name: Optional[str] = Field(
        default=None, description="Medicine brand name exactly as printed, e.g. 'Combiflam', 'Dolo 650', 'Pan-D'"
    )
    composition: Optional[str] = Field(
        default=None,
        description="Active ingredients as printed, e.g. 'Ibuprofen IP 400 mg + Paracetamol IP 325 mg'",
    )
    strength: Optional[str] = Field(default=None, description="Strength as printed if separate, e.g. '650 mg'")


class _StripRead(BaseModel):
    is_medicine_pack: bool = Field(description="True only if the photo shows a medicine strip, blister, bottle or box")
    medicines: list[_StripItem] = Field(default_factory=list)


STRIP_PROMPT = """You read photos of medicine strips, blister packs, bottles and boxes sold in India.
Return ONLY what is printed about the medicine itself: the brand name, the composition (active ingredients
with their strengths) and the strength. Copy the words as printed; fix only obvious OCR-style errors.

Never return anything else: no batch or lot number, no expiry or manufacturing date, no price, no
manufacturer address, no barcode, and never any handwriting, person's name, phone number or prescription
details. If the photo is not a medicine pack, or the printing cannot be read, set is_medicine_pack to
false or return an empty list. Never guess a medicine that is not visibly printed. Return JSON only."""


def read_medicine_strip(image_bytes: bytes, mime_type: str) -> dict:
    """Read printed medicine name/composition/strength from a photo. Nothing is stored or logged.

    Returns {"status": ok|unreadable|ai_unavailable|ai_failed, "medicines": [...], "model": ...}.
    """
    if not ai_available():
        return {"status": "ai_unavailable", "medicines": []}
    if not image_bytes:
        return {"status": "unreadable", "medicines": []}
    part = types.Part.from_bytes(data=image_bytes, mime_type=mime_type)
    parsed, model = _call_gemini(
        ["Read the medicine name, composition and strength printed on this pack.", part],
        STRIP_PROMPT,
        _StripRead,
    )
    if parsed is None:
        return {"status": "ai_failed", "medicines": []}
    meds = []
    for m in (parsed.get("medicines") or [])[:6]:
        if not isinstance(m, dict):
            continue
        item = {
            "brand_name": _short(m.get("brand_name"), 80),
            "composition": _short(m.get("composition"), 200),
            "strength": _short(m.get("strength"), 40),
        }
        if item["brand_name"] or item["composition"]:
            meds.append(item)
    if not meds or parsed.get("is_medicine_pack") is False:
        return {"status": "unreadable", "medicines": [], "model": model}
    return {"status": "ok", "medicines": meds, "model": model}
