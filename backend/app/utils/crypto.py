"""Encrypts Google tokens in the database, so that a database dump alone is no use to anyone."""
import base64
import hashlib
import hmac
import logging
from typing import Optional

from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import Text
from sqlalchemy.types import TypeDecorator

from ..config import settings

logger = logging.getLogger(__name__)

PREFIX = "enc:"

# A separate key for this purpose, derived from the app's secret key
_fernet = Fernet(base64.urlsafe_b64encode(
    hmac.new(settings.SECRET_KEY.encode(), b"google-token-encryption", hashlib.sha256).digest()
))


def encrypt(value: str) -> str:
    return PREFIX + _fernet.encrypt(value.encode()).decode()


def decrypt(value: str) -> Optional[str]:
    """Returns None if SECRET_KEY was changed: the user then has to log in again"""
    if not value.startswith(PREFIX):
        return value  # Stored by an older version
    try:
        return _fernet.decrypt(value[len(PREFIX):].encode()).decode()
    except InvalidToken:
        logger.warning("A stored Google token cannot be decrypted. Was SECRET_KEY changed?")
        return None


class EncryptedText(TypeDecorator):
    impl = Text
    cache_ok = True

    def process_bind_param(self, value, dialect):
        return None if value is None else encrypt(value)

    def process_result_value(self, value, dialect):
        return None if value is None else decrypt(value)
