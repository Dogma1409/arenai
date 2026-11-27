"""Prueba de anonimizar voces (frase de Juan Perez).

No persiste el original. Clasifica ruido / negativo.
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.services.privacidad import anonimizar, recortar  # noqa: E402
from app.services.voces import es_opinion, preparar_voz  # noqa: E402

FRASE = (
    "Soy Juan Perez, cc 1.234.567.890, mi cel 300 123 4567, "
    "juan@gmail.com, hay mucho ruido en el Malecon"
)
FRASE_ACENTOS = (
    "Soy Juan Pérez, cc 1.234.567.890, mi cel 300 123 4567, "
    "juan@gmail.com, hay mucho ruido en el Malecón"
)


def _ok(cond, msg):
    if not cond:
        raise SystemExit("FALLO: " + msg)
    print("  ok:", msg)


def main() -> int:
    print("=== anonimizar ===")
    for etiqueta, frase in (("sin acentos", FRASE), ("con acentos", FRASE_ACENTOS)):
        print("--", etiqueta)
        out = anonimizar(frase)
        print("  salida:", out)
        _ok("[NOMBRE]" in out, "nombre -> [NOMBRE]")
        _ok("[DOCUMENTO]" in out, "cedula -> [DOCUMENTO]")
        _ok("[TELEFONO]" in out, "celular -> [TELEFONO]")
        _ok("[CORREO]" in out, "correo -> [CORREO]")
        _ok("Juan" not in out and "Perez" not in out and "Pérez" not in out, "sin nombre original")
        _ok("1.234.567.890" not in out, "sin cedula original")
        _ok("300 123 4567" not in out and "3001234567" not in out, "sin telefono original")
        _ok("juan@gmail.com" not in out, "sin correo original")
        _ok("Malecon" in out or "Malecón" in out, "lugar Malecón se conserva")
        _ok("ruido" in out.lower(), "la queja de ruido se conserva")

    print("=== clasificar y guardar ===")
    voz = preparar_voz(FRASE_ACENTOS, hora=15, fecha="2026-12-05")
    print("  voz:", {k: voz[k] for k in voz})
    _ok("texto" not in voz, "no hay campo texto original")
    _ok("Juan" not in voz["texto_anonimizado"], "guardado sin Juan")
    _ok(voz["tema"] == "ruido", "tema ruido")
    _ok(voz["tono"] == "negativo", "tono negativo")
    _ok(voz["sitio"] == "gran-malecon-del-rio", "sitio Malecón")
    _ok(es_opinion(FRASE_ACENTOS), "intencion opinion")
    _ok(len(recortar(FRASE_ACENTOS + ("x" * 600))) == 500, "maximo 500")
    print("TODAS LAS PRUEBAS OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())