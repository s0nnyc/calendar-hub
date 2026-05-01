from functools import lru_cache
from urllib.parse import quote_plus

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_env: str = "development"
    app_base_url: str = "http://localhost:5173"
    database_url: str | None = None
    db_host: str = "localhost"
    db_port: int = 5432
    db_name: str = "calendar_hub"
    db_user: str = "calendar_hub"
    db_password: str = ""
    admin_username: str
    admin_password: str
    session_secret: str = "change-me-session-secret"
    initial_source_slug: str = "work-outlook"
    initial_source_display_name: str = "Work Outlook"
    initial_source_color: str = "#16a34a"
    initial_source_upload_token: str

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    def resolved_database_url(self) -> str:
        if self.database_url:
            return self.database_url
        encoded_password = quote_plus(self.db_password)
        return f"postgresql+psycopg://{self.db_user}:{encoded_password}@{self.db_host}:{self.db_port}/{self.db_name}"


@lru_cache
def get_settings() -> Settings:
    return Settings()
