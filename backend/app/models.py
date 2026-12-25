from sqlalchemy import (
    Column, BigInteger, String, Text, Boolean, 
    TIMESTAMP, ForeignKey, Integer, Index, false
)
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from .db import Base
from .utils.crypto import EncryptedText


class User(Base):
    __tablename__ = "users"
    
    id = Column(BigInteger, primary_key=True, autoincrement=True)
    email = Column(Text, unique=True, nullable=False, index=True)
    display_name = Column(Text)
    google_id = Column(Text, unique=True, index=True)
    created_at = Column(TIMESTAMP, server_default=func.now())
    
    # Relationships
    google_token = relationship("GoogleToken", back_populates="user", uselist=False, cascade="all, delete-orphan")
    subscriptions = relationship("Subscription", back_populates="user", cascade="all, delete-orphan")
    watch_list_items = relationship("WatchListItem", back_populates="user", cascade="all, delete-orphan")


class GoogleToken(Base):
    __tablename__ = "google_tokens"
    
    id = Column(BigInteger, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    access_token = Column(EncryptedText, nullable=False)
    refresh_token = Column(EncryptedText)
    token_expiry = Column(TIMESTAMP)
    scopes = Column(Text)
    updated_at = Column(TIMESTAMP, server_default=func.now(), onupdate=func.now())
    
    # Relationships
    user = relationship("User", back_populates="google_token")


class RevokedLogin(Base):
    """Logins that were ended before they expired"""
    __tablename__ = "revoked_logins"
    
    token_id = Column(String(64), primary_key=True)
    expires_at = Column(TIMESTAMP, nullable=False)


class Channel(Base):
    __tablename__ = "channels"
    
    id = Column(BigInteger, primary_key=True, autoincrement=True)
    yt_channel_id = Column(Text, unique=True, nullable=False, index=True)
    title = Column(Text)
    description = Column(Text)
    thumbnail_url = Column(Text)

    uploads_playlist_id = Column(Text)  # Cached uploads playlist ID to reduce API calls
    last_synced = Column(TIMESTAMP)
    last_published_at = Column(TIMESTAMP)  # Newest video, also if it is too old to be stored
    uploads_checked_at = Column(TIMESTAMP)  # When last_published_at was determined
    created_at = Column(TIMESTAMP, server_default=func.now())
    
    # Relationships
    subscriptions = relationship("Subscription", back_populates="channel", cascade="all, delete-orphan")
    videos = relationship("Video", back_populates="channel", cascade="all, delete-orphan")


class SubscriptionTag(Base):
    __tablename__ = "subscription_tags"
    
    subscription_id = Column(BigInteger, ForeignKey("subscriptions.id", ondelete="CASCADE"), primary_key=True)
    tag_id = Column(BigInteger, ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True)

class Subscription(Base):
    __tablename__ = "subscriptions"
    
    id = Column(BigInteger, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    channel_id = Column(BigInteger, ForeignKey("channels.id", ondelete="CASCADE"), nullable=False)
    priority = Column(String(50), default="normal")  # must_watch, good_watch, normal, low
    include_keywords = Column(Boolean, default=False)
    mute_shorts = Column(Boolean, nullable=False, default=False, server_default=false())  # Hide this channel's Shorts

    is_active = Column(Boolean, default=True)
    created_at = Column(TIMESTAMP, server_default=func.now())
    updated_at = Column(TIMESTAMP, server_default=func.now(), onupdate=func.now())
    
    # Relationships
    user = relationship("User", back_populates="subscriptions")
    channel = relationship("Channel", back_populates="subscriptions")
    keywords = relationship("ChannelKeyword", back_populates="subscription", cascade="all, delete-orphan")
    tags = relationship("Tag", secondary="subscription_tags", back_populates="subscriptions")
    
    # Indexes
    __table_args__ = (
        Index('idx_user_channel', 'user_id', 'channel_id', unique=True),
    )


class ChannelKeyword(Base):
    __tablename__ = "channel_keywords"
    
    id = Column(BigInteger, primary_key=True, autoincrement=True)
    subscription_id = Column(BigInteger, ForeignKey("subscriptions.id", ondelete="CASCADE"), nullable=False)
    keyword = Column(Text, nullable=False)
    priority = Column(String(50), nullable=False, default="must_watch")  # must_watch or good_watch
    created_at = Column(TIMESTAMP, server_default=func.now())
    
    # Relationships
    subscription = relationship("Subscription", back_populates="keywords")
    
    # Indexes
    __table_args__ = (
        Index('idx_subscription_keyword', 'subscription_id', 'keyword'),
        Index('idx_subscription_priority', 'subscription_id', 'priority'),
    )


class Video(Base):
    __tablename__ = "videos"
    
    id = Column(BigInteger, primary_key=True, autoincrement=True)
    yt_video_id = Column(Text, unique=True, nullable=False, index=True)
    channel_id = Column(BigInteger, ForeignKey("channels.id", ondelete="CASCADE"), nullable=False)
    title = Column(Text)
    description = Column(Text)
    published_at = Column(TIMESTAMP, index=True)
    thumbnail_url = Column(Text)
    duration = Column(Text)
    dimension = Column(Text)  # Video resolution in format "WIDTHxHEIGHT" (e.g., "1280x720"), empty if unknown
    created_at = Column(TIMESTAMP, server_default=func.now())
    
    # Relationships
    channel = relationship("Channel", back_populates="videos")
    watch_list_items = relationship("WatchListItem", back_populates="video", cascade="all, delete-orphan")
    
    # Indexes
    __table_args__ = (
        Index('idx_video_channel_published', 'channel_id', 'published_at'),
    )


class WatchListItem(Base):
    __tablename__ = "watch_list_items"
    
    # Status values: 0 = not_watched, 1 = watched, 2 = not_interested
    id = Column(BigInteger, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    video_id = Column(BigInteger, ForeignKey("videos.id", ondelete="CASCADE"), nullable=False)
    status = Column(Integer, default=0)  # 0 = not_watched, 1 = watched, 2 = not_interested
    created_at = Column(TIMESTAMP, server_default=func.now())
    updated_at = Column(TIMESTAMP, server_default=func.now(), onupdate=func.now())
    
    # Relationships
    user = relationship("User", back_populates="watch_list_items")
    video = relationship("Video", back_populates="watch_list_items")
    
    # Indexes
    __table_args__ = (
        Index('idx_user_video', 'user_id', 'video_id', unique=True),
        Index('idx_user_status', 'user_id', 'status'),
    )


class Tag(Base):
    __tablename__ = "tags"
    
    id = Column(BigInteger, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    name = Column(Text, nullable=False)
    color = Column(String(50), default="gray")
    created_at = Column(TIMESTAMP, server_default=func.now())
    
    # Relationships
    subscriptions = relationship("Subscription", secondary="subscription_tags", back_populates="tags")
    
    # Indexes
    __table_args__ = (
        Index('idx_user_tag_name', 'user_id', 'name', unique=True),
    )


