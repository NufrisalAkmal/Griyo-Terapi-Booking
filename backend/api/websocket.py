import asyncio
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from auth import decode_token

ws_router = APIRouter()

# Registry semua supervisor yang sedang connect
_connections: list[WebSocket] = []


@ws_router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    # Validasi token dari query param: /ws?token=<jwt>
    token = websocket.query_params.get("token")
    user  = decode_token(token) if token else None
    if not user:
        await websocket.close(code=4001)
        return

    await websocket.accept()
    _connections.append(websocket)
    try:
        while True:
            await websocket.receive_text()  # keep-alive ping dari client
    except WebSocketDisconnect:
        pass
    finally:
        if websocket in _connections:
            _connections.remove(websocket)


async def _broadcast(payload: dict):
    dead = []
    snapshot = list(_connections)  # snapshot untuk hindari concurrent modification
    for ws in snapshot:
        try:
            await ws.send_json(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        if ws in _connections:
            _connections.remove(ws)


async def broadcast_approval(approval_id: str, draft_reply: str, reason: str = None):
    await _broadcast({
        "type": "approval_request",
        "approval_id": approval_id,
        "draft_reply": draft_reply,
        "reason": reason,
    })


async def broadcast_escalation(phone_number: str, reason: str, priority: str = "normal"):
    await _broadcast({
        "type": "escalation",
        "phone_number": phone_number,
        "reason": reason,
        "priority": priority,
    })


async def broadcast_new_message(phone_number: str, message: str, direction: str):
    await _broadcast({
        "type": "new_message",
        "phone_number": phone_number,
        "message": message,
        "direction": direction,
    })


async def broadcast_device_qr(device_id: str, qr_base64: str):
    await _broadcast({"type": "device_qr", "device_id": device_id, "qr": qr_base64})


async def broadcast_device_status(device_id: str, status: str):
    await _broadcast({"type": "device_status", "device_id": device_id, "status": status})


async def broadcast_job_progress(job_id: str, status: str, sent: int, failed: int,
                                  skipped: int, total: int = 0):
    await _broadcast({
        "type":    "broadcast_progress",
        "job_id":  job_id,
        "status":  status,
        "sent":    sent,
        "failed":  failed,
        "skipped": skipped,
        "total":   total,
    })
