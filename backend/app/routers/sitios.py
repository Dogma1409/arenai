"""ArenAI · router de sitios."""
import time
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Accesibilidad, Categoria, Sitio
from ..schemas import SitioOut, SitiosOut

router = APIRouter(prefix="/api", tags=["sitios"])


def _a_out(sitio: Sitio, acc: Accesibilidad | None) -> SitioOut:
    return SitioOut(
        id=sitio.id,
        nombre=sitio.nombre,
        categoria=sitio.categoria_id,
        lat=sitio.lat,
        lng=sitio.lng,
        direccion=sitio.direccion,
        horario=sitio.horario,
        tarifa=sitio.tarifa,
        tarifa_cop=sitio.tarifa_cop or 0,
        capacidad=sitio.capacidad,
        accesible=bool(acc.accesible) if acc else False,
        accesible_detalle=acc.detalle if acc else None,
        foto=sitio.foto,
        negocios_cercanos=sitio.negocios_cercanos,
        fuente=sitio.fuente,
        verificar=bool(sitio.verificar),
    )


@router.get("/sitios", response_model=SitiosOut)
def listar_sitios(
    db: Session = Depends(get_db),
    categorias: str | None = Query(default=None, description="playa,cultural"),
    accesible: bool | None = Query(default=None),
):
    cats = [c.strip() for c in categorias.split(",") if c.strip()] if categorias else []
    datos = _sitios_cacheados(db)
    sitios = list(datos["sitios"])
    if cats:
        sitios = [s for s in sitios if s.categoria in cats]
    if accesible is not None:
        accs = datos["accesibilidad"]
        sitios = [
            s for s in sitios
            if bool(getattr(accs.get(s.id), "accesible", False)) is bool(accesible)
        ]
    return SitiosOut(sitios=sitios)


# El catalogo de sitios y accesibilidad cambia muy poco: se cachea para no
# pagar dos viajes al pooler remoto en cada carga del front.
_SITIOS_CACHE: tuple[float, dict] | None = None


def _sitios_cacheados(db: Session) -> dict:
    """Sitios y accesibilidad, cacheados 60 s.

    Los ids son los canonicos del catalogo final del equipo.
    """
    global _SITIOS_CACHE
    ahora = time.time()
    if _SITIOS_CACHE and ahora - _SITIOS_CACHE[0] < 60:
        return _SITIOS_CACHE[1]

    filas = db.execute(select(Sitio).order_by(Sitio.nombre)).unique().scalars().all()
    accs = {a.sitio_id: a for a in db.execute(select(Accesibilidad)).scalars().all()}
    datos = {
        "sitios": [_a_out(s, accs.get(s.id)) for s in filas],
        "accesibilidad": accs,
    }
    _SITIOS_CACHE = (ahora, datos)
    return datos


@router.get("/sitios/{sitio_id}", response_model=SitioOut)
def obtener_sitio(sitio_id: str, db: Session = Depends(get_db)):
    sitio = db.get(Sitio, sitio_id)
    if not sitio:
        raise HTTPException(status_code=404, detail="Sitio no encontrado")
    acc = db.get(Accesibilidad, sitio_id)
    return _a_out(sitio, acc)


@router.get("/categorias")
def listar_categorias(db: Session = Depends(get_db)):
    cats = db.execute(select(Categoria).order_by(Categoria.nombre)).scalars().all()
    return {
        "categorias": [
            {
                "id": c.id,
                "nombre": c.nombre,
                "nombre_en": c.nombre_en,
                "color_hex": c.color_hex,
                "icono": c.icono,
            }
            for c in cats
        ]
    }
