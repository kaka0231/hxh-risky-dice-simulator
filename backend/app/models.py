from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def compute_prize_money(streak: int) -> str:
    """Risky Dice No.025 doubling rule: start at $1, multiply by 2 on every Daji ($2^n)."""
    safe_streak = max(0, int(streak))
    return str(1 << safe_streak)


class User(Base):
    """Shared player account table (compatible with Taiwan_Moon_Blocks_Simulator).

    IMPORTANT: Risky Dice NEVER modifies `current_streak`, `current_wish`, or
    `current_streak_updated_at` on this shared table (those belong to Moon Blocks).
    Risky Dice stores its own per-user state in `risky_dice_states`.
    """

    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    google_sub: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True, index=True)
    github_id: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True, index=True)
    discord_id: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True, index=True)
    username: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True, index=True)
    password_hash: Mapped[str | None] = mapped_column(String(256), nullable=True)
    email: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    email_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_guest: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_hidden: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    display_name: Mapped[str] = mapped_column(String(64), nullable=False)
    avatar_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    # Moon Blocks columns preserved for schema compatibility on shared PostgreSQL DB
    current_streak: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    current_wish: Mapped[str | None] = mapped_column(String(200), nullable=True)
    current_streak_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)

    risky_dice_state: Mapped["RiskyDiceState | None"] = relationship(
        back_populates="user", uselist=False, cascade="all, delete-orphan"
    )
    risky_dice_records: Mapped[list["RiskyDiceRecord"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    risky_dice_logs: Mapped[list["RiskyDiceLog"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class RiskyDiceState(Base):
    """Per-user active Risky Dice No.025 streak state (isolated from Moon Blocks)."""

    __tablename__ = "risky_dice_states"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    current_streak: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    current_wish: Mapped[str | None] = mapped_column(String(200), nullable=True)
    current_streak_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    user: Mapped["User"] = relationship(back_populates="risky_dice_state")


class RiskyDiceRecord(Base):
    """Completed Risky Dice survival run recorded when a player rolls Daxiong (death)."""

    __tablename__ = "risky_dice_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    streak_count: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    wish_text: Mapped[str | None] = mapped_column(String(200), nullable=True)
    ended_by: Mapped[str] = mapped_column(String(16), nullable=False)  # daxiong | merged
    is_hidden: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    achieved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False, index=True)

    user: Mapped["User"] = relationship(back_populates="risky_dice_records")


class RiskyDiceLog(Base):
    """Individual Risky Dice roll audit log for personal history."""

    __tablename__ = "risky_dice_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    result: Mapped[str] = mapped_column(String(16), nullable=False)  # daji | daxiong
    streak_after: Mapped[int] = mapped_column(Integer, nullable=False)
    wish_text: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False, index=True)

    user: Mapped["User"] = relationship(back_populates="risky_dice_logs")
