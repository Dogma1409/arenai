"""ArenAI · voces de turistas y chat del agente.

POST /api/voces  — anonimiza, clasifica y guarda (nunca el original).
GET  /api/voces/agregado — solo conteos por tema, tono y zona.
POST /api/agente/chat — el mensaje es dato; se anonimiza antes de Groq.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Voz
from ..services.privacidad import SYSTEM_CHAT, anonimizar, recortar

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


@router.post("/agente/chat")
def chat_agente(body: ChatIn, db: Session = Depends(get_db)):
    """El usuario es dato. System prompt fijo. Se anonimiza antes de clasificar."""
    # SYSTEM_CHAT vive solo en backend (privacidad.py); el front no lo ve.
    ultimo = None
    for m in body.mensajes:
        if (m.rol or "").lower() in ("usuario", "user"):
            ultimo = recortar(m.texto)
    if not ultimo:
        return {
            "respuesta": "Escribe tu pregunta sobre la ciudad.",
            "idioma": body.idioma,
            "acciones": [],
        }
    anon = anonimizar(ultimo)
    if es_opinion(anon) or es_opinion(ultimo):
        datos = preparar_voz(
            ultimo,
            sitio=body.sitio,
            hora=body.hora,
            fecha=body.fecha,
        )
        _guardar(db, datos)
        gracias = (
            "Gracias por contarnos. Tu voz se anonimiza "
            "(sin nombre, documento, telefono ni correo) y se registra "
            "solo como tema, tono y zona para la Alcaldia."
        )
        return {
            "respuesta": gracias,
            "idioma": body.idioma,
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
    # Fuera de opinion: reglas cortas sobre texto YA anonimizado.
    baja = anon.lower()
    if "rojo" in baja or "lleno" in baja:
        resp = "Mira el semaforo del mapa: en rojo conviene desviarse a un sitio en verde cercano."
    elif "comer" in baja or "comida" in baja:
        resp = "Para comer, prioriza plazas y mercados populares que esten operando; el mapa marca ocupacion."
    else:
        resp = (
            "Puedo ayudarte con itinerario, rutas, comida, eventos o accesibilidad. "
            "Tambien puedes contarnos tu experiencia: se anonimiza antes de registrarse."
        )
    return {
        "respuesta": resp,
        "idioma": body.idioma,
        "acciones": [],
        "texto_anonimizado": anon,
        "system_prompt_id": "agente-chat-v1",
    }