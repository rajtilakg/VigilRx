from __future__ import annotations

import csv
import gzip
import hashlib
import json
import re
import shutil
import sqlite3
import sys
import time
import urllib.request
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import settings
from app.core.inn_usan import LEGACY_INDIAN_BRANDS, parse_strength_mg, resolve_inn_usan

SIDER_FILES = {
    "drug_names.tsv": "http://sideeffects.embl.de/media/download/drug_names.tsv",
    "meddra_all_se.tsv.gz": "http://sideeffects.embl.de/media/download/meddra_all_se.tsv.gz",
    "meddra_freq.tsv.gz": "http://sideeffects.embl.de/media/download/meddra_freq.tsv.gz",
}

# Byte-identical Internet Archive snapshots of the official SIDER 4.1 files, used when
# sideeffects.embl.de is unreachable (it was refusing connections in Dec 2026).
SIDER_ARCHIVE_MIRRORS = {
    "drug_names.tsv": "https://web.archive.org/web/20260722233850id_/http://sideeffects.embl.de/media/download/drug_names.tsv",
    "meddra_all_se.tsv.gz": "https://web.archive.org/web/20220502234558id_/http://sideeffects.embl.de/media/download/meddra_all_se.tsv.gz",
    "meddra_freq.tsv.gz": "https://web.archive.org/web/20260827035821id_/https://sideeffects.embl.de/media/download/meddra_freq.tsv.gz",
}

# MD5 + size of the SIDER 4.1 (2015-10-21) release files. Every source is verified against these,
# so a truncated download or a changed upstream file can never silently corrupt knowledge.db.
SIDER_MD5 = {
    "drug_names.tsv": "ffec201670bf8599a7a22b2dd811fc89",
    "meddra_all_se.tsv.gz": "e05270a185a67b059466e26549da425e",
    "meddra_freq.tsv.gz": "f96490165d34b8182c3fcffe72c56351",
}
SIDER_SIZE = {
    "drug_names.tsv": 34_759,
    "meddra_all_se.tsv.gz": 2_381_171,
    "meddra_freq.tsv.gz": 2_058_445,
}

# Single source of truth: the verified release files ship in the repository at
# backend/data/raw/ (see the README there), so building needs no network access to SIDER.
SHIPPED_SIDER_DIR = BACKEND_ROOT / "data" / "raw"
# Legacy location from an earlier layout; still accepted if present.
LEGACY_SIDER_DIR = BACKEND_ROOT / "sider"

# Curated patient-friendly / Hinglish -> MedDRA Preferred Term aliases for deterministic matching.
CURATED_SYMPTOM_ALIASES: list[tuple[str, str]] = [
    ("chakkar", "Dizziness"),
    ("spinning head", "Vertigo"),
    ("room spinning", "Vertigo"),
    ("head spinning", "Vertigo"),
    ("sar ghoom", "Dizziness"),
    ("giddy", "Dizziness"),
    ("lightheaded", "Dizziness"),
    ("light headed", "Dizziness"),
    ("metallic taste", "Dysgeusia"),
    ("bitter taste", "Dysgeusia"),
    ("weird taste", "Dysgeusia"),
    ("altered taste", "Dysgeusia"),
    ("taste change", "Dysgeusia"),
    ("muh ka swaad", "Dysgeusia"),
    ("ulti", "Vomiting"),
    ("throwing up", "Vomiting"),
    ("puking", "Vomiting"),
    ("ji machlana", "Nausea"),
    ("matli", "Nausea"),
    ("queasy", "Nausea"),
    ("loose motion", "Diarrhoea"),
    ("loose motions", "Diarrhoea"),
    ("watery stool", "Diarrhoea"),
    ("pet kharab", "Diarrhoea"),
    ("dast", "Diarrhoea"),
    ("pet dard", "Abdominal pain"),
    ("stomach ache", "Abdominal pain"),
    ("stomach pain", "Abdominal pain"),
    ("belly pain", "Abdominal pain"),
    ("acidity", "Dyspepsia"),
    ("heartburn", "Dyspepsia"),
    ("jalan", "Dyspepsia"),
    ("stomach burning", "Dyspepsia"),
    ("stomach is burning", "Dyspepsia"),
    ("stomach burns", "Dyspepsia"),
    ("burning stomach", "Dyspepsia"),
    ("pet mein jalan", "Dyspepsia"),
    ("pet me jalan", "Dyspepsia"),
    ("pet jal raha", "Dyspepsia"),
    ("seene mein jalan", "Dyspepsia"),
    ("burning in stomach", "Dyspepsia"),
    ("burning in my stomach", "Dyspepsia"),
    ("burning sensation in stomach", "Dyspepsia"),
    ("gastric", "Dyspepsia"),
    ("black stool", "Melaena"),
    ("black stools", "Melaena"),
    ("tarry stool", "Melaena"),
    ("kali potty", "Melaena"),
    ("mouth ulcer", "Mouth ulceration"),
    ("mouth ulcers", "Mouth ulceration"),
    ("munh ke chhale", "Mouth ulceration"),
    ("chhale", "Mouth ulceration"),
    ("gas", "Flatulence"),
    ("bloating", "Abdominal distension"),
    ("constipated", "Constipation"),
    ("kabz", "Constipation"),
    ("hives", "Urticaria"),
    ("itchy red bumps", "Urticaria"),
    ("red welts", "Urticaria"),
    ("skin rash", "Rash"),
    ("daane", "Rash"),
    ("khujli", "Pruritus"),
    ("itching", "Pruritus"),
    ("itchy skin", "Pruritus"),
    ("neend", "Somnolence"),
    ("sleepy", "Somnolence"),
    ("drowsy", "Somnolence"),
    ("drowsiness", "Somnolence"),
    ("susti", "Fatigue"),
    ("tiredness", "Fatigue"),
    ("kamzori", "Asthenia"),
    ("weakness", "Asthenia"),
    # Weakness of one arm or leg is not whole-body weakness (Asthenia): it needs its own term,
    # and a doctor's check (see the limb guard in symptom_normalizer).
    ("muscle weakness", "Muscular weakness"),
    ("leg weakness", "Muscular weakness"),
    ("weak leg", "Muscular weakness"),
    ("weak legs", "Muscular weakness"),
    ("weakness in leg", "Muscular weakness"),
    ("weakness in my leg", "Muscular weakness"),
    ("weakness in legs", "Muscular weakness"),
    ("weakness in my legs", "Muscular weakness"),
    ("leg feels weak", "Muscular weakness"),
    ("legs feel weak", "Muscular weakness"),
    ("leg feels limp", "Muscular weakness"),
    ("legs feel limp", "Muscular weakness"),
    ("leg went limp", "Muscular weakness"),
    ("arm weakness", "Muscular weakness"),
    ("weak arm", "Muscular weakness"),
    ("weakness in my arm", "Muscular weakness"),
    ("arm feels weak", "Muscular weakness"),
    ("arm feels limp", "Muscular weakness"),
    ("pair mein kamzori", "Muscular weakness"),
    ("pairon mein kamzori", "Muscular weakness"),
    ("taang mein kamzori", "Muscular weakness"),
    ("haath mein kamzori", "Muscular weakness"),
    # Limping / trouble walking.
    ("limp", "Gait disturbance"),
    ("limping", "Gait disturbance"),
    ("a limp", "Gait disturbance"),
    ("limp in my leg", "Gait disturbance"),
    ("limp on my leg", "Gait disturbance"),
    ("limp in leg", "Gait disturbance"),
    ("walking with a limp", "Gait disturbance"),
    ("trouble walking", "Gait disturbance"),
    ("difficulty walking", "Gait disturbance"),
    ("difficulty in walking", "Gait disturbance"),
    ("can't walk properly", "Gait disturbance"),
    ("cannot walk properly", "Gait disturbance"),
    ("langdana", "Gait disturbance"),
    ("langda", "Gait disturbance"),
    ("chalne mein dikkat", "Gait disturbance"),
    ("chalne mein pareshani", "Gait disturbance"),
    ("sar dard", "Headache"),
    ("migraine", "Headache"),
    ("swollen ankles", "Oedema peripheral"),
    ("puffy ankles", "Oedema peripheral"),
    ("leg swelling", "Oedema peripheral"),
    ("pairon mein sujan", "Oedema peripheral"),
    ("swollen eyelids", "Periorbital oedema"),
    ("puffy eyes", "Periorbital oedema"),
    ("aankhon ke paas sujan", "Periorbital oedema"),
    ("face swelling", "Face oedema"),
    ("lip swelling", "Lip swelling"),
    ("throat swelling", "Pharyngeal oedema"),
    ("breathless", "Dyspnoea"),
    ("difficulty breathing", "Dyspnoea"),
    ("shortness of breath", "Dyspnoea"),
    ("saans phoolna", "Dyspnoea"),
    ("muscle pain", "Myalgia"),
    ("body ache", "Myalgia"),
    ("muscle ache", "Myalgia"),
    ("joint pain", "Arthralgia"),
    ("jodon mein dard", "Arthralgia"),
    ("dry mouth", "Dry mouth"),
    ("muh sukhna", "Dry mouth"),
    ("dry cough", "Cough"),
    ("khansi", "Cough"),
    ("fast heartbeat", "Palpitations"),
    ("racing heart", "Palpitations"),
    ("dil ki dhadkan", "Palpitations"),
    ("chest pain", "Chest pain"),
    ("seene mein dard", "Chest pain"),
    ("fainted", "Syncope"),
    ("blacked out", "Syncope"),
    ("behosh", "Syncope"),
    ("aankhon ke aage andhera", "Presyncope"),
    ("yellow eyes", "Jaundice"),
    ("peeliya", "Jaundice"),
    ("hair fall", "Alopecia"),
    ("hair loss", "Alopecia"),
    ("baal jhadna", "Alopecia"),
    ("confusion", "Confusional state"),
    ("disoriented", "Confusional state"),
    ("fell down", "Fall"),
    ("blurry vision", "Vision blurred"),
    ("blurred vision", "Vision blurred"),
    ("dhundhla dikhna", "Vision blurred"),
    ("ringing in ears", "Tinnitus"),
    ("kaan bajna", "Tinnitus"),
    ("trembling", "Tremor"),
    ("shaking hands", "Tremor"),
    ("haath kaampna", "Tremor"),
    ("low blood sugar", "Hypoglycaemia"),
    ("sweating and shakiness", "Hypoglycaemia"),
    ("blood in stool", "Gastrointestinal haemorrhage"),
    ("bleeding", "Haemorrhage"),
    ("numbness", "Hypoaesthesia"),
    ("tingling", "Paraesthesia"),
    ("pins and needles", "Paraesthesia"),
    ("sleeplessness", "Insomnia"),
    ("neend na aana", "Insomnia"),
    ("anxiety", "Anxiety"),
    ("ghabrahat", "Anxiety"),
    ("sweating", "Hyperhidrosis"),
    ("paseena", "Hyperhidrosis"),
    ("runny nose", "Rhinorrhoea"),
    ("running nose", "Rhinorrhoea"),
    ("rhinorrhea", "Rhinorrhoea"),
    ("naak behna", "Rhinorrhoea"),
    ("stuffy nose", "Nasal congestion"),
    ("blocked nose", "Nasal congestion"),
    ("sore throat", "Oropharyngeal pain"),
    ("common cold", "Nasopharyngitis"),
    ("upset stomach", "Dyspepsia"),
    ("blurry eyesight", "Vision blurred"),
    ("ringing in ear", "Tinnitus"),
    ("sir dard", "Headache"),
    ("fever", "Body temperature increased"),
    ("bukhar", "Body temperature increased"),
]


def _md5(path: Path) -> str:
    h = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _verify_problem(path: Path, filename: str) -> str | None:
    """None if `path` is the exact SIDER 4.1 release file, else a human-readable reason."""
    if not path.exists():
        return "missing"
    size = path.stat().st_size
    if size != SIDER_SIZE[filename]:
        return f"size {size:,} B, expected {SIDER_SIZE[filename]:,} B (truncated or wrong file)"
    digest = _md5(path)
    if digest != SIDER_MD5[filename]:
        return f"md5 {digest}, expected {SIDER_MD5[filename]}"
    return None


def _is_verified(path: Path, filename: str) -> bool:
    return _verify_problem(path, filename) is None


def _download_verified(url: str, dest: Path, filename: str) -> bool:
    tmp = dest.with_suffix(dest.suffix + ".part")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "VigilRx/1.0"})
        with urllib.request.urlopen(req, timeout=120) as resp, open(tmp, "wb") as out:
            shutil.copyfileobj(resp, out)
    except Exception as exc:  # noqa: BLE001 - any network failure just means "try next source"
        print(f"[SIDER]   unavailable: {type(exc).__name__}: {exc}")
        tmp.unlink(missing_ok=True)
        return False
    if not _is_verified(tmp, filename):
        print("[SIDER]   rejected: checksum does not match the SIDER 4.1 release")
        tmp.unlink(missing_ok=True)
        return False
    tmp.replace(dest)
    return True


class SiderVerificationError(RuntimeError):
    """No source produced a byte-exact SIDER 4.1 file; the build stops before touching knowledge.db."""


def download_sider_files(raw_dir: Path) -> dict[str, Path]:
    """Obtain checksum-verified SIDER 4.1 files.

    Source order: backend/data/raw/ (shipped with the repo; also `raw_dir` when DATA_DIR is
    customised) -> backend/sider/ (legacy layout) -> official EMBL server -> Internet Archive
    snapshot. A file that fails its size/md5 check is never used; if no source yields the exact
    release bytes the build stops with SiderVerificationError before any database is written.
    """
    raw_dir.mkdir(parents=True, exist_ok=True)
    paths: dict[str, Path] = {}
    for filename, official_url in SIDER_FILES.items():
        dest = raw_dir / filename
        rejected: list[str] = []
        local_sources = list(dict.fromkeys([dest, SHIPPED_SIDER_DIR / filename, LEGACY_SIDER_DIR / filename]))
        found = None
        for src in local_sources:
            problem = _verify_problem(src, filename)
            if problem is None:
                found = src
                break
            if problem != "missing":
                rejected.append(f"{src}: {problem}")
                print(f"[SIDER] REJECTED {src}: {problem}")

        if found is not None:
            if found != dest:
                shutil.copyfile(found, dest)
            print(f"[SIDER] Using verified local {found}")
        else:
            for label, url in (("official EMBL", official_url), ("Internet Archive mirror", SIDER_ARCHIVE_MIRRORS[filename])):
                print(f"[SIDER] {filename}: no verified local copy; downloading from {label} ...")
                if _download_verified(url, dest, filename):
                    break
                rejected.append(f"{label} ({url}): unavailable or failed checksum")
            else:
                raise SiderVerificationError(
                    f"No verified copy of SIDER 4.1 {filename} (expected {SIDER_SIZE[filename]:,} B, "
                    f"md5 {SIDER_MD5[filename]}). Tried:\n  - "
                    + "\n  - ".join(rejected or ["(no local copies found)"])
                    + f"\nPut the original release file at {SHIPPED_SIDER_DIR / filename}. "
                    "knowledge.db was NOT modified."
                )
        paths[filename] = dest
    return paths


# SIDER drug names that are truncated "<x> acid" names end in "-ic"; these "-ic" names are not acids.
SIDER_TRUNCATED_ACID_RE = re.compile(r"[a-z0-9-]+ic")
SIDER_NON_ACID_IC_NAMES = {"nitric", "arsenic", "epitopic"}

# CIOMS frequency bands, keyed by the HIGHEST incidence reported on any label.
_FREQ_BANDS = ((0.10, "very common"), (0.01, "common"), (0.001, "uncommon"), (0.0001, "rare"), (0.0, "very rare"))


_WORD_BANDS = {
    "very common": "very common", "common": "common", "frequent": "common",
    "uncommon": "uncommon", "infrequent": "uncommon", "rare": "rare", "very rare": "very rare",
}


def _pct(x: float) -> str:
    return f"{x * 100:.2g}%" if x < 0.01 else f"{x * 100:.1f}".rstrip("0").rstrip(".") + "%"


def summarize_frequencies(
    entries: list[tuple[str, float | None, float | None]],
) -> tuple[str | None, float | None, float | None]:
    """Collapse all SIDER frequency rows for one (drug, reaction) into (text, lower, upper).

    SIDER has two kinds of rows:
    * measured rates ("5.6%", "1 to 2"): lower/upper are the actual incidence;
    * label wording ("common", "rare", "postmarketing"): lower/upper are just the bounds of that
      category (e.g. common = 1%-100%), so they must NOT be read as measured rates.
    The band is the most frequent one supported by either kind; the range shown is built from
    measured rates only. 0% rows are zero-incidence arms and are ignored.
    """
    measured: list[tuple[float | None, float]] = []
    word_bands: list[str] = []
    postmarketing = False
    for desc, lo, hi in entries:
        d = desc.lower().strip()
        if d == "postmarketing":
            postmarketing = True
        elif d in _WORD_BANDS:
            word_bands.append(_WORD_BANDS[d])
        elif hi is not None and hi > 0 and any(ch.isdigit() for ch in d):
            measured.append((lo if lo and lo > 0 else None, hi))

    bands = list(word_bands)
    if measured:
        top = max(hi for _, hi in measured)
        bands.append(next(name for floor, name in _FREQ_BANDS if top >= floor))
    if not bands:
        if postmarketing:
            return "postmarketing reports (frequency not quantified)", None, None
        return None, None, None
    band = min(bands, key=[name for _, name in _FREQ_BANDS].index)  # most frequent band wins

    if not measured:
        return f"{band} (label wording)", None, None
    lows = [lo for lo, _ in measured if lo is not None] or [hi for _, hi in measured]
    low, high = min(lows), max(hi for _, hi in measured)
    if abs(high - low) < 1e-9:
        return f"{band} (~{_pct(high)} in label data)", low, high
    return f"{band} ({_pct(low)}–{_pct(high)} across {len(measured)} label entries)", low, high


# Words too general to stand for a narrower term's rate ("Abdominal pain upper" may borrow from
# "Abdominal pain", but never from bare "Pain").
_GENERIC_TERMS = {
    "pain", "disorder", "disease", "reaction", "syndrome", "infection", "abnormal", "increased",
    "decreased", "discomfort", "upper", "lower", "peripheral", "acute", "chronic", "local", "site",
}


_QUALIFIER_WORDS = {
    "peripheral", "upper", "lower", "postural", "generalised", "localised", "pruritic", "erythematous",
    "macular", "papular", "maculo-papular", "nocturnal", "intermittent", "transient", "facial",
}


_SKIN_PATTERN_WORDS = {"pruritic", "erythematous", "macular", "papular", "maculo-papular"}


def _broader_term_rate(freq_map, stitch_flat: str, term_name: str):
    """Labels often give a rate only for the broader term ("Oedema" 14.6% for amlodipine, while the
    reaction is filed as "Oedema peripheral"). Borrow the broader term's rate, and say so."""
    words = term_name.lower().split()
    if len(words) < 2:
        return None
    for i in range(len(words)):
        # Only drop words that narrow where/how a symptom shows; dropping "aplastic" from
        # "Aplastic anaemia" or "rectal" from "Rectal haemorrhage" changes what it is.
        if words[i] not in _QUALIFIER_WORDS:
            continue
        broader = " ".join(words[:i] + words[i + 1 :])
        # Skin-pattern words only qualify skin terms ("Macular oedema" is an eye disease).
        if words[i] in _SKIN_PATTERN_WORDS and broader not in ("rash", "pruritus", "erythema"):
            continue
        if broader in _GENERIC_TERMS:
            continue
        info = freq_map.get((stitch_flat, broader))
        if info and info[0] and not info[0].startswith("postmarketing"):
            return (f"{info[0]} [rate given for {broader}]", info[1], info[2])
    return None


def parse_composition_field(raw: str) -> list[dict[str, object]]:
    """Parse Indian CSV short_composition strings like 'Amoxycillin  (500mg) ' or 'Salt A + Salt B'."""
    text = re.sub(r"\s+", " ", (raw or "").strip())
    if not text:
        return []
    parts = [p.strip() for p in re.split(r"\s*\+\s*", text) if p.strip()]
    salts: list[dict[str, object]] = []
    for part in parts:
        m = re.match(r"^(.*?)\s*\(([^)]+)\)\s*$", part)
        if m:
            raw_salt = m.group(1).strip()
            strength = m.group(2).strip()
        else:
            raw_salt = part
            strength = None
        if not raw_salt:
            continue
        canonical_inn, usan_name, bridge_applied, bridge_source = resolve_inn_usan(raw_salt)
        if not canonical_inn:
            continue
        salts.append(
            {
                "display_name": raw_salt,
                "canonical_inn": canonical_inn,
                "usan_name": usan_name,
                "strength": strength,
                "strength_mg": parse_strength_mg(strength),
                "bridge_applied": bridge_applied,
                "bridge_source": bridge_source,
            }
        )
    return salts


def build_knowledge_db() -> None:
    t0 = time.time()
    data_dir = settings.data_path
    raw_dir = data_dir / "raw"
    db_path = settings.knowledge_db_path
    csv_path = settings.india_csv_path

    if not csv_path.exists():
        raise FileNotFoundError(f"Indian medicine CSV not found at {csv_path}")

    sider_paths = download_sider_files(raw_dir)

    tmp_db = db_path.with_suffix(".tmp.db")
    if tmp_db.exists():
        tmp_db.unlink()

    conn = sqlite3.connect(str(tmp_db))
    conn.execute("PRAGMA journal_mode=OFF;")
    conn.execute("PRAGMA synchronous=OFF;")

    conn.executescript(
        """
        CREATE TABLE indian_drugs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            csv_id TEXT,
            name TEXT NOT NULL,
            name_lower TEXT NOT NULL,
            name_len INTEGER NOT NULL,
            manufacturer TEXT,
            pack_size TEXT,
            med_type TEXT,
            is_discontinued INTEGER NOT NULL DEFAULT 0,
            composition_raw TEXT NOT NULL,
            salts_json TEXT NOT NULL,
            salt_count INTEGER NOT NULL DEFAULT 0,
            source TEXT NOT NULL DEFAULT 'indian_csv'
        );

        CREATE VIRTUAL TABLE indian_drugs_fts USING fts5(
            name,
            composition_raw,
            content='indian_drugs',
            content_rowid='id',
            tokenize='unicode61'
        );

        CREATE TABLE sider_drugs (
            stitch_id_flat TEXT NOT NULL,
            drug_name TEXT NOT NULL,
            canonical_name TEXT NOT NULL,
            PRIMARY KEY (stitch_id_flat, canonical_name)
        );

        CREATE TABLE sider_adrs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            canonical_drug TEXT NOT NULL,
            meddra_pt TEXT NOT NULL,
            meddra_pt_lower TEXT NOT NULL,
            umls_cui TEXT,
            freq_text TEXT,
            freq_lower REAL,
            freq_upper REAL,
            -- The term the label itself used when SIDER mapped it to a different Preferred Term
            -- (e.g. label "Syncope" -> PT "Loss of consciousness"); NULL for a direct listing.
            label_term TEXT
        );

        CREATE TABLE meddra_terms (
            meddra_pt TEXT PRIMARY KEY,
            meddra_pt_lower TEXT NOT NULL,
            sider_drug_count INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE symptom_aliases (
            alias_lower TEXT PRIMARY KEY,
            meddra_pt TEXT NOT NULL
        );

        CREATE TABLE meddra_llt_synonyms (
            pt_lower TEXT NOT NULL,
            llt_term TEXT NOT NULL,
            PRIMARY KEY (pt_lower, llt_term)
        );

        CREATE TABLE csv_audit (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE api_cache (
            cache_key TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            retrieved_at TEXT NOT NULL
        );
        """
    )

    # 1. Ingest & audit Indian 253k CSV
    print(f"[CSV] Reading & auditing {csv_path} ...")
    total_rows = 0
    unique_brands: set[str] = set()
    unique_salts: set[str] = set()
    unique_combos: set[str] = set()
    discontinued_count = 0
    missing_comp_count = 0
    fdc_count = 0

    batch: list[tuple] = []
    with open(csv_path, encoding="utf-8", errors="replace", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            total_rows += 1
            name = re.sub(r"\s+", " ", (row.get("name") or "").strip())
            if not name:
                continue
            unique_brands.add(name.lower())
            is_disc = 1 if (row.get("Is_discontinued") or "").strip().upper() == "TRUE" else 0
            if is_disc:
                discontinued_count += 1

            c1 = (row.get("short_composition1") or "").strip()
            c2 = (row.get("short_composition2") or "").strip()
            salts = parse_composition_field(c1) + parse_composition_field(c2)
            if not salts:
                missing_comp_count += 1
            else:
                if len(salts) > 1:
                    fdc_count += 1
                for s in salts:
                    unique_salts.add(str(s["canonical_inn"]))
                combo_key = " + ".join(sorted(str(s["canonical_inn"]) for s in salts))
                unique_combos.add(combo_key)

            comp_raw = " + ".join(p for p in (re.sub(r"\s+", " ", c1), re.sub(r"\s+", " ", c2)) if p)
            batch.append(
                (
                    (row.get("id") or "").strip(),
                    name,
                    name.lower(),
                    len(name),
                    re.sub(r"\s+", " ", (row.get("manufacturer_name") or "").strip()),
                    re.sub(r"\s+", " ", (row.get("pack_size_label") or "").strip()),
                    (row.get("type") or "").strip(),
                    is_disc,
                    comp_raw,
                    json.dumps(salts, ensure_ascii=False),
                    len(salts),
                    "indian_csv",
                )
            )
            if len(batch) >= 10000:
                conn.executemany(
                    """
                    INSERT INTO indian_drugs (
                        csv_id, name, name_lower, name_len, manufacturer, pack_size,
                        med_type, is_discontinued, composition_raw, salts_json, salt_count, source
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    batch,
                )
                batch.clear()

    # Merge curated Legacy / OTC Indian Brand Supplement
    for item in LEGACY_INDIAN_BRANDS:
        salts = []
        comp_parts = []
        for salt_disp, strength in item["salts"]:  # type: ignore[index]
            c_inn, usan, applied, b_src = resolve_inn_usan(str(salt_disp))
            salts.append(
                {
                    "display_name": salt_disp,
                    "canonical_inn": c_inn,
                    "usan_name": usan,
                    "strength": strength,
                    "strength_mg": parse_strength_mg(str(strength)),
                    "bridge_applied": applied,
                    "bridge_source": b_src,
                }
            )
            comp_parts.append(f"{salt_disp} ({strength})")
        name = str(item["name"])
        batch.append(
            (
                "LEGACY",
                name,
                name.lower(),
                len(name),
                str(item["manufacturer"]),
                str(item["pack_size"]),
                "allopathy",
                0,
                " + ".join(comp_parts),
                json.dumps(salts, ensure_ascii=False),
                len(salts),
                "legacy_indian_supplement",
            )
        )

    if batch:
        conn.executemany(
            """
            INSERT INTO indian_drugs (
                csv_id, name, name_lower, name_len, manufacturer, pack_size,
                med_type, is_discontinued, composition_raw, salts_json, salt_count, source
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            batch,
        )
        batch.clear()

    print("[FTS5] Building full-text index over Indian medicines ...")
    conn.execute("INSERT INTO indian_drugs_fts(indian_drugs_fts) VALUES('rebuild');")
    conn.execute("CREATE INDEX idx_indian_name_lower ON indian_drugs(name_lower);")
    conn.execute("CREATE INDEX idx_indian_disc ON indian_drugs(is_discontinued, name_len);")

    # 2. Ingest SIDER 4.1 (raw TSVs have NO headers)
    print("[SIDER] Parsing drug_names.tsv ...")
    stitch_to_drugs: dict[str, list[str]] = {}
    sider_drug_rows: list[tuple[str, str, str]] = []
    with open(sider_paths["drug_names.tsv"], encoding="utf-8", errors="replace") as f:
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 2:
                continue
            stitch_flat = parts[0].strip()
            drug_name = parts[1].strip()
            # SIDER truncates "<x> acid" names to "<x>" (e.g. "mefenamic", "tranexamic"), so the
            # Indian catalogue's "Mefenamic Acid" would never match. Index both spellings.
            name_variants = [drug_name]
            if SIDER_TRUNCATED_ACID_RE.fullmatch(drug_name.lower()) and drug_name.lower() not in SIDER_NON_ACID_IC_NAMES:
                name_variants.append(f"{drug_name} acid")
            for variant in name_variants:
                c_inn, usan, _, _ = resolve_inn_usan(variant)
                canon = c_inn or variant.lower()
                stitch_to_drugs.setdefault(stitch_flat, []).append(canon)
                # Also index USAN alias if bridged
                if usan and usan != canon:
                    stitch_to_drugs[stitch_flat].append(usan)
                sider_drug_rows.append((stitch_flat, drug_name, canon))

    conn.executemany(
        "INSERT OR IGNORE INTO sider_drugs (stitch_id_flat, drug_name, canonical_name) VALUES (?, ?, ?)",
        sider_drug_rows,
    )

    # Parse meddra_freq.tsv.gz for label-reported incidence. One (drug, reaction) usually has
    # several rows (one per label / trial arm), so collect them all and summarise afterwards
    # instead of keeping whichever row happens to come first.
    print("[SIDER] Parsing meddra_freq.tsv.gz ...")
    freq_rows: dict[tuple[str, str], list[tuple[str, float | None, float | None]]] = {}
    with gzip.open(sider_paths["meddra_freq.tsv.gz"], "rt", encoding="utf-8", errors="replace") as f:
        for idx, line in enumerate(f):
            cols = line.rstrip("\n").split("\t")
            if idx == 0:
                print(f"[SIDER] Detected meddra_freq column count: {len(cols)}")
            # Columns: 0 STITCH flat, 1 STITCH stereo, 2 UMLS (label), 3 placebo flag, 4 description,
            # 5 lower, 6 upper, 7 MedDRA type, 8 UMLS (MedDRA), 9 side-effect name
            if len(cols) < 10:
                continue
            if cols[3].strip().lower() == "placebo":
                continue
            stitch_flat = cols[0].strip()
            freq_desc = cols[4].strip()
            try:
                f_low = float(cols[5]) if cols[5].strip() else None
            except ValueError:
                f_low = None
            try:
                f_high = float(cols[6]) if cols[6].strip() else None
            except ValueError:
                f_high = None
            entry = (freq_desc, f_low, f_high)
            # Key by MedDRA term name and by MedDRA CUI (same CUI column meddra_all_se uses).
            for key in ((stitch_flat, cols[9].strip().lower()), (stitch_flat, cols[8].strip())):
                if key[1]:
                    freq_rows.setdefault(key, []).append(entry)
    freq_map = {key: summarize_frequencies(entries) for key, entries in freq_rows.items()}

    # Parse meddra_all_se.tsv.gz: extract PT rows AND link LLT synonyms by umls_cui_from_meddra
    print("[SIDER] Parsing meddra_all_se.tsv.gz (PT + LLT synonyms) ...")
    # (drug, pt) -> row; a direct listing replaces an indirect one found earlier.
    se_by_pair: dict[tuple[str, str], list] = {}
    label_cui_name: dict[str, str] = {}
    pt_drug_counts: dict[str, set[str]] = {}
    pt_canonical_case: dict[str, str] = {}
    cui_to_pt_lower: dict[str, str] = {}
    raw_llt_links: list[tuple[str, str]] = []

    with gzip.open(sider_paths["meddra_all_se.tsv.gz"], "rt", encoding="utf-8", errors="replace") as f:
        for line in f:
            cols = line.rstrip("\n").split("\t")
            if len(cols) < 6:
                continue
            stitch_flat = cols[0].strip()
            meddra_type = cols[3].strip().upper()
            label_cui = cols[2].strip()
            umls_cui = cols[4].strip() or label_cui
            term_name = cols[5].strip()
            if not term_name:
                continue
            term_lower = term_name.lower()
            if label_cui and label_cui == umls_cui:
                label_cui_name.setdefault(label_cui, term_name)
            indirect_cui = label_cui if label_cui and label_cui != umls_cui else None

            if meddra_type == "LLT":
                if umls_cui and len(term_lower) >= 5:
                    raw_llt_links.append((umls_cui, term_lower))
                continue

            if meddra_type != "PT":
                continue

            pt_canonical_case.setdefault(term_lower, term_name)
            if umls_cui:
                cui_to_pt_lower.setdefault(umls_cui, term_lower)

            drugs_for_stitch = stitch_to_drugs.get(stitch_flat, [])
            if not drugs_for_stitch:
                continue

            freq_info = freq_map.get((stitch_flat, term_lower)) or freq_map.get((stitch_flat, umls_cui))
            if not freq_info or not freq_info[0]:
                freq_info = _broader_term_rate(freq_map, stitch_flat, term_name) or freq_info
            freq_text = freq_info[0] if freq_info else None
            freq_low = freq_info[1] if freq_info else None
            freq_high = freq_info[2] if freq_info else None

            for d_name in set(drugs_for_stitch):
                pair = (d_name, term_lower)
                prev = se_by_pair.get(pair)
                if prev is not None and (prev[-1] is None or indirect_cui is not None):
                    continue  # keep the first direct listing
                se_by_pair[pair] = [
                    d_name, pt_canonical_case[term_lower], term_lower, umls_cui, freq_text, freq_low, freq_high, indirect_cui
                ]
                pt_drug_counts.setdefault(term_lower, set()).add(d_name)

    se_rows: list[tuple] = []
    for row in se_by_pair.values():
        cui = row[-1]
        label_term = label_cui_name.get(cui, cui) if cui else None
        if label_term and label_term.lower() == row[2]:
            label_term = None
        se_rows.append((*row[:-1], label_term))

    llt_syn_rows: set[tuple[str, str]] = set()
    for cui, llt_l in raw_llt_links:
        pt_l = cui_to_pt_lower.get(cui)
        if pt_l and llt_l != pt_l:
            llt_syn_rows.add((pt_l, llt_l))

    conn.executemany(
        "INSERT OR IGNORE INTO meddra_llt_synonyms (pt_lower, llt_term) VALUES (?, ?)",
        list(llt_syn_rows),
    )
    conn.execute("CREATE INDEX idx_llt_pt ON meddra_llt_synonyms(pt_lower);")

    conn.executemany(
        """
        INSERT INTO sider_adrs (
            canonical_drug, meddra_pt, meddra_pt_lower, umls_cui, freq_text, freq_lower, freq_upper, label_term
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        se_rows,
    )
    conn.execute("CREATE INDEX idx_sider_drug_pt ON sider_adrs(canonical_drug, meddra_pt_lower);")
    conn.execute("CREATE INDEX idx_sider_drugs_canon ON sider_drugs(canonical_name);")

    meddra_rows = [
        (pt_canonical_case[pt_l], pt_l, len(dset))
        for pt_l, dset in pt_drug_counts.items()
    ]
    conn.executemany(
        "INSERT OR IGNORE INTO meddra_terms (meddra_pt, meddra_pt_lower, sider_drug_count) VALUES (?, ?, ?)",
        meddra_rows,
    )
    conn.executemany(
        "INSERT OR REPLACE INTO symptom_aliases (alias_lower, meddra_pt) VALUES (?, ?)",
        [(a.lower(), pt) for a, pt in CURATED_SYMPTOM_ALIASES],
    )

    audit_payload = {
        "total_rows": total_rows,
        "unique_brands": len(unique_brands),
        "unique_active_salts": len(unique_salts),
        "unique_salt_combinations": len(unique_combos),
        "fdc_rows": fdc_count,
        "discontinued_rows": discontinued_count,
        "discontinued_pct": round(discontinued_count * 100.0 / max(total_rows, 1), 2),
        "missing_composition_rows": missing_comp_count,
        "legacy_supplement_brands": len(LEGACY_INDIAN_BRANDS),
        "sider_drugs_indexed": len({row[0] for row in sider_drug_rows}),
        "sider_drug_name_entries": len(set(sider_drug_rows)),
        "sider_pt_pairs": len(se_rows),
        "meddra_unique_pts": len(meddra_rows),
    }
    conn.executemany(
        "INSERT INTO csv_audit (key, value) VALUES (?, ?)",
        [(k, str(v)) for k, v in audit_payload.items()],
    )
    conn.commit()
    conn.close()

    if db_path.exists():
        db_path.unlink()
    tmp_db.replace(db_path)

    # Re-enable WAL mode cleanly on final file
    final_conn = sqlite3.connect(str(db_path))
    final_conn.execute("PRAGMA journal_mode=WAL;")
    final_conn.close()

    elapsed = round(time.time() - t0, 2)
    print(f"[DONE] Built {db_path} in {elapsed}s")
    print("[AUDIT]", json.dumps(audit_payload, indent=2))


if __name__ == "__main__":
    build_knowledge_db()
