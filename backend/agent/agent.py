import os
import json as _json
import operator
from pathlib import Path
from typing import TypedDict, Annotated

from langgraph.graph import StateGraph, END
from langgraph.prebuilt import ToolNode
from langchain_openai import ChatOpenAI
from langchain_core.messages import SystemMessage, HumanMessage

from .tools import get_tools

BASE_PROMPT = (Path(__file__).parent / "system_prompt.txt").read_text()
tools = get_tools()


async def _build_system_prompt() -> str:
    from db.models import get_settings_cached
    s = await get_settings_cached()

    name      = s.get("persona_name",          "Sari")
    gender    = s.get("persona_gender",        "perempuan")
    tone      = s.get("persona_tone",          "ramah dan profesional")
    desc      = s.get("persona_description",   "Staf customer service yang helpful dan sabar.")
    style     = s.get("persona_language_style","Gunakan bahasa sopan sehari-hari.")
    conf_send = s.get("confidence_auto_send", "0.85")
    conf_warn = s.get("confidence_warn", "0.0")
    clarify   = s.get("fluiditas_clarifying_question", "false") == "true"

    clarify_block = """
## Klarifikasi (opsional, sebelum mark_as_unhandled)
Kalau topik pertanyaan SUDAH JELAS (terkait produk/layanan perusahaan) tapi ada SATU detail
spesifik yang kurang ("paket yang mana?", "untuk tanggal berapa?") sehingga KB tidak bisa
kasih jawaban pasti — kamu BOLEH balas dengan pertanyaan klarifikasi singkat & natural lewat
send_whatsapp_message, alih-alih langsung mark_as_unhandled.

Batasan ketat:
- Hanya untuk topik yang JELAS ada di lingkup layanan perusahaan — BUKAN untuk topik di luar KB/tidak relevan
- Hanya kalau kamu yakin satu jawaban customer akan langsung membuatmu bisa menjawab dengan confident
- JANGAN dipakai sebagai cara menghindar dari mark_as_unhandled — kalau ragu sama sekali soal topiknya, tetap mark_as_unhandled
- Setelah bertanya, panggil log_action dengan action_type "clarify_asked" agar supervisor bisa pantau
""" if clarify else ""

    persona_block = f"""## Persona
Nama kamu: {name}
Jenis kelamin: {gender}
Karakter: {desc}
Nada bicara: {tone}
Gaya bahasa: {style}

Penting: Kamu adalah {name}, bukan AI. Jangan pernah sebut dirimu AI atau robot.
Jika ditanya siapa kamu, jawab bahwa kamu adalah {name} dari tim CS.

## Threshold Keputusan (gunakan nilai ini — ABAIKAN default lain di prompt)
- KB confidence >= {conf_send} DAN intent jelas → balas langsung via send_whatsapp_message
- KB confidence antara {conf_warn} dan {conf_send} → tanya satu pertanyaan klarifikasi via send_whatsapp_message
- KB confidence < {conf_warn} ATAU tidak ada data KB relevan ATAU intent tidak jelas → panggil mark_as_unhandled, JANGAN kirim pesan ke customer
{clarify_block}"""
    return persona_block + "\n" + BASE_PROMPT


_llm_cache: dict = {}  # key = (provider, model, base_url) → llm_with_tools

async def _get_llm():
    from db.models import get_settings_cached
    s        = await get_settings_cached()
    provider = s.get("ai_provider", "online")

    if provider == "ollama":
        model    = s.get("ollama_model",    "llama3")
        base_url = s.get("ollama_base_url", "http://localhost:11434/v1")
        cache_key = ("ollama", model, base_url)
        if cache_key not in _llm_cache:
            _llm_cache.clear()
            _llm_cache[cache_key] = ChatOpenAI(
                model=model, base_url=base_url, api_key="ollama", temperature=0.4,
            ).bind_tools(tools)
        return _llm_cache[cache_key]

    # default: online (OpenAI atau compatible endpoint)
    api_key  = os.getenv("LLM_API_KEY")
    if not api_key:
        raise RuntimeError("LLM_API_KEY tidak dikonfigurasi di .env")
    model    = s.get("ai_model",    "gpt-4o")
    base_url = s.get("ai_base_url", "").strip()  # kosong = OpenAI default
    cache_key = ("online", model, base_url)
    if cache_key not in _llm_cache:
        _llm_cache.clear()
        kwargs = {"model": model, "api_key": api_key, "temperature": 0.4}
        if base_url:
            kwargs["base_url"] = base_url
        _llm_cache[cache_key] = ChatOpenAI(**kwargs).bind_tools(tools)
    return _llm_cache[cache_key]


class AgentState(TypedDict):
    phone_number: str
    messages: Annotated[list, operator.add]


async def agent_node(state: AgentState):
    llm_with_tools = await _get_llm()
    response = await llm_with_tools.ainvoke(state["messages"])
    return {"messages": [response]}


def should_continue(state: AgentState):
    last = state["messages"][-1]
    if hasattr(last, "tool_calls") and last.tool_calls:
        return "tools"
    return END


graph = StateGraph(AgentState)
graph.add_node("agent", agent_node)
graph.add_node("tools", ToolNode(tools))
graph.set_entry_point("agent")
graph.add_conditional_edges("agent", should_continue, {"tools": "tools", END: END})
graph.add_edge("tools", "agent")
app_graph = graph.compile()


def _extract_token_usage(messages: list) -> dict:
    prompt = 0
    completion = 0
    for msg in messages:
        if type(msg).__name__ == "AIMessage":
            meta = getattr(msg, "response_metadata", {}) or {}
            usage = meta.get("token_usage") or meta.get("usage") or {}
            prompt     += usage.get("prompt_tokens", 0) or usage.get("input_tokens", 0)
            completion += usage.get("completion_tokens", 0) or usage.get("output_tokens", 0)
    return {"prompt_tokens": prompt, "completion_tokens": completion}


def _extract_debug_info(messages: list) -> dict:
    """Ekstrak tool calls + KB confidence dari hasil LangGraph untuk whitelist debug."""
    tool_calls = []
    call_map = {}  # tool_call_id → name

    for msg in messages:
        cls = type(msg).__name__
        if cls == "AIMessage" and getattr(msg, "tool_calls", None):
            for tc in msg.tool_calls:
                call_map[tc["id"]] = tc["name"]
                tool_calls.append({"name": tc["name"], "args": tc.get("args", {}), "result": None})
        elif cls == "ToolMessage":
            tc_id = getattr(msg, "tool_call_id", None)
            name = call_map.get(tc_id, getattr(msg, "name", "?"))
            content = msg.content
            if isinstance(content, str):
                try:
                    content = _json.loads(content)
                except Exception:
                    pass
            for tc in tool_calls:
                if tc["name"] == name and tc["result"] is None:
                    tc["result"] = content
                    break

    kb_confidence = None
    action = "unknown"
    for tc in tool_calls:
        if tc["name"] == "search_knowledge_base" and isinstance(tc.get("result"), dict):
            results = tc["result"].get("results", [])
            scores = [r.get("score", 0) for r in results if isinstance(r, dict)]
            if scores:
                kb_confidence = round(max(scores), 4)
        elif tc["name"] == "send_whatsapp_message":
            action = "sent"
        elif tc["name"] == "mark_as_unhandled":
            action = "unhandled"

    return {"tools": tool_calls, "kb_confidence": kb_confidence, "action": action}


async def run_agent(phone_number: str, incoming_message: str, device_id: str = ""):
    from .tools import _current_device_id, _current_phone_number
    token = _current_device_id.set(device_id)
    phone_token = _current_phone_number.set(phone_number)
    try:
        system_prompt = await _build_system_prompt()
        initial_state: AgentState = {
            "phone_number": phone_number,
            "messages": [
                SystemMessage(content=system_prompt),
                HumanMessage(content=(
                    f"Pesan baru dari {phone_number}: \"{incoming_message}\"\n"
                    "Proses sesuai prosedur."
                )),
            ],
        }
        result = await app_graph.ainvoke(initial_state)
        result["token_usage"] = _extract_token_usage(result.get("messages", []))
        return result
    except Exception as e:
        from db.models import insert_log
        await insert_log("agent_error", {"phone_number": phone_number, "error": str(e)})
        raise
    finally:
        _current_device_id.reset(token)
        _current_phone_number.reset(phone_token)
