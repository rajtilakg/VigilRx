from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter, Query

from app.core.drug_resolver import resolve_drug_identity, search_indian_drugs
from app.core.gemini_extractor import guess_medicine
from app.core.symptom_normalizer import _load_meddra_catalog
from app.core.risk_conditions import CONDITION_CODES, CONDITION_LABELS, evaluate_condition_risks
from app.core.hindi_text import CONDITION_LABELS_HI, CONDITION_WHY_HI, signs_hi
from app.core.inn_usan import NON_US_MARKETED_SALTS
from app.core.knowledge_comparator import (
    fetch_openfda_faers_counts,
    fetch_openfda_label_sections,
    get_sider_profile,
)
from app.schemas import DrugIdentityResult, DrugSearchCandidate

router = APIRouter(prefix="/api/v1/drugs", tags=["drugs"])


@router.get("/search", response_model=list[DrugSearchCandidate])
def search_drugs(q: str = Query(..., min_length=2), limit: int = Query(10, ge=1, le=25)) -> list[DrugSearchCandidate]:
    return search_indian_drugs(q, limit=limit)


@router.get("/resolve", response_model=DrugIdentityResult)
def resolve_drug(q: str = Query(..., min_length=1)) -> DrugIdentityResult:
    return resolve_drug_identity(q, allow_rxnorm=True)


# Labels also cover injections and drips; reactions at the needle or drip site are not useful
# to someone taking tablets, so they are left out of the patient lookup.
_SITE_TERMS = re.compile(
    r"injection site|infusion site|application site|administration site|catheter|vessel puncture|"
    r"incision site|implant site|instillation site|procedural|"
    # Seen only with newborn/premature-baby forms (e.g. IV ibuprofen for the heart duct).
    r"neonatal|prematurity|bronchopulmonary dysplasia|intraventricular haemorrhage|ductus arteriosus|necrotising (?:entero)?colitis",
    re.I,
)
# Findings in blood or other tests rather than something the person feels.
_TEST_TERMS = re.compile(
    r"\b(?:increased|decreased|abnormal|positive|present|prolonged|elevated)$|^(?:blood|haemoglobin|haematocrit|"
    r"platelet count|white blood cell|neutrophil|eosinophil|lymphocyte|red blood cell|transaminases|"
    r"hepatic enzyme|liver function test|electrocardiogram|urine|protein urine)\b|haematuria|proteinuria|"
    r"anaemia|leukopenia|thrombocytopenia|neutropenia|eosinophilia|natraemia|kalaemia|calcaemia|magnesaemia|uricaemia",
    re.I,
)
_ENTRIES = re.compile(r"across (\d+) label entries")

_BANDS = ("very common", "common", "uncommon", "rare", "very rare", "postmarketing")


def _pt_rank() -> dict[str, int]:
    """MedDRA terms ordered by how many medicines list them (most widely reported first)."""
    pts, _, _ = _load_meddra_catalog()
    return {pt: i for i, pt in enumerate(pts)}


def _band(freq_text: str | None) -> str:
    t = (freq_text or "").lower()
    for b in _BANDS:  # "very common" is checked before "common"
        if t.startswith(b):
            return b
    return "unknown"


def _resolve_with_spelling_help(q: str) -> tuple[DrugIdentityResult, str | None]:
    """Local catalogue first. For an unknown name, or one only matched by spelling similarity
    ("brufin" -> "Brugin"), ask the AI what it is and resolve its answer locally. A local guess is
    replaced only by an answer that matches the catalogue without guessing."""
    identity = resolve_drug_identity(q, allow_rxnorm=True)
    found = identity.identity_confidence != "unresolved" and bool(identity.salts)
    if found and not identity.needs_confirmation:
        return identity, None
    guess = guess_medicine(q)
    if not guess:
        return identity, None
    tries = [guess["corrected_name"]] if guess.get("corrected_name") else []
    if guess.get("active_ingredients"):
        tries += [" + ".join(guess["active_ingredients"]), guess["active_ingredients"][0]]
    for t in tries:
        alt = resolve_drug_identity(t, allow_rxnorm=True)
        if alt.identity_confidence == "unresolved" or not alt.salts:
            continue
        if found and alt.needs_confirmation:
            continue  # both are guesses: keep the local one
        return alt.model_copy(update={"query": q, "needs_confirmation": True}), t
    return identity, None


@router.get("/profile")
def get_drug_safety_profile(q: str = Query(..., min_length=1)) -> dict:
    identity, ai_suggestion = _resolve_with_spelling_help(q)
    unique_usans = list(dict.fromkeys(s.usan_name for s in identity.salts))
    labels_by_usan: dict[str, tuple[dict, str, bool]] = {}
    faers_by_usan: dict[str, tuple[dict[str, int], str, bool, bool]] = {}
    if unique_usans:
        with ThreadPoolExecutor(max_workers=min(6, len(unique_usans) * 2)) as pool:
            label_futs = {u: pool.submit(fetch_openfda_label_sections, u) for u in unique_usans}
            faers_futs = {u: pool.submit(fetch_openfda_faers_counts, u) for u in unique_usans}
            for u, fut in label_futs.items():
                labels_by_usan[u] = fut.result()
            for u, fut in faers_futs.items():
                faers_by_usan[u] = fut.result()

    rank = _pt_rank()
    salt_profiles = []
    for salt in identity.salts:
        in_sider, sider_reactions = get_sider_profile(salt.canonical_inn, salt.usan_name, limit=1000)
        sider_reactions = [r for r in sider_reactions if not _SITE_TERMS.search(r["meddra_pt"])]
        for r in sider_reactions:
            r["band"] = _band(r.get("frequency"))
            r["kind"] = "test" if _TEST_TERMS.search(r["meddra_pt"]) else "symptom"
            m = _ENTRIES.search(r.get("frequency") or "")
            r["_entries"] = int(m.group(1)) if m else 1
        # Within a band: effects most labels agree on first, then ones listed for many medicines
        # (everyday effects like nausea), so rare single-label findings do not lead the list.
        sider_reactions.sort(
            key=lambda r: (list(_BANDS + ("unknown",)).index(r["band"]), -r["_entries"], rank.get(r["meddra_pt"], 99999))
        )
        for r in sider_reactions:
            r.pop("_entries", None)
        label_payload, label_ts, label_cached = labels_by_usan[salt.usan_name]
        faers_counts, faers_ts, faers_cached, faers_unavail = faers_by_usan[salt.usan_name]

        top_faers = [
            {"meddra_pt": k.title(), "count": v}
            for k, v in sorted(faers_counts.items(), key=lambda kv: kv[1], reverse=True)[:10]
        ]

        # Extract short label warning excerpt if present
        label_excerpt = None
        if label_payload.get("sections"):
            label_excerpt = str(label_payload["sections"][0])[:480]

        salt_profiles.append(
            {
                "salt": salt.model_dump(),
                "is_non_us_marketed": bool(label_payload.get("non_us_drug")),
                "drug_in_sider": in_sider,
                "sider_reactions": sider_reactions,
                "openfda_label_found": bool(label_payload.get("found")),
                "openfda_label_excerpt": label_excerpt,
                "openfda_label_retrieved_at": label_ts,
                "openfda_label_cached": label_cached,
                "us_faers_top_reactions": top_faers,
                "us_faers_retrieved_at": faers_ts,
                "us_faers_cached": faers_cached,
                "us_faers_unavailable": faers_unavail,
            }
        )

    # "Take extra care if you have ..." from the same curated rules the report checker uses.
    hits = evaluate_condition_risks(
        [(s.canonical_inn, s.display_name) for s in identity.salts], list(CONDITION_CODES), []
    )
    cautions = [
        {
            "rule_id": h.rule.rule_id,
            "condition": h.rule.condition,
            "condition_label": CONDITION_LABELS[h.rule.condition],
            "salts": h.salts,
            "why": h.rule.why,
            "go_now_if": list(h.rule.go_now_if),
            "condition_label_hi": CONDITION_LABELS_HI.get(h.rule.condition),
            "why_hi": CONDITION_WHY_HI.get(h.rule.rule_id),
            "go_now_if_hi": signs_hi(h.rule.go_now_if),
        }
        for h in hits
    ]
    return {
        "identity": identity.model_dump(),
        "salt_profiles": salt_profiles,
        "cautions": cautions,
        "ai_spelling_suggestion": ai_suggestion,
    }
