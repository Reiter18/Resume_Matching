from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models import Notification, NotificationSettings, User, Vacancy, VacancyMatch
from app.notifications import digest_due
from app.schemas.api import NotificationPrefs

router = APIRouter(prefix="/notifications", tags=["notifications"])


@router.get("/settings", response_model=NotificationPrefs)
def get_settings(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return NotificationPrefs.from_row(db.get(NotificationSettings, user.id))


@router.put("/settings", response_model=NotificationPrefs)
def save_settings(body: NotificationPrefs, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    values = body.model_dump() | {"min_score": body.min_score / 100}
    db.execute(insert(NotificationSettings).values(user_id=user.id, **values).on_conflict_do_nothing())
    row = db.scalar(select(NotificationSettings).where(NotificationSettings.user_id == user.id).with_for_update())
    if row.digest != body.digest:
        db.execute(
            update(Notification)
            .where(Notification.user_id == user.id, Notification.digest_due_at.is_not(None))
            .values(digest_due_at=digest_due(body.digest, datetime.now(timezone.utc))),
        )
    for field, value in values.items():
        setattr(row, field, value)
    db.commit()
    return body


@router.get("")
def list_notifications(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    base = (
        select(Notification, Vacancy.id, Vacancy.title, VacancyMatch.score)
        .join(VacancyMatch, VacancyMatch.id == Notification.match_id)
        .join(Vacancy, Vacancy.id == VacancyMatch.vacancy_id)
        .where(
            Notification.user_id == user.id,
            VacancyMatch.hidden.is_(False),
            VacancyMatch.score.is_not(None),
            Vacancy.canonical_id.is_(None),
        )
    )
    alerts = db.execute(base.where(Notification.in_app).order_by(Notification.id.desc()).limit(30))
    digests = db.execute(
        base.where(Notification.digested_at.is_not(None))
        .order_by(Notification.digested_at.desc(), VacancyMatch.score.desc(), Notification.id.desc())
        .limit(100),
    )

    def item(row):
        note, vacancy_id, title, score = row
        return {
            "id": note.id,
            "vacancy_id": vacancy_id,
            "title": title,
            "score": round(score * 100),
            "created_at": note.created_at,
        }

    groups = {}
    for row in digests:
        groups.setdefault(row[0].digested_at, []).append(item(row))
    return {
        "alerts": [item(row) for row in alerts],
        "digests": [{"date": date, "items": items} for date, items in groups.items()],
    }
