from itertools import islice
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..db import get_db
from .. import crud, schemas, models
from ..services import make_token_saver, recalculate_subscription_videos
from ..utils.auth import get_current_user_id
from ..utils.youtube import create_youtube_client, unsubscribe_from_channel

router = APIRouter(prefix="/api/subscriptions", tags=["subscriptions"])


@router.get("", response_model=List[schemas.SubscriptionResponse])
def get_subscriptions(
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Get all user subscriptions with channel info and keywords"""
    subscriptions = crud.get_user_subscriptions(db, user_id)
    return subscriptions


@router.get("/cleanup", response_model=schemas.CleanupResponse)
def get_cleanup_suggestions(user_id: int = Depends(get_current_user_id), db: Session = Depends(get_db)):
    """Suggest channels to unsubscribe from: inactive ones and ones the user never watches"""
    return crud.get_cleanup_suggestions(db, user_id)


@router.put("/bulk", response_model=List[schemas.SubscriptionResponse])
def bulk_update_subscriptions(
    update_data: schemas.SubscriptionBulkUpdate,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Update several subscriptions at once and return them"""
    return crud.bulk_update_subscriptions(db, user_id, update_data)


@router.get("/{subscription_id}", response_model=schemas.SubscriptionResponse)
def get_subscription(
    subscription_id: int,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Get a specific subscription"""
    subscription = crud.get_subscription_by_id(db, subscription_id)
    if not subscription or subscription.user_id != user_id:
        raise HTTPException(status_code=404, detail="Subscription not found")
    return subscription


@router.put("/{subscription_id}", response_model=schemas.SubscriptionResponse)
def update_subscription(
    subscription_id: int,
    update_data: schemas.SubscriptionUpdate,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Update subscription priority and settings"""
    subscription = crud.get_subscription_by_id(db, subscription_id)
    if not subscription or subscription.user_id != user_id:
        raise HTTPException(status_code=404, detail="Subscription not found")
    
    update_dict = update_data.model_dump(exclude_unset=True)
    subscription = crud.update_subscription(db, subscription, update_dict)
    
    recalculate_subscription_videos(db, subscription, user_id)
    
    return subscription


@router.delete("/{subscription_id}")
def delete_subscription(
    subscription_id: int,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Unsubscribe from a channel (marks as inactive and unsubscribes on YouTube)"""
    subscription = crud.get_subscription_by_id(db, subscription_id)
    if not subscription or subscription.user_id != user_id:
        raise HTTPException(status_code=404, detail="Subscription not found")
    
    # Get user's Google token to create YouTube client
    google_token = crud.get_google_token(db, user_id)
    if not google_token:
        raise HTTPException(status_code=400, detail="No Google token found. Please re-authenticate.")
    
    youtube = create_youtube_client(
        google_token.access_token,
        google_token.refresh_token,
        token_refresh_callback=make_token_saver(user_id)
    )
    
    # Unsubscribe from YouTube
    channel_id = subscription.channel.yt_channel_id
    if not unsubscribe_from_channel(youtube, channel_id):
        # Hiding it locally would not last: the next sync would add it back
        raise HTTPException(status_code=502, detail="YouTube did not accept the request. Please try again later.")
    
    # Mark subscription as inactive instead of deleting
    subscription.is_active = False
    db.commit()
    
    return {"message": "Unsubscribed successfully"}


@router.post("/keywords", response_model=schemas.KeywordResponse)
def add_keyword(
    keyword_data: schemas.KeywordCreate,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Add a keyword to a subscription"""
    # Verify subscription belongs to user
    subscription = crud.get_subscription_by_id(db, keyword_data.subscription_id)
    if not subscription or subscription.user_id != user_id:
        raise HTTPException(status_code=404, detail="Subscription not found")
    
    keyword = crud.create_keyword(db, keyword_data.subscription_id, keyword_data.keyword, keyword_data.priority)
    
    recalculate_subscription_videos(db, subscription, user_id)
    
    return keyword


@router.delete("/keywords/{keyword_id}")
def delete_keyword(
    keyword_id: int,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Delete a keyword"""
    # Get keyword to find subscription
    keyword = db.query(models.ChannelKeyword).filter(models.ChannelKeyword.id == keyword_id).first()
    if not keyword:
        raise HTTPException(status_code=404, detail="Keyword not found")
    
    # Verify subscription belongs to user
    subscription = crud.get_subscription_by_id(db, keyword.subscription_id)
    if not subscription or subscription.user_id != user_id:
        raise HTTPException(status_code=404, detail="Keyword not found")
    
    crud.delete_keyword(db, keyword_id)
    
    recalculate_subscription_videos(db, subscription, user_id)
    
    return {"message": "Keyword deleted successfully"}


@router.get("/{subscription_id}/videos", response_model=List[schemas.WatchListItemResponse])
def get_subscription_videos(
    subscription_id: int,
    limit: int = Query(3, ge=1, le=50),
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Get the most recent synchronized videos for a specific subscription"""
    subscription = crud.get_subscription_by_id(db, subscription_id)
    if not subscription or subscription.user_id != user_id:
        raise HTTPException(status_code=404, detail="Subscription not found")
    
    items = list(islice(crud.iter_watch_list(db, user_id, channel_ids=[subscription.channel_id]), limit))
    for item in items:
        crud.attach_subscription_data(item, subscription)
    return items
