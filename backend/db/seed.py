"""ArenAI · siembra la base de datos.

Idempotente: se puede correr varias veces sin duplicar.

    cd arenai/backend && .venv/bin/python db/seed.py

Lee `frontend/data/sitios.json`, `eventos.json` y `cierres_via.json`.
"""
from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE))

from sqlalchemy import func, select, text  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402

from app.models import (  # noqa: E402
    Accesibilidad,
    Categoria,
    CierreVia,
    Evento,
    EventoSitio,
    Sitio,
    Voz,
)
from app.services.geo import (  # noqa: E402
    asignar_linea,
    asignar_punto,
    es_postgis,
    linea_wkt,
    punto_wkt,
)

# Las 8 categorias de frontend/js/config.js
CATEGORIAS = {
    "gastronomico": ("Gastronomico", "Food", "#F4C430", "🍽"),
    "playa":        ("Playa", "Beach", "#1D6FA3", "🏖"),
    "natural":      ("Natural", "Nature", "#2A9D4B", "🌿"),
    "cultural":     ("Cultural", "Culture", "#9B5DE5", "🏛"),
    "carnaval":     ("Carnaval", "Carnival", "#D62828", "🎭"),
    "deportivo":    ("Deportivo", "Sports", "#00B4D8", "⚽"),
    "artesanal":    ("Artesanal", "Crafts", "#E9D8A6", "🧶"),
    "compras":      ("Compras", "Shopping", "#F77F00", "🛍"),
    "parque":       ("Parque", "Park", "#2A9D4B", "🌳"),
}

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

DATA = BASE.parent / "frontend" / "data"


def leer(nombre: str) -> list | dict:
    ruta = DATA / nombre
    if not ruta.exists():
        return []
    datos = json.loads(ruta.read_text(encoding="utf-8"))
    return datos  # type: ignore[no-any-return]


def columnas_de(db, tabla: str) -> set[str]:
    """Columnas reales de una tabla (para completar el schema)."""
    if es_postgis():
        filas = db.execute(
            text(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_schema='public' AND table_name=:t"
            ),
            {"t": tabla},
        ).fetchall()
        return {f[0] for f in filas}
    filas = db.execute(text(f"PRAGMA table_info({tabla})")).fetchall()
    return {f[1] for f in filas}


def completar_schema(db) -> None:
    """Agrega las columnas que un schema previo no tiene."""
    cols_eventos = columnas_de(db, "eventos")
    for col, tipo in (("sitio_id", "varchar(60)"),
                      ("radio_influencia_m", "integer"),
                      ("aproximado", "boolean DEFAULT true")):
        if col not in cols_eventos:
            db.execute(text(f"ALTER TABLE eventos ADD COLUMN IF NOT EXISTS {col} {tipo}"))

    cols_es = columnas_de(db, "evento_sitios")
    if "boost" not in cols_es:
        db.execute(
            text("ALTER TABLE evento_sitios ADD COLUMN IF NOT EXISTS boost numeric(3,2) NOT NULL DEFAULT 0.9")
        )
    db.commit()


def main() -> None:
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        completar_schema(db)

        # --- categorias ---
        for cid, (nombre, nombre_en, color, icono) in CATEGORIAS.items():
            cat = db.get(Categoria, cid)
            if cat is None:
                cat = Categoria(id=cid)
                db.add(cat)
            cat.nombre, cat.nombre_en = nombre, nombre_en
            cat.color_hex, cat.icono = color, icono
        db.flush()
        print(f"categorias: {len(CATEGORIAS)}")

        # --- sitios ---
        sitios = leer("sitios.json")["sitios"]
        for s in sitios:
            st = db.get(Sitio, s["id"])
            if st is None:
                st = Sitio(id=s["id"])
                db.add(st)
            st.nombre = s["nombre"]
            st.categoria_id = s["categoria"]
            st.lat, st.lng = s["lat"], s["lng"]
            # la columna geom es NOT NULL en PostGIS: se escribe con el formato del motor
            st.geom = punto_wkt(s["lng"], s["lat"]) if es_postgis() else json.dumps(
                {"type": "Point", "coordinates": [s["lng"], s["lat"]]}
            )
            st.direccion = s.get("direccion")
            st.horario = s.get("horario")
            st.tarifa = s.get("tarifa")
            st.tarifa_cop = int(s.get("tarifa_cop", 0) or 0)
            st.capacidad = int(s["capacidad"])
            st.foto = s.get("foto")
            st.negocios_cercanos = s.get("negocios_cercanos")
            st.fuente = s.get("fuente")
            st.verificar = bool(s.get("verificar", False))

            acc = db.get(Accesibilidad, s["id"])
            if acc is None:
                acc = Accesibilidad(sitio_id=s["id"])
                db.add(acc)
            acc.accesible = bool(s.get("accesible", False))
            acc.detalle = s.get("accesible_detalle")
            db.flush()
            asignar_punto(db, "sitios", "id", s["id"], s["lng"], s["lat"])
            acc.rampas = acc.rampas if acc.rampas is not None else acc.accesible
            acc.banos_accesibles = acc.banos_accesibles if acc.banos_accesibles is not None else acc.accesible
            acc.ascensor = acc.ascensor if acc.ascensor is not None else False
            acc.senalizacion_braille = acc.senalizacion_braille if acc.senalizacion_braille is not None else False
            acc.parqueadero_pmr = acc.parqueadero_pmr if acc.parqueadero_pmr is not None else False
        db.flush()
        print(f"sitios: {len(sitios)}")

        # --- eventos ---
        eventos = leer("eventos.json")
        if isinstance(eventos, dict):
            eventos = eventos.get("eventos", [])
        for e in eventos:
            ev = db.get(Evento, e["id"])
            if ev is None:
                ev = Evento(id=e["id"])
                db.add(ev)
            ev.nombre = e["nombre"]
            ev.tipo = e["tipo"]
            ev.inicio = datetime.fromisoformat(e["inicio"])
            ev.fin = datetime.fromisoformat(e["fin"])
            ev.asistentes_estimados = e.get("asistentes_estimados")
            ev.sitio_id = e.get("sitio_id")
            ev.radio_influencia_m = e.get("radio_influencia_m")
            ev.fuente = e.get("fuente")
            ev.aproximado = bool(e.get("aproximado", True))
            db.flush()

            for imp in e.get("sitios_impactados", []):
                rel = db.get(EventoSitio, (ev.id, imp["sitio_id"]))
                if rel is None:
                    rel = EventoSitio(evento_id=ev.id, sitio_id=imp["sitio_id"])
                    db.add(rel)
                rel.impacto = float(imp.get("impacto", 0))
                rel.boost = float(imp.get("boost", 0.9))
        db.flush()
        print(f"eventos: {len(eventos)}")

        # --- cierres de vias ---
        cierres_raw = leer("cierres_via.json")
        cierres = cierres_raw.get("features", []) if isinstance(cierres_raw, dict) else cierres_raw
        n_cierres = 0
        for f in cierres:
            props = f.get("properties", {})
            cid = props.get("id")
            if not cid:
                continue
            c = db.get(CierreVia, cid)
            if c is None:
                c = CierreVia(id=cid)
                db.add(c)
            c.evento_id = props.get("evento_id")
            c.nombre_via = props.get("nombre_via", "Via")
            geom = f.get("geometry") or {}
            c.geom = json.dumps(geom)
            c.inicio = datetime.fromisoformat(props["inicio"])
            c.fin = datetime.fromisoformat(props["fin"])
            c.tipo = props.get("tipo", "parcial")
            c.desvio_sugerido = props.get("desvio_sugerido")
            c.fuente = props.get("fuente")
            c.aproximado = bool(props.get("aproximado", True))
            coords = geom.get("coordinates") or []
            if coords:
                c.geom = linea_wkt(coords) if es_postgis() else json.dumps(geom)
            db.flush()
            n_cierres += 1
        db.flush()
        print(f"cierres de vias: {n_cierres}")

        db.commit()
        modo = "PostGIS" if es_postgis() else "SQLite"
        print(f"siembra completa ({modo}).")
    except Exception as exc:
        db.rollback()
        print(f"ERROR en la siembra: {exc}")
        raise
    finally:
        db.close()


def _tabla_vacia(db, modelo) -> bool:
    n = db.execute(select(func.count()).select_from(modelo)).scalar()
    return int(n or 0) == 0


def _sembrar_categorias(db) -> None:
    for cid, (nombre, nombre_en, color, icono) in CATEGORIAS.items():
        cat = db.get(Categoria, cid)
        if cat is None:
            cat = Categoria(id=cid)
            db.add(cat)
        cat.nombre, cat.nombre_en = nombre, nombre_en
        cat.color_hex, cat.icono = color, icono
    db.flush()


def _sembrar_sitios(db) -> int:
    raw = leer("sitios.json")
    sitios = raw["sitios"] if isinstance(raw, dict) else raw
    ids_ok: set[str] = set()
    for s in sitios:
        st = db.get(Sitio, s["id"])
        if st is None:
            st = Sitio(id=s["id"])
            db.add(st)
        st.nombre = s["nombre"]
        st.categoria_id = s["categoria"]
        st.lat, st.lng = s["lat"], s["lng"]
        st.geom = punto_wkt(s["lng"], s["lat"]) if es_postgis() else json.dumps(
            {"type": "Point", "coordinates": [s["lng"], s["lat"]]}
        )
        st.direccion = s.get("direccion")
        st.municipio = s.get("municipio") or "Barranquilla"
        st.horario = s.get("horario")
        st.tarifa = s.get("tarifa")
        st.tarifa_cop = int(s.get("tarifa_cop", 0) or 0)
        cap = int(s.get("capacidad") or 0)
        if cap <= 0:
            cap = CAPACIDAD_POR_DEFECTO.get(st.categoria_id, 500)
        st.capacidad = cap
        st.foto = s.get("foto")
        st.negocios_cercanos = s.get("negocios_cercanos")
        st.fuente = s.get("fuente")
        st.verificar = bool(s.get("verificar", False))

        acc = db.get(Accesibilidad, s["id"])
        if acc is None:
            acc = Accesibilidad(sitio_id=s["id"])
            db.add(acc)
        acc.accesible = bool(s.get("accesible", False))
        acc.detalle = s.get("accesible_detalle")
        db.flush()
        asignar_punto(db, "sitios", "id", s["id"], s["lng"], s["lat"])
        acc.rampas = acc.rampas if acc.rampas is not None else acc.accesible
        acc.banos_accesibles = acc.banos_accesibles if acc.banos_accesibles is not None else acc.accesible
        acc.ascensor = acc.ascensor if acc.ascensor is not None else False
        acc.senalizacion_braille = acc.senalizacion_braille if acc.senalizacion_braille is not None else False
        acc.parqueadero_pmr = acc.parqueadero_pmr if acc.parqueadero_pmr is not None else False
        ids_ok.add(s["id"])
    db.flush()
    return len(sitios)


def _sembrar_eventos(db) -> int:
    ids_sitio = {s for (s,) in db.execute(select(Sitio.id)).all()}
    eventos = leer("eventos.json")
    if isinstance(eventos, dict):
        eventos = eventos.get("eventos", [])
    for e in eventos:
        ev = db.get(Evento, e["id"])
        if ev is None:
            ev = Evento(id=e["id"])
            db.add(ev)
        ev.nombre = e["nombre"]
        ev.tipo = e["tipo"]
        ev.inicio = datetime.fromisoformat(e["inicio"])
        ev.fin = datetime.fromisoformat(e["fin"])
        ev.asistentes_estimados = e.get("asistentes_estimados")
        ev.sitio_id = e.get("sitio_id")
        ev.radio_influencia_m = e.get("radio_influencia_m")
        ev.fuente = e.get("fuente")
        ev.aproximado = bool(e.get("aproximado", True))
        db.flush()
        for imp in e.get("sitios_impactados", []):
            sid = imp["sitio_id"]
            if sid not in ids_sitio:
                continue
            rel = db.get(EventoSitio, (ev.id, sid))
            if rel is None:
                rel = EventoSitio(evento_id=ev.id, sitio_id=sid)
                db.add(rel)
            rel.impacto = float(imp.get("impacto", 0))
            rel.boost = float(imp.get("boost", 0.9))
    db.flush()
    return len(eventos)


def _sembrar_cierres(db) -> int:
    ids_evento = {e for (e,) in db.execute(select(Evento.id)).all()}
    cierres_raw = leer("cierres_via.json")
    cierres = cierres_raw.get("features", []) if isinstance(cierres_raw, dict) else cierres_raw
    n_cierres = 0
    for f in cierres:
        props = f.get("properties", {})
        cid = props.get("id")
        if not cid:
            continue
        c = db.get(CierreVia, cid)
        if c is None:
            c = CierreVia(id=cid)
            db.add(c)
        ev_id = props.get("evento_id")
        c.evento_id = ev_id if ev_id in ids_evento else None
        c.nombre_via = props.get("nombre_via", "Via")
        geom = f.get("geometry") or {}
        c.geom = json.dumps(geom)
        c.inicio = datetime.fromisoformat(props["inicio"])
        c.fin = datetime.fromisoformat(props["fin"])
        c.tipo = props.get("tipo", "parcial")
        c.desvio_sugerido = props.get("desvio_sugerido")
        c.fuente = props.get("fuente")
        c.aproximado = bool(props.get("aproximado", True))
        coords = geom.get("coordinates") or []
        if coords:
            c.geom = linea_wkt(coords) if es_postgis() else json.dumps(geom)
        db.flush()
        n_cierres += 1
    db.flush()
    return n_cierres


def _sembrar_voces(db) -> int:
    raw = leer("voces_mock.json")
    voces = raw.get("voces", []) if isinstance(raw, dict) else raw
    n = 0
    for v in voces:
        texto = (v.get("texto_anonimizado") or "")[:500]
        if not texto:
            continue
        tono = v.get("tono") or "neutral"
        if tono not in ("positivo", "neutral", "negativo"):
            tono = "neutral"
        hora = int(v.get("hora", 18) or 18)
        if hora < 0 or hora > 23:
            hora = 18
        db.add(
            Voz(
                texto_anonimizado=texto,
                tema=(v.get("tema") or "otro")[:40],
                tono=tono,
                sitio=v.get("sitio"),
                zona=v.get("zona"),
                hora=hora,
                fecha=v.get("fecha") or "2026-11-26",
            )
        )
        n += 1
    db.flush()
    return n


def sembrar_si_vacio() -> None:
    """Siembra JSON del repo solo si las tablas estan vacias.

    Pensado para SQLite (Render / plan B). No duplica filas existentes.
    No hay tabla de escenarios: el front los simula en /api/escenarios.
    """
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        n_sitios = n_eventos = n_cierres = n_voces = 0
        if _tabla_vacia(db, Sitio):
            _sembrar_categorias(db)
            n_sitios = _sembrar_sitios(db)
        if _tabla_vacia(db, Evento):
            n_eventos = _sembrar_eventos(db)
        if _tabla_vacia(db, CierreVia):
            n_cierres = _sembrar_cierres(db)
        if _tabla_vacia(db, Voz):
            n_voces = _sembrar_voces(db)
        db.commit()
        if n_sitios or n_eventos or n_cierres or n_voces:
            print(
                f"[seed] SQLite desde frontend/data: "
                f"sitios={n_sitios} eventos={n_eventos} "
                f"cierres={n_cierres} voces={n_voces}"
            )
        else:
            print("[seed] SQLite ya tenia filas; no se duplica")
    except Exception as exc:
        db.rollback()
        print(f"[seed] ERROR: {exc}")
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()
