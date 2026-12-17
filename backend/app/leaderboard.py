from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from .auth import get_optional_user
from .database import get_db
from .models import RiskyDiceRecord, RiskyDiceState, User, compute_prize_money
from .schemas import LeaderboardEntry, LeaderboardPeriod, LeaderboardResponse

router = APIRouter(prefix="/api/leaderboard", tags=["leaderboard"])

TAIPEI_TZ = timezone(timedelta(hours=8))

PERIOD_LABELS: dict[LeaderboardPeriod, str] = {
    "daily": "每日生存榜",
    "weekly": "週生存榜",
    "all_time": "累積最高連勝榜",
}


def normalize_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def get_period_start_utc(period: LeaderboardPeriod, now_utc: datetime | None = None) -> datetime | None:
    if period == "all_time":
        return None
    current_utc = now_utc or datetime.now(timezone.utc)
    now_taipei = current_utc.astimezone(TAIPEI_TZ)
    start_of_today = now_taipei.replace(hour=0, minute=0, second=0, microsecond=0)
    if period == "daily":
        return start_of_today.astimezone(timezone.utc)
    start_of_week = start_of_today - timedelta(days=start_of_today.weekday())
    return start_of_week.astimezone(timezone.utc)


@router.get("", response_model=LeaderboardResponse)
def get_leaderboard(
    period: LeaderboardPeriod = Query(default="daily"),
    limit: int = Query(default=20, ge=1, le=100),
    current_user: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
) -> LeaderboardResponse:
    period_start = get_period_start_utc(period)
    best_by_user: dict[int, tuple[User, int, bool, datetime]] = {}

    # 1. SQL-aggregated max completed streak per user
    agg_base = db.query(
        RiskyDiceRecord.user_id.label("uid"),
        func.max(RiskyDiceRecord.streak_count).label("max_streak"),
    ).filter(RiskyDiceRecord.is_hidden.is_(False))
    if period_start is not None:
        agg_base = agg_base.filter(RiskyDiceRecord.achieved_at >= period_start)
    agg_subq = agg_base.group_by(RiskyDiceRecord.user_id).subquery()

    earliest_q = (
        db.query(
            RiskyDiceRecord.user_id.label("uid"),
            agg_subq.c.max_streak.label("max_streak"),
            func.min(RiskyDiceRecord.achieved_at).label("achieved_at"),
        )
        .join(
            agg_subq,
            (RiskyDiceRecord.user_id == agg_subq.c.uid) & (RiskyDiceRecord.streak_count == agg_subq.c.max_streak),
        )
        .filter(RiskyDiceRecord.is_hidden.is_(False))
    )
    if period_start is not None:
        earliest_q = earliest_q.filter(RiskyDiceRecord.achieved_at >= period_start)
    earliest_subq = earliest_q.group_by(RiskyDiceRecord.user_id, agg_subq.c.max_streak).subquery()

    completed_rows = (
        db.query(User, earliest_subq.c.max_streak, earliest_subq.c.achieved_at)
        .join(earliest_subq, User.id == earliest_subq.c.uid)
        .filter(User.is_guest.is_(False), User.is_hidden.is_(False))
        .all()
    )
    for user, max_streak, achieved_at in completed_rows:
        best_by_user[user.id] = (user, int(max_streak), False, normalize_utc(achieved_at))

    # 2. Active ongoing streaks from risky_dice_states
    active_query = (
        db.query(User, RiskyDiceState)
        .join(RiskyDiceState, User.id == RiskyDiceState.user_id)
        .filter(
            User.is_guest.is_(False),
            User.is_hidden.is_(False),
            RiskyDiceState.current_streak > 0,
        )
    )
    if period_start is not None:
        active_query = active_query.filter(RiskyDiceState.current_streak_updated_at >= period_start)

    for user, state in active_query.all():
        updated_at = normalize_utc(state.current_streak_updated_at or user.created_at)
        existing = best_by_user.get(user.id)
        if existing is None or state.current_streak >= existing[1]:
            best_by_user[user.id] = (user, state.current_streak, True, updated_at)

    sorted_rows = sorted(
        best_by_user.values(),
        key=lambda item: (-item[1], item[3], item[0].id),
    )

    entries: list[LeaderboardEntry] = []
    my_rank: LeaderboardEntry | None = None

    for idx, (user, streak_val, is_active, achieved_at) in enumerate(sorted_rows, start=1):
        entry = LeaderboardEntry(
            rank=idx,
            user_id=user.id,
            display_name=user.display_name,
            avatar_url=user.avatar_url,
            is_guest=user.is_guest,
            best_streak=streak_val,
            best_prize_money=compute_prize_money(streak_val),
            is_active_streak=is_active,
            achieved_at=achieved_at,
        )
        if idx <= limit:
            entries.append(entry)
        if current_user is not None and user.id == current_user.id:
            my_rank = entry

    return LeaderboardResponse(
        period=period,
        period_label=PERIOD_LABELS[period],
        entries=entries,
        my_rank=my_rank,
    )
