from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload
from typing import List

from ..db import get_db
from .. import crud, schemas, models
from ..utils.auth import get_current_user_id

router = APIRouter(prefix="/api/tags", tags=["tags"])

@router.get("", response_model=List[schemas.TagResponse])
def get_tags(
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Get all tags for the current user"""
    return crud.get_tags_by_user(db, user_id)

@router.post("", response_model=schemas.TagResponse)
def create_tag(
    tag: schemas.TagCreate,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Create a new tag"""
    return crud.create_tag(db, user_id, tag)

@router.put("/{tag_id}", response_model=schemas.TagResponse)
def update_tag(
    tag_id: int,
    tag_update: schemas.TagCreate,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Update a tag"""
    # Verify ownership
    tag = db.query(models.Tag).filter(
        models.Tag.id == tag_id,
        models.Tag.user_id == user_id
    ).first()
    
    if not tag:
        raise HTTPException(status_code=404, detail="Tag not found")
        
    try:
        return crud.update_tag(db, tag, tag_update)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="A tag with this name already exists")

@router.delete("/{tag_id}")
def delete_tag(
    tag_id: int,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Delete a tag"""
    # Verify ownership
    tag = db.query(models.Tag).filter(
        models.Tag.id == tag_id,
        models.Tag.user_id == user_id
    ).first()
    
    if not tag:
        raise HTTPException(status_code=404, detail="Tag not found")
        
    crud.delete_tag(db, tag)
    return {"message": "Tag deleted successfully"}


@router.get("/{tag_id}/channels")
def get_tag_channels(
    tag_id: int,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Get all channels (subscriptions) attached to a tag"""
    # Verify tag ownership
    tag = db.query(models.Tag).filter(
        models.Tag.id == tag_id,
        models.Tag.user_id == user_id
    ).first()
    if not tag:
        raise HTTPException(status_code=404, detail="Tag not found")
    
    # Get subscriptions linked to this tag via subscription_tags
    subs = db.query(models.Subscription).join(
        models.SubscriptionTag,
        models.SubscriptionTag.subscription_id == models.Subscription.id
    ).filter(
        models.SubscriptionTag.tag_id == tag_id,
        models.Subscription.user_id == user_id
    ).options(
        joinedload(models.Subscription.channel)
    ).all()
    
    return [
        {
            "subscription_id": sub.id,
            "channel_title": sub.channel.title,
            "channel_thumbnail": sub.channel.thumbnail_url,
            "yt_channel_id": sub.channel.yt_channel_id,
            "priority": sub.priority,
        }
        for sub in subs
    ]


@router.delete("/{tag_id}/channels/{subscription_id}")
def remove_tag_from_channel(
    tag_id: int,
    subscription_id: int,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Remove a tag from a channel subscription"""
    # Verify tag ownership
    tag = db.query(models.Tag).filter(
        models.Tag.id == tag_id,
        models.Tag.user_id == user_id
    ).first()
    if not tag:
        raise HTTPException(status_code=404, detail="Tag not found")
    
    # Verify subscription ownership
    sub = db.query(models.Subscription).filter(
        models.Subscription.id == subscription_id,
        models.Subscription.user_id == user_id
    ).first()
    if not sub:
        raise HTTPException(status_code=404, detail="Subscription not found")
    
    # Delete the association
    deleted = db.query(models.SubscriptionTag).filter(
        models.SubscriptionTag.tag_id == tag_id,
        models.SubscriptionTag.subscription_id == subscription_id
    ).delete()
    
    if not deleted:
        raise HTTPException(status_code=404, detail="Tag is not assigned to this channel")
    
    db.commit()
    return {"message": "Tag removed from channel successfully"}

