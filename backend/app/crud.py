from sqlalchemy.orm import Session, contains_eager, joinedload, load_only, selectinload
from sqlalchemy import desc, and_, case, func, insert, literal, or_, select
from collections import Counter
from itertools import islice
from typing import Dict, Iterator, List, Optional, Set
from datetime import datetime, timedelta
from . import models, schemas
from .config import settings
from .utils.scoring import get_effective_priority, get_keywords, is_youtube_short, parse_duration_seconds


# User CRUD
def get_user_by_email(db: Session, email: str) -> Optional[models.User]:
    return db.query(models.User).filter(models.User.email == email).first()


def get_user_by_google_id(db: Session, google_id: str) -> Optional[models.User]:
    return db.query(models.User).filter(models.User.google_id == google_id).first()


def get_user_by_id(db: Session, user_id: int) -> Optional[models.User]:
    return db.query(models.User).filter(models.User.id == user_id).first()


def create_user(db: Session, user: schemas.UserCreate) -> models.User:
    db_user = models.User(
        email=user.email,
        display_name=user.display_name,
        google_id=user.google_id
    )
    db.add(db_user)
    db.commit()
    db.refresh(db_user)
    return db_user


def is_login_allowed(db: Session, email: str, google_id: str) -> bool:
    """Whether a Google account may use this app.

    Without a list in the settings, the first account owns the app and new ones are refused.
    """
    if settings.allowed_emails:
        return email.lower() in settings.allowed_emails
    return get_user_by_google_id(db, google_id) is not None or db.query(models.User.id).first() is None


def is_login_revoked(db: Session, token_id: str) -> bool:
    return db.get(models.RevokedLogin, token_id) is not None


def revoke_login(db: Session, token_id: str, expires_at: datetime) -> None:
    """Remember a logged out token until it expires, and forget the expired ones"""
    db.query(models.RevokedLogin).filter(models.RevokedLogin.expires_at < datetime.utcnow()).delete()
    db.merge(models.RevokedLogin(token_id=token_id, expires_at=expires_at))
    db.commit()


# Google Token CRUD
def get_google_token(db: Session, user_id: int) -> Optional[models.GoogleToken]:
    return db.query(models.GoogleToken).filter(models.GoogleToken.user_id == user_id).first()


def upsert_google_token(
    db: Session,
    user_id: int,
    access_token: str,
    refresh_token: Optional[str],
    token_expiry: datetime,
    scopes: str
) -> models.GoogleToken:
    token = get_google_token(db, user_id)
    if token:
        token.access_token = access_token
        if refresh_token:
            token.refresh_token = refresh_token
        token.token_expiry = token_expiry
        token.scopes = scopes
        token.updated_at = datetime.utcnow()
    else:
        token = models.GoogleToken(
            user_id=user_id,
            access_token=access_token,
            refresh_token=refresh_token,
            token_expiry=token_expiry,
            scopes=scopes
        )
        db.add(token)
    db.commit()
    db.refresh(token)
    return token


# Channel CRUD
def get_channels_by_yt_ids(db: Session, yt_channel_ids: List[str]) -> Dict[str, models.Channel]:
    """Map YouTube channel ID -> channel, for the channels that exist"""
    channels = db.query(models.Channel).filter(models.Channel.yt_channel_id.in_(yt_channel_ids))
    return {channel.yt_channel_id: channel for channel in channels}


# Subscription CRUD
def get_user_subscriptions(db: Session, user_id: int) -> List[models.Subscription]:
    # Define priority order: must_watch=1, good_watch=2, normal=3, low=4
    priority_order = case(
        (models.Subscription.priority == 'must_watch', 1),
        (models.Subscription.priority == 'good_watch', 2),
        (models.Subscription.priority == 'normal', 3),
        (models.Subscription.priority == 'low', 4),
        else_=5  # For any unexpected values
    )
    
    return db.query(models.Subscription).join(
        models.Channel, models.Subscription.channel_id == models.Channel.id
    ).filter(
        models.Subscription.user_id == user_id
    ).options(
        joinedload(models.Subscription.channel),
        selectinload(models.Subscription.keywords),
        selectinload(models.Subscription.tags)
    ).order_by(
        priority_order,
        models.Channel.title.asc()  # Alphabetically by channel title
    ).all()


def get_subscription_by_id(db: Session, subscription_id: int) -> Optional[models.Subscription]:
    return db.query(models.Subscription).filter(
        models.Subscription.id == subscription_id
    ).options(
        joinedload(models.Subscription.channel),
        joinedload(models.Subscription.keywords),
        joinedload(models.Subscription.tags)
    ).first()


def create_subscriptions(
    db: Session, user_id: int, channels: List[models.Channel], categories: Dict[str, str]
) -> None:
    """Subscribe the user to channels. Does not commit.

    A channel is tagged with its category if the user has a tag of that name. Tags are never
    created here, so a tag the user deleted does not come back.
    """
    tags = {tag.name.lower(): tag for tag in get_tags_by_user(db, user_id)}
    for channel in channels:
        subscription = models.Subscription(
            user_id=user_id, channel_id=channel.id, priority="normal", include_keywords=False, is_active=True
        )
        db.add(subscription)

        tag = tags.get(categories.get(channel.yt_channel_id))
        if tag:
            subscription.tags.append(tag)
    db.flush()


def update_subscription(db: Session, subscription: models.Subscription, update_data: dict) -> models.Subscription:
    if "tag_ids" in update_data:
        tag_ids = update_data.pop("tag_ids")
        if tag_ids is not None:
            tags = db.query(models.Tag).filter(
                models.Tag.id.in_(tag_ids),
                models.Tag.user_id == subscription.user_id
            ).all()
            subscription.tags = tags
            
    for key, value in update_data.items():
        if value is not None:
            setattr(subscription, key, value)
    subscription.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(subscription)
    return subscription


def bulk_update_subscriptions(
    db: Session, user_id: int, update: schemas.SubscriptionBulkUpdate
) -> List[models.Subscription]:
    """Apply the same changes to several of the user's subscriptions"""
    subscriptions = db.query(models.Subscription).options(
        joinedload(models.Subscription.channel),
        selectinload(models.Subscription.keywords),
        selectinload(models.Subscription.tags)
    ).filter(
        models.Subscription.user_id == user_id,
        models.Subscription.id.in_(update.subscription_ids)
    ).all()
    tags = {tag.id: tag for tag in get_tags_by_user(db, user_id)}
    added = [tags[tag_id] for tag_id in dict.fromkeys(update.add_tag_ids) if tag_id in tags]
    removed = set(update.remove_tag_ids)

    for subscription in subscriptions:
        if update.priority is not None:
            subscription.priority = update.priority
        if update.mute_shorts is not None:
            subscription.mute_shorts = update.mute_shorts
        if added or removed:
            kept = [tag for tag in subscription.tags if tag.id not in removed]
            subscription.tags = kept + [tag for tag in added if tag not in kept]
    ids = [subscription.id for subscription in subscriptions]
    db.commit()
    return [sub for sub in get_user_subscriptions(db, user_id) if sub.id in set(ids)]


INACTIVE_AFTER = timedelta(days=90)
WATCH_HISTORY_NEEDED = timedelta(days=30)
UNWATCHED_MIN_VIDEOS = 10


def get_cleanup_suggestions(db: Session, user_id: int) -> dict:
    """Find channels that stopped publishing, and channels the user never watches.

    "Never watched" needs a month of history, counted from the first video marked as
    watched. Until then every channel would look unwatched.
    """
    now = datetime.utcnow()
    subscriptions = [sub for sub in get_user_subscriptions(db, user_id) if sub.is_active]

    def describe(subscription, **extra) -> dict:
        channel = subscription.channel
        return {
            "subscription_id": subscription.id,
            "title": channel.title,
            "thumbnail_url": channel.thumbnail_url,
            "yt_channel_id": channel.yt_channel_id,
            "priority": subscription.priority,
            **extra
        }

    checked = [sub for sub in subscriptions if sub.channel.uploads_checked_at]
    inactive = [
        describe(sub, last_published_at=sub.channel.last_published_at) for sub in checked
        if not sub.channel.last_published_at or sub.channel.last_published_at < now - INACTIVE_AFTER
    ]
    inactive.sort(key=lambda item: item["last_published_at"] or datetime.min)

    history_start = db.query(func.min(models.WatchListItem.updated_at)).filter(
        models.WatchListItem.user_id == user_id, models.WatchListItem.status == 1
    ).scalar()
    available_from = history_start + WATCH_HISTORY_NEEDED if history_start else None

    never_watched = []
    if available_from and available_from <= now:
        muted = {sub.channel_id for sub in subscriptions if sub.mute_shorts}
        shown, watched = Counter(), set()
        for channel_id, duration, dimension, status in db.query(
            models.Video.channel_id, models.Video.duration, models.Video.dimension, models.WatchListItem.status
        ).join(models.WatchListItem.video).filter(
            models.WatchListItem.user_id == user_id,
            models.WatchListItem.created_at >= history_start,
            _has_duration()
        ):
            if status == 1:
                watched.add(channel_id)
            if channel_id not in muted or not is_youtube_short(duration, dimension):
                shown[channel_id] += 1
        never_watched = [
            describe(sub, video_count=shown[sub.channel_id]) for sub in subscriptions
            if sub.priority in ("normal", "low")
            and sub.channel_id not in watched
            and shown[sub.channel_id] >= UNWATCHED_MIN_VIDEOS
        ]
        never_watched.sort(key=lambda item: -item["video_count"])

    return {
        "inactive": inactive,
        "never_watched": never_watched,
        "never_watched_available_from": available_from,
        "unchecked_channels": len(subscriptions) - len(checked)
    }


# Keyword CRUD
def create_keyword(db: Session, subscription_id: int, keyword: str, priority: str = "must_watch") -> models.ChannelKeyword:
    keyword = keyword.strip().lower()
    existing = db.query(models.ChannelKeyword).filter(
        models.ChannelKeyword.subscription_id == subscription_id,
        models.ChannelKeyword.keyword == keyword,
        models.ChannelKeyword.priority == priority
    ).first()
    if existing:
        return existing

    db_keyword = models.ChannelKeyword(
        subscription_id=subscription_id,
        keyword=keyword,
        priority=priority
    )
    db.add(db_keyword)
    db.commit()
    db.refresh(db_keyword)
    return db_keyword


def delete_keyword(db: Session, keyword_id: int):
    keyword = db.query(models.ChannelKeyword).filter(models.ChannelKeyword.id == keyword_id).first()
    if keyword:
        db.delete(keyword)
        db.commit()


# Tag CRUD
def get_tags_by_user(db: Session, user_id: int) -> List[models.Tag]:
    return db.query(models.Tag).filter(models.Tag.user_id == user_id).order_by(models.Tag.name.asc()).all()

def create_tag(db: Session, user_id: int, tag_data: schemas.TagCreate) -> models.Tag:
    # Check if tag exists
    existing_tag = db.query(models.Tag).filter(
        and_(models.Tag.user_id == user_id, models.Tag.name == tag_data.name)
    ).first()
    if existing_tag:
        return existing_tag
    
    db_tag = models.Tag(user_id=user_id, name=tag_data.name, color=tag_data.color)
    db.add(db_tag)
    db.commit()
    db.refresh(db_tag)
    return db_tag

def update_tag(db: Session, tag: models.Tag, tag_data: schemas.TagCreate) -> models.Tag:
    tag.name = tag_data.name
    tag.color = tag_data.color
    db.commit()
    db.refresh(tag)
    return tag

def delete_tag(db: Session, tag: models.Tag):
    db.delete(tag)
    db.commit()

# Video CRUD
def get_existing_yt_video_ids(db: Session, yt_video_ids: List[str]) -> Set[str]:
    """Return which of the given YouTube video IDs are already stored"""
    rows = db.query(models.Video.yt_video_id).filter(models.Video.yt_video_id.in_(yt_video_ids))
    return {row.yt_video_id for row in rows}


def get_videos_without_dimensions(db: Session, max_seconds: int, limit: int) -> List[models.Video]:
    """Newest videos that could be Shorts by duration, but whose width and height were never looked up.

    Older versions stored YouTube's "2d"/"3d" flag as the dimension.
    """
    duration = models.Video.duration
    videos = db.query(models.Video).options(
        load_only(models.Video.yt_video_id, models.Video.duration, models.Video.dimension)
    ).filter(
        models.Video.dimension.in_(['2d', '3d']),
        # Less than 10 minutes; the exact limit is checked below
        or_(duration.like('PT_M%'), duration.like('PT_S'), duration.like('PT__S'))
    ).order_by(desc(models.Video.published_at))
    return list(islice(
        (video for video in videos if parse_duration_seconds(video.duration) <= max_seconds), limit
    ))


# WatchList CRUD
def _has_duration():
    """SQL condition excluding scheduled/deleted videos (PT0S, P0D, P0DT0H0M0S, ...)"""
    return and_(
        models.Video.duration.isnot(None),
        ~models.Video.duration.like('P0%'),
        ~models.Video.duration.like('PT0%')
    )


def add_missing_watch_list_items(
    db: Session, user_id: int, since: datetime, channel_id: Optional[int] = None
) -> int:
    """Add recent videos of the user's active subscriptions that are not in the watch list yet"""
    query = select(literal(user_id), models.Video.id, literal(0)).join(
        models.Subscription, models.Subscription.channel_id == models.Video.channel_id
    ).outerjoin(
        models.WatchListItem,
        and_(
            models.WatchListItem.video_id == models.Video.id,
            models.WatchListItem.user_id == user_id
        )
    ).where(
        models.Subscription.user_id == user_id,
        models.Subscription.is_active.is_(True),
        models.Video.published_at >= since,
        models.WatchListItem.id.is_(None),
        _has_duration()
    )
    if channel_id is not None:
        query = query.where(models.Video.channel_id == channel_id)

    result = db.execute(insert(models.WatchListItem).from_select(['user_id', 'video_id', 'status'], query))
    db.commit()
    return result.rowcount


def iter_watch_list(
    db: Session,
    user_id: int,
    start_date: Optional[datetime] = None,
    end_date: Optional[datetime] = None,
    statuses: Optional[List[int]] = None,
    channel_ids: Optional[List[int]] = None,
    search: Optional[str] = None,
    with_descriptions: bool = False
) -> Iterator[models.WatchListItem]:
    """Iterate over the user's watch list, newest video first.

    Rows are loaded in chunks, so callers can stop early without reading the whole list.

    Args:
        statuses: 0 = not_watched, 1 = watched, 2 = not_interested, None = all
        search: Every word must be in the video title or the channel name
        with_descriptions: Load the long description texts, which most callers do not need
    """
    video_loader = contains_eager(models.WatchListItem.video)
    channel_loader = video_loader.joinedload(models.Video.channel)
    options = [video_loader, channel_loader]
    if not with_descriptions:
        options += [
            contains_eager(models.WatchListItem.video).defer(models.Video.description),
            channel_loader.defer(models.Channel.description),
        ]

    query = db.query(models.WatchListItem).join(models.WatchListItem.video).filter(
        models.WatchListItem.user_id == user_id,
        _has_duration()
    )
    if start_date is not None:
        query = query.filter(models.Video.published_at >= start_date)
    if end_date is not None:
        query = query.filter(models.Video.published_at <= end_date)
    if statuses is not None:
        query = query.filter(models.WatchListItem.status.in_(statuses))
    if channel_ids is not None:
        query = query.filter(models.Video.channel_id.in_(channel_ids))
    for word in (search or "").split():
        query = query.filter(or_(
            models.Video.title.icontains(word, autoescape=True),
            models.Video.channel.has(models.Channel.title.icontains(word, autoescape=True))
        ))

    return iter(query.options(*options).order_by(
        desc(models.Video.published_at), desc(models.WatchListItem.id)
    ).yield_per(500))


def attach_subscription_data(item: models.WatchListItem, subscription: Optional[models.Subscription]) -> None:
    """Set the channel_priority and tags fields that WatchListItemResponse needs"""
    if subscription is None:
        item.channel_priority, item.tags, item.subscription_id = 'normal', [], None
        return
    item.subscription_id = subscription.id
    item.channel_priority = get_effective_priority(
        subscription.priority,
        get_keywords(subscription, 'must_watch'),
        get_keywords(subscription, 'good_watch'),
        item.video.title
    )
    item.tags = subscription.tags


def update_watch_list_item_status(
    db: Session, item_id: int, user_id: int, status: int
) -> Optional[models.WatchListItem]:
    """Update watch list item status

    Args:
        status: 0 = not_watched, 1 = watched, 2 = not_interested
    """
    item = db.query(models.WatchListItem).filter(
        and_(
            models.WatchListItem.id == item_id,
            models.WatchListItem.user_id == user_id
        )
    ).first()
    if item:
        item.status = status
        item.updated_at = datetime.utcnow()
        db.commit()
    return item
