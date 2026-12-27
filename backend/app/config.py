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
    
    # Hours between automatic syncs (0 = only sync manually). New videos are found in
    # public feeds, so a sync costs few of the 10,000 YouTube quota units per day.
    AUTO_SYNC_INTERVAL_HOURS: float = 4
    
    # Daily backups: folder and number of files to keep per user (0 = no automatic backups)
    BACKUP_DIR: str = str(Path(__file__).resolve().parent.parent / "backups")
    BACKUPS_TO_KEEP: int = 7
    
    # Log of sync activity
    SYNC_LOG_PATH: str = str(Path(__file__).resolve().parent.parent / "sync.txt")
    
    # Google accounts that may log in, separated by commas. If empty, the first account that
    # logs in becomes the owner and new accounts are refused.
    ALLOWED_EMAILS: str = ""
    
    # Lets devices on the local network open the app (see "Open on Phone" in Settings)
    PHONE_ACCESS: bool = False
    
    # Interactive API documentation at /docs
    ENABLE_DOCS: bool = False
    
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
    
    @property
    def allowed_emails(self) -> set:
        return {email.strip().lower() for email in self.ALLOWED_EMAILS.split(",") if email.strip()}
    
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

