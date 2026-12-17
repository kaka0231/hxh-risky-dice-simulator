from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import inspect, text

from .admin import router as admin_router
from .auth import router as auth_router
from .config import settings
from .database import Base, engine
from .events import router as events_router
from .game import router as game_router
from .leaderboard import router as leaderboard_router

DEFAULT_DEV_JWT_SECRET = "dev-change-this-secret-key-in-production"


def validate_production_security() -> None:
    """Prevent production PostgreSQL deployments from running with the public default JWT secret."""
    is_postgres = settings.sqlalchemy_database_url.startswith("postgresql")
    if is_postgres and settings.jwt_secret == DEFAULT_DEV_JWT_SECRET:
        raise RuntimeError("Production deployment must set a strong JWT_SECRET environment variable.")


def ensure_schema_columns() -> None:
    """Safely ensure shared `users` and `risky_dice_*` columns exist (SQLite & PostgreSQL)."""
    inspector = inspect(engine)
    table_names = set(inspector.get_table_names())
    if "users" in table_names:
        columns = {col["name"] for col in inspector.get_columns("users")}
        with engine.begin() as conn:
            if "email" not in columns:
                conn.execute(text("ALTER TABLE users ADD COLUMN email VARCHAR(255)"))
            if "email_verified" not in columns:
                conn.execute(text("ALTER TABLE users ADD COLUMN email_verified BOOLEAN NOT NULL DEFAULT FALSE"))
                conn.execute(text("UPDATE users SET email_verified = TRUE WHERE google_sub IS NOT NULL"))
            if "is_hidden" not in columns:
                conn.execute(text("ALTER TABLE users ADD COLUMN is_hidden BOOLEAN NOT NULL DEFAULT FALSE"))
            if "github_id" not in columns:
                conn.execute(text("ALTER TABLE users ADD COLUMN github_id VARCHAR(64)"))
                conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_github_id ON users (github_id)"))
            if "discord_id" not in columns:
                conn.execute(text("ALTER TABLE users ADD COLUMN discord_id VARCHAR(64)"))
                conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_discord_id ON users (discord_id)"))
            if "username" not in columns:
                conn.execute(text("ALTER TABLE users ADD COLUMN username VARCHAR(64)"))
                conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_username ON users (username)"))
            if "password_hash" not in columns:
                conn.execute(text("ALTER TABLE users ADD COLUMN password_hash VARCHAR(256)"))
    if "risky_dice_records" in table_names:
        columns = {col["name"] for col in inspector.get_columns("risky_dice_records")}
        if "is_hidden" not in columns:
            with engine.begin() as conn:
                conn.execute(
                    text("ALTER TABLE risky_dice_records ADD COLUMN is_hidden BOOLEAN NOT NULL DEFAULT FALSE")
                )


@asynccontextmanager
async def lifespan(_: FastAPI):
    validate_production_security()
    Base.metadata.create_all(bind=engine)
    ensure_schema_columns()
    yield


app = FastAPI(
    title="HUNTER×HUNTER G.I. No.025 風險骰子模擬器 API",
    description="Greed Island No.025 Risky Dice Backend (Shared Account DB with Moon Blocks)",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=r"https://.*risky-dice.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(game_router)
app.include_router(leaderboard_router)
app.include_router(admin_router)
app.include_router(events_router)


@app.get("/api/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}
