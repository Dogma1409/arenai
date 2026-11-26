"""ArenAI · motor + sesion de base de datos.

Funciona con PostgreSQL/PostGIS y con SQLite (plan B). La geometria se
guarda como columna `geom` (PostGIS) o como texto JSON (SQLite); las
consultas espaciales se abstraen en `services/geo.py`.
"""
from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import DATABASE_URL, MODO_DB

connect_args = {}
if DATABASE_URL.startswith("sqlite"):
    connect_args = {"check_same_thread": False}
else:
    # El Session Pooler de Supabase esta en otra region: abrir una conexion
    # nueva puede tardar ~15 s. Con pool_pre_ping + timeout corto, el primer
    # request se caia. Ampliamos el timeout y preemptimos conexiones.
    connect_args = {"connect_timeout": 30}

engine = create_engine(
    DATABASE_URL,
    connect_args=connect_args,
    pool_pre_ping=True,
    pool_size=5,
    max_overflow=10,
    pool_timeout=60,
    pool_recycle=300,
    future=True,
)

SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)


class Base(DeclarativeBase):
    pass


def get_db():
    """Dependencia de FastAPI: una sesion por peticion."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def motor_descripcion() -> str:
    """'postgis' o 'sqlite', para /api/health."""
    return MODO_DB
