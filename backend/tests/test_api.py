import json
import os
import shutil
from datetime import datetime, timedelta

import pytest
from sqlalchemy import event, inspect, text

from app import backup, models
from app.db import engine, init_db
from app.scheduler import AutoBackup

from .conftest import make_client, make_user


def add_channel(db, user, name, priority="normal", **kwargs):
    channel = models.Channel(yt_channel_id=name, title=name, description="long text")
    db.add(channel)
    db.flush()
    sub = models.Subscription(user_id=user.id, channel_id=channel.id, priority=priority, **kwargs)
    db.add(sub)
    db.commit()
    return sub


def add_video(db, user, sub, yt_id, title="Video", duration="PT10M", age=timedelta(), status=0, dimension=None):
    video = models.Video(
        yt_video_id=yt_id, channel_id=sub.channel_id, title=title, description="long text",
        duration=duration, dimension=dimension, published_at=datetime.utcnow() - age
    )
    db.add(video)
    db.flush()
    item = models.WatchListItem(user_id=user.id, video_id=video.id, status=status)
    db.add(item)
    db.commit()
    return item


def ids(response):
    assert response.status_code == 200, response.text
    return [item["video"]["yt_video_id"] for item in response.json()]


def test_requires_login(client):
    assert client.get("/api/videos", headers={"Authorization": "Bearer nope"}).status_code == 401


def test_videos_filters(db, user, client):
    must = add_channel(db, user, "must", "must_watch")
    low = add_channel(db, user, "low", "low")
    add_video(db, user, must, "new")
    add_video(db, user, must, "seen", age=timedelta(minutes=1), status=1)
    add_video(db, user, low, "low", age=timedelta(minutes=2))
    add_video(db, user, low, "old", age=timedelta(days=30))
    add_video(db, user, low, "short", duration="PT45S", age=timedelta(minutes=3))
    add_video(db, user, low, "wide", duration="PT45S", dimension="1280x720", age=timedelta(minutes=4))
    add_video(db, user, low, "scheduled", duration="P0D")

    def get(**params):
        return ids(client.get("/api/videos", params=params))

    assert get() == ["new", "seen", "low", "wide", "old"]
    assert get(limit=2) == ["new", "seen"]
    assert get(date="last_7_days") == ["new", "seen", "low", "wide"]
    assert get(shorts_only=True) == get(filter="shorts") == ["short"]
    assert get(watched="watched") == ["seen"]
    assert get(watched="not_watched,watched", filter="must_watch") == ["new", "seen"]
    assert get(filter="normal", date="last_7_days") == ["low", "wide"]
    assert client.get("/api/videos", params={"date": "tomorrow"}).status_code == 400


@pytest.mark.parametrize("offset", [330, -480, 0])
def test_date_filter_uses_the_users_timezone(db, user, client, offset):
    sub = add_channel(db, user, "c")
    local_now = datetime.utcnow() + timedelta(minutes=offset)
    since_midnight = local_now - local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    add_video(db, user, sub, "today", age=since_midnight - timedelta(seconds=1))
    add_video(db, user, sub, "yesterday", age=since_midnight + timedelta(seconds=1))

    assert ids(client.get("/api/videos", params={"date": "today", "timezone_offset": offset})) == ["today"]
    assert ids(client.get("/api/videos", params={"date": "yesterday", "timezone_offset": offset})) == ["yesterday"]
    assert ids(client.get("/api/videos", params={
        "date": local_now.strftime("%Y-%m-%d"), "timezone_offset": offset
    })) == ["today"]


def test_keywords_boost_priority(db, user, client):
    sub = add_channel(db, user, "c", include_keywords=True)
    for keyword, priority in ((" Launch ", "must_watch"), ("review", "good_watch")):
        response = client.post("/api/subscriptions/keywords", json={
            "subscription_id": sub.id, "keyword": keyword, "priority": priority
        })
        assert response.status_code == 200
    add_video(db, user, sub, "both", title="LAUNCH review")
    add_video(db, user, sub, "good", title="A review", age=timedelta(minutes=1))
    add_video(db, user, sub, "none", title="Other", age=timedelta(minutes=2))

    assert ids(client.get("/api/videos?filter=must_watch")) == ["both"]
    assert ids(client.get("/api/videos?filter=good_watch")) == ["good"]
    assert ids(client.get("/api/videos?filter=normal")) == ["none"]

    client.put(f"/api/subscriptions/{sub.id}", json={"include_keywords": False})
    assert ids(client.get("/api/videos?filter=must_watch")) == []


def test_video_list_is_lean(db, user, client):
    """No long descriptions, and the number of queries does not grow with the number of videos"""
    sub = add_channel(db, user, "c")
    statements = []
    listener = lambda conn, cursor, statement, *args: statements.append(statement)

    def count_queries():
        statements.clear()
        event.listen(engine, "before_cursor_execute", listener)
        response = client.get("/api/videos")
        event.remove(engine, "before_cursor_execute", listener)
        return len(statements), response

    add_video(db, user, sub, "v0")
    before, _ = count_queries()
    for i in range(1, 20):
        add_video(db, user, sub, f"v{i}", age=timedelta(minutes=i))
    after, response = count_queries()

    assert len(response.json()) == 20
    assert after == before
    assert "long text" not in response.text


def test_update_status(db, user, client):
    item = add_video(db, user, add_channel(db, user, "c"), "v")
    assert client.post(f"/api/videos/{item.id}/status?status=1").status_code == 200
    db.refresh(item)
    assert item.status == 1
    assert client.post(f"/api/videos/{item.id}/status?status=9").status_code == 422
    assert client.post("/api/videos/999/status?status=1").status_code == 404
    assert make_client(make_user(db, "bob")).post(f"/api/videos/{item.id}/status?status=0").status_code == 404


def test_channel_videos(db, user, client):
    sub = add_channel(db, user, "c", "good_watch")
    for i in range(5):
        add_video(db, user, sub, f"v{i}", age=timedelta(days=i))
    response = client.get(f"/api/subscriptions/{sub.id}/videos")
    assert ids(response) == ["v0", "v1", "v2"]
    assert response.json()[0]["channel_priority"] == "good_watch"
    assert make_client(make_user(db, "bob")).get(f"/api/subscriptions/{sub.id}/videos").status_code == 404


def test_unsubscribe(db, user, client, monkeypatch):
    monkeypatch.setattr("app.api.subscriptions.unsubscribe_from_channel", lambda *args: True)
    sub = add_channel(db, user, "c")
    client.post("/api/subscriptions/keywords", json={"subscription_id": sub.id, "keyword": "x"})
    assert client.delete(f"/api/subscriptions/{sub.id}").status_code == 200
    db.refresh(sub)
    assert sub.is_active is False


def test_failed_unsubscribe_keeps_the_channel(db, user, client, monkeypatch):
    monkeypatch.setattr("app.api.subscriptions.unsubscribe_from_channel", lambda *args: False)
    sub = add_channel(db, user, "c")
    assert client.delete(f"/api/subscriptions/{sub.id}").status_code == 502
    db.refresh(sub)
    assert sub.is_active is True


def test_tags(db, user, client):
    sub = add_channel(db, user, "c")
    add_video(db, user, sub, "v")
    news = client.post("/api/tags", json={"name": "News"}).json()
    tech = client.post("/api/tags", json={"name": "Tech"}).json()
    foreign = make_client(make_user(db, "bob")).post("/api/tags", json={"name": "Bob"}).json()

    updated = client.put(f"/api/subscriptions/{sub.id}", json={"tag_ids": [news["id"], foreign["id"]]}).json()
    assert [tag["name"] for tag in updated["tags"]] == ["News"]
    assert ids(client.get("/api/videos", params={"tags": news["id"]})) == ["v"]
    assert ids(client.get("/api/videos", params={"tags": tech["id"]})) == []
    assert client.put(f"/api/tags/{tech['id']}", json={"name": "News"}).status_code == 409


def test_stats(db, user, client):
    must = add_channel(db, user, "must", "must_watch")
    add_video(db, user, must, "a", duration="PT1H", status=1)
    add_video(db, user, must, "b", duration="PT1H", age=timedelta(days=10))
    add_video(db, user, must, "short", duration="PT30S")
    stats = client.get("/api/settings/stats").json()
    assert stats["channels"]["by_priority"]["must_watch"] == 1
    assert stats["videos"] == {"total": 3, "published_last_7_days": 1, "shorts_last_7_days": 1}
    assert stats["must_watch"] == {
        "last_7_days": {"viewed": 1, "total": 1}, "video_time": {"watched_hours": 1.0, "total_hours": 2.0}
    }


def restore(client, backup):
    return client.post("/api/settings/restore", files={"file": ("b.json", json.dumps(backup))})


def test_backup_and_restore(db, user, client):
    sub = add_channel(db, user, "c", "must_watch", include_keywords=True, mute_shorts=True)
    add_video(db, user, sub, "v", status=1)
    tag = client.post("/api/tags", json={"name": "News"}).json()
    client.put(f"/api/subscriptions/{sub.id}", json={"tag_ids": [tag["id"]]})
    client.post("/api/subscriptions/keywords", json={"subscription_id": sub.id, "keyword": "x"})

    response = client.get("/api/settings/backup")
    assert response.status_code == 200
    backup = response.json()
    assert backup["videos"][0]["description"] == "long text"

    # Restoring over existing data changes nothing
    assert restore(client, backup).json()["restored"] == {
        "channels": 0, "subscriptions": 0, "videos": 0, "watch_list_items": 0, "tags": 0, "updated": 2
    }

    db.query(models.WatchListItem).delete()
    db.query(models.Video).delete()
    db.delete(sub)
    db.query(models.Tag).delete()
    db.query(models.Channel).delete()
    db.commit()
    assert restore(client, backup).json()["restored"] == {
        "channels": 1, "subscriptions": 1, "videos": 1, "watch_list_items": 1, "tags": 1, "updated": 0
    }

    again = client.get("/api/settings/backup").json()
    for key in ("priority", "include_keywords", "mute_shorts", "keywords", "tag_names", "description"):
        assert again["channels"][0][key] == backup["channels"][0][key]
    assert again["watch_list_items"][0]["status"] == 1
    assert again["videos"][0]["published_at"] == backup["videos"][0]["published_at"]


def test_restore_legacy_format_and_invalid_files(db, user, client):
    legacy = {
        "version": "1.0",
        "user": {"email": user.email},
        "channels": [{"yt_channel_id": "c", "title": "C"}],
        "subscriptions": [{"channel_yt_id": "c", "priority": "good_watch", "keywords": ["x"]}],
    }
    assert restore(client, legacy).json()["restored"]["subscriptions"] == 1
    sub = client.get("/api/subscriptions").json()[0]
    assert (sub["priority"], sub["keywords"][0]["keyword"], sub["is_active"]) == ("good_watch", "x", True)

    assert restore(client, {**legacy, "user": {"email": "x@example.com"}}).status_code == 403
    assert restore(client, []).status_code == 400


def test_search(db, user, client):
    ann = add_channel(db, user, "Ann's Kitchen")
    bob = add_channel(db, user, "Bob")
    add_video(db, user, ann, "soup", title="Tomato SOUP", age=timedelta(days=90))
    add_video(db, user, bob, "sale", title="100% soup")
    add_video(db, user, bob, "other", title="Something else")

    def search(text):
        return set(ids(client.get("/api/videos", params={"search": text})))

    assert search("soup") == {"soup", "sale"}
    assert search("  soup kitchen ") == {"soup"}
    assert search("%") == {"sale"}
    assert search("nothing") == set()


def test_muted_shorts(db, user, client):
    muted, loud = add_channel(db, user, "muted"), add_channel(db, user, "loud")
    for sub in (muted, loud):
        add_video(db, user, sub, f"{sub.channel.title}-short", duration="PT30S")
        add_video(db, user, sub, f"{sub.channel.title}-video")
    assert client.put(f"/api/subscriptions/{muted.id}", json={"mute_shorts": True}).json()["mute_shorts"] is True
    assert ids(client.get("/api/videos?shorts_only=true")) == ["loud-short"]
    assert set(ids(client.get("/api/videos"))) == {"muted-video", "loud-video"}
    client.put(f"/api/subscriptions/{muted.id}", json={"mute_shorts": False})
    assert len(ids(client.get("/api/videos?shorts_only=true"))) == 2


def test_bulk_update(db, user, client):
    subs = [add_channel(db, user, name) for name in "abc"]
    old, new = (client.post("/api/tags", json={"name": name}).json()["id"] for name in ("Old", "New"))
    client.put(f"/api/subscriptions/{subs[0].id}", json={"tag_ids": [old]})
    other = make_client(make_user(db, "bob"))
    foreign = other.post("/api/tags", json={"name": "Bob"}).json()["id"]

    response = client.put("/api/subscriptions/bulk", json={
        "subscription_ids": [subs[0].id, subs[1].id], "priority": "good_watch",
        "add_tag_ids": [new, foreign], "remove_tag_ids": [old]
    })
    assert response.status_code == 200
    assert [(s["priority"], [t["name"] for t in s["tags"]]) for s in response.json()] == [("good_watch", ["New"])] * 2

    # Fields that are left out do not change, and other users' channels are ignored
    client.put("/api/subscriptions/bulk", json={"subscription_ids": [subs[0].id], "mute_shorts": True})
    assert other.put("/api/subscriptions/bulk", json={"subscription_ids": [subs[0].id], "priority": "low"}).json() == []
    states = {s["channel"]["title"]: (s["priority"], s["mute_shorts"], len(s["tags"]))
              for s in client.get("/api/subscriptions").json()}
    assert states == {"a": ("good_watch", True, 1), "b": ("good_watch", False, 1), "c": ("normal", False, 0)}
    assert client.put("/api/subscriptions/bulk", json={"subscription_ids": []}).status_code == 422


def test_never_watched_suggestions(db, user, client):
    names = {"ignored": "normal", "watched": "normal", "important": "must_watch", "few": "normal"}
    subs = {name: add_channel(db, user, name, priority) for name, priority in names.items()}
    for name, sub in subs.items():
        for i in range(3 if name == "few" else 10):
            add_video(db, user, sub, f"{name}{i}")

    def cleanup():
        response = client.get("/api/subscriptions/cleanup")
        assert response.status_code == 200, response.text
        return response.json()

    assert cleanup()["never_watched_available_from"] is None

    item = db.query(models.WatchListItem).join(models.Video).filter(models.Video.yt_video_id == "watched0").one()
    client.post(f"/api/videos/{item.id}/status?status=1")
    assert cleanup()["never_watched_available_from"] and cleanup()["never_watched"] == []  # Too early to tell

    db.query(models.WatchListItem).update({"updated_at": datetime.utcnow() - timedelta(days=31)})
    db.commit()
    assert [(c["title"], c["video_count"]) for c in cleanup()["never_watched"]] == [("ignored", 10)]


@pytest.fixture
def backup_folder():
    shutil.rmtree(os.environ["BACKUP_DIR"], ignore_errors=True)
    return os.environ["BACKUP_DIR"]


def test_automatic_backup(db, user, client, backup_folder):
    AutoBackup(timedelta(days=1)).run_due()
    assert backup.list_backups(user.id) == []  # Nothing to save yet

    sub = add_channel(db, user, "c", "must_watch")
    add_video(db, user, sub, "v", status=1)
    task = AutoBackup(timedelta(days=1))
    task.run_due()
    task.run_due()
    AutoBackup(timedelta(days=1)).run_due()  # Not again after a restart
    (path,) = backup.list_backups(user.id)
    assert path.stat().st_mode & 0o777 == 0o600
    status = client.get("/api/settings/backups").json()
    assert (status["enabled"], status["count"], status["folder"]) == (True, 1, backup_folder)
    assert status["latest"]

    db.query(models.Subscription).update({"priority": "low"})
    db.commit()
    response = client.post("/api/settings/restore", files={"file": (path.name, path.read_bytes())})
    assert response.status_code == 200, response.text
    assert client.get("/api/subscriptions").json()[0]["priority"] == "must_watch"
    broken = client.post("/api/settings/restore", files={"file": ("x.json.gz", path.read_bytes()[:50])})
    assert broken.status_code == 400


def test_old_automatic_backups_are_deleted(db, user, backup_folder):
    add_channel(db, user, "c")
    os.makedirs(backup_folder)
    for day in range(1, 6):
        open(f"{backup_folder}/auto-user{user.id}-2020-01-0{day}_000000.json.gz", "w").close()
    open(f"{backup_folder}/my-own-file.json", "w").close()
    newest = backup.save_backup(db, user)
    assert [p.name.split("_")[0][-10:] for p in backup.list_backups(user.id)[1:]] == ["2020-01-05", "2020-01-04"]
    assert backup.list_backups(user.id)[0] == newest
    assert os.path.exists(f"{backup_folder}/my-own-file.json")


def test_columns_are_added_to_an_existing_database(db, user, client):
    add_channel(db, user, "c")
    db.close()
    with engine.begin() as connection:
        connection.execute(text("ALTER TABLE subscriptions DROP COLUMN mute_shorts"))
        connection.execute(text("ALTER TABLE channels DROP COLUMN last_published_at"))
    engine.dispose()
    init_db()
    init_db()
    assert "last_published_at" in {c["name"] for c in inspect(engine).get_columns("channels")}
    assert client.get("/api/subscriptions").json()[0]["mute_shorts"] is False
