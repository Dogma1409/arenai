# ArenAI · Contrato de API

Este documento es la guía del backend. **El contrato no cambia**: las fases 3-5 solo
cambian lo que hay detrás de `js/api.js`. Las respuestas JSON del backend deben ser
**identicas** a las de los mocks, con una excepcion documentada: `ocupacion_pct`.

- Front: `frontend/js/api.js` (unica puerta de datos)
- Mocks: `frontend/js/mocks.js`
- Configuracion: `frontend/js/config.js` (`USE_MOCKS`, `API_BASE`, `MOCK_OVERRIDES`)
- Base: `API_BASE = "http://localhost:8000/api"`

**Estado (26-nov-2026):** la Fase 2 esta implementada y verificada contra PostGIS.
Los 9 endpoints oficiales responden 200, mas `/api/kpis` y `/api/alertas`.

---

## La excepcion: `ocupacion_pct` es PORCENTAJE en la API

Este es el punto mas importante del contrato y donde mas se confunde.

| Capa | Que recibe | Ejemplo |
|---|---|---|
| **Backend / API / base de datos** | **PORCENTAJE** | `118.0` = 118 % de la capacidad |
| **Semaforo** (verde/amarillo/rojo) | porcentaje | `118.0 > 85` -> rojo |
| **Alcaldia (KPIs, alertas)** | porcentaje | se compara con 60 y 85 |
| **`frontend/js/api.js`** | **razon** (divide entre 100) | `118.0 / 100 = 1.18` |

```js
// frontend/js/api.js
function aRazon(r) {
  // el backend manda porcentaje (118.0 = 118 %); el front trabaja con razon (1.18)
  ...
}
```

El front **no cambia nada visual**: los umbrales del semaforo (`UMBRAL_VERDE = 0.60`,
`UMBRAL_ROJO = 0.85` en `config.js`) siguen siendo los mismos. Solo cambia la
representacion en el limite API -> front.

Los endpoints que devuelven ocupacion y **no** pasan por `aRazon()` son los que el
front consume ya normalizados: `/api/kpis` (devuelve `ocupacion_promedio_pct` en razon)
y `/api/alertas` (devuelve el estado ya clasificado en `nivel`).

---

## Reglas de conmutacion

```js
export const USE_MOCKS = true;                              // fallback global
export const MOCK_OVERRIDES = { getPrediccion: false };     // opt-in por funcion
```

`api.js` decide por funcion:

1. Si `MOCK_OVERRIDES` tiene la funcion -> usa su valor (`false` = backend, `true` = mock).
2. Si no esta en `MOCK_OVERRIDES` -> aplica `USE_MOCKS`.
3. Si el backend falla o tarda mas de `API_TIMEOUT_MS` (15 s) -> cae al mock y emite
   el evento `arenai:offline`, que muestra el aviso "modo sin conexion · datos simulados".

> **Nota:** en la Fase 1 la precedencia era al reves (`USE_MOCKS` primero). Se cambio en
> la Fase 2 para poder activar endpoint por endpoint sin apagar el resto.

---

## 1. `getSitios({ categorias, accesible })`

`GET /api/sitios?categorias=playa,cultural&accesible=true`

```json
{
  "sitios": [
    {
      "id": "gran-malecon",
      "nombre": "Gran Malecon del Rio",
      "categoria": "natural",
      "lat": 11.0063,
      "lng": -74.7785,
      "direccion": "Via 40, Localidad Norte-Centro Historico",
      "horario": "24 h (zonas comerciales 9:00-23:00)",
      "tarifa": "Gratis",
      "tarifa_cop": 0,
      "capacidad": 30000,
      "accesible": true,
      "accesible_detalle": "Rampas, senderos planos y banos en algunos tramos",
      "negocios_cercanos": "Vendedores de raspao, agua de coco, fritos y artesanias",
      "fuente": "OSM/Nominatim 2026-11-26",
      "verificar": false,
      "foto": "img/sitios/gran-malecon.jpg"
    }
  ]
}
```

## 2. `getPrediccion({ hora, fecha, escenario })`

`GET /api/prediccion?hora=18&fecha=2026-11-26&escenario=boca`

```json
{
  "hora": 18,
  "fecha": "2026-11-26",
  "escenario": "boca",
  "simulado": true,
  "modelo": "xgb-v1",
  "sitios": [
    {
      "sitio_id": "gran-malecon",
      "visitantes": 34070,
      "capacidad": 30000,
      "ocupacion_pct": 113.57,
      "estado": "rojo",
      "confianza": 0.95
    }
  ],
  "alternativas": {
    "gran-malecon": ["estadio-edgar-renteria", "teatro-amira", "mamb"]
  }
}
```

`ocupacion_pct` es un **PORCENTAJE** (`113.57` = 113,57 % de la capacidad).
El semaforo se deriva en el backend con los umbrales del kit: `< 60` verde,
`60-85` amarillo, `> 85` rojo. `alternativas` son sitios en verde para desviar el flujo.

## 3. `getSerie({ sitioId, fecha, escenario })`

`GET /api/prediccion/serie?sitio_id=gran-malecon&fecha=2026-11-26&escenario=boca`

```json
{
  "sitio_id": "gran-malecon",
  "fecha": "2026-11-26",
  "escenario": "boca",
  "puntos": [
    { "hora": 0, "visitantes": 1500, "ocupacion_pct": 5.0, "estado": "verde" }
  ]
}
```

24 puntos, uno por hora (0-23). `ocupacion_pct` tambien es porcentaje aqui.

## 4. `getKpis({ hora, escenario })`

`GET /api/kpis?hora=18&escenario=boca`

```json
{
  "fecha": "2026-11-26",
  "hora": 18,
  "escenario": "boca",
  "visitantes_estimados": 82202,
  "sitios_rojo": 1,
  "sitios_amarillo": 7,
  "ocupacion_promedio_pct": 0.42,
  "alertas_activas": 8,
  "simulado": true,
  "modelo": "xgb-v1"
}
```

`ocupacion_promedio_pct` va en **razon** (0.42 = 42 %), que es como lo espera el front.
Los KPIs se derivan de la misma prediccion que pinta el mapa, por eso nunca se contradicen.

## 5. `getAlertas({ hora, escenario })`

`GET /api/alertas?hora=18&escenario=boca`

```json
{
  "fecha": "2026-11-26",
  "hora": 18,
  "escenario": "boca",
  "simulado": true,
  "alertas": [
    {
      "id": "al-gran-malecon-0-18",
      "sitio_id": "gran-malecon",
      "sitio_nombre": "Gran Malecon del Rio",
      "nivel": "rojo",
      "estado": "rojo",
      "hora": 18,
      "ocupacion_pct": 113.57,
      "visitantes": 34070,
      "capacidad": 30000,
      "prioridad": "alta",
      "mensaje": "Ocupacion al 113.6 %: el sitio supero su capacidad estimada.",
      "accion": "Activar control de acceso y desviar el flujo hacia sitios con capacidad disponible.",
      "entidad": "Alcaldia de Barranquilla · Mobility",
      "simulado": true
    }
  ]
}
```

`nivel` es `"rojo" | "amarillo"`. `estado` es el nivel del semaforo del sitio.

## 6. `atenderAlerta(id)`

`PATCH /api/alertas/{id}`

```json
{ "id": "al-gran-malecon-0-18", "estado": "atendida" }
```

## 7. `preguntarNL(texto)`

`POST /api/nl` — body `{ "texto": "..." }`

```json
{
  "pregunta": "Que sitios estan en rojo?",
  "respuesta": "A las 18:00 hay 2 sitios en rojo: Gran Malecon del Rio, Ventana de Campeones.",
  "sql": null,
  "filas": [
    { "sitio": "Gran Malecon del Rio", "visitantes": 33737, "ocupacion_pct": "112 %", "estado": "rojo" }
  ],
  "fuente": "reglas"
}
```

`fuente` es `"reglas" | "llm"`. En Fase 1 siempre `"reglas"`; el badge en pantalla
dice "respuesta por reglas (simulado)". Cuando se conecte Groq/Gemini, `fuente` pasa a `"llm"`.

## 8. `planearItinerario(form)`

`POST /api/agente/itinerario`

Body: `{ dias, presupuesto, categorias[], compania, idioma, accesible, ritmo, horaInicio, escenario, fecha }`

```json
{
  "id": "it-mock-1",
  "idioma": "es",
  "simulado": true,
  "dias": [
    {
      "dia": 1,
      "items": [
        {
          "orden": 1,
          "sitio_id": "museo-del-caribe",
          "hora": 9,
          "estado_prediccion": "verde",
          "costo_cop": 20000,
          "motivo": "Cultural, accesible y en verde a las 9:00",
          "reemplazo_de": null
        },
        {
          "orden": 2,
          "sitio_id": "ecoparque-cienaga-mallorquin",
          "hora": 12,
          "estado_prediccion": "verde",
          "costo_cop": 0,
          "motivo": "Natural y en verde a las 12:00",
          "reemplazo_de": { "sitio_id": "muelle-puerto-colombia", "razon": "en rojo a las 12:00" }
        }
      ],
      "tramos": [
        { "origen": "museo-del-caribe", "destino": "ecoparque-cienaga-mallorquin",
          "modo": "transmetro_taxi", "distancia_m": 3900 }
      ]
    }
  ],
  "costo_total_cop": 20000,
  "notas": ["Lleva agua y bloqueador", "Datos simulados"]
}
```

`modo` de tramo: `"a_pie"` (menos de 1,5 km) o `"transmetro_taxi"`.

## 9. `chatAgente({ mensajes, idioma })`

`POST /api/agente/chat`

```json
{
  "respuesta": "A las 18:00 el Gran Malecon tiene 33737 visitantes (112 %, en rojo)...",
  "idioma": "es",
  "acciones": [
    { "tipo": "mostrar_sitio", "payload": { "sitio_id": "gran-malecon" } }
  ]
}
```

Tipos de accion: `mostrar_sitio`, `ruta`, `itinerario`.

## 10. `getRuta({ origenId, destinoId })`

`GET /api/rutas?origen=museo-del-caribe&destino=mamb`

```json
{
  "origen": "museo-del-caribe",
  "destino": "mamb",
  "modo": "a_pie",
  "distancia_m": 220,
  "tiempo_min": 3,
  "seguridad": {
    "puntaje": 3,
    "etiqueta": "media",
    "nota": "aproximado · fuentes públicas"
  },
  "geometria": [[-74.778, 10.9864], [-74.7792, 10.9891], [-74.778, 10.987]],
  "recomendacion": "Camina, esta muy cerca.",
  "simulado": true
}
```

El puntaje de seguridad (1-5) es **aproximado**, cargado a mano por zona, y la
interfaz siempre muestra la etiqueta "aproximado · fuentes públicas".

## 11. `getNegocios(sitioId)`

`GET /api/sitios/{id}/negocios`

```json
{
  "negocios": [
    {
      "id": "n-001",
      "sitio_id": "gran-malecon",
      "nombre": "Raspao de la Sra. Nelly",
      "tipo": "informal",
      "rubro": "bebidas",
      "descripcion": "Raspao y agua de coco",
      "lat": 11.0058,
      "lng": -74.779,
      "horario": "10:00-20:00",
      "acepta_digital": false,
      "simulado": true
    }
  ]
}
```

## 12. `getReciclaje()`

`GET /api/reciclaje`

```json
{
  "puntos": [
    {
      "id": "r-001",
      "nombre": "Punto limpio Malecon",
      "lat": 11.007,
      "lng": -74.7775,
      "materiales": ["plastico", "vidrio", "latas"],
      "horario": "24 h",
      "simulado": true
    }
  ]
}
```

## 13. `transcribir(blob)`

`POST /api/voz/transcribir` — multipart con el audio.

```json
{ "texto": "Consulta simulada: como llegar al Malecon en Transmetro", "idioma": "es" }
```

---

## Endpoints nuevos de la Fase 2

Estos los consume el front desde la Fase 2 y **no existian** en el contrato de Fase 1.

### `getEventos({ desde, hasta })`

`GET /api/eventos?desde=2026-11-26&hasta=2027-12-31`

```json
{
  "eventos": [
    {
      "id": "ev-boca",
      "nombre": "Banderazo Boca Juniors",
      "tipo": "deportivo",
      "inicio": "2026-11-26T16:00:00",
      "fin": "2026-11-26T22:00:00",
      "fecha": "2026-11-26",
      "hora_inicio": 16,
      "hora_fin": 22,
      "asistentes_estimados": 25000,
      "sitio_id": "gran-malecon",
      "sitio_nombre": "Gran Malecon del Rio",
      "lat": 11.0063,
      "lng": -74.7785,
      "radio_influencia_m": 900,
      "impacto": "rojo",
      "aproximado": true,
      "sitios_impactados": [
        { "sitio_id": "gran-malecon", "impacto": 1.0 }
      ]
    }
  ]
}
```

`fecha`, `hora_inicio` y `hora_fin` son los campos que el front usa para filtrar.
`hora_fin` es 24 si el evento termina de madrugada.

### `getCierres({ fecha, hora })`

`GET /api/cierres?fecha=2026-11-26&hora=18`

```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "id": "cv-boca-calle72",
      "geometry": {
        "type": "LineString",
        "coordinates": [[-74.7885, 11.0055], [-74.7832, 11.0032]]
      },
      "properties": {
        "id": "cv-boca-calle72",
        "evento_id": "ev-boca",
        "nombre_via": "Calle 72 (Malecon) entre carrera 38 y carrera 42",
        "inicio": "2026-11-26T17:00:00",
        "fin": "2026-11-26T23:00:00",
        "tipo": "total",
        "desvio_sugerido": "Via 40 hacia el norte",
        "fuente": "simulado",
        "aproximado": true
      }
    }
  ]
}
```

GeoJSON FeatureCollection. En PostGIS la geometria se guarda como
`geography(LineString,4326)` y el backend la convierte a coordenadas.

### `getMetricasModelo()`

`GET /api/modelo/metricas`

```json
{
  "modelo": "xgb-v1",
  "mae": 140.04,
  "mape": 17.34,
  "accuracy_semaforo": 94.62,
  "filas_train": 208416,
  "filas_test": 19344
}
```

Es lo que muestra el badge "Modelo XGBoost · precision semaforo 94.62 %".

### `GET /api/health`

```json
{
  "ok": true,
  "db": "postgis",
  "modelo": "xgb-v1",
  "sitios": 26,
  "ocupacion": 227760
}
```

---

## Modelo de ocupacion (referencia para el backend)

La Fase 2 debe reproducir este modelo para que la interfaz no cambie:

```
ocupacion = curva[categoria][hora] * factorSitio(id) * factorDia(fecha)
          + Σ eventos_activos(hora) impacto * boost * peso_horario(hora)
```

- `curva[categoria]`: 24 valores por categoria, definedos en `frontend/js/mocks.js` (`CURVAS`).
- `factorSitio(id)`: `0.80 + hash(id) * 0.30` con hash FNV-1a (determinista).
- `factorDia(fecha)`: fin de semana `1.20`, viernes `1.08`, entre semana `1.00`.
- `peso_horario`: `1.0` en la hora pico (18), `0.86` a ±1 h, `0.62` a ±2 h, `0.40` a ±3 h, `0.22` mas lejos.

Eventos disponibles en `frontend/data/eventos.json`:

| id | nombre | fecha | impacto |
|---|---|---|---|
| `ev-boca` | Banderazo Boca Juniors | 2026-11-26 | gran-malecon 1.0 (boost 0.5), ventana-de-campeones 0.6, barrio-abajo 0.3 |
| `ev-partido` | Partido Junior en el Metropolitano | 2026-11-29 | estadio-metropolitano 1.0, gran-malecon 0.35 |

## Escenarios (parametro `escenario`)

| id | evento | descripcion |
|---|---|---|
| `normal` | ninguno | dia tipo, curva base |
| `boca` | `ev-boca` | caso motivador del demo |
| `partido` | `ev-partido` | partido en el Metropolitano |

## Recomendacion de orden de implementacion (backend)

1. `GET /api/sitios` y `GET /api/prediccion` (con `GET /api/prediccion/serie`).
2. `GET /api/kpis` y `GET /api/alertas` + `PATCH /api/alertas/{id}`.
3. `GET /api/rutas` y `GET /api/sitios/{id}/negocios`.
4. `POST /api/agente/itinerario` y `POST /api/agente/chat` (Groq/Gemini).
5. `POST /api/nl` (Groq/Gemini).
6. `POST /api/voz/transcribir` (Groq Whisper; el navegador ya usa Web Speech API).
