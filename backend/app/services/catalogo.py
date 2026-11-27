"""Catalogo de sitios para el chat (sitios.json + precios simulados).

Solo se recomiendan nombres de esta lista. Precios en COP, etiqueta simulado.
Tasas APROX fijas del MVP (no son cotizacion oficial).
"""
from __future__ import annotations

import json
import re
import unicodedata
from functools import lru_cache
from pathlib import Path

from ..config import RUTA_SITIOS

# 1 EUR ≈ 4500 COP y 1 USD ≈ 4000 COP: constantes APROX del MVP (ilustrativas).
COP_POR_EUR = 4500
COP_POR_USD = 4000

RUTA_PRECIOS = RUTA_SITIOS.parent / "mock_ocupacion_precios.json"

VISTAS_PERMITIDAS = ("mapa", "agente", "alcaldia", "itinerario")
MODOS_RUTA = ("pie", "bus", "taxi", "foot", "car")

ACCIONES_CERRADAS = (
    "mostrar_vista",
    "buscar_sitios",
    "abrir_ficha",
    "ir_a",
    "ruta",
    "armar_itinerario",
    "ruta_gastronomica",
    "cerrar_todo",
    "mostrar_sitio",
    "ruta_gastro",
    "dibujar_itinerario",
)

_ALIAS_ACCION = {
    "mostrar_sitio": "abrir_ficha",
    "ruta_gastro": "ruta_gastronomica",
    "dibujar_itinerario": "armar_itinerario",
}

_ALIAS_TIPO = {
    "playa": "playa",
    "playas": "playa",
    "beach": "playa",
    "gastronomico": "gastronomico",
    "gastro": "gastronomico",
    "comida": "gastronomico",
    "food": "gastronomico",
    "comer": "gastronomico",
    "eat": "gastronomico",
    "cultural": "cultural",
    "cultura": "cultural",
    "museo": "cultural",
    "natural": "natural",
    "naturaleza": "natural",
    "parque": "parque",
    "parques": "parque",
    "carnaval": "carnaval",
    "deportivo": "deportivo",
    "deporte": "deportivo",
    "estadio": "deportivo",
    "artesanal": "artesanal",
    "artesania": "artesanal",
    "compras": "compras",
    "shopping": "compras",
}

_GEO_EXTRA = {
    "barranquilla", "atlantico", "colombia", "soledad", "puerto colombia",
    "el prado", "alto prado", "riomar", "centro", "norte", "sur",
    "boston", "villa country", "la loma", "metropolitana", "caribe",
    "malecon", "carnaval", "transmetro", "mundo",
}


def _norm(texto: str | None) -> str:
    t = unicodedata.normalize("NFD", "" if texto is None else str(texto))
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    t = t.lower()
    t = re.sub(r"[^a-z0-9]+", " ", t)
    return t.strip()


@lru_cache(maxsize=1)
def cargar_sitios() -> list[dict]:
    ruta = Path(RUTA_SITIOS)
    if not ruta.is_file():
        return []
    data = json.loads(ruta.read_text(encoding="utf-8"))
    return list(data.get("sitios") or [])


@lru_cache(maxsize=1)
def cargar_precios() -> dict[str, dict]:
    ruta = Path(RUTA_PRECIOS)
    if not ruta.is_file():
        return {}
    data = json.loads(ruta.read_text(encoding="utf-8"))
    out: dict[str, dict] = {}
    for item in data.get("sitios") or []:
        sid = item.get("sitio_id")
        if not sid:
            continue
        out[str(sid)] = item.get("precios") or {}
    return out


def ids_conocidos() -> set[str]:
    return {str(s.get("id") or "") for s in cargar_sitios() if s.get("id")}


def nombres_conocidos() -> list[str]:
    return [str(s.get("nombre") or "") for s in cargar_sitios() if s.get("nombre")]


def por_id(sitio_id: str | None) -> dict | None:
    if not sitio_id:
        return None
    q = str(sitio_id).strip().lower()
    for s in cargar_sitios():
        if str(s.get("id") or "").lower() == q:
            return s
    return None


def precio_cop(sitio: dict) -> int | None:
    """Precio del dato del sitio. Mock de ocupacion/precios o tarifa_cop. Simulado."""
    sid = str(sitio.get("id") or "")
    mock = cargar_precios().get(sid) or {}
    if "precio_promedio_cop" in mock and mock.get("precio_promedio_cop") is not None:
        try:
            return int(mock["precio_promedio_cop"])
        except (TypeError, ValueError):
            pass
    raw = sitio.get("tarifa_cop")
    if raw is None:
        return None
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


def formato_precio(cop: int | None, moneda_extra: str | None = None, idioma: str = "es") -> str:
    if cop is None:
        if idioma == "en":
            return "no listed price in the database"
        return "sin precio listado en la base"
    cop_txt = f"{cop:,}".replace(",", ".")
    base = f"{cop_txt} COP (simulado)"
    extra = (moneda_extra or "").lower()
    if extra in ("eur", "euro", "euros"):
        eur = cop / COP_POR_EUR
        return f"{base}; aprox. {eur:.0f} EUR"
    if extra in ("usd", "dolar", "dolares", "dollar", "dollars"):
        usd = cop / COP_POR_USD
        return f"{base}; aprox. {usd:.0f} USD"
    return base


def tipo_canon(tipo: str | None) -> str | None:
    if not tipo:
        return None
    k = _norm(tipo).replace(" ", "")
    return _ALIAS_TIPO.get(k) or None


_STOP_CONSULTA = {
    "el", "la", "los", "las", "de", "del", "en", "un", "una", "al", "a", "y",
    "the", "of", "ir", "quiero", "ver", "vamos",
}


def consulta_tolerante(texto: str) -> str:
    """Normaliza (sin tildes) y quita prefijos tipo cc / centro comercial."""
    t = _norm(texto)
    t = re.sub(r"\bcentro comercial\b", " ", t)
    t = re.sub(r"\bcc\b", " ", t)
    t = re.sub(r"\bmall\b", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def _blob_sitio(s: dict) -> str:
    return _norm(
        f"{s.get('nombre','')} {s.get('id','')} {s.get('categoria','')} "
        f"{s.get('direccion','')} {s.get('categoria_original','')}"
    )


def _nombre_id(s: dict) -> str:
    return _norm(f"{s.get('nombre','')} {s.get('id','')}")


def _puntos_texto(s: dict, q: str) -> int:
    """0 = no hay match. Mayor = mejor (nombre/id antes que direccion)."""
    if not q:
        return 0
    nid = _nombre_id(s)
    blob = _blob_sitio(s)
    if nid == q:
        return 100
    if q in nid:
        return 80
    if q in blob:
        return 50
    toks = [w for w in q.split() if w not in _STOP_CONSULTA and len(w) >= 2]
    if not toks:
        return 0
    if all(w in nid for w in toks):
        return 70
    if all(w in blob for w in toks):
        return 40
    distintivos = [w for w in toks if len(w) >= 4 and w not in _GEO_EXTRA]
    if distintivos and any(w in nid for w in distintivos):
        return 60
    if distintivos and any(w in blob for w in distintivos):
        return 20
    return 0


def buscar_sitios(
    tipo: str | None = None,
    texto: str = "",
    zona: str = "",
    accesible: bool | None = None,
    limite: int = 8,
) -> list[dict]:
    """Equivalente backend de frontend/js/acciones.js buscar_sitios.

    Coincidencia tolerante: sin tildes, ignora prefijos cc/centro comercial,
    y acepta coincidencia parcial sobre nombre/id.
    """
    lista = list(cargar_sitios())
    cat = tipo_canon(tipo)
    if cat:
        lista = [s for s in lista if s.get("categoria") == cat]
    if accesible is True:
        lista = [s for s in lista if s.get("accesible")]
    q = consulta_tolerante(texto) or _norm(texto)
    if q:
        puntuados = []
        for s in lista:
            pts = _puntos_texto(s, q)
            if pts:
                puntuados.append((pts, s))
        puntuados.sort(key=lambda x: -x[0])
        if puntuados:
            mejor = puntuados[0][0]
            umbral = min(mejor, 70)
            lista = [s for pts, s in puntuados if pts >= umbral]
        else:
            lista = []
    z = _norm(zona)
    if z:
        lista = [
            s
            for s in lista
            if z in _norm(f"{s.get('direccion','')} {s.get('nombre','')} {s.get('id','')}")
        ]
    return lista[: max(1, min(12, int(limite or 8)))]


def detectar_moneda(texto: str) -> str | None:
    t = _norm(texto)
    if re.search(r"\b(euro|euros|eur)\b", t):
        return "eur"
    if re.search(r"\b(dolar|dolares|dollar|dollars|usd)\b", t):
        return "usd"
    return None


def detectar_busqueda(texto: str) -> dict:
    t = _norm(texto)
    tipo = None
    if re.search(r"\b(food|eat|comida|comer|gastro|restaur|frito|sazon|tipic)\b", t):
        tipo = "gastronomico"
    elif re.search(r"\b(playa|beach|praia)\b", t):
        tipo = "playa"
    elif re.search(r"\b(parque|park)\b", t):
        tipo = "parque"
    zona = ""
    if "prado" in t:
        zona = "prado"
    elif "riomar" in t:
        zona = "riomar"
    elif "malecon" in t:
        zona = "malecon"
    return {"tipo": tipo, "zona": zona, "texto": zona or "", "moneda": detectar_moneda(texto)}


def resumen_sitio(s: dict, moneda: str | None = None, idioma: str = "es") -> str:
    cop = precio_cop(s)
    precio = formato_precio(cop, moneda, idioma)
    dir_ = s.get("direccion") or ""
    return f"{s.get('nombre')} [{s.get('id')}] ({s.get('categoria')}): {precio}. {dir_}".strip()


def lista_para_prompt(sitios: list[dict], moneda: str | None, idioma: str = "es") -> str:
    if not sitios:
        return "(ninguna coincidencia en sitios.json)"
    return "\n".join(f"- {resumen_sitio(s, moneda, idioma)}" for s in sitios)


def nombres_permitidos_norm() -> set[str]:
    out = set(_GEO_EXTRA)
    for s in cargar_sitios():
        if s.get("nombre"):
            out.add(_norm(s["nombre"]))
        if s.get("id"):
            out.add(_norm(s["id"]))
        dir_ = s.get("direccion") or ""
        m = re.search(r",\s*([^,]+)$", dir_)
        if m:
            out.add(_norm(m.group(1)))
    out.discard("")
    return out


_RE_TITULO = re.compile(
    r"\b(?:La|El|Los|Las|The)\s+[A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ'’\-]{2,}"
    r"(?:\s+[A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ'’\-]{2,}){0,4}"
)
_RE_COMILLAS = re.compile(r"[«\"“']([^\"»”']{3,60})[\"»”']")


def menciones_inventadas(texto: str) -> list[str]:
    """Nombres tipo sitio que no estan en sitios.json (ni zonas conocidas)."""
    if not texto:
        return []
    permitidos = nombres_permitidos_norm()
    nombres = sorted(nombres_conocidos(), key=len, reverse=True)
    resto = texto
    for nom in nombres:
        resto = re.sub(re.escape(nom), " ", resto, flags=re.I)
    candidatos: list[str] = []
    for m in _RE_COMILLAS.findall(resto):
        candidatos.append(m.strip())
    for m in _RE_TITULO.finditer(resto):
        candidatos.append(m.group(0).strip())
    inventados = []
    vistos = set()
    for c in candidatos:
        n = _norm(c)
        if not n or n in vistos or len(n) < 4:
            continue
        vistos.add(n)
        if n in permitidos:
            continue
        if any(n in p or p in n for p in permitidos if len(p) >= 4):
            continue
        if n in {
            "la cueva", "el prado", "alto prado", "la 84", "la paz",
            "the map", "el mapa", "la base", "la lista",
        }:
            continue
        inventados.append(c)
    return inventados


def sanitizar_acciones(acciones: list | None) -> list[dict]:
    """Solo acciones de la lista cerrada, con ids y vistas validos."""
    if not isinstance(acciones, list):
        return []
    ids = ids_conocidos()
    limpias = []
    for item in acciones:
        if not isinstance(item, dict):
            continue
        nombre = str(item.get("nombre") or item.get("tipo") or "").strip()
        if nombre not in ACCIONES_CERRADAS:
            continue
        nombre = _ALIAS_ACCION.get(nombre, nombre)
        args = item.get("args") or item.get("payload") or {}
        if not isinstance(args, dict):
            args = {}
        args = dict(args)
        if nombre == "mostrar_vista":
            raw = str(args.get("vista") or "").lower()
            vista = "agente" if raw == "itinerario" else raw
            if vista not in VISTAS_PERMITIDAS:
                continue
            args = {"vista": vista}
        elif nombre == "abrir_ficha":
            sid = args.get("sitio_id") or args.get("sitio")
            s = por_id(str(sid) if sid else None)
            if not s:
                continue
            args = {"sitio_id": s["id"]}
        elif nombre == "ir_a":
            z = _norm(str(args.get("zona") or ""))
            zona = "puerto_colombia" if "puerto" in z else "barranquilla"
            args = {"zona": zona}
        elif nombre == "ruta":
            dest = por_id(str(args.get("destino") or ""))
            if not dest:
                continue
            modo = str(args.get("modo") or "pie").lower()
            if modo not in MODOS_RUTA:
                modo = "pie"
            orig = args.get("origen") or "mi_ubicacion"
            if orig != "mi_ubicacion" and orig not in ids:
                orig = "mi_ubicacion"
            args = {"origen": orig, "destino": dest["id"], "modo": modo}
        elif nombre == "armar_itinerario":
            raw_ids = args.get("sitios_ids") or args.get("ids") or []
            if not isinstance(raw_ids, list):
                raw_ids = []
            validos = [str(i) for i in raw_ids if str(i) in ids]
            args = {"sitios_ids": validos} if validos else {}
            if args.get("tipo"):
                cat = tipo_canon(str(args.get("tipo")))
                if cat:
                    args["tipo"] = cat
        elif nombre == "buscar_sitios":
            nuevo = {}
            cat = tipo_canon(args.get("tipo"))
            if cat:
                nuevo["tipo"] = cat
            if args.get("texto") is not None:
                nuevo["texto"] = str(args.get("texto"))[:80]
            if args.get("accesible") in (True, "true", "True"):
                nuevo["accesible"] = True
            if args.get("abierto_ahora") in (True, "true", "True"):
                nuevo["abierto_ahora"] = True
            args = nuevo
        elif nombre == "ruta_gastronomica":
            args = {"id": str(args.get("id") or "")[:80]}
        elif nombre == "cerrar_todo":
            args = {}
        limpias.append({"nombre": nombre, "args": args})
    return limpias
