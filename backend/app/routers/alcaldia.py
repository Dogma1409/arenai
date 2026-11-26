"""ArenAI · router de la Fase 3: KPIs, alertas, atencion y reporte.

Los KPIs y las alertas se derivan de la prediccion real (modelo XGBoost sobre
PostGIS), no de datos sueltos: asi el panel y el mapa nunca se contradicen.
"""
from __future__ import annotations

import csv
import io
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from ..db import get_db
from ..services import alertas as motor_alertas
from ..services import predictor
from .prediccion import ESCENARIOS_VALIDOS, _eventos_json, _sitios_plano

router = APIRouter(prefix="/api", tags=["alcaldia"])


def _validar(fecha: str, hora: int, escenario: str) -> None:
    if hora < 0 or hora > 23:
        raise HTTPException(status_code=422, detail="La hora debe estar entre 0 y 23")
    if escenario not in ESCENARIOS_VALIDOS:
        raise HTTPException(
            status_code=422,
            detail=f"Escenario invalido: '{escenario}'. Usa uno de {sorted(ESCENARIOS_VALIDOS)}",
        )
    try:
        date.fromisoformat(fecha)
    except ValueError:
        raise HTTPException(status_code=422, detail="Fecha invalida: usa el formato AAAA-MM-DD")


def _prediccion(db: Session, fecha: str, hora: int, escenario: str) -> list[dict]:
    sitios = _sitios_plano(db)
    eventos = _eventos_json(db)
    return predictor.predecir_sitios(sitios, fecha, hora, escenario, eventos)


@router.get("/kpis")
def kpis(
    fecha: str = Query(default="2026-11-26", description="AAAA-MM-DD"),
    hora: int = Query(default=18, ge=0, le=23),
    escenario: str = Query(default="base"),
    db: Session = Depends(get_db),
):
    """KPIs del panel de la Alcaldia, derivados de la prediccion vigente."""
    _validar(fecha, hora, escenario)
    filas = _prediccion(db, fecha, hora, escenario)
    sitios = _sitios_plano(db)
    por_id = {s["id"]: s for s in sitios}

    visitantes = sum(f["visitantes"] for f in filas)
    rojos = sum(1 for f in filas if f["estado"] == "rojo")
    amarillos = sum(1 for f in filas if f["estado"] == "amarillo")
    # ocupacion_pct viene en porcentaje (118.0 = 118 %). Aqui va en razon (1.18).
    prom = (sum(f["ocupacion_pct"] for f in filas) / len(filas) / 100) if filas else 0.0

    # ocupacion por categoria (para el panel y el reporte)
    por_cat: dict[str, dict] = {}
    for f in filas:
        s = por_id.get(f["sitio_id"])
        if not s:
            continue
        c = por_cat.setdefault(s["categoria"], {"visitantes": 0, "_sum": 0.0, "_n": 0})
        c["visitantes"] += f["visitantes"]
        c["_sum"] += f["ocupacion_pct"]
        c["_n"] += 1
    categorias = [
        {
            "categoria": k,
            "visitantes": v["visitantes"],
            "ocupacion_pct": round(v["_sum"] / v["_n"], 1) if v["_n"] else 0.0,
        }
        for k, v in sorted(por_cat.items())
    ]

    # serie total de las 24 horas
    eventos = _eventos_json(db)
    serie_total = []
    for h in range(24):
        hf = predictor.predecir_sitios(sitios, fecha, h, escenario, eventos)
        serie_total.append({
            "hora": h,
            "visitantes": sum(x["visitantes"] for x in hf),
        })

    lista_alertas = motor_alertas.construir_alertas(filas, sitios, fecha, hora, escenario)
    lista_alertas = motor_alertas.aplicar_estado(db, lista_alertas)

    return {
        "fecha": fecha,
        "hora": hora,
        "escenario": escenario,
        "visitantes_estimados": visitantes,
        "sitios_rojo": rojos,
        "sitios_amarillo": amarillos,
        "ocupacion_promedio_pct": round(prom, 3),
        "alertas_activas": len([a for a in lista_alertas if a["estado"] == "nueva"]),
        "por_categoria": categorias,
        "serie_total": serie_total,
        "simulado": True,
        "modelo": predictor.VERSION if predictor.hay_modelo() else "analitico-v1",
    }


@router.get("/alertas")
def listar_alertas(
    fecha: str = Query(default="2026-11-26", description="AAAA-MM-DD"),
    hora: int = Query(default=18, ge=0, le=23),
    escenario: str = Query(default="base"),
    estado: str | None = Query(default=None, description="nueva | atendida"),
    db: Session = Depends(get_db),
):
    """Alertas activas: sitios en rojo o amarillo, con su accion recomendada."""
    _validar(fecha, hora, escenario)
    filas = _prediccion(db, fecha, hora, escenario)
    sitios = _sitios_plano(db)

    lista = motor_alertas.construir_alertas(filas, sitios, fecha, hora, escenario)
    lista = motor_alertas.aplicar_estado(db, lista)

    if estado:
        lista = [a for a in lista if a["estado"] == estado]

    return {
        "fecha": fecha,
        "hora": hora,
        "escenario": escenario,
        "alertas": lista,
        "resumen_ejecutivo": _resumen_ejecutivo(lista),
        "simulado": True,
    }


def _resumen_ejecutivo(lista: list[dict]) -> str | None:
    """Resumen en una frase para la lectura del operador."""
    if not lista:
        return "Todos los sitios con capacidad disponible."
    rojas = [a for a in lista if a["nivel"] == "rojo"]
    if rojas:
        nombres = ", ".join(a["sitio_nombre"] for a in rojas[:3])
        return f"{len(rojas)} sitio(s) en rojo: {nombres}. Requiere intervencion inmediata."
    amarillas = [a for a in lista if a["nivel"] == "amarillo"]
    if amarillas:
        nombres = ", ".join(a["sitio_nombre"] for a in amarillas[:3])
        return f"Ningun sitio en rojo. {len(amarillas)} en amarillo a vigilar: {nombres}."
    return "Todos los sitios con capacidad disponible."


@router.patch("/alertas/{alerta_id}")
def atender_alerta(
    alerta_id: str,
    fecha: str = Query(default="2026-11-26", description="AAAA-MM-DD"),
    hora: int = Query(default=18, ge=0, le=23),
    escenario: str = Query(default="base"),
    estado: str = Query(default="atendida", description="nueva | atendida"),
    atendida_por: str = Query(default="operador-demo"),
    db: Session = Depends(get_db),
):
    """Marca una alerta como atendida y la persiste."""
    if estado not in ("nueva", "atendida"):
        raise HTTPException(status_code=422, detail="Estado invalido: usa 'nueva' o 'atendida'")

    # si la alerta no esta persistida todavia, se busca en las generadas para
    # poder crearla con sus datos (si no, se perderia el "marcar atendida")
    actual: dict | None = None
    try:
        filas = _prediccion(db, fecha, hora, escenario)
        sitios = _sitios_plano(db)
        generadas = motor_alertas.construir_alertas(filas, sitios, fecha, hora, escenario)
        actual = next((a for a in generadas if a["id"] == alerta_id), None)
    except Exception:
        actual = None

    resultado = motor_alertas.marcar_atendida(db, alerta_id, atendida_por, actual)
    if not resultado.get("persistida"):
        # la alerta no existe en ninguna parte: se acepta el cambio en memoria
        resultado["estado"] = estado
    return resultado


@router.get("/reporte.csv")
def reporte_csv(
    fecha: str = Query(default="2026-11-26", description="AAAA-MM-DD"),
    hora: int = Query(default=18, ge=0, le=23),
    escenario: str = Query(default="base"),
    db: Session = Depends(get_db),
):
    """Reporte CSV con los KPIs y las alertas del momento (para 'Exportar reporte')."""
    _validar(fecha, hora, escenario)
    filas = _prediccion(db, fecha, hora, escenario)
    sitios = _sitios_plano(db)

    visitantes = sum(f["visitantes"] for f in filas)
    rojos = sum(1 for f in filas if f["estado"] == "rojo")
    amarillos = sum(1 for f in filas if f["estado"] == "amarillo")
    prom = (sum(f["ocupacion_pct"] for f in filas) / len(filas)) if filas else 0.0

    lista = motor_alertas.construir_alertas(filas, sitios, fecha, hora, escenario)
    lista = motor_alertas.aplicar_estado(db, lista)

    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";")
    w.writerow(["ArenAI · reporte de ocupacion turistica"])
    w.writerow(["fecha", fecha])
    w.writerow(["hora", f"{hora:02d}:00"])
    w.writerow(["escenario", escenario])
    w.writerow(["modelo", predictor.VERSION if predictor.hay_modelo() else "analitico-v1"])
    w.writerow(["simulado", "si"])
    w.writerow([])
    w.writerow(["INDICADOR", "VALOR"])
    w.writerow(["visitantes estimados", visitantes])
    w.writerow(["sitios en rojo", rojos])
    w.writerow(["sitios en amarillo", amarillos])
    w.writerow(["ocupacion promedio %", round(prom, 1)])
    w.writerow(["alertas", len(lista)])
    w.writerow([])
    w.writerow(["ALERTA", "SITIO", "NIVEL", "OCUPACION %", "HORA", "ESTADO", "ACCION", "ENTIDAD"])
    for a in lista:
        w.writerow([
            a["id"], a["sitio_nombre"], a["nivel"], round(a["ocupacion_pct"], 1),
            f"{a['hora']:02d}:00", a["estado"], a["accion"], a["entidad_nombre"],
        ])

    datos = buf.getvalue()
    nombre = f"arenai-reporte-{fecha}-{hora:02d}h-{escenario}.csv"
    return StreamingResponse(
        io.BytesIO(datos.encode("utf-8-sig")),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{nombre}"'},
    )
