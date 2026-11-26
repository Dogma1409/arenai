"""ArenAI · genera el historico SINTETICO de ocupacion.

Un ano (2025-12-01 -> 2026-11-30) por hora para cada uno de los 26 sitios:
365 x 24 x 26 = 227.760 filas.

    cd arenai/backend && .venv/bin/python app/ml/generar_datos.py

Guarda en la tabla `ocupacion` (fuente='sintetico') y tambien en
`app/ml/ocupacion_sintetica.csv` para poder reentrenar sin la base.
"""
from __future__ import annotations

import csv
import json
import math
import random
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(BASE))

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402
from app.models import Ocupacion, Sitio  # noqa: E402

RNG = random.Random(20261126)
np_rng = np.random.default_rng(20261126)

# ---------- curvas base (identicas a las de la Fase 1) ----------
CURVAS = {
    "playa":        [.02,.01,.01,.01,.02,.05,.15,.30,.45,.62,.75,.85,.90,.90,.85,.75,.68,.58,.42,.28,.16,.08,.05,.03],
    "natural":      [.05,.03,.02,.02,.03,.10,.25,.35,.40,.45,.50,.50,.48,.45,.45,.50,.60,.70,.75,.65,.50,.30,.15,.08],
    "cultural":     [0,0,0,0,0,0,0,.05,.20,.40,.55,.60,.50,.45,.55,.60,.50,.30,.10,0,0,0,0,0],
    "gastronomico": [.02,.01,0,0,.05,.15,.30,.35,.30,.30,.45,.70,.85,.70,.40,.30,.35,.50,.70,.80,.65,.40,.15,.05],
    "carnaval":     [.05,.02,0,0,0,.02,.05,.10,.20,.30,.35,.40,.40,.40,.45,.50,.55,.60,.55,.45,.35,.20,.10,.05],
    "deportivo":    [0,0,0,0,0,.02,.05,.08,.10,.10,.10,.10,.10,.10,.12,.15,.20,.25,.30,.30,.20,.10,.05,0],
    "artesanal":    [0,0,0,0,0,0,.05,.15,.35,.50,.55,.50,.40,.40,.45,.40,.25,.10,0,0,0,0,0,0],
    "compras":      [0,0,0,0,0,0,0,.02,.05,.15,.35,.50,.60,.60,.60,.65,.70,.75,.80,.70,.40,.10,0,0],
}

FACTOR_DOW = {0: 0.85, 1: 0.90, 2: 0.92, 3: 0.95, 4: 1.05, 5: 1.25, 6: 1.20}
FACTOR_MES = {1: 1.30, 2: 1.60, 6: 1.15, 7: 1.15, 12: 1.30}

FESTIVOS_2026 = {
    "2026-01-01","2026-01-06","2026-03-02","2026-03-23","2026-04-03","2026-04-09",
    "2026-05-01","2026-05-14","2026-05-17","2026-06-29","2026-07-20","2026-08-07",
    "2026-08-17","2026-10-12","2026-11-01","2026-11-02","2026-11-11","2026-11-21",
    "2026-12-08","2026-12-25",
}

FECHA_INICIO = date(2025, 12, 1)
FECHA_FIN = date(2026, 11, 30)
CATEGORIAS = list(CURVAS.keys())


def factor_sitio(sitio_id: str) -> float:
    h = 2166136261
    for ch in sitio_id:
        h ^= ord(ch)
        h = (h * 16777619) & 0xFFFFFFFF
    return 0.80 + (h / 4294967295) * 0.30


def eventos_sinteticos() -> list[dict]:
    """Eventos adicionales: 2 partidos al mes, carnaval, conciertos mensuales."""
    evs: list[dict] = []
    # 2 partidos Junior al mes en el Metropolitano (de 2026-01 a 2026-11)
    d = date(2026, 1, 10)
    while d < FECHA_FIN:
        if d.weekday() == 6:  # domingo
            evs.append({
                "fecha": d, "sitio_id": "estadio-metropolitano", "asistentes": 40000,
                "impacto": 1.0, "inicio_h": 17, "fin_h": 22,
            })
            d2 = d + timedelta(days=7)
            evs.append({
                "fecha": d2, "sitio_id": "estadio-metropolitano", "asistentes": 36000,
                "impacto": 1.0, "inicio_h": 17, "fin_h": 22,
            })
            d = d2 + timedelta(days=7)
        else:
            d += timedelta(days=1)
    # 4 dias de carnaval en febrero
    for i, dia in enumerate([6, 7, 13, 14]):
        evs.append({
            "fecha": date(2027, 2, dia), "sitio_id": "barrio-abajo", "asistentes": 12000,
            "impacto": 0.9, "inicio_h": 14, "fin_h": 20,
        })
    # conciertos mensuales en el Malecon
    for mes in range(1, 12):
        evs.append({
            "fecha": date(2026, mes, 18), "sitio_id": "gran-malecon", "asistentes": 9000,
            "impacto": 0.7, "inicio_h": 19, "fin_h": 23,
        })
    return evs


def perfil_horario_evento(hora: int, inicio_h: int, fin_h: int) -> float:
    """0 fuera de la ventana; crece hacia el centro del evento."""
    if hora < inicio_h or hora > fin_h:
        return 0.0
    medio = (inicio_h + fin_h) / 2
    return max(0.15, 1.0 - abs(hora - medio) / max(1.0, (fin_h - inicio_h) / 2 + 1))


def main() -> None:
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        filas_sitios = db.execute(__import__("sqlalchemy").select(Sitio)).scalars().all()
        if not filas_sitios:
            print("No hay sitios en la base. Corre primero: .venv/bin/python db/seed.py")
            return

        sitios = [
            {"id": s.id, "categoria": s.categoria_id, "capacidad": s.capacidad,
             "fs": factor_sitio(s.id)}
            for s in filas_sitios
        ]
        eventos = eventos_sinteticos()
        ev_por_fecha: dict[date, list[dict]] = {}
        for e in eventos:
            ev_por_fecha.setdefault(e["fecha"], []).append(e)

        print(f"generando {FECHA_INICIO} -> {FECHA_FIN} · {len(sitios)} sitios · {len(eventos)} eventos sinteticos")

        registros = []
        d = FECHA_INICIO
        dias_lluvia = set()
        # 15 % de los dias con lluvia
        total_dias = (FECHA_FIN - FECHA_INICIO).days + 1
        for _ in range(int(total_dias * 0.15)):
            dias_lluvia.add(FECHA_INICIO + timedelta(days=RNG.randrange(total_dias)))

        while d <= FECHA_FIN:
            dia_str = d.isoformat()
            festivo = dia_str in FESTIVOS_2026
            lluvia = d in dias_lluvia
            evs_hoy = ev_por_fecha.get(d, [])
            for hora in range(24):
                for s in sitios:
                    curva = CURVAS.get(s["categoria"], CURVAS["cultural"])
                    base = curva[hora] * s["fs"] * FACTOR_DOW[d.weekday()] * FACTOR_MES.get(d.month, 1.0)
                    if festivo:
                        base *= 1.2
                    if lluvia and s["categoria"] in ("playa", "natural"):
                        base *= 0.5
                    # efecto de evento
                    for e in evs_hoy:
                        if e["sitio_id"] == s["id"]:
                            base += (e["asistentes"] / s["capacidad"]) * e["impacto"] * \
                                    perfil_horario_evento(hora, e["inicio_h"], e["fin_h"])
                        else:
                            # los sitios cercanos al evento tambien se llenan
                            base += 0.05 * e["impacto"] * perfil_horario_evento(hora, e["inicio_h"], e["fin_h"])
                    visitantes = max(0, int(round(base * s["capacidad"])))
                    # ruido normal: 8 % del valor
                    if visitantes > 0:
                        ruido = np_rng.normal(0, 0.08 * visitantes)
                        visitantes = max(0, int(round(visitantes + ruido)))
                    registros.append({
                        "sitio_id": s["id"], "ts": datetime(d.year, d.month, d.day, hora),
                        "visitantes": visitantes, "fuente": "sintetico",
                    })
            d += timedelta(days=1)

        print(f"filas generadas: {len(registros)}")

        # guardar en CSV
        ruta_csv = BASE / "app" / "ml" / "ocupacion_sintetica.csv"
        with open(ruta_csv, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["sitio_id", "ts", "visitantes", "fuente"])
            for r in registros:
                w.writerow([r["sitio_id"], r["ts"].isoformat(), r["visitantes"], r["fuente"]])
        print(f"csv: {ruta_csv}")

        # guardar en la base
        db.query(Ocupacion).delete()
        db.bulk_save_objects([
            Ocupacion(sitio_id=r["sitio_id"], ts=r["ts"], visitantes=r["visitantes"], fuente="sintetico")
            for r in registros
        ])
        db.commit()
        total = db.query(Ocupacion).count()
        print(f"ocupacion en la base: {total} filas")
    finally:
        db.close()


if __name__ == "__main__":
    main()
