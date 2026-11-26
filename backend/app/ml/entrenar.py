"""ArenAI · entrena el modelo XGBoost de prediccion de afluencia.

    cd arenai/backend && .venv/bin/python app/ml/entrenar.py

Split temporal: los ultimos 30 dias son test. Guarda:
- app/ml/modelo_xgb.json      (modelo)
- app/ml/encoders.joblib      (label encoding de sitio_id)
- app/ml/metricas.json        (MAE, MAPE, accuracy del semaforo, importancias)
"""
from __future__ import annotations

import json
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(BASE))

import joblib  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

from sqlalchemy import select  # noqa: E402

from app.db import SessionLocal  # noqa: E402
from app.models import Ocupacion, Sitio  # noqa: E402
from app.services.predictor import (  # noqa: E402
    CURVAS,
    FESTIVOS_2026,
    FACTOR_DOW,
    FACTOR_MES,
    clasificar,
)

CSV = BASE / "app" / "ml" / "ocupacion_sintetica.csv"
RUTA_MODELO = BASE / "app" / "ml" / "modelo_xgb.json"
RUTA_ENCODERS = BASE / "app" / "ml" / "encoders.joblib"
RUTA_METRICAS = BASE / "app" / "ml" / "metricas.json"

DIAS_TEST = 30


def cargar_datos() -> pd.DataFrame:
    if CSV.exists():
        df = pd.read_csv(CSV, parse_dates=["ts"])
    else:
        db = SessionLocal()
        try:
            filas = db.execute(
                select(Ocupacion.sitio_id, Ocupacion.ts, Ocupacion.visitantes)
            ).all()
            df = pd.DataFrame(filas, columns=["sitio_id", "ts", "visitantes"])
        finally:
            db.close()
    df["ts"] = pd.to_datetime(df["ts"])
    return df


def main() -> None:
    from xgboost import XGBRegressor

    db = SessionLocal()
    try:
        sitios = db.execute(select(Sitio)).scalars().all()
    finally:
        db.close()
    cat_de_sitio = {s.id: s.categoria_id for s in sitios}
    capacidad = {s.id: s.capacidad for s in sitios}

    df = cargar_datos()
    if df.empty:
        print("No hay historico. Corre antes: .venv/bin/python app/ml/generar_datos.py")
        return
    print(f"filas: {len(df)}")

    # --- features ---
    df["hora"] = df["ts"].dt.hour
    df["dia_semana"] = df["ts"].dt.day_of_week  # lunes=0
    df["mes"] = df["ts"].dt.month
    df["es_finde"] = (df["dia_semana"] >= 5).astype(int)
    df["es_festivo"] = df["ts"].dt.strftime("%Y-%m-%d").isin(FESTIVOS_2026).astype(int)
    df["categoria"] = df["sitio_id"].map(cat_de_sitio)
    df["capacidad"] = df["sitio_id"].map(capacidad).astype(float)

    cats = list(CURVAS.keys())
    for c in cats:
        df[f"cat_{c}"] = (df["categoria"] == c).astype(float)

    # label encoding de sitio_id (alfabetico, determinista)
    sitio_ids = sorted(cat_de_sitio.keys())
    enc = {sid: i for i, sid in enumerate(sitio_ids)}
    df["sitio_idx"] = df["sitio_id"].map(enc).astype(float)

    # el historico sintetico no tiene eventos: se derivan del patron semanal
    df["hay_evento"] = 0
    df["asistentes_evento"] = 0
    df["impacto_evento"] = 0.0
    df["lluvia"] = 0

    # lags
    df = df.sort_values(["sitio_id", "ts"]).reset_index(drop=True)
    df["lag_24h"] = df.groupby("sitio_id")["visitantes"].shift(24).fillna(0)
    df["lag_168h"] = df.groupby("sitio_id")["visitantes"].shift(168).fillna(0)

    FEATURES = [
        "hora", "dia_semana", "mes", "es_finde", "es_festivo",
        *[f"cat_{c}" for c in cats],
        "capacidad", "sitio_idx",
        "hay_evento", "asistentes_evento", "impacto_evento", "lluvia",
        "lag_24h", "lag_168h",
    ]

    # --- split temporal ---
    corte = df["ts"].max().normalize() - timedelta(days=DIAS_TEST)
    train = df[df["ts"] < corte]
    test = df[df["ts"] >= corte]
    print(f"train: {len(train)} filas · test: {len(test)} filas (corte {corte.date()})")

    X_tr, y_tr = train[FEATURES].to_numpy(), train["visitantes"].to_numpy()
    X_te, y_te = test[FEATURES].to_numpy(), test["visitantes"].to_numpy()

    modelo = XGBRegressor(
        objective="reg:squarederror",
        n_estimators=300,
        max_depth=6,
        learning_rate=0.08,
        subsample=0.9,
        random_state=42,
        n_jobs=2,
        tree_method="hist",
    )
    modelo.fit(X_tr, y_tr)
    pred = np.clip(modelo.predict(X_te), 0, None)

    # --- metricas ---
    mae = float(np.mean(np.abs(pred - y_te)))
    denominador = np.where(y_te == 0, np.nan, y_te)
    mape = float(np.nanmean(np.abs((pred - y_te) / denominador)) * 100)

    # accuracy del semaforo: estado predicho vs estado real
    cap_te = test["capacidad"].to_numpy()
    estados_real = [clasificar(v / c * 100) for v, c in zip(y_te, cap_te)]
    estados_pred = [clasificar(v / c * 100) for v, c in zip(pred, cap_te)]
    aciertos = sum(1 for a, b in zip(estados_real, estados_pred) if a == b)
    accuracy = aciertos / len(estados_real) * 100

    importancias = sorted(
        zip(FEATURES, modelo.feature_importances_.tolist()),
        key=lambda x: -x[1],
    )[:10]

    metricas = {
        "mae": round(mae, 2),
        "mape": round(mape, 2),
        "accuracy_semaforo": round(accuracy, 2),
        "filas_train": int(len(train)),
        "filas_test": int(len(test)),
        "corte_test": str(corte.date()),
        "modelo": "xgb-v1",
        "features": FEATURES,
        "importancias": [{"feature": f, "importancia": round(float(v), 5)} for f, v in importancias],
        "nota": "Historico SINTETICO: el modelo aprende la forma del dato, no la realidad. Al reemplazar el historico con conteos reales hay que reentrenar.",
    }

    modelo.save_model(RUTA_MODELO)
    joblib.dump({"sitio": enc, "categorias": cats}, RUTA_ENCODERS)
    RUTA_METRICAS.write_text(json.dumps(metricas, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"MAE: {metricas['mae']} · MAPE: {metricas['mape']} % · accuracy semaforo: {metricas['accuracy_semaforo']} %")
    print("top 10 importancias:")
    for f, v in importancias:
        print(f"  {f:22s} {v:.5f}")
    print(f"modelo: {RUTA_MODELO}")
    print(f"metricas: {RUTA_METRICAS}")


if __name__ == "__main__":
    main()
