from datetime import datetime, timedelta, timezone

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app import events
from app.models import Notification, NotificationSettings, VacancyMatch
from app.schemas.api import NotificationPrefs


def digest_due(frequency: str, now: datetime) -> datetime | None:
    if frequency not in {"daily", "weekly"}:
        return None
    start = now.astimezone(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    return start + timedelta(days=1 if frequency == "daily" else 7 - start.weekday())


def queue_notifications(session: Session, user_id: int, resume_id: int, fresh: list[tuple]) -> list[tuple]:
    saved = session.scalar(
        select(NotificationSettings).where(NotificationSettings.user_id == user_id).with_for_update()
    )
    prefs = NotificationPrefs.from_row(saved)
    eligible = [item for item in fresh if round(item[0] * 100) >= prefs.min_score]
    due = digest_due(prefs.digest, datetime.now(timezone.utc))
    if not eligible or (not prefs.in_app_enabled and due is None):
        return []

    match_ids = dict(
        session.execute(
            select(VacancyMatch.vacancy_id, VacancyMatch.id).where(
                VacancyMatch.resume_id == resume_id,
                VacancyMatch.vacancy_id.in_([item[1] for item in eligible]),
            ),
        ).all()
    )
    session.add_all(
        Notification(user_id=user_id, match_id=match_ids[item[1]], in_app=prefs.in_app_enabled, digest_due_at=due)
        for item in eligible
    )
    return eligible if prefs.in_app_enabled else []


def deliver_digests(session: Session, now: datetime | None = None) -> int:
    now = now or datetime.now(timezone.utc)
    users = set(
        session.scalars(
            update(Notification)
            .where(Notification.digest_due_at <= now, Notification.digested_at.is_(None))
            .values(digested_at=Notification.digest_due_at, digest_due_at=None)
            .returning(Notification.user_id),
        )
    )
    session.commit()
    for user_id in users:
        events.publish(user_id, {"type": "notifications_updated"})
    return len(users)
