# ArenAI · Estado del proyecto

**Ultima actualizacion:** 26 de noviembre de 2026, 15:45 (hora Colombia)
**Ruta del proyecto:** `/home/dogma/arenai/`
**Estado global:** Fases 1 y 2 terminadas y verificadas en navegador real.

---

## Donde esta cada cosa

| Que | Ruta |
|---|---|
| Front (modular, ES modules) | `/home/dogma/arenai/frontend/` |
| Backend FastAPI | `/home/dogma/arenai/backend/` |
| Datos del front | `/home/dogma/arenai/frontend/data/` |
| Modelo y metricas | `/home/dogma/arenai/backend/app/ml/` |
| Documentacion | `/home/dogma/arenai/docs/` |
| Prototipo Three.js abandonado (referencia, no borrar) | `/home/dogma/arenai/_viejo/` |
| Kit de marca, datos y prompts de las 5 fases | `/mnt/c/Users/davor/OneDrive/Desktop/ArenAI_kit/` |
| Landing (tema claro, **no tocar**) | `/mnt/c/Users/davor/OneDrive/Desktop/ArenAI_landing/landing/` |
| Copia para mirar desde Windows | `/mnt/c/Users/davor/OneDrive/Desktop/arenai_mvp/` |

## Commits

| Hash | Que |
|---|---|
| `25a14a0` | chore: `.env` de ejemplo, reglas de plan B (SQLite) y estado |
| `852a473` | fase 1: placeholder de fotos en tema claro |
| `bcb5922` | fase 1: front completo navegable con mocks |
| `8ed3101` | chore: init repo, `.gitignore` y respaldo del prototipo Three.js |
| (este) | fase 2: backend FastAPI + PostGIS, modelo XGBoost, eventos y cierres |

## Como correrlo

Dos procesos. El front en 5173, el backend en 8000.

```bash
# 1. backend (con el .venv ya instalado)
cd /home/dogma/arenai/backend
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000

# 2. front
cd /home/dogma/arenai/frontend
python3 -m http.server 5173
```

Abrir `http://localhost:5173`. Desde Windows: `http://localhost:5173` o
`http://172.25.228.21:5173` (IP de WSL).

Nunca abrir con doble clic (`file://`): fallan los modulos ES y `fetch`.

## Fase 1: que quedo hecho y verificado

Verificado en Chrome real, criterio por criterio (no por lectura de codigo):

- Mapa 3D MapLibre + deck.gl: estilo claro `positron` de OpenFreeMap, edificios 3D
  propios (`fill-extrusion`), 26 sitios con columnas de ocupacion, nombres, arcos de desvio,
  rutas y 5 capas opcionales.
- Semaforo de ocupacion con los umbrales del kit (< 60 % verde, 60-85 % amarillo, > 85 % rojo).
- Filtros por 8 categorias, "todas", "ninguna", "solo accesibles".
- Ficha de sitio con foto/placeholder, datos, negocios cercanos, punto de reciclaje,
  grafica de 24 horas y boton de alternativas en verde.
- Barra inferior: slider de hora 0-23, animacion 6:00-23:00, selector de fecha,
  conmutador de escenario y resumen.
- Escenario "banderazo Boca": hora 18, Gran Malecon al 113 % en rojo, banner con 3 sitios
  alternos verdes y 3 arcos dibujados; al desactivar vuelve al dia normal.
- Centro de inteligencia: 4 KPIs, 2 graficas, tabla de alertas con accion y entidad
  responsable, "marcar atendida", "ver en mapa", 4 preguntas sugeridas con tabla de
  respuesta y exportacion CSV.
- Planea tu itinerario: dias, presupuesto, categorias, compania, ritmo, hora de inicio,
  accesibilidad. Genera replacement rojo -> verde explicado, respeta presupuesto y
  accesibilidad, dibuja el recorrido y descarga el itinerario.
- Rutas a pie con distancia, tiempo y seguridad "aproximado · fuentes públicas";
  a mas de 1,5 km recomienda Transmetro o taxi con la parada mas cercana.
- Voz (Web Speech API), ES/EN completo, modo accesible (+25 % fuente, alto contraste,
  botones de 44 px).
- Consola del navegador sin errores. Sin claves en el front.

## Fase 2: que quedo hecho y verificado

### Base de datos

- **PostgreSQL 17.12 + PostGIS 3.3** en Supabase, via Session Pooler IPv4.
- `CREATE EXTENSION IF NOT EXISTS postgis;` ejecutado.
- `geom` es `geography(Point,4326)` en `sitios` y `geography(LineString,4326)` en `cierres_via`.
- Seed idempotente: 8 categorias, 26 sitios, 9 eventos, 8 cierres de vias.
- Historico sintetico: **227.760 filas** (2025-12-01 a 2026-11-30).

### Modelo

- XGBoost 3.4.1, corte temporal (train hasta 2026-10-31, test despues).
- **MAE 140,04 · MAPE 17,34 % · precision del semaforo 94,62 %.**
- `app/ml/modelo_xgb.json` (versionado) + `app/ml/metricas.json`.

### Endpoints

Los 9 del prompt oficial, todos en 200, mas `/api/kpis` y `/api/alertas` de la
Fase 3 adelantados para que el panel y el mapa no se contradigan.

### Verificado en navegador (con el backend arriba)

- **Cero errores de consola** y **cero caidas a mock** en las funciones del backend.
- 26 sitios, 1 en rojo, 82.202 visitantes estimados (marca "simulado" visible).
- Panel de la Alcaldia: 8 alertas con accion recomendada, KPIs coherentes con el mapa.
- Banner Boca: Gran Malecon al 114 % con desvio sugerido a 3 alternativas.
- 1 evento en el mapa, 3 cierres de vias en el mapa.
- Badge del modelo: "Modelo XGBoost · precision semaforo 94.62 % (datos sinteticos)".

### Rendimiento (lo que costo mas)

El Session Pooler de Supabase esta en otra region: abrir conexion tardaba 16 s y
cada query ~0,5-2 s. Con cache + pre-calentado del pool + eliminacion de N+1:

| Endpoint | Antes | Ahora (cache caliente) |
|---|---|---|
| `/api/eventos` | 19,9 s | 0,002 s |
| `/api/sitios` | 3,4 s | 0,002 s |
| `/api/prediccion` | 6,9 s | 0,04 s |
| `/api/health` | 3,3 s | 0,002 s |

Ver `docs/decisiones.md` para el detalle de cada ajuste.

## Que quedo simulado

Todo lo operativo: visitantes, ocupacion, semaforo, alertas, KPIs, puntaje de seguridad
(1-5 por zona, manual), paradas de Transmetro y parqueaderos, negocios informales, puntos
de reciclaje, chat, NL e itinerarios. Todo lleva etiqueta visible; la seguridad lleva
"aproximado · fuentes públicas".

Real: mapa OSM, coordenadas OSM/Nominatim de los 26 sitios (5 con `verificar: true`),
Montserrat.

## Backend: estado

- `backend/.env.example` -> versionado (plantilla, sin claves).
- `backend/.env` -> **NO versionado** (ignorado por `.gitignore`). Tiene la `DATABASE_URL`
  del Session Pooler, pegada por el usuario. Nunca se escribe ni se pide por chat.
- Plan B **SQLite** (`sqlite:///./arenai.db`) documentado en `docs/decisiones.md` y activo
  por defecto si `DATABASE_URL` esta vacia. La capa `services/geo.py` y los TypeDecorator
  `PuntoGeo`/`LineaGeo` esconden la diferencia entre PostGIS y SQLite.

## Identidad (correccion del usuario, esta manda)

**Tema claro**, no oscuro. Fondos `#FBF8F1` / `#F3EBD6`, texto `#16161A`, lineas `#E4DCC6`.
Acentos `#D62828` `#F4C430` `#2A9D4B` `#1D6FA3`. Montserrat self-hosted.
Logo: ola SVG + "Aren" en `#16161A` + "AI" en `#F4C430`.
Promesa: "La ciudad inteligente que se anticipa".

Esta correccion **reemplaza** lo que digan el prompt 0 y la Fase 1 sobre fondo negro y
paneles de vidrio. Ver la seccion correspondiente de `docs/decisiones.md`.

## Decisiones tecnicas que costaron tiempo

1. **El evento `load` de MapLibre no dispara** si una fuente del estilo falla: el mapa
   queda en blanco. Hay que enganchar `style.load` + `load` + `idle` + un `setTimeout`
   de respaldo.
2. **deck.gl pierde las tildes** en el TextLayer: hay que declarar `characterSet` explicito.
3. **Para que el itinerario genere reemplazos**, hay que elegir el sitio **mas popular**
   de la categoria (no el primero de la lista) y admitir categorias afines de respaldo.
4. **`ocupacion_pct` es un PORCENTAJE en el backend** (`118.0` = 118 %). El front divide
   entre 100 en `api.js` y trabaja con la razon (`1.18`). Detalle en `docs/decisiones.md`.
5. La identificacion del prototipo Three.js quedo con la geometria mal escalada y tres
   bugs sin corregir. Se conserva en `_viejo/` como referencia; **no corregirlo**.
6. **Postgres devuelve datetimes con timezone** y los limites en Python son naive:
   comparar lanzaba `TypeError`. El helper `_naive()` en `app/routers/eventos.py` lo arregla.
7. **El Session Pooler de Supabase abre conexiones lentas** (~16 s). Sin pool bien
   dimensionado, pre-calentado y cache, el front se cuelga en cada arranque.

## Guia para la proxima sesion

1. Leer `docs/api.md` (contrato) y `docs/decisiones.md` (decisiones) antes de tocar nada.
2. Levantar los dos procesos (backend 8000, front 5173) y esperar ~50 s al arranque del
   backend: pre-calienta el pool de Postgres.
3. El front ya consume del backend: sitios, prediccion, serie, eventos, cierres, metricas,
   KPIs y alertas. Cambiar eso es tocar `MOCK_OVERRIDES` en `frontend/js/config.js`.
4. Si un dato cambia de forma, se ajusta el backend, no la vista.
5. Commit por fase: `git add -A && git commit -m "fase N: ..."`.
6. **Nunca** `git reset --hard`, `git checkout .`, `git clean` ni `git push --force`
   sin preguntar.

## Prompts de las fases

- `/mnt/c/Users/davor/OneDrive/Desktop/ArenAI_kit/prompts/00_contexto.md`
- `/mnt/c/Users/davor/OneDrive/Desktop/ArenAI_kit/prompts/02_fase2_prediccion_con_eventos.md`
