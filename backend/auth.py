import os
from datetime import datetime, timedelta, timezone
from typing import Optional

import bcrypt as _bcrypt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from jose import JWTError, jwt
from sqlalchemy import text

_DEFAULT_KEY = "changeme-insecure-key"
SECRET_KEY   = os.getenv("SECRET_KEY", _DEFAULT_KEY)
if SECRET_KEY == _DEFAULT_KEY:
    import warnings
    warnings.warn(
        "[AUTH] SECRET_KEY menggunakan nilai default yang tidak aman. "
        "Set SECRET_KEY di .env sebelum deploy ke production!",
        stacklevel=1
    )
ALGORITHM   = "HS256"
TOKEN_HOURS = 12

bearer = HTTPBearer(auto_error=False)


def hash_password(plain: str) -> str:
    return _bcrypt.hashpw(plain.encode(), _bcrypt.gensalt()).decode()


def verify_password(plain: str, hashed: str) -> bool:
    return _bcrypt.checkpw(plain.encode(), hashed.encode())


def create_token(username: str, role: str) -> str:
    exp = datetime.now(timezone.utc) + timedelta(hours=TOKEN_HOURS)
    return jwt.encode({"sub": username, "role": role, "exp": exp}, SECRET_KEY, algorithm=ALGORITHM)


def decode_token(token: str) -> dict:
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except JWTError:
        return {}


import hashlib as _hashlib

def _token_hash(token: str) -> str:
    return _hashlib.sha256(token.encode()).hexdigest()

async def revoke_token(token: str):
    """Masukkan token ke blacklist sampai waktu expiry-nya."""
    payload = decode_token(token)
    if not payload:
        return
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    exp = payload.get("exp")
    if not exp:
        return
    from datetime import datetime, timezone
    expires_at = datetime.fromtimestamp(exp, tz=timezone.utc)
    async with AsyncSessionLocal() as s:
        await s.execute(
            text("INSERT INTO token_blacklist(token_hash, expires_at) VALUES(:h,:e) "
                 "ON CONFLICT DO NOTHING"),
            {"h": _token_hash(token), "e": expires_at}
        )
        # Sekalian hapus token yang sudah expired
        await s.execute(text("DELETE FROM token_blacklist WHERE expires_at < NOW()"))
        await s.commit()

async def _is_token_revoked(token: str) -> bool:
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as s:
        row = (await s.execute(
            text("SELECT 1 FROM token_blacklist WHERE token_hash=:h AND expires_at > NOW()"),
            {"h": _token_hash(token)}
        )).fetchone()
    return row is not None

async def get_current_user(creds: Optional[HTTPAuthorizationCredentials] = Depends(bearer)):
    if not creds:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token diperlukan")
    payload = decode_token(creds.credentials)
    if not payload.get("sub"):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token tidak valid atau expired")
    if await _is_token_revoked(creds.credentials):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token sudah tidak aktif")
    return {"username": payload["sub"], "role": payload.get("role", "supervisor")}


ROLE_LEVEL = {"supervisor": 1, "superadmin": 2}

def require_superadmin(user=Depends(get_current_user)):
    if user["role"] != "superadmin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Hanya superadmin yang bisa akses")
    return user


# ── User DB helpers ───────────────────────────────────────────────────────────

async def get_user(username: str) -> Optional[dict]:
    from db.models import AsyncSessionLocal
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT id, username, password_hash, role, perm_overrides FROM users WHERE username=:u"),
            {"u": username}
        )
        row = result.fetchone()
        if not row:
            return None
        d = dict(row._mapping)
        d["perm_overrides"] = d.get("perm_overrides") or {}
        return d


async def create_user(username: str, password: str, role: str = "supervisor") -> dict:
    from db.models import AsyncSessionLocal
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("INSERT INTO users(username, password_hash, role) VALUES(:u,:p,:r) "
                 "ON CONFLICT(username) DO NOTHING"),
            {"u": username, "p": hash_password(password), "r": role}
        )
        await session.commit()
    return await get_user(username)


async def seed_admin():
    """Buat akun superadmin default jika belum ada user sama sekali."""
    from db.models import AsyncSessionLocal
    async with AsyncSessionLocal() as session:
        result = await session.execute(text("SELECT COUNT(*) FROM users"))
        count = result.scalar()
    if count == 0:
        await create_user("admin", "admin123", "superadmin")
        print("[AUTH] Default superadmin created: admin / admin123")
