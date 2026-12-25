from fastapi import APIRouter, BackgroundTasks, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from .. import models
from ..db import get_db
from ..services import sync_channels_only, sync_user_data
from ..utils import sync_state
from ..utils.auth import get_current_user_id

router = APIRouter(prefix="/api/sync", tags=["sync"])


def _start(background_tasks: BackgroundTasks, sync_function, user_id: int) -> dict:
    """Start a sync in the background unless one is already running for this user"""
    if not sync_state.try_start(user_id):
        return {"message": "A sync is already running", "started": False}
    background_tasks.add_task(sync_function, user_id)
    return {"message": "Sync started in background", "started": True}


@router.post("")
@router.post("/all")
def trigger_full_sync(background_tasks: BackgroundTasks, user_id: int = Depends(get_current_user_id)):
    """Manually trigger full sync (channels + videos) for current user"""
    return _start(background_tasks, sync_user_data, user_id)


@router.post("/channels")
def trigger_channels_sync(background_tasks: BackgroundTasks, user_id: int = Depends(get_current_user_id)):
    """Manually trigger channels-only sync (metadata only, no videos) for current user"""
    return _start(background_tasks, sync_channels_only, user_id)


@router.get("/status")
def sync_status(user_id: int = Depends(get_current_user_id), db: Session = Depends(get_db)):
    """Get sync status (idle, running, completed, failed), progress in percent and last sync time"""
    last_sync = db.query(func.max(models.Channel.last_synced)).join(models.Subscription).filter(
        models.Subscription.user_id == user_id
    ).scalar()
    return {**sync_state.get(user_id), "last_sync": last_sync}
