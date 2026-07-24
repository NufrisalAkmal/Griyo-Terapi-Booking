"""
Redis-backed shared state.
Fallback ke in-memory jika Redis tidak tersedia (single-process mode).
"""
import os
import json
import logging

_redis = None
_redis_available = False

def _get_redis():
    global _redis, _redis_available
    if _redis is not None:
        return _redis
    url = os.getenv("REDIS_URL", "redis://localhost:6379/0")
    try:
        import redis as _r
        client = _r.Redis.from_url(url, decode_responses=True, socket_timeout=1)
        client.ping()
        _redis = client
        _redis_available = True
        logging.info(f"[cache] Redis connected: {url}")
    except Exception as e:
        logging.warning(f"[cache] Redis tidak tersedia ({e}), fallback ke in-memory")
        _redis = None
        _redis_available = False
    return _redis


# ── Broadcast cancel flags ─────────────────────────────────────────────────────
_local_cancel: dict[str, bool] = {}

def set_cancel_flag(job_id: str, value: bool):
    r = _get_redis()
    if r:
        try:
            r.setex(f"broadcast:cancel:{job_id}", 3600, "1" if value else "0")
            return
        except Exception:
            pass
    _local_cancel[job_id] = value

def get_cancel_flag(job_id: str) -> bool:
    r = _get_redis()
    if r:
        try:
            val = r.get(f"broadcast:cancel:{job_id}")
            return val == "1"
        except Exception:
            pass
    return _local_cancel.get(job_id, False)

def clear_cancel_flag(job_id: str):
    r = _get_redis()
    if r:
        try:
            r.delete(f"broadcast:cancel:{job_id}")
            return
        except Exception:
            pass
    _local_cancel.pop(job_id, None)


# ── Settings cache ─────────────────────────────────────────────────────────────
import time as _time

_local_settings: dict = {}
_local_settings_ts: float = 0.0
_SETTINGS_TTL = 60

def get_cached_settings() -> dict | None:
    """Return cached settings dict atau None jika stale/miss."""
    r = _get_redis()
    if r:
        try:
            raw = r.get("global_settings_cache")
            if raw:
                return json.loads(raw)
            return None
        except Exception:
            pass
    if _time.monotonic() - _local_settings_ts < _SETTINGS_TTL and _local_settings:
        return dict(_local_settings)
    return None

def set_cached_settings(data: dict):
    global _local_settings, _local_settings_ts
    r = _get_redis()
    if r:
        try:
            r.setex("global_settings_cache", _SETTINGS_TTL, json.dumps(data))
            return
        except Exception:
            pass
    _local_settings = dict(data)
    _local_settings_ts = _time.monotonic()

def invalidate_settings_cache_shared():
    r = _get_redis()
    if r:
        try:
            r.delete("global_settings_cache")
            return
        except Exception:
            pass
    global _local_settings_ts
    _local_settings_ts = 0.0
