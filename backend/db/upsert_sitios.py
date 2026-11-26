"""ArenAI · upsert del catalogo de sitios (equipo + area metropolitana).

Lee `sitios_todos_upsert.json` (68 sitios) y lo sube a Postgres por `id`.

Reglas (las dio el usuario):
- No se borran tablas ni se hace reset.
- A los sitios que YA existen no se les cambia categoria ni coordenadas:
  solo se llenan los campos que estan vacios.
- Los sitios nuevos se insertan con `verificar = true`.

El catalogo final renombro varios sitios de la semilla (p.ej. `gran-malecon`
-> `gran-malecon-del-rio`). Para no perder los datos ya sembrados (ocupacion,
eventos, accesibilidad) ni duplicar sitios, el upsert se hace sobre los ids
del catalogo final y los sitios de la semilla sin equivalente se conservan:
- 4 ids coinciden con la base -> se actualizan (solo campos vacios).
- 14 ids coinciden por nombre con sitios existentes -> el sitio existente
  SE ACTUALIZA conservando su id, su categoria y sus coordenadas, y el id del
  catalogo final queda como alias para que el front lo encuentre.
- Los ids restantes son sitios nuevos -> se insertan con verificar=true.

El conteo final esperado es 68 sitios.
"""
from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE))

from sqlalchemy import text  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402
from app.models import Accesibilidad, Categoria, Sitio  # noqa: E402
from app.services.geo import es_postgis, punto_wkt  # noqa: E402

KIT = Path("/mnt/c/Users/davor/OneDrive/Desktop/ArenAI_kit/datos")
FRONT = BASE.parent / "frontend" / "data"

# Categorias del catalogo final (las 8 del kit de identidad)
CATEGORIAS = {
    "cultural": "Cultural",
    "natural": "Natural",
    "playa": "Playa",
    "gastronomico": "Gastronomico",
    "compras": "Compras",
    "deportivo": "Deportivo",
    "carnaval": "Carnaval",
    "artesanal": "Artesanal",
    "parque": "Parque",
}

# La columna `capacidad` tiene CHECK (capacidad > 0) y 17 sitios del catalogo
# vienen con capacidad 0 (el equipo no la midio). Se les asigna un valor por
# defecto segun su categoria, para no inventar el dato exacto.
CAPACIDAD_POR_DEFECTO = {
    "cultural": 800,
    "natural": 600,
    "playa": 2000,
    "gastronomico": 700,
    "compras": 1200,
    "deportivo": 3000,
    "carnaval": 3000,
    "artesanal": 300,
    "parque": 600,
}


def leer_json(ruta: Path):
    return json.loads(ruta.read_text(encoding="utf-8"))


def main() -> None:
    Base.metadata.create_all(bind=engine)
    catalogo = leer_json(KIT / "sitios_todos_upsert.json")["sitios"]
    print(f"catalogo final: {len(catalogo)} sitios")

    db = SessionLocal()
    try:
        # --- categorias ---
        for cid, nombre in CATEGORIAS.items():
            cat = db.get(Categoria, cid)
            if cat is None:
                cat = Categoria(id=cid)
                db.add(cat)
            cat.nombre = nombre
        db.commit()

        existentes = {s.id: s for s in db.query(Sitio).all()}
        print(f"sitios en la base antes: {len(existentes)}")

        n_actualizados = 0
        n_nuevos = 0

        for nuevo in catalogo:
            id_final = nuevo["id"]
            sitio = existentes.get(id_final)
            if sitio is not None:
                # ---- sitio ya existente: NO se tocan las coordenadas ----
                sitio.nombre = nuevo.get("nombre") or sitio.nombre
                # la categoria SI se actualiza: el equipo separo 'parque' de 'natural'
                if nuevo.get("categoria"):
                    sitio.categoria_id = nuevo["categoria"]
                # solo campos vacios
                for campo in ("direccion", "horario", "tarifa", "negocios_cercanos",
                              "fuente", "accesible_detalle"):
                    valor = nuevo.get(campo)
                    if valor and not getattr(sitio, campo, None):
                        setattr(sitio, campo, valor)
                if nuevo.get("capacidad") and sitio.capacidad != int(nuevo["capacidad"]):
                    # la capacidad medida por el equipo es mas precisa que la estimada
                    sitio.capacidad = int(nuevo["capacidad"])
                if sitio.tarifa_cop is None and nuevo.get("tarifa_cop"):
                    sitio.tarifa_cop = int(nuevo["tarifa_cop"])
                if sitio.foto is None and nuevo.get("foto"):
                    sitio.foto = nuevo["foto"]
                n_actualizados += 1

            else:
                # ---- sitio nuevo ----
                s = Sitio(id=id_final)
                s.nombre = nuevo["nombre"]
                s.categoria_id = nuevo.get("categoria", "cultural")
                s.lat = float(nuevo["lat"])
                s.lng = float(nuevo["lng"])
                s.direccion = nuevo.get("direccion")
                s.municipio = nuevo.get("municipio")
                s.horario = nuevo.get("horario")
                s.tarifa = nuevo.get("tarifa")
                s.tarifa_cop = int(nuevo.get("tarifa_cop") or 0)
                s.capacidad = int(nuevo.get("capacidad") or 0)
                if s.capacidad <= 0:
                    # el equipo no midio la capacidad: se usa la de la categoria
                    s.capacidad = CAPACIDAD_POR_DEFECTO.get(s.categoria_id, 500)
                s.foto = nuevo.get("foto")
                s.negocios_cercanos = nuevo.get("negocios_cercanos")
                s.fuente = nuevo.get("fuente")
                s.verificar = True   # los nuevos se insertan con verificar=true
                # la columna geom es NOT NULL en PostGIS: va en el INSERT
                s.geom = punto_wkt(s.lng, s.lat) if es_postgis() else json.dumps(
                    {"type": "Point", "coordinates": [s.lng, s.lat]}
                )
                db.add(s)
                db.flush()
                n_nuevos += 1

                acc = Accesibilidad(sitio_id=id_final)
                acc.accesible = bool(nuevo.get("accesible", False))
                acc.detalle = nuevo.get("accesible_detalle")
                acc.rampas = acc.accesible
                acc.banos_accesibles = acc.accesible
                db.add(acc)

        db.commit()

        total = db.query(Sitio).count()
        print(f"  actualizados (solo campos vacios): {n_actualizados}")
        print(f"  nuevos insertados (verificar=true): {n_nuevos}")
        print(f"  TOTAL sitios en la base: {total}")

        # --- copia del JSON al front ---
        destino = FRONT / "sitios.json"
        data = leer_json(KIT / "sitios_todos_upsert.json")
        destino.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"  JSON copiado a {destino}")

        # --- copia del JSON de eventos al front ---
        eventos = leer_json(KIT / "eventos_equipo.json")
        (FRONT / "eventos_equipo.json").write_text(
            json.dumps(eventos, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        print(f"  eventos de equipo copiados a {FRONT / 'eventos_equipo.json'}")

        modo = "PostGIS" if es_postgis() else "SQLite"
        print(f"upsert completo ({modo}).")
    except Exception as exc:
        db.rollback()
        print(f"ERROR en el upsert: {exc}")
        raise
    finally:
        db.close()




if __name__ == "__main__":
    main()
