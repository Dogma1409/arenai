"""ArenAI · router de eventos y cierres de vias (anexo de David)."""
from __future__ import annotations

import json
import time
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import CierreVia, Evento, EventoSitio, Sitio
from ..schemas import EventoImpactoOut, EventoOut, EventosOut
from ..services import predictor

router = APIRouter(prefix="/api", tags=["eventos"])


def _impacto_previsto(impacto: float) -> str:
    """Estado previsto del sitio segun el impacto del evento."""
    if impacto >= 0.85:
        return "rojo"
    if impacto >= 0.5:
        return "amarillo"
    return "verde"


def _evento_out(
    ev: Evento,
    impactos: list[EventoSitio] | None = None,
    sitio: Sitio | None = None,
    con_impacto: bool = True,
) -> EventoOut:
    """Arma la respuesta de un evento.

    `impactos` y `sitio` se reciben ya cargados: consultar la base por cada
    evento multiplicaba los viajes al pooler remoto (~2 s cada uno).
    """
    if impactos is None:
        impactos = []
    lat = lng = None
    nombre = None
    if sitio:
        lat, lng = sitio.lat, sitio.lng
        nombre = sitio.nombre
    # fecha y horas: el front filtra por 'fecha' y 'hora_inicio'/'hora_fin'
    fecha = ev.inicio.date().isoformat()
    h_ini = ev.inicio.hour
    if ev.fin.date() > ev.inicio.date():
        # termina otro dia: la ventana sigue hasta el cierre
        h_fin = ev.fin.hour if ev.fin.hour else 24
    else:
        h_fin = ev.fin.hour
        if h_fin <= h_ini:
            h_fin = 24
    return EventoOut(
        id=ev.id,
        nombre=ev.nombre,
        tipo=ev.tipo,
        inicio=ev.inicio.isoformat(),
        fin=ev.fin.isoformat(),
        fecha=fecha,
        hora_inicio=h_ini,
        hora_fin=h_fin,
        asistentes_estimados=ev.asistentes_estimados,
        sitio_id=ev.sitio_id,
        sitio_nombre=nombre,
        lat=lat,
        lng=lng,
        radio_influencia_m=ev.radio_influencia_m,
        impacto=_impacto_previsto(max([i.impacto for i in impactos], default=0)) if con_impacto else None,
        aproximado=bool(ev.aproximado),
        sitios_impactados=[
            EventoImpactoOut(sitio_id=i.sitio_id, impacto=i.impacto) for i in impactos
        ],
    )


def _coords_linea(geom) -> list[list[float]]:
    """Coordenadas de una linea, segun como se guardo la geometria.

    En PostGIS la columna es `geography` y SQLAlchemy devuelve WKB (hex);
    en SQLite (plan B) es texto GeoJSON.
    """
    if not geom:
        return []
    # GeoJSON (SQLite)
    if isinstance(geom, str) and geom.strip().startswith("{"):
        try:
            return json.loads(geom).get("coordinates", [])
        except ValueError:
            return []
    # WKB de PostGIS
    try:
        from shapely import wkb  # type: ignore

        g = wkb.loads(bytes.fromhex(geom) if isinstance(geom, str) else geom)
        return [[x, y] for x, y in g.coords]
    except Exception:
        pass
    try:
        from geoalchemy2.shape import to_shape  # type: ignore

        g = to_shape(geom)
        return [[x, y] for x, y in g.coords]
    except Exception:
        return []


def _naive(dt: datetime) -> datetime:
    """Quita el timezone: Postgres devuelve datetimes con tz y los limites
    calculados en Python son naive. Compararlos lanza TypeError."""
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


@router.get("/eventos", response_model=EventosOut)
def listar_eventos(
    desde: str | None = Query(default=None, description="AAAA-MM-DD"),
    hasta: str | None = Query(default=None, description="AAAA-MM-DD"),
    db: Session = Depends(get_db),
):
    # El listado completo se cachea: contra el Session Pooler remoto cada
    # query cuesta ~2 s y el front lo pide en cada arranque.
    ahora = time.time()
    cache = getattr(listar_eventos, "_cache", None)
    if cache and ahora - cache[0] < 60:
        todos, impactos_por_evento, sitios_por_id = cache[1]
    else:
        evs = db.execute(select(Evento).order_by(Evento.inicio)).scalars().all()
        ids = [e.id for e in evs]
        impactos_por_evento: dict[str, list[EventoSitio]] = {}
        if ids:
            for i in db.execute(
                select(EventoSitio).where(EventoSitio.evento_id.in_(ids))
            ).scalars().all():
                impactos_por_evento.setdefault(i.evento_id, []).append(i)
        sitio_ids = {e.sitio_id for e in evs if e.sitio_id}
        sitios_por_id: dict[str, Sitio] = {}
        if sitio_ids:
            for s in db.execute(
                select(Sitio).where(Sitio.id.in_(sitio_ids))
            ).scalars().all():
                sitios_por_id[s.id] = s
        todos = evs
        listar_eventos._cache = (ahora, (todos, impactos_por_evento, sitios_por_id))  # type: ignore[attr-defined]

    # el rango se filtra en Python: el front siempre pide la misma ventana
    evs = todos
    if desde:
        try:
            d = date.fromisoformat(desde)
        except ValueError:
            raise HTTPException(status_code=422, detail="Fecha 'desde' invalida: usa AAAA-MM-DD")
        limite = datetime.combine(d, datetime.min.time())
        evs = [e for e in evs if _naive(e.fin) >= limite]
    if hasta:
        try:
            h = date.fromisoformat(hasta)
        except ValueError:
            raise HTTPException(status_code=422, detail="Fecha 'hasta' invalida: usa AAAA-MM-DD")
        limite = datetime.combine(h, datetime.max.time())
        evs = [e for e in evs if _naive(e.inicio) <= limite]

    return EventosOut(eventos=[
        _evento_out(
            e,
            impactos_por_evento.get(e.id, []),
            sitios_por_id.get(e.sitio_id) if e.sitio_id else None,
        )
        for e in evs
    ])


@router.get("/cierres")
def listar_cierres(
    fecha: str = Query(..., description="AAAA-MM-DD"),
    hora: int = Query(default=18, ge=0, le=23),
    db: Session = Depends(get_db),
):
    """Cierres vigentes a esa fecha y hora, como FeatureCollection GeoJSON."""
    try:
        d = date.fromisoformat(fecha)
    except ValueError:
        raise HTTPException(status_code=422, detail="Fecha invalida: usa AAAA-MM-DD")

    momento = datetime.combine(d, datetime.min.time()) + timedelta(hours=hora)
    ahora = time.time()
    cache = getattr(listar_cierres, "_cache", None)
    if cache and ahora - cache[0] < 60:
        cierres = cache[1]
    else:
        cierres = db.execute(select(CierreVia)).scalars().all()
        listar_cierres._cache = (ahora, cierres)  # type: ignore[attr-defined]

    features = []
    for c in cierres:
        if not (_naive(c.inicio) <= momento <= _naive(c.fin)):
            continue
        coords = _coords_linea(c.geom)
        features.append({
            "type": "Feature",
            "id": c.id,
            "geometry": {"type": "LineString", "coordinates": coords},
            "properties": {
                "id": c.id,
                "evento_id": c.evento_id,
                "nombre_via": c.nombre_via,
                "inicio": c.inicio.isoformat(),
                "fin": c.fin.isoformat(),
                "tipo": c.tipo,
                "desvio_sugerido": c.desvio_sugerido,
                "fuente": c.fuente,
                "aproximado": bool(c.aproximado),
            },
        })
    return {"type": "FeatureCollection", "features": features}
