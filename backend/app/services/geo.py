"""ArenAI · abstraccion geoespacial (funciona con PostGIS y con SQLite).

En PostGIS la columna `geom` es `geography(Point,4326)` y las distancias se
calculan con ST_Distance. En SQLite (plan B) no hay PostGIS: la geometria se
guarda como texto GeoJSON y las distancias se calculan con haversine en
Python. Este modulo esconde la diferencia.
"""
from __future__ import annotations

import json
import math

from sqlalchemy import text

from ..db import engine

# Radio de la Tierra en metros
R_TIERRA = 6371000.0


def es_postgis() -> bool:
    return engine.dialect.name == "postgresql"


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Distancia en metros entre dos puntos (formula del haversine)."""
    rad = math.pi / 180.0
    d_lat = (lat2 - lat1) * rad
    d_lng = (lng2 - lng1) * rad
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(lat1 * rad) * math.cos(lat2 * rad) * math.sin(d_lng / 2) ** 2
    )
    return 2 * R_TIERRA * math.asin(math.sqrt(a))


def punto_geojson(lng: float, lat: float) -> str:
    """Punto en GeoJSON como texto (columna `geom` en SQLite)."""
    return json.dumps({"type": "Point", "coordinates": [lng, lat]})


def linea_geojson(coords: list[list[float]]) -> str:
    """Linea en GeoJSON como texto (columna `geom` en SQLite)."""
    return json.dumps({"type": "LineString", "coordinates": coords})


def punto_desde_geom(geom: str | None, lat: float, lng: float) -> tuple[float, float]:
    """Normaliza la geometria a (lat, lng) este o west la base."""
    if not geom:
        return (lat, lng)
    try:
        data = json.loads(geom)
        if data.get("type") == "Point":
            x, y = data["coordinates"]
            return (float(y), float(x))
    except (ValueError, TypeError, KeyError, IndexError):
        pass
    return (lat, lng)


def asignar_punto(db, tabla: str, id_column: str, fila_id: str, lng: float, lat: float) -> None:
    """Escribe la geometria del punto segun el motor: geography en PostGIS, GeoJSON en SQLite."""
    if es_postgis():
        db.execute(
            text(
                f"UPDATE {tabla} SET geom = ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography "
                f"WHERE {id_column} = :id"
            ),
            {"lng": lng, "lat": lat, "id": fila_id},
        )
    else:
        db.execute(
            text(f"UPDATE {tabla} SET geom = :geom WHERE {id_column} = :id"),
            {"geom": punto_geojson(lng, lat), "id": fila_id},
        )


def punto_wkt(lng: float, lat: float) -> str:
    """Punto en EWKT (formato que acepta geography de PostGIS)."""
    return f"SRID=4326;POINT({lng} {lat})"


def linea_wkt(coords: list[list[float]]) -> str:
    """Linea en EWKT."""
    pts = ", ".join(f"{c[0]} {c[1]}" for c in coords)
    return f"SRID=4326;LINESTRING({pts})"


def asignar_linea(db, tabla: str, id_column: str, fila_id: str, coords: list[list[float]]) -> None:
    """Escribe la geometria de una linea segun el motor."""
    if es_postgis():
        db.execute(
            text(
                f"UPDATE {tabla} SET geom = ST_GeomFromEWKT(:geom) "
                f"WHERE {id_column} = :id"
            ),
            {"geom": linea_wkt(coords), "id": fila_id},
        )
    else:
        db.execute(
            text(f"UPDATE {tabla} SET geom = :geom WHERE {id_column} = :id"),
            {"geom": linea_geojson(coords), "id": fila_id},
        )


def distancia_puntos_m(db, lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Distancia entre dos puntos: ST_Distance en PostGIS, haversine en SQLite."""
    if es_postgis():
        sql = text(
            """
            SELECT ST_Distance(
                ST_SetSRID(ST_MakePoint(:lng1, :lat1), 4326)::geography,
                ST_SetSRID(ST_MakePoint(:lng2, :lat2), 4326)::geography
            )
            """
        )
        return float(db.execute(sql, {"lat1": lat1, "lng1": lng1, "lat2": lat2, "lng2": lng2}).scalar() or 0.0)
    return haversine_m(lat1, lng1, lat2, lng2)


def geodesic_buffer_m(lat: float, lng: float, radio_m: float) -> tuple[float, float, float, float]:
    """Devuelve (lat_max, lat_min, lng_max, lng_min) aproximado del buffer.

    Se usa para filtrar por indice de caja en SQLite; en PostGIS se usa
    ST_DWithin directamente.
    """
    lat_delta = radio_m / 111320.0
    cos_lat = max(math.cos(math.radians(lat)), 1e-6)
    lng_delta = radio_m / (111320.0 * cos_lat)
    return (
        lat + lat_delta,
        lat - lat_delta,
        lng + lng_delta,
        lng - lng_delta,
    )
