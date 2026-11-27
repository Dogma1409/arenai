// ArenAI · gastro.js — rutas gastronomicas populares (bloque 4)
import { estado, emit } from "./state.js";
import { getRuta } from "./api.js";
import { t } from "./i18n.js";
import { refrescarCapas, enfocarSitio } from "./map.js";

function escaparHtml(texto) {
  return String(texto ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}


const SUB_PRIORIDAD = new Set([
  "popular-mercado", "popular-fritos", "popular-tipico", "popular-zona"
]);
const BAJAR = new Set([
  "plaza-mx-viva-norte", "plaza-del-parque", "plazoleta-mallplaza-buenavista",
  "mancora-cocina-fusion", "stadium-sports-bar-entretenimiento", "coliseo-sport-bar-84",
  "manuel-cocina", "palo-de-mango", "varadero", "cucayo", "a-bocas-del-rio", "muelle-1888"
]);

const TRAMOS_NO_A_PIE = [
  { a: "narcobollo", b: "plaza-del-pescado", aviso: "Norte → Barranquillita: este tramo no es a pie; usa transporte y luego camina el mercado." },
  { a: "fritos-donde-ruba", b: "plaza-del-pescado", aviso: "Norte → Barranquillita: este tramo no es a pie; usa transporte y luego camina el mercado." },
  { a: "zona-gastronomica-calle-84", b: "manglares-del-rio", aviso: "Calle 84 → Malecon: este tramo no es a pie; usa transporte entre zonas." },
  { a: "deliciosas-fritangas-la-84", b: "manglares-del-rio", aviso: "Calle 84 → Malecon: este tramo no es a pie; usa transporte entre zonas." },
  { a: "butifarras-monsa", b: "calle-del-hambre-soledad", aviso: "Centro de Soledad → Villa Rosa: este tramo no es a pie; usa transporte." },
  { a: "mercado-publico-de-soledad", b: "calle-del-hambre-soledad", aviso: "Centro de Soledad → Villa Rosa: este tramo no es a pie; usa transporte." }
];

let catalogo = { rutas: [] };

export function esProximamente(s) {
  if (!s) return false;
  const capa = String(s.capa || "").toLowerCase();
  const est = String(s.estado || "").toLowerCase();
  return capa === "proximamente" || est === "apertura_gradual" || est === "en_obra" || est === "planeado";
}

export function esOperando(s) {
  if (!s) return false;
  if (esProximamente(s)) return false;
  const capa = String(s.capa || "activo").toLowerCase();
  const est = String(s.estado || "operando").toLowerCase();
  return capa === "activo" && est === "operando";
}

function sitioDe(id) {
  return (estado.sitios || []).find(s => s.id === id);
}

function avisoTramo(a, b) {
  for (const t0 of TRAMOS_NO_A_PIE) {
    if ((t0.a === a && t0.b === b) || (t0.a === b && t0.b === a)) return t0.aviso;
  }
  return null;
}

export async function cargarRutasGastronomicas() {
  try {
    const r = await fetch("./data/rutas_gastronomicas.json");
    catalogo = await r.json();
  } catch (e) {
    catalogo = { rutas: [] };
  }
  pintarChipsGastro();
}

export function rutasGastronomicas() {
  return catalogo.rutas || [];
}

function pintarChipsEn(cont) {
  if (!cont) return;
  cont.innerHTML = "";
  for (const ruta of rutasGastronomicas()) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip-cat chip-gastro";
    b.dataset.ruta = ruta.id;
    b.setAttribute("aria-pressed", String(estado.rutaGastroId === ruta.id));
    b.textContent = ruta.nombre;
    b.addEventListener("click", () => elegirRutaGastro(ruta.id));
    cont.appendChild(b);
  }
}

export function pintarChipsGastro() {
  pintarChipsEn(document.getElementById("chips-gastro"));
  pintarChipsEn(document.getElementById("chips-gastro-chat"));
}

function pintarDetalle(ruta, paradasActivas, proximas, avisos) {
  const caja = document.getElementById("detalle-gastro");
  if (!caja) return;
  const lineasActivas = paradasActivas.map((p, i) => {
    const s = sitioDe(p.sitio_id);
    const nom = s ? s.nombre : p.sitio_id;
    return `<li><button type="button" class="link-sitio" data-id="${escaparHtml(p.sitio_id)}">${i + 1}. ${escaparHtml(nom)}</button> — ${escaparHtml(p.rol || "")}</li>`;
  }).join("");
  const lineasProx = proximas.map(p => {
    const s = sitioDe(p.sitio_id);
    const nom = s ? s.nombre : p.sitio_id;
    return `<li class="gastro-prox">${escaparHtml(nom)} — Proximamente (no abierto hoy). ${escaparHtml(p.nota || "")}</li>`;
  }).join("");
  const avisosHtml = avisos.map(a => `<p class="gastro-aviso">${escaparHtml(a)}</p>`).join("");
  caja.style.display = "";
  caja.innerHTML = `
    <div class="gastro-titulo">${escaparHtml(ruta.nombre)}</div>
    <p class="gastro-desc">${escaparHtml(ruta.descripcion || "")}</p>
    <div class="gastro-meta">${escaparHtml(ruta.mejor_horario || "")} · ${escaparHtml(ruta.modo_desplazamiento || "")}</div>
    <div class="gastro-lbl">Paradas activas</div>
    <ol class="gastro-ol">${lineasActivas}</ol>
    ${proximas.length ? `<div class="gastro-lbl">Paradas proximamente</div><ul class="gastro-ul">${lineasProx}</ul>` : ""}
    ${avisosHtml}`;
  caja.querySelectorAll(".link-sitio").forEach(btn => {
    btn.addEventListener("click", () => {
      enfocarSitio(btn.dataset.id);
      emit("sitio-click", btn.dataset.id);
    });
  });
}

export async function elegirRutaGastro(rutaId) {
  const ruta = rutasGastronomicas().find(r => r.id === rutaId);
  if (!ruta) return;
  estado.rutaGastroId = rutaId;

  const paradasActivas = [];
  for (const p of ruta.paradas || []) {
    const s = sitioDe(p.sitio_id);
    if (s && esOperando(s)) paradasActivas.push(p);
    else if (s && esProximamente(s)) continue;
    else if (s) paradasActivas.push(p);
  }
  const proximas = ruta.paradas_proximamente || [];

  const paths = [];
  const avisos = [];
  for (let i = 0; i < paradasActivas.length - 1; i++) {
    const a = sitioDe(paradasActivas[i].sitio_id);
    const b = sitioDe(paradasActivas[i + 1].sitio_id);
    if (!a || !b) continue;
    const noPie = avisoTramo(a.id, b.id);
    if (noPie) {
      avisos.push(noPie);
      continue;
    }
    try {
      const real = await getRuta({ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }, "foot");
      if (real.geometria && real.geometria.length >= 2) {
        paths.push({ path: real.geometria.map(p => [p[0], p[1]]), color: [166, 90, 42, 250] });
      }
    } catch (e) {
      avisos.push(`No se pudo trazar a pie ${a.nombre} → ${b.nombre} (OSRM).`);
    }
  }

  estado.rutaEnMapa = {
    geometria: paths.length ? paths[0].path : [],
    paths,
    ruta_real: paths.length > 0,
    gastro: true
  };
  refrescarCapas();
  pintarChipsGastro();
  pintarDetalle(ruta, paradasActivas, proximas, avisos);

  const primero = paradasActivas[0] && sitioDe(paradasActivas[0].sitio_id);
  if (primero) enfocarSitio(primero.id);
  emit("ir-al-mapa");
  emit("toast", ruta.nombre);
}

export function textoComidaPopular(texto, en) {
  const q = (texto || "").toLowerCase();
  const sazon = /saz[oó]n/.test(q);
  const hambre = /calle del hambre|villa rosa/.test(q);
  const tipica = /t[ií]pic|coste[nñ]a|colombian/.test(q);
  const comida = /d[oó]nde como|donde como|comida|comer|gastr|frito|mercado|plaza/.test(q);

  if (sazon) {
    return en
      ? "Mercado Sazon Atlantico (Puerto Colombia): the building is finished but operations are not confirmed (source 7 Oct 2026). It is on the Coming soon layer, not an open stop for eating today."
      : "Mercado Sazon Atlantico (Puerto Colombia): la obra esta terminada, pero la operacion no esta confirmada (fuente 7-oct-2026). Va en la capa Proximamente; no lo recomiendo como abierto ni como parada para comer hoy.";
  }

  if (!comida && !hambre && !tipica) return null;

  if (hambre && !tipica) {
    return en
      ? "Calle del Hambre (Villa Rosa, Soledad) is a popular fast-food corridor, not a market plaza and not documented coastal typical food. Better in the afternoon or night. Pin = Calle 53B x Carrera 14."
      : "La Calle del Hambre (Villa Rosa, Soledad) es un corredor de comidas rapidas de economia popular, no una plaza de mercado ni un eje documentado de comida tipica costena. Mejor en la tarde o la noche. El pin es Calle 53B con carrera 14.";
  }

  const sitios = estado.sitios || [];
  const prior = sitios.filter(s => esOperando(s) && SUB_PRIORIDAD.has(s.subcategoria) && !BAJAR.has(s.id));
  const mercado = prior.filter(s => s.subcategoria === "popular-mercado");
  const fritos = prior.filter(s => s.subcategoria === "popular-fritos");
  const tipicos = prior.filter(s => s.subcategoria === "popular-tipico");
  const zonas = prior.filter(s => s.subcategoria === "popular-zona" && s.id !== "calle-del-hambre-soledad");

  let lista = [];
  if (tipica) lista = [...mercado, ...fritos, ...tipicos];
  else lista = [...mercado, ...fritos, ...tipicos, ...zonas];

  const vistos = new Set();
  const nombres = [];
  for (const s of lista) {
    if (vistos.has(s.id) || BAJAR.has(s.id)) continue;
    vistos.add(s.id);
    nombres.push(s.nombre);
    if (nombres.length >= 6) break;
  }

  let extra = "";
  if (hambre && tipica) {
    extra = en
      ? " Calle del Hambre is popular fast food, not typical coastal cooking."
      : " La Calle del Hambre es comidas rapidas de economia popular, no plaza ni comida tipica costena.";
  }

  if (!nombres.length) {
    return en
      ? "I do not have operating popular-market stops to recommend right now."
      : "No tengo paradas populares de mercado en operacion para recomendarte ahora.";
  }

  return (en
    ? "For Colombian / coastal popular food, start with markets and fritanga spots (not mall food courts): "
    : "Para comida colombiana/costena popular, priorizo plazas de mercado y fritos (no plazoletas de mall): ")
    + nombres.join(", ") + "." + extra;
}

export function aplicarIdiomaGastro() {
  const a = document.getElementById("lbl-gastro");
  if (a) a.textContent = t("gastro.titulo");
  const b = document.getElementById("lbl-gastro-chat");
  if (b) b.textContent = t("gastro.titulo");
}
