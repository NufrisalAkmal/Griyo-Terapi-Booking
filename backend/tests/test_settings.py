"""Tests for GET/POST /settings — defaults, CRUD, whitelist, cache invalidation."""
import pytest
from unittest.mock import AsyncMock, patch, MagicMock
from httpx import AsyncClient, ASGITransport


# ── fixtures ──────────────────────────────────────────────────────────────────

@pytest.fixture
def auth_headers():
    """JWT header — mocked so we bypass real auth in route tests."""
    return {"Authorization": "Bearer test-token"}


@pytest.fixture
def mock_auth():
    """Patch JWT dependency so all protected routes pass without real token."""
    with patch("api.auth_routes.get_current_user", return_value={"username": "admin", "role": "superadmin"}), \
         patch("api.routes._auth", new=[]):
        yield


# ── GET /settings ─────────────────────────────────────────────────────────────

class TestGetSettings:
    @pytest.mark.asyncio
    async def test_returns_defaults_when_db_empty(self):
        from main import app
        from api.routes import SETTINGS_DEFAULTS

        empty_result = MagicMock()
        empty_result.fetchall.return_value = []

        mock_session = AsyncMock()
        mock_session.__aenter__ = AsyncMock(return_value=mock_session)
        mock_session.__aexit__ = AsyncMock(return_value=False)
        mock_session.execute = AsyncMock(return_value=empty_result)

        with patch("api.routes.AsyncSessionLocal", return_value=mock_session), \
             patch("api.routes._auth", new=[]):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
                res = await client.get("/settings")

        assert res.status_code == 200
        data = res.json()["settings"]
        # All defaults present
        for key, default_val in SETTINGS_DEFAULTS.items():
            assert key in data
            assert data[key] == default_val

    @pytest.mark.asyncio
    async def test_stored_values_override_defaults(self):
        from main import app

        stored_row = MagicMock()
        stored_row.key   = "embed_provider"
        stored_row.value = "google"

        mock_result = MagicMock()
        mock_result.fetchall.return_value = [stored_row]

        mock_session = AsyncMock()
        mock_session.__aenter__ = AsyncMock(return_value=mock_session)
        mock_session.__aexit__ = AsyncMock(return_value=False)
        mock_session.execute = AsyncMock(return_value=mock_result)

        with patch("api.routes.AsyncSessionLocal", return_value=mock_session), \
             patch("api.routes._auth", new=[]):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
                res = await client.get("/settings")

        assert res.status_code == 200
        assert res.json()["settings"]["embed_provider"] == "google"

    @pytest.mark.asyncio
    async def test_embed_keys_present_in_response(self):
        from main import app

        mock_result = MagicMock()
        mock_result.fetchall.return_value = []

        mock_session = AsyncMock()
        mock_session.__aenter__ = AsyncMock(return_value=mock_session)
        mock_session.__aexit__ = AsyncMock(return_value=False)
        mock_session.execute = AsyncMock(return_value=mock_result)

        with patch("api.routes.AsyncSessionLocal", return_value=mock_session), \
             patch("api.routes._auth", new=[]):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
                res = await client.get("/settings")

        data = res.json()["settings"]
        assert "embed_provider"  in data
        assert "embed_base_url"  in data
        assert "embed_model"     in data
        assert data["embed_provider"] == ""
        assert data["embed_model"]    == ""


# ── POST /settings ─────────────────────────────────────────────────────────────

class TestPostSettings:
    @pytest.mark.asyncio
    async def test_saves_allowed_keys(self):
        from main import app

        mock_session = AsyncMock()
        mock_session.__aenter__ = AsyncMock(return_value=mock_session)
        mock_session.__aexit__ = AsyncMock(return_value=False)
        mock_session.execute = AsyncMock()
        mock_session.commit  = AsyncMock()

        with patch("api.routes.AsyncSessionLocal", return_value=mock_session), \
             patch("api.routes._auth", new=[]), \
             patch("api.routes.invalidate_settings_cache") as mock_invalidate:
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
                res = await client.post("/settings", json={
                    "embed_provider": "ollama",
                    "embed_model":    "nomic-embed-text",
                    "embed_base_url": "http://localhost:11434",
                })

        assert res.status_code == 200
        assert res.json() == {"status": "saved"}
        mock_invalidate.assert_called_once()
        # execute called for each valid key
        assert mock_session.execute.call_count == 3

    @pytest.mark.asyncio
    async def test_ignores_unknown_keys(self):
        from main import app

        mock_session = AsyncMock()
        mock_session.__aenter__ = AsyncMock(return_value=mock_session)
        mock_session.__aexit__ = AsyncMock(return_value=False)
        mock_session.execute = AsyncMock()
        mock_session.commit  = AsyncMock()

        with patch("api.routes.AsyncSessionLocal", return_value=mock_session), \
             patch("api.routes._auth", new=[]), \
             patch("api.routes.invalidate_settings_cache"):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
                res = await client.post("/settings", json={
                    "embed_provider":    "openai",   # valid
                    "malicious_key":     "x",        # unknown — should be dropped
                    "__proto__":         "y",        # unknown — should be dropped
                    "drop_table":        "z",        # unknown — should be dropped
                })

        assert res.status_code == 200
        # Only 1 valid key → execute called once
        assert mock_session.execute.call_count == 1

    @pytest.mark.asyncio
    async def test_cache_invalidated_after_save(self):
        from main import app

        mock_session = AsyncMock()
        mock_session.__aenter__ = AsyncMock(return_value=mock_session)
        mock_session.__aexit__ = AsyncMock(return_value=False)
        mock_session.execute = AsyncMock()
        mock_session.commit  = AsyncMock()

        with patch("api.routes.AsyncSessionLocal", return_value=mock_session), \
             patch("api.routes._auth", new=[]), \
             patch("api.routes.invalidate_settings_cache") as mock_invalidate:
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
                await client.post("/settings", json={"embed_provider": "google"})

        mock_invalidate.assert_called_once()

    @pytest.mark.asyncio
    async def test_all_embed_keys_accepted(self):
        from main import app

        mock_session = AsyncMock()
        mock_session.__aenter__ = AsyncMock(return_value=mock_session)
        mock_session.__aexit__ = AsyncMock(return_value=False)
        mock_session.execute = AsyncMock()
        mock_session.commit  = AsyncMock()

        payload = {
            "embed_provider": "google",
            "embed_base_url": "",
            "embed_model":    "models/text-embedding-004",
            "embed_api_key":  "AIza-test",
        }

        with patch("api.routes.AsyncSessionLocal", return_value=mock_session), \
             patch("api.routes._auth", new=[]), \
             patch("api.routes.invalidate_settings_cache"):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
                res = await client.post("/settings", json=payload)

        assert res.status_code == 200
        assert mock_session.execute.call_count == 4  # all 4 keys saved

    @pytest.mark.asyncio
    async def test_requires_auth(self):
        from main import app
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            res = await client.post("/settings", json={"embed_provider": "ollama"})
        assert res.status_code == 401


# ── whitelist completeness ────────────────────────────────────────────────────

class TestSettingsDefaults:
    def test_embed_defaults_correct(self):
        from api.routes import SETTINGS_DEFAULTS
        assert SETTINGS_DEFAULTS["embed_provider"]  == ""
        assert SETTINGS_DEFAULTS["embed_model"]     == ""
        assert SETTINGS_DEFAULTS["embed_base_url"]  == ""
        assert SETTINGS_DEFAULTS["embed_api_key"]   == ""

    def test_all_required_keys_present(self):
        from api.routes import SETTINGS_DEFAULTS
        required = {
            "ai_provider", "ai_model", "ollama_model", "ollama_base_url",
            "embed_provider", "embed_model", "embed_base_url", "embed_api_key",
            "confidence_auto_send", "kb_min_confidence",
            "rate_limit_per_hour", "humanlike_delay_min", "humanlike_delay_max",
            "persona_name", "persona_tone",
        }
        missing = required - set(SETTINGS_DEFAULTS.keys())
        assert not missing, f"Missing keys: {missing}"
