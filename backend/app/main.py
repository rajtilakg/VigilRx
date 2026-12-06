from __future__ import annotations

import logging
import os
import threading
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import BACKEND_ROOT, settings
from app.core.knowledge_comparator import warm_common_openfda_cache
from app.core.signal_engine import build_observatory_snapshot
from app.core.symptom_normalizer import _load_meddra_catalog
from app.db import ensure_vigilrx_schema, get_vigilrx_conn
from app.routers import analytics, drugs, intake, validation

logger = logging.getLogger(__name__)

app = FastAPI(
    title="VigilRx Pharmacovigilance API",
    version="1.0.0",
    description="Multi-source Indian & Global Adverse Drug Reaction Reporting and Signal Investigation API",
)

app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


def _startup_warmup() -> None:
    """Non-blocking background warm-up so first visitors hit hot caches without delaying boot."""
    try:
        if settings.knowledge_db_path.exists():
            _load_meddra_catalog()
        for cohort in ("simulated", "live"):
            build_observatory_snapshot(cohort_filter=cohort)  # type: ignore[arg-type]
            analytics.get_filter_options(cohort=cohort, role_scope="suspected")  # type: ignore[arg-type]
        analytics._demo_counts()
        if settings.knowledge_db_path.exists():
            warm_common_openfda_cache()
    except Exception as exc:
        logger.warning("Background warm-up skipped/partial: %s", exc)


@app.on_event("startup")
def on_startup() -> None:
    with get_vigilrx_conn() as conn:
        ensure_vigilrx_schema(conn)
    if not os.environ.get("PYTEST_CURRENT_TEST"):
        threading.Thread(target=_startup_warmup, name="vigilrx-warmup", daemon=True).start()


@app.get("/api/v1/health")
def health() -> dict:
    return {
        "status": "ok",
        "knowledge_db_exists": settings.knowledge_db_path.exists(),
        "vigilrx_db_exists": bool(settings.database_url.strip()) or settings.vigilrx_db_path.exists(),
        "database_backend": "postgres" if settings.database_url.strip() else "sqlite",
        "primary_gemini_model": settings.gemini_primary_model,
    }


app.include_router(drugs.router)
app.include_router(intake.router)
app.include_router(analytics.router)
app.include_router(validation.router)


# Serve built React frontend at "/" when frontend/dist is present (e.g., unified Render deploy).
FRONTEND_DIST = (BACKEND_ROOT.parent / "frontend" / "dist").resolve()

if FRONTEND_DIST.is_dir():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.is_dir():
        class _ImmutableStaticFiles(StaticFiles):
            async def get_response(self, path: str, scope):  # type: ignore[override]
                resp = await super().get_response(path, scope)
                if resp.status_code == 200:
                    resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
                return resp

        app.mount("/assets", _ImmutableStaticFiles(directory=str(assets_dir)), name="assets")

    @app.head("/", include_in_schema=False)
    def head_root() -> Response:
        return Response(status_code=200)

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str) -> FileResponse:
        if full_path == "api" or full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        if full_path:
            candidate = (FRONTEND_DIST / full_path).resolve()
            if candidate.is_file() and candidate.is_relative_to(FRONTEND_DIST):
                return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")
