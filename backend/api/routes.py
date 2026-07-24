import asyncio
import os as _os
import re as _re
from fastapi import APIRouter, HTTPException, UploadFile, File, Form, Depends, Header
from auth import get_current_user, require_superadmin

_auth = Depends(get_current_user)

_WEBHOOK_SECRET = _os.getenv("WEBHOOK_SECRET", "")

async def _verify_webhook(x_webhook_secret: str | None = Header(default=None)):
    if not _WEBHOOK_SECRET:
        return  # secret belum dikonfigurasi — skip (backward compat)
    if x_webhook_secret != _WEBHOOK_SECRET:
        raise HTTPException(401, "Webhook secret tidak valid")
from pydantic import BaseModel
from db.models import (
    save_message, get_settings, get_global_setting,
    set_ai_toggle, fetch_conversation, fetch_customer,
    create_approval_request, process_approval,
    generate_report, insert_log, get_settings_cached,
)
from api.websocket import broadcast_new_message

router = APIRouter()


from pydantic import field_validator
from datetime import datetime as dt

class IncomingMessage(BaseModel):
    device_id:    str
    phone_number: str
    message:      str
    timestamp:    str
    type:         str = "text"
    media_url:    str | None = None
    contact_name: str | None = None

    @field_validator('phone_number')
    @classmethod
    def phone_not_empty(cls, v):
        if not v or len(v.strip()) < 5:
            raise ValueError('phone_number tidak valid')
        return v.strip()


class OutgoingMessage(BaseModel):
    device_id:    str
    phone_number: str
    message:      str
    timestamp:    str
    direction:    str = "out"
    sender_type:  str = "human_cs"


class ToggleRequest(BaseModel):
    phone_number: str | None = None
    enabled:      bool = True


class ApprovalRequest(BaseModel):
    action:      str           # approve | edited | reject
    edited_text: str | None = None


class KBUploadRequest(BaseModel):
    source_name: str
    content:     str
    uploaded_by: str | None = None


class DeviceEvent(BaseModel):
    event:     str
    device_id: str
    reason:    str | None = None


# ── Webhook dari WA agent ─────────────────────────────────────────────────────

_SPAM_PATTERNS_META = [
    {"pattern": r"(slot|togel|judi|casino|poker|baccarat|betting|taruhan)\s*(online|terpercaya|gacor|4d|3d)",
     "label": "Kata judi + konteks", "contoh": "slot online, togel terpercaya, judi gacor"},
    {"pattern": r"daftar\s+situs\s+terpercaya",
     "label": "Frasa pendaftaran situs", "contoh": "daftar situs terpercaya"},
    {"pattern": r"situs\s+(slot|togel|judi|terpercaya|gacor)",
     "label": "Pola situs judi", "contoh": "situs slot, situs togel"},
    {"pattern": r"link\s+(alternatif|daftar|resmi)",
     "label": "Link alternatif/daftar", "contoh": "link alternatif, link daftar"},
    {"pattern": r"(bonus|free\s+chip|jackpot|maxwin)\s*(slot|togel|judi|gacor)",
     "label": "Bonus/jackpot judi", "contoh": "bonus slot, free chip judi, maxwin gacor"},
    {"pattern": r"(wd|withdraw|deposit)\s*(cepat|mudah|lancar)",
     "label": "Pola transaksi judi", "contoh": "wd cepat, withdraw mudah, deposit lancar"},
    {"pattern": r"\b(cerita|s|bit|tinyurl|rb|zr)\.cc\/\w+",
     "label": "URL pendek spam", "contoh": "cerita.cc/xxx, s.cc/xxx, bit.cc/xxx"},
    {"pattern": r"📌\s*\w+\d+\s*[-–]\s*\w+\.\w+\/\w+",
     "label": "Pola promosi dengan pin + URL", "contoh": "📌 MUMU86 – cerita.cc/xxx"},
]

_SPAM_PATTERNS = [_re.compile(m["pattern"], _re.I) for m in _SPAM_PATTERNS_META]

import time as _time
_kw_cache: list[str] = []
_kw_cache_ts: float  = 0.0
_KW_TTL = 60.0

async def _get_custom_keywords() -> list[str]:
    global _kw_cache, _kw_cache_ts
    if _time.monotonic() - _kw_cache_ts < _KW_TTL:
        return _kw_cache
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    try:
        async with AsyncSessionLocal() as s:
            r = await s.execute(text("SELECT keyword FROM spam_keywords"))
            _kw_cache    = [row.keyword for row in r.fetchall()]
            _kw_cache_ts = _time.monotonic()
            return _kw_cache
    except Exception:
        return _kw_cache  # return stale cache jika DB error


def _is_spam(text: str, custom_keywords: list[str] = None) -> bool:
    for pat in _SPAM_PATTERNS:
        if pat.search(text):
            return True
    if custom_keywords:
        tl = text.lower()
        for kw in custom_keywords:
            if kw and kw in tl:
                return True
    return False


async def _is_blocked(phone_number: str) -> bool:
    from db.models import AsyncSessionLocal
    from sqlalchemy import text as _t
    async with AsyncSessionLocal() as s:
        r = await s.execute(_t("SELECT 1 FROM blocked_numbers WHERE phone_number=:p"), {"p": phone_number})
        return r.fetchone() is not None


async def _save_token_usage(phone: str, usage: dict):
    """Update prompt_tokens + completion_tokens di baris ai_agent terbaru untuk nomor ini."""
    if not usage or (not usage.get("prompt_tokens") and not usage.get("completion_tokens")):
        return
    from db.models import AsyncSessionLocal
    from sqlalchemy import text as _t
    try:
        await asyncio.sleep(1.5)
        async with AsyncSessionLocal() as session:
            await session.execute(
                _t("UPDATE conversations SET prompt_tokens=:p, completion_tokens=:c "
                   "WHERE id = (SELECT id FROM conversations "
                   "WHERE phone_number=:ph AND direction='out' AND sender_type='ai_agent' "
                   "ORDER BY timestamp DESC LIMIT 1)"),
                {"p": usage["prompt_tokens"], "c": usage["completion_tokens"], "ph": phone}
            )
            await session.commit()
    except Exception:
        pass


async def _run_booking_bot(phone: str, message: str, device_id: str,
                            msg_type: str = "text", media_url: str | None = None):
    """Jalankan booking bot (state machine) untuk memproses pesan masuk."""
    from agent.booking_bot import process_message
    try:
        await process_message(phone, message, device_id, msg_type, media_url)
    except Exception as e:
        await insert_log("booking_bot_error", {"phone": phone, "error": str(e)})


async def _auto_block(phone_number: str, reason: str):
    from db.models import AsyncSessionLocal
    from sqlalchemy import text as _t
    async with AsyncSessionLocal() as s:
        await s.execute(
            _t("INSERT INTO blocked_numbers(phone_number, reason, blocked_by, blocked_at) "
               "VALUES(:p,:r,'system',NOW()) ON CONFLICT DO NOTHING"),
            {"p": phone_number, "r": reason[:200]}
        )
        await s.commit()


@router.post("/webhook/message", dependencies=[Depends(_verify_webhook)])
async def handle_incoming(payload: IncomingMessage):
    # Cek nomor diblokir sebelum proses apapun
    if await _is_blocked(payload.phone_number):
        await insert_log("blocked_message", {"phone": payload.phone_number, "reason": "blocked_number"})
        return {"status": "blocked"}

    # Deteksi spam/judi — cek pattern bawaan + keyword kustom
    _custom_kw = await _get_custom_keywords()
    if _is_spam(payload.message, _custom_kw):
        try:
            await save_message(
                payload.phone_number, payload.message, "in",
                payload.device_id, payload.timestamp,
                contact_name=payload.contact_name,
            )
        except Exception:
            pass
        await _auto_block(payload.phone_number, f"auto: spam/judi — {payload.message[:100]}")
        await insert_log("spam_blocked", {"phone": payload.phone_number, "preview": payload.message[:100]})
        try:
            await broadcast_new_message(payload.phone_number, payload.message, "in")
        except Exception:
            pass
        return {"status": "spam_blocked"}

    try:
        await save_message(
            payload.phone_number, payload.message, "in",
            payload.device_id, payload.timestamp,
            contact_name=payload.contact_name,
        )
    except Exception as e:
        await insert_log("save_message_error", {"phone": payload.phone_number, "error": str(e)})
        raise HTTPException(status_code=500, detail="Gagal menyimpan pesan")

    try:
        await broadcast_new_message(payload.phone_number, payload.message, "in")
    except Exception:
        pass

    device_banned = False
    device_is_otp = False
    try:
        from db.models import AsyncSessionLocal
        from sqlalchemy import text as _text
        async with AsyncSessionLocal() as _s:
            _row = await _s.execute(
                _text("SELECT status, is_otp_device FROM device_registry WHERE device_id=:d"),
                {"d": payload.device_id}
            )
            _dev = _row.fetchone()
            device_banned  = bool(_dev and _dev.status == "banned")
            device_is_otp  = bool(_dev and _dev.is_otp_device)
        if not device_banned and not device_is_otp:
            asyncio.create_task(_run_booking_bot(
                payload.phone_number, payload.message, payload.device_id,
                payload.type, payload.media_url
            ))
    except Exception as e:
        await insert_log("bot_dispatch_error", {"phone": payload.phone_number, "error": str(e)})

    return {"status": "received"}


class RevokePayload(BaseModel):
    device_id:    str
    phone_number: str
    message_body: str | None = None
    timestamp:    str | None = None


@router.post("/webhook/message-revoke", dependencies=[Depends(_verify_webhook)])
async def handle_message_revoke(payload: RevokePayload):
    """Pesan dihapus 'untuk semua' oleh pengirim — hapus dari DB atau tandai revoked."""
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    from datetime import datetime, timezone, timedelta

    try:
        # Hapus pesan yang cocok: nomor + konten + dalam window 2 menit dari timestamp
        ts_ref = None
        if payload.timestamp:
            try:
                ts_ref = datetime.fromisoformat(payload.timestamp.replace("Z", "+00:00"))
            except Exception:
                pass

        async with AsyncSessionLocal() as session:
            if payload.message_body and ts_ref:
                # Hapus berdasarkan konten + phone + window waktu
                await session.execute(text("""
                    DELETE FROM conversations
                    WHERE phone_number = :p
                      AND direction = 'in'
                      AND message = :m
                      AND timestamp BETWEEN :t1 AND :t2
                """), {
                    "p": payload.phone_number,
                    "m": payload.message_body,
                    "t1": ts_ref - timedelta(minutes=2),
                    "t2": ts_ref + timedelta(minutes=2),
                })
            elif payload.message_body:
                # Fallback: hapus berdasarkan konten + phone (tanpa window waktu, ambil terbaru)
                await session.execute(text("""
                    DELETE FROM conversations
                    WHERE id = (
                        SELECT id FROM conversations
                        WHERE phone_number = :p AND direction = 'in' AND message = :m
                        ORDER BY timestamp DESC LIMIT 1
                    )
                """), {"p": payload.phone_number, "m": payload.message_body})
            await session.commit()

        await insert_log("message_revoked", {
            "phone": payload.phone_number,
            "preview": (payload.message_body or "")[:80],
        })
    except Exception as e:
        await insert_log("revoke_error", {"phone": payload.phone_number, "error": str(e)})

    return {"status": "revoked"}


@router.post("/webhook/message-out", dependencies=[Depends(_verify_webhook)])
async def handle_outgoing(payload: OutgoingMessage):
    from db.models import AsyncSessionLocal
    from sqlalchemy import text as _t
    # Dedup: skip jika pesan identik sudah tersimpan dalam 5 detik terakhir
    # (tools.py save dengan metadata ai_agent lebih akurat — listener hanya backup untuk CS manual)
    async with AsyncSessionLocal() as s:
        exists = (await s.execute(
            _t("SELECT 1 FROM conversations "
               "WHERE phone_number=:p AND message=:m AND direction='out' "
               "AND timestamp >= NOW() - INTERVAL '5 seconds' LIMIT 1"),
            {"p": payload.phone_number, "m": payload.message}
        )).fetchone()
    if exists:
        return {"status": "duplicate_skipped"}

    await save_message(
        payload.phone_number, payload.message, "out",
        payload.device_id, payload.timestamp,
        sender_type=payload.sender_type,
        ai_handled=(payload.sender_type == "ai_agent"),
    )
    await broadcast_new_message(payload.phone_number, payload.message, "out")
    # CS reply manual → clear unhandled flag dan ai_unhandled log dalam satu session
    if payload.sender_type == "human_cs":
        async with AsyncSessionLocal() as s:
            await s.execute(
                _t("DELETE FROM agent_logs WHERE action_type='ai_unhandled' "
                   "AND details->>'phone_number'=:p"),
                {"p": payload.phone_number}
            )
            await s.commit()
    return {"status": "logged"}


class QRPayload(BaseModel):
    device_id: str
    qr_base64: str

    @field_validator('qr_base64')
    @classmethod
    def validate_qr_size(cls, v):
        if len(v) > 200_000:
            raise ValueError("qr_base64 terlalu besar (>200KB)")
        return v


@router.post("/webhook/device-qr", dependencies=[Depends(_verify_webhook)])
async def handle_device_qr(payload: QRPayload):
    _validate_device_id(payload.device_id)
    from api.websocket import broadcast_device_qr
    from sqlalchemy import text
    from db.models import AsyncSessionLocal
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("INSERT INTO device_registry(device_id, status, qr_data, qr_updated) "
                 "VALUES(:d,'waiting_scan',:q,NOW()) "
                 "ON CONFLICT(device_id) DO UPDATE SET status='waiting_scan', qr_data=:q, qr_updated=NOW()"),
            {"d": payload.device_id, "q": payload.qr_base64}
        )
        await session.commit()
    await broadcast_device_qr(payload.device_id, payload.qr_base64)
    return {"status": "broadcast"}


class DeviceNumberPayload(BaseModel):
    device_id: str
    wa_number: str   # nomor WA aktual dari client.info.wid.user


@router.post("/webhook/device-number", dependencies=[Depends(_verify_webhook)])
async def handle_device_number(payload: DeviceNumberPayload):
    """Agent kirim nomor WA aktual setelah ready. Cek konflik antar device."""
    _validate_device_id(payload.device_id)
    wa = _re.sub(r'\D', '', payload.wa_number)
    if len(wa) < 8:
        return {"status": "invalid_number"}

    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        # Cek apakah nomor ini sudah terdaftar di device LAIN
        conflict = await session.execute(
            text("SELECT device_id FROM device_registry "
                 "WHERE wa_number=:n AND device_id != :d"),
            {"n": wa, "d": payload.device_id}
        )
        conflict_row = conflict.fetchone()

        if conflict_row:
            # Nomor ini sudah dipakai device lain — update device lama ke disconnected
            await session.execute(
                text("UPDATE device_registry SET status='disconnected', wa_number=NULL "
                     "WHERE device_id=:d"),
                {"d": conflict_row.device_id}
            )
            await insert_log("device_number_conflict", {
                "wa_number": wa,
                "old_device": conflict_row.device_id,
                "new_device": payload.device_id,
            })
            from api.websocket import broadcast_device_status
            await broadcast_device_status(conflict_row.device_id, "disconnected")

        # Simpan nomor ke device ini
        await session.execute(
            text("UPDATE device_registry SET wa_number=:n WHERE device_id=:d"),
            {"n": wa, "d": payload.device_id}
        )
        await session.commit()

    return {"status": "ok", "wa_number": wa,
            "conflict_resolved": conflict_row.device_id if conflict_row else None}


@router.post("/webhook/device-event", dependencies=[Depends(_verify_webhook)])
async def handle_device_event(payload: DeviceEvent):
    _validate_device_id(payload.device_id)
    from api.websocket import broadcast_device_status
    from sqlalchemy import text
    from db.models import AsyncSessionLocal
    _allowed_events = {"device_ready", "device_disconnected", "device_banned"}
    if payload.event not in _allowed_events:
        raise HTTPException(status_code=400, detail=f"event tidak dikenal: {payload.event}")
    status_map = {
        "device_ready":        "connected",
        "device_disconnected": "disconnected",
        "device_banned":       "banned",
    }
    status = status_map[payload.event]
    reason = (payload.reason or "")[:500]  # sanitize panjang
    async with AsyncSessionLocal() as session:
        # Gunakan query terpisah per status — hindari f-string SQL
        if status == "connected":
            await session.execute(
                text("INSERT INTO device_registry(device_id, status, connected_at) "
                     "VALUES(:d,:s,NOW()) "
                     "ON CONFLICT(device_id) DO UPDATE SET status=:s, connected_at=NOW()"),
                {"d": payload.device_id, "s": status}
            )
        else:
            await session.execute(
                text("INSERT INTO device_registry(device_id, status, disconnected_at) "
                     "VALUES(:d,:s,NOW()) "
                     "ON CONFLICT(device_id) DO UPDATE SET status=:s, disconnected_at=NOW()"),
                {"d": payload.device_id, "s": status}
            )
        await session.execute(
            text("INSERT INTO device_sessions(device_id, status, note, created_at) VALUES(:d,:s,:n,NOW())"),
            {"d": payload.device_id, "s": status, "n": reason}
        )
        await session.commit()
    await broadcast_device_status(payload.device_id, status)
    await insert_log("device_event", {"event": payload.event, "device_id": payload.device_id,
                                      "reason": reason})
    return {"status": "logged"}


# ── Toggle AI ─────────────────────────────────────────────────────────────────

@router.get("/toggle/ai", dependencies=[_auth])
async def get_ai_state(phone_number: str | None = None):
    if phone_number:
        settings = await get_settings(phone_number)
        return {"phone_number": phone_number, "ai_enabled": settings.ai_reply_enabled}
    global_ai = await get_global_setting("ai_master_enabled")
    return {"phone_number": None, "ai_enabled": global_ai}


@router.post("/toggle/ai", dependencies=[_auth])
async def toggle_ai(body: ToggleRequest):
    await set_ai_toggle(body.phone_number, body.enabled)
    return {
        "status":       "updated",
        "phone_number": body.phone_number or "all",
        "ai_enabled":   body.enabled,
    }


@router.get("/toggle/ai/device/{device_id}", dependencies=[_auth])
async def get_device_ai_state(device_id: str):
    enabled = await get_global_setting(f"ai_device_{device_id}")
    return {"device_id": device_id, "ai_enabled": enabled}


@router.post("/toggle/ai/device/{device_id}", dependencies=[_auth])
async def toggle_device_ai(device_id: str, body: ToggleRequest):
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("INSERT INTO global_settings(key,value) VALUES(:k,:v) "
                 "ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()"),
            {"k": f"ai_device_{device_id}", "v": str(body.enabled).lower()}
        )
        await session.commit()
    return {"device_id": device_id, "ai_enabled": body.enabled}


# ── Approval ──────────────────────────────────────────────────────────────────

@router.post("/approve/{approval_id}", dependencies=[_auth])
async def approve_reply(approval_id: str, body: ApprovalRequest):
    final_reply = body.edited_text
    await process_approval(approval_id, body.action, final_reply)
    # Resolve future agar agent yang menunggu approval bisa lanjut
    from agent.tools import resolve_approval
    resolve_approval(approval_id, body.action, final_reply or "")
    return {"status": "processed"}


# ── Conversations ─────────────────────────────────────────────────────────────

@router.get("/conversations", dependencies=[_auth])
async def get_contacts():
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT device_id, phone_number, "
                 "MAX(timestamp) as last_msg, "
                 "MAX(contact_name) as contact_name "
                 "FROM conversations "
                 "WHERE phone_number NOT IN (SELECT phone_number FROM blocked_numbers) "
                 "GROUP BY device_id, phone_number "
                 "ORDER BY device_id, last_msg DESC")
        )
        rows = result.fetchall()

        # Ambil semua phone yang statusnya ai_unhandled
        uh = await session.execute(
            text("SELECT DISTINCT details->>'phone_number' as phone "
                 "FROM agent_logs WHERE action_type='ai_unhandled'")
        )
        unhandled_set = {r.phone for r in uh.fetchall() if r.phone}

        devices = {}
        for r in rows:
            dev = r.device_id or 'unknown'
            if dev not in devices:
                devices[dev] = []
            devices[dev].append({
                "phone_number": r.phone_number,
                "contact_name": r.contact_name,
                "ai_unhandled": r.phone_number in unhandled_set,
            })
        return {"devices": [{"device_id": k, "contacts": v} for k, v in devices.items()]}


@router.get("/conversations/{phone_number}", dependencies=[_auth])
async def get_conversation(phone_number: str, limit: int = 50):
    if await _is_blocked(phone_number):
        raise HTTPException(status_code=403, detail="Nomor ini diblokir")
    limit = max(1, min(limit, 500))
    return {"messages": await fetch_conversation(phone_number, limit)}


class ContactNameUpdate(BaseModel):
    contact_name: str


@router.patch("/conversations/{phone_number}/contact-name", dependencies=[_auth])
async def update_contact_name(phone_number: str, body: ContactNameUpdate):
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    name = body.contact_name.strip()
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("UPDATE conversations SET contact_name=:n WHERE phone_number=:p"),
            {"n": name if name else None, "p": phone_number}
        )
        await session.commit()
    return {"status": "ok", "phone_number": phone_number, "contact_name": name or None}


# ── Reports ───────────────────────────────────────────────────────────────────

@router.get("/reports/ai-status", dependencies=[_auth])
async def get_ai_status():
    from db.models import AsyncSessionLocal, get_global_setting
    from sqlalchemy import text

    global_on = await get_global_setting("ai_master_enabled")

    async with AsyncSessionLocal() as session:
        # Semua device yang pernah ada di conversations
        result = await session.execute(
            text("SELECT DISTINCT device_id FROM conversations WHERE device_id IS NOT NULL")
        )
        all_devices = [r.device_id for r in result.fetchall()]

        # Baca toggle per device dari global_settings
        from db.models import GlobalSettings
        device_status = []
        for dev in all_devices:
            row = await session.get(GlobalSettings, f"ai_device_{dev}")
            dev_on = row.value.lower() == "true" if row else True
            device_status.append({
                "device_id": dev,
                "device_ai_on": dev_on,
                "effective": global_on and dev_on,
            })

    active_count = sum(1 for d in device_status if d["effective"])
    return {
        "global_ai_on":   global_on,
        "total_devices":  len(device_status),
        "active_devices": active_count,
        "devices":        device_status,
    }


def _validate_date_range(date_from: str, date_to: str):
    from datetime import datetime as _dt
    try:
        df = _dt.fromisoformat(date_from)
        dt_ = _dt.fromisoformat(date_to)
    except (ValueError, TypeError):
        raise HTTPException(status_code=400, detail="Format tanggal tidak valid. Gunakan YYYY-MM-DD.")
    if df > dt_:
        raise HTTPException(status_code=400, detail="date_from tidak boleh lebih besar dari date_to.")
    return df, dt_


@router.get("/reports/performance", dependencies=[_auth])
async def get_performance(date_from: str, date_to: str, device_id: str = None):
    _validate_date_range(date_from, date_to)
    from db.models import get_performance_report
    return await get_performance_report(date_from, date_to, device_id)


@router.get("/reports/unanswered", dependencies=[_auth])
async def get_unanswered(date_from: str, date_to: str, device_id: str = None):
    _validate_date_range(date_from, date_to)
    from db.models import get_unanswered_list
    return await get_unanswered_list(date_from, date_to, device_id)


@router.get("/reports/peak-hours", dependencies=[_auth])
async def get_peak_hours_route(date_from: str, date_to: str, device_id: str = None):
    _validate_date_range(date_from, date_to)
    from db.models import get_peak_hours
    return await get_peak_hours(date_from, date_to, device_id)


@router.get("/reports/summary", dependencies=[_auth])
async def get_report(date_from: str, date_to: str, device_id: str = None):
    _validate_date_range(date_from, date_to)
    return await generate_report(date_from, date_to, device_id)


@router.get("/reports/token-usage", dependencies=[_auth])
async def get_token_usage(date_from: str, date_to: str, device_id: str = None):
    _validate_date_range(date_from, date_to)
    from db.models import AsyncSessionLocal
    from sqlalchemy import text as _t
    device_filter = "AND device_id = :d" if device_id else ""
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            _t(f"""
                SELECT device_id,
                    SUM(prompt_tokens)     AS prompt_tokens,
                    SUM(completion_tokens) AS completion_tokens,
                    SUM(prompt_tokens + completion_tokens) AS total_tokens,
                    COUNT(*) AS ai_messages
                FROM conversations
                WHERE sender_type = 'ai_agent'
                  AND timestamp >= :f::timestamptz
                  AND timestamp <  (:t::date + INTERVAL '1 day')::timestamptz
                  {device_filter}
                GROUP BY device_id
                ORDER BY total_tokens DESC
            """),
            {"f": date_from, "t": date_to, **({"d": device_id} if device_id else {})}
        )
        rows = [dict(r._mapping) for r in result.fetchall()]
    return {"rows": rows}


@router.get("/reports/conversations", dependencies=[_auth])
async def get_conv_report(date_from: str, date_to: str,
                           device_id: str = None, phone_number: str = None):
    from db.models import get_conversation_report
    return await get_conversation_report(date_from, date_to, device_id, phone_number)


# ── Knowledge Base ────────────────────────────────────────────────────────────

@router.post("/kb/upload", dependencies=[_auth])
async def upload_kb(body: KBUploadRequest):
    from kb.loader import upload_document
    from db.models import AsyncSessionLocal
    from sqlalchemy import text

    result = await upload_document(body.content, body.source_name)

    async with AsyncSessionLocal() as session:
        await session.execute(
            text("INSERT INTO kb_documents(source_name,content,uploaded_by,created_at,updated_at) "
                 "VALUES(:s,:c,:u,NOW(),NOW()) ON CONFLICT(source_name) DO UPDATE "
                 "SET content=EXCLUDED.content, uploaded_by=EXCLUDED.uploaded_by, "
                 "updated_at=NOW()"),
            {"s": body.source_name, "c": body.content, "u": body.uploaded_by}
        )
        await session.commit()

    return result


@router.post("/kb/upload-file", dependencies=[_auth])
async def upload_kb_file(
    file: UploadFile = File(...),
    uploaded_by: str = Form("admin")
):
    from fastapi import UploadFile
    from kb.loader import upload_document
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    import io

    filename = file.filename or "unknown"
    ext = filename.rsplit(".", 1)[-1].lower()

    MAX_SIZE = 20 * 1024 * 1024  # 20MB
    raw = await file.read(MAX_SIZE + 1)
    if len(raw) > MAX_SIZE:
        raise HTTPException(status_code=413, detail="File terlalu besar. Maksimal 20MB.")

    try:
        if ext == "pdf":
            from pypdf import PdfReader
            reader = PdfReader(io.BytesIO(raw))
            pages = [page.extract_text() or "" for page in reader.pages]
            content = "\n".join(pages).strip()
            if not content:
                raise HTTPException(status_code=422, detail="PDF tidak mengandung teks yang bisa dibaca.")
        elif ext == "docx":
            from docx import Document
            doc = Document(io.BytesIO(raw))
            content = "\n".join(p.text for p in doc.paragraphs if p.text.strip())
            if not content:
                raise HTTPException(status_code=422, detail="DOCX tidak mengandung teks.")
        elif ext in ("txt", "md", "csv"):
            content = raw.decode("utf-8", errors="ignore")
        else:
            raise HTTPException(status_code=400, detail="Format tidak didukung. Gunakan PDF, DOCX, atau TXT.")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"File rusak atau tidak dapat dibaca: {str(e)}")

    source_name = filename

    # Cek embedding mismatch — dokumen lama mungkin diindex dengan embed settings berbeda
    from kb.retriever import _embed_cache_key as _embed_key
    from db.models import get_settings_cached as _gsc
    _sc_now = await _gsc()
    _cur_embed_key = (
        _sc_now.get("embed_provider") or "",
        _sc_now.get("embed_model") or "",
        _sc_now.get("embed_base_url") or "",
    )
    _mismatch_warning = None
    if _embed_key and _embed_key != _cur_embed_key:
        _mismatch_warning = (
            f"Peringatan: dokumen sebelumnya diindex dengan embed provider '{_embed_key[0]}' "
            f"model '{_embed_key[1]}', sekarang menggunakan '{_cur_embed_key[0]}' "
            f"model '{_cur_embed_key[1]}'. "
            "Re-index semua dokumen KB agar hasil pencarian akurat."
        )

    result = await upload_document(content, source_name)
    if _mismatch_warning:
        result["warning"] = _mismatch_warning

    async with AsyncSessionLocal() as session:
        await session.execute(
            text("INSERT INTO kb_documents(source_name,content,uploaded_by,created_at,updated_at) "
                 "VALUES(:s,:c,:u,NOW(),NOW()) ON CONFLICT(source_name) DO UPDATE "
                 "SET content=EXCLUDED.content, uploaded_by=EXCLUDED.uploaded_by, "
                 "updated_at=NOW()"),
            {"s": source_name, "c": content, "u": uploaded_by}
        )
        await session.commit()

    return result


@router.get("/kb/{source_name}/preview", dependencies=[_auth])
async def preview_kb(source_name: str):
    from db.models import AsyncSessionLocal
    from sqlalchemy import text

    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT content, LENGTH(content) AS content_length FROM kb_documents WHERE source_name = :s"),
            {"s": source_name}
        )
        row = result.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Dokumen tidak ditemukan")
        return {
            "source_name": source_name,
            "preview": row.content or "",
            "content_length": row.content_length or 0,
        }


@router.delete("/kb/{source_name}", dependencies=[_auth])
async def delete_kb(source_name: str):
    from kb.loader import delete_document
    from db.models import AsyncSessionLocal
    from sqlalchemy import text

    result = await delete_document(source_name)

    async with AsyncSessionLocal() as session:
        await session.execute(
            text("DELETE FROM kb_documents WHERE source_name=:s"),
            {"s": source_name}
        )
        await session.commit()

    return result


@router.get("/kb", dependencies=[_auth])
async def list_kb():
    from db.models import AsyncSessionLocal
    from sqlalchemy import text

    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT source_name, uploaded_by, created_at, updated_at FROM kb_documents ORDER BY updated_at DESC")
        )
        return {"documents": [dict(r._mapping) for r in result.fetchall()]}


@router.get("/kb/embed-status", dependencies=[_auth])
async def kb_embed_status():
    """Bandingkan config embedding saat ini vs yang tersimpan di ChromaDB."""
    from kb.loader import get_stored_embed_config, _get_embed_config
    stored  = get_stored_embed_config()
    current = await _get_embed_config()
    cur_provider = current.get("provider", "")
    cur_model    = current.get("model") or ""
    cur_base_url = current.get("base_url") or ""
    stored_base_url = stored.get("base_url") or ""
    url_changed = bool(stored_base_url and stored_base_url != cur_base_url)
    mismatch = bool(
        stored.get("provider") and (
            stored["provider"] != cur_provider or
            (stored.get("model") or "") != cur_model or
            url_changed
        )
    )
    return {
        "stored":   {"provider": stored.get("provider", ""), "model": stored.get("model", ""), "base_url": stored.get("base_url", "")},
        "current":  {"provider": cur_provider, "model": cur_model, "base_url": cur_base_url},
        "mismatch": mismatch,
    }


@router.post("/kb/reindex", dependencies=[_auth])
async def kb_reindex():
    """Re-embed semua dokumen KB dengan config embedding saat ini."""
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    from kb.loader import upload_document, reset_embed_cache

    # Reset cache agar embedding dibangun ulang dengan config terbaru
    reset_embed_cache()

    async with AsyncSessionLocal() as session:
        rows = (await session.execute(
            text("SELECT source_name, content FROM kb_documents ORDER BY created_at ASC")
        )).fetchall()

    if not rows:
        return {"status": "ok", "reindexed": 0}

    results = []
    errors  = []
    for row in rows:
        try:
            r = await upload_document(row.content, row.source_name)
            results.append({"source": row.source_name, "chunks": r.get("chunks", 0)})
        except Exception as e:
            errors.append({"source": row.source_name, "error": str(e)})

    return {
        "status": "ok" if not errors else "partial",
        "reindexed": len(results),
        "errors": errors,
    }


# ── Health ────────────────────────────────────────────────────────────────────

async def _in_operating_hours() -> bool:
    from db.models import get_setting_value
    active = await get_setting_value("operating_hours_active", "true")
    if active.lower() != "true":
        return True  # fitur dinonaktifkan = selalu aktif
    start = await get_setting_value("operating_hours_start", "08:00")
    end   = await get_setting_value("operating_hours_end",   "21:00")
    now   = dt.now().strftime("%H:%M")
    return start <= now <= end


async def _send_outside_hours_reply(phone_number: str, device_id: str):
    """Kirim pesan callback di luar jam operasional — maks 1x per 6 jam per nomor."""
    try:
        from db.models import get_settings_cached, AsyncSessionLocal, save_message
        from sqlalchemy import text
        from datetime import datetime, timezone, timedelta
        import httpx as _httpx

        s = await get_settings_cached()
        enabled = s.get("outside_hours_reply_enabled", "false")
        if enabled.lower() != "true":
            return
        message = s.get("outside_hours_message", "").strip()
        if not message:
            return

        # Cek apakah sudah kirim dalam 6 jam terakhir ke nomor ini
        six_hours_ago = datetime.now(timezone.utc) - timedelta(hours=6)
        async with AsyncSessionLocal() as session:
            result = await session.execute(
                text("SELECT COUNT(*) FROM conversations "
                     "WHERE phone_number=:p AND direction='out' "
                     "AND sender_type='outside_hours_bot' AND timestamp >= :ts"),
                {"p": phone_number, "ts": six_hours_ago}
            )
            already_sent = (result.scalar() or 0) > 0
        if already_sent:
            return

        # Kirim via WA agent — webhook message-out dihandle langsung oleh /send handler
        port = _agent_port(device_id)
        async with _httpx.AsyncClient(timeout=30) as client:
            await client.post(f"http://localhost:{port}/send", json={
                "phone": phone_number, "message": message,
                "sender_type": "outside_hours_bot",
            })
    except Exception:
        pass


@router.get("/subscription", dependencies=[_auth])
async def get_subscription():
    """Info limitasi device dan status langganan dari .env."""
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    from datetime import date
    from dotenv import load_dotenv
    load_dotenv(override=True)

    max_devices_str = _os.getenv("MAX_DEVICES", "0").strip()
    max_devices = int(max_devices_str) if max_devices_str.isdigit() else 0

    warning_days_str = _os.getenv("SUBSCRIPTION_WARNING_DAYS", "14").strip()
    warning_days = int(warning_days_str) if warning_days_str.isdigit() else 14

    expiry_str = _os.getenv("SUBSCRIPTION_EXPIRY", "").strip()
    expiry_date = None
    is_expired  = False
    days_remaining = None
    if expiry_str:
        try:
            expiry_date = date.fromisoformat(expiry_str)
            today = date.today()
            delta = (expiry_date - today).days
            days_remaining = delta
            is_expired = delta < 0
        except ValueError:
            pass

    async with AsyncSessionLocal() as session:
        result = await session.execute(text("SELECT COUNT(*) FROM device_registry"))
        device_count = result.scalar()

    return {
        "max_devices":     max_devices,
        "device_count":    device_count,
        "limit_reached":   max_devices > 0 and device_count >= max_devices,
        "expiry_date":     expiry_str or None,
        "is_expired":      is_expired,
        "days_remaining":  days_remaining,
        "warning_days":    warning_days,
    }


@router.get("/devices", dependencies=[_auth])
async def list_devices():
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT device_id, status, wa_number, connected_at, disconnected_at, qr_data, qr_updated, is_otp_device "
                 "FROM device_registry ORDER BY device_id")
        )
        return {"devices": [dict(r._mapping) for r in result.fetchall()]}


class PairPhoneRequest(BaseModel):
    phone_number: str


@router.post("/devices/{device_id}/pair-phone", dependencies=[_auth])
async def pair_phone(device_id: str, body: PairPhoneRequest):
    _validate_device_id(device_id)
    import httpx, re
    phone = re.sub(r'\D', '', body.phone_number)  # strip non-digit
    if len(phone) < 10:
        raise HTTPException(status_code=400, detail="Nomor tidak valid")
    agent_port = _agent_port(device_id)
    try:
        async with httpx.AsyncClient(timeout=45) as client:
            res = await client.post(f"http://localhost:{agent_port}/pair-phone",
                                    json={"phone_number": phone})
            data = res.json()
            if "code" not in data:
                raise HTTPException(status_code=500, detail=data.get("error", "Gagal generate code"))
            return {"code": data["code"]}
    except httpx.RequestError:
        raise HTTPException(status_code=503, detail="Agent tidak bisa dihubungi. Pastikan agent running.")


@router.post("/devices/{device_id}/request-qr", dependencies=[_auth])
async def request_qr(device_id: str):
    """Minta agent generate QR baru — coba via HTTP, fallback start PM2."""
    _validate_device_id(device_id)
    import httpx

    port = _agent_port(device_id)

    try:
        async with httpx.AsyncClient(timeout=5) as c:
            await c.post(f"http://localhost:{port}/request-qr")
        return {"status": "requested"}
    except Exception:
        pass

    # Agent tidak running — start via PM2
    code, out = _pm2(["describe", device_id])
    if code != 0:
        # Belum ada di PM2 → start baru
        env = {**_os.environ, "DEVICE_ID": device_id, "BACKEND_URL": BACKEND_URL,
               "WA_AGENT_PORT": str(port), "WEBHOOK_SECRET": _WEBHOOK_SECRET}
        subprocess.run(
            [PM2_BIN, "start", "index.js", "--name", device_id, "--no-autorestart"],
            cwd=AGENT_DIR, env=env, capture_output=True
        )
    else:
        _pm2(["stop", device_id])
        # Kill sisa Chromium
        subprocess.run(["pkill", "-f", f"session-{device_id}"], capture_output=True)
        import time; time.sleep(2)
        _qr_env = {**_os.environ, "DEVICE_ID": device_id, "BACKEND_URL": BACKEND_URL,
                   "WA_AGENT_PORT": str(port), "WEBHOOK_SECRET": _WEBHOOK_SECRET}
        subprocess.run(
            [PM2_BIN, "restart", device_id, "--update-env"],
            cwd=AGENT_DIR, env=_qr_env, capture_output=True
        )

    return {"status": "starting"}


@router.post("/devices/{device_id}/hard-reset", dependencies=[_auth])
async def hard_reset_device(device_id: str):
    """Hard reset — stop PM2, kill Chrome, hapus session, restart PM2 → QR scan ulang."""
    _validate_device_id(device_id)
    import asyncio, shutil as _shutil
    port = _agent_port(device_id)
    session_dir = _os.path.join(AGENT_DIR, ".wwebjs_auth", f"session-{device_id}")

    _pm2(["stop", device_id])
    subprocess.run(["pkill", "-9", "-f", f"session-{device_id}"], capture_output=True)
    await asyncio.sleep(2)

    if _os.path.isdir(session_dir):
        _shutil.rmtree(session_dir, ignore_errors=True)

    _agent_env = {**_NODE_ENV, "DEVICE_ID": device_id, "BACKEND_URL": BACKEND_URL,
                  "WA_AGENT_PORT": str(port), "WEBHOOK_SECRET": _WEBHOOK_SECRET}
    log_dir = _os.path.join(AGENT_DIR, "logs")
    _os.makedirs(log_dir, exist_ok=True)
    code, _ = _pm2(["describe", device_id])
    if code == 0:
        subprocess.run(
            [PM2_BIN, "restart", device_id, "--update-env"],
            capture_output=True, text=True, cwd=AGENT_DIR, env=_agent_env
        )
    else:
        subprocess.run(
            [PM2_BIN, "start", "index.js", "--name", device_id,
             "--output", _os.path.join(log_dir, f"{device_id}.log"),
             "--error", _os.path.join(log_dir, f"{device_id}-error.log"),
             "--log-date-format", "YYYY-MM-DD HH:mm:ss"],
            capture_output=True, text=True, cwd=AGENT_DIR, env=_agent_env
        )

    return {"status": "hard_reset", "device_id": device_id}


@router.get("/devices/{device_id}/history", dependencies=[_auth])
async def device_history(device_id: str, limit: int = 30):
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT status, note, created_at FROM device_sessions "
                 "WHERE device_id=:d ORDER BY created_at DESC LIMIT :l"),
            {"d": device_id, "l": limit}
        )
        return {"history": [dict(r._mapping) for r in result.fetchall()]}


import subprocess, re, shutil, os as _os

AGENT_DIR    = _os.path.abspath(_os.path.join(_os.path.dirname(__file__), "../../agent"))
BACKEND_URL  = f"http://localhost:{_os.getenv('BACKEND_PORT', '8000')}"
def _find_pm2():
    # Prioritas: PM2_PATH dari .env (solusi eksplisit untuk VPS)
    env_path = _os.getenv("PM2_PATH", "").strip()
    if env_path and _os.path.isfile(env_path):
        return env_path
    # Cari pm2 di PATH
    found = shutil.which("pm2")
    if found: return found
    candidates = [
        _os.path.expanduser("~/.npm-global/bin/pm2"),
        "/usr/local/bin/pm2",
        "/usr/bin/pm2",
    ]
    # NVM Linux (~/.nvm)
    nvm_linux = _os.path.expanduser("~/.nvm/versions/node")
    if _os.path.isdir(nvm_linux):
        for ver in sorted(_os.listdir(nvm_linux), reverse=True):
            p = f"{nvm_linux}/{ver}/bin/pm2"
            if _os.path.isfile(p):
                candidates.insert(0, p)
                break
    # NVM macOS via Herd
    nvm_herd = _os.path.expanduser("~/Library/Application Support/Herd/config/nvm/versions/node")
    if _os.path.isdir(nvm_herd):
        for ver in sorted(_os.listdir(nvm_herd), reverse=True):
            p = f"{nvm_herd}/{ver}/bin/pm2"
            if _os.path.isfile(p):
                candidates.insert(0, p)
                break
    for c in candidates:
        if _os.path.isfile(c):
            return c
    return "pm2"

PM2_BIN = _find_pm2()


def _validate_device_id(device_id: str):
    if not re.match(r'^[a-zA-Z0-9\-]+$', device_id):
        raise HTTPException(status_code=400, detail="device_id hanya boleh huruf, angka, dan dash")


def _build_node_env() -> dict:
    """Tambah direktori node/pm2 ke PATH agar subprocess bisa temukan node."""
    env = dict(_os.environ)
    # Derive node bin dir dari lokasi PM2_BIN (node ada di direktori yang sama)
    pm2_dir = _os.path.dirname(_os.path.abspath(PM2_BIN))
    existing_path = env.get("PATH", "")
    if pm2_dir not in existing_path:
        env["PATH"] = f"{pm2_dir}:{existing_path}"
    return env

_NODE_ENV = _build_node_env()


def _pm2(args: list) -> tuple[int, str]:
    result = subprocess.run([PM2_BIN] + args, capture_output=True, text=True, env=_NODE_ENV)
    return result.returncode, (result.stderr or result.stdout).strip()


def _agent_port(device_id: str) -> int:
    import hashlib as _hl
    base = int(_os.getenv("WA_AGENT_BASE_PORT", "3000"))
    suffix = device_id.split("-")[-1]
    if suffix.isdigit():
        return base + (int(suffix) - 1)
    # Non-numeric name: hash ke slot 100–999 di atas base agar tak bentrok dengan slot numerik
    h = int(_hl.md5(device_id.encode()).hexdigest(), 16)
    return base + 100 + (h % 900)


@router.post("/devices/{device_id}/start", dependencies=[_auth])
async def start_device(device_id: str):
    _validate_device_id(device_id)
    # Cek apakah sudah running
    _agent_env = {**_NODE_ENV, "DEVICE_ID": device_id, "BACKEND_URL": BACKEND_URL,
                  "WA_AGENT_PORT": str(_agent_port(device_id)), "WEBHOOK_SECRET": _WEBHOOK_SECRET}
    code, _ = _pm2(["describe", device_id])
    if code == 0:
        # sudah ada — restart dengan env terbaru
        result = subprocess.run(
            [PM2_BIN, "restart", device_id, "--update-env"],
            capture_output=True, text=True, cwd=AGENT_DIR, env=_agent_env
        )
        code, out = result.returncode, (result.stderr or result.stdout).strip()
    else:
        # buat proses baru
        log_dir = _os.path.join(AGENT_DIR, "logs")
        _os.makedirs(log_dir, exist_ok=True)
        result = subprocess.run(
            [PM2_BIN, "start", "index.js", "--name", device_id,
             "--output", _os.path.join(log_dir, f"{device_id}.log"),
             "--error",  _os.path.join(log_dir, f"{device_id}-error.log"),
             "--log-date-format", "YYYY-MM-DD HH:mm:ss"],
            capture_output=True, text=True, cwd=AGENT_DIR, env=_agent_env
        )
        code, out = result.returncode, (result.stderr or result.stdout).strip()
    if code != 0:
        raise HTTPException(status_code=500, detail=out or "Gagal start agent")
    return {"status": "started", "device_id": device_id}


@router.post("/devices/{device_id}/stop", dependencies=[_auth])
async def stop_device(device_id: str):
    _validate_device_id(device_id)
    code, out = _pm2(["stop", device_id])
    if code != 0:
        raise HTTPException(status_code=500, detail=out or "Gagal stop agent")
    # Fallback: update status langsung di DB kalau SIGTERM tidak sempat notify
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    from api.websocket import broadcast_device_status
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("UPDATE device_registry SET status='disconnected', disconnected_at=NOW() "
                 "WHERE device_id=:d"),
            {"d": device_id}
        )
        await session.commit()
    await broadcast_device_status(device_id, "disconnected")
    await insert_log("device_event", {"event": "device_disconnected", "device_id": device_id,
                                      "reason": "manual_stop"})
    return {"status": "stopped", "device_id": device_id}


@router.get("/devices/{device_id}/logs", dependencies=[_auth])
async def device_logs(device_id: str, lines: int = 50):
    _validate_device_id(device_id)
    result = subprocess.run(
        [PM2_BIN, "logs", device_id, "--lines", str(lines), "--nostream"],
        capture_output=True, text=True
    )
    return {"logs": result.stdout + result.stderr}


@router.delete("/devices/{device_id}", dependencies=[_auth])
async def delete_device(device_id: str):
    _validate_device_id(device_id)
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        # Hitung percakapan yang akan yatim (orphan)
        conv_count = await session.execute(
            text("SELECT COUNT(*) FROM conversations WHERE device_id=:d"),
            {"d": device_id}
        )
        count = conv_count.scalar() or 0

        # Hapus dari registry dan sessions — percakapan TIDAK dihapus
        await session.execute(
            text("DELETE FROM device_sessions WHERE device_id=:d"), {"d": device_id}
        )
        await session.execute(
            text("DELETE FROM device_registry WHERE device_id=:d"), {"d": device_id}
        )
        await session.commit()

    # Stop + hapus PM2 process, kill Chrome, hapus session folder
    import shutil as _shutil
    _pm2(["stop", device_id])
    subprocess.run(["pkill", "-9", "-f", f"session-{device_id}"], capture_output=True)
    _pm2(["delete", device_id])

    session_dir = _os.path.join(AGENT_DIR, ".wwebjs_auth", f"session-{device_id}")
    if _os.path.isdir(session_dir):
        _shutil.rmtree(session_dir, ignore_errors=True)

    await insert_log("device_deleted", {"device_id": device_id, "conversations_kept": count})
    return {
        "status": "deleted",
        "device_id": device_id,
        "conversations_kept": count,
        "note": f"{count} riwayat percakapan tetap tersimpan di database.",
    }


@router.post("/devices/{device_id}/register", dependencies=[_auth])
async def register_device(device_id: str):
    """Daftarkan device baru ke registry tanpa start systemd (untuk local dev)."""
    import re
    from datetime import date
    if not re.match(r'^[a-zA-Z0-9\-]+$', device_id):
        raise HTTPException(status_code=400, detail="device_id tidak valid")

    # Reload .env agar perubahan SUBSCRIPTION_EXPIRY/MAX_DEVICES tidak butuh restart
    from dotenv import load_dotenv
    load_dotenv(override=True)

    # Cek kadaluarsa langganan
    expiry_str = _os.getenv("SUBSCRIPTION_EXPIRY", "").strip()
    if expiry_str:
        try:
            if date.fromisoformat(expiry_str) < date.today():
                raise HTTPException(status_code=403, detail="Langganan sudah kadaluarsa. Perbarui langganan untuk menambah device.")
        except ValueError:
            pass

    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        # Cek batas maksimal device
        max_devices_str = _os.getenv("MAX_DEVICES", "0").strip()
        max_devices = int(max_devices_str) if max_devices_str.isdigit() else 0
        if max_devices > 0:
            count_result = await session.execute(text("SELECT COUNT(*) FROM device_registry"))
            current_count = count_result.scalar()
            if current_count >= max_devices:
                raise HTTPException(
                    status_code=403,
                    detail=f"Batas maksimal device tercapai ({max_devices} device). Hapus device lama atau tingkatkan paket."
                )

        await session.execute(
            text("INSERT INTO device_registry(device_id, status) VALUES(:d,'disconnected') "
                 "ON CONFLICT DO NOTHING"),
            {"d": device_id}
        )
        await session.commit()
    return {"status": "registered", "device_id": device_id}


@router.patch("/devices/{device_id}/otp-flag", dependencies=[_auth])
async def toggle_otp_flag(device_id: str):
    """Toggle is_otp_device flag. Hanya satu device bisa jadi OTP device sekaligus."""
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        row = await session.execute(
            text("SELECT is_otp_device FROM device_registry WHERE device_id = :d"),
            {"d": device_id}
        )
        dev = row.fetchone()
        if not dev:
            raise HTTPException(status_code=404, detail="Device tidak ditemukan")
        new_val = not dev.is_otp_device
        if new_val:
            # Pastikan hanya satu OTP device
            await session.execute(
                text("UPDATE device_registry SET is_otp_device = FALSE WHERE is_otp_device = TRUE")
            )
        await session.execute(
            text("UPDATE device_registry SET is_otp_device = :v WHERE device_id = :d"),
            {"v": new_val, "d": device_id}
        )
        await session.commit()
    return {"device_id": device_id, "is_otp_device": new_val}


@router.get("/health")
async def health():
    return {"status": "ok"}


# ── Test Agent ────────────────────────────────────────────────────────────────

class TestAgentRequest(BaseModel):
    message: str
    phone_number: str = "test-0000000000"
    device_id: str = ""


@router.post("/test/agent", dependencies=[_auth])
async def test_agent(body: TestAgentRequest):
    """Jalankan AI agent dengan kondisi nyata — semua settings berlaku, bypass toggle ON/OFF saja."""
    import json
    from langchain_core.messages import SystemMessage, HumanMessage
    from agent.agent import _build_system_prompt, AgentState, app_graph
    from agent.tools import _current_device_id, _current_phone_number

    _dev_token = _current_device_id.set(body.device_id or "")
    _phone_token = _current_phone_number.set(body.phone_number or "")
    _run_graph = app_graph

    # Cek jam operasional (sama seperti kondisi nyata)
    if not await _in_operating_hours():
        _current_device_id.reset(_dev_token)
        _current_phone_number.reset(_phone_token)
        return {
            "success": False,
            "error": "Di luar jam operasional — AI tidak aktif pada jam ini sesuai pengaturan.",
            "steps": [], "response": None, "system_prompt": None,
            "wa_sent": False, "wa_error": None,
        }

    system_prompt = await _build_system_prompt()
    initial_state: AgentState = {
        "phone_number": body.phone_number,
        "messages": [
            SystemMessage(content=system_prompt),
            HumanMessage(content=(
                f"Pesan baru dari {body.phone_number}: \"{body.message}\"\n"
                "Proses sesuai prosedur."
            )),
        ],
    }

    steps = []
    final_response = None
    wa_message_captured = False  # True setelah ambil dari send_whatsapp_message
    wa_sent = False
    wa_error = None

    try:
        async for event in _run_graph.astream_events(initial_state, version="v2"):
            etype = event.get("event", "")
            name  = event.get("name", "")
            data  = event.get("data", {})

            if etype == "on_tool_start":
                inp = data.get("input", {})
                steps.append({
                    "type": "tool_call",
                    "tool": name,
                    "input": inp if isinstance(inp, dict) else {"value": str(inp)[:300]},
                })
                # Ambil pesan aktual yang dikirim ke customer
                if name == "send_whatsapp_message" and isinstance(inp, dict):
                    final_response = inp.get("message", final_response)
                    wa_message_captured = True

            elif etype == "on_tool_end":
                out = data.get("output", "")
                out_str = out if isinstance(out, str) else json.dumps(out, ensure_ascii=False, default=str)
                steps.append({
                    "type": "tool_result",
                    "tool": name,
                    "output": out_str[:1000],
                })
                # Track apakah send_whatsapp_message berhasil
                if name == "send_whatsapp_message":
                    # out bisa dict, str, atau ToolMessage object
                    out_obj = {}
                    if isinstance(out, dict):
                        out_obj = out
                    elif isinstance(out, str):
                        try: out_obj = json.loads(out)
                        except Exception: pass
                    elif hasattr(out, "content"):
                        # LangGraph ToolMessage object
                        c = out.content
                        if isinstance(c, dict):
                            out_obj = c
                        elif isinstance(c, str):
                            try: out_obj = json.loads(c)
                            except Exception: pass
                    if out_obj.get("error"):
                        wa_error = out_obj["error"]
                    else:
                        wa_sent = True

            elif etype == "on_chat_model_end":
                msg = data.get("output", {})
                content = getattr(msg, "content", "") or ""
                tool_calls = getattr(msg, "tool_calls", None)
                if content and not tool_calls and not wa_message_captured:
                    # Tidak ada tool_calls dan belum capture dari send_whatsapp_message
                    final_response = content
                elif content and tool_calls:
                    # Ada tool_calls → ini intermediate reasoning, simpan sebagai step
                    steps.append({
                        "type": "reasoning",
                        "content": content[:500] if content else "",
                    })

    except Exception as e:
        _current_device_id.reset(_dev_token)
        _current_phone_number.reset(_phone_token)
        return {
            "success": False,
            "error": str(e),
            "steps": steps,
            "response": None,
            "system_prompt": system_prompt,
        }

    _current_device_id.reset(_dev_token)
    _current_phone_number.reset(_phone_token)

    return {
        "success": True,
        "response": final_response or "(tidak ada respons teks — AI memilih mark_as_unhandled atau log saja)",
        "wa_sent": wa_sent,
        "wa_error": wa_error,
        "steps": steps,
        "system_prompt": system_prompt,
        "message_tested": body.message,
    }


# ── Reset Data ────────────────────────────────────────────────────────────────

@router.post("/admin/reset-data")
async def reset_all_data(user=Depends(require_superadmin)):
    """Reset total — hapus semua data + settings. Hanya akun superadmin yang menjalankan ini yang dipertahankan."""
    from db.models import AsyncSessionLocal
    from sqlalchemy import text

    from db.models import invalidate_settings_cache

    deleted = {}
    async with AsyncSessionLocal() as session:
        # Data operasional
        for tbl in ["conversations", "device_sessions", "device_registry",
                    "approval_queue", "agent_logs", "kb_documents", "blocked_numbers",
                    "spam_keywords"]:
            r = await session.execute(text(f"DELETE FROM {tbl}"))
            deleted[tbl] = r.rowcount

        # Hapus semua user kecuali superadmin yang sedang login
        r = await session.execute(
            text("DELETE FROM users WHERE username != :u"),
            {"u": user["username"]}
        )
        deleted["users"] = r.rowcount

        # Hapus device_settings (preferensi per nomor)
        r = await session.execute(text("DELETE FROM device_settings"))
        deleted["device_settings"] = r.rowcount

        # Reset global_settings ke default (hapus semua, init_db akan isi ulang)
        r = await session.execute(text("DELETE FROM global_settings"))
        deleted["global_settings"] = r.rowcount

        # Seed ulang ai_master_enabled = true
        await session.execute(
            text("INSERT INTO global_settings(key,value) VALUES('ai_master_enabled','true') "
                 "ON CONFLICT DO NOTHING")
        )

        await session.commit()

    # Flush in-memory settings cache agar tidak pakai nilai lama
    invalidate_settings_cache()

    # Reset ChromaDB
    try:
        import chromadb as _chroma
        from kb.retriever import reset_embed_cache
        from kb.loader import reset_embed_cache as reset_embed_cache_loader
        import os as _os
        _chroma_client = _chroma.HttpClient(
            host=_os.getenv("CHROMA_HOST", "localhost"),
            port=int(_os.getenv("CHROMA_PORT", 8001)),
        )
        col = _chroma_client.get_or_create_collection("knowledge_base")
        all_ids = col.get()["ids"]
        if all_ids:
            col.delete(ids=all_ids)
        deleted["chromadb"] = f"{len(all_ids)} dokumen dihapus"
        # Flush in-memory embedding singleton agar config embedding baru terbaca
        reset_embed_cache()
        reset_embed_cache_loader()
    except Exception as e:
        deleted["chromadb"] = f"error: {str(e)}"

    return {"status": "reset", "kept": user["username"], "deleted": deleted}


# ── Broadcast ─────────────────────────────────────────────────────────────────

# Gunakan Redis-backed cache jika tersedia, fallback ke in-memory
from cache import set_cancel_flag as _set_cancel, get_cancel_flag as _get_cancel, clear_cancel_flag as _clear_cancel
_broadcast_cancel_flags: dict[str, bool] = {}  # kept for compatibility

def _cancel_flag_set(job_id: str, value: bool):
    _broadcast_cancel_flags[job_id] = value
    _set_cancel(job_id, value)

def _cancel_flag_get(job_id: str) -> bool:
    return _get_cancel(job_id) or _broadcast_cancel_flags.get(job_id, False)

def _cancel_flag_pop(job_id: str):
    _broadcast_cancel_flags.pop(job_id, None)
    _clear_cancel(job_id)


class BroadcastContact(BaseModel):
    phone: str
    name:  str | None = None

class BroadcastCreate(BaseModel):
    device_id:      str
    phone_numbers:  list[str] | None = None   # mode percakapan
    contacts:       list[BroadcastContact] | None = None  # mode excel/csv
    message:        str | None = None
    media_base64:   str | None = None
    media_mimetype: str | None = None
    media_filename: str | None = None
    dry_run:        bool = False
    scheduled_at:   str | None = None  # ISO 8601, None = kirim sekarang


def _apply_placeholders(text: str, name: str | None, greeting_fmt: str) -> str:
    """Ganti {sapaan} dan {nama} dalam teks pesan/body."""
    name = (name or "").strip()
    sapaan = greeting_fmt.replace("{nama}", name) if name else ""
    text = text.replace("{sapaan}", sapaan)
    text = text.replace("{nama}", name)
    return text


import random as _rand_micro

# Variasi salam pembuka yang terasa natural
_SALAM_MAP = {
    "Halo": ["Halo", "Hai", "Hi", "Haii", "Halo kak"],
    "Hai":  ["Hai", "Halo", "Hi", "Haii"],
    "Hi":   ["Hi", "Hai", "Halo"],
}

def _micro_vary(text: str) -> str:
    """Tambah variasi kecil pada teks agar fingerprint pesan tidak identik antar penerima.

    Dua teknik:
    1. Variasi salam pembuka (Halo → Hai / Hi / Haii) — terlihat natural
    2. Zero-width space di posisi acak — tidak terlihat penerima, beda fingerprint di WA
    """
    # Variasi salam pembuka (hanya jika ada di awal kalimat, case-sensitive)
    for salam, variants in _SALAM_MAP.items():
        if text.startswith(salam):
            text = _rand_micro.choice(variants) + text[len(salam):]
            break

    # Sisipkan zero-width space (U+200B) di tengah teks — tidak terlihat, beda fingerprint
    if len(text) > 10:
        pos = _rand_micro.randint(len(text) // 3, len(text) * 2 // 3)
        text = text[:pos] + "​" + text[pos:]

    return text


async def _run_broadcast(job_id: str):
    import httpx as _hx, random as _rand
    from db.models import AsyncSessionLocal, get_settings_cached
    from sqlalchemy import text as _t
    from api.websocket import broadcast_job_progress
    from datetime import datetime, timezone

    _cancel_flag_set(job_id, False)
    try:
        await _run_broadcast_inner(job_id)
    except Exception as _exc:
        import traceback, logging
        logging.error(f"_run_broadcast [{job_id}] unhandled: {_exc}\n{traceback.format_exc()}")
        try:
            async with AsyncSessionLocal() as _s:
                await _s.execute(
                    _t("UPDATE broadcast_jobs SET status='failed', completed_at=NOW() WHERE id=:id"),
                    {"id": job_id}
                )
                await _s.commit()
        except Exception:
            pass
        _cancel_flag_pop(job_id)


async def _run_broadcast_inner(job_id: str):
    import httpx as _hx, random as _rand
    from db.models import AsyncSessionLocal, get_settings_cached, save_message
    from sqlalchemy import text as _t
    from api.websocket import broadcast_job_progress
    from datetime import datetime, timezone

    async with AsyncSessionLocal() as s:
        row = await s.execute(_t("SELECT * FROM broadcast_jobs WHERE id=:id"), {"id": job_id})
        job = row.fetchone()
        if not job:
            return
        await s.execute(
            _t("UPDATE broadcast_jobs SET status='running', started_at=NOW() WHERE id=:id"),
            {"id": job_id}
        )
        await s.commit()

    async with AsyncSessionLocal() as s:
        recs = (await s.execute(
            _t("SELECT id, phone_number, contact_name FROM broadcast_recipients "
               "WHERE job_id=:jid AND status='pending' ORDER BY id"),
            {"jid": job_id}
        )).fetchall()

    sc = await get_settings_cached()
    d_min        = float(sc.get("broadcast_delay_min",    "5"))
    d_max        = float(sc.get("broadcast_delay_max",    "15"))
    max_per_day  = int(sc.get("broadcast_max_per_day",    "200"))
    greeting_fmt = sc.get("broadcast_greeting",           "Halo, {nama}!")
    op_active    = sc.get("operating_hours_active", "true").lower() == "true"
    op_start     = sc.get("operating_hours_start", "08:00")
    op_end       = sc.get("operating_hours_end",   "21:00")
    port  = _agent_port(job.device_id)
    sent = failed = skipped = 0
    consecutive_fails = 0  # counter gagal berturut-turut

    # Hitung berapa pesan sudah dikirim hari ini dari device ini (semua job)
    async with AsyncSessionLocal() as s:
        _today_row = await s.execute(
            _t("""SELECT COUNT(*) FROM broadcast_recipients br
                  JOIN broadcast_jobs bj ON br.job_id = bj.id
                  WHERE bj.device_id = :dev AND br.status = 'sent'
                  AND br.sent_at >= CURRENT_DATE"""),
            {"dev": job.device_id}
        )
        today_sent_base = _today_row.scalar() or 0

    from datetime import time as _dt_time

    for i, rec in enumerate(recs):
        # Time window enforcement — tunggu masuk jam operasional jika aktif
        if op_active and not job.is_dry_run:
            sh, sm = map(int, op_start.split(":"))
            eh, em = map(int, op_end.split(":"))
            while True:
                now_t = datetime.now().time()
                if _dt_time(sh, sm) <= now_t <= _dt_time(eh, em):
                    break
                if _cancel_flag_get(job_id):
                    break
                await asyncio.sleep(60)  # cek tiap menit

        if _cancel_flag_get(job_id):
            remaining = len(recs) - i
            skipped += remaining
            async with AsyncSessionLocal() as s:
                await s.execute(
                    _t("UPDATE broadcast_recipients SET status='skipped', error='dibatalkan' "
                       "WHERE job_id=:jid AND status='pending'"),
                    {"jid": job_id}
                )
                await s.execute(
                    _t("UPDATE broadcast_jobs SET status='cancelled', sent=:s, failed=:f, "
                       "skipped=:sk, completed_at=NOW() WHERE id=:id"),
                    {"s": sent, "f": failed, "sk": skipped, "id": job_id}
                )
                await s.commit()
            await broadcast_job_progress(job_id, "cancelled", sent, failed, skipped, job.total)
            _cancel_flag_pop(job_id)
            return

        # Cek batas harian
        if not job.is_dry_run and (today_sent_base + sent) >= max_per_day:
            remaining = len(recs) - i
            skipped += remaining
            limit_msg = f"batas harian tercapai ({today_sent_base + sent}/{max_per_day})"
            async with AsyncSessionLocal() as s:
                await s.execute(
                    _t("UPDATE broadcast_recipients SET status='skipped', error=:e "
                       "WHERE job_id=:jid AND status='pending'"),
                    {"jid": job_id, "e": limit_msg}
                )
                await s.execute(
                    _t("UPDATE broadcast_jobs SET status='cancelled', sent=:s, failed=:f, "
                       "skipped=:sk, completed_at=NOW() WHERE id=:id"),
                    {"s": sent, "f": failed, "sk": skipped, "id": job_id}
                )
                await s.commit()
            await broadcast_job_progress(job_id, "cancelled", sent, failed, skipped, job.total)
            _cancel_flag_pop(job_id)
            return

        # Skip jika diblokir
        if await _is_blocked(rec.phone_number):
            async with AsyncSessionLocal() as s:
                await s.execute(
                    _t("UPDATE broadcast_recipients SET status='skipped', error='nomor diblokir' WHERE id=:id"),
                    {"id": rec.id}
                )
                await s.commit()
            skipped += 1
        elif job.is_dry_run:
            # Dry run — simulasi kirim tanpa menghubungi agent
            await asyncio.sleep(_rand.uniform(0.3, 0.8))
            async with AsyncSessionLocal() as s:
                await s.execute(
                    _t("UPDATE broadcast_recipients SET status='sent', sent_at=NOW(), "
                       "error='[DRY RUN] tidak benar-benar dikirim' WHERE id=:id"),
                    {"id": rec.id}
                )
                await s.commit()
            sent += 1
        else:
            try:
                payload: dict = {"phone": rec.phone_number, "sender_type": "broadcast"}
                _name = rec.contact_name or ""
                if job.media_base64:
                    payload["media_base64"] = job.media_base64
                    payload["mimetype"]     = job.media_mimetype or "application/octet-stream"
                    payload["filename"]     = job.media_filename or "file"
                    if job.message:
                        payload["caption"] = _micro_vary(_apply_placeholders(job.message, _name, greeting_fmt))
                else:
                    payload["message"] = _micro_vary(_apply_placeholders(job.message or "", _name, greeting_fmt))

                async with _hx.AsyncClient(timeout=60) as hc:
                    resp = await hc.post(f"http://localhost:{port}/send", json=payload)

                if resp.status_code < 400:
                    resp_json = resp.json()
                    if resp_json.get("status") == "skipped" and resp_json.get("reason") == "not_on_wa":
                        # Nomor tidak terdaftar di WA — skip, bukan gagal
                        async with AsyncSessionLocal() as s:
                            await s.execute(
                                _t("UPDATE broadcast_recipients SET status='skipped', "
                                   "error='nomor tidak terdaftar di WhatsApp' WHERE id=:id"),
                                {"id": rec.id}
                            )
                            await s.commit()
                        skipped += 1
                    else:
                        async with AsyncSessionLocal() as s:
                            await s.execute(
                                _t("UPDATE broadcast_recipients SET status='sent', sent_at=NOW() WHERE id=:id"),
                                {"id": rec.id}
                            )
                            await s.commit()
                        # Pesan broadcast disimpan via /send handler → webhook message-out langsung.
                        # Jika contact_name ada (mode import), update DB langsung.
                        if rec.contact_name:
                            async with AsyncSessionLocal() as s:
                                await s.execute(
                                    _t("UPDATE conversations SET contact_name=:n "
                                       "WHERE phone_number=:p AND contact_name IS NULL"),
                                    {"n": rec.contact_name, "p": rec.phone_number}
                                )
                                await s.commit()
                        consecutive_fails = 0
                        sent += 1
                else:
                    raise Exception(f"agent {resp.status_code}")
            except Exception as ex:
                async with AsyncSessionLocal() as s:
                    await s.execute(
                        _t("UPDATE broadcast_recipients SET status='failed', error=:e WHERE id=:id"),
                        {"id": rec.id, "e": (str(ex) or repr(ex))[:300]}
                    )
                    await s.commit()
                failed += 1
                consecutive_fails += 1
                # Jika 5 gagal berturut-turut, pause 5 menit — kemungkinan device distress
                if consecutive_fails >= 5:
                    await asyncio.sleep(300)
                    consecutive_fails = 0

        # Update progress di DB + WebSocket
        async with AsyncSessionLocal() as s:
            await s.execute(
                _t("UPDATE broadcast_jobs SET sent=:s, failed=:f, skipped=:sk WHERE id=:id"),
                {"s": sent, "f": failed, "sk": skipped, "id": job_id}
            )
            await s.commit()
        await broadcast_job_progress(job_id, "running", sent, failed, skipped, job.total)

        # Delay sebelum kirim berikutnya (dry run pakai delay mini)
        if i < len(recs) - 1 and not _cancel_flag_get(job_id):
            delay = _rand.uniform(0.3, 0.8) if job.is_dry_run else _rand.uniform(d_min, d_max)
            await asyncio.sleep(delay)
            if not job.is_dry_run:
                # Burst break: setiap 20 pesan istirahat panjang (simulasi perilaku manusia)
                if (i + 1) % 20 == 0:
                    burst_break = _rand.uniform(180, 420)  # 3–7 menit
                    await asyncio.sleep(burst_break)
                # Distraction pause: ~8% peluang per pesan — jeda acak 30–150 detik
                elif _rand.random() < 0.08:
                    await asyncio.sleep(_rand.uniform(30, 150))

    final = "failed" if (sent == 0 and len(recs) > 0) else "completed"
    async with AsyncSessionLocal() as s:
        await s.execute(
            _t("UPDATE broadcast_jobs SET status=:st, sent=:s, failed=:f, skipped=:sk, "
               "completed_at=NOW() WHERE id=:id"),
            {"st": final, "s": sent, "f": failed, "sk": skipped, "id": job_id}
        )
        await s.commit()
    await broadcast_job_progress(job_id, final, sent, failed, skipped, job.total)
    _cancel_flag_pop(job_id)


@router.post("/broadcast", dependencies=[_auth])
async def create_broadcast(body: BroadcastCreate, user=Depends(get_current_user)):
    import re as _re2, uuid as _uuid
    _validate_device_id(body.device_id)

    if not body.message and not body.media_base64:
        raise HTTPException(400, "Pesan atau file wajib diisi")
    if not body.phone_numbers and not body.contacts:
        raise HTTPException(400, "Minimal 1 nomor penerima")

    if body.media_base64:
        from db.models import get_settings_cached
        sc = await get_settings_cached()
        max_mb = float(sc.get("broadcast_max_file_mb", "10"))
        if len(body.media_base64) > max_mb * 1024 * 1024 * 1.37:
            raise HTTPException(413, f"File terlalu besar. Maksimal {int(max_mb)}MB.")

    # Validasi device connected
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as s:
        row = (await s.execute(
            text("SELECT status FROM device_registry WHERE device_id=:d"),
            {"d": body.device_id}
        )).fetchone()
        if not row or row.status != "connected":
            raise HTTPException(400, "Device tidak dalam status Terhubung")

    # Cek tidak ada job running di device yang sama
    async with AsyncSessionLocal() as s:
        running = (await s.execute(
            text("SELECT id FROM broadcast_jobs WHERE device_id=:d AND status='running'"),
            {"d": body.device_id}
        )).fetchone()
        if running:
            raise HTTPException(409, "Device ini sedang menjalankan broadcast lain. Batalkan terlebih dahulu.")

    # Cek cooldown per device — cegah blast terlalu sering pada device yang sama
    if not body.dry_run:
        from db.models import get_settings_cached as _gsc
        _sc_cd = await _gsc()
        _cooldown_days = int(_sc_cd.get("broadcast_device_cooldown_days", "2"))
        if _cooldown_days > 0:
            async with AsyncSessionLocal() as s:
                _last = (await s.execute(
                    text("SELECT completed_at FROM broadcast_jobs "
                         "WHERE device_id=:d AND status='completed' "
                         "ORDER BY completed_at DESC LIMIT 1"),
                    {"d": body.device_id}
                )).fetchone()
            if _last and _last.completed_at:
                from datetime import datetime, timezone
                _completed = _last.completed_at
                if _completed.tzinfo is None:
                    _completed = _completed.replace(tzinfo=timezone.utc)
                _since_days = (datetime.now(timezone.utc) - _completed).total_seconds() / 86400
                if _since_days < _cooldown_days:
                    _remaining = _cooldown_days - _since_days
                    _rem_h = int(_remaining * 24)
                    raise HTTPException(
                        429,
                        f"Device {body.device_id} baru selesai blast {int(_since_days * 24)} jam lalu. "
                        f"Cooldown {_cooldown_days} hari — tunggu {_rem_h} jam lagi. "
                        f"(Atur di Pengaturan → broadcast_device_cooldown_days, 0 = nonaktif)"
                    )

    # Resolve phones & name_map dari mode percakapan atau excel/csv
    phones = []
    name_map: dict = {}
    if body.contacts:
        # Mode excel/csv — nama sudah disertakan
        for c in body.contacts:
            clean = _re2.sub(r'\D', '', c.phone)
            if len(clean) >= 7:
                phones.append(clean)
                if c.name:
                    name_map[clean] = c.name
    else:
        # Mode percakapan — ambil nama dari DB
        for p in (body.phone_numbers or []):
            clean = _re2.sub(r'\D', '', p)
            if len(clean) >= 7:
                phones.append(clean)
        if phones:
            async with AsyncSessionLocal() as s:
                name_rows = (await s.execute(
                    text("SELECT DISTINCT ON (phone_number) phone_number, contact_name "
                         "FROM conversations WHERE phone_number = ANY(:phones) "
                         "ORDER BY phone_number, timestamp DESC"),
                    {"phones": phones}
                )).fetchall()
            name_map = {r.phone_number: r.contact_name for r in name_rows}

    if not phones:
        raise HTTPException(400, "Tidak ada nomor valid")

    # Validasi & parse scheduled_at
    from datetime import datetime, timezone, time as dt_time
    scheduled_dt = None
    if body.scheduled_at:
        try:
            scheduled_dt = datetime.fromisoformat(body.scheduled_at.replace("Z", "+00:00"))
            if scheduled_dt.tzinfo is None:
                scheduled_dt = scheduled_dt.replace(tzinfo=timezone.utc)
        except ValueError:
            raise HTTPException(400, "Format scheduled_at tidak valid. Gunakan ISO 8601.")
        if scheduled_dt <= datetime.now(timezone.utc):
            raise HTTPException(400, "Waktu jadwal harus di masa depan.")
        # Validasi jam operasional
        from db.models import get_settings_cached
        _sc = await get_settings_cached()
        op_active = _sc.get("operating_hours_active", "true").lower() == "true"
        if op_active:
            op_start = _sc.get("operating_hours_start", "08:00")
            op_end   = _sc.get("operating_hours_end",   "21:00")
            sh, sm = map(int, op_start.split(":"))
            eh, em = map(int, op_end.split(":"))
            local_time = scheduled_dt.astimezone().time()
            if not (dt_time(sh, sm) <= local_time <= dt_time(eh, em)):
                raise HTTPException(400, f"Waktu jadwal di luar jam operasional ({op_start}–{op_end}).")

    import uuid as _uuid2, hashlib as _hl
    job_id = _uuid2.uuid4()
    initial_status = "scheduled" if scheduled_dt else "pending"

    # Advisory lock per device_id — cegah race condition dua job running bersamaan
    lock_key = int(_hl.md5(body.device_id.encode()).hexdigest()[:8], 16)
    async with AsyncSessionLocal() as s:
        await s.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": lock_key})
        # Re-check di dalam lock
        running = (await s.execute(
            text("SELECT id FROM broadcast_jobs WHERE device_id=:d AND status='running'"),
            {"d": body.device_id}
        )).fetchone()
        if running:
            raise HTTPException(409, "Device ini sedang menjalankan broadcast lain. Batalkan terlebih dahulu.")

        await s.execute(
            text("INSERT INTO broadcast_jobs(id,device_id,message,media_base64,"
                 "media_mimetype,media_filename,total,is_dry_run,created_by,status,scheduled_at,created_at) "
                 "VALUES(:id,:dev,:msg,:mb64,:mime,:fname,:total,:dry,:by,:status,:sched,NOW())"),
            {"id": job_id, "dev": body.device_id, "msg": body.message,
             "mb64": body.media_base64, "mime": body.media_mimetype,
             "fname": body.media_filename, "total": len(phones),
             "dry": body.dry_run, "by": user["username"],
             "status": initial_status, "sched": scheduled_dt}
        )
        for phone in phones:
            await s.execute(
                text("INSERT INTO broadcast_recipients(job_id,phone_number,contact_name,status) "
                     "VALUES(:jid,:p,:n,'pending')"),
                {"jid": job_id, "p": phone, "n": name_map.get(phone)}
            )
        await s.commit()

    if not scheduled_dt:
        asyncio.create_task(_run_broadcast(str(job_id)))
    return {"job_id": str(job_id), "total": len(phones), "scheduled_at": scheduled_dt.isoformat() if scheduled_dt else None}


@router.get("/broadcast", dependencies=[_auth])
async def list_broadcasts():
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as s:
        rows = (await s.execute(
            text("SELECT id, device_id, message, media_filename, total, sent, failed, skipped, "
                 "status, is_dry_run, created_by, created_at, scheduled_at, started_at, completed_at "
                 "FROM broadcast_jobs ORDER BY created_at DESC LIMIT 100")
        )).fetchall()
    return {"jobs": [dict(r._mapping) for r in rows]}


@router.get("/broadcast/{job_id}", dependencies=[_auth])
async def get_broadcast(job_id: str):
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as s:
        job = (await s.execute(
            text("SELECT id, device_id, message, media_filename, media_mimetype, total, sent, "
                 "failed, skipped, status, created_by, created_at, scheduled_at, started_at, completed_at "
                 "FROM broadcast_jobs WHERE id=:id"),
            {"id": job_id}
        )).fetchone()
        if not job:
            raise HTTPException(404, "Job tidak ditemukan")
        recs = (await s.execute(
            text("SELECT phone_number, contact_name, status, error, sent_at "
                 "FROM broadcast_recipients WHERE job_id=:jid ORDER BY id"),
            {"jid": job_id}
        )).fetchall()
    return {"job": dict(job._mapping), "recipients": [dict(r._mapping) for r in recs]}


@router.post("/broadcast/{job_id}/cancel", dependencies=[_auth])
async def cancel_broadcast(job_id: str):
    # Job scheduled yang belum jalan bisa langsung dibatalkan di DB
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as s:
        row = (await s.execute(
            text("SELECT status FROM broadcast_jobs WHERE id=:id"), {"id": job_id}
        )).fetchone()
        if row and row.status == "scheduled":
            await s.execute(
                text("UPDATE broadcast_jobs SET status='cancelled', completed_at=NOW() WHERE id=:id"),
                {"id": job_id}
            )
            await s.execute(
                text("UPDATE broadcast_recipients SET status='skipped', error='dijadwalkan dibatalkan' "
                     "WHERE job_id=:jid AND status='pending'"),
                {"jid": job_id}
            )
            await s.commit()
            return {"status": "cancelled", "job_id": job_id}
    _cancel_flag_set(job_id, True)
    return {"status": "cancel_requested", "job_id": job_id}


@router.delete("/broadcast/{job_id}", dependencies=[_auth])
async def delete_broadcast(job_id: str, user=Depends(get_current_user)):
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as s:
        job = (await s.execute(
            text("SELECT status, created_by FROM broadcast_jobs WHERE id=:id"), {"id": job_id}
        )).fetchone()
        if not job:
            raise HTTPException(404, "Job tidak ditemukan")
        if job.status == "running":
            raise HTTPException(409, "Tidak bisa hapus job yang sedang berjalan. Batalkan dulu.")
        if job.created_by != user["username"] and user.get("role") != "superadmin":
            raise HTTPException(403, "Hanya pembuat job atau superadmin yang bisa menghapus.")
        await s.execute(text("DELETE FROM broadcast_jobs WHERE id=:id"), {"id": job_id})
        await s.commit()
    return {"status": "deleted"}


# ── Blocked Numbers ───────────────────────────────────────────────────────────

class BlockRequest(BaseModel):
    phone_number: str
    reason: str | None = None


@router.get("/blocked-numbers", dependencies=[_auth])
async def list_blocked():
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT phone_number, reason, blocked_at, blocked_by "
                 "FROM blocked_numbers ORDER BY blocked_at DESC")
        )
        return {"blocked": [dict(r._mapping) for r in result.fetchall()]}


@router.post("/blocked-numbers", dependencies=[_auth])
async def block_number(body: BlockRequest, user=Depends(get_current_user)):
    phone = _re.sub(r'\D', '', body.phone_number)
    if len(phone) < 8:
        raise HTTPException(status_code=400, detail="Nomor tidak valid")
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("INSERT INTO blocked_numbers(phone_number, reason, blocked_by, blocked_at) "
                 "VALUES(:p,:r,:u,NOW()) ON CONFLICT(phone_number) DO UPDATE "
                 "SET reason=EXCLUDED.reason, blocked_at=NOW(), blocked_by=EXCLUDED.blocked_by"),
            {"p": phone, "r": (body.reason or "manual")[:200], "u": user["username"]}
        )
        await session.commit()
    return {"status": "blocked", "phone_number": phone}


@router.delete("/blocked-numbers/{phone_number}", dependencies=[_auth])
async def unblock_number(phone_number: str):
    phone = _re.sub(r'\D', '', phone_number)
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("DELETE FROM blocked_numbers WHERE phone_number=:p"), {"p": phone}
        )
        await session.commit()
    return {"status": "unblocked", "phone_number": phone}


# ── Spam Keywords ─────────────────────────────────────────────────────────────

class KeywordRequest(BaseModel):
    keyword: str


@router.get("/spam-keywords", dependencies=[_auth])
async def list_keywords():
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT keyword FROM spam_keywords ORDER BY keyword")
        )
        return {"keywords": [r.keyword for r in result.fetchall()]}


@router.post("/spam-keywords", dependencies=[_auth])
async def add_keyword(body: KeywordRequest):
    kw = body.keyword.strip().lower()[:200]
    if not kw:
        raise HTTPException(status_code=400, detail="Keyword tidak boleh kosong")
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("INSERT INTO spam_keywords(keyword) VALUES(:k) ON CONFLICT DO NOTHING"),
            {"k": kw}
        )
        await session.commit()
    global _kw_cache_ts; _kw_cache_ts = 0.0  # invalidate cache
    return {"status": "added", "keyword": kw}


@router.delete("/spam-keywords/{keyword}", dependencies=[_auth])
async def delete_keyword(keyword: str):
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("DELETE FROM spam_keywords WHERE keyword=:k"), {"k": keyword}
        )
        await session.commit()
    global _kw_cache_ts; _kw_cache_ts = 0.0  # invalidate cache
    return {"status": "deleted", "keyword": keyword}


@router.get("/spam-patterns", dependencies=[_auth])
async def list_builtin_patterns():
    """Kembalikan daftar pattern bawaan untuk ditampilkan di UI."""
    return {"patterns": _SPAM_PATTERNS_META}


# ── AI Analysis ───────────────────────────────────────────────────────────────

class AnalysisRequest(BaseModel):
    prompt: str
    date_from: str | None = None
    date_to: str | None = None
    device_id: str | None = None
    max_messages: int = 300


@router.post("/analysis/query", dependencies=[_auth])
async def analysis_query(body: AnalysisRequest):
    from db.models import AsyncSessionLocal, get_setting_value
    from sqlalchemy import text
    from datetime import datetime, timedelta, timezone
    import openai as _openai

    if not body.prompt.strip():
        raise HTTPException(status_code=400, detail="prompt tidak boleh kosong")

    _validate_date_range(body.date_from or "2000-01-01", body.date_to or "2099-01-01")

    today    = datetime.now(timezone.utc).astimezone().strftime('%Y-%m-%d')
    week_ago = (datetime.now(timezone.utc).astimezone() - timedelta(days=7)).strftime('%Y-%m-%d')
    date_from = body.date_from or week_ago
    date_to   = body.date_to   or today

    df     = datetime.fromisoformat(date_from)
    dt_end = datetime.fromisoformat(date_to + "T23:59:59")

    params: dict = {"df": df, "dt": dt_end, "limit": min(body.max_messages, 1000)}
    dev_filter = ""
    if body.device_id:
        _validate_device_id(body.device_id)
        dev_filter = "AND device_id = :dev"
        params["dev"] = body.device_id

    async with AsyncSessionLocal() as session:
        result = await session.execute(text(f"""
            SELECT phone_number, contact_name, direction, sender_type, message, timestamp
            FROM conversations
            WHERE timestamp BETWEEN :df AND :dt
            AND phone_number NOT IN (SELECT phone_number FROM blocked_numbers)
            {dev_filter}
            ORDER BY timestamp DESC
            LIMIT :limit
        """), params)
        rows = result.fetchall()

    if not rows:
        return {"answer": "Tidak ada data percakapan dalam periode yang dipilih.", "messages_analyzed": 0}

    lines = []
    for r in rows:
        name   = r.contact_name or r.phone_number
        arrow  = "←" if r.direction == "in" else "→"
        sender = {"ai_agent": "[AI]", "human_cs": "[CS]", "customer": "[Customer]"}.get(r.sender_type, "")
        ts_str = r.timestamp.strftime('%d/%m %H:%M') if hasattr(r.timestamp, 'strftime') else str(r.timestamp)[:16]
        lines.append(f"{ts_str} {arrow} {name} {sender}: {str(r.message)[:300]}")

    context = "\n".join(lines)

    s = await get_settings_cached()
    analyst_tone  = s.get("analyst_tone",          "profesional dan ringkas")
    analyst_style = s.get("analyst_language_style", "gunakan bahasa yang jelas dan lugas, fokus pada fakta dan angka dari data")

    system_msg = (
        "Kamu adalah analis data percakapan untuk platform customer service ini.\n"
        "Data percakapan diberikan dalam format: [waktu] [← masuk/→ keluar] [nama/nomor] [pengirim]: [pesan]\n\n"
        f"Nada bicara: {analyst_tone}.\n"
        f"Gaya bahasa: {analyst_style}\n\n"
        "ATURAN KETAT — ikuti tanpa pengecualian:\n"
        "1. Jawab HANYA berdasarkan data percakapan yang diberikan — jangan mengarang, jangan gunakan pengetahuan umum.\n"
        "2. Jika pertanyaan TIDAK berkaitan dengan data percakapan ini (misalnya: pertanyaan umum, coding, pengetahuan dunia, hal di luar CS platform ini), "
        "tolak dengan sopan dan minta pertanyaan yang relevan. Contoh tolakan: "
        "\"Pertanyaan ini di luar cakupan data percakapan yang tersedia. Silakan tanyakan sesuatu yang berkaitan dengan riwayat percakapan customer, "
        "performa CS, atau statistik platform ini.\"\n"
        "3. Jika data tidak cukup untuk menjawab pertanyaan yang relevan, katakan dengan jelas.\n"
        "4. Jika pertanyaan memerlukan hitungan, lakukan secara eksplisit dari data.\n"
        "5. Jawab dalam Bahasa Indonesia, ringkas dan spesifik."
    )
    user_msg = (
        f"Data percakapan ({len(rows)} pesan, periode {date_from} s/d {date_to}):\n\n"
        f"{context}\n\n---\nPertanyaan: {body.prompt}"
    )

    # Resolusi provider
    ai_provider    = await get_setting_value("ai_provider",    "online")
    ollama_model   = await get_setting_value("ollama_model",   "llama3")
    ollama_url     = await get_setting_value("ollama_base_url","http://localhost:11434/v1")
    analysis_model = await get_setting_value("analysis_model", "gpt-4o-mini")
    ai_model       = await get_setting_value("ai_model",       "gpt-4o")
    ai_base_url    = (await get_setting_value("ai_base_url",   "") or "").strip()

    if ai_provider == "ollama":
        client = _openai.AsyncOpenAI(base_url=ollama_url, api_key="ollama")
        model  = ollama_model
    else:  # online
        api_key = _os.getenv("LLM_API_KEY")
        if not api_key:
            raise HTTPException(status_code=503, detail="LLM_API_KEY tidak dikonfigurasi di .env")
        kwargs = {"api_key": api_key}
        if ai_base_url:
            kwargs["base_url"] = ai_base_url
        client = _openai.AsyncOpenAI(**kwargs)
        model  = analysis_model or ai_model

    try:
        response = await client.chat.completions.create(
            model=model,
            messages=[
                {"role": "system", "content": system_msg},
                {"role": "user",   "content": user_msg},
            ],
            max_tokens=1200,
            temperature=0.2,
        )
        answer = response.choices[0].message.content
    except _openai.AuthenticationError:
        raise HTTPException(status_code=503, detail="API key tidak valid atau tidak memiliki akses")
    except _openai.RateLimitError:
        raise HTTPException(status_code=429, detail="Rate limit tercapai. Coba lagi sebentar.")
    except _openai.APIConnectionError:
        raise HTTPException(status_code=503, detail="Tidak bisa terhubung ke LLM provider. Periksa koneksi atau URL Ollama.")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"LLM error: {str(e)}")

    return {"answer": answer, "messages_analyzed": len(rows), "provider": ai_provider, "model": model}


# ── Settings ──────────────────────────────────────────────────────────────────

SETTINGS_DEFAULTS = {
    "confidence_auto_send":  "0.85",
    "confidence_warn":       "0.0",
    "operating_hours_start":          "08:00",
    "operating_hours_end":            "21:00",
    "operating_hours_active":         "true",
    "outside_hours_reply_enabled":    "false",
    "outside_hours_message":          "Halo! Terima kasih sudah menghubungi kami. Saat ini tim CS kami sedang tidak aktif. Kami akan segera membalas pesan Anda pada jam operasional kami. Mohon ditunggu ya.",
    # Sapaan broadcast (WA & Email)
    "broadcast_greeting":             "Halo, {nama}!",
    # Broadcast WA
    "broadcast_delay_min":            "5",
    "broadcast_delay_max":            "15",
    "broadcast_max_file_mb":          "10",
    "broadcast_max_per_day":          "200",
    # Email Broadcast
    "email_delay_min":                "2",
    "email_delay_max":                "5",
    "email_max_per_day":              "500",
    "email_max_per_job":              "1000",
    "email_max_attachment_mb":        "10",
    "rate_limit_per_hour":   "60",
    "humanlike_delay_min":   "2",
    "humanlike_delay_max":   "12",
    # Persona CS (balas pesan customer via WA)
    "persona_name":          "Sari",
    "persona_gender":        "perempuan",
    "persona_tone":          "ramah dan profesional",
    "persona_description":   "Staf customer service yang helpful, sabar, dan komunikatif. Tidak terkesan kaku atau robotic.",
    "persona_language_style":"gunakan bahasa sehari-hari yang sopan, boleh pakai 'kak' untuk menyapa, hindari kata-kata formal berlebihan",
    # Persona Analis (jawab pertanyaan admin di fitur Tanya AI)
    "analyst_tone":          "profesional dan ringkas",
    "analyst_language_style":"gunakan bahasa yang jelas dan lugas, fokus pada fakta dan angka dari data",
    # LLM Provider
    "ai_provider":    "online",                    # online | ollama
    "ai_model":       "gpt-4o",                    # model untuk online LLM
    "ai_base_url":    "",                          # kosong = OpenAI, isi = compatible endpoint
    "analysis_model": "gpt-4o-mini",               # model untuk Tanya Analis AI
    "ollama_base_url":"http://localhost:11434/v1",  # URL Ollama server
    "ollama_model":   "llama3",                    # model Ollama
    # Fluiditas percakapan (fitur eksperimental, default OFF — aktifkan setelah observasi)
    "fluiditas_conversation_memory":  "false",  # ringkas histori panjang (>20 pesan) jadi summary + pesan terakhir
    "fluiditas_clarifying_question":  "false",  # izinkan AI nanya balik (klarifikasi) sebelum mark_as_unhandled
    # Embedding Provider (Knowledge Base) — independent dari chat LLM
    "embed_provider":        "",         # online | ollama — wajib diisi, tidak ada default
    "embed_base_url":        "",
    "embed_model":           "",
    "embed_api_key":         "",         # deprecated — key diambil dari EMBEDDING_API_KEY di .env
}

@router.get("/settings", dependencies=[_auth])
async def get_settings_all():
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT key, value FROM global_settings WHERE key = ANY(:keys)"),
            {"keys": list(SETTINGS_DEFAULTS.keys())}
        )
        stored = {r.key: r.value for r in result.fetchall()}
        # Merge dengan defaults
        merged = {k: stored.get(k, v) for k, v in SETTINGS_DEFAULTS.items()}
        return {"settings": merged}


@router.post("/settings", dependencies=[_auth])
async def update_settings(body: dict):
    from db.models import AsyncSessionLocal, invalidate_settings_cache
    from sqlalchemy import text
    allowed = set(SETTINGS_DEFAULTS.keys())
    async with AsyncSessionLocal() as session:
        for key, value in body.items():
            if key not in allowed:
                continue
            await session.execute(
                text("INSERT INTO global_settings(key, value) VALUES(:k, :v) "
                     "ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()"),
                {"k": key, "v": str(value)}
            )
        await session.commit()
    invalidate_settings_cache()
    return {"status": "saved"}
