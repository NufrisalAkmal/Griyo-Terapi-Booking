"""
OTP Integration Routes
Endpoint kirim OTP via WhatsApp atau Email untuk digunakan project lain.
Auth: X-API-Key header (OTP_API_KEY di .env)
"""

import os
import re
import html
import httpx
import aiosmtplib
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from fastapi import APIRouter, HTTPException, Header, Depends
from pydantic import BaseModel, field_validator, model_validator
from sqlalchemy import text

otp_router = APIRouter(prefix="/otp", tags=["OTP Integration"])

_OTP_API_KEY   = os.getenv("OTP_API_KEY", "")
_SMTP_HOST     = os.getenv("SMTP_HOST", "localhost")
_SMTP_PORT     = int(os.getenv("SMTP_PORT", "1025"))
_SMTP_USER     = os.getenv("SMTP_USER", "")
_SMTP_PASS     = os.getenv("SMTP_PASS", "")
_SMTP_FROM     = os.getenv("SMTP_FROM", "noreply@smta.local")
_BACKEND_URL   = f"http://localhost:{os.getenv('BACKEND_PORT', '8000')}"

_RE_EMAIL = re.compile(r'^[^@\s]+@[^@\s]+\.[^@\s]+$')
_RE_PHONE = re.compile(r'^\d{7,15}$')


def _require_api_key(x_api_key: str = Header(..., alias="X-API-Key")):
    if not _OTP_API_KEY:
        raise HTTPException(status_code=503, detail="OTP_API_KEY belum dikonfigurasi di server")
    if x_api_key != _OTP_API_KEY:
        raise HTTPException(status_code=401, detail="API Key tidak valid")


_api_key_dep = Depends(_require_api_key)


async def _get_otp_device():
    """Ambil device OTP yang connected. Pesan error dibedakan: tidak dikonfigurasi vs offline."""
    from db.models import AsyncSessionLocal
    async with AsyncSessionLocal() as s:
        row = await s.execute(text(
            "SELECT device_id, status FROM device_registry WHERE is_otp_device = TRUE LIMIT 1"
        ))
        dev = row.fetchone()

    if not dev:
        raise HTTPException(
            status_code=503,
            detail="Belum ada device OTP yang dikonfigurasi. Tandai satu device sebagai Device OTP di halaman Perangkat CS."
        )
    if dev.status != "connected":
        raise HTTPException(
            status_code=503,
            detail=f"Device OTP '{dev.device_id}' tidak terhubung (status: {dev.status}). Pastikan device OTP dalam status Terhubung."
        )
    return dev.device_id


def _agent_port(device_id: str) -> int:
    import hashlib
    base   = int(os.getenv("WA_AGENT_BASE_PORT", "3000"))
    suffix = device_id.split("-")[-1]
    if suffix.isdigit():
        return base + (int(suffix) - 1)
    h = int(hashlib.md5(device_id.encode()).hexdigest(), 16)
    return base + 100 + (h % 900)


# ── Models ────────────────────────────────────────────────────────────────────

class SendWaRequest(BaseModel):
    phone_number: str
    message:      str

    @field_validator("phone_number")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        cleaned = re.sub(r'\D', '', v.strip())
        if not cleaned:
            raise ValueError("phone_number tidak boleh kosong")
        if not _RE_PHONE.match(cleaned):
            raise ValueError(
                "phone_number tidak valid — harus 7–15 digit angka, "
                "format internasional tanpa + (contoh: 6281234567890)"
            )
        return cleaned

    @field_validator("message")
    @classmethod
    def validate_message(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("message tidak boleh kosong")
        if len(v) > 4096:
            raise ValueError("message terlalu panjang (maks 4096 karakter)")
        return v


class SendEmailRequest(BaseModel):
    to:              str
    subject:         str
    otp_code:        str
    verify_url:      str | None = None
    expires_minutes: int        = 5
    app_name:        str | None = None

    @field_validator("to")
    @classmethod
    def validate_email(cls, v: str) -> str:
        v = v.strip().lower()
        if not v:
            raise ValueError("to (email) tidak boleh kosong")
        if not _RE_EMAIL.match(v):
            raise ValueError(f"Format email tidak valid: '{v}'")
        if len(v) > 254:
            raise ValueError("Alamat email terlalu panjang")
        return v

    @field_validator("subject")
    @classmethod
    def validate_subject(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("subject tidak boleh kosong")
        if len(v) > 200:
            raise ValueError("subject terlalu panjang (maks 200 karakter)")
        return v

    @field_validator("otp_code")
    @classmethod
    def validate_otp_code(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("otp_code tidak boleh kosong")
        if len(v) > 20:
            raise ValueError("otp_code terlalu panjang (maks 20 karakter)")
        return v

    @field_validator("expires_minutes")
    @classmethod
    def validate_expires(cls, v: int) -> int:
        if v < 1:
            raise ValueError("expires_minutes minimal 1")
        if v > 1440:
            raise ValueError("expires_minutes maksimal 1440 (24 jam)")
        return v

    @field_validator("verify_url")
    @classmethod
    def validate_verify_url(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = v.strip()
        if not v:
            return None
        if not re.match(r'^https?://', v, re.IGNORECASE):
            raise ValueError("verify_url harus diawali http:// atau https://")
        if len(v) > 2048:
            raise ValueError("verify_url terlalu panjang (maks 2048 karakter)")
        return v

    @field_validator("app_name")
    @classmethod
    def validate_app_name(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = v.strip()
        return v[:100] if v else None

    @model_validator(mode="after")
    def check_required(self):
        return self


# ── Endpoints ─────────────────────────────────────────────────────────────────

@otp_router.post("/send-wa", dependencies=[_api_key_dep])
async def send_otp_wa(body: SendWaRequest):
    """Kirim pesan OTP via WhatsApp menggunakan device OTP yang sedang connected."""
    device_id = await _get_otp_device()
    port      = _agent_port(device_id)

    try:
        async with httpx.AsyncClient(timeout=30) as c:
            resp = await c.post(
                f"http://localhost:{port}/send",
                json={"phone": body.phone_number, "message": body.message, "sender_type": "otp"}
            )
        if resp.status_code >= 400:
            raise HTTPException(status_code=502, detail=f"Agent error: {resp.text[:200]}")
    except httpx.TimeoutException:
        raise HTTPException(status_code=504, detail="Agent timeout — tidak ada respons dalam 30 detik")
    except httpx.RequestError as e:
        raise HTTPException(status_code=503, detail=f"Agent tidak bisa dihubungi: {type(e).__name__}")

    return {"status": "sent", "device_id": device_id, "phone": body.phone_number}


@otp_router.post("/send-email", dependencies=[_api_key_dep])
async def send_otp_email(body: SendEmailRequest):
    """Kirim email OTP dengan tombol verifikasi yang bisa diklik."""
    app_name = html.escape(body.app_name or os.getenv("VITE_APP_NAME", "SMTA"))
    subject  = html.escape(body.subject)
    otp_code = html.escape(body.otp_code)

    verify_block = ""
    if body.verify_url:
        safe_url = html.escape(body.verify_url, quote=True)
        verify_block = f"""
        <div style="text-align:center;margin:28px 0;">
          <a href="{safe_url}"
             style="background:#2563eb;color:#fff;padding:12px 32px;border-radius:8px;
                    text-decoration:none;font-weight:600;font-size:15px;display:inline-block;">
            Verifikasi Sekarang
          </a>
          <p style="margin-top:12px;font-size:12px;color:#9ca3af;">
            Atau salin URL ini ke browser:<br>
            <a href="{safe_url}" style="color:#2563eb;word-break:break-all;">{safe_url}</a>
          </p>
        </div>"""

    html_body = f"""<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family:sans-serif;background:#f9fafb;margin:0;padding:24px;">
  <div style="max-width:480px;margin:0 auto;background:#fff;border-radius:12px;
              padding:32px;box-shadow:0 1px 4px rgba(0,0,0,.08);">
    <h2 style="margin:0 0 8px;color:#111827;font-size:20px;">{app_name}</h2>
    <p style="color:#6b7280;font-size:14px;margin:0 0 24px;">{subject}</p>

    <div style="background:#f3f4f6;border-radius:8px;padding:16px 24px;text-align:center;margin-bottom:20px;">
      <p style="margin:0;font-size:13px;color:#6b7280;">Kode OTP kamu</p>
      <p style="margin:8px 0 0;font-size:36px;font-weight:700;letter-spacing:8px;color:#111827;">
        {otp_code}
      </p>
    </div>

    <p style="font-size:13px;color:#6b7280;text-align:center;margin:0;">
      Kode berlaku selama <strong>{body.expires_minutes} menit</strong>.
      Jangan bagikan kode ini kepada siapapun.
    </p>
    {verify_block}
    <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;">
    <p style="font-size:11px;color:#9ca3af;text-align:center;margin:0;">
      Email ini dikirim otomatis, mohon tidak membalas.
    </p>
  </div>
</body>
</html>"""

    msg = MIMEMultipart("alternative")
    msg["Subject"] = body.subject
    msg["From"]    = _SMTP_FROM
    msg["To"]      = body.to
    msg.attach(MIMEText(html_body, "html", "utf-8"))

    try:
        smtp_kw = dict(hostname=_SMTP_HOST, port=_SMTP_PORT)
        if _SMTP_USER and _SMTP_PASS:
            smtp_kw["username"] = _SMTP_USER
            smtp_kw["password"] = _SMTP_PASS
        if _SMTP_PORT == 465:
            smtp_kw["use_tls"] = True
        elif _SMTP_PORT == 587:
            smtp_kw["start_tls"] = True
        await aiosmtplib.send(msg, **smtp_kw)
    except aiosmtplib.SMTPConnectError:
        raise HTTPException(
            status_code=502,
            detail=f"Tidak bisa terhubung ke SMTP server ({_SMTP_HOST}:{_SMTP_PORT}). "
                   "Pastikan SMTP dikonfigurasi dengan benar di .env."
        )
    except aiosmtplib.SMTPAuthenticationError:
        raise HTTPException(status_code=502, detail="Autentikasi SMTP gagal. Periksa SMTP_USER dan SMTP_PASS di .env.")
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Gagal kirim email: {type(e).__name__}: {str(e)[:200]}")

    return {"status": "sent", "to": body.to}


# ── API Spec (superadmin only) ────────────────────────────────────────────────

from auth import require_superadmin

@otp_router.get("/spec", dependencies=[Depends(require_superadmin)])
async def get_otp_spec():
    """OpenAPI spec manual untuk integrasi OTP. Hanya superadmin."""
    base_url = _BACKEND_URL.replace("localhost", "YOUR_SERVER")
    return {
        "info": {
            "title": "OTP Integration API",
            "version": "1.0",
            "description": (
                "Endpoint untuk mengirim OTP via WhatsApp atau Email dari project lain. "
                "Semua endpoint memerlukan header `X-API-Key` dengan nilai `OTP_API_KEY` yang dikonfigurasi di .env server."
            ),
        },
        "auth": {
            "type": "API Key",
            "header": "X-API-Key",
            "value": "Isi dengan nilai OTP_API_KEY dari .env server",
        },
        "base_url": f"{base_url}/api",
        "endpoints": [
            {
                "method": "POST",
                "path": "/otp/send-wa",
                "summary": "Kirim OTP via WhatsApp",
                "description": (
                    "Mengirim pesan ke nomor WhatsApp menggunakan device OTP yang sedang connected. "
                    "Device OTP ditentukan oleh admin di halaman Perangkat CS (toggle '🔑 OTP'). "
                    "Jika tidak ada device OTP yang connected, endpoint mengembalikan 503."
                ),
                "headers": {"X-API-Key": "string (wajib)"},
                "request_body": {
                    "phone_number": "string — nomor tujuan format internasional tanpa + atau 0 di depan (contoh: 6281234567890). 7–15 digit. Non-digit otomatis dibuang.",
                    "message":      "string — isi pesan (maks 4096 karakter). Boleh mengandung *bold* WA.",
                },
                "response_200": {
                    "status":    "sent",
                    "device_id": "nama device yang digunakan",
                    "phone":     "nomor tujuan (sudah dinormalisasi, hanya digit)",
                },
                "errors": {
                    "401": "API Key tidak valid",
                    "422": "Validasi gagal — phone_number atau message tidak valid (lihat detail.errors)",
                    "503": "OTP_API_KEY belum dikonfigurasi, atau device OTP belum ditandai, atau device OTP tidak terhubung",
                    "502": "Agent WA tidak bisa dihubungi atau mengembalikan error",
                    "504": "Agent WA timeout (>30 detik)",
                },
                "example_request": {
                    "phone_number": "6281234567890",
                    "message": "Kode OTP kamu adalah *123456*. Berlaku 5 menit. Jangan bagikan ke siapapun.",
                },
                "example_curl": (
                    f'curl -X POST "{base_url}/api/otp/send-wa" \\\n'
                    '  -H "Content-Type: application/json" \\\n'
                    '  -H "X-API-Key: YOUR_OTP_API_KEY" \\\n'
                    '  -d \'{"phone_number":"6281234567890","message":"Kode OTP: 123456"}\''
                ),
            },
            {
                "method": "POST",
                "path": "/otp/send-email",
                "summary": "Kirim OTP via Email",
                "description": (
                    "Mengirim email HTML dengan kode OTP dan tombol verifikasi yang bisa diklik. "
                    "URL verifikasi (`verify_url`) dibuat oleh project pemanggil — project ini hanya menyisipkannya ke dalam template email."
                ),
                "headers": {"X-API-Key": "string (wajib)"},
                "request_body": {
                    "to":              "string (wajib) — alamat email penerima, format email valid",
                    "subject":         "string (wajib) — subjek email (maks 200 karakter)",
                    "otp_code":        "string (wajib) — kode OTP yang ditampilkan (maks 20 karakter)",
                    "verify_url":      "string (opsional) — URL verifikasi lengkap, wajib diawali http:// atau https://. Jika diisi, tombol 'Verifikasi Sekarang' muncul di email",
                    "expires_minutes": "integer (opsional, default 5, min 1, maks 1440) — durasi berlaku kode dalam menit",
                    "app_name":        "string (opsional, maks 100 karakter) — nama aplikasi di header email. Default: VITE_APP_NAME server",
                },
                "response_200": {
                    "status": "sent",
                    "to":     "alamat email tujuan",
                },
                "errors": {
                    "401": "API Key tidak valid",
                    "422": "Validasi gagal — format email salah, otp_code kosong, verify_url bukan http/https, dsb (lihat detail.errors)",
                    "502": "SMTP server tidak bisa dihubungi, autentikasi SMTP gagal, atau error kirim",
                },
                "example_request": {
                    "to":              "user@example.com",
                    "subject":         "Kode OTP Pendaftaran",
                    "otp_code":        "123456",
                    "verify_url":      "https://app.lain.com/verify?token=abc123xyz",
                    "expires_minutes": 5,
                    "app_name":        "MyApp",
                },
                "example_curl": (
                    f'curl -X POST "{base_url}/api/otp/send-email" \\\n'
                    '  -H "Content-Type: application/json" \\\n'
                    '  -H "X-API-Key: YOUR_OTP_API_KEY" \\\n'
                    '  -d \'{"to":"user@example.com","subject":"Kode OTP","otp_code":"123456",'
                    '"verify_url":"https://app.lain.com/verify?token=abc"}\''
                ),
            },
        ],
        "error_codes": {
            "401": "API Key tidak valid atau tidak disertakan",
            "422": "Validasi request gagal — lihat field `detail.errors` untuk daftar field yang salah",
            "503": "OTP_API_KEY belum dikonfigurasi, device OTP belum ditandai, atau device OTP tidak terhubung",
            "502": "Agent WA atau SMTP server tidak bisa dihubungi",
            "504": "Agent WA timeout",
        },
        "notes": [
            "phone_number: non-digit (spasi, tanda +, tanda -) otomatis dibuang sebelum validasi",
            "verify_url: wajib https:// untuk production agar tidak diblokir email client",
            "Semua nilai yang tampil di email (otp_code, subject, app_name, verify_url) di-escape otomatis untuk mencegah injeksi HTML",
            "Tidak ada rate limiting bawaan — implementasikan di project pemanggil jika diperlukan",
        ],
    }
