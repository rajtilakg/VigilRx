"""High-risk medicine pairs that should not be taken together without a doctor's say-so.

A small, deliberately conservative rule table of classic, well-documented drug-drug interactions
that are common in Indian practice (painkillers with blood thinners, nitrates with sildenafil, ...).
Curated from standard label contraindications/warnings (FDA/EMA/CDSCO labels, BNF interactions);
pending clinical review like the other curated lists. It is NOT a full interaction checker: a pair
that is not listed here is not "safe", it is just not checked.

Same style as risk_conditions.py: fixed canonical INN names (as resolve_inn_usan returns them),
plain words for patients, a short clinical note for doctors, and warning signs to watch for.
Deterministic: no AI is involved in deciding whether two medicines interact.

Deliberate exclusions (kept out because the evidence does not support a high-severity warning):
- Azithromycin + statins: azithromycin is not a meaningful CYP3A4 inhibitor (unlike clarithromycin /
  erythromycin), and statin labels do not restrict it.
- Rosuvastatin / pravastatin + macrolides: not CYP3A4-dependent.
- Pairs inside one combination tablet (e.g. aspirin + clopidogrel in one product): a fixed-dose
  combination is a deliberate formulation, so only salts from two DIFFERENT products are paired.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

from app.core.risk_conditions import NSAIDS

Severity = Literal["avoid_or_urgent_doctor", "use_with_doctor_guidance"]

ASPIRIN: frozenset[str] = frozenset({"aspirin", "acetylsalicylic acid"})
NSAIDS_NON_ASPIRIN: frozenset[str] = NSAIDS - ASPIRIN

ANTICOAGULANTS: frozenset[str] = frozenset({
    "warfarin", "acenocoumarol", "nicoumalone", "apixaban", "rivaroxaban", "dabigatran",
    "dabigatran etexilate", "edoxaban",
})
VITAMIN_K_ANTAGONISTS: frozenset[str] = frozenset({"warfarin", "acenocoumarol", "nicoumalone"})
ANTIPLATELETS: frozenset[str] = frozenset({"clopidogrel", "prasugrel", "ticagrelor"}) | ASPIRIN

ACE_INHIBITORS: frozenset[str] = frozenset({
    "enalapril", "ramipril", "lisinopril", "perindopril", "captopril", "fosinopril", "trandolapril",
    "benazepril", "quinapril", "imidapril",
})
ARBS: frozenset[str] = frozenset({
    "telmisartan", "losartan", "olmesartan", "olmesartan medoxomil", "valsartan", "irbesartan",
    "candesartan", "candesartan cilexetil", "azilsartan", "azilsartan medoxomil",
})
ACEI_ARB = ACE_INHIBITORS | ARBS
POTASSIUM_SPARING: frozenset[str] = frozenset({"spironolactone", "eplerenone", "amiloride", "triamterene"})

NITRATES: frozenset[str] = frozenset({
    "glyceryl trinitrate", "nitroglycerin", "isosorbide mononitrate", "isosorbide dinitrate", "nicorandil",
})
PDE5_INHIBITORS: frozenset[str] = frozenset({"sildenafil", "tadalafil", "vardenafil", "avanafil"})

FLUOROQUINOLONES: frozenset[str] = frozenset({
    "ciprofloxacin", "levofloxacin", "ofloxacin", "moxifloxacin", "norfloxacin", "prulifloxacin",
    "gatifloxacin",
})
DIABETES_MEDICINES: frozenset[str] = frozenset({
    "metformin", "glimepiride", "gliclazide", "glibenclamide", "glyburide", "glipizide", "insulin",
    "insulin glargine", "insulin aspart", "insulin lispro", "insulin lispro protamine", "insulin glulisine",
    "insulin isophane", "insulin detemir", "insulin degludec", "human insulin", "insulin human",
})

CYP3A4_MACROLIDES: frozenset[str] = frozenset({"clarithromycin", "erythromycin"})
STATINS_CYP3A4_MAJOR: frozenset[str] = frozenset({"simvastatin", "lovastatin"})

SEROTONERGIC_ANTIDEPRESSANTS: frozenset[str] = frozenset({
    "fluoxetine", "sertraline", "escitalopram", "escitalopram oxalate", "citalopram", "paroxetine",
    "fluvoxamine", "venlafaxine", "desvenlafaxine", "duloxetine",
})
THEOPHYLLINES: frozenset[str] = frozenset({"theophylline", "aminophylline", "choline theophyllinate"})
# The catalogue files some co-trimoxazole products under the combined name.
TRIMETHOPRIM: frozenset[str] = frozenset({"trimethoprim", "co-trimoxazole", "cotrimoxazole"})
PPI_CYP2C19: frozenset[str] = frozenset({"omeprazole", "esomeprazole"})
DOMPERIDONE_CONFLICTS: frozenset[str] = frozenset({
    "clarithromycin", "erythromycin", "ketoconazole", "itraconazole", "voriconazole", "posaconazole",
    "fluconazole",
})
WARFARIN_BOOSTING_ANTIMICROBIALS: frozenset[str] = frozenset({
    "fluconazole", "miconazole", "metronidazole", "clarithromycin", "erythromycin",
    "sulphamethoxazole", "sulfamethoxazole", "co-trimoxazole", "cotrimoxazole",
})

BLEEDING_SIGNS = (
    "black or tar-like stools",
    "vomiting blood, or vomit that looks like coffee grounds",
    "blood in urine, or bleeding gums or nose that will not stop",
    "large unexplained bruises",
    "a sudden severe headache",
)
BLEEDING_PTS = frozenset({
    "melaena", "haematemesis", "gastrointestinal haemorrhage", "gastric haemorrhage", "haemorrhage",
    "haematuria", "epistaxis", "gingival bleeding", "contusion", "ecchymosis", "haematoma",
    "rectal haemorrhage", "haematochezia", "abdominal pain upper", "dyspepsia",
})
KIDNEY_SIGNS = ("passing very little or no urine", "swelling of the face, ankles or legs", "unusual tiredness or breathlessness")
KIDNEY_PTS = frozenset({
    "oliguria", "anuria", "renal failure", "acute kidney injury", "renal impairment", "oedema peripheral",
    "oedema", "fluid retention", "blood creatinine increased",
})
POTASSIUM_SIGNS = ("muscle weakness or heaviness", "a slow, uneven or pounding heartbeat", "numbness or tingling")
POTASSIUM_PTS = frozenset({"hyperkalaemia", "muscular weakness", "palpitations", "bradycardia", "arrhythmia", "paraesthesia"})
SEROTONIN_SIGNS = (
    "agitation or confusion",
    "shaking, twitching or stiff muscles",
    "high temperature with heavy sweating",
    "a fast heartbeat",
    "a fit (seizure)",
)
SEROTONIN_PTS = frozenset({
    "serotonin syndrome", "agitation", "confusional state", "tremor", "muscle twitching", "myoclonus",
    "hyperhidrosis", "pyrexia", "tachycardia", "seizure", "convulsion", "hyperthermia",
})
LOW_SUGAR_SIGNS = ("shaking, sweating or sudden hunger", "confusion or unusual behaviour", "fainting or a fit")
LOW_SUGAR_PTS = frozenset({
    "hypoglycaemia", "blood glucose decreased", "hyperglycaemia", "blood glucose increased", "hyperhidrosis",
    "tremor", "confusional state", "dizziness", "loss of consciousness", "syncope",
})
MUSCLE_SIGNS = ("unexplained muscle pain, tenderness or weakness", "dark, cola-coloured urine")
MUSCLE_PTS = frozenset({
    "myalgia", "muscular weakness", "rhabdomyolysis", "myopathy", "chromaturia",
    "blood creatine phosphokinase increased",
})
LOW_BP_SIGNS = ("feeling faint or fainting", "chest pain", "severe dizziness when standing up")
LOW_BP_PTS = frozenset({"hypotension", "syncope", "dizziness", "loss of consciousness", "chest pain", "presyncope"})
MARROW_SIGNS = ("fever, sore throat or mouth ulcers", "unusual bleeding or bruising", "extreme tiredness or paleness")
MARROW_PTS = frozenset({
    "pancytopenia", "leukopenia", "neutropenia", "thrombocytopenia", "anaemia", "stomatitis", "mouth ulceration",
    "pyrexia", "febrile neutropenia", "fatigue", "contusion",
})
HEART_RHYTHM_SIGNS = ("fainting or near-fainting", "a fast, uneven or pounding heartbeat", "a fit (seizure)")
HEART_RHYTHM_PTS = frozenset({
    "electrocardiogram qt prolonged", "palpitations", "syncope", "arrhythmia", "torsade de pointes",
    "ventricular tachycardia", "tachycardia", "loss of consciousness",
})
THEOPHYLLINE_SIGNS = ("vomiting that keeps coming back", "a fast or uneven heartbeat", "shaking or a fit (seizure)")
THEOPHYLLINE_PTS = frozenset({
    "nausea", "vomiting", "tachycardia", "palpitations", "tremor", "seizure", "convulsion", "insomnia", "restlessness",
})


@dataclass(frozen=True)
class InteractionRule:
    rule_id: str
    group_a: frozenset[str]
    label_a: str  # plain words for the first medicine group
    group_b: frozenset[str]
    label_b: str
    severity: Severity
    why: str  # plain language: why it matters
    clinical_note: str  # short note for the doctor view
    watch_for: tuple[str, ...]  # warning signs in plain words
    related_pts: frozenset[str] = field(default_factory=frozenset)  # lower-case MedDRA PTs pointing at this risk


AVOID: Severity = "avoid_or_urgent_doctor"
CARE: Severity = "use_with_doctor_guidance"

RULES: tuple[InteractionRule, ...] = (
    InteractionRule(
        "anticoagulant_nsaid", ANTICOAGULANTS, "a blood thinner", NSAIDS_NON_ASPIRIN,
        "a painkiller like ibuprofen or diclofenac", AVOID,
        "Both make bleeding more likely, and the painkiller can also cause stomach bleeding. Together the "
        "risk of serious bleeding is much higher.",
        "Oral anticoagulant + NSAID: additive bleeding risk (GI mucosal injury, platelet inhibition). Avoid; "
        "prefer paracetamol. If unavoidable, short course with PPI cover and INR/bleeding review.",
        BLEEDING_SIGNS, BLEEDING_PTS,
    ),
    InteractionRule(
        "anticoagulant_antiplatelet", ANTICOAGULANTS, "a blood thinner", ANTIPLATELETS,
        "aspirin or clopidogrel", CARE,
        "Both stop blood from clotting. Doctors sometimes prescribe them together on purpose, but only with "
        "a clear plan, because bleeding becomes more likely.",
        "Anticoagulant + antiplatelet: additive bleeding risk. Confirm the combination is intended (e.g. recent "
        "stent) and its planned duration; consider PPI gastroprotection.",
        BLEEDING_SIGNS, BLEEDING_PTS,
    ),
    InteractionRule(
        "vka_antimicrobial", VITAMIN_K_ANTAGONISTS, "warfarin or acenocoumarol",
        WARFARIN_BOOSTING_ANTIMICROBIALS,
        "an antibiotic or antifungal like metronidazole, fluconazole or clarithromycin", AVOID,
        "This antibiotic or antifungal makes the blood thinner much stronger, so bleeding can happen easily.",
        "Vitamin K antagonist + interacting antimicrobial (azole, metronidazole, co-trimoxazole, macrolide): "
        "marked INR rise. Choose an alternative or check INR within 3-5 days.",
        BLEEDING_SIGNS, BLEEDING_PTS,
    ),
    InteractionRule(
        "aspirin_nsaid", ASPIRIN, "aspirin", NSAIDS_NON_ASPIRIN, "another painkiller like ibuprofen or diclofenac",
        CARE,
        "Taking aspirin with another painkiller of the same kind raises the chance of stomach ulcers and "
        "bleeding. Ibuprofen can also stop low-dose aspirin from protecting the heart.",
        "Aspirin + NSAID: additive GI bleeding risk; ibuprofen may antagonise the antiplatelet effect of "
        "low-dose aspirin (separate doses). Prefer paracetamol for analgesia.",
        BLEEDING_SIGNS, BLEEDING_PTS,
    ),
    InteractionRule(
        "nsaid_nsaid", NSAIDS_NON_ASPIRIN, "a painkiller like ibuprofen", NSAIDS_NON_ASPIRIN,
        "a second painkiller of the same kind (e.g. diclofenac, aceclofenac)", CARE,
        "These are two painkillers of the same kind. Taking both does not help the pain more but doubles the "
        "harm to the stomach and kidneys.",
        "Two NSAIDs concurrently: no added analgesic benefit, additive GI and renal toxicity. Use one NSAID "
        "(paracetamol may be added).",
        BLEEDING_SIGNS[:2] + KIDNEY_SIGNS[:1], BLEEDING_PTS | KIDNEY_PTS,
    ),
    InteractionRule(
        "aceiarb_nsaid", ACEI_ARB, "a blood pressure medicine like telmisartan or ramipril", NSAIDS_NON_ASPIRIN,
        "a painkiller like ibuprofen or diclofenac", CARE,
        "Together these can strain the kidneys, especially in older people or when someone is dehydrated. The "
        "painkiller can also make the blood pressure medicine work less well.",
        "ACEi/ARB + NSAID: risk of acute kidney injury (worse with a diuretic, 'triple whammy') and reduced "
        "antihypertensive effect. Short course only; check creatinine/potassium if prolonged.",
        KIDNEY_SIGNS, KIDNEY_PTS,
    ),
    InteractionRule(
        "aceiarb_potassium_sparing", ACEI_ARB, "a blood pressure medicine like telmisartan or ramipril",
        POTASSIUM_SPARING, "a water tablet like spironolactone or amiloride", CARE,
        "Both raise the potassium level in the blood. Too much potassium can upset the heartbeat, so blood "
        "tests are needed.",
        "ACEi/ARB + potassium-sparing diuretic: hyperkalaemia risk (higher with CKD, diabetes, age). Monitor "
        "potassium and creatinine; used deliberately in heart failure with monitoring.",
        POTASSIUM_SIGNS, POTASSIUM_PTS,
    ),
    InteractionRule(
        "nitrate_pde5", NITRATES, "a heart (angina) medicine like nitroglycerin or isosorbide",
        PDE5_INHIBITORS, "sildenafil or tadalafil", AVOID,
        "Together these can make the blood pressure fall suddenly and dangerously, which can cause fainting, "
        "a heart attack or a stroke.",
        "Organic nitrate / nicorandil + PDE5 inhibitor: contraindicated (profound hypotension). Do not "
        "co-administer; no nitrate within 24 h of sildenafil or 48 h of tadalafil.",
        LOW_BP_SIGNS, LOW_BP_PTS,
    ),
    InteractionRule(
        "fluoroquinolone_diabetes", FLUOROQUINOLONES, "an antibiotic like ciprofloxacin or levofloxacin",
        DIABETES_MEDICINES, "a diabetes medicine like metformin or glimepiride", CARE,
        "In people with diabetes these antibiotics can make the blood sugar swing too low or too high, "
        "sometimes severely.",
        "Fluoroquinolone in a patient on oral hypoglycaemics/insulin: dysglycaemia (boxed warning; severe "
        "hypoglycaemia mainly with sulfonylureas). Advise glucose monitoring or choose another antibiotic.",
        LOW_SUGAR_SIGNS, LOW_SUGAR_PTS,
    ),
    InteractionRule(
        "macrolide_simvastatin", CYP3A4_MACROLIDES, "the antibiotic clarithromycin or erythromycin",
        STATINS_CYP3A4_MAJOR, "the cholesterol medicine simvastatin or lovastatin", AVOID,
        "This antibiotic makes the cholesterol medicine build up in the body, which can seriously damage "
        "the muscles.",
        "Strong CYP3A4-inhibiting macrolide + simvastatin/lovastatin: contraindicated (myopathy, "
        "rhabdomyolysis). Withhold the statin during the antibiotic course.",
        MUSCLE_SIGNS, MUSCLE_PTS,
    ),
    InteractionRule(
        "macrolide_atorvastatin", CYP3A4_MACROLIDES, "the antibiotic clarithromycin or erythromycin",
        frozenset({"atorvastatin"}), "the cholesterol medicine atorvastatin", CARE,
        "This antibiotic raises the level of atorvastatin in the body, so muscle side effects become more "
        "likely.",
        "Clarithromycin/erythromycin + atorvastatin: raised exposure (CYP3A4); keep atorvastatin <= 20 mg or "
        "pause it for the course. Watch for myopathy.",
        MUSCLE_SIGNS, MUSCLE_PTS,
    ),
    InteractionRule(
        "methotrexate_nsaid", frozenset({"methotrexate"}), "methotrexate", NSAIDS,
        "a painkiller like ibuprofen, diclofenac or aspirin", AVOID,
        "These painkillers slow down how the body clears methotrexate, so it can build up and harm the "
        "blood, gut and kidneys. Only take them together if the doctor who prescribes methotrexate agrees.",
        "Methotrexate + NSAID/salicylate: reduced renal clearance, risk of methotrexate toxicity (marrow "
        "suppression, mucositis, AKI); highest with high-dose MTX. Check FBC/creatinine; avoid OTC NSAIDs.",
        MARROW_SIGNS, MARROW_PTS,
    ),
    InteractionRule(
        "methotrexate_trimethoprim", frozenset({"methotrexate"}), "methotrexate", TRIMETHOPRIM,
        "an antibiotic containing trimethoprim (e.g. co-trimoxazole, Septran, Bactrim)", AVOID,
        "Together these can stop the bone marrow from making blood cells, which can be life-threatening.",
        "Methotrexate + trimethoprim/co-trimoxazole: additive antifolate effect, severe pancytopenia "
        "reported. Avoid; choose a different antibiotic.",
        MARROW_SIGNS, MARROW_PTS,
    ),
    InteractionRule(
        "ssri_tramadol", SEROTONERGIC_ANTIDEPRESSANTS, "an antidepressant like escitalopram or sertraline",
        frozenset({"tramadol"}), "the painkiller tramadol", CARE,
        "Together these can cause too much serotonin in the body (serotonin syndrome) and make fits more "
        "likely.",
        "SSRI/SNRI + tramadol: serotonin syndrome and lowered seizure threshold; fluoxetine/paroxetine also "
        "reduce tramadol activation (CYP2D6). Prefer a non-serotonergic analgesic.",
        SEROTONIN_SIGNS, SEROTONIN_PTS,
    ),
    InteractionRule(
        "serotonergic_linezolid", SEROTONERGIC_ANTIDEPRESSANTS | frozenset({"tramadol"}),
        "an antidepressant like escitalopram, or tramadol", frozenset({"linezolid"}), "the antibiotic linezolid",
        AVOID,
        "Linezolid together with this medicine can cause serotonin syndrome, which can be dangerous.",
        "Linezolid (reversible MAOI) + serotonergic drug: serotonin syndrome. Avoid unless life-saving; then "
        "stop the serotonergic agent and monitor closely.",
        SEROTONIN_SIGNS, SEROTONIN_PTS,
    ),
    InteractionRule(
        "ciprofloxacin_theophylline", frozenset({"ciprofloxacin"}), "the antibiotic ciprofloxacin",
        THEOPHYLLINES, "theophylline (an asthma / COPD medicine, e.g. in Deriphyllin)", AVOID,
        "Ciprofloxacin makes theophylline build up in the body. Too much theophylline can cause vomiting, an "
        "uneven heartbeat and fits.",
        "Ciprofloxacin + theophylline: CYP1A2 inhibition, theophylline toxicity (seizures, arrhythmia; fatal "
        "cases). Avoid, or reduce theophylline and monitor levels.",
        THEOPHYLLINE_SIGNS, THEOPHYLLINE_PTS,
    ),
    InteractionRule(
        "cyp1a2_tizanidine", frozenset({"ciprofloxacin", "fluvoxamine"}), "ciprofloxacin or fluvoxamine",
        frozenset({"tizanidine"}), "the muscle relaxant tizanidine", AVOID,
        "This medicine makes tizanidine many times stronger, which can make the blood pressure drop and "
        "cause extreme drowsiness.",
        "Ciprofloxacin/fluvoxamine + tizanidine: contraindicated (CYP1A2; ~10-fold tizanidine AUC rise, "
        "hypotension, sedation).",
        LOW_BP_SIGNS + ("extreme sleepiness",), LOW_BP_PTS | frozenset({"somnolence", "sedation"}),
    ),
    InteractionRule(
        "clopidogrel_ppi", frozenset({"clopidogrel"}), "clopidogrel", PPI_CYP2C19,
        "the acidity medicine omeprazole or esomeprazole", CARE,
        "These acidity medicines can make clopidogrel work less well at protecting the heart. Pantoprazole "
        "is usually preferred.",
        "Clopidogrel + omeprazole/esomeprazole: CYP2C19 inhibition reduces active-metabolite formation; "
        "regulators advise avoiding. Switch to pantoprazole if a PPI is needed.",
        ("chest pain or pressure", "sudden weakness of the face, arm or leg, or trouble speaking"),
        frozenset({"chest pain", "angina pectoris"}),
    ),
    InteractionRule(
        "domperidone_qt", frozenset({"domperidone"}), "domperidone (e.g. in Pan-D, Domstal)",
        DOMPERIDONE_CONFLICTS, "an antibiotic or antifungal like clarithromycin, erythromycin or fluconazole",
        AVOID,
        "Together these can upset the heart's rhythm and, rarely, cause dangerous heartbeats.",
        "Domperidone + potent CYP3A4 inhibitor / QT-prolonging azole or macrolide: contraindicated (QT "
        "prolongation, torsades). Stop domperidone during the course.",
        HEART_RHYTHM_SIGNS, HEART_RHYTHM_PTS,
    ),
    InteractionRule(
        "thiopurine_xanthine_oxidase", frozenset({"azathioprine", "mercaptopurine"}),
        "azathioprine or mercaptopurine", frozenset({"allopurinol", "febuxostat"}),
        "the gout medicine allopurinol or febuxostat", AVOID,
        "The gout medicine stops the body from breaking down azathioprine, which can build up and stop the "
        "bone marrow from making blood cells.",
        "Thiopurine + xanthine-oxidase inhibitor: thiopurine toxicity (severe myelosuppression). Febuxostat "
        "contraindicated; with allopurinol reduce thiopurine to 25% and monitor FBC.",
        MARROW_SIGNS, MARROW_PTS,
    ),
)

SEVERITY_RANK: dict[str, int] = {"avoid_or_urgent_doctor": 2, "use_with_doctor_guidance": 1}


@dataclass
class InteractionHit:
    rule: InteractionRule
    salts_a: list[str]  # display names
    salts_b: list[str]
    brands: list[str]  # products involved, in the order they were given
    matched_pts: list[str] = field(default_factory=list)


ProductSalts = tuple[str, list[tuple[str, str]]]  # (brand, [(canonical_inn, display_name), ...])


def evaluate_interactions(products: list[ProductSalts], meddra_pts: list[str] | None = None) -> list[InteractionHit]:
    """products: the medicines being taken NOW (never ones stopped before the problem began).

    A rule fires when one product has a salt from group A and a DIFFERENT product has a different salt
    from group B. Salts inside one combination tablet are never paired with each other.
    """
    pts = list(meddra_pts or [])
    hits: list[InteractionHit] = []
    for rule in RULES:
        salts_a: list[str] = []
        salts_b: list[str] = []
        involved: set[int] = set()
        for i, (_, salts_i) in enumerate(products):
            for canon_i, disp_i in salts_i:
                ci = canon_i.lower().strip()
                if ci not in rule.group_a:
                    continue
                for j, (_, salts_j) in enumerate(products):
                    if j == i:
                        continue
                    for canon_j, disp_j in salts_j:
                        cj = canon_j.lower().strip()
                        if cj != ci and cj in rule.group_b:
                            salts_a.append(disp_i)
                            salts_b.append(disp_j)
                            involved.update((i, j))
        if not salts_a:
            continue
        if rule.group_a == rule.group_b:
            # Symmetric rule (two NSAIDs): name each salt once.
            names = list(dict.fromkeys(salts_a + salts_b))
            a_list, b_list = names[:1], names[1:]
        else:
            a_list, b_list = list(dict.fromkeys(salts_a)), list(dict.fromkeys(salts_b))
        brands = list(dict.fromkeys(products[k][0] for k in sorted(involved)))
        matched = [pt for pt in pts if pt.lower().strip() in rule.related_pts]
        hits.append(InteractionHit(rule, a_list, b_list, brands, matched))
    hits.sort(key=lambda h: -SEVERITY_RANK[h.rule.severity])
    return hits
