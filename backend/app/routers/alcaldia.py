"""ArenAI · router de KPIs y alertas para el panel de la Alcaldía.

Los KPIs y las alertas se derivan de la prediccion real (modelo XGBoost sobre
la base), no de datos sueltos: asi el panel y el mapa nunca se contradicen.
"""
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Sitio
from ..services import predictor
from .prediccion import ESCENARIOS_VALIDOS, _eventos_json, _sitios_plano

router = APIRouter(prefix="/api", tags=["alcaldia"])

# Recomendaciones por estado de ocupacion.
ACCIONES = {
    "rojo": [
        "Activar control de acceso y desviar el flujo hacia sitios con capacidad disponible.",
        "Coordinar con Transmetro el refuerzo de rutas y la apertura de parqueteros de reserva.",
        "Emitir alerta a la autoridad del sector y desplegar personal de seguridad.",
    ],
    "amarillo": [
        "Monitorear la ocupacion y activar la senalizacion preventiva en el acceso.",
        "Preparar el desvio a sitios alternos antes de que se alcance el umbral rojo.",
        "Coordinar con el sector comercial para distribuir la oferta y la informacion.",
    ],
}


def _alerta_para(fila: dict, sitio: dict, idx: int, hora: int) -> dict:
    """Construye una alerta con su accion recomendada.

    El contrato sigue al que espera el front (alcaldia.js): `nivel`, `hora`,
    `mensaje` y `entidad`.
    """
    estado = fila["estado"]
    acciones = ACCIONES.get(estado, [])
    accion = acciones[idx % len(acciones)] if acciones else "Monitorear la ocupacion del sitio."
    pct = round(fila["ocupacion_pct"], 1)
    if estado == "rojo":
        mensaje = f"Ocupacion al {pct} %: el sitio supero su capacidad estimada."
    else:
        mensaje = f"Ocupacion al {pct} %: cerca del limite de capacidad."
    return {
        "id": f"al-{fila['sitio_id']}-{idx}-{hora}",
        "sitio_id": fila["sitio_id"],
        "sitio_nombre": sitio.get("nombre", fila["sitio_id"]),
        "nivel": estado,
        "estado": estado,
        "hora": hora,
        "ocupacion_pct": fila["ocupacion_pct"],
        "visitantes": fila["visitantes"],
        "capacidad": sitio.get("capacidad"),
        "prioridad": "alta" if estado == "rojo" else "media",
        "mensaje": mensaje,
        "accion": accion,
        "entidad": "Alcaldia de Barranquilla · Mobility",
        "simulado": True,
    }


@router.get("/kpis")
def kpis(
    fecha: str = Query(default="2026-11-26", description="AAAA-MM-DD"),
    hora: int = Query(default=18, ge=0, le=23),
    escenario: str = Query(default="base"),
    db: Session = Depends(get_db),
):
    """KPIs del panel de la Alcaldía, derivados de la prediccion vigente."""
    if escenario not in ESCENARIOS_VALIDOS:
        raise HTTPException(status_code=422, detail=f"Escenario invalido: '{escenario}'")

    sitios = _sitios_plano(db)
    eventos = _eventos_json(db)
    filas = predictor.predecir_sitios(sitios, fecha, hora, escenario, eventos)

    visitantes = sum(f["visitantes"] for f in filas)
    rojos = sum(1 for f in filas if f["estado"] == "rojo")
    amarillos = sum(1 for f in filas if f["estado"] == "amarillo")
    # ocupacion_pct viene en porcentaje (118.0 = 118 %). Aqui va en razon (1.18).
    prom = (sum(f["ocupacion_pct"] for f in filas) / len(filas) / 100) if filas else 0.0
    alertas = _generar_alertas(filas, sitios, hora)

    return {
        "fecha": fecha,
        "hora": hora,
        "escenario": escenario,
        "visitantes_estimados": visitantes,
        "sitios_rojo": rojos,
        "sitios_amarillo": amarillos,
        "ocupacion_promedio_pct": round(prom, 3),
        "alertas_activas": len(alertas),
        "simulado": True,
        "modelo": predictor.VERSION if predictor.hay_modelo() else "analitico-v1",
    }


@router.get("/alertas")
def alertas(
    fecha: str = Query(default="2026-11-26", description="AAAA-MM-DD"),
    hora: int = Query(default=18, ge=0, le=23),
    escenario: str = Query(default="base"),
    db: Session = Depends(get_db),
):
    """Alertas activas: sitios en rojo o amarillo, con su accion recomendada."""
    if escenario not in ESCENARIOS_VALIDOS:
        raise HTTPException(status_code=422, detail=f"Escenario invalido: '{escenario}'")

    sitios = _sitios_plano(db)
    eventos = _eventos_json(db)
    filas = predictor.predecir_sitios(sitios, fecha, hora, escenario, eventos)

    return {
        "fecha": fecha,
        "hora": hora,
        "escenario": escenario,
        "alertas": _generar_alertas(filas, sitios, hora),
        "simulado": True,
    }


def _generar_alertas(filas: list[dict], sitios: list[dict], hora: int) -> list[dict]:
    """Alertas por sitio en rojo o amarillo (hasta 2 por sitio, como en el mock)."""
    por_id = {s["id"]: s for s in sitios}
    salida: list[dict] = []
    for fila in filas:
        if fila["estado"] not in ("rojo", "amarillo"):
            continue
        sitio = por_id.get(fila["sitio_id"])
        if not sitio:
            continue
        # el orden de la prediccion ya viene por ocupacion descendente
        salidas = [a for a in salida if a["sitio_id"] == fila["sitio_id"]]
        if len(salidas) >= 2:
            continue
        salida.append(_alerta_para(fila, sitio, len(salidas), hora))
    return salida


@router.get("/alertas/{alerta_id}")
def detalle_alerta(alerta_id: str, db: Session = Depends(get_db)):
    """Detalle de una alerta. Los datos se derivan de la prediccion vigente."""
    nombres = {s.id: s.nombre for s in db.execute(select(Sitio)).scalars().all()}
    sitio_id = alerta_id.replace("al-", "").rsplit("-", 1)[0]
    return {
        "id": alerta_id,
        "sitio_id": sitio_id,
        "sitio_nombre": nombres.get(sitio_id, sitio_id),
        "simulado": True,
    }
