import asyncio
import hashlib
import os

import chromadb
from langchain_text_splitters import RecursiveCharacterTextSplitter

_client          = None
_collection      = None
_embeddings      = None
_embed_cache_key = None  # (embed_provider, embed_model, embed_base_url) — rebuild when changes
_splitter = RecursiveCharacterTextSplitter(chunk_size=500, chunk_overlap=50)


def reset_embed_cache():
    global _client, _collection, _embeddings, _embed_cache_key
    _client = _collection = _embeddings = _embed_cache_key = None


def _build_embeddings(provider: str, model: str, base_url: str, api_key: str):
    if provider == "ollama":
        from langchain_community.embeddings import OllamaEmbeddings
        url = (base_url or "http://localhost:11434/v1").replace("/v1", "")
        return OllamaEmbeddings(base_url=url, model=model or "nomic-embed-text")

    # online / openai / openai-compatible — semua pakai OpenAIEmbeddings dengan base_url eksplisit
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


def _get_collection(provider: str, model: str = None, base_url: str = None, api_key: str = None):
    global _client, _collection, _embeddings, _embed_cache_key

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
        _embed_cache_key = cache_key
        # Simpan config embedding ke metadata collection agar bisa detect mismatch
        try:
            _collection.modify(metadata={
                "embed_provider": provider,
                "embed_model": model or "",
                "embed_base_url": base_url or "",
            })
        except Exception:
            pass

    return _collection, _embeddings


def get_stored_embed_config() -> dict:
    """Baca config embedding yang tersimpan di metadata ChromaDB collection."""
    global _client, _collection
    try:
        if _collection is None:
            if _client is None:
                _client = chromadb.HttpClient(
                    host=os.getenv("CHROMA_HOST", "localhost"),
                    port=int(os.getenv("CHROMA_PORT", 8001)),
                )
            _collection = _client.get_or_create_collection("knowledge_base")
        meta = _collection.metadata or {}
        return {
            "provider": meta.get("embed_provider", ""),
            "model": meta.get("embed_model", ""),
            "base_url": meta.get("embed_base_url", ""),
        }
    except Exception:
        return {"provider": "", "model": ""}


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


async def upload_document(content: str, source_name: str) -> dict:
    """Chunk, embed, dan upsert dokumen ke ChromaDB."""
    cfg = await _get_embed_config()
    collection, embeddings = _get_collection(**cfg)
    chunks = _splitter.split_text(content)

    ids, docs, metas = [], [], []
    for i, chunk in enumerate(chunks):
        ids.append(hashlib.md5(f"{source_name}_{i}".encode()).hexdigest())
        docs.append(chunk)
        metas.append({"source": source_name, "chunk": i})

    embeds = await asyncio.to_thread(embeddings.embed_documents, docs)

    await asyncio.to_thread(
        collection.upsert,
        ids=ids, documents=docs, embeddings=embeds, metadatas=metas,
    )
    return {"status": "indexed", "chunks": len(chunks), "source": source_name}


async def delete_document(source_name: str) -> dict:
    """Hapus semua chunk milik source_name dari ChromaDB."""
    cfg = await _get_embed_config()
    collection, _ = _get_collection(**cfg)
    results = await asyncio.to_thread(collection.get, where={"source": source_name})
    if results["ids"]:
        await asyncio.to_thread(collection.delete, ids=results["ids"])
        deleted = len(results["ids"])
    else:
        deleted = 0
    return {"status": "deleted", "source": source_name, "chunks_removed": deleted}


async def list_sources() -> list[str]:
    """Return daftar unique source_name yang terindex."""
    cfg = await _get_embed_config()
    collection, _ = _get_collection(**cfg)
    results = await asyncio.to_thread(collection.get, include=["metadatas"])
    seen    = set()
    sources = []
    for meta in results.get("metadatas", []):
        s_name = meta.get("source")
        if s_name and s_name not in seen:
            seen.add(s_name)
            sources.append(s_name)
    return sorted(sources)
