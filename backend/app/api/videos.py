from datetime import datetime, time, timedelta, timezone
from typing import List, Optional, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from .. import crud, schemas
from ..db import get_db
from ..utils.auth import get_current_user_id
from ..utils.scoring import is_youtube_short

router = APIRouter(prefix="/api/videos", tags=["videos"])

STATUS_VALUES = {"not_watched": 0, "watched": 1, "not_interested": 2}


def _split(value: Optional[str]) -> List[str]:
    """Split a comma-separated parameter; "all" means no filter"""
    parts = [part.strip() for part in (value or "").split(",") if part.strip()]
    return [] if "all" in parts else parts


def _get_date_range(date: str, timezone_offset: int) -> Tuple[datetime, datetime]:
    """Convert a date filter in the user's timezone to a UTC range"""
    offset = timedelta(minutes=timezone_offset)
    today = (datetime.now(timezone.utc) + offset).date()

    if date == "today":
        first, last = today, today
    elif date == "yesterday":
        first = last = today - timedelta(days=1)
    elif date == "last_7_days":
        first, last = today - timedelta(days=6), today
    else:
        try:
            first = last = datetime.strptime(date, "%Y-%m-%d").date()
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD")

    try:
        return (
            (datetime.combine(first, time.min) - offset).replace(tzinfo=timezone.utc),
            (datetime.combine(last, time.max) - offset).replace(tzinfo=timezone.utc),
        )
    except OverflowError:
        raise HTTPException(status_code=400, detail="The date is out of range")


@router.get("", response_model=List[schemas.WatchListItemResponse])
def get_videos(
    filter: Optional[str] = Query(None, description="Comma-separated: must_watch, good_watch, normal, shorts, all"),
    date: Optional[str] = Query(None, description="Date filter: today, yesterday, last_7_days, or YYYY-MM-DD"),
    timezone_offset: int = Query(0, ge=-1440, le=1440, description="Timezone offset in minutes from UTC"),
    watched: Optional[str] = Query("all", description="Comma-separated: all, watched, not_watched, not_interested"),
    tags: Optional[str] = Query(None, description="Tags filter (comma-separated tag IDs)"),
    limit: int = Query(100, ge=1, le=10000, description="Maximum number of videos to return (after filtering)"),
    shorts_only: bool = Query(False, description="Return YouTube Shorts instead of regular videos"),
    search: Optional[str] = Query(None, max_length=200, pattern=schemas.NO_NUL, description="Words to find in the title or channel name"),
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Get the user's videos, newest first. Shorts are only returned when asked for."""
    start_date, end_date = _get_date_range(date, timezone_offset) if date else (None, None)
    if date == "last_7_days":
        limit = max(limit, 2000)  # Ensure the full date range is covered

    statuses = [STATUS_VALUES[name] for name in _split(watched) if name in STATUS_VALUES] or None
    priorities = _split(filter)
    if "shorts" in priorities:
        shorts_only = True
    if shorts_only:
        priorities = []  # Shorts are not prioritized
    if "normal" in priorities:
        priorities.append("low")

    subscriptions = {sub.channel_id: sub for sub in crud.get_user_subscriptions(db, user_id)}
    tag_ids = {int(tag) for tag in _split(tags) if tag.isdecimal()}
    channel_ids = [
        channel_id for channel_id, sub in subscriptions.items()
        if tag_ids.intersection(tag.id for tag in sub.tags)
    ] if tag_ids else None

    result = []
    for item in crud.iter_watch_list(db, user_id, start_date, end_date, statuses, channel_ids, search):
        if is_youtube_short(item.video.duration, item.video.dimension) != shorts_only:
            continue
        subscription = subscriptions.get(item.video.channel_id)
        if shorts_only and subscription and subscription.mute_shorts:
            continue
        crud.attach_subscription_data(item, subscription)
        if priorities and item.channel_priority not in priorities:
            continue
        result.append(item)
        if len(result) == limit:
            break
    return result


@router.post("/{item_id}/status")
def update_video_status(
    item_id: int,
    status: int = Query(..., ge=0, le=2, description="Status: 0 = not_watched, 1 = watched, 2 = not_interested"),
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Update the status of a watch list item (watched/not_watched/not_interested)"""
    if not crud.update_watch_list_item_status(db, item_id, user_id, status):
        raise HTTPException(status_code=404, detail="Video not found in your watch list")
    return {"message": "Video status updated successfully"}
