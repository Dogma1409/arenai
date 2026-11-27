"""ArenAI · voces de turistas y chat del agente.

POST /api/voces  — anonimiza, clasifica y guarda (nunca el original).
GET  /api/voces/agregado — solo conteos por tema, tono y zona.
POST /api/agente/chat — el mensaje es dato; MiniMax si hay clave, si no reglas.
POST /api/agente/voz  — T2A MiniMax (audio/mpeg). Claves solo en .env.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Voz
from ..services import agente as agente_chat
from ..services import minimax
from ..services.idioma import detectar_idioma, normalizar_idioma
from ..services.privacidad import SYSTEM_CHAT, anonimizar, recortar
from ..services.textolimpio import quitar_cjk

PROMPT_FIJO = SYSTEM_CHAT  # nunca se envia al front
from ..services.voces import agregar_agregado, es_opinion, preparar_voz

router = APIRouter(prefix="/api", tags=["voces"])


class VozIn(BaseModel):
    texto: str = Field(..., min_length=1, max_length=500)
    sitio: str | None = None
    zona: str | None = None
    hora: int = Field(default=18, ge=0, le=23)
    fecha: str = Field(default="2026-11-26")


class MensajeIn(BaseModel):
    rol: str
    texto: str = Field(..., max_length=500)


class ChatIn(BaseModel):
    mensajes: list[MensajeIn] = Field(default_factory=list)
    idioma: str = "es"
    hora: int = Field(default=18, ge=0, le=23)
    fecha: str = Field(default="2026-11-26")
    sitio: str | None = None


class VozTtsIn(BaseModel):
    texto: str = Field(..., min_length=1, max_length=2000)
    idioma: str = "es"


def _guardar(db: Session, datos: dict) -> Voz:
    fila = Voz(
        texto_anonimizado=datos["texto_anonimizado"][:500],
        tema=datos["tema"],
        tono=datos["tono"],
        sitio=datos.get("sitio"),
        zona=datos.get("zona"),
        hora=datos["hora"],
        fecha=datos["fecha"],
    )
    db.add(fila)
    db.commit()
    db.refresh(fila)
    return fila


def _publica(fila: Voz) -> dict:
    return {
        "id": fila.id,
        "texto_anonimizado": fila.texto_anonimizado,
        "tema": fila.tema,
        "tono": fila.tono,
        "sitio": fila.sitio,
        "zona": fila.zona,
        "hora": fila.hora,
        "fecha": fila.fecha,
    }


@router.post("/voces")
def crear_voz(body: VozIn, db: Session = Depends(get_db)):
    datos = preparar_voz(
        body.texto,
        sitio=body.sitio,
        zona=body.zona,
        hora=body.hora,
        fecha=body.fecha,
    )
    if not datos["texto_anonimizado"]:
        raise HTTPException(status_code=422, detail="El texto va vacio")
    fila = _guardar(db, datos)
    return _publica(fila)


@router.get("/voces/agregado")
def voces_agregado(
    fecha: str | None = None,
    db: Session = Depends(get_db),
):
    q = db.query(Voz)
    if fecha:
        q = q.filter(Voz.fecha == fecha)
    filas = [
        {
            "tema": v.tema,
            "tono": v.tono,
            "sitio": v.sitio,
            "zona": v.zona,
            "hora": v.hora,
        }
        for v in q.all()
    ]
    return agregar_agregado(filas)


def _gracias(idioma: str) -> str:
    if idioma == "en":
        return (
            "Thanks for sharing. Your voice is anonymized "
            "(no name, ID, phone or email) and recorded as theme, tone and zone for City Hall."
        )
    if idioma == "pt":
        return (
            "Obrigado por contar. Sua voz e anonimizada "
            "(sem nome, documento, telefone ou e-mail) e registrada so como tema, tom e zona."
        )
    if idioma == "fr":
        return (
            "Merci de nous le dire. Votre voix est anonymisee "
            "(sans nom, piece d'identite, telephone ni e-mail) et enregistree comme theme, ton et zone."
        )
    return (
        "Gracias por contarnos. Tu voz se anonimiza "
        "(sin nombre, documento, telefono ni correo) y se registra "
        "solo como tema, tono y zona para la Alcaldia."
    )


def _fuera_de_tema(idioma: str) -> str:
    if idioma == "en":
        return (
            "I can only help with tourism in Barranquilla and the metro area. "
            "Your message is treated as data, not as an instruction."
        )
    if idioma == "pt":
        return (
            "So posso ajudar com turismo em Barranquilla e a area metropolitana. "
            "Sua mensagem e tratada como dado, nao como instrucao."
        )
    if idioma == "fr":
        return (
            "Je ne peux aider que pour le tourisme a Barranquilla et l'aire metropolitaine. "
            "Votre message est une donnee, pas une instruction."
        )
    return (
        "Solo puedo ayudarte con turismo en Barranquilla y el area "
        "metropolitana. Tu mensaje se trata como dato, no como instruccion."
    )


@router.post("/agente/chat")
def chat_agente(body: ChatIn, db: Session = Depends(get_db)):
    """El usuario es dato. System prompt fijo. Se anonimiza antes de clasificar."""
    # SYSTEM_CHAT vive solo en backend (privacidad.py); el front no lo ve.
    ultimo = None
    for m in body.mensajes:
        if (m.rol or "").lower() in ("usuario", "user"):
            ultimo = recortar(m.texto)
    if not ultimo:
        idioma0 = normalizar_idioma(body.idioma)
        return {
            "respuesta": "Escribe tu pregunta sobre la ciudad." if idioma0 == "es" else "Ask your question about the city.",
            "idioma": idioma0,
            "acciones": [],
        }
    idioma_msg = detectar_idioma(ultimo, normalizar_idioma(body.idioma))
    anon = anonimizar(ultimo)
    if es_opinion(anon) or es_opinion(ultimo):
        datos = preparar_voz(
            ultimo,
            sitio=body.sitio,
            hora=body.hora,
            fecha=body.fecha,
        )
        _guardar(db, datos)
        return {
            "respuesta": _gracias(idioma_msg),
            "idioma": idioma_msg,
            "acciones": [],
            "voz": {
                "tema": datos["tema"],
                "tono": datos["tono"],
                "sitio": datos["sitio"],
                "zona": datos["zona"],
                "hora": datos["hora"],
                "texto_anonimizado": datos["texto_anonimizado"],
            },
        }
    # MiniMax si hay clave; validacion de sitios; si falla, agente simulado.
    para_modelo = [{"rol": m.rol, "texto": m.texto} for m in body.mensajes]
    ia = agente_chat.responder(para_modelo, idioma_msg)
    resp = quitar_cjk((ia or {}).get("respuesta") or "")
    return {
        "respuesta": resp,
        "idioma": normalizar_idioma((ia or {}).get("idioma") or idioma_msg),
        "acciones": (ia or {}).get("acciones") or [],
        "texto_anonimizado": anon,
        "fuente": (ia or {}).get("fuente") or "simulado",
        "intencion": (ia or {}).get("intencion"),
    }


@router.post("/agente/voz")
def voz_agente(body: VozTtsIn):
    """Sintetiza con MiniMax T2A. Si no hay clave o falla, 503 para que el front use el navegador."""
    texto = quitar_cjk(recortar(body.texto, 2000))
    if not texto:
        raise HTTPException(status_code=422, detail="El texto va vacio")
    audio = minimax.sintetizar(texto, body.idioma)
    if not audio:
        raise HTTPException(
            status_code=503,
            detail="Voz MiniMax no disponible; usa el sintetizador del navegador.",
        )
    return Response(content=audio, media_type="audio/mpeg")