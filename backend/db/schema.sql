-- ArenAI · esquema de la base de datos (PostgreSQL + PostGIS)
-- Plan B (SQLite): lo crea SQLAlchemy automaticamente desde app/models.py.
--   La geometria se guarda como texto GeoJSON en lugar de geography(Point,4326).

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS categorias (
  id            varchar(20) PRIMARY KEY,
  nombre        varchar(60) NOT NULL,
  nombre_en     varchar(60) NOT NULL DEFAULT '',
  color_hex     char(7)     NOT NULL DEFAULT '#1D6FA3',
  icono         varchar(8)
);

CREATE TABLE IF NOT EXISTS sitios (
  id                varchar(60) PRIMARY KEY,
  nombre            varchar(160) NOT NULL,
  categoria_id      varchar(20) NOT NULL REFERENCES categorias(id),
  geom              geography(Point,4326) NOT NULL,
  lat               double precision NOT NULL,
  lng               double precision NOT NULL,
  direccion         varchar(200),
  municipio         varchar(60) DEFAULT 'Barranquilla',
  horario           varchar(120),
  tarifa            varchar(80),
  tarifa_cop        integer DEFAULT 0 CHECK (tarifa_cop >= 0),
  capacidad         integer NOT NULL CHECK (capacidad > 0),
  foto              varchar(200),
  negocios_cercanos text,
  fuente            varchar(200),
  verificar         boolean DEFAULT false,
  created_at        timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sitios_geom_idx ON sitios USING gist(geom);
CREATE INDEX IF NOT EXISTS sitios_cat_idx  ON sitios(categoria_id);

CREATE TABLE IF NOT EXISTS accesibilidad (
  sitio_id             varchar(60) PRIMARY KEY REFERENCES sitios(id) ON DELETE CASCADE,
  accesible            boolean NOT NULL DEFAULT false,
  rampas               boolean,
  banos_accesibles     boolean,
  ascensor             boolean,
  senalizacion_braille boolean,
  parqueadero_pmr      boolean,
  detalle              text
);

CREATE TABLE IF NOT EXISTS eventos (
  id                    varchar(60) PRIMARY KEY,
  nombre                varchar(160) NOT NULL,
  tipo                  varchar(30) NOT NULL,
  inicio                timestamptz NOT NULL,
  fin                   timestamptz NOT NULL,
  asistentes_estimados  integer,
  sitio_id              varchar(60),
  radio_influencia_m    integer,
  fuente                varchar(200),
  aproximado            boolean DEFAULT true,
  CHECK (fin > inicio)
);
CREATE INDEX IF NOT EXISTS eventos_inicio_idx ON eventos(inicio);

CREATE TABLE IF NOT EXISTS evento_sitios (
  evento_id  varchar(60) REFERENCES eventos(id) ON DELETE CASCADE,
  sitio_id   varchar(60) REFERENCES sitios(id) ON DELETE CASCADE,
  impacto    numeric(3,2) NOT NULL CHECK (impacto BETWEEN 0 AND 1.5),
  boost      numeric(3,2) NOT NULL DEFAULT 0.9,
  PRIMARY KEY (evento_id, sitio_id)
);

CREATE TABLE IF NOT EXISTS ocupacion (
  id         bigserial PRIMARY KEY,
  sitio_id   varchar(60) NOT NULL REFERENCES sitios(id) ON DELETE CASCADE,
  ts         timestamptz NOT NULL,
  visitantes integer NOT NULL CHECK (visitantes >= 0),
  fuente     varchar(30) DEFAULT 'sintetico',
  UNIQUE (sitio_id, ts)
);
CREATE INDEX IF NOT EXISTS ocupacion_sitio_ts_idx ON ocupacion(sitio_id, ts);

CREATE TABLE IF NOT EXISTS predicciones (
  id             bigserial PRIMARY KEY,
  sitio_id       varchar(60) NOT NULL REFERENCES sitios(id) ON DELETE CASCADE,
  ts_objetivo    timestamptz NOT NULL,
  escenario      varchar(30) NOT NULL DEFAULT 'base',
  visitantes_pred integer NOT NULL,
  ocupacion_pct  numeric(5,2) NOT NULL,
  estado         varchar(10) NOT NULL CHECK (estado IN ('verde','amarillo','rojo')),
  confianza      numeric(3,2),
  modelo_version varchar(30) NOT NULL DEFAULT 'xgb-v1',
  created_at     timestamptz DEFAULT now(),
  UNIQUE (sitio_id, ts_objetivo, escenario, modelo_version)
);

-- Anexo de David: cierres de vias por evento
CREATE TABLE IF NOT EXISTS cierres_via (
  id               varchar(60) PRIMARY KEY,
  evento_id        varchar(60) REFERENCES eventos(id) ON DELETE CASCADE,
  nombre_via       varchar(160) NOT NULL,
  geom             geometry(LineString,4326),
  inicio           timestamptz NOT NULL,
  fin              timestamptz NOT NULL,
  tipo             varchar(20) NOT NULL DEFAULT 'parcial'
                     CHECK (tipo IN ('total','parcial','contraflujo')),
  desvio_sugerido  text,
  fuente           text,
  aproximado       boolean DEFAULT true
);
CREATE INDEX IF NOT EXISTS cierres_geom_idx ON cierres_via USING gist(geom);
