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
| Respuestas del chat y del NL | reglas por palabras clave | "respuesta por reglas (simulado)" |
| Itinerarios | reglas de planificacion | "datos simulados" |
| Transcripcion de voz | mock | el boton de voz usa la Web Speech API real del navegador |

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
