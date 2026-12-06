from __future__ import annotations

import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from functools import lru_cache
from typing import Any, Optional

import httpx

from app.config import settings
from app.core.inn_usan import NON_US_MARKETED_SALTS
from app.db import get_knowledge_conn
from app.schemas import DrugSymptomComparison, ProvenanceItem, SaltComponent

# Curated synonyms supplement SIDER's LLT synonyms; overly broad single words
# like bare 'edema' or 'bleeding' are intentionally excluded to avoid false positives.
LABEL_SEARCH_SYNONYMS: dict[str, list[str]] = {
    "dysgeusia": ["dysgeusia", "taste perversion", "altered taste", "metallic taste", "taste disturbance"],
    "diarrhoea": ["diarrhoea", "diarrhea", "loose stools"],
    "oedema peripheral": ["oedema peripheral", "peripheral edema", "ankle swelling", "swelling of legs", "lower extremity edema"],
    "periorbital oedema": ["periorbital oedema", "periorbital edema", "eyelid edema", "swelling around eyes"],
    "face oedema": ["face oedema", "facial edema", "face swelling", "angioedema"],
    "dyspnoea": ["dyspnoea", "dyspnea", "shortness of breath", "difficulty breathing"],
    "somnolence": ["somnolence", "drowsiness", "sedation", "sleepiness"],
    "urticaria": ["urticaria", "hives", "wheals"],
    "pruritus": ["pruritus", "itching", "pruritic"],
    "myalgia": ["myalgia", "muscle pain", "muscle ache"],
    "arthralgia": ["arthralgia", "joint pain"],
    "orthostatic hypotension": ["orthostatic hypotension", "postural hypotension", "dizziness upon standing"],
    "hypoglycaemia": ["hypoglycaemia", "hypoglycemia", "low blood sugar"],
    "haemorrhage": ["haemorrhage", "hemorrhage", "serious bleeding", "active bleeding"],
    "gastrointestinal haemorrhage": ["gastrointestinal haemorrhage", "gastrointestinal hemorrhage", "gi bleeding", "gi hemorrhage"],
    "parosmia": ["parosmia", "distorted sense of smell"],
    "photopsia": ["photopsia", "flashes of light"],
    "presyncope": ["presyncope", "near-fainting", "lightheadedness"],
    "syncope": ["syncope", "fainting", "loss of consciousness"],
    "alopecia": ["alopecia", "hair loss", "hair thinning"],
    "asthenia": ["asthenia", "generalized weakness"],
    "dyspepsia": ["dyspepsia", "indigestion", "heartburn"],
}

OVERBROAD_TERMS = {"edema", "oedema", "bleeding", "pain", "swelling", "disorder", "disease", "reaction", "syndrome"}

NEGATION_PATTERNS = (
    r"\bno\s+evidence\s+of\b",
    r"\bnot\s+reported\b",
    r"\bnot\s+observed\b",
    r"\bwithout\s+evidence\s+of\b",
)

# Short-lived negative cache so outages never cause repeated hanging HTTP requests
_NEG_CACHE: dict[str, float] = {}
_NEG_TTL_SECONDS = 120.0

# Shared keep-alive HTTP client for api.fda.gov so parallel lookups reuse TLS connections
_OPENFDA_HTTP_LOCK = threading.Lock()
_OPENFDA_HTTP_CLIENT: Optional[httpx.Client] = None

# In-memory mirror over knowledge.db api_cache (keyed with db path + mtime so tests stay isolated)
_MEM_CACHE_LOCK = threading.Lock()
_MEM_API_CACHE: dict[tuple[str, int, str], tuple[dict[str, Any], str]] = {}
_MEM_API_CACHE_MAX = 1024


def _get_openfda_client() -> httpx.Client:
    global _OPENFDA_HTTP_CLIENT
    with _OPENFDA_HTTP_LOCK:
        if _OPENFDA_HTTP_CLIENT is None or _OPENFDA_HTTP_CLIENT.is_closed:
            _OPENFDA_HTTP_CLIENT = httpx.Client(
                timeout=6.0,
                limits=httpx.Limits(max_connections=16, max_keepalive_connections=8),
            )
        return _OPENFDA_HTTP_CLIENT


def _knowledge_db_state() -> tuple[str, int]:
    p = settings.knowledge_db_path
    try:
        mt = p.stat().st_mtime_ns
    except OSError:
        mt = 0
    return str(p), mt


def _is_neg_cached(cache_key: str) -> bool:
    ts = _NEG_CACHE.get(cache_key)
    if ts is None:
        return False
    if (time.monotonic() - ts) < _NEG_TTL_SECONDS:
        return True
    _NEG_CACHE.pop(cache_key, None)
    return False


def _mark_neg_cached(cache_key: str) -> None:
    _NEG_CACHE[cache_key] = time.monotonic()


def _get_cache(cache_key: str) -> Optional[tuple[dict[str, Any], str]]:
    db_path, db_mt = _knowledge_db_state()
    mem_key = (db_path, db_mt, cache_key)
    with _MEM_CACHE_LOCK:
        hit = _MEM_API_CACHE.get(mem_key)
        if hit is not None:
            return hit
    with get_knowledge_conn() as conn:
        row = conn.execute(
            "SELECT payload_json, retrieved_at FROM api_cache WHERE cache_key = ?",
            (cache_key,),
        ).fetchone()
    if not row:
        return None
    val = (json.loads(row["payload_json"]), str(row["retrieved_at"]))
    with _MEM_CACHE_LOCK:
        if len(_MEM_API_CACHE) >= _MEM_API_CACHE_MAX:
            _MEM_API_CACHE.clear()
        _MEM_API_CACHE[mem_key] = val
    return val


def _set_cache(cache_key: str, provider: str, payload: dict[str, Any]) -> str:
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    with get_knowledge_conn() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO api_cache (cache_key, provider, payload_json, retrieved_at)
            VALUES (?, ?, ?, ?)
            """,
            (cache_key, provider, json.dumps(payload, ensure_ascii=False), now),
        )
        conn.commit()
    db_path, db_mt = _knowledge_db_state()
    with _MEM_CACHE_LOCK:
        if len(_MEM_API_CACHE) >= _MEM_API_CACHE_MAX:
            _MEM_API_CACHE.clear()
        _MEM_API_CACHE[(db_path, db_mt, cache_key)] = (payload, now)
    return now


@lru_cache(maxsize=1024)
def _get_llt_synonyms_cached(db_key: str, pt_l: str) -> tuple[str, ...]:
    terms: list[str] = [pt_l, *LABEL_SEARCH_SYNONYMS.get(pt_l, [])]
    try:
        with get_knowledge_conn() as conn:
            rows = conn.execute(
                "SELECT llt_term FROM meddra_llt_synonyms WHERE pt_lower = ? LIMIT 15",
                (pt_l,),
            ).fetchall()
            for r in rows:
                t = str(r["llt_term"]).strip().lower()
                if len(t) >= 5 and t not in OVERBROAD_TERMS:
                    terms.append(t)
    except Exception:
        pass
    expanded: list[str] = []
    for t in terms:
        if t in OVERBROAD_TERMS or len(t) < 4:
            continue
        expanded.append(t)
        us_spell = (
            t.replace("oedema", "edema")
            .replace("diarrhoea", "diarrhea")
            .replace("haem", "hem")
        )
        if us_spell != t and us_spell not in OVERBROAD_TERMS:
            expanded.append(us_spell)
    return tuple(dict.fromkeys(expanded))


def _get_llt_synonyms(meddra_pt: str) -> list[str]:
    return list(_get_llt_synonyms_cached(str(settings.knowledge_db_path), meddra_pt.lower().strip()))


def _is_openfda_not_found(resp: httpx.Response) -> bool:
    if resp.status_code != 404:
        return False
    try:
        code = str(resp.json().get("error", {}).get("code", "")).upper()
        return code == "NOT_FOUND"
    except Exception:
        return False


@lru_cache(maxsize=2048)
def _check_sider_cached(
    db_key: str, canonical_inn_l: str, usan_l: str, meddra_pt_l: str
) -> tuple[bool, bool, Optional[str]]:
    drugs = tuple(dict.fromkeys([canonical_inn_l, usan_l]))
    placeholders = ",".join("?" for _ in drugs)
    with get_knowledge_conn() as conn:
        in_sider_row = conn.execute(
            f"SELECT 1 FROM sider_drugs WHERE canonical_name IN ({placeholders}) LIMIT 1",
            drugs,
        ).fetchone()
        drug_in_sider = in_sider_row is not None
        if not drug_in_sider:
            return False, False, None

        match_row = conn.execute(
            f"""
            SELECT freq_text, freq_lower, freq_upper
            FROM sider_adrs
            WHERE canonical_drug IN ({placeholders})
              AND meddra_pt_lower = ?
            LIMIT 1
            """,
            (*drugs, meddra_pt_l),
        ).fetchone()

    if not match_row:
        return True, False, None

    freq_text = match_row["freq_text"]
    f_low = match_row["freq_lower"]
    f_high = match_row["freq_upper"]
    if freq_text:
        disp = str(freq_text)
    elif f_low is not None and f_high is not None:
        disp = f"{round(float(f_low) * 100, 1)}%–{round(float(f_high) * 100, 1)}%"
    elif f_low is not None:
        disp = f"~{round(float(f_low) * 100, 1)}%"
    else:
        disp = "Listed (incidence not quantified)"
    return True, True, disp


def check_sider_coverage_and_reaction(
    canonical_inn: str, usan_name: str, meddra_pt: str
) -> tuple[bool, bool, Optional[str]]:
    """Return (drug_in_sider, sider_matched, sider_frequency_text)."""
    return _check_sider_cached(
        str(settings.knowledge_db_path),
        canonical_inn.lower(),
        usan_name.lower(),
        meddra_pt.lower(),
    )


@lru_cache(maxsize=2048)
def _sider_label_term_cached(db_key: str, canonical_inn_l: str, usan_l: str, meddra_pt_l: str) -> Optional[str]:
    drugs = tuple(dict.fromkeys([canonical_inn_l, usan_l]))
    placeholders = ",".join("?" for _ in drugs)
    try:
        with get_knowledge_conn() as conn:
            rows = conn.execute(
                f"SELECT label_term FROM sider_adrs WHERE canonical_drug IN ({placeholders}) AND meddra_pt_lower = ?",
                (*drugs, meddra_pt_l),
            ).fetchall()
    except Exception:  # older knowledge.db without the column
        return None
    if not rows or any(r["label_term"] is None for r in rows):
        return None
    return str(rows[0]["label_term"])


def sider_label_term(canonical_inn: str, usan_name: str, meddra_pt: str) -> Optional[str]:
    """The term the label itself used when SIDER only lists this reaction through a different
    concept (label "Syncope" filed under "Loss of consciousness"). None for a direct listing."""
    return _sider_label_term_cached(
        str(settings.knowledge_db_path),
        canonical_inn.lower(),
        usan_name.lower(),
        meddra_pt.lower(),
    )


def get_sider_profile(canonical_inn: str, usan_name: str, limit: int = 30) -> tuple[bool, list[dict[str, Any]]]:
    drugs = tuple(dict.fromkeys([canonical_inn.lower(), usan_name.lower()]))
    placeholders = ",".join("?" for _ in drugs)
    with get_knowledge_conn() as conn:
        in_sider = (
            conn.execute(
                f"SELECT 1 FROM sider_drugs WHERE canonical_name IN ({placeholders}) LIMIT 1",
                drugs,
            ).fetchone()
            is not None
        )
        cols = {r[1] for r in conn.execute("PRAGMA table_info(sider_adrs)").fetchall()}
        label_col = "label_term" if "label_term" in cols else "NULL AS label_term"
        rows = conn.execute(
            f"""
            SELECT DISTINCT meddra_pt, freq_text, freq_lower, freq_upper, {label_col}
            FROM sider_adrs
            WHERE canonical_drug IN ({placeholders})
            ORDER BY CASE WHEN label_term IS NULL THEN 0 ELSE 1 END,
                     CASE WHEN freq_upper IS NOT NULL THEN 0 ELSE 1 END,
                     freq_upper DESC,
                     meddra_pt ASC
            """,
            drugs,
        ).fetchall()
    items = []
    shown: set[str] = set()
    for r in rows:
        # One label entry can be filed under several standard terms ("Syncope" -> Shock, Loss of
        # consciousness, Dizziness). Show what the label said, once, instead of every mapping.
        name = r["label_term"] or r["meddra_pt"]
        if name.lower() in shown:
            continue
        shown.add(name.lower())
        if len(items) >= limit:
            break
        freq_disp = r["freq_text"]
        if not freq_disp and r["freq_lower"] is not None:
            if r["freq_upper"] is not None:
                freq_disp = f"{round(float(r['freq_lower'])*100,1)}%–{round(float(r['freq_upper'])*100,1)}%"
            else:
                freq_disp = f"~{round(float(r['freq_lower'])*100,1)}%"
        items.append({"meddra_pt": name, "frequency": freq_disp or "Label-listed"})
    return in_sider, items


def fetch_openfda_label_sections(
    usan_name: str, cache_only: bool = False
) -> tuple[dict[str, Any], str, bool]:
    """Fetch & cache openFDA /drug/label.json prioritizing documents with adverse_reactions."""
    key_name = usan_name.lower().strip()
    cache_key = f"openfda:label:v2:{key_name}"
    cached = _get_cache(cache_key)
    if cached:
        return cached[0], cached[1], True

    if cache_only or _is_neg_cached(cache_key):
        return {"found": False, "unavailable": True, "sections": []}, "Unavailable (offline/uncached)", False

    if key_name in NON_US_MARKETED_SALTS:
        payload = {"found": False, "non_us_drug": True, "sections": []}
        ts = _set_cache(cache_key, "openfda_label", payload)
        return payload, ts, False

    params: dict[str, Any] = {
        "search": f'openfda.generic_name:"{key_name}"',
        "limit": 5,
    }
    if settings.openfda_api_key:
        params["api_key"] = settings.openfda_api_key

    try:
        client = _get_openfda_client()
        resp = client.get("https://api.fda.gov/drug/label.json", params=params)
        if _is_openfda_not_found(resp):
            params["search"] = f'openfda.substance_name:"{key_name}"'
            resp = client.get("https://api.fda.gov/drug/label.json", params=params)

        if _is_openfda_not_found(resp):
            payload = {"found": False, "non_us_drug": True, "sections": []}
            ts = _set_cache(cache_key, "openfda_label", payload)
            return payload, ts, False

        if resp.status_code != 200:
            _mark_neg_cached(cache_key)
            return {"found": False, "unavailable": True, "sections": []}, "Unavailable", False

        results = resp.json().get("results") or []
        # Prioritize labels that actually contain adverse_reactions / boxed_warning
        results.sort(
            key=lambda d: (
                0 if d.get("adverse_reactions") else 1,
                0 if d.get("boxed_warning") else 1,
            )
        )
        sections: list[str] = []
        for doc in results[:3]:
            for field in ("boxed_warning", "warnings_and_cautions", "warnings", "adverse_reactions"):
                vals = doc.get(field)
                if isinstance(vals, list):
                    sections.extend(str(v) for v in vals if v)
        payload = {"found": len(sections) > 0, "non_us_drug": False, "sections": sections[:10]}
        ts = _set_cache(cache_key, "openfda_label", payload)
        return payload, ts, False
    except Exception:
        _mark_neg_cached(cache_key)
        return {"found": False, "unavailable": True, "sections": []}, "Unavailable", False


def _match_reaction_in_label_sections(sections: list[str], meddra_pt: str) -> Optional[str]:
    search_terms = _get_llt_synonyms(meddra_pt)
    for sec in sections:
        sentences = re.split(r"(?<=[.;])\s+|\n+", sec)
        for sent in sentences:
            s_clean = re.sub(r"\s+", " ", sent).strip()
            if not s_clean:
                continue
            s_lower = s_clean.lower()
            for term in search_terms:
                m = re.search(rf"\b{re.escape(term)}\b", s_lower)
                if m:
                    if any(re.search(neg, s_lower) for neg in NEGATION_PATTERNS):
                        continue
                    # Center the snippet around the matched keyword so the match is always shown
                    idx = m.start()
                    start = max(0, idx - 110)
                    end = min(len(s_clean), m.end() + 140)
                    prefix = "..." if start > 0 else ""
                    suffix = "..." if end < len(s_clean) else ""
                    return f"{prefix}{s_clean[start:end]}{suffix}"
    return None


# A label that tells people to stop the medicine / get help when a reaction appears is a warning,
# not a routine side effect ("If a skin reaction occurs, stop use and seek medical help right away").
# Two shapes: the action comes first and lists the reactions ("Stop use and ask a doctor if ...",
# "Discontinue at the first appearance of skin rash"), or the reaction comes first and the action
# follows ("... rash. If a skin reaction occurs, stop use"). "Ask a doctor before use if you have"
# is about who should not take it, so it is never treated as an action.
_ACTION_THEN_TERM = re.compile(
    r"(?:stop (?:use|using|taking)[^.;]{0,40}?(?:ask|call|see|consult|contact|seek|get|tell)[^.;]{0,25}?"
    r"(?:doctor|physician|medical|help|healthcare|emergency)[^.;]{0,30}?\bif\b"
    r"|discontinue[^.;]{0,30}?(?:at the first (?:sign|appearance|occurrence)|immediately if|if)\b"
    r"|seek (?:immediate |emergency )?medical (?:help|attention|care)[^.;]{0,20}?\bif\b"
    r"|get (?:emergency |medical )+help[^.;]{0,20}?\bif\b)",
    re.I,
)
_TERM_THEN_ACTION = re.compile(
    r"\b(?:stop (?:use|using|taking)|discontinue|seek (?:immediate |emergency )?medical|get (?:emergency |medical )+help"
    r"|call (?:your|a) (?:doctor|physician|healthcare)|seek emergency)",
    re.I,
)
_ABOUT_IT = re.compile(
    r"[\s,.;:()-]*(?:(?:or|and) [a-z ]{0,30}?)?[\s,.;:()-]*"
    r"(?:\bif\b[^.;]{0,50}?\b(?:occurs?|appears?|develops?|happens?|persists?|worsens?|gets? worse|progresses|is present|are present)\b[\s,]*)?"
    r"(?:you should |please |then )?",
    re.I,
)
_URGENT_WORDS = re.compile(r"right away|immediately|at once|emergency|without delay|first (?:sign|appearance)", re.I)
_BEFORE_USE = re.compile(r"\b(?:ask|consult) a (?:doctor|physician|pharmacist)[^.;]{0,20}before use\b", re.I)


def find_label_warning(sections: list[str], meddra_pt: str) -> tuple[Optional[str], bool]:
    """Return (snippet, urgent) when the label says to stop / get help if this reaction appears."""
    terms = _get_llt_synonyms(meddra_pt)
    for sec in sections:
        for sent in re.split(r"(?<=[.;])\s+|\n+", sec):
            s = re.sub(r"\s+", " ", sent).strip()
            low = s.lower()
            for term in terms:
                for m in re.finditer(rf"\b{re.escape(term)}\b", low):
                    hit = None
                    # action ... term (term inside the list that follows the action)
                    for a in _ACTION_THEN_TERM.finditer(low[: m.start()]):
                        if 0 <= m.start() - a.end() <= 260 and not _BEFORE_USE.search(low[a.start() : m.start()]):
                            hit = (a.start(), m.end())
                    # term ... action (the reaction is named, then what to do)
                    if hit is None:
                        b = _TERM_THEN_ACTION.search(low, m.end(), min(len(low), m.end() + 90))
                        # Only when the action is about this reaction: right after it, or after an
                        # "if it/this reaction occurs" clause - not an unrelated instruction nearby.
                        if b and _ABOUT_IT.fullmatch(low[m.end() : b.start()]):
                            hit = (m.start(), b.end())
                    if hit is None:
                        continue
                    if any(re.search(neg, low) for neg in NEGATION_PATTERNS):
                        continue
                    start, end = max(0, hit[0] - 60), min(len(s), hit[1] + 80)
                    snippet = ("..." if start else "") + s[start:end] + ("..." if end < len(s) else "")
                    return snippet, bool(_URGENT_WORDS.search(low[hit[0] : min(len(low), hit[1] + 80)]))
    return None, False


def fetch_openfda_faers_counts(usan_name: str) -> tuple[dict[str, int], str, bool, bool]:
    """Fetch & cache top 100 US FAERS reaction counts (used for Drug Lookup overview)."""
    key_name = usan_name.lower().strip()
    cache_key = f"openfda:faers:{key_name}"
    cached = _get_cache(cache_key)
    if cached:
        p = cached[0]
        return p.get("counts", {}), cached[1], True, bool(p.get("unavailable", False))

    if _is_neg_cached(cache_key):
        return {}, "Unavailable", False, True

    params: dict[str, Any] = {
        "search": f'patient.drug.openfda.generic_name:"{key_name}"',
        "count": "patient.reaction.reactionmeddrapt.exact",
        "limit": 100,
    }
    if settings.openfda_api_key:
        params["api_key"] = settings.openfda_api_key

    try:
        client = _get_openfda_client()
        resp = client.get("https://api.fda.gov/drug/event.json", params=params)
        if _is_openfda_not_found(resp):
            payload = {"counts": {}, "non_us_drug": True, "unavailable": False}
            ts = _set_cache(cache_key, "openfda_faers", payload)
            return {}, ts, False, False
        if resp.status_code != 200:
            _mark_neg_cached(cache_key)
            return {}, "Unavailable", False, True

        counts: dict[str, int] = {}
        for item in resp.json().get("results") or []:
            term = str(item.get("term") or "").strip().lower()
            cnt = int(item.get("count") or 0)
            if term:
                counts[term] = cnt
        payload = {"counts": counts, "non_us_drug": False, "unavailable": False}
        ts = _set_cache(cache_key, "openfda_faers", payload)
        return counts, ts, False, False
    except Exception:
        _mark_neg_cached(cache_key)
        return {}, "Unavailable", False, True


def fetch_openfda_faers_pair_count(usan_name: str, meddra_pt: str) -> tuple[Optional[int], str, bool, bool]:
    """Query exact US FAERS count for a specific (drug, reaction) pair instead of only top-100."""
    key_name = usan_name.lower().strip()
    pt_clean = meddra_pt.strip()
    pt_lower = pt_clean.lower()
    cache_key = f"openfda:faers_pair:{key_name}:{pt_lower}"
    cached = _get_cache(cache_key)
    if cached:
        p = cached[0]
        return p.get("count"), cached[1], True, bool(p.get("unavailable", False))

    # Fast path: if this drug's top-100 FAERS counts are already cached (e.g. startup warm-up or
    # Drug Lookup), reuse the exact count directly with zero extra HTTP call.
    drug_cached = _get_cache(f"openfda:faers:{key_name}")
    if drug_cached:
        dp, dts = drug_cached
        if not dp.get("unavailable"):
            if dp.get("non_us_drug"):
                return 0, dts, True, False
            counts = dp.get("counts") or {}
            if pt_lower in counts:
                return int(counts[pt_lower]), dts, True, False

    if _is_neg_cached(cache_key):
        return None, "Unavailable", False, True

    params: dict[str, Any] = {
        "search": f'patient.drug.openfda.generic_name:"{key_name}" AND patient.reaction.reactionmeddrapt.exact:"{pt_clean}"',
        "limit": 1,
    }
    if settings.openfda_api_key:
        params["api_key"] = settings.openfda_api_key

    try:
        client = _get_openfda_client()
        resp = client.get("https://api.fda.gov/drug/event.json", params=params)
        if _is_openfda_not_found(resp):
            payload = {"count": 0, "unavailable": False}
            ts = _set_cache(cache_key, "openfda_faers_pair", payload)
            return 0, ts, False, False
        if resp.status_code != 200:
            _mark_neg_cached(cache_key)
            return None, "Unavailable", False, True

        total = int(resp.json().get("meta", {}).get("results", {}).get("total", 0))
        payload = {"count": total, "unavailable": False}
        ts = _set_cache(cache_key, "openfda_faers_pair", payload)
        return total, ts, False, False
    except Exception:
        _mark_neg_cached(cache_key)
        return None, "Unavailable", False, True


_COMMON_INDIAN_USAN_SALTS = (
    "acetaminophen",
    "ibuprofen",
    "diclofenac",
    "amoxicillin",
    "azithromycin",
    "pantoprazole",
    "metformin",
    "atorvastatin",
    "cefixime",
    "cetirizine",
    "amlodipine",
    "aspirin",
    "omeprazole",
    "ciprofloxacin",
    "clavulanate potassium",
)


def warm_common_openfda_cache() -> None:
    """Best-effort background pre-warm of openFDA labels + top-100 FAERS counts for common Indian salts."""
    missing_labels = [u for u in _COMMON_INDIAN_USAN_SALTS if _get_cache(f"openfda:label:v2:{u}") is None]
    missing_faers = [u for u in _COMMON_INDIAN_USAN_SALTS if _get_cache(f"openfda:faers:{u}") is None]
    if not missing_labels and not missing_faers:
        return
    with ThreadPoolExecutor(max_workers=3) as pool:
        futs = [pool.submit(fetch_openfda_label_sections, u) for u in missing_labels]
        futs += [pool.submit(fetch_openfda_faers_counts, u) for u in missing_faers]
        for fut in futs:
            try:
                fut.result()
            except Exception:
                pass


def compare_salt_and_reaction(salt: SaltComponent, meddra_pt: str) -> DrugSymptomComparison:
    """Compare one canonical active ingredient + MedDRA PT against SIDER 4.1 + openFDA."""
    drug_in_sider, sider_matched, sider_freq = check_sider_coverage_and_reaction(
        salt.canonical_inn, salt.usan_name, meddra_pt
    )
    via_term = sider_label_term(salt.canonical_inn, salt.usan_name, meddra_pt) if sider_matched else None
    label_payload, label_ts, label_cached = fetch_openfda_label_sections(salt.usan_name)
    faers_cnt, faers_ts, faers_cached, faers_unavail = fetch_openfda_faers_pair_count(
        salt.usan_name, meddra_pt
    )

    provenance: list[ProvenanceItem] = [
        ProvenanceItem(
            source="SIDER 4.1 (EMBL, 2015 Release)",
            evidence_type="Label-derived clinical trial reactions",
            status=(
                (f"Matched as '{via_term}' ({sider_freq})" if via_term else f"Matched ({sider_freq})")
                if sider_matched
                else ("Drug indexed; reaction not listed" if drug_in_sider else "Drug absent from 2015 SIDER index")
            ),
            detail=f"Checked canonical moiety '{salt.canonical_inn}' (USAN '{salt.usan_name}').",
            retrieved_at="Local static release",
            is_cached=True,
        )
    ]

    warning, warning_urgent = None, False
    if label_payload.get("unavailable"):
        label_status = "unavailable"
        snippet = None
        provenance.append(
            ProvenanceItem(
                source="openFDA Product Labeling (/drug/label)",
                evidence_type="US FDA Structured Product Label",
                status="Reference unavailable (network/API failure)",
                detail="openFDA label endpoint failed or timed out; cannot confirm label status.",
                retrieved_at=label_ts,
                is_cached=False,
            )
        )
    elif label_payload.get("non_us_drug"):
        label_status = "non_us_drug"
        snippet = None
        provenance.append(
            ProvenanceItem(
                source="openFDA Product Labeling (/drug/label)",
                evidence_type="US FDA Structured Product Label",
                status="Limited International Reference",
                detail=f"openFDA returned NOT_FOUND for '{salt.usan_name}' (no US FDA label indexed).",
                retrieved_at=label_ts,
                is_cached=label_cached,
            )
        )
    else:
        snippet = _match_reaction_in_label_sections(label_payload.get("sections", []), meddra_pt)
        warning, warning_urgent = find_label_warning(label_payload.get("sections", []), meddra_pt)
        if warning:
            snippet = warning
        if snippet:
            label_status = "matched"
            provenance.append(
                ProvenanceItem(
                    source="openFDA Product Labeling (/drug/label)",
                    evidence_type="US FDA Structured Product Label",
                    status="Label says to stop and get help" if warning else "Matched in Label Text",
                    detail=f"Snippet: \"{snippet}\"",
                    retrieved_at=label_ts,
                    is_cached=label_cached,
                )
            )
        else:
            label_status = "not_found_by_matcher"
            provenance.append(
                ProvenanceItem(
                    source="openFDA Product Labeling (/drug/label)",
                    evidence_type="US FDA Structured Product Label",
                    status="Not found in label text by synonym matcher"
                    if label_payload.get("found")
                    else "No US FDA label found",
                    detail="Searched adverse_reactions, warnings, and boxed_warning with SIDER LLT synonyms.",
                    retrieved_at=label_ts,
                    is_cached=label_cached,
                )
            )

    if faers_unavail:
        provenance.append(
            ProvenanceItem(
                source="openFDA US FAERS (/drug/event)",
                evidence_type="US spontaneous post-marketing reports",
                status="Reference unavailable",
                detail="openFDA FAERS pair query failed or timed out.",
                retrieved_at=faers_ts,
                is_cached=False,
            )
        )
    else:
        provenance.append(
            ProvenanceItem(
                source="openFDA US FAERS (/drug/event)",
                evidence_type="US spontaneous post-marketing reports (not unique patients)",
                status=f"{(faers_cnt or 0):,} US FAERS co-reports",
                detail=f"Exact pair query for USAN '{salt.usan_name}' + '{meddra_pt}'.",
                retrieved_at=faers_ts,
                is_cached=faers_cached,
            )
        )

    return DrugSymptomComparison(
        canonical_salt=salt.canonical_inn,
        display_salt=salt.display_name,
        meddra_pt=meddra_pt,
        drug_in_sider=drug_in_sider,
        sider_matched=sider_matched,
        sider_frequency=sider_freq,
        sider_label_term=via_term,
        openfda_label_warning=warning,
        openfda_label_warning_urgent=warning_urgent,
        openfda_label_status=label_status,  # type: ignore[arg-type]
        openfda_label_snippet=snippet,
        openfda_faers_count=faers_cnt,
        faers_retrieved_at=faers_ts,
        provenance=provenance,
    )
