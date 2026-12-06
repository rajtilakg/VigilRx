# VigilRx — Demo Guide (video + live judging)

## The one-line pitch
> India has 250,000+ medicine brands and almost nobody reports side effects. VigilRx lets anyone describe a
> problem in plain English or Hinglish, tells them in seconds whether it's a known side effect and whether to see
> a doctor, and turns every report into national safety signals that experts can act on.

The story has two halves. Show both:
1. **Patient side**: "Am I OK? What should I do?" (Report a problem)
2. **Regulator side**: "What is happening across India?" (Safety trends)

---

## Before you go on stage (checklist)

| When | Do this |
|---|---|
| Day before | Run the full setup on the **demo laptop** (pip install, `npm install`, `build_knowledge_db.py`, `seed_simulation.py`). It needs internet the first time. Don't set up at the venue. |
| Day before | Run `pytest app/tests/test_core.py -q` → expect **109 passed**. |
| 30 min before | Start backend (`uvicorn app.main:app --host 127.0.0.1 --port 8000`) and frontend (`npm run dev`). Open `http://127.0.0.1:5173`. |
| 30 min before | Click each of the 4 example buttons once. This warms the Gemini connection and the caches. |
| 30 min before | On **Safety trends**, check the Demo data switch is **on** and shows **1,620** practice reports. If not, click "Remove practice data", then switch it off and on again. |
| Just before | Browser zoom 110–125% so judges can read it. Close other tabs. Turn off notifications. |
| Backup | Record the full demo video beforehand. If wifi dies, play the video, or carry on live, because the app works without AI (see "If something goes wrong"). |

**Do not** click "Add a made-up outbreak" during rehearsal without resetting afterwards. Reset = "Remove practice data", then switch demo data off and on.

---

## Video script (≈ 3 minutes)

| Time | On screen | What you say |
|---|---|---|
| 0:00–0:15 | Title card: VigilRx logo + "Udbhav 2026 · Healthcare PS2" | "Most side effects in India are never reported (estimates are often quoted below 1%; check a source before you say a number). Patients don't know where to report, and when they do, brand names like *Dolo* or *Combiflam* mean nothing to global safety databases." |
| 0:15–0:25 | Report a problem page, empty | "VigilRx fixes both problems. Let's see it as a patient." |
| 0:25–0:55 | Click **"Two fever medicines together"**, then **Find medicines & symptoms**. Zoom in on the medicine cards and the yellow duplicate warning. | "I describe it the way I'd tell a friend. In 3 seconds it finds both brands, opens them up into their real ingredients, and spots something the patient didn't know: **Dolo and Combiflam both contain paracetamol**, about 975 mg in one go." |
| 0:55–1:15 | Fill age, state = Maharashtra, town = Pune → **Check my symptoms**. Show the result card. | "Every symptom is checked against international label data: SIDER and the US FDA. The patient gets a clear answer: *see a doctor today*, and why. There's also a printable report for the doctor." Click **For the doctor**. |
| 1:15–1:35 | **New report** → **"Swelling and breathing trouble"** → Find. Red **Call 112** banner. | "And when it's dangerous, we don't make you finish a form. Lip swelling plus breathing trouble triggers an immediate emergency warning. This rule runs on our own code, not the AI, so it can't be talked out of it." |
| 1:35–1:50 | **"In Hinglish"** example → Find. Show Pan-D + Azithral, metallic taste → Dysgeusia, chakkar → Dizziness. | "It understands how Indians actually talk: Hinglish, 'chakkar', 'pet kharab'. It maps them to standard medical terms (MedDRA) so the data is usable worldwide." |
| 1:50–2:30 | **Safety trends** tab. Show the 4 tiles, then the "Side effects to look into" list. Click **Add a made-up outbreak**. Open **For safety experts** → **Ranked signals**. | "Now the regulator's view. Every report becomes data. Watch: I'll simulate a bad batch of an antibiotic in Guwahati… The cefixime signal jumps from 20 to 35 reports and stays at #1, flagged **red: look into first**, and the system has pinned it to Guwahati." |
| 2:30–2:45 | Click row #1 → dossier drawer. | "Each signal comes with its evidence: the disproportionality statistics pharmacovigilance experts use (PRR, ROR, the Bayesian IC), the place cluster, and whether the label already lists it." |
| 2:45–3:00 | **How it works** page / closing slide | "No names, no phone numbers, no raw text stored. Built on 250,000 Indian brands, SIDER, and FDA data. And if the AI is down, it still works. VigilRx: every patient becomes a safety sensor." |

**Video tips:** record at 1920×1080 with browser zoom 125%. Speed up the waiting parts (form filling) 2×. Add zoom-ins on: the duplicate warning, the 112 banner, and Ranked signals row #1. Burn in captions; judges often watch muted.

---

## Live demo in front of judges (5–7 minutes)

Use the same flow as the video, but **let the judges choose** at one point. It shows the demo isn't scripted:

1. **Hook (30 s):** the problem statement (under-reporting + brand-name chaos).
2. **Patient flow (2 min):** the "Two fever medicines together" example, end to end, up to the result card.
3. **Safety flow (30 s):** "Swelling and breathing trouble" → 112 banner.
4. **Judge's choice (1 min):** "Name any medicine you've taken." Type it into **Look up a medicine** (e.g. Crocin, Pan-D, Augmentin 625, Glycomet). It shows the ingredients, side effects by frequency, and who should take extra care.
5. **Regulator view (2 min):** Safety trends → Add outbreak → Ranked signals → open the dossier.
6. **Close (30 s):** privacy, works offline, validated against real data (the How it works page shows the 253,973-row audit).

### Likely judge questions — have these answers ready

| Question | Answer |
|---|---|
| "Isn't this just a ChatGPT wrapper?" | No. The AI only *reads* the text into a form. Everything clinical (drug identity, duplicate check, emergency rules, label comparison, statistics) is deterministic code. Turn the AI off and the same examples give the same results (tested). There's also a fully manual "Pick from lists" mode. |
| "What if the AI is wrong?" | The patient confirms every medicine and symptom before submitting. Fuzzy matches need an explicit "Yes, this is the medicine I took". Unknown medicines and places are refused. |
| "Where's the data from?" | The A–Z India medicines dataset (253,973 rows), SIDER 4.1 (1,430 drugs, 144k drug–side-effect pairs), openFDA labels and FAERS counts. |
| "Is the trend data real?" | Practice data is clearly labelled. The yellow Demo data switch shows it. Switch it off and only real reports are shown. Real deployment would feed India's PvPI. |
| "Privacy?" | No name, phone or email. No raw text or audio stored. Only coarse ISO week, age band and district. Groups smaller than 5 are hidden. |
| "How do you know a signal is real?" | We use the standard pharmacovigilance measures (PRR with 95% CI, ROR, Bayesian IC₀₂₅) and a Poisson test with false-discovery correction for place clusters. We flag; an expert decides. We say clearly that this is not proof of cause. |
| "Scale / next steps?" | WhatsApp/IVR intake, more Indian languages, PvPI/CDSCO integration, pharmacy QR codes on strips. |

---

## If something goes wrong on stage

| Problem | What to do |
|---|---|
| Internet / Gemini down | Keep going. The app falls back to its built-in reader. The 4 examples give the same medicines, symptoms, duplicate and emergency results offline (tested). Or switch to **Pick from lists**. Say: "This is why we built it to work without AI." |
| "The smart reader is busy" message | Same as above. It's the fallback working. Carry on. |
| Safety trends shows "no practice data" | Switch Demo data off and on; it rebuilds 1,620 reports in about 3 s. |
| Outbreak already added during rehearsal | Remove practice data → switch off/on to reset. |
| Backend crashed | Re-run the uvicorn command; the data is on disk, nothing is lost. |
| Fresh install fails with a FastAPI "get_logger" TypeError | `pip install "fastapi<0.129"` (already pinned in requirements.txt in this version). |

**Avoid live:** "Speak instead" (voice) in a noisy hall. Show it in the pre-recorded video instead.
