"""ArenAI · servicio de prediccion (XGBoost en CPU).

Carga el modelo entrenado (`app/ml/modelo_xgb.json`), arma las features,
predice el numero de visitantes por sitio y clasifica el semaforo.

Si el modelo no esta disponible, cae a un estimador analitico equivalente
al de los mocks de la Fase 1, para que el backend nunca deje de responder.
"""
from __future__ import annotations

import json
import math
import threading
from datetime import date, datetime, timedelta

from ..config import (
    RUTA_ENCODERS,
    RUTA_METRICAS,
    RUTA_MODELO,
    UMBRAL_ROJO,
    UMBRAL_VERDE,
    VERSION_MODELO,
)

VERSION = VERSION_MODELO

# ---------- curvas base por categoria (las mismas de la Fase 1) ----------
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

# factor por dia de la semana: lun .85 ... sab 1.25, dom 1.20
FACTOR_DOW = {0: 0.85, 1: 0.90, 2: 0.92, 3: 0.95, 4: 1.05, 5: 1.25, 6: 1.20}
# factor por mes: dic-ene vacaciones 1.3, feb carnaval 1.6, jun-jul 1.15
FACTOR_MES = {1: 1.30, 2: 1.60, 6: 1.15, 7: 1.15, 12: 1.30}

# dias festivos de Colombia 2026 (aproximado)
FESTIVOS_2026 = {
    "2026-01-01", "2026-01-06", "2026-03-02", "2026-03-23", "2026-04-03",
    "2026-04-09", "2026-05-01", "2026-05-14", "2026-05-17", "2026-06-29",
    "2026-07-20", "2026-08-07", "2026-08-17", "2026-10-12", "2026-11-01",
    "2026-11-02", "2026-11-11", "2026-11-21", "2026-12-08", "2026-12-25",
}

_cerrojo = threading.Lock()
_cache: dict[tuple[str, int, str], tuple[float, dict]] = {}
_TTL = 300.0  # 5 minutos


def factor_sitio(sitio_id: str) -> float:
    """0.80 .. 1.10, determinista por hash FNV-1a del id."""
    h = 2166136261
    for ch in sitio_id:
        h ^= ord(ch)
        h = (h * 16777619) & 0xFFFFFFFF
    return 0.80 + (h / 4294967295) * 0.30


def factor_mes(mes: int) -> float:
    return FACTOR_MES.get(mes, 1.0)


def es_festivo(d: date) -> bool:
    return d.isoformat() in FESTIVOS_2026


def clasificar(ocupacion_pct: float) -> str:
    """Semaforo con los umbrales del kit: <60 verde, 60-85 amarillo, >85 rojo."""
    if ocupacion_pct > UMBRAL_ROJO:
        return "rojo"
    if ocupacion_pct >= UMBRAL_VERDE:
        return "amarillo"
    return "verde"


# ---------- carga del modelo ----------
_modelo = None
_encoders: dict = {}
_metricas: dict = {}
_cargado = False


def cargar_modelo(forzar: bool = False) -> bool:
    """Carga el modelo y los encoders. Devuelve True si hay modelo."""
    global _modelo, _encoders, _metricas, _cargado
    with _cerrojo:
        if _cargado and not forzar:
            return _modelo is not None
        _cargado = True
        try:
            import joblib
            from xgboost import XGBRegressor

            if RUTA_MODELO.exists():
                _modelo = XGBRegressor()
                _modelo.load_model(RUTA_MODELO)
                if RUTA_ENCODERS.exists():
                    _encoders = joblib.load(RUTA_ENCODERS)
            if RUTA_METRICAS.exists():
                _metricas = json.loads(RUTA_METRICAS.read_text(encoding="utf-8"))
        except Exception as exc:  # pragma: no cover - degradacion elegante
            print(f"[predictor] no se pudo cargar el modelo: {exc}")
            _modelo = None
            _encoders = {}
        return _modelo is not None


def metricas() -> dict:
    if not _metricas:
        cargar_modelo()
    return _metricas


def hay_modelo() -> bool:
    return cargar_modelo()


# ---------- features ----------
def _features_fallback(
    sitio: dict, d: date, hora: int, hay_evento: int, asistentes_evento: int,
    impacto_evento: float, lluvia: int, lag_24h: float, lag_168h: float,
) -> list[float]:
    """Vector de features en el orden que espera el modelo entrenado."""
    cats = list(CURVAS.keys())
    cat_idx = cats.index(sitio["categoria"]) if sitio["categoria"] in cats else 0
    onehot = [1.0 if i == cat_idx else 0.0 for i in range(len(cats))]
    sitio_idx = _encoders.get("sitio", {}).get(sitio["id"], 0) if _encoders else 0
    return [
        float(hora),
        float(d.weekday()),
        float(d.month),
        1.0 if d.weekday() >= 5 else 0.0,
        1.0 if es_festivo(d) else 0.0,
        *onehot,
        float(sitio["capacidad"]),
        float(sitio_idx),
        float(hay_evento),
        float(asistentes_evento),
        float(impacto_evento),
        float(lluvia),
        float(lag_24h),
        float(lag_168h),
    ]


def _estimar_analitico(sitio: dict, d: date, hora: int, eventos_activos: list[dict]) -> int:
    """Estimador analitico equivalente al de los mocks (respaldo sin modelo)."""
    curva = CURVAS.get(sitio["categoria"], CURVAS["cultural"])
    base = curva[hora] * factor_sitio(sitio["id"]) * FACTOR_DOW[d.weekday()] * factor_mes(d.month)
    if es_festivo(d):
        base *= 1.2
    for ev in eventos_activos:
        peso = 1.0 if hora == 18 else max(0.22, 1 - abs(hora - 18) * 0.2)
        base += (ev["impacto"] * ev.get("boost", 0.9)) * peso
    return max(0, int(round(base * sitio["capacidad"])))


def predecir_sitios(
    sitios: list[dict],
    fecha: str,
    hora: int,
    escenario: str,
    eventos: list[dict],
) -> list[dict]:
    """Predice visitantes y ocupacion (PORCENTAJE) para cada sitio."""
    d = date.fromisoformat(fecha)

    # eventos vigentes a esa fecha/hora
    eventos_activos = []
    for ev in eventos:
        if ev["fecha"] != fecha:
            continue
        h_ini = ev.get("hora_inicio", 0)
        h_fin = ev.get("hora_fin", 24)
        # un evento que termina despues de medianoche sigue vigente a las 00:00-03:59
        if h_fin < h_ini:
            activo = hora >= h_ini or hora < h_fin
        else:
            activo = h_ini <= hora <= h_fin
        if not activo:
            continue
        for imp in ev.get("sitios_impactados", []):
            eventos_activos.append({
                "sitio_id": imp["sitio_id"],
                "impacto": float(imp.get("impacto", 0)),
                "boost": float(imp.get("boost", 0.9)),
                "evento_id": ev["id"],
            })

    # escenario virtual (el que pide el front)
    if escenario == "boca":
        eventos_activos.append({"sitio_id": "gran-malecon", "impacto": 1.0, "boost": 0.5, "evento_id": "virtual-boca"})
        eventos_activos.append({"sitio_id": "ventana-de-campeones", "impacto": 0.6, "boost": 1.0, "evento_id": "virtual-boca"})
        eventos_activos.append({"sitio_id": "barrio-abajo", "impacto": 0.3, "boost": 1.0, "evento_id": "virtual-boca"})
    elif escenario == "partido":
        eventos_activos.append({"sitio_id": "estadio-metropolitano", "impacto": 1.0, "boost": 1.0, "evento_id": "virtual-partido"})
        eventos_activos.append({"sitio_id": "gran-malecon", "impacto": 0.35, "boost": 1.0, "evento_id": "virtual-partido"})

    por_sitio: dict[str, list[dict]] = {}
    for e in eventos_activos:
        por_sitio.setdefault(e["sitio_id"], []).append(e)

    hay_modelo_xgb = cargar_modelo()
    salida = []
    for s in sitios:
        activos = por_sitio.get(s["id"], [])
        impacto_total = sum(e["impacto"] for e in activos)
        asistentes = 0
        if activos:
            # aproximacion: el evento mas grande de los que tocan el sitio
            asistentes = 25000 if any(e["evento_id"].startswith("virtual-boca") for e in activos) else 40000

        if hay_modelo_xgb:
            try:
                feats = _features_fallback(
                    s, d, hora,
                    1 if activos else 0,
                    asistentes,
                    impacto_total,
                    0,
                    _lag_esperado(s, hora),
                    _lag_esperado(s, hora),
                )
                visitors = float(_modelo.predict([feats])[0])
                # el modelo estima la base; el evento se agrega aparte
                visitors += impacto_total * s["capacidad"] * 0.30
            except Exception:
                visitors = _estimar_analitico(s, d, hora, eventos_activos)
        else:
            visitors = _estimar_analitico(s, d, hora, eventos_activos)

        visitantes = max(0, int(round(visitors)))
        # ocupacion_pct es PORCENTAJE (contrato oficial del backend)
        ocupacion_pct = round(visitantes / s["capacidad"] * 100.0, 2) if s["capacidad"] else 0.0
        estado = clasificar(ocupacion_pct)
        mae_sitio = float(_metricas.get("mae", 250.0))
        confianza = max(0.5, min(0.95, 1 - (mae_sitio / max(1, s["capacidad"]))))
        salida.append({
            "sitio_id": s["id"],
            "visitantes": visitantes,
            "capacidad": s["capacidad"],
            "ocupacion_pct": ocupacion_pct,
            "estado": estado,
            "confianza": round(confianza, 2),
        })
    return salida


def _lag_esperado(sitio: dict, hora: int) -> float:
    """Valor esperado del mismo dia/hora en el historico sintetico."""
    curva = CURVAS.get(sitio["categoria"], CURVAS["cultural"])
    return curva[hora] * factor_sitio(sitio["id"]) * sitio["capacidad"]


def alternativas(
    sitio_id: str,
    hora: int,
    escenarios: list[dict],
    sitios: list[dict],
    n: int = 3,
) -> list[str]:
    """Sitios en verde: misma categoria primero, luego los mas cercanos."""
    origen = next((s for s in sitios if s["id"] == sitio_id), None)
    if not origen:
        return []
    from .geo import haversine_m

    verdes = [e for e in escenarios if e["estado"] == "verde" and e["sitio_id"] != sitio_id]
    cat_origen = origen["categoria"]
    con_cat = [e for e in verdes if next(s for s in sitios if s["id"] == e["sitio_id"])["categoria"] == cat_origen]
    resto = [e for e in verdes if e not in con_cat]
    ordenadas = []
    for e in con_cat + resto:
        s = next(x for x in sitios if x["id"] == e["sitio_id"])
        d = haversine_m(origen["lat"], origen["lng"], s["lat"], s["lng"])
        ordenadas.append((d, e["sitio_id"]))
    ordenadas.sort()
    return [sid for _, sid in ordenadas[:n]]


def cache_put(clave: tuple[str, int, str], valor: dict) -> None:
    with _cerrojo:
        _cache[clave] = (datetime.now().timestamp(), valor)


def cache_get(clave: tuple[str, int, str]) -> dict | None:
    with _cerrojo:
        item = _cache.get(clave)
        if not item:
            return None
        ts, valor = item
        if datetime.now().timestamp() - ts > _TTL:
            _cache.pop(clave, None)
            return None
        return valor
