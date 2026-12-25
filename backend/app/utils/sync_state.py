"""In-memory status of each user's sync, so the UI can show progress and syncs never overlap."""
import threading
from datetime import datetime, timezone
from typing import Dict, Optional

_lock = threading.Lock()
_states: Dict[int, dict] = {}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def try_start(user_id: int) -> bool:
    """Claim the sync slot for a user. Returns False if a sync is already running."""
    with _lock:
        if _states.get(user_id, {}).get("status") == "running":
            return False
        _states[user_id] = {
            "status": "running",
            "progress": 0,
            "started_at": _now(),
            "finished_at": None,
            "error": None,
        }
        return True


def set_progress(user_id: int, progress: int) -> None:
    with _lock:
        if user_id in _states:
            _states[user_id]["progress"] = progress


def finish(user_id: int, error: Optional[str] = None) -> None:
    with _lock:
        state = _states.setdefault(user_id, {"started_at": None})
        state.update(
            status="failed" if error else "completed",
            progress=state.get("progress", 0) if error else 100,
            finished_at=_now(),
            error=error,
        )


def get(user_id: int) -> dict:
    with _lock:
        return dict(_states.get(user_id) or {
            "status": "idle", "progress": 0, "started_at": None, "finished_at": None, "error": None,
        })
