"""Tests for KB embedding logic — _build_embeddings, provider switching, upload/search."""
import os
import pytest
from unittest.mock import AsyncMock, MagicMock, patch, call


# ── helpers ──────────────────────────────────────────────────────────────────

def _make_settings(**overrides):
    base = {
        "embed_provider": "openai",
        "embed_model":    "text-embedding-3-small",
        "embed_base_url": "",
        "embed_api_key":  "",
        "kb_min_confidence": "0.60",
    }
    base.update(overrides)
    return base


# ── _build_embeddings ─────────────────────────────────────────────────────────

class TestBuildEmbeddings:
    def test_openai_uses_openai_embeddings(self, monkeypatch):
        monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
        from kb.retriever import _build_embeddings
        emb = _build_embeddings("openai", "text-embedding-3-small", "", "")
        assert emb.__class__.__name__ == "OpenAIEmbeddings"
        assert emb.model == "text-embedding-3-small"

    def test_openai_default_model_fallback(self, monkeypatch):
        monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
        from kb.retriever import _build_embeddings
        emb = _build_embeddings("openai", "", "", "")
        assert emb.model == "text-embedding-3-small"

    def test_openai_compatible_uses_custom_base_url(self, monkeypatch):
        monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
        from kb.retriever import _build_embeddings
        emb = _build_embeddings("openai-compatible", "custom-model", "https://api.together.xyz/v1", "key-xyz")
        assert emb.__class__.__name__ == "OpenAIEmbeddings"
        assert "together.xyz" in str(emb.openai_api_base)
        assert emb.model == "custom-model"

    def test_online_falls_back_to_embedding_api_key(self, monkeypatch):
        monkeypatch.setenv("EMBEDDING_API_KEY", "sk-fallback")
        from kb.retriever import _build_embeddings
        emb = _build_embeddings("online", "m", "http://localhost/v1", "")
        assert emb.openai_api_key.get_secret_value() == "sk-fallback"

    def test_ollama_uses_ollama_embeddings(self):
        with patch("langchain_community.embeddings.OllamaEmbeddings") as MockOllama:
            MockOllama.return_value = MagicMock(__class__=MagicMock(__name__="OllamaEmbeddings"))
            from importlib import reload
            import kb.retriever as r
            reload(r)
            emb = r._build_embeddings("ollama", "nomic-embed-text", "http://localhost:11434/v1", "")
            MockOllama.assert_called_once()
            call_kwargs = MockOllama.call_args.kwargs
            assert "/v1" not in call_kwargs.get("base_url", "")
            assert call_kwargs["model"] == "nomic-embed-text"

    def test_ollama_strips_v1_from_base_url(self):
        with patch("langchain_community.embeddings.OllamaEmbeddings") as MockOllama:
            MockOllama.return_value = MagicMock()
            from kb.retriever import _build_embeddings
            _build_embeddings("ollama", "nomic-embed-text", "http://localhost:11434/v1", "")
            url = MockOllama.call_args.kwargs["base_url"]
            assert url == "http://localhost:11434"

    def test_ollama_default_url_when_empty(self):
        with patch("langchain_community.embeddings.OllamaEmbeddings") as MockOllama:
            MockOllama.return_value = MagicMock()
            from kb.retriever import _build_embeddings
            _build_embeddings("ollama", "nomic-embed-text", "", "")
            url = MockOllama.call_args.kwargs["base_url"]
            assert url == "http://localhost:11434"

    def test_google_uses_google_embeddings(self, monkeypatch):
        monkeypatch.setenv("GOOGLE_API_KEY", "goog-test")
        with patch("langchain_google_genai.GoogleGenerativeAIEmbeddings") as MockGoogle:
            MockGoogle.return_value = MagicMock()
            from kb.retriever import _build_embeddings
            _build_embeddings("google", "models/text-embedding-004", "", "")
            MockGoogle.assert_called_once_with(
                model="models/text-embedding-004",
                google_api_key="goog-test",
            )

    def test_google_uses_explicit_api_key_over_env(self, monkeypatch):
        monkeypatch.setenv("GOOGLE_API_KEY", "env-key")
        with patch("langchain_google_genai.GoogleGenerativeAIEmbeddings") as MockGoogle:
            MockGoogle.return_value = MagicMock()
            from kb.retriever import _build_embeddings
            _build_embeddings("google", "models/text-embedding-004", "", "explicit-key")
            MockGoogle.assert_called_once_with(
                model="models/text-embedding-004",
                google_api_key="explicit-key",
            )

    def test_google_default_model_fallback(self, monkeypatch):
        monkeypatch.setenv("GOOGLE_API_KEY", "goog-test")
        with patch("langchain_google_genai.GoogleGenerativeAIEmbeddings") as MockGoogle:
            MockGoogle.return_value = MagicMock()
            from kb.retriever import _build_embeddings
            _build_embeddings("google", "", "", "")
            assert MockGoogle.call_args.kwargs["model"] == "models/text-embedding-004"

    def test_unknown_provider_raises_error(self, monkeypatch):
        import pytest
        from kb.retriever import _build_embeddings
        with pytest.raises(RuntimeError, match="Embedding belum dikonfigurasi"):
            _build_embeddings("unknown-provider", "some-model", "", "")


# ── provider switching / sentinel ─────────────────────────────────────────────

class TestEmbedKeySentinel:
    def _reset_module(self):
        """Reset module-level singletons between tests."""
        import kb.retriever as r
        r._client     = None
        r._collection = None
        r._embeddings = None
        r._embed_cache_key  = None

    def test_embeddings_rebuilt_on_provider_change(self, monkeypatch):
        monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
        self._reset_module()

        mock_chroma_client = MagicMock()
        mock_chroma_client.get_or_create_collection.return_value = MagicMock()

        with patch("chromadb.HttpClient", return_value=mock_chroma_client), \
             patch("kb.retriever._build_embeddings", wraps=lambda *a: MagicMock()) as mock_build:
            import kb.retriever as r

            r._get_collection("openai", "text-embedding-3-small", "", "")
            assert mock_build.call_count == 1

            # Same key → no rebuild
            r._get_collection("openai", "text-embedding-3-small", "", "")
            assert mock_build.call_count == 1

            # Different provider → rebuild
            r._get_collection("ollama", "nomic-embed-text", "http://localhost:11434", "")
            assert mock_build.call_count == 2

    def test_embeddings_rebuilt_on_model_change(self, monkeypatch):
        monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
        self._reset_module()

        mock_chroma_client = MagicMock()
        mock_chroma_client.get_or_create_collection.return_value = MagicMock()

        with patch("chromadb.HttpClient", return_value=mock_chroma_client), \
             patch("kb.retriever._build_embeddings", wraps=lambda *a: MagicMock()) as mock_build:
            import kb.retriever as r

            r._get_collection("openai", "text-embedding-3-small", "", "")
            assert mock_build.call_count == 1

            r._get_collection("openai", "text-embedding-3-large", "", "")
            assert mock_build.call_count == 2


# ── search() ─────────────────────────────────────────────────────────────────

class TestSearch:
    @pytest.fixture(autouse=True)
    def reset_module(self):
        import kb.retriever as r
        r._client     = None
        r._collection = None
        r._embeddings = None
        r._embed_cache_key  = None

    @pytest.mark.asyncio
    async def test_search_returns_filtered_results(self, monkeypatch):
        monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
        settings = _make_settings()

        mock_embeddings = MagicMock()
        mock_embeddings.embed_query.return_value = [0.1, 0.2, 0.3]

        mock_collection = MagicMock()
        mock_collection.query.return_value = {
            "documents": [["doc A", "doc B", "doc C"]],
            "metadatas": [
                [{"source": "a.pdf", "chunk": 0},
                 {"source": "b.pdf", "chunk": 0},
                 {"source": "c.pdf", "chunk": 0}],
            ],
            "distances": [[0.1, 0.3, 0.9]],  # confidence: 0.9, 0.7, 0.1
        }

        with patch("db.models.get_settings_cached", AsyncMock(return_value=settings)), \
             patch("chromadb.HttpClient", return_value=MagicMock(
                 get_or_create_collection=MagicMock(return_value=mock_collection)
             )), \
             patch("kb.retriever._build_embeddings", return_value=mock_embeddings):
            from kb.retriever import search
            results = await search("test query", top_k=3)

        # Only results with confidence >= 0.60 returned
        assert len(results) == 2
        assert results[0]["confidence"] == 0.9  # sorted desc
        assert results[1]["confidence"] == 0.7
        assert all(r["confidence"] >= 0.6 for r in results)

    @pytest.mark.asyncio
    async def test_search_respects_custom_min_confidence(self, monkeypatch):
        monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
        settings = _make_settings()

        mock_embeddings = MagicMock()
        mock_embeddings.embed_query.return_value = [0.1]

        mock_collection = MagicMock()
        mock_collection.query.return_value = {
            "documents": [["doc A", "doc B"]],
            "metadatas": [[{"source": "a.pdf", "chunk": 0}, {"source": "b.pdf", "chunk": 0}]],
            "distances": [[0.2, 0.5]],  # confidence 0.8, 0.5
        }

        with patch("db.models.get_settings_cached", AsyncMock(return_value=settings)), \
             patch("chromadb.HttpClient", return_value=MagicMock(
                 get_or_create_collection=MagicMock(return_value=mock_collection)
             )), \
             patch("kb.retriever._build_embeddings", return_value=mock_embeddings):
            from kb.retriever import search
            results = await search("query", min_confidence=0.75)

        assert len(results) == 1
        assert results[0]["confidence"] == 0.8

    @pytest.mark.asyncio
    async def test_search_uses_embed_settings_not_chat_provider(self, monkeypatch):
        """Embed provider is independent from ai_provider."""
        monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
        settings = _make_settings(
            embed_provider="ollama",
            embed_model="nomic-embed-text",
            embed_base_url="http://localhost:11434",
            ai_provider="openai",  # chat = openai, embed = ollama
        )

        mock_embeddings = MagicMock()
        mock_embeddings.embed_query.return_value = [0.1]
        mock_collection = MagicMock()
        mock_collection.query.return_value = {
            "documents": [[]], "metadatas": [[]], "distances": [[]]
        }

        with patch("db.models.get_settings_cached", AsyncMock(return_value=settings)), \
             patch("chromadb.HttpClient", return_value=MagicMock(
                 get_or_create_collection=MagicMock(return_value=mock_collection)
             )), \
             patch("kb.retriever._build_embeddings", return_value=mock_embeddings) as mock_build:
            from kb.retriever import search
            import kb.retriever as r
            r._embed_cache_key = None
            r._embeddings = None
            await search("query")

        mock_build.assert_called_once_with("ollama", "nomic-embed-text", "http://localhost:11434", "")


# ── upload_document() ─────────────────────────────────────────────────────────

class TestUploadDocument:
    @pytest.fixture(autouse=True)
    def reset_module(self):
        import kb.loader as l
        l._client     = None
        l._collection = None
        l._embeddings = None
        l._embed_cache_key  = None

    @pytest.mark.asyncio
    async def test_upload_indexes_chunks(self, monkeypatch):
        monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
        settings = _make_settings()

        mock_embeddings = MagicMock()
        mock_embeddings.embed_documents.return_value = [[0.1, 0.2]] * 10

        mock_collection = MagicMock()

        with patch("db.models.get_settings_cached", AsyncMock(return_value=settings)), \
             patch("chromadb.HttpClient", return_value=MagicMock(
                 get_or_create_collection=MagicMock(return_value=mock_collection)
             )), \
             patch("kb.loader._build_embeddings", return_value=mock_embeddings):
            from kb.loader import upload_document
            result = await upload_document("Hello world. " * 50, "test.pdf")

        assert result["status"] == "indexed"
        assert result["source"] == "test.pdf"
        assert result["chunks"] >= 1
        mock_collection.upsert.assert_called_once()

    @pytest.mark.asyncio
    async def test_upload_uses_embed_provider_from_settings(self, monkeypatch):
        monkeypatch.setenv("EMBEDDING_API_KEY", "goog-key")
        settings = _make_settings(embed_provider="google", embed_model="models/text-embedding-004")

        mock_embeddings = MagicMock()
        mock_embeddings.embed_documents.return_value = [[0.1]]
        mock_collection = MagicMock()

        with patch("db.models.get_settings_cached", AsyncMock(return_value=settings)), \
             patch("chromadb.HttpClient", return_value=MagicMock(
                 get_or_create_collection=MagicMock(return_value=mock_collection)
             )), \
             patch("kb.loader._build_embeddings", return_value=mock_embeddings) as mock_build:
            import kb.loader as l
            l._embed_cache_key = None
            l._embeddings = None
            from kb.loader import upload_document
            await upload_document("test content", "doc.pdf")

        mock_build.assert_called_once_with("google", "models/text-embedding-004", "", "goog-key")
