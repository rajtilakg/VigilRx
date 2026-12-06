# VigilRx

**De-identified medicine side-effect checker and pharmacovigilance platform for India.**

**Live web app:** https://vigilrx.onrender.com  
**Android APK download:** [Latest GitHub Release](https://github.com/rajtilakg/VigilRx/releases/latest)  
Available on **Web (React + TypeScript)** and **Android (Capacitor 6 APK)** in **English** and **हिंदी**.

---

## Why VigilRx

When someone in India experiences a side effect after taking a medicine, two things usually happen:
1. They do not know whether it is an expected reaction or a warning sign that needs medical attention.
2. Official reporting portals (such as PvPI) are designed for healthcare professionals, so patient-level reactions are rarely reported.

VigilRx bridges both sides in one step. A patient gets plain-language safety guidance and a printable/WhatsApp-ready doctor summary, while de-identified structured counts feed into an interactive safety-trends observatory for clinicians and pharmacovigilance reviewers.

---

## System Architecture & Tech Stack

![VigilRx System Architecture and Tech Stack](docs/architecture.png)

An editable Mermaid source version is also available at [docs/architecture.mmd](docs/architecture.mmd).

### Key Capabilities

- **Four ways to describe a problem:**
  - Free text in English, Hinglish, or Devanagari Hindi
  - Voice recording (transcribed in memory only, never saved)
  - Medicine strip photo scanner (live camera / webcam or gallery upload — sample real Indian strips are included in [test_images/](test_images/) so reviewers can try OCR immediately)
  - Structured lists (100% local, zero AI calls)
- **Grounded Indian medicine & symptom mapping:**
  - Resolves 253,980+ Indian brand names plus curated OTC/supplement brands (e.g. Shelcal 500, Limcee, Becosules, Digene) to standardized INN/USAN active ingredients with stem-guarded typo recovery
  - Maps lay English, US/UK clinical spellings (`rhinorrhea` / `runny nose`), Hinglish, and Hindi phrases onto a closed MedDRA Preferred Term catalog
- **Deterministic clinical safety engine (zero AI clinical decisions):**
  - AI (Gemini 3.5 / 3.1 Flash Lite) only drafts form suggestions and falls back cleanly to a local deterministic parser when offline or unconfigured
  - All emergency red-flag alerts, duplicate active-ingredient warnings, drug-drug interaction checks, past-condition risk rules, and SIDER 4.1 / openFDA expectedness comparisons run on fixed, auditable rules
- **On-device family profiles (zero login required):**
  - Save personal or family profiles (*Me*, *Papa*, *Dadi*) with regular medicines, age group, optional sex, location, and health conditions locally on-device (`localStorage` / Capacitor Preferences)
  - 1-tap **"Fill from saved profile"** selector directly on the report form
- **Pharmacovigilance Safety Trends:**
  - Plain-English and Hindi weekly highlights ("What stands out in this view")
  - Space-saving horizontal tabs: **List**, **Medicine x Symptom Heatmap** (with `0` vs `<5 hidden` privacy cells), **PRR Forest Plot** (95% CI), **Volcano Plot**, **Ranked Stats Table**, and **Weekly / City / Age / Sex** patterns
  - 3-part **Signal Dossier** with Observed vs. Expected comparison, explicit Serious / Non-serious / Unknown counts, PRR/ROR (95% CI), WHO Noren `IC025`, exact hypergeometric BH-FDR `q`-values (for both drug-reaction pairs and cities), evidence stability tiers, expandable 2x2 contingency table, and JSON/CSV/Print exports
- **Privacy by design (Zero PII):**
  - Never asks for names, phone numbers, email addresses, or user accounts
  - Never stores typed narratives, audio recordings, strip photos, or past medical history on the server
  - Persists only de-identified structured fields (coarse ISO week, age group, optional sex, town/state, resolved INN salts, MedDRA PTs) with automatic `n < 5` cell suppression

---

## Reproducible 50-Scenario Evaluation

VigilRx includes a 50-scenario end-to-end test suite covering English, Hinglish, Devanagari Hindi, Indian prescription and OTC brands, US/UK spellings, red-flag emergencies, drug interactions, condition risks, negated symptoms, brand typos, and unknown-drug guards.

Full inputs, per-case outcomes, and methodology:
- Human-readable report: [EVALUATION_50_REPORT.md](EVALUATION_50_REPORT.md)
- Test inputs (50 cases): [backend/evaluation/eval_50_scenarios.json](backend/evaluation/eval_50_scenarios.json)
- Recorded outcomes: [backend/evaluation/eval_50_results.json](backend/evaluation/eval_50_results.json)
- Also browsable, downloadable (JSON/CSV), and testable live via 1-click **"Try this"** inside the app under **How it works -> How well it works (test results)**.

| Mode | Medicines Resolved | Symptoms Normalized | Triage & Alerts | Full End-to-End (All 3) |
|---|---:|---:|---:|---:|
| **Offline Deterministic (Zero AI)** | 48 / 50 (96.0%) | 50 / 50 (100.0%) | 46 / 50 (92.0%) | **46 / 50 (92.0%)** |
| **Live Gemini Hybrid** | 50 / 50 (100.0%) | 48 / 50 (96.0%) | 48 / 50 (96.0%) | **46 / 50 (92.0%)** |

Reproduce locally against an isolated temporary SQLite database:

```bash
cd backend
python scripts/run_eval_50.py --mode offline
# Or with GEMINI_API_KEY configured in backend/.env:
python scripts/run_eval_50.py --mode both --pause 0.5
```

---

## Quick Start

### Option 1: Docker (One-Command Unified Build & Run)

Builds the React frontend, compiles `knowledge.db` from the bundled India medicine CSV + SIDER 4.1 release, and serves both UI and FastAPI on port `8000`:

```bash
docker build -t vigilrx .
docker run -p 8000:8000 vigilrx
```

Open http://localhost:8000 (works fully offline without API keys; pass `-e GEMINI_API_KEY=...` and/or `-e DATABASE_URL=...` to enable Gemini extraction and Neon Postgres).

### Option 2: Local Development

**1. Backend (Python 3.10+)**

```bash
cd backend
python -m venv .venv
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env

# Build local read-only knowledge.db (Indian brands + SIDER 4.1 + MedDRA)
python scripts/build_knowledge_db.py

# Optional: seed 1,618 simulated de-identified demo reports across 16 Indian cities
python scripts/seed_simulation.py

# Run FastAPI backend
uvicorn app.main:app --reload --port 8000
```

**2. Frontend (Node 20+)**

```bash
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173.

**3. Run Automated Tests (136 Pytest tests)**

```bash
cd backend
pytest -q
```

**4. Android APK (Prebuilt Release or Build from Source)**

A prebuilt Android APK connected to the live backend (`https://vigilrx.onrender.com`) is available directly on the [GitHub Releases page](https://github.com/rajtilakg/VigilRx/releases/latest).

To build the APK from source (requires JDK 17 and Android SDK / `ANDROID_HOME`):

```bash
cd frontend
# Point VITE_API_BASE_URL to your deployed backend URL
VITE_API_BASE_URL=https://vigilrx.onrender.com npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```

The debug APK is written to `frontend/android/app/build/outputs/apk/debug/app-debug.apk`.

---

## Repository Structure

```text
.
├── A_Z_medicines_dataset_of_India.csv  # 253,980-row Indian medicine reference dataset
├── Dockerfile                          # Multi-stage Node 22 + Python 3.11 production build
├── render.yaml                         # Render deployment blueprint
├── EVALUATION_50_REPORT.md             # Full 50-scenario reproducible evaluation report
├── test_images/                        # Sample real Indian medicine strip photos for trying Strip OCR
│   ├── glisen_sm_2_strip.jpg           # Multi-salt FDC (Glimepiride + Sitagliptin + Metformin)
│   └── parasafe_500_strip.jpg          # Paracetamol 500 mg strip
├── docs/
│   ├── architecture.png                # High-resolution architecture & tech stack diagram
│   └── architecture.mmd                # Mermaid source for the architecture diagram
├── backend/
│   ├── app/
│   │   ├── main.py                     # FastAPI entrypoint, SPA serving, GZip, startup warm-up
│   │   ├── config.py                   # Pydantic settings & env configuration
│   │   ├── db.py                       # SQLite + Neon Postgres (LifoQueue pool) layer
│   │   ├── schemas.py                  # Strict Pydantic v2 request/response schemas
│   │   ├── core/                       # Drug resolver, MedDRA normalizer, triage, DDI, signal engine
│   │   ├── routers/                    # /intake, /drugs, /analytics, /validation endpoints
│   │   └── tests/test_core.py          # 136 unit, statistical reference, and API tests
│   ├── data/raw/                       # Bundled SIDER 4.1 reference files
│   ├── evaluation/                     # 50-scenario inputs & recorded JSON outcomes
│   └── scripts/                        # build_knowledge_db.py, seed_simulation.py, run_eval_50.py
└── frontend/
    ├── src/
    │   ├── pages/                      # Home, ReportIntake, MyMedicines, DrugLookup, Observatory, Validation
    │   ├── components/                 # StripScanButton, FollowUpCard, Heatmap, Forest, Volcano, Dossier
    │   └── lib/                        # API client, tree-shaken ECharts, cabinet, plainLanguage, i18n
    └── android/                        # Capacitor 6 native Android project
```

---

## License

MIT License. See [LICENSE](LICENSE).
