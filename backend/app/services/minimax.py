"""ArenAI · cliente MiniMax (chat + T2A). Claves solo desde config/.env."""
from __future__ import annotations

import json
import logging

import httpx

from ..config import (
    MINIMAX_API_KEY,
    MINIMAX_BASE_URL,
    MINIMAX_CHAT_MODEL,
    MINIMAX_GROUP_ID,
    MINIMAX_TTS_MODEL,
    MINIMAX_VOICE_EN,
    MINIMAX_VOICE_ES,
    MINIMAX_VOICE_FR,
    MINIMAX_VOICE_ID,
    MINIMAX_VOICE_PT,
)
from .catalogo import ACCIONES_CERRADAS, sanitizar_acciones
from .idioma import detectar_idioma, normalizar_idioma
from .privacidad import SYSTEM_CHAT
from .textolimpio import extraer_json_chat, quitar_cjk

log = logging.getLogger("arenai.minimax")

ACCIONES_PERMITIDAS = ACCIONES_CERRADAS

MAX_TOKENS_CHAT = 1200

_SYSTEM_JSON = (
    SYSTEM_CHAT
    + " Responde SOLO un JSON valido, sin markdown: "
    '{"respuesta":"texto completo","idioma":"es","acciones":[{"nombre":"...","args":{}}]}. '
    "Detecta el idioma del ULTIMO DATO del usuario (codigo ISO 639-1: es, en, pt, fr...). "
    "Campo idioma = ese codigo. Escribe 'respuesta' EN ESE idioma, sin cortar. "
    "Nunca uses chino, japones ni coreano. "
    "Acciones permitidas (lista cerrada): mostrar_vista, buscar_sitios, abrir_ficha, ir_a, "
    "ruta, armar_itinerario, ruta_gastronomica, cerrar_todo. "
    "Args: sitio_id debe existir; vista solo mapa, agente o alcaldia. "
    "Si no hay accion, acciones es []. Completa el JSON entero."
)

_BOOST = {
    "es": "Spanish",
    "en": "English",
    "pt": "Portuguese",
    "fr": "French",
}


def voz_para_idioma(idioma: str) -> str | None:
    """ID de voz MiniMax nativa del idioma, o None si no hay."""
    code = normalizar_idioma(idioma)
    por_lang = {
        "es": MINIMAX_VOICE_ES or MINIMAX_VOICE_ID,
        "en": MINIMAX_VOICE_EN,
        "pt": MINIMAX_VOICE_PT,
        "fr": MINIMAX_VOICE_FR,
    }
    voz = (por_lang.get(code) or "").strip()
    if voz:
        return voz
    if code == "es":
        return (MINIMAX_VOICE_ID or "").strip() or None
    return None


def hay_clave() -> bool:
    return bool(MINIMAX_API_KEY)


def _headers() -> dict[str, str]:
    return {
        "Authorization": f"Bearer {MINIMAX_API_KEY}",
        "Content-Type": "application/json",
    }


def _url(path: str) -> str:
    base = (MINIMAX_BASE_URL or "https://api.minimax.io").rstrip("/")
    url = f"{base}{path}"
    if MINIMAX_GROUP_ID and "GroupId" not in url:
        sep = "&" if "?" in url else "?"
        url = f"{url}{sep}GroupId={MINIMAX_GROUP_ID}"
    return url


def chat(
    mensajes: list[dict],
    idioma: str = "es",
    extra_system: str = "",
    max_tokens: int = MAX_TOKENS_CHAT,
) -> dict | None:
    """Llama al chat de MiniMax. None si no hay clave o falla."""
    if not hay_clave():
        return None
    limpios = []
    for m in mensajes:
        rol = (m.get("rol") or m.get("role") or "user").lower()
        if rol in ("usuario", "user"):
            role = "user"
        elif rol in ("agente", "assistant"):
            role = "assistant"
        else:
            continue
        texto = quitar_cjk(m.get("texto") or m.get("content") or "")
        if texto:
            limpios.append({"role": role, "content": texto})
    if not limpios:
        return None
    system = _SYSTEM_JSON + (" " + extra_system if extra_system else "")
    payload = {
        "model": MINIMAX_CHAT_MODEL,
        "temperature": 0.2,
        "max_tokens": max(256, min(int(max_tokens or MAX_TOKENS_CHAT), 2048)),
        "thinking": {"type": "disabled"},
        "messages": [
            {"role": "system", "content": system},
            *limpios,
        ],
    }
    try:
        with httpx.Client(timeout=45.0) as client:
            r = client.post(_url("/v1/chat/completions"), headers=_headers(), json=payload)
            if r.status_code >= 400:
                log.warning("chat MiniMax HTTP %s", r.status_code)
                return None
            data = r.json()
    except Exception as exc:
        log.warning("chat MiniMax no disponible: %s", type(exc).__name__)
        return None
    texto = _texto_chat(data)
    ultimo_user = ""
    for m in reversed(limpios):
        if m["role"] == "user":
            ultimo_user = m["content"]
            break
    parsed = extraer_json_chat(texto)
    idioma_msg = normalizar_idioma(
        (parsed.get("idioma") if parsed else None) or detectar_idioma(ultimo_user, idioma),
        idioma,
    )
    if parsed and parsed.get("respuesta"):
        parsed["acciones"] = sanitizar_acciones(parsed.get("acciones"))
        parsed["idioma"] = idioma_msg
        parsed["fuente"] = "minimax"
        return parsed
    limpio = quitar_cjk(texto)
    if not limpio:
        return None
    return {
        "respuesta": limpio,
        "acciones": [],
        "idioma": idioma_msg,
        "fuente": "minimax",
    }


def sintetizar(texto: str, idioma: str = "es") -> bytes | None:
    """T2A sincrono. Devuelve bytes MP3 o None."""
    if not hay_clave():
        return None
    limpio = quitar_cjk(texto)
    if not limpio:
        return None
    if len(limpio) > 2000:
        limpio = limpio[:2000]
    voice = voz_para_idioma(idioma)
    if not voice:
        return None
    boost = _BOOST.get(normalizar_idioma(idioma), "auto")
    payload = {
        "model": MINIMAX_TTS_MODEL,
        "text": limpio,
        "stream": False,
        "language_boost": boost,
        "output_format": "hex",
        "voice_setting": {
            "voice_id": voice,
            "speed": 1,
            "vol": 1,
            "pitch": 0,
        },
        "audio_setting": {
            "sample_rate": 32000,
            "bitrate": 128000,
            "format": "mp3",
            "channel": 1,
        },
    }
    try:
        with httpx.Client(timeout=5.5) as client:
            r = client.post(_url("/v1/t2a_v2"), headers=_headers(), json=payload)
            r.raise_for_status()
            data = r.json()
    except Exception as exc:
        log.warning("TTS MiniMax no disponible: %s", type(exc).__name__)
        return None
    base = data.get("base_resp") or {}
    if base.get("status_code") not in (None, 0):
        log.warning("TTS MiniMax status %s", base.get("status_code"))
        return None
    hex_audio = (data.get("data") or {}).get("audio")
    if not hex_audio or not isinstance(hex_audio, str):
        return None
    try:
        return bytes.fromhex(hex_audio)
    except ValueError:
        return None


def _texto_chat(data: dict) -> str:
    choices = data.get("choices") or []
    if choices:
        msg = choices[0].get("message") or {}
        content = msg.get("content")
        if isinstance(content, str):
            return content
        if isinstance(content, list):
            partes = []
            for p in content:
                if isinstance(p, dict) and p.get("text"):
                    partes.append(str(p["text"]))
                elif isinstance(p, str):
                    partes.append(p)
            return "\n".join(partes)
        if choices[0].get("text"):
            return str(choices[0]["text"])
    if data.get("reply"):
        return str(data["reply"])
    try:
        return json.dumps(data)
    except Exception:
        return ""
