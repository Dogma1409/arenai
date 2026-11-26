# ArenAI · Estado del proyecto

**Ultima actualizacion:** 26 de noviembre de 2026, 13:40 (hora Colombia)
**Ruta del proyecto:** `/home/dogma/arenai/`
**Estado global:** Fase 1 terminada y verificada. Fase 2 preparada, sin empezar.

---

## Donde esta cada cosa

| Que | Ruta |
|---|---|
| Front (Fase 1, completo) | `/home/dogma/arenai/frontend/` |
| Backend (solo `.env` y `.env.example` por ahora) | `/home/dogma/arenai/backend/` |
| Documentacion | `/home/dogma/arenai/docs/` |
| Prototipo Three.js abandonado (referencia, no borrar) | `/home/dogma/arenai/_viejo/` |
| Kit de marca, datos y prompts de las 5 fases | `/mnt/c/Users/davor/OneDrive/Desktop/ArenAI_kit/` |
| Landing (tema claro, **no tocar**) | `/mnt/c/Users/davor/OneDrive/Desktop/ArenAI_landing/landing/` |

## Commits

| Hash | Que |
|---|---|
| `852a473` | fase 1: placeholder de fotos en tema claro |
| `bcb5922` | fase 1: front completo navegable con mocks |
| `8ed3101` | chore: init repo, .gitignore y respaldo del prototipo Three.js en `_viejo/` |

## Como correrlo

```bash
cd /home/dogma/arenai/frontend
python3 -m http.server 5173
# http://localhost:5173
```

Nunca abrir con doble clic (`file://`): fallan los modulos ES y `fetch`.

Sin build, sin `npm install`, sin claves. Requisito: Python 3 y un navegador con WebGL.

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

## Que quedo simulado

Todo lo operativo. Visitantes, ocupacion, semaforo, alertas, KPIs, puntaje de seguridad
(1-5 por zona, manual), paradas de Transmetro y parqueaderos, negocios informales, puntos
de reciclaje, chat, NL e itinerarios. Todo lleva etiqueta visible; la seguridad lleva
"aproximado · fuentes públicas".

Real: mapa OSM, coordenadas OSM/Nominatim de los 26 sitios (5 con `verificar: true`),
Montserrat.

## Backend: estado

Solo se creo la configuracion de entorno. **No se escribio codigo de backend.**

- `backend/.env.example` -> versionado (plantilla, sin claves).
- `backend/.env` -> **NO versionado** (ignorado por `.gitignore`). Vacio, para rellenar en local.

Reglas:
- Si `DATABASE_URL` queda vacia -> plan B **SQLite** (`sqlite:///./arenai.db`), con
  `lat`/`lng` numericas y haversine en Python. Detalle en `docs/decisiones.md`.
- Las claves se rellenan en local. **No se escriben ni se piden por chat.**
- `LLM_PROVIDER=groq` con `llama-3.3-70b-versatile` (verificar el nombre vigente en la
  consola de Groq antes de usarlo).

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
4. **`ocupacion_pct` es una razon** (1.0 = 100 %), no un porcentaje.
5. La identificacion del prototipo Three.js quedo con la geometria mal escalada y tres
   bugs sin corregir. Se conserva en `_viejo/` como referencia; **no corregirlo**.

## Guia para la proxima sesion

1. Leer `docs/api.md` (contrato) y `docs/decisiones.md` (decisiones) antes de tocar nada.
2. La Fase 2 arranca por el backend FastAPI en `backend/`: `app/main.py`, `app/db.py`,
   `app/models.py`, `app/schemas.py`, routers y `app/ml/`.
3. Al final de la Fase 2, cambiar en `frontend/js/config.js`:
   ```js
   export const USE_MOCKS = false;
   export const MOCK_OVERRIDES = { getPrediccion: false, getSerie: false, getKpis: false, getAlertas: false };
   ```
   y NO tocar la interfaz: si un dato cambia de forma, se ajusta el mock, no la vista.
4. Servir el front en 5173 y el backend en 8000. `CORS_ORIGINS` ya apunta al 5173.
5. Commit por fase: `git add -A && git commit -m "fase 2: ..."`.
6. **Nunca** `git reset --hard`, `git checkout .`, `git clean` ni `git push --force`
   sin preguntar.

## Prompt de la Fase 2

`/mnt/c/Users/davor/OneDrive/Desktop/ArenAI_kit/prompts/02_fase2_prediccion.md`
