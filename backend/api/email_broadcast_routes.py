"""Email Broadcast — kirim/jadwalkan email massal via SMTP."""
from __future__ import annotations
import os, asyncio, uuid as _uuid
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from api.auth_routes import get_current_user
_auth = Depends(get_current_user)

email_router = APIRouter(prefix="/api")

# ── cancel flags (sama dengan WA broadcast) ────────────────────────────────────
_cancel_flags: dict[str, bool] = {}
def _cflag_set(jid, v): _cancel_flags[str(jid)] = v
def _cflag_get(jid): return _cancel_flags.get(str(jid), False)
def _cflag_pop(jid): _cancel_flags.pop(str(jid), None)

# ── SMTP helper ───────────────────────────────────────────────────────────────
async def _send_email(
    to_email: str, to_name: str, subject: str, html_body: str,
    greeting_fmt: str = "Halo, {nama}!",
    attachment_base64: str = None, attachment_filename: str = None, attachment_mimetype: str = None,
):
    """Kirim 1 email via SMTP. Ganti {sapaan}/{nama} di html_body dengan to_name."""
    import aiosmtplib, base64 as _b64
    from email.mime.multipart import MIMEMultipart
    from email.mime.text import MIMEText
    from email.mime.base import MIMEBase
    from email import encoders
    from api.routes import _apply_placeholders

    host      = os.getenv("SMTP_HOST", "")
    port      = int(os.getenv("SMTP_PORT", "587"))
    user      = os.getenv("SMTP_USER", "")
    password  = os.getenv("SMTP_PASS", "")
    from_addr = os.getenv("SMTP_FROM", user)

    if not host or not user:
        raise RuntimeError("SMTP belum dikonfigurasi. Atur SMTP_HOST, SMTP_USER, SMTP_PASS di .env")

    body = _apply_placeholders(html_body, to_name, greeting_fmt)

    msg = MIMEMultipart("mixed")
    msg["Subject"] = subject
    msg["From"]    = from_addr
    msg["To"]      = f"{to_name} <{to_email}>" if to_name else to_email
    msg.attach(MIMEText(body, "html", "utf-8"))

    if attachment_base64 and attachment_filename:
        mime_type = attachment_mimetype or "application/octet-stream"
        main_type, sub_type = (mime_type.split("/", 1) if "/" in mime_type else ("application", "octet-stream"))
        part = MIMEBase(main_type, sub_type)
        part.set_payload(_b64.b64decode(attachment_base64))
        encoders.encode_base64(part)
        part.add_header("Content-Disposition", "attachment", filename=attachment_filename)
        msg.attach(part)

    use_tls = port == 465
    await aiosmtplib.send(
        msg,
        hostname=host,
        port=port,
        username=user,
        password=password,
        use_tls=use_tls,
        start_tls=not use_tls,
    )

# ── background worker ─────────────────────────────────────────────────────────
async def _run_email_broadcast(job_id: str):
    from db.models import AsyncSessionLocal
    from sqlalchemy import text as _t
    from api.websocket import broadcast_job_progress
    import logging, traceback

    _cflag_set(job_id, False)
    try:
        await _run_email_broadcast_inner(job_id)
    except Exception as exc:
        logging.error(f"_run_email_broadcast [{job_id}] unhandled: {exc}\n{traceback.format_exc()}")
        try:
            async with AsyncSessionLocal() as s:
                await s.execute(
                    _t("UPDATE email_broadcast_jobs SET status='failed', completed_at=NOW() WHERE id=:id"),
                    {"id": job_id}
                )
                await s.commit()
        except Exception:
            pass
        _cflag_pop(job_id)


async def _run_email_broadcast_inner(job_id: str):
    from db.models import AsyncSessionLocal, get_settings_cached
    from sqlalchemy import text as _t
    from api.websocket import broadcast_job_progress
    import random as _rand

    async with AsyncSessionLocal() as s:
        job = (await s.execute(_t("SELECT * FROM email_broadcast_jobs WHERE id=:id"), {"id": job_id})).fetchone()
        if not job:
            return
        await s.execute(
            _t("UPDATE email_broadcast_jobs SET status='running', started_at=NOW() WHERE id=:id"),
            {"id": job_id}
        )
        await s.commit()

    async with AsyncSessionLocal() as s:
        recs = (await s.execute(
            _t("SELECT id, email, name FROM email_broadcast_recipients "
               "WHERE job_id=:jid AND status='pending' ORDER BY id"),
            {"jid": job_id}
        )).fetchall()

    sc = await get_settings_cached()
    d_min        = float(sc.get("email_delay_min",    "2"))
    d_max        = float(sc.get("email_delay_max",    "5"))
    max_per_day  = int(sc.get("email_max_per_day",    "500"))
    greeting_fmt = sc.get("broadcast_greeting",       "Halo, {nama}!")

    # Hitung sudah berapa email terkirim hari ini
    async with AsyncSessionLocal() as s:
        today_sent_base = (await s.execute(
            _t("""SELECT COUNT(*) FROM email_broadcast_recipients er
                  JOIN email_broadcast_jobs ej ON er.job_id = ej.id
                  WHERE er.status = 'sent' AND er.sent_at >= CURRENT_DATE""")
        )).scalar() or 0

    sent = failed = skipped = 0

    for i, rec in enumerate(recs):
        if _cflag_get(job_id):
            remaining = len(recs) - i
            skipped += remaining
            async with AsyncSessionLocal() as s:
                await s.execute(
                    _t("UPDATE email_broadcast_recipients SET status='skipped', error='dibatalkan' "
                       "WHERE job_id=:jid AND status='pending'"), {"jid": job_id}
                )
                await s.execute(
                    _t("UPDATE email_broadcast_jobs SET status='cancelled', sent=:s, failed=:f, "
                       "skipped=:sk, completed_at=NOW() WHERE id=:id"),
                    {"s": sent, "f": failed, "sk": skipped, "id": job_id}
                )
                await s.commit()
            await broadcast_job_progress(job_id, "cancelled", sent, failed, skipped, job.total)
            _cflag_pop(job_id)
            return

        if (today_sent_base + sent) >= max_per_day:
            remaining = len(recs) - i
            skipped += remaining
            async with AsyncSessionLocal() as s:
                await s.execute(
                    _t("UPDATE email_broadcast_recipients SET status='skipped', error='batas harian tercapai' "
                       "WHERE job_id=:jid AND status='pending'"), {"jid": job_id}
                )
                await s.execute(
                    _t("UPDATE email_broadcast_jobs SET status='completed', sent=:s, failed=:f, "
                       "skipped=:sk, completed_at=NOW() WHERE id=:id"),
                    {"s": sent, "f": failed, "sk": skipped, "id": job_id}
                )
                await s.commit()
            await broadcast_job_progress(job_id, "completed", sent, failed, skipped, job.total)
            _cflag_pop(job_id)
            return

        try:
            await _send_email(
                rec.email, rec.name or "", job.subject, job.html_body,
                greeting_fmt=greeting_fmt,
                attachment_base64=job.attachment_base64,
                attachment_filename=job.attachment_filename,
                attachment_mimetype=job.attachment_mimetype,
            )
            async with AsyncSessionLocal() as s:
                await s.execute(
                    _t("UPDATE email_broadcast_recipients SET status='sent', sent_at=NOW() WHERE id=:id"),
                    {"id": rec.id}
                )
                await s.execute(
                    _t("UPDATE email_broadcast_jobs SET sent=sent+1 WHERE id=:id"), {"id": job_id}
                )
                await s.commit()
            sent += 1
        except Exception as exc:
            err_msg = str(exc)[:500]
            async with AsyncSessionLocal() as s:
                await s.execute(
                    _t("UPDATE email_broadcast_recipients SET status='failed', error=:e WHERE id=:id"),
                    {"id": rec.id, "e": err_msg}
                )
                await s.execute(
                    _t("UPDATE email_broadcast_jobs SET failed=failed+1 WHERE id=:id"), {"id": job_id}
                )
                await s.commit()
            failed += 1

        await broadcast_job_progress(job_id, "running", sent, failed, skipped, job.total)

        if i < len(recs) - 1:
            delay = _rand.uniform(d_min, d_max)
            await asyncio.sleep(delay)

    final = "completed" if failed == 0 else ("failed" if sent == 0 else "completed")
    async with AsyncSessionLocal() as s:
        await s.execute(
            _t("UPDATE email_broadcast_jobs SET status=:st, sent=:s, failed=:f, "
               "skipped=:sk, completed_at=NOW() WHERE id=:id"),
            {"st": final, "s": sent, "f": failed, "sk": skipped, "id": job_id}
        )
        await s.commit()
    await broadcast_job_progress(job_id, final, sent, failed, skipped, job.total)
    _cflag_pop(job_id)

# ── Pydantic models ───────────────────────────────────────────────────────────
class EmailRecipient(BaseModel):
    email: str
    name: Optional[str] = None

class EmailBroadcastCreate(BaseModel):
    subject: str
    html_body: str
    recipients: list[EmailRecipient]
    scheduled_at: Optional[str] = None
    attachment_base64: Optional[str] = None
    attachment_filename: Optional[str] = None
    attachment_mimetype: Optional[str] = None

class EmailTestRequest(BaseModel):
    recipients: list[EmailRecipient]
    subject: str
    html_body: str
    attachment_base64: Optional[str] = None
    attachment_filename: Optional[str] = None
    attachment_mimetype: Optional[str] = None

# ── Endpoints ─────────────────────────────────────────────────────────────────
@email_router.post("/email-broadcast/test", dependencies=[_auth])
async def test_email(body: EmailTestRequest):
    """Kirim email uji coba ke daftar penerima (tidak disimpan ke DB)."""
    from db.models import get_settings_cached
    valid = [r for r in body.recipients if r.email and "@" in r.email]
    if not valid:
        raise HTTPException(400, "Minimal 1 email penerima valid")
    sc = await get_settings_cached()
    greeting_fmt = sc.get("broadcast_greeting", "Halo, {nama}!")
    results = []
    for r in valid:
        try:
            await _send_email(
                r.email, r.name or "", body.subject, body.html_body,
                greeting_fmt=greeting_fmt,
                attachment_base64=body.attachment_base64,
                attachment_filename=body.attachment_filename,
                attachment_mimetype=body.attachment_mimetype,
            )
            results.append({"email": r.email, "status": "sent"})
        except RuntimeError as e:
            raise HTTPException(400, str(e))
        except Exception as e:
            results.append({"email": r.email, "status": "failed", "error": str(e)})
    sent = sum(1 for r in results if r["status"] == "sent")
    failed = len(results) - sent
    return {"sent": sent, "failed": failed, "results": results}


@email_router.post("/email-broadcast", dependencies=[_auth])
async def create_email_broadcast(body: EmailBroadcastCreate, user=Depends(get_current_user)):
    import uuid as _uuid2
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    from datetime import datetime, timezone

    if not body.subject.strip():
        raise HTTPException(400, "Subject wajib diisi")
    if not body.html_body.strip():
        raise HTTPException(400, "Isi email wajib diisi")

    valid = [r for r in body.recipients if r.email and "@" in r.email]
    if not valid:
        raise HTTPException(400, "Minimal 1 email penerima valid")

    from db.models import get_settings_cached as _gsc
    _sc = await _gsc()
    max_per_job = int(_sc.get("email_max_per_job", "1000"))
    if len(valid) > max_per_job:
        raise HTTPException(400, f"Jumlah penerima ({len(valid)}) melebihi batas per job ({max_per_job})")

    if body.attachment_base64:
        max_mb = float(_sc.get("email_max_attachment_mb", "10"))
        if len(body.attachment_base64) > max_mb * 1024 * 1024 * 1.37:
            raise HTTPException(413, f"Attachment terlalu besar. Maksimal {int(max_mb)}MB.")

    # Parse scheduled_at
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

    job_id = _uuid2.uuid4()
    initial_status = "scheduled" if scheduled_dt else "pending"

    async with AsyncSessionLocal() as s:
        await s.execute(
            text("INSERT INTO email_broadcast_jobs(id,subject,html_body,total,status,created_by,scheduled_at,"
                 "attachment_base64,attachment_filename,attachment_mimetype,created_at) "
                 "VALUES(:id,:subj,:body,:total,:status,:by,:sched,:ab64,:afname,:amime,NOW())"),
            {"id": job_id, "subj": body.subject, "body": body.html_body,
             "total": len(valid), "status": initial_status, "by": user["username"], "sched": scheduled_dt,
             "ab64": body.attachment_base64, "afname": body.attachment_filename, "amime": body.attachment_mimetype}
        )
        for r in valid:
            await s.execute(
                text("INSERT INTO email_broadcast_recipients(job_id,email,name,status) "
                     "VALUES(:jid,:email,:name,'pending')"),
                {"jid": job_id, "email": r.email.strip(), "name": (r.name or "").strip() or None}
            )
        await s.commit()

    if not scheduled_dt:
        asyncio.create_task(_run_email_broadcast(str(job_id)))

    return {"status": "created", "job_id": str(job_id), "total": len(valid),
            "scheduled": scheduled_dt.isoformat() if scheduled_dt else None}


@email_router.get("/email-broadcast", dependencies=[_auth])
async def list_email_broadcasts():
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as s:
        rows = (await s.execute(
            text("SELECT id,subject,total,sent,failed,skipped,status,created_by,created_at,scheduled_at,started_at,completed_at "
                 "FROM email_broadcast_jobs ORDER BY created_at DESC LIMIT 100")
        )).fetchall()
    return [dict(r._mapping) for r in rows]


@email_router.get("/email-broadcast/{job_id}", dependencies=[_auth])
async def get_email_broadcast(job_id: str):
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as s:
        job = (await s.execute(
            text("SELECT * FROM email_broadcast_jobs WHERE id=:id"), {"id": job_id}
        )).fetchone()
        if not job:
            raise HTTPException(404, "Job tidak ditemukan")
        recs = (await s.execute(
            text("SELECT email,name,status,error,sent_at FROM email_broadcast_recipients "
                 "WHERE job_id=:jid ORDER BY id"), {"jid": job_id}
        )).fetchall()
    return {**dict(job._mapping), "recipients": [dict(r._mapping) for r in recs]}


@email_router.post("/email-broadcast/{job_id}/cancel", dependencies=[_auth])
async def cancel_email_broadcast(job_id: str):
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as s:
        job = (await s.execute(
            text("SELECT status FROM email_broadcast_jobs WHERE id=:id"), {"id": job_id}
        )).fetchone()
        if not job:
            raise HTTPException(404, "Job tidak ditemukan")
        if job.status not in ("running", "pending", "scheduled"):
            raise HTTPException(400, f"Job tidak bisa dibatalkan (status: {job.status})")
        if job.status in ("pending", "scheduled"):
            await s.execute(
                text("UPDATE email_broadcast_jobs SET status='cancelled', completed_at=NOW() WHERE id=:id"),
                {"id": job_id}
            )
            await s.execute(
                text("UPDATE email_broadcast_recipients SET status='skipped', error='dibatalkan' "
                     "WHERE job_id=:jid AND status='pending'"), {"jid": job_id}
            )
            await s.commit()
            return {"status": "cancelled"}
    _cflag_set(job_id, True)
    return {"status": "cancelling"}


@email_router.delete("/email-broadcast/{job_id}", dependencies=[_auth])
async def delete_email_broadcast(job_id: str):
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as s:
        job = (await s.execute(
            text("SELECT status FROM email_broadcast_jobs WHERE id=:id"), {"id": job_id}
        )).fetchone()
        if not job:
            raise HTTPException(404, "Job tidak ditemukan")
        if job.status == "running":
            raise HTTPException(400, "Batalkan job terlebih dahulu sebelum menghapus")
        await s.execute(text("DELETE FROM email_broadcast_jobs WHERE id=:id"), {"id": job_id})
        await s.commit()
    return {"status": "deleted"}
