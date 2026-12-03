from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app import events
from app.matching import match_resume
from app.models import Notification, Resume, Source
from app.notifications import deliver_digests, digest_due
from tests import test_matches_api
from tests.test_auth import login_headers
from tests.test_matches_api import add_vacancy

seeded_client = test_matches_api.client


def test_threshold_and_daily_digest_are_private_and_idempotent(seeded_client, db, monkeypatch):
    client = seeded_client
    h = login_headers(client, "one@example.com")
    other = login_headers(client, "two@example.com")
    settings = "/notifications/settings"
    inbox = "/notifications"

    assert client.get(settings, headers=h).json() == {"min_score": 70, "digest": "off", "in_app_enabled": True}
    assert client.get(inbox).status_code == 401
    assert client.put(settings, headers=h, json={"min_score": 101}).status_code == 422
    expected = {"min_score": 90, "digest": "daily", "in_app_enabled": False}
    assert client.put(settings, headers=h, json=expected).json() == expected
    assert client.get(settings, headers=h).json() == expected

    client.post(
        "/resumes/text", headers=h, json={"text": "Backend developer: Python, Docker and Git."}
    ).raise_for_status()
    source = db.scalar(select(Source))
    add_vacancy(db, source, 9, "Новая Python", ["python"])
    add_vacancy(db, source, 10, "Новая Java", ["java"])
    db.commit()
    published = []
    monkeypatch.setattr(events, "publish", lambda _, event: published.append(event["type"]))
    resume = db.scalar(select(Resume))
    assert match_resume(db, resume, only_new=True) == 2
    assert match_resume(db, resume, only_new=True) == 0
    assert published == ["matches_refreshed"]
    notices = db.scalars(select(Notification)).all()
    assert len(notices) == 1 and notices[0].in_app is False
    due = notices[0].digest_due_at
    assert deliver_digests(db, due - timedelta(seconds=1)) == 0
    assert client.get(inbox, headers=h).json() == {"alerts": [], "digests": []}
    assert deliver_digests(db, due) == 1
    assert deliver_digests(db, due) == 0
    assert published == ["matches_refreshed", "notifications_updated"]
    assert client.get(inbox, headers=h).json()["digests"][0]["items"][0]["title"] == "Новая Python"
    assert client.get(inbox, headers=other).json() == {"alerts": [], "digests": []}


def test_weekly_digest_due_and_disabling_cancels_pending(seeded_client, db):
    client = seeded_client
    h = login_headers(client)
    settings = "/notifications/settings"
    monday = datetime(2026, 11, 30, 0, tzinfo=timezone.utc)
    assert digest_due("weekly", monday) == monday + timedelta(days=7)
    client.put(settings, headers=h, json={"digest": "weekly"}).raise_for_status()
    client.post(
        "/resumes/text", headers=h, json={"text": "Backend developer: Python, Docker and Git."}
    ).raise_for_status()
    add_vacancy(db, db.scalar(select(Source)), 9, "Новая вакансия", ["python"])
    db.commit()
    assert match_resume(db, db.scalar(select(Resume)), only_new=True) == 1
    notification = db.scalar(select(Notification))
    assert notification.digest_due_at.weekday() == 0
    assert client.get("/notifications", headers=h).json()["alerts"][0]["title"] == "Новая вакансия"

    client.put(settings, headers=h, json={"digest": "off"}).raise_for_status()
    assert deliver_digests(db, datetime.now(timezone.utc) + timedelta(days=8)) == 0
    assert client.get("/notifications", headers=h).json()["digests"] == []
