from datetime import datetime, timedelta, timezone

import httplib2
import pytest
from googleapiclient.errors import HttpError

from app import models, services
from app.scheduler import AutoSync
from app.utils import feeds, sync_state, youtube as yt
from app.utils.quota_tracker import QuotaTracker
from app.utils.scoring import is_youtube_short

from .conftest import make_client, make_user


def http_error(status):
    return HttpError(httplib2.Response({"status": status}), b"{}")


class Request:
    def __init__(self, function):
        self.execute = function


class FakeYouTube:
    """Stands in for the Google API client and counts the requests"""

    def __init__(self, channels, page_size=50):
        self.channel_videos = channels  # channel ID -> [(video ID, age)], newest first
        self.page_size = page_size
        self.calls = []
        self.errors = {}  # resource name -> error to raise
        self.durations = {}
        self.keywords = {}  # channel ID -> keywords
        self.players = {}  # video ID -> (width, height)
        self.feeds_read = []
        self.broken_feeds = set()

    def feed(self, channel_id):
        self.feeds_read.append(channel_id)
        if channel_id in self.broken_feeds:
            raise feeds.FeedError("HTTP 500")
        now = datetime.now(timezone.utc)
        return [(v, now - age) for v, age in self.channel_videos[channel_id][:feeds.FEED_SIZE]]

    def _resource(self, name, respond):
        def list_(**kwargs):
            def execute():
                self.calls.append(name)
                if name in self.errors:
                    raise self.errors[name]
                return respond(**kwargs)
            return Request(execute)
        return lambda: type("Resource", (), {"list": staticmethod(list_)})

    def __getattr__(self, name):
        return self._resource(name, getattr(self, f"_{name}"))

    @staticmethod
    def _timestamp(age):
        return (datetime.now(timezone.utc) - age).isoformat().replace("+00:00", "Z")

    def _subscriptions(self, **kwargs):
        return {"items": [
            {"snippet": {"resourceId": {"channelId": c}, "title": c.title(), "thumbnails": {}}}
            for c in self.channel_videos
        ]}

    def _channels(self, id, **kwargs):
        return {"items": [{
            "id": c,
            "contentDetails": {"relatedPlaylists": {"uploads": c}},
            "brandingSettings": {"channel": {"keywords": self.keywords.get(c, "")}},
        } for c in id.split(",")]}

    def _playlistItems(self, playlistId, pageToken=None, **kwargs):
        start = int(pageToken or 0)
        end = start + self.page_size
        videos = self.channel_videos[playlistId]
        return {
            "items": [
                {"contentDetails": {"videoId": v, "videoPublishedAt": self._timestamp(age)}}
                for v, age in videos[start:end]
            ],
            **({"nextPageToken": str(end)} if end < len(videos) else {}),
        }

    def _player(self, video_id, max_height):
        if not max_height or video_id not in self.players:
            return {}
        width, height = self.players[video_id]
        return {"player": {"embedWidth": str(width), "embedHeight": str(height)}}

    def _videos(self, id, part, maxHeight=None):
        ages = {v: age for videos in self.channel_videos.values() for v, age in videos}
        if part == "player":
            return {"items": [{"id": v, **self._player(v, maxHeight)} for v in id.split(",") if v in ages]}
        return {"items": [{
            "id": v,
            "snippet": {"title": v, "publishedAt": self._timestamp(ages[v]), "thumbnails": {}},
            "contentDetails": {
                "duration": "P0D" if v.startswith("scheduled") else self.durations.get(v, "PT10M"),
                "dimension": "2d",
            },
            **self._player(v, maxHeight),
        } for v in id.split(",")]}


@pytest.fixture
def fake(monkeypatch):
    fake = FakeYouTube({
        "one": [("scheduled", timedelta(0)), ("new", timedelta(hours=1)), ("old", timedelta(days=60))],
        "two": [("other", timedelta(days=2))],
    })
    monkeypatch.setattr(services, "create_youtube_client", lambda *args: fake)
    monkeypatch.setattr(services, "get_channel_feed", fake.feed)
    monkeypatch.setattr(yt.time, "sleep", lambda seconds: None)
    return fake


def run_sync(client):
    """The test client runs background tasks before it returns"""
    assert client.post("/api/sync/all").json()["started"] is True
    return client.get("/api/sync/status").json()


def allow_resync(db):
    db.query(models.Channel).update({"last_synced": datetime.utcnow() - timedelta(hours=1)})
    db.commit()


def test_quota_summary_does_not_deadlock():
    import threading
    tracker = QuotaTracker()
    tracker.start_sync(1)
    thread = threading.Thread(target=tracker.log_sync_summary, daemon=True)
    thread.start()
    thread.join(5)
    assert not thread.is_alive()


def test_full_sync(db, client, fake):
    status = run_sync(client)
    assert (status["status"], status["progress"], status["error"]) == ("completed", 100, None)
    assert status["last_sync"]
    assert {v["video"]["yt_video_id"] for v in client.get("/api/videos").json()} == {"new", "other"}
    assert client.get("/api/tags").json() == []  # The sync does not create tags

    # Channels synced a moment ago are skipped
    fake.calls.clear()
    run_sync(client)
    assert fake.calls == ["subscriptions"]

    # Later syncs add only what is new and keep the status of known videos
    db.query(models.WatchListItem).update({"status": 1})
    allow_resync(db)
    fake.channel_videos["one"].insert(0, ("newer", timedelta(minutes=5)))
    run_sync(client)
    assert {v["video"]["yt_video_id"]: v["status"] for v in client.get("/api/videos").json()} == {
        "newer": 0, "new": 1, "other": 1
    }


def test_known_videos_cost_no_quota(db, client, fake):
    run_sync(client)
    assert sorted(fake.calls) == ["channels", "subscriptions", "videos"]  # Categories of new channels, details

    fake.calls.clear()
    allow_resync(db)
    fake.channel_videos["one"].pop(0)  # Scheduled videos are looked up until they are published
    run_sync(client)
    assert fake.calls == ["subscriptions"]
    assert sorted(fake.feeds_read) == ["one", "one", "two", "two"]


def test_api_is_used_when_a_feed_fails(client, fake):
    fake.broken_feeds = {"one"}
    assert run_sync(client)["status"] == "completed"
    assert fake.calls.count("playlistItems") == 1
    assert {v["video"]["yt_video_id"] for v in client.get("/api/videos").json()} == {"new", "other"}


def test_api_is_used_when_a_feed_is_too_short(client, fake):
    fake.channel_videos["busy"] = [(f"b{i}", timedelta(hours=i)) for i in range(40)]
    run_sync(client)
    assert fake.calls.count("playlistItems") == 1
    assert len(client.get("/api/videos").json()) == 42

    now = datetime.now(timezone.utc)
    assert feeds.reaches_back_to(fake.feed("busy"), now - timedelta(hours=10))
    assert not feeds.reaches_back_to(fake.feed("busy"), now - timedelta(hours=28))
    assert not feeds.reaches_back_to([], now)


def test_feeds_are_given_up_when_they_are_down(monkeypatch, client, fake):
    monkeypatch.setattr(services, "MAX_FEED_FAILURES", 1)
    monkeypatch.setattr(services, "FEED_WORKERS", 1)
    fake.broken_feeds = {"one", "two"}
    assert run_sync(client)["status"] == "completed"
    assert len(fake.feeds_read) == 1
    assert len(client.get("/api/videos").json()) == 2


def test_late_videos_are_found(db, client, fake):
    run_sync(client)
    allow_resync(db)
    fake.channel_videos["two"].append(("late", timedelta(days=5)))
    run_sync(client)
    assert "late" in {v["video"]["yt_video_id"] for v in client.get("/api/videos").json()}


FEED = b"""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
 <published>2010-01-01T00:00:00+00:00</published>
 <entry><yt:videoId>abc</yt:videoId><title>T</title><published>2026-12-26T13:36:56+00:00</published></entry>
</feed>"""


@pytest.mark.parametrize("status, content, expected", [
    (200, FEED, [("abc", datetime(2026, 12, 26, 13, 36, 56, tzinfo=timezone.utc))]),
    (404, b"", None),
    (200, b"<html></html>", None),
    (200, b"not xml", None),
    (200, FEED.replace(b"<yt:videoId>abc</yt:videoId>", b""), None),
])
def test_get_channel_feed(monkeypatch, status, content, expected):
    response = feeds.requests.Response()
    response.status_code, response._content = status, content
    monkeypatch.setattr(feeds.requests, "get", lambda *args, **kwargs: response)
    if expected is None:
        with pytest.raises(feeds.FeedError):
            feeds.get_channel_feed("c")
    else:
        assert feeds.get_channel_feed("c") == expected


def test_paging_stops_at_the_first_old_page(fake):
    fake.page_size = 2
    since = datetime.now(timezone.utc) - timedelta(days=7)

    fake.channel_videos = {"quiet": [(f"q{i}", timedelta(days=30 + i)) for i in range(20)]}
    assert yt.list_uploads(fake, "quiet", since)[0] == []
    assert fake.calls == ["playlistItems"]

    fake.calls.clear()
    fake.channel_videos = {"busy": [(f"b{i}", timedelta(days=i, hours=1)) for i in range(20)]}
    assert yt.list_uploads(fake, "busy", since)[0] == [f"b{i}" for i in range(7)]
    assert fake.calls.count("playlistItems") == 4


def test_failed_subscription_fetch_keeps_channels_active(db, client, fake):
    run_sync(client)
    fake.errors["subscriptions"] = http_error(403)
    status = run_sync(client)
    assert status["status"] == "failed" and status["error"]
    assert all(sub["is_active"] for sub in client.get("/api/subscriptions").json())


def test_failed_channel_is_retried_from_the_same_point(db, client, fake):
    fake.errors["videos"] = http_error(403)
    assert run_sync(client)["status"] == "failed"
    assert db.query(models.Channel).filter(models.Channel.last_synced.isnot(None)).count() == 0

    del fake.errors["videos"]
    assert run_sync(client)["status"] == "completed"
    assert len(client.get("/api/videos").json()) == 2


def test_unsubscribed_channel_is_deactivated_and_reactivated(client, fake):
    run_sync(client)
    videos = fake.channel_videos.pop("two")

    def active():
        return {s["channel"]["yt_channel_id"]: s["is_active"] for s in client.get("/api/subscriptions").json()}

    run_sync(client)
    assert active() == {"one": True, "two": False}
    fake.channel_videos["two"] = videos
    run_sync(client)
    assert active() == {"one": True, "two": True}


def test_second_user_gets_videos_that_are_already_stored(db, client, fake):
    run_sync(client)
    other = make_client(make_user(db, "bob"))
    run_sync(other)
    assert len(other.get("/api/videos").json()) == 2


def test_only_one_sync_at_a_time(user, client, fake):
    assert sync_state.try_start(user.id)
    assert client.post("/api/sync/all").json()["started"] is False
    assert fake.calls == []


def test_only_temporary_errors_are_retried(monkeypatch):
    monkeypatch.setattr(yt.time, "sleep", lambda seconds: None)
    attempts = []

    def fail(error):
        def execute():
            attempts.append(1)
            raise error
        return Request(execute)

    for error, expected in ((http_error(503), 3), (ConnectionResetError(), 3), (http_error(403), 1)):
        attempts.clear()
        with pytest.raises(type(error)):
            yt.execute_with_retry(fail(error))
        assert len(attempts) == expected


@pytest.mark.parametrize("duration, dimension, expected", [
    ("PT59S", "405x720", True),
    ("PT3M", "720x720", True),
    ("PT3M1S", "405x720", True),
    ("PT3M2S", "405x720", False),
    ("PT59S", "1280x720", False),
    ("PT59S", None, True),
    ("PT3M30S", None, False),
])
def test_is_youtube_short(duration, dimension, expected):
    assert is_youtube_short(duration, dimension) is expected


def shorts(client):
    return {v["video"]["yt_video_id"] for v in client.get("/api/videos?shorts_only=true").json()}


def test_new_videos_are_classified_by_shape(client, fake):
    fake.durations = {"new": "PT50S", "other": "PT50S"}
    fake.players = {"new": (405, 720), "other": (1280, 720)}
    run_sync(client)
    assert shorts(client) == {"new"}


def test_stored_videos_are_reclassified_once(db, client, fake):
    fake.durations = {"new": "PT50S", "other": "PT50S"}
    run_sync(client)
    db.query(models.Video).update({"dimension": "2d"})  # As stored by older versions
    db.commit()
    assert shorts(client) == {"new", "other"}

    fake.players = {"other": (1280, 720)}
    fake.calls.clear()
    run_sync(client)
    assert shorts(client) == {"new"}
    assert fake.calls == ["subscriptions", "videos"]

    fake.calls.clear()
    run_sync(client)
    assert fake.calls == ["subscriptions"]


def test_auto_sync(db, user, client, fake):
    auto_sync = AutoSync(timedelta(hours=4))
    auto_sync.run_due()
    assert len(client.get("/api/videos").json()) == 2
    assert client.get("/api/sync/status").json()["status"] == "completed"
    assert auto_sync.get_due_users() == []
    assert AutoSync(timedelta(hours=4)).get_due_users() == []  # Not due after a restart either

    db.query(models.Channel).update({"last_synced": datetime.utcnow() - timedelta(hours=5)})
    db.commit()
    assert AutoSync(timedelta(hours=4)).get_due_users() == [user.id]


def test_failed_auto_sync_waits_for_the_next_interval(user, client, fake):
    fake.errors["subscriptions"] = http_error(403)
    auto_sync = AutoSync(timedelta(hours=4))
    auto_sync.run_due()
    auto_sync.run_due()
    assert fake.calls == ["subscriptions"]


def test_sync_stops_when_the_server_stops(client, fake):
    services.shutting_down.set()
    try:
        assert "interrupted" in run_sync(client)["error"]
    finally:
        services.shutting_down.clear()


def test_inactive_channels_are_suggested(db, client, fake):
    fake.channel_videos["quiet"] = [("ancient", timedelta(days=200)), ("older", timedelta(days=300))]
    fake.channel_videos["empty"] = []
    run_sync(client)
    cleanup = client.get("/api/subscriptions/cleanup").json()
    assert [c["title"] for c in cleanup["inactive"]] == ["Empty", "Quiet"]
    assert cleanup["inactive"][0]["last_published_at"] is None
    assert cleanup["unchecked_channels"] == 0

    db.query(models.Channel).update({"uploads_checked_at": None})  # As after an upgrade
    db.commit()
    cleanup = client.get("/api/subscriptions/cleanup").json()
    assert (cleanup["inactive"], cleanup["unchecked_channels"]) == ([], 4)


def test_unsubscribe_from_channel(monkeypatch):
    class Subscriptions:
        items = []
        deleted = []
        error = None

        def list(self, **kwargs):
            return Request(lambda: {"items": self.items})

        def delete(self, id):
            def execute():
                if self.error:
                    raise self.error
                self.deleted.append(id)
            return Request(execute)

    resource = Subscriptions()
    client = type("Client", (), {"subscriptions": lambda self: resource})()
    assert yt.unsubscribe_from_channel(client, "c") is True  # Already unsubscribed
    resource.items = [{"id": "x"}]
    assert yt.unsubscribe_from_channel(client, "c") is True
    assert resource.deleted == ["x"]
    resource.error = http_error(403)
    assert yt.unsubscribe_from_channel(client, "c") is False


def test_new_channels_get_existing_tags_only(client, fake):
    client.post("/api/tags", json={"name": "Music"})
    fake.keywords = {"one": "Indie music", "two": "gaming"}
    run_sync(client)
    assert {s["channel"]["title"]: [t["name"] for t in s["tags"]] for s in client.get("/api/subscriptions").json()} == {
        "One": ["Music"], "Two": []
    }
    assert len(client.get("/api/tags").json()) == 1
