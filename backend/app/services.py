"""
Sync service:
1. Fetch the user's subscriptions and update channels in one transaction
2. Find new videos in the channels' public RSS feeds, which cost no API quota. The API is only
   asked about channels whose feed fails or is too short
3. Fetch the details of all new videos together, 50 per quota unit
4. Skip channels that were synced within the last few minutes
"""
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from typing import Callable, Dict, List, NamedTuple, Optional, Tuple

from google.auth.exceptions import RefreshError

from . import crud, models
from .config import settings
from .db import SessionLocal
from .utils import sync_state
from .utils.feeds import FeedError, get_channel_feed, reaches_back_to
from .utils.quota_tracker import get_quota_tracker
from .utils.scoring import SHORT_MAX_SECONDS
from .utils.youtube import (
    batch_get_channel_uploads_playlist_ids,
    batches,
    create_youtube_client,
    get_channel_categories,
    get_user_subscriptions,
    get_video_details,
    get_video_dimensions,
    list_uploads,
)

logger = logging.getLogger(__name__)

MAX_WORKERS = 3
FEED_WORKERS = 8
MAX_FEED_FAILURES = 20  # Then the feeds are considered down, and the rest of the sync uses the API
MIN_SYNC_INTERVAL = timedelta(minutes=5)
SYNC_WINDOW = timedelta(days=7)  # How far back a sync looks at most
SYNC_OVERLAP = timedelta(days=1)  # Re-check this much before the last sync, for late-appearing videos
RECALCULATE_WINDOW = timedelta(days=30)
DIMENSION_BATCH = 2500  # Stored videos whose shape is looked up per sync (1 quota unit per 50)

shutting_down = threading.Event()


class Uploads(NamedTuple):
    """What a channel published recently"""
    video_ids: List[str]
    newest: Optional[datetime]  # When its newest video was published (None = no videos)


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
    """Find and store the new videos of all channels that are due."""
    started = datetime.utcnow()
    due = [ch for ch in channels if not ch.last_synced or started - ch.last_synced >= MIN_SYNC_INTERVAL]
    db.commit()  # Release the connection while the workers run

    logger.info(f"[PROGRESS: 15%] Syncing {len(due)} channels")
    sync_state.set_progress(user_id, 15)

    uploads = _read_feeds(user_id, due)
    from_feeds = len(uploads)
    uploads.update(_list_uploads_with_api(
        db, user_id, [ch for ch in due if ch.id not in uploads], youtube, client_args
    ))
    logger.info(f"Channels read from feeds: {from_feeds}, from the API: {len(uploads) - from_feeds}")
    sync_state.set_progress(user_id, 80)

    added, synced = _store_new_videos(db, user_id, [ch for ch in due if ch.id in uploads], uploads, youtube, started)

    # Videos another user's sync already stored
    crud.add_missing_watch_list_items(db, user_id, since=datetime.utcnow() - SYNC_WINDOW)

    logger.info(f"Channels synced: {synced}, failed: {len(due) - synced}, videos added: {added}")
    if due and not synced:
        raise SyncError("No channel could be synced. The daily YouTube quota may be used up.")


def _sync_since(channel: models.Channel) -> datetime:
    """The date from which a sync must know every video of a channel"""
    since = datetime.now(timezone.utc) - SYNC_WINDOW
    if channel.last_synced:
        since = max(since, channel.last_synced.replace(tzinfo=timezone.utc) - SYNC_OVERLAP)
    return since


def _run_parallel(function, channels: List[models.Channel], workers: int, on_done: Callable[[int], None]) -> Dict:
    """Map channel ID -> function(channel). Channels for which it returns None are left out."""
    results = {}
    with ThreadPoolExecutor(max_workers=workers) as executor:
        futures = {executor.submit(function, channel): channel.id for channel in channels}
        for done, future in enumerate(as_completed(futures), 1):
            result = future.result()
            if result is not None:
                results[futures[future]] = result
            on_done(done)
            if shutting_down.is_set():
                executor.shutdown(wait=False, cancel_futures=True)
                raise SyncError("The sync was interrupted because the server stopped.")
    return results


def _read_feeds(user_id: int, channels: List[models.Channel]) -> Dict[int, Uploads]:
    """Read the channels' RSS feeds. Channels whose feed fails or is too short are left out."""
    window_start = datetime.now(timezone.utc) - SYNC_WINDOW
    failures = []

    def read(channel) -> Optional[Uploads]:
        if len(failures) >= MAX_FEED_FAILURES:
            return None
        try:
            feed = get_channel_feed(channel.yt_channel_id)
        except FeedError as e:
            failures.append(channel.id)
            logger.warning(f"Could not read the feed of {channel.title}: {e}")
            return None
        if not reaches_back_to(feed, _sync_since(channel)):
            return None
        # Known videos are skipped for free, so look at the whole window: some videos,
        # such as streams, appear later than their publish date
        return Uploads(
            [video_id for video_id, published in feed if published >= window_start],
            max((published for _, published in feed), default=None)
        )

    result = _run_parallel(
        read, channels, FEED_WORKERS, lambda done: sync_state.set_progress(user_id, 15 + done * 45 // len(channels))
    )
    if len(failures) >= MAX_FEED_FAILURES:
        logger.warning("Too many feeds failed; using the API for the remaining channels")
    return result


def _list_uploads_with_api(
    db, user_id: int, channels: List[models.Channel], youtube, client_args: tuple
) -> Dict[int, Uploads]:
    """List recent uploads with the API (1 quota unit per channel). Failed channels are left out."""
    missing_playlist = [ch for ch in channels if not ch.uploads_playlist_id]
    if missing_playlist:
        playlist_ids = batch_get_channel_uploads_playlist_ids(youtube, [ch.yt_channel_id for ch in missing_playlist])
        for channel in missing_playlist:
            channel.uploads_playlist_id = playlist_ids.get(channel.yt_channel_id)
        db.commit()

    # One client per worker thread, so connections are reused across channels
    worker = threading.local()

    def list_one(channel) -> Optional[Uploads]:
        try:
            if not hasattr(worker, 'youtube'):
                worker.youtube = create_youtube_client(*client_args)
            return Uploads(*list_uploads(worker.youtube, channel.uploads_playlist_id, _sync_since(channel)))
        except Exception as e:
            logger.error(f"Error listing the videos of {channel.title}: {e}", exc_info=True)
            return None

    channels = [ch for ch in channels if ch.uploads_playlist_id]
    return _run_parallel(
        list_one, channels, MAX_WORKERS,
        lambda done: sync_state.set_progress(user_id, 60 + done * 20 // len(channels))
    )


def _store_new_videos(
    db, user_id: int, channels: List[models.Channel], uploads: Dict[int, Uploads], youtube, started: datetime
) -> Tuple[int, int]:
    """Store the videos that are not known yet and add them to the user's watch list.

    Returns the number of videos added and of channels synced. A channel only counts as synced
    if the details of all its new videos were fetched; otherwise the next sync tries again.
    """
    window_start = datetime.now(timezone.utc) - SYNC_WINDOW
    channel_of = {video_id: channel.id for channel in channels for video_id in uploads[channel.id].video_ids}
    known = crud.get_existing_yt_video_ids(db, list(channel_of))
    db.commit()  # Do not hold a transaction open during the API calls

    failed_channels = set()
    details = []
    for batch in batches([video_id for video_id in channel_of if video_id not in known]):
        try:
            details.extend(get_video_details(youtube, batch, window_start))
        except Exception as e:
            logger.error(f"Error fetching the details of {len(batch)} videos: {e}", exc_info=True)
            failed_channels.update(channel_of[video_id] for video_id in batch)

    # Another user's sync may have stored some of them in the meantime
    known = crud.get_existing_yt_video_ids(db, [data['yt_video_id'] for data in details])
    new_videos = [
        models.Video(channel_id=channel_of[data['yt_video_id']], **data)
        for data in details if data['yt_video_id'] not in known
    ]
    db.add_all(new_videos)
    db.flush()
    db.add_all(models.WatchListItem(user_id=user_id, video_id=video.id, status=0) for video in new_videos)

    synced = [channel for channel in channels if channel.id not in failed_channels]
    for channel in synced:
        channel.last_synced = channel.uploads_checked_at = started
        channel.last_published_at = uploads[channel.id].newest
    db.commit()
    return len(new_videos), len(synced)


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


def recalculate_subscription_videos(db, subscription: models.Subscription, user_id: int):
    """Make sure the channel's recent videos are in the user's watch list.

    Priorities are derived from the channel and its keywords when videos are read, so
    nothing else has to be updated when those settings change.
    """
    crud.add_missing_watch_list_items(
        db, user_id, since=datetime.utcnow() - RECALCULATE_WINDOW, channel_id=subscription.channel_id
    )
