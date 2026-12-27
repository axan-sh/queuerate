"""YouTube's public RSS feeds: a channel's newest videos, without using any API quota."""
import xml.etree.ElementTree as ET
from datetime import datetime
from typing import List, Tuple

import requests

FEED_URL = "https://www.youtube.com/feeds/videos.xml"
FEED_SIZE = 15  # A feed lists at most this many videos
TIMEOUT_SECONDS = 10

_ATOM = "{http://www.w3.org/2005/Atom}"
_YT = "{http://www.youtube.com/xml/schemas/2015}"


class FeedError(Exception):
    """The feed could not be read."""


def get_channel_feed(yt_channel_id: str) -> List[Tuple[str, datetime]]:
    """Return (video ID, timezone-aware publish date) of a channel's newest videos."""
    try:
        response = requests.get(FEED_URL, params={"channel_id": yt_channel_id}, timeout=TIMEOUT_SECONDS)
        response.raise_for_status()
        return [
            _parse_entry(entry) for entry in _parse(response.content).findall(f"{_ATOM}entry")
        ]
    except (requests.RequestException, ET.ParseError, TypeError, ValueError) as e:
        raise FeedError(f"{type(e).__name__}: {e}") from e


def _parse(content: bytes) -> ET.Element:
    root = ET.fromstring(content)
    if root.tag != f"{_ATOM}feed":
        raise ValueError("Not a feed")  # For example an error or consent page
    return root


def _parse_entry(entry: ET.Element) -> Tuple[str, datetime]:
    video_id = entry.findtext(f"{_YT}videoId")
    if not video_id:
        raise ValueError("Entry without a video ID")
    return video_id, datetime.fromisoformat(entry.findtext(f"{_ATOM}published"))


def reaches_back_to(feed: List[Tuple[str, datetime]], since: datetime) -> bool:
    """Whether the feed contains every video since a date. A busy channel can have published more.

    An empty feed is not trusted, because it would make the channel look abandoned.
    """
    if not feed:
        return False
    return len(feed) < FEED_SIZE or min(published for _, published in feed) < since
