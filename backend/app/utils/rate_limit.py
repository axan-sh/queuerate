import threading
import time
from collections import deque
from typing import Dict

from fastapi import HTTPException, Request

LOGIN_ATTEMPTS = 30
WINDOW_SECONDS = 60

_lock = threading.Lock()
_attempts: Dict[str, deque] = {}


def limit_login_attempts(request: Request) -> None:
    """Dependency that limits how often one device can use the login endpoints.

    The frontend server passes on the address of the device, and Uvicorn puts it in request.client.
    """
    address = request.client.host if request.client else ""
    now = time.monotonic()
    with _lock:
        for other in [key for key, times in _attempts.items() if times[-1] <= now - WINDOW_SECONDS]:
            del _attempts[other]
        times = _attempts.setdefault(address, deque())
        while times and times[0] <= now - WINDOW_SECONDS:
            times.popleft()
        if len(times) >= LOGIN_ATTEMPTS:
            raise HTTPException(status_code=429, detail="Too many login attempts. Please wait a minute.")
        times.append(now)
