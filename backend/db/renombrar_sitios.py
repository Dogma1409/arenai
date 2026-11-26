"""ArenAI · renombra la PK de `sitios` a los ids canonicos del catalogo final.

El catalogo del equipo renombro varios ids de la semilla (p.ej. `gran-malecon`
-> `gran-malecon-del-rio`). La tabla guarda el id original para no perder la
ocupacion historica, y la tabla `sitio_alias` guarda la equivalencia.

Este script aplica la equivalencia de una vez: renombra la PK y actualiza todas
las tablas que la referencian. Se puede correr las veces que haga falta: si ya
se aplico, no hace nada.

El orden importa: las FK son ON UPDATE NO ACTION, asi que primero se actualizan
las tablas hijas y despues la PK (o se desactivan los triggers un momento).
"""
from __future__ import annotations

import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE))

from sqlalchemy import text  # noqa: E402

from app.db import engine  # noqa: E402

# Tablas que referencian sitios.id (o sus alias)
TABLAS_HIJAS = [
    ("ocupacion", "sitio_id"),
    ("predicciones", "sitio_id"),
    ("evento_sitios", "sitio_id"),
    ("accesibilidad", "sitio_id"),
    ("alertas", "sitio_id"),
    ("alerta_estado", "sitio_id"),
    ("itinerario_items", "sitio_id"),
    ("itinerario_items", "reemplazo_de_sitio_id"),
    ("negocios", "sitio_id"),
    ("registro_vendedores", "sitio_id"),
    ("segmentos_ruta", "origen_id"),
    ("segmentos_ruta", "destino_id"),
]


def main() -> None:
    with engine.begin() as c:
        existe = c.execute(text("""
            SELECT count(*) FROM information_schema.tables
            WHERE table_schema='public' AND table_name='sitio_alias'
        """)).scalar()
        if not existe:
            print("no hay tabla sitio_alias: nada que renombrar.")
            return

        alias = c.execute(text("SELECT alias, sitio_id FROM sitio_alias ORDER BY alias")).fetchall()
        print(f"equivalencias a aplicar: {len(alias)}")
        if not alias:
            return

        # 1. desactivar los triggers de FK mientras se renombra la PK
        c.execute(text("SET session_replication_role = replica"))

        # 2. actualizar las tablas hijas con el id nuevo
        total = 0
        for tabla, col in TABLAS_HIJAS:
            try:
                n = 0
                for nuevo, viejo in alias:
                    r = c.execute(
                        text(f"UPDATE {tabla} SET {col} = :nuevo WHERE {col} = :viejo"),
                        {"nuevo": nuevo, "viejo": viejo},
                    )
                    n += r.rowcount
                if n:
                    print(f"  {tabla}.{col}: {n} filas")
                    total += n
            except Exception as exc:
                print(f"  {tabla}.{col}: {str(exc)[:70]}")

        # 3. renombrar la PK
        for nuevo, viejo in alias:
            c.execute(text("UPDATE sitios SET id = :nuevo WHERE id = :viejo"),
                      {"nuevo": nuevo, "viejo": viejo})
        print("  sitios: PK renombrada")

        # 4. reactivar los triggers
        c.execute(text("SET session_replication_role = origin"))

        # 5. la tabla alias ya cumplio su funcion
        c.execute(text("DROP TABLE IF EXISTS sitio_alias"))
        print("  sitio_alias eliminada")

        total_sitios = c.execute(text("SELECT count(*) FROM sitios")).scalar()
        print(f"  filas actualizadas en tablas hijas: {total}")
        print(f"TOTAL sitios: {total_sitios}")


if __name__ == "__main__":
    main()
