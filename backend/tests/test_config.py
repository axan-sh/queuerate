import pytest
from pydantic import ValidationError

from app.config import Settings


@pytest.mark.parametrize("key", [
    "",
    "short",
    "your-super-secret-key-change-this-in-production",
    "<output of: openssl rand -hex 32>",
])
def test_guessable_secret_keys_are_rejected(key):
    with pytest.raises(ValidationError) as error:
        Settings(_env_file=None, SECRET_KEY=key)
    assert "openssl rand -hex 32" in str(error.value)
    assert "input_value" not in str(error.value)


def test_random_secret_key_is_accepted():
    assert Settings(_env_file=None, SECRET_KEY="0123456789abcdef" * 4)
