from fastapi import HTTPException
from starlette.datastructures import MutableHeaders

from .backup import MAX_BACKUP_SIZE

MAX_BODY_SIZE = 1_000_000
UPLOAD_PATH = "/api/settings/restore"

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
}


class SecurityMiddleware:
    """Limits the size of requests and adds security headers to responses."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        # A little extra for the form around the uploaded file
        limit = MAX_BACKUP_SIZE + 10_000 if scope["path"] == UPLOAD_PATH else MAX_BODY_SIZE
        received = 0

        async def limited_receive():
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > limit:
                raise HTTPException(status_code=413, detail="The request is too large")
            return message

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).update(SECURITY_HEADERS)
            await send(message)

        await self.app(scope, limited_receive, send_with_headers)
