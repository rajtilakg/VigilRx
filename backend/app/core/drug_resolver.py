from __future__ import annotations

import json
import re
import sqlite3
import threading
from datetime import datetime, timezone
from functools import lru_cache
from typing import Optional

import httpx
from rapidfuzz import fuzz

from app.config import settings
from app.core.inn_usan import parse_strength_mg, resolve_inn_usan
from app.db import get_knowledge_conn
from app.schemas import DrugIdentityResult, DrugSearchCandidate, SaltComponent


_RXNORM_HTTP_LOCK = threading.Lock()
_RXNORM_HTTP_CLIENT: Optional[httpx.Client] = None


def _get_rxnorm_client() -> httpx.Client:
    global _RXNORM_HTTP_CLIENT
    with _RXNORM_HTTP_LOCK:
        if _RXNORM_HTTP_CLIENT is None or _RXNORM_HTTP_CLIENT.is_closed:
            _RXNORM_HTTP_CLIENT = httpx.Client(
                timeout=8.0,
                limits=httpx.Limits(max_connections=8, max_keepalive_connections=4),
            )
        return _RXNORM_HTTP_CLIENT


def _prefix_bounds(prefix: str) -> tuple[str, str]:
    """Half-open [low, high) string range so SQLite uses B-tree SEARCH on idx_indian_name_lower."""
    last = ord(prefix[-1])
    upper = prefix[:-1] + chr(last + 1) if last < 0x10FFFF else prefix + "\uffff"
    return prefix, upper


def _row_to_salts(salts_json: str) -> list[SaltComponent]:
    raw = json.loads(salts_json or "[]")
    return [SaltComponent(**item) for item in raw]


def _legacy_brand_salts(leg: dict[str, object]) -> list[SaltComponent]:
    salts: list[SaltComponent] = []
    for s_disp, s_str in leg["salts"]:  # type: ignore[index]
        c_inn, usan, applied, b_src = resolve_inn_usan(str(s_disp))
        salts.append(
            SaltComponent(
                display_name=str(s_disp),
                canonical_inn=c_inn,
                usan_name=usan,
                strength=str(s_str),
                strength_mg=parse_strength_mg(str(s_str)),
                bridge_applied=applied,
                bridge_source=b_src,
            )
        )
    return salts


def _search_legacy_brands(q_lower: str) -> list[DrugSearchCandidate]:
    from app.core.inn_usan import LEGACY_INDIAN_BRANDS

    scored: list[tuple[tuple[int, int, float, int], DrugSearchCandidate]] = []
    for idx, leg in enumerate(LEGACY_INDIAN_BRANDS):
        name = str(leg["name"])
        name_l = name.lower()
        aliases = [str(a).lower() for a in leg["aliases"]]  # type: ignore[attr-defined]
        exact = q_lower == name_l or q_lower in aliases
        prefix = name_l.startswith(q_lower) or any(a.startswith(q_lower) for a in aliases)
        contains = len(q_lower) >= 3 and (q_lower in name_l or any(q_lower in a for a in aliases))
        if not (exact or prefix or contains):
            continue
        rank_key = (0 if exact else 1, 0 if prefix else 1, round(-fuzz.WRatio(q_lower, name_l), 1), len(name_l))
        cand = DrugSearchCandidate(
            id=-(idx + 1),
            name=name,
            manufacturer=str(leg["manufacturer"]),
            pack_size=str(leg["pack_size"]),
            is_discontinued=False,
            source="legacy_indian_supplement",
            salts=_legacy_brand_salts(leg),
        )
        scored.append((rank_key, cand))
    scored.sort(key=lambda item: item[0])
    return [cand for _, cand in scored]


def _clean_fts_query(q: str) -> str:
    tokens = re.findall(r"[a-zA-Z0-9]+", q.strip())
    if not tokens:
        return ""
    # Wrap tokens in double quotes so uppercase words like NOT, AND, OR, NEAR are
    # never interpreted as FTS5 boolean operators.
    return " ".join(f'"{t}"*' for t in tokens[:6])


@lru_cache(maxsize=512)
def _search_indian_drugs_cached(db_key: str, q_lower: str, fts_expr: str, limit: int) -> tuple[DrugSearchCandidate, ...]:
    low, high = _prefix_bounds(q_lower)
    with get_knowledge_conn() as conn:
        # 1) Pull exact/prefix matches first via B-tree range scan, then FTS5 matches
        rows = conn.execute(
            """
            WITH candidate_ids AS (
                SELECT id FROM indian_drugs
                WHERE name_lower >= ? AND name_lower < ?
                ORDER BY
                    CASE WHEN name_lower = ? THEN 0 ELSE 1 END,
                    is_discontinued ASC,
                    name_len ASC
                LIMIT 60
            ),
            fts_ids AS (
                SELECT rowid AS id FROM indian_drugs_fts
                WHERE indian_drugs_fts MATCH ?
                LIMIT 120
            ),
            merged AS (
                SELECT id FROM candidate_ids
                UNION
                SELECT id FROM fts_ids
            )
            SELECT d.id, d.name, d.name_lower, d.name_len, d.manufacturer,
                   d.pack_size, d.is_discontinued, d.salts_json, d.source
            FROM indian_drugs d
            JOIN merged m ON d.id = m.id
            """,
            (low, high, q_lower, fts_expr),
        ).fetchall()

    # Deterministic re-rank: exact -> prefix (active) -> token prefix -> fuzz WRatio -> shorter name
    scored: list[tuple[tuple[int, int, float, int], DrugSearchCandidate]] = []
    for r in rows:
        nm_l = r["name_lower"]
        is_exact = 0 if nm_l == q_lower else 1
        is_prefix = 0 if nm_l.startswith(q_lower) else 1
        is_disc = int(r["is_discontinued"])
        is_legacy = 0 if r["source"] == "legacy_indian_supplement" else 1
        sim = fuzz.WRatio(q_lower, nm_l)
        rank_key = (is_exact, is_prefix, is_disc, round(-sim, 1), int(r["name_len"]), is_legacy)
        cand = DrugSearchCandidate(
            id=int(r["id"]),
            name=str(r["name"]),
            manufacturer=r["manufacturer"],
            pack_size=r["pack_size"],
            is_discontinued=bool(is_disc),
            source=str(r["source"]),
            salts=_row_to_salts(r["salts_json"]),
        )
        scored.append((rank_key, cand))  # type: ignore[arg-type]

    scored.sort(key=lambda x: x[0])
    # Deduplicate identical (name_lower, salts) rows from CSV duplicates
    seen: set[str] = set()
    results: list[DrugSearchCandidate] = []
    for _, cand in scored:
        key = f"{cand.name.lower()}|{'+'.join(s.canonical_inn for s in cand.salts)}"
        if key in seen:
            continue
        seen.add(key)
        results.append(cand)
        if len(results) >= limit:
            break
    return tuple(results)


def search_indian_drugs(query: str, limit: int = 12) -> list[DrugSearchCandidate]:
    """Prefix-prioritized search across 253k Indian medicines + legacy supplement."""
    q = re.sub(r"([a-zA-Z])(\d)", r"\1 \2", (query or "").strip())
    q = re.sub(r"\s+", " ", q)
    if len(q) < 2:
        return []
    q_lower = q.lower()
    legacy_matches = _search_legacy_brands(q_lower)
    fts_expr = _clean_fts_query(q)
    db_matches = (
        list(_search_indian_drugs_cached(str(settings.knowledge_db_path), q_lower, fts_expr, limit))
        if fts_expr
        else []
    )
    if not legacy_matches:
        return db_matches

    merged: list[DrugSearchCandidate] = []
    seen_names: set[str] = set()
    for cand in [*legacy_matches, *db_matches]:
        name_key = cand.name.lower()
        if name_key in seen_names:
            continue
        seen_names.add(name_key)
        merged.append(cand)
        if len(merged) >= limit:
            break
    return merged


def _rxnorm_cached_ingredients(term: str) -> Optional[tuple[str, list[SaltComponent]]]:
    """Query NIH RxNorm approximateTerm -> allrelated (TTY='IN') with SQLite cache."""
    clean_term = re.sub(r"\s+", " ", term.strip().lower())
    if not clean_term:
        return None
    cache_key = f"rxnorm:approx:{clean_term}"

    with get_knowledge_conn() as conn:
        row = conn.execute(
            "SELECT payload_json FROM api_cache WHERE cache_key = ?", (cache_key,)
        ).fetchone()
        if row:
            payload = json.loads(row["payload_json"])
            if not payload.get("found"):
                return None
            return payload["brand_name"], [SaltComponent(**s) for s in payload["salts"]]

    try:
        client = _get_rxnorm_client()
        r1 = client.get(
            "https://rxnav.nlm.nih.gov/REST/approximateTerm.json",
            params={"term": clean_term, "maxEntries": 3},
        )
        if r1.status_code != 200:
            return None
        cands = r1.json().get("approximateGroup", {}).get("candidate") or []
        if not cands:
            _save_cache(cache_key, "rxnorm", {"found": False})
            return None
        top = cands[0]
        score_val = float(top.get("score") or 0)
        if score_val < 12.0:
            _save_cache(cache_key, "rxnorm", {"found": False})
            return None
        rxcui = str(top["rxcui"])
        matched_name = str(top.get("name") or term)

        # Extract pure active ingredients (TTY='IN' strictly represents Ingredient concepts)
        r2 = client.get(f"https://rxnav.nlm.nih.gov/REST/rxcui/{rxcui}/allrelated.json")
        if r2.status_code != 200:
            return None
        groups = r2.json().get("allRelatedGroup", {}).get("conceptGroup") or []
        ing_names: list[str] = []
        for grp in groups:
            if grp.get("tty") == "IN":
                for cp in grp.get("conceptProperties") or []:
                    nm = str(cp.get("name") or "").strip()
                    if nm:
                        ing_names.append(nm)
        if not ing_names:
            _save_cache(cache_key, "rxnorm", {"found": False})
            return None

        salts: list[SaltComponent] = []
        for ing in dict.fromkeys(ing_names):
            c_inn, usan, applied, b_src = resolve_inn_usan(ing)
            salts.append(
                SaltComponent(
                    display_name=ing.title(),
                    canonical_inn=c_inn,
                    usan_name=usan,
                    strength=None,
                    strength_mg=None,
                    bridge_applied=applied,
                    bridge_source=b_src,
                )
            )
        _save_cache(
            cache_key,
            "rxnorm",
            {
                "found": True,
                "brand_name": matched_name,
                "rxcui": rxcui,
                "salts": [s.model_dump() for s in salts],
            },
        )
        return matched_name, salts
    except Exception:
        return None


def _save_cache(cache_key: str, provider: str, payload: dict) -> None:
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


@lru_cache(maxsize=512)
def _is_sider_drug_cached(db_key: str, c_inn: str, usan: str) -> bool:
    with get_knowledge_conn() as conn:
        r = conn.execute(
            "SELECT 1 FROM sider_drugs WHERE canonical_name = ? OR canonical_name = ? LIMIT 1",
            (c_inn, usan),
        ).fetchone()
    return r is not None


def _check_if_generic_salt_known(query_clean: str) -> Optional[SaltComponent]:
    c_inn, usan, applied, b_src = resolve_inn_usan(query_clean)
    if not c_inn:
        return None
    if _is_sider_drug_cached(str(settings.knowledge_db_path), c_inn, usan):
        return SaltComponent(
            display_name=c_inn.title(),
            canonical_inn=c_inn,
            usan_name=usan,
            strength=None,
            strength_mg=parse_strength_mg(query_clean),
            bridge_applied=applied,
            bridge_source=b_src,
        )
    return None


def _normalize_ocr_digits(q: str) -> str:
    """Fix common digit-letter typos in strength tokens like '65o'->'650', '5oo'->'500', '4o'->'40'."""
    fixed = re.sub(r"(\d)[oO]+(?=\b|\s|mg|mcg|g|ml)", lambda m: m.group(1) + "0" * (len(m.group(0)) - 1), q)
    fixed = re.sub(r"([a-zA-Z])(\d)", r"\1 \2", fixed)
    return re.sub(r"\s+", " ", fixed).strip()


_FORM_WORDS_RE = re.compile(
    r"\b(tablet|tablets|capsule|capsules|syrup|gel|injection|drops|suspension|sr|pr|er|cr|xl|dt|md|ds|duo|plus|forte)\b"
)


def _brand_alpha_stem(s: str) -> str:
    """Pure alphabetic brand stem (dosage forms & numeric strengths stripped) so matching '500' never inflates fuzzy brand scores."""
    clean = _FORM_WORDS_RE.sub(" ", s.lower())
    clean = re.sub(r"\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|gm|ml|iu|%)?\b", " ", clean)
    clean = re.sub(r"[^a-z\s]", " ", clean)
    return re.sub(r"\s+", " ", clean).strip()


def _norm_dosage_compare(s: str) -> str:
    """Normalize dosage-form words and unit attachments ('500mg' -> '500') for exact brand equality."""
    t = _FORM_WORDS_RE.sub(" ", s.lower())
    t = re.sub(r"(\d+(?:\.\d+)?)\s*(mg|mcg|g|gm|ml|iu)\b", r"\1", t)
    return re.sub(r"\s+", " ", t).strip()


def _fuzzy_indian_typo_scan(q_norm: str) -> Optional[DrugIdentityResult]:
    """Recover genuine mid-word brand typos (e.g. Combiflm, augmentn 625, Glycomt 500) strictly with confirmation."""
    q_l = q_norm.lower().strip()
    q_alpha = _brand_alpha_stem(q_l)
    # Require >= 5 alphabetic stem letters so short/unknown words (e.g. 'Eno', 'Xyz 500') are never hijacked.
    if len(q_l) < 4 or len(q_alpha) < 5:
        return None
    prefix1 = q_l[0]
    prefix2 = q_l[:2] if len(q_l) >= 2 and q_l[:2].isalpha() else prefix1
    q_len = len(q_l)
    min_len = max(3, q_len - 2)
    max_len = q_len + 14
    target_len = q_len + 7

    low2, high2 = _prefix_bounds(prefix2)
    with get_knowledge_conn() as conn:
        rows = conn.execute(
            """
            SELECT name, name_lower, manufacturer, pack_size, is_discontinued, salts_json
            FROM indian_drugs
            WHERE +is_discontinued = 0
              AND salt_count > 0
              AND name_lower >= ? AND name_lower < ?
              AND +name_len BETWEEN ? AND ?
            ORDER BY ABS(name_len - ?) ASC, name_len ASC
            LIMIT 800
            """,
            (low2, high2, min_len, max_len, target_len),
        ).fetchall()
        if not rows and prefix1 != prefix2:
            low1, high1 = _prefix_bounds(prefix1)
            rows = conn.execute(
                """
                SELECT name, name_lower, manufacturer, pack_size, is_discontinued, salts_json
                FROM indian_drugs
                WHERE +is_discontinued = 0
                  AND salt_count > 0
                  AND name_lower >= ? AND name_lower < ?
                  AND +name_len BETWEEN ? AND ?
                ORDER BY ABS(name_len - ?) ASC, name_len ASC
                LIMIT 800
                """,
                (low1, high1, min_len, max_len, target_len),
            ).fetchall()

    if not rows:
        return None

    best_row = None
    best_score = 0.0
    q_words = q_alpha.split()
    q_nums = re.findall(r"\b\d+(?:\.\d+)?\b", q_l)

    for r in rows:
        nm_l = str(r["name_lower"])
        nm_alpha = _brand_alpha_stem(nm_l)
        if not nm_alpha:
            continue
        # Score strictly on pure alphabetic brand stems using full-string fuzz.ratio (no WRatio / shared '500' inflation).
        stem_score = fuzz.ratio(q_alpha, nm_alpha)
        if len(q_words) == 1 and len(nm_alpha.split()) > 1:
            joined_score = fuzz.ratio(q_alpha, nm_alpha.replace(" ", ""))
            if joined_score < 88.0:
                continue
            stem_score = max(stem_score, joined_score)
        if stem_score < 84.0:
            continue
        # Prefer matching strength (e.g. Glycomt 500 -> Glycomet 500) instead of Glycomet 250.
        nm_nums = re.findall(r"\b\d+(?:\.\d+)?\b", nm_l)
        strength_bonus = 2.0 if (q_nums and q_nums == nm_nums) else (-2.0 if (q_nums and nm_nums) else 0.0)
        total_score = stem_score + strength_bonus
        if total_score > best_score:
            best_score = total_score
            best_row = r

    if best_row is not None and best_score >= 84.0:
        return DrugIdentityResult(
            query=q_norm,
            resolved_brand=str(best_row["name"]),
            manufacturer=best_row["manufacturer"],
            pack_size=best_row["pack_size"],
            is_discontinued=bool(best_row["is_discontinued"]),
            identity_confidence="fuzzy_confirm_required",
            confidence_score=round(min(0.92, best_score / 100.0), 2),
            needs_confirmation=True,
            resolution_source="Indian Medicine Catalogue (Typo Recovery — Please Confirm)",
            salts=_row_to_salts(best_row["salts_json"]),
        )
    return None


def resolve_drug_identity(query: str, allow_rxnorm: bool = True) -> DrugIdentityResult:
    """Resolve an Indian or global brand/generic name with explicit confidence & provenance."""
    orig_clean = re.sub(r"\s+", " ", (query or "").strip())
    raw_q = _normalize_ocr_digits(orig_clean)
    ocr_modified = raw_q.lower() != re.sub(r"([a-zA-Z])(\d)", r"\1 \2", orig_clean).lower()
    if not raw_q:
        return DrugIdentityResult(
            query=query,
            resolved_brand=query,
            identity_confidence="unresolved",
            confidence_score=0.0,
            needs_confirmation=True,
            resolution_source="Empty input",
            salts=[],
        )

    q_lower = raw_q.lower()

    # 1) Check Legacy/OTC Indian aliases explicitly (e.g., Incidal, Disprin, Dolo 650)
    from app.core.inn_usan import LEGACY_INDIAN_BRANDS

    for leg in LEGACY_INDIAN_BRANDS:
        aliases: list[str] = leg["aliases"]  # type: ignore[assignment]
        if q_lower in aliases:
            return DrugIdentityResult(
                query=raw_q,
                resolved_brand=str(leg["name"]),
                manufacturer=str(leg["manufacturer"]),
                pack_size=str(leg["pack_size"]),
                is_discontinued=False,
                identity_confidence="legacy_supplement",
                confidence_score=0.98,
                needs_confirmation=False,
                resolution_source="Curated Indian OTC / Legacy Supplement",
                salts=_legacy_brand_salts(leg),
            )

    # 2) Query 253k Indian Medicine FTS5 index
    candidates = search_indian_drugs(raw_q, limit=5)
    if candidates:
        top = candidates[0]
        top_lower = top.name.lower()
        top_no_form = _norm_dosage_compare(top_lower)
        q_no_form = _norm_dosage_compare(q_lower)
        sim = fuzz.WRatio(q_lower, top_lower) / 100.0

        if top_lower == q_lower or top_no_form == q_no_form:
            return DrugIdentityResult(
                query=orig_clean or raw_q,
                resolved_brand=top.name,
                manufacturer=top.manufacturer,
                pack_size=top.pack_size,
                is_discontinued=top.is_discontinued,
                identity_confidence="fuzzy_confirm_required" if ocr_modified else "exact_catalogue",
                confidence_score=0.92 if ocr_modified else 1.0,
                needs_confirmation=ocr_modified,
                resolution_source=(
                    "Indian Medicine Catalogue (OCR Typo Recovery — Please Confirm)"
                    if ocr_modified
                    else "Indian Medicine Catalogue (253k)"
                ),
                salts=top.salts,
            )

        if top_lower.startswith(q_lower) and len(top.salts) > 0:
            # Check if the matched brand has extra non-dosage-form letters beyond the query
            # (e.g. "Pan" -> "Pany Tablet", "Cipla" -> "Ciplactin", "Telma" -> "Telma H").
            tail = top_lower[len(q_lower):].strip()
            tail_clean = re.sub(
                r"\b(tablet|tablets|capsule|capsules|syrup|gel|injection|drops|sr|pr|er|cr|xl|duo|plus|"
                r"\d+(?:\.\d+)?\s*(?:mg|mcg|g|gm|ml)|mg|mcg|gm|ml)\b",
                "",
                tail,
            ).strip(" -/+")
            if tail_clean:
                return DrugIdentityResult(
                    query=raw_q,
                    resolved_brand=top.name,
                    manufacturer=top.manufacturer,
                    pack_size=top.pack_size,
                    is_discontinued=top.is_discontinued,
                    identity_confidence="fuzzy_confirm_required",
                    confidence_score=round(min(0.87, max(0.75, sim)), 2),
                    needs_confirmation=True,
                    resolution_source="Indian Medicine Catalogue (Ambiguous Prefix — Please Confirm)",
                    salts=top.salts,
                )
            return DrugIdentityResult(
                query=raw_q,
                resolved_brand=top.name,
                manufacturer=top.manufacturer,
                pack_size=top.pack_size,
                is_discontinued=top.is_discontinued,
                identity_confidence="prefix_catalogue",
                confidence_score=round(max(0.88, sim), 2),
                needs_confirmation=False,
                resolution_source="Indian Medicine Catalogue (Prefix Match)",
                salts=top.salts,
            )

    # 3) Check if user typed a known generic ingredient directly (e.g., Metformin 500, Paracetamol)
    # before falling back to fuzzy brand guesses that could match an FDC.
    stripped_strength = re.sub(r"\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|gm|ml)\b", "", q_lower).strip()
    generic_salt = _check_if_generic_salt_known(stripped_strength)
    if generic_salt:
        return DrugIdentityResult(
            query=raw_q,
            resolved_brand=raw_q.title(),
            identity_confidence="exact_catalogue",
            confidence_score=0.95,
            needs_confirmation=False,
            resolution_source="Direct Generic Ingredient (SIDER Indexed)",
            salts=[generic_salt],
        )

    if candidates:
        top = candidates[0]
        top_lower = top.name.lower()
        q_alpha = _brand_alpha_stem(q_lower)
        top_alpha = _brand_alpha_stem(top_lower)
        stem_sim = fuzz.ratio(q_alpha, top_alpha) / 100.0 if (q_alpha and top_alpha) else 0.0
        sim = fuzz.WRatio(q_lower, top_lower) / 100.0
        if len(q_alpha) >= 4 and stem_sim >= 0.80 and sim >= 0.78 and len(top.salts) > 0:
            return DrugIdentityResult(
                query=raw_q,
                resolved_brand=top.name,
                manufacturer=top.manufacturer,
                pack_size=top.pack_size,
                is_discontinued=top.is_discontinued,
                identity_confidence="fuzzy_confirm_required",
                confidence_score=round(min(sim, stem_sim), 2),
                needs_confirmation=True,
                resolution_source="Indian Medicine Catalogue (Fuzzy Match — Please Confirm)",
                salts=top.salts,
            )

    # 4) Fast local typo scan across Indian medicines (e.g. Combiflm, augmentn 625, dolo 65o)
    typo_match = _fuzzy_indian_typo_scan(raw_q)
    if typo_match:
        return typo_match

    # 5) Fallback to NIH NLM RxNorm (Global US/International brands)
    if allow_rxnorm:
        rx = _rxnorm_cached_ingredients(raw_q)
        if not rx and stripped_strength and stripped_strength != q_lower:
            rx = _rxnorm_cached_ingredients(stripped_strength)
        if rx:
            rx_brand, rx_salts = rx
            return DrugIdentityResult(
                query=raw_q,
                resolved_brand=rx_brand,
                identity_confidence="rxnorm_match",
                confidence_score=0.86,
                needs_confirmation=fuzz.WRatio(q_lower, rx_brand.lower()) < 82,
                resolution_source="NIH NLM RxNorm (approximateTerm + IN ingredients)",
                salts=rx_salts,
            )

    return DrugIdentityResult(
        query=raw_q,
        resolved_brand=raw_q,
        identity_confidence="unresolved",
        confidence_score=0.0,
        needs_confirmation=True,
        resolution_source="Unresolved — Please select brand or enter a recognized active ingredient",
        salts=[],
    )
