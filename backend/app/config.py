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

# --- CORS ----------------------------------------------------------------
CORS_ORIGINS = [
    o.strip()
    for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",")
    if o.strip()
]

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
