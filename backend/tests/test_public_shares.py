from datetime import datetime, timedelta, timezone

import fakeredis
import pytest
from redis.exceptions import ConnectionError
from sqlalchemy import select

from app.main import app
from app.models import ShareLink, User, Vacancy, VacancyMatch
from app.routers import public_shares
from tests import test_matches_api
from tests.test_auth import login_headers

seeded_client = test_matches_api.client


@pytest.fixture
def client(seeded_client, monkeypatch):
    redis = fakeredis.FakeRedis()
    monkeypatch.setitem(app.dependency_overrides, public_shares.get_share_redis, lambda: redis)
    return seeded_client


def create(client, headers, fields):
    reply = client.post(
        "/shares",
        headers=headers,
        json={"title": "Закрытое название", "min_score": 75, "allowed_fields": fields},
    )
    assert reply.status_code == 201
    data = reply.json()
    return f"/public/shares/{data['token']}", data["id"]


def test_public_payload_never_exposes_private_fields(client, db):
    auth = login_headers(client, "private@example.com")
    client.post("/resumes/text", headers=auth, json={"text": "Закрытое резюме. Backend developer: Python, Docker."})
    client.put("/me/preferences", headers=auth, json={"min_salary": 12345, "salary_currency": "RUB"})
    # Проверяем изоляцию, даже если в сохранённом объяснении были личные данные.
    match = db.scalar(select(VacancyMatch).join(Vacancy).where(Vacancy.title == "A"))
    match.score = 0.9
    match.explanation = {
        "criteria": {
            "skills": {"score": 1, "matched": ["секрет"], "text": "private@example.com"},
            "salary": {"score": None, "text": "12345 RUB"},
            "private": {"score": 1},
        },
        "resume_text": "Закрытое резюме",
    }
    lower = db.scalar(select(VacancyMatch).join(Vacancy).where(Vacancy.title == "C"))
    lower.score = 0.7
    db.commit()

    minimal, _ = create(client, auth, ["matches"])
    resp = client.get(minimal)
    assert resp.status_code == 200
    assert resp.headers["cache-control"] == "no-store"
    assert "noindex" in resp.headers["x-robots-tag"]
    assert resp.json()["matches"] == [{"company": "Acme", "title": "A", "url": "https://x", "score": 90}]

    path, link_id = create(client, auth, ["matches", "score_breakdown"])
    resp = client.get(path)
    assert resp.json()["matches"][0]["breakdown"] == {"skills": 100, "salary": None}
    assert set(resp.json()) == {"expires_at", "min_score", "matches"}
    for private in ("Закрытое название", "Закрытое резюме", "секрет", "private@example.com", "12345"):
        assert private not in resp.text

    opt_in, _ = create(client, auth, ["skills", "salary_expectations"])
    payload = client.get(opt_in).json()
    assert "matches" not in payload and set(payload["skills"]) == {"python", "docker"}
    assert payload["salary_expectations"] == {"min_salary": 12345, "currency": "RUB"}
    link = db.get(ShareLink, link_id)
    assert link.view_count == 1 and link.last_viewed_at is not None


def test_inactive_links_are_indistinguishable(client, db):
    auth = login_headers(client)
    expired, eid = create(client, auth, ["matches"])
    revoked, rid = create(client, auth, ["matches"])
    db.get(ShareLink, eid).expires_at = datetime.now(timezone.utc) - timedelta(days=1)
    db.commit()
    client.delete(f"/shares/{rid}", headers=auth).raise_for_status()
    unknown = "/public/shares/" + "X" * 43
    responses = [client.get(path) for path in (unknown, expired, revoked)]
    assert all(r.status_code == 404 for r in responses)
    assert len({r.text for r in responses}) == 1


def test_hidden_and_duplicate_matches_stay_private(client, db):
    auth = login_headers(client)
    client.post("/resumes/text", headers=auth, json={"text": "Backend developer: Python, Docker and Git."})
    a, b, c = db.scalars(select(Vacancy).order_by(Vacancy.title)).all()
    b.canonical_id = a.id
    c_match = db.scalar(select(VacancyMatch).where(VacancyMatch.vacancy_id == c.id))
    c_match.score = 1
    c_match.hidden = True
    db.commit()
    path, _ = create(client, auth, ["matches"])
    assert [item["title"] for item in client.get(path).json()["matches"]] == ["A"]


def test_public_limit_counts_invalid_tokens_and_fails_closed(client, db, monkeypatch):
    monkeypatch.setattr(public_shares, "RATE_LIMIT", 2)
    headers = login_headers(client)
    path, _ = create(client, headers, ["matches"])
    assert client.get(path).status_code == 200
    assert client.get("/public/shares/unknown").status_code == 404
    blocked = client.get(path)
    assert blocked.status_code == 429 and int(blocked.headers["retry-after"]) > 0

    class OfflineRedis:
        def pipeline(self):
            raise ConnectionError()

    monkeypatch.setitem(app.dependency_overrides, public_shares.get_share_redis, OfflineRedis)
    assert client.get(path).status_code == 503
    assert db.scalar(select(ShareLink)).view_count == 1
    assert db.scalar(select(User)) is not None
