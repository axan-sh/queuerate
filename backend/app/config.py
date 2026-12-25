from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    DATABASE_URL: str = "postgresql+psycopg://queuerate:queuerate@localhost:5432/queuerate"
    SECRET_KEY: str
    GOOGLE_CLIENT_ID: str
    GOOGLE_CLIENT_SECRET: str
    FRONTEND_URL: str = "http://localhost:5173"
    BACKEND_URL: str = "http://localhost:8000"
    
    # Hours between automatic syncs (0 = only sync manually). A sync costs 1-2 YouTube quota
    # units per channel, out of 10,000 per day.
    AUTO_SYNC_INTERVAL_HOURS: float = 4
    
    # Daily backups: folder and number of files to keep per user (0 = no automatic backups)
    BACKUP_DIR: str = str(Path(__file__).resolve().parent.parent / "backups")
    BACKUPS_TO_KEEP: int = 7
    
    # Log of sync activity
    SYNC_LOG_PATH: str = str(Path(__file__).resolve().parent.parent / "sync.txt")
    
    # JWT settings
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 7  # 7 days
    
    # Google OAuth
    GOOGLE_REDIRECT_URI: str = "http://localhost:8000/auth/callback"
    GOOGLE_SCOPES: list = [
        "openid",
        "https://www.googleapis.com/auth/userinfo.email",
        "https://www.googleapis.com/auth/userinfo.profile",
        "https://www.googleapis.com/auth/youtube.readonly",
        "https://www.googleapis.com/auth/youtube.force-ssl",  # Required for unsubscribing
    ]
    
    @field_validator("SECRET_KEY")
    @classmethod
    def reject_guessable_key(cls, value: str) -> str:
        """Anyone who knows the key can log in as any user"""
        if len(value) < 32 or "secret-key" in value.lower() or "openssl" in value:
            raise ValueError("is too short or an example. Create one with: openssl rand -hex 32")
        return value
    
    class Config:
        hide_input_in_errors = True  # Keep secrets out of the logs
        env_file = ".env"
        case_sensitive = True


settings = Settings()

