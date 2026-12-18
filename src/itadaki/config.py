"""Process settings, read from environment variables (12-factor)."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ITADAKI_", env_file=".env", extra="ignore")

    data_dir: Path = Path("/data")
    # Cookies flagged Secure: true behind the HTTPS proxy, false only for local dev over HTTP.
    secure_cookies: bool = True
    # Build metadata, written into the image at build time (never read from Git at runtime).
    commit: str = "dev"
    # Deterministic fake LLM, for dev demos and end-to-end tests. Never in production.
    fake_llm: bool = False
    # Directory of the built front-end (served by the API). Empty: front not served.
    web_dir: Path | None = None
    # Background tasks (R-PUSH-01 morning reminder). Off in the test suite only.
    scheduler: bool = True

    @property
    def db_path(self) -> Path:
        return self.data_dir / "itadaki.db"


@lru_cache
def get_settings() -> Settings:
    return Settings()
