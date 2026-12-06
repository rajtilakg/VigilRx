import pytest

from app.config import settings


@pytest.fixture(autouse=True)
def _no_outside_ai(monkeypatch):
    """Tests never call Gemini, even when a key is set in backend/.env."""
    monkeypatch.setattr(settings, "gemini_api_key", "")
