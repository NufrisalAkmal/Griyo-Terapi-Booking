import os
import httpx
from fastapi import APIRouter, HTTPException, Depends, Request
from slowapi import Limiter
from slowapi.util import get_remote_address

limiter = Limiter(key_func=get_remote_address)
from pydantic import BaseModel
from auth import (
    verify_password, create_token, get_user,
    get_current_user, require_superadmin,
    create_user, hash_password, bearer, revoke_token
)
from permissions import FEATURES, get_effective_permissions
from sqlalchemy import text

auth_router = APIRouter(prefix="/auth")

ENVIRONMENT      = os.getenv("ENVIRONMENT", "local")
RECAPTCHA_SECRET = os.getenv("RECAPTCHA_SECRET_KEY", "")
RECAPTCHA_VERIFY = "https://www.google.com/recaptcha/api/siteverify"


async def verify_recaptcha(token: str) -> bool:
    if ENVIRONMENT != "production" or not RECAPTCHA_SECRET:
        return True
    async with httpx.AsyncClient() as client:
        res  = await client.post(RECAPTCHA_VERIFY, data={"secret": RECAPTCHA_SECRET, "response": token})
        return res.json().get("success", False)


class LoginRequest(BaseModel):
    username:        str
    password:        str
    recaptcha_token: str | None = None


class CreateUserRequest(BaseModel):
    username: str
    password: str


class ChangePasswordRequest(BaseModel):
    old_password: str
    new_password: str


@auth_router.get("/config")
async def get_config():
    return {"recaptcha_enabled": ENVIRONMENT == "production"}


@auth_router.post("/login")
@limiter.limit("10/minute")
async def login(request: Request, body: LoginRequest):
    if not await verify_recaptcha(body.recaptcha_token or ""):
        raise HTTPException(status_code=400, detail="Verifikasi reCAPTCHA gagal")
    user = await get_user(body.username)
    if not user or not verify_password(body.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Username atau password salah")
    token = create_token(user["username"], user["role"])
    return {
        "access_token": token,
        "token_type":   "bearer",
        "username":     user["username"],
        "role":         user["role"],
        "permissions":  get_effective_permissions(user["role"], user.get("perm_overrides") or {}),
    }


@auth_router.get("/me")
async def me(user=Depends(get_current_user)):
    db_user = await get_user(user["username"])
    overrides = (db_user or {}).get("perm_overrides") or {}
    return {**user, "permissions": get_effective_permissions(user["role"], overrides)}


@auth_router.get("/features")
async def list_features(_=Depends(get_current_user)):
    return {"features": FEATURES}


@auth_router.post("/logout")
async def logout(creds=Depends(get_current_user), raw_creds=Depends(bearer)):
    if raw_creds:
        await revoke_token(raw_creds.credentials)
    return {"status": "logged_out"}


# ── User management — superadmin only ────────────────────────────────────────

@auth_router.get("/users")
async def list_users(_=Depends(require_superadmin)):
    from db.models import AsyncSessionLocal
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT id, username, role, perm_overrides, created_at FROM users "
                 "WHERE role != 'superadmin' ORDER BY id")
        )
        rows = []
        for r in result.fetchall():
            d = dict(r._mapping)
            overrides = d.get("perm_overrides") or {}
            d["perm_overrides"] = overrides
            d["permissions"] = get_effective_permissions(d["role"], overrides)
            rows.append(d)
        return {"users": rows}


@auth_router.post("/users")
async def add_user(body: CreateUserRequest, _=Depends(require_superadmin)):
    if len(body.password) < 6:
        raise HTTPException(status_code=400, detail="Password minimal 6 karakter")
    if await get_user(body.username):
        raise HTTPException(status_code=400, detail="Username sudah dipakai")
    new_user = await create_user(body.username, body.password, "supervisor")
    return {"id": new_user["id"], "username": new_user["username"], "role": new_user["role"]}


@auth_router.delete("/users/{username}")
async def delete_user(username: str, user=Depends(require_superadmin)):
    if username == user["username"]:
        raise HTTPException(status_code=400, detail="Tidak bisa hapus akun sendiri")
    target = await get_user(username)
    if not target:
        raise HTTPException(status_code=404, detail="User tidak ditemukan")
    if target["role"] == "superadmin":
        raise HTTPException(status_code=403, detail="Tidak bisa hapus superadmin")
    from db.models import AsyncSessionLocal
    async with AsyncSessionLocal() as session:
        await session.execute(text("DELETE FROM users WHERE username=:u"), {"u": username})
        await session.commit()
    return {"status": "deleted"}


class ResetPasswordRequest(BaseModel):
    new_password: str


@auth_router.post("/users/{username}/reset-password")
async def reset_user_password(username: str, body: ResetPasswordRequest, admin=Depends(require_superadmin)):
    if len(body.new_password) < 6:
        raise HTTPException(status_code=400, detail="Password minimal 6 karakter")
    target = await get_user(username)
    if not target:
        raise HTTPException(status_code=404, detail="User tidak ditemukan")
    if target["role"] == "superadmin":
        raise HTTPException(status_code=403, detail="Tidak bisa reset password superadmin")
    from db.models import AsyncSessionLocal
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("UPDATE users SET password_hash=:h WHERE username=:u"),
            {"h": hash_password(body.new_password), "u": username}
        )
        await session.commit()
    return {"status": "password reset", "username": username}


class PermissionsRequest(BaseModel):
    overrides: dict  # { "conversations": True, "settings": False, ... }


@auth_router.patch("/users/{username}/permissions")
async def update_user_permissions(username: str, body: PermissionsRequest, admin=Depends(require_superadmin)):
    target = await get_user(username)
    if not target:
        raise HTTPException(status_code=404, detail="User tidak ditemukan")
    if target["role"] == "superadmin":
        raise HTTPException(status_code=403, detail="Tidak bisa ubah permissions superadmin")
    valid_keys = {f["key"] for f in FEATURES}
    clean = {k: bool(v) for k, v in body.overrides.items() if k in valid_keys}
    from db.models import AsyncSessionLocal
    import json
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("UPDATE users SET perm_overrides=:p WHERE username=:u"),
            {"p": json.dumps(clean), "u": username},
        )
        await session.commit()
    return {"username": username, "perm_overrides": clean,
            "permissions": get_effective_permissions(target["role"], clean)}


@auth_router.post("/users/reset-all-permissions")
async def reset_all_permissions(admin=Depends(require_superadmin)):
    """Reset perm_overrides semua non-superadmin ke {} (kosong = semua False)."""
    from db.models import AsyncSessionLocal
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("UPDATE users SET perm_overrides='{}' WHERE role != 'superadmin'")
        )
        await session.commit()
    return {"status": "ok", "affected": result.rowcount}


@auth_router.post("/change-password")
async def change_password(body: ChangePasswordRequest, user=Depends(get_current_user)):
    db_user = await get_user(user["username"])
    if not verify_password(body.old_password, db_user["password_hash"]):
        raise HTTPException(status_code=400, detail="Password lama salah")
    if len(body.new_password) < 6:
        raise HTTPException(status_code=400, detail="Password minimal 6 karakter")
    from db.models import AsyncSessionLocal
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("UPDATE users SET password_hash=:h WHERE username=:u"),
            {"h": hash_password(body.new_password), "u": user["username"]}
        )
        await session.commit()
    return {"status": "password updated"}
