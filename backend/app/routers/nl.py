"""ArenAI · router de preguntas en lenguaje natural (Fase 3)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..services import nl2sql
from .prediccion import ESCENARIOS_VALIDOS

router = APIRouter(prefix="/api", tags=["nl"])


class NLRequest(BaseModel):
    """Peticion de pregunta en lenguaje natural."""

    pregunta: str = Field(..., min_length=1, max_length=500)
    texto: str | None = Field(default=None, description="Alias de 'pregunta'")
    fecha: str = Field(default="2026-11-26")
    hora: int = Field(default=18, ge=0, le=23)
    escenario: str = Field(default="base")


@router.post("/nl")
def preguntar(
    body: NLRequest,
    db: Session = Depends(get_db),
):
    """Responde una pregunta sobre la prediccion vigente.

    Acepta `pregunta` o `texto` (el front usa las dos formas).
    """
    pregunta = (body.pregunta or body.texto or "").strip()
    if not pregunta:
        raise HTTPException(status_code=422, detail="La pregunta va vacia")

    if body.escenario not in ESCENARIOS_VALIDOS:
        raise HTTPException(
            status_code=422,
            detail=f"Escenario invalido: '{body.escenario}'. Usa uno de {sorted(ESCENARIOS_VALIDOS)}",
        )

    try:
        from datetime import date

        date.fromisoformat(body.fecha)
    except ValueError:
        raise HTTPException(status_code=422, detail="Fecha invalida: usa el formato AAAA-MM-DD")

    return nl2sql.responder(db, pregunta, body.fecha, body.hora, body.escenario)
