import json
import logging
import zlib
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Dict, Iterable, List

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from sqlalchemy.exc import DataError, IntegrityError, StatementError
from sqlalchemy.orm import Session

from .. import crud, models
from ..backup import MAX_BACKUP_SIZE, BackupTooLarge, build_backup, isoformat, list_backups, parse_backup
from ..config import settings
from ..db import get_db
from ..utils.auth import get_current_user
from ..utils.scoring import is_youtube_short, parse_duration_seconds

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/settings", tags=["settings"])

QUERY_CHUNK_SIZE = 1000
PRIORITIES = ("must_watch", "good_watch", "normal", "low")


@router.get("/stats")
def get_user_stats(user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Get user statistics for display"""
    priorities = {
        channel_id: (priority or 'normal').lower()
        for channel_id, priority in db.query(
            models.Subscription.channel_id, models.Subscription.priority
        ).filter(models.Subscription.user_id == user.id)
    }
    channel_counts = Counter(priorities.values())

    # Only the needed columns: the watch list can hold tens of thousands of videos
    rows = db.query(
        models.Video.channel_id,
        models.Video.published_at,
        models.Video.duration,
        models.Video.dimension,
        models.WatchListItem.status
    ).join(models.WatchListItem.video).filter(models.WatchListItem.user_id == user.id)

    seven_days_ago = datetime.utcnow() - timedelta(days=7)
    total_videos = recent_videos = recent_shorts = 0
    totals = {
        priority: {"viewed": 0, "total": 0, "watched_seconds": 0, "total_seconds": 0}
        for priority in ("must_watch", "good_watch")
    }

    for channel_id, published_at, duration, dimension, status in rows:
        seconds = parse_duration_seconds(duration)
        if seconds == 0:
            continue  # Scheduled/deleted video
        total_videos += 1

        is_recent = published_at is not None and published_at >= seven_days_ago
        if is_youtube_short(duration, dimension):
            recent_shorts += is_recent
            continue
        recent_videos += is_recent

        group = totals.get(priorities.get(channel_id))
        if group:
            watched = status == 1
            group["total"] += is_recent
            group["viewed"] += is_recent and watched
            group["total_seconds"] += seconds
            group["watched_seconds"] += seconds if watched else 0

    def summarize(group: dict) -> dict:
        return {
            "last_7_days": {"viewed": group["viewed"], "total": group["total"]},
            "video_time": {
                "watched_hours": round(group["watched_seconds"] / 3600, 1),
                "total_hours": round(group["total_seconds"] / 3600, 1)
            }
        }

    return {
        "user": {
            "email": user.email,
            "display_name": user.display_name,
            "created_at": isoformat(user.created_at)
        },
        "channels": {
            "total": len(priorities),
            "by_priority": {
                priority: channel_counts[priority]
                for priority in ("must_watch", "good_watch", "normal", "low")
            }
        },
        "videos": {
            "total": total_videos,
            "published_last_7_days": recent_videos,
            "shorts_last_7_days": recent_shorts
        },
        "must_watch": summarize(totals["must_watch"]),
        "good_watch": summarize(totals["good_watch"])
    }


@router.get("/backup")
def download_backup(user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Download comprehensive user data backup as JSON file (v3.0 — merged channels+subscriptions)"""
    backup_data = build_backup(db, user)
    filename = f"queuerate-backup-{datetime.utcnow().strftime('%Y-%m-%d')}.json"
    return Response(
        json.dumps(backup_data),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'}
    )


@router.get("/backups")
def get_automatic_backups(user: models.User = Depends(get_current_user)):
    """Get where automatic backups are saved and when the last one was made"""
    backups = list_backups(user.id)
    return {
        "enabled": settings.BACKUPS_TO_KEEP > 0,
        "keep": settings.BACKUPS_TO_KEEP,
        "folder": settings.BACKUP_DIR,
        "count": len(backups),
        "latest": datetime.fromtimestamp(backups[0].stat().st_mtime, timezone.utc) if backups else None
    }


@router.post("/restore")
def restore_backup(
    file: UploadFile = File(...),
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Restore user data from backup JSON file (supports v1.0, v2.0, v3.0 formats)"""
    try:
        backup_data = parse_backup(file.file.read(MAX_BACKUP_SIZE + 1))
    except BackupTooLarge:
        raise HTTPException(status_code=413, detail="The backup file is too large")
    except (ValueError, OSError, EOFError, RecursionError, zlib.error):
        raise HTTPException(status_code=400, detail="Invalid JSON file")

    if not isinstance(backup_data, dict) or "version" not in backup_data or not isinstance(backup_data.get("user"), dict):
        raise HTTPException(status_code=400, detail="Invalid backup file format")

    if backup_data["user"].get("email") != user.email:
        raise HTTPException(status_code=403, detail="Backup file belongs to a different user")

    try:
        restored = _restore(db, user.id, backup_data)
        db.commit()
    except (AttributeError, KeyError, TypeError, ValueError, DataError, IntegrityError, StatementError) as e:
        db.rollback()
        logger.warning(f"Restore failed for user {user.id}: {type(e).__name__}", exc_info=True)
        raise HTTPException(status_code=400, detail="The backup file is damaged. Nothing was restored.")
    except Exception as e:
        db.rollback()
        logger.error(f"Restore failed for user {user.id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to restore the backup. Nothing was restored.")

    return {"message": "Backup restored successfully", "restored": restored}


def _load_by_key(db: Session, model, key_column, keys: Iterable, *filters) -> Dict:
    """Load existing rows in chunks as {key: row}, instead of one query per row"""
    keys = list(keys)
    rows = {}
    for i in range(0, len(keys), QUERY_CHUNK_SIZE):
        query = db.query(model).filter(key_column.in_(keys[i:i + QUERY_CHUNK_SIZE]), *filters)
        rows.update({getattr(row, key_column.key): row for row in query})
    return rows


def _restore(db: Session, user_id: int, backup: dict) -> Dict[str, int]:
    """Merge backup data into the database. Does not commit.

    Channels and videos are shared by all users, so existing ones are never changed. New ones get
    their uploads playlist from YouTube in the next sync, not from the file.
    """
    counts = {"channels": 0, "subscriptions": 0, "videos": 0, "watch_list_items": 0, "tags": 0, "updated": 0}

    # --- Tags ---
    tags = {tag.name.lower(): tag for tag in crud.get_tags_by_user(db, user_id)}
    for tag_data in backup.get("tags", []):
        name = (tag_data.get("name") or "").strip()
        if name and name.lower() not in tags:
            tag = models.Tag(user_id=user_id, name=name, color=tag_data.get("color") or "gray")
            db.add(tag)
            tags[name.lower()] = tag
            counts["tags"] += 1

    # --- Channels ---
    channels_data = backup.get("channels", [])
    channels = _load_by_key(
        db, models.Channel, models.Channel.yt_channel_id, {data["yt_channel_id"] for data in channels_data}
    )
    for data in channels_data:
        channel = channels.get(data["yt_channel_id"])
        if not channel:
            channel = channels[data["yt_channel_id"]] = models.Channel(
                yt_channel_id=data["yt_channel_id"],
                title=data.get("title"),
                description=data.get("description"),
                thumbnail_url=data.get("thumbnail_url")
            )
            db.add(channel)
            counts["channels"] += 1
    db.flush()

    # --- Subscriptions ---
    # v3.0 stores them inside the channels, v1.0/v2.0 in a separate list
    if str(backup["version"]) >= "3.0":
        subscriptions_data = [(data["yt_channel_id"], data) for data in channels_data]
    else:
        subscriptions_data = [(data.get("channel_yt_id"), data) for data in backup.get("subscriptions", [])]

    subscriptions = {sub.channel_id: sub for sub in crud.get_user_subscriptions(db, user_id)}
    for yt_channel_id, data in subscriptions_data:
        channel = channels.get(yt_channel_id)
        if not channel:
            continue
        subscription = subscriptions.get(channel.id)
        if subscription:
            counts["updated"] += 1
        else:
            subscription = subscriptions[channel.id] = models.Subscription(user_id=user_id, channel_id=channel.id)
            db.add(subscription)
            counts["subscriptions"] += 1
        subscription.priority = _choice(data.get("priority") or "normal", PRIORITIES)
        if "include_keywords" in data:
            subscription.include_keywords = data["include_keywords"]
        if "mute_shorts" in data:
            subscription.mute_shorts = data["mute_shorts"]
        if "is_active" in data:
            subscription.is_active = data["is_active"]
        if data.get("keywords"):
            subscription.keywords = _parse_keywords(data["keywords"])
        if data.get("tag_names"):
            names = dict.fromkeys(name.lower() for name in data["tag_names"])
            subscription.tags = [tags[name] for name in names if name in tags]

    # --- Videos ---
    videos_data = [data for data in backup.get("videos", []) if data.get("channel_yt_id") in channels]
    videos = _load_by_key(
        db, models.Video, models.Video.yt_video_id, {data["yt_video_id"] for data in videos_data}
    )
    for data in videos_data:
        video = videos.get(data["yt_video_id"])
        if not video:
            published_at = data.get("published_at")
            video = videos[data["yt_video_id"]] = models.Video(
                yt_video_id=data["yt_video_id"],
                channel_id=channels[data["channel_yt_id"]].id,
                published_at=datetime.fromisoformat(published_at) if published_at else None,
                **{field: data.get(field) for field in ("title", "description", "thumbnail_url", "duration", "dimension")}
            )
            db.add(video)
            counts["videos"] += 1
    db.flush()

    # --- Watch list items ---
    items = _load_by_key(
        db, models.WatchListItem, models.WatchListItem.video_id, [video.id for video in videos.values()],
        models.WatchListItem.user_id == user_id
    )
    for data in backup.get("watch_list_items", []):
        video = videos.get(data["video_yt_id"])
        if not video:
            continue
        item = items.get(video.id)
        if item:
            counts["updated"] += 1
        else:
            item = items[video.id] = models.WatchListItem(user_id=user_id, video_id=video.id)
            db.add(item)
            counts["watch_list_items"] += 1
        item.status = _choice(data.get("status") or 0, (0, 1, 2))

    return counts


def _choice(value, allowed: tuple):
    if value not in allowed:
        raise ValueError("Unexpected value in the backup")
    return value


def _parse_keywords(keywords_data: list) -> List[models.ChannelKeyword]:
    """Create keywords from backup data (v1.0 stored plain strings, later versions objects)"""
    keywords = []
    for data in keywords_data:
        if isinstance(data, str):
            data = {"keyword": data}
        keywords.append(models.ChannelKeyword(
            keyword=data.get("keyword", ""),
            priority=_choice(data.get("priority", "must_watch"), PRIORITIES[:2])
        ))
    return keywords
