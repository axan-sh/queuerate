import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional
import jwt
from fastapi import HTTPException, Security, Depends
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session
from ..config import settings
from ..db import get_db
from .. import crud

security = HTTPBearer()


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    """Create JWT access token"""
    to_encode = {**data, "jti": secrets.token_urlsafe(16)}  # The ID lets a logout end this login
    
    # Convert sub to string if it's an integer (JWT spec requires string)
    if "sub" in to_encode and isinstance(to_encode["sub"], int):
        to_encode["sub"] = str(to_encode["sub"])
    
    if expires_delta:
        expire = datetime.utcnow() + expires_delta
    else:
        expire = datetime.utcnow() + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    
    to_encode.update({"exp": expire})
    encoded_jwt = jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)
    return encoded_jwt


def decode_access_token(token: str) -> dict:
    """Decode JWT access token"""
    try:
        return jwt.decode(
            token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM],
            options={"require": ["exp", "sub", "jti"]}
        )
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid authentication credentials")


def get_login(
    credentials: HTTPAuthorizationCredentials = Security(security),
    db: Session = Depends(get_db)
) -> dict:
    """Get the content of a valid JWT token that was not logged out"""
    payload = decode_access_token(credentials.credentials)
    if crud.is_login_revoked(db, payload["jti"]):
        raise HTTPException(status_code=401, detail="You have been logged out")
    return payload


def get_current_user_id(login: dict = Depends(get_login), db: Session = Depends(get_db)) -> int:
    """Get current user ID from JWT token"""
    
    # Convert string to int
    try:
        user_id = int(login["sub"])
    except (ValueError, TypeError):
        raise HTTPException(status_code=401, detail="Invalid user ID in token")
    
    # Verify user exists
    user = crud.get_user_by_id(db, user_id)
    if user is None:
        raise HTTPException(status_code=401, detail="User not found")
    
    return user_id


def get_current_user(
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Get current user object"""
    user = crud.get_user_by_id(db, user_id)
    if user is None:
        raise HTTPException(status_code=401, detail="User not found")
    return user



def end_login(db: Session, login: dict) -> None:
    """Make a token useless, also for anyone who copied it"""
    expires_at = datetime.fromtimestamp(login["exp"], timezone.utc).replace(tzinfo=None)
    crud.revoke_login(db, login["jti"], expires_at)
