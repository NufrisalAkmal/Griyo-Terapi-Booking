from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession
from sqlalchemy.orm import sessionmaker, DeclarativeBase
from sqlalchemy import (
    Column, BigInteger, Integer, String, Text, Boolean,
    Float, DateTime, JSON, text, Index, ForeignKey
)
from sqlalchemy.dialects.postgresql import UUID
import os, uuid, time
from datetime import datetime, timezone
from decimal import Decimal

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql+asyncpg://user:password@localhost:5432/wa_cs_db")
# sqlalchemy needs +asyncpg driver prefix
if DATABASE_URL.startswith("postgresql://"):
    DATABASE_URL = DATABASE_URL.replace("postgresql://", "postgresql+asyncpg://", 1)

engine = create_async_engine(
    DATABASE_URL,
    echo=False,
    pool_size=10,
    max_overflow=20,
    pool_pre_ping=True,   # test connection before use
    pool_recycle=3600,    # recycle connections every hour
)
AsyncSessionLocal = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


class Conversation(Base):
    __tablename__ = "conversations"
    id           = Column(BigInteger, primary_key=True, autoincrement=True)
    phone_number = Column(String(20), nullable=False, index=True)
    device_id    = Column(String(50))
    direction    = Column(String(5))
    message      = Column(Text, nullable=False)
    sender_type  = Column(String(20), default="customer")
    timestamp    = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    intent       = Column(String(100))
    intent_conf  = Column(Float)
    ai_handled   = Column(Boolean, default=False)
    contact_name = Column(String(200))
    debug_info        = Column(JSON)
    prompt_tokens     = Column(Integer, default=0)
    completion_tokens = Column(Integer, default=0)

    __table_args__ = (
        Index("ix_conv_device_ts",    "device_id", "timestamp"),
        Index("ix_conv_phone_out_ts", "phone_number", "direction", "sender_type", "timestamp"),
    )


class DeviceSettings(Base):
    __tablename__ = "device_settings"
    phone_number     = Column(String(20), primary_key=True)
    device_id        = Column(String(50))
    ai_reply_enabled = Column(Boolean, default=True)
    cs_assigned      = Column(String(100))
    updated_at       = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class GlobalSettings(Base):
    __tablename__ = "global_settings"
    key        = Column(String(100), primary_key=True)
    value      = Column(Text)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class ApprovalQueue(Base):
    __tablename__ = "approval_queue"
    id           = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    phone_number = Column(String(20))
    draft_reply  = Column(Text, nullable=False)
    reason       = Column(Text)
    status       = Column(String(20), default="pending")
    final_reply  = Column(Text)
    reviewed_by  = Column(String(100))
    created_at   = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    resolved_at  = Column(DateTime(timezone=True))


class AgentLog(Base):
    __tablename__ = "agent_logs"
    id           = Column(BigInteger, primary_key=True, autoincrement=True)
    phone_number = Column(String(20))
    action_type  = Column(String(100))
    details      = Column(JSON)
    created_at   = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        Index("ix_agentlog_action_type", "action_type"),
        Index("ix_agentlog_phone",       "phone_number"),
    )


class KBDocument(Base):
    __tablename__ = "kb_documents"
    id          = Column(BigInteger, primary_key=True, autoincrement=True)
    source_name = Column(String(200), unique=True, nullable=False)
    content     = Column(Text)
    uploaded_by = Column(String(100))
    created_at  = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at  = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class DeviceRegistry(Base):
    __tablename__ = "device_registry"
    device_id      = Column(String(50), primary_key=True)
    status         = Column(String(30), default="disconnected")
    wa_number      = Column(String(20))   # nomor WA aktual setelah konek
    connected_at   = Column(DateTime(timezone=True))
    disconnected_at = Column(DateTime(timezone=True))
    qr_data        = Column(Text)
    qr_updated     = Column(DateTime(timezone=True))
    is_otp_device  = Column(Boolean, default=False)  # khusus kirim OTP, bukan CS chat


class DeviceSession(Base):
    __tablename__ = "device_sessions"
    id        = Column(BigInteger, primary_key=True, autoincrement=True)
    device_id = Column(String(50), index=True)
    status    = Column(String(30))
    note      = Column(Text)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class TokenBlacklist(Base):
    __tablename__ = "token_blacklist"
    token_hash = Column(String(64), primary_key=True)  # sha256 hex
    expires_at = Column(DateTime(timezone=True), nullable=False)


class SpamKeyword(Base):
    __tablename__ = "spam_keywords"
    keyword    = Column(String(200), primary_key=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class User(Base):
    __tablename__ = "users"
    id             = Column(BigInteger, primary_key=True, autoincrement=True)
    username       = Column(String(100), unique=True, nullable=False)
    password_hash  = Column(String(200), nullable=False)
    role           = Column(String(20), default="supervisor")
    perm_overrides = Column(JSON, default=dict)
    created_at     = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class BlockedNumber(Base):
    __tablename__ = "blocked_numbers"
    phone_number = Column(String(20), primary_key=True)
    reason       = Column(String(200))
    blocked_at   = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    blocked_by   = Column(String(50), default="system")


class BroadcastJob(Base):
    __tablename__ = "broadcast_jobs"
    id             = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    device_id      = Column(String(50), nullable=False)
    message        = Column(Text)
    media_base64   = Column(Text)
    media_mimetype = Column(String(100))
    media_filename = Column(String(200))
    total          = Column(BigInteger, default=0)
    sent           = Column(BigInteger, default=0)
    failed         = Column(BigInteger, default=0)
    skipped        = Column(BigInteger, default=0)
    status         = Column(String(20), default="pending")
    is_dry_run     = Column(Boolean, default=False)
    created_by     = Column(String(100))
    created_at     = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    scheduled_at   = Column(DateTime(timezone=True))
    started_at     = Column(DateTime(timezone=True))
    completed_at   = Column(DateTime(timezone=True))


class BroadcastRecipient(Base):
    __tablename__ = "broadcast_recipients"
    id           = Column(BigInteger, primary_key=True, autoincrement=True)
    job_id       = Column(UUID(as_uuid=True), ForeignKey("broadcast_jobs.id", ondelete="CASCADE"),
                          nullable=False, index=True)
    phone_number = Column(String(20), nullable=False)
    contact_name = Column(String(200))
    status       = Column(String(20), default="pending")
    error        = Column(Text)
    sent_at      = Column(DateTime(timezone=True))  # "system" = auto-detect, username = manual


class EmailBroadcastJob(Base):
    __tablename__ = "email_broadcast_jobs"
    id           = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    subject      = Column(String(500), nullable=False)
    html_body    = Column(Text, nullable=False)
    total        = Column(BigInteger, default=0)
    sent         = Column(BigInteger, default=0)
    failed       = Column(BigInteger, default=0)
    skipped      = Column(BigInteger, default=0)
    status              = Column(String(20), default="pending")
    created_by          = Column(String(100))
    created_at          = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    scheduled_at        = Column(DateTime(timezone=True))
    started_at          = Column(DateTime(timezone=True))
    completed_at        = Column(DateTime(timezone=True))
    attachment_base64   = Column(Text)
    attachment_filename = Column(String(200))
    attachment_mimetype = Column(String(100))


class EmailBroadcastRecipient(Base):
    __tablename__ = "email_broadcast_recipients"
    id      = Column(BigInteger, primary_key=True, autoincrement=True)
    job_id  = Column(UUID(as_uuid=True), ForeignKey("email_broadcast_jobs.id", ondelete="CASCADE"),
                     nullable=False, index=True)
    email   = Column(String(500), nullable=False)
    name    = Column(String(200))
    status  = Column(String(20), default="pending")
    error   = Column(Text)
    sent_at = Column(DateTime(timezone=True))


# ── Booking Module Models ─────────────────────────────────────────────────────

class MedicalEquipment(Base):
    __tablename__ = "medical_equipment"
    id              = Column(BigInteger, primary_key=True, autoincrement=True)
    name            = Column(String(200), nullable=False)
    code            = Column(String(50), unique=True, nullable=False)
    category        = Column(String(100))
    description     = Column(Text)
    price_per_hour  = Column(Float, nullable=False, default=0)
    stock_total     = Column(Integer, nullable=False, default=0)
    stock_available = Column(Integer, nullable=False, default=0)
    image_path      = Column(String(500))
    is_active       = Column(Boolean, default=True)
    created_at      = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at      = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))


class OperationalSchedule(Base):
    __tablename__ = "operational_schedules"
    id           = Column(BigInteger, primary_key=True, autoincrement=True)
    day_of_week  = Column(String(10))  # SENIN..MINGGU
    specific_date = Column(DateTime(timezone=True), nullable=True)
    open_time    = Column(String(5))   # "08:00"
    close_time   = Column(String(5))   # "21:00"
    is_open      = Column(Boolean, default=True)
    note         = Column(String(500))
    created_at   = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at   = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))


class PaymentMethod(Base):
    __tablename__ = "payment_methods"
    id             = Column(BigInteger, primary_key=True, autoincrement=True)
    name           = Column(String(100), nullable=False)
    type           = Column(String(30), nullable=False)  # TRANSFER_BANK, EWALLET, COD, QRIS
    account_number = Column(String(100))
    account_name   = Column(String(200))
    instructions   = Column(Text)
    is_active      = Column(Boolean, default=True)
    created_at     = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at     = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))


class Transaction(Base):
    __tablename__ = "transactions"
    id                = Column(BigInteger, primary_key=True, autoincrement=True)
    transaction_code  = Column(String(50), unique=True, nullable=False)
    user_id           = Column(BigInteger, ForeignKey("users.id"))
    phone_number      = Column(String(20))
    status            = Column(String(30), nullable=False, default="PENDING")
    # PENDING → MENUNGGU_PEMBAYARAN → DIBAYAR → DIPROSES → DISEWA → SELESAI / DIBATALKAN
    payment_method_id = Column(BigInteger, ForeignKey("payment_methods.id"))
    rental_start_date = Column(DateTime(timezone=True))
    rental_end_date   = Column(DateTime(timezone=True))
    delivery_address  = Column(Text)
    total_amount      = Column(Float, default=0)
    payment_proof_path = Column(String(500))
    notes             = Column(Text)
    created_at        = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at        = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))


class TransactionItem(Base):
    __tablename__ = "transaction_items"
    id                  = Column(BigInteger, primary_key=True, autoincrement=True)
    transaction_id      = Column(BigInteger, ForeignKey("transactions.id"), nullable=False)
    medical_equipment_id = Column(BigInteger, ForeignKey("medical_equipment.id"), nullable=False)
    qty                 = Column(Integer, nullable=False, default=1)
    price_per_day       = Column(Float, nullable=False)
    subtotal            = Column(Float, nullable=False)
    created_at          = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class ConversationState(Base):
    __tablename__ = "conversation_states"
    id              = Column(BigInteger, primary_key=True, autoincrement=True)
    phone_number    = Column(String(20), unique=True, nullable=False, index=True)
    current_step    = Column(String(100))
    context         = Column(JSON, default=dict)
    updated_at      = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))


# ── Booking helpers ───────────────────────────────────────────────────────────

async def get_or_create_conversation_state(phone_number: str) -> dict:
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT current_step, context FROM conversation_states WHERE phone_number=:p"),
            {"p": phone_number}
        )
        row = result.fetchone()
        if row is None:
            await session.execute(
                text("INSERT INTO conversation_states(phone_number, current_step, context, updated_at) "
                     "VALUES(:p, 'greeting', '{}', NOW())"),
                {"p": phone_number}
            )
            await session.commit()
            return {"current_step": "greeting", "context": {}}
        return {"current_step": row.current_step, "context": row.context or {}}


async def set_conversation_state(phone_number: str, step: str, context: dict):
    import json
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("INSERT INTO conversation_states(phone_number, current_step, context, updated_at) "
                 "VALUES(:p, :s, :c, NOW()) "
                 "ON CONFLICT(phone_number) DO UPDATE SET current_step=:s, context=:c, updated_at=NOW()"),
            {"p": phone_number, "s": step, "c": json.dumps(context)}
        )
        await session.commit()


async def clear_conversation_state(phone_number: str):
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("DELETE FROM conversation_states WHERE phone_number=:p"),
            {"p": phone_number}
        )
        await session.commit()


async def list_equipment(is_active: bool = True) -> list:
    async with AsyncSessionLocal() as session:
        q = "SELECT id, name, code, category, description, price_per_day, stock_total, stock_available, image_path FROM medical_equipment"
        params = {}
        if is_active:
            q += " WHERE is_active = TRUE"
        q += " ORDER BY name"
        result = await session.execute(text(q), params)
        return [dict(r._mapping) for r in result.fetchall()]


async def get_equipment(equipment_id: int) -> dict | None:
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT id, name, code, category, description, price_per_day, stock_total, stock_available, image_path FROM medical_equipment WHERE id=:id"),
            {"id": equipment_id}
        )
        row = result.fetchone()
        return dict(row._mapping) if row else None


async def list_payment_methods(is_active: bool = True) -> list:
    async with AsyncSessionLocal() as session:
        q = "SELECT id, name, type, account_number, account_name, instructions FROM payment_methods"
        if is_active:
            q += " WHERE is_active = TRUE"
        q += " ORDER BY name"
        result = await session.execute(text(q))
        return [dict(r._mapping) for r in result.fetchall()]


async def create_transaction(phone_number: str, items: list, rental_start, rental_end, delivery_address: str, payment_method_id: int, total: float) -> Transaction:
    import uuid as _uid
    code = f"TRX-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{_uid.uuid4().hex[:6].upper()}"
    async with AsyncSessionLocal() as session:
        # Validate payment method exists
        pm = await session.execute(
            text("SELECT id FROM payment_methods WHERE id=:pid AND is_active=TRUE"),
            {"pid": payment_method_id}
        )
        if not pm.fetchone():
            raise ValueError(f"Metode pembayaran {payment_method_id} tidak ditemukan atau tidak aktif")

        # Get user by phone
        user = await session.execute(
            text("SELECT id FROM users WHERE username=:p"), {"p": phone_number}
        )
        user_row = user.fetchone()
        user_id = user_row.id if user_row else None

        tx = Transaction(
            transaction_code=code, user_id=user_id, phone_number=phone_number,
            status="MENUNGGU_PEMBAYARAN", payment_method_id=payment_method_id,
            rental_start_date=rental_start, rental_end_date=rental_end,
            delivery_address=delivery_address, total_amount=total,
        )
        session.add(tx)
        await session.flush()

        for item in items:
            ti = TransactionItem(
                transaction_id=tx.id,
                medical_equipment_id=item["equipment_id"],
                qty=item["qty"],
                price_per_day=item["price_per_day"],
                subtotal=item["subtotal"],
            )
            session.add(ti)

            # Reduce stock — raise if insufficient
            result = await session.execute(
                text("UPDATE medical_equipment SET stock_available = stock_available - :qty WHERE id=:eid AND stock_available >= :qty"),
                {"qty": item["qty"], "eid": item["equipment_id"]}
            )
            if result.rowcount == 0:
                await session.rollback()
                raise ValueError(f"Stok tidak mencukupi untuk alat ID {item['equipment_id']}")

        await session.commit()
        return tx


async def get_user_transactions(phone_number: str) -> list:
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT id, transaction_code, status, total_amount, rental_start_date, rental_end_date, created_at FROM transactions WHERE phone_number=:p ORDER BY created_at DESC LIMIT 10"),
            {"p": phone_number}
        )
        return [dict(r._mapping) for r in result.fetchall()]


async def update_transaction_status(transaction_id: int, status: str):
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("UPDATE transactions SET status=:s, updated_at=NOW() WHERE id=:id"),
            {"s": status, "id": transaction_id}
        )
        await session.commit()


# ── DB helpers ────────────────────────────────────────────────────────────────

async def init_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # Migration: booking module tables
        await conn.execute(text("""
            DO $$ BEGIN
                CREATE TABLE IF NOT EXISTS medical_equipment (
                    id BIGSERIAL PRIMARY KEY,
                    name VARCHAR(200) NOT NULL,
                    code VARCHAR(50) UNIQUE NOT NULL,
                    category VARCHAR(100),
                    description TEXT,
                    price_per_day FLOAT NOT NULL DEFAULT 0,
                    stock_total INTEGER NOT NULL DEFAULT 0,
                    stock_available INTEGER NOT NULL DEFAULT 0,
                    image_path VARCHAR(500),
                    is_active BOOLEAN DEFAULT TRUE,
                    created_at TIMESTAMPTZ DEFAULT NOW(),
                    updated_at TIMESTAMPTZ DEFAULT NOW()
                );
            EXCEPTION WHEN duplicate_table THEN NULL;
            END $$;
        """))
        await conn.execute(text("""
            DO $$ BEGIN
                CREATE TABLE IF NOT EXISTS operational_schedules (
                    id BIGSERIAL PRIMARY KEY,
                    day_of_week VARCHAR(10),
                    specific_date TIMESTAMPTZ,
                    open_time VARCHAR(5),
                    close_time VARCHAR(5),
                    is_open BOOLEAN DEFAULT TRUE,
                    note VARCHAR(500),
                    created_at TIMESTAMPTZ DEFAULT NOW(),
                    updated_at TIMESTAMPTZ DEFAULT NOW()
                );
            EXCEPTION WHEN duplicate_table THEN NULL;
            END $$;
        """))
        await conn.execute(text("""
            DO $$ BEGIN
                CREATE TABLE IF NOT EXISTS payment_methods (
                    id BIGSERIAL PRIMARY KEY,
                    name VARCHAR(100) NOT NULL,
                    type VARCHAR(30) NOT NULL,
                    account_number VARCHAR(100),
                    account_name VARCHAR(200),
                    instructions TEXT,
                    is_active BOOLEAN DEFAULT TRUE,
                    created_at TIMESTAMPTZ DEFAULT NOW(),
                    updated_at TIMESTAMPTZ DEFAULT NOW()
                );
            EXCEPTION WHEN duplicate_table THEN NULL;
            END $$;
        """))
        await conn.execute(text("""
            DO $$ BEGIN
                CREATE TABLE IF NOT EXISTS transactions (
                    id BIGSERIAL PRIMARY KEY,
                    transaction_code VARCHAR(50) UNIQUE NOT NULL,
                    user_id BIGINT REFERENCES users(id),
                    phone_number VARCHAR(20),
                    status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
                    payment_method_id BIGINT REFERENCES payment_methods(id),
                    rental_start_date TIMESTAMPTZ,
                    rental_end_date TIMESTAMPTZ,
                    delivery_address TEXT,
                    total_amount FLOAT DEFAULT 0,
                    payment_proof_path VARCHAR(500),
                    notes TEXT,
                    created_at TIMESTAMPTZ DEFAULT NOW(),
                    updated_at TIMESTAMPTZ DEFAULT NOW()
                );
            EXCEPTION WHEN duplicate_table THEN NULL;
            END $$;
        """))
        await conn.execute(text("""
            DO $$ BEGIN
                CREATE TABLE IF NOT EXISTS transaction_items (
                    id BIGSERIAL PRIMARY KEY,
                    transaction_id BIGINT NOT NULL REFERENCES transactions(id),
                    medical_equipment_id BIGINT NOT NULL REFERENCES medical_equipment(id),
                    qty INTEGER NOT NULL DEFAULT 1,
                    price_per_day FLOAT NOT NULL,
                    subtotal FLOAT NOT NULL,
                    created_at TIMESTAMPTZ DEFAULT NOW()
                );
            EXCEPTION WHEN duplicate_table THEN NULL;
            END $$;
        """))
        await conn.execute(text("""
            DO $$ BEGIN
                CREATE TABLE IF NOT EXISTS conversation_states (
                    id BIGSERIAL PRIMARY KEY,
                    phone_number VARCHAR(20) UNIQUE NOT NULL,
                    current_step VARCHAR(100),
                    context JSONB DEFAULT '{}',
                    updated_at TIMESTAMPTZ DEFAULT NOW()
                );
            EXCEPTION WHEN duplicate_table THEN NULL;
            END $$;
        """))
        await conn.execute(
            text("INSERT INTO global_settings(key,value) VALUES('ai_master_enabled','true') "
                 "ON CONFLICT DO NOTHING")
        )
        # Migration: tambah kolom wa_number jika belum ada
        await conn.execute(text(
            "ALTER TABLE device_registry ADD COLUMN IF NOT EXISTS wa_number VARCHAR(20)"
        ))
        # Migration: tambah kolom is_dry_run jika belum ada
        await conn.execute(text(
            "ALTER TABLE broadcast_jobs ADD COLUMN IF NOT EXISTS is_dry_run BOOLEAN DEFAULT FALSE"
        ))
        # Migration: set DB-level default untuk broadcast_recipients.status
        await conn.execute(text(
            "ALTER TABLE broadcast_recipients ALTER COLUMN status SET DEFAULT 'pending'"
        ))
        # Migration: tambah kolom scheduled_at jika belum ada
        await conn.execute(text(
            "ALTER TABLE broadcast_jobs ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ"
        ))
        # Migration: index device_sessions.device_id
        await conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_devsession_device ON device_sessions(device_id)"
        ))
        # Migration: index conversations(phone_number, timestamp DESC)
        await conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_conv_phone_ts ON conversations(phone_number, timestamp DESC)"
        ))
        # Migration: debug_info column for whitelist testing
        await conn.execute(text(
            "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS debug_info JSON"
        ))
        # Migration: token blacklist table
        await conn.execute(text(
            "CREATE TABLE IF NOT EXISTS token_blacklist("
            "token_hash VARCHAR(64) PRIMARY KEY, "
            "expires_at TIMESTAMPTZ NOT NULL)"
        ))
        # Migration: kb_documents.created_at/updated_at NULL (insert lama tidak isi kolom ini) → set ke NOW()
        await conn.execute(text(
            "UPDATE kb_documents SET created_at = NOW() WHERE created_at IS NULL"
        ))
        await conn.execute(text(
            "UPDATE kb_documents SET updated_at = NOW() WHERE updated_at IS NULL"
        ))
        # Migration: per-user permission overrides
        await conn.execute(text(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS perm_overrides JSONB DEFAULT '{}'"
        ))
        # Migration: token usage per AI message
        await conn.execute(text(
            "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS prompt_tokens INTEGER DEFAULT 0"
        ))
        await conn.execute(text(
            "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS completion_tokens INTEGER DEFAULT 0"
        ))
        # Migration: user creation timestamp
        await conn.execute(text(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()"
        ))
        await conn.execute(text(
            "UPDATE users SET created_at = NOW() WHERE created_at IS NULL"
        ))
        # Migration: email broadcast tables
        await conn.execute(text(
            "ALTER TABLE email_broadcast_recipients ALTER COLUMN status SET DEFAULT 'pending'"
        ))
        # Migration: email broadcast attachment columns
        await conn.execute(text(
            "ALTER TABLE email_broadcast_jobs ADD COLUMN IF NOT EXISTS attachment_base64 TEXT"
        ))
        await conn.execute(text(
            "ALTER TABLE email_broadcast_jobs ADD COLUMN IF NOT EXISTS attachment_filename VARCHAR(200)"
        ))
        await conn.execute(text(
            "ALTER TABLE email_broadcast_jobs ADD COLUMN IF NOT EXISTS attachment_mimetype VARCHAR(100)"
        ))
        # Migration: is_otp_device flag
        await conn.execute(text(
            "ALTER TABLE device_registry ADD COLUMN IF NOT EXISTS is_otp_device BOOLEAN DEFAULT FALSE"
        ))
        # Migration: price_per_hour
        await conn.execute(text(
            "ALTER TABLE medical_equipment ADD COLUMN IF NOT EXISTS price_per_hour FLOAT DEFAULT 0"
        ))
        # Seed: min booking hours setting
        await conn.execute(text(
            "INSERT INTO global_settings(key,value) VALUES('min_booking_hours','2') ON CONFLICT DO NOTHING"
        ))
        # Seed: default operational schedule (only if table is empty)
        await conn.execute(text("""
            INSERT INTO operational_schedules(day_of_week, open_time, close_time, is_open, note, created_at, updated_at)
            SELECT d, '08:00', '21:00', TRUE, 'Jam operasional reguler', NOW(), NOW()
            FROM (VALUES ('SENIN'), ('SELASA'), ('RABU'), ('KAMIS'), ('JUMAT')) AS days(d)
            WHERE NOT EXISTS (SELECT 1 FROM operational_schedules LIMIT 1)
        """))
        await conn.execute(text("""
            INSERT INTO operational_schedules(day_of_week, open_time, close_time, is_open, note, created_at, updated_at)
            SELECT d, '10:00', '18:00', TRUE, 'Jam operasional akhir pekan', NOW(), NOW()
            FROM (VALUES ('SABTU'), ('MINGGU')) AS days(d)
            WHERE NOT EXISTS (SELECT 1 FROM operational_schedules WHERE day_of_week IN ('SABTU','MINGGU'))
        """))
        # Seed: default payment methods if empty
        await conn.execute(text("""
            INSERT INTO payment_methods(name, type, account_number, account_name, instructions, created_at, updated_at)
            SELECT 'Bank BCA Transfer', 'TRANSFER_BANK', '1234567890', 'PT Sehat Bersama', 'Transfer ke rekening BCA a.n. PT Sehat Bersama', NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM payment_methods LIMIT 1)
        """))


async def save_message(phone_number, message, direction, device_id, timestamp,
                       sender_type="customer", intent=None, intent_conf=None,
                       ai_handled=False, contact_name=None):
    from datetime import datetime, timezone
    if isinstance(timestamp, str):
        ts = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    else:
        ts = timestamp or datetime.now(timezone.utc)
    async with AsyncSessionLocal() as session:
        row = Conversation(
            phone_number=phone_number, message=message, direction=direction,
            device_id=device_id, timestamp=ts, sender_type=sender_type,
            intent=intent, intent_conf=intent_conf, ai_handled=ai_handled,
            contact_name=contact_name,
        )
        session.add(row)
        await session.commit()


async def get_settings(phone_number: str) -> DeviceSettings:
    async with AsyncSessionLocal() as session:
        row = await session.get(DeviceSettings, phone_number)
        if row is None:
            row = DeviceSettings(phone_number=phone_number, ai_reply_enabled=True)
            session.add(row)
            await session.commit()
        return row


async def get_global_setting(key: str) -> bool:
    async with AsyncSessionLocal() as session:
        row = await session.get(GlobalSettings, key)
        return row.value.lower() == "true" if row else True


async def get_setting_value(key: str, default: str = None) -> str:
    async with AsyncSessionLocal() as session:
        row = await session.get(GlobalSettings, key)
        return row.value if row else default


# ── Settings batch cache (TTL 60s) ───────────────────────────────────────────
_settings_cache: dict = {}
_settings_cache_ts: float = 0.0
_SETTINGS_TTL = 60.0

async def get_settings_cached() -> dict:
    """Return all global_settings as dict, refreshed every 60s."""
    global _settings_cache, _settings_cache_ts
    if time.monotonic() - _settings_cache_ts < _SETTINGS_TTL and _settings_cache:
        return _settings_cache
    async with AsyncSessionLocal() as session:
        rows = await session.execute(text("SELECT key, value FROM global_settings"))
        _settings_cache = {r.key: r.value for r in rows.fetchall()}
        _settings_cache_ts = time.monotonic()
    return _settings_cache

def invalidate_settings_cache():
    """Call after saving settings so next request gets fresh values."""
    global _settings_cache_ts
    _settings_cache_ts = 0.0


async def set_ai_toggle(phone_number: str | None, enabled: bool):
    async with AsyncSessionLocal() as session:
        if phone_number is None:
            await session.execute(
                text("UPDATE global_settings SET value=:v WHERE key='ai_master_enabled'"),
                {"v": str(enabled).lower()}
            )
        else:
            row = await session.get(DeviceSettings, phone_number)
            if row is None:
                row = DeviceSettings(phone_number=phone_number)
                session.add(row)
            row.ai_reply_enabled = enabled
        await session.commit()


async def fetch_conversation(phone_number: str, limit: int = 50) -> list:
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT direction, message, sender_type, timestamp, debug_info "
                 "FROM conversations WHERE phone_number=:p "
                 "ORDER BY timestamp DESC LIMIT :l"),
            {"p": phone_number, "l": limit}
        )
        rows = result.fetchall()
        return [dict(r._mapping) for r in reversed(rows)]


async def fetch_customer(phone_number: str) -> dict:
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT ds.cs_assigned, ds.ai_reply_enabled, "
                 "COUNT(c.id) as total_messages "
                 "FROM device_settings ds "
                 "LEFT JOIN conversations c ON c.phone_number=ds.phone_number "
                 "WHERE ds.phone_number=:p GROUP BY ds.phone_number, ds.cs_assigned, ds.ai_reply_enabled"),
            {"p": phone_number}
        )
        row = result.fetchone()
        return dict(row._mapping) if row else {"phone_number": phone_number}


async def create_approval_request(phone_number: str, draft_reply: str, reason: str = None) -> str:
    async with AsyncSessionLocal() as session:
        row = ApprovalQueue(phone_number=phone_number, draft_reply=draft_reply, reason=reason)
        session.add(row)
        await session.commit()
        return str(row.id)


async def process_approval(approval_id: str, action: str, edited_text: str = None):
    async with AsyncSessionLocal() as session:
        row = await session.get(ApprovalQueue, uuid.UUID(approval_id))
        if row:
            row.status = action
            row.final_reply = edited_text or row.draft_reply
            from datetime import datetime, timezone
            row.resolved_at = datetime.now(timezone.utc)
            await session.commit()


async def insert_log(action_type: str, details: dict) -> int:
    async with AsyncSessionLocal() as session:
        row = AgentLog(action_type=action_type, details=details)
        session.add(row)
        await session.commit()
        return row.id


async def generate_report(date_from: str, date_to: str, device_id: str = None) -> dict:
    from datetime import datetime
    df = datetime.fromisoformat(date_from) if isinstance(date_from, str) else date_from
    dt = datetime.fromisoformat(date_to.split("T")[0] + "T23:59:59") \
         if isinstance(date_to, str) else date_to

    device_filter = "AND device_id = :dev" if device_id else ""
    params = {"df": df, "dt": dt}
    if device_id:
        params["dev"] = device_id

    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text(f"SELECT DATE(timestamp) as tanggal, device_id, "
                 f"COUNT(*) FILTER (WHERE direction='in') as pesan_masuk, "
                 f"COUNT(*) FILTER (WHERE direction='out') as pesan_keluar, "
                 f"COUNT(*) FILTER (WHERE ai_handled=TRUE) as ditangani_ai, "
                 f"COUNT(*) FILTER (WHERE direction='out' AND sender_type='human_cs') as balasan_cs, "
                 f"COUNT(*) FILTER (WHERE direction='out' AND sender_type='ai_agent') as balasan_ai "
                 f"FROM conversations "
                 f"WHERE timestamp BETWEEN :df AND :dt "
                 f"AND phone_number NOT IN (SELECT phone_number FROM blocked_numbers) "
                 f"{device_filter} "
                 f"GROUP BY 1,2 ORDER BY 1 DESC,2"),
            params
        )
        rows = result.fetchall()
        return {"rows": [{**dict(r._mapping), "tanggal": str(r.tanggal)} for r in rows]}


async def get_conversation_report(date_from: str, date_to: str,
                                   device_id: str = None, phone_number: str = None) -> dict:
    from datetime import datetime
    df = datetime.fromisoformat(date_from) if isinstance(date_from, str) else date_from
    dt = datetime.fromisoformat(date_to.split("T")[0] + "T23:59:59") \
         if isinstance(date_to, str) else date_to

    filters = ("WHERE timestamp BETWEEN :df AND :dt "
               "AND phone_number NOT IN (SELECT phone_number FROM blocked_numbers)")
    params = {"df": df, "dt": dt}
    if device_id:
        filters += " AND device_id = :dev"
        params["dev"] = device_id
    if phone_number:
        filters += " AND phone_number = :phone"
        params["phone"] = phone_number

    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text(f"SELECT phone_number, contact_name, direction, message, "
                 f"sender_type, timestamp, ai_handled "
                 f"FROM conversations {filters} "
                 f"ORDER BY phone_number, timestamp ASC"),
            params
        )
        rows = result.fetchall()
        convs = {}
        for r in rows:
            key = r.phone_number
            if key not in convs:
                convs[key] = {"phone_number": r.phone_number,
                              "contact_name": r.contact_name, "messages": []}
            convs[key]["messages"].append({
                "direction":   r.direction,
                "message":     r.message,
                "sender_type": r.sender_type,
                "timestamp":   r.timestamp.isoformat() if r.timestamp else None,
                "ai_handled":  r.ai_handled,
            })
        return {"conversations": list(convs.values())}


async def get_performance_report(date_from: str, date_to: str, device_id: str = None) -> dict:
    from datetime import datetime
    df = datetime.fromisoformat(date_from) if isinstance(date_from, str) else date_from
    dt = datetime.fromisoformat(date_to.split("T")[0] + "T23:59:59") if isinstance(date_to, str) else date_to
    dev_filter = "AND c_in.device_id = :dev" if device_id else ""
    params = {"df": df, "dt": dt}
    if device_id:
        params["dev"] = device_id

    async with AsyncSessionLocal() as session:
        # 1. Avg response time per device (waktu antara pesan masuk → balasan pertama)
        rt = await session.execute(text(f"""
            SELECT
                c_in.device_id,
                ROUND(AVG(EXTRACT(EPOCH FROM (
                    SELECT MIN(c_out.timestamp)
                    FROM conversations c_out
                    WHERE c_out.phone_number = c_in.phone_number
                      AND c_out.direction = 'out'
                      AND c_out.timestamp > c_in.timestamp
                      AND c_out.timestamp < c_in.timestamp + INTERVAL '24 hours'
                )) - EXTRACT(EPOCH FROM c_in.timestamp)) / 60, 1) as avg_response_min,
                COUNT(DISTINCT c_in.phone_number) as unique_customers,
                COUNT(*) FILTER (WHERE c_in.direction = 'in') as total_in
            FROM conversations c_in
            WHERE c_in.direction = 'in'
              AND c_in.timestamp BETWEEN :df AND :dt
              AND c_in.phone_number NOT IN (SELECT phone_number FROM blocked_numbers)
              {dev_filter}
            GROUP BY c_in.device_id
        """), params)

        # 2. Unanswered conversations (ada pesan masuk, tidak ada balasan sama sekali)
        ua = await session.execute(text(f"""
            SELECT
                device_id,
                COUNT(DISTINCT phone_number) as unanswered
            FROM conversations c_in
            WHERE direction = 'in'
              AND timestamp BETWEEN :df AND :dt
              AND phone_number NOT IN (SELECT phone_number FROM blocked_numbers)
              {dev_filter}
              AND NOT EXISTS (
                SELECT 1 FROM conversations c_out
                WHERE c_out.phone_number = c_in.phone_number
                  AND c_out.direction = 'out'
                  AND c_out.timestamp BETWEEN :df AND :dt
              )
            GROUP BY device_id
        """), params)

        # 3. AI vs CS split per device
        split = await session.execute(text(f"""
            SELECT
                device_id,
                COUNT(*) FILTER (WHERE direction='out' AND sender_type='ai_agent') as by_ai,
                COUNT(*) FILTER (WHERE direction='out' AND sender_type='human_cs') as by_cs,
                COUNT(*) FILTER (WHERE direction='out') as total_out
            FROM conversations
            WHERE timestamp BETWEEN :df AND :dt
              AND phone_number NOT IN (SELECT phone_number FROM blocked_numbers)
              {dev_filter.replace('c_in.device_id', 'device_id')}
            GROUP BY device_id
        """), params)

        rt_rows    = {r.device_id: dict(r._mapping) for r in rt.fetchall()}
        ua_rows    = {r.device_id: r.unanswered for r in ua.fetchall()}
        split_rows = {r.device_id: dict(r._mapping) for r in split.fetchall()}

        devices = set(list(rt_rows.keys()) + list(split_rows.keys()))
        result  = []
        for dev in sorted(devices):
            rt_data    = rt_rows.get(dev, {})
            sp_data    = split_rows.get(dev, {})
            total_out  = sp_data.get("total_out", 0) or 1
            unanswered = ua_rows.get(dev, 0)
            unique     = rt_data.get("unique_customers", 0)
            result.append({
                "device_id":          dev,
                "unique_customers":   unique,
                "avg_response_min":   rt_data.get("avg_response_min"),
                "unanswered_count":   unanswered,
                "unanswered_pct":     round(unanswered / max(unique, 1) * 100, 1),
                "ai_replies":         sp_data.get("by_ai", 0),
                "cs_replies":         sp_data.get("by_cs", 0),
                "ai_pct":             round(sp_data.get("by_ai", 0) / total_out * 100, 1),
            })
        return {"performance": result}


async def get_unanswered_list(date_from: str, date_to: str, device_id: str = None) -> dict:
    from datetime import datetime
    df = datetime.fromisoformat(date_from) if isinstance(date_from, str) else date_from
    dt = datetime.fromisoformat(date_to.split("T")[0] + "T23:59:59") if isinstance(date_to, str) else date_to
    dev_filter = "AND c_in.device_id = :dev" if device_id else ""
    params: dict = {"df": df, "dt": dt}
    if device_id:
        params["dev"] = device_id

    async with AsyncSessionLocal() as session:
        rows = await session.execute(text(f"""
            SELECT
                c_in.phone_number,
                c_in.device_id,
                MAX(c_in.timestamp)  AS last_ts,
                (SELECT message FROM conversations
                 WHERE phone_number = c_in.phone_number AND direction = 'in'
                   AND timestamp BETWEEN :df AND :dt
                 ORDER BY timestamp DESC LIMIT 1) AS last_message
            FROM conversations c_in
            WHERE c_in.direction = 'in'
              AND c_in.timestamp BETWEEN :df AND :dt
              AND c_in.phone_number NOT IN (SELECT phone_number FROM blocked_numbers)
              {dev_filter}
              AND NOT EXISTS (
                SELECT 1 FROM conversations c_out
                WHERE c_out.phone_number = c_in.phone_number
                  AND c_out.direction = 'out'
                  AND c_out.timestamp BETWEEN :df AND :dt
              )
            GROUP BY c_in.phone_number, c_in.device_id
            ORDER BY last_ts DESC
        """), params)
        result = [
            {
                "phone_number": r.phone_number,
                "device_id":   r.device_id,
                "last_ts":     r.last_ts.isoformat() if r.last_ts else None,
                "last_message": r.last_message or "",
            }
            for r in rows.fetchall()
        ]
    return {"unanswered": result, "total": len(result)}


async def get_peak_hours(date_from: str, date_to: str, device_id: str = None) -> dict:
    from datetime import datetime
    df = datetime.fromisoformat(date_from) if isinstance(date_from, str) else date_from
    dt = datetime.fromisoformat(date_to.split("T")[0] + "T23:59:59") if isinstance(date_to, str) else date_to
    dev_filter = "AND device_id = :dev" if device_id else ""
    params = {"df": df, "dt": dt}
    if device_id:
        params["dev"] = device_id

    async with AsyncSessionLocal() as session:
        result = await session.execute(text(f"""
            SELECT
                EXTRACT(HOUR FROM timestamp)::int as hour,
                COUNT(*) FILTER (WHERE direction='in') as masuk,
                COUNT(*) FILTER (WHERE direction='out') as keluar
            FROM conversations
            WHERE timestamp BETWEEN :df AND :dt
              AND direction IN ('in','out')
              AND phone_number NOT IN (SELECT phone_number FROM blocked_numbers)
              {dev_filter}
            GROUP BY 1 ORDER BY 1
        """), params)
        hours = [{"hour": r.hour, "masuk": r.masuk, "keluar": r.keluar} for r in result.fetchall()]
        # Isi jam yang tidak ada data dengan 0
        hour_map = {r["hour"]: r for r in hours}
        full = [hour_map.get(h, {"hour": h, "masuk": 0, "keluar": 0}) for h in range(24)]
        return {"hours": full}
