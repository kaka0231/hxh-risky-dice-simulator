import math
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import case, func, or_
from sqlalchemy.orm import Session

from .auth import get_current_user, is_user_admin
from .database import get_db
from .models import RiskyDiceRecord, RiskyDiceState, User, compute_prize_money
from .schemas import (
    AdminBatchHideRequest,
    AdminStats,
    AdminStreakItem,
    AdminStreaksPageResponse,
    AdminUserItem,
    AdminUsersPageResponse,
)

router = APIRouter(prefix="/api/admin", tags=["admin"])


def require_admin(user: User = Depends(get_current_user)) -> User:
    if not is_user_admin(user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="僅限管理員存取")
    return user


def compute_admin_stats(db: Session) -> AdminStats:
    registered_users = db.query(func.count(User.id)).filter(User.is_guest.is_(False)).scalar() or 0
    guest_users = db.query(func.count(User.id)).filter(User.is_guest.is_(True)).scalar() or 0
    registered_streaks = (
        db.query(func.count(RiskyDiceRecord.id))
        .join(User, RiskyDiceRecord.user_id == User.id)
        .filter(User.is_guest.is_(False))
        .scalar()
        or 0
    )
    guest_streaks = (
        db.query(func.count(RiskyDiceRecord.id))
        .join(User, RiskyDiceRecord.user_id == User.id)
        .filter(User.is_guest.is_(True))
        .scalar()
        or 0
    )
    hidden_users = (
        db.query(func.count(User.id)).filter(User.is_guest.is_(False), User.is_hidden.is_(True)).scalar() or 0
    )
    hidden_streaks = (
        db.query(func.count(RiskyDiceRecord.id))
        .join(User, RiskyDiceRecord.user_id == User.id)
        .filter(User.is_guest.is_(False), RiskyDiceRecord.is_hidden.is_(True))
        .scalar()
        or 0
    )
    return AdminStats(
        registered_users=registered_users,
        registered_streaks=registered_streaks,
        guest_users=guest_users,
        guest_streaks=guest_streaks,
        hidden_users=hidden_users,
        hidden_streaks=hidden_streaks,
    )


@router.get("/streaks", response_model=AdminStreaksPageResponse)
def list_admin_streaks(
    user_type: Literal["registered", "guest"] = Query(default="registered"),
    q: str = Query(default="", max_length=100),
    visibility: Literal["all", "visible", "hidden"] = Query(default="all"),
    min_streak: int = Query(default=0, ge=0),
    sort: Literal["streak_desc", "newest"] = Query(default="streak_desc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=5, le=100),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminStreaksPageResponse:
    is_guest_target = user_type == "guest"
    query = (
        db.query(RiskyDiceRecord, User)
        .join(User, RiskyDiceRecord.user_id == User.id)
        .filter(User.is_guest.is_(is_guest_target))
    )

    search = q.strip()
    if search:
        pattern = f"%{search}%"
        query = query.filter(
            or_(
                User.display_name.ilike(pattern),
                User.email.ilike(pattern),
                RiskyDiceRecord.wish_text.ilike(pattern),
            )
        )

    if visibility == "visible":
        query = query.filter(User.is_hidden.is_(False), RiskyDiceRecord.is_hidden.is_(False))
    elif visibility == "hidden":
        query = query.filter(or_(User.is_hidden.is_(True), RiskyDiceRecord.is_hidden.is_(True)))

    if min_streak > 0:
        query = query.filter(RiskyDiceRecord.streak_count >= min_streak)

    total = query.count()
    total_pages = max(1, math.ceil(total / page_size))

    if sort == "newest":
        query = query.order_by(RiskyDiceRecord.achieved_at.desc(), RiskyDiceRecord.id.desc())
    else:
        query = query.order_by(RiskyDiceRecord.streak_count.desc(), RiskyDiceRecord.achieved_at.desc())

    rows = query.offset((page - 1) * page_size).limit(page_size).all()
    items = [
        AdminStreakItem(
            id=rec.id,
            user_id=u.id,
            display_name=u.display_name,
            email=u.email,
            user_hidden=u.is_hidden,
            is_hidden=rec.is_hidden,
            streak_count=rec.streak_count,
            prize_money=compute_prize_money(rec.streak_count),
            wish_text=rec.wish_text,
            ended_by=rec.ended_by,
            achieved_at=rec.achieved_at,
        )
        for rec, u in rows
    ]

    return AdminStreaksPageResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
        stats=compute_admin_stats(db),
    )


@router.get("/users", response_model=AdminUsersPageResponse)
def list_admin_users(
    user_type: Literal["registered", "guest"] = Query(default="registered"),
    q: str = Query(default="", max_length=100),
    visibility: Literal["all", "visible", "hidden"] = Query(default="all"),
    sort: Literal["streak_desc", "newest"] = Query(default="streak_desc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=5, le=100),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminUsersPageResponse:
    is_guest_target = user_type == "guest"
    streak_subq = (
        db.query(
            RiskyDiceRecord.user_id.label("uid"),
            func.max(RiskyDiceRecord.streak_count).label("max_rec"),
        )
        .group_by(RiskyDiceRecord.user_id)
        .subquery()
    )

    cur_expr = func.coalesce(RiskyDiceState.current_streak, 0)
    best_expr = func.coalesce(streak_subq.c.max_rec, 0)
    effective_best_expr = case((best_expr > cur_expr, best_expr), else_=cur_expr)
    query = (
        db.query(User, cur_expr.label("cur_streak"), best_expr.label("max_rec"))
        .outerjoin(RiskyDiceState, User.id == RiskyDiceState.user_id)
        .outerjoin(streak_subq, User.id == streak_subq.c.uid)
        .filter(User.is_guest.is_(is_guest_target))
    )

    search = q.strip()
    if search:
        pattern = f"%{search}%"
        query = query.filter(or_(User.display_name.ilike(pattern), User.email.ilike(pattern)))

    if visibility == "visible":
        query = query.filter(User.is_hidden.is_(False))
    elif visibility == "hidden":
        query = query.filter(User.is_hidden.is_(True))

    total = query.count()
    total_pages = max(1, math.ceil(total / page_size))

    if sort == "newest":
        query = query.order_by(User.created_at.desc(), User.id.desc())
    else:
        query = query.order_by(effective_best_expr.desc(), cur_expr.desc(), User.id.asc())

    rows = query.offset((page - 1) * page_size).limit(page_size).all()
    items = [
        AdminUserItem(
            id=u.id,
            display_name=u.display_name,
            email=u.email,
            is_hidden=u.is_hidden,
            current_streak=int(cur_streak or 0),
            best_streak=max(int(max_rec or 0), int(cur_streak or 0)),
            best_prize_money=compute_prize_money(max(int(max_rec or 0), int(cur_streak or 0))),
            created_at=u.created_at,
        )
        for u, cur_streak, max_rec in rows
    ]

    return AdminUsersPageResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
        stats=compute_admin_stats(db),
    )


@router.post("/users/batch-hide")
def batch_hide_users(
    body: AdminBatchHideRequest,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, int | bool]:
    updated = (
        db.query(User)
        .filter(User.id.in_(body.ids), User.is_guest.is_(False))
        .update({User.is_hidden: body.hidden}, synchronize_session=False)
    )
    db.commit()
    return {"updated": int(updated), "is_hidden": body.hidden}


@router.post("/streaks/batch-hide")
def batch_hide_streaks(
    body: AdminBatchHideRequest,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, int | bool]:
    updated = (
        db.query(RiskyDiceRecord)
        .filter(RiskyDiceRecord.id.in_(body.ids))
        .update({RiskyDiceRecord.is_hidden: body.hidden}, synchronize_session=False)
    )
    db.commit()
    return {"updated": int(updated), "is_hidden": body.hidden}


@router.post("/users/{user_id}/toggle-hide")
def toggle_hide_user(
    user_id: int,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="找不到該玩家")
    target.is_hidden = not target.is_hidden
    db.commit()
    return {"is_hidden": target.is_hidden}


@router.post("/streaks/{record_id}/toggle-hide")
def toggle_hide_streak(
    record_id: int,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    record = db.get(RiskyDiceRecord, record_id)
    if not record:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="找不到該筆連勝紀錄")
    record.is_hidden = not record.is_hidden
    db.commit()
    return {"is_hidden": record.is_hidden}


@router.post("/users/{user_id}/reset-streak")
def reset_user_streak(
    user_id: int,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="找不到該玩家")
    state = db.get(RiskyDiceState, user_id)
    if state is not None:
        state.current_streak = 0
        db.commit()
    return {"status": "ok"}


@router.delete("/streaks/{record_id}")
def delete_streak_record(
    record_id: int,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    record = db.get(RiskyDiceRecord, record_id)
    if not record:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="找不到該筆連勝紀錄")
    db.delete(record)
    db.commit()
    return {"status": "ok"}


@router.delete("/users/{user_id}")
def delete_user(
    user_id: int,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    if admin_user.id == user_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="無法刪除自己的管理員帳號")
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="找不到該玩家")
    db.delete(target)
    db.commit()
    return {"status": "ok"}


@router.delete("/guests")
def purge_guests(
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    guests = db.query(User).filter(User.is_guest.is_(True)).all()
    count = len(guests)
    for g in guests:
        db.delete(g)
    db.commit()
    return {"deleted_guests": count}
