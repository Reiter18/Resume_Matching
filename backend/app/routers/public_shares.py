from datetime import datetime, timezone
from functools import lru_cache

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from redis import Redis
from redis.exceptions import RedisError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.deps import get_db
from app.models import Resume, SearchPreferences, ShareLink, Vacancy, VacancyMatch
from app.sharing import build_public_payload, hash_token, is_active

router = APIRouter(prefix="/public/shares", tags=["public shares"])
HEADERS = {"Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer"}
RATE_LIMIT = 60
WINDOW_SECONDS = 60


@lru_cache(maxsize=1)
def get_share_redis() -> Redis:
    return Redis.from_url(settings.redis_url, socket_connect_timeout=1, socket_timeout=1)


def check_limit(request: Request, redis: Redis) -> None:
    ip = request.client.host if request.client else "unknown"
    key = f"jobmatch:share:ip:{ip}"
    try:
        with redis.pipeline() as pipe:
            count, _, ttl = pipe.incr(key).expire(key, WINDOW_SECONDS, nx=True).ttl(key).execute()
    except RedisError:
        raise HTTPException(503, "Просмотр подборки временно недоступен", headers=HEADERS) from None
    if count > RATE_LIMIT:
        raise HTTPException(429, "Слишком много запросов", headers=HEADERS | {"Retry-After": str(max(ttl, 1))})


@router.get("/{token}")
def public_share(
    token: str,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    redis: Redis = Depends(get_share_redis),
):
    check_limit(request, redis)
    unavailable = HTTPException(404, "Подборка недоступна", headers=HEADERS)
    if len(token) != 43:
        raise unavailable
    link = db.scalar(select(ShareLink).where(ShareLink.token_hash == hash_token(token)).with_for_update())
    if not link or not is_active(link.expires_at, link.revoked_at):
        raise unavailable

    fields = set(link.allowed_fields)
    resume = db.scalar(select(Resume).where(Resume.user_id == link.user_id).order_by(Resume.id.desc()).limit(1))
    payload = {}
    if "matches" in fields:
        rows = []
        if resume:
            query = (
                select(Vacancy.title, Vacancy.company, Vacancy.url, VacancyMatch.score, VacancyMatch.explanation)
                .join(VacancyMatch, VacancyMatch.vacancy_id == Vacancy.id)
                .where(
                    VacancyMatch.resume_id == resume.id,
                    VacancyMatch.hidden.is_(False),
                    VacancyMatch.score.is_not(None),
                    Vacancy.canonical_id.is_(None),
                )
                .order_by(VacancyMatch.score.desc(), Vacancy.published_at.desc(), Vacancy.id.desc())
                .limit(50)
            )
            if link.min_score is not None:
                query = query.where(VacancyMatch.score >= link.min_score)
            rows = [
                {
                    "title": title,
                    "company": company,
                    "url": url,
                    "score": score,
                    "breakdown": (explanation or {}).get("criteria"),
                }
                for title, company, url, score, explanation in db.execute(query)
            ]
        payload = build_public_payload(rows, link.allowed_fields)
        for item in payload["matches"]:
            item["score"] = round(item["score"] * 100)

    if "skills" in fields:
        payload["skills"] = resume.skills if resume else []
    if "salary_expectations" in fields:
        prefs = db.get(SearchPreferences, link.user_id)
        payload["salary_expectations"] = (
            {"min_salary": prefs.min_salary, "currency": prefs.salary_currency}
            if prefs and prefs.min_salary is not None and prefs.salary_currency
            else None
        )

    link.view_count += 1
    link.last_viewed_at = datetime.now(timezone.utc)
    db.commit()
    response.headers.update(HEADERS)
    return {
        "expires_at": link.expires_at,
        "min_score": None if link.min_score is None else round(link.min_score * 100),
        **payload,
    }
