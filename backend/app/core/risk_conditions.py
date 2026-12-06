"""Past illnesses that change how a reported symptom should be read.

A small, deliberately conservative rule table: well-known medicine-class x condition pairs where a
symptom that would otherwise be a routine, expected side effect becomes a reason to see a doctor
(e.g. stomach burning on ibuprofen in someone who has had a stomach ulcer). Curated from standard
label contraindications/warnings; pending clinical review like the other curated lists.

Conditions are fixed codes (never free text) so nothing identifying is sent or stored.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Literal

ConditionCode = Literal[
    "stomach_ulcer", "kidney_disease", "liver_disease", "asthma", "heart_disease", "pregnancy"
]
CONDITION_CODES: tuple[str, ...] = (
    "stomach_ulcer", "kidney_disease", "liver_disease", "asthma", "heart_disease", "pregnancy"
)

CONDITION_LABELS: dict[str, str] = {
    "stomach_ulcer": "stomach ulcer or stomach bleeding",
    "kidney_disease": "kidney disease",
    "liver_disease": "liver disease",
    "asthma": "asthma",
    "heart_disease": "heart disease or heart failure",
    "pregnancy": "pregnancy",
}

# Painkillers of the NSAID group (incl. aspirin), by canonical INN as resolve_inn_usan returns it.
NSAIDS: frozenset[str] = frozenset({
    "ibuprofen", "diclofenac", "aceclofenac", "naproxen", "ketorolac", "piroxicam", "meloxicam",
    "lornoxicam", "etoricoxib", "celecoxib", "indomethacin", "indometacin", "nimesulide",
    "mefenamic acid", "ketoprofen", "dexketoprofen", "flurbiprofen", "etodolac", "aspirin",
    "acetylsalicylic acid", "tenoxicam",
})


@dataclass(frozen=True)
class ConditionRule:
    rule_id: str
    condition: str
    salts: frozenset[str]
    group_label: str  # plain words for the medicine group
    why: str  # plain-language reason
    related_pts: frozenset[str]  # lower-case MedDRA PTs that point at this risk
    go_now_if: tuple[str, ...]  # warning signs that mean emergency care


NSAID_GROUP = "painkillers like ibuprofen, diclofenac or aspirin"

RULES: tuple[ConditionRule, ...] = (
    ConditionRule(
        "nsaid_ulcer", "stomach_ulcer", NSAIDS, NSAID_GROUP,
        "These painkillers can irritate the stomach lining. In someone who has had a stomach ulcer "
        "they can bring the ulcer back or cause bleeding in the stomach.",
        frozenset({
            "dyspepsia", "abdominal pain upper", "abdominal pain", "abdominal discomfort", "gastritis",
            "nausea", "vomiting", "gastrooesophageal reflux disease", "peptic ulcer", "gastric ulcer",
            "duodenal ulcer", "ulcer", "gastric haemorrhage", "melaena", "haematemesis",
            "gastrointestinal haemorrhage", "decreased appetite",
        }),
        ("black or tar-like stools", "vomiting blood, or vomit that looks like coffee grounds",
         "severe or constant stomach pain", "feeling faint or dizzy"),
    ),
    ConditionRule(
        "nsaid_kidney", "kidney_disease", NSAIDS, NSAID_GROUP,
        "These painkillers reduce blood flow to the kidneys and can make kidney disease worse.",
        frozenset({
            "oedema peripheral", "oedema", "fluid retention", "oliguria", "renal failure",
            "renal impairment", "weight increased", "nausea", "vomiting", "fatigue", "dyspnoea",
        }),
        ("passing very little or no urine", "swelling of the face or legs that is getting worse",
         "breathlessness"),
    ),
    ConditionRule(
        "nsaid_asthma", "asthma", NSAIDS, NSAID_GROUP,
        "In some people with asthma these painkillers can set off an asthma attack.",
        frozenset({"dyspnoea", "wheezing", "bronchospasm", "asthma", "cough", "chest discomfort"}),
        ("difficulty breathing or speaking", "wheezing that does not ease with your inhaler",
         "lips or fingertips turning blue"),
    ),
    ConditionRule(
        "nsaid_heart", "heart_disease", NSAIDS, NSAID_GROUP,
        "These painkillers make the body hold on to water and salt, which strains a weak heart.",
        frozenset({
            "oedema peripheral", "oedema", "fluid retention", "dyspnoea", "weight increased",
            "chest pain", "palpitations",
        }),
        ("chest pain", "breathlessness when lying flat or at rest", "fainting"),
    ),
    ConditionRule(
        "nsaid_pregnancy", "pregnancy", NSAIDS, NSAID_GROUP,
        "These painkillers are usually avoided in pregnancy, especially after 20 weeks, unless a "
        "doctor has prescribed them.",
        frozenset({"abdominal pain", "vaginal haemorrhage", "uterine contractions abnormal"}),
        ("bleeding from the vagina", "strong or regular stomach cramps"),
    ),
    ConditionRule(
        "metformin_kidney", "kidney_disease", frozenset({"metformin"}), "metformin",
        "Metformin builds up in the body when the kidneys are weak. Rarely this causes a serious "
        "condition called lactic acidosis.",
        frozenset({
            "nausea", "vomiting", "abdominal pain", "diarrhoea", "myalgia", "dyspnoea",
            "somnolence", "fatigue", "lactic acidosis", "asthenia",
        }),
        ("fast or deep breathing", "severe drowsiness or confusion", "muscle pain with weakness"),
    ),
    ConditionRule(
        "paracetamol_liver", "liver_disease", frozenset({"paracetamol"}), "paracetamol",
        "With liver disease the safe daily amount of paracetamol is lower than usual.",
        frozenset({"jaundice", "nausea", "vomiting", "abdominal pain upper", "hepatotoxicity",
                   "hepatitis", "liver injury"}),
        ("yellow eyes or skin", "confusion or extreme sleepiness"),
    ),
)


@dataclass
class ConditionRiskHit:
    rule: ConditionRule
    salts: list[str]  # display names of the matching salts
    matched_pts: list[str] = field(default_factory=list)

    @property
    def rule_label(self) -> str:
        return CONDITION_LABELS[self.rule.condition]


def evaluate_condition_risks(
    salts: list[tuple[str, str]], conditions: list[str], meddra_pts: list[str]
) -> list[ConditionRiskHit]:
    """salts: (canonical_inn, display_name) pairs of the medicines being taken now."""
    cond_set = {c for c in conditions if c in CONDITION_CODES}
    hits: list[ConditionRiskHit] = []
    for rule in RULES:
        if rule.condition not in cond_set:
            continue
        matching = [disp for canon, disp in salts if canon.lower().strip() in rule.salts]
        if not matching:
            continue
        pts = [pt for pt in meddra_pts if pt.lower().strip() in rule.related_pts]
        hits.append(ConditionRiskHit(rule, list(dict.fromkeys(matching)), pts))
    return hits


# ---------------------------------------------------------------------------
# Spotting past illnesses in free text ("I had an ulcer two years ago", "pehle ulcer tha")
# ---------------------------------------------------------------------------

CONDITION_TEXT_PATTERNS: dict[str, re.Pattern[str]] = {
    "stomach_ulcer": re.compile(
        r"(?<!mouth )(?<!munh ke )\b(?:(?:stomach|peptic|gastric|duodenal)\s+)?ulcers?\b"
        r"|\b(?:gi|stomach|gastric)\s+bleed(?:ing)?\b"
    ),
    "kidney_disease": re.compile(
        r"\b(?:kidney|renal)\s+(?:disease|problem|failure|issue)s?\b|\bckd\b|\bdialysis\b"
        r"|\b(?:kidney|gurd[ae])\s+(?:ki|ka|ke)\s+(?:bimari|problem|takleef)\b|\bweak\s+kidneys?\b"
    ),
    "liver_disease": re.compile(
        r"\bliver\s+(?:disease|problem|failure|issue)s?\b|\bcirrhosis\b|\bfatty\s+liver\b|\bhepatitis\b"
        r"|\b(?:liver|jigar)\s+(?:ki|ka|ke)\s+(?:bimari|problem|takleef)\b"
    ),
    "asthma": re.compile(r"\basthma\b|\bdama\b|\bdamaa\b|\bsaans\s+ki\s+bimari\b"),
    "heart_disease": re.compile(
        r"\bheart\s+(?:disease|problem|failure|attack)s?\b|\bdil\s+(?:ki|ka)\s+(?:bimari|daura)\b"
        r"|\bangioplasty\b|\bbypass\s+surgery\b|\bstent\b"
    ),
    "pregnancy": re.compile(r"\bpregnant\b|\bpregnancy\b|\bgarbh\w*\b|\bpet\s+se\s+(?:hai|hoon|hun|hu)\b"),
}

# Words that say a condition belongs to the past or is long-standing, rather than a new symptom.
# Deliberately strict: "2 days ago" is NOT history, "2 years ago" is.
HISTORY_CUE_RE = re.compile(
    r"\b(?:\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|few|several|many)\s+"
    r"(?:years?|yrs?)\s+(?:ago|back|before)\b"
    r"|\blast\s+year\b|\bin\s+(?:19|20)\d\d\b|\bused\s+to\b|\bhistory\s+of\b|\bh/o\b|\bk/c/o\b"
    r"|\bway\s+back\b|\blong\s+(?:time\s+)?(?:ago|back)\b|\byears?\s+(?:ago|back)\b|\bat\s+some\s+point\b"
    r"|\bkabhi\b|\bbahut\s+pehle\b"
    r"|\bknown\s+case\s+of\b|\bin\s+the\s+past\b|\bpreviously\b|\bonce\s+had\b|\bsince\s+childhood\b"
    r"|\bpatient\s+of\b|\bi\s+(?:have|had)\s+had\b|\b(?:old|chronic)\b"
    r"|\b(?:saal|varsh|baras)\s+pehle\b|\bpichhle\s+saal\b|\bpehle\b|\bpurana\b|\bpurani\b"
    r"|\bbachpan\s+se\b|\b(?:ka|ki)\s+mareez\b|\bki\s+bimari\s+hai\b"
)
# Pregnancy and chronic disease names are long-standing by nature; the cue is not needed.
ALWAYS_HISTORY = {"kidney_disease", "liver_disease", "asthma", "heart_disease", "pregnancy"}

# History scope ends at punctuation or at words that move the story to the present.
HISTORY_BOUNDARY_RE = re.compile(
    r"[.;,!?\n]|\b(?:but|however|though|although|and\s+now|now|currently|recently|since|today"
    r"|yesterday|this\s+week|lekin|magar|par|aur\s+ab|ab|abhi|aaj|kal)\b"
)


def _clause_around(text: str, start: int, end: int) -> str:
    before = HISTORY_BOUNDARY_RE.split(text[:start])[-1]
    after = HISTORY_BOUNDARY_RE.split(text[end:])[0]
    return before + text[start:end] + after


def is_history_span(text: str, start: int, end: int) -> bool:
    """True if text[start:end] sits in a clause that talks about the past ("2 years ago", "pehle")."""
    return bool(HISTORY_CUE_RE.search(_clause_around(text.lower(), start, end)))


# "took Brufen for back pain", "bukhar ke liye Dolo li": the reason for taking a medicine is not a
# side effect. The span runs from "for" to the next clause break or a word that moves to the present.
INDICATION_RE = re.compile(
    r"\bfor\s+(?!\d|a\s+(?:day|week|month)|(?:the\s+)?(?:last|past|few|two|three|several)\b)"
    r"(.+?)(?=[.,;!?\n]|\b(?:and\s+(?:had|got|developed|felt|now|today|started|have|am|i\b|now\b)|"
    r"gave\s+me|causing|caused|started|developed|now|but|then|after\s+that|since|which|ab|phir|aur\s+ab)\b|$)"
    r"|((?:\b[\w-]+\s+){1,3}?)(?:ke\s+liye|ki\s+dawa(?:i)?\s+(?:li|liya|khayi|khaai))\b"
)


def indication_spans(text: str) -> list[tuple[int, int]]:
    t = (text or "").lower()
    spans = []
    for m in INDICATION_RE.finditer(t):
        g = 1 if m.group(1) is not None else 2
        spans.append((m.start(g), m.end(g)))
    return spans


def detect_condition_mentions(text: str) -> tuple[list[str], list[tuple[int, int]]]:
    """Return (condition codes mentioned as past/long-standing illness, spans of those mentions)."""
    from app.core.clinical_triage import is_negated_span

    t = (text or "").lower()
    codes: list[str] = []
    spans: list[tuple[int, int]] = []
    for code, pattern in CONDITION_TEXT_PATTERNS.items():
        for m in pattern.finditer(t):
            if is_negated_span(t, m.start(), m.end()):
                continue
            if code in ALWAYS_HISTORY or is_history_span(t, m.start(), m.end()):
                spans.append((m.start(), m.end()))
                if code not in codes:
                    codes.append(code)
    return codes, spans
