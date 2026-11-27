// ArenAI · rutas.js — rutas a pie (distancia, tiempo, seguridad aproximada)
import { estado, emit } from "./state.js";
import { getRuta, getRutaDatos } from "./api.js";
import { t } from "./i18n.js";
import { refrescarCapas, enfocarSitio, ajustarARuta, getDatosCapas } from "./map.js";

const $ = (id) => document.getElementById(id);

/**
 * Compone la ruta que se dibuja en el mapa.
 *
 * Los datos de seguridad y la recomendacion siguen viniendo del mock
 * (puntaje 1-5 cargado a mano por zona). El trazado, la distancia y la
 * duracion salen de OSRM, que calcula la ruta real por calles.
 *
 * Si OSRM falla (sin red, timeout de 8 s, respuesta vacia) se conserva la
 * linea recta del mock y la ruta queda marcada como "ruta aproximada".
 */
export async function tramarRuta(origenId, destinoId, modo = "foot") {
  const datos = await getRutaDatos({ origenId, destinoId });
  const origen = estado.sitios.find(s => s.id === origenId);
  const destino = estado.sitios.find(s => s.id === destinoId);
  if (!origen || !destino) return datos;

  try {
    const real = await getRuta(origen, destino, modo);
    datos.geometria = real.geometria;
    datos.distancia_m = real.distancia_m;
    datos.tiempo_min = Math.round(real.duracion_min);
    datos.ruta_real = true;
  } catch (e) {
    console.warn("[arenai] OSRM no respondio; se usa la linea recta.", e.message);
    datos.ruta_real = false;
    datos.nota_ruta = t("ruta.aproximada");
  }
  if (modo === "foot") {
    await asegurarZonasSeguridad();
    datos.avisoSeguridad = geometriaCercaDeZona(datos.geometria);
  }
  if (Array.isArray(datos.geometria) && datos.geometria.length >= 2) {
    const aviso = datos.avisoSeguridad;
    const color = modo === "foot" ? (aviso ? COLOR_AMBAR : COLOR_PIE) : COLOR_BUS;
    datos.paths = [{
      path: datos.geometria.map(p => [p[0], p[1]]),
      color
    }];
  }
  return datos;
}

/**
 * Calcula y dibuja una ruta a pie entre dos sitios.
 * La seguridad es un puntaje 1-5 aproximado cargado a mano por zona,
 * siempre etiquetado como "aproximado · fuentes públicas".
 */
export async function calcularRuta(origenId, destinoId) {
  if (!origenId || !destinoId) return null;
  if (origenId === destinoId) {
    emit("toast", t("ruta.mismoSitio"));
    return null;
  }
  try {
    const ruta = await tramarRuta(origenId, destinoId);
    estado.rutaEnMapa = ruta;
    estado.rutaActiva = ruta;
    refrescarCapas();
    if (mapaVoltea()) enfocarSitio(destinoId);
    emit("ruta-lista", ruta);
    return ruta;
  } catch (e) {
    emit("toast", e.message);
    return null;
  }
}

/** Helper: pide al mapa el flyTo sin importar si ya esta listo */
function mapaVoltea() { return true; }

export function pintarTarjetaRuta(ruta, cont) {
  if (!ruta || !cont) return;
  const seguridadColor = ruta.seguridad.puntaje <= 2 ? "var(--verde)"
    : ruta.seguridad.puntaje <= 3.4 ? "var(--amarillo)" : "var(--rojo)";
  cont.innerHTML = `
    <div class="ruta-card">
      <div style="font-size:11px;color:var(--muted-2);margin-bottom:6px">${t("ruta.titulo")}</div>
      <div class="ruta-metricas">
        <div class="ruta-met"><div class="val">${(ruta.distancia_m / 1000).toFixed(1)} km</div><div class="lbl">${t("ag.distancia")}</div></div>
        <div class="ruta-met"><div class="val">${ruta.tiempo_min} min</div><div class="lbl">${t("ag.tiempo")}</div></div>
        <div class="ruta-met"><div class="val" style="color:${seguridadColor}">${ruta.seguridad.puntaje}/5</div><div class="lbl">${t("ag.seguridad")}</div></div>
      </div>
      <div style="font-size:11px;color:var(--muted);line-height:1.5">${ruta.recomendacion}</div>
      <div style="font-size:10px;color:var(--muted-2);margin-top:5px">${ruta.seguridad.etiqueta}</div>
      <div style="margin-top:7px"><span class="nota-approx">${ruta.seguridad.nota}</span></div>
    </div>`;
}


/** Ruta OSRM entre coordenadas (ficha Cómo llegar y acciones del chat). */
export async function tramarRutaDesdeCoords(origen, destino, modo = "foot") {
  const real = await getRuta(origen, destino, modo);
  await asegurarZonasSeguridad();
  const aviso = modo === "foot" ? geometriaCercaDeZona(real.geometria) : null;
  const ruta = {
    geometria: real.geometria,
    distancia_m: real.distancia_m,
    tiempo_min: Math.round(real.duracion_min),
    ruta_real: true,
    avisoSeguridad: aviso,
    paths: [{
      path: real.geometria.map(p => [p[0], p[1]]),
      color: modo === "foot" ? (aviso ? COLOR_AMBAR : COLOR_PIE) : COLOR_BUS
    }]
  };
  estado.rutaEnMapa = ruta;
  estado.rutaActiva = ruta;
  refrescarCapas();
  if (ruta.paths?.length) ajustarARuta(ruta.paths);
  return ruta;
}

const ID_ESTADIO = "estadio-metropolitano-roberto-melendez";
const DIST_PIE_M = 2000;
const BUFFER_ZONA_M = 100;
const BBOX_METRO = { minLat: 10.78, maxLat: 11.12, minLng: -75.05, maxLng: -74.68 };
const COLOR_PIE = [29, 111, 163, 250];
const COLOR_BUS = [201, 132, 18, 250];
const COLOR_AMBAR = [244, 196, 48, 250];

let zonasCache = null;

function zonasSeguridad() {
  const d = getDatosCapas && getDatosCapas();
  if (d && Array.isArray(d.zonas) && d.zonas.length) return d.zonas;
  return Array.isArray(zonasCache) ? zonasCache : [];
}

/** Carga las zonas del JSON si el mapa aun no las tiene. Independiente de la capa. */
export async function asegurarZonasSeguridad() {
  if (zonasSeguridad().length) return zonasSeguridad();
  try {
    const z = await fetch("./data/zonas_seguridad.json").then(r => r.json());
    zonasCache = Array.isArray(z) ? z : [];
  } catch (e) {
    zonasCache = [];
  }
  return zonasCache;
}

function puntoDe(p) {
  if (Array.isArray(p)) return { lng: Number(p[0]), lat: Number(p[1]) };
  return { lng: Number(p.lng), lat: Number(p.lat) };
}

/** Distancia en metros de un punto a un segmento (aprox. local). */
function distPuntoSegmentoM(p, a, b) {
  const mLat = 111320;
  const mLng = 111320 * Math.cos((p.lat * Math.PI) / 180);
  const ax = (a.lng - p.lng) * mLng;
  const ay = (a.lat - p.lat) * mLat;
  const bx = (b.lng - p.lng) * mLng;
  const by = (b.lat - p.lat) * mLat;
  const abx = bx - ax;
  const aby = by - ay;
  const ab2 = abx * abx + aby * aby;
  let t = 0;
  if (ab2 > 0) t = Math.max(0, Math.min(1, (-ax * abx - ay * aby) / ab2));
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  return Math.hypot(cx, cy);
}

/**
 * True si la polilinea cruza o pasa a menos de 100 m de una zona
 * (centro + radio_m) de zonas_seguridad.json.
 */
export function geometriaCercaDeZona(geometria, bufferM = BUFFER_ZONA_M) {
  const zonas = zonasSeguridad();
  if (!Array.isArray(geometria) || geometria.length < 2 || !zonas.length) return false;
  for (const z of zonas) {
    if (!z || !Array.isArray(z.centro) || z.centro.length < 2) continue;
    const centro = { lng: Number(z.centro[0]), lat: Number(z.centro[1]) };
    if (!Number.isFinite(centro.lat) || !Number.isFinite(centro.lng)) continue;
    const radio = (Number(z.radio_m) || 0) + bufferM;
    for (let i = 0; i < geometria.length - 1; i++) {
      const a = puntoDe(geometria[i]);
      const b = puntoDe(geometria[i + 1]);
      if (!Number.isFinite(a.lat) || !Number.isFinite(b.lat)) continue;
      if (distPuntoSegmentoM(centro, a, b) <= radio) return true;
    }
  }
  return false;
}

export function colorTramoPie(geometria) {
  return geometriaCercaDeZona(geometria) ? COLOR_AMBAR : COLOR_PIE;
}

export function htmlAvisoSeguridadPie() {
  return `<div class="aviso-seg-pie">
    <div class="aviso-seg-txt">${escaparTxt(t("ruta.avisoSeguridad"))}</div>
    <div class="aviso-seg-sug">${escaparTxt(t("ruta.mejorBusTaxi"))}</div>
  </div>`;
}

export function haversineM(a, b) {
  const R = 6371000;
  const rad = d => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

export function enAreaMetropolitana(pto) {
  if (!pto || pto.lat == null || pto.lng == null) return false;
  return pto.lat >= BBOX_METRO.minLat && pto.lat <= BBOX_METRO.maxLat
    && pto.lng >= BBOX_METRO.minLng && pto.lng <= BBOX_METRO.maxLng;
}

export function sitioEstadio() {
  return (estado.sitios || []).find(s => s.id === ID_ESTADIO)
    || (estado.sitios || []).find(s => s.id === "estadio-metropolitano");
}

export function pedirGeolocalizacion() {
  return new Promise(resolve => {
    if (!navigator.geolocation) { resolve(null); return; }
    navigator.geolocation.getCurrentPosition(
      pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
    );
  });
}

/** Partida: GPS si esta en el area metro; si no, Estadio Metropolitano. */
export async function resolverPartidaItinerario(forzarSitioId) {
  if (forzarSitioId) {
    const s = (estado.sitios || []).find(x => x.id === forzarSitioId);
    if (s) {
      const partida = {
        lat: s.lat, lng: s.lng, tipo: "sitio", sitioId: s.id,
        nombre: s.nombre, sePuedeCambiar: true
      };
      estado.partidaItinerario = partida;
      return partida;
    }
  }
  if (estado.partidaItinerario && estado.partidaItinerario.tipo === "sitio") {
    return estado.partidaItinerario;
  }
  const gps = await pedirGeolocalizacion();
  if (gps && enAreaMetropolitana(gps)) {
    estado.origenUsuario = gps;
    const partida = { ...gps, tipo: "gps", sePuedeCambiar: true, nombre: null };
    estado.partidaItinerario = partida;
    return partida;
  }
  const est = sitioEstadio();
  const partida = est
    ? { lat: est.lat, lng: est.lng, tipo: "estadio", sitioId: est.id, nombre: est.nombre, sePuedeCambiar: true }
    : { lat: 10.9269, lng: -74.8006, tipo: "estadio", sitioId: ID_ESTADIO, nombre: "Estadio Metropolitano", sePuedeCambiar: true };
  estado.partidaItinerario = partida;
  return partida;
}

export function ordenarVecinoCercano(origen, sitios) {
  const restantes = sitios.filter(Boolean);
  const orden = [];
  let actual = origen;
  while (restantes.length) {
    let mejor = 0;
    let mejorD = Infinity;
    for (let i = 0; i < restantes.length; i++) {
      const d = haversineM(actual, restantes[i]);
      if (d < mejorD) { mejorD = d; mejor = i; }
    }
    const next = restantes.splice(mejor, 1)[0];
    orden.push(next);
    actual = next;
  }
  return orden;
}

/**
 * Traza el itinerario por calles (OSRM). Nunca linea recta.
 * Tramo < ~2 km a pie; si no, routed-car etiquetado bus/taxi.
 */
export async function trazarItinerarioReal(sitiosOrden, partida) {
  const paths = [];
  const tramos = [];
  const puntos = [partida, ...sitiosOrden];
  let distTotal = 0;
  let minTotal = 0;
  await asegurarZonasSeguridad();

  for (let i = 0; i < puntos.length - 1; i++) {
    const a = puntos[i];
    const b = puntos[i + 1];
    const recta = haversineM(a, b);
    const modoOsrm = recta < DIST_PIE_M ? "foot" : "car";
    const modoUi = modoOsrm === "foot" ? "pie" : "bus_taxi";
    try {
      const real = await getRuta({ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }, modoOsrm);
      if (!real.geometria || real.geometria.length < 2) throw new Error("sin geometria");
      const dist = real.distancia_m;
      const mins = Math.round(real.duracion_min);
      distTotal += dist;
      minTotal += mins;
      const aviso = modoOsrm === "foot" && geometriaCercaDeZona(real.geometria);
      paths.push({
        path: real.geometria.map(p => [p[0], p[1]]),
        color: modoOsrm === "foot" ? (aviso ? COLOR_AMBAR : COLOR_PIE) : COLOR_BUS
      });
      tramos.push({
        origen: a, destino: b, ok: true, modo: modoUi,
        distancia_m: dist, tiempo_min: mins,
        avisoSeguridad: aviso
      });
    } catch (e) {
      tramos.push({ origen: a, destino: b, ok: false, modo: modoUi });
    }
  }

  const ruta = {
    paths,
    geometria: paths.length ? paths[0].path : [],
    ruta_real: paths.length > 0,
    itinerario: true,
    tramos,
    paradas: sitiosOrden,
    partida,
    distancia_m: distTotal,
    tiempo_min: minTotal
  };
  estado.rutaEnMapa = ruta;
  estado.itinerarioActivo = true;
  refrescarCapas();
  if (paths.length) ajustarARuta(paths);
  return ruta;
}

export function cerrarItinerario() {
  estado.itinerarioActivo = false;
  estado.eligiendoPartida = false;
  if (estado.rutaEnMapa && estado.rutaEnMapa.itinerario) {
    estado.rutaEnMapa = null;
  }
  refrescarCapas();
  pintarPanelItin();
}

export function nuevoItinerario() {
  estado.paradasItinerario = [];
  estado.partidaItinerario = null;
  cerrarItinerario();
  mostrarOverlayItin(false);
}

export function mostrarOverlayItin(visible) {
  const el = $("overlay-itin");
  if (!el) return;
  const show = visible !== false && (estado.paradasItinerario.length > 0 || visible === true);
  el.classList.toggle("itin-oculto", !show);
}

function nombreSitio(s) {
  return s?.nombre || s?.id || "";
}

function etiquetaPartida() {
  const p = estado.partidaItinerario;
  if (!p) return t("ag.eligePartida");
  if (p.tipo === "gps") return t("ag.partidaGps");
  if (p.tipo === "sitio") return t("ag.partidaSitio", { nombre: p.nombre || "" });
  return t("ag.partidaEstadio");
}

function htmlTramos(ruta) {
  if (!ruta || !Array.isArray(ruta.tramos) || !ruta.tramos.length) return "";
  const paradas = (ruta.paradas || estado.paradasItinerario || [])
    .map((s, i) => `<li>${i + 1}. ${escaparTxt(s.nombre)}</li>`).join("");
  const lis = [];
  for (const tr of ruta.tramos) {
    const dest = nombreSitio(tr.destino);
    const orig = tr.origen?.tipo === "gps"
      ? t("ag.partidaGps")
      : (nombreSitio(tr.origen) || (tr.origen?.tipo === "estadio" ? "Estadio Metropolitano" : ""));
    if (!tr.ok) {
      lis.push(`<li class="itin-tramo fallo">${escaparTxt(orig)} → ${escaparTxt(dest)}: ${t("ag.tramoNoDisp")}</li>`);
      continue;
    }
    const modo = tr.modo === "pie" ? t("ag.modoPie") : t("ag.modoBusTaxi");
    const km = (tr.distancia_m / 1000).toFixed(1);
    const avisoHtml = tr.avisoSeguridad ? htmlAvisoSeguridadPie() : "";
    lis.push(`<li class="itin-tramo${tr.avisoSeguridad ? " aviso" : ""}">${escaparTxt(orig)} → ${escaparTxt(dest)} · ${modo} · ${km} km · ${tr.tiempo_min} min${avisoHtml}</li>`);
  }
  const tot = t("ag.resumenTotal", {
    km: (ruta.distancia_m / 1000).toFixed(1),
    min: String(ruta.tiempo_min)
  });
  return `${paradas ? `<ol>${paradas}</ol>` : ""}<ul style="list-style:none;margin:0;padding:0">${lis.join("")}</ul><div class="itin-total">${tot}</div>`;
}

function escaparTxt(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

export function pintarPanelItin(ruta) {
  const n = estado.paradasItinerario.length;
  const paradasEl = $("itin-paradas-txt");
  const partidaEl = $("itin-partida");
  const resumenEl = $("itin-resumen");
  const btnVer = $("btn-ver-itin");
  const btnCerrar = $("btn-cerrar-itin");
  const btnNuevo = $("btn-nuevo-itin");
  if (btnVer) btnVer.textContent = t("ag.verItinerario");
  if (btnCerrar) btnCerrar.textContent = t("ag.cerrarItinerario");
  if (btnNuevo) btnNuevo.textContent = t("ag.nuevoItinerario");
  if (paradasEl) paradasEl.textContent = t("ag.paradasN", { n });
  if (partidaEl) {
    partidaEl.innerHTML = `${escaparTxt(etiquetaPartida())}
      <button type="button" class="link-partida" id="btn-cambiar-partida">${t("ag.cambiarPartida")}</button>`;
    const btn = $("btn-cambiar-partida");
    if (btn) btn.addEventListener("click", () => toggleEligePartida(true));
  }
  const r = ruta || (estado.rutaEnMapa && estado.rutaEnMapa.itinerario ? estado.rutaEnMapa : null);
  if (resumenEl) {
    if (r && r.tramos) resumenEl.innerHTML = htmlTramos(r);
    else if (n) {
      resumenEl.innerHTML = `<ol>${estado.paradasItinerario.map(s => `<li>${escaparTxt(s.nombre)}</li>`).join("")}</ol>`;
    } else resumenEl.innerHTML = "";
  }
  mostrarOverlayItin(n > 0);
}

function toggleEligePartida(on) {
  estado.eligiendoPartida = !!on;
  const caja = $("itin-elige-partida");
  const sel = $("itin-sel-partida");
  if (!caja || !sel) return;
  caja.hidden = !on;
  if (!on) return;
  const sitios = [...(estado.sitios || [])].sort((a, b) => String(a.nombre).localeCompare(b.nombre, "es"));
  const actual = estado.partidaItinerario?.sitioId || "";
  sel.innerHTML = `<option value="">${t("ag.eligePartida")}</option>`
    + sitios.map(s => `<option value="${escaparTxt(s.id)}"${s.id === actual ? " selected" : ""}>${escaparTxt(s.nombre)}</option>`).join("");
}

export async function elegirPartidaSitio(sitioId) {
  if (!sitioId) return;
  await resolverPartidaItinerario(sitioId);
  estado.eligiendoPartida = false;
  toggleEligePartida(false);
  pintarPanelItin();
  if (estado.itinerarioActivo && estado.paradasItinerario.length) {
    await verItinerarioUsuario();
  }
}

export async function agregarAItinerario(id) {
  const s = (estado.sitios || []).find(x => x.id === id);
  if (!s) return;
  if (estado.eligiendoPartida) {
    await elegirPartidaSitio(id);
    emit("toast", t("ag.partidaSitio", { nombre: s.nombre }));
    return;
  }
  if (estado.paradasItinerario.some(p => p.id === id)) {
    emit("toast", t("ag.yaEnItin"));
    mostrarOverlayItin(true);
    pintarPanelItin();
    return;
  }
  estado.paradasItinerario = [...estado.paradasItinerario, s];
  mostrarOverlayItin(true);
  pintarPanelItin();
  emit("toast", t("ag.agregadoItin"));
  if (!estado.partidaItinerario) {
    resolverPartidaItinerario().then(() => pintarPanelItin());
  }
}

export async function verItinerarioUsuario() {
  if (!estado.paradasItinerario.length) {
    emit("toast", t("ag.itinMinimo"));
    return null;
  }
  emit("toast", t("ag.itinCargando"));
  const resumenEl = $("itin-resumen");
  if (resumenEl) resumenEl.textContent = t("ag.itinCargando");
  const partida = await resolverPartidaItinerario();
  const orden = ordenarVecinoCercano(partida, estado.paradasItinerario);
  estado.paradasItinerario = orden;
  const ruta = await trazarItinerarioReal(orden, partida);
  pintarPanelItin(ruta);
  return ruta;
}

export function conectarOverlayItin() {
  const ver = $("btn-ver-itin");
  const cerrar = $("btn-cerrar-itin");
  const nuevo = $("btn-nuevo-itin");
  const sel = $("itin-sel-partida");
  if (ver) ver.addEventListener("click", () => verItinerarioUsuario());
  if (cerrar) cerrar.addEventListener("click", () => cerrarItinerario());
  if (nuevo) nuevo.addEventListener("click", () => nuevoItinerario());
  if (sel) {
    sel.addEventListener("change", () => {
      if (sel.value) elegirPartidaSitio(sel.value);
    });
  }
  pintarPanelItin();
}
