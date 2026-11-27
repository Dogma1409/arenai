"""ArenAI · limpia texto antes de mostrarlo o sintetizarlo.

MiniMax a veces mezcla caracteres CJK (chino, japones, coreano) en
respuestas en espanol o ingles. Se quitan aqui, nunca en el front con claves.
"""
from __future__ import annotations

import json
import re

_RE_CJK = re.compile(
    r"[\u1100-\u11FF\u2E80-\u2FD5\u3000-\u303F\u3040-\u30FF"
    r"\u3130-\u318F\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF"
    r"\uA960-\uA97F\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]+"
)
_RE_ESPACIOS = re.compile(r"[ \t]{2,}")
_RE_THINK = re.compile(r"<think>[\s\S]*?</think>", re.I)


def quitar_cjk(texto: str | None) -> str:
    t = "" if texto is None else str(texto)
    t = _RE_THINK.sub(" ", t)
    t = _RE_CJK.sub(" ", t)
    t = _RE_ESPACIOS.sub(" ", t)
    t = re.sub(r"\n{3,}", "\n\n", t)
    return t.strip()


def extraer_json_chat(texto: str | None) -> dict | None:
    """Intenta leer {respuesta, acciones} de un texto de modelo."""
    crudo = quitar_cjk(texto)
    if not crudo:
        return None
    candidatos = [crudo]
    a = crudo.find("{")
    b = crudo.rfind("}")
    if a >= 0 and b > a:
        candidatos.append(crudo[a : b + 1])
    for c in candidatos:
        try:
            data = json.loads(c)
        except json.JSONDecodeError:
            continue
        if isinstance(data, dict) and ("respuesta" in data or "acciones" in data):
            resp = quitar_cjk(str(data.get("respuesta") or ""))
            acc = data.get("acciones") or []
            if not isinstance(acc, list):
                acc = []
            limpias = []
            for item in acc:
                if not isinstance(item, dict):
                    continue
                nombre = item.get("nombre") or item.get("tipo")
                args = item.get("args") or item.get("payload") or {}
                if not nombre:
                    continue
                if not isinstance(args, dict):
                    args = {}
                limpias.append({"nombre": str(nombre), "args": args})
            out = {"respuesta": resp, "acciones": limpias}
            idioma = data.get("idioma")
            if isinstance(idioma, str) and idioma.strip():
                out["idioma"] = idioma.strip().lower()[:8]
            return out
    return None
