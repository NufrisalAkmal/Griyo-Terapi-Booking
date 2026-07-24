# load_dotenv WAJIB sebelum import lain agar os.getenv() di module-level terbaca
from dotenv import load_dotenv
load_dotenv()

import os, time
_tz = os.getenv("TZ")
if _tz:
    os.environ["TZ"] = _tz
    try:
        time.tzset()  # apply TZ ke C runtime (Linux/Mac)
    except AttributeError:
        pass  # Windows tidak punya tzset

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from contextlib import asynccontextmanager
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded
from api.routes import router
from api.auth_routes import auth_router
from api.websocket import ws_router
from api.email_broadcast_routes import email_router, _run_email_broadcast
from api.otp_routes import otp_router
from api.booking_routes import router as booking_router
import uvicorn

limiter = Limiter(key_func=get_remote_address)

import logging
import sys
from pythonjsonlogger import jsonlogger

def _setup_logging():
    handler = logging.StreamHandler(sys.stdout)
    fmt = jsonlogger.JsonFormatter(
        fmt="%(asctime)s %(levelname)s %(name)s %(message)s",
        datefmt="%Y-%m-%dT%H:%M:%S",
    )
    handler.setFormatter(fmt)
    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(logging.INFO)

_setup_logging()


async def _approval_cleanup():
    """Tandai approval yang pending > 1 jam sebagai timeout — cek setiap 10 menit."""
    import asyncio as _aio
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    while True:
        await _aio.sleep(600)
        try:
            async with AsyncSessionLocal() as s:
                await s.execute(text(
                    "UPDATE approval_queue SET status='timeout', resolved_at=NOW() "
                    "WHERE status='pending' AND created_at < NOW() - INTERVAL '1 hour'"
                ))
                await s.commit()
        except Exception as e:
            import logging
            logging.error(f"approval_cleanup error: {e}")


async def _email_broadcast_scheduler():
    """Cek setiap 60 detik — jalankan email broadcast scheduled yang sudah waktunya."""
    import asyncio as _aio
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    while True:
        await _aio.sleep(60)
        try:
            async with AsyncSessionLocal() as s:
                rows = (await s.execute(
                    text("SELECT id FROM email_broadcast_jobs "
                         "WHERE status='scheduled' AND scheduled_at <= NOW()")
                )).fetchall()
            for row in rows:
                _aio.create_task(_run_email_broadcast(str(row.id)))
        except Exception as e:
            import logging
            logging.error(f"email_broadcast_scheduler error: {e}")


async def _broadcast_scheduler():
    """Cek setiap 60 detik — jalankan job scheduled yang sudah waktunya."""
    import asyncio as _aio
    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    from api.routes import _run_broadcast
    while True:
        await _aio.sleep(60)
        try:
            async with AsyncSessionLocal() as s:
                rows = (await s.execute(
                    text("SELECT id FROM broadcast_jobs "
                         "WHERE status='scheduled' AND scheduled_at <= NOW()")
                )).fetchall()
            for row in rows:
                _aio.create_task(_run_broadcast(str(row.id)))
        except Exception as e:
            import logging
            logging.error(f"broadcast_scheduler error: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    import asyncio as _aio
    from db.models import init_db, AsyncSessionLocal
    from auth import seed_admin
    from sqlalchemy import text
    await init_db()
    await seed_admin()

    # Recovery: job yang stuck di 'running' saat server crash → tandai failed
    async with AsyncSessionLocal() as s:
        await s.execute(text(
            "UPDATE broadcast_jobs SET status='failed', completed_at=NOW() "
            "WHERE status='running'"
        ))
        await s.execute(text(
            "UPDATE broadcast_recipients SET status='failed', error='server restart' "
            "WHERE status='pending' AND job_id IN "
            "(SELECT id FROM broadcast_jobs WHERE status='failed' AND completed_at > NOW() - INTERVAL '5 seconds')"
        ))
        await s.commit()

    # Recovery: email broadcast jobs stuck di 'running'
    async with AsyncSessionLocal() as s:
        await s.execute(text(
            "UPDATE email_broadcast_jobs SET status='failed', completed_at=NOW() "
            "WHERE status='running'"
        ))
        await s.execute(text(
            "UPDATE email_broadcast_recipients SET status='failed', error='server restart' "
            "WHERE status='pending' AND job_id IN "
            "(SELECT id FROM email_broadcast_jobs WHERE status='failed' AND completed_at > NOW() - INTERVAL '5 seconds')"
        ))
        await s.commit()

    _aio.create_task(_broadcast_scheduler())
    _aio.create_task(_email_broadcast_scheduler())
    _aio.create_task(_approval_cleanup())
    yield

app = FastAPI(title="WA CS Platform API", lifespan=lifespan)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router)
app.include_router(auth_router)
app.include_router(ws_router)
app.include_router(email_router)
app.include_router(otp_router)
app.include_router(booking_router)

if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
