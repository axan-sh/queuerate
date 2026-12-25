"""
YouTube API Quota Tracker

Tracks API quota consumption for sync operations.
Quota costs per API call:
- subscriptions().list(): 1 unit per page
- channels().list(): 1 unit per batch of 50
- playlistItems().list(): 1 unit per page
- videos().list(): 1 unit per batch of 50
"""
import threading
from datetime import datetime, date
from typing import Dict, Optional
from collections import defaultdict
import logging

logger = logging.getLogger(__name__)

# YouTube API Quota Costs
QUOTA_COSTS = {
    'subscriptions_list': 1,  # per page
    'channels_list': 1,  # per batch of 50
    'playlist_items_list': 1,  # per page
    'videos_list': 1,  # per batch of 50
}


class QuotaTracker:
    """Thread-safe quota tracker for YouTube API calls"""
    
    def __init__(self):
        self._lock = threading.Lock()
        self._current_sync_quota = 0  # Quota for current sync operation
        self._daily_quota = defaultdict(int)  # Daily quota by date (YYYY-MM-DD)
        self._api_call_counts = defaultdict(int)  # Count of API calls by type
        self._sync_start_time = None
        self._sync_user_id = None
    
    def start_sync(self, user_id: int):
        """Start tracking a new sync operation"""
        with self._lock:
            self._current_sync_quota = 0
            self._api_call_counts.clear()
            self._sync_start_time = datetime.utcnow()
            self._sync_user_id = user_id
            logger.info(f"[QUOTA] Starting quota tracking for user {user_id}")
    
    def add_quota(self, api_type: str, units: int, details: Optional[str] = None):
        """Add quota consumption for an API call
        
        Args:
            api_type: Type of API call (subscriptions_list, channels_list, etc.)
            units: Number of quota units consumed
            details: Optional details about the call (e.g., "batch of 50 channels")
        """
        with self._lock:
            self._current_sync_quota += units
            self._api_call_counts[api_type] += units
            
            # Track daily quota
            today = date.today().isoformat()
            self._daily_quota[today] += units
            
            if details:
                logger.debug(f"[QUOTA] {api_type}: +{units} units ({details})")
            else:
                logger.debug(f"[QUOTA] {api_type}: +{units} units")
    
    def get_current_sync_quota(self) -> int:
        """Get quota consumed in current sync operation"""
        with self._lock:
            return self._current_sync_quota
    
    def get_daily_quota(self, target_date: Optional[date] = None) -> int:
        """Get quota consumed for a specific date (default: today)"""
        if target_date is None:
            target_date = date.today()
        with self._lock:
            return self._daily_quota[target_date.isoformat()]
    
    def get_api_call_summary(self) -> Dict[str, int]:
        """Get summary of API calls by type for current sync"""
        with self._lock:
            return dict(self._api_call_counts)
    
    def log_sync_summary(self):
        """Log quota summary for current sync operation"""
        with self._lock:
            if self._sync_start_time is None:
                return
            
            duration = (datetime.utcnow() - self._sync_start_time).total_seconds()
            # Read directly: get_daily_quota() takes the same non-reentrant lock and would deadlock
            daily_total = self._daily_quota[date.today().isoformat()]
            
            logger.info(f"[QUOTA SUMMARY] User {self._sync_user_id} - Sync Operation:")
            logger.info(f"  Total quota consumed: {self._current_sync_quota} units")
            logger.info(f"  Duration: {duration:.1f}s")
            logger.info(f"  Daily quota (today): {daily_total} units / 10,000 limit ({daily_total/10000*100:.1f}%)")
            
            if self._api_call_counts:
                logger.info(f"  API call breakdown:")
                for api_type, units in sorted(self._api_call_counts.items()):
                    logger.info(f"    - {api_type}: {units} units")
    
    def log_daily_summary(self):
        """Log daily quota summary"""
        with self._lock:
            today = date.today().isoformat()
            daily_total = self._daily_quota[today]
            percentage = (daily_total / 10000) * 100
            
            logger.info(f"[QUOTA DAILY] Date: {today}")
            logger.info(f"  Total quota consumed: {daily_total} units")
            logger.info(f"  Remaining quota: {max(0, 10000 - daily_total)} units")
            logger.info(f"  Usage: {percentage:.1f}% of daily limit (10,000 units)")
            
            if daily_total > 9000:
                logger.error("  🚨 CRITICAL: Very close to daily quota limit!")
            elif daily_total > 8000:
                logger.warning("  ⚠️  WARNING: Approaching daily quota limit!")


# Global quota tracker instance
_quota_tracker = QuotaTracker()


def get_quota_tracker() -> QuotaTracker:
    """Get the global quota tracker instance"""
    return _quota_tracker

