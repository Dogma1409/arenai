"""ArenAI · codigo de idioma del mensaje (ISO 639-1)."""
from __future__ import annotations

import re

_RE_COD = re.compile(r"^[a-z]{2}(?:-[a-z]{2})?$", re.I)

_PT = (
    "voc\u00ea", "voce", "n\u00e3o", "nao", "obrigado", "obrigada", "praia",
    "onde fica", "por favor", "hoje", "amanh\u00e3", "amanha", "comida",
    "roteiro", "chegada", "portugu\u00eas", "portugues",
)
_FR = (
    "bonjour", "merci", "s'il", "j'ai", "je voudrais", "o\u00f9 ",
    "comment aller", "plage", "aujourd'hui", "itinéraire", "itineraire",
    "fran\u00e7ais", "francais", "s'il vous",
)
_EN = (
    "the", "where", "what", "which", "when", "how", "beach", "food",
    "please", "today", "visit", "plan", "show me", "i want", "can you",
)
_ES = (
    "dónde", "donde", "qué", "que", "cómo", "como", "cuándo", "cuando",
    "quiero", "playa", "comer", "itinerario", "ruta", "gracias", "hoy",
    "sitio", "malecón", "malecon",
)


def normalizar_idioma(codigo: str | None, fallback: str = "es") -> str:
    c = (codigo or "").strip().lower().replace("_", "-")
    if not c:
        return fallback
    if c.startswith("pt"):
        return "pt"
    if c.startswith("fr"):
        return "fr"
    if c.startswith("en"):
        return "en"
    if c.startswith("es"):
        return "es"
    if _RE_COD.match(c):
        return c[:2]
    return fallback


def detectar_idioma(texto: str | None, fallback: str = "es") -> str:
    """Heuristica ligera; el modelo puede corregir el codigo."""
    t = (texto or "").lower()
    if not t.strip():
        return fallback
    if "\u00e7" in t or "\u00e3o" in t or "\u00f5es" in t:
        return "pt"
    if "ñ" in t or "¿" in t or "¡" in t:
        return "es"
    scores = {
        "pt": sum(1 for w in _PT if w in t),
        "fr": sum(1 for w in _FR if w in t),
        "en": sum(1 for w in _EN if re.search(rf"\b{re.escape(w)}\b", t)),
        "es": sum(1 for w in _ES if w in t),
    }
    mejor = max(scores, key=scores.get)
    if scores[mejor] == 0:
        return fallback
    return mejor
