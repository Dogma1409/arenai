# Despliegue ArenAI en Render (plan gratis)

Orden: primero el Web Service del backend, luego el Static Site del frontend.
No subas `backend/.env` ni claves al repo. Los secretos van solo en el Dashboard.

## 1. Repo en GitHub

1. Crea un repositorio en GitHub y sube este proyecto (branch `master` o `main`).
2. En [Render](https://dashboard.render.com) entra con la cuenta de GitHub.
3. New + Blueprint, o New + Web Service / Static Site apuntando a ese repo.
4. Si usas Blueprint, Render lee `render.yaml` de la raiz. Plan: free.

## 2. Backend (Web Service Python)

Si el Blueprint no lo crea, New + Web Service:

- Root Directory: `backend`
- Runtime: Python
- Build Command: `pip install -r requirements.txt`
- Start Command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- Instance: Free

Cuando el servicio este vivo, copia la URL publica
(`https://<nombre-del-servicio>.onrender.com`). Esa es la API.

### Variables (Dashboard -> Environment)

`render.yaml` declara las claves con `sync: false` (sin valores). Pegar aqui,
nunca en el codigo:

| Variable | Notas |
| --- | --- |
| `MINIMAX_API_KEY` | Secreto. Vacio = chat/voz caen a reglas o al navegador. |
| `MINIMAX_BASE_URL` | Por defecto en codigo: `https://api.minimax.io` |
| `MINIMAX_CHAT_MODEL` | No existe `MINIMAX_MODEL`. Chat: p.ej. `MiniMax-M3` |
| `MINIMAX_TTS_MODEL` | Voz T2A, p.ej. `speech-02-hd` |
| `MINIMAX_VOICE_ES` | ID de voz espanol |
| `MINIMAX_VOICE_EN` | ID de voz ingles |
| `MINIMAX_VOICE_PT` | Opcional |
| `MINIMAX_VOICE_FR` | Opcional |
| `MINIMAX_VOICE_ID` | Respaldo de voz (si no hay ES) |
| `MINIMAX_GROUP_ID` | Opcional |
| `GROQ_API_KEY` / `GEMINI_API_KEY` | Segun `LLM_PROVIDER` |
| `LLM_PROVIDER` | `groq` o `gemini` |
| `LLM_MODEL` | Modelo de chat del proveedor LLM |
| `DATABASE_URL` | Vacio = SQLite efimero en el disco de Render |
| `CORS_ORIGINS` | Lista separada por comas, origenes del front |
| `FRONTEND_URL` | Origen del Static Site, sin barra final |

Tras crear el Static Site, pon su URL en `FRONTEND_URL` y/o en `CORS_ORIGINS`.
Ejemplo:

`FRONTEND_URL=https://arenai-web.onrender.com`

`CORS_ORIGINS=https://arenai-web.onrender.com`

El codigo siempre permite localhost/127.0.0.1 en puertos 5173, 5176, 5188 y 5199.

## 3. Frontend (Static Site)

No hay `package.json`: HTML/JS plano. Publica la carpeta `frontend/` tal cual.

- Root Directory: `frontend`
- Build Command: `echo static` (o vacio si el panel lo permite)
- Publish directory: `.` (el contenido de `frontend/`)

### URL de la API en el front

Un solo archivo: `frontend/js/config.js`. `api.js` solo importa `API_BASE`.

- Hostname `localhost` o `127.0.0.1` -> `http://localhost:8000` (no se rompe local).
- En produccion: `window.ARENAI_API_URL` o la constante `API_PROD`.

Todavia no hay URL real de Render. Cuando exista el Web Service:

1. Edita `frontend/js/config.js` y deja:

   `const API_PROD = "https://<servicio>.onrender.com";`

   (sin `/api`; el archivo anade `/api`).

2. O en `frontend/index.html`, antes de los scripts modulo:

   `window.ARENAI_API_URL = "https://<servicio>.onrender.com";`

3. Commit y redeploy del Static Site.

`PUBLIC_API_URL` no la lee el front; si quieres documentarla, es el mismo valor
que pegas en `API_PROD` / `ARENAI_API_URL`.

## 4. Comprobar

- Backend: `https://<api>.onrender.com/api/health`
- Front: abre el Static Site, mapa y chat. Si CORS falla, falta `FRONTEND_URL`
  o el origen en `CORS_ORIGINS` (mismo esquema y host, sin path).

## 5. Limites del plan gratis

- El Web Service se duerme (~15 min sin trafico). El primer request tarda
  un minuto o mas (spin-up).
- Disco efimero: SQLite se borra al redeploy y al sleep. Para datos persistentes
  usa Postgres (`DATABASE_URL`) o un servicio externo.
- El Static Site no se duerme igual; sigue dependiendo de que el API despierte.
- RAM/CPU bajos: el modelo XGBoost debe caber en la instancia free.

## 6. Que no hacer

- No pegues claves en `render.yaml`, en el front ni en el repo.
- No subas `backend/.env` ni `scripts_tmp/`.
- No hace falta tocar la logica de la app para este deploy.
