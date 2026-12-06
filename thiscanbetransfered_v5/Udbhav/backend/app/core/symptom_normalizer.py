from __future__ import annotations

import re
from functools import lru_cache
from typing import Optional

from rapidfuzz import fuzz, process

from app.db import get_knowledge_conn
from app.schemas import SymptomCandidate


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
    return pts, pt_lower_map, alias_map


def search_meddra_terms(query: str, limit: int = 12) -> list[str]:
    pts, pt_lower_map, alias_map = _load_meddra_catalog()
    q = re.sub(r"\s+", " ", (query or "").strip().lower())
    if not q:
        return pts[:limit]
    results: list[str] = []
    if q in alias_map:
        results.append(alias_map[q])
    if q in pt_lower_map and pt_lower_map[q] not in results:
        results.append(pt_lower_map[q])
    for pt in pts:
        if pt.lower().startswith(q) and pt not in results:
            results.append(pt)
            if len(results) >= limit:
                return results
    matches = process.extract(q, pts, scorer=fuzz.WRatio, limit=limit)
    for m_pt, _, _ in matches:
        if m_pt not in results:
            results.append(m_pt)
            if len(results) >= limit:
                break
    return results[:limit]


def normalize_symptom_phrase(phrase: str, suggested_clinical_term: Optional[str] = None) -> SymptomCandidate:
    """Deterministically map a symptom phrase onto the closed SIDER MedDRA PT catalog."""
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

    # 4. Deterministic fuzzy + prevalence-weighted matching over closed MedDRA PTs
    probe = suggested_clinical_term.strip() if suggested_clinical_term else raw_clean
    # Strip generic severity/filler words and normalize British clinical spelling
    probe_norm = (
        probe.lower()
        .replace("edema", "oedema")
        .replace("diarrhea", "diarrhoea")
        .replace("hemorrhage", "haemorrhage")
        .replace("hypoglycemia", "hypoglycaemia")
        .replace("dyspnea", "dyspnoea")
    )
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
