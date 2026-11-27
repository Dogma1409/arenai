# ArenAI

MVP (producto minimo viable) de plataforma B2G para la Alcaldia de Barranquilla rumbo al Mundial 2034.
Mapa 3D que predice la llegada de visitantes, reparte el flujo entre sitios turisticos y
alerta a la entities con acciones concretas.

**Todos los datos operativos son simulados.** El mapa y las coordenadas si son reales.

## Correrlo

```bash
cd arenai/frontend
python3 -m http.server 5173
# abrir http://localhost:5173
```

No abrir con doble clic (`file://`): los modulos ES y `fetch` fallan.

Requisito: Python 3 y un navegador con WebGL (Chrome o Edge). Sin build, sin `npm install`, sin claves.

## Estructura

- `frontend/` — el front completo (HTML + CSS + JS sin build, CDN)
- `docs/api.md` — contrato de endpoints (guia del backend de la Fase 2)
- `docs/decisiones.md` — que es simulado, que es real, que fuente se uso
- `_viejo/` — prototipo Three.js abandonado, conservado como referencia

## Fases

1. Front completo navegable con mocks (**hecho**)
2. Prediccion + semaforo + caso Boca — backend FastAPI + modelo
3. Alertas + panel Alcaldia + NL
4. Agente turista + itinerario + rutas
5. Inclusion, voz, idiomas, informal, reciclaje

## Identidad

Tema claro: fondo `#FBF8F1`, texto `#16161A`, acentos `#D62828` `#F4C430` `#2A9D4B` `#1D6FA3`.
Montserrat. Promesa: "La ciudad inteligente que se anticipa".

## Hook anti-basura

El hook `scripts/pre-commit-antibasura` bloquea caracteres fuera de ASCII+espanol
en lo que se va a commitear (deja pasar tildes, eñes y los emojis del proyecto).

Instalarlo (una vez, en este repo):

```bash
cp scripts/pre-commit-antibasura .git/hooks/pre-commit
chmod +x .git/hooks/pre-commit
```

Tras copiarlo, `git commit` lo corre solo. Tambien se puede ejecutar a mano sobre
lo ya en stage.

