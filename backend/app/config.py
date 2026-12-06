from __future__ import annotations

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BACKEND_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    gemini_api_key: str = ""
    openfda_api_key: str = ""
    gemini_primary_model: str = "gemini-3.5-flash-lite"
    gemini_fallback_model: str = "gemini-3.1-flash-lite"
    database_url: str = ""
    data_dir: str = "data"
    source_india_csv: str = "../A_Z_medicines_dataset_of_India.csv"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    enable_demo_controls: bool = False
    rate_limit_per_min: int = 60
    gemini_global_limit_per_min: int = 20
    trust_proxy_headers: bool = False

    @property
    def data_path(self) -> Path:
        p = Path(self.data_dir)
        return p if p.is_absolute() else (BACKEND_ROOT / p).resolve()

    @property
    def knowledge_db_path(self) -> Path:
        return self.data_path / "knowledge.db"

    @property
    def vigilrx_db_path(self) -> Path:
        return self.data_path / "vigilrx.db"

    @property
    def india_csv_path(self) -> Path:
        p = Path(self.source_india_csv)
        return p if p.is_absolute() else (BACKEND_ROOT / p).resolve()

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


settings = Settings()
