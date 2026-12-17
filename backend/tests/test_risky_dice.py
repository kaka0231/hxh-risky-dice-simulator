from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app import game as game_module
from app.auth import guest_rate_limiter, login_rate_limiter, register_rate_limiter
from app.database import Base, get_db
from app.main import app
from app.models import User, compute_prize_money


@pytest.fixture()
def db_session() -> Generator[Session, None, None]:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()
        Base.metadata.drop_all(bind=engine)


@pytest.fixture()
def client(db_session: Session, monkeypatch: pytest.MonkeyPatch) -> Generator[TestClient, None, None]:
    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    monkeypatch.setattr(game_module, "ROLL_COOLDOWN_SECONDS", 0.0)
    guest_rate_limiter.clear()
    login_rate_limiter.clear()
    register_rate_limiter.clear()

    with TestClient(app) as c:
        yield c

    app.dependency_overrides.clear()


def test_health_and_prize_money_doubling(client: TestClient) -> None:
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}

    assert compute_prize_money(0) == "1"
    assert compute_prize_money(1) == "2"
    assert compute_prize_money(2) == "4"
    assert compute_prize_money(10) == "1024"
    # Verify arbitrary precision beyond 64-bit int
    assert compute_prize_money(70) == str(1 << 70)


def test_roll_doubling_death_and_moon_blocks_isolation(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Register a user and simulate existing Moon Blocks streak on shared `users` table
    reg = client.post(
        "/api/auth/register",
        json={"account": "gon_freecss", "password": "password123", "display_name": "小傑"},
    )
    assert reg.status_code == 200
    token = reg.json()["access_token"]
    user_id = reg.json()["user"]["id"]
    assert reg.json()["user"]["current_prize_money"] == "1"

    db_user = db_session.get(User, user_id)
    assert db_user is not None
    db_user.current_streak = 7  # Moon Blocks active streak
    db_session.commit()

    headers = {"Authorization": f"Bearer {token}"}
    outcomes = iter(["daji", "daji", "daji", "daxiong"])
    monkeypatch.setattr(game_module, "roll_risky_dice", lambda: next(outcomes))

    r1 = client.post("/api/game/roll", json={"wish_text": "挑戰一百萬"}, headers=headers)
    assert r1.status_code == 200
    assert r1.json()["current_streak"] == 1
    assert r1.json()["prize_money"] == "2"
    assert r1.json()["is_dead"] is False

    r2 = client.post("/api/game/roll", json={}, headers=headers)
    assert r2.json()["current_streak"] == 2
    assert r2.json()["prize_money"] == "4"

    r3 = client.post("/api/game/roll", json={}, headers=headers)
    assert r3.json()["current_streak"] == 3
    assert r3.json()["prize_money"] == "8"

    # Roll Daxiong -> death, run stops and settles at 3 ($8), reset to 0 ($1)
    r4 = client.post("/api/game/roll", json={}, headers=headers)
    assert r4.status_code == 200
    d4 = r4.json()
    assert d4["result"] == "daxiong"
    assert d4["is_dead"] is True
    assert d4["current_streak"] == 0
    assert d4["prize_money"] == "1"
    assert d4["ended_streak"] == 3
    assert d4["ended_prize_money"] == "8"
    assert d4["best_streak"] == 3
    assert d4["best_prize_money"] == "8"

    # Shared `users.current_streak` (Moon Blocks) MUST remain completely untouched!
    db_session.refresh(db_user)
    assert db_user.current_streak == 7

    # Leaderboard should reflect completed Risky Dice streak of 3 ($8)
    lb = client.get("/api/leaderboard?period=all_time", headers=headers)
    assert lb.status_code == 200
    entries = lb.json()["entries"]
    assert len(entries) == 1
    assert entries[0]["best_streak"] == 3
    assert entries[0]["best_prize_money"] == "8"

    # Personal history & stats
    hist = client.get("/api/game/history", headers=headers)
    assert hist.status_code == 200
    assert hist.json()["stats"] == {"total_rolls": 4, "daji_count": 3, "daxiong_count": 1}
    assert len(hist.json()["top_streaks"]) == 1
    assert hist.json()["top_streaks"][0]["prize_money"] == "8"


def test_guest_merge_into_registered_account(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    guest_res = client.post("/api/auth/guest", json={"display_name": "奇犽訪客"})
    assert guest_res.status_code == 200
    guest_token = guest_res.json()["access_token"]
    guest_headers = {"Authorization": f"Bearer {guest_token}"}

    monkeypatch.setattr(game_module, "roll_risky_dice", lambda: "daji")
    client.post("/api/game/roll", json={}, headers=guest_headers)
    client.post("/api/game/roll", json={}, headers=guest_headers)

    # Guest is excluded from leaderboard
    lb_before = client.get("/api/leaderboard?period=daily")
    assert lb_before.json()["entries"] == []

    # Register & merge guest
    reg = client.post(
        "/api/auth/register",
        json={
            "account": "killua_zoldyck",
            "password": "password123",
            "display_name": "奇犽",
            "merge_guest_token": guest_token,
        },
    )
    assert reg.status_code == 200
    assert reg.json()["merged_guest_records"] > 0
    assert reg.json()["user"]["current_streak"] == 2
    assert reg.json()["user"]["current_prize_money"] == "4"

    lb_after = client.get("/api/leaderboard?period=daily")
    assert len(lb_after.json()["entries"]) == 1
    assert lb_after.json()["entries"][0]["display_name"] == "奇犽"
    assert lb_after.json()["entries"][0]["best_prize_money"] == "4"
