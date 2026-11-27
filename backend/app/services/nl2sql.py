"""ArenAI · preguntas en lenguaje natural sobre la prediccion (Fase 3).

Dos motores:

1. **Reglas** (por defecto, sin claves): interpreta la pregunta contra la
   prediccion vigente y responde con los datos reales de la base. Es el que
   permite que el demo funcione sin depender de una API de pago.
2. **LLM** (Groq o Gemini): si hay clave configurada, se consulta al proveedor
   para redactar la respuesta. Si la llamada falla, se cae al motor de reglas
   y la respuesta queda marcada como `fuente: "reglas"`.

Ninguna de las dos inventa datos: los valores que se muestran salen siempre de
la prediccion del modelo sobre Postgres.
"""
from __future__ import annotations

import json
import re
import time
from datetime import date

from .privacidad import anonimizar, recortar

# categorias que el usuario puede pedir en español
CATEGORIAS_ES = {
    "playa": "playa", "playas": "playa", "mar": "playa",
    "gastronomico": "gastronomico", "gastronomicos": "gastronomico",
    "restaurante": "gastronomico", "restaurantes": "gastronomico", "comida": "gastronomico",
    "natural": "natural", "naturaleza": "natural", "parque": "natural", "parques": "natural",
    "cultural": "cultural", "cultura": "cultural", "museo": "cultural", "museos": "cultural",
    "carnaval": "carnaval", "carnavales": "carnaval",
    "deportivo": "deportivo", "deportivos": "deportivo", "estadio": "deportivo",
    "artesanal": "artesanal", "artesanias": "artesanal",
    "compras": "compras", "comercio": "compras", "tiendas": "compras",
}

COLORES = {
    "rojo": "rojo", "verdes": "verde", "verde": "verde", "amarillo": "amarillo",
    "amarillos": "amarillo", "saturados": "rojo", "saturado": "rojo",
    "llenos": "rojo", "lleno": "rojo", "con espacio": "verde",
}


def _interpretar(pregunta: str) -> dict:
    """Extrae de la pregunta: categoria, estado y hora (si la menciona)."""
    p = pregunta.lower()

    categoria = None
    for palabra, cat in CATEGORIAS_ES.items():
        if re.search(rf"\b{re.escape(palabra)}s?\b", p):
            categoria = cat
            break

    estado = None
    for palabra, est in COLORES.items():
        if palabra in p:
            estado = est
            break

    # "a las 6 pm", "a las 18:00", "a las 6 de la tarde"
    hora = None
    m = re.search(r"\b(\d{1,2})\s*(?::00)?\s*(am|pm|h|hs|horas)\b", p)
    if m:
        h = int(m.group(1))
        if m.group(2) in ("pm",) and h < 12:
            h += 12
        if m.group(2) == "am" and h == 12:
            h = 0
        if 0 <= h <= 23:
            hora = h
    if hora is None:
        m = re.search(r"\b(\d{1,2}):(\d{2})\b", p)
        if m and int(m.group(1)) <= 23:
            hora = int(m.group(1))

    return {"categoria": categoria, "estado": estado, "hora": hora}


def _consulta(db, fecha: str, hora: int, escenario: str, filtro: dict) -> list[dict]:
    """Datos que responden la pregunta, desde la prediccion vigente."""
    from ..services import predictor
    from ..routers.prediccion import _eventos_json, _sitios_plano

    sitios = _sitios_plano(db)
    eventos = _eventos_json(db)
    filas = predictor.predecir_sitios(sitios, fecha, hora, escenario, eventos)
    por_id = {s["id"]: s for s in sitios}

    salida = []
    for f in filas:
        s = por_id.get(f["sitio_id"])
        if not s:
            continue
        if filtro["categoria"] and s["categoria"] != filtro["categoria"]:
            continue
        if filtro["estado"] and f["estado"] != filtro["estado"]:
            continue
        salida.append({
            "id": s["id"],
            "nombre": s["nombre"],
            "categoria": s["categoria"],
            "visitantes": f["visitantes"],
            "capacidad": f["capacidad"],
            "ocupacion_pct": round(f["ocupacion_pct"], 1),
            "estado": f["estado"],
        })
    salida.sort(key=lambda r: r["ocupacion_pct"], reverse=True)
    return salida


def _redactar(pregunta: str, filas: list[dict], filtro: dict, hora: int) -> str:
    """Redacta la respuesta en español con los datos reales."""
    if not filas:
        partes = []
        if filtro["categoria"]:
            partes.append(f"de categoria {filtro['categoria']}")
        if filtro["estado"]:
            partes.append(f"en {filtro['estado']}")
        return (
            f"A las {hora:02d}:00 no hay sitios {' ni '.join(partes) if partes else ''} "
            f"que cumplan esa condicion."
        )

    if filtro["estado"] == "rojo":
        nombres = ", ".join(f["nombre"] for f in filas[:3])
        return (
            f"A las {hora:02d}:00 hay {len(filas)} sitio(s) en rojo: {nombres}. "
            f"El mas saturado esta al {filas[0]['ocupacion_pct']} % de su capacidad."
        )
    if filtro["estado"] == "amarillo":
        nombres = ", ".join(f["nombre"] for f in filas[:3])
        return (
            f"A las {hora:02d}:00 hay {len(filas)} sitio(s) en amarillo: {nombres}. "
            f"El mas lleno esta al {filas[0]['ocupacion_pct']} %."
        )
    if filtro["estado"] == "verde":
        nombres = ", ".join(f["nombre"] for f in filas[:3])
        return (
            f"A las {hora:02d}:00 hay {len(filas)} sitio(s) con espacio disponible: {nombres}."
        )

    nombres = ", ".join(f["nombre"] for f in filas[:3])
    return (
        f"A las {hora:02d}:00, {len(filas)} sitio(s) coinciden con la consulta. "
        f"El mas lleno es {filas[0]['nombre']} al {filas[0]['ocupacion_pct']} % "
        f"({filas[0]['estado']}). Tambien: {nombres}."
    )


def _sql_equivalente(filtro: dict) -> str:
    """SQL que representa la consulta (para mostrarlo en la interfaz)."""
    condiciones = ["ts_objetivo = :ts", "escenario = :escenario"]
    if filtro["categoria"]:
        condiciones.append("categoria = :categoria")
    if filtro["estado"]:
        condiciones.append("estado = :estado")
    return (
        "SELECT nombre, categoria, visitantes, ocupacion_pct, estado "
        "FROM v_estado_actual WHERE "
        + " AND ".join(condiciones)
        + " ORDER BY ocupacion_pct DESC LIMIT 50"
    )


# ---------- LLM opcional ----------

def _llm_disponible() -> tuple[bool, str, str]:
    """(disponible, proveedor, modelo)."""
    from ..config import GEMINI_API_KEY, GROQ_API_KEY, LLM_MODEL, LLM_PROVIDER

    if LLM_PROVIDER == "groq" and GROQ_API_KEY:
        return True, "groq", LLM_MODEL
    if LLM_PROVIDER == "gemini" and GEMINI_API_KEY:
        return True, "gemini", LLM_MODEL
    if GROQ_API_KEY:
        return True, "groq", LLM_MODEL
    if GEMINI_API_KEY:
        return True, "gemini", LLM_MODEL
    return False, LLM_PROVIDER, LLM_MODEL


def _consultar_llm(pregunta: str, contexto: str, proveedor: str, modelo: str) -> str | None:
    """Consulta al proveedor. Devuelve None si falla."""
    import httpx

    from ..config import GEMINI_API_KEY, GROQ_API_KEY

    try:
        if proveedor == "groq":
            r = httpx.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {GROQ_API_KEY}"},
                json={
                    "model": modelo,
                    "messages": [
                        {
                            "role": "system",
                            "content": (
                                "Eres el analista de la Alcaldia de Barranquilla. "
                                "Responde en espanol, breve (maximo 3 frases), usando SOLO "
                                "los datos del contexto. Si el contexto no alcanza, dilo."
                            ),
                        },
                        {"role": "user", "content": f"{pregunta}\n\nContexto:\n{contexto}"},
                    ],
                    "temperature": 0.2,
                    "max_tokens": 300,
                },
                timeout=20.0,
            )
            r.raise_for_status()
            return r.json()["choices"][0]["message"]["content"].strip()

        # gemini
        r = httpx.post(
            f"https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent",
            params={"key": GEMINI_API_KEY},
            json={
                "contents": [{"parts": [{"text": f"{pregunta}\n\nContexto:\n{contexto}"}]}],
                "generationConfig": {"temperature": 0.2, "maxOutputTokens": 300},
            },
            timeout=20.0,
        )
        r.raise_for_status()
        partes = r.json()["candidates"][0]["content"]["parts"]
        return partes[0]["text"].strip()
    except Exception:
        return None


def responder(db, pregunta: str, fecha: str, hora: int, escenario: str) -> dict:
    """Responde una pregunta sobre la prediccion vigente."""
    t0 = time.time()
    pregunta = anonimizar(recortar(pregunta))
    filtro = _interpretar(pregunta)
    if filtro["hora"] is not None:
        hora = filtro["hora"]

    filas = _consulta(db, fecha, hora, escenario, filtro)
    respuesta_reglas = _redactar(pregunta, filas, filtro, hora)
    sql = _sql_equivalente(filtro)

    contexto = json.dumps(filas[:20], ensure_ascii=False)
    disponible, proveedor, modelo = _llm_disponible()

    respuesta = respuesta_reglas
    fuente = "reglas"
    if disponible:
        llm = _consultar_llm(pregunta, contexto, proveedor, modelo)
        if llm:
            respuesta = llm
            fuente = "llm"

    return {
        "pregunta": pregunta,
        "respuesta": respuesta,
        "sql": sql,
        "filas": filas,
        "fuente": fuente,
        "proveedor": proveedor if fuente == "llm" else None,
        "modelo": modelo if fuente == "llm" else None,
        "ms": int((time.time() - t0) * 1000),
        "simulado": True,
        "interpretacion": {
            "categoria": filtro["categoria"],
            "estado": filtro["estado"],
            "hora": hora,
            "escenario": escenario,
            "fecha": fecha,
        },
    }
