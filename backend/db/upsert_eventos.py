"""ArenAI · upsert de los eventos del equipo.

Lee `eventos_equipo.json` (11 eventos) y lo sube a Postgres.

El JSON del equipo usa un esquema distinto al de la tabla `eventos`:
- `fecha` + `hora` en formato "04:00 p.m." -> `inicio` / `fin` en ISO.
- `lugar` es texto libre -> se resuelve al `sitio_id` del catalogo.
- `impacto` es una descripcion -> se deriva el nivel (rojo / amarillo / verde).
- `alerta` -> accion recomendada.
- `escenario` (puede ser null) -> se deduce del nombre cuando aplica.

Es idempotente: se puede correr varias veces.
"""
from __future__ import annotations

import json
import re
import sys
import unicodedata
from datetime import datetime, timedelta
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE))

from sqlalchemy import text  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402
from app.models import Evento, EventoSitio  # noqa: E402

KIT = Path("/mnt/c/Users/davor/OneDrive/Desktop/ArenAI_kit/datos")


def norm(s: str) -> str:
    s = unicodedata.normalize("NFD", str(s or ""))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn").lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def parse_hora(texto: str) -> int:
    """'04:00 p.m.' -> 16. Devuelve la hora en formato 24 h."""
    t = str(texto or "").strip().lower().replace(".", "")
    m = re.match(r"(\d{1,2}):(\d{2})\s*(am|pm|a\.m\.|p\.m\.)?", t)
    if not m:
        m2 = re.search(r"(\d{1,2})\s*(am|pm)", t)
        if not m2:
            return 12
        h = int(m2.group(1))
        return h + 12 if m2.group(2) == "pm" and h < 12 else h
    h, _min, suf = int(m.group(1)), m.group(2), m.group(3)
    if suf and ("p" in suf) and h < 12:
        h += 12
    return h


def nivel_por_impacto(impacto: str, nombre: str) -> str:
    """Deriva el nivel del semaforo a partir de la descripcion del equipo."""
    t = norm(f"{impacto} {nombre}")
    if any(k in t for k in ("aforo masivo", "inaugural", "final", "batalla de flores",
                            "mundial", "partido", "banderazo previo", "hinchas", "fan fest")):
        return "rojo"
    if any(k in t for k in ("alto flujo", "concentracion", "caravana", "celebracion", "velitas")):
        return "amarillo"
    return "verde"


# Impacto estimado por tipo de evento (para el calculo del motor de alertas)
ASISTENTES_POR_NIVEL = {"rojo": 25000, "amarillo": 12000, "verde": 5000}

# Radio de influencia en metros, segun el nivel
RADIO_POR_NIVEL = {"rojo": 900, "amarillo": 600, "verde": 350}

# El `lugar` del equipo es texto libre. Estos casos se resuelven a mano porque
# el nombre no coincide con ningun sitio del catalogo (o el sitio ya no existe
# en el catalogo final).
LUGAR_MANUAL = {
    "av murillo cl 45 hacia estadio metropolitano": "estadio-metropolitano",
    "hotel de concentracion zona norte cra 51b hacia estadio metropolitano": "estadio-metropolitano",
    "via 40 y cra 54": "gran-malecon",
    "cumbiodromo de la via 40": "gran-malecon",
    "hotel de concentracion zona norte riomar y plaza de la aduana": "gran-malecon",
}


def main() -> None:
    Base.metadata.create_all(bind=engine)
    datos = json.loads((KIT / "eventos_equipo.json").read_text(encoding="utf-8"))
    eventos = datos["eventos"] if isinstance(datos, dict) else datos
    print(f"eventos del equipo: {len(eventos)}")

    db = SessionLocal()
    try:
        # catalogo para resolver el `lugar` (texto libre) -> sitio_id
        sitios = db.execute(text("SELECT id, nombre FROM sitios")).fetchall()
        por_norm = {norm(n): i for i, n in sitios}
        por_id = {i for i, _ in sitios}

        n_actualizados = 0
        n_nuevos = 0

        for idx, ev in enumerate(eventos, start=1):
            nombre = ev["nombre"]
            fecha = ev["fecha"]
            hora = parse_hora(ev.get("hora"))
            duracion = 4 if nivel_por_impacto(ev.get("impacto", ""), nombre) == "rojo" else 3
            inicio = datetime.fromisoformat(f"{fecha}T{hora:02d}:00:00")
            fin = inicio + timedelta(hours=duracion)

            # id estable a partir del nombre y la fecha
            slug = norm(nombre).replace(" ", "-")[:60]
            ev_id = f"ev-equipo-{slug}-{fecha}"

            # resolver el lugar
            lugar = ev.get("lugar", "")
            lugar_norm = norm(lugar)
            sitio_id = None
            if lugar_norm in LUGAR_MANUAL:
                sitio_id = LUGAR_MANUAL[lugar_norm]
            elif lugar_norm in por_norm:
                sitio_id = por_norm[lugar_norm]
            else:
                # coincidencia parcial: el lugar empieza por el nombre del sitio
                for n_norm, sid in por_norm.items():
                    if n_norm and (lugar_norm.startswith(n_norm) or n_norm.startswith(lugar_norm)):
                        sitio_id = sid
                        break
            if sitio_id and sitio_id not in por_id:
                sitio_id = None

            nivel = nivel_por_impacto(ev.get("impacto", ""), nombre)
            escenario = ev.get("escenario")
            if not escenario:
                n = norm(nombre)
                if "mundial" in n or "seleccion" in n or "inaugural" in n:
                    escenario = "mundial"
                elif "boca" in n or "hinchas" in n:
                    escenario = "boca"
                elif "partido" in n and "estadio" in n:
                    escenario = "partido"
                else:
                    escenario = "base"

            fila = db.get(Evento, ev_id)
            if fila is None:
                fila = Evento(id=ev_id)
                db.add(fila)
                n_nuevos += 1
            else:
                n_actualizados += 1

            fila.nombre = nombre
            fila.tipo = ev.get("tipo") or _tipo_de(nombre)
            fila.inicio = inicio
            fila.fin = fin
            fila.asistentes_estimados = ASISTENTES_POR_NIVEL[nivel]
            fila.sitio_id = sitio_id
            fila.radio_influencia_m = RADIO_POR_NIVEL[nivel]
            fila.fuente = "ArenAI kit · eventos del equipo (simulado)"
            fila.aproximado = bool(ev.get("simulado", True))
            db.flush()

            # relacion con los sitios impactados
            db.execute(
                text("DELETE FROM evento_sitios WHERE evento_id = :e"),
                {"e": ev_id},
            )
            if sitio_id:
                db.add(EventoSitio(
                    evento_id=ev_id,
                    sitio_id=sitio_id,
                    impacto=1.0 if nivel == "rojo" else (0.6 if nivel == "amarillo" else 0.3),
                    boost=0.9,
                ))

            print(f"  {fecha} {hora:02d}:00 [{nivel:8s}] {nombre[:52]:54s} -> {sitio_id or '(sin sitio)'}")

        db.commit()
        total = db.execute(text("SELECT count(*) FROM eventos")).scalar()
        print(f"  nuevos: {n_nuevos} · actualizados: {n_actualizados} · TOTAL eventos: {total}")
        print("upsert de eventos completo.")
    except Exception as exc:
        db.rollback()
        print(f"ERROR en el upsert de eventos: {exc}")
        raise
    finally:
        db.close()


def _tipo_de(nombre: str) -> str:
    """Clasifica el evento por su nombre."""
    n = norm(nombre)
    if any(k in n for k in ("partido", "banderazo", "fan fest", "hinchas", "inaugural", "mundial")):
        return "deportivo"
    if any(k in n for k in ("carnaval", "batalla de flores", "festival")):
        return "carnaval"
    if any(k in n for k in ("navidad", "velitas")):
        return "cultural"
    if "zoo" in n:
        return "natural"
    return "cultural"


if __name__ == "__main__":
    main()
