"""ArenAI · API del backend.

Arranque:  cd arenai/backend && uvicorn app.main:app --reload --port 8000
Swagger:  http://localhost:8000/docs
"""
import time

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import CORS_ORIGIN_REGEX, CORS_ORIGINS, VERSION_MODELO
from .db import Base, engine, motor_descripcion
from .routers import alcaldia, escenarios, eventos, nl, prediccion, sitios, voces
from .services import predictor

app = FastAPI(
    title="ArenAI API",
    description=(
        "Gemelo digital 3D de Barranquilla: predice la llegada de visitantes, "
        "reparte el flujo entre sitios turisticos y alimenta las alertas de la Alcaldia. "
        "Los datos historicos son SINTETICOS."
    ),
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_origin_regex=CORS_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(sitios.router)
app.include_router(prediccion.router)
app.include_router(eventos.router)
app.include_router(escenarios.router)
app.include_router(alcaldia.router)
app.include_router(nl.router)
app.include_router(voces.router)


@app.exception_handler(RequestValidationError)
def validacion_en_espanol(request: Request, exc: RequestValidationError):
    """Los mensajes de validacion de FastAPI vienen en ingles: los pasamos a espanol."""
    mensajes = []
    for err in exc.errors():
        campo = ".".join(str(p) for p in err.get("loc", []) if p not in ("query", "body"))
        tipo = err.get("type", "")
        if "greater_than_equal" in tipo:
            mensajes.append(f"El valor de '{campo}' es demasiado bajo")
        elif "less_than_equal" in tipo:
            mensajes.append(f"El valor de '{campo}' es demasiado alto")
        elif "missing" in tipo:
            mensajes.append(f"Falta el parametro '{campo}'")
        else:
            mensajes.append(f"Valor no valido para '{campo}'")
    detalle = "; ".join(mensajes) if mensajes else "Parametros invalidos"
    return JSONResponse(status_code=422, content={"detail": detalle})


@app.on_event("startup")
def al_arrancar():
    """Crea las tablas si no existen (PostGIS o SQLite) y carga el modelo."""
    try:
        Base.metadata.create_all(bind=engine)
    except Exception as exc:  # pragma: no cover
        print(f"[main] no se pudieron crear las tablas: {exc}")
    predictor.cargar_modelo()
    modo = motor_descripcion()
    if modo == "sqlite":
        try:
            import sys
            from pathlib import Path

            _backend = Path(__file__).resolve().parent.parent
            if str(_backend) not in sys.path:
                sys.path.insert(0, str(_backend))
            from db.seed import sembrar_si_vacio

            sembrar_si_vacio()
        except Exception as exc:
            print(f"[main] no se pudo sembrar SQLite: {exc}")
    print(f"[main] ArenAI API lista · base de datos: {modo} · modelo: {VERSION_MODELO}")
    if modo == "sqlite":
        print("[main] AVISO: usando SQLite (plan B). Para PostGIS define DATABASE_URL en backend/.env")
    else:
        try:
            # Pre-calienta el pool: contra el Session Pooler de Supabase abrir
            # una conexion nueva tarda ~15 s y el primer request se caia.
            import time as _time

            t0 = _time.time()
            with engine.connect() as c:
                c.exec_driver_sql("SELECT 1")
            print(f"[main] Conexion a Postgres verificada en {_time.time() - t0:.1f}s.")
            # deja 2 conexiones calientes en el pool
            for _ in range(2):
                with engine.connect() as c:
                    c.exec_driver_sql("SELECT 1")
        except Exception as exc:
            print(f"[main] ERROR: no se pudo conectar a la base de datos: {exc}")


@app.get("/api/health")
def health():
    from sqlalchemy import func, select

    from .models import Ocupacion, Sitio

    # El conteo de 227k filas contra el pooler remoto tarda ~1 s: se cachea
    # unos segundos para que el health check no pese en cada monitorizacion.
    ahora = time.time()
    cache = getattr(health, "_cache", None)
    if cache and ahora - cache[0] < 30:
        n_sitios, n_ocup = cache[1], cache[2]
    else:
        try:
            n_sitios = db_count(Sitio)
            n_ocup = db_count(Ocupacion)
        except Exception:
            n_sitios, n_ocup = 0, 0
        health._cache = (ahora, n_sitios, n_ocup)  # type: ignore[attr-defined]
    return {
        "ok": True,
        "db": motor_descripcion(),
        "modelo": VERSION_MODELO if predictor.hay_modelo() else "analitico-v1",
        "sitios": n_sitios,
        "ocupacion": n_ocup,
    }


def db_count(modelo) -> int:
    from sqlalchemy import func, select

    from .db import SessionLocal

    db = SessionLocal()
    try:
        return int(db.execute(select(func.count()).select_from(modelo)).scalar() or 0)
    finally:
        db.close()


@app.get("/api/modelo/metricas")
def metricas_modelo():
    """Metricas del modelo entrenado (para el badge del front)."""
    m = predictor.metricas()
    if not m:
        return {
            "mae": None,
            "mape": None,
            "accuracy_semaforo": None,
            "modelo": "analitico-v1",
            "nota": "El modelo todavia no esta entrenado; corre app/ml/entrenar.py",
        }
    return m
