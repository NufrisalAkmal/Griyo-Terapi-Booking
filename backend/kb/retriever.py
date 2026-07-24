import os
import asyncio

import chromadb

_client          = None
_collection      = None
_embeddings      = None
_embed_provider  = None  # track provider untuk warning mismatch
_embed_cache_key = None  # (embed_provider, embed_model, embed_base_url)

def _build_embeddings(provider: str, model: str, base_url: str, api_key: str):
    if provider == "ollama":
        from langchain_community.embeddings import OllamaEmbeddings
        url = (base_url or "http://localhost:11434/v1").replace("/v1", "")
        return OllamaEmbeddings(base_url=url, model=model or "nomic-embed-text")

    if provider in ("online", "openai", "openai-compatible"):
        from langchain_openai import OpenAIEmbeddings
        kwargs = {
            "api_key": api_key or os.getenv("EMBEDDING_API_KEY") or os.getenv("LLM_API_KEY", ""),
            "model": model or "text-embedding-3-small",
        }
        if base_url:
            kwargs["base_url"] = base_url
        return OpenAIEmbeddings(**kwargs)

    if provider == "google":
        from langchain_google_genai import GoogleGenerativeAIEmbeddings
        return GoogleGenerativeAIEmbeddings(
            model=model or "models/gemini-embedding-2",
            google_api_key=api_key or os.getenv("GOOGLE_API_KEY", ""),
        )

    raise RuntimeError(f"Embedding belum dikonfigurasi (provider: '{provider}'). Atur di Settings → Model & Threshold.")


def reset_embed_cache():
    global _client, _collection, _embeddings, _embed_provider, _embed_cache_key
    _client = _collection = _embeddings = _embed_provider = _embed_cache_key = None


def _get_collection(provider: str, model: str = None, base_url: str = None, api_key: str = None):
    global _client, _collection, _embeddings, _embed_provider, _embed_cache_key

    if _collection is None:
        _client = chromadb.HttpClient(
            host=os.getenv("CHROMA_HOST", "localhost"),
            port=int(os.getenv("CHROMA_PORT", 8001)),
        )
        _collection = _client.get_or_create_collection(
            "knowledge_base",
            metadata={"hnsw:space": "cosine"},
        )

    cache_key = (provider, model, base_url)
    if _embeddings is None or _embed_cache_key != cache_key:
        _embeddings      = _build_embeddings(provider, model, base_url, api_key)
        _embed_provider  = provider
        _embed_cache_key = cache_key

    return _collection, _embeddings


async def _get_embed_config() -> dict:
    from db.models import get_settings_cached
    s        = await get_settings_cached()
    provider = s.get("embed_provider") or ""
    base_url = s.get("embed_base_url") or ""
    if provider == "ollama" and not base_url:
        base_url = s.get("ollama_base_url", "http://localhost:11434/v1")
    model    = s.get("embed_model") or None
    api_key  = os.getenv("EMBEDDING_API_KEY") or os.getenv("LLM_API_KEY") or ""
    return {
        "provider": provider,
        "model":    model,
        "base_url": base_url,
        "api_key":  api_key,
    }


async def search(query: str, top_k: int = 3, min_confidence: float = None) -> list:
    """Embed query, cari top_k chunk paling relevan, filter by confidence."""
    from db.models import get_settings_cached
    s = await get_settings_cached()
    if min_confidence is None:
        min_confidence = float(s.get("confidence_auto_send", "0.85"))

    cfg = await _get_embed_config()
    collection, embeddings = _get_collection(**cfg)

    query_embedding = await asyncio.to_thread(embeddings.embed_query, query)
    results = await asyncio.to_thread(
        collection.query,
        query_embeddings=[query_embedding],
        n_results=top_k,
        include=["documents", "metadatas", "distances"],
    )

    output = []
    for doc, meta, dist in zip(
        results["documents"][0],
        results["metadatas"][0],
        results["distances"][0],
    ):
        confidence = round(max(0.0, 1 - dist), 3)
        if confidence >= min_confidence:
            output.append({
                "content":    doc,
                "source":     meta.get("source", "unknown"),
                "chunk":      meta.get("chunk", 0),
                "confidence": confidence,
            })

    output.sort(key=lambda x: x["confidence"], reverse=True)
    return output
