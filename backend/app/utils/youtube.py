import logging
import ssl
import time
from datetime import datetime, timedelta, timezone
from typing import Callable, Dict, List, Optional, Tuple

from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError

from ..config import settings
from .quota_tracker import get_quota_tracker
from .scoring import is_zero_duration

logger = logging.getLogger(__name__)

BATCH_SIZE = 50  # YouTube API maximum per request
MAX_PLAYLIST_PAGES = 100
PLAYER_MAX_SIZE = 720
RETRYABLE_STATUSES = {429, 500, 502, 503, 504}

# First match wins
CATEGORY_KEYWORDS = [
    ('music', ('music',)),
    ('gaming', ('gaming',)),
    ('education', ('education',)),
    ('news', ('news',)),
    ('sports', ('sports',)),
    ('technology', ('tech',)),
]


def create_youtube_client(
    access_token: str,
    refresh_token: Optional[str] = None,
    token_refresh_callback: Optional[Callable[[str, datetime], None]] = None
):
    """Create a YouTube API client.

    The client is not thread-safe: create one per thread.

    Args:
        access_token: Current access token
        refresh_token: Refresh token for getting new access tokens
        token_refresh_callback: Called with (token, expiry) whenever the token is refreshed
    """
    credentials = Credentials(
        token=access_token,
        refresh_token=refresh_token,
        token_uri="https://oauth2.googleapis.com/token",
        client_id=settings.GOOGLE_CLIENT_ID,
        client_secret=settings.GOOGLE_CLIENT_SECRET,
    )

    if token_refresh_callback:
        original_refresh = credentials.refresh

        def refresh_with_callback(request):
            previous_token = credentials.token
            original_refresh(request)
            if credentials.token and credentials.token != previous_token and credentials.expiry:
                token_refresh_callback(credentials.token, credentials.expiry)

        credentials.refresh = refresh_with_callback

    return build('youtube', 'v3', credentials=credentials, cache_discovery=False)


def execute_with_retry(request, max_retries: int = 3, base_delay: float = 1):
    """Execute a request, retrying connection problems and temporary server errors.

    Permanent errors (quota exceeded, not found, ...) are raised immediately.
    """
    for attempt in range(max_retries):
        try:
            return request.execute()
        except (ssl.SSLError, ConnectionError, TimeoutError, HttpError) as e:
            retryable = not isinstance(e, HttpError) or int(e.resp.status) in RETRYABLE_STATUSES
            if not retryable or attempt == max_retries - 1:
                raise
            delay = base_delay * (2 ** attempt)
            logger.warning(f"Request failed on attempt {attempt + 1}, retrying in {delay}s: {e}")
            time.sleep(delay)


def _batches(items: List[str]):
    for i in range(0, len(items), BATCH_SIZE):
        yield items[i:i + BATCH_SIZE]


def _parse_timestamp(value: Optional[str]) -> Optional[datetime]:
    return datetime.fromisoformat(value.replace('Z', '+00:00')) if value else None


def get_user_subscriptions(youtube) -> List[Dict]:
    """Fetch all of the user's subscriptions.

    Raises on any API error. A partial list must never be returned, because the sync
    marks every channel missing from it as unsubscribed.
    """
    quota_tracker = get_quota_tracker()
    subscriptions = []
    page_token = None

    while True:
        response = execute_with_retry(youtube.subscriptions().list(
            part="snippet",
            mine=True,
            maxResults=BATCH_SIZE,
            pageToken=page_token
        ))
        quota_tracker.add_quota('subscriptions_list', 1)

        for item in response.get('items', []):
            snippet = item['snippet']
            subscriptions.append({
                'yt_channel_id': snippet['resourceId']['channelId'],
                'title': snippet['title'],
                'description': snippet.get('description', ''),
                'thumbnail_url': snippet.get('thumbnails', {}).get('default', {}).get('url', ''),
            })

        page_token = response.get('nextPageToken')
        if not page_token:
            return subscriptions


def get_channel_categories(youtube, channel_ids: List[str]) -> Dict[str, str]:
    """Find the category of channels whose keywords name one (used to tag new subscriptions).

    Channels without a clear category are left out.
    """
    quota_tracker = get_quota_tracker()
    categories = {}

    for batch in _batches(channel_ids):
        try:
            response = execute_with_retry(youtube.channels().list(
                part="brandingSettings",
                id=','.join(batch)
            ))
            quota_tracker.add_quota('channels_list', 1)
        except Exception as e:
            # Categories are only a convenience; never fail a sync because of them
            logger.warning(f"Error fetching channel categories: {e}")
            continue

        for item in response.get('items', []):
            keywords = item.get('brandingSettings', {}).get('channel', {}).get('keywords', '').lower()
            for name, words in CATEGORY_KEYWORDS:
                if any(word in keywords for word in words):
                    categories[item['id']] = name
                    break

    return categories


def unsubscribe_from_channel(youtube, channel_id: str) -> bool:
    """Unsubscribe from a YouTube channel. Returns True if the user is no longer subscribed."""
    quota_tracker = get_quota_tracker()

    try:
        response = execute_with_retry(youtube.subscriptions().list(
            part="id",
            mine=True,
            forChannelId=channel_id,
            maxResults=1
        ))
        quota_tracker.add_quota('subscriptions_list', 1)

        items = response.get('items', [])
        if not items:
            logger.info(f"Already unsubscribed from channel {channel_id}")
            return True

        youtube.subscriptions().delete(id=items[0]['id']).execute()
        quota_tracker.add_quota('subscriptions_delete', 50)

        logger.info(f"Successfully unsubscribed from channel {channel_id}")
        return True

    except Exception as e:
        logger.error(f"Error unsubscribing from channel {channel_id}: {e}", exc_info=True)
        return False


def batch_get_channel_uploads_playlist_ids(youtube, channel_ids: List[str]) -> Dict[str, str]:
    """Map channel ID -> uploads playlist ID (1 quota unit per 50 channels).

    Channels that could not be resolved are left out.
    """
    quota_tracker = get_quota_tracker()
    result = {}

    for batch in _batches(channel_ids):
        try:
            response = execute_with_retry(youtube.channels().list(
                part="contentDetails",
                id=','.join(batch)
            ))
            quota_tracker.add_quota('channels_list', 1)
            for item in response.get('items', []):
                result[item['id']] = item['contentDetails']['relatedPlaylists']['uploads']
        except Exception as e:
            logger.error(f"Error fetching playlist IDs for {len(batch)} channels: {e}", exc_info=True)

    return result


def get_channel_videos(
    youtube, uploads_playlist_id: str, since: datetime
) -> Tuple[List[Dict], Optional[datetime]]:
    """Fetch the videos a channel published since a (timezone-aware) date.

    Also returns when its newest video was published, however old that is (None = no videos).

    The uploads playlist is ordered newest first, so paging stops at the first page that
    ends before `since`. For most channels that is a single request. Raises on API errors
    so that the caller does not record the channel as synced.
    """
    quota_tracker = get_quota_tracker()
    videos = []
    newest = None
    page_token = None

    for _ in range(MAX_PLAYLIST_PAGES):
        try:
            page = execute_with_retry(youtube.playlistItems().list(
                part="contentDetails,snippet",
                playlistId=uploads_playlist_id,
                maxResults=BATCH_SIZE,
                pageToken=page_token
            ))
        except HttpError as e:
            if int(e.resp.status) == 404:
                logger.info(f"Playlist {uploads_playlist_id} not found (channel has no uploads)")
                return videos, newest
            raise
        quota_tracker.add_quota('playlist_items_list', 1)

        video_ids = []
        last_published = None
        for item in page.get('items', []):
            details = item.get('contentDetails', {})
            published = _parse_timestamp(
                details.get('videoPublishedAt') or item.get('snippet', {}).get('publishedAt')
            )
            if published:
                last_published = published
                newest = max(newest or published, published)
            if details.get('videoId') and (published is None or published >= since):
                video_ids.append(details['videoId'])

        if video_ids:
            videos.extend(_get_video_details(youtube, video_ids, since))

        page_token = page.get('nextPageToken')
        if not page_token or (last_published and last_published < since):
            break

    return videos, newest


def _get_video_details(youtube, video_ids: List[str], since: datetime) -> List[Dict]:
    """Fetch details for up to 50 videos, skipping scheduled/deleted ones."""
    response = execute_with_retry(youtube.videos().list(
        part="snippet,contentDetails,player",
        id=','.join(video_ids),
        maxHeight=PLAYER_MAX_SIZE  # Required to get the player size
    ))
    get_quota_tracker().add_quota('videos_list', 1)

    videos = []
    for item in response.get('items', []):
        snippet = item['snippet']
        details = item.get('contentDetails', {})
        published_at = _parse_timestamp(snippet.get('publishedAt'))

        if is_zero_duration(details.get('duration')) or not published_at or published_at < since:
            continue

        videos.append({
            'yt_video_id': item['id'],
            'title': snippet['title'],
            'description': snippet.get('description', ''),
            'published_at': published_at,
            'thumbnail_url': snippet.get('thumbnails', {}).get('medium', {}).get('url', ''),
            'duration': details['duration'],
            'dimension': _get_dimension(item),
        })
    return videos


def _get_dimension(item: Dict) -> Optional[str]:
    """Return "WIDTHxHEIGHT" of the embedded player, which has the video's aspect ratio.

    None if YouTube does not know the aspect ratio. (contentDetails.dimension is no help:
    it only tells 2D from 3D videos.)
    """
    player = item.get('player', {})
    width, height = player.get('embedWidth'), player.get('embedHeight')
    return f"{width}x{height}" if width and height else None


def get_video_dimensions(youtube, video_ids: List[str]) -> Dict[str, Optional[str]]:
    """Map video ID -> "WIDTHxHEIGHT" (1 quota unit per 50 videos). Deleted videos are left out."""
    dimensions = {}
    for batch in _batches(video_ids):
        response = execute_with_retry(youtube.videos().list(
            part="player",
            id=','.join(batch),
            maxHeight=PLAYER_MAX_SIZE
        ))
        get_quota_tracker().add_quota('videos_list', 1)
        dimensions.update((item['id'], _get_dimension(item)) for item in response.get('items', []))
    return dimensions
