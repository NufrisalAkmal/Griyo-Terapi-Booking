import asyncio
from fastapi import APIRouter, HTTPException, Depends
from auth import get_current_user
from db.models import (
    AsyncSessionLocal, get_settings_cached, insert_log,
    list_equipment, get_equipment, list_payment_methods,
    get_user_transactions, update_transaction_status,
    create_transaction, clear_conversation_state,
)
from sqlalchemy import text
from pydantic import BaseModel
from datetime import datetime, timezone
import math

router = APIRouter()
_auth = Depends(get_current_user)


# ── Equipment ─────────────────────────────────────────────────────────────────

@router.get("/equipment", dependencies=[_auth])
async def api_list_equipment(include_inactive: bool = False):
    items = await list_equipment(is_active=not include_inactive)
    return {"equipment": items}


@router.get("/equipment/{equipment_id}", dependencies=[_auth])
async def api_get_equipment(equipment_id: int):
    item = await get_equipment(equipment_id)
    if not item:
        raise HTTPException(404, "Alat tidak ditemukan")
    return {"equipment": item}


class EquipmentCreate(BaseModel):
    name: str
    code: str
    category: str | None = None
    description: str | None = None
    price_per_day: float = 0
    stock_total: int = 0
    stock_available: int | None = None
    image_path: str | None = None


@router.post("/equipment", dependencies=[_auth])
async def api_create_equipment(body: EquipmentCreate):
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("INSERT INTO medical_equipment(name,code,category,description,price_per_day,stock_total,stock_available,image_path,created_at,updated_at) "
                 "VALUES(:n,:c,:cat,:desc,:p,:st,:sa,:img,NOW(),NOW())"),
            {"n": body.name, "c": body.code, "cat": body.category, "desc": body.description,
             "p": body.price_per_day, "st": body.stock_total,
             "sa": body.stock_available if body.stock_available is not None else body.stock_total,
             "img": body.image_path}
        )
        await session.commit()
    await insert_log("equipment_created", {"code": body.code, "name": body.name})
    return {"status": "created"}


class EquipmentUpdate(BaseModel):
    name: str | None = None
    code: str | None = None
    category: str | None = None
    description: str | None = None
    price_per_day: float | None = None
    stock_total: int | None = None
    stock_available: int | None = None
    image_path: str | None = None
    is_active: bool | None = None


@router.put("/equipment/{equipment_id}", dependencies=[_auth])
async def api_update_equipment(equipment_id: int, body: EquipmentUpdate):
    existing = await get_equipment(equipment_id)
    if not existing:
        raise HTTPException(404, "Alat tidak ditemukan")
    sets = []
    params = {"id": equipment_id}
    for field in ["name", "code", "category", "description", "price_per_day",
                   "stock_total", "stock_available", "image_path", "is_active"]:
        val = getattr(body, field, None)
        if val is not None:
            sets.append(f"{field} = :{field}")
            params[field] = val
    if not sets:
        return {"status": "no_changes"}
    sets.append("updated_at = NOW()")
    async with AsyncSessionLocal() as session:
        await session.execute(
            text(f"UPDATE medical_equipment SET {', '.join(sets)} WHERE id=:id"),
            params
        )
        await session.commit()
    await insert_log("equipment_updated", {"id": equipment_id})
    return {"status": "updated"}


@router.delete("/equipment/{equipment_id}", dependencies=[_auth])
async def api_delete_equipment(equipment_id: int):
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("DELETE FROM medical_equipment WHERE id=:id"), {"id": equipment_id}
        )
        await session.commit()
    return {"status": "deleted"}


# ── Operational Schedule ──────────────────────────────────────────────────────

@router.get("/schedule", dependencies=[_auth])
async def api_list_schedule():
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT id, day_of_week, specific_date, open_time, close_time, is_open, note FROM operational_schedules ORDER BY day_of_week NULLS LAST, specific_date")
        )
        return {"schedules": [dict(r._mapping) for r in result.fetchall()]}


class ScheduleCreate(BaseModel):
    day_of_week: str | None = None
    specific_date: str | None = None
    open_time: str = "08:00"
    close_time: str = "21:00"
    is_open: bool = True
    note: str | None = None


@router.post("/schedule", dependencies=[_auth])
async def api_create_schedule(body: ScheduleCreate):
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("INSERT INTO operational_schedules(day_of_week,specific_date,open_time,close_time,is_open,note,created_at,updated_at) "
                 "VALUES(:d,:sd,:ot,:ct,:io,:n,NOW(),NOW())"),
            {"d": body.day_of_week, "sd": body.specific_date, "ot": body.open_time,
             "ct": body.close_time, "io": body.is_open, "n": body.note}
        )
        await session.commit()
    return {"status": "created"}


@router.put("/schedule/{schedule_id}", dependencies=[_auth])
async def api_update_schedule(schedule_id: int, body: ScheduleCreate):
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("UPDATE operational_schedules SET day_of_week=:d, specific_date=:sd, open_time=:ot, close_time=:ct, is_open=:io, note=:n, updated_at=NOW() WHERE id=:id"),
            {"id": schedule_id, "d": body.day_of_week, "sd": body.specific_date,
             "ot": body.open_time, "ct": body.close_time, "io": body.is_open, "n": body.note}
        )
        await session.commit()
    return {"status": "updated"}


@router.delete("/schedule/{schedule_id}", dependencies=[_auth])
async def api_delete_schedule(schedule_id: int):
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("DELETE FROM operational_schedules WHERE id=:id"), {"id": schedule_id}
        )
        await session.commit()
    return {"status": "deleted"}


# ── Payment Methods ───────────────────────────────────────────────────────────

@router.get("/payment-methods", dependencies=[_auth])
async def api_list_payment_methods(include_inactive: bool = False):
    methods = await list_payment_methods(is_active=not include_inactive)
    return {"payment_methods": methods}


class PaymentMethodCreate(BaseModel):
    name: str
    type: str
    account_number: str | None = None
    account_name: str | None = None
    instructions: str | None = None


@router.post("/payment-methods", dependencies=[_auth])
async def api_create_payment_method(body: PaymentMethodCreate):
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("INSERT INTO payment_methods(name,type,account_number,account_name,instructions,created_at,updated_at) "
                 "VALUES(:n,:t,:an,:aname,:ins,NOW(),NOW())"),
            {"n": body.name, "t": body.type, "an": body.account_number,
             "aname": body.account_name, "ins": body.instructions}
        )
        await session.commit()
    return {"status": "created"}


@router.put("/payment-methods/{method_id}", dependencies=[_auth])
async def api_update_payment_method(method_id: int, body: PaymentMethodCreate):
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("UPDATE payment_methods SET name=:n, type=:t, account_number=:an, account_name=:aname, instructions=:ins, updated_at=NOW() WHERE id=:id"),
            {"id": method_id, "n": body.name, "t": body.type, "an": body.account_number,
             "aname": body.account_name, "ins": body.instructions}
        )
        await session.commit()
    return {"status": "updated"}


@router.delete("/payment-methods/{method_id}", dependencies=[_auth])
async def api_delete_payment_method(method_id: int):
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("DELETE FROM payment_methods WHERE id=:id"), {"id": method_id}
        )
        await session.commit()
    return {"status": "deleted"}


# ── Transactions ──────────────────────────────────────────────────────────────

@router.get("/transactions", dependencies=[_auth])
async def api_list_transactions(status: str | None = None, phone_number: str | None = None, limit: int = 50):
    q = ("SELECT t.id, t.transaction_code, t.phone_number, t.status, t.total_amount, "
         "t.rental_start_date, t.rental_end_date, t.delivery_address, t.notes, t.payment_proof_path, t.created_at, "
         "u.username as customer_name "
         "FROM transactions t LEFT JOIN users u ON t.user_id = u.id WHERE 1=1")
    params = {}
    if status:
        q += " AND t.status = :s"
        params["s"] = status
    if phone_number:
        q += " AND t.phone_number = :p"
        params["p"] = phone_number
    q += " ORDER BY t.created_at DESC LIMIT :lim"
    params["lim"] = limit
    async with AsyncSessionLocal() as session:
        result = await session.execute(text(q), params)
        rows = [dict(r._mapping) for r in result.fetchall()]

        # Get items for each transaction
        for row in rows:
            items = await session.execute(
                text("SELECT ti.id, ti.qty, ti.price_per_day, ti.subtotal, me.name as equipment_name, me.code as equipment_code "
                     "FROM transaction_items ti JOIN medical_equipment me ON ti.medical_equipment_id = me.id WHERE ti.transaction_id = :tid"),
                {"tid": row["id"]}
            )
            row["items"] = [dict(r._mapping) for r in items.fetchall()]

        return {"transactions": rows}


@router.get("/transactions/{transaction_id}", dependencies=[_auth])
async def api_get_transaction(transaction_id: int):
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            text("SELECT t.*, u.username as customer_name "
                 "FROM transactions t LEFT JOIN users u ON t.user_id = u.id WHERE t.id=:id"),
            {"id": transaction_id}
        )
        row = result.fetchone()
        if not row:
            raise HTTPException(404, "Transaksi tidak ditemukan")
        tx = dict(row._mapping)
        items = await session.execute(
            text("SELECT ti.*, me.name as equipment_name, me.code as equipment_code "
                 "FROM transaction_items ti JOIN medical_equipment me ON ti.medical_equipment_id = me.id WHERE ti.transaction_id=:tid"),
            {"tid": transaction_id}
        )
        tx["items"] = [dict(r._mapping) for r in items.fetchall()]
        return {"transaction": tx}


class TransactionStatusUpdate(BaseModel):
    status: str


@router.patch("/transactions/{transaction_id}/status", dependencies=[_auth])
async def api_update_transaction_status(transaction_id: int, body: TransactionStatusUpdate):
    valid_statuses = ["PENDING", "MENUNGGU_PEMBAYARAN", "DIBAYAR", "DIPROSES", "DISEWA", "SELESAI", "DIBATALKAN"]
    if body.status not in valid_statuses:
        raise HTTPException(400, f"Status tidak valid. Gunakan: {', '.join(valid_statuses)}")

    # Get transaction details before updating
    async with AsyncSessionLocal() as session:
        tx = await session.execute(
            text("SELECT phone_number, transaction_code, device_id FROM transactions t "
                 "LEFT JOIN conversations c ON c.phone_number = t.phone_number "
                 "WHERE t.id = :id LIMIT 1"),
            {"id": transaction_id}
        )
        tx_row = tx.fetchone()

    await update_transaction_status(transaction_id, body.status)
    await insert_log("transaction_status_updated", {"id": transaction_id, "status": body.status})

    # Send WA notification to customer
    if tx_row and tx_row.phone_number:
        asyncio.create_task(_notify_status_change(
            tx_row.phone_number, tx_row.transaction_code, body.status
        ))

    return {"status": "updated"}


async def _notify_status_change(phone_number: str, transaction_code: str, new_status: str):
    """Send WhatsApp notification about transaction status change."""
    messages = {
        "DIBAYAR": "✅ *Pembayaran Dikonfirmasi!*\n\n"
                   f"Pembayaran untuk transaksi *{transaction_code}* telah diverifikasi.\n"
                   "Pesanan kamu sedang *diproses*. Kami akan infokan update selanjutnya.",
        "DIPROSES": "📦 *Pesanan Sedang Diproses*\n\n"
                    f"Transaksi *{transaction_code}* sedang kami proses.\n"
                    "Kami akan memberi tahu saat alat siap dikirim.",
        "DISEWA": "🔧 *Alat Sedang Disewa*\n\n"
                  f"Alat untuk transaksi *{transaction_code}* sedang dalam masa sewa.\n"
                  "Harap gunakan dengan baik. Hubungi kami jika ada kendala.",
        "SELESAI": "✨ *Sewa Selesai!*\n\n"
                   f"Transaksi *{transaction_code}* telah selesai.\n"
                   "Terima kasih telah menggunakan layanan kami. Jangan ragu untuk booking lagi! 😊",
        "DIBATALKAN": "❌ *Pesanan Dibatalkan*\n\n"
                      f"Transaksi *{transaction_code}* telah dibatalkan.\n"
                      "Jika ada pertanyaan, silakan hubungi admin kami.",
        "MENUNGGU_PEMBAYARAN": "💳 *Menunggu Pembayaran*\n\n"
                               f"Transaksi *{transaction_code}* menunggu pembayaran.\n"
                               "Silakan lakukan pembayaran dan kirim bukti transfer.",
    }
    msg = messages.get(new_status)
    if not msg:
        return

    from db.models import save_message
    from api.websocket import broadcast_new_message

    await save_message(phone_number, msg, "out", "admin",
                       datetime.now(timezone.utc).isoformat(),
                       sender_type="ai_agent")
    await broadcast_new_message(phone_number, msg, "out")

    # Send via WA agent
    from agent.booking_bot import _agent_port_from_device_id
    import httpx
    try:
        async with AsyncSessionLocal() as s:
            dev = await s.execute(
                text("SELECT device_id FROM conversations WHERE phone_number=:p "
                     "ORDER BY timestamp DESC LIMIT 1"),
                {"p": phone_number}
            )
            dev_row = dev.fetchone()
        if dev_row:
            port = _agent_port_from_device_id(dev_row.device_id)
            async with httpx.AsyncClient(timeout=30) as client:
                await client.post(f"http://localhost:{port}/send", json={
                    "phone": phone_number, "message": msg,
                    "sender_type": "ai_agent",
                })
    except Exception:
        pass


# ── Booking public endpoint (from WA bot) ─────────────────────────────────────

class BookingCreate(BaseModel):
    phone_number: str
    equipment_id: int
    qty: int = 1
    rental_start_date: str
    rental_end_date: str
    delivery_address: str | None = None
    payment_method_id: int


@router.post("/booking/create")
async def api_create_booking(body: BookingCreate):
    from datetime import datetime
    try:
        start = datetime.fromisoformat(body.rental_start_date)
        end = datetime.fromisoformat(body.rental_end_date)
    except ValueError:
        raise HTTPException(400, "Format tanggal/waktu tidak valid. Gunakan ISO 8601.")
    if end <= start:
        raise HTTPException(400, "Waktu selesai harus setelah waktu mulai.")

    hours = (end - start).total_seconds() / 3600
    from db.models import get_setting_value
    min_hours_str = await get_setting_value("min_booking_hours", "2")
    min_hours = int(min_hours_str) if min_hours_str.isdigit() else 2
    if hours < min_hours:
        raise HTTPException(400, f"Durasi minimal sewa adalah {min_hours} jam.")

    equipment = await get_equipment(body.equipment_id)
    if not equipment:
        raise HTTPException(404, "Alat tidak ditemukan")
    if equipment["stock_available"] < body.qty:
        raise HTTPException(400, f"Stok tidak mencukupi. Tersedia: {equipment['stock_available']}")

    price = equipment.get("price_per_hour", 0) or equipment.get("price_per_day", 0)
    subtotal = price * body.qty * hours
    total = subtotal

    try:
        tx = await create_transaction(
            phone_number=body.phone_number,
            items=[{"equipment_id": body.equipment_id, "qty": body.qty,
                    "price_per_day": price, "subtotal": subtotal}],
            rental_start=start, rental_end=end,
            delivery_address=body.delivery_address or "",
            payment_method_id=body.payment_method_id, total=total,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"status": "created", "transaction_code": tx.transaction_code, "total": total}


# ── My Transactions (customer-facing) ─────────────────────────────────────────

@router.get("/my-transactions/{phone_number}")
async def api_my_transactions(phone_number: str):
    txs = await get_user_transactions(phone_number)
    return {"transactions": txs}
