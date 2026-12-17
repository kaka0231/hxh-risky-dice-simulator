import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone

import requests as http_requests
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
from jose import JWTError, jwt
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from .config import settings
from .database import get_db
from .models import RiskyDiceLog, RiskyDiceRecord, RiskyDiceState, User, compute_prize_money
from .ratelimit import SlidingWindowRateLimiter, get_client_ip
from .schemas import (
    AuthProvidersResponse,
    AuthResponse,
    ChangePasswordRequest,
    GoogleLoginRequest,
    GuestLoginRequest,
    OAuthCodeLoginRequest,
    PasswordLoginRequest,
    RegisterRequest,
    UpdateNameRequest,
    UserPublic,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])
security = HTTPBearer(auto_error=False)

login_rate_limiter = SlidingWindowRateLimiter(max_requests=15, window_seconds=60)
register_rate_limiter = SlidingWindowRateLimiter(max_requests=10, window_seconds=300)
guest_rate_limiter = SlidingWindowRateLimiter(max_requests=15, window_seconds=300)


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1)
    return f"scrypt${salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str | None) -> bool:
    if not stored_hash or not stored_hash.startswith("scrypt$"):
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3:
        return False
    _, salt, expected_hex = parts
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1)
    return hmac.compare_digest(dk.hex(), expected_hex)


def create_access_token(user_id: int) -> str:
    expire = datetime.now(timezone.utc) + timedelta(minutes=settings.jwt_expire_minutes)
    payload = {"sub": str(user_id), "exp": expire}
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_user_id_from_token(token: str | None) -> int | None:
    if not token:
        return None
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
        return int(payload.get("sub", ""))
    except (JWTError, ValueError):
        return None


def get_or_create_dice_state(db: Session, user_id: int) -> RiskyDiceState:
    state = db.get(RiskyDiceState, user_id)
    if state is None:
        state = RiskyDiceState(user_id=user_id, current_streak=0)
        db.add(state)
        db.flush()
    return state


def get_user_best_streak(db: Session, user_id: int, current_streak: int) -> int:
    recorded_max = (
        db.query(func.max(RiskyDiceRecord.streak_count))
        .filter(RiskyDiceRecord.user_id == user_id)
        .scalar()
        or 0
    )
    return max(int(recorded_max), current_streak)


def is_user_admin(user: User) -> bool:
    """Grant admin privileges ONLY to non-guest accounts with a verified email in ADMIN_EMAILS."""
    return bool(
        not user.is_guest
        and user.email_verified
        and user.email
        and user.email.lower() in settings.admin_email_set
    )


def to_user_public(db: Session, user: User) -> UserPublic:
    state = db.get(RiskyDiceState, user.id)
    current_streak = state.current_streak if state is not None else 0
    best_streak = get_user_best_streak(db, user.id, current_streak)
    return UserPublic(
        id=user.id,
        display_name=user.display_name,
        is_guest=user.is_guest,
        is_admin=is_user_admin(user),
        has_password=bool(user.password_hash),
        avatar_url=user.avatar_url,
        current_streak=current_streak,
        best_streak=best_streak,
        current_prize_money=compute_prize_money(current_streak),
        best_prize_money=compute_prize_money(best_streak),
    )


def merge_guest_into_user(db: Session, target_user: User, merge_guest_token: str | None) -> int:
    """Transfer a guest's Risky Dice logs, records, and active streak to a logged-in account."""
    guest_id = decode_user_id_from_token(merge_guest_token)
    if not guest_id or guest_id == target_user.id:
        return 0

    guest = db.get(User, guest_id)
    if not guest or not guest.is_guest:
        return 0

    moved_streaks = (
        db.query(RiskyDiceRecord)
        .filter(RiskyDiceRecord.user_id == guest.id)
        .update({RiskyDiceRecord.user_id: target_user.id}, synchronize_session=False)
    )
    moved_logs = (
        db.query(RiskyDiceLog)
        .filter(RiskyDiceLog.user_id == guest.id)
        .update({RiskyDiceLog.user_id: target_user.id}, synchronize_session=False)
    )

    guest_state = db.get(RiskyDiceState, guest.id)
    adopted_active = 0
    if guest_state and guest_state.current_streak > 0:
        target_state = get_or_create_dice_state(db, target_user.id)
        if guest_state.current_streak > target_state.current_streak:
            if target_state.current_streak > 0:
                db.add(
                    RiskyDiceRecord(
                        user_id=target_user.id,
                        streak_count=target_state.current_streak,
                        wish_text=target_state.current_wish,
                        ended_by="merged",
                        achieved_at=target_state.current_streak_updated_at or datetime.now(timezone.utc),
                    )
                )
            target_state.current_streak = guest_state.current_streak
            target_state.current_streak_updated_at = guest_state.current_streak_updated_at or datetime.now(timezone.utc)
            if guest_state.current_wish and not target_state.current_wish:
                target_state.current_wish = guest_state.current_wish
            adopted_active = 1
        db.delete(guest_state)

    db.delete(guest)
    db.commit()
    db.refresh(target_user)
    return int(moved_streaks + moved_logs + adopted_active)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
    db: Session = Depends(get_db),
) -> User:
    if not credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="請先登入或使用訪客模式")

    user_id = decode_user_id_from_token(credentials.credentials)
    if user_id is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="登入憑證無效或已過期")

    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="找不到使用者")
    return user


def get_optional_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
    db: Session = Depends(get_db),
) -> User | None:
    if not credentials:
        return None
    user_id = decode_user_id_from_token(credentials.credentials)
    return db.get(User, user_id) if user_id is not None else None


@router.get("/providers", response_model=AuthProvidersResponse)
def get_auth_providers() -> AuthProvidersResponse:
    return AuthProvidersResponse(
        google_enabled=bool(settings.google_client_id),
        github_client_id=settings.github_client_id or None,
        discord_client_id=settings.discord_client_id or None,
    )


@router.post("/guest", response_model=AuthResponse)
def guest_login(
    body: GuestLoginRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> AuthResponse:
    guest_rate_limiter.check(get_client_ip(request), detail="建立訪客過於頻繁，請稍後再試")

    name = body.display_name.strip()
    if not name:
        name = f"G.I. 玩家 #{secrets.randbelow(9000) + 1000}"

    user = User(display_name=name, is_guest=True, email_verified=False)
    db.add(user)
    db.flush()
    db.add(RiskyDiceState(user_id=user.id, current_streak=0))
    db.commit()
    db.refresh(user)

    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=to_user_public(db, user))


@router.post("/register", response_model=AuthResponse)
def register_with_password(
    body: RegisterRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> AuthResponse:
    register_rate_limiter.check(get_client_ip(request), detail="註冊過於頻繁，請稍後再試")

    raw_account = body.account.strip().lower()
    if not raw_account or " " in raw_account:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="帳號或 Email 不能包含空白")

    is_email = "@" in raw_account
    existing = (
        db.query(User)
        .filter(
            User.is_guest.is_(False),
            or_(User.username == raw_account, User.email == raw_account),
        )
        .first()
    )
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="此帳號或 Email 已被註冊，請直接登入")

    display_name = body.display_name.strip() or (raw_account.split("@")[0] if is_email else raw_account)
    user = User(
        username=raw_account,
        email=raw_account if is_email else None,
        email_verified=False,
        password_hash=hash_password(body.password),
        is_guest=False,
        display_name=display_name[:32],
    )
    db.add(user)
    db.flush()
    db.add(RiskyDiceState(user_id=user.id, current_streak=0))
    db.commit()
    db.refresh(user)

    merged = merge_guest_into_user(db, user, body.merge_guest_token)
    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=to_user_public(db, user), merged_guest_records=merged)


@router.post("/login", response_model=AuthResponse)
def login_with_password(
    body: PasswordLoginRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> AuthResponse:
    login_rate_limiter.check(get_client_ip(request), detail="登入嘗試過於頻繁，請 1 分鐘後再試")

    raw_account = body.account.strip().lower()
    user = (
        db.query(User)
        .filter(
            User.is_guest.is_(False),
            or_(User.username == raw_account, User.email == raw_account),
        )
        .first()
    )
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="帳號或密碼錯誤")

    merged = merge_guest_into_user(db, user, body.merge_guest_token)
    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=to_user_public(db, user), merged_guest_records=merged)


@router.post("/google", response_model=AuthResponse)
def google_login(body: GoogleLoginRequest, db: Session = Depends(get_db)) -> AuthResponse:
    if not settings.google_client_id:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="後端尚未設定 GOOGLE_CLIENT_ID",
        )

    try:
        id_info = google_id_token.verify_oauth2_token(
            body.credential,
            google_requests.Request(),
            settings.google_client_id,
        )
    except ValueError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Google 登入驗證失敗")

    google_sub = id_info.get("sub")
    if not google_sub:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="無效的 Google 帳號資訊")

    display_name = (id_info.get("name") or id_info.get("email") or "Google 獵人")[:64]
    email = (id_info.get("email") or "").strip().lower() or None
    email_verified = bool(email and id_info.get("email_verified") is True)
    avatar_url = id_info.get("picture")

    user = db.query(User).filter(User.google_sub == google_sub).first()
    if not user:
        user = User(
            google_sub=google_sub,
            email=email,
            email_verified=email_verified,
            is_guest=False,
            display_name=display_name,
            avatar_url=avatar_url,
        )
        db.add(user)
    else:
        if email:
            user.email = email
            user.email_verified = email_verified
        if avatar_url:
            user.avatar_url = avatar_url

    db.commit()
    db.refresh(user)

    merged = merge_guest_into_user(db, user, body.merge_guest_token)
    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=to_user_public(db, user), merged_guest_records=merged)


@router.post("/github", response_model=AuthResponse)
def github_login(body: OAuthCodeLoginRequest, db: Session = Depends(get_db)) -> AuthResponse:
    if not settings.github_client_id or not settings.github_client_secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="後端尚未設定 GitHub OAuth (GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET)",
        )

    token_res = http_requests.post(
        "https://github.com/login/oauth/access_token",
        headers={"Accept": "application/json"},
        json={
            "client_id": settings.github_client_id,
            "client_secret": settings.github_client_secret,
            "code": body.code,
            "redirect_uri": body.redirect_uri,
        },
        timeout=15,
    )
    if not token_res.ok:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="GitHub 授權交換失敗")

    gh_token = token_res.json().get("access_token")
    if not gh_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="GitHub 授權碼無效或已過期")

    profile_res = http_requests.get(
        "https://api.github.com/user",
        headers={"Authorization": f"Bearer {gh_token}", "Accept": "application/json"},
        timeout=15,
    )
    if not profile_res.ok:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="無法讀取 GitHub 用戶資訊")

    profile = profile_res.json()
    github_id = str(profile.get("id") or "")
    if not github_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="無效的 GitHub 帳號")

    email: str | None = None
    email_verified = False
    emails_res = http_requests.get(
        "https://api.github.com/user/emails",
        headers={"Authorization": f"Bearer {gh_token}", "Accept": "application/json"},
        timeout=10,
    )
    if emails_res.ok and isinstance(emails_res.json(), list):
        for entry in emails_res.json():
            if entry.get("primary") and entry.get("verified") and entry.get("email"):
                email = str(entry["email"]).strip().lower()
                email_verified = True
                break
    if not email and profile.get("email"):
        email = str(profile["email"]).strip().lower()

    display_name = (profile.get("name") or profile.get("login") or "GitHub 獵人")[:64]
    avatar_url = profile.get("avatar_url")

    user = db.query(User).filter(User.github_id == github_id).first()
    if not user:
        user = User(
            github_id=github_id,
            email=email,
            email_verified=email_verified,
            is_guest=False,
            display_name=display_name,
            avatar_url=avatar_url,
        )
        db.add(user)
    else:
        if email:
            user.email = email
            user.email_verified = email_verified
        if avatar_url:
            user.avatar_url = avatar_url

    db.commit()
    db.refresh(user)

    merged = merge_guest_into_user(db, user, body.merge_guest_token)
    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=to_user_public(db, user), merged_guest_records=merged)


@router.post("/discord", response_model=AuthResponse)
def discord_login(body: OAuthCodeLoginRequest, db: Session = Depends(get_db)) -> AuthResponse:
    if not settings.discord_client_id or not settings.discord_client_secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="後端尚未設定 Discord OAuth (DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET)",
        )

    token_res = http_requests.post(
        "https://discord.com/api/oauth2/token",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        data={
            "client_id": settings.discord_client_id,
            "client_secret": settings.discord_client_secret,
            "grant_type": "authorization_code",
            "code": body.code,
            "redirect_uri": body.redirect_uri,
        },
        timeout=15,
    )
    if not token_res.ok:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Discord 授權交換失敗")

    dc_token = token_res.json().get("access_token")
    if not dc_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Discord 授權碼無效或已過期")

    profile_res = http_requests.get(
        "https://discord.com/api/users/@me",
        headers={"Authorization": f"Bearer {dc_token}"},
        timeout=15,
    )
    if not profile_res.ok:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="無法讀取 Discord 用戶資訊")

    profile = profile_res.json()
    discord_id = str(profile.get("id") or "")
    if not discord_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="無效的 Discord 帳號")

    display_name = (profile.get("global_name") or profile.get("username") or "Discord 獵人")[:64]
    raw_email = (profile.get("email") or "").strip().lower() or None
    email_verified = bool(raw_email and profile.get("verified") is True)
    email = raw_email if email_verified else None
    avatar_hash = profile.get("avatar")
    avatar_url = f"https://cdn.discordapp.com/avatars/{discord_id}/{avatar_hash}.png" if avatar_hash else None

    user = db.query(User).filter(User.discord_id == discord_id).first()
    if not user:
        user = User(
            discord_id=discord_id,
            email=email,
            email_verified=email_verified,
            is_guest=False,
            display_name=display_name,
            avatar_url=avatar_url,
        )
        db.add(user)
    else:
        if email:
            user.email = email
            user.email_verified = email_verified
        if avatar_url:
            user.avatar_url = avatar_url

    db.commit()
    db.refresh(user)

    merged = merge_guest_into_user(db, user, body.merge_guest_token)
    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=to_user_public(db, user), merged_guest_records=merged)


@router.get("/me", response_model=UserPublic)
def get_me(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> UserPublic:
    return to_user_public(db, user)


@router.patch("/me", response_model=UserPublic)
def update_my_name(
    body: UpdateNameRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserPublic:
    new_name = body.display_name.strip()
    if not new_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="暱稱不能為空白")
    user.display_name = new_name[:32]
    db.commit()
    db.refresh(user)
    return to_user_public(db, user)


@router.post("/change-password")
def change_password(
    body: ChangePasswordRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    if user.is_guest or not user.password_hash:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="此帳號未設定密碼，請使用原本的第三方方式登入")
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="目前密碼錯誤")
    if body.current_password == body.new_password:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="新密碼不能與目前密碼相同")
    user.password_hash = hash_password(body.new_password)
    db.commit()
    return {"status": "ok"}
