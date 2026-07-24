import asyncio
import contextvars
import httpx
import os
from langchain_core.tools import tool

WA_AGENT_URL = os.getenv("WA_AGENT_URL", "http://localhost:3000")

# Context variable — diset oleh run_agent sebelum dispatch
_current_device_id: contextvars.ContextVar[str] = contextvars.ContextVar("device_id", default="")
# Nomor customer aktif — dipakai search_knowledge_base utk enrich query dengan konteks percakapan
_current_phone_number: contextvars.ContextVar[str] = contextvars.ContextVar("phone_number", default="")


def _agent_url_for_device(device_id: str) -> str:
    """Hitung URL agent berdasarkan device_id — harus identik dengan _agent_port() di routes.py."""
    if not device_id:
        return WA_AGENT_URL
    import hashlib
    base = int(os.getenv("WA_AGENT_BASE_PORT", "3000"))
    suffix = device_id.split("-")[-1]
    if suffix.isdigit():
        port = base + (int(suffix) - 1)
    else:
        h = int(hashlib.md5(device_id.encode()).hexdigest(), 16)
        port = base + 100 + (h % 900)
    return f"http://localhost:{port}"

# approval_id → asyncio.Future, resolved when supervisor acts
_pending_approvals: dict[str, asyncio.Future] = {}


_SUMMARY_THRESHOLD = 20   # ringkas kalau histori lebih panjang dari ini
_SUMMARY_KEEP_RECENT = 10 # jumlah pesan terakhir yang tetap dikirim utuh


@tool
async def read_conversation(phone_number: str, limit: int = 20) -> dict:
    """Baca histori percakapan dari database."""
    from db.models import fetch_conversation, get_settings_cached
    s = await get_settings_cached()

    if s.get("fluiditas_conversation_memory", "false") == "true":
        messages = await fetch_conversation(phone_number, max(limit, _SUMMARY_THRESHOLD + _SUMMARY_KEEP_RECENT))
        if len(messages) > _SUMMARY_THRESHOLD:
            older  = messages[:-_SUMMARY_KEEP_RECENT]
            recent = messages[-_SUMMARY_KEEP_RECENT:]
            summary = await _summarize_history(older)
            return {"summary": summary, "messages": recent, "phone_number": phone_number}
        return {"messages": messages, "phone_number": phone_number}

    messages = await fetch_conversation(phone_number, limit)
    return {"messages": messages, "phone_number": phone_number}


async def _summarize_history(messages: list) -> str:
    """Ringkas histori percakapan lama jadi beberapa kalimat — supaya konteks panjang
    tidak membebani prompt tapi info penting (permintaan, janji, keluhan) tetap kebawa."""
    if not messages:
        return ""
    try:
        from .agent import _get_llm
        from langchain_core.messages import SystemMessage, HumanMessage
        transcript = "\n".join(
            f"{'Customer' if m.get('direction') == 'in' else 'CS'}: {m.get('message', '')}"
            for m in messages
        )[:6000]
        llm = await _get_llm()
        resp = await llm.ainvoke([
            SystemMessage(content=(
                "Ringkas percakapan customer service berikut dalam 2-4 kalimat berbahasa Indonesia. "
                "Fokus pada: topik utama, permintaan/keluhan customer, dan apa yang sudah dijanjikan/dijawab CS. "
                "Jangan tambahkan opini atau informasi yang tidak ada di percakapan. "
                "JANGAN memanggil tool apapun — balas hanya dengan teks ringkasan biasa."
            )),
            HumanMessage(content=transcript),
        ])
        return getattr(resp, "content", "") or ""
    except Exception:
        return ""


@tool
async def search_knowledge_base(query: str, top_k: int = 5) -> dict:
    """Cari informasi relevan dari knowledge base perusahaan via RAG."""
    import numpy as np
    from kb.retriever import search, _get_embed_config, _get_collection

    enriched_query = await _enrich_query_with_context(query)

    # Wide raw search — kandidat diranking oleh raw query (= intent asli user)
    POOL = top_k * 4
    raw_results = await search(query, POOL, min_confidence=0.0)

    if enriched_query != query:
        # Enriched search untuk tangkap follow-up question
        enriched_results = await search(enriched_query, top_k, min_confidence=0.0)
        raw_keys = {(r["source"], r["chunk"]) for r in raw_results}
        extras   = [r for r in enriched_results if (r["source"], r["chunk"]) not in raw_keys]

        if extras:
            # Re-score extras terhadap raw query via cosine similarity
            cfg = await _get_embed_config()
            _, embeddings = _get_collection(**cfg)
            raw_vec   = await asyncio.to_thread(embeddings.embed_query, query)
            extra_vecs = await asyncio.to_thread(embeddings.embed_documents, [r["content"] for r in extras])
            raw_np = np.array(raw_vec)
            for r, vec in zip(extras, extra_vecs):
                v = np.array(vec)
                cos = float(np.dot(raw_np, v) / (np.linalg.norm(raw_np) * np.linalg.norm(v) + 1e-10))
                r["confidence"] = round(max(0.0, cos), 3)
            raw_results = raw_results + extras

    # Re-rank semua kandidat by raw-query confidence, apply threshold, take top_k
    from db.models import get_settings_cached
    s = await get_settings_cached()
    min_conf = float(s.get("confidence_auto_send", "0.1"))
    raw_results.sort(key=lambda x: x["confidence"], reverse=True)
    results = [r for r in raw_results if r["confidence"] >= min_conf][:top_k]

    return {"results": results, "query": query}


async def _enrich_query_with_context(query: str) -> str:
    """Gabungkan 1-2 pesan terakhir dari customer ke query sebelum di-embed,
    supaya retrieval tetap relevan untuk pertanyaan lanjutan yang ambigu
    (mis. "kalau yang itu gimana?")."""
    phone = _current_phone_number.get()
    if not phone:
        return query
    try:
        from db.models import fetch_conversation
        messages = await fetch_conversation(phone, limit=4)
        prior_in = [
            m["message"] for m in messages
            if m.get("direction") == "in" and m.get("message", "").strip() != query.strip()
        ]
        if not prior_in:
            return query
        context = " ".join(prior_in[-2:])
        return f"{context} {query}"
    except Exception:
        return query


@tool
async def get_customer_profile(phone_number: str) -> dict:
    """Ambil profil dan histori customer dari database."""
    from db.models import fetch_customer
    return await fetch_customer(phone_number)


@tool
async def classify_intent(messages: list) -> dict:
    """Klasifikasi intent dari pesan customer — delegated ke LLM reasoning."""
    # Intent classification dilakukan oleh GPT-4o berdasarkan konteks percakapan.
    # Tool ini placeholder agar agent bisa memanggil secara eksplisit dalam loop.
    return {"intent": "pending_classification", "confidence": 0.0}


@tool
async def request_human_approval(phone_number: str, draft_reply: str, reason: str = None) -> dict:
    """Kirim draft reply ke dashboard supervisor untuk direview. Tunggu response max 60 detik."""
    from db.models import create_approval_request
    from api.websocket import broadcast_approval

    approval_id = await create_approval_request(phone_number, draft_reply, reason)
    await broadcast_approval(approval_id, draft_reply, reason)

    loop = asyncio.get_event_loop()
    future: asyncio.Future = loop.create_future()
    _pending_approvals[approval_id] = future

    try:
        result = await asyncio.wait_for(future, timeout=60)
        return result
    except asyncio.TimeoutError:
        _pending_approvals.pop(approval_id, None)
        return {"status": "timeout", "approval_id": approval_id}


def resolve_approval(approval_id: str, action: str, final_reply: str):
    """Dipanggil dari routes.py ketika supervisor submit approval."""
    future = _pending_approvals.pop(approval_id, None)
    if future and not future.done():
        future.set_result({"status": action, "final_reply": final_reply, "approval_id": approval_id})


@tool
async def send_whatsapp_message(phone_number: str, message: str) -> dict:
    """Kirim pesan WA dengan humanlike delay via device agent."""
    from db.models import get_setting_value, AsyncSessionLocal
    from datetime import datetime, timezone, timedelta
    from sqlalchemy import text

    # Enforce rate limit per hour
    try:
        from db.models import get_settings_cached
        _s    = await get_settings_cached()
        limit = int(_s.get("rate_limit_per_hour", "60"))
        one_hour_ago = datetime.now(timezone.utc) - timedelta(hours=1)
        async with AsyncSessionLocal() as session:
            result = await session.execute(
                text("SELECT COUNT(*) FROM conversations "
                     "WHERE phone_number=:p AND direction='out' "
                     "AND sender_type='ai_agent' AND timestamp >= :ts"),
                {"p": phone_number, "ts": one_hour_ago}
            )
            sent_count = result.scalar() or 0
        if sent_count >= limit:
            return {"error": f"Rate limit tercapai ({sent_count}/{limit} pesan/jam). Pesan tidak dikirim.", "sent": False}
    except Exception:
        pass  # jika DB check gagal, lanjutkan kirim

    # Baca delay setting dari cache
    import random
    try:
        from db.models import get_settings_cached as _gsc
        _sc       = await _gsc()
        delay_min = float(_sc.get("humanlike_delay_min", "2"))
        delay_max = float(_sc.get("humanlike_delay_max", "12"))
        delay_sec = round(random.uniform(delay_min, delay_max), 1)
    except Exception:
        delay_sec = None

    agent_url = _agent_url_for_device(_current_device_id.get())
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            response = await client.post(f"{agent_url}/send", json={
                "phone":         phone_number,
                "message":       message,
                "delay_seconds": delay_sec,
                "sender_type":   "ai_agent",
            })
        if response.status_code >= 400:
            return {"error": f"Agent error {response.status_code}", "sent": False}
        result = response.json()
    except httpx.TimeoutException:
        return {"error": "Timeout mengirim pesan ke agent", "sent": False}
    except httpx.RequestError as e:
        return {"error": f"Tidak bisa menghubungi agent: {str(e)}", "sent": False}
    except Exception as e:
        return {"error": str(e), "sent": False}

    return result


@tool
async def mark_as_unhandled(phone_number: str, reason: str) -> dict:
    """Tandai percakapan sebagai tidak bisa ditangani AI — tidak kirim pesan ke customer."""
    from db.models import insert_log
    await insert_log("ai_unhandled", {"phone_number": phone_number, "reason": reason})
    return {"status": "marked_unhandled", "phone_number": phone_number}


@tool
async def log_action(action_type: str, details: dict) -> dict:
    """Catat aksi ke audit trail database."""
    from db.models import insert_log
    log_id = await insert_log(action_type, details)
    return {"log_id": log_id, "status": "recorded"}


def get_tools():
    return [
        read_conversation,
        search_knowledge_base,
        get_customer_profile,
        send_whatsapp_message,
        mark_as_unhandled,
        log_action,
    ]
