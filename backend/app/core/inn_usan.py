from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional


@dataclass(frozen=True)
class BridgeEntry:
    inn: str
    usan: str
    source: str
    confidence: str = "verified_who_inn_usan"


# Extensible India/Commonwealth (BAN/INN) <-> United States (USAN) bridge.
# Sources: WHO INN / British Pharmacopoeia / USP Dictionary.
INN_USAN_ENTRIES: list[BridgeEntry] = [
    BridgeEntry("paracetamol", "acetaminophen", "WHO INN / USAN"),
    BridgeEntry("salbutamol", "albuterol", "WHO INN / USAN"),
    BridgeEntry("levosalbutamol", "levalbuterol", "WHO INN / USAN"),
    BridgeEntry("amoxycillin", "amoxicillin", "BAN spelling -> USAN"),
    BridgeEntry("frusemide", "furosemide", "BAN -> USAN"),
    BridgeEntry("lignocaine", "lidocaine", "BAN -> USAN"),
    BridgeEntry("adrenaline", "epinephrine", "BAN -> USAN"),
    BridgeEntry("noradrenaline", "norepinephrine", "BAN -> USAN"),
    BridgeEntry("glibenclamide", "glyburide", "WHO INN / USAN"),
    BridgeEntry("ciclosporin", "cyclosporine", "WHO INN / USAN"),
    BridgeEntry("pethidine", "meperidine", "WHO INN / USAN"),
    BridgeEntry("dicycloverine", "dicyclomine", "WHO INN -> USAN (openFDA uses dicyclomine)"),
    BridgeEntry("oestrogen", "estrogen", "BAN spelling -> USAN"),
    BridgeEntry("thyroxine", "levothyroxine", "BAN -> USAN"),
    BridgeEntry("bendrofluazide", "bendroflumethiazide", "BAN -> USAN"),
    BridgeEntry("cefalexin", "cephalexin", "WHO INN -> USAN (openFDA uses cephalexin)"),
    BridgeEntry("cefradine", "cephradine", "WHO INN -> USAN"),
    BridgeEntry("cefaclor", "cefaclor", "INN = USAN"),
    BridgeEntry("chlorpheniramine", "chlorpheniramine", "INN = USAN"),
    BridgeEntry("phenobarbitone", "phenobarbital", "BAN -> USAN"),
    BridgeEntry("amitriptyline", "amitriptyline", "INN = USAN"),
    BridgeEntry("indomethacin", "indomethacin", "INN = USAN"),
    BridgeEntry("rifampicin", "rifampin", "WHO INN / USAN"),
    BridgeEntry("isoniazid", "isoniazid", "INN = USAN"),
    BridgeEntry("ethambutol", "ethambutol", "INN = USAN"),
    BridgeEntry("azathioprine", "azathioprine", "INN = USAN"),
    BridgeEntry("suxamethonium", "succinylcholine", "WHO INN / USAN"),
    BridgeEntry("glyceryl trinitrate", "nitroglycerin", "WHO INN / USAN"),
    BridgeEntry("salcatonin", "calcitonin", "WHO INN / USAN"),
    BridgeEntry("dosulepin", "dothiepin", "WHO INN / BAN"),
    BridgeEntry("trimethoprim", "trimethoprim", "INN = USAN"),
    BridgeEntry("sulphamethoxazole", "sulfamethoxazole", "BAN spelling -> USAN"),
    BridgeEntry("sulphasalazine", "sulfasalazine", "BAN spelling -> USAN"),
    BridgeEntry("acyclovir", "acyclovir", "USAN = India"),
    BridgeEntry("aciclovir", "acyclovir", "WHO INN / USAN"),
    BridgeEntry("omeprazole", "omeprazole", "INN = USAN"),
    BridgeEntry("pantoprazole", "pantoprazole", "INN = USAN"),
    BridgeEntry("domperidone", "domperidone", "INN (Non-US-Marketed)"),
    BridgeEntry("mebhydrolin", "mebhydrolin", "INN (Non-US-Marketed)"),
    BridgeEntry("nimesulide", "nimesulide", "INN (Non-US-Marketed)"),
    BridgeEntry("aceclofenac", "aceclofenac", "INN (Non-US-Marketed)"),
    BridgeEntry("drotaverine", "drotaverine", "INN (Non-US-Marketed)"),
    BridgeEntry("clavulanic acid", "clavulanate", "Moiety normalization"),
    BridgeEntry("valproic acid", "valproate", "Moiety normalization"),
    BridgeEntry("methylprednisolone", "methylprednisolone", "INN = USAN"),
    BridgeEntry("pheniramine", "pheniramine", "INN = USAN"),
    BridgeEntry("propyphenazone", "propyphenazone", "INN (Non-US-Marketed)"),
]

INN_TO_USAN_MAP: dict[str, BridgeEntry] = {e.inn: e for e in INN_USAN_ENTRIES}
USAN_TO_INN_MAP: dict[str, BridgeEntry] = {e.usan: e for e in INN_USAN_ENTRIES}

# Do not hardcode a static non-US rejection list (avoiding false negatives on
# FDA-approved drugs such as deflazacort); rely on openFDA's own 404 NOT_FOUND.
NON_US_MARKETED_SALTS: set[str] = set()

# Mineral/electrolyte compounds where stripping 'calcium'/'magnesium'/'potassium'/'zinc'
# or salt anions would corrupt the compound identity.
PRESERVE_FULL_COMPOUNDS: set[str] = {
    "calcium carbonate",
    "calcium citrate",
    "calcium gluconate",
    "calcium acetate",
    "magnesium hydroxide",
    "magnesium sulfate",
    "magnesium sulphate",
    "magnesium citrate",
    "potassium chloride",
    "potassium citrate",
    "sodium bicarbonate",
    "sodium chloride",
    "zinc sulfate",
    "zinc sulphate",
    "zinc gluconate",
    "zinc acetate",
    "ferrous sulfate",
    "ferrous sulphate",
    "ferrous fumarate",
}

SALT_SUFFIXES = (
    "hydrochloride",
    "hcl",
    "dihydrochloride",
    "sodium",
    "potassium",
    "maleate",
    "tartrate",
    "bitartrate",
    "mesylate",
    "besylate",
    "besilate",
    "fumarate",
    "succinate",
    "citrate",
    "phosphate",
    "sulfate",
    "sulphate",
    "acetate",
    "propionate",
    "dipropionate",
    "valerate",
    "monohydrate",
    "trihydrate",
    "anhydrous",
    "calcium",
    "magnesium",
    "nitrate",
    "bromide",
    "pamoate",
    "tosylate",
    "napadisylate",
)

# Curated Legacy / Popular Indian OTC Supplement missing from the 2022 A-Z scrape
LEGACY_INDIAN_BRANDS: list[dict[str, object]] = [
    {
        "name": "Incidal Tablet",
        "aliases": ["incidal", "incidal 50", "incidal-md", "incidal md"],
        "manufacturer": "Bayer Zydus Pharma (Legacy / India)",
        "pack_size": "strip of 10 tablets",
        "salts": [("Mebhydrolin", "50mg")],
    },
    {
        "name": "Disprin Regular Tablet",
        "aliases": ["disprin", "disprin tablet"],
        "manufacturer": "Reckitt Benckiser India",
        "pack_size": "strip of 10 tablets",
        "salts": [("Aspirin", "325mg")],
    },
    {
        "name": "Saridon Tablet",
        "aliases": ["saridon", "saridon tablet"],
        "manufacturer": "Bayer India",
        "pack_size": "strip of 10 tablets",
        "salts": [("Paracetamol", "250mg"), ("Propyphenazone", "150mg"), ("Caffeine", "50mg")],
    },
    {
        "name": "Avil 25 Tablet",
        "aliases": ["avil", "avil 25", "avil 50"],
        "manufacturer": "Sanofi India Ltd",
        "pack_size": "strip of 15 tablets",
        "salts": [("Pheniramine", "25mg")],
    },
    {
        "name": "Digene Antacid Gel",
        "aliases": ["digene", "digene tablet", "digene syrup"],
        "manufacturer": "Abbott India",
        "pack_size": "bottle of 200ml",
        "salts": [("Magnesium Hydroxide", "25mg"), ("Simethicone", "25mg")],
    },
    {
        "name": "Meftal-Spas Tablet",
        "aliases": ["meftal spas", "meftal-spas", "meftal"],
        "manufacturer": "Blue Cross Laboratories",
        "pack_size": "strip of 10 tablets",
        "salts": [("Mefenamic Acid", "250mg"), ("Dicyclomine", "10mg")],
    },
    {
        "name": "Sinarest New Tablet",
        "aliases": ["sinarest", "sinarest tablet", "sinarest new"],
        "manufacturer": "Centaur Pharmaceuticals",
        "pack_size": "strip of 10 tablets",
        "salts": [("Paracetamol", "500mg"), ("Phenylephrine", "10mg"), ("Chlorpheniramine", "2mg")],
    },
    {
        "name": "Shelcal 500 Tablet",
        "aliases": ["shelcal 500", "shelcal", "shelcal tablet", "shelcal 500mg"],
        "manufacturer": "Torrent Pharmaceuticals",
        "pack_size": "strip of 15 tablets",
        "salts": [("Calcium Carbonate", "500mg"), ("Colecalciferol", "250 IU")],
    },
    {
        "name": "Becosules Capsule",
        "aliases": ["becosules", "becosules z", "becosules capsule"],
        "manufacturer": "Pfizer India",
        "pack_size": "strip of 20 capsules",
        "salts": [("Vitamin B Complex", "1 capsule"), ("Ascorbic Acid", "150mg")],
    },
    {
        "name": "Limcee Chewable Tablet",
        "aliases": ["limcee", "limcee 500", "limcee tablet"],
        "manufacturer": "Abbott Healthcare",
        "pack_size": "strip of 15 tablets",
        "salts": [("Ascorbic Acid", "500mg")],
    },
    {
        "name": "Supradyn Daily Tablet",
        "aliases": ["supradyn", "supradyn daily", "supradyn tablet"],
        "manufacturer": "Bayer India",
        "pack_size": "strip of 15 tablets",
        "salts": [("Multivitamin", "1 tablet"), ("Ascorbic Acid", "75mg"), ("Zinc", "10mg")],
    },
    {
        "name": "Zincovit Tablet",
        "aliases": ["zincovit", "zincovit tablet", "zincovit syrup"],
        "manufacturer": "Apex Laboratories",
        "pack_size": "strip of 15 tablets",
        "salts": [("Multivitamin", "1 tablet"), ("Zinc", "22mg")],
    },
    {
        "name": "Neurobion Forte Tablet",
        "aliases": ["neurobion forte", "neurobion", "neurobion tablet"],
        "manufacturer": "Procter & Gamble Health India",
        "pack_size": "strip of 30 tablets",
        "salts": [("Thiamine", "10mg"), ("Pyridoxine", "3mg"), ("Cyanocobalamin", "15mcg")],
    },
    {
        "name": "Electral ORS Powder",
        "aliases": ["electral", "electral ors", "electral powder", "ors"],
        "manufacturer": "FDC Limited",
        "pack_size": "sachet of 21.8g",
        "salts": [("Sodium Chloride", "2.6g"), ("Potassium Chloride", "1.5g"), ("Sodium Citrate", "2.9g")],
    },
    {
        "name": "Eno Antacid Sachet",
        "aliases": ["eno", "eno fruit salt", "eno sachet"],
        "manufacturer": "Haleon India",
        "pack_size": "sachet of 5g",
        "salts": [("Sodium Bicarbonate", "2.32g"), ("Citric Acid", "2.18g")],
    },
    {
        "name": "Gelusil MPS Tablet",
        "aliases": ["gelusil", "gelusil mps", "gelusil tablet", "gelusil syrup"],
        "manufacturer": "Pfizer India",
        "pack_size": "strip of 15 tablets",
        "salts": [("Magnesium Hydroxide", "250mg"), ("Simethicone", "50mg")],
    },
    {
        "name": "Cheston Cold Tablet",
        "aliases": ["cheston cold", "cheston cold tablet"],
        "manufacturer": "Cipla Ltd",
        "pack_size": "strip of 10 tablets",
        "salts": [("Cetirizine", "5mg"), ("Paracetamol", "325mg"), ("Phenylephrine", "10mg")],
    },
    {
        "name": "Vicks Action 500 Advanced",
        "aliases": ["vicks action 500", "action 500"],
        "manufacturer": "Procter & Gamble Health India",
        "pack_size": "strip of 10 tablets",
        "salts": [("Paracetamol", "500mg"), ("Phenylephrine", "10mg"), ("Caffeine", "32mg")],
    },
]


def strip_salt_suffixes(raw_name: str) -> str:
    cleaned = re.sub(r"\s+", " ", raw_name.strip().lower())
    cleaned = re.sub(r"\([^)]*\)", "", cleaned).strip()
    if cleaned in PRESERVE_FULL_COMPOUNDS:
        return cleaned
    changed = True
    while changed:
        changed = False
        for suffix in SALT_SUFFIXES:
            pattern = rf"\b{re.escape(suffix)}$"
            if re.search(pattern, cleaned):
                candidate = re.sub(pattern, "", cleaned).strip(" ,-+")
                if len(candidate) >= 4 and candidate not in {"calcium", "magnesium", "potassium", "sodium", "zinc", "iron"}:
                    cleaned = candidate
                    changed = True
    return cleaned


def parse_strength_mg(strength: Optional[str]) -> Optional[float]:
    if not strength:
        return None
    s = strength.lower().strip()
    m_mg = re.search(r"(\d+(?:\.\d+)?)\s*mg\b", s)
    if m_mg and "/5ml" not in s and "/ml" not in s:
        return float(m_mg.group(1))
    m_g = re.search(r"(\d+(?:\.\d+)?)\s*(?:g|gm)\b", s)
    if m_g:
        return float(m_g.group(1)) * 1000.0
    m_mcg = re.search(r"(\d+(?:\.\d+)?)\s*mcg\b", s)
    if m_mcg:
        return float(m_mcg.group(1)) / 1000.0
    return None


# Different salt forms / spellings of the SAME active moiety that the Indian catalogue lists
# under different names. Pharmacovigilance aggregates by moiety, so these collapse to one
# canonical name (otherwise e.g. valproate reports split across 3 separate 2x2 tables).
MOIETY_ALIASES: dict[str, str] = {
    "sodium valproate": "valproic acid",
    "valproate sodium": "valproic acid",
    "valproate": "valproic acid",
    "divalproex": "valproic acid",
    "potassium clavulanate": "clavulanic acid",
    "clavulanate": "clavulanic acid",
    "aciclovir": "acyclovir",
}


def _pick_synonym_part(raw_salt: str) -> str:
    """'Paracetamol/Acetaminophen' lists synonyms of ONE ingredient (not two drugs):
    prefer the part we can bridge, else the first part."""
    parts = [p.strip() for p in raw_salt.split("/") if p.strip()]
    if len(parts) <= 1:
        return raw_salt
    for p in parts:
        b = strip_salt_suffixes(p)
        b = MOIETY_ALIASES.get(b, b)
        if b in INN_TO_USAN_MAP or b in USAN_TO_INN_MAP:
            return p
    return parts[0]


def resolve_inn_usan(raw_salt: str) -> tuple[str, str, bool, Optional[str]]:
    """Return (canonical_inn, usan_name, bridge_applied, bridge_source)."""
    base = strip_salt_suffixes(_pick_synonym_part(raw_salt or ""))
    if not base:
        return ("", "", False, None)
    base = MOIETY_ALIASES.get(base, base)
    if base in INN_TO_USAN_MAP:
        entry = INN_TO_USAN_MAP[base]
        applied = entry.inn != entry.usan
        return (entry.inn, entry.usan, applied, entry.source if applied else None)
    if base in USAN_TO_INN_MAP:
        entry = USAN_TO_INN_MAP[base]
        applied = entry.inn != entry.usan
        return (entry.inn, entry.usan, applied, entry.source if applied else None)
    return (base, base, False, None)
