"""ArenAI · motor de alertas (Fase 3).

Las alertas se derivan de la prediccion vigente (misma fuente que el mapa y los
KPIs, para que nunca se contradigan) y su estado de atencion se persiste en
la tabla `alertas`, de modo que "marcar atendida" sobreviva a la recarga.
"""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import AlertaEstado

# Entidades responsables por tipo de sitio, para que la accion recomendada
# tenga un destinatario claro (como en el kit de la Fase 3).
ENTIDADES = {
    "playa": ("transmetro", "Transmetro S.A.S."),
    "gastronomico": ("transmetro", "Transmetro S.A.S."),
    "carnaval": ("transito", "Secretaria de Transito"),
    "deportivo": ("transito", "Secretaria de Transito"),
    "cultural": ("cultura", "Secretaria de Cultura"),
    "natural": ("parques", "Secretaria de Medio Ambiente"),
    "artesanal": ("comercio", "Secretaria de Comercio"),
    "compras": ("comercio", "Secretaria de Comercio"),
}

ACCIONES_ROJO = {
    "playa": "Subir frecuencia de Transmetro en rutas hacia {sitio} (+50 % buses entre 16:00 y 22:00).",
    "gastronomico": "Activar control de acceso y desviar el flujo hacia sitios con capacidad disponible.",
    "carnaval": "Desviar transito y cerrar el carril hacia {sitio}; desplegar seguridad en el sector.",
    "deportivo": "Coordinar con la Policia y Transmetro el cierre perimetral de {sitio}.",
    "cultural": "Abrir el sitio alterno con capacidad y derivar visitantes con informacion en el punto de acceso.",
    "natural": "Limitar el ingreso por turnos y habilitar el parqueadero de reserva de {sitio}.",
    "artesanal": "Distribuir la oferta en {sitio} hacia talleres alternos para desconcentrar la zona.",
    "compras": "Activar plan de desvio de visitantes de {sitio} a comercios del sector con capacidad.",
}

ACCIONES_AMARILLO = {
    "playa": "Monitorear la ocupacion de {sitio} y preparar el desvio antes de llegar al umbral rojo.",
    "gastronomico": "Activar senalizacion preventiva y distribuir la informacion de capacidad en {sitio}.",
    "carnaval": "Preparar el plan de desvio de {sitio} y coordinar con Transmetro el refuerzo de rutas.",
    "deportivo": "Vigilar {sitio} y desplegar apoyo de seguridad en el acceso.",
    "cultural": "Informar capacidad disponible en {sitio} para que el flujo se redistribuya.",
    "natural": "Monitorear {sitio} y habilitar el acceso alternativo de parqueo.",
    "artesanal": "Coordinar con el sector comercial la distribucion de visitantes en {sitio}.",
    "compras": "Comunicar el nivel de ocupacion de {sitio} en los puntos de acceso.",
}


def _entidad(categoria: str) -> tuple[str, str]:
    return ENTIDADES.get(categoria, ("alcaldia", "Alcaldia de Barranquilla · Mobility"))


def _accion(nivel: str, categoria: str, sitio_nombre: str) -> str:
    tabla = ACCIONES_ROJO if nivel == "rojo" else ACCIONES_AMARILLO
    plantilla = tabla.get(categoria)
    if not plantilla:
        return (
            f"Activar control de acceso y desviar el flujo lejos de {sitio_nombre}."
            if nivel == "rojo"
            else f"Monitorear la ocupacion de {sitio_nombre} y preparar el desvio."
        )
    return plantilla.format(sitio=sitio_nombre)


def construir_alertas(
    filas: list[dict],
    sitios: list[dict],
    fecha: str,
    hora: int,
    escenario: str,
) -> list[dict]:
    """Genera las alertas desde la prediccion y les anexa el estado persistido."""
    por_id = {s["id"]: s for s in sitios}
    base: list[dict] = []
    por_sitio: dict[str, int] = {}

    for fila in filas:
        nivel = fila["estado"]
        if nivel not in ("rojo", "amarillo"):
            continue
        sitio = por_id.get(fila["sitio_id"])
        if not sitio:
            continue
        idx = por_sitio.get(fila["sitio_id"], 0)
        if idx >= 2:      # maximo 2 alertas por sitio (como en el mock)
            continue
        por_sitio[fila["sitio_id"]] = idx + 1

        categoria = sitio.get("categoria", "cultural")
        pct = round(fila["ocupacion_pct"], 1)
        if nivel == "rojo":
            mensaje = f"{sitio['nombre']} al {pct} % a las {hora:02d}:00 ({escenario}), supero su capacidad estimada."
        else:
            mensaje = f"{sitio['nombre']} al {pct} % a las {hora:02d}:00 ({escenario}), cerca del limite de capacidad."

        ent_cod, ent_nom = _entidad(categoria)
        base.append({
            "id": f"al-{fila['sitio_id']}-{idx}-{hora}",
            "sitio_id": fila["sitio_id"],
            "sitio_nombre": sitio["nombre"],
            "categoria": categoria,
            "nivel": nivel,
            "estado": "nueva",
            "prioridad": 1 if nivel == "rojo" else 2,
            "hora": hora,
            "fecha": fecha,
            "escenario": escenario,
            "ocupacion_pct": fila["ocupacion_pct"],
            "visitantes": fila["visitantes"],
            "capacidad": fila.get("capacidad"),
            "mensaje": mensaje,
            "accion": _accion(nivel, categoria, sitio["nombre"]),
            "entidad": ent_cod,
            "entidad_nombre": ent_nom,
            "simulado": True,
        })
    return base


def aplicar_estado(db: Session, alertas: list[dict]) -> list[dict]:
    """Cruza las alertas generadas con su estado persistido (nueva/atendida)."""
    if not alertas:
        return alertas
    ids = [a["id"] for a in alertas]
    filas = db.execute(select(AlertaEstado).where(AlertaEstado.id.in_(ids))).scalars().all()
    guardadas = {a.id: a for a in filas}
    for a in alertas:
        g = guardadas.get(a["id"])
        if g is not None:
            a["estado"] = g.estado
            a["atendida_por"] = g.atendida_por
            a["updated_at"] = g.updated_at.isoformat() if g.updated_at else None
    return alertas


def marcar_atendida(
    db: Session,
    alerta_id: str,
    atendida_por: str = "operador-demo",
    alerta: dict | None = None,
) -> dict:
    """Marca una alerta como atendida y la persiste.

    Si la alerta todavia no esta en la base (se acaba de generar), se crea con
    los datos que trae el motor, para que el PATCH no se pierda.
    """
    a = db.get(AlertaEstado, alerta_id)
    ahora = datetime.now(timezone.utc).replace(tzinfo=None)

    if a is None:
        if alerta is None:
            return {"id": alerta_id, "estado": "atendida", "persistida": False}
        a = AlertaEstado(
            id=alerta_id,
            fecha=alerta.get("fecha", "2026-11-26"),
            hora=int(alerta.get("hora", 18)),
            escenario=alerta.get("escenario", "base"),
            sitio_id=alerta.get("sitio_id"),
            nivel=alerta.get("nivel", "amarillo"),
            ocupacion_pct=float(alerta.get("ocupacion_pct", 0.0)),
        )
        db.add(a)

    a.estado = "atendida"
    a.atendida_por = atendida_por
    a.updated_at = ahora
    db.commit()
    return {
        "id": alerta_id,
        "estado": "atendida",
        "atendida_por": a.atendida_por,
        "updated_at": a.updated_at.isoformat() if a.updated_at else None,
        "persistida": True,
    }
