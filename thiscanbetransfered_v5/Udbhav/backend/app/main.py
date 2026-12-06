from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.db import ensure_vigilrx_schema, get_vigilrx_conn
from app.routers import analytics, drugs, intake, validation

app = FastAPI(
    title="VigilRx Pharmacovigilance API",
    version="1.0.0",
    description="Multi-source Indian & Global Adverse Drug Reaction Reporting and Signal Investigation API",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    with get_vigilrx_conn() as conn:
        ensure_vigilrx_schema(conn)


@app.get("/api/v1/health")
def health() -> dict:
    return {
        "status": "ok",
        "knowledge_db_exists": settings.knowledge_db_path.exists(),
        "vigilrx_db_exists": settings.vigilrx_db_path.exists(),
        "primary_gemini_model": settings.gemini_primary_model,
    }


app.include_router(drugs.router)
app.include_router(intake.router)
app.include_router(analytics.router)
app.include_router(validation.router)
