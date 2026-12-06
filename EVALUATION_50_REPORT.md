# VigilRx 50-Scenario End-to-End Evaluation Report

This report documents a reproducible end-to-end test of 50 diverse patient descriptions run directly through VigilRx's real `/api/v1/intake/extract` and `/api/v1/intake/reports` pipeline against an isolated temporary SQLite database (no live or demo reports are modified).

## How to reproduce

```powershell
cd backend
python scripts/run_eval_50.py --mode offline
# Or, with GEMINI_API_KEY configured:
python scripts/run_eval_50.py --mode live
```

Full machine-readable inputs and outputs are stored in:
- `backend/evaluation/eval_50_scenarios.json`
- `backend/evaluation/eval_50_results.json`

## Summary

### Offline Deterministic Mode (Zero AI / Zero External API Keys) (`2026-12-06 08:52 UTC`)

| Metric | Passed | Score |
|---|---:|---:|
| Medicine extraction & active-ingredient resolution | 48 / 50 | 96.0% |
| Symptom extraction & MedDRA normalization | 50 / 50 | 100.0% |
| Report submission & clinical triage / alert evaluation | 46 / 50 | 92.0% |
| **Full end-to-end pass (all 3 checks)** | **46 / 50** | **92.0%** |

| Category | Passed | Total |
|---|---:|---:|
| `indian_brands_expected` | 8 | 8 |
| `otc_and_spellings` | 6 | 6 |
| `hinglish_multilingual` | 8 | 8 |
| `devanagari_hindi` | 6 | 6 |
| `emergency_red_flags` | 4 | 6 |
| `unexpected_unlisted` | 4 | 4 |
| `interactions_and_duplicates` | 4 | 5 |
| `condition_risks` | 4 | 4 |
| `robustness_negation_typo_guard` | 2 | 3 |

### Live Gemini + Deterministic Hybrid Mode (`2026-12-06 08:54 UTC`)

| Metric | Passed | Score |
|---|---:|---:|
| Medicine extraction & active-ingredient resolution | 50 / 50 | 100.0% |
| Symptom extraction & MedDRA normalization | 48 / 50 | 96.0% |
| Report submission & clinical triage / alert evaluation | 48 / 50 | 96.0% |
| **Full end-to-end pass (all 3 checks)** | **46 / 50** | **92.0%** |

| Category | Passed | Total |
|---|---:|---:|
| `indian_brands_expected` | 8 | 8 |
| `otc_and_spellings` | 5 | 6 |
| `hinglish_multilingual` | 7 | 8 |
| `devanagari_hindi` | 6 | 6 |
| `emergency_red_flags` | 4 | 6 |
| `unexpected_unlisted` | 4 | 4 |
| `interactions_and_duplicates` | 5 | 5 |
| `condition_risks` | 4 | 4 |
| `robustness_negation_typo_guard` | 3 | 3 |

## Full 50-Scenario Results (Live Hybrid)

| ID | Lang | Input description | Resolved salts | Normalized symptoms | Triage / Alerts | Result |
|---|---|---|---|---|---|---|
| S01 | en | I took Dolo 650 for fever and had mild nausea an hour later. | paracetamol | Nausea | `monitor` | PASS |
| S02 | en | Started Augmentin 625 yesterday and now I have loose motions and stomach pain. | amoxycillin, clavulanic acid | Diarrhoea, Abdominal pain | `monitor` | PASS |
| S03 | en | Taking Glycomet 500 daily for sugar, causing upset stomach and diarrhoea. | metformin | Dyspepsia, Diarrhoea | `monitor` | PASS |
| S04 | en | After starting Atorva 20 at night, I have muscle pain in my legs. | atorvastatin | Myalgia | `monitor` | PASS |
| S05 | en | Stamlo 5 for blood pressure gave me ankle swelling and headache. | amlodipine | Oedema, Headache | `monitor` | PASS |
| S06 | en | I take Telma 40 in the morning and feel dizziness when standing up. | telmisartan | Dizziness | `monitor` | PASS |
| S07 | en | Pan 40 before breakfast gave me a headache and bloating. | pantoprazole | Headache, Abdominal distension | `monitor` | PASS |
| S08 | en | Took Azithral 500 for throat infection and got vomiting and diarrhoea. | azithromycin | Vomiting, Diarrhoea | `monitor` | PASS |
| S09 | en | Taking Shelcal 500 tablets every day and now I have constipation. | calcium carbonate, colecalciferol | Constipation | `see_doctor_soon` | PASS |
| S10 | en | After Allegra 120 I still have a runny nose and drowsiness. | fexofenadine | Somnolence | `monitor` | FAIL (med=True, sym=False, eval=True) |
| S11 | en | Used Crocin 650 and developed rhinorrhea and sore throat. | paracetamol | Rhinorrhoea, Oropharyngeal pain | `see_doctor_soon` | PASS |
| S12 | en | Chewed Limcee tablet and got acidity and stomach pain. | ascorbic acid | Dyspepsia, Abdominal pain | `see_doctor_soon` | PASS |
| S13 | en | Took Digene syrup after dinner and felt nausea and constipation. | magnesium hydroxide, simethicone | Nausea, Constipation | `see_doctor_soon` | PASS |
| S14 | en | Becosules capsule gave me nausea and diarrhea. | ascorbic acid, vitamin b complex | Nausea, Diarrhoea | `see_doctor_soon` | PASS |
| S15 | hinglish | Dolo 650 lene ke baad sir dard aur ulti ho rahi hai. | paracetamol | Headache, Vomiting | `monitor` | PASS |
| S16 | hinglish | Augmentin 625 khane se pet dard aur dast lag gaye. | amoxycillin, clavulanic acid | Abdominal pain, Diarrhoea | `monitor` | PASS |
| S17 | hinglish | Azithral 500 ke baad khujli aur daane nikal aaye. | azithromycin | Pruritus, Rash | `monitor` | PASS |
| S18 | hinglish | Cetirizine khane ke baad bahut neend aana aur chakkar aa raha hai. | cetirizine | Somnolence, Dizziness | `monitor` | PASS |
| S19 | hinglish | Combiflam lene ke baad naak behna aur gala kharab ho gaya. | ibuprofen, paracetamol | Rhinorrhoea, Oropharyngeal pain | `see_doctor_soon` | PASS |
| S20 | hinglish | Glycomet 500 se bukhar aur kamzori lag rahi hai. | metformin | Asthenia | `monitor` | FAIL (med=True, sym=False, eval=True) |
| S21 | hinglish | Stamlo 5 lene se pair mein sujan aur thakan ho rahi hai. | amlodipine | Oedema peripheral, Fatigue | `monitor` | PASS |
| S22 | hinglish | Amoxicillin lene ke baad seene mein dard aur saans lene mein takleef ho rahi hai. | amoxycillin | Chest pain, Dyspnoea | `emergency` (EMERGENCY) | PASS |
| S23 | hi | Dolo 650 खाने के बाद चक्कर और उल्टी हो रही है। | paracetamol | Dizziness, Vomiting | `monitor` | PASS |
| S24 | hi | Augmentin 625 से पेट दर्द और दस्त हो रहे हैं। | amoxycillin, clavulanic acid | Abdominal pain, Diarrhoea | `monitor` | PASS |
| S25 | hi | Ibuprofen लेने पर नाक बहना और सिर दर्द शुरू हो गया। | ibuprofen | Rhinorrhoea, Headache | `see_doctor_soon` | PASS |
| S26 | hi | Azithral 500 खाने के बाद खुजली और दाने निकल आए। | azithromycin | Pruritus, Rash | `monitor` | PASS |
| S27 | hi | Amlodipine से पैरों में सूजन और कमजोरी हो रही है। | amlodipine | Oedema peripheral, Asthenia | `monitor` | PASS |
| S28 | hi | Amoxicillin खाने के बाद सांस लेने में तकलीफ और बुखार हो गया। | amoxycillin | Dyspnoea, Body temperature increased | `emergency` (EMERGENCY) | PASS |
| S29 | en | Took Augmentin 625 and developed throat swelling and trouble breathing within 20 minutes. | amoxycillin, clavulanic acid | Pharyngeal oedema, Dyspnoea | `emergency` (EMERGENCY) | PASS |
| S30 | en | After taking Carbamazepine my skin is peeling with painful blisters and rash. | carbamazepine | Skin exfoliation, Blister, Rash | `see_doctor_today` | FAIL (med=True, sym=True, eval=False) |
| S31 | en | Taking Combiflam for knee pain and today I am vomiting blood with black tarry stools. | ibuprofen, paracetamol | Haematemesis, Melaena | `emergency` (EMERGENCY) | PASS |
| S32 | en | Started Azithral 500 and now I have severe chest pain and fainting. | azithromycin | Chest pain, Syncope | `emergency` (EMERGENCY) | PASS |
| S33 | en | My son took Ciprofloxacin and suddenly had a seizure. | ciprofloxacin | Convulsion | `emergency` (EMERGENCY) | PASS |
| S34 | en | After a week of Paracetamol my eyes turned yellow with jaundice and nausea. | paracetamol | Jaundice, Nausea | `see_doctor_today` | FAIL (med=True, sym=True, eval=False) |
| S35 | en | Took Paracetamol 500 and noticed ringing in ear. | paracetamol | Tinnitus | `see_doctor_soon` | PASS |
| S36 | en | After taking Cetirizine I developed blurry eyesight. | cetirizine | Vision blurred | `monitor` | PASS |
| S37 | en | Since starting Metformin I have hair loss. | metformin | Alopecia | `see_doctor_soon` | PASS |
| S38 | en | Took Dolo 650 and started getting cold sweat. | paracetamol | Cold sweat | `see_doctor_soon` | PASS |
| S39 | en | I took both Dolo 650 and Crocin 650 together and now I feel nausea. | paracetamol | Nausea | `see_doctor_soon` (dup:paracetamol) | PASS |
| S40 | en | I take Warfarin daily and took Ibuprofen for back pain, now having stomach pain. | ibuprofen, warfarin | Abdominal pain | `see_doctor_today` (int:anticoagulant_nsaid) | PASS |
| S41 | en | I took Ecosprin 75 and Ibuprofen together and got acidity. | aspirin, ibuprofen | Dyspepsia | `see_doctor_today` (int:aspirin_nsaid) | PASS |
| S42 | en | Taking Ramipril and Spironolactone together and feeling muscle weakness. | ramipril, spironolactone | Muscular weakness | `see_doctor_today` (int:aceiarb_potassium_sparing) | PASS |
| S43 | en | Used Nitroglycerin and Sildenafil on the same evening and got severe dizziness. | glyceryl trinitrate, sildenafil | Dizziness | `see_doctor_today` (int:nitrate_pde5) | PASS |
| S44 | en | I have a history of stomach ulcer and took Combiflam, now I have stomach burning. | ibuprofen, paracetamol | Dyspepsia | `see_doctor_today` (cond:nsaid_ulcer) | PASS |
| S45 | en | I have kidney disease and took Diclofenac, now my ankles have swelling. | diclofenac | Swelling | `see_doctor_soon` (cond:nsaid_kidney) | PASS |
| S46 | en | I have liver disease and took Dolo 650, now feeling nausea. | paracetamol | Nausea | `see_doctor_today` (cond:paracetamol_liver) | PASS |
| S47 | en | I have asthma and took Ibuprofen, now I have wheezing and cough. | ibuprofen | Wheezing, Cough | `see_doctor_today` (cond:nsaid_asthma) | PASS |
| S48 | en | Took Dolo 650, have headache but no fever and no vomiting. | paracetamol | Headache | `monitor` | PASS |
| S49 | en | Took Combiflm for body ache and got stomach pain. | ibuprofen, paracetamol | Abdominal pain | `monitor` | PASS |
| S50 | en | Took Zyxqcal 500 tablet and felt dizziness. | *(none)* | Dizziness | `unresolved_rejected_422` | PASS |
