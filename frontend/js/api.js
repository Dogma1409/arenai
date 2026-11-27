// ArenAI · api.js — UNICA puerta de datos
// Decide mock o backend por funcion. Si el backend falla, cae al mock y
// avisa con el evento 'arenai:offline'. Las fases 2-5 solo cambian esto.

import { USE_MOCKS, API_BASE, API_TIMEOUT_MS, MOCK_OVERRIDES } from "./config.js";
import { mocks } from "./mocks.js";

const offlineListeners = new Set();
export function onOffline(fn) { offlineListeners.add(fn); return () => offlineListeners.delete(fn); }
function avisarOffline() {
  for (const fn of offlineListeners) { try { fn(); } catch (e) { console.warn(e); } }
}

/**
 * Normaliza la respuesta del backend al formato que usa el front.
 *
 * El backend entrega `ocupacion_pct` como PORCENTAJE (118.0 = 118 %), que es
 * el contrato oficial. El front trabaja internamente con la RAZON (1.18), que
 * es lo que espera el semaforo (0.60 / 0.85). Convertimos una sola vez, aqui,
 * para que ningun modulo del front cambie y no se toque nada visual.
 */
function aRazon(respuesta) {
  if (!respuesta) return respuesta;
  const convertir = (r) => {
    if (!r || typeof r.ocupacion_pct !== "number") return r;
    // el backend manda porcentaje; el mock ya manda razon
    if (r.ocupacion_pct > 2) {
      return { ...r, ocupacion_pct: r.ocupacion_pct / 100 };
    }
    return r;
  };
  if (Array.isArray(respuesta.sitios)) {
    return { ...respuesta, sitios: respuesta.sitios.map(convertir) };
  }
  if (Array.isArray(respuesta.puntos)) {
    return { ...respuesta, puntos: respuesta.puntos.map(convertir) };
  }
  return respuesta;
}

// ¿esta funcion en modo mock?
// MOCK_OVERRIDES tiene prioridad: si la funcion esta ahi, manda su valor.
// false = backend · true = mock. USE_MOCKS solo aplica a lo que NO esta listado.
function esMock(nombre) {
  if (Object.prototype.hasOwnProperty.call(MOCK_OVERRIDES, nombre)) {
    return MOCK_OVERRIDES[nombre];
  }
  return USE_MOCKS;
}

// Llama al backend y cae al mock si falla (reintenta 1 vez: cold start de Render)
async function conBackend(nombre, ruta, opciones) {
  const { __args, ...fetchOpts } = opciones || {};
  let lastMsg = "";
  for (let intento = 0; intento < 2; intento++) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), API_TIMEOUT_MS);
      const res = await fetch(`${API_BASE}${ruta}`, { ...fetchOpts, signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastMsg = err && err.message ? err.message : String(err);
    }
  }
  console.warn(`[arenai] ${nombre} sin backend (${lastMsg}); uso mock.`);
  avisarOffline();
  const args = __args || [];
  return mocks[nombre](...args);
}

const qs = (obj) => new URLSearchParams(
  Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== "")
).toString();

// Contexto actual de la app (fecha, hora y escenario) para las peticiones
// que dependen del momento que se esta mirando.
function estadoFecha() {
  const el = document.getElementById("sel-fecha");
  return (el && el.value) || "2026-12-05";
}
function estadoHora() {
  const el = document.getElementById("slider-hora");
  return el ? Number(el.value) : 18;
}
function estadoEscenario() {
  const el = document.getElementById("escenario-txt") || document.getElementById("btn-escenario");
  const txt = (el && el.textContent || "").toLowerCase();
  if (txt.includes("mundial") || txt.includes("jap")) return "mundial";
  if (txt.includes("partido")) return "partido";
  return "normal";
}

/** getSitios({categorias, accesible}) -> {sitios:[Sitio]} */
export async function getSitios(filtros = {}) {
  if (esMock("getSitios")) return mocks.getSitios(filtros);
  return conBackend("getSitios", `/sitios?${qs({
    categorias: Array.isArray(filtros.categorias) ? filtros.categorias.join(",") : filtros.categorias,
    accesible: filtros.accesible ? "true" : ""
  })}`, { __args: [filtros] });
}

/** getPrediccion({hora, fecha, escenario}) -> {hora,fecha,escenario,simulado,sitios:[...]} */
export async function getPrediccion(params = {}) {
  if (esMock("getPrediccion")) return mocks.getPrediccion(params);
  const r = await conBackend("getPrediccion", `/prediccion?${qs(params)}`, { __args: [params] });
  return aRazon(r);
}

/** getSerie({sitioId, fecha, escenario}) -> {sitio_id, puntos:[24]} */
export async function getSerie(params = {}) {
  if (esMock("getSerie")) return mocks.getSerie(params);
  const r = await conBackend("getSerie", `/prediccion/serie?${qs({
    sitio_id: params.sitioId, fecha: params.fecha, escenario: params.escenario
  })}`, { __args: [params] });
  return aRazon(r);
}

/** getKpis({hora, escenario}) -> {visitantes_estimados, sitios_rojo, ...} */
export async function getKpis(params = {}) {
  if (esMock("getKpis")) return mocks.getKpis(params);
  return conBackend("getKpis", `/kpis?${qs(params)}`, { __args: [params] });
}

/** getAlertas({hora, escenario}) -> {alertas:[...]} */
export async function getAlertas(params = {}) {
  if (esMock("getAlertas")) return mocks.getAlertas(params);
  return conBackend("getAlertas", `/alertas?${qs(params)}`, { __args: [params] });
}

/** atenderAlerta(id) -> {id, estado:"atendida"} */
export async function atenderAlerta(id) {
  if (esMock("atenderAlerta")) return mocks.atenderAlerta(id);
  return conBackend("atenderAlerta", `/alertas/${encodeURIComponent(id)}?${qs({
    fecha: estadoFecha(), hora: estadoHora(), escenario: estadoEscenario()
  })}`, { method: "PATCH", __args: [id] });
}

/** preguntarNL(texto) -> {pregunta,respuesta,sql,filas,fuente} */
export async function preguntarNL(texto) {
  if (esMock("preguntarNL")) return mocks.preguntarNL(texto);
  return conBackend("preguntarNL", "/nl", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      pregunta: texto,
      fecha: estadoFecha(),
      hora: estadoHora(),
      escenario: estadoEscenario()
    }),
    __args: [texto]
  });
}

/** planearItinerario(form) -> itinerario completo */
export async function planearItinerario(form) {
  if (esMock("planearItinerario")) return mocks.planearItinerario(form);
  return conBackend("planearItinerario", "/agente/itinerario", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(form)
  });
}

/** chatAgente({mensajes, idioma}) -> {respuesta,idioma,acciones} */
export async function chatAgente(params = {}) {
  if (esMock("chatAgente")) return mocks.chatAgente(params);
  return conBackend("chatAgente", "/agente/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    __args: [params]
  });
}

/** postVoz({texto, sitio, zona, hora, fecha}) -> voz anonimizada */
export async function postVoz(params = {}) {
  if (esMock("postVoz")) return mocks.postVoz(params);
  return conBackend("postVoz", "/voces", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      texto: params.texto,
      sitio: params.sitio,
      zona: params.zona,
      hora: params.hora,
      fecha: params.fecha
    }),
    __args: [params]
  });
}

/** getVocesAgregado() -> {total, por_tema, por_tono, por_zona} sin voces individuales */
export async function getVocesAgregado(params = {}) {
  if (esMock("getVocesAgregado")) return mocks.getVocesAgregado(params);
  return conBackend("getVocesAgregado", `/voces/agregado?${qs(params)}`, { __args: [params] });
}

/** getRutaDatos({origenId, destinoId}) -> ruta a pie (simulada: seguridad y recomendacion) */
export async function getRutaDatos(params = {}) {
  if (esMock("getRutaDatos")) return mocks.getRutaDatos(params);
  return conBackend("getRutaDatos", `/rutas?${qs({ origen: params.origenId, destino: params.destinoId })}`);
}

// ---------- rutas reales por calles (OSRM, gratis y sin clave) ----------
// routing.openstreetmap.de aloja un OSRM por perfil; el host fija el perfil
// y el segmento de la ruta lo confirma.
//   a pie -> https://routing.openstreetmap.de/routed-foot/route/v1/foot/...
//   auto -> https://routing.openstreetmap.de/routed-car/route/v1/car/...
// docs: https://github.com/project-osrm/osrm-backend/wiki/Api-usage
const OSRM_PERFILES = {
  foot: "routed-foot",
  car: "routed-car",
  driving: "routed-car"
};
const OSRM_BASE = "https://routing.openstreetmap.de";
const OSRM_TIMEOUT_MS = 8000;

// Cache por par origen-destino (incluye el modo): evita repetir la peticion
// cuando el usuario vuelve a pedir la misma ruta.
const cacheRutas = new Map();

/** Llave de cache: modo + par origen-destino redondeado. */
function llaveRuta(origen, destino, modo) {
  const r = (n) => Number(n).toFixed(5);
  return `${modo}|${r(origen.lng)},${r(origen.lat)}|${r(destino.lng)},${r(destino.lat)}`;
}

/**
 * getRuta(origen, destino, modo='foot') -> ruta real por calles.
 *
 * origen y destino son {lat, lng}. modo es 'foot' (a pie) o 'car' (en auto).
 * Devuelve { geometria: [[lng,lat],...], distancia_m, duracion_min }.
 * Si OSRM no responde, lanza el error para que el que llama use el respaldo.
 */
export async function getRuta(origen, destino, modo = "foot") {
  if (!origen || !destino) throw new Error("Faltan origen o destino para la ruta.");
  const llave = llaveRuta(origen, destino, modo);
  if (cacheRutas.has(llave)) return cacheRutas.get(llave);

  const perfil = OSRM_PERFILES[modo] || OSRM_PERFILES.foot;
  const url = `${OSRM_BASE}/${perfil}/route/v1/${modo}/${origen.lng},${origen.lat};${destino.lng},${destino.lat}`
    + "?overview=full&geometries=geojson";

  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), OSRM_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`OSRM ${res.status}`);
    const data = await res.json();
    if (!data.routes || !data.routes.length) throw new Error("OSRM no devolvio ninguna ruta.");
    const r = data.routes[0];
    const coords = r.geometry && r.geometry.coordinates;
    if (!coords || coords.length < 2) throw new Error("OSRM devolvio una ruta sin geometria.");
    const resultado = {
      geometria: coords,
      distance: r.distance,          // metros (campo crudo de OSRM)
      duration: r.duration,          // segundos (campo crudo de OSRM)
      distancia_m: r.distance,
      duracion_min: r.duration / 60,
      modo
    };
    cacheRutas.set(llave, resultado);
    return resultado;
  } finally {
    clearTimeout(t);
  }
}

/** getNegocios(sitioId) -> {negocios:[Negocio]} */
export async function getNegocios(sitioId) {
  if (esMock("getNegocios")) return mocks.getNegocios(sitioId);
  return conBackend("getNegocios", `/sitios/${encodeURIComponent(sitioId)}/negocios`);
}

/** getPrecios(sitioId) -> {precios:{precio_promedio_cop, rango, unidad, nota}} */
export async function getPrecios(sitioId) {
  if (esMock("getPrecios")) return mocks.getPrecios(sitioId);
  return conBackend("getPrecios", `/sitios/${encodeURIComponent(sitioId)}/precios`);
}

/** getReciclaje() -> {puntos:[PuntoReciclaje]} */
export async function getReciclaje() {
  if (esMock("getReciclaje")) return mocks.getReciclaje();
  return conBackend("getReciclaje", "/reciclaje");
}

/** transcribir(blob) -> {texto, idioma} */
export async function transcribir(blob) {
  if (esMock("transcribir")) return mocks.transcribir(blob);
  const fd = new FormData();
  fd.append("audio", blob, "audio.webm");
  return conBackend("transcribir", "/voz/transcribir", { method: "POST", body: fd });
}

/** generarVoz(texto, idioma, timeoutMs) -> Blob MP3 o null (el front usa el navegador). */
export async function generarVoz(texto, idioma = "es", timeoutMs = 6000) {
  if (!texto) return null;
  if (esMock("generarVoz")) return mocks.generarVoz ? mocks.generarVoz(texto, idioma) : null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}/agente/voz`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ texto, idioma }),
      signal: ctrl.signal
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size < 40) return null;
    return blob;
  } catch (err) {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** getEventos({desde, hasta}) -> {eventos:[...]} */
export async function getEventos(params = {}) {
  if (esMock("getEventos")) return mocks.getEventos(params);
  return conBackend("getEventos", `/eventos?${qs(params)}`, { __args: [params] });
}

/** getCierres({fecha, hora}) -> FeatureCollection GeoJSON */
export async function getCierres(params = {}) {
  if (esMock("getCierres")) return mocks.getCierres(params);
  return conBackend("getCierres", `/cierres?${qs(params)}`, { __args: [params] });
}

/** getMetricasModelo() -> metricas del modelo entrenado (badge del front) */
export async function getMetricasModelo() {
  if (esMock("getMetricasModelo")) return mocks.getMetricasModelo();
  return conBackend("getMetricasModelo", "/modelo/metricas", { __args: [] });
}
