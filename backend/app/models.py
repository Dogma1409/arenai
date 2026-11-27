"""ArenAI · modelos SQLAlchemy (Fase 2).

`geom` es una columna de texto: en PostGIS se usa `geography(Point,4326)`
(via el DDL de `db/schema.sql`) y en SQLite se guarda el GeoJSON. Para que
el codigo de la aplicacion sea igual en los dos casos, aqui la geometria
se maneja con `servicios/geo.py`.
"""
from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import TypeDecorator

from .db import Base


class PuntoGeo(TypeDecorator):
    """Columna de geometria que se adapta al motor.

    En PostgreSQL/PostGIS es `geography(Point,4326)` y se le pasan cadenas WKT
    (`SRID=4326;POINT(lng lat)`). En SQLite (plan B) es texto con GeoJSON.
    """
    impl = Text
    cache_ok = True
    spatial_index = False   # geoalchemy2 lo exige paraGeography

    def load_dialect_impl(self, dialect):
        if dialect.name == "postgresql":
            from geoalchemy2 import Geography

            return dialect.type_descriptor(
                Geography(geometry_type="POINT", srid=4326, spatial_index=False, dimension=2)
            )
        return dialect.type_descriptor(Text())

    def process_bind_param(self, value, dialect):
        return value


class LineaGeo(TypeDecorator):
    """Columna de geometria lineal: `geography`/`geometry(LineString,4326)` en PostGIS, GeoJSON en SQLite."""
    impl = Text
    cache_ok = True
    spatial_index = False

    def load_dialect_impl(self, dialect):
        if dialect.name == "postgresql":
            from geoalchemy2 import Geometry

            return dialect.type_descriptor(
                Geometry(geometry_type="LINESTRING", srid=4326, spatial_index=False, dimension=2)
            )
        return dialect.type_descriptor(Text())

    def process_bind_param(self, value, dialect):
        return value


class Categoria(Base):
    __tablename__ = "categorias"

    id: Mapped[str] = mapped_column(String(20), primary_key=True)
    nombre: Mapped[str] = mapped_column(String(60), nullable=False)
    nombre_en: Mapped[str] = mapped_column(String(60), nullable=False, default="")
    color_hex: Mapped[str] = mapped_column(String(7), nullable=False, default="#1D6FA3")
    icono: Mapped[str] = mapped_column(String(8), nullable=True)

    sitios: Mapped[list["Sitio"]] = relationship(back_populates="categoria")


class Sitio(Base):
    __tablename__ = "sitios"
    __table_args__ = (
        CheckConstraint("capacidad > 0", name="ck_sitios_capacidad"),
        CheckConstraint("tarifa_cop >= 0", name="ck_sitios_tarifa"),
    )

    id: Mapped[str] = mapped_column(String(60), primary_key=True)
    nombre: Mapped[str] = mapped_column(String(160), nullable=False)
    categoria_id: Mapped[str] = mapped_column(
        String(20), ForeignKey("categorias.id"), nullable=False
    )
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    lng: Mapped[float] = mapped_column(Float, nullable=False)
    geom: Mapped[str | None] = mapped_column(PuntoGeo, nullable=True)
    direccion: Mapped[str | None] = mapped_column(String(200), nullable=True)
    municipio: Mapped[str] = mapped_column(String(60), default="Barranquilla")
    horario: Mapped[str | None] = mapped_column(String(120), nullable=True)
    tarifa: Mapped[str | None] = mapped_column(String(80), nullable=True)
    tarifa_cop: Mapped[int] = mapped_column(Integer, default=0)
    capacidad: Mapped[int] = mapped_column(Integer, nullable=False)
    foto: Mapped[str | None] = mapped_column(String(200), nullable=True)
    negocios_cercanos: Mapped[str | None] = mapped_column(Text, nullable=True)
    fuente: Mapped[str | None] = mapped_column(String(200), nullable=True)
    verificar: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[DateTime] = mapped_column(DateTime, server_default=func.now())

    categoria: Mapped[Categoria] = relationship(back_populates="sitios")
    accesibilidad: Mapped["Accesibilidad"] = relationship(
        back_populates="sitio", uselist=False, cascade="all, delete-orphan"
    )


class Accesibilidad(Base):
    __tablename__ = "accesibilidad"

    sitio_id: Mapped[str] = mapped_column(
        String(60), ForeignKey("sitios.id", ondelete="CASCADE"), primary_key=True
    )
    accesible: Mapped[bool] = mapped_column(Boolean, default=False)
    rampas: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    banos_accesibles: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    ascensor: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    senalizacion_braille: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    parqueadero_pmr: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    detalle: Mapped[str | None] = mapped_column(Text, nullable=True)

    sitio: Mapped[Sitio] = relationship(back_populates="accesibilidad")


class Evento(Base):
    __tablename__ = "eventos"
    __table_args__ = (CheckConstraint("fin > inicio", name="ck_eventos_rango"),)

    id: Mapped[str] = mapped_column(String(60), primary_key=True)
    nombre: Mapped[str] = mapped_column(String(160), nullable=False)
    tipo: Mapped[str] = mapped_column(String(30), nullable=False)
    inicio: Mapped[DateTime] = mapped_column(DateTime, nullable=False)
    fin: Mapped[DateTime] = mapped_column(DateTime, nullable=False)
    asistentes_estimados: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sitio_id: Mapped[str | None] = mapped_column(String(60), nullable=True)
    radio_influencia_m: Mapped[int | None] = mapped_column(Integer, nullable=True)
    fuente: Mapped[str | None] = mapped_column(String(200), nullable=True)
    aproximado: Mapped[bool] = mapped_column(Boolean, default=True)

    sitios_impactados: Mapped[list["EventoSitio"]] = relationship(
        back_populates="evento", cascade="all, delete-orphan"
    )
    cierres: Mapped[list["CierreVia"]] = relationship(
        back_populates="evento", cascade="all, delete-orphan"
    )


class EventoSitio(Base):
    __tablename__ = "evento_sitios"
    __table_args__ = (
        CheckConstraint("impacto BETWEEN 0 AND 1.5", name="ck_impacto_rango"),
        UniqueConstraint("evento_id", "sitio_id", name="uq_evento_sitio"),
    )

    evento_id: Mapped[str] = mapped_column(
        String(60), ForeignKey("eventos.id", ondelete="CASCADE"), primary_key=True
    )
    sitio_id: Mapped[str] = mapped_column(
        String(60), ForeignKey("sitios.id", ondelete="CASCADE"), primary_key=True
    )
    impacto: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    boost: Mapped[float] = mapped_column(Float, nullable=False, default=0.9)

    evento: Mapped[Evento] = relationship(back_populates="sitios_impactados")


class Ocupacion(Base):
    __tablename__ = "ocupacion"
    __table_args__ = (
        CheckConstraint("visitantes >= 0", name="ck_ocupacion_visitantes"),
        UniqueConstraint("sitio_id", "ts", name="uq_ocupacion_sitio_ts"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sitio_id: Mapped[str] = mapped_column(
        String(60), ForeignKey("sitios.id", ondelete="CASCADE"), nullable=False
    )
    ts: Mapped[DateTime] = mapped_column(DateTime, nullable=False)
    visitantes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    fuente: Mapped[str] = mapped_column(String(30), default="sintetico")


class Prediccion(Base):
    __tablename__ = "predicciones"
    __table_args__ = (
        UniqueConstraint(
            "sitio_id", "ts_objetivo", "escenario", "modelo_version", name="uq_prediccion"
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sitio_id: Mapped[str] = mapped_column(
        String(60), ForeignKey("sitios.id", ondelete="CASCADE"), nullable=False
    )
    ts_objetivo: Mapped[DateTime] = mapped_column(DateTime, nullable=False)
    escenario: Mapped[str] = mapped_column(String(30), default="base")
    visitantes_pred: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    ocupacion_pct: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    estado: Mapped[str] = mapped_column(String(10), nullable=False, default="verde")
    confianza: Mapped[float | None] = mapped_column(Float, nullable=True)
    modelo_version: Mapped[str] = mapped_column(String(30), nullable=False, default="xgb-v1")
    created_at: Mapped[DateTime] = mapped_column(DateTime, server_default=func.now())


class Alerta(Base):
    """Alerta del motor de la Fase 3.

    El schema de `alertas` ya existe en la base (creado por el seed del kit
    oficial): `id` es bigint y `regla_id` es integer. El motor de alertas
    (services/alertas.py) genera ids logicos y los persiste en una tabla
    propia para no depender de esas columnas.
    """

    __tablename__ = "alertas"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sitio_id: Mapped[str | None] = mapped_column(String(60), nullable=True)
    regla_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    entidad_id: Mapped[str | None] = mapped_column(String(60), nullable=True)
    ts_objetivo: Mapped[DateTime | None] = mapped_column(DateTime, nullable=True)
    escenario: Mapped[str] = mapped_column(String(30), default="base")
    nivel: Mapped[str] = mapped_column(String(10), nullable=False, default="amarillo")
    ocupacion_pct: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    mensaje: Mapped[str | None] = mapped_column(Text, nullable=True)
    accion: Mapped[str | None] = mapped_column(Text, nullable=True)
    estado: Mapped[str] = mapped_column(String(20), nullable=False, default="nueva")
    atendida_por: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[DateTime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[DateTime | None] = mapped_column(DateTime, nullable=True)


class AlertaEstado(Base):
    """Estado de atencion de las alertas del motor, con clave logica.

    La tabla `alertas` del kit oficial tiene `id` bigint, asi que el estado
    "atendida" se guarda aparte, indexado por el id logico que produce el
    motor (`al-<sitio>-<n>-<hora>`).
    """

    __tablename__ = "alerta_estado"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    fecha: Mapped[str] = mapped_column(String(10), nullable=False, default="2026-11-26")
    hora: Mapped[int] = mapped_column(Integer, nullable=False, default=18)
    escenario: Mapped[str] = mapped_column(String(30), nullable=False, default="base")
    sitio_id: Mapped[str | None] = mapped_column(String(60), nullable=True)
    nivel: Mapped[str] = mapped_column(String(10), nullable=False, default="amarillo")
    ocupacion_pct: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    estado: Mapped[str] = mapped_column(String(20), nullable=False, default="nueva")
    atendida_por: Mapped[str | None] = mapped_column(String(80), nullable=True)
    updated_at: Mapped[DateTime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[DateTime] = mapped_column(DateTime, server_default=func.now())


class CierreVia(Base):
    """Cierre de vias por evento (anexo de David)."""

    __tablename__ = "cierres_via"

    id: Mapped[str] = mapped_column(String(60), primary_key=True)
    evento_id: Mapped[str | None] = mapped_column(
        String(60), ForeignKey("eventos.id", ondelete="CASCADE"), nullable=True
    )
    nombre_via: Mapped[str] = mapped_column(String(160), nullable=False)
    geom: Mapped[str | None] = mapped_column(LineaGeo, nullable=True)  # LineString
    inicio: Mapped[DateTime] = mapped_column(DateTime, nullable=False)
    fin: Mapped[DateTime] = mapped_column(DateTime, nullable=False)
    tipo: Mapped[str] = mapped_column(String(20), nullable=False, default="parcial")
    desvio_sugerido: Mapped[str | None] = mapped_column(Text, nullable=True)
    fuente: Mapped[str | None] = mapped_column(String(200), nullable=True)
    aproximado: Mapped[bool] = mapped_column(Boolean, default=True)

    evento: Mapped[Evento | None] = relationship(back_populates="cierres")


class Voz(Base):
    """Opinion de un turista. Solo texto YA anonimizado."""

    __tablename__ = "voces"
    __table_args__ = (
        CheckConstraint("hora BETWEEN 0 AND 23", name="ck_voces_hora"),
        CheckConstraint(
            "tono IN ('positivo', 'neutral', 'negativo')",
            name="ck_voces_tono",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    texto_anonimizado: Mapped[str] = mapped_column(String(500), nullable=False)
    tema: Mapped[str] = mapped_column(String(40), nullable=False, default="otro")
    tono: Mapped[str] = mapped_column(String(20), nullable=False, default="neutral")
    sitio: Mapped[str | None] = mapped_column(String(80), nullable=True)
    zona: Mapped[str | None] = mapped_column(String(80), nullable=True)
    hora: Mapped[int] = mapped_column(Integer, nullable=False, default=18)
    fecha: Mapped[str] = mapped_column(String(10), nullable=False, default="2026-11-26")
