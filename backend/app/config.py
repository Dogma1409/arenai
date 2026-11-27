"""ArenAI · configuracion del backend (leida de .env)."""
import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

# --- base de datos -------------------------------------------------------
# Si DATABASE_URL viene vacia usamos el plan B: SQLite en el backend.
# NOTA (26-nov-2026): el host directo de Supabase (db.<ref>.supabase.co)
# solo resuelve por IPv6, que WSL no tiene. La cadena debe apuntar al
# Session pooler (aws-0-<region>.pooler.supabase.com), que si publica IPv4.
DATABASE_URL = (os.getenv("DATABASE_URL") or "").strip()
if not DATABASE_URL:
    DATABASE_URL = "sqlite:///./arenai.db"
    MODO_DB = "sqlite"
elif "postgres" in DATABASE_URL.lower():
    MODO_DB = "postgis"
else:
    MODO_DB = "sqlite"

# --- IA generativa (Fase 3+) --------------------------------------------
LLM_PROVIDER = os.getenv("LLM_PROVIDER", "groq")
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
LLM_MODEL = os.getenv("LLM_MODEL", "llama-3.3-70b-versatile")

# MiniMax (chat + T2A). Solo backend. Nunca el front.
MINIMAX_API_KEY = os.getenv("MINIMAX_API_KEY", "").strip()
MINIMAX_VOICE_ID = os.getenv("MINIMAX_VOICE_ID", "").strip()
MINIMAX_VOICE_ES = (os.getenv("MINIMAX_VOICE_ES") or MINIMAX_VOICE_ID).strip()
MINIMAX_VOICE_EN = os.getenv("MINIMAX_VOICE_EN", "").strip()
MINIMAX_VOICE_PT = os.getenv("MINIMAX_VOICE_PT", "").strip()
MINIMAX_VOICE_FR = os.getenv("MINIMAX_VOICE_FR", "").strip()
MINIMAX_BASE_URL = (os.getenv("MINIMAX_BASE_URL") or "https://api.minimax.io").strip()
MINIMAX_GROUP_ID = os.getenv("MINIMAX_GROUP_ID", "").strip()
MINIMAX_CHAT_MODEL = os.getenv("MINIMAX_CHAT_MODEL", "MiniMax-M3").strip()
MINIMAX_TTS_MODEL = os.getenv("MINIMAX_TTS_MODEL", "speech-02-hd").strip()

# --- CORS ----------------------------------------------------------------
# CORS_ORIGINS: lista separada por comas (Dashboard de Render).
# FRONTEND_URL: origen del Static Site (https://arenai-web.onrender.com), sin path.
# Si el usuario no pega FRONTEND_URL, igual permitimos el static conocido
# y cualquier https://*.onrender.com (regex, no coincidencia con http).
CORS_ORIGINS = [
    o.strip().rstrip("/")
    for o in os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,https://arenai-web.onrender.com",
    ).split(",")
    if o.strip()
]
_frontend_url = (os.getenv("FRONTEND_URL") or "").strip().rstrip("/")
if _frontend_url and _frontend_url not in CORS_ORIGINS:
    CORS_ORIGINS.append(_frontend_url)
CORS_ORIGIN_REGEX = (
    os.getenv("CORS_ORIGIN_REGEX") or r"https://[a-zA-Z0-9-]+\.onrender\.com"
).strip()
for _origen in (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5176",
    "http://127.0.0.1:5176",
    "http://localhost:5188",
    "http://127.0.0.1:5188",
    "http://localhost:5199",
    "http://127.0.0.1:5199",
    "http://[::1]:5173",
    "http://[::1]:5176",
    "http://[::1]:5188",
    "http://[::1]:5199",
    "https://arenai-web.onrender.com",
):
    if _origen not in CORS_ORIGINS:
        CORS_ORIGINS.append(_origen)

# --- modelo --------------------------------------------------------------
RUTA_MODELO = BASE_DIR / "app" / "ml" / "modelo_xgb.json"
RUTA_METRICAS = BASE_DIR / "app" / "ml" / "metricas.json"
RUTA_ENCODERS = BASE_DIR / "app" / "ml" / "encoders.joblib"
VERSION_MODELO = "xgb-v1"

# --- datos semilla (los lee el front, no el backend) ---------------------
RUTA_SITIOS = BASE_DIR.parent / "frontend" / "data" / "sitios.json"
RUTA_EVENTOS = BASE_DIR.parent / "frontend" / "data" / "eventos.json"
RUTA_CIERRES = BASE_DIR.parent / "frontend" / "data" / "cierres_via.json"

# --- umbrales del semaforo (kit de identidad) ---------------------------
UMBRAL_VERDE = 60.0    # < 60 % verde
UMBRAL_ROJO = 85.0     # 60-85 % amarillo · > 85 % rojo
