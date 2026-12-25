import logging
from contextlib import asynccontextmanager
from logging.handlers import RotatingFileHandler
from urllib.parse import urlsplit

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware

from .api import auth, settings, subscriptions, sync, tags, videos
from .config import settings as app_settings
from .db import init_db
from .middleware import SecurityMiddleware
from .scheduler import create_periodic_tasks
from .services import shutting_down

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

# Sync activity also goes to its own file, limited to about 6 MB in total
sync_file_handler = RotatingFileHandler(
    app_settings.SYNC_LOG_PATH, maxBytes=2_000_000, backupCount=2, encoding='utf-8'
)
sync_file_handler.setFormatter(
    logging.Formatter('%(asctime)s - %(levelname)s - %(message)s', datefmt='%Y-%m-%d %H:%M:%S')
)
for logger_name in ('app.scheduler', 'app.services', 'app.utils.quota_tracker', 'app.utils.youtube'):
    logging.getLogger(logger_name).addHandler(sync_file_handler)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting Queuerate API")
    init_db()
    logger.info("Database initialized")

    tasks = create_periodic_tasks()
    for task in tasks:
        task.start()
    yield
    shutting_down.set()  # Ends a running sync early; the next one continues where it stopped
    for task in tasks:
        task.stop()


app = FastAPI(
    title="Queuerate API",
    description="Personal video dashboard with smart video filtering",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs" if app_settings.ENABLE_DOCS else None,
    redoc_url=None,
    openapi_url="/openapi.json" if app_settings.ENABLE_DOCS else None
)

app.add_middleware(GZipMiddleware, minimum_size=1000, compresslevel=4)
app.add_middleware(
    CORSMiddleware,
    allow_origins=list({app_settings.FRONTEND_URL, "http://localhost:5173", "http://localhost:3000"}),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(SecurityMiddleware)
# Keeps other websites from reaching the backend through a domain that points to this computer
app.add_middleware(
    TrustedHostMiddleware,
    allowed_hosts=["localhost", "127.0.0.1", urlsplit(app_settings.BACKEND_URL).hostname or "localhost"]
)

# Include routers
app.include_router(auth.router)
app.include_router(subscriptions.router)
app.include_router(videos.router)
app.include_router(sync.router)
app.include_router(settings.router)
app.include_router(tags.router)


@app.get("/")
def root():
    return {
        "message": "Queuerate API",
        "version": "1.0.0",
        "status": "running"
    }


@app.get("/api/health")
def health():
    return {"status": "ok"}
