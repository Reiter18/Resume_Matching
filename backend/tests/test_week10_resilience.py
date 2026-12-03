from collections import Counter

from sqlalchemy import select
from sqlalchemy.exc import OperationalError

from app import matching, tasks
from app.connectors import REGISTRY
from app.ingestion import run_source
from app.models import DeadLetter, Notification, Source, VacancyMatch
from tests import test_ingestion_db, test_matches_api
from tests.test_auth import login_headers
from tests.test_matches_api import add_vacancy

seeded_client = test_matches_api.client
fake = test_ingestion_db.fake


def test_other_source_keeps_working_while_one_is_down(db, fake, monkeypatch):
    class Backup(fake):
        name = "backup"
        base_url = "https://backup.example"

        def fetch(self, max_pages=1):
            yield fake.items[0].model_copy(update={"source": self.name})

    monkeypatch.setitem(REGISTRY, "backup", Backup)
    assert run_source(db, "fake") == 2
    fake.fail = True
    assert run_source(db, "fake") == 0
    assert run_source(db, "backup") == 1
    fake.fail = False
    assert run_source(db, "fake") == 2


def test_matching_retries_a_temporary_db_failure(seeded_client, db, monkeypatch):
    headers = login_headers(seeded_client)
    seeded_client.post(
        "/resumes/text", headers=headers, json={"text": "Backend developer. Python, Docker."}
    ).raise_for_status()

    source = db.scalar(select(Source))
    add_vacancy(db, source, 20, "Новая Python", ["python"])
    db.commit()

    attempts = Counter()
    actual_score = matching.score_vacancy

    def sometimes_fails(*args):
        attempts["score"] += 1
        if attempts["score"] == 1:
            raise OperationalError("SELECT", None, RuntimeError("временный сбой БД"))
        return actual_score(*args)

    monkeypatch.setattr(matching, "score_vacancy", sometimes_fails)
    result = tasks.match_new.delay()
    assert result.get() == 1 and attempts["score"] == 2
    assert len(db.scalars(select(VacancyMatch)).all()) == 4
    assert len(db.scalars(select(Notification)).all()) == 1
    assert tasks.match_new.delay().get() == 0


def test_matching_failure_keeps_last_good_scores(seeded_client, db, monkeypatch):
    headers = login_headers(seeded_client)
    seeded_client.post(
        "/resumes/text", headers=headers, json={"text": "Backend developer. Python, Docker."}
    ).raise_for_status()
    before = seeded_client.get("/matches", headers=headers).json()

    def broken(*args):
        raise RuntimeError("сбой матчинга")

    monkeypatch.setattr(matching, "score_vacancy", broken)
    assert tasks.match_resume_task.delay(1).failed()
    assert seeded_client.get("/matches", headers=headers).json() == before
    assert db.scalar(select(DeadLetter)).task_name == "app.tasks.match_resume"
