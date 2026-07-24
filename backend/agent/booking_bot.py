import re
from datetime import datetime, timezone, timedelta

from db.models import (
    save_message, list_equipment, get_equipment, list_payment_methods,
    get_or_create_conversation_state, set_conversation_state,
    clear_conversation_state, get_user_transactions, insert_log,
    get_settings_cached,
)
from api.websocket import broadcast_new_message

HANDOFF_KEYWORDS = ["admin", "agent", "orang", "manusia", "cs", "operator", "staff"]


async def get_greeting() -> str:
    s = await get_settings_cached()
    name = s.get("persona_name", "Sari")
    return (
        f"Halo! 👋 Saya {name}, asisten CS dari layanan sewa alat kesehatan.\n\n"
        "Saya bisa bantu kamu untuk:\n"
        "1️⃣ Melihat daftar alat kesehatan\n"
        "2️⃣ Booking sewa alat\n"
        "3️⃣ Cek status pesanan\n"
        "4️⃣ Hubungi admin\n\n"
        "Ketik *1*, *2*, *3*, atau *4* untuk memilih.\n"
        "Atau ketik *menu* kapan saja untuk kembali ke menu utama."
    )


async def process_message(phone_number: str, message: str, device_id: str,
                          msg_type: str = "text", media_url: str | None = None):
    state = await get_or_create_conversation_state(phone_number)
    step = state.get("current_step", "greeting")
    ctx = state.get("context", {})

    msg_lower = message.strip().lower()

    if msg_lower in ["menu", "utama", "kembali", "back"]:
        step = "main_menu"
        ctx = {}

    if _should_handoff(msg_lower):
        return await _do_handoff(phone_number, message, device_id)

    # Handle payment proof image
    if step == "waiting_payment_proof" and msg_type in ("image", "document") and media_url:
        return await _handle_payment_proof(phone_number, media_url, device_id, ctx)

    step_map = {
        "greeting": handle_greeting,
        "main_menu": handle_main_menu,
        "list_equipment": handle_list_equipment,
        "select_equipment": handle_select_equipment,
        "input_qty": handle_input_qty,
        "input_rental_time": handle_input_rental_time,
        "input_delivery_address": handle_input_delivery,
        "select_payment": handle_select_payment,
        "confirm_booking": handle_confirm_booking,
        "cek_pesanan": handle_cek_pesanan,
        "waiting_payment_proof": handle_waiting_payment_proof,
        "waiting_admin": handle_waiting_admin,
    }

    handler = step_map.get(step, handle_greeting)
    reply, next_step, new_ctx = await handler(phone_number, msg_lower, message, ctx)

    # If handler returned handoff signal
    if next_step == "waiting_admin":
        await set_conversation_state(phone_number, "waiting_admin", new_ctx)
    else:
        await set_conversation_state(phone_number, next_step, new_ctx)

    if reply:
        await _send_reply(phone_number, reply, device_id)

    return reply


def _should_handoff(text: str) -> bool:
    for kw in HANDOFF_KEYWORDS:
        if kw in text:
            return True
    return False


async def _do_handoff(phone_number: str, message: str, device_id: str) -> str:
    await set_conversation_state(phone_number, "waiting_admin", {})
    reply = (
        "🔄 Baik, saya akan menghubungkan kamu dengan admin kami.\n"
        "Mohon tunggu sebentar ya, admin akan segera merespon.\n\n"
        "Terima kasih telah menunggu! 🙏"
    )
    await _send_reply(phone_number, reply, device_id)
    await insert_log("ai_unhandled", {"phone_number": phone_number, "reason": "handoff_to_admin", "message": message[:100]})
    return reply


async def _send_reply(phone_number: str, text: str, device_id: str):
    await save_message(phone_number, text, "out", device_id or "bot",
                       datetime.now(timezone.utc).isoformat(),
                       sender_type="ai_agent")
    await broadcast_new_message(phone_number, text, "out")
    if device_id:
        await _send_via_agent(phone_number, text, device_id)


async def _send_via_agent(phone_number: str, text: str, device_id: str):
    import httpx
    port = _agent_port_from_device_id(device_id)
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            await client.post(f"http://localhost:{port}/send", json={
                "phone": phone_number, "message": text,
                "sender_type": "ai_agent",
            })
    except Exception:
        pass


def _agent_port_from_device_id(device_id: str) -> int:
    import hashlib, os
    base = int(os.getenv("WA_AGENT_BASE_PORT", "3000"))
    suffix = device_id.split("-")[-1]
    if suffix.isdigit():
        return base + (int(suffix) - 1)
    h = int(hashlib.md5(device_id.encode()).hexdigest(), 16)
    return base + 100 + (h % 900)


# ── Step Handlers ─────────────────────────────────────────────────────────────

async def handle_greeting(phone: str, lower: str, original: str, ctx: dict):
    return await handle_main_menu(phone, lower, original, ctx)


async def handle_main_menu(phone: str, lower: str, original: str, ctx: dict):
    if lower in ["1", "lihat", "alat", "sewa"]:
        return await handle_list_equipment(phone, lower, original, ctx)
    elif lower in ["2", "cek", "pesanan", "status"]:
        return await handle_cek_pesanan(phone, lower, original, ctx)
    elif lower in ["3", "admin", "bantuan"]:
        return "", "waiting_admin", {}
    elif lower in ["4", "info"]:
        reply = (
            "🏥 *Layanan Sewa Alat Kesehatan*\n\n"
            "Kami menyediakan berbagai alat kesehatan untuk kebutuhan Anda.\n"
            "Proses mudah: pilih alat → tentukan tanggal sewa → bayar → alat dikirim.\n\n"
            "Ketik *1* untuk lihat alat, *2* cek pesanan, *3* hubungi admin."
        )
        return reply, "main_menu", ctx
    else:
        return (
            "Silakan pilih menu di bawah ini:\n\n"
            "1️⃣ Lihat alat kesehatan\n"
            "2️⃣ Cek pesanan saya\n"
            "3️⃣ Hubungi admin\n"
            "4️⃣ Info layanan\n\n"
            "Ketik angka atau nama menu."
        ), "main_menu", ctx


async def handle_list_equipment(phone: str, lower: str, original: str, ctx: dict):
    equipment_list = await list_equipment()
    if not equipment_list:
        return "Maaf, saat ini belum ada alat kesehatan yang tersedia untuk disewa.", "main_menu", {}

    lines = ["📋 *Daftar Alat Kesehatan:*\n"]
    for i, eq in enumerate(equipment_list, 1):
        stock_info = f"Stok: {eq['stock_available']}" if eq['stock_available'] > 0 else "❌ Habis"
        lines.append(f"{i}. *{eq['name']}*")
        lines.append(f"   Rp {eq['price_per_day']:,.0f}/hari | {stock_info}")
        lines.append("")

    lines.append("Ketik *nomor* alat untuk detail dan booking.")
    lines.append("Ketik *menu* untuk kembali.")

    ctx["equipment_list"] = [eq["id"] for eq in equipment_list]
    # Store display mapping
    ctx["equipment_map"] = {str(i): eq for i, eq in enumerate(equipment_list, 1)}

    return "\n".join(lines), "select_equipment", ctx


async def handle_select_equipment(phone: str, lower: str, original: str, ctx: dict):
    equip_map = ctx.get("equipment_map", {})
    equip_list = ctx.get("equipment_list", [])

    if lower in equip_map:
        idx = lower
    elif lower.isdigit() and 1 <= int(lower) <= len(equip_list):
        idx = str(int(lower))
    else:
        return (
            "Nomor tidak valid. Silakan ketik nomor alat yang ingin dilihat.\n"
            "Ketik *menu* untuk kembali."
        ), "select_equipment", ctx

    eq_id = equip_list[int(idx) - 1] if not lower in equip_map else equip_map[lower]["id"]
    # Actually use the map
    eq_data = equip_map.get(idx) or (await get_equipment(eq_id))

    if not eq_data:
        return "Maaf, alat tidak ditemukan.", "main_menu", ctx

    ctx["selected_equipment"] = eq_data

    price = eq_data.get('price_per_hour', 0)
    reply = (
        f"🔧 *{eq_data['name']}*\n"
        f"Kode: {eq_data.get('code', '-')}\n"
        f"Kategori: {eq_data.get('category', '-')}\n"
        f"Harga: Rp {price:,.0f}/jam\n"
        f"Stok tersedia: {eq_data['stock_available']} unit\n"
        f"{eq_data.get('description', '')}\n\n"
        f"Berapa *jumlah* unit yang ingin disewa?"
    )
    return reply, "input_qty", ctx


async def handle_input_qty(phone: str, lower: str, original: str, ctx: dict):
    eq = ctx.get("selected_equipment")
    if not eq:
        return "Silakan pilih alat dulu.", "main_menu", ctx

    if not lower.isdigit() or int(lower) < 1:
        return "Jumlah tidak valid. Masukkan angka minimal 1.", "input_qty", ctx

    qty = int(lower)
    if qty > eq["stock_available"]:
        return f"Maaf, stok hanya tersedia {eq['stock_available']} unit. Silakan masukkan jumlah yang lebih kecil.", "input_qty", ctx

    ctx["qty"] = qty
    return (
        "Silakan masukkan *waktu mulai* dan *waktu selesai* sewa.\n\n"
        "Format: *YYYY-MM-DD HH:MM - YYYY-MM-DD HH:MM*\n"
        "Contoh: `2026-07-24 10:00 - 2026-07-24 14:00`\n\n"
        "Atau ketik *menu* untuk kembali."
    ), "input_rental_time", ctx


async def handle_input_rental_time(phone: str, lower: str, original: str, ctx: dict):
    pattern = r'(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})\s*[-–]\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})'
    match = re.search(pattern, original)

    if not match:
        return (
            "Format waktu belum benar. Gunakan format:\n"
            "`YYYY-MM-DD HH:MM - YYYY-MM-DD HH:MM`\n"
            "Contoh: `2026-07-24 10:00 - 2026-07-24 14:00`"
        ), "input_rental_time", ctx

    try:
        start = datetime.strptime(match.group(1), "%Y-%m-%d %H:%M")
        end = datetime.strptime(match.group(2), "%Y-%m-%d %H:%M")
    except ValueError:
        return "Format waktu tidak valid. Periksa kembali.", "input_rental_time", ctx

    if start < datetime.now() - timedelta(hours=1):
        return "Waktu mulai tidak boleh di masa lalu.", "input_rental_time", ctx

    if end <= start:
        return "Waktu selesai harus setelah waktu mulai.", "input_rental_time", ctx

    from db.models import get_setting_value
    min_hours_str = await get_setting_value("min_booking_hours", "2")
    min_hours = int(min_hours_str) if min_hours_str.isdigit() else 2

    total_hours = (end - start).total_seconds() / 3600
    if total_hours < min_hours:
        return f"Durasi minimal sewa adalah *{min_hours} jam*. Silakan masukkan waktu yang lebih panjang.", "input_rental_time", ctx

    ctx["rental_start"] = match.group(1)
    ctx["rental_end"] = match.group(2)
    ctx["rental_hours"] = total_hours

    return (
        "Silakan masukkan *alamat pengiriman* alat.\n\n"
        "Contoh: Jl. Merdeka No. 123, Jakarta Pusat\n\n"
        "Atau ketik *menu* untuk kembali."
    ), "input_delivery_address", ctx


async def handle_input_delivery(phone: str, lower: str, original: str, ctx: dict):
    if len(original.strip()) < 5:
        return "Alamat terlalu pendek. Masukkan alamat lengkap.", "input_delivery_address", ctx

    ctx["delivery_address"] = original.strip()

    payment_methods = await list_payment_methods()
    if not payment_methods:
        return "Maaf, belum ada metode pembayaran yang tersedia.", "main_menu", ctx

    ctx["payment_methods"] = payment_methods

    lines = ["💳 *Pilih Metode Pembayaran:*\n"]
    for i, pm in enumerate(payment_methods, 1):
        lines.append(f"{i}. *{pm['name']}* ({pm['type']})")
        if pm.get("account_name"):
            lines.append(f"   a.n. {pm['account_name']}")
        if pm.get("account_number"):
            lines.append(f"   No. {pm['account_number']}")
        lines.append("")
    lines.append("Ketik *nomor* metode pembayaran yang dipilih.")
    lines.append("Ketik *menu* untuk kembali.")

    return "\n".join(lines), "select_payment", ctx


async def handle_select_payment(phone: str, lower: str, original: str, ctx: dict):
    payment_methods = ctx.get("payment_methods", [])
    if not payment_methods:
        return "Silakan pilih alat dulu.", "main_menu", ctx

    if not (lower.isdigit() and 1 <= int(lower) <= len(payment_methods)):
        return "Nomor tidak valid. Pilih nomor metode pembayaran.", "select_payment", ctx

    pm = payment_methods[int(lower) - 1]
    ctx["selected_payment"] = pm

    eq = ctx["selected_equipment"]
    qty = ctx["qty"]
    hours = ctx["rental_hours"]
    price = eq.get("price_per_hour", 0) or eq.get("price_per_day", 0)
    total = price * qty * hours

    ctx["total"] = total
    hours_str = f"{hours:.1f}" if hours != int(hours) else str(int(hours))

    reply = (
        "📋 *Ringkasan Booking*\n\n"
        f"Alat: {eq['name']} ({qty} unit)\n"
        f"Waktu: {ctx['rental_start']} - {ctx['rental_end']}\n"
        f"Durasi: {hours_str} jam\n"
        f"Tarif: Rp {price:,.0f}/jam\n"
        f"Total: *Rp {total:,.0f}*\n"
        f"Alamat: {ctx.get('delivery_address', '-')}\n"
        f"Pembayaran: {pm['name']}\n\n"
        f"Ketik *konfirmasi* untuk melanjutkan pembayaran.\n"
        f"Ketik *menu* untuk membatalkan."
    )
    return reply, "confirm_booking", ctx


async def handle_confirm_booking(phone: str, lower: str, original: str, ctx: dict):
    if "confirm" not in lower and "konfirm" not in lower and "ya" not in lower and "setuju" not in lower and "lanjut" not in lower:
        return (
            "Ketik *konfirmasi* untuk melanjutkan, atau *menu* untuk membatalkan."
        ), "confirm_booking", ctx

    eq = ctx.get("selected_equipment")
    pm = ctx.get("selected_payment")
    qty = ctx.get("qty")
    total = ctx.get("total")

    if not all([eq, pm, qty, total]):
        return "Data booking tidak lengkap. Silakan mulai dari awal.", "main_menu", {}

    from db.models import create_transaction
    price = eq.get("price_per_hour", 0) or eq.get("price_per_day", 0)
    try:
        tx = await create_transaction(
            phone_number=phone,
            items=[{"equipment_id": eq["id"], "qty": qty,
                    "price_per_day": price,
                    "subtotal": total}],
            rental_start=datetime.strptime(ctx["rental_start"], "%Y-%m-%d %H:%M"),
            rental_end=datetime.strptime(ctx["rental_end"], "%Y-%m-%d %H:%M"),
            delivery_address=ctx.get("delivery_address", ""),
            payment_method_id=pm["id"],
            total=total,
        )
    except ValueError as e:
        await insert_log("booking_error", {"phone": phone, "error": str(e)})
        return (str(e), "main_menu", {})
    except Exception as e:
        await insert_log("booking_error", {"phone": phone, "error": str(e)})
        return (
            "Maaf, terjadi kesalahan saat memproses booking. Silakan coba lagi atau hubungi admin."
        ), "main_menu", {}

    await insert_log("booking_created", {"phone": phone, "code": tx.transaction_code, "total": total})

    reply = (
        "✅ *Booking Berhasil!*\n\n"
        f"Kode Transaksi: *{tx.transaction_code}*\n"
        f"Total Bayar: *Rp {total:,.0f}*\n"
        f"Metode: {pm['name']}\n\n"
        "📌 *Langkah Selanjutnya:*\n"
        "1. Lakukan pembayaran ke rekening di atas\n"
        "2. *Kirim foto bukti transfer* ke chat ini\n"
        "3. Admin akan memverifikasi pembayaran\n"
        "4. Alat akan segera diproses\n\n"
        "💡 Ketik *menu* jika ada pertanyaan."
    )

    ctx["last_transaction_code"] = tx.transaction_code
    ctx["last_transaction_id"] = tx.id
    return reply, "waiting_payment_proof", ctx


async def _handle_payment_proof(phone: str, media_url: str, device_id: str, ctx: dict):
    """Simpan bukti bayar ke transaksi terakhir."""
    tx_id = ctx.get("last_transaction_id")
    tx_code = ctx.get("last_transaction_code", "-")
    if not tx_id:
        reply = "Maaf, tidak ada transaksi yang ditemukan. Silakan cek pesanan dengan ketik *menu*."
        return reply, "main_menu", {}

    from db.models import AsyncSessionLocal
    from sqlalchemy import text
    async with AsyncSessionLocal() as session:
        await session.execute(
            text("UPDATE transactions SET payment_proof_path=:url, updated_at=NOW() WHERE id=:id"),
            {"url": media_url, "id": tx_id}
        )
        await session.commit()

    await insert_log("payment_proof_received", {"phone": phone, "tx_code": tx_code, "media_url": media_url})

    reply = (
        "✅ *Bukti pembayaran diterima!*\n\n"
        f"Transaksi: *{tx_code}*\n"
        "Admin kami akan segera memverifikasi pembayaran.\n"
        "Kami akan mengirimkan notifikasi setelah konfirmasi.\n\n"
        "Ada yang bisa dibantu? Ketik *menu* untuk kembali."
    )
    await _send_reply(phone, reply, device_id)
    await set_conversation_state(phone, "main_menu", {})
    return reply, "main_menu", {}


async def handle_waiting_payment_proof(phone: str, lower: str, original: str, ctx: dict):
    tx_code = ctx.get("last_transaction_code", "-")
    return (
        f"💳 Silakan kirim *foto bukti transfer* untuk transaksi *{tx_code}*.\n"
        "Cukup kirim gambar via chat ini.\n\n"
        "Ketik *menu* untuk kembali."
    ), "waiting_payment_proof", ctx


async def handle_cek_pesanan(phone: str, lower: str, original: str, ctx: dict):
    txs = await get_user_transactions(phone)
    if not txs:
        return (
            "Belum ada transaksi yang tercatat untuk nomor ini.\n"
            "Ketik *1* untuk mulai booking alat."
        ), "main_menu", {}

    lines = ["📦 *Pesanan Saya:*\n"]
    for tx in txs:
        status_icon = {
            "PENDING": "⏳", "MENUNGGU_PEMBAYARAN": "💳", "DIBAYAR": "✅",
            "DIPROSES": "📦", "DISEWA": "🔧", "SELESAI": "✨", "DIBATALKAN": "❌"
        }.get(tx["status"], "❓")
        start = tx["rental_start_date"].strftime("%d/%m %H:%M") if tx.get("rental_start_date") else "-"
        end = tx["rental_end_date"].strftime("%d/%m %H:%M") if tx.get("rental_end_date") else "-"
        lines.append(f"{status_icon} *{tx['transaction_code']}*")
        lines.append(f"   Status: {tx['status']}")
        lines.append(f"   Total: Rp {tx['total_amount']:,.0f}")
        if start != "-":
            lines.append(f"   {start} - {end}")
        lines.append("")

    lines.append("Ketik *menu* untuk kembali.")
    return "\n".join(lines), "main_menu", ctx


async def handle_waiting_admin(phone: str, lower: str, original: str, ctx: dict):
    return (
        "🔄 Percakapan ini sudah diteruskan ke admin.\n"
        "Silakan tunggu, admin akan segera merespon.\n\n"
        "Ketik *menu* jika ingin kembali ke menu utama."
    ), "waiting_admin", ctx
