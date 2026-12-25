"""Creates backups of a user's data, for download and as daily files."""
import gzip
import io
import json
import os
from datetime import datetime
from pathlib import Path
from typing import List, Optional

from sqlalchemy.orm import Session

from . import crud, models
from .config import settings


MAX_BACKUP_SIZE = 100_000_000  # Uncompressed. Thousands of videos take about 15 MB.


class BackupTooLarge(Exception):
    pass


def isoformat(value: Optional[datetime]) -> Optional[str]:
    return value.isoformat() if value else None


def build_backup(db: Session, user: models.User) -> dict:
    """Collect all data of a user (format v3.0: channels include the subscription settings)"""
    backup_data = {
        "version": "3.0",
        "exported_at": datetime.utcnow().isoformat(),
        "user": {
            "email": user.email,
            "display_name": user.display_name,
            "google_id": user.google_id,
            "created_at": isoformat(user.created_at)
        },
        "tags": [{"name": tag.name, "color": tag.color} for tag in crud.get_tags_by_user(db, user.id)],
        "channels": [],
        "videos": [],
        "watch_list_items": []
    }

    for sub in crud.get_user_subscriptions(db, user.id):
        channel = sub.channel
        backup_data["channels"].append({
            # Channel info
            "yt_channel_id": channel.yt_channel_id,
            "title": channel.title,
            "description": channel.description,
            "thumbnail_url": channel.thumbnail_url,
            "uploads_playlist_id": channel.uploads_playlist_id,
            "last_synced": isoformat(channel.last_synced),
            "channel_created_at": isoformat(channel.created_at),
            # Subscription info (merged)
            "priority": sub.priority,
            "include_keywords": bool(sub.include_keywords),
            "mute_shorts": sub.mute_shorts,
            "is_active": sub.is_active if sub.is_active is not None else True,
            "subscription_created_at": isoformat(sub.created_at),
            "keywords": [{"keyword": kw.keyword, "priority": kw.priority} for kw in sub.keywords],
            "tag_names": [tag.name for tag in sub.tags]
        })

    for item in crud.iter_watch_list(db, user.id, with_descriptions=True):
        video = item.video
        backup_data["videos"].append({
            "yt_video_id": video.yt_video_id,
            "channel_yt_id": video.channel.yt_channel_id,
            "title": video.title,
            "description": video.description,
            "thumbnail_url": video.thumbnail_url,
            "duration": video.duration,
            "dimension": video.dimension,
            "published_at": isoformat(video.published_at),
            "created_at": isoformat(video.created_at)
        })
        backup_data["watch_list_items"].append({
            "video_yt_id": video.yt_video_id,
            "status": item.status,
            "created_at": isoformat(item.created_at),
            "updated_at": isoformat(item.updated_at)
        })

    return backup_data


def parse_backup(content: bytes) -> dict:
    """Read a backup file, compressed or not.

    Raises BackupTooLarge, or ValueError, OSError, EOFError or RecursionError if it is invalid.
    """
    if content.startswith(b"\x1f\x8b"):
        # A tiny file can expand to gigabytes, so never unpack more than the limit
        with gzip.GzipFile(fileobj=io.BytesIO(content)) as file:
            content = file.read(MAX_BACKUP_SIZE + 1)
    if len(content) > MAX_BACKUP_SIZE:
        raise BackupTooLarge()
    return json.loads(content.decode("utf-8"))


def list_backups(user_id: int) -> List[Path]:
    """Automatic backups of a user, newest first"""
    return sorted(Path(settings.BACKUP_DIR).glob(f"auto-user{user_id}-*.json.gz"), reverse=True)


def save_backup(db: Session, user: models.User) -> Optional[Path]:
    """Write a compressed backup file and delete the oldest ones.

    Does nothing if the user has no channels, so that an empty database can never push
    out the good backups.
    """
    data = build_backup(db, user)
    if not data["channels"]:
        return None

    folder = Path(settings.BACKUP_DIR)
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    path = folder / f"auto-user{user.id}-{datetime.now():%Y-%m-%d_%H%M%S}.json.gz"
    # Write to a temporary name first, so that a crash never leaves half a backup
    temporary = path.with_suffix(".tmp")
    with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as file:
        file.write(gzip.compress(json.dumps(data).encode("utf-8"), compresslevel=6))
    temporary.replace(path)

    for old in list_backups(user.id)[settings.BACKUPS_TO_KEEP:]:
        old.unlink()
    return path
