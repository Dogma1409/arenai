"""ArenAI · esquemas Pydantic de respuesta.

Los nombres de campo son EXACTAMENTE los de los mocks de la Fase 1
(ver `docs/api.md`). `ocupacion_pct` es un PORCENTAJE (118.0 = 118 %),
que es el contrato oficial del backend; el front divide entre 100 en
`js/api.js` para trabajar internamente con la razon.
"""
from pydantic import BaseModel, Field


class SitioOut(BaseModel):
    id: str
    nombre: str
    categoria: str
    lat: float
    lng: float
    direccion: str | None = None
    horario: str | None = None
    tarifa: str | None = None
    tarifa_cop: int = 0
    capacidad: int
    accesible: bool = False
    accesible_detalle: str | None = None
    foto: str | None = None
    negocios_cercanos: str | None = None
    fuente: str | None = None
    verificar: bool = False


class SitiosOut(BaseModel):
    sitios: list[SitioOut]


class PrediccionSitioOut(BaseModel):
    sitio_id: str
    visitantes: int
    capacidad: int
    ocupacion_pct: float = Field(description="Porcentaje: 118.0 = 118 % de la capacidad")
    estado: str
    confianza: float | None = None


class PrediccionOut(BaseModel):
    fecha: str
    hora: int
    escenario: str
    simulado: bool = True
    modelo: str | None = None
    sitios: list[PrediccionSitioOut]
    alternativas: dict[str, list[str]] = Field(default_factory=dict)


class SeriePuntoOut(BaseModel):
    hora: int
    visitantes: int
    ocupacion_pct: float
    estado: str


class SerieOut(BaseModel):
    sitio_id: str
    fecha: str
    escenario: str
    puntos: list[SeriePuntoOut]


class EventoImpactoOut(BaseModel):
    sitio_id: str
    impacto: float


class EventoOut(BaseModel):
    id: str
    nombre: str
    tipo: str
    inicio: str
    fin: str
    fecha: str | None = None
    hora_inicio: int | None = None
    hora_fin: int | None = None
    asistentes_estimados: int | None = None
    sitio_id: str | None = None
    sitio_nombre: str | None = None
    lat: float | None = None
    lng: float | None = None
    radio_influencia_m: int | None = None
    impacto: str | None = Field(default=None, description="verde | amarillo | rojo")
    aproximado: bool = True
    sitios_impactados: list[EventoImpactoOut] = Field(default_factory=list)


class EventosOut(BaseModel):
    eventos: list[EventoOut]


class HealthOut(BaseModel):
    ok: bool
    db: str
    modelo: str | None = None
    sitios: int = 0
    ocupacion: int = 0


class KpisOut(BaseModel):
    visitantes_estimados: int
    sitios_rojo: int
    sitios_amarillo: int
    ocupacion_promedio_pct: float
    alertas_activas: int
    simulado: bool = True


class SimularRequest(BaseModel):
    fecha: str
    hora: int = Field(ge=0, le=23)
    evento: dict | None = None


class MensajeDesvio(BaseModel):
    mensaje_desvio: str | None = None
