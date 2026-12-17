import secrets
import threading
import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from .auth import get_current_user, get_or_create_dice_state, get_user_best_streak
from .database import get_db
from .events import broadcaster
from .models import RiskyDiceLog, RiskyDiceRecord, RiskyDiceState, User, compute_prize_money
from .schemas import (
    GameHistoryResponse,
    PersonalRollStats,
    RollLogItem,
    RollOutcome,
    RollRequest,
    RollResponse,
    StreakRecordItem,
)

router = APIRouter(prefix="/api/game", tags=["game"])

ROLL_COOLDOWN_SECONDS = 0.8
BROADCAST_STREAK_THRESHOLD = 20  # 20 consecutive Daji = $1,048,576
_cooldown_lock = threading.Lock()
_last_roll_monotonic: dict[int, float] = {}

OUTCOME_METADATA: dict[RollOutcome, tuple[str, str]] = {
    "daji": ("大吉", "好運降臨！No.025 風險骰子顯靈，獎金翻倍（×2）！"),
    "daxiong": ("大凶", "慘遭大凶吞噬！性命終結，本輪連勝與獎金強制結算歸零。"),
}


def roll_risky_dice() -> RollOutcome:
    """Server-authoritative No.025 Risky Dice RNG: 19/20 Daji (95%), 1/20 Daxiong (5%)."""
    return "daxiong" if secrets.randbelow(20) == 0 else "daji"


def _check_roll_cooldown(user_id: int) -> None:
    if ROLL_COOLDOWN_SECONDS <= 0:
        return
    now_mono = time.monotonic()
    with _cooldown_lock:
        if len(_last_roll_monotonic) > 5000:
            cutoff = now_mono - max(ROLL_COOLDOWN_SECONDS * 10, 60.0)
            stale = [uid for uid, ts in _last_roll_monotonic.items() if ts < cutoff]
            for uid in stale:
                del _last_roll_monotonic[uid]
        last_mono = _last_roll_monotonic.get(user_id)
        if last_mono is not None and (now_mono - last_mono) < ROLL_COOLDOWN_SECONDS:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="擲骰太快囉，深呼吸再賭上性命吧！",
            )
        _last_roll_monotonic[user_id] = now_mono


@router.post("/roll", response_model=RollResponse)
def roll_dice(
    body: RollRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RollResponse:
    _check_roll_cooldown(user.id)

    state = get_or_create_dice_state(db, user.id)
    # Lock the user's dice state row on PostgreSQL to prevent concurrent streak race conditions
    dialect_name = db.bind.dialect.name if db.bind is not None else ""
    if dialect_name == "postgresql":
        locked_state = (
            db.query(RiskyDiceState).filter(RiskyDiceState.user_id == user.id).with_for_update().first()
        )
        if locked_state is not None:
            state = locked_state

    now = datetime.now(timezone.utc)
    wish = body.wish_text.strip() if body.wish_text else None
    if wish:
        state.current_wish = wish
    effective_wish = wish or state.current_wish

    previous_best = get_user_best_streak(db, user.id, state.current_streak)
    outcome = roll_risky_dice()
    ended_streak: int | None = None
    ended_prize_money: str | None = None
    is_new_best = False
    is_dead = False

    if outcome == "daji":
        state.current_streak += 1
        state.current_streak_updated_at = now
        if state.current_streak > previous_best:
            is_new_best = True
    else:
        is_dead = True
        if state.current_streak > 0:
            ended_streak = state.current_streak
            ended_prize_money = compute_prize_money(ended_streak)
            db.add(
                RiskyDiceRecord(
                    user_id=user.id,
                    streak_count=state.current_streak,
                    wish_text=effective_wish,
                    ended_by=outcome,
                    achieved_at=now,
                )
            )
        state.current_streak = 0
        state.current_streak_updated_at = now

    new_streak = state.current_streak
    best_streak = max(previous_best, new_streak)
    prize_money = compute_prize_money(new_streak)
    best_prize_money = compute_prize_money(best_streak)
    should_broadcast = (
        outcome == "daji"
        and not user.is_guest
        and not user.is_hidden
        and new_streak >= BROADCAST_STREAK_THRESHOLD
    )
    broadcast_display_name = user.display_name

    db.add(
        RiskyDiceLog(
            user_id=user.id,
            result=outcome,
            streak_after=new_streak,
            wish_text=effective_wish,
            created_at=now,
        )
    )
    db.commit()

    if should_broadcast:
        broadcaster.publish(
            "high_streak",
            {
                "display_name": broadcast_display_name,
                "streak": new_streak,
                "prize_money": prize_money,
                "wish_text": effective_wish,
                "created_at": now.isoformat(),
            },
        )

    label, meaning = OUTCOME_METADATA[outcome]

    return RollResponse(
        result=outcome,
        result_label=label,
        meaning=meaning,
        is_dead=is_dead,
        current_streak=new_streak,
        prize_money=prize_money,
        ended_streak=ended_streak,
        ended_prize_money=ended_prize_money,
        is_new_personal_best=is_new_best,
        best_streak=best_streak,
        best_prize_money=best_prize_money,
        wish_text=effective_wish,
        created_at=now,
    )


@router.get("/history", response_model=GameHistoryResponse)
def get_game_history(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GameHistoryResponse:
    recent_rolls = (
        db.query(RiskyDiceLog)
        .filter(RiskyDiceLog.user_id == user.id)
        .order_by(RiskyDiceLog.created_at.desc(), RiskyDiceLog.id.desc())
        .limit(20)
        .all()
    )
    top_streaks = (
        db.query(RiskyDiceRecord)
        .filter(RiskyDiceRecord.user_id == user.id)
        .order_by(RiskyDiceRecord.streak_count.desc(), RiskyDiceRecord.achieved_at.desc())
        .limit(10)
        .all()
    )
    count_rows = (
        db.query(RiskyDiceLog.result, func.count(RiskyDiceLog.id))
        .filter(RiskyDiceLog.user_id == user.id)
        .group_by(RiskyDiceLog.result)
        .all()
    )
    counts = {res: int(cnt) for res, cnt in count_rows}
    daji_count = counts.get("daji", 0)
    daxiong_count = counts.get("daxiong", 0)
    stats = PersonalRollStats(
        total_rolls=daji_count + daxiong_count,
        daji_count=daji_count,
        daxiong_count=daxiong_count,
    )
    return GameHistoryResponse(
        recent_rolls=[
            RollLogItem(
                id=item.id,
                result=item.result,  # type: ignore[arg-type]
                streak_after=item.streak_after,
                prize_money_after=compute_prize_money(item.streak_after),
                wish_text=item.wish_text,
                created_at=item.created_at,
            )
            for item in recent_rolls
        ],
        top_streaks=[
            StreakRecordItem(
                id=item.id,
                streak_count=item.streak_count,
                prize_money=compute_prize_money(item.streak_count),
                wish_text=item.wish_text,
                ended_by=item.ended_by,
                achieved_at=item.achieved_at,
            )
            for item in top_streaks
        ],
        stats=stats,
    )
