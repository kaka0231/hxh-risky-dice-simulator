from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

RollOutcome = Literal["daji", "daxiong"]
LeaderboardPeriod = Literal["daily", "weekly", "all_time"]


class UserPublic(BaseModel):
    id: int
    display_name: str
    is_guest: bool
    is_admin: bool = False
    has_password: bool = False
    avatar_url: str | None = None
    current_streak: int = 0
    best_streak: int = 0
    current_prize_money: str = "1"
    best_prize_money: str = "1"

    model_config = {"from_attributes": True}


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserPublic
    merged_guest_records: int = 0


class AuthProvidersResponse(BaseModel):
    google_enabled: bool
    github_client_id: str | None = None
    discord_client_id: str | None = None


class GuestLoginRequest(BaseModel):
    display_name: str = Field(default="", max_length=32)


class UpdateNameRequest(BaseModel):
    display_name: str = Field(..., min_length=1, max_length=32)


class GoogleLoginRequest(BaseModel):
    credential: str = Field(..., min_length=10)
    merge_guest_token: str | None = None


class RegisterRequest(BaseModel):
    account: str = Field(..., min_length=3, max_length=64)
    password: str = Field(..., min_length=6, max_length=128)
    display_name: str = Field(default="", max_length=32)
    merge_guest_token: str | None = None


class PasswordLoginRequest(BaseModel):
    account: str = Field(..., min_length=3, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)
    merge_guest_token: str | None = None


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=6, max_length=128)


class OAuthCodeLoginRequest(BaseModel):
    code: str = Field(..., min_length=4)
    redirect_uri: str = Field(..., min_length=8, max_length=512)
    merge_guest_token: str | None = None


class RollRequest(BaseModel):
    wish_text: str | None = Field(default=None, max_length=200)


class RollResponse(BaseModel):
    result: RollOutcome
    result_label: str
    meaning: str
    is_dead: bool = False
    current_streak: int
    prize_money: str
    ended_streak: int | None = None
    ended_prize_money: str | None = None
    is_new_personal_best: bool = False
    best_streak: int
    best_prize_money: str
    wish_text: str | None = None
    created_at: datetime


class RollLogItem(BaseModel):
    id: int
    result: RollOutcome
    streak_after: int
    prize_money_after: str
    wish_text: str | None = None
    created_at: datetime


class StreakRecordItem(BaseModel):
    id: int
    streak_count: int
    prize_money: str
    wish_text: str | None = None
    ended_by: str
    achieved_at: datetime


class PersonalRollStats(BaseModel):
    total_rolls: int = 0
    daji_count: int = 0
    daxiong_count: int = 0


class GameHistoryResponse(BaseModel):
    recent_rolls: list[RollLogItem]
    top_streaks: list[StreakRecordItem]
    stats: PersonalRollStats


class LeaderboardEntry(BaseModel):
    rank: int
    user_id: int
    display_name: str
    avatar_url: str | None = None
    is_guest: bool
    best_streak: int
    best_prize_money: str
    is_active_streak: bool = False
    achieved_at: datetime


class LeaderboardResponse(BaseModel):
    period: LeaderboardPeriod
    period_label: str
    timezone: str = "Asia/Taipei (UTC+8)"
    entries: list[LeaderboardEntry]
    my_rank: LeaderboardEntry | None = None


class AdminUserItem(BaseModel):
    id: int
    display_name: str
    email: str | None = None
    is_hidden: bool = False
    current_streak: int
    best_streak: int
    best_prize_money: str
    created_at: datetime


class AdminStreakItem(BaseModel):
    id: int
    user_id: int
    display_name: str
    email: str | None = None
    user_hidden: bool = False
    is_hidden: bool = False
    streak_count: int
    prize_money: str
    wish_text: str | None = None
    ended_by: str
    achieved_at: datetime


class AdminStats(BaseModel):
    registered_users: int
    registered_streaks: int
    guest_users: int
    guest_streaks: int
    hidden_users: int
    hidden_streaks: int


class AdminStreaksPageResponse(BaseModel):
    items: list[AdminStreakItem]
    total: int
    page: int
    page_size: int
    total_pages: int
    stats: AdminStats


class AdminUsersPageResponse(BaseModel):
    items: list[AdminUserItem]
    total: int
    page: int
    page_size: int
    total_pages: int
    stats: AdminStats


class AdminBatchHideRequest(BaseModel):
    ids: list[int] = Field(..., min_length=1, max_length=200)
    hidden: bool
