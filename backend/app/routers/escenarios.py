"""ArenAI · router de simulacion de escenarios ("que pasa si...?")."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Evento, EventoSitio, Sitio
from ..schemas import PrediccionOut
from ..services import predictor
from .prediccion import _eventos_json, _sitios_plano

router = APIRouter(prefix="/api", tags=["escenarios"])


@router.post("/escenarios/simular", response_model=PrediccionOut)
def simular(cuerpo: dict, db: Session = Depends(get_db)):
    """Simula un evento hipotetico en una fecha y hora.

    Respuesta con la misma forma que /api/prediccion mas `mensaje_desvio`.
    """
    fecha = str(cuerpo.get("fecha") or "2026-11-26")
    hora = int(cuerpo.get("hora", 18))
    if hora < 0 or hora > 23:
        raise HTTPException(status_code=422, detail="La hora debe estar entre 0 y 23")

    evento = cuerpo.get("evento") or {}
    sitios = _sitios_plano(db)
    eventos = _eventos_json(db)

    # el evento simulado se inyecta como virtual para el predictor
    if evento:
        impactos = [
            {
                "sitio_id": s.get("sitio_id"),
                "impacto": float(s.get("impacto", 0.0)),
                "boost": float(s.get("boost", 0.9)),
                "evento_id": "simulado",
            }
            for s in evento.get("sitios", [])
            if s.get("sitio_id")
        ]
        if impactos:
            eventos = eventos + [{
                "id": "simulado",
                "nombre": evento.get("nombre", "Evento simulado"),
                "tipo": "simulado",
                "fecha": fecha,
                "hora_inicio": hora,
                "hora_fin": min(23, hora + 6),
                "asistentes_estimados": int(evento.get("asistentes", 0)),
                "sitio_id": impactos[0]["sitio_id"],
                "radio_influencia_m": 1500,
                "aproximado": True,
                "sitios_impactados": impactos,
            }]

    filas = predictor.predecir_sitios(sitios, fecha, hora, "base", eventos)
    alts: dict[str, list[str]] = {}
    for f in filas:
        if f["estado"] == "rojo":
            alts[f["sitio_id"]] = predictor.alternativas(f["sitio_id"], hora, filas, sitios, n=3)

    nombres = {s["id"]: s["nombre"] for s in sitios}
    mensaje = None
    if alts:
        primero = next(iter(alts.values()))
        mensaje = "Desvia hacia " + ", ".join(nombres.get(a, a) for a in primero)

    return {
        "fecha": fecha,
        "hora": hora,
        "escenario": "simulado",
        "simulado": True,
        "modelo": predictor.VERSION if predictor.hay_modelo() else "analitico-v1",
        "sitios": filas,
        "alternativas": alts,
        "mensaje_desvio": mensaje,
    }
