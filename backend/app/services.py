"""
Sync service:
1. Fetch the user's subscriptions and update channels in one transaction
2. Fetch new videos per channel in parallel, starting from the channel's last sync
3. Skip channels that were synced within the last few minutes
"""
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from typing import Callable, Dict, List

from google.auth.exceptions import RefreshError

from . import crud, models
from .config import settings
from .db import SessionLocal
from .utils import sync_state
from .utils.quota_tracker import get_quota_tracker
from .utils.scoring import SHORT_MAX_SECONDS
from .utils.youtube import (
    batch_get_channel_uploads_playlist_ids,
    create_youtube_client,
    get_channel_categories,
    get_channel_videos,
    get_video_dimensions,
    get_user_subscriptions,
)

logger = logging.getLogger(__name__)

MAX_WORKERS = 3
MIN_SYNC_INTERVAL = timedelta(minutes=5)
SYNC_WINDOW = timedelta(days=7)  # How far back a sync looks at most
SYNC_OVERLAP = timedelta(days=1)  # Re-check this much before the last sync, for late-appearing videos
RECALCULATE_WINDOW = timedelta(days=30)
DIMENSION_BATCH = 2500  # Stored videos whose shape is looked up per sync (1 quota unit per 50)

shutting_down = threading.Event()


class SyncError(Exception):
    """A sync failure whose message can be shown to the user."""


def make_token_saver(user_id: int) -> Callable[[str, datetime], None]:
    """Return a thread-safe callback that stores a refreshed Google access token."""
    def save_refreshed_token(new_token: str, expiry: datetime):
        db = SessionLocal()
        try:
            token = crud.get_google_token(db, user_id)
            if token:
                crud.upsert_google_token(
                    db=db,
                    user_id=user_id,
                    access_token=new_token,
                    refresh_token=token.refresh_token,
                    token_expiry=expiry,
                    scopes=token.scopes or ' '.join(settings.GOOGLE_SCOPES)
                )
                logger.info(f"[TOKEN REFRESH] Saved new access token for user {user_id}")
        except Exception as e:
            logger.error(f"[TOKEN REFRESH ERROR] Failed to save refreshed token: {e}", exc_info=True)
        finally:
            db.close()
    return save_refreshed_token


def sync_channels_only(user_id: int):
    """Sync subscriptions and channel info, without videos."""
    _run_sync(user_id, include_videos=False)


def sync_user_data(user_id: int):
    """Sync subscriptions and new videos."""
    _run_sync(user_id, include_videos=True)


def _run_sync(user_id: int, include_videos: bool):
    """Run a sync. The caller must have claimed it with sync_state.try_start()."""
    # Objects stay usable after commit, which avoids one reload query per channel
    db = SessionLocal(expire_on_commit=False)
    quota_tracker = get_quota_tracker()
    started = time.monotonic()
    error = None

    try:
        quota_tracker.start_sync(user_id)
        logger.info(f"[SYNC START] User {user_id} - {'channels + videos' if include_videos else 'channels only'}")

        google_token = crud.get_google_token(db, user_id)
        if not google_token:
            raise SyncError("Google account is not connected. Please log in again.")

        client_args = (google_token.access_token, google_token.refresh_token, make_token_saver(user_id))
        youtube = create_youtube_client(*client_args)

        yt_subscriptions = get_user_subscriptions(youtube)
        logger.info(f"[PROGRESS: 10%] Found {len(yt_subscriptions)} subscriptions for user {user_id}")
        sync_state.set_progress(user_id, 10)

        channels = _update_subscriptions(db, user_id, yt_subscriptions, youtube)

        if include_videos:
            _sync_videos(db, user_id, channels, youtube, client_args)
            _update_missing_dimensions(db, youtube)

        quota_tracker.log_sync_summary()
        quota_tracker.log_daily_summary()
        logger.info(f"[SYNC COMPLETE] User {user_id} - completed in {time.monotonic() - started:.1f}s")

    except RefreshError as e:
        error = "Google access has expired. Please log out and log in again."
        logger.error(f"[SYNC ERROR] User {user_id}: {e}")
    except SyncError as e:
        error = str(e)
        logger.error(f"[SYNC ERROR] User {user_id}: {e}")
    except Exception as e:
        error = "Sync failed. YouTube may be unavailable or the daily quota may be used up."
        logger.error(f"[SYNC ERROR] User {user_id}: {e}", exc_info=True)
    finally:
        db.close()
        sync_state.finish(user_id, error)


def _update_subscriptions(db, user_id: int, yt_subscriptions: List[Dict], youtube) -> List[models.Channel]:
    """Mirror the YouTube subscription list into the database and return the subscribed channels."""
    yt_by_id = {sub['yt_channel_id']: sub for sub in yt_subscriptions}

    channels = crud.get_channels_by_yt_ids(db, list(yt_by_id))
    for yt_id, yt_sub in yt_by_id.items():
        channel = channels.get(yt_id)
        if not channel:
            channel = channels[yt_id] = models.Channel(yt_channel_id=yt_id)
            db.add(channel)
        channel.title = yt_sub['title']
        channel.description = yt_sub['description']
        channel.thumbnail_url = yt_sub['thumbnail_url']
    db.flush()

    existing = {
        sub.channel_id: sub
        for sub in db.query(models.Subscription).filter(models.Subscription.user_id == user_id)
    }
    new_channels = [channel for channel in channels.values() if channel.id not in existing]
    if new_channels:
        categories = get_channel_categories(youtube, [channel.yt_channel_id for channel in new_channels])
        crud.create_subscriptions(db, user_id, new_channels, categories)

    subscribed_ids = {channel.id for channel in channels.values()}
    deactivated = 0
    for channel_id, subscription in existing.items():
        if channel_id in subscribed_ids:
            subscription.is_active = True
        elif subscription.is_active and subscribed_ids:
            # An empty list is more likely an account problem than a mass unsubscribe
            subscription.is_active = False
            deactivated += 1

    db.commit()
    logger.info(f"Subscriptions updated: {len(new_channels)} new, {deactivated} no longer subscribed")
    return list(channels.values())


def _sync_videos(db, user_id: int, channels: List[models.Channel], youtube, client_args: tuple):
    """Fetch new videos for all channels that are due, in parallel."""
    now = datetime.utcnow()
    due = [ch for ch in channels if not ch.last_synced or now - ch.last_synced >= MIN_SYNC_INTERVAL]

    missing_playlist = [ch for ch in due if not ch.uploads_playlist_id]
    if missing_playlist:
        playlist_ids = batch_get_channel_uploads_playlist_ids(youtube, [ch.yt_channel_id for ch in missing_playlist])
        for channel in missing_playlist:
            channel.uploads_playlist_id = playlist_ids.get(channel.yt_channel_id)

    channel_ids = [ch.id for ch in due if ch.uploads_playlist_id]
    db.commit()  # Release the connection while the workers run

    logger.info(f"[PROGRESS: 15%] Syncing {len(channel_ids)} channels ({MAX_WORKERS} workers)")
    sync_state.set_progress(user_id, 15)

    # One client per worker thread, so connections are reused across channels
    worker = threading.local()

    def sync_one(channel_id: int):
        if not hasattr(worker, 'youtube'):
            worker.youtube = create_youtube_client(*client_args)
        return sync_channel_videos(worker.youtube, channel_id, user_id)

    failed = 0
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        futures = {executor.submit(sync_one, channel_id): channel_id for channel_id in channel_ids}
        for done, future in enumerate(as_completed(futures), 1):
            try:
                future.result()
            except Exception as e:
                failed += 1
                logger.error(f"Error syncing channel {futures[future]}: {e}", exc_info=True)
            sync_state.set_progress(user_id, 15 + done * 80 // len(futures))
            if shutting_down.is_set():
                executor.shutdown(wait=False, cancel_futures=True)
                raise SyncError("The sync was interrupted because the server stopped.")

    # Videos another user's sync already stored
    crud.add_missing_watch_list_items(db, user_id, since=datetime.utcnow() - SYNC_WINDOW)

    logger.info(f"Channels synced: {len(channel_ids) - failed}, failed: {failed}")
    if failed and failed == len(channel_ids):
        raise SyncError("No channel could be synced. The daily YouTube quota may be used up.")


def _update_missing_dimensions(db, youtube):
    """Look up the shape of videos stored before it was recorded, so Shorts are recognized.

    Works through a limited number per sync, newest first, until none are left.
    """
    videos = crud.get_videos_without_dimensions(db, SHORT_MAX_SECONDS, DIMENSION_BATCH)
    if not videos:
        return
    try:
        dimensions = get_video_dimensions(youtube, [video.yt_video_id for video in videos])
    except Exception as e:
        # Not worth failing a sync that already stored its videos; the next one tries again
        logger.warning(f"Could not look up video dimensions: {e}")
        return
    for video in videos:
        video.dimension = dimensions.get(video.yt_video_id)  # None = checked, but unknown
    db.commit()
    logger.info(f"Looked up the dimensions of {len(videos)} stored videos")


def sync_channel_videos(youtube, channel_id: int, user_id: int) -> int:
    """Store a channel's new videos and add them to the user's watch list. Returns the number added."""
    db = SessionLocal()
    try:
        channel = db.get(models.Channel, channel_id)
        started = datetime.utcnow()

        since = datetime.now(timezone.utc) - SYNC_WINDOW
        if channel.last_synced:
            since = max(since, channel.last_synced.replace(tzinfo=timezone.utc) - SYNC_OVERLAP)
        playlist_id, title = channel.uploads_playlist_id, channel.title
        db.commit()  # Do not hold a transaction open during the API calls

        videos, newest = get_channel_videos(youtube, playlist_id, since)
        fetched = {v['yt_video_id']: v for v in videos}
        known = crud.get_existing_yt_video_ids(db, list(fetched))
        new_videos = [
            models.Video(channel_id=channel_id, **data)
            for yt_id, data in fetched.items() if yt_id not in known
        ]
        db.add_all(new_videos)
        db.flush()
        db.add_all(models.WatchListItem(user_id=user_id, video_id=video.id, status=0) for video in new_videos)
        channel.last_synced = channel.uploads_checked_at = started
        channel.last_published_at = newest
        db.commit()

        if new_videos:
            logger.info(f"Channel {title}: added {len(new_videos)} videos")
        return len(new_videos)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def recalculate_subscription_videos(db, subscription: models.Subscription, user_id: int):
    """Make sure the channel's recent videos are in the user's watch list.

    Priorities are derived from the channel and its keywords when videos are read, so
    nothing else has to be updated when those settings change.
    """
    crud.add_missing_watch_list_items(
        db, user_id, since=datetime.utcnow() - RECALCULATE_WINDOW, channel_id=subscription.channel_id
    )
