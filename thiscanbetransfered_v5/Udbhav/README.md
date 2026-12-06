# VigilRx — Multi-Source Pharmacovigilance & ADR Signal Platform

Built for **Udbhav 2026 (Healthcare — PS2)**. Demo script and stage checklist: [DEMO_GUIDE.md](DEMO_GUIDE.md).

## Key Capabilities
- **Indian Brand → Global Chemical Identity Backbone:** Indexes `253,973` rows from `A_Z_medicines_dataset_of_India.csv` via SQLite FTS5 with prefix-priority ranking, fixed-dose combination (FDC) splitting, curated legacy Indian OTC supplements (*Incidal*, *Disprin*, *Saridon*, *Meftal-Spas*), extensible **BAN/INN ↔ USAN** mapping (`Paracetamol ↔ Acetaminophen`, `Cefalexin ↔ Cephalexin`, `Dicycloverine ↔ Dicyclomine`), mineral-salt compound preservation, and cached **NIH RxNorm** fallback.
- **Guided Clinical Intake (Not a Chatbot Wrapper):** Supports AI-assisted English/Hinglish text & voice translation (`gemini-3.5-flash-lite` with `gemini-3.1-flash-lite` fallback) **plus** a Direct Manual Entry path (zero third-party AI calls).
- **Immediate Patient Safety & Clinical Triage:** Deterministic emergency red-flag screening (**112**, with Hindi/Hinglish inflection support and English negation windows; note voice intake runs emergency rules on Gemini's extracted output), deterministic **Duplicate Active Ingredient** check (*Dolo 650 + Combiflam* → estimated ~975 mg assuming 1 unit per product), and **4-axis orthogonal classification** (`expectedness` including `reference_unavailable`, `seriousness` anchored to a curated screening list + ER/hospitalization flag with `undetermined` fallback, `patient_intensity`, and `urgency`).
- **Evidence Provenance:** Cross-checks **SIDER 4.1** (with `drug_in_sider` coverage guard and SIDER LLT synonym expansion), **openFDA Product Labels** (centered snippets around matched terms), and exact-pair **openFDA US FAERS** counts (`meta.results.total`).
- **De-Identified Data Minimization:** Zero raw text narratives or audio bytes are persisted in either `vigilrx.db` or `knowledge.db` (`api_cache` only stores external regulatory API responses); analytics use coarse ISO-week reporting periods (`YYYY-Www`) and suppress demographic cells with `n < 5`.

---

## Setup & Running Locally (Cross-Platform Relative Paths)

### 1. Backend
```bash
cd backend
python -m venv .venv
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # add GEMINI_API_KEY and OPENFDA_API_KEY
python scripts/build_knowledge_db.py
python scripts/seed_simulation.py
python scripts/run_benchmarks.py
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

*The SIDER 4.1 files are bundled in `backend/data/raw/` (`drug_names.tsv`, `meddra_all_se.tsv.gz`, `meddra_freq.tsv.gz`; see the README there for checksums, citation and the CC BY-NC-SA 4.0 licence), so `build_knowledge_db.py` works offline and needs no access to `sideeffects.embl.de`. Every file is size- and MD5-checked before use; if one is missing or corrupt, the build falls back to the official server and then an Internet Archive snapshot, and stops with an error (leaving `knowledge.db` untouched) if no source gives the exact release bytes.*

*(The **Demo data** switch on Safety trends shows practice reports when on and only real reports when off; it creates the practice set itself if there is none, and can add 50 more reports, add a made-up outbreak, or remove practice data. These buttons need `ENABLE_DEMO_CONTROLS=true` in `backend/.env` (on in this demo build). Set it to `false` outside demos.)*

### 2. Frontend
```bash
cd frontend
npm install
npm run dev
```
Open `http://127.0.0.1:5173`.

### 3. Tests (Offline-Safe)
```bash
cd backend
pytest app/tests/test_core.py -v
```
