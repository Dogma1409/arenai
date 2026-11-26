# ArenAI · Contrato de API (Fase 1)

Este documento es la guía para el backend. **El contrato no cambia**: la Fase 2 implementa
los endpoints reales y las fases 3-5 solo cambian lo que hay detrás de `js/api.js`.
Las respuestas JSON del backend deben ser **identicas** a las de los mocks.

- Front: `frontend/js/api.js` (unica puerta de datos)
- Mocks: `frontend/js/mocks.js`
- Configuracion: `frontend/js/config.js` (`USE_MOCKS`, `API_BASE`, `MOCK_OVERRIDES`)
- Base: `API_BASE = "http://localhost:8000/api"`

---

## Reglas de conmutacion

```js
export const USE_MOCKS = true;                              // Fase 1
export const MOCK_OVERRIDES = {};                           // { getPrediccion: false, ... }
```

`api.js` decide por funcion:

1. Si `USE_MOCKS` es `true` -> **siempre mock**.
2. Si no, y `MOCK_OVERRIDES` tiene la funcion -> usa el valor de la funcion
   (`false` = backend, `true` = mock).
3. Si no, y no aparece en `MOCK_OVERRIDES` -> **mock** (opt-in por funcion).
4. Si el backend falla o tarda mas de 8 s -> cae al mock y emite el evento
   `arenai:offline`, que muestra el aviso "modo sin conexion · datos simulados".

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
  "sitios": [
    {
      "sitio_id": "gran-malecon",
      "visitantes": 33737,
      "capacidad": 30000,
      "ocupacion_pct": 1.125,
      "estado": "rojo",
      "confianza": 0.62,
      "impacto_evento": 0.5
    }
  ]
}
```

`ocupacion_pct` es una **razon** (1.0 = 100 % de la capacidad), no un porcentaje.
`estado` se deriva con los umbrales del kit: `< 0.60` verde, `0.60-0.85` amarillo, `> 0.85` rojo.

## 3. `getSerie({ sitioId, fecha, escenario })`

`GET /api/prediccion/serie?sitio_id=gran-malecon&fecha=2026-11-26&escenario=boca`

```json
{
  "sitio_id": "gran-malecon",
  "puntos": [
    { "hora": 0, "visitantes": 1500, "ocupacion_pct": 0.05, "estado": "verde" }
  ]
}
```

24 puntos, uno por hora (0-23).

## 4. `getKpis({ hora, escenario })`

`GET /api/kpis?hora=18&escenario=boca`

```json
{
  "visitantes_estimados": 83031,
  "sitios_rojo": 2,
  "sitios_amarillo": 7,
  "ocupacion_promedio_pct": 0.43,
  "alertas_activas": 11,
  "simulado": true
}
```

## 5. `getAlertas({ hora, escenario })`

`GET /api/alertas?hora=18&escenario=boca`

```json
{
  "alertas": [
    {
      "id": "al-gran-malecon-0-18",
      "sitio_id": "gran-malecon",
      "sitio_nombre": "Gran Malecon del Rio",
      "nivel": "rojo",
      "mensaje": "Gran Malecon del Rio esta en rojo con 33737 visitantes estimados (112 % de capacidad).",
      "accion": "Desviar transito y cerrar carril cerca de Gran Malecon del Rio",
      "entidad": "Secretaria de Transito",
      "hora": 18,
      "estado": "nueva"
    }
  ]
}
```

`nivel` es `"rojo" | "amarillo"`. `estado` es `"nueva" | "atendida"`.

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
