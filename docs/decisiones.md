# ArenAI · Decisiones (que es simulado, que es real)

## Resumen

En la **Fase 1 el front completo esta operativo con mocks**. Todas las cifras que se ven
en pantalla son **simuladas** y estan marcadas como tales. No hay backend, no hay claves,
no hay llamadas a modelos de IA. El mapa es real (OpenStreetMap via OpenFreeMap) y las
coordenadas de los sitios son reales (OSM/Nominatim).

## Identidad (correccion del usuario, 26-nov-2026)

La correccion de identidad del usuario (fuera de banda, durante la Fase 1) cambia el
prompt 0: **tema claro, no oscuro**. Esto replace lo que dicen el prompt 0 y la Fase 1
sobre fondo negro y paneles de vidrio.

| Token | Valor | Nota |
|---|---|---|
| `--fondo` | `#FBF8F1` | fondo de la app (antes `#0B0B0F`) |
| `--fondo-arena` | `#F3EBD6` | superficies secundarias |
| `--texto` | `#16161A` | texto principal (antes `#FFFFFF`) |
| `--suave` | `#4A4A52` | texto secundario |
| `--linea` | `#E4DCC6` | bordes (antes `#E4DCC6` como `--borde`) |
| `--rojo` | `#D62828` | Rojo Barranquilla |
| `--amarillo` | `#F4C430` | Amarillo Sol |
| `--verde` | `#2A9D4B` | Verde Caribe |
| `--azul` | `#1D6FA3` | Azul Magdalena |
| `--arena` | `#E9D8A6` | acentos y chips |

Consecuencias tecnicas:

- El header es blanco, no negro. El logo "ArenAI" va en `#16161A` con "AI" en `#F4C430`.
- Sin `backdrop-filter`: los paneles son solidos, no vidrio.
- El mapa usa el estilo **claro** `positron` de OpenFreeMap (plan B: `liberty`).
- Los textos de deck.gl van en `#16161A` (antes blancos) para leerse sobre el mapa claro.
- El modo accesible sigue siendo alto contraste, pero **sobre fondo claro**: bordes
  `#16161A` de 2 px, botones de 44 px, fuente +25 %.
- `body` y las superficies ya no usan `rgba(11,11,15,...)` en ningun lado.

El favicon y el logo SVG conservaron la base oscura del kit (`arenai_favicon.svg`): son
archivos oficiales de marca y viven en el navegador, no en la interfaz.

## Semforo de ocupacion

Umbrales del kit (`ArenAI_kit/identidad/paleta.md`), no inventados:

| Estado | Umbral | Color |
|---|---|---|
| Verde | < 60 % | `#2A9D4B` |
| Amarillo | 60-85 % | `#F4C430` |
| Rojo | > 85 % | `#D62828` |

En el codigo `ocupacion_pct` es una **razon** (1.0 = 100 %), por eso los umbrales son
0.60 y 0.85 y no 60 y 85.

## Que es REAL

| Dato | Fuente | Confianza |
|---|---|---|
| Mapa base (calles, edificios 3D, agua) | OpenFreeMap / OpenStreetMap | real |
| Coordenadas de los 26 sitios | OSM/Nominatim, 26-nov-2026 | alta; 5 marcados `verificar: true` |
| Nombres, direcciones, horarios | OSM + sitio oficial | referencia |
| Montserrat 400/500/600/700 | `ArenAI_kit/identidad/fonts/` (self-hosted) | real |
| Trazado de rutas peatonales | OSRM peatonal, routing.openstreetmap.de | real |

Las coordenadas son **aproximadas** (error estimado de 200-400 m): alcanzan para un
mapa de ciudad, no para señalizacion vial.

## Que es SIMULADO (todo marcado en pantalla)

| Dato | Como se calcula | Etiqueta en pantalla |
|---|---|---|
| Visitantes por sitio y hora | curva base por categoria x factor del sitio x factor del dia | "datos simulados" en el chip del header, en cada panel y en la prediccion |
| Ocupacion y estado del semaforo | derivado de los visitantes | idem |
| Alertas y acciones recomendadas | reglas sobre el estado (rojo + evento, playa, etc.) | "datos simulados" en el titulo del bloque |
| KPIs de la Alcaldia | agregados de la prediccion | idem |
| Puntaje de seguridad de rutas | 1-5 por zona, cargado a mano | **"aproximado · fuentes públicas"** (no "simulado": es una lectura cualitativa, no un dato de sensor) |
| Paradas de Transmetro y parqueaderos | coordenadas aproximadas | "verificar: true" en el dato |
| Negocios informales (61) | generados con `simulado: true` | "simulado" en el bloque y en cada ficha |
| Puntos de reciclaje (11) | generados con `simulado: true` | idem |
| Respuestas del chat y del NL | MiniMax si hay clave en `.env`; si no, reglas | chip de datos simulados; el prompt no sale al front |
| Itinerarios | reglas de planificacion | "datos simulados" |
| Transcripcion de voz | Web Speech API (Chrome, es-CO / en-US) | texto en vivo en el chat |
| Voz del agente | MiniMax T2A en el backend; a los 6 s o si falla, `speechSynthesis` | claves solo en `backend/.env` |

### Por que la seguridad NO dice "simulado"

El puntaje 1-5 por zona no es un dato inventado para el demo: es una lectura cualitativa
a partir de informacion publica (reportes de prensa). Se etiqueta **"aproximado ·
fuentes públicas"** para no confundirlo con una medicion de sensor. En Fase 2 el
backend debe completar esa tabla con zona, radio, puntaje, nota y fuente.

## Fuentes del caso motivador

- **Banderazo Boca Juniors, Gran Malecón, 21-nov-2026.** El Heraldo reporto que miles
  de hinchas de Boca Juniors se tomaron el Gran Malecón. Ese caso es el hilo del demo:
  el sistema debe anticipar que a las 18:00 el Malecón sale en rojo y proponer sitios
  alternos en verde mas la orden a Transmetro.
- Cifras citadas en la landing (no se usan como dato operativo, solo como contexto):
  +34 millones de visitas acumuladas al Gran Malecón (Alcaldía, abril 2025);
  +1,6 millones de visitantes a Barranquilla en 2025 (Asocapitales);
  49,5 % de informalidad laboral (DANE GEIH, feb-abr 2025);
  1.334.509 habitantes (DANE, 2024).

## Decisiones tecnicas

**Sin claves, sin build.** HTML + CSS + JS con modulos ES nativos. CDN: MapLibre GL JS
4.7.1, deck.gl 9.0.30, Chart.js 4.4.3. Fuentes Montserrat self-hosted (8 .woff2), sin
Google Fonts.

**Mapa.** Estilo claro `positron` de OpenFreeMap (sin clave). Los edificios 3D se
agregan como capa `fill-extrusion` propia sobre el `source-layer` `building` del estilo
(color `#CFC7B0`, 72 % de opacidad). Plan B: raster OSM (`tile.openstreetmap.org`),
que pierde los edificios 3D pero conserva las columnas de deck.gl.

**deck.gl.** `MapboxOverlay` con `interleaved: true`; si falla, se reintenta con
`interleaved: false`. Capas: `seguridad`, `base-sitios`, `ocupacion` (ColumnLayer), 
`nombres` (TextLayer), `rutas` (PathLayer), `desvios` (ArcLayer) y las capas
opcionales `informal`, `reciclaje`, `transmetro`, `parqueaderos`.

**Inicializacion del mapa.** El evento `load` de MapLibre no siempre dispara si una
fuente del estilo falla, asi que la inicializacion de deck.gl engancha `style.load`,
`load` e `idle`, mas un respaldo por tiempo a los 2,5 s. Sin esto el mapa se quedaba
en blanco.

**Rotulos con tildes.** deck.gl avisa `Missing character` porque su atlas por defecto
no trae `á é í ó ú ñ`. Se declara `characterSet` explicito en el TextLayer.

**Sin claves en el front.** `grep -rniE "api_key|gsk_|AIza|sk-"` sobre `frontend/`
no encuentra nada. Cuando exista el backend, la clave vivira en `backend/.env`
(ya esta en `.gitignore`).

**Datos de delitos: no se procesan.** El prompt 0 lo prohibe. El puntaje de seguridad
es aproximado y manual.

## Variables de entorno y plan B de base de datos (preparado 26-nov-2026)

`backend/.env.example` va al repositorio; `backend/.env` **no** (esta en `.gitignore`
por los patrones `.env` y `*.env`, con la excepcion `!.env.example`).

| Variable | Valor por defecto | Para que sirve |
|---|---|---|
| `DATABASE_URL` | vacio | cadena de conexion; vacio = plan B SQLite |
| `LLM_PROVIDER` | `groq` | `groq` o `gemini` |
| `GROQ_API_KEY` | vacia | clave de Groq (LLM y Whisper) |
| `GEMINI_API_KEY` | vacia | clave de Gemini (alterno) |
| `LLM_MODEL` | `llama-3.3-70b-versatile` | modelo de chat; verificar el nombre vigente en la consola del proveedor |
| `CORS_ORIGINS` | `http://localhost:5173` | origenes permitidos por el backend |

**Regla del plan B.** Si `DATABASE_URL` queda **vacia**, la app debe arrancar con
**SQLite** usando `sqlite:///./arenai.db`, guardando `lat`/`lng` como columnas numericas
normales y calculando la distancia con haversine en Python. El repositorio debe
exponer la misma interfaz en los dos casos, para que el front no cambie.

La interfaz se implementa sobre **SQLAlchemy 2** con `GeoAlchemy2` cuando la
base es PostGIS; para el plan B de SQLite se usa el tipo `Geometry` de GeoAlchemy2
sobre una columna `Geometry`, que permite migrar a PostGIS despues sin tocar el codigo
de la aplicacion. Si la version de SQLite del entorno no trae soporte espacial,
se recurre a columnas `lat`/`lng` planas y la distancia se calcula en Python con
haversine, tal como indica el prompt 0.

Orden de preferencia:

1. `DATABASE_URL` con **PostgreSQL + PostGIS** (imagen Docker `postgis/postgis:16-3.4`).
2. `DATABASE_URL` vacia o sin PostGIS disponible -> **SQLite** (`sqlite:///./arenai.db`).

El mensaje de arranque del backend debe decir en cual de los dos esta corriendo, para
que nadie confunda una base de datos de demostracion con una de produccion.

Las claves se rellenan **en local** por quien tenga la cuenta. No viajan por chat,
no se escriben en el repositorio y no se imprimen en los logs.

## Estructura

```
frontend/
  index.html          una sola pagina con las tres vistas
  css/arenai.css      tokens de identidad + layout + modo accesible
  js/config.js        USE_MOCKS, API_BASE, MOCK_OVERRIDES, CATEGORIAS, umbrales
  js/api.js           UNICA puerta de datos (mock o backend)
  js/mocks.js         implementaciones mock con el mismo contrato
  js/state.js         estado global con listeners
  js/map.js           MapLibre + deck.gl
  js/panel.js         filtros, lista, ficha del sitio
  js/prediccion.js    slider de hora, escenario, banner
  js/alcaldia.js      KPIs, graficas, alertas, NL, export CSV
  js/agente.js        itinerario + chat
  js/rutas.js         rutas a pie
  js/voz.js           Web Speech API
  js/i18n.js          diccionario ES/EN
  js/main.js          arranque
  data/               sitios, eventos, zonas_seguridad, transporte, negocios, reciclaje
  fonts/              Montserrat 400/500/600/700 (latin + latin-ext)
  img/                logo.svg, favicon.svg, sitios/placeholder.svg
docs/
  api.md              contrato de endpoints (guia del backend)
  decisiones.md       este documento
_viejo/               prototipo Three.js abandonado, conservado como referencia
```

## Pendiente para las fases siguientes

- **Fase 2:** backend FastAPI + `/prediccion` real + modelo (XGBoost/Prophet).
- **Fase 3:** `/alertas`, `/kpis`, `/nl` con LLM (Groq o Gemini).
- **Fase 4:** `/agente/itinerario`, `/agente/chat`, `/rutas`.
- **Fase 5:** voz por Whisper, capa ES/EN completa, inclusion y reciclaje.

En todas las fases el front solo cambia `config.js` (`USE_MOCKS = false` y
`MOCK_OVERRIDES` por funcion). La interfaz no se toca.

---

## Fase 2 · backend con PostGIS (26-nov-2026)

La Fase 2 queda operativa contra **PostgreSQL + PostGIS en Supabase**, con el
Session Pooler IPv4 (la conexion directa de Supabase es solo IPv6).

### Base de datos

| Aspecto | Decision |
|---|---|
| URL | `DATABASE_URL` en `backend/.env` (ignorado por git). Session Pooler IPv4. |
| Extension | `CREATE EXTENSION IF NOT EXISTS postgis;` (ya activa, v3.3) |
| `geom` | `geography(Point,4326)` en `sitios`; `geography(LineString,4326)` en `cierres_via` |
| Plan B | Si `DATABASE_URL` esta vacia: SQLite `sqlite:///./arenai.db` (plan B documentado, no activo) |

El tipo de la columna `geom` se abstrae con `PuntoGeo` / `LineaGeo` en
`app/models.py` (TypeDecorator): en PostGIS es `geography`, en SQLite es texto
GeoJSON. El seed escribe EWKT en PostGIS y GeoJSON en SQLite, con la misma funcion.

`services/geo.py` centraliza la diferencia geoespacial: `haversine_m`,
`distancia_puntos_m` (ST_Distance en PostGIS, haversine en SQLite) y
`geodesic_buffer_m`.

### El contrato de ocupacion (porcentaje vs razon)

Este es el punto que mas se confunde, asi que queda explicito:

- **Backend, base y prompts**: `ocupacion_pct` es un **PORCENTAJE**. `118.0` = 118 % de capacidad.
- **Semaforo, Alcaldía y base**: usan ese valor percentage.
  Umbrales: verde `< 60`, amarillo `60-85`, rojo `> 85`.
- **`frontend/js/api.js`**: divide entre 100 en `aRazon()`, para que el front
  siga recibiendo la **razon** (`1.18`) y **no se toque nada visual**.

```js
// frontend/js/api.js
function aRazon(r) { /* ocupacion_pct 118.0 -> 1.18 */ }
```

### Rendimiento contra el pooler remoto

El Session Pooler de Supabase esta en otra region: **abrir una conexion nueva
tarda ~16 s** y cada query paga ~0.5-2 s. Sin ajustes, el front colgaba. Se
resolvio asi:

| Ajuste | Donde | Efecto |
|---|---|---|
| `connect_timeout=30` | `app/db.py` | la conexion lenta no se corta |
| `pool_size=5`, `max_overflow=10`, `pool_recycle=300` | `app/db.py` | conexiones reutilizables |
| Pre-calentado del pool al arrancar | `app/main.py` | el primer request no paga los 16 s |
| Cache 60 s de sitios, eventos, impactos y cierres | `app/routers/*` | el catalogo no se re-consulta en cada carga |
| `/eventos` sin N+1 (1 query de `evento_sitios`, 1 de `sitios`) | `app/routers/eventos.py` | 9 eventos = 3 queries, no 20 |
| `/health` con cache de 30 s | `app/main.py` | el conteo de 227k filas no se repite |

Medido: `/eventos` paso de **19,9 s a 0,002 s** en caliente; `/sitios` de 3,4 s a
0,002 s; `/prediccion` de 6,9 s a 0,04 s.

### Datetimes con timezone

Postgres devuelve los `DateTime` con tz y los limites calculados en Python son
naive. Compararlos lanzaba `TypeError: can't compare offset-naive and offset-aware
datetimes`. El helper `_naive()` en `app/routers/eventos.py` normaliza antes de
comparar.

### Modelo

- XGBoost 3.4.1, entrenado con `app/ml/entrenar.py` sobre **227.760 filas**
  sinteticas (2025-12-01 a 2026-11-30, 26 sitios, 63 eventos).
- Corte temporal: train hasta 2026-10-31, test despues (sin fuga de tiempo).
- **MAE 140,04 · MAPE 17,34 % · precision del semaforo 94,62 %.**
-Las caracteristicas mas importantes: `lag_24h` (0,58), `cat_deportivo` (0,23), `lag_168h` (0,11).

El modelo se guarda en `app/ml/modelo_xgb.json` (versionado) y las metricas en
`app/ml/metricas.json`. El CSV de 11 MB y el encoder son regenerables y van
ignorados por git.

### Endpoints

Los 9 del prompt oficial, todos en 200:

```
GET  /api/health                  GET  /api/eventos
GET  /api/sitios                  GET  /api/cierres
GET  /api/sitios/{id}             GET  /api/modelo/metricas
GET  /api/prediccion              POST /api/escenarios/simular
GET  /api/prediccion/serie        GET  /api/categorias
```

Mas dos de la Fase 3 adelantados para que el panel de la Alcaldia no se
contradiga con el mapa:

```
GET  /api/kpis                    GET  /api/alertas
```

`/kpis` y `/alertas` se derivan de la **misma prediccion** que pinta el mapa,
por eso el panel y el mapa nunca muestran numeros distintos.

### Front: que sigue en mock

`config.js` decide por funcion. Con el backend arriba, el front consume datos
reales de: sitios, prediccion, serie, eventos, cierres, metricas del modelo,
KPIs y alertas. Siguen en mock (Fases 3-5): `preguntarNL`, `planearItinerario`,
`chatAgente`, `getRuta`, `getNegocios`, `getReciclaje`, `transcribir`.

El timeout del cliente se subio de 3 s a 15 s (`API_TIMEOUT_MS`) porque el
primer request paga el pool de Postgres.
