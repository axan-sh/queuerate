import re
from typing import List, Optional

# YouTube's limit is 3 minutes. Reported durations can be off by a second.
SHORT_MAX_SECONDS = 181

_DURATION_RE = re.compile(
    r'^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$'
)


def parse_duration_seconds(duration: Optional[str]) -> int:
    """Convert an ISO 8601 duration (e.g. PT1H30M15S) to seconds. Unknown formats count as 0."""
    match = _DURATION_RE.match(duration.strip()) if duration else None
    if not match:
        return 0
    days, hours, minutes, seconds = (int(part or 0) for part in match.groups())
    return days * 86400 + hours * 3600 + minutes * 60 + seconds


def is_zero_duration(duration: Optional[str]) -> bool:
    """True for scheduled/deleted videos, which YouTube reports as PT0S, P0D, etc."""
    return parse_duration_seconds(duration) == 0


def is_youtube_short(duration: Optional[str], dimension: Optional[str] = None) -> bool:
    """
    A Short is a square or vertical video of up to 3 minutes, as defined by YouTube.
    Without usable "WIDTHxHEIGHT" dimensions only the duration is checked.
    """
    seconds = parse_duration_seconds(duration)
    if seconds == 0 or seconds > SHORT_MAX_SECONDS:
        return False

    if dimension:
        try:
            width, height = map(int, dimension.split('x'))
            return height >= width
        except ValueError:
            pass
    return True


def get_effective_priority(
    channel_priority: Optional[str],
    must_watch_keywords: List[str],
    good_watch_keywords: List[str],
    video_title: Optional[str],
) -> str:
    """Channel priority, boosted when the title contains a must-watch or good-watch keyword."""
    priority = (channel_priority or 'normal').lower()
    title = (video_title or '').lower()

    if priority == 'must_watch' or any(kw in title for kw in must_watch_keywords):
        return 'must_watch'
    if priority == 'good_watch' or any(kw in title for kw in good_watch_keywords):
        return 'good_watch'
    return priority


def get_keywords(subscription, priority: str) -> List[str]:
    """Normalized keywords of one priority; empty when keywords are disabled for the channel."""
    if not subscription.include_keywords:
        return []
    return [
        kw.keyword.lower().strip()
        for kw in subscription.keywords
        if kw.priority == priority and kw.keyword.strip()
    ]
