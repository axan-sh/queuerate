from fastapi import APIRouter, Cookie, Depends, HTTPException, Response
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session
from google_auth_oauthlib.flow import Flow
from googleapiclient.discovery import build
from datetime import datetime, timedelta
from typing import Optional
import logging
import secrets

from ..db import get_db
from ..config import settings
from .. import crud, schemas
from ..utils.auth import create_access_token, end_login, get_current_user, get_current_user_id, get_login
from ..utils.network import get_local_ip
from ..utils.rate_limit import limit_login_attempts

router = APIRouter(prefix="/auth", tags=["auth"])

logger = logging.getLogger(__name__)

# Store state tokens temporarily (in production, use Redis)
STATE_TOKEN_LIFETIME = timedelta(minutes=10)
_state_tokens = {}
STATE_COOKIE = "login_state"  # Ties a login to the browser that started it

# One-time codes that log in a phone: code -> (user id, creation time)
PHONE_CODE_LIFETIME = timedelta(minutes=5)
_phone_codes = {}


def _create_flow(**kwargs) -> Flow:
    """Create the Google OAuth2 flow"""
    client_config = {
        "web": {
            "client_id": settings.GOOGLE_CLIENT_ID,
            "client_secret": settings.GOOGLE_CLIENT_SECRET,
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
            "auth_provider_x509_cert_url": "https://www.googleapis.com/oauth2/v1/certs",
            "redirect_uris": [settings.GOOGLE_REDIRECT_URI]
        }
    }
    flow = Flow.from_client_config(client_config, scopes=settings.GOOGLE_SCOPES, **kwargs)
    flow.redirect_uri = settings.GOOGLE_REDIRECT_URI
    return flow


@router.get("/login", dependencies=[Depends(limit_login_attempts)])
def login(response: Response):
    """Initiate Google OAuth2 flow"""
    flow = _create_flow()
    authorization_url, state = flow.authorization_url(
        access_type='offline',
        include_granted_scopes='true',
        prompt='consent'
    )
    
    # Store state token and drop expired ones
    now = datetime.utcnow()
    for old_state, created_at in list(_state_tokens.items()):
        if now - created_at > STATE_TOKEN_LIFETIME:
            _state_tokens.pop(old_state, None)
    _state_tokens[state] = now
    response.set_cookie(
        STATE_COOKIE, state, max_age=int(STATE_TOKEN_LIFETIME.total_seconds()), path="/auth/callback",
        httponly=True, samesite="lax", secure=settings.BACKEND_URL.startswith("https://")
    )
    
    return {"authorization_url": authorization_url}


@router.get("/callback", dependencies=[Depends(limit_login_attempts)])
def callback(
    code: str,
    state: str,
    login_state: Optional[str] = Cookie(None),
    db: Session = Depends(get_db)
):
    """Handle Google OAuth2 callback"""
    try:
        if login_state is None or not secrets.compare_digest(login_state.encode(), state.encode()):
            raise HTTPException(status_code=400, detail="This login was started in another browser. Please try again.")
        
        # Verify state token (each one can be used once)
        created_at = _state_tokens.pop(state, None)
        if created_at is None or datetime.utcnow() - created_at > STATE_TOKEN_LIFETIME:
            raise HTTPException(status_code=400, detail="Invalid state token")
        
        # Exchange authorization code for tokens
        flow = _create_flow(state=state)
        flow.fetch_token(code=code)
        credentials = flow.credentials
        
        # Get email from OAuth2
        # Disable file cache to avoid deprecation warning
        oauth2_client = build('oauth2', 'v2', credentials=credentials, cache_discovery=False)
        user_info_response = oauth2_client.userinfo().get().execute()
        
        email = user_info_response.get('email')
        google_id = user_info_response.get('id')
        
        if not email or not google_id:
            raise HTTPException(status_code=400, detail="Could not retrieve user information")
        if not crud.is_login_allowed(db, email, google_id):
            logger.warning("Refused a login from a Google account that is not allowed")
            raise HTTPException(status_code=403, detail="This Google account may not use this app. See ALLOWED_EMAILS in the README.")
        display_name = user_info_response.get('name') or email.split('@')[0]
        
        # Get or create user
        user = crud.get_user_by_google_id(db, google_id)
        if not user:
            user = crud.create_user(db, schemas.UserCreate(
                email=email,
                display_name=display_name,
                google_id=google_id
            ))
        
        # Store or update Google tokens
        token_expiry = credentials.expiry if credentials.expiry else datetime.utcnow() + timedelta(seconds=3600)
        crud.upsert_google_token(
            db=db,
            user_id=user.id,
            access_token=credentials.token,
            refresh_token=credentials.refresh_token,
            token_expiry=token_expiry,
            scopes=' '.join(settings.GOOGLE_SCOPES)
        )
        
        # Create JWT token
        access_token = create_access_token(data={"sub": user.id})
        
        # Redirect to frontend with token. The fragment is never sent to a server or logged.
        redirect_url = f"{settings.FRONTEND_URL}/auth/callback#token={access_token}"
        response = RedirectResponse(url=redirect_url)
        response.delete_cookie(STATE_COOKIE, path="/auth/callback")
        return response
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"OAuth callback error: {type(e).__name__}: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="Authentication failed. Please try again; the log of the backend has the details.")


@router.get("/me", response_model=schemas.UserResponse)
def get_me(current_user = Depends(get_current_user)):
    """Get current user information"""
    return current_user


@router.post("/phone-code", response_model=schemas.PhoneCodeResponse)
def create_phone_code(user_id: int = Depends(get_current_user_id)):
    """Create a one-time code that logs in a phone on the same network"""
    if not settings.PHONE_ACCESS:
        raise HTTPException(
            status_code=403, detail="Phone access is off. Set PHONE_ACCESS=true in backend/.env and restart the app."
        )
    host = get_local_ip()
    if host is None:
        raise HTTPException(status_code=503, detail="This computer is not connected to a network")

    # Only the newest code of a user works
    now = datetime.utcnow()
    for old_code, (owner_id, created_at) in list(_phone_codes.items()):
        if owner_id == user_id or now - created_at > PHONE_CODE_LIFETIME:
            _phone_codes.pop(old_code, None)
    code = secrets.token_urlsafe(32)
    _phone_codes[code] = (user_id, now)

    return {
        "code": code,
        "host": host,
        "expires_in_minutes": int(PHONE_CODE_LIFETIME.total_seconds() // 60)
    }


@router.post(
    "/phone-login", response_model=schemas.PhoneLoginResponse, dependencies=[Depends(limit_login_attempts)]
)
def phone_login(request: schemas.PhoneLoginRequest):
    """Exchange a one-time code for an access token"""
    user_id, created_at = _phone_codes.pop(request.code, (None, None))
    if user_id is None or datetime.utcnow() - created_at > PHONE_CODE_LIFETIME:
        raise HTTPException(status_code=400, detail="This code has expired or was already used")
    return {"access_token": create_access_token(data={"sub": user_id})}


@router.post("/logout")
def logout(login: dict = Depends(get_login), db: Session = Depends(get_db)):
    """End this login, so that its token no longer works"""
    end_login(db, login)
    return {"message": "Logged out successfully"}

