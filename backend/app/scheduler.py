"""Automatic syncs and backups while the server is running."""
import logging
import threading
from datetime import datetime, timedelta
from typing import Dict, List

from sqlalchemy import func

from . import models, services
from .backup import list_backups, save_backup
from .config import settings
from .db import SessionLocal
from .utils import sync_state

logger = logging.getLogger(__name__)

CHECK_INTERVAL_SECONDS = 60


class PeriodicTask:
    """Checks once a minute, in its own thread, whether there is something to do."""
    name = ""

    def __init__(self, interval: timedelta):
        self.interval = interval
        self._stop = threading.Event()
        self._last_attempts: Dict[int, datetime] = {}

    def run_due(self):
        raise NotImplementedError

    def start(self):
        threading.Thread(target=self._run, name=self.name, daemon=True).start()
        logger.info(f"Automatic {self.name} every {self.interval}")

    def stop(self):
        self._stop.set()

    def _run(self):
        while not self._stop.is_set():
            try:
                self.run_due()
            except Exception as e:
                logger.error(f"Automatic {self.name} failed: {e}", exc_info=True)
            self._stop.wait(CHECK_INTERVAL_SECONDS)


class AutoSync(PeriodicTask):
    name = "sync"

    def get_due_users(self) -> List[int]:
        """Users whose last sync, or last automatic attempt, is at least one interval ago.

        The last sync is read from the database, so restarting the server does not start
        a new sync. Attempts are remembered as well, so a failing sync is not repeated
        every minute.
        """
        db = SessionLocal()
        try:
            rows = db.query(
                models.GoogleToken.user_id, func.max(models.Channel.last_synced)
            ).outerjoin(
                models.Subscription, models.Subscription.user_id == models.GoogleToken.user_id
            ).outerjoin(
                models.Channel, models.Channel.id == models.Subscription.channel_id
            ).group_by(models.GoogleToken.user_id).all()
        finally:
            db.close()

        due_before = datetime.utcnow() - self.interval
        return [
            user_id for user_id, last_synced in rows
            if max(last_synced or datetime.min, self._last_attempts.get(user_id, datetime.min)) <= due_before
        ]

    def run_due(self):
        for user_id in self.get_due_users():
            if self._stop.is_set():
                return
            if sync_state.try_start(user_id):
                self._last_attempts[user_id] = datetime.utcnow()
                logger.info(f"Starting automatic sync for user {user_id}")
                services.sync_user_data(user_id)


class AutoBackup(PeriodicTask):
    name = "backup"
    retry_after = timedelta(hours=1)

    def run_due(self):
        now = datetime.now()
        db = SessionLocal()
        try:
            for user in db.query(models.User).all():
                backups = list_backups(user.id)
                if backups and now.timestamp() - backups[0].stat().st_mtime < self.interval.total_seconds():
                    continue
                if now - self._last_attempts.get(user.id, datetime.min) < self.retry_after:
                    continue
                self._last_attempts[user.id] = now
                path = save_backup(db, user)
                if path:
                    logger.info(f"Saved backup {path}")
        finally:
            db.close()


def create_periodic_tasks() -> List[PeriodicTask]:
    """The tasks that are switched on in the settings"""
    tasks: List[PeriodicTask] = []
    if settings.AUTO_SYNC_INTERVAL_HOURS > 0:
        tasks.append(AutoSync(timedelta(hours=settings.AUTO_SYNC_INTERVAL_HOURS)))
    if settings.BACKUPS_TO_KEEP > 0:
        tasks.append(AutoBackup(timedelta(days=1)))
    return tasks
