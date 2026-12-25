from pydantic import BaseModel, EmailStr, Field
from typing import Literal, Optional, List
from datetime import datetime


ChannelPriority = Literal["must_watch", "good_watch", "normal", "low"]
KeywordPriority = Literal["must_watch", "good_watch"]
NO_NUL = r"^[^\x00]*$"  # PostgreSQL cannot store this character


# User Schemas
class UserBase(BaseModel):
    email: EmailStr
    display_name: Optional[str] = None


class UserCreate(UserBase):
    google_id: str


class UserResponse(UserBase):
    id: int
    google_id: str
    created_at: datetime
    
    class Config:
        from_attributes = True


# Tag Schemas
class TagBase(BaseModel):
    name: str
    color: str = "gray"


class TagCreate(TagBase):
    name: str = Field(min_length=1, max_length=100, pattern=NO_NUL)
    color: str = Field("gray", max_length=50, pattern=NO_NUL)


class TagResponse(TagBase):
    id: int
    user_id: int
    created_at: datetime
    
    class Config:
        from_attributes = True


# Channel Schemas
class ChannelBase(BaseModel):
    yt_channel_id: str
    title: Optional[str] = None
    description: Optional[str] = None
    thumbnail_url: Optional[str] = None


class ChannelResponse(ChannelBase):
    id: int
    last_synced: Optional[datetime] = None
    last_published_at: Optional[datetime] = None
    created_at: datetime
    
    class Config:
        from_attributes = True


# Subscription Schemas
class SubscriptionBase(BaseModel):
    priority: str = "normal"
    include_keywords: bool = False
    mute_shorts: bool = False
    is_active: bool = True


class SubscriptionCreate(SubscriptionBase):
    channel_id: int


class SubscriptionUpdate(BaseModel):
    priority: Optional[ChannelPriority] = None
    include_keywords: Optional[bool] = None
    mute_shorts: Optional[bool] = None
    tag_ids: Optional[List[int]] = None
    is_active: Optional[bool] = None


class SubscriptionBulkUpdate(BaseModel):
    """Changes for several subscriptions. Fields that are left out stay as they are."""
    subscription_ids: List[int] = Field(min_length=1, max_length=5000)
    priority: Optional[ChannelPriority] = None
    mute_shorts: Optional[bool] = None
    add_tag_ids: List[int] = []
    remove_tag_ids: List[int] = []


class KeywordCreate(BaseModel):
    subscription_id: int
    keyword: str = Field(min_length=1, max_length=200, pattern=r"^[^\x00]*[^\s\x00][^\x00]*$")
    priority: KeywordPriority = "must_watch"


class KeywordResponse(BaseModel):
    id: int
    keyword: str
    priority: str
    created_at: datetime
    
    class Config:
        from_attributes = True


class SubscriptionResponse(SubscriptionBase):
    id: int
    user_id: int
    channel_id: int
    channel: ChannelResponse
    tags: List[TagResponse] = []
    keywords: List[KeywordResponse] = []
    created_at: datetime
    updated_at: datetime
    
    class Config:
        from_attributes = True


class CleanupChannel(BaseModel):
    subscription_id: int
    title: Optional[str] = None
    thumbnail_url: Optional[str] = None
    yt_channel_id: str
    priority: str


class InactiveChannel(CleanupChannel):
    last_published_at: Optional[datetime] = None  # None = no public videos


class UnwatchedChannel(CleanupChannel):
    video_count: int


class CleanupResponse(BaseModel):
    inactive: List[InactiveChannel]
    never_watched: List[UnwatchedChannel]
    never_watched_available_from: Optional[datetime] = None  # None = no video marked as watched yet
    unchecked_channels: int  # Not synced since the check was added


# WatchList Schemas
# Lists contain thousands of videos, so these leave out the long description texts
class ChannelSummary(BaseModel):
    id: int
    yt_channel_id: str
    title: Optional[str] = None
    thumbnail_url: Optional[str] = None
    
    class Config:
        from_attributes = True


class VideoSummary(BaseModel):
    id: int
    yt_video_id: str
    title: Optional[str] = None
    published_at: Optional[datetime] = None
    thumbnail_url: Optional[str] = None
    duration: Optional[str] = None
    dimension: Optional[str] = None
    channel: ChannelSummary
    
    class Config:
        from_attributes = True


class WatchListItemResponse(BaseModel):
    id: int
    user_id: int
    video_id: int
    video: VideoSummary
    status: int  # 0 = not_watched, 1 = watched, 2 = not_interested
    created_at: datetime
    updated_at: datetime
    # Additional fields for client-side filtering
    subscription_id: Optional[int] = None
    channel_priority: Optional[str] = None  # Channel priority after keyword boosts
    tags: List[TagResponse] = []  # Tags from subscription
    
    class Config:
        from_attributes = True


# Auth Schemas
class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse


# Phone login schemas
class PhoneCodeResponse(BaseModel):
    code: str
    host: str
    expires_in_minutes: int


class PhoneLoginRequest(BaseModel):
    code: str = Field(max_length=200)


class PhoneLoginResponse(BaseModel):
    access_token: str
