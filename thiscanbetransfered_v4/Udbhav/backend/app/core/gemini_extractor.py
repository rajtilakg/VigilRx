from __future__ import annotations

import json
import logging
import re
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
from app.core.symptom_normalizer import _load_meddra_catalog

logger = logging.getLogger(__name__)

# In-memory cache ONLY for public preset demo examples (never persisted to SQLite;
# real patient narratives/phrases are NEVER cached on disk).
_PUBLIC_DEMO_TEXTS = {
    "i took dolo 650 and combiflam together yesterday for fever and body pain, now having severe stomach acidity and nausea.",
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
  sir dard -> Headache; pet dard (upper) -> Abdominal pain upper; kamzori -> Asthenia; dil ki dhadkan tez -> Palpitations.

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


def _deterministic_text_fallback(text: str) -> dict:
    """Zero-LLM fallback extraction if Gemini is disabled or unreachable."""
    t_lower = text.lower()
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

    # Only extract symptom clauses that genuinely match known aliases or MedDRA PTs
    # so drug-taking phrases ("Maine Pan-D liya") are never falsely emitted as symptoms.
    _, pt_lower_map, alias_map = _load_meddra_catalog()
    symptoms: list[dict[str, Optional[str]]] = []
    seen_pts: set[str] = set()

    # Mentions that are not new symptoms: the reason the medicine was taken ("for back pain") and
    # past illnesses ("ulcer two years ago").
    not_symptom_spans = indication_spans(t_lower) + detect_condition_mentions(t_lower)[1]

    def _mentioned_positively(term: str) -> bool:
        # Skip clause-negated mentions ("I had no chest pain") so they never become symptoms.
        return any(
            not is_negated_span(t_lower, m.start(), m.end())
            and not any(a <= m.start() and m.end() <= b for a, b in not_symptom_spans)
            for m in re.finditer(rf"\b{re.escape(term)}\b", t_lower)
        )

    # Longest phrases first; a shorter term inside an already matched phrase ("pain" in "back pain")
    # is not a second symptom. Four-letter terms count too ("rash", "fall", "coma").
    taken: list[tuple[int, int]] = []

    def _new_mention(term: str) -> bool:
        spans = [
            (m.start(), m.end())
            for m in re.finditer(rf"\b{re.escape(term)}\b", t_lower)
            if not any(a <= m.start() and m.end() <= b for a, b in taken)
        ]
        if spans and _mentioned_positively(term):
            taken.extend(spans)
            return True
        return False

    terms = [(k, pt, True) for k, pt in alias_map.items()] + [(k, pt, False) for k, pt in pt_lower_map.items()]
    for term, pt, _ in sorted(terms, key=lambda x: (len(x[0]), x[2]), reverse=True):
        if len(term) >= 4 and pt.lower() not in seen_pts and _new_mention(term):
            seen_pts.add(pt.lower())
            symptoms.append({"raw_phrase": term, "suggested_clinical_term": pt})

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
    }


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


def _call_gemini(contents: object, system: str, schema: type[BaseModel]) -> tuple[Optional[dict], Optional[str]]:
    """Try the primary model, then the fallback. Returns (parsed JSON, model name) or (None, None)."""
    if not ai_available():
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
