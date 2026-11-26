"""ArenAI · router de prediccion (y serie)."""
import time
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Evento, EventoSitio, Sitio
from ..schemas import PrediccionOut, SerieOut, SeriePuntoOut
from ..services import predictor

router = APIRouter(prefix="/api", tags=["prediccion"])

ESCENARIOS_VALIDOS = {"base", "normal", "boca", "partido", "mundial"}


def _eventos_json(db: Session) -> list[dict]:
    """Eventos con su lista de sitios impactados, en el formato del front.

    Se cachea: contra el pooler remoto cada consulta cuesta ~0.5 s y el
    N+1 de `evento_sitios` se multiplicaba por el numero de eventos.
    """
    ahora = time.time()
    cache = getattr(_eventos_json, "_cache", None)
    if cache and ahora - cache[0] < 60:
        return cache[1]

    evs = db.execute(select(Evento).order_by(Evento.inicio)).scalars().all()
    salida = []
    # una sola consulta para todos los impactos, en vez de una por evento
    impactos_por_evento: dict[str, list] = {}
    for i in db.execute(select(EventoSitio)).scalars().all():
        impactos_por_evento.setdefault(i.evento_id, []).append(i)
    for ev in evs:
        impactos = impactos_por_evento.get(ev.id, [])
        inicio = ev.inicio
        fin = ev.fin
        # un evento que cruza medianoche: hora_fin es la hora de cierre
        h_ini = inicio.hour
        h_fin = fin.hour if fin.date() > inicio.date() else 24
        salida.append({
            "id": ev.id,
            "nombre": ev.nombre,
            "tipo": ev.tipo,
            "fecha": inicio.date().isoformat(),
            "hora_inicio": h_ini,
            "hora_fin": h_fin,
            "asistentes_estimados": ev.asistentes_estimados,
            "sitio_id": ev.sitio_id,
            "radio_influencia_m": ev.radio_influencia_m,
            "aproximado": bool(ev.aproximado),
            "sitios_impactados": [
                {"sitio_id": i.sitio_id, "impacto": i.impacto, "boost": i.boost} for i in impactos
            ],
        })
    _eventos_json._cache = (ahora, salida)  # type: ignore[attr-defined]
    return salida


def _sitios_plano(db: Session) -> list[dict]:
    """Sitios en dicts planos. Cacheado: los sitios casi no cambian.

    Los ids son los canonicos del catalogo final del equipo (p.ej.
    `gran-malecon-del-rio`, no `gran-malecon`).
    """
    ahora = time.time()
    cache = getattr(_sitios_plano, "_cache", None)
    if cache and ahora - cache[0] < 60:
        return cache[1]
    filas = db.execute(select(Sitio)).scalars().all()

    salida = [
        {
            "id": s.id,
            "nombre": s.nombre,
            "categoria": s.categoria_id,
            "lat": s.lat,
            "lng": s.lng,
            "capacidad": s.capacidad,
        }
        for s in filas
    ]

    _sitios_plano._cache = (ahora, salida)  # type: ignore[attr-defined]
    return salida


@router.get("/prediccion", response_model=PrediccionOut)
def prediccion(
    fecha: str = Query(default="2026-11-26", description="AAAA-MM-DD"),
    hora: int = Query(default=18, ge=0, le=23),
    escenario: str = Query(default="base"),
    db: Session = Depends(get_db),
):
    if hora < 0 or hora > 23:
        raise HTTPException(status_code=422, detail="La hora debe estar entre 0 y 23")
    if escenario not in ESCENARIOS_VALIDOS:
        raise HTTPException(
            status_code=422,
            detail=f"Escenario invalido: '{escenario}'. Usa uno de {sorted(ESCENARIOS_VALIDOS)}",
        )
    try:
        from datetime import date as _date
        _date.fromisoformat(fecha)
    except ValueError:
        raise HTTPException(status_code=422, detail="Fecha invalida: usa el formato AAAA-MM-DD")

    clave = (fecha, hora, escenario)
    en_cache = predictor.cache_get(clave)
    if en_cache:
        return PrediccionOut(**en_cache)

    sitios = _sitios_plano(db)
    eventos = _eventos_json(db)
    filas = predictor.predecir_sitios(sitios, fecha, hora, escenario, eventos)

    # alternativas: sitios en verde para los que estan rojos
    alts: dict[str, list[str]] = {}
    for f in filas:
        if f["estado"] == "rojo":
            alts[f["sitio_id"]] = predictor.alternativas(f["sitio_id"], hora, filas, sitios, n=3)

    salida = {
        "fecha": fecha,
        "hora": hora,
        "escenario": escenario,
        "simulado": True,
        "modelo": predictor.VERSION if predictor.hay_modelo() else "analitico-v1",
        "sitios": filas,
        "alternativas": alts,
    }
    predictor.cache_put(clave, salida)
    return PrediccionOut(**salida)


@router.get("/prediccion/serie", response_model=SerieOut)
def serie(
    sitio_id: str = Query(..., description="id del sitio"),
    fecha: str = Query(default="2026-11-26"),
    escenario: str = Query(default="base"),
    db: Session = Depends(get_db),
):
    if escenario not in ESCENARIOS_VALIDOS:
        raise HTTPException(status_code=422, detail=f"Escenario invalido: '{escenario}'")
    sitios = _sitios_plano(db)
    if not any(s["id"] == sitio_id for s in sitios):
        raise HTTPException(status_code=404, detail="Sitio no encontrado")
    eventos = _eventos_json(db)

    puntos = []
    for h in range(24):
        filas = predictor.predecir_sitios(sitios, fecha, h, escenario, eventos)
        f = next((x for x in filas if x["sitio_id"] == sitio_id), None)
        if f:
            puntos.append(SeriePuntoOut(
                hora=h,
                visitantes=f["visitantes"],
                ocupacion_pct=f["ocupacion_pct"],
                estado=f["estado"],
            ))
    return SerieOut(sitio_id=sitio_id, fecha=fecha, escenario=escenario, puntos=puntos)
